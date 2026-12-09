import type { Observation } from "../domain/contracts";
import { estimate, type EstimatedObservation } from "../estimation/estimate";
import type { QueryAverageProfile } from "../estimation/profile";
import { request, transaction } from "./database";

export interface Settings {
  // Incremented by every clear. Writes stamped with an older epoch are rejected.
  epoch: number;
  // When the user asked for the latest clear. Data a page observed before this, while it did not
  // know the epoch, belongs to the cleared set.
  clearedAtMs: number;
  paused: boolean;
  responseIndicators: boolean;
  // When each preference was last chosen. An older choice arriving late never replaces it.
  changedAtMs: Record<Preference, number>;
}
export type Preference = "paused" | "responseIndicators";

const defaults: Settings = {
  epoch: 0,
  clearedAtMs: 0,
  paused: false,
  responseIndicators: false,
  changedAtMs: { paused: 0, responseIndicators: 0 },
};

// The persisted row: the exported record plus bookkeeping that never leaves the extension.
interface StoredObservation extends EstimatedObservation {
  conversationKey: string;
  open: 0 | 1;
  session: string;
  revision: number;
  epoch: number;
  closedBy: "observer" | "store" | null;
  savedAtMs: number;
}

interface StoredUnmatched {
  eventId: string;
  conversationKey: string;
  epoch: number;
  savedAtMs: number;
}

export interface Upsert {
  session: string;
  revision: number;
  epoch: number;
  observation: Observation;
}

export type WriteResult = "saved" | "duplicate" | "stale" | "rejected";

export interface Snapshot {
  settings: Settings;
  records: EstimatedObservation[];
  unmatched: { conversation: number; unidentified: number; any: boolean };
  hasRecords: boolean;
}

// IndexedDB cannot index null, so a missing conversation is stored as the empty key.
const key = (conversationId: string | null) => conversationId ?? "";

function published(record: StoredObservation): EstimatedObservation {
  const {
    conversationKey: _key,
    open: _open,
    session: _session,
    revision: _revision,
    epoch: _epoch,
    closedBy: _closedBy,
    savedAtMs: _saved,
    ...rest
  } = record;
  return rest;
}

async function settingsIn(store: IDBObjectStore): Promise<Settings> {
  const row = await request<({ key: string } & Partial<Settings>) | undefined>(
    store.get("settings"),
  );
  return {
    epoch: row?.epoch ?? defaults.epoch,
    clearedAtMs: row?.clearedAtMs ?? defaults.clearedAtMs,
    paused: row?.paused ?? defaults.paused,
    responseIndicators: row?.responseIndicators ?? defaults.responseIndicators,
    changedAtMs: { ...defaults.changedAtMs, ...row?.changedAtMs },
  };
}

export function readSettings(database: IDBDatabase) {
  return transaction(database, ["settings"], "readonly", (tx) =>
    settingsIn(tx.objectStore("settings")),
  );
}

// Idempotent: a repeated or out-of-order lifecycle event never regresses a record, and a record
// the observer closed stays closed. The store re-estimates with the injected profile.
export function upsertObservation(
  database: IDBDatabase,
  input: Upsert,
  profile: QueryAverageProfile,
  now: number,
) {
  return transaction(
    database,
    ["observations", "settings"],
    "readwrite",
    async (tx): Promise<WriteResult> => {
      if (input.epoch !== (await settingsIn(tx.objectStore("settings"))).epoch) return "stale";
      const observations = tx.objectStore("observations");
      const existing = await request<StoredObservation | undefined>(
        observations.get(input.observation.attemptId),
      );
      if (existing) {
        if (existing.session !== input.session) return "rejected";
        if (input.revision <= existing.revision) return "duplicate";
        if (!existing.open && existing.closedBy === "observer") return "duplicate";
      }
      // A conversation ID is assigned once, from a provisional route. It never moves.
      const observation = {
        ...input.observation,
        conversationId: existing?.conversationId ?? input.observation.conversationId,
      };
      const open = observation.endedAtMs === null ? 1 : 0;
      const record: StoredObservation = {
        ...observation,
        impact: estimate(observation, profile),
        conversationKey: key(observation.conversationId),
        open,
        session: input.session,
        revision: input.revision,
        epoch: input.epoch,
        closedBy: open ? null : "observer",
        savedAtMs: now,
      };
      await request(observations.put(record));
      return "saved";
    },
  );
}

