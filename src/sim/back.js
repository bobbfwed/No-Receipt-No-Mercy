// The Back (0.4): the floor under the shop, where belts carry returned junk and supplies between
// its parts. docs/architecture.md, "The Back", is the contract this file keeps.
//
// The parts live in state.back (one entry per tile, like state.grid). Their shapes:
//   belt          { k: 'conv', o, d, it: [code, pos, code, pos, ...], it2: [...], r }  two rows
//                                              (0.4.03), front item first: it the left row, it2 the
//                                              right, as seen travelling along d; r: the row that
//                                              goes first the next time both offer an item to the
//                                              same place, the one that did not hand over last (0
//                                              left, 1 right; absent reads 0)
//   Splitter      { k: 'split', o, d, h, hr, r }  h: the item it holds (0 when empty); hr: the row
//                                              it came in on (0 left, 1 right; absent reads 0), the
//                                              row it goes back onto; r: which way took the last one
//                                              (0 front, 1 left, 2 right)
//   Side Swapper  { k: 'swap', o, d, h, h2, w }  (0.4.04) two hands: h the item that came in on the
//                                              left row, h2 the right (0 when empty); h goes on
//                                              along the right row, h2 along the left; w: the hand
//                                              that tries first next time (0 left, 1 right)
//   Side Shover   { k: 'shove', o, d, h, h2, w, sd }  (0.5) hands as a Side Swapper's; both go on
//                                              along row sd (0 left, the default; 1 right), which
//                                              the `side` command flips
//   Shuffler      { k: 'shuffle', o, d, h, h2, l, l2, r, w }  (0.4.04) h goes on along the left row,
//                                              h2 the right; l, l2: the last item given to each
//                                              (0 none yet); r: the row for the next item when the
//                                              last items do not decide (see shuffleHand); w as above
//   Overpass      { k: 'over', o, a, a2, b, b2, r }  two lanes that do not mix, each with two rows
//                                              like a belt's: a (left row) and a2 (right row) east-
//                                              west, b and b2 north-south, left and right as seen
//                                              along the way that lane runs; which way each runs is
//                                              read from the layout (see overpassDirs), never
//                                              stored; r: bit 0 is lane a's next row to go first,
//                                              bit 1 lane b's (as a belt's r)
//   Unpaid Intern { k: 'intern', o, d, h, hr, t, r, hu }  h: the item in his hand; hr: the row he
//                                              took it from (as a Splitter's); t: ticks before he
//                                              hands it on; r: the row he takes from when the best
//                                              item of each row is level, the one he did not take
//                                              from last; hu (0.5): which of the buildings in his
//                                              reach (internReach) is offered his item first next
//                                              time (absent reads 0)
//   Returns Drop  { k: 'drop', t, lv, r }      t: ticks to the next junk; lv: its cash level (the dropUp
//                                              command); r: the way (0-3, as DIRS) that took the last
//                                              junk; owned by nobody. No facing since 0.4.01: it
//                                              shares out to its four sides like a Splitter
//   Clearance Bin { k: 'bin', o }
//   machine       { k, o, d, n, t, out }       k: still, cannery, spooler or bender (BUILD[k].supply
//                                              is the track of the supply it makes); n: junk waiting
//                                              (up to 2); t: ticks left on the one being worked; out:
//                                              the supply made and waiting to go out of its front (0
//                                              if none)
//   Bundler       { k: 'bundle', o, d, h, h2, m, t, out }  (0.5) h: the item in its left hand, h2
//                                              its right (0 when empty); m: the bundle being made
//                                              while t > 0 (0 if none); t, out as a machine's
//   BOGO Machine  { k: 'bogo', o, d, h, t, cp, cp2 }  (0.5) h: the item being copied (or waiting
//                                              to start, while t is 0); t: ticks left; cp, cp2: the
//                                              left and the right copy waiting to go out (0 once gone)
// An item is a small whole number (see "Items" below). A position on a belt is a whole number from
// 0 (just come on) to BACK.sub (leaving), so every browser moves items exactly alike.
//
// Stock (stage 3): a security building keeps what it is sent as `b.s` on the building, by track, as
// runs in the order they arrived: { dmg: [tier, uses, tier, uses, ...], ... }. Whole numbers only.
// A track's oldest run sets its level (levelIn in upgrades.js); using the building takes uses off it
// (useWork, useStock); an empty track is deleted, and so is an empty `s`. Since 0.5 it takes its
// supplies through hatches: straight off a belt (or an Overpass's top lane) under it, and from an
// Unpaid Intern beside it (see "Hatches" below). Neither floor blocks the other.
//
// Every hand-over goes through wants() and give(), so a new part only has to answer those two.
// Lanes and parts are stepped downstream first (a part after whatever it hands to), so a full line
// moves as one and nothing moves twice in a tick. That order is worked out from the layout and kept
// in a WeakMap against state.backVer: it is never part of the state.
import { BACK, BUILD, TICK_HZ, buildDef } from './constants.js';
// (state.js and cards.js import from this file too. That is safe: none uses another while loading.)
import { earn, bump, inBounds, idxOf, tilesOf } from './state.js';
import { buildPrice, cardDrop, cardBin, cardFast, cardUnits, cardWork, cardUses } from './cards.js';

const SUB = BACK.sub, GAP = BACK.gap, STEP = BACK.step, END = BACK.end;
/** Where an item lands when it comes onto a belt from the side. */
const MID = SUB / 2;
/** Seconds to ticks, never less than one. */
const ticks = (s) => Math.max(1, Math.round(s * TICK_HZ));

// ---------------------------------------------------------------------------------------------
// Items

/** Returned junk, the only thing a Returns Drop puts out. */
export const JUNK = 1;

/**
 * The four supplies, in the order of their digits in an item's number (0.5): Bottled Spite (track
 * `dmg`), Rage Cola (`spd`), Extension Cord (`rng`), Razor Wire (`wire`). A track's place in this
 * list is its supply's number everywhere in the rules (n below).
 */
export const SUPPLY_TRACKS = ['dmg', 'spd', 'rng', 'wire'];
/** Every track a building can hold stock in, in a fixed order (the checksum walks them so). */
export const STOCK_TRACKS = SUPPLY_TRACKS;

/** The value of each supply's digit in an item's number, by supply (SUPPLY_TRACKS order). */
const PLACE = [1, 10, 100, 1000];
/** Every supply item's number is at least this: the 1 in front of the four digits. */
const SUPPLY_BASE = 10000;

/**
 * Items (0.5, the owner's "combining keeps the best of each"). An item is a whole number. Junk is 1.
 * A supply item is 10000 + 1000 * wire + 100 * cord + 10 * cola + spite, each digit the brand of
 * that supply in it, 0 (not in it) to 4 (Platinum: 1 Store Brand, 2 Name Brand, 3 Premium), at
 * least one of them not 0. So Store Brand Bottled Spite is 10001, Platinum Razor Wire 14000, and
 * Name Brand Spite bundled with Premium Rage Cola 10032. (Until 0.5 a supply was 10 * type + tier,
 * one supply to an item.)
 * @returns {boolean} whether `code` is a supply item (anything but junk and nonsense)
 */
export function isSupply(code) {
  if (!(code > SUPPLY_BASE && code <= SUPPLY_BASE + 4444) || code !== (code | 0)) return false;
  for (let n = 0; n < 4; n++) if (((code / PLACE[n]) | 0) % 10 > 4) return false;
  return true;
}

/**
 * The item holding each supply at the brand given (0 for none), in SUPPLY_TRACKS order: Bottled
 * Spite, Rage Cola, Extension Cord, Razor Wire. Junk when every brand is 0. Brands are clamped to 0..4.
 */
export function supplyCode(spite = 0, cola = 0, cord = 0, wire = 0) {
  const c = (v) => Math.max(0, Math.min(4, v | 0));
  const s = c(spite), o = c(cola), r = c(cord), w = c(wire);
  return s || o || r || w ? SUPPLY_BASE + 1000 * w + 100 * r + 10 * o + s : JUNK;
}

/** The item holding one supply, of track `track` ('dmg', 'spd', 'rng' or 'wire'), at `brand` (1 to 4). */
export function singleSupply(track, brand = 1) {
  const n = SUPPLY_TRACKS.indexOf(track);
  return n < 0 || !(brand >= 1) ? JUNK : SUPPLY_BASE + PLACE[n] * Math.min(4, brand | 0);
}

/**
 * The item holding one supply, named by the type number it had until 0.5 (1 Bottled Spite, 2 Rage
 * Cola, 3 Extension Cord, 5 Razor Wire) at `tier` (1 to 4); junk for type 0. Kept for the tests and
 * tools that make single supplies this way: it gives the 0.5 number (itemCode(1, 1) is 10001), never
 * the old one. New code uses singleSupply or supplyCode.
 */
export const itemCode = (type, tier) => (type ? singleSupply(['', 'dmg', 'spd', 'rng', '', 'wire'][type] || '', tier) : JUNK);

/** The brand (0 to 4) of supply n (its place in SUPPLY_TRACKS) in item `code`; 0 for junk. */
export const brandAt = (code, n) => (code > SUPPLY_BASE ? ((code / PLACE[n]) | 0) % 10 : 0);

/** The brand (0 to 4) of the supply of track `track` in item `code`; 0 when it has none, and for junk. */
export const brandOf = (code, track) => {
  const n = SUPPLY_TRACKS.indexOf(track);
  return n < 0 ? 0 : brandAt(code, n);
};

/** The brands in an item, as [spite, cola, cord, wire] (SUPPLY_TRACKS order); all 0 for junk. */
export function itemTiers(code) {
  return [brandAt(code, 0), brandAt(code, 1), brandAt(code, 2), brandAt(code, 3)];
}

/** The highest brand in an item (1 to 4), 0 for junk. */
export function itemTop(code) {
  let top = 0;
  for (let n = 0; n < 4; n++) { const b = brandAt(code, n); if (b > top) top = b; }
  return top;
}

/**
 * What a Bundler makes of items a and b (0.5, the owner's rule). Two identical items: one item with
 * every supply in it a brand higher, Platinum staying Platinum (so two identical all-Platinum items
 * give one of the same). Two different items: one item holding every supply either had, at the
 * higher brand where both had it. Junk adds nothing (a Bundler never takes it).
 */
export function bundleOf(a, b) {
  if (!isSupply(a)) return isSupply(b) ? b : JUNK;
  if (!isSupply(b)) return a;
  let out = SUPPLY_BASE;
  for (let n = 0; n < 4; n++) {
    const x = brandAt(a, n), y = brandAt(b, n);
    const v = a === b ? (x ? Math.min(4, x + 1) : 0) : Math.max(x, y);
    out += v * PLACE[n];
  }
  return out;
}

