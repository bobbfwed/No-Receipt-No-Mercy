// Tests for The Back's supplies (0.4, stage 3): the machines, stock on the security buildings (since
// 0.5 taken through hatches straight off a belt under them; Dumbwaiters until then), the levels stock
// gives, stock being used up, and the dropUp command. The Bundler and the BOGO Machine, which replaced
// the Rebrander in 0.5, are in test/hatch.test.js. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, addPlayer, applyCommand, step, queueTrainingWave, canPlace, canPlaceBack,
  BACK, BUILD, TUNE, TICK_HZ, JUNK, itemCode, singleSupply, hatchOver, dropTicks, newPart, wants, give, stepBack, beltShape,
  statsOf, levelIn, stockLevel, spentOn, rebuildDeal,
  usesPer, unitsIn, usesIn, takesSupply, addStock, useStock, useWork, dropUpCost,
} from '../src/sim/index.js';
import { checksum } from '../src/net/session.js';

const E = 0, S = 1, W = 2, N = 3;
// (0.5: by the track of the supply it makes; by its type number until then. Duct Tape and its Tape
// Winder went in 0.4.01.)
const MACHINES = { still: 'dmg', cannery: 'spd', spooler: 'rng', bender: 'wire' };
const ticks = (secs) => Math.max(1, Math.round(secs * TICK_HZ));

/**
 * The original 30 x 16 training map (entrance on the left at rows 7-8, tills on the right, pillars
 * at 8,4 20,4 8,11 20,11), with Dave and plenty of cash. Training: the build phase never runs out,
 * and The Back runs in it.
 */
function stage(seed = 3) {
  const s = createGame({ seed, training: true });
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  return s;
}
const idx = (s, x, y) => y * s.w + x;
const at = (s, x, y) => s.back[idx(s, x, y)];
const bld = (s, x, y) => s.grid[idx(s, x, y)];
/** Puts a part straight into The Back (no command, no price), as a test needs it. */
function lay(s, x, y, k, d = 0) {
  const p = k === 'drop' ? { k: 'drop', t: dropTicks(0), lv: 0, r: 3 } : newPart(k, 0, d);
  s.back[idx(s, x, y)] = p;
  s.backVer++;
  return p;
}
function row(s, x0, x1, y, d) { for (let x = x0; x <= x1; x++) lay(s, x, y, 'conv', d); }
const place = (s, k, x, y, d = 0) => applyCommand(s, 0, { c: 'place', k, x, y, d });
function placeOk(s, k, x, y, d = 0) { const r = place(s, k, x, y, d); assert.ok(r.ok, `${k} at ${x},${y}: ${r.why}`); return bld(s, x, y); }
function run(s, n, ev = []) { for (let t = 0; t < n; t++) stepBack(s, ev); return ev; }
/** The codes on a belt lane, front first. */
const codesOn = (it) => it.filter((_, k) => k % 2 === 0);
/**
 * Item `code` delivered to the building on tile i as a hatch delivers it (0.5): if it can use it
 * (takesSupply), stocked (addStock). @returns {boolean} whether it took it
 */
function up(s, i, code) {
  const b = s.grid[i];
  if (!takesSupply(b, code, s)) return false;
  addStock(b, code, s);
  return true;
}
/** Temporarily changes tuning numbers for one test. */
function tune(t, changes, obj = TUNE) {
  const old = {};
  for (const k of Object.keys(changes)) { old[k] = obj[k]; obj[k] = changes[k]; }
  t.after(() => Object.assign(obj, old));
}
/** Sends a training wave and plays it to its end (or a time limit), collecting events. */
function wave(s, groups, seconds = 120, each = null) {
  queueTrainingWave(s, groups);
  assert.ok(applyCommand(s, 0, { c: 'start' }).ok);
  const all = [];
  for (let n = 0; n < seconds * TICK_HZ; n++) {
    const ev = step(s);
    // (Shoppers who never give up, so they stay in reach as long as the route keeps them.)
    for (const sh of s.shoppers) if (sh.mhp < 1e9) sh.hp = sh.mhp = 1e9;
    for (const e of ev) all.push(e);
    if (each) each(ev);
    if (ev.some((e) => e.e === 'waveEnd')) break;
  }
  return all;
}
/** Rows 6 and 8 lined with kind k from x0 to x1: a corridor along row 7 everyone must walk. */
function corridor(s, k = 'crate', x0 = 2, x1 = 27, skip = []) {
  for (let x = x0; x <= x1; x++) for (const y of [6, 8]) if (!skip.some(([a, b]) => a === x && b === y)) placeOk(s, k, x, y);
}

