/**
 * Static check: every identifier a scripts/**\/*.mjs file READS or WRITES is declared in that file (a scope on the way out: block,
 * function, class, module), imported, or a real global (the JS built-ins, the browser / worker globals and Foundry v14's globals below).
 * The C6/C7 cleanup split files along writer seams and was checked only by text pins: a helper left private in its new file
 * (sfx-ui pinBoxes) or a module-private const left behind (sfx ledger / alive, view-smooth's setting cache) became a ReferenceError
 * at run time only - no lettering at all, a throwing fire hook. This finds such a name without running anything.
 * scripts/letters is LETR's (vendored, its own checks in scripts/letters/check-*.mjs) and is not scanned.
 * Parser: acorn, the copy inside node itself (node --expose-internals; this file re-runs itself with the flag) - nothing installed.
 * `typeof name` is not a use (feature tests of optional globals).
 * Run: node dev/free-identifiers.test.mjs [file-or-dir ...]   (default: scripts/, minus scripts/letters)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

if ( !process.execArgv.includes("--expose-internals") ) {
  const r = spawnSync(process.execPath, ["--expose-internals", "--no-warnings", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const acorn = createRequire(import.meta.url)("internal/deps/acorn/acorn/dist/acorn");

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/* ---------------------------------------------------------------- the globals a file may use undeclared */

const ES = `globalThis undefined NaN Infinity eval isFinite isNaN parseFloat parseInt decodeURI decodeURIComponent encodeURI
  encodeURIComponent escape unescape Object Function Array Number Boolean String Symbol BigInt Math JSON Reflect Proxy Date RegExp
  Error EvalError RangeError ReferenceError SyntaxError TypeError URIError AggregateError Promise Map Set WeakMap WeakSet WeakRef
  FinalizationRegistry ArrayBuffer SharedArrayBuffer DataView Atomics Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array
  Int32Array Uint32Array Float32Array Float64Array BigInt64Array BigUint64Array Intl structuredClone queueMicrotask arguments`;
const WEB = `window self document navigator location history screen console performance localStorage sessionStorage indexedDB caches
  crypto fetch Request Response Headers URL URLSearchParams Blob File FileReader FormData AbortController AbortSignal TextEncoder
  TextDecoder ReadableStream WritableStream TransformStream CompressionStream DecompressionStream Image ImageData ImageBitmap
  createImageBitmap OffscreenCanvas OffscreenCanvasRenderingContext2D CanvasRenderingContext2D Path2D DOMMatrix DOMPoint DOMRect
  HTMLElement HTMLCanvasElement HTMLImageElement HTMLVideoElement HTMLInputElement Element Node NodeFilter Event EventTarget CustomEvent
  KeyboardEvent MouseEvent PointerEvent WheelEvent MutationObserver ResizeObserver IntersectionObserver
  requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback setTimeout clearTimeout setInterval clearInterval
  alert confirm prompt getComputedStyle matchMedia devicePixelRatio innerWidth innerHeight scrollX scrollY open close
  Worker MessageChannel BroadcastChannel postMessage importScripts WebGLRenderingContext WebGL2RenderingContext AudioContext
  Audio GainNode BiquadFilterNode WebSocket EventSource btoa atob CSS FontFace DOMParser XMLSerializer XMLHttpRequest
  VideoFrame VideoEncoder VideoDecoder Notification isSecureContext origin PerformanceObserver Option getSelection`;
// Foundry v14: the globals the game client defines (foundry.*, its legacy top-level classes and helpers, the libraries it ships)
const FOUNDRY = `game canvas foundry Hooks ui CONFIG CONST PIXI CONFIG _del socket fromUuid fromUuidSync getDocumentClass
  Roll ChatMessage Actor Item Token TokenDocument Scene User Folder Macro Combat Combatant JournalEntry Note Tile Drawing Wall
  AmbientLight AmbientSound Playlist PlaylistSound Dialog Application FormApplication TextEditor FilePicker AudioHelper
  ImageHelper Color Ray Handlebars renderTemplate loadTemplates getTemplate jQuery $ gsap _ debounce duplicate mergeObject
  setProperty getProperty hasProperty isEmpty randomID ColorMatrixFilter SimplePeer io libWrapper Sequencer Sequence`;
const GLOBALS = new Set([ES, WEB, FOUNDRY].join(" ").split(/\s+/).filter(Boolean));

/* ---------------------------------------------------------------- scopes */

/** the names a binding pattern declares */
function patternNames(p, out = []) {
  if ( !p ) return out;
  switch ( p.type ) {
    case "Identifier": out.push(p.name); break;
    case "ObjectPattern": for ( const q of p.properties ) patternNames(q.type === "RestElement" ? q.argument : q.value, out); break;
    case "ArrayPattern": for ( const q of p.elements ) patternNames(q, out); break;
    case "AssignmentPattern": patternNames(p.left, out); break;
    case "RestElement": patternNames(p.argument, out); break;
  }
  return out;
}
const isFn = (n) => n && /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(n.type);

