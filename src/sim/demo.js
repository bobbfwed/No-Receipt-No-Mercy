// A ready-made warehouse layout. Used by tests, by the balance bot, and by the "?demo" page
// option so the game can be looked at without building anything by hand.
import { applyCommand } from './commands.js';
import { makeDrops } from './maps.js';
import { newDrop, takesSupply, addStock, supplyCode, singleSupply } from './back.js';
import { BUILD } from './constants.js';

const E = 0, S = 1, W = 2, N = 3;

/** A column of Crate Stacks from row y0 to row y1 in column x. */
const crates = (x, y0, y1) => Array.from({ length: y1 - y0 + 1 }, (_, n) => ['crate', x, y0 + n, 0]);

/**
 * Three walls of Crate Stacks with gaps, making the shoppers zigzag, and security around the gaps.
 * (Until 0.4 the walls were the old shop-floor factory's production lines, on the same tiles.)
 */
export const DEMO_LAYOUT = [
  // A wall down column 6, open at the bottom.
  ...crates(6, 1, 11),
  // A wall up column 13, open at the top.
  ...crates(13, 4, 14),
  // A shorter wall in column 21, open at the bottom.
  ...crates(21, 1, 12),
  // Security.
  ['sprinkler', 7, 11, 0], ['sprinkler', 5, 13, 0], ['wetfloor', 6, 13, 0], ['forklift', 9, 8, 0],
  ['samples', 9, 13, 0], ['sprinkler', 12, 3, 0], ['sprinkler', 14, 3, 0], ['wetfloor', 13, 2, 0],
  ['forklift', 17, 7, 0], ['sprinkler', 20, 13, 0], ['sprinkler', 22, 13, 0], ['wetfloor', 21, 13, 0],
  ['forklift', 25, 8, 0],
];

/**
 * The Back (0.5) under the demo store: a working supply chain feeding the demo's security, built
 * round the three Returns Drops a warehouse of this size has (makeDrops: in the shelves at 8,4, 20,4
 * and 20,11). Neither floor blocks the other, so belts run straight under the security.
 *   Spite and Cola: the drop at 8,4 feeds a Cola Cannery at 8,3 straight behind the belt along row 3
 *   (its left row) and a Spite Still at 9,4 beside it (its right row). The belt runs east under the
 *   Pepper Sprinkler at 12,3, which takes either straight off it, into a Bundler at 13,3 that makes
 *   one Spite-and-Cola item of a Cola and a Spite, on under the Sprinkler at 14,3, into a BOGO
 *   Machine at 16,3 that turns each into two, one for each hand of a Bundler at 17,3, which makes
 *   one Name Brand Spite-and-Cola of the pair. That runs down column 18 past an Unpaid Intern at
 *   17,6 who hands what the Forklift Turret at 17,7, one tile off the belt, can use up to it, and
 *   into a Clearance Bin.
 *   Razor Wire: a Barb Bender at 8,5, under the same drop, sends wire down column 8 and east under
 *   the Forklift Turret at 9,8, whose wire runs north across the dads' straight line (DEMO_WIRE), so
 *   it is live and the dads walk round it; the rest goes into a bin.
 *   Cord: the drop at 20,11 feeds a Cord Spooler at 19,11 into a Side Shover at 18,11 set to the
 *   right row, then a belt round to row 13 and east under the Sprinklers at 20,13 and 22,13, into a
 *   bin.
 */
export const DEMO_BACK = [
  ['cannery', 8, 3, E], ['still', 9, 4, N],
  ['conv', 9, 3, E], ['conv', 10, 3, E], ['conv', 11, 3, E], ['conv', 12, 3, E],
  ['bundle', 13, 3, E], ['conv', 14, 3, E], ['conv', 15, 3, E], ['bogo', 16, 3, E], ['bundle', 17, 3, E],
  ['conv', 18, 3, S], ['conv', 18, 4, S], ['conv', 18, 5, S], ['conv', 18, 6, S], ['conv', 18, 7, S], ['conv', 18, 8, S],
  ['bin', 18, 9, 0], ['intern', 17, 6, W],
  ['bender', 8, 5, S], ['conv', 8, 6, S], ['conv', 8, 7, S], ['conv', 8, 8, E], ['conv', 9, 8, E], ['bin', 10, 8, 0],
  ['spooler', 19, 11, W], ['shove', 18, 11, W], ['conv', 17, 11, W], ['conv', 16, 11, S], ['conv', 16, 12, S],
  ['conv', 16, 13, E], ['conv', 17, 13, E], ['conv', 18, 13, E], ['conv', 19, 13, E], ['conv', 20, 13, E],
  ['conv', 21, 13, E], ['conv', 22, 13, E], ['conv', 23, 13, E], ['bin', 24, 13, 0],
];