test('the numbers are the work package\'s', () => {
  assert.equal(BACK.makeSecs, 2);
  // (0.5) The Bundler and the BOGO Machine, by brand; the Rebrander's times are gone with it.
  assert.deepEqual(BACK.bundleSecs, [0, 2, 4, 8, 16]);
  // (0.5.01: Premium and Platinum copies slowed from 8 and 16 seconds, the owner's request.)
  assert.deepEqual(BACK.bogoSecs, [0, 2, 4, 16, 48]);
  assert.equal(BACK.rebrandSecs, undefined);
  assert.equal(BACK.stockUnits, 6);
  assert.deepEqual(BACK.tierLevel, [0, 2, 4, 6, 8]);
  assert.equal(BACK.tapeHits, undefined, 'Duct Tape went in 0.4.01');
  assert.equal(BUILD.winder, undefined);
  assert.deepEqual(BACK.wireTurns, [0, 3, 6, 10, 15]);
  assert.deepEqual([BACK.dropUpCost, BACK.dropUpGrow, BACK.dropUpMax, BACK.dropMul], [150, 1.6, 5, 0.85]);
  for (const k of Object.keys(MACHINES)) assert.deepEqual([BUILD[k].cost, BUILD[k].back, BUILD[k].supply], [40, true, MACHINES[k]], k);
  assert.deepEqual([BUILD.bundle.cost, BUILD.bogo.cost, BUILD.shove.cost], [40, 70, 10], 'Bundler, BOGO Machine, Side Shover (the Bundler $15 and the BOGO Machine $40 until 0.5\'s balance, $80 in 0.5.00)');
  for (const k of ['rebrand', 'lift', 'sidesplit']) assert.equal(BUILD[k], undefined, `${k} went in 0.5`);
  // (The Wet Floor Sign lost its Dumbwaiter in 0.4.01: it is upgraded with cash. Since 0.5 the
  // others have hatches, `hatch`, instead of Dumbwaiters.)
  const shots = { sprinkler: 20, forklift: 6, railgun: 2, samples: 8, salesman: 8 };
  for (const k of Object.keys(BUILD)) assert.equal(!!BUILD[k].hatch, k in shots, `${k} has hatches`);
  for (const k of Object.keys(BUILD)) assert.equal(BUILD[k].lift, undefined, k);
  for (const [k, n] of Object.entries(shots)) assert.equal(BUILD[k].shots, n, k);
});
test('each machine turns junk into its own supply, one every makeSecs, and waits while its front is blocked', () => {
  for (const [k, type] of Object.entries(MACHINES)) {
    const s = stage();
    const m = lay(s, 5, 5, k, E);
    row(s, 6, 15, 5, E);
    const mi = idx(s, 5, 5);
    // Junk from behind and both sides, never from the front; nothing but junk.
    assert.ok(wants(s, mi, JUNK, E) && wants(s, mi, JUNK, S) && wants(s, mi, JUNK, N), k);
    assert.ok(!wants(s, mi, JUNK, W), `${k}: not from its front`);
    assert.ok(!wants(s, mi, itemCode(1, 1), E), `${k}: not a supply`);
    const feed = (n) => { for (let t = 0; t < n; t++) { if (wants(s, mi, JUNK, E)) give(s, mi, JUNK, E); stepBack(s); } };
    const made = () => { let n = 0; for (let x = 6; x <= 15; x++) n += at(s, x, 5).it.length / 2; return n; };
    const T = ticks(BACK.makeSecs);
    feed(1 + 5 * T - 1);
    assert.equal(made(), 4, `${k}: four in five makeSecs less a tick`);
    feed(1);
    assert.equal(made(), 5, `${k}: the fifth exactly on time`);
    for (let x = 6; x <= 15; x++) for (const c of codesOn(at(s, x, 5).it)) assert.equal(c, singleSupply(type, 1), k);
    assert.ok(m.n <= 2, `${k} holds at most two waiting`);
  }
  // Blocked: nothing in front. It makes one, holds it, and starts nothing more.
  const s = stage();
  const m = lay(s, 5, 5, 'cannery', E);
  const mi = idx(s, 5, 5);
  for (let t = 0; t < 10 * ticks(BACK.makeSecs); t++) { if (wants(s, mi, JUNK, E)) give(s, mi, JUNK, E); stepBack(s); }
  assert.deepEqual([m.out, m.t, m.n], [itemCode(2, 1), 0, 2], 'one made and waiting, two junk waiting, nothing started');
  assert.ok(!wants(s, mi, JUNK, N), 'full');
  // Clear the way: it goes out at once, and the next is started the same tick.
  lay(s, 6, 5, 'bin');
  stepBack(s);
  assert.deepEqual([m.out, m.t, m.n], [0, ticks(BACK.makeSecs), 1]);
});

test('a machine\'s front makes a belt a corner, like any feeder', () => {
  const s = stage();
  lay(s, 5, 5, 'still', S);
  lay(s, 5, 6, 'conv', E);
  lay(s, 6, 6, 'conv', E);
  assert.equal(beltShape(s, idx(s, 5, 6)), -1, 'fed from its left');
  lay(s, 4, 6, 'conv', E);
  assert.equal(beltShape(s, idx(s, 5, 6)), 0, 'with a feeder behind it is a merge');
});

