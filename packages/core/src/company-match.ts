/**
 * Company identity for the Tracker: "Douglas", "Douglas GmbH & Co. KG" and
 * "DOUGLAS (Germany)" are one employer. Used for "Seen this company before",
 * the company filter chips and "Show all jobs at …".
 *
 * Not the matcher's cache key (company-key.ts companyKey, which must stay in
 * step with the Python port) and not the cross-source dedup key.
 */

// Legal forms, matched as whole tokens after punctuation is removed
// ("GmbH & Co. KG" -> gmbh, co, kg; "e.V." -> e, v).
const LEGAL_FORMS = new Set([
  "gmbh", "mbh", "ag", "se", "kg", "kgaa", "co", "ohg", "gbr", "ug", "haftungsbeschrankt",
  "ev", "inc", "incorporated", "llc", "llp", "ltd", "limited", "plc", "corp", "corporation",
  "bv", "nv", "sa", "sas", "sarl", "srl", "spa", "sl", "ab", "as", "asa", "aps", "oy", "oyj",
  "pty", "pte", "kk", "group", "holding", "holdings",
]);
// Two-letter fragments left by dotted forms: "B.V." -> b v, "e.V." -> e v, "S.A." -> s a
const DOTTED_FORMS = new Set(["b v", "n v", "e v", "s a", "s l", "s e", "a g"]);
// Regional subsidiaries: "Google Germany GmbH" is Google
const REGIONS = new Set(["germany", "deutschland", "de", "europe", "emea", "dach", "eu"]);

/** Lowercase words without accents, punctuation or emoji. */
function words(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // ä -> a, é -> e
    .replace(/\(.*?\)/g, " ") // "(Germany)", "(m/w/d)"
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/**
 * Normalised company name: legal forms and regional suffixes dropped from
 * the end. Falls back to the plain words when stripping would leave nothing
 * ("AG" stays "ag"), and to "" for an empty name.
 */
export function companyMatchKey(company: unknown): string {
  const all = words(String(company ?? ""));
  const out = [...all];
  for (;;) {
    const last = out[out.length - 1];
    const pair = out.slice(-2).join(" ");
    if (out.length > 2 && DOTTED_FORMS.has(pair)) out.splice(-2);
    else if (out.length > 1 && last && (LEGAL_FORMS.has(last) || REGIONS.has(last))) out.pop();
    else break;
  }
  return (out.length ? out : all).join(" ");
}
