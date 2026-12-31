const DB_NAME = 'hk-bus-eta-cache-v1';
const STORE_NAME = 'kv';

interface CacheEnvelope<T> {
  key: string;
  value: T;
  expiresAt: number;
  updatedAt: number;
}

const memoryFallback = new Map<string, CacheEnvelope<unknown>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function cacheGet<T>(key: string): Promise<{ value: T; updatedAt: number } | null> {
  const now = Date.now();
  const mem = memoryFallback.get(key);
  if (mem) {
    if (mem.expiresAt > now) {
      return { value: mem.value as T, updatedAt: mem.updatedAt };
    }
    memoryFallback.delete(key);
  }

  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as CacheEnvelope<T> | undefined;
        if (!rec || rec.expiresAt <= now) {
          resolve(null);
          return;
        }
        memoryFallback.set(key, rec);
        resolve({ value: rec.value, updatedAt: rec.updatedAt });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheSet<T>(key: string, value: T, ttlMs: number): Promise<void> {
  const now = Date.now();
  const envelope: CacheEnvelope<T> = {
    key,
    value,
    expiresAt: now + ttlMs,
    updatedAt: now,
  };
  memoryFallback.set(key, envelope);

  const db = await openDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(envelope);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function cacheClearAll(): Promise<void> {
  memoryFallback.clear();
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
