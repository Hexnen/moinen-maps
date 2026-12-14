// The Pins section and the selection tool: it starts with the selection tool every time (the placing tool is not remembered), other
// sections still remember theirs, and its scene-controls entry is what Foundry's core needs to select and move pins.
//   node dev/pins-tool.test.mjs
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (f) => import(pathToFileURL(path.join(root, f)).href);

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if ( !ok ) failed++; };

let store = { tools: { pins: "mm-pin", zones: "mm-z-erase" } };
globalThis.Hooks = { on() {}, once() {}, off() {}, callAll() {} };
globalThis.foundry = { applications: { api: { ApplicationV2: class { rendered = false; render() {} close() {} } } } };
globalThis.document = { body: { classList: { add() {}, remove() {}, toggle() {} } } };
globalThis.canvas = { ready: true };
globalThis.game = { user: { isGM: true }, i18n: { lang: "en" }, settings: { get: () => store, set: async (m, k, v) => { store = v; } } };
const controls = { control: null, tool: null, async activate({ control, tool }) { open(tool, control); } };
globalThis.ui = { controls };

const Reg = await imp("scripts/workspace/registry.mjs");
const Shell = await imp("scripts/workspace/shell.mjs");
const tool = (name) => ({ name, order: 1 });
Reg.registerSection({ id: "pins", order: 1, activeTool: "select", remember: false, sceneTool: { name: "select", interaction: true, control: true }, tools: () => [tool("select"), tool("mm-pin")] });
Reg.registerSection({ id: "zones", order: 2, activeTool: "mm-z-draw", tools: () => [tool("mm-z-draw"), tool("mm-z-erase")] });
function open(name, group = Reg.GROUP) { controls.control = { name: group }; controls.tool = { name }; Shell.syncWorkspace(); }
const pins = Reg.sectionById("pins"), zones = Reg.sectionById("zones");

check(Reg.sectionTool(pins) === "select" && Reg.sectionTool(zones) === "mm-sec-zones" && Reg.sectionOfTool("select") === pins, "the pins section is core's \"select\" tool; others keep mm-sec-<id>");
open("select");
check(Shell.workspaceTool() === "select", "a placing tool stored by an earlier session is not restored: the selection tool");
await Shell.useTool("pins", "mm-pin");
check(Shell.workspaceTool() === "mm-pin", "the placing tool can be picked and stays while the section is open");
open("select");
check(Shell.workspaceTool() === "mm-pin", "a controls redraw keeps it");
open("mm-sec-zones");
check(Shell.workspaceTool() === "mm-z-erase", "another section still remembers its tool");
open("select");
check(Shell.workspaceTool() === "select", "opening the pins section again: the selection tool");
await Shell.useTool("pins", "mm-pin");
open("select", "notes"); open("select");
check(Shell.workspaceTool() === "select", "leaving to a core group and back: the selection tool");
open("mm-sec-zones");
await Shell.useTool("pins", "mm-pin");
check(Shell.workspaceTool() === "mm-pin", "picking the placing tool from outside opens the section with it (the palette)");

const src = (await import("node:fs")).readFileSync(path.join(root, "scripts/workspace/pins.mjs"), "utf8");
check(/remember: false/.test(src) && /sceneTool: \{ name: "select", interaction: true, control: true \}/.test(src), "the real pins section declares both");

console.log(failed ? `${failed} failed` : "all pins tool checks passed");
process.exit(failed ? 1 : 0);
