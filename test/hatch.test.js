// Tests for The Back's rules of 0.5 (the owner's notes of 2026-12-15: "the two floors stop blocking
// each other"): items with a brand for each supply, hatches that take straight off a belt under a
// security building, the Unpaid Intern handing upward, the Bundler, the BOGO Machine and the Side
// Shover's checksum, the Clearance Bin's pay for a bundle, partial stock, and host and client staying
// alike. docs/architecture.md, "The Back", is the contract. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, addPlayer, applyCommand, step, BACK, BUILD, TICK_HZ, JUNK, newPart, wants, give, stepBack,
  isSupply, supplyCode, singleSupply, itemCode, itemTiers, itemTop, brandOf, bundleOf, SUPPLY_TRACKS,
  takesSupply, addStock, unitsIn, usesPer, stockCap, bundleTicks, bogoTicks, binPayFor,
  hatchOver, hatchLane, internReach, isSupplied, HATCH_NONE, HATCH_BELT, HATCH_BRIDGE, overpassDirs, rand,
} from '../src/sim/index.js';
import { HostSession, ClientSession, checksum } from '../src/net/session.js';
import { memoryPair } from '../src/net/transports.js';

const { sub: SUB, gap: GAP, end: END } = BACK;
const E = 0, S = 1, W = 2, N = 3;
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const SPITE = singleSupply('dmg', 1), COLA = singleSupply('spd', 1), CORD = singleSupply('rng', 1), WIRE = singleSupply('wire', 1);

/** A game on the bare 30 x 16 map with only its outer wall, and Dave with plenty of cash. */
function blank() {
  const s = createGame();
  let t = '';
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) t += x === 0 || y === 0 || x === s.w - 1 || y === s.h - 1 ? '#' : '.';
  s.tiles = t;
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  s.phase = 'build';
  return s;
}
const idx = (s, x, y) => y * s.w + x;
const at = (s, x, y) => s.back[idx(s, x, y)];
const bld = (s, x, y) => s.grid[idx(s, x, y)];
/**
 * The training map (entrance on the left at rows 7-8, tills on the right, pillars at 8,4 20,4 8,11
 * 20,11), where buildings can be put down, with Dave and plenty of cash.
 */
function stage(seed = 3) {
  const s = createGame({ seed, training: true });
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  return s;
}
/** Puts a part straight into The Back (no command, no price), as a test needs it. */
function lay(s, x, y, k, d = 0) {
  const p = k === 'drop' ? { k: 'drop', t: 1, lv: 0, r: 3 } : newPart(k, 0, d);
  s.back[idx(s, x, y)] = p;
  s.backVer++;
  return p;
}
function row(s, x0, x1, y, d) { for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) lay(s, x, y, 'conv', d); }
/** Puts a building on the shop floor with the place command. */
function build(s, k, x, y, d = 0) {
  const r = applyCommand(s, 0, { c: 'place', k, x, y, d });
  assert.ok(r.ok, `${k} at ${x},${y}: ${r.why}`);
  return bld(s, x, y);
}
function run(s, n, ev = []) { for (let t = 0; t < n; t++) stepBack(s, ev); return ev; }
const codesOn = (it) => it.filter((_, k) => k % 2 === 0);
/** Every item in The Back, hands and slots included. */
function items(s) {
  const out = [];
  for (const p of s.back) {
    if (!p) continue;
    for (const it of [p.it, p.it2, p.a, p.a2, p.b, p.b2]) if (Array.isArray(it)) out.push(...codesOn(it));
    for (const f of ['h', 'h2', 'm', 'out', 'cp', 'cp2']) if (p[f]) out.push(p[f]);
  }
  return out;
}

// ---- items --------------------------------------------------------------------------------------

test('items: a brand digit for each supply, round trip; junk is 1', () => {
  assert.equal(JUNK, 1);
  assert.deepEqual(SUPPLY_TRACKS, ['dmg', 'spd', 'rng', 'wire']);
  assert.equal(supplyCode(1), 10001, 'Store Brand Spite');
  assert.equal(supplyCode(0, 0, 0, 4), 14000, 'Platinum Razor Wire');
  assert.equal(supplyCode(2, 3), 10032, 'Name Brand Spite with Premium Cola');
  assert.equal(supplyCode(0, 0, 0, 0), JUNK, 'nothing in it is junk');
  assert.equal(itemCode(5, 4), 14000, 'by the old type number');
  for (let n = 0; n < 5 ** 4; n++) {
    const t = [n % 5, ((n / 5) | 0) % 5, ((n / 25) | 0) % 5, ((n / 125) | 0) % 5];
    const code = supplyCode(...t);
    if (!n) { assert.equal(code, JUNK); continue; }
    assert.ok(isSupply(code), `${t}`);
    assert.deepEqual(itemTiers(code), t, `${code} round trip`);
    assert.equal(itemTop(code), Math.max(...t));
    SUPPLY_TRACKS.forEach((track, k) => assert.equal(brandOf(code, track), t[k]));
  }
  assert.deepEqual(itemTiers(JUNK), [0, 0, 0, 0]);
  assert.equal(itemTop(JUNK), 0);
  for (const bad of [0, 1, 10000, 10005, 10050, 15000, 10001.5, 'x', null]) assert.ok(!isSupply(bad), `${bad} is no supply`);
});

test('bundleOf: two the same go a brand up, Platinum stays; two different keep the best of each', () => {
  assert.equal(bundleOf(SPITE, SPITE), supplyCode(2), 'identical: one brand up');
  assert.equal(bundleOf(supplyCode(1, 3), supplyCode(1, 3)), supplyCode(2, 4), 'every supply in it');
  assert.equal(bundleOf(supplyCode(4, 4, 4, 4), supplyCode(4, 4, 4, 4)), supplyCode(4, 4, 4, 4), 'all Platinum: one of the same');
  assert.equal(bundleOf(supplyCode(3, 4), supplyCode(3, 4)), supplyCode(4, 4), 'capped at Platinum');
  assert.equal(bundleOf(SPITE, COLA), supplyCode(1, 1), 'different: both');
  assert.equal(bundleOf(supplyCode(1, 3), supplyCode(2, 0, 1)), supplyCode(2, 3, 1), 'overlapping: the higher where both have it');
  assert.equal(bundleOf(supplyCode(4, 1), supplyCode(1, 4)), supplyCode(4, 4));
  assert.equal(bundleOf(supplyCode(1, 2, 3, 4), COLA), supplyCode(1, 2, 3, 4), 'a weaker half is wasted');
  assert.equal(bundleOf(SPITE, COLA), bundleOf(COLA, SPITE), 'either way round');
  assert.equal(bundleOf(JUNK, SPITE), SPITE);
  assert.equal(bundleOf(JUNK, JUNK), JUNK);
});

// ---- hatches ------------------------------------------------------------------------------------

