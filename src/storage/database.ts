// Promise helpers around IndexedDB. No other module touches raw requests or version numbers.

// One step per schema version: migrations[n] upgrades version n to n + 1. Released steps never change.
export type Migration = (database: IDBDatabase, transaction: IDBTransaction) => void;

export function request<T>(pending: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    pending.onsuccess = () => resolve(pending.result);
    pending.onerror = () => reject(pending.error);
  });
}

// Applies every step above the stored version inside the single upgrade transaction, so a failed
// step rolls the whole upgrade back. A stored version newer than this build fails with VersionError
// and leaves the data untouched.
export function openDatabase(factory: IDBFactory, name: string, migrations: readonly Migration[]) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const opening = factory.open(name, migrations.length);
    opening.onupgradeneeded = (event) => {
      const upgrade = opening.transaction!;
      for (let version = event.oldVersion; version < migrations.length; version++)
        migrations[version]!(opening.result, upgrade);
    };
    opening.onsuccess = () => {
      const database = opening.result;
      // Let a newer build upgrade instead of being blocked by this connection.
      database.onversionchange = () => database.close();
      resolve(database);
    };
    opening.onerror = () => reject(opening.error);
  });
}

// Resolves after commit with the body's result. Any rejection aborts the whole transaction.
export function transaction<T>(
  database: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  body: (transaction: IDBTransaction) => Promise<T>,
) {
  return new Promise<T>((resolve, reject) => {
    const active = database.transaction(stores, mode);
    let result: T;
    active.oncomplete = () => resolve(result);
    active.onerror = () => reject(active.error);
    active.onabort = () => reject(active.error ?? new Error("Transaction aborted"));
    body(active).then(
      (value) => {
        result = value;
      },
      (error: unknown) => {
        reject(error);
        try {
          active.abort();
        } catch {
          // Already finished.
        }
      },
    );
  });
}
