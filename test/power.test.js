// The battery (0.5.02, a player: "the game used a lot of battery"): the frame limit and its setting,
// the still screens drawn at a low rate, the pixel-ratio cap on touch screens, and the sound's audio
// context put to sleep when nothing can be heard. What a phone really spends is measured with
// tools/perf/power.mjs; here, the rules. Run with: node --test
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  FRAMES_KEY, FPS_CHOICES, STILL_FPS, INPUT_HOLD_MS, SLACK_MS, defaultFps, readFps, saveFps, fpsLabel,
  frameStep, stillScreen, createFrameLimit,
} from '../src/ui/frames.js';
import { setMaxPixelRatio, pixelRatio, maxRatioFor, TOUCH_MAX_RATIO } from '../src/render/dpr.js';
import { createSound } from '../src/audio/sound.js';
import { paintMsFor, createPaintBudget } from '../src/render/spritecache.js';

function memoryStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

/** Frames drawn in `ms` of a screen refreshing `hz` times a second, under a limit of `fps`. */
function drawn(hz, fps, ms = 10000, jitter = 0) {
  let next = 0, n = 0, k = 0;
  for (let t = 0; t <= ms; t += 1000 / hz) {
    const now = t + (jitter ? ((k++ * 7919) % 13) / 13 * jitter - jitter / 2 : 0);
    const st = frameStep(now, next, fps);
    next = st.next;
    if (st.draw) n++;
  }
  return n / (ms / 1000);
}

// ---- The frame limit ---------------------------------------------------------------------------------

test('the limit comes at 30 on a touch screen and 60 elsewhere; choices 30, 60 and Full', () => {
  assert.deepEqual(FPS_CHOICES, [30, 60, 0]);
  assert.equal(defaultFps(true), 30);
  assert.equal(defaultFps(false), 60);
  assert.deepEqual(FPS_CHOICES.map(fpsLabel), ['30', '60', 'Full']);
  assert.equal(readFps(memoryStore(), true), 30);
  assert.equal(readFps(memoryStore(), false), 60);
  assert.equal(readFps(null, true), 30);
});

test('the chosen limit is kept in this browser and read back; nonsense falls back to the default', () => {
  const store = memoryStore();
  assert.equal(saveFps(store, 0), true);
  assert.equal(readFps(store, true), 0);
  assert.equal(readFps(store, false), 0);
  assert.equal(saveFps(store, 45), false, 'not one of the choices');
  assert.equal(readFps(store, true), 0);
  assert.equal(readFps(memoryStore({ [FRAMES_KEY]: 'not json' }), true), 30);
  assert.equal(readFps(memoryStore({ [FRAMES_KEY]: JSON.stringify({ fps: 144 }) }), false), 60);
  // The page's limit: changed from the menu, saved, and anyone listening is told.
  const lim = createFrameLimit(store, true);
  assert.equal(lim.get(), 0);
  const heard = [];
  const off = lim.on((v) => heard.push(v));
  lim.set(30);
  lim.set(30); // no change, no news
  lim.set(7); // refused
  assert.deepEqual(heard, [30]);
  assert.equal(createFrameLimit(store, false).get(), 30);
  off();
  lim.set(60);
  assert.deepEqual(heard, [30]);
  // Storage that refuses (a private window): the choice still holds for this page.
  const broken = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  const lim2 = createFrameLimit(broken, false);
  assert.equal(lim2.get(), 60);
  lim2.set(30);
  assert.equal(lim2.get(), 30);
});

test('30 frames a second on a 60, 90, 120 or 144 Hz screen, and 60 on the fast ones', () => {
  for (const hz of [60, 90, 120, 144]) {
    const at30 = drawn(hz, 30);
    assert.ok(at30 >= 29 && at30 <= 30.2, `${hz} Hz at 30: ${at30}`);
    const at60 = drawn(hz, 60);
    // (On 90 and 144 Hz no even beat gives exactly 60: within a few frames, never more.)
    assert.ok(at60 >= Math.min(hz, 60) * 0.9 && at60 <= 60.2, `${hz} Hz at 60: ${at60}`);
    assert.ok(Math.abs(drawn(hz, 0) - hz) < 1, `${hz} Hz at Full`);
  }
  // A 60 Hz screen at 60: every frame, even with the browser's clock jittering by a millisecond or two.
  assert.ok(drawn(60, 60, 10000, 3) > 59, 'frames lost to jitter at 60 on 60 Hz');
  assert.ok(Math.abs(drawn(60, 30, 10000, 3) - 30) < 0.5, '30 on 60 Hz with jitter');
  // Still screens.
  assert.ok(Math.abs(drawn(120, STILL_FPS) - STILL_FPS) < 0.5);
});