test('a belt under three buildings fills the first first, takes from both rows, never stops, and what nobody wants rides on', () => {
  const s = stage();
  const a = build(s, 'sprinkler', 6, 5), b = build(s, 'sprinkler', 9, 5), c = build(s, 'sprinkler', 12, 5);
  row(s, 3, 15, 5, E);
  lay(s, 16, 5, 'bin');
  // Spite down the left row, Cola down the right, and Razor Wire (nobody has a direction) mixed in.
  let fed = 0;
  const ev = [];
  const firstFull = [];
  for (let t = 0; t < 40 * TICK_HZ; t++) {
    if (give(s, idx(s, 3, 5), t % 3 ? SPITE : WIRE, E, 0, 0)) fed++;
    if (give(s, idx(s, 3, 5), COLA, E, 0, 1)) fed++;
    stepBack(s, ev);
    for (const [k, x] of [[a, 'a'], [b, 'b'], [c, 'c']]) if (!firstFull.includes(x) && unitsIn(k, 'dmg', s) === stockCap(s) && unitsIn(k, 'spd', s) === stockCap(s)) firstFull.push(x);
  }
  assert.deepEqual(firstFull, ['a', 'b', 'c'], 'the first along the belt fills first');
  for (const k of [a, b, c]) assert.deepEqual([unitsIn(k, 'dmg', s), unitsIn(k, 'spd', s), unitsIn(k, 'wire', s)], [6, 6, 0]);
  const stocked = ev.filter((e) => e.e === 'stocked');
  assert.equal(stocked.length, 3 * 2 * stockCap(s), 'six of each into each, no more');
  assert.ok(stocked.some((e) => e.c === SPITE) && stocked.some((e) => e.c === COLA), 'both rows taken from');
  for (const e of stocked) assert.ok([idx(s, 6, 5), idx(s, 9, 5), idx(s, 12, 5)].includes(e.at) && e.i === e.at, 'from the tile under it');
  // The belt never stopped: the line in ran at the full rate of both rows the whole time.
  assert.ok(fed >= 2 * 6 * 40 - 4, `fed ${fed}`);
  const binned = ev.filter((e) => e.e === 'binned');
  assert.ok(binned.length > 300, 'the rest went on into the bin');
  assert.ok(binned.some((e) => e.v === BACK.binPay[1]), 'the Razor Wire too');
  // A hatch's lane: both rows of a belt, the top lane of an Overpass, nothing else.
  assert.equal(hatchLane(s, idx(s, 6, 5)), HATCH_BELT);
  assert.equal(hatchLane(s, idx(s, 7, 5)), HATCH_NONE, 'no building over it');
  assert.equal(hatchOver(s, idx(s, 9, 5)), idx(s, 9, 5));
  assert.equal(hatchOver(s, idx(s, 8, 5)), -1);
  assert.ok(isSupplied(s, idx(s, 12, 5)));
});

test('under an Overpass only the top lane (north-south, the bridge) is in reach; the lane underneath rides past', () => {
  const s = stage();
  const f = build(s, 'forklift', 10, 7);
  lay(s, 10, 7, 'over');
  row(s, 6, 9, 7, E); row(s, 11, 13, 7, E); lay(s, 14, 7, 'bin');
  for (let y = 3; y <= 6; y++) lay(s, 10, y, 'conv', S);
  for (let y = 8; y <= 10; y++) lay(s, 10, y, 'conv', S);
  lay(s, 10, 11, 'bin');
  assert.deepEqual(overpassDirs(s, idx(s, 10, 7)), [E, S]);
  assert.equal(hatchLane(s, idx(s, 10, 7)), HATCH_BRIDGE);
  // Spite along the lane underneath only: it all rides past.
  const ev = [];
  for (let t = 0; t < 10 * TICK_HZ; t++) { give(s, idx(s, 6, 7), SPITE, E, 0, 0); give(s, idx(s, 6, 7), SPITE, E, 0, 1); stepBack(s, ev); }
  assert.equal(f.s, undefined, 'nothing taken from the bottom lane');
  assert.ok(ev.filter((e) => e.e === 'binned').length > 50);
  // Down the top lane, either row: taken.
  for (let t = 0; t < 10 * TICK_HZ; t++) { give(s, idx(s, 10, 3), CORD, S, 0, 1); stepBack(s, ev); }
  assert.equal(unitsIn(f, 'rng', s), stockCap(s), 'from the bridge');
  assert.ok(ev.some((e) => e.e === 'stocked' && e.at === idx(s, 10, 7)));
});

test('rubble, a crate and a Wet Floor Sign take nothing; a hatch takes nothing from a machine, Splitter or Intern under it', () => {
  const s = stage();
  build(s, 'crate', 5, 5); build(s, 'wetfloor', 7, 5);
  s.rubble.push({ i: idx(s, 9, 5), k: 'sprinkler', d: 0, o: 0 });
  row(s, 3, 12, 5, E);
  at(s, 3, 5).it.push(SPITE, 0);
  for (let t = 0; t < 6 * TICK_HZ; t++) stepBack(s, []);
  assert.deepEqual(codesOn(at(s, 12, 5).it), [SPITE], 'it rode past all three');
  for (const x of [5, 7, 9]) { assert.equal(hatchOver(s, idx(s, x, 5)), -1); assert.equal(hatchLane(s, idx(s, x, 5)), HATCH_NONE); }
  // Machines and a Splitter under a building: the building takes nothing out of them.
  const m = stage();
  const sp = build(m, 'sprinkler', 5, 5), fk = build(m, 'forklift', 8, 5);
  const still = lay(m, 5, 5, 'still', E);
  still.out = SPITE;
  const split = lay(m, 8, 5, 'split', E);
  split.h = COLA;
  run(m, 5);
  assert.deepEqual([still.out, split.h, sp.s, fk.s], [SPITE, COLA, undefined, undefined]);
  assert.equal(hatchLane(m, idx(m, 5, 5)), HATCH_NONE);
  assert.ok(!isSupplied(m, idx(m, 5, 5)), 'no belt under it and no Intern beside it');
});

test('partial stock: an item a building can use only some of stocks what fits and wastes the rest', () => {
  const s = stage();
  const b = build(s, 'forklift', 5, 5);
  assert.ok(applyCommand(s, 0, { c: 'wire', x: 5, y: 5, d: N }).ok);
  const both = supplyCode(2, 0, 0, 3);
  // Spite full, wire not: it still takes Spite-and-Wire, for the wire.
  for (let n = 0; n < stockCap(s); n++) addStock(b, SPITE, s);
  assert.ok(takesSupply(b, both, s));
  assert.equal(addStock(b, both, s), 1, 'one unit: the wire');
  assert.deepEqual([unitsIn(b, 'dmg', s), unitsIn(b, 'wire', s)], [stockCap(s), 1]);
  assert.deepEqual(b.s.dmg, [1, stockCap(s) * BUILD.forklift.shots], 'no Name Brand Spite got in');
  assert.deepEqual(b.s.wire, [3, usesPer('forklift', 'wire', 3)]);
  // The reverse: wire full, Spite not.
  const c = build(s, 'forklift', 8, 5);
  assert.ok(applyCommand(s, 0, { c: 'wire', x: 8, y: 5, d: S }).ok);
  for (let n = 0; n < stockCap(s); n++) addStock(c, WIRE, s);
  assert.ok(!takesSupply(c, WIRE, s));
  assert.ok(takesSupply(c, both, s));
  assert.equal(addStock(c, both, s), 1);
  assert.deepEqual([c.s.dmg, unitsIn(c, 'wire', s)], [[2, BUILD.forklift.shots], stockCap(s)]);
  // A bundle with every supply into a building that has room for all of it: a unit of each it takes.
  const d = build(s, 'samples', 11, 5);
  assert.equal(addStock(d, supplyCode(1, 2, 3, 4), s), 2, 'samples: Spite and Cord; no Cola track, no wire direction');
  assert.deepEqual(d.s, { dmg: [1, BUILD.samples.shots], rng: [3, BUILD.samples.shots] });
  // Nothing it can use: refused, and nothing changes.
  assert.ok(!takesSupply(d, COLA, s));
  assert.equal(addStock(d, COLA, s), 0);
  assert.ok(!takesSupply(d, JUNK, s));
});

