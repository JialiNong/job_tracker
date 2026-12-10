import { afterEach, describe, expect, it, vi } from "vitest";
import { readChoice, readStoredChoice, subscribeChoices, writeChoice } from "@/components/hooks/useStoredChoice";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

function blockedStorage() {
  return {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("SecurityError"); },
  };
}

function stubBrowser(storage: object) {
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
}

afterEach(() => vi.unstubAllGlobals());

describe("readChoice", () => {
  it("returns a known stored value", () => {
    expect(readChoice("cards", "compact", ["compact", "cards"])).toBe("cards");
  });

  it("falls back when nothing or an unknown value is stored", () => {
    expect(readChoice(null, "compact", ["compact", "cards"])).toBe("compact");
    expect(readChoice("grid", "compact", ["compact", "cards"])).toBe("compact");
  });
});

describe("writeChoice", () => {
  it("persists to localStorage and notifies same-tab subscribers", () => {
    stubBrowser(fakeStorage());
    const onChange = vi.fn();
    const stop = subscribeChoices(onChange);
    writeChoice("test-layout", "cards");
    expect(localStorage.getItem("test-layout")).toBe("cards");
    expect(readStoredChoice("test-layout")).toBe("cards");
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    writeChoice("test-layout", "compact");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("keeps the choice for this visit when localStorage is blocked", () => {
    stubBrowser(blockedStorage());
    writeChoice("test-lang", "zh");
    expect(readStoredChoice("test-lang")).toBe("zh");
  });
});