test('a chain from a Returns Drop through a Still, a BOGO Machine and a Bundler stocks a tower over the belt with Name Brand Bottled Spite (0.5)', () => {
  const s = stage();
  const b = placeOk(s, 'forklift', 10, 2);
  lay(s, 1, 2, 'drop', E);
  lay(s, 2, 2, 'still', E);
  lay(s, 3, 2, 'bogo', E);
  lay(s, 4, 2, 'bundle', E);
  row(s, 5, 12, 2, E);
  run(s, 60 * TICK_HZ);
  assert.deepEqual(b.s, { dmg: [2, BACK.stockUnits * BUILD.forklift.shots] }, 'six units of Name Brand, then it wants no more');
  assert.equal(unitsIn(b, 'dmg'), BACK.stockUnits);
  assert.ok(at(s, 12, 2).it.length > 0, 'what it does not want rides on past it, to the end of the line');
  assert.equal(statsOf(b, s).dmg, BUILD.forklift.dmg * BUILD.forklift.up.dmg.mul ** BACK.tierLevel[2], 'it works at level 4 damage');
});
test('a security building leaves The Back as it is: nothing comes or goes with it, and every tile of it is a hatch (0.5)', () => {
  const s = stage();
  const cases = [['sprinkler', 3, 2, 0], ['samples', 5, 2, 0], ['railgun', 10, 2, E], ['railgun', 15, 1, S], ['salesman', 22, 2, 0]];
  for (const [k, x, y, d] of cases) {
    const v = s.backVer, back = JSON.stringify(s.back);
    placeOk(s, k, x, y, d);
    const ai = idx(s, x, y);
    const under = [];
    s.grid.forEach((g, i) => { if (g && (g === s.grid[ai] || g.part === ai)) under.push(i); });
    assert.equal(under.length, k === 'railgun' ? 3 : k === 'salesman' ? 4 : 1, k);
    for (const t of under) assert.equal(hatchOver(s, t), ai, `${k} at ${x},${y}: tile ${t} is its hatch`);
    assert.equal(s.backVer, v, 'The Back did not change');
    assert.equal(JSON.stringify(s.back), back);
  }
  // Not a crate or a Wet Floor Sign (no `hatch`), nor an empty tile.
  placeOk(s, 'crate', 3, 12);
  placeOk(s, 'wetfloor', 5, 12);
  assert.deepEqual([hatchOver(s, idx(s, 3, 12)), hatchOver(s, idx(s, 5, 12)), hatchOver(s, idx(s, 7, 12))], [-1, -1, -1]);
  // Turning the laser end for end keeps its footprint, so its hatches.
  assert.ok(applyCommand(s, 0, { c: 'rotate', x: 11, y: 2 }).ok);
  for (const x of [10, 11, 12]) assert.equal(hatchOver(s, idx(s, x, 2)), idx(s, 10, 2));
  // A Dumbwaiter is no kind any more; any part goes under a building.
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'lift', x: 1, y: 1, f: 1 }).why, 'kind');
  assert.equal(canPlaceBack(s, 'conv', 3, 2, 0), null);
  assert.equal(canPlaceBack(s, 'still', 15, 3, 0, E), null);
  // Selling the buildings changes nothing in The Back either.
  for (const [k, x, y] of cases) {
    const v = s.backVer;
    assert.ok(applyCommand(s, 0, { c: 'remove', x: k === 'salesman' ? x + 1 : x, y: k === 'salesman' ? y + 1 : y }).ok, k);
    assert.equal(s.backVer, v);
  }
  assert.ok(s.back.every((p) => !p));
});
test('neither floor blocks the other: any building goes over any Back part, and any part under any building (0.5)', () => {
  const kinds = ['conv', 'split', 'over', 'intern', 'bin', 'still', 'cannery', 'spooler', 'bender', 'bundle', 'bogo', 'shove', 'swap', 'shuffle'];
  for (const k of kinds) {
    const s = stage();
    lay(s, 5, 5, k, E);
    lay(s, 6, 5, k, E);
    for (const b of ['sprinkler', 'forklift', 'samples', 'crate', 'wetfloor']) assert.equal(canPlace(s, b, 5, 5, 0), null, `${b} over ${k}`);
    assert.equal(canPlace(s, 'salesman', 4, 4, 0), null, `a salesman over ${k}`);
    assert.equal(canPlace(s, 'railgun', 5, 5, 0, E), null, `a laser over ${k}`);
    assert.ok(applyCommand(s, 0, { c: 'place', k: 'forklift', x: 5, y: 5 }).ok);
    assert.equal(at(s, 5, 5).k, k, 'the part stays');
  }
  // And the other way round: a part under each kind of building, and under rubble.
  const s = stage();
  const spots = [['sprinkler', 3, 3], ['forklift', 5, 3], ['samples', 7, 3], ['salesman', 9, 3], ['railgun', 12, 3], ['crate', 16, 3], ['wetfloor', 18, 3]];
  for (const [b, x, y] of spots) placeOk(s, b, x, y, E);
  s.rubble.push({ i: idx(s, 20, 3), k: 'sprinkler', d: 0, o: 0 });
  for (const [, x, y] of [...spots, ['', 20, 3]]) {
    for (const k of kinds) {
      assert.equal(canPlaceBack(s, k, x, y, 0, E), null, `${k} under ${x},${y}`);
    }
    assert.ok(applyCommand(s, 0, { c: 'place', k: 'still', x, y, d: E, f: 1 }).ok);
  }
});
test('stock gives a track exactly the level a tier stands for, and nothing else gives levels', () => {
  // (Not the Wet Floor Sign: it takes no stock since 0.4.01, its level is its cash upgrades.)
  for (const k of ['sprinkler', 'forklift', 'salesman', 'samples', 'railgun']) {
    for (const t of ['dmg', 'spd', 'rng']) {
      if (!BUILD[k].up[t]) continue;
      for (const tier of [1, 2, 3, 4]) {
        const stocked = { k, s: { [t]: [tier, 3] } };
        assert.equal(levelIn(stocked, t), BACK.tierLevel[tier]);
        assert.equal(stockLevel(stocked, t), BACK.tierLevel[tier]);
        // How much is left of the run does not matter, only its tier.
        assert.deepEqual(statsOf(stocked), statsOf({ k, s: { [t]: [tier, 1] } }), `${k} ${t} tier ${tier}`);
        assert.notDeepEqual(statsOf(stocked), statsOf({ k }), `${k} ${t} tier ${tier} changes something`);
      }
    }
  }
  // Levels a save from before 0.4 bought (`u`) count for nothing: bought upgrades are gone.
  assert.equal(levelIn({ k: 'sprinkler', u: { dmg: 5 }, s: { dmg: [2, 1] } }, 'dmg'), BACK.tierLevel[2]);
  assert.equal(levelIn({ k: 'sprinkler', u: { dmg: 5 } }, 'dmg'), 0);
  // Razor Wire gives no level, and nothing in stock changes the hits a building takes.
  assert.equal(levelIn({ k: 'sprinkler', s: { wire: [4, 1] } }, 'wire'), 0);
  assert.equal(statsOf({ k: 'sprinkler', s: { wire: [4, 1] } }).hits, statsOf({ k: 'sprinkler' }).hits);
  // No stock, no levels: exactly the building it always was.
  assert.deepEqual(statsOf({ k: 'forklift', s: {} }), statsOf({ k: 'forklift' }));
});