/**
 * The row a machine or a Bundler hands its product over with from its front (0.5): it has no row of
 * its own, and everything reads it as the left row (itemRow), a Bundler's hands too (the left hand
 * only: the conductor's decision after the review of 0.5, from the owner's "Both left and right side
 * of the belt need to be supplied"; until then into whichever hand was empty). A Returns Drop passes
 * the plain left row, -1, which reads the same.
 */
const NOROW = -3;

/** True for a part that makes things and puts them out of its front only: a machine, a Bundler, a BOGO Machine. */
const makes = (p) => p.k === 'bundle' || p.k === 'bogo' || !!BUILD[p.k].supply;

/**
 * The parts with a hand for each row of the belt behind them (0.4.04): the Side Swapper, the
 * Shuffler and (0.5) the Side Shover. Each takes from behind only, and only into an empty hand.
 */
const TWO_HANDS = new Set(['swap', 'shuffle', 'shove']);

/** Whether part p takes items only from behind (travelling its way, d): every part with a facing but a belt and a machine. */
const behindOnly = (p) => p.k === 'split' || p.k === 'intern' || p.k === 'bundle' || p.k === 'bogo' || TWO_HANDS.has(p.k);

/**
 * Ticks between two pieces of junk from a Returns Drop with `lv` cash levels. With `state`, the
 * game's cards count too (the offatruck card: cardDrop); without, the plain time.
 */
export const dropTicks = (lv = 0, state = null) =>
  Math.max(1, Math.round((BACK.dropSecs * BACK.dropMul ** (lv | 0) * TICK_HZ) / (state ? cardDrop(state) : 1)));

/**
 * Ticks a machine takes to make one supply in this game (the artisanal card slows it). The drawing
 * of its progress reads the same number.
 */
export const makeTicks = (state) => ticks(BACK.makeSecs * cardWork(state));
/**
 * Ticks a Bundler takes to bundle items a and b (0.5): BACK.bundleSecs by the higher top brand of
 * the two (itemTop), so a pair holding a Premium supply takes as long as anything Premium; the
 * artisanal card slows it, asseenontv speeds it up.
 */
export const bundleTicks = (state, a, b) =>
  ticks((BACK.bundleSecs[Math.max(itemTop(a), itemTop(b))] * cardWork(state)) / cardFast(state));
/** Ticks a BOGO Machine takes to copy item `code` (0.5): BACK.bogoSecs by its top brand, the same cards as a Bundler. */
export const bogoTicks = (state, code) => ticks((BACK.bogoSecs[itemTop(code)] * cardWork(state)) / cardFast(state));

/** The most units of one supply a building holds in this game (BACK.stockUnits; the regifting card adds). */
export const stockCap = (state) => BACK.stockUnits + (state ? cardUnits(state) : 0);

/**
 * What a Clearance Bin pays for item `code` in this game (lootbox pays more): nothing for junk; for
 * a supply item, BACK.binPay at each supply's brand, added up (0.5: a bundle pays what its supplies
 * would apart).
 */
export function binPayFor(state, code) {
  if (!isSupply(code)) return 0;
  let v = 0;
  for (let n = 0; n < 4; n++) v += BACK.binPay[brandAt(code, n)] || 0;
  return v * cardBin(state);
}

/**
 * A Returns Drop as the map puts it down (makeDrops in maps.js). It has no facing (0.4.01): it
 * offers its junk to its four sides in turn, so r 3 means the first goes east.
 */
export const newDrop = () => ({ k: 'drop', t: dropTicks(0), lv: 0, r: 3 });

/**
 * Training mode only (0.4, the training shift's lessons on The Back): puts Returns Drops on the
 * given tiles of The Back, as [x, y] each (a third number, the facing drops had until 0.4.01, is
 * ignored). A game made without a map has no drops (only
 * the maps place them, makeDrops in maps.js), and the lessons need a couple close to the security
 * they feed. A tile that is a wall or already holds a part is left alone; does nothing outside
 * training, so no real game can be given extra junk.
 * (0.5) `lv`: the cash level (MORE JUNK) they start at, 0 to BACK.dropUpMax, so the training shift
 * can keep its lessons from waiting on slow junk; they then work exactly as a drop bought up to that
 * level, and can be bought further.
 * @returns {number} how many were put down
 */
export function addTrainingDrops(state, list, lv = 0) {
  if (!state.training || !state.back) return 0;
  const level = Math.max(0, Math.min(BACK.dropUpMax, lv | 0));
  let n = 0;
  for (const [x, y] of list) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= state.w || y >= state.h) continue;
    const i = y * state.w + x;
    if (state.tiles[i] === '#' || state.back[i]) continue;
    const p = newDrop();
    if (level) { p.lv = level; p.t = dropTicks(level, state); }
    state.back[i] = p;
    n++;
  }
  if (n) state.backVer = (state.backVer | 0) + 1;
  return n;
}

/** A Back part as a player puts it down: kind k, owned by o, facing d. */
export function newPart(k, o, d = 0) {
  const p = { k, o };
  if (BUILD[k].rot) p.d = d & 3;
  if (k === 'conv') { p.it = []; p.it2 = []; }
  else if (k === 'split') { p.h = 0; p.hr = 0; p.r = 2; } // (r 2: the first item goes to the front)
  else if (k === 'over') { p.a = []; p.a2 = []; p.b = []; p.b2 = []; }
  else if (k === 'intern') { p.h = 0; p.hr = 0; p.t = 0; p.hu = 0; }
  else if (k === 'swap') { p.h = 0; p.h2 = 0; p.w = 0; }
  else if (k === 'shove') { p.h = 0; p.h2 = 0; p.w = 0; p.sd = 0; }
  else if (k === 'shuffle') { p.h = 0; p.h2 = 0; p.l = 0; p.l2 = 0; p.r = 0; p.w = 0; }
  else if (k === 'bundle') { p.h = 0; p.h2 = 0; p.m = 0; p.t = 0; p.out = 0; }
  else if (k === 'bogo') { p.h = 0; p.t = 0; p.cp = 0; p.cp2 = 0; }
  else if (BUILD[k].supply) { p.n = 0; p.t = 0; p.out = 0; }
  return p;
}

/**
 * What a part laid over a plain belt keeps of the items riding it (0.4.01: the `line` command's
 * crossings, and a part placed on a belt): an Overpass keeps them all, on the lane that runs the
 * belt's way, each row on its own row (it on a or b, it2 on a2 or b2), at their positions; a
 * Splitter the item furthest along of both rows (level: the left row's), in its hand, with the row
 * it was on (hr), so it goes back onto that row; a Side Swapper, Shuffler (0.4.04) or Side Shover
 * (0.5) the front item of each row, in the hand for that row; a Bundler (0.5) the same, but only a
 * supply (it takes no junk); anything else none.
 */
export function takeOverBelt(belt, p) {
  const it = belt.it || [], it2 = belt.it2 || [];
  if (p.k === 'bundle') {
    if (it.length && isSupply(it[0])) p.h = it[0];
    if (it2.length && isSupply(it2[0])) p.h2 = it2[0];
    return;
  }
  if (TWO_HANDS.has(p.k)) {
    if (it.length) p.h = it[0];
    if (it2.length) p.h2 = it2[0];
    if (p.k === 'shuffle') { p.l = p.h; p.l2 = p.h2; }
    return;
  }
  if (p.k === 'over') {
    const v = belt.d & 1;
    const lane = v ? p.b : p.a, lane2 = v ? p.b2 : p.a2;
    for (const x of it) lane.push(x);
    for (const x of it2) lane2.push(x);
  } else if (p.k === 'split') {
    if (it.length && !(it2.length && it2[1] > it[1])) { p.h = it[0]; p.hr = 0; }
    else if (it2.length) { p.h = it2[0]; p.hr = 1; }
  }
}

/**
 * Brings The Back of a state made before 0.4.03 up to date: a belt without its right row (`it2`)
 * gets an empty one, and an Overpass without its right rows (`a2`, `b2`) empty ones (any missing
 * left row too). Called wherever a state comes in from outside (a saved game resumed, a copy from
 * the host: session.js) and whenever the lane order is worked out again (build), so the per-tick
 * code never has to check. Changes nothing a game plays by: the rows added are empty.
 * @returns {boolean} whether anything was added
 */
export function fillBack(state) {
  const back = state && state.back;
  if (!Array.isArray(back)) return false;
  let added = false;
  for (let i = 0; i < back.length; i++) {
    const p = back[i];
    if (!p) continue;
    if (p.k === 'conv') {
      if (!Array.isArray(p.it)) { p.it = []; added = true; }
      if (!Array.isArray(p.it2)) { p.it2 = []; added = true; }
    } else if (p.k === 'over') {
      if (!Array.isArray(p.a)) { p.a = []; added = true; }
      if (!Array.isArray(p.a2)) { p.a2 = []; added = true; }
      if (!Array.isArray(p.b)) { p.b = []; added = true; }
      if (!Array.isArray(p.b2)) { p.b2 = []; added = true; }
    }
  }
  return added;
}

// ---------------------------------------------------------------------------------------------
// The lane order, derived from the layout and cached against state.backVer.

// What a node in the order is. A belt is one lane; an Overpass is two (a and b); the parts that
// pass items on are one node each. Clearance Bins only take, so they need no turn of their own.
// (8 was the Rebrander's and 9 the Side Splitter's until 0.5.)
const CONV = 1, OVA = 2, OVB = 3, SPLIT = 4, INTERN = 5, DROP = 6, MACHINE = 7, BUNDLE = 8, BOGO = 9, SWAP = 10, SHUFFLE = 11, SHOVE = 12;

const CACHE = new WeakMap();

/** The tile next to tile i in direction d (0 east, 1 south, 2 west, 3 north), or -1 off the map. */
function nb(W, H, i, d) {
  const x = (i % W) + (d === 0 ? 1 : d === 2 ? -1 : 0), y = ((i / W) | 0) + (d === 1 ? 1 : d === 3 ? -1 : 0);
  return x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x;
}

/** Whether a part (not an Overpass) puts items out in direction dir. */
function sendsToward(p, dir) {
  if (!p) return false;
  if (p.k === 'conv' || p.k === 'intern' || TWO_HANDS.has(p.k) || makes(p)) return p.d === dir;
  if (p.k === 'split') return dir !== ((p.d + 2) & 3);
  // (A Returns Drop shares out to all four sides, 0.4.01.)
  return p.k === 'drop';
}

/**
 * Whether part p, on the tile an Overpass lane would hand into travelling in direction dir, takes
 * from it and carries the flow on that way (0.4.01, for overpassLanes): a belt running that way, a
 * part that takes from behind only facing that way (a Splitter, the row parts, and since 0.5 a
 * Bundler or a BOGO Machine; not an Unpaid Intern, who takes from no Overpass), a machine from any
 * side but its front, a Clearance Bin from anywhere.
 */
function leadsAway(p, dir) {
  if (!p) return false;
  if (p.k === 'conv' || (behindOnly(p) && p.k !== 'intern')) return p.d === dir;
  if (p.k === 'bin') return true;
  return makes(p) && dir !== ((p.d + 2) & 3);
}

