"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { SAVE_KEY, emptySave, readSave, writeSave, type SaveData } from "../progress";

/** The local save, kept in sync across tabs and components (localStorage + a same-tab event). */
const EVENT = "rta-save-change";
function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => e.key === SAVE_KEY && cb();
  window.addEventListener("storage", onStorage);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(EVENT, cb);
  };
}
function snapshot() {
  try {
    return window.localStorage.getItem(SAVE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Returns null until the browser has hydrated (no flash of empty progress), then the save. */
export function useSave(): [SaveData | null, (next: SaveData) => void] {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  const save = useMemo(() => (raw === null ? null : raw ? readSave() : emptySave()), [raw]);
  const set = useCallback((next: SaveData) => {
    writeSave(next);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [save, set];
}
