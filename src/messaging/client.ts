import type { Changed, Reply, Request, Results } from "./protocol";

export interface ClientPort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

interface Pending {
  message: Request;
  write: boolean;
  resolve(result: unknown): void;
  reject(error: Error): void;
}

const writes = new Set<Request["type"]>(["upsert", "unmatched", "preference", "clear"]);

// Keeps one port to the background. A stopped worker disconnects it: the client reconnects and
// resends every unanswered request in its original order. Writes are idempotent, so a resend is
// safe. A write the store could not save is retried with backoff until it succeeds. Broadcasts
// sent while disconnected are lost, so every reconnection is reported to refresh state.
export function connectStore({
  connect,
  onChanged,
  onStorage,
  onReconnect,
}: {
  connect: () => ClientPort;
  onChanged: (message: Changed) => void;
  onStorage: (available: boolean) => void;
  onReconnect: () => void;
}) {
  const pending = new Map<number, Pending>();
  const failing = new Set<number>();
  let port: ClientPort | undefined;
  let nextId = 1;
  let backoff = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let connected = false;

  function send(id: number, entry: Pending) {
    try {
      port?.postMessage({ id, ...entry.message });
    } catch {
      // Resent after reconnect.
    }
  }

  function open() {
    if (closed) return;
    try {
      port = connect();
    } catch {
      // The extension was reloaded or removed. This page can no longer reach it.
      return dispose();
    }
    port.onMessage.addListener(receive);
    port.onDisconnect.addListener(() => {
      port = undefined;
      clearTimeout(timer);
      timer = setTimeout(open, backoff);
      backoff = Math.min(Math.max(backoff * 2, 250), 30_000);
    });
    for (const [id, entry] of pending) send(id, entry);
    if (connected) onReconnect();
    connected = true;
  }

  function receive(raw: unknown) {
    backoff = 0;
    const message = raw as Reply | Changed;
    if ("type" in message) return onChanged(message);
    const entry = pending.get(message.id);
    if (!entry) return;
    if (message.ok) {
      pending.delete(message.id);
      if (failing.delete(message.id) && !failing.size) onStorage(true);
      return entry.resolve(message.result);
    }
    if (!entry.write || message.error === "invalid") {
      pending.delete(message.id);
      failing.delete(message.id);
      return entry.reject(new Error(message.error));
    }
    if (!failing.size) onStorage(false);
    failing.add(message.id);
    setTimeout(() => pending.has(message.id) && send(message.id, entry), 2_000);
  }

  function request<T extends Request>(message: T) {
    return new Promise<Results[T["type"]]>((resolve, reject) => {
      if (closed) return reject(new Error("closed"));
      // A newer choice for a preference supersedes any older one still waiting or retrying.
      if (message.type === "preference")
        for (const [id, entry] of pending)
          if (entry.message.type === "preference" && entry.message.name === message.name) {
            pending.delete(id);
            if (failing.delete(id) && !failing.size) onStorage(true);
            entry.reject(new Error("superseded"));
          }
      const id = nextId++;
      const entry: Pending = {
        message,
        write: writes.has(message.type),
        resolve: resolve as (result: unknown) => void,
        reject,
      };
      pending.set(id, entry);
      send(id, entry);
    });
  }

  function dispose() {
    closed = true;
    clearTimeout(timer);
    port?.disconnect();
    port = undefined;
    for (const entry of pending.values()) entry.reject(new Error("closed"));
    pending.clear();
  }

  open();
  return { request, dispose };
}
