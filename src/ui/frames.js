// How often the game screen is drawn (0.5.02, a player: "the game used a lot of battery, more than
// Clash of Clans"). Many phones refresh 90 or 120 times a second, and the browser offers the page
// a frame every time; drawing the whole floor that often costs a phone's battery two to four times
// what 30 frames a second does, for movement the eye barely tells apart (the renderer glides
// shoppers and belt items between the simulation's 30 steps a second by the time, not by frames).
//
// The player picks the limit in the sound and settings menu: 30, 60, or Full (every frame the
// screen offers). It comes at 30 on a touch screen and 60 elsewhere, and is kept in this browser
// (localStorage, like the sound levels and the screen switches), never in the game state. It
// limits drawing only: the simulation and the network keep their own timer (src/net/session.js).
//
// Still screens (the lobby, a paused game, the end of a game) are drawn at STILL_FPS while
// nobody is touching anything; any touch, click, key or wheel brings the full limit back at once.
//
// Pure apart from the storage it is handed, so the tests run it in Node with a stand-in.

export const FRAMES_KEY = 'returns-dept.frames';

/** The choices in the menu, in its order: frames a second, 0 meaning every frame the screen offers. */
export const FPS_CHOICES = Object.freeze([30, 60, 0]);

/** Frames a second for still screens (the lobby, paused, the end of a game) while nobody touches anything. */
export const STILL_FPS = 10;

/** How long after the last touch, click, key or wheel a still screen goes back to STILL_FPS (ms). */
export const INPUT_HOLD_MS = 1500;

/** A frame offered up to this many milliseconds before it is due is drawn (the browser's clock jitters). */
export const SLACK_MS = 4;

/** The limit a device starts with: 30 on a touch screen (a phone or tablet), 60 elsewhere. */
export const defaultFps = (touch) => (touch ? 30 : 60);

/** The saved limit, or the device's default if none is saved (or it is not one of the choices). */
export function readFps(store, touch) {
  let raw = null;
  try { raw = JSON.parse(store?.getItem(FRAMES_KEY) || 'null'); } catch { raw = null; }
  const v = raw && typeof raw === 'object' ? raw.fps : undefined;
  return FPS_CHOICES.includes(v) ? v : defaultFps(touch);
}

/** Keeps a limit (one of FPS_CHOICES; anything else is ignored). Returns whether it was kept. */
export function saveFps(store, fps) {
  if (!FPS_CHOICES.includes(fps)) return false;
  try { store?.setItem(FRAMES_KEY, JSON.stringify({ fps })); } catch { /* not remembered, no harm */ }
  return true;
}

/** The words for a choice in the menu. */
export const fpsLabel = (fps) => (fps > 0 ? String(fps) : 'Full');

/**
 * Whether a frame the browser offers at `now` (ms) is drawn, under a limit of `fps` frames a second
 * (0: every one), and when the next is due. `next` is when this one was due (0 at the start).
 * Drawn frames keep an even beat (each due one interval after the last was due), so 30 on a 60, 90 or
 * 120 Hz screen is every second, third or fourth frame; after a stall it starts again from now.
 * @returns {{draw: boolean, next: number}}
 */
export function frameStep(now, next, fps) {
  if (!(fps > 0)) return { draw: true, next: now };
  if (now < next - SLACK_MS) return { draw: false, next };
  const gap = 1000 / fps;
  const after = next + gap;
  return { draw: true, next: after > now ? after : now + gap };
}

/**
 * Whether the screen shows nothing that needs the full rate, so it may be drawn at STILL_FPS: the
 * lobby, a paused game or a finished one, outside the training shift (whose marks bounce), and
 * nobody has touched anything for INPUT_HOLD_MS.
 * @param {Object} s the game state
 * @param {number} sinceInput ms since the last touch, click, key or wheel
 * @param {boolean} [training]
 */
export function stillScreen(s, sinceInput, training = false) {
  if (!s || training || sinceInput < INPUT_HOLD_MS) return false;
  return s.phase === 'lobby' || s.phase === 'won' || s.phase === 'lost' || !!s.pause;
}

/**
 * The page's limit, shared by the game screen and the menu (one per page). `touch` decides the
 * default; `store` is localStorage or a stand-in.
 */
export function createFrameLimit(store = defaultStore(), touch = false) {
  let fps = readFps(store, touch);
  const listeners = new Set();
  return {
    get: () => fps,
    set(v) {
      v = Number(v);
      if (v === fps || !saveFps(store, v)) return;
      fps = v;
      for (const fn of [...listeners]) fn(fps);
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

function defaultStore() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

let shared = null;
/** The page's one frame limit (its default from whether this is a touch screen). */
export function frameLimit() {
  if (!shared) shared = createFrameLimit(defaultStore(), typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  return shared;
}
