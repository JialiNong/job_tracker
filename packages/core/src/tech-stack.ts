/**
 * The main frontend / backend stack a card shows in its row, so the user does
 * not have to open the JD to see it.
 *
 * One field, jobs.tech_stack ({frontend, backend}), two writers, fill-only:
 * - a scheduled agent's push (`tech_stack` on POST /api/agent/jobs), since
 *   its link-only cards have no JD;
 * - any stored JD, read with the tables below: the AI match (pipeline
 *   matcher or Run AI), Fetch details, a pasted JD, and the daily backfill
 *   after `pnpm pipeline match` for JDs no one read yet.
 * Whichever writes a non-empty stack first wins. Cards read only the stored
 * field.
 */
import { pyRegex } from "./pyregex.js";

export interface TechStack {
  frontend: string[];
  backend: string[];
}

type Table = [label: string, pattern: string, ignoreCase: boolean][];

// Main frameworks only: languages every web job names (TypeScript, HTML/CSS) would be noise
const FRONTEND: Table = [
  // Case-sensitive: "react quickly to incidents" is not the framework
  ["React", "\\bReact(?:\\.?[jJ][sS])?\\b(?![\\s-]*Native)|\\breact(?:\\.js|js)\\b", false],
  ["React Native", "\\bReact[\\s-]*Native\\b", true],
  ["Next.js", "\\bNext(?:\\.js|JS)\\b", true],
  ["Vue", "\\bVue(?:\\.?js)?\\b", true],
  ["Nuxt", "\\bNuxt(?:\\.?js)?\\b", true],
  ["Angular", "\\bAngular(?:JS|\\.js)?\\b", true],
  ["Svelte", "\\bSvelte(?:Kit)?\\b", true],
];

// Backend frameworks and languages. Ambiguous English words (Go, Express,
// Spring, Rust) need a list-like context or a framework suffix. "und / oder /
// sowie": English JDs from German companies often keep those words. A line
// end counts as a list mark too (bullet lists).
const BACKEND: Table = [
  // "Node" alone only before a list mark ("Kubernetes Node pools" is not Node.js)
  ["Node.js", "\\bnode(?:\\.js|js)\\b|\\bNode\\b(?=\\s*(?:[,/);(]|\\n|$)|\\s+(?:and|or|und|oder|sowie)\\b)", true],
  ["NestJS", "\\bNest(?:\\.js|JS)\\b", true],
  ["Express", "\\bExpress(?:\\.js|JS)\\b|\\bExpress\\b(?=\\s*(?:[,/);]|\\n|$)|\\s+(?:and|or|und|oder|sowie)\\b)", false],
  ["Fastify", "\\bFastify\\b", true],
  ["Java", "\\bJava\\b", true],
  ["Spring", "\\bSpring\\s?(?:Boot|Framework|Cloud|MVC)\\b|(?<=Java\\s?[/,&]\\s?)Spring\\b|(?<=Java\\s(?:and|und)\\s)Spring\\b", false],
  ["Kotlin", "\\bKotlin\\b", true],
  ["Python", "\\bPython\\b", true],
  ["Django", "\\bDjango\\b", true],
  ["FastAPI", "\\bFastAPI\\b", true],
  ["Flask", "\\bFlask\\b", true],
  ["Go", "\\bGolang\\b|(?<![\\w.-])Go(?![\\w.-])(?=\\s*(?:[,/);(]|\\n|$)|\\s+(?:and|or|und|oder|sowie)\\b)", false],
  ["PHP", "\\bPHP\\b", true],
  ["Laravel", "\\bLaravel\\b", true],
  ["Symfony", "\\bSymfony\\b", true],
  [".NET / C#", "ASP\\.NET|\\.NET\\b|\\bdotnet\\b|\\bC#", false],
  ["Ruby", "\\bRuby\\b", true],
  ["Rails", "\\bRails\\b", false],
  ["Rust", "\\bRust\\b(?!\\s*(?:proof|resistant))", false],
  ["Scala", "\\bScala\\b", false],
  ["Elixir", "\\bElixir\\b", true],
];

const compile = (table: Table) => table.map(([label, pattern, ic]) => [label, pyRegex(pattern, ic)] as const);
const FRONTEND_RE = compile(FRONTEND);
const BACKEND_RE = compile(BACKEND);

const found = (text: string, compiled: ReturnType<typeof compile>) =>
  compiled.filter(([, rx]) => rx.test(text)).map(([label]) => label);

export const TECH_STACK_MAX_ITEMS = 8;

/** Frameworks / languages a JD (or any text) names, in table order. */
export function techStackFromText(text: string | null | undefined): TechStack {
  const body = text ?? "";
  if (!body.trim()) return { frontend: [], backend: [] };
  return {
    frontend: found(body, FRONTEND_RE).slice(0, TECH_STACK_MAX_ITEMS),
    backend: found(body, BACKEND_RE).slice(0, TECH_STACK_MAX_ITEMS),
  };
}

/**
 * One item of a flat list, on its own. The JD patterns want list context for
 * Go / Express / Spring, so each item is tested as a list entry ("Go,"), and
 * Spring / Golang aliases are matched by name.
 */
const ITEM_ALIASES: Record<string, [side: keyof TechStack, label: string]> = {
  spring: ["backend", "Spring"], "spring boot": ["backend", "Spring"], golang: ["backend", "Go"],
};
function sideOfItem(item: string): [keyof TechStack, string] | null {
  const alias = ITEM_ALIASES[item.toLowerCase()];
  if (alias) return alias;
  const text = `${item},`;
  const fe = FRONTEND_RE.find(([, rx]) => rx.test(text));
  if (fe) return ["frontend", fe[0]];
  const be = BACKEND_RE.find(([, rx]) => rx.test(text));
  return be ? ["backend", be[0]] : null;
}
const ITEM_MAX_CHARS = 40;

function cleanItems(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;\n]/) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (typeof part !== "string") continue;
    // No zero-width / bidi-override characters from an agent's text
    const item = part.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().replace(/\s+/g, " ").slice(0, ITEM_MAX_CHARS).trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= TECH_STACK_MAX_ITEMS) break;
  }
  return out;
}

/**
 * What an agent sent (or what is stored) as a clean stack, or null when empty.
 * Preferred: {"frontend": [...], "backend": [...]} (arrays or comma-separated
 * strings). A flat list / string is split into sides with the JD tables;
 * terms the tables do not know are dropped there, since the side is unknown.
 */
export function normalizeTechStack(raw: unknown): TechStack | null {
  let stack: TechStack;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    stack = { frontend: cleanItems(obj.frontend), backend: cleanItems(obj.backend) };
  } else if (Array.isArray(raw) || typeof raw === "string") {
    stack = { frontend: [], backend: [] };
    for (const item of cleanItems(raw)) {
      const hit = sideOfItem(item);
      if (hit && !stack[hit[0]].includes(hit[1])) stack[hit[0]].push(hit[1]);
    }
  } else {
    return null;
  }
  return stack.frontend.length || stack.backend.length ? stack : null;
}
