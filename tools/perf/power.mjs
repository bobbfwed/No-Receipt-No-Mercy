// Battery check (0.5.02, a player: "the game used a lot of battery"). A phone's battery cannot be
// read from here, so this measures the stand-ins, scene by scene, in headless Edge made to look like
// a phone (390 x 844 CSS pixels, 3 device pixels per CSS pixel, touch, the processor slowed 4x as in
// the stutter investigation of 2026-11-26):
//   raf/s     animation-frame callbacks a second (each wakes the page's main thread)
//   draws/s   floors drawn a second (renderer.draw calls)
//   busy      share of the main thread's time spent working (Performance.getMetrics TaskDuration; other
//             programs on the machine make it read high)
//   cpu       processor time used a second: the main thread, and the page's whole process (ThreadTime,
//             ProcessTime), which the machine's other load does not inflate
//   script, style+layout   milliseconds a second of each
//   cpu gpu   processor time a second of the browser's graphics process (SystemInfo.getProcessInfo)
//   canvas calls/s   canvas drawing calls a second (drawImage, fill, stroke, text...), on every canvas
//   canvas    the floor canvas's size in device pixels, and megapixels drawn a second (size x draws)
//   frames/s  frames the compositor drew a second (from a short trace: what the graphics chip does,
//             CSS animations included)
//   net/s     messages a second the host sent to the stand-in second player, and bytes a second
//   audio     the sound's AudioContext: running or suspended, audio nodes alive, nodes made a second
// Scenes: menu, lobby, build (a build phase, The Back running), wave (event 16's busiest moment on the
// shop floor), back (the same in The Back), paused (the same, paused), hidden (the same with the
// page hidden behind another tab), and with --more: cards (the deal), over (the end screen).
// The busy scenes come from tools/perf/out/states/e16.json: run `node tools/perf/game2p.mjs
// --events=11,16` first (about 30 s).
//
// Usage: node tools/perf/power.mjs [--scenes=menu,lobby,...] [--secs=8] [--throttle=4] [--dpr=3]
//          [--w=390] [--h=844] [--port=5195] [--fps=30|60|0] [--json=file] [--trace=1] [--profile=1]
//   --settle=S waits S seconds before measuring (default 3; 12 leaves out the sprites painted ahead after
//   loading). Use --throttle=1 for 'cpu process': with the slow-down on, it includes the emulation's own work.
//   --nocap=1 lifts the touch screen's cap on device pixels per CSS pixel (0.5.02, src/render/dpr.js).
//   --music=0 turns the store music off (in the page's saved sound levels) before it loads.
//   --noanim=1 switches every CSS animation off (what the looping glows and blinks cost).
//   --profile=1 also prints where the main thread's time went in each scene, by file (milliseconds a second).
//   --fps sets the frame limit setting in the page's storage before it loads (0: full); left out,
//   the device's default.
import { spawn } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import { launch, emulate, waitFor, sleep, byFile } from './cdp.mjs';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const ALL = ['menu', 'lobby', 'build', 'wave', 'back', 'paused', 'hidden'];
const scenes = (arg('scenes', '') || ALL.join(',')).split(',').filter(Boolean);
const secs = Number(arg('secs', 8));
// Seconds to wait before measuring: the first seconds after loading paint sprites ahead (a one-off).
const settle = Number(arg('settle', 3));
const throttle = Number(arg('throttle', 4));
const dpr = Number(arg('dpr', 3));
const W = Number(arg('w', 390)), H = Number(arg('h', 844));
const port = Number(arg('port', 5195));
const fps = arg('fps', null);
const doTrace = arg('trace', '0') === '1';
const doProfile = arg('profile', '0') === '1';
const noAnim = arg('noanim', '0') === '1';
const music = arg('music', null);
const noCap = arg('nocap', '0') === '1';