/** `var` declarations of a function body (hoisted: anywhere inside, not inside a nested function) */
function hoistedVars(node, out) {
  if ( !node || typeof node !== "object" ) return out;
  if ( Array.isArray(node) ) { for ( const n of node ) hoistedVars(n, out); return out; }
  if ( !node.type || isFn(node) || node.type === "ClassBody" ) return out;
  if ( node.type === "VariableDeclaration" && node.kind === "var" ) for ( const d of node.declarations ) patternNames(d.id, out);
  for ( const k in node ) if ( k !== "type" && node[k] && typeof node[k] === "object" ) hoistedVars(node[k], out);
  return out;
}
/** the lexical declarations of a statement list (let / const / class / function / import, and var: harmless once hoisted) */
function lexical(stmts, out) {
  for ( let s of stmts ) {
    if ( (s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && s.declaration ) s = s.declaration;
    if ( s.type === "VariableDeclaration" ) for ( const d of s.declarations ) patternNames(d.id, out);
    else if ( (s.type === "FunctionDeclaration" || s.type === "ClassDeclaration") && s.id ) out.push(s.id.name);
    else if ( s.type === "ImportDeclaration" ) for ( const sp of s.specifiers ) out.push(sp.local.name);
  }
  return out;
}
const scope = (parent, names) => ({ parent, names: new Set(names) });
const has = (sc, n) => { for ( let s = sc; s; s = s.parent ) if ( s.names.has(n) ) return true; return false; };
const owner = (sc, n) => { for ( let s = sc; s; s = s.parent ) if ( s.names.has(n) ) return s; return null; };

/* ---------------------------------------------------------------- the walk */

function freeNames(src, file) {
  const ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
  const hits = [];
  // (for the import check: what this file exports, re-exports wholesale, imports by name, and reads off its namespace imports)
  const mod = { exports: new Set(), stars: [], imports: [], nsUses: [] }, ns = new Set();
  for ( const s of ast.body ) {
    if ( s.type === "ImportDeclaration" ) for ( const sp of s.specifiers ) {
      if ( sp.type === "ImportNamespaceSpecifier" ) ns.add(sp.local.name);
      else mod.imports.push({ from: s.source.value, name: sp.type === "ImportDefaultSpecifier" ? "default" : (sp.imported.name ?? sp.imported.value), line: sp.loc.start.line, local: sp.local.name });
    }
    else if ( s.type === "ExportDefaultDeclaration" ) mod.exports.add("default");
    else if ( s.type === "ExportAllDeclaration" ) { if ( s.exported ) mod.exports.add(s.exported.name ?? s.exported.value); else mod.stars.push(s.source.value); }
    else if ( s.type === "ExportNamedDeclaration" ) {
      if ( s.declaration ) lexical([s.declaration], []).forEach((n) => mod.exports.add(n));
      for ( const sp of s.specifiers ) {
        mod.exports.add(sp.exported.name ?? sp.exported.value);
        if ( s.source ) mod.imports.push({ from: s.source.value, name: sp.local.name ?? sp.local.value, line: sp.loc.start.line, local: null });
      }
    }
  }
  const ref = (id, sc) => { if ( !has(sc, id.name) && !GLOBALS.has(id.name) ) hits.push({ file, line: id.loc.start.line, name: id.name }); };
  /** the expressions inside a binding pattern (defaults, computed keys) - its names are declarations, not uses */
  function patternExprs(p, sc) {
    if ( !p ) return;
    switch ( p.type ) {
      case "ObjectPattern": for ( const q of p.properties ) { if ( q.type === "RestElement" ) patternExprs(q.argument, sc); else { if ( q.computed ) walk(q.key, sc); patternExprs(q.value, sc); } } break;
      case "ArrayPattern": for ( const q of p.elements ) patternExprs(q, sc); break;
      case "AssignmentPattern": patternExprs(p.left, sc); walk(p.right, sc); break;
      case "RestElement": patternExprs(p.argument, sc); break;
      case "MemberExpression": walk(p, sc); break;        // an assignment target `a.b = ...` / `[a.b] = ...`
      case "Identifier": break;
    }
  }
  /** an assignment / for-in target: a pattern whose names are uses (writes) */
  function target(p, sc) {
    if ( !p ) return;
    if ( p.type === "Identifier" ) return ref(p, sc);
    if ( p.type === "MemberExpression" ) return walk(p, sc);
    patternExprs(p, sc);
    for ( const n of patternLeaves(p) ) ref(n, sc);
  }
  function patternLeaves(p, out = []) {
    if ( !p ) return out;
    if ( p.type === "Identifier" ) out.push(p);
    else if ( p.type === "ObjectPattern" ) for ( const q of p.properties ) patternLeaves(q.type === "RestElement" ? q.argument : q.value, out);
    else if ( p.type === "ArrayPattern" ) for ( const q of p.elements ) patternLeaves(q, out);
    else if ( p.type === "AssignmentPattern" ) patternLeaves(p.left, out);
    else if ( p.type === "RestElement" ) patternLeaves(p.argument, out);
    return out;
  }
  function fn(n, sc) {
    let outer = sc;
    if ( n.type === "FunctionExpression" && n.id ) outer = scope(sc, [n.id.name]);
    const params = []; for ( const p of n.params ) patternNames(p, params);
    const body = n.body.type === "BlockStatement" ? n.body.body : null;
    const names = [...params, ...(n.type === "ArrowFunctionExpression" ? [] : ["arguments"])];
    if ( body ) { hoistedVars(body, names); lexical(body, names); }
    const inner = scope(outer, names);
    for ( const p of n.params ) patternExprs(p, inner);
    if ( body ) for ( const s of body ) walk(s, inner); else walk(n.body, inner);
  }
  function cls(n, sc) {
    if ( n.superClass ) walk(n.superClass, sc);
    const inner = n.id ? scope(sc, [n.id.name]) : sc;
    for ( const m of n.body.body ) {
      if ( m.computed ) walk(m.key, inner);
      if ( m.type === "StaticBlock" ) { const s2 = scope(inner, lexical(m.body, hoistedVars(m.body, []))); for ( const s of m.body ) walk(s, s2); }
      else if ( m.value ) walk(m.value, inner);
    }
  }
  function walk(n, sc) {
    if ( !n || typeof n !== "object" ) return;
    if ( Array.isArray(n) ) { for ( const x of n ) walk(x, sc); return; }
    switch ( n.type ) {
      case "Identifier": return ref(n, sc);
      case "PrivateIdentifier": case "Literal": case "MetaProperty": case "Super": case "ThisExpression": case "TemplateElement": return;
      case "ImportDeclaration": case "ExportAllDeclaration": return;
      case "ExportNamedDeclaration":
        if ( n.declaration ) return walk(n.declaration, sc);
        if ( !n.source ) for ( const sp of n.specifiers ) if ( sp.local.type === "Identifier" ) ref(sp.local, sc);
        return;
      case "ExportDefaultDeclaration": return walk(n.declaration, sc);
      case "FunctionDeclaration": case "FunctionExpression": case "ArrowFunctionExpression": return fn(n, sc);
      case "ClassDeclaration": case "ClassExpression": return cls(n, sc);
      case "VariableDeclaration": for ( const d of n.declarations ) { patternExprs(d.id, sc); walk(d.init, sc); } return;
      case "BlockStatement": { const s2 = scope(sc, lexical(n.body, [])); for ( const s of n.body ) walk(s, s2); return; }
      case "StaticBlock": return;
      case "SwitchStatement": {
        walk(n.discriminant, sc);
        const s2 = scope(sc, lexical(n.cases.flatMap((c) => c.consequent), []));
        for ( const c of n.cases ) { walk(c.test, s2); for ( const s of c.consequent ) walk(s, s2); }
        return;
      }
      case "ForStatement": { const s2 = scope(sc, n.init?.type === "VariableDeclaration" ? lexical([n.init], []) : []); walk(n.init, s2); walk(n.test, s2); walk(n.update, s2); walk(n.body, s2); return; }
      case "ForInStatement": case "ForOfStatement": {
        const s2 = scope(sc, n.left.type === "VariableDeclaration" ? lexical([n.left], []) : []);
        if ( n.left.type === "VariableDeclaration" ) walk(n.left, s2); else target(n.left, s2);
        walk(n.right, s2); walk(n.body, s2); return;
      }
      case "CatchClause": { const s2 = scope(sc, patternNames(n.param, [])); patternExprs(n.param, s2); walk(n.body, s2); return; }
      case "LabeledStatement": return walk(n.body, sc);
      case "BreakStatement": case "ContinueStatement": return;
      case "MemberExpression":
        if ( !n.computed && n.object.type === "Identifier" && ns.has(n.object.name) && !owner(sc, n.object.name)?.parent ) {
          const imp = ast.body.find((s) => s.type === "ImportDeclaration" && s.specifiers.some((sp) => sp.type === "ImportNamespaceSpecifier" && sp.local.name === n.object.name));
          mod.nsUses.push({ from: imp.source.value, name: n.property.name, line: n.loc.start.line, local: `${n.object.name}.${n.property.name}` });
        }
        walk(n.object, sc); if ( n.computed ) walk(n.property, sc); return;
      case "Property": if ( n.computed ) walk(n.key, sc); return walk(n.value, sc);
      case "PropertyDefinition": case "MethodDefinition": if ( n.computed ) walk(n.key, sc); return walk(n.value, sc);
      case "AssignmentExpression": target(n.left, sc); return walk(n.right, sc);
      case "UnaryExpression": if ( n.operator === "typeof" && n.argument.type === "Identifier" ) return; return walk(n.argument, sc);
      default:
        for ( const k in n ) if ( k !== "type" && k !== "loc" && n[k] && typeof n[k] === "object" ) walk(n[k], sc);
    }
  }
  const top = scope(null, lexical(ast.body, hoistedVars(ast.body, [])));
  for ( const s of ast.body ) walk(s, top);
  return Object.assign(hits, { mod });
}

/* ---------------------------------------------------------------- the files */

function files(p, out = []) {
  const st = fs.statSync(p);
  if ( st.isFile() ) { if ( p.endsWith(".mjs") ) out.push(p); return out; }
  for ( const e of fs.readdirSync(p, { withFileTypes: true }) ) {
    const q = path.join(p, e.name);
    if ( e.isDirectory() ) { if ( path.relative(ROOT, q).replace(/\\/g, "/") !== "scripts/letters" ) files(q, out); }
    else if ( e.name.endsWith(".mjs") ) out.push(q);
  }
  return out;
}

// (self-check: the walker catches what it is for and lets real code through)
const self = freeNames(`import { a } from "x"; const b = 1; function f(c, { d = b } = {}, ...e) { var g; { let h; } return a + c + d + e + g + q1 + typeof q2; }
  class K extends a { #p = 1; static s = b; m() { return this.#p + K + q3; } } for ( const [i, j] of a ) i + j; try {} catch ({ message }) { message; }
  const o = { b, [q4]: 1, k: q5, m() { return arguments; } }; o.q6; lab: for (;;) break lab; q7 = 2; ({ x: q8 } = o);
  switch (b) { case 1: let z = 1; break; default: z; }`, "self");
const want = ["q1", "q3", "q4", "q5", "q7", "q8"];
const got = self.map((h) => h.name);
if ( got.join() !== want.join() ) { console.error(`self-check: found [${got}], want [${want}]`); process.exit(1); }

const roots = process.argv.slice(2).length ? process.argv.slice(2).map((p) => path.resolve(p)) : [path.join(ROOT, "scripts")];
const list = roots.flatMap((r) => files(r));
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, "/");
const hits = [], mods = new Map();
for ( const f of list ) {
  try { const h = freeNames(fs.readFileSync(f, "utf8"), rel(f)); hits.push(...h.map((x) => ({ ...x, what: "FREE" }))); mods.set(f, h.mod); }
  catch ( err ) { hits.push({ what: "PARSE", file: rel(f), line: err.loc?.line ?? 0, name: err.message }); }
}

