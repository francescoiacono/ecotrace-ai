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
    await before.call({ type: "preference", name: "paused", value: true, atMs: 1 });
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

  it("orders preference writes across tabs by when they were chosen", async () => {
    const store = startStore({ indexedDB: factory, profile });
    const a = fakePort(A);
    const b = fakePort(B);
    store.connect(a);
    store.connect(b);
    await b.call({ type: "preference", name: "paused", value: true, atMs: 200 });
    // An older choice from another tab, retried after storage recovered, arrives late.
    const late = await a.call({ type: "preference", name: "paused", value: false, atMs: 100 });
    expect(late.result).toMatchObject({ paused: true, changedAtMs: { paused: 200 } });
    const snapshot = (await a.call({ type: "snapshot", conversationId: null })).result;
    expect(snapshot.settings.paused).toBe(true);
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
    const client = connectStore({
      connect: () => port,
      onChanged() {},
      onStorage() {},
      onReconnect() {},
    });
    const older = client.request({ type: "preference", name: "paused", value: false, atMs: 1 });
    older.catch(() => {});
    port.reply({ id: 1, ok: false, error: "storage-unavailable" });
    const newer = client.request({ type: "preference", name: "paused", value: true, atMs: 2 });
    await expect(older).rejects.toThrow("superseded");
    port.reply({ id: 2, ok: true, result: { epoch: 0, paused: true, responseIndicators: false } });
    await newer;
    await tick(2_100);
    // The older value was never resent after the newer one.
    expect(port.sent.map((m) => m.value)).toEqual([false, true]);
    client.dispose();
  });

  it("reports every reconnection, even with nothing pending, so the page refreshes", async () => {
    const drops: (() => void)[] = [];
    let reconnects = 0;
    const client = connectStore({
      connect: () => ({
        postMessage() {},
        disconnect() {},
        onMessage: { addListener() {} },
        onDisconnect: { addListener: (listener: () => void) => drops.push(listener) },
      }),
      onChanged() {},
      onStorage() {},
      onReconnect: () => reconnects++,
    });
    expect(reconnects).toBe(0);
    drops.at(-1)!();
    await tick(10);
    expect(reconnects).toBe(1);
    drops.at(-1)!();
    await tick(300);
    expect(reconnects).toBe(2);
    client.dispose();
  });

  it("rejects requests once the extension can no longer be reached", async () => {
    const client = connectStore({
      connect: () => {
        throw new Error("Extension context invalidated.");
      },
      onChanged() {},
      onStorage() {},
      onReconnect() {},
    });
    await expect(client.request({ type: "export" })).rejects.toThrow("closed");
  });
});