test('the Clearance Bin pays for a bundle what its supplies would pay apart', () => {
  const s = blank();
  assert.equal(binPayFor(s, JUNK), 0);
  assert.equal(binPayFor(s, SPITE), BACK.binPay[1]);
  const code = supplyCode(1, 2, 0, 4);
  const want = BACK.binPay[1] + BACK.binPay[2] + BACK.binPay[4];
  assert.ok(Math.abs(binPayFor(s, code) - want) < 1e-9);
  lay(s, 5, 5, 'bin');
  const ev = run(s, 0);
  const c = createGame({ cards: ['lootbox'] });
  assert.ok(Math.abs(binPayFor(c, code) - want * 3) < 1e-9, 'the lootbox card as for any supply');
  // In play.
  const cash = s.players[0].cash;
  row(s, 3, 4, 5, E);
  at(s, 3, 5).it.push(code, 0);
  run(s, 2 * TICK_HZ, ev);
  assert.equal(ev.filter((e) => e.e === 'binned').length, 1);
  assert.ok(Math.abs(ev.find((e) => e.e === 'binned').v - want) < 1e-9);
  assert.ok(Math.abs(s.players[0].cash - cash - want) < 1e-6);
});

// ---- the Unpaid Intern --------------------------------------------------------------------------

test('an Unpaid Intern hands up to the buildings over his tile and the four beside it, taking turns, and still hands on in front', () => {
  // Reach: his own tile and the four beside it, each building once, lowest anchor first.
  const s = stage();
  // A sprinkler over his own tile, a forklift to his north, a sprinkler to his east, a crate (no
  // hatch) to his south, and a sprinkler two tiles off.
  const own = build(s, 'sprinkler', 10, 5), f = build(s, 'forklift', 10, 4), e = build(s, 'sprinkler', 11, 5);
  build(s, 'crate', 10, 6);
  build(s, 'sprinkler', 12, 5);
  const p = lay(s, 10, 5, 'intern', E);
  const reach = [idx(s, 10, 4), idx(s, 10, 5), idx(s, 11, 5)];
  assert.deepEqual(internReach(s, idx(s, 10, 5)), reach, 'lowest anchor first, nothing two tiles off');
  for (const ai of reach) assert.ok(isSupplied(s, ai), `${ai} is served`);
  assert.ok(!isSupplied(s, idx(s, 12, 5)));
  // A big building counts once: a salesman beside him on two of the tiles.
  const t2 = stage();
  build(t2, 'salesman', 4, 4);
  assert.deepEqual(internReach(t2, idx(t2, 6, 4)), [idx(t2, 4, 4)]);
  assert.deepEqual(internReach(t2, idx(t2, 4, 4)), [idx(t2, 4, 4)], 'from under it');
  // Spite off the belt behind him (west, nothing over it): handed up, turn by turn.
  lay(s, 9, 5, 'conv', S);
  at(s, 9, 5).it = [SPITE, END, SPITE, END - GAP, SPITE, END - 2 * GAP];
  const ev = [];
  for (let t = 0; t < 100; t++) {
    stepBack(s, ev);
    if (!at(s, 9, 5).it.length) at(s, 9, 5).it = [SPITE, END];
  }
  const ups = ev.filter((e) => e.e === 'stocked');
  assert.ok(ups.length >= 6, `${ups.length} handed up`);
  for (const e of ups) assert.equal(e.at, idx(s, 10, 5), 'from his tile');
  const order = ups.map((e) => e.i);
  for (let k = 1; k < order.length; k++) assert.notEqual(order[k], order[k - 1], `turns: ${order}`);
  assert.deepEqual([...new Set(order)].sort((a, b) => a - b), reach, 'all three served');
  assert.ok(own.s && f.s && e.s);
  assert.ok(typeof p.hu === 'number');
  // When nobody in reach wants it, he hands it to the tile in front as before.
  const t = stage();
  build(t, 'samples', 6, 4); // takes no Cola
  lay(t, 5, 5, 'conv', S);
  lay(t, 6, 5, 'intern', E);
  lay(t, 7, 5, 'conv', E);
  at(t, 5, 5).it = [COLA, END];
  run(t, 1 + Math.round(BACK.internSecs * TICK_HZ) + 1);
  assert.deepEqual(codesOn(at(t, 7, 5).it), [COLA], 'onto the belt in front');
  // And with nothing in front, he picks up only what a building in reach wants.
  const u = stage();
  build(u, 'samples', 6, 4);
  lay(u, 5, 5, 'conv', S);
  const q = lay(u, 6, 5, 'intern', E);
  at(u, 5, 5).it = [COLA, END, SPITE, END - GAP];
  run(u, 3);
  assert.equal(q.h, SPITE, 'the Spite, though the Cola is further along');
  assert.deepEqual(codesOn(at(u, 5, 5).it), [COLA]);
});

test('Intern to Intern: a chain picks up what a building beside any Intern in it wants, and hands it up there', () => {
  const s = stage();
  // A belt down column 4; Interns east along row 6 from 5 to 7, the last facing a wall-less dead end.
  for (let y = 2; y <= 8; y++) lay(s, 4, y, 'conv', S);
  lay(s, 5, 6, 'intern', E); lay(s, 6, 6, 'intern', E); lay(s, 7, 6, 'intern', E);
  const f = build(s, 'forklift', 7, 7); // beside the last one only
  for (let t = 0; t < 20 * TICK_HZ; t++) { give(s, idx(s, 4, 2), t % 2 ? SPITE : CORD, S, 0, 0); stepBack(s, []); }
  assert.deepEqual([unitsIn(f, 'dmg', s), unitsIn(f, 'rng', s)], [stockCap(s), stockCap(s)]);
  // Full: nothing more goes up.
  const later = run(s, 5 * TICK_HZ).filter((e) => e.e === 'stocked');
  assert.deepEqual(later, []);
  assert.ok(!wants(s, idx(s, 6, 6), SPITE, E, 0, -1), 'the chain wants no more');
});

// ---- the Bundler --------------------------------------------------------------------------------

test('the Bundler needs both hands, refuses junk, takes its time by the higher brand, and outputs from its front', () => {
  const s = blank();
  const p = lay(s, 6, 5, 'bundle', E);
  row(s, 7, 10, 5, E);
  const i = idx(s, 6, 5);
  assert.ok(!wants(s, i, JUNK, E, 0, 0), 'no junk');
  assert.ok(!wants(s, i, SPITE, S, 0, 0) && !wants(s, i, SPITE, W, 0, 0), 'from behind only');
  assert.ok(give(s, i, SPITE, E, 0, 0), 'the left row into the left hand');
  assert.deepEqual([p.h, p.h2], [SPITE, 0]);
  assert.ok(!wants(s, i, COLA, E, 0, 0), 'left hand full');
  run(s, 3 * TICK_HZ);
  assert.equal(p.t, 0, 'one hand is not enough');
  assert.deepEqual(codesOn(at(s, 7, 5).it), []);
  const top = supplyCode(0, 3);
  assert.ok(give(s, i, top, E, 0, 1), 'the right row into the right hand');
  run(s, 1);
  assert.deepEqual([p.h, p.h2, p.m], [0, 0, supplyCode(1, 3)], 'both hands into the bundle being made');
  const T = bundleTicks(s, SPITE, top);
  assert.equal(T, Math.round(BACK.bundleSecs[3] * TICK_HZ), 'Premium in: the Premium time');
  assert.equal(p.t, T);
  // Its hands fill again while it works.
  assert.ok(give(s, i, COLA, E, 0, -1) && give(s, i, COLA, E, 0, -2));
  run(s, T - 1);
  assert.deepEqual(codesOn(at(s, 7, 5).it), [], 'not before its time');
  run(s, 1);
  assert.deepEqual(codesOn(at(s, 7, 5).it), [supplyCode(1, 3)], 'out of its front, on the left row');
  assert.equal(p.m, supplyCode(0, 2), 'and the next, two Store Brand Colas, under way');
  assert.equal(p.t, bundleTicks(s, COLA, COLA));
  assert.equal(bundleTicks(s, COLA, COLA), Math.round(BACK.bundleSecs[1] * TICK_HZ));
  // An item with no row (a machine's front) counts as the left row, as everywhere: the left hand
  // only (the conductor's decision after the review of 0.5; until then whichever hand was empty).
  const m = blank();
  lay(m, 5, 5, 'still', E).out = SPITE;
  const q = lay(m, 6, 5, 'bundle', E);
  run(m, 1);
  assert.deepEqual([q.h, q.h2], [SPITE, 0]);
  at(m, 5, 5).out = COLA;
  run(m, 5);
  assert.deepEqual([q.h, q.h2, q.m, at(m, 5, 5).out], [SPITE, 0, 0, COLA], 'never into the right hand: it waits');
});