/* ---------------------------------------------------------------- imports: every name taken from a module file is one it exports */
// (a missing named import is a SyntaxError at link time; a namespace member `NS.name` it does not export is undefined: `NS.fn()` throws)
const exportCache = new Map();
function exportsOf(f, seen = new Set()) {
  if ( exportCache.has(f) ) return exportCache.get(f);
  if ( seen.has(f) ) return new Set();
  seen.add(f);
  let m = mods.get(f);
  if ( !m ) { try { m = freeNames(fs.readFileSync(f, "utf8"), rel(f)).mod; } catch { return null; } }
  const out = new Set(m.exports);
  for ( const s of m.stars ) { const t = exportsOf(path.resolve(path.dirname(f), s), seen); if ( !t ) return null; for ( const n of t ) if ( n !== "default" ) out.add(n); }
  exportCache.set(f, out);
  return out;
}
for ( const [f, m] of mods ) {
  for ( const u of [...m.imports, ...m.nsUses] ) {
    if ( !/^\.\.?\//.test(u.from) ) continue;
    const t = path.resolve(path.dirname(f), u.from);
    if ( !fs.existsSync(t) ) { hits.push({ what: "IMPORT", file: rel(f), line: u.line, name: `${u.from} (no such file)` }); continue; }
    const ex = exportsOf(t);
    if ( ex && !ex.has(u.name) ) hits.push({ what: "IMPORT", file: rel(f), line: u.line, name: `${u.local ?? u.name}: '${u.name}' is not exported by ${rel(t)}` });
  }
}

for ( const h of hits ) console.log(`${h.what} ${h.file}:${h.line}  ${h.name}`);
if ( hits.length ) { console.log(`free-identifiers: ${hits.length} problem(s) in ${new Set(hits.map((h) => h.file)).size} file(s) of ${list.length}`); process.exit(1); }
console.log(`free-identifiers: ok, ${list.length} files: no undeclared names, every relative import exported`);
