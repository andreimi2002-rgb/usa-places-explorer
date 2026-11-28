/**
 * Save slots for America 360: Life. IndexedDB when available (lives grow large), with a localStorage fallback.
 * Records keep the raw JSON so a damaged save can still be exported instead of being lost.
 */
export type SaveRecord = { id: string; updatedAt: number; life: unknown };

const DB = "a360-life";
const STORE = "saves";
const LEGACY_KEY = "a360-life-v1";
const FALLBACK_KEY = "a360-saves";
const CURRENT_KEY = "a360-current-slot";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const r = run(db.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function readFallback(): Record<string, SaveRecord> {
  try {
    return JSON.parse(window.localStorage.getItem(FALLBACK_KEY) ?? "{}") as Record<string, SaveRecord>;
  } catch {
    return {};
  }
}
function writeFallback(all: Record<string, SaveRecord>) {
  try {
    window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(all));
  } catch {
    /* storage full or unavailable */
  }
}

export async function listSaves(): Promise<SaveRecord[]> {
  const db = await openDb();
  const all = db ? await tx(db, "readonly", (s) => s.getAll() as IDBRequest<SaveRecord[]>).catch(() => []) : Object.values(readFallback());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function putSave(id: string, life: unknown): Promise<void> {
  const rec: SaveRecord = { id, updatedAt: Date.now(), life };
  const db = await openDb();
  if (db) await tx(db, "readwrite", (s) => s.put(rec)).catch(() => undefined);
  else writeFallback({ ...readFallback(), [id]: rec });
}
export async function deleteSave(id: string): Promise<void> {
  const db = await openDb();
  if (db) await tx(db, "readwrite", (s) => s.delete(id)).catch(() => undefined);
  else {
    const all = readFallback();
    delete all[id];
    writeFallback(all);
  }
}
/** Move the single save of earlier versions into a slot (once). */
export async function migrateLegacy(): Promise<void> {
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY);
    if (!raw) return;
    await putSave(newSlotId(), JSON.parse(raw));
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* leave the legacy save where it is */
  }
}
export const newSlotId = () => `life-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
export function getCurrentSlot(): string | null {
  try {
    return window.localStorage.getItem(CURRENT_KEY);
  } catch {
    return null;
  }
}
export function setCurrentSlot(id: string | null) {
  try {
    if (id) window.localStorage.setItem(CURRENT_KEY, id);
    else window.localStorage.removeItem(CURRENT_KEY);
  } catch {
    /* ignore */
  }
}
export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
