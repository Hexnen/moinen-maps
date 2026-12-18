// local-media-optimizer with "File picker only" off re-encodes every image upload and renames it (.png -> .webp). The net chunks are
// data carriers named by their id: every upload of them (and the GC tombstone) must opt out with skipOptimize.
// Run: node dev/upload-skip-optimize.test.mjs
import fs from "node:fs";
globalThis.Hooks = { on() {}, once() {}, off() {}, callAll() {}, call() {} };
const sent = [];
const FP = { createDirectory: async () => {}, upload: async (source, path, file, body, options) => { sent.push({ name: file.name, options }); return { path: `${path}/${file.name}`, status: "success" }; } };
globalThis.foundry = { utils: { getRoute: (p) => p }, applications: { apps: { FilePicker: { implementation: FP } } } };
globalThis.game = { world: { id: "w" }, user: { isGM: true }, users: { activeGM: null, get: () => null }, scenes: [], settings: { get: () => true } };
globalThis.CONFIG = {};
const S = await import("../scripts/net/stream.mjs");
let bad = 0, n = 0;
const ok = (c, m) => { n++; if ( !c ) { bad++; console.error("FAIL", m); } };
await S.upload("worlds/w/moinen-maps/s1", [{ id: "aaa", bytes: new Uint8Array(40000) }]);
ok(sent.length === 1 && sent[0].options?.skipOptimize === true, "chunk upload opts out");
// the other two uploads need a canvas / a whole GC pass: pinned in the source
for ( const f of ["../scripts/net/stream.mjs", "../scripts/zones/orbit.mjs"] ) {
  const calls = fs.readFileSync(new URL(f, import.meta.url), "utf8").split("\n").filter((l) => /\.upload\("data"/.test(l));
  ok(calls.length && calls.every((l) => l.includes("skipOptimize: true")), `${f}: every FilePicker upload opts out`);
}
console.log(bad ? `upload-skip-optimize FAIL (${bad})` : `upload-skip-optimize: ${n} checks ok`);
process.exitCode = bad ? 1 : 0;