// One row per recognized action, so a retried message cannot count twice.
export function addUnmatched(
  database: IDBDatabase,
  input: { eventId: string; epoch: number; conversationId: string | null },
  now: number,
) {
  return transaction(
    database,
    ["unmatched", "settings"],
    "readwrite",
    async (tx): Promise<WriteResult> => {
      if (input.epoch !== (await settingsIn(tx.objectStore("settings"))).epoch) return "stale";
      const unmatched = tx.objectStore("unmatched");
      if (await request(unmatched.getKey(input.eventId))) return "duplicate";
      const row: StoredUnmatched = {
        eventId: input.eventId,
        conversationKey: key(input.conversationId),
        epoch: input.epoch,
        savedAtMs: now,
      };
      await request(unmatched.put(row));
      return "saved";
    },
  );
}

export function readSnapshot(database: IDBDatabase, conversationId: string | null) {
  return transaction(
    database,
    ["observations", "unmatched", "settings"],
    "readonly",
    async (tx): Promise<Snapshot> => {
      const observations = tx.objectStore("observations");
      const unmatched = tx.objectStore("unmatched");
      const byConversation = unmatched.index("conversation");
      const records = conversationId
        ? await request<StoredObservation[]>(
            observations.index("conversation").getAll(key(conversationId)),
          )
        : [];
      return {
        settings: await settingsIn(tx.objectStore("settings")),
        records: records.sort((a, b) => a.startedAtMs - b.startedAtMs).map(published),
        unmatched: {
          conversation: conversationId ? await request(byConversation.count(conversationId)) : 0,
          unidentified: await request(byConversation.count("")),
          any: (await request(unmatched.count())) > 0,
        },
        hasRecords: (await request(observations.count())) > 0,
      };
    },
  );
}

export function exportRecords(database: IDBDatabase) {
  return transaction(database, ["observations"], "readonly", async (tx) =>
    (await request<StoredObservation[]>(tx.objectStore("observations").getAll()))
      .sort((a, b) => a.startedAtMs - b.startedAtMs)
      .map(published),
  );
}

// Deletes every observation and unmatched action in one transaction and starts a new epoch.
// A clear names the epoch it saw, or null when its page never reached the store, and the time it
// was requested. Once that epoch has passed, or a later-requested clear has run, a replayed or
// concurrent clear returns the current settings and deletes nothing saved since.
export function clearAll(database: IDBDatabase, epoch: number | null, requestedAtMs: number) {
  return transaction(
    database,
    ["observations", "unmatched", "settings"],
    "readwrite",
    async (tx) => {
      const settings = tx.objectStore("settings");
      const current = await settingsIn(settings);
      if (epoch === null ? current.clearedAtMs >= requestedAtMs : current.epoch !== epoch)
        return current;
      const next = {
        ...current,
        epoch: current.epoch + 1,
        clearedAtMs: Math.max(current.clearedAtMs, requestedAtMs),
      };
      await request(tx.objectStore("observations").clear());
      await request(tx.objectStore("unmatched").clear());
      await request(settings.put({ key: "settings", ...next }));
      return next;
    },
  );
}

// Applies a choice only if it was made after the stored one, so a retry from one tab cannot undo a
// newer choice made in another. Either way the result is the stored settings.
export function setPreference(
  database: IDBDatabase,
  name: Preference,
  value: boolean,
  atMs: number,
) {
  return transaction(database, ["settings"], "readwrite", async (tx) => {
    const settings = tx.objectStore("settings");
    const current = await settingsIn(settings);
    if (atMs <= current.changedAtMs[name]) return current;
    const next = {
      ...current,
      [name]: value,
      changedAtMs: { ...current.changedAtMs, [name]: atMs },
    };
    await request(settings.put({ key: "settings", ...next }));
    return next;
  });
}

// Closes open attempts whose page is gone (reload, tab close, crash) as unknown. An attempt is
// closed only when its session is not connected and it has made no progress since the cutoff.
// The owning session may still supersede this with a later revision if it was merely cut off.
export function closeInterrupted(
  database: IDBDatabase,
  live: (session: string) => boolean,
  cutoff: number,
  profile: QueryAverageProfile,
) {
  return transaction(database, ["observations"], "readwrite", async (tx) => {
    const observations = tx.objectStore("observations");
    const open = await request<StoredObservation[]>(observations.index("open").getAll(1));
    let closed = 0;
    for (const record of open) {
      if (live(record.session) || record.savedAtMs > cutoff) continue;
      const { impact: _impact, ...base } = published(record);
      const observation: Observation = {
        ...base,
        status: "unknown",
        endedAtMs: record.savedAtMs,
        durationMs: null,
      };
      await request(
        observations.put({
          ...record,
          ...observation,
          impact: estimate(observation, profile),
          open: 0,
          closedBy: "store",
        } satisfies StoredObservation),
      );
      closed++;
    }
    return closed;
  });
}
