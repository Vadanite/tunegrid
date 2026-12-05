import type { Cache } from './util';

/** IndexedDB-backed cache for the extension / browser. Falls back to no-ops if IndexedDB is unavailable. */
export class IdbCache implements Cache {
  private db: Promise<IDBDatabase | null>;
  constructor(name = 'tunegrid-cache') {
    this.db = new Promise((resolve) => {
      try {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  async get<T>(ns: string, key: string): Promise<T | undefined> {
    const db = await this.db;
    if (!db) return undefined;
    return new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get(ns + '\u0000' + key);
      r.onsuccess = () => resolve(r.result as T | undefined);
      r.onerror = () => resolve(undefined);
    });
  }
  async set<T>(ns: string, key: string, value: T): Promise<void> {
    const db = await this.db;
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, ns + '\u0000' + key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
}
