import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { Observation } from "../src/domain/contracts";
import { startStore, type Port } from "../src/background/service";
import { createSession } from "../src/content/session";
import { connectStore, type ClientPort } from "../src/messaging/client";
import { june2025Baseline as profile } from "../src/estimation/profile";
import type { Request } from "../src/messaging/protocol";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const attempt = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const observation: Observation = {
  attemptId: attempt,
  conversationId: "chat",
  action: "send",
  durationMs: null,
  tokenMethod: "visible-chars-v1",
  provider: "chatgpt",
  modelSource: null,
  modelLabel: null,
  responseId: null,
  startedAtMs: 1,
  endedAtMs: null,
  evidence: "generation-control",
  status: "streaming",
  modality: "text",
  visibleInputTokensEstimate: null,
  visibleOutputTokensEstimate: null,
};
const done = { ...observation, status: "complete", endedAtMs: 2, durationMs: 1 } as const;
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function fakePort(name: string) {
  let receive: (message: unknown) => void = () => {};
  let close: () => void = () => {};
  const port = {
    name,
    sent: [] as any[],
    postMessage(message: unknown) {
      port.sent.push(message);
    },
    onMessage: { addListener: (listener: typeof receive) => (receive = listener) },
    onDisconnect: { addListener: (listener: typeof close) => (close = listener) },
    disconnect: () => close(),
    nextId: 1,
    async call(message: Request | Record<string, unknown>) {
      const id = port.nextId++;
      receive({ id, ...message });
      for (let i = 0; i < 200; i++) {
        const reply = port.sent.find((m) => m.id === id);
        if (reply) return reply;
        await tick();
      }
      throw new Error("no reply");
    },
    changes: () => port.sent.filter((m) => m.type === "changed").length,
  };
  return port satisfies Port;
}

// A factory whose open fails until repaired, like a blocked or corrupt database.
function breakable(real: IDBFactory) {
  const state = { broken: true };
  const factory = {
    open(...args: Parameters<IDBFactory["open"]>) {
      if (!state.broken) return real.open(...args);
      const failing = { error: new DOMException("Synthetic failure", "UnknownError") } as {
        error: DOMException;
        onerror?: () => void;
      };
      setTimeout(() => failing.onerror?.());
      return failing;
    },
  } as unknown as IDBFactory;
  return { factory, state };
}

let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
});

describe("background store", () => {
  it("serializes writes and reads across tabs and broadcasts every saved change", async () => {
    const store = startStore({ indexedDB: factory, profile });
    const a = fakePort(A);
    const b = fakePort(B);
    store.connect(a);
    store.connect(b);
    expect((await a.call({ type: "upsert", revision: 1, epoch: 0, observation })).result).toBe(
      "saved",
    );
    expect(
      (await a.call({ type: "upsert", revision: 2, epoch: 0, observation: done })).result,
    ).toBe("saved");
    // A replayed lifecycle event is acknowledged without another broadcast.
    expect(
      (await a.call({ type: "upsert", revision: 2, epoch: 0, observation: done })).result,
    ).toBe("duplicate");
    expect(b.changes()).toBe(2);
    const snapshot = (await b.call({ type: "snapshot", conversationId: "chat" })).result;
    expect(snapshot.records).toMatchObject([{ attemptId: attempt, status: "complete" }]);
    // Another tab cannot write to an attempt it does not own.
    expect((await b.call({ type: "upsert", revision: 9, epoch: 0, observation })).result).toBe(
      "rejected",
    );
  });

  it("rejects malformed messages and ignores ports without a session name", async () => {
    const store = startStore({ indexedDB: factory, profile });
    const a = fakePort(A);
    store.connect(a);
    expect(
      await a.call({
        type: "upsert",
        revision: 1,
        epoch: 0,
        observation: { ...observation, prompt: 1, status: "?" },
      }),
    ).toEqual({
      id: 1,
      ok: false,
      error: "invalid",
    });
    const stranger = fakePort("not-a-session");
    store.connect(stranger);
    await expect(stranger.call({ type: "export" })).rejects.toThrow("no reply");
  });

  it("reports storage failure, then recovers once the database opens", async () => {
    const { factory: broken, state } = breakable(factory);
    const store = startStore({ indexedDB: broken, profile });
    const a = fakePort(A);
    store.connect(a);
    expect(
      await a.call({ type: "upsert", revision: 1, epoch: 0, observation: done }),
    ).toMatchObject({
      ok: false,
      error: "storage-unavailable",
    });
    state.broken = false;
    expect(
      (await a.call({ type: "upsert", revision: 1, epoch: 0, observation: done })).result,
    ).toBe("saved");
    expect((await a.call({ type: "export" })).result).toHaveLength(1);
  });

  it("closes a departed page's open attempt after the grace period", async () => {
    const store = startStore({ indexedDB: factory, profile, graceMs: 20 });
    const a = fakePort(A);
    const b = fakePort(B);
    store.connect(a);
    store.connect(b);
    await a.call({ type: "upsert", revision: 1, epoch: 0, observation });
    a.disconnect();
    await tick(700);
    expect(b.changes()).toBe(2);
    const [record] = (await b.call({ type: "export" })).result;
    expect(record).toMatchObject({
      status: "unknown",
      impact: { exclusion: "unconfirmed-completion" },
    });
  });

  it("survives a worker restart: data persists and a reconnecting page keeps its attempt", async () => {
    const first = startStore({ indexedDB: factory, profile, graceMs: 5_000 });
    const before = fakePort(A);
    first.connect(before);
    await before.call({ type: "upsert", revision: 1, epoch: 0, observation });
    await before.call({ type: "preference", name: "paused", value: true });
    // A stopped worker runs no more handlers or timers. Its replacement opens the same database.
    const restarted = startStore({ indexedDB: factory, profile, graceMs: 20 });
    const after = fakePort(A);
    restarted.connect(after);
    await tick(700);
    const snapshot = (await after.call({ type: "snapshot", conversationId: "chat" })).result;
    expect(snapshot.settings.paused).toBe(true);
    expect(snapshot.records).toMatchObject([{ status: "streaming" }]);
    expect(
      (await after.call({ type: "upsert", revision: 2, epoch: 0, observation: done })).result,
    ).toBe("saved");
  });

  it("retries the interrupted-attempt sweep after a storage failure", async () => {
    // A page saved an open attempt, then the worker restarted while storage was failing.
    const before = startStore({ indexedDB: factory, profile, graceMs: 5_000 });
    const a = fakePort(A);
    before.connect(a);
    await a.call({ type: "upsert", revision: 1, epoch: 0, observation });
    const { factory: broken, state } = breakable(factory);
    startStore({ indexedDB: broken, profile, graceMs: 20 });
    await tick(700);
    state.broken = false;
    await tick(700);
    const [record] = (await a.call({ type: "export" })).result;
    expect(record).toMatchObject({ status: "unknown" });
  });
});