/** The Side Shovers the demo flips to the right row, as [x, y] (the `side` command). */
const DEMO_SIDES = [[18, 11]];

/**
 * Stock the demo's buildings start with, as [x, y, supply code, units], so the shop floor's supply
 * pips have something to show from the first frame: one unit of Name Brand Bottled Spite in the
 * Sprinkler by the entrance, which it fires off in twenty shots (so its damage runs dry early in the
 * first sales event and the "OUT OF SPITE" warning is seen), one of Name Brand Extension Cord in the
 * far Forklift Turret, which it uses up in six shots (so its range runs dry in the first sales
 * event and the "OUT OF CORD" warning is seen), and Rage Cola in the Sprinkler at the bottom (Duct Tape
 * until it went in 0.4.01).
 */
const DEMO_STOCK = [
  [7, 11, singleSupply('dmg', 2), 1], [25, 8, singleSupply('rng', 2), 1], [20, 13, singleSupply('spd', 1), 2],
  [9, 8, singleSupply('wire', 1), 1],
];

/**
 * Razor Wire directions in the demo (0.4, stage 4b), as [x, y, direction]: the Forklift Turret at
 * 9,8 runs its wire north across the dads' straight line from the entrance, stocked from the first
 * frame (DEMO_STOCK: a unit of Store Brand) and then by the Barb Bender, so it is live; the one at
 * 25,8 runs its wire south across the way the dads go round, with no wire in it, so it is only
 * planned, and the dads' route if it were stocked differs from their route now.
 */
const DEMO_WIRE = [[9, 8, N], [25, 8, S]];

/**
 * Crate Stacks the demo reinforces (0.4, stage 4b), as [x, y, level]: one of every level down the
 * first wall, nearest the entrance, so how each looks can be judged.
 */
const DEMO_CRATES = [[6, 4, 1], [6, 5, 2], [6, 6, 3], [6, 7, 4], [6, 8, 5], [6, 9, 6], [6, 10, 7], [6, 11, 8]];

/**
 * A ring of belts in the top left corner of The Back carrying one of each of the four supplies at
 * each of the four tiers, round and round, so how they look can be judged before a Bundler can
 * raise them that far (0.5: and on the last four tiles, bundles of two and of all four). Clockwise from 1,1. (0.4.03) Two tiers of one supply side by side on each of
 * the first eight tiles, the lower on the left row and the higher on the right, so both rows show
 * and the rows can be seen keeping apart round the corners (the left row on the outside: the ring
 * turns right). (Until 0.4.03 it also carried Duct Tape, gone since 0.4.01, which drew nothing.)
 */
const SHOWCASE = [
  [1, 1, E], [2, 1, E], [3, 1, E], [4, 1, S], [4, 2, S], [4, 3, S],
  [4, 4, W], [3, 4, W], [2, 4, W], [1, 4, N], [1, 3, N], [1, 2, N],
];
/** The supplies the ring shows, by track: Bottled Spite, Rage Cola, Extension Cord, Razor Wire. */
const SHOWCASE_TRACKS = ['dmg', 'spd', 'rng', 'wire'];
/** (0.5) Bundles on the next four tiles of the ring, two to a tile. */
const SHOWCASE_BUNDLES = [
  supplyCode(1, 1), supplyCode(2, 0, 3), supplyCode(0, 1, 0, 1), supplyCode(4, 4),
  supplyCode(1, 2, 3), supplyCode(0, 3, 3, 2), supplyCode(1, 1, 1, 1), supplyCode(4, 4, 4, 4),
];

