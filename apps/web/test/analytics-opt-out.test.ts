import { describe, expect, it } from "vitest";
import { applyOptOutParam, isOptedOut } from "@/lib/analytics-opt-out";

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("analytics opt-out", () => {
  it("counts visits by default", () => {
    const store = memoryStore();
    applyOptOutParam("?status=applied", store);
    expect(isOptedOut(store)).toBe(false);
  });

  it("stays opted out on later visits, until ?notrack=0", () => {
    const store = memoryStore();
    applyOptOutParam("?notrack=1", store);
    applyOptOutParam("", store);
    expect(isOptedOut(store)).toBe(true);
    applyOptOutParam("?notrack=0", store);
    expect(isOptedOut(store)).toBe(false);
  });
});