test('stock is never money: what was spent, selling back and the rebuild price ignore it', () => {
  const s = stage();
  const b = placeOk(s, 'sprinkler', 5, 5);
  const plain = { spent: spentOn(b), rebuild: rebuildDeal(b, Infinity).pay };
  for (let n = 0; n < 6; n++) addStock(b, itemCode(1, 4));
  addStock(b, itemCode(2, 4));
  assert.equal(levelIn(b, 'dmg'), 8);
  assert.equal(stockLevel(b, 'dmg'), 8);
  assert.deepEqual({ spent: spentOn(b), rebuild: rebuildDeal(b, Infinity).pay }, plain);
  assert.equal(plain.spent, BUILD.sprinkler.cost);
  assert.equal(applyCommand(s, 0, { c: 'upgrade', x: 5, y: 5, t: 'dmg' }).why, 'kind', 'nothing is bought for a sprinkler (only a Wet Floor Sign is upgraded with cash, 0.4.01)');
  const before = s.players[0].cash;
  assert.ok(applyCommand(s, 0, { c: 'remove', x: 5, y: 5 }).ok);
  assert.equal(s.players[0].cash, before + Math.floor(BUILD.sprinkler.cost * TUNE.sellBack), 'sold back for what was paid');
});

test('a building takes only the tracks it has (and wire once it has a direction), up to stockUnits units of each', () => {
  const s = stage();
  placeOk(s, 'samples', 3, 5);
  placeOk(s, 'samples', 7, 5);
  placeOk(s, 'sprinkler', 9, 5);
  const w = idx(s, 3, 5), sm = idx(s, 7, 5), sp = idx(s, 9, 5);
  // (A Wet Floor Sign takes nothing: no hatches since 0.4.01.)
  assert.ok(!takesSupply(placeOk(s, 'wetfloor', 5, 5), itemCode(1, 1), s));
  const takes = (i, type) => takesSupply(s.grid[i], itemCode(type, 1), s);
  assert.deepEqual([1, 2, 3, 5].map((t) => takes(w, t)), [true, false, true, false], 'samples: damage, range; no wire without a direction');
  assert.deepEqual([1, 2, 3, 5].map((t) => takes(sm, t)), [true, false, true, false], 'samples: no speed');
  assert.deepEqual([1, 2, 3, 5].map((t) => takes(sp, t)), [true, true, true, false]);
  // Razor Wire (0.4, stage 7): only a building with a wire direction takes it, so a shared belt
  // does not fill every building with wire it cannot use. Clearing the direction keeps what it has.
  for (const [i, x] of [[w, 3], [sm, 7], [sp, 9]]) {
    assert.ok(applyCommand(s, 0, { c: 'wire', x, y: 5, d: S }).ok);
    assert.ok(takes(i, 5), `wire wanted at ${x},5 once it has a direction`);
  }
  assert.ok(up(s, sp, itemCode(5, 2)));
  assert.ok(applyCommand(s, 0, { c: 'wire', x: 9, y: 5, d: -1 }).ok);
  assert.ok(!takes(sp, 5), 'no direction, no more wire');
  assert.equal(unitsIn(bld(s, 9, 5), 'wire', s), 1, 'the wire it had stays');
  assert.ok(!takesSupply(bld(s, 9, 5), JUNK, s), 'never junk');
  // The cap: six units; a unit partly used still counts, so the seventh waits for a whole one.
  const b = bld(s, 9, 5);
  for (let n = 0; n < BACK.stockUnits; n++) assert.ok(up(s, sp, itemCode(2, 1 + (n % 2))), `unit ${n + 1}`);
  assert.ok(!takes(sp, 2), 'full');
  assert.ok(takes(sp, 1), 'other tracks are counted on their own');
  useStock(b, 'spd', sp, []);
  assert.ok(!takes(sp, 2), 'one use gone is not a unit gone');
  for (let n = 1; n < BUILD.sprinkler.shots; n++) useStock(b, 'spd', sp, []);
  assert.ok(takes(sp, 2), 'a whole unit used: room for one');
  // Wire: the tier is the uses per unit.
  for (let tier = 1; tier <= 4; tier++) {
    assert.equal(usesPer('sprinkler', 'dur', tier), 0, 'no tape');
    assert.equal(usesPer('sprinkler', 'wire', tier), BACK.wireTurns[tier]);
    assert.equal(usesPer('railgun', 'dmg', tier), BUILD.railgun.shots);
  }
  up(s, w, itemCode(5, 2));
  assert.deepEqual(bld(s, 3, 5).s, { wire: [2, 6] });
  // Nothing standing above (a part of a big building points at its anchor): nothing wanted.
  assert.ok(!takesSupply(null, itemCode(1, 1)));
  assert.ok(!takesSupply({ k: 'crate', o: 0 }, itemCode(1, 1)));
  assert.ok(!takesSupply({ k: 'sprinkler', part: 3 }, itemCode(1, 1)));
});
test('mixed tiers are kept in the order they came and used in that order', () => {
  const s = stage();
  const b = placeOk(s, 'forklift', 5, 5);
  const i = idx(s, 5, 5);
  for (const tier of [1, 1, 3, 2]) up(s, i, itemCode(1, tier));
  const sh = BUILD.forklift.shots;
  assert.deepEqual(b.s.dmg, [1, 2 * sh, 3, sh, 2, sh]);
  const ev = [];
  const levels = [];
  for (let n = 0; n < 4 * sh; n++) { levels.push(levelIn(b, 'dmg')); useWork(b, i, ev); }
  assert.deepEqual([levels[0], levels[2 * sh - 1], levels[2 * sh], levels[3 * sh], levels[4 * sh - 1]], [2, 2, 6, 4, 4]);
  assert.equal(b.s, undefined, 'all used: no stock left at all');
  assert.equal(levelIn(b, 'dmg'), 0);
  assert.deepEqual(ev, [{ e: 'stockOut', i, t: 'dmg' }], 'one warning, when the last run ran out');
});

