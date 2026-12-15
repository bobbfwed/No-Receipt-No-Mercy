// The Back's supplies as the interface shows them (0.4, stage 3): the words and numbers on the
// sheets and warnings (src/content/supplies.js), The Back's build bar groups and keys, and DEB's
// lines when a building runs dry. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILD, BACK, STOCK_TRACKS, addStock, useStock, unitsIn, dropTicks, dropUpCost, TICK_HZ, createGame, addPlayer,
  applyDemoLayout, step, applyCommand, statsOf, itemCode,
} from '../src/sim/index.js';
import {
  SUPPLIES, TIER_NAMES, TIER_RINGS, outOfText, stockTracks, tierIn, stockGives, stockRows, junkPerMinute, dropInfo,
  trackName, trackNumbers,
} from '../src/content/supplies.js';
import { BACK_GROUPS, BACK_KEYS, BACK_HOTKEYS, hotkeyOf, BUILD_KEYS, HOTKEYS } from '../src/ui/input.js';
import { BACK_HOW } from '../src/content/help.js';
import { LINES, NOPE, fill, textOf } from '../src/content/lines.js';
import { createDirector } from '../src/content/director.js';

test('every stock track has a supply with a name, a warning word and a colour', () => {
  for (const t of STOCK_TRACKS) {
    assert.ok(SUPPLIES[t]?.name && SUPPLIES[t].word && /^#[0-9a-f]{6}$/.test(SUPPLIES[t].color), t);
  }
  // (0.4.01, the owner: Duct Tape is gone; security is reinforced for cash.) Four supplies.
  assert.deepEqual(Object.keys(SUPPLIES), ['dmg', 'spd', 'rng', 'wire']);
  assert.equal(outOfText('dmg'), 'OUT OF SPITE');
  assert.equal(outOfText('spd'), 'OUT OF COLA');
  assert.equal(outOfText('rng'), 'OUT OF CORD');
  assert.equal(outOfText('dur'), 'OUT OF STOCK');
  assert.equal(outOfText('wire'), 'OUT OF WIRE');
  assert.equal(outOfText('nonsense'), 'OUT OF STOCK');
  assert.deepEqual(TIER_NAMES.slice(1), ['Store Brand', 'Name Brand', 'Premium', 'Platinum']);
  assert.equal(TIER_RINGS[1], null, 'Store Brand has no ring');
  assert.ok(TIER_RINGS[2] && TIER_RINGS[3] && TIER_RINGS[4]);
});

test('the tracks a building takes: its tracks and wire, only for kinds with Dumbwaiters', () => {
  assert.deepEqual(stockTracks('sprinkler'), ['dmg', 'spd', 'rng', 'wire']);
  // (0.4.01: the Wet Floor Sign has no Dumbwaiter; it is upgraded with cash.)
  assert.deepEqual(stockTracks('wetfloor'), []);
  assert.deepEqual(stockTracks('samples'), ['dmg', 'rng', 'wire']);
  assert.deepEqual(stockTracks('crate'), []);
  assert.deepEqual(stockTracks('conv'), []);
  assert.deepEqual(stockTracks('__proto__'), []);
  for (const k of Object.keys(BUILD)) if (BUILD[k].lift) assert.ok(stockTracks(k).includes('wire'), k);
});

test('a sheet row says what the stock gives now, or EMPTY', () => {
  const b = { k: 'sprinkler' };
  // (Razor Wire's row says what the wire is doing instead, 0.4 stage 4b: see the wire test below.)
  assert.ok(stockRows(b).every((r) => r.gives === (r.track === 'wire' ? 'No direction set' : 'EMPTY') && r.units === 0 && r.cap === BACK.stockUnits && r.tierName === ''));
  addStock(b, itemCode(1, 2)); // Name Brand Spite
  assert.equal(tierIn(b, 'dmg'), 2);
  assert.equal(stockGives(b, 'dmg'), `+${BACK.tierLevel[2]} levels of damage`);
  const dmg = stockRows(b).find((r) => r.track === 'dmg');
  assert.equal(dmg.tierName, 'Name Brand');
  assert.equal(dmg.units, 1);
  // Used up: empty again.
  while (useStock(b, 'dmg', 0, [])) { /* use it all */ }
  assert.equal(stockGives(b, 'dmg'), 'EMPTY');
  assert.equal(unitsIn(b, 'dmg'), 0);
});

test("a building sheet's working numbers come from the rules, its stock counted", () => {
  // (0.4: the sheet shows what a building works at in place of the old upgrade buttons.)
  const b = { k: 'forklift' };
  assert.deepEqual(trackNumbers('forklift', 'dmg', statsOf(b)), [['hit', String(BUILD.forklift.dmg)]]);
  addStock(b, itemCode(1, 4)); // Platinum Bottled Spite
  const hit = Math.round(statsOf(b).dmg * 10) / 10;
  assert.ok(hit > BUILD.forklift.dmg);
  assert.deepEqual(trackNumbers('forklift', 'dmg', statsOf(b)), [['hit', String(hit)]]);
  assert.deepEqual(trackNumbers('crate', 'dur', statsOf({ k: 'crate' })), [['survives', '1 gym bro hit a sales event']]);
  assert.equal(trackName('railgun', 'rng'), 'Beam length');
  assert.equal(trackName('salesman', 'dmg'), 'Pitch');
});

test('a Returns Drop sheet: junk a minute, the next level, and why MORE JUNK cannot be pressed', () => {
  assert.equal(junkPerMinute(0), Math.round((600 * TICK_HZ) / dropTicks(0)) / 10);
  assert.ok(junkPerMinute(1) > junkPerMinute(0));
  const d = dropInfo({ lv: 1 }, 10000);
  assert.equal(d.why, '');
  assert.equal(d.cost, dropUpCost(1));
  assert.equal(d.next, junkPerMinute(2));
  assert.equal(dropInfo({ lv: 1 }, dropUpCost(1) - 40).why, '$40 short');
  const top = dropInfo({ lv: BACK.dropUpMax }, 1e9);
  assert.equal(top.why, 'Top level');
  assert.equal(top.next, 0);
});

test("The Back's build bar: three groups, every part a player can buy once, keys like the shop bar's", () => {
  assert.deepEqual(BACK_GROUPS.map((g) => g.label), ['BELTS', 'MACHINES', 'ROWS']);
  assert.deepEqual(BACK_GROUPS[0].keys, ['conv', 'split', 'over', 'intern', 'bin']);
  // (0.5) The Bundler where the Rebrander was, then the BOGO Machine.
  assert.deepEqual(BACK_GROUPS[1].keys, ['still', 'cannery', 'spooler', 'bender', 'bundle', 'bogo']);
  // (0.4.04) The row sorters after the machines, so the keys players know stay put; the top row
  // runs out of keys for the last one. (0.5: the Side Shover where the Side Splitter was.)
  assert.deepEqual(BACK_GROUPS[2].keys, ['shove', 'shuffle', 'swap']);
  const buyable = Object.keys(BUILD).filter((k) => BUILD[k].back && !BUILD[k].fixed);
  assert.deepEqual([...BACK_KEYS].sort(), [...buyable].sort());
  // (0.5: the BOGO Machine has no key, so every key players knew stays where it was.)
  assert.deepEqual(BACK_HOTKEYS, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '', '-', '=', '']);
  const keyed = BACK_HOTKEYS.filter(Boolean);
  assert.equal(new Set(keyed).size, keyed.length, 'no key twice');
  assert.equal(hotkeyOf('bundle'), '0', 'the Rebrander\'s key');
  assert.equal(hotkeyOf('shove'), '-', 'the Side Splitter\'s key');
  assert.equal(hotkeyOf('shuffle'), '=');
  assert.equal(hotkeyOf('bogo'), '');
  assert.equal(hotkeyOf('still'), '6');
  // The shop floor's own keys (0.4, with the old factory gone): 1 Crates, then security, in the
  // order of its bar.
  assert.deepEqual(BUILD_KEYS, ['crate', 'sprinkler', 'forklift', 'railgun', 'wetfloor', 'samples', 'salesman']);
  assert.deepEqual(HOTKEYS, ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(hotkeyOf('crate'), '1');
  assert.equal(hotkeyOf('salesman'), '7');
  for (const k of BACK_KEYS) {
    assert.ok(BACK_HOW[k] && BACK_HOW[k].does.length > 30 && BACK_HOW[k].use.length > 30, `card text for ${k}`);
  }
  // Each machine's card names what it makes, and says it takes junk.
  for (const k of BACK_GROUPS[1].keys.filter((k) => BUILD[k].supply)) {
    const name = SUPPLIES[BUILD[k].supply].name;
    assert.ok(BACK_HOW[k].does.includes(name) && /junk/.test(BACK_HOW[k].does), k);
  }
});

test('DEB moans when a building runs dry: about five lines a supply, naming it, and not every time', () => {
  for (const t of STOCK_TRACKS) assert.ok(LINES.stockOut[t]?.length >= 5, t);
  // (0.5: neither floor blocks the other, so the refusal for security over a part in The Back, and
  // its lines, went.)
  assert.equal(NOPE.back, undefined);
  const state = createGame({ seed: 1 });
  addPlayer(state, 'Dave');
  assert.ok(applyCommand(state, 0, { c: 'place', k: 'sprinkler', x: 5, y: 5, d: 0 }).ok);
  const i = 5 * state.w + 5;
  state.tick = 100 * TICK_HZ;
  const director = createDirector(() => 0);
  const said = (out) => out.filter((m) => m.t === 'say').map((m) => m.text);
  const first = said(director.handle([{ e: 'stockOut', i, t: 'rng' }], state));
  assert.equal(first.length, 1, 'the first one is always said');
  const lines = LINES.stockOut.rng.map((l) => fill(textOf(l), { p: 'Dave', k: 'Pepper Sprinkler' }));
  assert.ok(lines.includes(first[0]), first[0]);
  // Straight after, another track running dry is not worth another line.
  state.tick += 5 * TICK_HZ;
  assert.deepEqual(said(director.handle([{ e: 'stockOut', i, t: 'dmg' }], state)), []);
  // Nonsense is ignored.
  state.tick += 600 * TICK_HZ;
  assert.deepEqual(said(director.handle([{ e: 'stockOut', i: 3, t: 'dmg' }, { e: 'stockOut', i, t: 'toString' }], state)), []);
});

test('the demo store has a working supply chain that stocks its security, and a track that runs dry', () => {
  const s = createGame({ seed: 1 });
  addPlayer(s, 'Dave');
  assert.deepEqual(applyDemoLayout(s, 0), []);
  // (0.5) Belts under security, an Intern handing up, a BOGO Machine into a Bundler, a Bundler fed two
  // different supplies, a Side Shover, and the store's own Returns Drops, in its shelves.
  for (const k of ['still', 'cannery', 'spooler', 'bender', 'bundle', 'bogo', 'shove', 'intern', 'bin', 'drop']) assert.ok(s.back.some((p) => p && p.k === k), k);
  for (const [i, p] of s.back.entries()) if (p && p.k === 'drop') assert.equal(s.tiles[i], '#', 'a drop in an obstacle');
  const outs = [];
  for (let t = 0; t < 3000; t++) {
    if (s.phase === 'build' && t % 30 === 0) applyCommand(s, 0, { c: 'start' });
    for (const e of step(s)) if (e.e === 'stockOut') outs.push(e);
  }
  const at = (x, y) => s.grid[y * s.w + x];
  assert.ok(unitsIn(at(12, 3), 'dmg') > 0 && unitsIn(at(14, 3), 'spd') > 0, 'the belt under both sprinklers stocks them');
  assert.deepEqual([tierIn(at(17, 7), 'dmg'), tierIn(at(17, 7), 'spd')], [2, 2], 'the Intern hands the forklift Name Brand Spite-and-Cola, bundled, copied and bundled again');
  assert.ok(unitsIn(at(20, 13), 'rng') > 0 && unitsIn(at(22, 13), 'rng') > 0, 'Cord off the belt under the two sprinklers at the bottom');
  assert.ok(outs.length > 0, 'something runs dry');
});

test("a Wet Floor Sign's sheet: UPGRADE with its price and level, or why not; nothing else has it (0.4.01)", async () => {
  const { upgradeInfo } = await import('../src/content/supplies.js');
  const up = BUILD.wetfloor.upgrade;
  assert.ok(up, 'the sign is upgraded with cash');
  assert.deepEqual(upgradeInfo({ k: 'wetfloor' }, 1000), { u: 0, max: up.max, cost: up.cost, why: '' });
  assert.equal(upgradeInfo({ k: 'wetfloor' }, up.cost - 7).why, '$7 short');
  assert.equal(upgradeInfo({ k: 'wetfloor', u: up.max }, 1e9).why, 'Top level');
  assert.equal(upgradeInfo({ k: 'wetfloor', u: up.max }, 1e9).cost, 0);
  for (const k of ['crate', 'sprinkler', 'forklift', 'salesman']) assert.equal(upgradeInfo({ k }, 1e9), null, k);
  assert.equal(upgradeInfo(null, 1), null);
});
