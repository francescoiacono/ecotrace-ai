import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { Observation } from "../src/domain/contracts";
import { june2025Baseline as profile } from "../src/estimation/profile";
import { parseObservation, parseRequest } from "../src/messaging/protocol";
import { openDatabase, request, type Migration } from "../src/storage/database";
import {
  addUnmatched,
  clearAll,
  closeInterrupted,
  exportRecords,
  readSettings,
  readSnapshot,
  setPreference,
  upsertObservation,
} from "../src/storage/repository";
import { databaseName, migrations } from "../src/storage/schema";

const session = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const attempt = "33333333-3333-4333-8333-333333333333";

export const base: Observation = {
  attemptId: attempt,
  conversationId: "chat",
  action: "send",
  durationMs: null,
  tokenMethod: "visible-chars-v1",
  provider: "chatgpt",
  modelSource: null,
  modelLabel: null,
  responseId: null,
  startedAtMs: 1_000,
  endedAtMs: null,
  evidence: "generation-control",
  status: "pending",
  modality: "unknown",
  visibleInputTokensEstimate: 3,
  visibleOutputTokensEstimate: null,
};
const complete: Partial<Observation> = {
  status: "complete",
  modality: "text",
  endedAtMs: 2_000,
  durationMs: 1_000,
  responseId: "response-1",
};

let factory: IDBFactory;
let db: IDBDatabase;
beforeEach(async () => {
  factory = new IDBFactory();
  db = await openDatabase(factory, databaseName, migrations);
});

function upsert(
  changes: Partial<Observation>,
  revision: number,
  options: { epoch?: number; from?: string; at?: number } = {},
) {
  return upsertObservation(
    db,
    {
      session: options.from ?? session,
      revision,
      epoch: options.epoch ?? 0,
      observation: { ...base, ...changes },
    },
    profile,
    options.at ?? 5_000,
  );
}

describe("schema and migrations", () => {
  it("creates the current schema on a fresh install", () => {
    expect(db.version).toBe(migrations.length);
    expect([...db.objectStoreNames].sort()).toEqual(["observations", "settings", "unmatched"]);
    const tx = db.transaction(["observations", "unmatched"]);
    expect([...tx.objectStore("observations").indexNames].sort()).toEqual(["conversation", "open"]);
    expect([...tx.objectStore("unmatched").indexNames]).toEqual(["conversation"]);
  });

  it("applies only the missing steps and keeps existing rows", async () => {
    const factory = new IDBFactory();
    const steps: Migration[] = [(d) => d.createObjectStore("rows", { keyPath: "id" })];
    const v1 = await openDatabase(factory, "migrating", steps);
    await request(v1.transaction("rows", "readwrite").objectStore("rows").put({ id: 1 }));
    v1.close();
    let firstStepRuns = 0;
    const v2 = await openDatabase(factory, "migrating", [
      () => firstStepRuns++,
      (_d, tx) => tx.objectStore("rows").createIndex("by-id", "id"),
    ]);
    expect(firstStepRuns).toBe(0);
    expect(v2.version).toBe(2);
    const rows = v2.transaction("rows").objectStore("rows");
    expect([...rows.indexNames]).toEqual(["by-id"]);
    expect(await request(rows.getAll())).toEqual([{ id: 1 }]);
  });

  it("rolls back a failed upgrade and refuses a newer stored version without touching data", async () => {
    const factory = new IDBFactory();
    const first = await openDatabase(factory, "guarded", [
      (d) => d.createObjectStore("rows", { keyPath: "id" }),
    ]);
    await request(first.transaction("rows", "readwrite").objectStore("rows").put({ id: 1 }));
    first.close();
    await expect(
      openDatabase(factory, "guarded", [
        () => {},
        (d) => {
          d.createObjectStore("partial");
          throw new Error("step failed");
        },
      ]),
    ).rejects.toThrow();
    const same = await openDatabase(factory, "guarded", [() => {}]);
    expect(same.version).toBe(1);
    expect([...same.objectStoreNames]).toEqual(["rows"]);
    same.close();
    // An older build meeting a newer schema reports failure instead of downgrading.
    (await openDatabase(factory, "guarded", [() => {}, () => {}])).close();
    await expect(openDatabase(factory, "guarded", [() => {}])).rejects.toMatchObject({
      name: "VersionError",
    });
  });
});