/**
 * Which way each Overpass lane runs, for every Overpass tile: od[2i] its east-west lane a (0 east
 * or 2 west), od[2i + 1] its north-south lane b (1 south or 3 north). A row of Overpasses side by
 * side is one long lane, so it is decided once for the whole row by what is at its two ends: it
 * runs the way the part feeding it sends, and east (south) when both ends feed it. When neither
 * does (0.4.01), the way it leads out decides (leadsAway: a belt carrying on along the axis, or a
 * part that takes from it), so an Overpass put into the tail of a line keeps the line's direction;
 * east (south) only when that does not decide either.
 */
function overpassLanes(back, W, H) {
  const od = new Int8Array(back.length * 2);
  for (let i = 0; i < back.length; i++) {
    if (!back[i] || back[i].k !== 'over') continue;
    for (const axis of [0, 1]) {
      const fwd = axis ? 1 : 0, rev = axis ? 3 : 2;
      const prev = nb(W, H, i, rev);
      if (prev >= 0 && back[prev] && back[prev].k === 'over') continue; // not the row's first tile
      const row = [i];
      let j = nb(W, H, i, fwd);
      while (j >= 0 && back[j] && back[j].k === 'over') { row.push(j); j = nb(W, H, j, fwd); }
      const fromBack = prev >= 0 && sendsToward(back[prev], fwd);
      const fromFront = j >= 0 && sendsToward(back[j], rev);
      let dir = fromFront && !fromBack ? rev : fwd;
      // (0.4.01) Nothing feeds either end (the tail of a line an Overpass was put into, by hand or by
      // the line command): the way it leads out decides, so the line keeps its direction. Only when
      // neither end does is it east (south).
      if (!fromBack && !fromFront) {
        const toFront = j >= 0 && leadsAway(back[j], fwd), toBack = prev >= 0 && leadsAway(back[prev], rev);
        if (toBack && !toFront) dir = rev;
      }
      for (const t of row) od[t * 2 + axis] = dir;
    }
  }
  return od;
}

/**
 * Whether the part on tile j puts items out in direction dir into the next tile, for working out a
 * belt's shape: a belt, a Returns Drop (every side), the front of a machine, a Bundler, a BOGO
 * Machine or a row part, a Splitter's three ways, an Overpass lane. Not an Unpaid Intern: he puts
 * things down where there is room and does not make a belt a corner.
 */
function feeds(back, od, j, dir) {
  const p = back[j];
  if (!p) return false;
  if (p.k === 'conv' || TWO_HANDS.has(p.k) || makes(p)) return p.d === dir;
  if (p.k === 'split') return dir !== ((p.d + 2) & 3);
  if (p.k === 'over') return od[j * 2 + (dir & 1)] === dir;
  // (A Returns Drop feeds every side, as a Splitter feeds its three ways: 0.4.01.)
  return p.k === 'drop';
}

/**
 * Every belt's shape, by tile: 0 straight, 1 a corner fed from its right, -1 a corner fed from its
 * left. A belt with nothing feeding it from behind and exactly one feeder at one side is a corner:
 * what comes in from that side comes in as if from behind, so a line goes round it without a jump. With a feeder
 * behind as well, or one at each side, it is a merge, and the sides drop items in at the middle.
 */
function beltShapes(back, W, H, od) {
  const shape = new Int8Array(back.length);
  for (let i = 0; i < back.length; i++) {
    const p = back[i];
    if (!p || p.k !== 'conv') continue;
    const d = p.d, behind = nb(W, H, i, (d + 2) & 3);
    if (behind >= 0 && feeds(back, od, behind, d)) continue;
    const r = nb(W, H, i, (d + 1) & 3), l = nb(W, H, i, (d + 3) & 3);
    const fromR = r >= 0 && feeds(back, od, r, (d + 3) & 3), fromL = l >= 0 && feeds(back, od, l, (d + 1) & 3);
    if (fromR !== fromL) shape[i] = fromR ? 1 : -1;
  }
  return shape;
}

/**
 * The shape of the belt on tile i: 0 straight (or a merge), 1 a corner fed from its right, -1 a
 * corner fed from its left; 0 for anything that is not a belt. For drawing.
 */
export function beltShape(state, i) {
  const p = state.back && state.back[i];
  if (!p || p.k !== 'conv') return 0;
  return cacheOf(state).shape[i];
}

/**
 * Whether the part on tile j puts items out in direction dir into the next tile, by the layout
 * alone: the same rule that makes belts corners (a belt, a Returns Drop's four sides, the front of a
 * machine, Bundler, BOGO Machine or row part, a Splitter's three ways, an Overpass lane; not an
 * Unpaid Intern). For drawing
 * (where a belt gets an end roller), so the drawing can never disagree with the rules.
 */
export function feedsInto(state, j, dir) {
  if (!state.back || !(j >= 0 && j < state.back.length)) return false;
  return feeds(state.back, cacheOf(state).od, j, dir);
}

/**
 * Whether the part on tile j ever takes items arriving travelling in direction dir, by the layout
 * alone (wants() says whether it has room right now): a belt from anywhere but head-on, an Overpass
 * lane running that way, a Splitter, a row part, a Bundler or a BOGO Machine from behind, a machine
 * from anywhere but its front, a Clearance Bin from anywhere, and an Unpaid Intern from the belt
 * behind him (he takes off it). For drawing: a belt pointing into such a part has no end roller.
 */
export function takesFrom(state, j, dir) {
  const p = state.back && j >= 0 ? state.back[j] : 0;
  if (!p) return false;
  switch (p.k) {
    case 'conv': return p.d !== ((dir + 2) & 3);
    case 'over': return cacheOf(state).od[j * 2 + (dir & 1)] === dir;
    case 'bin': return true;
    case 'drop': return false;
    default:
      if (behindOnly(p)) return p.d === dir;
      return makes(p) && dir !== ((p.d + 2) & 3);
  }
}

/**
 * True if an item travelling in direction dir comes onto the belt p on tile i as if from behind:
 * straight along it, or round it when it is a corner fed from that side.
 */
function fromBehind(c, i, p, dir) {
  if (dir === p.d) return true;
  const s = c.shape[i];
  return s === 1 ? dir === ((p.d + 3) & 3) : s === -1 && dir === ((p.d + 1) & 3);
}

/**
 * Works out the order every lane and part is stepped in: downstream first. The parts and what each
 * hands to form a graph; its strongly connected groups (Tarjan's method) come out with every group
 * after the groups it hands to. Inside a group (a ring), the order is a depth-first walk from its
 * lowest tile index, so the ring is broken at that tile: its feeder hands into it before it has
 * moved that tick. Everything depends on the layout alone, never on the order things were built in.
 */
function build(state) {
  // (A state from before 0.4.03 may have belts with one row: they get an empty second one here,
  // once per layout, so the step never has to check.)
  fillBack(state);
  const back = state.back, W = state.w, H = state.h, N = back.length;
  const od = overpassLanes(back, W, H);
  const shape = beltShapes(back, W, H, od);
  const nodeAt = new Int32Array(N * 2).fill(-1);
  const kinds = [], tiles = [], dirs = [];
  const add = (kind, i, d, slot) => { nodeAt[i * 2 + slot] = kinds.length; kinds.push(kind); tiles.push(i); dirs.push(d); };
  for (let i = 0; i < N; i++) {
    const p = back[i];
    if (!p) continue;
    if (p.k === 'conv') add(CONV, i, p.d, 0);
    else if (p.k === 'over') { add(OVA, i, od[i * 2], 0); add(OVB, i, od[i * 2 + 1], 1); }
    else if (p.k === 'split') add(SPLIT, i, p.d, 0);
    else if (p.k === 'swap') add(SWAP, i, p.d, 0);
    else if (p.k === 'shuffle') add(SHUFFLE, i, p.d, 0);
    else if (p.k === 'shove') add(SHOVE, i, p.d, 0);
    else if (p.k === 'intern') add(INTERN, i, p.d, 0);
    else if (p.k === 'drop') add(DROP, i, 0, 0);
    else if (p.k === 'bundle') add(BUNDLE, i, p.d, 0);
    else if (p.k === 'bogo') add(BOGO, i, p.d, 0);
    else if (BUILD[p.k] && BUILD[p.k].supply) add(MACHINE, i, p.d, 0);
  }
  const M = kinds.length;
  // For each node, up to four tiles it hands to (a Splitter's front, left, right; a Returns Drop's
  // east, south, west and north, 0.4.01; everyone else's front) and the nodes on them (for the order).
  const to = new Int32Array(M * 4).fill(-1), outs = new Int32Array(M * 4).fill(-1);
  // (A machine, a Bundler or a BOGO Machine is stepped before whatever feeds it, like a belt:
  // downstream first.)
  const entry = (t, dir) => {
    const q = back[t];
    if (!q) return -1;
    if (q.k === 'conv' || q.k === 'split' || TWO_HANDS.has(q.k) || makes(q)) return nodeAt[t * 2];
    if (q.k === 'over') return nodeAt[t * 2 + (dir & 1)];
    return -1;
  };
  for (let m = 0; m < M; m++) {
    const d = dirs[m];
    const ways = kinds[m] === SPLIT ? [d, (d + 3) & 3, (d + 1) & 3] : kinds[m] === DROP ? [0, 1, 2, 3] : [d];
    for (let k = 0; k < ways.length; k++) {
      const t = nb(W, H, tiles[m], ways[k]);
      to[m * 4 + k] = t;
      if (t >= 0) outs[m * 4 + k] = entry(t, ways[k]);
      // (0.4.04) An Intern handing to an Intern: the one in front is stepped first, so he passes
      // his item on before he takes the next. (A belt behind an Intern is no edge: he takes from
      // it, it never hands to him.)
      if (t >= 0 && kinds[m] === INTERN && back[t] && back[t].k === 'intern') outs[m * 4 + k] = nodeAt[t * 2];
    }
  }
  // An Unpaid Intern also needs the tile behind him (he takes from it), and (0.5) the Interns are
  // listed in tile order for their pick-up, after every lane has moved (pickUps).
  const from = new Int32Array(M).fill(-1);
  const interns = [];
  for (let m = 0; m < M; m++) if (kinds[m] === INTERN) { from[m] = nb(W, H, tiles[m], (dirs[m] + 2) & 3); interns.push(m); }

  // Tarjan's strongly connected groups, without recursion (a line can be thousands of tiles long).
  const index = new Int32Array(M).fill(-1), low = new Int32Array(M), on = new Uint8Array(M), ei = new Uint8Array(M);
  const stk = [], call = [], order = [];
  const group = new Int32Array(M).fill(-1);
  const seen = new Uint8Array(M), ei2 = new Uint8Array(M);
  let next = 0, groups = 0;
  for (let s = 0; s < M; s++) {
    if (index[s] !== -1) continue;
    index[s] = low[s] = next++; stk.push(s); on[s] = 1; call.push(s);
    while (call.length) {
      const v = call[call.length - 1];
      if (ei[v] < 4) {
        const w = outs[v * 4 + ei[v]++];
        if (w < 0) continue;
        if (index[w] === -1) { index[w] = low[w] = next++; stk.push(w); on[w] = 1; call.push(w); }
        else if (on[w] && index[w] < low[v]) low[v] = index[w];
        continue;
      }
      call.pop();
      if (call.length) { const u = call[call.length - 1]; if (low[v] < low[u]) low[u] = low[v]; }
      if (low[v] !== index[v]) continue;
      // v is the root of a group: everything above it on the stack belongs to it.
      const members = [];
      for (;;) { const w = stk.pop(); on[w] = 0; group[w] = groups; members.push(w); if (w === v) break; }
      if (members.length === 1) order.push(v);
      else {
        // A ring: walk it depth first from its lowest tile (lane a before lane b on an Overpass,
        // which are numbered in that order) and step it in the order the walk finishes.
        let start = members[0];
        for (const w of members) if (tiles[w] < tiles[start] || (tiles[w] === tiles[start] && w < start)) start = w;
        const walk = [start];
        seen[start] = 1;
        while (walk.length) {
          const u = walk[walk.length - 1];
          if (ei2[u] < 4) {
            const w = outs[u * 4 + ei2[u]++];
            if (w >= 0 && group[w] === groups && !seen[w]) { seen[w] = 1; walk.push(w); }
            continue;
          }
          walk.pop();
          order.push(u);
        }
      }
      groups++;
    }
  }
  // (0.5) Every belt's and Overpass's tile, in tile order: where a hatch can take (stepHatches).
  const lanes = [];
  for (let i = 0; i < N; i++) if (back[i] && (back[i].k === 'conv' || back[i].k === 'over')) lanes.push(i);
  return {
    ver: state.backVer, back, w: W,
    kinds: Uint8Array.from(kinds), tiles: Int32Array.from(tiles), dirs: Int8Array.from(dirs),
    nodeAt, to, from, od, shape, order: Int32Array.from(order), lanes: Int32Array.from(lanes), interns: Int32Array.from(interns),
    // Scratch for an Intern handing up (handUp): the anchors in his reach.
    reach: new Int32Array(5),
    // Scratch for one stepBack (see give): the pass number, the pass each lane was last stepped in,
    // and the positions (-1 for none) of up to two items handed into each row of a lane before its
    // turn in this pass (only at the break of a ring), which must not move again in the same tick,
    // at m * 2 + row (for a Splitter, freshA[m * 2] 0 means what it holds came this tick); and the
    // allowance for the one hand-over across a ring's break being made right now (see leanFor).
    pass: 0, stamp: new Int32Array(M), freshA: new Int32Array(M * 2).fill(-1), freshB: new Int32Array(M * 2).fill(-1),
    lean: 0, leanAt: -1, running: false, ev: null,
  };
}