describe("content store client", () => {
  function clientPort() {
    let receive: (message: unknown) => void = () => {};
    const port = {
      sent: [] as any[],
      postMessage: (message: unknown) => port.sent.push(message),
      disconnect() {},
      onMessage: { addListener: (listener: typeof receive) => (receive = listener) },
      onDisconnect: { addListener() {} },
      reply: (message: unknown) => receive(message),
    };
    return port satisfies ClientPort;
  }

  it("lets a newer preference choice supersede an older one that is still retrying", async () => {
    const port = clientPort();
    const client = connectStore({ connect: () => port, onChanged() {}, onStorage() {} });
    const older = client.request({ type: "preference", name: "paused", value: false });
    older.catch(() => {});
    port.reply({ id: 1, ok: false, error: "storage-unavailable" });
    const newer = client.request({ type: "preference", name: "paused", value: true });
    await expect(older).rejects.toThrow("superseded");
    port.reply({ id: 2, ok: true, result: { epoch: 0, paused: true, responseIndicators: false } });
    await newer;
    await tick(2_100);
    // The older value was never resent after the newer one.
    expect(port.sent.map((m) => m.value)).toEqual([false, true]);
    client.dispose();
  });

  it("rejects requests once the extension can no longer be reached", async () => {
    const client = connectStore({
      connect: () => {
        throw new Error("Extension context invalidated.");
      },
      onChanged() {},
      onStorage() {},
    });
    await expect(client.request({ type: "export" })).rejects.toThrow("closed");
  });
});

describe("content session", () => {
  function fakeStore() {
    const requests: Request[] = [];
    const replies: Partial<Record<Request["type"], (message: any) => unknown>> = {};
    return {
      requests,
      replies,
      request(message: Request) {
        requests.push(message);
        const reply = replies[message.type];
        return reply ? Promise.resolve(reply(message)) : new Promise(() => {});
      },
      dispose() {},
    };
  }
  const settings = (epoch: number) => ({ epoch, paused: false, responseIndicators: false });
  const empty = (epoch: number) => ({
    settings: settings(epoch),
    records: [],
    unmatched: { conversation: 0, unidentified: 0, any: false },
    hasRecords: false,
  });

  it("stamps attempts with the epoch, and drops them for good when another tab clears", async () => {
    const store = fakeStore();
    store.replies.snapshot = () => empty(0);
    store.replies.upsert = () => "saved";
    let cleared = 0;
    const session = createSession({
      store: store as never,
      profile,
      onChange() {},
      onPreferences() {},
      onCleared: () => cleared++,
    });
    // Observed before the store answered: saved once the epoch is known.
    session.observe(observation);
    session.load("chat");
    await tick();
    expect(store.requests.filter((r) => r.type === "upsert")).toMatchObject([
      { epoch: 0, revision: 1 },
    ]);
    session.changed(settings(1));
    expect(cleared).toBe(1);
    expect(session.view().records).toEqual([]);
    // The cancelled attempt's final event arrives late and must not come back.
    session.observe({ ...observation, status: "unknown", endedAtMs: 3 });
    expect(session.view().records).toEqual([]);
    expect(store.requests.filter((r) => r.type === "upsert")).toHaveLength(1);
  });

  it("drops a record the store reports as stale, and falls back to defaults when unreachable", async () => {
    const store = fakeStore();
    store.replies.upsert = () => "stale";
    let preferences: unknown;
    const session = createSession({
      store: store as never,
      profile,
      onChange() {},
      onPreferences: (next) => (preferences = next),
      onCleared() {},
    });
    session.load("chat");
    session.unreachable();
    expect(preferences).toEqual({ paused: false, responseIndicators: false });
    expect(session.view().storage).toBe("unavailable");
    session.observe(done);
    expect(session.view().records).toHaveLength(1);
    store.replies.snapshot = () => empty(0);
    session.load("chat");
    await tick();
    await tick();
    expect(session.view().records).toEqual([]);
  });
});
