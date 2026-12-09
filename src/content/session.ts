import type { Observation } from "../domain/contracts";
import { estimate, type EstimatedObservation } from "../estimation/estimate";
import type { QueryAverageProfile } from "../estimation/profile";
import type { connectStore } from "../messaging/client";
import type { Preference, Settings, Snapshot } from "../storage/repository";

type Store = ReturnType<typeof connectStore>;
type Preferences = Pick<Settings, Preference>;
export type StorageState = "loading" | "ready" | "unavailable";
// A clear stays pending until the store confirms it. It fails only if the store can no longer be
// reached at all; saved records then remain.
export type ClearState = "idle" | "pending" | "failed";

interface Local {
  record: EstimatedObservation;
  revision: number;
  // The clear epoch the attempt was observed in. Null while unknown: before the store answered,
  // or while this page's own clear is pending.
  epoch: number | null;
  // The store confirmed the latest revision.
  saved: boolean;
}

interface LocalUnmatched {
  conversationId: string | null;
  epoch: number | null;
  atMs: number;
  saved: boolean;
}

// Until the store says otherwise, observation stays off: the user may have paused it.
const failClosed: Preferences = { paused: true, responseIndicators: false };

// The view of one page load. Attempts observed here show immediately and stay authoritative for
// this page. Everything else comes from the persisted snapshot of the current conversation.
export function createSession({
  store,
  profile,
  now = Date.now,
  onChange,
  onPreferences,
  onCleared,
  onDiscard,
}: {
  store: Store;
  profile: QueryAverageProfile;
  now?: () => number;
  onChange: () => void;
  onPreferences: (preferences: Preferences) => void;
  // Records were cleared: drop response labels. Cancel the active attempt only if its record was
  // among them; one started after this page asked for the clear stays.
  onCleared: (cancelActive: boolean) => void;
  // One attempt observed before a clear this page did not know about was dropped.
  onDiscard: (attemptId: string) => void;
}) {
  const local = new Map<string, Local>();
  const unmatched = new Map<string, LocalUnmatched>();
  // Attempts removed by a clear. Late lifecycle events for them are ignored.
  const discarded = new Set<string>();
  // Preference choices made here that the store has not yet confirmed or superseded.
  const choices = new Map<Preference, { value: boolean; atMs: number }>();
  let stored: Settings | null = null;
  let current = failClosed;
  let epoch: number | null = null;
  let snapshot: (Snapshot & { conversationId: string | null }) | null = null;
  let storage: StorageState = "loading";
  let clearing: ClearState = "idle";
  let writesFailing = false;
  let conversationId: string | null = null;
  let loading = 0;
  let lastChoiceAt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function refreshPreferences() {
    const next = { ...(stored ?? failClosed) };
    for (const [name, choice] of choices) next[name] = choice.value;
    if (next.paused === current.paused && next.responseIndicators === current.responseIndicators)
      return;
    current = { paused: next.paused, responseIndicators: next.responseIndicators };
    onPreferences(current);
  }

  function adoptSettings(settings: Settings) {
    stored = settings;
    // Confirmed, or replaced by a newer choice from another tab.
    for (const [name, choice] of choices)
      if (choice.atMs <= settings.changedAtMs[name]) choices.delete(name);
    adoptEpoch(settings);
    refreshPreferences();
  }

  function drop(id: string) {
    local.delete(id);
    discarded.add(id);
  }

  function adoptEpoch(settings: Settings) {
    const previous = epoch;
    epoch = settings.epoch;
    if (previous !== null && previous !== settings.epoch) {
      let dropped = false;
      for (const [id, entry] of local)
        if (entry.epoch !== null && entry.epoch !== settings.epoch) {
          drop(id);
          dropped = true;
        }
      for (const [id, entry] of unmatched)
        if (entry.epoch !== null && entry.epoch !== settings.epoch) unmatched.delete(id);
      snapshot = null;
      onCleared(dropped);
    }
    // Still waiting for this page's own clear to land.
    if (clearing === "pending") return;
    // Observed while the epoch was unknown. Anything from before the latest clear is part of what
    // was cleared, so it is dropped rather than saved into the new epoch.
    for (const [id, entry] of local)
      if (entry.epoch === null) {
        if (entry.record.startedAtMs < settings.clearedAtMs) {
          drop(id);
          onDiscard(id);
        } else {
          entry.epoch = settings.epoch;
          saveAttempt(entry);
        }
      }
    for (const [id, entry] of unmatched)
      if (entry.epoch === null) {
        if (entry.atMs < settings.clearedAtMs) unmatched.delete(id);
        else {
          entry.epoch = settings.epoch;
          saveUnmatched(id, entry);
        }
      }
  }

  function apply(next: Snapshot, requested: string | null) {
    adoptSettings(next.settings);
    if (requested !== conversationId) return;
    for (const [id, entry] of unmatched) if (entry.saved) unmatched.delete(id);
    snapshot = { ...next, conversationId: requested };
    storage = writesFailing ? "unavailable" : "ready";
    onChange();
  }

  function load(next: string | null) {
    clearTimeout(retry);
    conversationId = next;
    const token = ++loading;
    store.request({ type: "snapshot", conversationId: next }).then(
      (result) => token === loading && apply(result, next),
      () => fallBack(),
    );
  }

  // Without the store, keep this page's observations in memory and keep asking. Preferences stay
  // as last known, or paused if never known. The next snapshot saves what was observed meanwhile.
  function fallBack() {
    storage = "unavailable";
    clearTimeout(retry);
    retry = setTimeout(() => load(conversationId), 5_000);
    onChange();
  }

  function saveAttempt(entry: Local) {
    if (entry.epoch === null) return;
    const id = entry.record.attemptId;
    const revision = entry.revision;
    const { impact: _impact, ...observation } = entry.record;
    store.request({ type: "upsert", revision, epoch: entry.epoch, observation }).then(
      (result) => {
        if (result === "stale") drop(id);
        else if (result !== "rejected" && entry.revision === revision) entry.saved = true;
        onChange();
      },
      () => {},
    );
  }

  function saveUnmatched(eventId: string, entry: LocalUnmatched) {
    if (entry.epoch === null) return;
    store
      .request({
        type: "unmatched",
        eventId,
        epoch: entry.epoch,
        conversationId: entry.conversationId,
      })
      .then(
        (result) => {
          if (result === "stale") unmatched.delete(eventId);
          else entry.saved = true;
          onChange();
        },
        () => {},
      );
  }

  return {
    load,
    // A broadcast from the store: another tab, or this one, changed something.
    changed(settings: Settings) {
      adoptSettings(settings);
      load(conversationId);
    },
    // The worker restarted or the port dropped. Broadcasts in between were lost.
    reconnected() {
      load(conversationId);
    },
    // Reported by the client when a write fails or recovers.
    storageAvailable(available: boolean) {
      writesFailing = !available;
      if (!available) return fallBack();
      if (stored) storage = "ready";
      onChange();
    },
    // The store did not answer in time.
    unreachable() {
      if (!stored) fallBack();
    },
    observe(observation: Observation) {
      const id = observation.attemptId;
      if (discarded.has(id)) return;
      const entry = local.get(id) ?? {
        record: undefined!,
        revision: 0,
        epoch: clearing === "pending" ? null : epoch,
        saved: false,
      };
      entry.record = { ...observation, impact: estimate(observation, profile) };
      entry.revision++;
      entry.saved = false;
      local.set(id, entry);
      saveAttempt(entry);
      onChange();
      return entry.record;
    },
    unmatched(conversation: string | null) {
      const id = crypto.randomUUID();
      const entry: LocalUnmatched = {
        conversationId: conversation,
        epoch: clearing === "pending" ? null : epoch,
        atMs: now(),
        saved: false,
      };
      unmatched.set(id, entry);
      saveUnmatched(id, entry);
      onChange();
    },
    // Applies here at once, including before preferences are known: an explicit choice.
    setPreference(name: Preference, value: boolean) {
      const atMs = Math.max(now(), lastChoiceAt + 1);
      lastChoiceAt = atMs;
      choices.set(name, { value, atMs });
      refreshPreferences();
      store.request({ type: "preference", name, value, atMs }).then(adoptSettings, () => {});
    },
    async clear() {
      const requestedAtMs = now();
      for (const id of local.keys()) discarded.add(id);
      local.clear();
      unmatched.clear();
      clearing = "pending";
      onCleared(true);
      onChange();
      try {
        const settings = await store.request({ type: "clear", epoch, requestedAtMs });
        clearing = "idle";
        adoptSettings(settings);
      } catch {
        // The extension cannot be reached any more. Nothing saved was deleted.
        clearing = "failed";
      }
      load(conversationId);
    },
    async exportRecords() {
      try {
        return { saved: true, records: await store.request({ type: "export" }) };
      } catch {
        // Saved records are unreachable. Offer what this page observed, labelled as such.
        return { saved: false, records: [...local.values()].map((entry) => entry.record) };
      }
    },
    dispose() {
      clearTimeout(retry);
    },
    view() {
      const persisted = snapshot?.conversationId === conversationId ? snapshot : null;
      const records = new Map(persisted?.records.map((record) => [record.attemptId, record]));
      for (const [id, entry] of local) records.set(id, entry.record);
      const pending = [...unmatched.values()].filter((entry) => !entry.saved);
      const unsaved = [...local.values()].filter((entry) => !entry.saved);
      return {
        storage,
        clearing,
        settingsKnown: stored !== null,
        records: [...records.values()],
        // Observed here but not yet confirmed by the store.
        unsaved: {
          conversation: unsaved.filter(
            (entry) => conversationId && entry.record.conversationId === conversationId,
          ).length,
          total: unsaved.length,
        },
        // Labels may be restored only for persisted, completed, estimated responses.
        restorable: (persisted?.records ?? []).filter(
          (record) =>
            record.responseId && record.status === "complete" && record.impact.exclusion === null,
        ),
        hasRecords: !!persisted?.hasRecords || local.size > 0,
        unmatched: {
          conversation:
            (persisted?.unmatched.conversation ?? 0) +
            (conversationId
              ? pending.filter((entry) => entry.conversationId === conversationId).length
              : 0),
          unidentified:
            (persisted?.unmatched.unidentified ?? 0) +
            pending.filter((entry) => entry.conversationId === null).length,
          any: !!persisted?.unmatched.any || unmatched.size > 0,
        },
      };
    },
  };
}