if (scenes.some((s) => !['menu', 'lobby', 'cards'].includes(s)) && !existsSync('tools/perf/out/states/e16.json')) {
  console.error('No saved state: run node tools/perf/game2p.mjs --events=11,16 first.');
  process.exit(1);
}

/** Counters set up in the page before any of its own code runs. */
const INIT = `(() => {
  const pw = window.__pw = { raf: 0, draws: 0, nodes: 0, ctxs: [], calls: 0 };
  // Canvas drawing calls (every canvas of the page): a count of drawing work that the machine's other
  // load cannot change.
  const C2 = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
  if (C2) for (const k of ['drawImage', 'fill', 'stroke', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText', 'putImageData']) {
    const f = C2[k];
    C2[k] = function (...a) { pw.calls++; return f.apply(this, a); };
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => { pw.raf++; cb(t); });
  const AC = window.AudioContext;
  if (AC) {
    window.AudioContext = class extends AC { constructor(...a) { super(...a); pw.ctxs.push(this); } };
    const P = (window.BaseAudioContext || AC).prototype;
    for (const k of Object.getOwnPropertyNames(P)) {
      if (!k.startsWith('create') || typeof P[k] !== 'function') continue;
      const f = P[k];
      P[k] = function (...a) { pw.nodes++; return f.apply(this, a); };
    }
  }
  ${music !== null ? `try { localStorage.setItem('returnsDept.sound', JSON.stringify({ music: ${Number(music)} })); } catch {}` : ''}
  ${noAnim ? "document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '*, *::before, *::after { animation: none !important; }' })));" : ''}
  ${fps !== null ? `try { localStorage.setItem('returns-dept.frames', JSON.stringify({ fps: ${Number(fps)} })); } catch {}` : ''}
})()`;

/** Wraps the renderer's draw to count floors drawn, once the game is up. */
const HOOK = `(() => {
  const g = globalThis.__game;
  if (g && g.renderer && !g.renderer.__pw) {
    const d = g.renderer.draw;
    g.renderer.draw = (v) => { __pw.draws++; return d(v); };
    g.renderer.__pw = true;
  }
  return !!g;
})()`;

/** A stand-in second player for a game hosted from the menu's pages (the lobby). */
const JOIN_FAKE = `(() => {
  const s = __game.session;
  const res = window.__power = window.__power || { sent: 0, bytes: 0 };
  const fake = { send(m) { res.sent++; res.bytes += JSON.stringify(m).length; }, close() {} };
  s.accept(fake);
  fake.onmessage({ t: 'hello', name: 'Tusker' });
  return true;
})()`;

const READ = `(() => {
  const c = document.querySelector('canvas.world');
  const ctx = __pw.ctxs[__pw.ctxs.length - 1];
  return {
    raf: __pw.raf, draws: __pw.draws, nodes: __pw.nodes, calls: __pw.calls,
    canvas: c ? [c.width, c.height] : null,
    audio: ctx ? ctx.state : 'none',
    sent: window.__power ? window.__power.sent : 0, bytes: window.__power ? window.__power.bytes : 0,
    hidden: document.visibilityState,
    phase: globalThis.__game?.session?.state?.phase || '',
  };
})()`;

const URLS = {
  menu: '/',
  lobby: '/?solo=1&lobby=1&cards=0',
  cards: '/?solo=1&lobby=0&cards=1',
  build: '/tools/perf/power.html?to=build',
  wave: '/tools/perf/power.html',
  back: '/tools/perf/power.html?back=1',
  paused: '/tools/perf/power.html?pause=1',
  hidden: '/tools/perf/power.html',
  over: '/tools/perf/power.html',
};