test('the owner\'s "both sides need to be supplied": a Still straight into a Bundler makes nothing; through a BOGO Machine it makes Name Brand', () => {
  const run2 = (withBogo) => {
    const s = blank();
    lay(s, 2, 5, 'drop');
    lay(s, 3, 5, 'still', E);
    if (withBogo) lay(s, 4, 5, 'bogo', E);
    const x = withBogo ? 5 : 4;
    lay(s, x, 5, 'bundle', E);
    row(s, x + 1, x + 4, 5, E);
    lay(s, x + 5, 5, 'bin');
    s.back[idx(s, 2, 5)].lv = 4;
    const ev = run(s, 30 * TICK_HZ);
    return { s, x, ev };
  };
  const a = run2(false);
  assert.equal(a.ev.filter((e) => e.e === 'made' && e.i === idx(a.s, a.x, 5)).length, 0, 'nothing comes out');
  assert.deepEqual([at(a.s, a.x, 5).h, at(a.s, a.x, 5).h2], [SPITE, 0], 'one hand full, waiting for the right row');
  assert.ok(at(a.s, 3, 5).out, 'and the Still is held up behind it');
  const b = run2(true);
  const out = b.ev.filter((e) => e.e === 'made' && e.i === idx(b.s, b.x, 5)).map((e) => e.c);
  assert.ok(out.length >= 5, `${out.length} made`);
  assert.ok(out.every((c) => c === supplyCode(2)), 'every one Name Brand Spite');
});

test('a BOGO Machine laid behind a Bundler that already holds a left-hand item: its copies still go in, and bundles keep coming (the review of 0.5)', () => {
  const s = blank();
  row(s, 2, 5, 5, E);
  const bd = lay(s, 6, 5, 'bundle', E);
  lay(s, 7, 5, 'conv', E); lay(s, 8, 5, 'bin');
  give(s, idx(s, 2, 5), SPITE, E, 0, 0);
  run(s, 60);
  assert.deepEqual([bd.h, bd.h2], [SPITE, 0], 'a lone Spite in the left hand');
  // The player lays a BOGO Machine on the belt behind it, then Cola comes down the line.
  assert.ok(applyCommand(s, 0, { c: 'place', k: 'bogo', x: 5, y: 5, d: E, f: 1 }).ok);
  const ev = [];
  for (let k = 0; k < 20; k++) { give(s, idx(s, 2, 5), COLA, E, 0, 0); run(s, 30, ev); }
  const made = ev.filter((e) => e.e === 'made' && e.i === idx(s, 6, 5)).map((e) => e.c);
  assert.ok(made.length >= 5, `bundles keep coming (${made.length})`);
  assert.equal(made[0], supplyCode(1, 1), 'the first: the waiting Spite with the right-hand Cola');
  assert.ok(made.slice(1).every((c) => c === supplyCode(0, 2)), 'then Cola pairs, a brand up');
});

test('BOGO Machine straight into a Bundler turns one stream of Store Brand into Name Brand', () => {
  const s = blank();
  lay(s, 3, 5, 'conv', E); lay(s, 4, 5, 'conv', E);
  lay(s, 5, 5, 'bogo', E);
  lay(s, 6, 5, 'bundle', E);
  row(s, 7, 12, 5, E);
  lay(s, 13, 5, 'bin');
  const ev = [];
  for (let t = 0; t < 30 * TICK_HZ; t++) { give(s, idx(s, 3, 5), SPITE, E, 0, 0); stepBack(s, ev); }
  const binned = ev.filter((e) => e.e === 'binned');
  assert.ok(binned.length >= 10, `${binned.length} out`);
  assert.ok(binned.every((e) => Math.abs(e.v - BACK.binPay[2]) < 1e-9), 'every one Name Brand Spite');
  const made = ev.filter((e) => e.e === 'made' && e.i === idx(s, 6, 5));
  assert.ok(made.every((e) => e.c === supplyCode(2)));
});

test('a Bundler fed two different supplies makes one item holding both', () => {
  const s = blank();
  lay(s, 3, 5, 'cannery', E); // behind the belt: the left row
  lay(s, 4, 6, 'still', N); // beside it, on its south (right) side
  const ev = [];
  lay(s, 4, 5, 'conv', E); lay(s, 5, 5, 'conv', E);
  lay(s, 6, 5, 'bundle', E);
  lay(s, 7, 5, 'conv', E); lay(s, 8, 5, 'bin');
  for (let t = 0; t < 20 * TICK_HZ; t++) {
    if (wants(s, idx(s, 3, 5), JUNK, E)) give(s, idx(s, 3, 5), JUNK, E);
    if (wants(s, idx(s, 4, 6), JUNK, N)) give(s, idx(s, 4, 6), JUNK, N);
    stepBack(s, ev);
  }
  const made = ev.filter((e) => e.e === 'made' && e.i === idx(s, 6, 5)).map((e) => e.c);
  assert.ok(made.length >= 4, `${made.length}`);
  assert.ok(made.every((c) => c === supplyCode(1, 1)), `Spite-and-Cola: ${made}`);
});

// ---- the BOGO Machine ---------------------------------------------------------------------------