/** The cached order and lookups for this state's Back, made again when the layout has changed. */
function cacheOf(state) {
  const c = CACHE.get(state);
  if (c && c.ver === state.backVer && c.back === state.back && c.w === state.w) return c;
  const fresh = build(state);
  CACHE.set(state, fresh);
  return fresh;
}

/**
 * Which way the two lanes of the Overpass on tile i run, as [a, b] (a: 0 east or 2 west; b: 1 south
 * or 3 north), or null if there is no Overpass there. For drawing and tests.
 */
export function overpassDirs(state, i) {
  const p = state.back && state.back[i];
  if (!p || p.k !== 'over') return null;
  const c = cacheOf(state);
  return [c.od[i * 2], c.od[i * 2 + 1]];
}

/** One row (0 left, 1 right) of a lane node's part p: a belt's it / it2, an Overpass's a / a2 or b / b2. */
const laneOf = (p, kind, row) => (kind === CONV ? (row ? p.it2 : p.it) : kind === OVA ? (row ? p.a2 : p.a) : row ? p.b2 : p.b);

// ---------------------------------------------------------------------------------------------
// Handing over

/** True if an item may come onto lane `it` from behind at position `over`. */
const roomBehind = (it, over) => it.length === 0 || it[it.length - 1] - over >= GAP;

/**
 * The row an item is on, from the `row` a giver passes to wants and give (0.4.03): a belt or
 * Overpass row passes its own row, 0 left or 1 right; any other part passes -1 - row, so -1 (the
 * default) is the left row and -2 the right. A Splitter or an Unpaid Intern passes the row its held
 * item came from (hr); a machine or a Bundler has none and passes NOROW (0.5; -1 until then), and a
 * Returns Drop the default -1: both read as the left row everywhere.
 */
const itemRow = (row) => (row >= 0 ? row : row === NOROW ? 0 : -1 - row);

/**
 * Where an item arriving on the belt p (tile i) travelling in direction dir lands (0.4.03; the
 * owner's rule of 2026-12-01: an item never spills onto the other row because there is room there).
 * `row` as for wants. Coming on straight from behind, it keeps its row (itemRow); a belt row coming
 * round a corner from its feeding side keeps its row too; anything else arriving across the belt (a
 * merge, or a part beside it) uses the row on its own side, at the middle, or at 0 on a corner's
 * feeding side.
 * @returns {number} -1 head-on (never); otherwise the row (bit 0), plus 2 when it lands at the middle
 */
function landing(c, i, p, dir, row) {
  if (dir === p.d) return itemRow(row);
  if (dir === ((p.d + 2) & 3)) return -1;
  // (Travelling to the belt's right, it comes from its left side: the left row is the near one.)
  const near = dir === ((p.d + 1) & 3) ? 0 : 1;
  if (fromBehind(c, i, p, dir)) return row >= 0 ? row : near;
  return near | 2;
}

/** True if no item on lane `it` is within GAP of position `at`. */
function roomAt(it, at) {
  for (let k = 1; k < it.length; k += 2) if (Math.abs(it[k] - at) < GAP) return false;
  return true;
}

/**
 * Would tile i take item `code`, arriving travelling in direction `dir`, right now? `over` is how
 * far past the tile's edge the item already is (a belt handing straight on passes its overshoot; 0
 * for everything else). `row` says which row the item is on: a belt or Overpass row passes its
 * own, 0 left or 1 right; any other part passes -1 - row (see itemRow): -1, or left out, for the
 * left row (a Returns Drop's junk too), -2 for the right row (a Splitter's or an Intern's item that
 * came off a right row), and NOROW for a machine's or a Bundler's product (read as the left row). No
 * side effects.
 *   belt: two rows (0.4.03); which one the item lands on is landing's rule. From behind (or, on a
 *         corner, from the side that feeds it: see beltShapes), if that row's last item is at least
 *         GAP ahead of where it would land, never the other row instead; from a side otherwise, on
 *         the near row at the middle (MID), if no item of that row is within GAP of it; never head-on
 *   Overpass: on the lane running the way it travels, from behind, as a belt: on the item's row
 *   Splitter: from behind, when its hand is empty
 *   Side Swapper (0.4.04), Side Shover (0.5): from behind, into the hand for the item's row, when
 *         that hand is empty
 *   Shuffler (0.4.04): from behind, into the hand shuffleHand picks for the item, when it is empty
 *   Clearance Bin: anything, from any side
 *   machine: junk, from any side but its front, while fewer than 2 are waiting
 *   Bundler (0.5): a supply (never junk), from behind, into the hand bundleHand picks, when it is
 *         empty (whether or not it is working)
 *   BOGO Machine (0.5): a supply (never junk), from behind, when it holds nothing at all (no item
 *         being copied, no copy waiting to go out)
 *   Unpaid Intern (0.4.04, the owner's request): from another Intern standing behind him or at
 *         his side and facing him (nothing else hands to him: from a belt he takes himself), when
 *         his hand is empty and he could place the item now: a building in his reach wants it
 *         (0.5, reachWants) or the far end of his chain does, as an item of its row (chainWants); so
 *         a chain of Interns takes only what its far end or a building beside it has room for
 */
export function wants(state, i, code, dir, over = 0, row = -1) {
  const p = state.back && state.back[i];
  if (!p) return false;
  if (p.k !== 'conv' && p.k !== 'over') {
    switch (p.k) {
      case 'bin': return true;
      case 'split': return dir === p.d && !p.h;
      case 'swap': case 'shove': return dir === p.d && !(itemRow(row) ? p.h2 : p.h);
      case 'shuffle': return dir === p.d && shuffleHand(p, code) >= 0;
      case 'intern': return internWants(state, i, p, code, dir, row);
      case 'bundle': return dir === p.d && isSupply(code) && bundleHand(p, row) >= 0;
      case 'bogo': return dir === p.d && !p.h && !p.cp && !p.cp2 && isSupply(code);
      case 'drop': return false;
      default:
        // (A machine: only junk, and never from the tile its front puts out to.)
        return !!(BUILD[p.k] && BUILD[p.k].supply) && code === JUNK && dir !== ((p.d + 2) & 3) && p.n < 2;
    }
  }
  const c = cacheOf(state);
  // (The allowance at a ring's break, while that one hand-over is being made: see leanFor.)
  const lean = c.leanAt === i ? c.lean : 0;
  if (p.k === 'conv') {
    const l = landing(c, i, p, dir, row);
    if (l < 0) return false;
    const lane = l & 1 ? p.it2 : p.it;
    return l & 2 ? roomAt(lane, MID) : roomBehind(lane, over - lean);
  }
  const axis = dir & 1;
  if (c.od[i * 2 + axis] !== dir) return false;
  return roomBehind(itemRow(row) ? (axis ? p.b2 : p.a2) : axis ? p.b : p.a, over - lean);
}

/**
 * How deep wants() has gone down a chain of Unpaid Interns, each asking the tile in front of him.
 * A ring of Interns would ask round for ever: past CHAIN_MAX the answer is no.
 */
let chainDepth = 0;
const CHAIN_MAX = 64;

/**
 * The Unpaid Intern p on tile i (0.4.04): would he take item `code` from the hand of an Intern
 * arriving travelling in direction dir? Only from an Intern on the tile it comes from who faces
 * him, never from the tile in front of him, with his own hand empty, and only if he could place it
 * now: a building in his reach wants it (0.5, reachWants), or the far end of his chain does
 * (chainWants). See wants.
 */
function internWants(state, i, p, code, dir, row) {
  if (p.h || dir === ((p.d + 2) & 3)) return false;
  const from = nb(state.w, state.h, i, (dir + 2) & 3), g = from >= 0 ? state.back[from] : 0;
  if (!g || g.k !== 'intern' || g.d !== dir) return false;
  return reachWants(state, i, code) || chainWants(state, i, p, code, row);
}