test('a tower uses one use a shot, however many it hits, and is plain again when its stock runs out', (t) => {
  // (Nobody steals here: shoplifters take stock too since 0.4, and only use is being counted.)
  tune(t, { grabChance: 0 });
  const s = stage(4);
  const f = placeOk(s, 'forklift', 10, 4);
  const sp = placeOk(s, 'sprinkler', 14, 6);
  const fi = idx(s, 10, 4), si = idx(s, 14, 6);
  up(s, fi, itemCode(1, 2));
  for (let n = 0; n < 3; n++) up(s, si, itemCode(3, 1));
  up(s, si, itemCode(2, 4));
  const sprayUses = 3 * BUILD.sprinkler.shots;
  let shots = 0, sprays = 0, hitMany = false;
  const outs = [];
  const boosted = statsOf({ k: 'forklift', s: { dmg: [2, 1] } }, s).dmg, plain = statsOf({ k: 'forklift' }, s).dmg;
  wave(s, [{ k: 'hunter', n: 14, gap: 0.25, at: 0 }], 90, (ev) => {
    for (const e of ev) {
      if (e.e === 'shot' && e.i === fi) {
        shots++;
        assert.equal(usesIn(f, 'dmg'), Math.max(0, BUILD.forklift.shots - shots), `after shot ${shots}`);
        assert.equal(statsOf(f, s).dmg, shots < BUILD.forklift.shots ? boosted : plain);
      }
      if (e.e === 'spray' && e.i === si) sprays++;
      if (e.e === 'stockOut') outs.push(e);
    }
    // (How many the sprinkler reaches at once does not matter.)
    if (ev.some((e) => e.e === 'spray' && e.i === si) && s.shoppers.filter((h) => (h.x - 14.5) ** 2 + (h.y - 6.5) ** 2 <= statsOf(sp, s).range ** 2).length > 1) hitMany = true;
  });
  assert.ok(shots > BUILD.forklift.shots, `the forklift kept firing (${shots} shots)`);
  assert.equal(f.s, undefined);
  assert.ok(sprays > 0 && hitMany, 'the sprinkler sprayed groups');
  assert.equal(usesIn(sp, 'rng'), Math.max(0, sprayUses - sprays), 'one use of range a spray');
  assert.equal(usesIn(sp, 'spd'), Math.max(0, BUILD.sprinkler.shots - sprays), 'and one of speed');
  assert.deepEqual(outs.filter((e) => e.i === fi), [{ e: 'stockOut', i: fi, t: 'dmg' }]);
  if (sprays >= BUILD.sprinkler.shots) assert.ok(outs.some((e) => e.i === si && e.t === 'spd'));
});

test('Free Samples and the TV Salesman use one use for each shopper they act on; an upgraded sign uses nothing', (t) => {
  tune(t, { grabChance: 0 }); // (no thefts: only use is counted)
  // Samples: one use a stop.
  {
    const s = stage(6);
    corridor(s, 'crate', 2, 27, [[10, 6]]);
    const b = placeOk(s, 'samples', 10, 6);
    for (let n = 0; n < BACK.stockUnits; n++) addStock(b, itemCode(1, 1));
    const full = usesIn(b, 'dmg');
    const ev = wave(s, [{ k: 'hunter', n: 6, gap: 1, at: 0 }]);
    const stops = ev.filter((e) => e.e === 'sample').length;
    assert.ok(stops >= 3, `${stops} stops`);
    assert.equal(usesIn(b, 'dmg'), full - stops);
  }
  // The salesman: one use for each pitch that works (he stops or hurries).
  {
    const s = stage(7);
    corridor(s, 'crate', 2, 27);
    const b = placeOk(s, 'salesman', 14, 3);
    for (let n = 0; n < BACK.stockUnits; n++) addStock(b, itemCode(3, 1));
    const full = usesIn(b, 'rng');
    const ev = wave(s, [{ k: 'hunter', n: 12, gap: 1, at: 0 }]);
    const pitches = ev.filter((e) => e.e === 'pitch').length;
    assert.ok(pitches >= 2, `${pitches} pitches`);
    assert.equal(usesIn(b, 'rng'), full - pitches);
  }
  // The sign (0.4.01): upgraded with cash, it uses nothing up, however many it slows.
  {
    const s = stage(8);
    corridor(s, 'crate');
    const b = placeOk(s, 'wetfloor', 10, 7);
    assert.ok(applyCommand(s, 0, { c: 'upgrade', x: 10, y: 7 }).ok);
    const crossed = new Set();
    wave(s, [{ k: 'hunter', n: 4, gap: 2, at: 0 }], 120, () => {
      for (const h of s.shoppers) if ((h.y | 0) * s.w + (h.x | 0) === idx(s, 10, 7)) crossed.add(h.id);
    });
    assert.ok(crossed.size >= 3, `${crossed.size} crossed it`);
    assert.equal(b.s, undefined);
    assert.equal(b.u, 1, 'still upgraded');
  }
});

