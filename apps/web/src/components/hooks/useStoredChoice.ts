"use client";
import { useSyncExternalStore } from "react";

/* Same-tab writes notify these listeners; other tabs arrive as "storage" events. */
const listeners = new Set<() => void>();
/* Fallback when localStorage is blocked (private mode): the choice still holds for this visit. */
const memory = new Map<string, string>();

export function subscribeChoices(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readRaw(key: string): string | null {
  try {
    const stored = localStorage.getItem(key);
    if (stored !== null) return stored;
  } catch { /* storage blocked */ }
  return memory.get(key) ?? null;
}

/** The stored choice, or `fallback` when nothing (or an unknown value) is stored. */
export function readChoice<T extends string>(raw: string | null, fallback: T, options: readonly T[]): T {
  return options.includes(raw as T) ? (raw as T) : fallback;
}

/** Remember a choice (memory first, so blocked storage still works) and notify this tab. */
export function writeChoice(key: string, value: string) {
  memory.set(key, value);
  try { localStorage.setItem(key, value); } catch { /* blocked: memory keeps it */ }
  listeners.forEach((notify) => notify());
}

/** For tests: the stored string as the hook would see it. */
export const readStoredChoice = readRaw;

/**
 * A small choice remembered per browser (List / Cards, en / zh).
 * Server and first render use `fallback`, so hydration matches.
 */
export function useStoredChoice<T extends string>(key: string, fallback: T, options: readonly T[]) {
  const raw = useSyncExternalStore(subscribeChoices, () => readRaw(key), () => null);
  const value = readChoice(raw, fallback, options);
  const setValue = (next: T) => writeChoice(key, next);
  return [value, setValue] as const;
}