/**
 * Whether what the Unpaid Intern p on tile i would hand item `code` (on row `row`, as wants takes
 * it) to wants it now (0.4.04). Another Intern in front of him, facing any way but back at him,
 * is asked in turn, whatever is in his hand: whether a building in his reach wants it (0.5), or
 * else his own front. A busy hand empties within internSecs, so it only makes the item wait in the
 * chain, while the far end being full means it would never get there. Without this, an Intern
 * would only take an item while every hand ahead of him was empty, and a chain would carry one item
 * at a time. A ring of Interns, with no far end, wants nothing (CHAIN_MAX) unless a building beside
 * one of them does.
 */
function chainWants(state, i, p, code, row) {
  const front = nb(state.w, state.h, i, p.d);
  if (front < 0 || chainDepth >= CHAIN_MAX) return false;
  const q = state.back[front], r = -1 - itemRow(row);
  chainDepth++;
  const ok = q && q.k === 'intern' ? p.d !== ((q.d + 2) & 3) && (reachWants(state, front, code) || chainWants(state, front, q, code, r))
    : wants(state, front, code, p.d, 0, r);
  chainDepth--;
  return ok;
}

/**
 * Which hand of the Bundler p an item handed over with `row` (as wants takes it) goes into (0.5), or
 * -1 if that hand is full: an item of a row (a belt's or an Overpass lane's row, or a part's -1 - row)
 * into the hand for that row, 0 the left; an item with no row (NOROW: a machine's or another
 * Bundler's front) into the left hand, as it counts as the left row everywhere (the conductor's
 * decision after the review of 0.5, from the owner's "Both left and right side of the belt need to be
 * supplied": a single stream into a Bundler fills one hand and waits, and upgrading one stream takes
 * a BOGO Machine, which hands its copies on as items of each row, or a second feed on the right row).
 */
export function bundleHand(p, row) {
  const k = itemRow(row);
  return (k ? p.h2 : p.h) ? -1 : k;
}

/**
 * Which hand of the Shuffler p takes item `code` (0.4.04): 0 the left, which hands it on along the
 * left row, 1 the right; -1 if that hand is full (the item waits). Each row goes to the row whose
 * last item (l, l2) was something else, so with Spite coming in on one row and Cola on the other,
 * each row goes out Spite, Cola, Spite, Cola. When that does not decide (both last items were
 * something else, or both were the same), the row whose turn it is (r), or the other if that hand is
 * full, so one stream comes out spread evenly over both rows. A row it must go to by its last item
 * is waited for, even with the other hand empty: otherwise a belt in front, which takes an item on
 * a row only every few ticks, would undo the mixing.
 */
export function shuffleHand(p, code) {
  const dl = (p.l | 0) !== code, dr = (p.l2 | 0) !== code;
  if (dl !== dr) {
    const k = dl ? 0 : 1;
    return (k ? p.h2 : p.h) ? -1 : k;
  }
  const k = p.r | 0;
  if (!(k ? p.h2 : p.h)) return k;
  return (k ? p.h : p.h2) ? -1 : 1 - k;
}

/** Puts item `code` on lane `it` at position `at`, keeping the lane in order, front first. */
function insert(it, code, at) {
  let k = it.length;
  it.push(0, 0);
  while (k > 0 && it[k - 1] < at) { it[k] = it[k - 2]; it[k + 1] = it[k - 1]; k -= 2; }
  it[k] = code;
  it[k + 1] = at;
}

/** Takes the item at array index k (even) off lane `it`, without making a new array. */
function takeOff(it, k) {
  for (let j = k + 2; j < it.length; j++) it[j - 2] = it[j];
  it.length -= 2;
}

/**
 * Hands item `code` to tile i, arriving travelling in direction `dir` (see wants; `over` and `row`
 * as there, and on a belt or an Overpass it lands on the same row wants checked). Returns false,
 * changing nothing, if the tile does not want it right now.
 */
export function give(state, i, code, dir, over = 0, row = -1) {
  if (!wants(state, i, code, dir, over, row)) return false;
  const p = state.back[i];
  switch (p.k) {
    case 'conv':
    case 'over': {
      const c = cacheOf(state);
      let lane, r, pos = over;
      if (p.k === 'conv') {
        const l = landing(c, i, p, dir, row);
        r = l & 1;
        lane = r ? p.it2 : p.it;
        if (l & 2) { pos = MID; insert(lane, code, MID); } else lane.push(code, pos);
      } else {
        r = itemRow(row);
        lane = r ? (dir & 1 ? p.b2 : p.a2) : dir & 1 ? p.b : p.a;
        lane.push(code, pos);
      }
      // Only at the break of a ring: the lane it joins has not had its turn yet this tick, and the
      // item has already moved; it is marked so that it is not moved twice.
      if (c.running) {
        const n = c.nodeAt[i * 2 + (p.k === 'over' ? dir & 1 : 0)];
        if (n >= 0 && c.stamp[n] !== c.pass) {
          const s = n * 2 + r;
          if (c.freshA[s] < 0) c.freshA[s] = pos; else c.freshB[s] = pos;
        }
      }
      return true;
    }
    case 'split': {
      p.h = code;
      // (The row it came in on, so it goes back onto that row: 0.4.03. From a part with no row, the left.)
      p.hr = itemRow(row);
      // At the break of a ring the Splitter may get an item before its own turn this tick: it
      // must not pass it on in the same tick, or the item would move twice.
      const c = CACHE.get(state);
      if (c && c.running) {
        const n = c.nodeAt[i * 2];
        if (n >= 0 && c.stamp[n] !== c.pass) c.freshA[n * 2] = 0;
      }
      return true;
    }
    case 'swap':
    case 'shove':
    case 'shuffle': {
      // (0.4.04) Into the hand for the item's row (a Shuffler: the hand shuffleHand picks, and it
      // remembers what went to that row and passes the turn to the other).
      let k;
      if (p.k === 'shuffle') {
        k = shuffleHand(p, code);
        if (k) { p.h2 = code; p.l2 = code; } else { p.h = code; p.l = code; }
        p.r = 1 - k;
      } else {
        k = itemRow(row);
        if (k) p.h2 = code; else p.h = code;
      }
      // At the break of a ring it may get an item before its own turn this tick: that hand must
      // not pass it on in the same tick, or the item would move twice.
      const c = CACHE.get(state);
      if (c && c.running) {
        const n = c.nodeAt[i * 2];
        if (n >= 0 && c.stamp[n] !== c.pass) c.freshA[n * 2 + k] = 0;
      }
      return true;
    }
    case 'intern': {
      // (0.4.04) From another Intern's hand into his: he holds it for his own internSecs, and it
      // keeps the row it came off (hr), so it goes back onto that row at the end of the chain.
      p.h = code;
      p.hr = itemRow(row);
      p.t = Math.max(1, Math.round(BACK.internSecs * TICK_HZ));
      // (He is always stepped before the Intern handing to him, so his hold starts counting next
      // tick. Never at a ring's break: a ring of Interns has no far end, so it hands nothing on.)
      return true;
    }
    case 'bin': {
      // Leftover supplies fetch pennies, shared like any income; junk nothing.
      const v = binPayFor(state, code);
      if (v > 0) {
        earn(state, v);
        state.ws.earned = Math.round((state.ws.earned + v) * 1000) / 1000;
        bump(state, p.o, 'earned', v);
        const c = CACHE.get(state);
        if (c && c.running && c.ev) c.ev.push({ e: 'binned', i, v, by: p.o });
      }
      return true;
    }
    case 'bundle':
      // (0.5) Into the hand bundleHand picked; it starts work in its own turn once both are full.
      if (bundleHand(p, row)) p.h2 = code; else p.h = code;
      return true;
    case 'bogo':
      // (0.5) It starts copying in its own turn.
      p.h = code;
      return true;
    default:
      // (A machine: wants let only junk through.)
      p.n++;
      return true;
  }
}

// ---------------------------------------------------------------------------------------------
// One tick

/**
 * Moves the items of one row of a lane (`it`, front first; `row` 0 left, 1 right) one tick along,
 * heading in direction `dir` toward tile `to` (-1 off the map), and hands the front one on when it
 * gets there. A belt's two rows are stepped by this one after the other, each on its own. Items at
 * positions f1 and f2 (-1 for none) were handed into this row earlier this tick, before its turn
 * (only at the break of a ring), and stay put.
 *   Heading straight into another belt (or round a corner belt fed from this side, or into an
 *   Overpass lane running the same way), the front item goes onto the same row there, and may go
 *   as far as SUB + (that row's last item - GAP), which keeps the gap across the join; past SUB it
 *   is handed over with the overshoot as its new position.
 *   Heading into anything else, it goes as far as END and is offered there every tick.
 *   Every other item stays at least GAP behind the one in front of it.
 * @returns {boolean} true if the front item was handed into anything but a row it joins as if from
 *   behind (for the turn the two rows take: see stepBack)
 */
function stepLane(state, c, it, dir, to, f1, f2, row) {
  if (!it.length) return false;
  const back = state.back;
  // The row it joins as if from behind, if any (a belt straight on or round a corner, or an
  // Overpass lane running the same way): always the same row.
  let next = null, nn = -1;
  const q = to >= 0 ? back[to] : 0;
  if (q && q.k === 'conv' && fromBehind(c, to, q, dir)) { next = row ? q.it2 : q.it; nn = c.nodeAt[to * 2]; }
  else if (q && q.k === 'over' && c.od[to * 2 + (dir & 1)] === dir) {
    next = dir & 1 ? (row ? q.b2 : q.b) : row ? q.a2 : q.a;
    nn = c.nodeAt[to * 2 + (dir & 1)];
  }
  let taken = false;
  // The front item first, so that when it is handed over the one behind it moves up the same tick:
  // a line that was held up starts again all together. (Two items are never at one position in a
  // row, so a position names an item: f1 and f2 are those of items that came on this tick and stay put.)
  if (it[1] !== f1 && it[1] !== f2) {
    const lean = next ? leanFor(c, next, nn, it[1], row) : 0;
    advance(it, 1, frontCap(next, lean));
    if (to >= 0 && (next ? it[1] >= SUB : it[1] >= END)) {
      c.lean = lean;
      c.leanAt = to;
      const gone = give(state, to, it[0], dir, next ? it[1] - SUB : 0, row);
      c.lean = 0;
      c.leanAt = -1;
      if (gone) {
        taken = !next;
        takeOff(it, 0);
        if (!it.length) return taken;
        // (The new front item is at least GAP behind where the old one was, so it cannot reach the
        // end of the tile this tick: one hand-over a tick at most. The item just handed over has not
        // moved in its new lane yet, so no allowance now.)
        if (it[1] !== f1 && it[1] !== f2) advance(it, 1, frontCap(next, 0));
      }
    }
  }
  for (let k = 3; k < it.length; k += 2) if (it[k] !== f1 && it[k] !== f2) advance(it, k, it[k - 2] - GAP);
  return taken;
}

