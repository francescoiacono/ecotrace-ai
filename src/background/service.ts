import type { QueryAverageProfile } from "../estimation/profile";
import {
  parseRequest,
  sessionPattern,
  type Changed,
  type Reply,
  type Request,
} from "../messaging/protocol";
import { openDatabase } from "../storage/database";
import {
  addUnmatched,
  clearAll,
  closeInterrupted,
  exportRecords,
  readSettings,
  readSnapshot,
  setPreference,
  upsertObservation,
} from "../storage/repository";
import { databaseName, migrations } from "../storage/schema";

// The subset of a runtime port this service uses, so tests can supply plain objects.
export interface Port {
  name: string;
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

interface Options {
  indexedDB: IDBFactory;
  profile: QueryAverageProfile;
  // A port that disconnected this long ago, or a worker this young, may still be reconnecting.
  graceMs?: number;
  now?: () => number;
}

// Owns the database. Requests from all tabs run one at a time in arrival order, so a read issued
// after a write on the same port always sees it. Every successful write is broadcast.
export function startStore({ indexedDB, profile, graceMs = 5_000, now = Date.now }: Options) {
  const startedAt = now();
  const sessions = new Map<Port, string>();
  let opening: Promise<IDBDatabase> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let sweep: ReturnType<typeof setTimeout> | undefined;

  // A failed open is retried on the next request rather than cached.
  function database() {
    opening ??= openDatabase(indexedDB, databaseName, migrations).catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
    return opening;
  }

  function run<T>(task: (database: IDBDatabase) => Promise<T>) {
    const next = queue.then(async () => task(await database()));
    // A closed or broken handle is replaced on the next request rather than reused.
    queue = next.catch(() => {
      opening = undefined;
    });
    return next;
  }

  function broadcast(settings: Changed["settings"]) {
    const message: Changed = { type: "changed", settings };
    for (const port of sessions.keys()) {
      try {
        port.postMessage(message);
      } catch {
        sessions.delete(port);
      }
    }
  }

  async function changed() {
    broadcast(await run(readSettings));
  }

  function live(session: string) {
    return [...sessions.values()].includes(session);
  }

  function scheduleSweep() {
    clearTimeout(sweep);
    sweep = setTimeout(() => void closeStale(), graceMs + 500);
  }

  async function closeStale() {
    if (now() - startedAt < graceMs) return scheduleSweep();
    try {
      const closed = await run((db) => closeInterrupted(db, live, now() - graceMs, profile));
      if (closed) await changed();
    } catch {
      // Storage is unavailable. Try again later with the same checks.
      scheduleSweep();
    }
  }

  async function handle(message: Request, session: string): Promise<unknown> {
    switch (message.type) {
      case "snapshot":
        return run((db) => readSnapshot(db, message.conversationId));
      case "export":
        return run(exportRecords);
      case "upsert": {
        const { revision, epoch, observation } = message;
        const result = await run((db) =>
          upsertObservation(db, { session, revision, epoch, observation }, profile, now()),
        );
        if (result === "saved") await changed();
        return result;
      }
      case "unmatched": {
        const result = await run((db) => addUnmatched(db, message, now()));
        if (result === "saved") await changed();
        return result;
      }
      case "clear": {
        const settings = await run((db) => clearAll(db, message.epoch, message.requestedAtMs));
        broadcast(settings);
        return settings;
      }
      case "preference": {
        const settings = await run((db) =>
          setPreference(db, message.name, message.value, message.atMs),
        );
        broadcast(settings);
        return settings;
      }
    }
  }

  function connect(port: Port) {
    if (!sessionPattern.test(port.name)) return;
    const session = port.name;
    sessions.set(port, session);
    port.onDisconnect.addListener(() => {
      sessions.delete(port);
      scheduleSweep();
    });
    port.onMessage.addListener(async (raw) => {
      const message = parseRequest(raw);
      if (!message) {
        const id =
          typeof (raw as { id?: unknown })?.id === "number" ? (raw as { id: number }).id : -1;
        return reply(port, { id, ok: false, error: "invalid" });
      }
      try {
        const result = await handle(message, session);
        reply(port, { id: message.id, ok: true, result } as Reply);
      } catch {
        reply(port, { id: message.id, ok: false, error: "storage-unavailable" });
      }
    });
  }

  // Open attempts left by pages that went away while the worker was stopped.
  scheduleSweep();
  return { connect, closeStale };
}

function reply(port: Port, message: Reply) {
  try {
    port.postMessage(message);
  } catch {
    // The page went away. Its writes are idempotent and are resent on reconnect.
  }
}
