import type { Migration } from "./database";

export const databaseName = "ecotrace";

// The version is migrations.length. Append a step for every change; never edit a released one.
export const migrations: readonly Migration[] = [
  // Version 1 (Phase 5): observations, unmatched request actions and settings.
  (database) => {
    const observations = database.createObjectStore("observations", { keyPath: "attemptId" });
    observations.createIndex("conversation", "conversationKey");
    observations.createIndex("open", "open");
    const unmatched = database.createObjectStore("unmatched", { keyPath: "eventId" });
    unmatched.createIndex("conversation", "conversationKey");
    database.createObjectStore("settings", { keyPath: "key" });
  },
];