test('the BOGO Machine copies one at a time, refuses junk, fills both rows ahead, and its time follows the brand', () => {
  const s = blank();
  const p = lay(s, 5, 5, 'bogo', E);
  row(s, 6, 10, 5, E);
  const i = idx(s, 5, 5);
  assert.ok(!wants(s, i, JUNK, E), 'no junk');
  assert.ok(!wants(s, i, SPITE, N), 'from behind only');
  const plat = supplyCode(1, 0, 4);
  assert.ok(give(s, i, plat, E, 0, 1), 'from either row');
  assert.ok(!wants(s, i, SPITE, E, 0, 0), 'one at a time');
  run(s, 1);
  assert.equal(p.t, bogoTicks(s, plat));
  assert.equal(bogoTicks(s, plat), Math.round(BACK.bogoSecs[4] * TICK_HZ), 'by its top brand');
  assert.equal(bogoTicks(s, SPITE), Math.round(BACK.bogoSecs[1] * TICK_HZ));
  run(s, p.t);
  assert.deepEqual([codesOn(at(s, 6, 5).it), codesOn(at(s, 6, 5).it2)], [[plat], [plat]], 'one on each row');
  assert.deepEqual([p.cp, p.cp2, p.h], [0, 0, 0]);
  // A copy can be copied again: no limit.
  const copy = at(s, 6, 5).it[0];
  assert.ok(give(s, i, copy, E, 0, 0));
  // Its right row ahead full: the right copy waits, the left goes, and nothing new is taken.
  for (let x = 6; x <= 10; x++) { at(s, x, 5).it2 = [9, END, 9, END - GAP, 9, END - 2 * GAP]; at(s, x, 5).it = []; }
  run(s, 1 + bogoTicks(s, copy));
  assert.deepEqual([p.cp, p.cp2], [0, copy], 'the left one went, the right one waits for its row');
  assert.ok(!wants(s, i, SPITE, E), 'not until both have gone');
  // Into anything else: the left copy first, as an item of the left row, then the right.
  const t = blank();
  const g = lay(t, 5, 5, 'bogo', E);
  const sp = lay(t, 6, 5, 'split', E);
  lay(t, 7, 5, 'conv', E);
  g.h = COLA;
  run(t, 1 + bogoTicks(t, COLA));
  assert.deepEqual([sp.h, sp.hr, g.cp, g.cp2], [COLA, 0, 0, COLA], 'the left copy into the Splitter\'s hand');
  run(t, 2);
  assert.ok(g.cp2 === 0 || sp.hr === 1, 'then the right, as an item of the right row');
});

// ---- the checksum and the network ---------------------------------------------------------------

test('the checksum sees every new field: hands, bundle, copies, side, an Intern\'s turn, a hatch\'s row turn', () => {
  const s = blank();
  const b = lay(s, 5, 5, 'bundle', E), g = lay(s, 7, 5, 'bogo', E), v = lay(s, 9, 5, 'shove', E), n = lay(s, 11, 5, 'intern', E);
  const belt = lay(s, 13, 5, 'conv', E);
  let c = checksum(s);
  const changed = (what) => { const x = checksum(s); assert.notEqual(x, c, what); c = x; };
  b.h = SPITE; changed('Bundler left hand');
  b.h2 = COLA; changed('Bundler right hand');
  b.m = supplyCode(1, 1); changed('Bundler bundle');
  b.t = 4; changed('Bundler time');
  b.out = supplyCode(1, 1); changed('Bundler out');
  g.h = SPITE; changed('BOGO item');
  g.t = 2; changed('BOGO time');
  g.cp = SPITE; changed('BOGO left copy');
  g.cp2 = SPITE; changed('BOGO right copy');
  v.sd = 1; changed('Side Shover side');
  v.h2 = COLA; changed('Side Shover right hand');
  n.hu = 2; changed('Intern turn');
  belt.r = 1; changed('a belt\'s row turn');
});

test('host and client stay alike through a run with every new command and part', () => {
  const host = new HostSession({ name: 'Dave', seed: 4, map: { design: 'warehouse', size: 'xs' } });
  const s = host.state;
  if (s.phase === 'cards') { s.phase = 'build'; delete s.dealT; }
  s.players[0].cash = 1e5;
  assert.equal(at(s, 8, 4).k, 'drop', 'the drop in the shelf at 8,4');
  const [a, bconn] = memoryPair();
  host.accept(a);
  const client = new ClientSession(bconn, 'Steve');
  const TICK_MS = 1000 / TICK_HZ;
  let now = 0;
  const tick = () => { now += TICK_MS; host.update(now); client.update(now); };
  for (let k = 0; k < 10; k++) tick();
  const cmds = [
    { c: 'place', k: 'sprinkler', x: 15, y: 4 }, { c: 'place', k: 'forklift', x: 17, y: 4 }, { c: 'place', k: 'samples', x: 16, y: 6 },
    { c: 'place', k: 'still', x: 9, y: 4, d: E, f: 1 }, { c: 'place', k: 'conv', x: 10, y: 4, d: E, f: 1 },
    { c: 'place', k: 'bogo', x: 11, y: 4, d: E, f: 1 }, { c: 'place', k: 'bundle', x: 12, y: 4, d: E, f: 1 },
    { c: 'place', k: 'shove', x: 13, y: 4, d: E, f: 1, sd: 1 },
    { c: 'line', f: 1, x: 14, y: 4, x2: 17, y2: 4, a: 0 }, { c: 'place', k: 'bin', x: 18, y: 4, f: 1 },
    { c: 'place', k: 'intern', x: 16, y: 5, d: S, f: 1 },
    { c: 'wire', x: 17, y: 4, d: S },
  ];
  for (const cmd of cmds) { host.send(cmd); tick(); }
  for (let k = 0; k < 30 * TICK_HZ; k++) {
    if (k % 150 === 0) client.send({ c: 'side', f: 1, x: 13, y: 4 });
    if (k === 400) client.send({ c: 'rotate', x: 16, y: 5, f: 1 });
    if (k === 500) client.send({ c: 'rotate', x: 16, y: 5, f: 1 });
    tick();
  }
  // (Let the client catch up with everything the host has sent.)
  host._advance();
  for (let k = 0; k < 4000 && client._n < host._n; k++) client.update(now += TICK_MS);
  const placed = ['still', 'bogo', 'bundle', 'shove', 'intern', 'bin'].every((k) => host.state.back.some((p) => p && p.k === k));
  assert.ok(placed, 'every part was placed');
  assert.ok(host.state.grid[idx(s, 15, 4)].s, 'the sprinkler over the line got stock');
  assert.equal(checksum(client.state), checksum(host.state));
  assert.equal(JSON.stringify(client.state.back), JSON.stringify(host.state.back));
  assert.equal(JSON.stringify(client.state.grid), JSON.stringify(host.state.grid));
});

test('the result does not depend on the order the tiles were placed in or on which way the layout faces, with every new part and a hatch (0.5)', () => {
  const build = (reverse, turn) => {
    const s = blank();
    const X = (x) => (turn ? s.w - 1 - x : x), Y = (y) => (turn ? s.h - 1 - y : y), D = (d) => (turn ? (d + 2) & 3 : d);
    const parts = [];
    for (let x = 2; x <= 4; x++) parts.push(['conv', x, 5, E]);
    parts.push(['bogo', 5, 5, E], ['bundle', 6, 5, E], ['conv', 7, 5, E], ['shove', 8, 5, E]);
    for (let x = 9; x <= 14; x++) parts.push(['conv', x, 5, E]);
    for (let y = 2; y <= 4; y++) parts.push(['conv', 10, y, S]); // a side feed of Cola
    parts.push(['bin', 15, 5, 0], ['intern', 12, 6, S], ['bin', 12, 8, 0]);
    if (reverse) parts.reverse();
    for (const [k, x, y, d] of parts) lay(s, X(x), Y(y), k, D(d));
    // Security over the line at 9,5, and one beside the Intern at 13,6 (straight into the grid: the
    // bare map has no tills to check a route to).
    for (const [x, y] of [[9, 5], [13, 6]]) s.grid[idx(s, X(x), Y(y))] = { k: 'sprinkler', o: 0, cd: 0 };
    s.gridVer++;
    const ev = [];
    for (let t = 0; t < 30 * TICK_HZ; t++) {
      give(s, idx(s, X(2), Y(5)), SPITE, D(E), 0, 0);
      give(s, idx(s, X(10), Y(2)), COLA, D(S), 0, 1);
      if (t === 200) v(s, X, Y);
      stepBack(s, ev);
    }
    const out = [];
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) { const p = s.back[idx(s, X(x), Y(y))]; out.push(p ? JSON.stringify({ ...p, d: 0 }) : ''); }
    const stock = [[9, 5], [13, 6]].map(([x, y]) => JSON.stringify(s.grid[idx(s, X(x), Y(y))].s));
    const tally = (e) => `${e.e}:${e.c ?? e.v}`;
    return { out: out.join('|'), stock, ev: ev.map(tally).sort().join(',') };
  };
  // The Side Shover flipped part way through, by the command.
  const v = (s, X, Y) => assert.ok(applyCommand(s, 0, { c: 'side', f: 1, x: X(8), y: Y(5) }).ok);
  const a = build(false, false), b = build(true, false), c = build(false, true), d = build(true, true);
  assert.ok(a.ev.includes('made') && a.ev.includes('stocked') && a.ev.includes('binned'), 'everything at work');
  assert.deepEqual(b, a, 'placed in the other order');
  assert.deepEqual(c, a, 'turned half round');
  assert.deepEqual(d, a);
});

