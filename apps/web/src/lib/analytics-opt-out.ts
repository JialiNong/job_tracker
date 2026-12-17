/**
 * Keeps the owner's own visits out of the demo's Web Analytics.
 * Open the demo once with ?notrack=1 in each browser to exclude it
 * (?notrack=0 counts it again). The choice is stored in that browser.
 */
const KEY = "analytics-opt-out";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Save the choice when the page was opened with ?notrack=1 or ?notrack=0. */
export function applyOptOutParam(search: string, store: Store): void {
  const value = new URLSearchParams(search).get("notrack");
  if (value === "1") store.setItem(KEY, "1");
  if (value === "0") store.removeItem(KEY);
}

export function isOptedOut(store: Store): boolean {
  return store.getItem(KEY) === "1";
}