/**
 * How far a lane's front item may go: into the lane `next` it joins straight on, up to GAP behind
 * that lane's last item (anywhere if it is empty); with no such lane (null), END.
 */
function frontCap(next, lean) {
  if (!next) return END;
  return next.length ? SUB + next[next.length - 1] + lean - GAP : SUB + STEP;
}

/**
 * The allowance at the break of a ring. The lane that hands into the ring's first tile (node nn,
 * lane `next`) is stepped before that tile has moved this tick, so measured against where its last
 * item is now, a ring with no space anywhere would never move at all. So the hand-over across the
 * break may assume that last item will move one STEP on this tick: the front item (at `front`) may
 * come up to GAP - STEP of where it is now. If it then does not move (the ring is held up
 * somewhere), those two sit up to one STEP closer than GAP until it moves again. Never more, and
 * never a second pair: the allowance is given only while the pair across the join is at least GAP
 * apart, the last item has not just come on and is itself at least GAP behind the item ahead of it.
 * Anywhere but a ring's break the lane handed into has already moved, and there is no allowance.
 * With two rows (0.4.03) each row of the break is its own pair: `row` is the row joined.
 * @returns {number} STEP or 0
 */
function leanFor(c, next, nn, front, row) {
  const n = next.length;
  if (!c.running || nn < 0 || c.stamp[nn] === c.pass || !n) return 0;
  const last = next[n - 1], s = nn * 2 + row;
  if (last === c.freshA[s] || last === c.freshB[s]) return 0;
  if (n >= 4 && next[n - 3] - last < GAP) return 0;
  if (SUB - front + last < GAP) return 0;
  return STEP;
}

/**
 * The array index (even) of the front-most item on row `it` (row number `row`) that the tile in
 * front of the Unpaid Intern p (on tile i) wants now, from his hand, or -1. Asked as an item of that
 * row (-1 - row: see itemRow), since onto a belt in front from behind it would go back onto that
 * same row, and that row may be full while the other is not. With another Intern in front of him
 * (0.4.04), the far end of the chain is asked, whatever the hands in between hold (chainWants), so
 * he takes the next item while the one before is still on its way. Since 0.5 an item a building in
 * his reach wants (reachWants) counts too.
 */
function firstWanted(state, it, row, i, p) {
  for (let k = 0; k < it.length; k += 2) if (reachWants(state, i, it[k]) || chainWants(state, i, p, it[k], -1 - row)) return k;
  return -1;
}

/** Moves the item at position index k (odd) of a lane STEP on, but not past `cap`, never back. */
function advance(it, k, cap) {
  const p = it[k] + STEP < cap ? it[k] + STEP : cap;
  if (p > it[k]) it[k] = p;
}

/**
 * One tick of The Back: every lane and part in the cached order, downstream first. Runs once per
 * tick in the build pause and during sales events, before the security buildings fire (step.js).
 * `ev`, if given, collects its events: binned {i, v, by} when a Clearance Bin is paid for a supply;
 * made {i, c} when a machine, Bundler or BOGO Machine on tile i finishes item c (0.4, stage 6; for a
 * BOGO Machine, c is what it copied, and two of it are now waiting); stocked {i, c, at} when the
 * building whose anchor is tile i takes item c through a hatch from Back tile `at` (0.5: a belt or an
 * Overpass under it, or an Unpaid Intern handing it up).
 * After every lane and part has moved, the Interns pick up (pickUps), then the hatches take (stepHatches).
 */
export function stepBack(state, ev = null) {
  const back = state.back;
  if (!back) return;
  const c = cacheOf(state);
  const { order, kinds, tiles, dirs, to } = c;
  if (!order.length) return;
  c.pass++;
  c.running = true;
  c.ev = ev;
  for (let q = 0; q < order.length; q++) {
    const m = order[q], i = tiles[m], d = dirs[m], kind = kinds[m];
    const p = back[i];
    switch (kind) {
      case CONV:
      case OVA:
      case OVB: {
        // Both rows, each on its own (0.4.03). Where both hand into the same single place (anything
        // but a row they join as if from behind), they take turns: the row that did not hand over
        // last goes first (r: bit 0 for a belt and an Overpass's lane a, bit 1 for its lane b). Both
        // may be taken in the same tick if the taker wants both.
        c.stamp[m] = c.pass;
        const bit = kind === OVB ? 2 : 1, rr = p.r | 0, first = rr & bit ? 1 : 0;
        let last = -1;
        for (let n = 0; n < 2; n++) {
          const row = n ? 1 - first : first, s = m * 2 + row;
          const f1 = c.freshA[s], f2 = c.freshB[s];
          c.freshA[s] = c.freshB[s] = -1;
          if (stepLane(state, c, laneOf(p, kind, row), d, to[m * 4], f1, f2, row)) last = row;
        }
        if (last >= 0) {
          const nr = last ? rr & ~bit : rr | bit;
          if (nr !== rr) p.r = nr;
        }
        break;
      }
      case SPLIT: {
        // Offers what it holds to the front, left and right in turn, starting after the way that
        // took the last item and skipping any that do not want it: shared evenly among those open.
        // Not what it was handed earlier this tick, before its turn (a ring's break: see give).
        // (0.4.03) Onto a belt or an Overpass lane from behind it goes back onto the row it came in
        // on (hr), and a way whose row is full does not want it, even with the other row free.
        const now = c.freshA[m * 2] >= 0;
        c.freshA[m * 2] = -1;
        c.stamp[m] = c.pass;
        if (!p.h || now) break;
        const hr = -1 - (p.hr | 0);
        for (let n = 1; n <= 3; n++) {
          const k = (p.r + n) % 3;
          const t = to[m * 4 + k];
          const way = k === 0 ? d : k === 1 ? (d + 3) & 3 : (d + 1) & 3;
          if (t >= 0 && give(state, t, p.h, way, 0, hr)) { p.h = 0; p.r = k; break; }
        }
        break;
      }
      case SWAP:
      case SHUFFLE:
      case SHOVE: {
        // (0.4.04) Each hand on its own, the one that did not go first last time first (w), so that
        // where both hand into one single place (straight on into a machine, say) neither starves.
        // Not what a hand was given earlier this tick, before this turn (a ring's break: see give).
        // A Side Swapper's hands give straight on, each onto the other row; a Shuffler's onto their
        // own (the left hand the left row); a Side Shover's (0.5) both onto row sd.
        const fresh0 = c.freshA[m * 2] >= 0, fresh1 = c.freshA[m * 2 + 1] >= 0;
        c.freshA[m * 2] = c.freshA[m * 2 + 1] = -1;
        c.stamp[m] = c.pass;
        const front = to[m * 4], first = p.w | 0;
        if (front < 0) break;
        let last = -1;
        for (let n = 0; n < 2; n++) {
          const k = n ? 1 - first : first, code = k ? p.h2 : p.h;
          if (!code || (k ? fresh1 : fresh0)) continue;
          const out = kind === SWAP ? 1 - k : kind === SHOVE ? p.sd | 0 : k;
          if (give(state, front, code, d, 0, -1 - out)) {
            last = k;
            if (k) p.h2 = 0; else p.h = 0;
          }
        }
        if (last >= 0 && (p.w | 0) !== 1 - last) p.w = 1 - last;
        break;
      }
      case INTERN: {
        const front = to[m * 4];
        if (p.h) {
          if (p.t > 0) p.t--;
          // (0.5) Up to a building in his reach that wants it first, taking turns (handUp); otherwise
          // (0.4.03) onto a belt from behind: back onto the row he took it from (hr), waiting while
          // that row is full.
          if (p.t <= 0 && (handUp(state, c, i, p) || (front >= 0 && give(state, front, p.h, d, 0, -1 - (p.hr | 0))))) p.h = 0;
        }
        // (His pick-up off the belt behind him comes after every lane has moved: pickUps.)
        break;
      }
      case DROP: {
        // A piece of junk every dropTicks (in all, not per side), offered to its four sides in turn
        // as a Splitter does (0.4.01): starting after the way that took the last one, skipping any
        // that will not take it. If none will, it waits and tries again next tick.
        if (p.t > 0) p.t--;
        if (p.t > 0) break;
        for (let n = 1; n <= 4; n++) {
          const k = ((p.r | 0) + n) & 3;
          const t = to[m * 4 + k];
          if (t >= 0 && give(state, t, JUNK, k, 0)) { p.r = k; p.t = dropTicks(p.lv, state); break; }
        }
        break;
      }
      case MACHINE:
      case BUNDLE: {
        // Finishing, handing over and starting the next all happen in the same tick, so one takes
        // exactly its time. What is made waits in `out` while the tile in front will not take it,
        // and nothing new is started meanwhile. (0.5) A Bundler starts once both hands hold an
        // item, emptying them into the bundle it makes (m), so they fill again while it works.
        if (p.t > 0 && --p.t === 0) {
          if (kind === MACHINE) p.out = singleSupply(BUILD[p.k].supply, 1);
          else { p.out = p.m; p.m = 0; }
          // (A unit finished, for its sound in The Back and the training shift: the tile, the item.)
          if (ev) ev.push({ e: 'made', i, c: p.out });
        }
        const front = to[m * 4];
        if (p.out && front >= 0 && give(state, front, p.out, d, 0, NOROW)) p.out = 0;
        if (p.out || p.t > 0) break;
        if (kind === MACHINE) {
          if (p.n > 0) { p.n--; p.t = makeTicks(state); }
        } else if (p.h && p.h2) {
          p.m = bundleOf(p.h, p.h2);
          p.t = bundleTicks(state, p.h, p.h2);
          p.h = 0;
          p.h2 = 0;
        }
        break;
      }
      case BOGO: {
        // (0.5) Copies the item it holds for bogoTicks, then holds two of it, a left and a right
        // copy. Each is offered on its own every tick, the left one first: the left as an item of
        // the left row, the right of the right row (so onto a belt or an Overpass lane straight in
        // front, one on each row, and into a Bundler, one in each hand), each waiting only for its
        // own way in. (Until the review of 0.5 the right copy waited for the left one unless a belt
        // was in front, which jammed a Bundler whose left hand was already full.) It starts on the
        // next item only once both copies have gone.
        if (p.t > 0 && --p.t === 0) {
          p.cp = p.h;
          p.cp2 = p.h;
          p.h = 0;
          if (ev) ev.push({ e: 'made', i, c: p.cp });
        }
        const front = to[m * 4];
        if ((p.cp || p.cp2) && front >= 0) {
          if (p.cp && give(state, front, p.cp, d, 0, -1)) p.cp = 0;
          if (p.cp2 && give(state, front, p.cp2, d, 0, -2)) p.cp2 = 0;
        }
        if (p.cp || p.cp2 || p.t > 0) break;
        if (p.h) p.t = bogoTicks(state, p.h);
        break;
      }
    }
  }
  pickUps(state, c);
  stepHatches(state, c);
  c.running = false;
  c.ev = null;
}

