import { describe, expect, it } from "vitest";
import { companyMatchKey } from "../src/company-match.js";
import { countryFilterKeys, jobCountry } from "../src/country.js";

describe("companyMatchKey", () => {
  it.each([
    ["Douglas", "douglas"],
    ["Douglas GmbH & CO. KG", "douglas"],
    ["Octopus Energy Germany GmbH", "octopus energy"],
    ["Octopus Energy Group", "octopus energy"],
    ["Quantum-Systems GmbH", "quantum systems"],
    ["Wolt (DoorDash)", "wolt"],
    ["Code Compass 🧭", "code compass"],
    ["Apple Technology Engineering B.V. & Co. KG", "apple technology engineering"],
    ["Hygi.de GmbH & Co. KG", "hygi"],
    ["Bürkert Fluid Control", "burkert fluid control"],
    ["Straße AG", "strasse"],
  ])("%s -> %s", (name, key) => expect(companyMatchKey(name)).toBe(key));

  it("keeps a name that is only a legal form or region", () => {
    expect(companyMatchKey("AG")).toBe("ag");
    expect(companyMatchKey("Europe GmbH")).toBe("europe");
  });

  it("does not strip legal words in the middle", () => {
    expect(companyMatchKey("Group One Labs")).toBe("group one labs");
  });

  it("is empty for missing names", () => {
    expect(companyMatchKey("")).toBe("");
    expect(companyMatchKey(null)).toBe("");
  });
});

describe("Germany region filter", () => {
  it("includes remote roles", () => {
    expect(countryFilterKeys("germany")).toContain(jobCountry("Remote, Europe"));
    expect(countryFilterKeys("germany")).toContain(jobCountry("Berlin"));
    expect(countryFilterKeys("germany")).not.toContain(jobCountry("Amsterdam"));
  });
});
