// Almacenamiento local en el celular (IndexedDB).
// - kv: valores sueltos (sesión abierta, temporizador).
// - queue: cambios que todavía no llegaron a Supabase, en orden.

const DB_NAME = 'hat3';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(storeName, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    const req = fn(store);
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const kvGet = (key) => run('kv', 'readonly', (s) => s.get(key));
export const kvSet = (key, value) => run('kv', 'readwrite', (s) => s.put(value, key));
export const kvDelete = (key) => run('kv', 'readwrite', (s) => s.delete(key));

export const queueAdd = (op) => run('queue', 'readwrite', (s) => s.add(op));
export const queueAll = () => run('queue', 'readonly', (s) => s.getAll());
export const queuePut = (op) => run('queue', 'readwrite', (s) => s.put(op));
export const queueDelete = (seq) => run('queue', 'readwrite', (s) => s.delete(seq));
