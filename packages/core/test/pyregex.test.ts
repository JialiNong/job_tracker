/**
 * pyRegex's one-sided \b shortcut must match exactly where the general
 * two-sided Unicode boundary matches (it exists only for speed).
 */
import { describe, expect, it } from "vitest";
import { pyRegex, unicodeBoundaries } from "../src/index.js";

const W = "[\\p{L}\\p{N}_]";
const GENERAL = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
const reference = (pattern: string, ignoreCase: boolean) =>
  new RegExp(pattern.replace(/(?<!\\)((?:\\\\)*)\\b/g, (_m, s: string) => `${s}${GENERAL}`), ignoreCase ? "giu" : "gu");

const PATTERNS: [string, boolean][] = [
  ["\\bReact(?:\\.?js)?\\b(?!\\s*Native)", true],
  ["\\bPostgre(?:SQL|s)\\b", true],
  ["ASP\\.NET|\\.NET\\b|\\bdotnet\\b|\\bC#", false],
  ["\\b(?:MS\\s?)?SQL Server\\b|\\bMSSQL\\b|\\bT-SQL\\b", true],
  ["\\bFly\\.io\\b", true],
  ["\\bDigital\\s?Ocean\\b", true],
  ["\\b(remote|home\\s?office|work from home|wfh)\\b", false],
  ["\\bs?ql\\b", false], // optional first letter: must not take the shortcut
  ["\\ba*b\\b", false],
  ["\\bx{0,2}y\\b", false],
  ["\\s\\b\\w+", false], // "s" of \s is not a literal
  ["\\d\\b", false],
  ["\\\\\\bfoo", false], // escaped backslash, then \b
  ["foo\\\\\\b", false],
  ["é\\b|\\bł", true],
  ["_\\b", false],
  ["\\x2e\\b", false], // last hex digit is part of the escape (".")
  ["\\x20\\b\\w", false],
];

const TEXTS = [
  "React, ReactJS and React.js — not React Native. Reactä Äreact",
  "postgres PostgreSQL postgresqlx _Postgres 9Postgres",
  "ASP.NET Core, .NET 8, x.NETy, dotnet, C# and C#9",
  "MS SQL Server / MSSQL / T-SQL / sql / ssql / ql / xsql",
  "fly.io, Fly.ioX, digital ocean, DigitalOcean",
  "remote / home office / homeoffice / wfh / remotely / Fernremote",
  "aab b ab xxy y xy x y 12 3 4",
  "foo\\foo \\ foo\\ foo\\bar",
  "café łódź é ł _ __ é_ł",
  "",
];

const matches = (rx: RegExp, text: string) => [...text.matchAll(rx)].map((m) => `${m.index}:${m[0]}`);

describe("pyRegex word boundaries", () => {
  it.each(PATTERNS)("%s matches like the general Unicode boundary", (pattern, ic) => {
    const fast = new RegExp(pyRegex(pattern, ic).source, ic ? "giu" : "gu");
    for (const text of TEXTS) expect(matches(fast, text), text).toEqual(matches(reference(pattern, ic), text));
  });

  it("takes the one-sided form only next to a required literal word character", () => {
    expect(unicodeBoundaries("\\bReact\\b")).toBe(`(?<!${W})React(?!${W})`);
    expect(unicodeBoundaries("\\bs?ql")).toContain(GENERAL);
    expect(unicodeBoundaries("\\s\\b")).toContain(GENERAL);
    expect(unicodeBoundaries("(?:a|b)\\b")).toContain(GENERAL);
  });

  it("stays fast on a long JD", () => {
    const rx = pyRegex("\\bKubernetes\\b|\\bK8s\\b|\\bEKS\\b", false);
    const jd = "We build scalable services with modern tooling and great collaboration. ".repeat(200);
    const t = performance.now();
    for (let i = 0; i < 500; i++) rx.test(jd);
    expect(performance.now() - t).toBeLessThan(500); // ~2.5 s with the general form
  });
});