test('frames keep an even beat, and start again from now after a stall', () => {
  // 30 on 60 Hz: every other frame.
  let next = 0;
  const seq = [];
  for (let k = 0; k < 8; k++) { const st = frameStep(k * 1000 / 60, next, 30); next = st.next; seq.push(st.draw ? 1 : 0); }
  assert.deepEqual(seq, [1, 0, 1, 0, 1, 0, 1, 0]);
  // A frame offered a little early (within SLACK_MS) is drawn, and the beat does not drift.
  let st = frameStep(1000 - SLACK_MS + 0.5, 1000, 30);
  assert.equal(st.draw, true);
  assert.ok(Math.abs(st.next - (1000 + 1000 / 30)) < 1e-9);
  assert.equal(frameStep(1000 - SLACK_MS - 1, 1000, 30).draw, false);
  // Two seconds with no frame (a hidden page, a stall): drawn at once, the next a whole gap later.
  st = frameStep(5000, 3000, 30);
  assert.equal(st.draw, true);
  assert.ok(Math.abs(st.next - (5000 + 1000 / 30)) < 1e-9);
  // Full: every frame offered.
  assert.deepEqual(frameStep(123, 9999, 0), { draw: true, next: 123 });
});

test('still screens: the lobby, paused, the end of a game, never in training or just after a touch', () => {
  const quiet = INPUT_HOLD_MS + 1;
  assert.equal(stillScreen({ phase: 'lobby' }, quiet), true);
  assert.equal(stillScreen({ phase: 'won' }, quiet), true);
  assert.equal(stillScreen({ phase: 'lost' }, quiet), true);
  assert.equal(stillScreen({ phase: 'wave', pause: { by: 0 } }, quiet), true);
  assert.equal(stillScreen({ phase: 'build', pause: { by: 1 } }, quiet), true);
  assert.equal(stillScreen({ phase: 'wave' }, quiet), false);
  assert.equal(stillScreen({ phase: 'build' }, quiet), false);
  assert.equal(stillScreen({ phase: 'cards' }, quiet), false, 'the deal moves');
  assert.equal(stillScreen({ phase: 'lobby' }, INPUT_HOLD_MS - 1), false, 'somebody is touching the screen');
  assert.equal(stillScreen({ phase: 'wave', pause: { by: 0 } }, quiet, true), false, 'the training shift');
  assert.equal(stillScreen(null, quiet), false);
  assert.ok(STILL_FPS >= 8 && STILL_FPS <= 15);
});

// ---- The pixel ratio ---------------------------------------------------------------------------------

test('a touch screen draws at no more than 2 device pixels per CSS pixel; a mouse screen as it is', () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'devicePixelRatio');
  try {
    Object.defineProperty(globalThis, 'devicePixelRatio', { value: 3, configurable: true, writable: true });
    assert.equal(TOUCH_MAX_RATIO, 2);
    setMaxPixelRatio(maxRatioFor(true));
    assert.equal(pixelRatio(), 2);
    globalThis.devicePixelRatio = 1.5;
    assert.equal(pixelRatio(), 1.5, 'a screen below the cap keeps its own');
    globalThis.devicePixelRatio = 3;
    setMaxPixelRatio(maxRatioFor(false));
    assert.equal(pixelRatio(), 3);
    setMaxPixelRatio(0);
    assert.equal(pixelRatio(), 3);
    delete globalThis.devicePixelRatio;
    assert.equal(pixelRatio(), 1);
  } finally {
    setMaxPixelRatio(Infinity);
    if (had) Object.defineProperty(globalThis, 'devicePixelRatio', had); else delete globalThis.devicePixelRatio;
  }
});

test('sprites painted ahead: as many a second at 30 frames as at 60, never more than 2.5 times a frame', () => {
  assert.equal(paintMsFor(1000 / 60), 3);
  assert.equal(paintMsFor(1000 / 120), 3, 'a fast screen keeps the old budget a frame');
  assert.ok(Math.abs(paintMsFor(1000 / 30) - 6) < 1e-9);
  assert.equal(paintMsFor(100), 7.5, 'a still screen (10 a second): capped');
  assert.equal(paintMsFor(5000), 7.5, 'after a stall');
  assert.equal(paintMsFor(0), 3);
  assert.equal(paintMsFor(-5), 3);
  assert.ok(Math.abs(30 * paintMsFor(1000 / 30) - 60 * paintMsFor(1000 / 60)) < 1e-9);
  // The budget reads its ms when asked, so the renderer can set it each frame.
  let t = 0;
  const b = createPaintBudget({ ms: 3, clock: () => t });
  b.ms = 6;
  b.frame();
  b.begin(); t += 5; b.end();
  assert.equal(b.ok(), true);
  b.begin(); t += 2; b.end();
  assert.equal(b.ok(), false);
});

// ---- The sound's audio context sleeps ------------------------------------------------------------------