// ---- the stuck-item fuzz -------------------------------------------------------------------------

/**
 * Everything that could move right now but has not, as keys naming the item and where it is: a
 * belt row's front item waiting at its end that the tile ahead wants; a hand, slot or copy that what
 * it hands to wants; a hatch building with room for an item on the belt under it. An item that
 * stays in such a key for many ticks is stuck.
 */
function movable(s) {
  const out = [];
  const W2 = s.w, H2 = s.h;
  const nb = (i, d) => { const x = (i % W2) + DX[d], y = ((i / W2) | 0) + DY[d]; return x < 0 || y < 0 || x >= W2 || y >= H2 ? -1 : y * W2 + x; };
  for (let i = 0; i < s.back.length; i++) {
    const p = s.back[i];
    if (!p) continue;
    if (p.k === 'conv') {
      const to = nb(i, p.d), q = to >= 0 ? s.back[to] : 0;
      // (Only an end the item does not join as if from behind: a join moves on its own.)
      if (to >= 0 && !(q && (q.k === 'conv' || q.k === 'over'))) {
        for (const [row, it] of [[0, p.it], [1, p.it2]]) if (it.length && it[1] >= END && wants(s, to, it[0], p.d, 0, row)) out.push(`b${i}:${row}:${it[0]}:${it[1]}`);
      }
    }
    const front = BUILD[p.k].rot ? nb(i, p.d) : -1;
    if (p.k === 'split' && p.h) for (const d of [p.d, (p.d + 1) & 3, (p.d + 3) & 3]) { const t = nb(i, d); if (t >= 0 && wants(s, t, p.h, d, 0, -1 - (p.hr | 0))) out.push(`s${i}:${p.h}`); }
    if ((p.k === 'swap' || p.k === 'shuffle' || p.k === 'shove') && front >= 0) {
      for (const k of [0, 1]) {
        const h = k ? p.h2 : p.h, r = p.k === 'swap' ? 1 - k : p.k === 'shove' ? p.sd | 0 : k;
        if (h && wants(s, front, h, p.d, 0, -1 - r)) out.push(`h${i}:${k}:${h}`);
      }
    }
    if ((BUILD[p.k].supply || p.k === 'bundle') && p.out && front >= 0 && wants(s, front, p.out, p.d, 0, -3)) out.push(`o${i}:${p.out}`);
    if (p.k === 'bogo' && front >= 0) {
      if (p.cp && wants(s, front, p.cp, p.d, 0, -1)) out.push(`c${i}:${p.cp}`);
      if (p.cp2 && wants(s, front, p.cp2, p.d, 0, -2)) out.push(`c2${i}:${p.cp2}`);
    }
    if (p.k === 'intern' && p.h && p.t <= 0) {
      const up = internReach(s, i).some((ai) => takesSupply(s.grid[ai], p.h, s));
      if (up || (front >= 0 && wants(s, front, p.h, p.d, 0, -1 - (p.hr | 0)))) out.push(`n${i}:${p.h}`);
    }
    if ((p.k === 'conv' || p.k === 'over') && hatchOver(s, i) >= 0) {
      const b = s.grid[hatchOver(s, i)];
      for (const it of p.k === 'conv' ? [p.it, p.it2] : [p.b, p.b2]) for (let k = 0; k < it.length; k += 2) if (takesSupply(b, it[k], s)) out.push(`u${i}:${it[k]}:${it[k + 1]}`);
    }
  }
  return out;
}

const FUZZ_KINDS = ['conv', 'conv', 'conv', 'conv', 'conv', 'conv', 'split', 'over', 'intern', 'intern', 'bin', 'still', 'cannery', 'spooler', 'bender', 'bundle', 'bogo', 'bogo', 'shove', 'swap', 'shuffle'];
const FUZZ_SHOP = ['sprinkler', 'sprinkler', 'forklift', 'samples', 'crate', 'wetfloor'];
const FUZZ_SUPPLIES = [SPITE, COLA, CORD, WIRE, supplyCode(1, 1), supplyCode(2, 0, 1), supplyCode(0, 3), supplyCode(1, 1, 1, 1), supplyCode(4, 4, 4, 4)];

/**
 * A random world for the fuzz tests on the bare map: about half of the inner 18 x 10 tiles of The
 * Back filled with `kinds`, a few Returns Drops (with `drops`), and 1 x 1 buildings and wrecks on the
 * shop floor above, put straight into the grid (the bare map has no tills for a place command's
 * route check), security with a random wire direction now and then.
 */
function fuzzWorld(seed, kinds = FUZZ_KINDS, drops = true) {
  const s = blank();
  s.rng = seed * 7919;
  const r = (n) => Math.floor(rand(s) * n);
  for (let n = 0; n < 110; n++) {
    const x = 1 + r(18), y = 1 + r(10);
    if (!s.back[idx(s, x, y)]) lay(s, x, y, kinds[r(kinds.length)], r(4));
  }
  if (drops) for (let n = 0; n < 3; n++) { const x = 1 + r(18), y = 1 + r(10); if (!s.back[idx(s, x, y)]) lay(s, x, y, 'drop'); }
  for (let n = 0; n < 24; n++) {
    const x = 1 + r(18), y = 1 + r(10), i = idx(s, x, y);
    if (s.grid[i]) continue;
    const k = FUZZ_SHOP[r(FUZZ_SHOP.length)];
    if (n % 6 === 5) { s.rubble.push({ i, k, d: 0, o: 0 }); continue; } // a wreck: takes nothing
    s.grid[i] = { k, o: 0, cd: 0 };
    if (BUILD[k].hatch && r(2)) s.grid[i].wd = r(4);
  }
  s.gridVer++;
  return { s, r };
}
/** The fuzz's inputs for one tick: supplies onto random belts, and security using its stock now and then. */
function fuzzInputs(s, r, t, supplies = true) {
  if (supplies && t % 3 === 0) {
    const x = 1 + r(18), y = 1 + r(10), p = at(s, x, y);
    if (p && p.k === 'conv') give(s, idx(s, x, y), FUZZ_SUPPLIES[r(FUZZ_SUPPLIES.length)], p.d, 0, r(2));
  }
  if (t % 20 === 0) for (const b of s.grid) if (b && b.s) for (const tr of SUPPLY_TRACKS) if (b.s && b.s[tr]) b.s[tr][1] = Math.max(1, b.s[tr][1] - 15);
  if (t % 97 === 50) { const q = s.back.findIndex((v) => v && v.k === 'shove'); if (q >= 0) applyCommand(s, 0, { c: 'side', f: 1, x: q % s.w, y: (q / s.w) | 0 }); }
}