describe("idempotent observation upserts", () => {
  it("saves, re-estimates with the injected profile and ignores repeated or older revisions", async () => {
    expect(await upsert({ status: "streaming" }, 1)).toBe("saved");
    expect(await upsert(complete, 2)).toBe("saved");
    expect(await upsert(complete, 2)).toBe("duplicate");
    expect(await upsert({ status: "streaming" }, 1)).toBe("duplicate");
    const [record] = await exportRecords(db);
    expect(record).toMatchObject({
      status: "complete",
      impact: { exclusion: null, electricity: { value: 0.34 } },
    });
  });

  it("keeps an observer-closed attempt closed and rejects another session's write", async () => {
    await upsert({ status: "stopped", endedAtMs: 2_000 }, 1);
    expect(await upsert(complete, 2)).toBe("duplicate");
    expect(await upsert(complete, 3, { from: other })).toBe("rejected");
    expect((await exportRecords(db))[0]).toMatchObject({
      status: "stopped",
      impact: { exclusion: "interrupted" },
    });
  });

  it("assigns a conversation once, from a provisional route, and never moves it", async () => {
    await upsert({ conversationId: null }, 1);
    expect((await readSnapshot(db, "chat")).records).toHaveLength(0);
    await upsert({ status: "streaming" }, 2);
    await upsert({ status: "streaming", conversationId: "elsewhere" }, 3);
    expect((await readSnapshot(db, "chat")).records).toHaveLength(1);
    expect((await readSnapshot(db, "elsewhere")).records).toHaveLength(0);
  });

  it("never re-estimates a stored record when the profile changes", async () => {
    await upsert(complete, 1);
    const later = { ...profile, version: "2.0.0", electricityWhPerQuery: 9 };
    await upsertObservation(
      db,
      { session, revision: 1, epoch: 0, observation: { ...base, ...complete } },
      later,
      6_000,
    );
    expect((await exportRecords(db))[0]!.impact).toMatchObject({
      methodologyVersion: "1.0.0",
      electricity: { value: 0.34 },
    });
  });
});

describe("interrupted attempts", () => {
  it("closes open attempts of a departed session as unknown, without estimating them", async () => {
    await upsert({ status: "streaming" }, 1, { at: 3_000 });
    await upsert({ status: "streaming", attemptId: "44444444-4444-4444-8444-444444444444" }, 1, {
      from: other,
      at: 3_000,
    });
    await upsert({ status: "streaming", attemptId: "55555555-5555-4555-8555-555555555555" }, 1, {
      at: 9_000,
    });
    // Live sessions and attempts with recent progress are left open.
    expect(await closeInterrupted(db, (s) => s === other, 5_000, profile)).toBe(1);
    const records = await exportRecords(db);
    expect(records.map((r) => r.status)).toEqual(["unknown", "streaming", "streaming"]);
    expect(records[0]).toMatchObject({
      endedAtMs: 3_000,
      durationMs: null,
      impact: { exclusion: "unconfirmed-completion", water: { value: null } },
    });
  });

  it("lets the owning page supersede a store closure if it was only cut off", async () => {
    await upsert({ status: "streaming" }, 1, { at: 3_000 });
    await closeInterrupted(db, () => false, 5_000, profile);
    expect(await upsert(complete, 2)).toBe("saved");
    expect((await exportRecords(db))[0]).toMatchObject({
      status: "complete",
      impact: { exclusion: null },
    });
  });
});