const server = spawn(process.execPath, ['tools/serve.mjs', String(port)], { stdio: 'ignore' });
await sleep(600);
const browser = await launch({});
/** Processor time (seconds) each of the browser's processes has used, by type ('GPU', 'renderer', ...). */
async function processTimes() {
  const ver = await (await fetch(`http://127.0.0.1:${browser.port}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const r = await new Promise((ok) => { ws.onmessage = (m) => { const x = JSON.parse(m.data); if (x.id === 1) ok(x.result || { processInfo: [] }); }; ws.send(JSON.stringify({ id: 1, method: 'SystemInfo.getProcessInfo' })); });
  ws.close();
  const out = {};
  for (const p of r.processInfo) out[p.type] = (out[p.type] || 0) + p.cpuTime;
  return out;
}
const rows = [];
const T0 = Date.now();
const step = (what) => { if (process.env.PWDEBUG) process.stderr.write(`  [${((Date.now() - T0) / 1000).toFixed(1)}s] ${what}\n`); };
try {
  for (const scene of scenes) {
    step(`${scene}: new page`);
    const page = await browser.newPage({ window: true });
    step('navigate');
    await page.send('Performance.enable');
    // (A game under way asks before the page is left: say yes, the scene is over.)
    page.on((m) => { if (m.method === 'Page.javascriptDialogOpening') page.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
    await emulate(page, { width: W, height: H, dpr, mobile: true, throttle: 1 });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
    await page.send('Page.navigate', { url: `http://127.0.0.1:${port}${URLS[scene]}` });
    if (scene !== 'menu') await waitFor(page, 'globalThis.__game && globalThis.__game.session && globalThis.__game.session.state', 60000);
    else await waitFor(page, "document.querySelector('#app button')", 30000);
    await sleep(1000);
    if (scene === 'lobby') await page.evaluate(JOIN_FAKE);
    if (scene === 'over') await page.evaluate("(() => { const s = __game.session.state; s.phase = 'lost'; return true; })()");
    step('up');
    if (scene !== 'menu') await page.evaluate(HOOK);
    if (noCap && scene !== 'menu') await page.evaluate("import('/src/render/dpr.js').then((m) => { m.setMaxPixelRatio(Infinity); __game.renderer.resize(); return true; })");
    step('hooked');
    // A tap, so the sound may start (browsers allow it only after one), away from any button.
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 3, y: Math.round(H / 2) }] });
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.evaluate("dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), true");
    let cover = null;
    if (scene === 'hidden') {
      const t = await (await fetch(`http://127.0.0.1:${browser.port}/json/new?about:blank`, { method: 'PUT' })).json();
      await fetch(`http://127.0.0.1:${browser.port}/json/activate/${t.id}`);
      cover = t;
    }
    step('tapped');
    await page.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    // Settle (sprites painted ahead, the first frames), then measure.
    await sleep(settle * 1000);
    const metric = async () => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    if (doProfile) { await page.send('Profiler.enable'); await page.send('Profiler.setSamplingInterval', { interval: 500 }); await page.send('Profiler.start'); }
    const pa = await processTimes().catch(() => ({}));
    const a = await metric(), ra = await page.evaluate(READ), t0 = Date.now();
    await sleep(secs * 1000);
    const b = await metric(), rb = await page.evaluate(READ), dt = (Date.now() - t0) / 1000;
    const pb = await processTimes().catch(() => ({}));
    let prof = null;
    if (doProfile) {
      const p = byFile((await page.send('Profiler.stop')).profile, { fnTop: 12 });
      const perSec = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== '(idle)').slice(0, 14).map(([k, v]) => [k, +(v / dt).toFixed(1)]));
      prof = { files: perSec(p.files), functions: perSec(p.functions) };
    }
    step('measured');
    let frames = null;
    if (doTrace) {
      // Frames the compositor drew: a short trace of the whole browser.
      const events = [];
      const off = page.on((m) => { if (m.method === 'Tracing.dataCollected') events.push(...m.params.value); });
      const done = new Promise((ok) => page.on((m) => { if (m.method === 'Tracing.tracingComplete') ok(); }));
      await page.send('Tracing.start', { traceConfig: { includedCategories: ['disabled-by-default-devtools.timeline.frame'] }, transferMode: 'ReportEvents' });
      const ts = Date.now();
      await sleep(3000);
      await page.send('Tracing.end');
      await done;
      const span = (Date.now() - ts) / 1000;
      const count = (name) => events.filter((e) => e.name === name && (e.ph === 'X' || e.ph === 'I' || e.ph === 'B' || e.ph === 'n' || e.ph === 'b')).length;
      frames = { draw: +(count('DrawFrame') / span).toFixed(1), swap: +(Math.max(count('Graphics.Pipeline.DrawAndSwap'), count('Display::DrawAndSwap')) / span).toFixed(1) };
      void off;
    }
    const per = (k) => (b[k] - a[k]) / dt;
    const px = rb.canvas ? rb.canvas[0] * rb.canvas[1] : 0;
    const row = {
      scene, phase: rb.phase, vis: rb.hidden,
      'raf/s': +((rb.raf - ra.raf) / dt).toFixed(1),
      'draws/s': +((rb.draws - ra.draws) / dt).toFixed(1),
      busy: `${(per('TaskDuration') * 100).toFixed(1)}%`,
      // (CPU time really used, which other programs on the machine do not inflate: the page's main
      // thread, and its whole process, drawing threads included. The best stand-in for energy here.)
      'cpu main ms/s': +(per('ThreadTime') * 1000).toFixed(0),
      'cpu process ms/s': +(per('ProcessTime') * 1000).toFixed(0),
      // (The browser's graphics process: what turns the page's drawing into pictures on the screen.
      // It serves every page of this browser, and only the measured one is doing anything.)
      'cpu gpu ms/s': pb.GPU !== undefined && pa.GPU !== undefined ? +(((pb.GPU - pa.GPU) / dt) * 1000).toFixed(0) : '',
      'canvas calls/s': Math.round((rb.calls - ra.calls) / dt),
      'script ms/s': +(per('ScriptDuration') * 1000).toFixed(0),
      'style+layout ms/s': +((per('RecalcStyleDuration') + per('LayoutDuration')) * 1000).toFixed(0),
      canvas: rb.canvas ? `${rb.canvas[0]}x${rb.canvas[1]}` : '-',
      'Mpx/s': +((px * (rb.draws - ra.draws)) / dt / 1e6).toFixed(1),
      'frames/s': frames ? frames.draw : '',
      'net/s': +((rb.sent - ra.sent) / dt).toFixed(1),
      'net B/s': Math.round((rb.bytes - ra.bytes) / dt),
      audio: rb.audio,
      'audio nodes': b.AudioHandlers,
      'nodes made/s': +((rb.nodes - ra.nodes) / dt).toFixed(1),
    };
    rows.push(row);
    console.log(JSON.stringify(row));
    if (prof) console.log('  by file, ms a second:', JSON.stringify(prof.files), '\n  top functions, ms a second:', JSON.stringify(prof.functions));
    if (prof) row.profile = prof;
    if (process.env.PWDEBUG) console.log(await page.evaluate("JSON.stringify({n: __pw.ctxs.length, nodes: __pw.nodes})"));
    if (page.errors.length) console.log('  page errors:', [...new Set(page.errors)].slice(0, 3).join(' | '));
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    if (cover) await fetch(`http://127.0.0.1:${browser.port}/json/close/${cover.id}`);
    // (A blank page does no work, so it cannot disturb the next scene's numbers.)
    await page.evaluate('globalThis.__game?.allowLeave?.(), true').catch(() => {});
    await page.send('Page.navigate', { url: 'about:blank' });
    await sleep(300);
    page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
const cols = Object.keys(rows[0] || {}).filter((c) => c !== 'profile');
console.log(`\n| ${cols.join(' | ')} |\n|${cols.map(() => '---').join('|')}|`);
for (const r of rows) console.log(`| ${cols.map((c) => r[c]).join(' | ')} |`);
if (arg('json', '')) writeFileSync(arg('json'), JSON.stringify(rows, null, 1));