test('a reinforced security building takes a hit more a level, then he wrecks it as usual (0.4.01: Duct Tape is gone)', (t) => {
  tune(t, { smashOther: 1, smashEvery: 0.3, smashWait: 0.3, smashMax: 99 });
  const s = stage(9);
  corridor(s, 'sprinkler', 3, 26);
  for (const b of s.grid) if (b && b.part === undefined) b.r = 2; // two levels: three hits each
  const seen = new Map();
  let held = 0;
  wave(s, [{ k: 'gymbro', n: 1, gap: 1, at: 0 }], 120, (ev) => {
    for (const e of ev) {
      if (e.e !== 'smash') continue;
      const n = (seen.get(e.i) || 0) + 1;
      seen.set(e.i, n);
      assert.equal(e.tape, undefined, 'no tape any more');
      assert.equal(e.left, 3 - n, `hit ${n} on ${e.i}`);
      if (n < 3) { held++; assert.equal(s.grid[e.i].hit, n); }
    }
  });
  assert.ok(held >= 2, `${held} hits held`);
});

test('rubble takes nothing off a belt under it, and the belt runs on; a rebuilt building takes again (0.5)', (t) => {
  tune(t, { smashOther: 1, smashEvery: 0.3, smashWait: 0.3, smashMax: 2 });
  const s = stage(10);
  corridor(s, 'sprinkler', 3, 26);
  for (const b of s.grid) if (b && b.part === undefined) addStock(b, itemCode(1, 3));
  wave(s, [{ k: 'gymbro', n: 1, gap: 1, at: 0 }]);
  const wrecks = s.rubble.filter((r) => r.k === 'sprinkler');
  assert.equal(wrecks.length, 2, 'two sprinklers wrecked');
  for (const r of wrecks) {
    assert.equal(s.grid[r.i], 0);
    assert.equal(r.s, undefined, 'its stock is lost');
    assert.equal(rebuildDeal(r, Infinity).pay, Math.floor(BUILD.sprinkler.cost * TUNE.rebuildShare), 'its rebuild price is a share of its price only');
    assert.equal(s.back[r.i], 0, 'nothing kept under it');
    assert.equal(hatchOver(s, r.i), -1, 'no hatch');
    assert.equal(canPlaceBack(s, 'conv', r.i % s.w, (r.i / s.w) | 0, 0), null, 'a part may go under it');
  }
  // A belt under a wreck carries a unit straight past it.
  const [a, b] = wrecks;
  lay(s, a.i % s.w, (a.i / s.w) | 0, 'conv', E);
  at(s, a.i % s.w, (a.i / s.w) | 0).it.push(itemCode(1, 1), 0);
  run(s, 3);
  assert.equal(codesOn(at(s, a.i % s.w, (a.i / s.w) | 0).it)[0], itemCode(1, 1), 'rubble takes nothing');
  // Rebuilt by placing the same kind on it: no stock, and it takes off the belt again.
  assert.ok(place(s, 'sprinkler', a.i % s.w, (a.i / s.w) | 0).ok);
  assert.equal(s.grid[a.i].s, undefined);
  run(s, 1);
  assert.deepEqual(s.grid[a.i].s, { dmg: [1, BUILD.sprinkler.shots] });
  // Built over with a crate: the rubble is gone, and The Back is as it was.
  assert.ok(place(s, 'crate', b.i % s.w, (b.i / s.w) | 0).ok);
  assert.equal(s.back[b.i], 0);
  assert.equal(s.rubble.filter((r) => r.k === 'sprinkler').length, 0);
});
test('a security building starts empty: placed new in a real game, or rebuilt by the Rebuild button (0.4.01, the owner)', () => {
  // A game from the menu, with a dealt hand (the mallcop card is the one thing that stocks a new
  // building, on purpose; a hand with it is left out here).
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const s = createGame({ seed, cards: true, map: { design: 'warehouse', size: 'm' } });
    if (s.cards.includes('mallcop')) continue;
    addPlayer(s, 'Dave');
    s.players[0].cash = 1e6;
    s.phase = 'build';
    delete s.dealT;
    let first = -1;
    for (const k of ['sprinkler', 'forklift', 'wetfloor', 'samples', 'salesman', 'railgun']) {
      const i = s.grid.findIndex((_, t) => t > s.w * 3 && canPlace(s, k, t % s.w, (t / s.w) | 0, 0, 1) === null);
      assert.ok(place(s, k, i % s.w, (i / s.w) | 0, 1).ok, k);
      assert.equal(s.grid[i].s, undefined, `${k} placed with no stock`);
      if (k === 'sprinkler') first = i;
    }
    // A wreck put back by the Rebuild button comes back empty, even from a record that somehow had
    // stock on it.
    s.grid[first] = 0;
    s.gridVer++;
    s.rubble.push({ i: first, k: 'sprinkler', d: 0, o: 0, s: { dmg: [4, 20] } });
    assert.ok(applyCommand(s, 0, { c: 'rebuild' }).ok);
    assert.equal(s.grid[first].k, 'sprinkler');
    assert.equal(s.grid[first].s, undefined, 'rebuilt with no stock');
  }
});

