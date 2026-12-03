/**
 * Python regexes in JavaScript. Python's \b counts any Unicode letter or
 * digit as a word character; JavaScript's only ASCII. Each \b becomes its
 * exact definition with Unicode word characters: a position where exactly
 * one side is a word character. Compiled with the "u" flag, "Reactä" or
 * "łódź" then behave as in the Python code the patterns were copied from.
 *
 * Speed: the general two-sided form is an alternation of lookarounds, which
 * stops V8 from scanning ahead for the literal that follows, so every
 * position of the text is tried (~60x slower on long JDs, enough to block
 * the server for seconds on the Stacks tab). When one side of the \b is a
 * required literal word character, that side is already known, and the
 * boundary is just one lookaround on the other side, which V8 scans fast.
 */
const W = "[\\p{L}\\p{N}_]";
const BOUNDARY = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
const NOT_AFTER_WORD = `(?<!${W})`; // \b before a literal word character
const NOT_BEFORE_WORD = `(?!${W})`; // \b after a literal word character
const WORD_CHAR = /^[\p{L}\p{N}_]$/u;
/** Ends in \xHH, \uHHHH or \cX: the last letter or digit belongs to the escape, not a literal */
const ESCAPE_TAIL = /(?<!\\)(?:\\\\)*\\(?:x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|c[A-Za-z])$/;

/** pattern[i] is a literal character (not the letter of an escape like \s). */
function isLiteralAt(pattern: string, i: number): boolean {
  let slashes = 0;
  for (let j = i - 1; j >= 0 && pattern[j] === "\\"; j--) slashes++;
  return slashes % 2 === 0;
}

function boundaryFor(pattern: string, start: number, end: number): string {
  // Next atom: a literal word character that is required (no ?, * or {0,} after it)
  const next = pattern[end];
  if (next !== undefined && WORD_CHAR.test(next) && !"?*{".includes(pattern[end + 1] ?? "")) return NOT_AFTER_WORD;
  // Previous atom: a literal word character (a quantifier before \b ends in ?, *, +, } instead)
  const prev = pattern[start - 1];
  if (prev !== undefined && WORD_CHAR.test(prev) && isLiteralAt(pattern, start - 1)
    && !ESCAPE_TAIL.test(pattern.slice(0, start))) return NOT_BEFORE_WORD;
  return BOUNDARY;
}

export function unicodeBoundaries(pattern: string): string {
  // Only a real \b (an even number of backslashes before it is an escaped backslash)
  return pattern.replace(/(?<!\\)((?:\\\\)*)\\b/g, (_m, slashes: string, offset: number) => {
    const at = offset + slashes.length;
    // After an escaped backslash the previous atom is "\", not a word character
    const boundary = slashes ? boundaryFor(pattern.slice(at), 0, 2) : boundaryFor(pattern, at, at + 2);
    return `${slashes}${boundary}`;
  });
}

/** re.compile(pattern, flags) with re.IGNORECASE as `ignoreCase`. */
export function pyRegex(pattern: string, ignoreCase = false): RegExp {
  return new RegExp(unicodeBoundaries(pattern), ignoreCase ? "iu" : "u");
}