describe("unmatched actions, settings and clearing", () => {
  const event = (n: number) => `66666666-6666-4666-8666-66666666666${n}`;
  it("counts each recognized action once, per conversation and separately without one", async () => {
    expect(await addUnmatched(db, { eventId: event(1), epoch: 0, conversationId: "chat" }, 1)).toBe(
      "saved",
    );
    expect(await addUnmatched(db, { eventId: event(1), epoch: 0, conversationId: "chat" }, 1)).toBe(
      "duplicate",
    );
    await addUnmatched(db, { eventId: event(2), epoch: 0, conversationId: null }, 1);
    await addUnmatched(db, { eventId: event(3), epoch: 0, conversationId: "other" }, 1);
    expect((await readSnapshot(db, "chat")).unmatched).toEqual({
      conversation: 1,
      unidentified: 1,
      any: true,
    });
    expect((await readSnapshot(db, null)).unmatched).toEqual({
      conversation: 0,
      unidentified: 1,
      any: true,
    });
    // Unmatched actions are not observations.
    expect((await readSnapshot(db, "chat")).hasRecords).toBe(false);
  });

  it("treats a replayed clear as done and keeps records saved after it", async () => {
    await upsert(complete, 1);
    expect((await clearAll(db, 0, 10)).epoch).toBe(1);
    await upsert(complete, 1, { epoch: 1 });
    // The same clear arrives again after a lost reply.
    expect((await clearAll(db, 0, 10)).epoch).toBe(1);
    expect(await exportRecords(db)).toHaveLength(1);
    expect((await clearAll(db, 1, 20)).epoch).toBe(2);
    expect(await exportRecords(db)).toEqual([]);
  });

  it("clears from a page that never learned the epoch only if no later clear ran", async () => {
    await upsert(complete, 1);
    expect(await clearAll(db, null, 30)).toMatchObject({ epoch: 1, clearedAtMs: 30 });
    await upsert(complete, 1, { epoch: 1 });
    // Requested before the clear that already ran: what it meant to delete is gone.
    expect(await clearAll(db, null, 20)).toMatchObject({ epoch: 1, clearedAtMs: 30 });
    expect(await exportRecords(db)).toHaveLength(1);
    expect(await clearAll(db, null, 40)).toMatchObject({ epoch: 2, clearedAtMs: 40 });
  });

  it("keeps the newest preference choice whatever order writes arrive in", async () => {
    expect(await setPreference(db, "paused", true, 200)).toMatchObject({ paused: true });
    expect(await setPreference(db, "paused", false, 100)).toMatchObject({ paused: true });
    expect(await setPreference(db, "responseIndicators", true, 50)).toMatchObject({
      paused: true,
      responseIndicators: true,
      changedAtMs: { paused: 200, responseIndicators: 50 },
    });
  });

  it("persists preferences and keeps them across a clear that rejects stale writes", async () => {
    await setPreference(db, "paused", true, 1);
    await setPreference(db, "responseIndicators", true, 1);
    await upsert(complete, 1);
    await addUnmatched(db, { eventId: event(1), epoch: 0, conversationId: "chat" }, 1);
    expect(await clearAll(db, 0, 5)).toMatchObject({
      epoch: 1,
      clearedAtMs: 5,
      paused: true,
      responseIndicators: true,
    });
    expect(await exportRecords(db)).toEqual([]);
    expect((await readSnapshot(db, "chat")).unmatched.any).toBe(false);
    // Late events from before the clear cannot resurrect anything.
    expect(await upsert(complete, 2)).toBe("stale");
    expect(await addUnmatched(db, { eventId: event(2), epoch: 0, conversationId: "chat" }, 1)).toBe(
      "stale",
    );
    expect(await exportRecords(db)).toEqual([]);
    expect(await upsert(complete, 1, { epoch: 1 })).toBe("saved");
    expect(await readSettings(db)).toMatchObject({ epoch: 1, paused: true });
  });
});

describe("privacy boundary", () => {
  it("exports metadata fields only, without storage bookkeeping", async () => {
    await upsert(complete, 1);
    const [record] = await exportRecords(db);
    expect(Object.keys(record!).sort()).toEqual([...Object.keys(base), "impact"].sort());
  });

  it("rebuilds observations from known fields and rejects free text", () => {
    const parsed = parseObservation({
      ...base,
      prompt: "secret prompt",
      replyText: "secret reply",
    });
    expect(parsed).toEqual(base);
    expect(JSON.stringify(parsed)).not.toContain("secret");
    for (const bad of [
      { modelLabel: "x".repeat(65) },
      { modelLabel: "Tell me about <b>my</b> diagnosis" },
      { conversationId: "/c/abc?q=private" },
      { responseId: "has spaces in it" },
      { attemptId: "not-a-uuid" },
      { visibleInputTokensEstimate: -1 },
      { startedAtMs: Number.NaN },
      { status: "done" },
    ])
      expect(parseObservation({ ...base, ...bad })).toBeNull();
    expect(
      parseRequest({
        id: 1,
        type: "upsert",
        revision: 1,
        epoch: 0,
        observation: { ...base, status: "x" },
      }),
    ).toBeNull();
    expect(
      parseRequest({ id: 1, type: "preference", name: "theme", value: true, atMs: 1 }),
    ).toBeNull();
    expect(parseRequest({ id: 1, type: "drop-tables" })).toBeNull();
  });
});