test('the Rebuild button puts a wreck back over a belt, which carries on; one that falls off the rubble list changes nothing below (0.5)', (t) => {
  // (Two hits: the laser survives one.)
  tune(t, { smashOther: 1, smashEvery: 0.3, smashWait: 0.3, smashMax: 2 });
  const s = stage(11);
  // The first thing beside his way in (along row 8) is the laser; crates further on, on either side
  // of row 7 too (with the laser gone he may walk that row instead). A belt runs under the laser.
  placeOk(s, 'railgun', 2, 9, E);
  placeOk(s, 'crate', 7, 9);
  placeOk(s, 'crate', 7, 6);
  row(s, 1, 5, 9, E);
  const back = () => JSON.stringify(s.back.map((p) => p && p.k));
  const was = back();
  wave(s, [{ k: 'gymbro', n: 1, gap: 1, at: 0 }]);
  assert.equal(s.rubble.length, 1);
  const r = s.rubble[0];
  assert.equal(r.k, 'railgun');
  assert.equal(back(), was, 'The Back is as it was');
  assert.ok(applyCommand(s, 0, { c: 'rebuild' }).ok);
  assert.equal(s.grid[r.i].k, 'railgun');
  for (const x of [2, 3, 4]) assert.equal(hatchOver(s, idx(s, x, 9)), r.i);
  // Wrecked again, then pushed off the end of the list by 400 newer wrecks.
  wave(s, [{ k: 'gymbro', n: 1, gap: 1, at: 0 }]);
  assert.equal(s.rubble.length, 1);
  for (let n = 0; n < 399; n++) s.rubble.push({ i: idx(s, 1, 1), k: 'crate', d: 0, o: 0 });
  wave(s, [{ k: 'gymbro', n: 1, gap: 1, at: 0 }]);
  assert.ok(!s.grid[idx(s, 7, 9)] || !s.grid[idx(s, 7, 6)], 'this time he wrecked a crate');
  assert.equal(s.rubble.length, 400);
  assert.ok(!s.rubble.some((q) => q.k === 'railgun'), 'the laser\'s wreck fell off the end');
  assert.equal(back(), was, 'and The Back is still as it was');
});
test('an Unpaid Intern takes from a mixed belt only what a building in his reach wants, and hands it up; a belt under a building feeds it (0.5)', () => {
  const s = stage();
  // (Free Samples: damage and range, no speed. He stands beside it, facing it, with nothing in
  // front of him in The Back.)
  const sign = placeOk(s, 'samples', 8, 5);
  row(s, 3, 6, 5, E);
  lay(s, 7, 5, 'intern', E);
  at(s, 6, 5).it.push(itemCode(2, 1), 200, itemCode(1, 3), 100);
  const ev = run(s, 60);
  assert.deepEqual(sign.s, { dmg: [3, BUILD.samples.shots] }, 'the Bottled Spite went up');
  assert.deepEqual(codesOn(at(s, 6, 5).it), [itemCode(2, 1)], 'the Rage Cola, which samples have no use for, stays');
  assert.deepEqual(ev.filter((e) => e.e === 'stocked'), [{ e: 'stocked', i: idx(s, 8, 5), c: itemCode(1, 3), at: idx(s, 7, 5) }]);
  // A belt running under a building feeds it too.
  const f = placeOk(s, 'forklift', 8, 9);
  row(s, 4, 10, 9, E);
  at(s, 4, 9).it.push(itemCode(3, 1), 0);
  run(s, 60);
  assert.deepEqual(f.s, { rng: [1, BUILD.forklift.shots] });
});
test('dropUp: any player pays dropUpCost * dropUpGrow^lv for a faster Returns Drop, up to dropUpMax', () => {
  const s = createGame({ seed: 2, map: { design: 'warehouse', size: 's' } });
  addPlayer(s, 'Dave');
  addPlayer(s, 'Steve');
  const di = s.back.findIndex((p) => p && p.k === 'drop');
  const x = di % s.w, y = (di / s.w) | 0, p = s.back[di];
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(dropUpCost), [150, 240, 384, 614, 983, 0]);
  s.players[1].cash = 100;
  assert.equal(applyCommand(s, 1, { c: 'dropUp', x, y }).why, 'cash');
  assert.equal(applyCommand(s, 0, { c: 'dropUp', x: x + 0.5, y }).why, 'bounds');
  assert.equal(applyCommand(s, 0, { c: 'dropUp', x: -1, y }).why, 'bounds');
  assert.equal(applyCommand(s, 0, { c: 'dropUp', x: 1, y: 1 }).why, 'empty');
  s.players[0].cash = 1e5;
  s.players[1].cash = 1e5;
  let spent = 0;
  for (let lv = 0; lv < BACK.dropUpMax; lv++) {
    const ev = [];
    const pid = lv % 2;
    const cash = s.players[pid].cash;
    assert.deepEqual(applyCommand(s, pid, { c: 'dropUp', x, y }, ev), { ok: true });
    assert.equal(s.players[pid].cash, cash - dropUpCost(lv));
    assert.deepEqual(ev, [{ e: 'dropUp', x, y, lv: lv + 1, by: pid, paid: dropUpCost(lv) }]);
    assert.ok(p.t <= dropTicks(p.lv), 'a long wait is cut to the new time');
    spent += dropUpCost(lv);
  }
  assert.equal(p.lv, BACK.dropUpMax);
  assert.equal(applyCommand(s, 0, { c: 'dropUp', x, y }).why, 'max');
  assert.equal(s.players[0].all.spent + s.players[1].all.spent, spent);
  // Faster: junk every dropTicks(lv), the base time times dropMul for each level.
  assert.equal(dropTicks(5), Math.round(BACK.dropSecs * BACK.dropMul ** 5 * TICK_HZ));
  // (A bin on its first open side: a drop deals out to all four, 0.4.01.)
  const front = [1, s.w, -1, -s.w].map((o) => di + o).find((i) => s.tiles[i] !== '#' && !s.back[i]);
  s.back[front] = newPart('bin', 0);
  s.backVer++;
  const drops = [];
  for (let n = 0; n < 200; n++) { const was = p.t; stepBack(s); if (p.t > was) drops.push(s.tick + n); }
  assert.ok(drops.length >= 3);
  for (let k = 1; k < drops.length; k++) assert.equal(drops[k] - drops[k - 1], dropTicks(5));
  // Head Office does not touch the store; nor does anyone once the game is over.
  s.phase = 'lost';
  assert.equal(applyCommand(s, 0, { c: 'dropUp', x, y }).why, 'over');
});

