import { describe, expect, it } from "vitest";
import { EMPTY_JD_ALERT_THRESHOLD, emptyJdAlert } from "../src/scraper-stats.js";

describe("emptyJdAlert", () => {
  it("stays quiet up to the threshold", () => {
    expect(emptyJdAlert("LinkedIn", 0)).toBeNull();
    expect(emptyJdAlert("LinkedIn", EMPTY_JD_ALERT_THRESHOLD)).toBeNull();
  });

  it("warns once the lane saves more empty JDs than the threshold", () => {
    const text = emptyJdAlert("LinkedIn", EMPTY_JD_ALERT_THRESHOLD + 1);
    expect(text).toContain("LinkedIn");
    expect(text).toContain(`${EMPTY_JD_ALERT_THRESHOLD + 1} jobs saved without a JD`);
  });

  it("honours a custom threshold", () => {
    expect(emptyJdAlert("Indeed", 3, 2)).toContain("Indeed: 3 jobs");
    expect(emptyJdAlert("Indeed", 2, 2)).toBeNull();
  });
});