/**
 * Builds the demo's Back for a player: its Returns Drops where a warehouse of this size has them
 * (the bare default map has none of its own; makeDrops puts them in its shelves), the parts in
 * DEMO_BACK, the stock in DEMO_STOCK and the ring of supplies. Free: his cash is put back as it was,
 * so the shop floor's demo plays exactly as before.
 * @returns {string[]} problems, empty if all was placed
 */
export function applyDemoBack(state, pid = 0) {
  const problems = [];
  if (!state.back) return ['no Back in this state'];
  for (const { i } of makeDrops(state.w, state.h, state.tiles, state.doors, 'warehouse')) {
    // (Four cash levels, which a later stage sells: junk every 0.8 seconds, so the demo's belts are busy.)
    if (!state.back[i]) { state.back[i] = newDrop(); state.back[i].lv = 4; }
  }
  state.backVer = (state.backVer | 0) + 1;
  const p = state.players[pid];
  const cash = p.cash;
  p.cash += 5000;
  const place = (k, x, y, d) => {
    const r = applyCommand(state, pid, { c: 'place', k, x, y, d, f: 1 });
    if (!r.ok) problems.push(`Back ${k} at ${x},${y}: ${r.why}`);
  };
  for (const [k, x, y, d] of DEMO_BACK) place(k, x, y, d);
  for (const [x, y, d] of SHOWCASE) place('conv', x, y, d);
  let n = 0;
  for (const [x, y] of SHOWCASE.slice(0, 12)) {
    const b = state.back[y * state.w + x];
    if (!b || b.k !== 'conv') continue;
    for (const row of [b.it, b.it2]) {
      row.push(n < 16 ? singleSupply(SHOWCASE_TRACKS[n >> 2], 1 + (n & 3)) : SHOWCASE_BUNDLES[n - 16], 160);
      n++;
    }
  }
  for (const [x, y] of DEMO_SIDES) {
    const r = applyCommand(state, pid, { c: 'side', f: 1, x, y });
    if (!r.ok) problems.push(`side at ${x},${y}: ${r.why}`);
  }
  // (Wire directions first: since 0.4's stage 7 a building takes Razor Wire only once it has one.)
  for (const [x, y, d] of DEMO_WIRE) {
    const r = applyCommand(state, pid, { c: 'wire', x, y, d });
    if (!r.ok) problems.push(`wire at ${x},${y}: ${r.why}`);
  }
  for (const [x, y, code, units] of DEMO_STOCK) {
    const b = state.grid[y * state.w + x];
    if (!b || !BUILD[b.k].hatch) { problems.push(`stock at ${x},${y}: no security building`); continue; }
    for (let u = 0; u < units; u++) if (takesSupply(b, code, state)) addStock(b, code, state);
  }
  p.cash = cash;
  return problems;
}

/** Reinforces the demo's crates (DEMO_CRATES), free: the player's cash is put back as it was. */
function applyDemoCrates(state, pid) {
  const problems = [];
  const p = state.players[pid];
  const cash = p.cash;
  p.cash += 5000;
  for (const [x, y, level] of DEMO_CRATES) {
    for (let n = 0; n < level; n++) {
      const r = applyCommand(state, pid, { c: 'reinforce', x, y });
      if (!r.ok) { problems.push(`reinforce at ${x},${y}: ${r.why}`); break; }
    }
  }
  p.cash = cash;
  return problems;
}

/**
 * Builds the demo layout for a player, giving him enough cash to pay for it.
 * @param {Object} [o]
 * @param {boolean} [o.back] also build The Back's supply chain (applyDemoBack); true by default.
 *   A test about the shop floor alone can leave it out, so stocked security does not change who
 *   reaches what.
 * @returns {string[]} problems, empty if everything was placed
 */
export function applyDemoLayout(state, pid = 0, { back = true } = {}) {
  const problems = [];
  const p = state.players[pid];
  p.cash += 5000;
  for (const [k, x, y, d] of DEMO_LAYOUT) {
    const r = applyCommand(state, pid, { c: 'place', k, x, y, d });
    if (!r.ok) problems.push(`${k} at ${x},${y}: ${r.why}`);
  }
  p.cash = Math.max(0, p.cash - 5000) + 300;
  problems.push(...applyDemoCrates(state, pid));
  return back ? problems.concat(applyDemoBack(state, pid)) : problems;
}