test('Head Office cannot buy a faster drop', () => {
  const s = createGame({ seed: 2, map: { design: 'warehouse', size: 's' } });
  addPlayer(s, 'Dave');
  addPlayer(s, 'Steve');
  s.players[1].side = 'office';
  const di = s.back.findIndex((p) => p && p.k === 'drop');
  assert.equal(applyCommand(s, 1, { c: 'dropUp', x: di % s.w, y: (di / s.w) | 0 }).why, 'office');
});

/** A small working Back feeding the shop: two chains into two towers, and a wave on the way. */
function working(seed = 12) {
  const s = stage(seed);
  placeOk(s, 'forklift', 10, 2);
  placeOk(s, 'sprinkler', 12, 6);
  lay(s, 1, 2, 'drop', E);
  lay(s, 2, 2, 'still', E);
  lay(s, 3, 2, 'bogo', E);
  lay(s, 4, 2, 'bundle', E);
  row(s, 5, 11, 2, E);
  lay(s, 1, 12, 'drop', E);
  lay(s, 2, 12, 'cannery', E);
  row(s, 3, 11, 12, E);
  lay(s, 12, 12, 'conv', N);
  for (let y = 5; y <= 11; y++) lay(s, 12, y, 'conv', N);
  for (let n = 0; n < 30 * TICK_HZ; n++) step(s);
  queueTrainingWave(s, [{ k: 'hunter', n: 10, gap: 1, at: 0 }, { k: 'clipper', n: 10, gap: 0.7, at: 3 }]);
  assert.ok(applyCommand(s, 0, { c: 'start' }).ok);
  return s;
}

test('a stocked store survives a copy through JSON mid-run and plays on identically', () => {
  const a = working(), b = working();
  for (let n = 0; n < 12 * TICK_HZ; n++) { step(a); step(b); }
  assert.ok(a.grid[idx(a, 10, 2)].s && a.grid[idx(a, 12, 6)].s, 'both towers are stocked');
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const c = JSON.parse(JSON.stringify(a));
  for (let n = 0; n < 20 * TICK_HZ; n++) { step(a); step(c); }
  assert.equal(JSON.stringify(a), JSON.stringify(c));
  assert.equal(checksum(a), checksum(c));
});

test('the checksum sees stock, and the machines\', Bundlers\' and BOGO Machines\' counters and what they hold', () => {
  const s = stage();
  const b = placeOk(s, 'sprinkler', 5, 5);
  const m = lay(s, 7, 7, 'still', E);
  const r = lay(s, 9, 7, 'bundle', E);
  const g = lay(s, 11, 7, 'bogo', E);
  let c = checksum(s);
  const changed = (what) => { const n = checksum(s); assert.notEqual(n, c, what); c = n; };
  addStock(b, itemCode(1, 1));
  changed('a unit arrived');
  useStock(b, 'dmg', idx(s, 5, 5), []);
  changed('a use taken');
  b.s.dmg[0] = 2;
  changed('another tier');
  m.n = 2;
  changed('junk waiting in a machine');
  m.t = 5;
  changed('a machine at work');
  m.out = itemCode(1, 1);
  changed('a supply waiting to go out');
  r.h = itemCode(1, 3);
  changed('a supply in a Bundler\'s left hand');
  r.h2 = itemCode(2, 1);
  changed('and in its right');
  r.m = itemCode(2, 2);
  changed('a bundle being made');
  r.t = 3;
  changed('a Bundler at work');
  g.h = itemCode(1, 1);
  changed('a supply in a BOGO Machine');
  g.cp = itemCode(1, 1);
  changed('its left copy');
  g.cp2 = itemCode(1, 1);
  changed('its right copy');
});
