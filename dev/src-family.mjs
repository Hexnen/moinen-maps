// Split-proof source reads for the dev tests (cleanup step C2, before the MM-22..25 file splits).
// A few tests pin the WIRING of a big runtime file (destruction.mjs, zones.mjs, sfx.mjs, interact.mjs, districts.mjs) by reading its
// text: what cannot be exercised in node (PIXI, DOM, live timing). They read it through here, never with fs directly, so a split of
// one of those files into parts is ONE edit: list the new part files under their old file in SPLIT_PARTS. Then
//   srcOf(f)          the old file's text and its parts' (the whole former file, in that order)
//   fnSrc(f, name)    one top-level declaration (function name / async function name / const|let name =), from whichever part holds it
//   section(f, a, b)  the text from marker a to marker b, both looked up in the SAME part (b missing there: to the end of that part)
//   readSrc(f)        any file under scripts/ (srcOf for a file to be split): the drop-in for a test's own fs reader
// Everything a test can call or import it should call or import: this is only for what cannot be.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** the files split in cleanup C7 (plan MM-22..25) -> the part files split out of them (paths from the module root) */
export const SPLIT_PARTS = Object.freeze({
  "scripts/destruction/destruction.mjs": ["scripts/destruction/publish-warm.mjs", "scripts/destruction/edit-io.mjs"],
  "scripts/zones/zones.mjs": ["scripts/zones/zones-altitude.mjs", "scripts/zones/zones-places.mjs", "scripts/zones/zones-play.mjs", "scripts/zones/zones-move.mjs"],
  "scripts/sfx/sfx.mjs": ["scripts/sfx/sfx-settings.mjs", "scripts/sfx/sfx-fire.mjs", "scripts/sfx/sfx-ui.mjs"],
  "scripts/zones/interact.mjs": ["scripts/zones/label-layout.mjs", "scripts/zones/interact-socket.mjs"],
  "scripts/districts.mjs": ["scripts/districts-bake.mjs", "scripts/districts-paint.mjs"]
});

const norm = (f) => f.replace(/\\/g, "/").replace(/^(\.\.\/|\.\/)+/, "").replace(/^(?!scripts\/)/, "scripts/");
const cache = new Map();
const read = (f) => { if ( !cache.has(f) ) cache.set(f, fs.readFileSync(path.join(root, f), "utf8")); return cache.get(f); };

/** the file and its parts, as [path, text] */
export function partsOf(f) {
  const k = norm(f);
  if ( !(k in SPLIT_PARTS) ) throw new Error(`src-family: ${k} is not a file to be split (read it with fs, or add it to SPLIT_PARTS)`);
  return [k, ...SPLIT_PARTS[k]].map((p) => [p, read(p)]);
}

/** the text of the whole former file */
export const srcOf = (f) => partsOf(f).map(([, t]) => t).join("\n");

/** a test's own reader of module files (paths from the module root or from scripts/): a file to be split comes with its parts */
export const readSrc = (f) => (norm(f) in SPLIT_PARTS ? srcOf(f) : read(norm(f)));

/** from marker a to marker b in the same part (b excluded); "" when a is in no part */
export function section(f, a, b) {
  for ( const [, t] of partsOf(f) ) {
    const i = t.indexOf(a); if ( i < 0 ) continue;
    const j = b == null ? -1 : t.indexOf(b, i + a.length);
    return t.slice(i, j < 0 ? t.length : j);
  }
  return "";
}

// ---- one declaration, cut by brackets (strings, templates, comments and regex literals skipped)
const REGEX_AFTER = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const REGEX_WORDS = /(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await)$/;
/** the end (exclusive) of the declaration starting at i in t */
function declEnd(t, i, isFn) {
  let depth = 0, k = i, prev = "", bodyOpen = false, parensDone = !isFn;
  const skipStr = (q) => { k++; while ( k < t.length && t[k] !== q ) { if ( t[k] === "\\" ) k++; k++; } k++; };
  const skipTpl = () => {
    k++;
    while ( k < t.length && t[k] !== "`" ) {
      if ( t[k] === "\\" ) { k += 2; continue; }
      if ( t[k] === "$" && t[k + 1] === "{" ) { k += 2; let d = 1; while ( k < t.length && d ) { const c = t[k]; if ( c === "'" || c === "\"" ) { skipStr(c); continue; } if ( c === "`" ) { skipTpl(); continue; } if ( c === "{" ) d++; else if ( c === "}" ) d--; k++; } continue; }
      k++;
    }
    k++;
  };
  while ( k < t.length ) {
    const c = t[k], n = t[k + 1];
    if ( c === "/" && n === "/" ) { k = t.indexOf("\n", k); if ( k < 0 ) return t.length; continue; }
    if ( c === "/" && n === "*" ) { k = t.indexOf("*/", k + 2) + 2; continue; }
    if ( c === "'" || c === "\"" ) { skipStr(c); prev = "a"; continue; }
    if ( c === "`" ) { skipTpl(); prev = "a"; continue; }
    if ( c === "/" && (REGEX_AFTER.has(prev) || prev === "" || REGEX_WORDS.test(t.slice(Math.max(i, k - 12), k).trimEnd())) ) {
      k++; let cls = false;
      while ( k < t.length && (cls || t[k] !== "/") ) { if ( t[k] === "\\" ) k++; else if ( t[k] === "[" ) cls = true; else if ( t[k] === "]" ) cls = false; k++; }
      k++; while ( /[a-z]/.test(t[k] ?? "") ) k++;
      prev = "a"; continue;
    }
    if ( "([{".includes(c) ) { if ( isFn && depth === 0 && c === "{" && parensDone ) bodyOpen = true; depth++; }
    else if ( ")]}".includes(c) ) {
      depth--;
      if ( depth === 0 && isFn && c === ")" ) parensDone = true;
      if ( depth === 0 && isFn && bodyOpen && c === "}" ) return k + 1;
    }
    else if ( !isFn && depth === 0 && c === ";" ) return k + 1;
    else if ( !isFn && depth === 0 && c === "\n" && /^[^\s]/.test(t.slice(k + 1, k + 2)) && !/[=,+\-*?:(&|>]$/.test(t.slice(i, k).trimEnd()) ) return k;
    if ( !/\s/.test(c) ) prev = c;
    k++;
  }
  return t.length;
}

/** the source of one top-level declaration of the former file (function, async function, const / let); "" when none */
export function fnSrc(f, name) {
  const re = new RegExp(`^(?:export )?(?:(async )?function\\*? ${name}\\s*\\(|(?:const|let) ${name}\\s*=)`, "m");
  for ( const [, t] of partsOf(f) ) {
    const m = re.exec(t); if ( !m ) continue;
    const isFn = /function/.test(m[0]);
    return t.slice(m.index, declEnd(t, m.index, isFn));
  }
  return "";
}