function fakeParam() {
  const p = { value: 0 };
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime',
    'cancelScheduledValues', 'setValueCurveAtTime', 'cancelAndHoldAtTime']) p[m] = () => p;
  return p;
}
function fakeNode() {
  const t = { connect: (d) => d, disconnect() {}, start() {}, stop() {}, onended: null };
  return new Proxy(t, { get(o, k) { if (k in o || typeof k === 'symbol' || k === 'then') return o[k]; return (o[k] = fakeParam()); } });
}
/** An AudioContext that only keeps its state, with suspend and resume and their statechange. */
class SleepyContext {
  constructor() { this.state = 'suspended'; this.currentTime = 1; this.sampleRate = 8000; this.destination = fakeNode(); this.fns = []; this.calls = []; }
  createGain() { return fakeNode(); }
  createOscillator() { return fakeNode(); }
  createBiquadFilter() { return fakeNode(); }
  createBufferSource() { return fakeNode(); }
  createWaveShaper() { return fakeNode(); }
  createDynamicsCompressor() { return fakeNode(); }
  createBuffer(ch, n) { return { getChannelData: () => new Float32Array(n) }; }
  addEventListener(type, fn) { if (type === 'statechange') this.fns.push(fn); }
  removeEventListener() {}
  set(st) { if (this.state === st) return; this.state = st; for (const f of this.fns) f(); }
  suspend() { this.calls.push('suspend'); this.set('suspended'); return Promise.resolve(); }
  resume() { this.calls.push('resume'); this.set('running'); return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
}

/** Runs `fn(page)` with stand-ins for the browser's audio, page, storage and clock. */
async function withPage(levels, fn) {
  const saved = {};
  for (const k of ['AudioContext', 'document', 'localStorage', 'performance']) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const page = { hidden: false, fns: [], ctx: null, ms: 1000 };
  page.addEventListener = (type, f) => { if (type === 'visibilitychange') page.fns.push(f); };
  page.removeEventListener = () => {};
  page.hide = (on) => { page.hidden = on; for (const f of page.fns) f(); };
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  set('AudioContext', class extends SleepyContext { constructor() { super(); page.ctx = this; } });
  set('document', page);
  set('localStorage', memoryStore({ 'returnsDept.sound': JSON.stringify(levels) }));
  set('performance', { now: () => page.ms });
  mock.timers.enable({ apis: ['setTimeout'] });
  page.wait = (ms) => { page.ms += ms; mock.timers.tick(ms); };
  try {
    return await fn(page);
  } finally {
    mock.timers.reset();
    for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

const session = () => {
  const hs = {};
  return { me: 0, state: {}, on(type, f) { hs[type] = f; return () => {}; }, emit: (type, m) => hs[type] && hs[type](m) };
};

test('the audio context sleeps while the page is hidden, and wakes when it is back', async () => {
  await withPage({}, (page) => {
    const sound = createSound();
    sound.unlock();
    assert.equal(page.ctx.state, 'running');
    page.hide(true);
    assert.equal(page.ctx.state, 'suspended');
    page.hide(false);
    assert.equal(page.ctx.state, 'running', 'the music is on: it wakes at once');
    sound.destroy();
  });
});

test('with every level at 0 it sleeps; turned up, it wakes', async () => {
  await withPage({ volume: 0 }, async (page) => {
    const sound = createSound();
    // (The tap that unlocks it starts it, as a browser needs; once it has started, back to sleep.)
    sound.unlock();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(page.ctx.state, 'suspended', 'nothing can be heard');
    sound.set('volume', 0.5);
    assert.equal(page.ctx.state, 'running');
    for (const k of ['money', 'shoppers', 'store', 'events', 'music', 'voice']) sound.set(k, 0);
    assert.equal(page.ctx.state, 'suspended');
    sound.set('money', 1);
    // (Money on, music off: awake for a moment, the slider's own sample, then asleep when quiet.)
    page.wait(10000);
    assert.equal(page.ctx.state, 'suspended');
    sound.destroy();
  });
});

test('with the music off it sleeps once all is quiet, and the next sound wakes it and is still played', async () => {
  await withPage({ music: 0 }, (page) => {
    const sound = createSound();
    const ses = session();
    sound.attach(ses);
    sound.unlock();
    assert.equal(page.ctx.state, 'running', 'the tap that unlocked it');
    page.wait(6000);
    assert.equal(page.ctx.state, 'suspended', 'quiet for IDLE_MS');
    // A sale: built on the stopped clock, and the context woken to play it.
    let made = 0;
    const was = page.ctx.createOscillator;
    page.ctx.createOscillator = () => { made++; return was.call(page.ctx); };
    page.ctx.createBufferSource = () => { made++; return fakeNode(); };
    ses.emit('fx', [{ e: 'bought', v: 40 }]);
    assert.ok(made > 0, 'the sound was not built while asleep');
    assert.equal(page.ctx.state, 'running');
    page.wait(2000);
    assert.equal(page.ctx.state, 'running', 'not straight back to sleep');
    page.wait(8000);
    assert.equal(page.ctx.state, 'suspended');
    // Hidden: nothing is built and nothing wakes it.
    page.hide(true);
    made = 0;
    ses.emit('fx', [{ e: 'bought', v: 40 }]);
    assert.equal(made, 0);
    assert.equal(page.ctx.state, 'suspended');
    sound.destroy();
  });
});

test('with the music on (as the game comes) it never sleeps while the page shows', async () => {
  await withPage({}, (page) => {
    const sound = createSound();
    sound.unlock();
    page.wait(60000);
    assert.equal(page.ctx.state, 'running');
    assert.deepEqual(page.ctx.calls.filter((c) => c === 'suspend'), []);
    sound.destroy();
  });
});
