// Harness suite "table-check-lane" (2026-12-06, the GTX 1080 estimate): runs the player's paste-in test dev/tools/table-check.js on a
// lane, in a fresh headless browser on the real GPU (--angle), on a heavy scene, once per case: CPU throttled k x (CDP
// Emulation.setCPUThrottlingRate) and/or the GPU emulated k x slower (table-check's own slowGpu: an extra pass fitted to (k - 1) x the
// frame's own GPU work). Prints table-check's numbers per case in one line each.
//   node dev-shared/harness/run.mjs ../../modules/moinen-maps/dev/table-check-lane --port 30005 --agent <holder> --angle
// Env: TC_SCENE (scene name viewed, default "The Warehouse"), TC_USER (default "claude"), TC_W / TC_H (viewport, default 1920 x 1080),
//      TC_CASES (comma list of cpu:gpu, default "1:1,2:1,3:1,1:2,2:2,3:2"), TC_SETTLE (ms after the scene is up, default 15000)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Page, sleep } from "../../../dev-shared/harness/lib/cdp.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "tools", "table-check.js"), "utf8");

export async function run({ b, opts, log }) {
  const port = opts.lanePort ?? 30005, ORIG = `http://127.0.0.62:${port}`;
  const SCENE = process.env.TC_SCENE ?? "The Warehouse", USER = process.env.TC_USER ?? "claude";
  const W = Number(process.env.TC_W ?? 1920), H = Number(process.env.TC_H ?? 1080), SETTLE = Number(process.env.TC_SETTLE ?? 15000);
  const cases = (process.env.TC_CASES ?? "1:1,2:1,3:1,1:2,2:2,3:2").split(",").map((c) => c.split(":").map(Number));
  const probe = new Page(b, undefined, "probe"); await probe.open(`${ORIG}/join`);
  let users = [];
  for (let i = 0; i < 40 && !users.length; i++) { await sleep(500); users = await probe.ev("return [...document.querySelectorAll('select[name=userid] option')].map((o) => [o.value, o.textContent.trim()])").catch(() => []); }
  await probe.close();
  const uid = users.find(([, x]) => x === USER)?.[0];
  if (!uid) throw new Error(`no user ${USER} on the lane`);
  const A = new Page(b, undefined, "tc"); await A.open();
  await A.s("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await A.join(ORIG, uid);
  await A.s("Page.bringToFront").catch(() => {});
  for (let i = 0; i < 200 && !(await A.ev("return !!canvas?.ready", 5000).catch(() => false)); i++) await sleep(250);
  const name = await A.ev(`const s = game.scenes.getName(${JSON.stringify(SCENE)}); if (!s) throw new Error("no scene"); if (canvas.scene?.id !== s.id) await s.view();
    for (let i = 0; i < 600 && !(canvas.ready && canvas.scene?.id === s.id); i++) await new Promise((r) => setTimeout(r, 50)); return canvas.scene.name;`, 60000);
  log(`scene ${name} ${W}x${H}; settle ${SETTLE} ms`);
  await sleep(SETTLE);
  const rows = [];
  for (const [cpu, gpu] of cases) {
    await A.s("Emulation.setCPUThrottlingRate", { rate: cpu });
    await sleep(3000);
    const t0 = Date.now();
    let r = null, error = null;
    try {
      r = await A.ev(`globalThis.TABLE_CHECK = { auto: true, copy: false, slowGpu: ${gpu} }; window.__tableCheck = null;
        (0, eval)(${JSON.stringify(SRC)}); const res = await window.__tableCheckP; return res;`, 240000);
    } catch (e) { error = String(e?.message ?? e).slice(0, 400); }
    await A.s("Emulation.setCPUThrottlingRate", { rate: 1 });
    const row = { cpu, gpu, ms: Date.now() - t0, error, res: r };
    rows.push(row);
    if (r) {
      const c = r.capacity, f = (x) => x ?? "-";
      log(`CPU x${cpu} GPU x${gpu}: ${r.verdict}${r.why?.length ? ` (${r.why.join("; ")})` : ""}`);
      log(`   rest ${f(r.rest.fps)} fps p95 ${f(r.rest.frameMs.p95)} max ${f(r.rest.frameMs.max)} >25 ${r.rest.over25} cpu ${f(r.rest.cpuMs.mean)} | pan ${f(r.pan.fps)} fps p95 ${f(r.pan.frameMs.p95)} max ${f(r.pan.frameMs.max)} >25 ${r.pan.over25} >34 ${r.pan.over34}`);
      log(`   cost ${f(c.costMs)} ms (wall ${f(c.frameMs)}, gpu p50 ${f(c.gpuMs?.p50)} p95 ${f(c.gpuMs?.p95)}, cpu p50 ${f(c.cpuMs?.p50)}) owners ${JSON.stringify(r.ownersGpuMs)}`);
      log(`   LoAF rest ${r.rest.loaf?.count} pan ${r.pan.loaf?.count} load ${r.load?.count} (max ${r.load?.maxMs}) | worst ${JSON.stringify(r.longFrames?.slice(0, 4))}`);
      log(`   guards rest ${JSON.stringify(r.rest.guards)} pan ${JSON.stringify(r.pan.guards)} | mods ${JSON.stringify(r.info.mods)}`);
    } else log(`CPU x${cpu} GPU x${gpu}: ERROR ${error}`);
  }
  await A.close();
  return { env: { scene: SCENE, w: W, h: H }, results: { TC: { pass: rows.filter((x) => x.res).length, total: rows.length, what: "table-check cases", runs: rows.map((x) => ({ checks: [{ name: `cpu${x.cpu} gpu${x.gpu}`, ok: !!x.res }], ...x })) } } };
}