test('the stuck-item fuzz: random layouts with every part, under random security and wrecks, edited while running: nothing waits while it has room or a taker', () => {
  let moved = 0, worst = 0, ups = 0;
  for (let seed = 1; seed <= 32; seed++) {
    const { s, r } = fuzzWorld(seed);
    const since = new Map();
    for (let t = 0; t < 600; t++) {
      fuzzInputs(s, r, t);
      // Edits while running: a part replaced or turned, a building sold, bought or wrecked.
      if (t % 50 === 25) {
        const x = 1 + r(18), y = 1 + r(10), i = idx(s, x, y), p = s.back[i];
        const what = r(4);
        if (what === 0 && p && p.k !== 'drop') { s.back[i] = 0; lay(s, x, y, FUZZ_KINDS[r(FUZZ_KINDS.length)], r(4)); } else if (what === 1 && p && BUILD[p.k].rot) { p.d = (p.d + 1) & 3; s.backVer++; } else if (what === 2 && s.grid[i]) { s.rubble.push({ i, k: s.grid[i].k, d: 0, o: 0 }); s.grid[i] = 0; s.gridVer++; } else if (!s.grid[i]) { s.grid[i] = { k: FUZZ_SHOP[r(FUZZ_SHOP.length)], o: 0, cd: 0 }; s.gridVer++; }
        since.clear();
      }
      const ev = [], was = checksum(s);
      stepBack(s, ev);
      if (checksum(s) !== was) moved++;
      ups += ev.filter((e) => e.e === 'stocked').length;
      for (const e of ev) if (e.e === 'stocked') assert.ok(hatchOver(s, e.i) === e.i, `seed ${seed}: stocked a standing hatch building, never rubble`);
      const now = new Set(movable(s));
      for (const k of [...since.keys()]) if (!now.has(k)) since.delete(k);
      for (const k of now) {
        const n = (since.get(k) || 0) + 1;
        since.set(k, n);
        if (n > worst) worst = n;
        assert.ok(n <= 12, `seed ${seed}, tick ${t}: ${k} has waited ${n} ticks with room or a taker`);
      }
    }
  }
  assert.ok(moved > 9000, `things moved (${moved} ticks)`);
  assert.ok(ups > 50, `security was stocked (${ups} items)`);
});

/**
 * The items in The Back for the conservation check: every item on a lane, in a hand, a slot or a
 * copy, a bundle being made counting as the two items it was made of.
 */
function itemCount(s) {
  let n = 0;
  for (const p of s.back) {
    if (!p) continue;
    for (const it of [p.it, p.it2, p.a, p.a2, p.b, p.b2]) if (Array.isArray(it)) n += it.length / 2;
    for (const fld of ['h', 'h2', 'out', 'cp', 'cp2']) if (p[fld]) n++;
    if (p.m) n += 2;
  }
  return n;
}

test('the fuzz keeps count: every tick, items appear and go only as the made, stocked and binned events say', () => {
  // (No machines or drops: their junk comes and goes with no event. Supplies only, so a bin always
  // says what it took.)
  const kinds = FUZZ_KINDS.filter((k) => !BUILD[k].supply);
  let checked = 0, events = 0;
  for (let seed = 101; seed <= 130; seed++) {
    const { s, r } = fuzzWorld(seed, kinds, false);
    for (let t = 0; t < 600; t++) {
      fuzzInputs(s, r, t, t < 400);
      if (t < 400) fuzzInputs(s, r, 3, true); // (more supplies: one every tick)
      const before = itemCount(s), ev = [];
      stepBack(s, ev);
      let delta = 0;
      for (const e of ev) {
        if (e.e === 'stocked' || e.e === 'binned') delta--;
        else if (e.e === 'made') delta += s.back[e.i].k === 'bogo' ? 1 : -1; // one item into two; two into one
      }
      events += ev.length;
      assert.equal(itemCount(s), before + delta, `seed ${seed}, tick ${t}: ${ev.map((e) => e.e).join(' ')}`);
      checked++;
    }
  }
  assert.ok(events > 200, `${events} events`);
});

// ---- Turning a placed belt (0.5.02, the owner: "a player should be able to click [a belt] and rotate it
// just like other buildings") -------------------------------------------------------------------------

/** Turns the part on (x, y) in The Back a quarter turn with the rotate command, as the sheet's Rotate does. */
const turnB = (s, x, y) => applyCommand(s, 0, { c: 'rotate', f: 1, x, y });

test('the rotate command turns a placed belt a quarter turn clockwise, and its items stay on it, each on its own row', () => {
  const s = blank();
  const p = lay(s, 5, 5, 'conv', E);
  p.it = [SPITE, 200, COLA, 100]; p.it2 = [CORD, 150];
  const v = s.backVer;
  for (const d of [S, W, N, E]) {
    assert.deepEqual(turnB(s, 5, 5), { ok: true });
    assert.equal(p.d, d, 'clockwise: east, south, west, north');
    assert.deepEqual(p.it, [SPITE, 200, COLA, 100], 'the left row keeps its items, where they were');
    assert.deepEqual(p.it2, [CORD, 150], 'and the right row its');
  }
  assert.equal(s.backVer, v + 4, 'each turn moves the layout on (the lane order is worked out again)');
  // What has no facing, or is not there, does not turn: an Overpass, a Clearance Bin, a Returns Drop, nothing.
  lay(s, 7, 5, 'over'); lay(s, 8, 5, 'bin'); lay(s, 9, 5, 'drop');
  for (const x of [7, 8, 9, 10]) assert.deepEqual(turnB(s, x, 5), { ok: false, why: 'empty' }, `x ${x}`);
  assert.equal(turnB(s, 99, 5).why, 'bounds');
  // Everything else in The Back with a facing turns the same way.
  let x = 1;
  for (const k of Object.keys(BUILD).filter((k) => BUILD[k].back && BUILD[k].rot)) {
    const q = lay(s, x, 9, k, E);
    assert.ok(turnB(s, x, 9).ok, k);
    assert.equal(q.d, S, k);
    x++;
  }
  // Like any turn: not while paused, not for Head Office.
  s.pause = { by: 0 };
  assert.equal(turnB(s, 5, 5).why, 'paused');
  delete s.pause;
  s.players[0].side = 'office';
  assert.equal(turnB(s, 5, 5).why, 'office');
});

test('a belt turned under its items carries them on the new way, each on its row', () => {
  const s = blank();
  // A line east along row 5 into a bin; its middle tile is turned south, onto a belt down into a second bin.
  row(s, 3, 7, 5, E); lay(s, 8, 5, 'bin');
  lay(s, 5, 6, 'conv', S); lay(s, 5, 7, 'bin');
  const mid = at(s, 5, 5);
  mid.it = [SPITE, 230]; mid.it2 = [COLA, 230];
  const ev = [];
  assert.ok(turnB(s, 5, 5).ok);
  run(s, 30, ev);
  const binned = ev.filter((e) => e.e === 'binned');
  assert.deepEqual(binned.map((e) => e.i).sort(), [idx(s, 5, 7), idx(s, 5, 7)], 'both went down into the second bin');
  // Turned south the left row is on the east side: it stays the left row all the way.
  mid.it = [SPITE, 0];
  run(s, 5);
  assert.equal(at(s, 5, 6).it.length + mid.it.length, 2, 'the Spite rides the left row on');
  assert.equal(at(s, 5, 6).it2.length + mid.it2.length, 0, 'and never the right');
});

