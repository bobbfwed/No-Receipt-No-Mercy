// What The Back draws under the shop's security (0.5, the owner's "the two floors stop blocking each
// other"). Every tile of a security building that takes supplies is a hatch: it takes what it can use
// straight off a belt running under it, or off the top lane (the bridge) of an Overpass. An Unpaid
// Intern on or beside one of its tiles hands things up to it too. The drawing needs, per tile, which
// kind of hatch frame to draw, and per building whether anything at all can feed it.
//
// Pure (no DOM): tested in Node. The layout is worked out from the rules' own functions (hatchOver,
// hatchLane, isSupplied) and cached against gridVer and backVer, so a frame only reads arrays.
import { BUILD, hatchOver, hatchLane, isSupplied, internReach, tilesOf, footprint } from '../sim/index.js';

/** Per tile: no security with hatches over it. */
export const NO_HATCH = -1;
/** Per tile: a hatch over something it cannot take from (an empty tile, a machine, a Splitter...): a dim frame. */
export const HATCH_DIM = 0;
/** Per tile: a hatch over a belt (both rows in reach). */
export const HATCH_ON_BELT = 1;
/** Per tile: a hatch over an Overpass (only its top lane, the bridge, in reach). */
export const HATCH_ON_BRIDGE = 2;

let last = null;

/**
 * The hatches of the current layout:
 *   lane     Int8Array, per tile: NO_HATCH, HATCH_DIM, HATCH_ON_BELT or HATCH_ON_BRIDGE
 *   anchors  Int32Array: the anchor tile of every standing security building with hatches, in tile order
 *   fed      Uint8Array, per entry of anchors: 1 when The Back can supply it (isSupplied), else 0
 *   at       Int32Array, per tile: the index into anchors of the building whose anchor is that tile, or -1
 * Cached against the state's grid and Back arrays and their versions; read-only for callers.
 */
export function hatchLayout(s) {
  const grid = s.grid, back = s.back;
  if (last && last.grid === grid && last.back === back && last.gridVer === s.gridVer && last.backVer === s.backVer && last.w === s.w) return last.out;
  const n = grid.length;
  const lane = new Int8Array(n).fill(NO_HATCH);
  const at = new Int32Array(n).fill(-1);
  const list = [];
  for (let i = 0; i < n; i++) {
    const g = grid[i];
    if (!g) continue;
    if (hatchOver(s, i) < 0) continue;
    lane[i] = back ? hatchLane(s, i) : HATCH_DIM;
    if (g.part === undefined) { at[i] = list.length; list.push(i); }
  }
  const anchors = Int32Array.from(list);
  const fed = new Uint8Array(anchors.length);
  for (let k = 0; k < anchors.length; k++) fed[k] = back && isSupplied(s, anchors[k]) ? 1 : 0;
  const out = { lane, anchors, fed, at };
  last = { grid, back, gridVer: s.gridVer, backVer: s.backVer, w: s.w, out };
  return out;
}

/**
 * How The Back reaches a set of shop tiles (a standing building's footprint, or where one would go):
 * { belts (tiles over a belt), bridges (tiles over an Overpass), interns (Unpaid Interns on or beside
 * any of the tiles, each once) }. The same test as the rules' isSupplied, counted.
 */
export function feedAt(s, tiles) {
  const back = s.back, w = s.w, h = s.h;
  const out = { belts: 0, bridges: 0, interns: 0 };
  if (!back || !tiles) return out;
  const seen = [];
  for (const t of tiles) {
    const p = back[t];
    if (p && p.k === 'conv') out.belts++;
    else if (p && p.k === 'over') out.bridges++;
    const x = t % w, y = (t / w) | 0;
    for (let k = -1; k < 4; k++) {
      const nx = k < 0 ? x : x + (k === 0 ? 1 : k === 2 ? -1 : 0), ny = k < 0 ? y : y + (k === 1 ? 1 : k === 3 ? -1 : 0);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const u = ny * w + nx, q = back[u];
      if (q && q.k === 'intern' && !seen.includes(u)) { seen.push(u); out.interns++; }
    }
  }
  return out;
}

/** True when a building of kind k would take supplies from The Back if put down at (x, y) facing d (the shop floor's placement cue). Null for a kind with no hatches. */
export function wouldBeFed(s, k, x, y, d = 0) {
  if (!Object.hasOwn(BUILD, k) || !BUILD[k].hatch) return null;
  const f = feedAt(s, footprint(s, k, x, y, d));
  return f.belts + f.bridges + f.interns > 0;
}

/**
 * How the building on anchor tile ai is supplied, for its sheet: 'belt' (a belt or an Overpass's top
 * lane under it), 'intern' (only an Unpaid Intern beside it), 'both', or 'none'. Null for a building
 * that takes no supplies.
 */
export function supplyRoute(s, ai) {
  const b = s.grid && s.grid[ai];
  if (!b || b.part !== undefined || !BUILD[b.k] || !BUILD[b.k].hatch) return null;
  const f = feedAt(s, tilesOf(s, ai));
  const belt = f.belts + f.bridges > 0;
  return belt && f.interns ? 'both' : belt ? 'belt' : f.interns ? 'intern' : 'none';
}

/** The sentence on a security building's sheet about how it is supplied (supplyRoute's answer). */
export const SUPPLY_WORDS = {
  belt: 'Supplied by a belt under it: it takes what it can use as the belt passes.',
  intern: 'Supplied by an Unpaid Intern beside it, who hands up what it can use.',
  both: 'Supplied by a belt under it and an Unpaid Intern beside it.',
  none: 'Not supplied: run a belt under it in The Back, or stand an Unpaid Intern beside it.',
};

/** The same in a word or two, for a phone's compact sheet (its heading). */
export const SUPPLY_SHORT = { belt: 'FED: BELT', intern: 'FED: INTERN', both: 'FED: BELT + INTERN', none: 'NOT SUPPLIED' };

/**
 * The tiles an Unpaid Intern on tile i hands up to (0.5): his own and the four beside it that are on
 * the map, into out (an array, cleared first). For drawing his reach.
 */
export function internTiles(s, i, out = []) {
  out.length = 0;
  const w = s.w, h = s.h, x = i % w, y = (i / w) | 0;
  out.push(i);
  if (x + 1 < w) out.push(i + 1);
  if (y + 1 < h) out.push(i + w);
  if (x > 0) out.push(i - 1);
  if (y > 0) out.push(i - w);
  return out;
}

/** The buildings an Intern on tile i hands up to (the rules' internReach), cached per tile and layout. */
const reachCache = { key: '', list: [] };
export function internBuildings(s, i) {
  const key = `${i},${s.gridVer},${s.w}`;
  if (reachCache.key !== key || reachCache.grid !== s.grid) {
    reachCache.key = key;
    reachCache.grid = s.grid;
    reachCache.list = internReach(s, i);
  }
  return reachCache.list;
}
