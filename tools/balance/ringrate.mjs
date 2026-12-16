// How strong a self-feeding ring of BOGO Machines is, measured on its own (0.5; kept as a tool in
// 0.5.01, when the BOGO Machine's times for Premium and Platinum were set by it).
// An empty Outlet (Open Warehouse, small), one ring of n BOGO Machines laid by real commands in the
// scripted ring player's layout (Backroom.planRing in back.mjs: a way in, n Unpaid Interns each
// feeding a BOGO Machine, a belt out that ends in a Splitter sending half on and half back round),
// with its output running into a Clearance Bin. The ring is filled once by writing Spite-and-Cola
// bundles of one brand straight onto its belts (a measurement only, not something a player can do),
// then runs for five minutes of game time with no junk at all. Prints the items that come out a
// minute for each brand, per BOGO Machine, and the rule's limit (one copy a machine every
// BACK.bogoSecs of that brand). Each item is a bundle: two supply units. (The count includes the
// half of the fill that leaves by the way out at once, so a slow brand can show a little above
// the rule's limit.)
// The yardstick it is held to: the careful scripted player's whole Back delivers about 24 units a
// minute (`node tools/balance.mjs --table`, keen's "units" column).
//
// node tools/balance/ringrate.mjs [n=4] [fill=30] [--set=BACK.bogoSecs=[0,2,4,16,48]]
//   fill  items written onto the ring at the start; 24 or more fills it (fewer runs it half empty)
//   --set as for tools/balance.mjs, to try other numbers without editing constants.js
import { createGame, addPlayer, applyCommand, step, supplyCode, TICK_HZ, BUILD, BACK } from '../../src/sim/index.js';
import { Backroom } from './back.mjs';
import { applySets } from '../balance.mjs';

const args = process.argv.slice(2);
const set = args.find((a) => a.startsWith('--set='));
if (set) applySets(set.slice(6));
const [nArg, fillArg] = args.filter((a) => !a.startsWith('--'));
const n = Number(nArg) || 4, fill = Number(fillArg) || 30;
const SECS = 300;
const BRANDS = ['', 'Store Brand', 'Name Brand', 'Premium', 'Platinum'];

console.log(`A ring of ${n} BOGO Machines, filled once with ${fill} items, ${SECS / 60} minutes, no junk; BACK.bogoSecs ${JSON.stringify(BACK.bogoSecs)}`);
for (const brand of [1, 2, 3, 4]) {
  const s = createGame({ seed: 1, map: { design: 'warehouse', size: 's' } });
  addPlayer(s, 'A');
  while (s.phase === 'cards' || s.phase === 'lobby') step(s);
  s.players[0].cash = 1e6;
  const b = new Backroom(s, 0, {});
  const c = b.cells[1];
  const rg = b.planRing(c, { n }, c.S);
  const place = (k, i, d) => {
    if (!applyCommand(s, 0, { c: 'place', k, x: i % s.w, y: (i / s.w) | 0, d, f: 1 }).ok) throw new Error(`could not place ${k} at ${i}`);
  };
  for (const [k, i, d] of rg.parts) place(k, i, d);
  place('conv', rg.entry, rg.rowD);
  place('conv', rg.out, rg.rowD);
  place('bin', b.nb(rg.out, rg.rowD), 0);
  // The fill: Spite and Cola of this brand in one item. Three to a lane of a tile (BACK.gap), first
  // on both rows of the way in, then on the left row of each of the ring's belts in turn.
  const item = supplyCode(brand, brand, 0, 0);
  const lanes = [s.back[rg.entry].it, s.back[rg.entry].it2];
  for (const [k, i] of rg.parts) if (k === 'conv') lanes.push(s.back[i].it);
  let left = fill;
  for (const lane of lanes) for (let q = 0; q < 3 && left > 0; q++, left--) lane.push(item, BACK.end - BACK.gap * q);
  let out = 0;
  for (let t = 0; t < SECS * TICK_HZ; t++) for (const ev of step(s)) if (ev.e === 'binned') out++;
  const perMin = out / (SECS / 60);
  const cost = rg.parts.reduce((m, [k]) => m + BUILD[k].cost, 0) + 3 * BUILD.conv.cost;
  console.log(`${BRANDS[brand].padEnd(11)} ${perMin.toFixed(1).padStart(5)} items a minute (${(perMin * 2).toFixed(0)} units), `
    + `${(perMin / n).toFixed(2)} per BOGO Machine (the rule's limit ${(60 / BACK.bogoSecs[brand]).toFixed(2)}); ring cost $${cost}`
    + (left > 0 ? ` (only ${fill - left} of ${fill} fitted)` : ''));
}