/**
 * The Unpaid Interns' pick-up, once a tick after every lane and part has moved (0.5; in their own
 * turn until then, which made when he saw an item arrive behind him depend on the order of the
 * tiles), each Intern with an empty hand in tile order: from either row of the belt behind him
 * (0.4.03), the item furthest along that a building in his reach (0.5) or the tile in front wants
 * now, as an item of its own row; the best of each row level, from the row he did not take from
 * last (r). He remembers the row (hr) and holds it for internSecs.
 */
function pickUps(state, c) {
  const back = state.back, list = c.interns;
  for (let q = 0; q < list.length; q++) {
    const m = list[q], i = c.tiles[m], p = back[i];
    if (p.h) continue;
    const s = c.from[m], b = s >= 0 ? back[s] : null;
    if (!b || b.k !== 'conv') continue;
    const k0 = firstWanted(state, b.it, 0, i, p), k1 = firstWanted(state, b.it2, 1, i, p);
    const row = k0 < 0 ? (k1 < 0 ? -1 : 1) : k1 < 0 ? 0
      : b.it[k0 + 1] > b.it2[k1 + 1] ? 0 : b.it2[k1 + 1] > b.it[k0 + 1] ? 1 : p.r | 0;
    if (row < 0) continue;
    const lane = row ? b.it2 : b.it, k = row ? k1 : k0;
    p.h = lane[k];
    p.hr = row;
    p.t = Math.max(1, Math.round(BACK.internSecs * TICK_HZ));
    takeOff(lane, k);
    if ((p.r | 0) !== 1 - row) p.r = 1 - row;
  }
}

// ---------------------------------------------------------------------------------------------
// Stock: supplies on the security buildings above (stage 3)

/**
 * How many uses one unit of a supply at `tier` gives a building of kind k in `track`: for damage,
 * speed and range the kind's own BUILD[k].shots (whatever the tier: the tier sets the level, see
 * levelIn); for wire BACK.wireTurns[tier]
 * (dads turned away: see wire.js). With `state`, the game's cards count (artisanal: times
 * cardUses, rounded up); without, the plain number the handbook shows.
 */
export function usesPer(k, track, tier, state = null) {
  const n = track === 'wire' ? BACK.wireTurns[tier] | 0
      : track === 'dmg' || track === 'spd' || track === 'rng' ? (BUILD[k] && BUILD[k].shots) | 0 : 0;
  const m = state ? cardUses(state) : 1;
  return m === 1 ? n : Math.ceil(n * m);
}

/**
 * How many units of one supply a building holds: each run's uses over what a unit of its tier
 * gives, a unit partly used counting as a whole one. So a building takes a new unit only once a
 * whole one is used up, and the count is a whole number on every browser. Pass the game's state
 * wherever there is one, so a card that changes the uses in a unit (usesPer) is counted alike.
 */
export function unitsIn(b, track, state = null) {
  const run = b && b.s && b.s[track];
  if (!run) return 0;
  let n = 0;
  for (let k = 0; k < run.length; k += 2) n += Math.ceil(run[k + 1] / (usesPer(b.k, track, run[k], state) || 1));
  return n;
}

/** Uses left in one track of a building's stock, all its runs together. */
export function usesIn(b, track) {
  const run = b && b.s && b.s[track];
  let n = 0;
  if (run) for (let k = 1; k < run.length; k += 2) n += run[k];
  return n;
}

/**
 * Which supplies the standing building b (from the grid; its anchor) has room for right now, as a
 * mask by supply (bit n for SUPPLY_TRACKS[n]): only a kind with `hatch` (0.5; `lift` until then),
 * only a track its kind has (BUILD[k].up) or Razor Wire while it has a wire direction (b.wd), and
 * only while that track holds fewer than stockCap(state) units. 0 for anything else (rubble is not
 * on the grid; a building's other tiles are not its anchor). No side effects.
 */
export function roomMask(b, state = null) {
  return roomWith(b, stockCap(state), state ? cardUses(state) : 1);
}

/**
 * roomMask with the game's numbers worked out already (`cap`, stockCap; `m`, cardUses), for the
 * hatches' turn, which asks it for every belt tile under a building every tick: the same count as
 * unitsIn, without a function call or a card lookup per run.
 */
function roomWith(b, cap, m) {
  if (!b || b.part !== undefined) return 0;
  const def = BUILD[b.k];
  if (!def || !def.hatch) return 0;
  const s = b.s;
  let mask = 0;
  for (let n = 0; n < 4; n++) {
    const wire = n === 3;
    // Razor Wire only for a building that has a wire direction (0.4, stage 7): otherwise every
    // building on a shared belt would fill up with six units of wire it can never use before the
    // real fence got any. Wire already in stock when a direction is cleared simply stays.
    if (wire ? b.wd === undefined : !(def.up && def.up[SUPPLY_TRACKS[n]])) continue;
    const run = s && s[SUPPLY_TRACKS[n]];
    let units = 0;
    if (run) {
      for (let k = 0; k < run.length; k += 2) {
        const base = wire ? BACK.wireTurns[run[k]] | 0 : def.shots | 0;
        const per = (m === 1 ? base : Math.ceil(base * m)) || 1;
        units += Math.ceil(run[k + 1] / per);
      }
    }
    if (units < cap) mask |= 1 << n;
  }
  return mask;
}

/** Which supplies are in each supply item, as roomMask's bits, by item number less 10000 (0 for nonsense). */
const ITEM_MASK = new Uint8Array(4445);
for (let v = 1; v <= 4444; v++) {
  let mask = 0, ok = true;
  for (let n = 0; n < 4; n++) { const d = ((v / PLACE[n]) | 0) % 10; if (d > 4) ok = false; else if (d) mask |= 1 << n; }
  if (ok) ITEM_MASK[v] = mask;
}

/** Which supplies are in item `code`, as roomMask's bits (0 for junk). */
export const itemMask = (code) => (code > SUPPLY_BASE && code <= SUPPLY_BASE + 4444 ? ITEM_MASK[code - SUPPLY_BASE] : 0);

/**
 * Would building b (from the grid; its anchor) take item `code` through a hatch right now (0.5)?
 * When it can use at least one supply in it: it has that track (or, for Razor Wire, a wire
 * direction) and room for a unit of it (roomMask). The rest of the item is wasted when it takes it
 * (addStock). Never junk. No side effects.
 */
export function takesSupply(b, code, state = null) {
  return (itemMask(code) & roomMask(b, state)) !== 0;
}

/**
 * Stocks building b with item `code` (0.5: a bundle may hold several supplies): a unit of every
 * supply in it the building has room for (roomMask), at that supply's brand; the rest of the item is
 * wasted. A unit's uses go on the newest run of its track if the brand is the same, otherwise they
 * start a new run, so mixed brands are used in the order they came.
 * @returns {number} how many units went into stock (0 if the building took nothing)
 */
export function addStock(b, code, state = null) {
  const mask = itemMask(code) & roomMask(b, state);
  if (!mask) return 0;
  const s = b.s || (b.s = {});
  let added = 0;
  for (let n = 0; n < 4; n++) {
    if (!(mask & (1 << n))) continue;
    const track = SUPPLY_TRACKS[n], tier = brandAt(code, n);
    const per = usesPer(b.k, track, tier, state);
    if (!per) continue;
    // (Razor Wire arriving at an empty track puts a planned wire live: the dads' map changes, so
    // gridVer moves on and the path maps are worked out again. Only a building with a wire matters.)
    if (track === 'wire' && !s.wire && b.wd !== undefined && state) state.gridVer++;
    const run = s[track] || (s[track] = []);
    if (run.length && run[run.length - 2] === tier) run[run.length - 1] += per;
    else run.push(tier, per);
    added++;
  }
  if (!added && !STOCK_TRACKS.some((t) => s[t])) delete b.s;
  return added;
}

/**
 * A thief takes one unit of stock from building b (anchor tile i), 0.4: a shoplifter (`best`
 * false) from the track holding the most units (unitsIn; a tie goes to the first in STOCK_TRACKS),
 * off its newest run; a Card Trader (`best` true) from the run with the highest tier in stock (a tie
 * goes to the first track in STOCK_TRACKS, then to the newest run). He takes a whole unit's worth of
 * uses (usesPer) or what is left of that run if less. A track he empties is deleted and sends
 * `stockOut`, as one used up does.
 * @returns {{t: string, tier: number}|null} what he took, or null if b holds no stock
 */
export function stealStock(state, b, i, best, ev) {
  const s = b && b.s;
  if (!s) return null;
  let track = null, at = -1, top = 0;
  for (const t of STOCK_TRACKS) {
    const run = s[t];
    if (!run || !run.length) continue;
    if (best) {
      for (let k = run.length - 2; k >= 0; k -= 2) if (run[k] > top) { top = run[k]; track = t; at = k; }
    } else {
      const n = unitsIn(b, t, state);
      if (n > top) { top = n; track = t; at = run.length - 2; }
    }
  }
  if (!track) return null;
  const run = s[track], tier = run[at];
  run[at + 1] -= Math.min(run[at + 1], usesPer(b.k, track, tier, state));
  if (run[at + 1] <= 0) {
    run.splice(at, 2);
    // (A run taken out of the middle leaves its neighbours side by side: one run if their tier is the same.)
    if (at > 0 && at < run.length && run[at - 2] === run[at]) { run[at - 1] += run[at + 1]; run.splice(at, 2); }
  }
  if (!run.length) {
    delete s[track];
    if (!STOCK_TRACKS.some((t) => s[t])) delete b.s;
    if (ev) ev.push({ e: 'stockOut', i, t: track });
    // (The last Razor Wire stolen: a live wire goes dead, and the dads' map changes.)
    if (track === 'wire' && b.wd !== undefined) state.gridVer++;
  }
  return { t: track, tier };
}

/**
 * Takes one use off a track of building b's stock (anchor tile i). A run used up is dropped, and
 * the next run's tier applies from then on; when the track is empty it is deleted (and `s` with it,
 * once nothing is left) and `stockOut {i, t}` goes on the event list, so the interface can warn.
 * @returns {boolean} false if the track had no stock
 */
export function useStock(b, track, i, ev) {
  const s = b.s, run = s && s[track];
  if (!run || !run.length) return false;
  if (--run[1] > 0) return true;
  for (let k = 2; k < run.length; k++) run[k - 2] = run[k];
  run.length -= 2;
  if (run.length) return true;
  delete s[track];
  let any = false;
  for (const t of STOCK_TRACKS) if (s[t]) { any = true; break; }
  if (!any) delete b.s;
  if (ev) ev.push({ e: 'stockOut', i, t: track });
  return true;
}

/**
 * The building on anchor tile i has done its work once: a shot fired (however many it hit), or a
 * shopper stopped, slowed or tripped. One use comes off each of damage, speed and range that it
 * has stock in. (Wire is used by dads.)
 */