test('the fuzz keeps count while belts are turned at random by the rotate command: nothing lost, made up or stuck', () => {
  // (As the fuzz above: no machines or drops, so every item that comes or goes has an event.)
  const kinds = FUZZ_KINDS.filter((k) => !BUILD[k].supply);
  let turns = 0, events = 0;
  for (let seed = 301; seed <= 330; seed++) {
    const { s, r } = fuzzWorld(seed, kinds, false);
    const since = new Map();
    for (let t = 0; t < 600; t++) {
      fuzzInputs(s, r, t, t < 400);
      if (t < 400) fuzzInputs(s, r, 3, true);
      // Every few ticks a random belt (or any part with a facing) is turned once or more, as a player
      // pressing Rotate on its sheet would; most of the time one carrying items.
      if (t % 4 === 1) {
        const x = 1 + r(18), y = 1 + r(10), p = at(s, x, y);
        if (p && BUILD[p.k].rot) {
          const before = itemCount(s);
          for (let n = 1 + r(3); n > 0; n--) { assert.ok(turnB(s, x, y).ok); turns++; }
          assert.equal(itemCount(s), before, `seed ${seed}, tick ${t}: a turn changes no count`);
        }
      }
      const before = itemCount(s), ev = [];
      stepBack(s, ev);
      let delta = 0;
      for (const e of ev) {
        if (e.e === 'stocked' || e.e === 'binned') delta--;
        else if (e.e === 'made') delta += s.back[e.i].k === 'bogo' ? 1 : -1;
      }
      events += ev.length;
      assert.equal(itemCount(s), before + delta, `seed ${seed}, tick ${t}: ${ev.map((e) => e.e).join(' ')}`);
      // Nothing a turn left behind waits while it has room or a taker (a belt turned to face nothing
      // keeps its items, rightly: that is not counted, as movable() only lists what could move).
      const now = new Set(movable(s));
      for (const k of [...since.keys()]) if (!now.has(k)) since.delete(k);
      for (const k of now) {
        const n = (since.get(k) || 0) + 1;
        since.set(k, n);
        assert.ok(n <= 12, `seed ${seed}, tick ${t}: ${k} has waited ${n} ticks with room or a taker after a turn`);
      }
      // Every belt row stays in order with its gap (two closer only across a ring's break, by a step at most).
      for (const p of s.back) {
        if (!p || p.k !== 'conv') continue;
        for (const it of [p.it, p.it2]) for (let k = 3; k < it.length; k += 2) assert.ok(it[k - 2] - it[k] >= GAP - BACK.step, `seed ${seed}, tick ${t}: a row out of order`);
      }
    }
  }
  assert.ok(turns > 1000, `${turns} turns`);
  assert.ok(events > 200, `${events} events`);
});

test('turning belts is the same on every copy: a host and a joined player turning belts mid-run agree', () => {
  for (let seed = 401; seed <= 410; seed++) {
    const { s, r } = fuzzWorld(seed);
    for (let t = 0; t < 120; t++) { fuzzInputs(s, r, t); stepBack(s, []); }
    const c = JSON.parse(JSON.stringify(s));
    const rc = (n) => Math.floor(rand(c) * n);
    for (let t = 120; t < 420; t++) {
      fuzzInputs(s, r, t); fuzzInputs(c, rc, t);
      if (t % 7 === 0) {
        const x = 1 + r(18), y = 1 + r(10);
        rc(18); rc(10);
        turnB(s, x, y); turnB(c, x, y);
      }
      stepBack(s, []); stepBack(c, []);
      assert.equal(checksum(c), checksum(s), `seed ${seed}: drifts at ${t}`);
    }
    assert.equal(JSON.stringify(c.back), JSON.stringify(s.back));
  }
});

test('the fuzz copied through JSON at a random tick, with every new part in it, carries on identically', () => {
  for (let seed = 201; seed <= 225; seed++) {
    const { s, r } = fuzzWorld(seed);
    const cut = 50 + r(300);
    for (let t = 0; t < cut; t++) { fuzzInputs(s, r, t); stepBack(s, []); }
    const c = JSON.parse(JSON.stringify(s));
    const rc = (n) => Math.floor(rand(c) * n);
    for (let t = cut; t < cut + 400; t++) {
      fuzzInputs(s, r, t); stepBack(s, []);
      fuzzInputs(c, rc, t); stepBack(c, []);
      assert.equal(checksum(c), checksum(s), `seed ${seed}: copied at ${cut}, drifts at ${t}`);
    }
    assert.equal(JSON.stringify(c.back), JSON.stringify(s.back));
    assert.equal(JSON.stringify(c.grid), JSON.stringify(s.grid));
  }
});

test('an Unpaid Intern does not hand up to rubble, nor pick up for it', () => {
  const s = blank();
  lay(s, 5, 5, 'conv', S);
  const p = lay(s, 6, 5, 'intern', E); // nothing in front of him
  s.rubble.push({ i: idx(s, 7, 5), k: 'sprinkler', d: 0, o: 0 }, { i: idx(s, 6, 5), k: 'forklift', d: 0, o: 0 });
  at(s, 5, 5).it = [SPITE, END];
  assert.deepEqual(internReach(s, idx(s, 6, 5)), []);
  run(s, 30);
  assert.equal(p.h, 0, 'nothing picked up');
  assert.deepEqual(codesOn(at(s, 5, 5).it), [SPITE]);
  // Holding something already: it stays in his hand.
  p.h = SPITE; p.t = 0;
  const ev = run(s, 30);
  assert.equal(p.h, SPITE);
  assert.ok(!ev.some((e) => e.e === 'stocked'));
  assert.ok(!isSupplied(s, idx(s, 7, 5)));
});

// ---- speed --------------------------------------------------------------------------------------

test('speed: the largest store, its belts full, with hundreds of security buildings over them', () => {
  const s = createGame({ map: { design: 'warehouse', size: 'titan' } });
  let t = '';
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) t += x === 0 || y === 0 || x === s.w - 1 || y === s.h - 1 ? '#' : '.';
  s.tiles = t;
  s.back.fill(0);
  s.grid.fill(0);
  let belts = 0;
  for (let y = 1; y < s.h - 2; y += 2) {
    const east = ((y - 1) / 2) % 2 === 0;
    for (let x = 1; x < s.w - 1; x++) { lay(s, x, y, 'conv', east ? E : W); belts++; }
    lay(s, east ? s.w - 2 : 1, y, 'conv', S);
    lay(s, east ? s.w - 2 : 1, y + 1, 'conv', S);
  }
  for (const p of s.back) if (p && p.k === 'conv') { p.it = [SPITE, END, SPITE, END - GAP, SPITE, END - 2 * GAP]; p.it2 = [COLA, END, COLA, END - GAP, COLA, END - 2 * GAP]; }
  let n = 0;
  for (let y = 1; y < s.h - 2; y += 2) for (let x = 2; x < s.w - 2; x += 4) { s.grid[idx(s, x, y)] = { k: 'sprinkler', o: 0, cd: 0 }; n++; }
  s.gridVer++;
  stepBack(s);
  const runs = 300;
  const t0 = performance.now();
  for (let k = 0; k < runs; k++) stepBack(s);
  const ms = (performance.now() - t0) / runs;
  console.log(`  The Back: ${belts} belt tiles, ${n} buildings over them: ${ms.toFixed(3)} ms a tick`);
  assert.ok(belts > 3000 && n > 400);
  assert.ok(ms < 5, `${ms} ms a tick`);
});