describe("content session", () => {
  // Replies are scripted per request type. A type without a reply never answers, like a store
  // that keeps failing and retrying.
  function fakeStore() {
    const requests: Request[] = [];
    const replies: Partial<Record<Request["type"], (message: any) => unknown>> = {};
    return {
      requests,
      replies,
      request(message: Request) {
        requests.push(message);
        const reply = replies[message.type];
        return reply ? Promise.resolve().then(() => reply(message)) : new Promise(() => {});
      },
      dispose() {},
    };
  }
  const settings = (epoch: number, changes: Record<string, unknown> = {}) => ({
    epoch,
    clearedAtMs: 0,
    paused: false,
    responseIndicators: false,
    changedAtMs: { paused: 0, responseIndicators: 0 },
    ...changes,
  });
  const snapshotOf = (value: ReturnType<typeof settings>) => ({
    settings: value,
    records: [],
    unmatched: { conversation: 0, unidentified: 0, any: false },
    hasRecords: false,
  });
  function session(store: ReturnType<typeof fakeStore>, clock = { now: 100 }) {
    const events = {
      preferences: [] as unknown[],
      cleared: [] as boolean[],
      discarded: [] as string[],
    };
    const created = createSession({
      store: store as never,
      profile,
      now: () => clock.now,
      onChange() {},
      onPreferences: (next) => events.preferences.push(next),
      onCleared: (cancel) => events.cleared.push(cancel),
      onDiscard: (id) => events.discarded.push(id),
    });
    return Object.assign(created, { events, clock });
  }
  const upserts = (store: ReturnType<typeof fakeStore>) =>
    store.requests.filter((r) => r.type === "upsert") as Extract<Request, { type: "upsert" }>[];
  const later = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  it("stamps attempts with the epoch, and drops them for good when another tab clears", async () => {
    const store = fakeStore();
    store.replies.snapshot = () => snapshotOf(settings(0));
    store.replies.upsert = () => "saved";
    const page = session(store);
    // Observed before the store answered: saved once the epoch is known.
    page.observe(observation);
    page.load("chat");
    await tick();
    expect(upserts(store)).toMatchObject([{ epoch: 0, revision: 1 }]);
    page.changed(settings(1, { clearedAtMs: 50 }));
    expect(page.events.cleared).toEqual([true]);
    expect(page.view().records).toEqual([]);
    // The cancelled attempt's final event arrives late and must not come back.
    page.observe({ ...observation, status: "unknown", endedAtMs: 3 });
    expect(page.view().records).toEqual([]);
    expect(upserts(store)).toHaveLength(1);
  });

  it("fails closed: stays paused while the saved pause state is unknown", async () => {
    const store = fakeStore();
    const page = session(store);
    page.load("chat");
    page.unreachable();
    // Never automatically resumed. The user may have paused tracking earlier.
    expect(page.events.preferences).toEqual([]);
    expect(page.view()).toMatchObject({ storage: "unavailable", settingsKnown: false });
    // Resuming is the user's explicit choice and applies to this page at once.
    page.clock.now = 200;
    page.setPreference("paused", false);
    expect(page.events.preferences).toEqual([{ paused: false, responseIndicators: false }]);
    expect(store.requests.at(-1)).toMatchObject({ type: "preference", value: false, atMs: 200 });
  });

  it("keeps a newer choice made here, but yields to a newer one from another tab", async () => {
    const store = fakeStore();
    const page = session(store, { now: 300 });
    page.changed(
      settings(0, { paused: true, changedAtMs: { paused: 100, responseIndicators: 0 } }),
    );
    page.setPreference("paused", false);
    // A snapshot from before this choice was saved does not undo it.
    page.changed(
      settings(0, { paused: true, changedAtMs: { paused: 100, responseIndicators: 0 } }),
    );
    expect(page.events.preferences.at(-1)).toMatchObject({ paused: false });
    // Another tab chose after this one: its choice wins here too.
    page.changed(
      settings(0, { paused: true, changedAtMs: { paused: 400, responseIndicators: 0 } }),
    );
    expect(page.events.preferences.at(-1)).toMatchObject({ paused: true });
  });

  it("drops data observed with an unknown epoch from before another tab's clear", async () => {
    const store = fakeStore();
    store.replies.upsert = () => "saved";
    const page = session(store);
    page.load("chat");
    page.unreachable();
    page.setPreference("paused", false);
    // Observed while the store was unreachable: one before the other tab's clear, one after.
    page.observe({ ...observation, startedAtMs: 40 });
    page.observe({ ...done, attemptId: later, startedAtMs: 60 });
    page.unmatched("chat");
    expect(upserts(store)).toEqual([]);
    store.replies.snapshot = () => snapshotOf(settings(3, { clearedAtMs: 50 }));
    page.load("chat");
    await tick();
    await tick();
    expect(page.events.discarded).toEqual([attempt]);
    expect(upserts(store)).toMatchObject([{ epoch: 3, observation: { attemptId: later } }]);
    // The unmatched action was recorded at 100, after the clear, so it is kept.
    expect(store.requests.filter((r) => r.type === "unmatched")).toMatchObject([{ epoch: 3 }]);
    page.observe({ ...observation, status: "complete", startedAtMs: 40 });
    expect(page.view().records.map((r) => r.attemptId)).toEqual([later]);
  });

  it("shows a clear as pending while storage fails, and as failed if it cannot be sent", async () => {
    const store = fakeStore();
    store.replies.snapshot = () => ({
      ...snapshotOf(settings(0)),
      records: [{ ...done, impact: {} }],
      hasRecords: true,
    });
    const page = session(store);
    page.load("chat");
    await tick();
    await tick();
    void page.clear();
    // The store has not confirmed: the saved record still exists and is still shown.
    expect(page.view()).toMatchObject({ clearing: "pending", hasRecords: true });
    expect(page.view().records).toHaveLength(1);
    expect(store.requests.at(-1)).toMatchObject({ type: "clear", epoch: 0, requestedAtMs: 100 });

    const unreachable = fakeStore();
    unreachable.replies.clear = () => Promise.reject(new Error("closed"));
    const other = session(unreachable);
    await other.clear();
    expect(other.view().clearing).toBe("failed");
  });

  it("keeps attempts started after a pending clear, without cancelling them when it lands", async () => {
    const store = fakeStore();
    store.replies.snapshot = () => snapshotOf(settings(0));
    store.replies.upsert = () => "saved";
    const page = session(store);
    page.load("chat");
    await tick();
    await tick();
    let land: (value: unknown) => void = () => {};
    store.replies.clear = () => new Promise((resolve) => (land = resolve));
    const clearing = page.clear();
    await tick();
    page.clock.now = 150;
    page.observe({ ...observation, attemptId: later, startedAtMs: 150 });
    expect(upserts(store)).toEqual([]);
    expect(page.view().unsaved.total).toBe(1);
    store.replies.snapshot = () => snapshotOf(settings(1, { clearedAtMs: 100 }));
    land(settings(1, { clearedAtMs: 100 }));
    await clearing;
    await tick();
    // Cancelled once at the click, not again when the clear lands.
    expect(page.events.cleared).toEqual([true, false]);
    expect(upserts(store)).toMatchObject([{ epoch: 1, observation: { attemptId: later } }]);
    await tick();
    expect(page.view()).toMatchObject({ clearing: "idle", unsaved: { total: 0 } });
  });

  it("counts unsaved records apart from saved ones and refreshes after reconnecting", async () => {
    const store = fakeStore();
    store.replies.snapshot = () => snapshotOf(settings(0));
    const page = session(store);
    page.load("chat");
    await tick();
    await tick();
    // The upsert gets no reply, as while the store keeps failing.
    page.observe(done);
    expect(page.view().unsaved).toEqual({ conversation: 1, total: 1 });
    const snapshots = () => store.requests.filter((r) => r.type === "snapshot").length;
    const before = snapshots();
    page.reconnected();
    expect(snapshots()).toBe(before + 1);
  });

  it("drops a record the store reports as stale", async () => {
    const store = fakeStore();
    store.replies.upsert = () => "stale";
    store.replies.snapshot = () => snapshotOf(settings(0));
    const page = session(store);
    page.load("chat");
    await tick();
    await tick();
    page.observe(done);
    await tick();
    await tick();
    expect(page.view().records).toEqual([]);
  });
});