export function useWork(b, i, ev) {
  if (!b || !b.s) return;
  useStock(b, 'dmg', i, ev);
  useStock(b, 'spd', i, ev);
  useStock(b, 'rng', i, ev);
}

// ---------------------------------------------------------------------------------------------
// Hatches (0.5, the owner's "access to pull material from a belt"; until then a Dumbwaiter, a part
// of its own under every tile of a security building, which every belt had to stop at)

/** What hatchLane answers: nothing reachable; both rows of a belt; the top lane of an Overpass. */
export const HATCH_NONE = 0, HATCH_BELT = 1, HATCH_BRIDGE = 2;

/** The anchor of the standing building with `hatch` whose footprint covers tile t, or -1. */
function hatchAt(state, t) {
  const g = state.grid[t];
  if (!g) return -1;
  const ai = g.part !== undefined ? g.part : t, b = state.grid[ai];
  return b && b.part === undefined && BUILD[b.k] && BUILD[b.k].hatch ? ai : -1;
}

/**
 * The anchor tile of the security building standing over Back tile i (one whose kind has `hatch`:
 * Pepper Sprinkler, Forklift Turret, Barcode Laser, Free Samples, TV Salesman), or -1: nothing there,
 * another kind (Crate Stacks, a Wet Floor Sign), or rubble (a wreck is not on the grid).
 */
export function hatchOver(state, i) {
  if (!state.grid || !(i >= 0 && i < state.grid.length)) return -1;
  return hatchAt(state, i);
}

/**
 * Which rows of the part on Back tile i the hatch above it can reach (for drawing): HATCH_BELT (1)
 * for a belt, both rows (it and it2); HATCH_BRIDGE (2) for an Overpass, only its top lane, the
 * north-south one drawn as the bridge (b and b2); HATCH_NONE (0) for any other part, an empty tile,
 * or no hatch building standing over it.
 */
export function hatchLane(state, i) {
  if (hatchOver(state, i) < 0) return HATCH_NONE;
  const p = state.back && state.back[i];
  return !p ? HATCH_NONE : p.k === 'conv' ? HATCH_BELT : p.k === 'over' ? HATCH_BRIDGE : HATCH_NONE;
}

/** The array index (even) of the front-most item on row `it` holding a supply in mask `room`, or -1. */
function firstFits(it, room) {
  for (let k = 0; k < it.length; k += 2) if (itemMask(it[k]) & room) return k;
  return -1;
}

/**
 * The hatches' turn, once a tick after every lane and part has moved (stepBack). For each belt and
 * Overpass under a standing `hatch` building, in tile order: the building takes at most one item off
 * it, the one furthest along (highest pos) that it wants (takesSupply), from either row of a belt or
 * either row of an Overpass's top lane (b, b2; its east-west lane a runs underneath, out of reach).
 * When the best item of each row is level, the row whose turn it is (the part's `r`, as for two rows
 * handing into one place: the row that did not hand over last), so neither row starves; taking an
 * item counts as that row handing over. What it does not want rides on, and the belt never stops. A building over
 * several such tiles may take from each in the same tick, as long as it still has room. It stocks
 * the item as addStock does and sends stocked {i (its anchor), c (the item), at (the Back tile)}.
 */
function stepHatches(state, c) {
  const lanes = c.lanes, back = state.back, grid = state.grid;
  if (!lanes.length || !grid || grid.length !== back.length) return;
  const cap = stockCap(state), m = cardUses(state);
  for (let q = 0; q < lanes.length; q++) {
    const t = lanes[q];
    if (!grid[t]) continue;
    const ai = hatchAt(state, t);
    if (ai < 0) continue;
    const b = grid[ai], room = roomWith(b, cap, m);
    if (!room) continue;
    const p = back[t];
    const r0 = p.k === 'conv' ? p.it : p.b, r1 = p.k === 'conv' ? p.it2 : p.b2;
    const k0 = firstFits(r0, room), k1 = firstFits(r1, room);
    if (k0 < 0 && k1 < 0) continue;
    // (Level: the row whose turn it is, by the same memory the two rows use to take turns handing
    // into one place, r: bit 0 a belt's, bit 1 an Overpass's lane b; the other row goes first next.)
    const bit = p.k === 'conv' ? 1 : 2, rr = p.r | 0;
    const row = k0 < 0 ? 1 : k1 < 0 ? 0 : r0[k0 + 1] > r1[k1 + 1] ? 0 : r1[k1 + 1] > r0[k0 + 1] ? 1 : rr & bit ? 1 : 0;
    const nr = row ? rr & ~bit : rr | bit;
    if (nr !== rr) p.r = nr;
    const lane = row ? r1 : r0, k = row ? k1 : k0, code = lane[k];
    takeOff(lane, k);
    addStock(b, code, state);
    if (c.ev) c.ev.push({ e: 'stocked', i: ai, c: code, at: t });
  }
}

/**
 * Whether any building an Unpaid Intern on tile i serves (0.5: the `hatch` buildings over his own
 * tile and the four beside it) wants item `code` now (takesSupply). No side effects.
 */
function reachWants(state, i, code) {
  const mask = itemMask(code), grid = state.grid;
  if (!mask || !grid) return false;
  for (let k = -1; k < 4; k++) {
    const t = k < 0 ? i : nb(state.w, state.h, i, k);
    if (t < 0 || !grid[t]) continue;
    const ai = hatchAt(state, t);
    if (ai >= 0 && (mask & roomMask(grid[ai], state))) return true;
  }
  return false;
}

/**
 * Fills `out` with the anchors of the buildings an Unpaid Intern on tile i serves: every standing
 * `hatch` building over his tile or one of the four beside it (east, south, west, north), each once,
 * lowest anchor first. @returns {number} how many (0 to 5)
 */
function reachInto(state, i, out) {
  const grid = state.grid;
  let n = 0;
  if (!grid) return 0;
  for (let k = -1; k < 4; k++) {
    const t = k < 0 ? i : nb(state.w, state.h, i, k);
    if (t < 0 || !grid[t]) continue;
    const ai = hatchAt(state, t);
    if (ai < 0) continue;
    let dup = false;
    for (let j = 0; j < n; j++) if (out[j] === ai) { dup = true; break; }
    if (dup) continue;
    let j = n++;
    while (j > 0 && out[j - 1] > ai) { out[j] = out[j - 1]; j--; }
    out[j] = ai;
  }
  return n;
}

/**
 * The buildings an Unpaid Intern on Back tile i hands up to (0.5, the owner's "the security building
 * directly above it or to any side of them"): the anchors of the standing `hatch` buildings over his
 * tile and the four beside it, each once, lowest first. Empty for none. (Asked of any tile; only an
 * Intern standing there uses it.)
 */
export function internReach(state, i) {
  const out = new Int32Array(5);
  return Array.from(out.subarray(0, reachInto(state, i, out)));
}

/**
 * The Unpaid Intern p on tile i, his hold over, offers what he holds to the buildings in his reach
 * (0.5), starting with the one at place `hu` in internReach's list and going round: the first that
 * wants it (takesSupply) is stocked with it (addStock, and stocked {i, c, at: his tile}), and the
 * next one in the list will be offered first next time, so two buildings that both want take turns.
 * @returns {boolean} whether one took it (his hand is then to be emptied)
 */
function handUp(state, c, i, p) {
  const out = c.reach, n = reachInto(state, i, out);
  if (!n) return false;
  const start = (p.hu | 0) % n;
  for (let k = 0; k < n; k++) {
    const j = (start + k) % n, ai = out[j], b = state.grid[ai];
    if (!takesSupply(b, p.h, state)) continue;
    addStock(b, p.h, state);
    if (c.ev) c.ev.push({ e: 'stocked', i: ai, c: p.h, at: i });
    const next = (j + 1) % n;
    if ((p.hu | 0) !== next) p.hu = next;
    return true;
  }
  return false;
}

/**
 * Whether The Back can supply the building on anchor tile ai (0.5; for the drawing's "not supplied"
 * mark): a standing `hatch` building with a belt or an Overpass under at least one of its tiles, or
 * an Unpaid Intern on one of its tiles or beside one (who serves it: internReach). Says nothing of
 * whether anything it wants is on the way. False for any other building or an empty tile.
 */
export function isSupplied(state, ai) {
  const back = state.back, grid = state.grid;
  if (!back || !grid || hatchOver(state, ai) !== ai) return false;
  const tiles = tilesOf(state, ai);
  for (const t of tiles) if (back[t] && (back[t].k === 'conv' || back[t].k === 'over')) return true;
  for (const t of tiles) {
    for (let k = -1; k < 4; k++) {
      const u = k < 0 ? t : nb(state.w, state.h, t, k);
      if (u >= 0 && back[u] && back[u].k === 'intern') return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Placing

/**
 * What putting a Back part of kind k on tile i costs in this game (0.4.01): its price (buildPrice);
 * on a plain belt, a belt is a free turn, and any other part replaces the belt for its price less
 * what was spent on the belt, never below 0 (the owner's request: no need to remove a belt first).
 * canPlaceBack, the place command and the line command's crossings all use this, so the preview
 * and the rules agree.
 */
export function backPrice(state, k, i) {
  const price = buildPrice(state, k);
  const q = state.back && state.back[i];
  if (!q || q.k !== 'conv') return price;
  if (k === 'conv') return 0;
  return Math.max(0, price - (q.c ?? BUILD.conv.cost));
}

/**
 * Checks whether a player may put a Back part of kind k on (x, y) (canPlace's partner for The
 * Back). Nothing in The Back blocks shoppers, so no route check is needed, and nothing on the shop
 * floor blocks a part (0.5: under any building or rubble).
 * @returns {string|null} null if allowed, otherwise the reason: 'over', 'lobby', 'cards', 'paused'
 *   as for canPlace; 'kind' not a Back part a player may buy (the Returns Drop is the map's);
 *   'bounds' off the map or a wall (the store's walls and shelves go all the way down); 'occupied'
 *   (anything but a plain belt there); 'cash' (backPrice). A belt laid on a belt just turns it,
 *   free; any other part laid on a plain belt replaces it (0.4.01), anyone's belt.
 */
export function canPlaceBack(state, k, x, y, pid = 0, d = 0) {
  if (state.phase === 'won' || state.phase === 'lost') return 'over';
  if (state.phase === 'lobby') return 'lobby';
  if (state.phase === 'cards') return 'cards';
  if (state.pause) return 'paused';
  const def = buildDef(k);
  if (!def || !def.back || def.fixed) return 'kind';
  if (!Number.isInteger(x) || !Number.isInteger(y) || !inBounds(state, x, y) || !state.back) return 'bounds';
  const i = idxOf(state, x, y);
  if (state.tiles[i] === '#') return 'bounds';
  const q = state.back[i];
  if (q && q.k !== 'conv') return 'occupied';
  if (q && k === 'conv') return null;
  const player = state.players[pid];
  if (!player || player.cash < backPrice(state, k, i)) return 'cash';
  return null;
}
