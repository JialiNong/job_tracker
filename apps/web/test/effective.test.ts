import { describe, expect, it } from "vitest";
import { parseOverride } from "@/server/effective";

describe("parseOverride (PATCH /api/stats/effective)", () => {
  it("takes count, exclude and null", () => {
    expect(parseOverride("count")).toBe("count");
    expect(parseOverride("exclude")).toBe("exclude");
    expect(parseOverride(null)).toBeNull();
  });

  it("refuses anything else", () => {
    for (const bad of [undefined, "", "COUNT", "include", 1, true, {}, ["count"]]) {
      expect(parseOverride(bad)).toBeUndefined();
    }
  });
});
