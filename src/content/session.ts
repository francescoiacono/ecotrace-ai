import type { Observation } from "../domain/contracts";
import { estimate, type EstimatedObservation } from "../estimation/estimate";
import type { QueryAverageProfile } from "../estimation/profile";
import type { connectStore } from "../messaging/client";
import type { Preference, Snapshot } from "../storage/repository";

type Store = ReturnType<typeof connectStore>;
export type StorageState = "loading" | "ready" | "unavailable";

interface Local {
  record: EstimatedObservation;
  revision: number;
  // The clear epoch the attempt began in. Null until the store has been reached.
  epoch: number | null;
}

// The view of one page load. Attempts observed here show immediately and stay authoritative for
// this page. Everything else comes from the persisted snapshot of the current conversation.
export function createSession({
  store,
  profile,
  onChange,
  onPreferences,
  onCleared,
}: {
  store: Store;
  profile: QueryAverageProfile;
  onChange: () => void;
  onPreferences: (preferences: { paused: boolean; responseIndicators: boolean }) => void;
  // Cancel any active attempt and drop response labels: their records no longer exist.
  onCleared: () => void;
}) {
  const local = new Map<string, Local>();
  const unmatched = new Map<
    string,
    { conversationId: string | null; epoch: number | null; saved: boolean }
  >();
  // Attempts removed by a clear. Late lifecycle events for them are ignored.
  const discarded = new Set<string>();
  let epoch: number | null = null;
  let preferences: { paused: boolean; responseIndicators: boolean } | null = null;
  let snapshot: (Snapshot & { conversationId: string | null }) | null = null;
  let storage: StorageState = "loading";
  let writesFailing = false;
  let conversationId: string | null = null;
  let loading = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function setPreferences(next: { paused: boolean; responseIndicators: boolean }) {
    if (
      preferences?.paused === next.paused &&
      preferences.responseIndicators === next.responseIndicators
    )
      return;
    preferences = next;
    onPreferences(next);
  }

  function adoptEpoch(next: number) {
    if (epoch !== null && next !== epoch) {
      for (const [id, entry] of local)
        if (entry.epoch !== next) {
          local.delete(id);
          discarded.add(id);
        }
      for (const [id, entry] of unmatched) if (entry.epoch !== next) unmatched.delete(id);
      snapshot = null;
      epoch = next;
      onCleared();
    }
    epoch = next;
    // Anything observed before the store was reachable joins the current epoch now.
    for (const entry of local.values())
      if (entry.epoch === null) {
        entry.epoch = next;
        saveAttempt(entry);
      }
    for (const [id, entry] of unmatched)
      if (entry.epoch === null) {
        entry.epoch = next;
        saveUnmatched(id, entry);
      }
  }

  function apply(next: Snapshot, requested: string | null) {
    adoptEpoch(next.settings.epoch);
    setPreferences(next.settings);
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

  // Without the store, observe with the documented defaults in this tab only, and keep asking.
  // The next snapshot that arrives saves everything observed meanwhile.
  function fallBack() {
    storage = "unavailable";
    clearTimeout(retry);
    retry = setTimeout(() => load(conversationId), 5_000);
    if (!preferences) setPreferences({ paused: false, responseIndicators: false });
    onChange();
  }

  function saveAttempt(entry: Local) {
    if (entry.epoch === null) return;
    const id = entry.record.attemptId;
    const { impact: _impact, ...observation } = entry.record;
    store
      .request({ type: "upsert", revision: entry.revision, epoch: entry.epoch, observation })
      .then(
        (result) => {
          if (result !== "stale") return;
          local.delete(id);
          discarded.add(id);
          onChange();
        },
        () => {},
      );
  }

  function saveUnmatched(
    eventId: string,
    entry: { conversationId: string | null; epoch: number | null; saved: boolean },
  ) {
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
        },
        () => {},
      );
  }

  return {
    load,
    // A broadcast from the store: another tab, or this one, changed something.
    changed(settings: Snapshot["settings"]) {
      adoptEpoch(settings.epoch);
      setPreferences(settings);
      load(conversationId);
    },
    // Reported by the client when a write fails or recovers.
    storageAvailable(available: boolean) {
      writesFailing = !available;
      if (!available) return fallBack();
      storage = "ready";
      onChange();
    },
    // The store did not answer in time.
    unreachable() {
      if (!preferences) fallBack();
    },
    observe(observation: Observation) {
      const id = observation.attemptId;
      if (discarded.has(id)) return;
      const entry = local.get(id) ?? { record: undefined!, revision: 0, epoch };
      entry.record = { ...observation, impact: estimate(observation, profile) };
      entry.revision++;
      local.set(id, entry);
      saveAttempt(entry);
      onChange();
      return entry.record;
    },
    unmatched(conversation: string | null) {
      const id = crypto.randomUUID();
      const entry = { conversationId: conversation, epoch, saved: false };
      unmatched.set(id, entry);
      saveUnmatched(id, entry);
      onChange();
    },
    setPreference(name: Preference, value: boolean) {
      if (preferences) setPreferences({ ...preferences, [name]: value });
      store.request({ type: "preference", name, value }).catch(() => {});
    },
    async clear() {
      try {
        if (epoch === null) throw new Error("Store not reached");
        adoptEpoch((await store.request({ type: "clear", epoch })).epoch);
      } catch {
        for (const id of local.keys()) discarded.add(id);
        local.clear();
        unmatched.clear();
        snapshot = null;
        onCleared();
      }
      load(conversationId);
    },
    async exportRecords() {
      try {
        return await store.request({ type: "export" });
      } catch {
        // Unsaved: offer what this page observed rather than nothing.
        return [...local.values()].map((entry) => entry.record);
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
      return {
        storage,
        ready: preferences !== null,
        records: [...records.values()],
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
