// Tests for belts with two rows (0.4.03): every belt carries a left row (`it`) and a right row
// (`it2`), as seen travelling along it, each like the one row a belt had until 0.4.02. The rules are
// in docs/architecture.md, "The Back", "Belts" and "Handing over". Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, addPlayer, applyCommand, newPart, wants, give, stepBack, beltShape, takeOverBelt, fillBack,
  BACK, BUILD, TICK_HZ, JUNK, itemCode, dropTicks, useStock, addStock, takesSupply, unitsIn, stockCap, STATE_VERSION,
} from '../src/sim/index.js';
import { checksum, HostSession, ClientSession } from '../src/net/session.js';
import { memoryPair } from '../src/net/transports.js';
import { writeSave, readSave } from '../src/ui/save.js';
import { jammedBelt } from '../src/content/director.js';

const { sub: SUB, gap: GAP, step: STEP, end: END } = BACK;
const MID = SUB / 2;
const E = 0, S = 1, W = 2, N = 3;
// (0.5) Supplies these tests were written with, by their old numbers (10 * type + tier): C11 Store
// Brand Spite, C21 Store Brand Cola, C31 Store Brand Cord.
const C11 = itemCode(1, 1), C12 = itemCode(1, 2), C13 = itemCode(1, 3), C14 = itemCode(1, 4), C21 = itemCode(2, 1), C22 = itemCode(2, 2), C23 = itemCode(2, 3), C24 = itemCode(2, 4), C31 = itemCode(3, 1);

/** A game on the bare 30 x 16 map with only its outer wall, and Dave with plenty of cash. */
function blank() {
  const s = createGame();
  let t = '';
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) t += x === 0 || y === 0 || x === s.w - 1 || y === s.h - 1 ? '#' : '.';
  s.tiles = t;
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  return s;
}
/** The training map, where a security building can be put down (for its Dumbwaiter), and Dave. */
function stage() {
  const s = createGame({ seed: 3, training: true });
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  return s;
}
const idx = (s, x, y) => y * s.w + x;
const at = (s, x, y) => s.back[idx(s, x, y)];
/** Puts a part straight into The Back (no command, no price), as a test needs it. */
function lay(s, x, y, k, d = 0) {
  const p = k === 'drop' ? { k: 'drop', t: dropTicks(0), lv: 0, r: 3 } : newPart(k, 0, d);
  s.back[idx(s, x, y)] = p;
  s.backVer++;
  return p;
}
function row(s, x0, x1, y, d) { for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) lay(s, x, y, 'conv', d); }
function col(s, x, y0, y1, d) { for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) lay(s, x, y, 'conv', d); }
function run(s, n, ev = []) { for (let t = 0; t < n; t++) stepBack(s, ev); return ev; }
/** The codes on one row, front first. */
const codesOn = (it) => it.filter((_, k) => k % 2 === 0);
/** Three items on a row, front at END, as a held-up line. */
const full = (code) => [code, END, code, END - GAP, code, END - 2 * GAP];
/** How many items each row of the belts from (x0, y) to (x1, y) carries, as [left, right]. */
function load(s, x0, x1, y) {
  let l = 0, r = 0;
  for (let x = x0; x <= x1; x++) { l += at(s, x, y).it.length / 2; r += at(s, x, y).it2.length / 2; }
  return [l, r];
}
/** Checks that every belt and Overpass row holds only the codes allowed on it. */
function onlyOn(s, allowed) {
  for (let i = 0; i < s.back.length; i++) {
    const p = s.back[i];
    if (!p) continue;
    for (const key of ['it', 'it2', 'a', 'a2', 'b', 'b2']) {
      if (!p[key] || !allowed[key]) continue;
      for (const c of codesOn(p[key])) assert.ok(allowed[key].includes(c), `item ${c} on ${key} of tile ${i}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------

test('a belt holds six items, three a row, and moves exactly as fast as before', () => {
  assert.deepEqual([SUB, GAP, STEP, END], [240, 80, 16, 200], 'no number in BACK changed');
  assert.equal(BUILD.conv.cost, 2, 'nor the price');
  assert.deepEqual(newPart('conv', 0, E), { k: 'conv', o: 0, d: E, it: [], it2: [] });
  assert.deepEqual(newPart('over', 0), { k: 'over', o: 0, a: [], a2: [], b: [], b2: [] });
  // Fed on both rows from behind, a dead-end line fills both rows: six a tile.
  const s = blank();
  row(s, 3, 8, 5, E);
  for (let t = 0; t < 20 * TICK_HZ; t++) { give(s, idx(s, 3, 5), C11, E, 0, -1); give(s, idx(s, 3, 5), C11, E, 0, -2); stepBack(s); }
  for (let x = 3; x <= 8; x++) {
    assert.deepEqual(at(s, x, 5).it, full(C11), `left row of tile ${x}`);
    assert.deepEqual(at(s, x, 5).it2, full(C11), `right row of tile ${x}`);
  }
  assert.equal(wants(s, idx(s, 3, 5), 11, E, 0, -1) || wants(s, idx(s, 3, 5), 11, E, 0, -2), false, 'six a tile and no more');
  // A lone item on the right row moves one step a tick, onto the next tile's right row at its
  // overshoot, and never onto the left row.
  const t = blank();
  row(t, 3, 8, 5, E);
  at(t, 3, 5).it2 = [C11, 0];
  let was = { x: 3, pos: 0 };
  for (let n = 0; n < 100; n++) {
    run(t, 1);
    const x = [3, 4, 5, 6, 7, 8].find((xx) => at(t, xx, 5).it2.length);
    assert.ok([3, 4, 5, 6, 7, 8].every((xx) => !at(t, xx, 5).it.length), 'never on the left row');
    const pos = at(t, x, 5).it2[1];
    if (x === 8 && pos === END) break;
    assert.equal(pos, x === was.x ? was.pos + STEP : was.pos + STEP - SUB, `tick ${n}`);
    was = { x, pos };
  }
  assert.equal(was.x, 8);
});

test('the two rows stay apart along a line and round corners both ways, six a second on each', () => {
  // East along row 3, round a right turn south down column 10, round a left turn east along row 9.
  const s = blank();
  row(s, 2, 9, 3, E);
  col(s, 10, 3, 8, S);
  row(s, 10, 16, 9, E);
  lay(s, 17, 9, 'bin');
  assert.equal(beltShape(s, idx(s, 10, 3)), 1, 'a corner fed from its right');
  assert.equal(beltShape(s, idx(s, 10, 9)), -1, 'a corner fed from its left');
  // Store Brand Spite on the left row, Name Brand on the right (a belt row hands on to its own row).
  const ev = [];
  for (let t = 0; t < 50 * TICK_HZ; t++) {
    give(s, idx(s, 2, 3), C11, E, 0, 0);
    give(s, idx(s, 2, 3), C12, E, 0, 1);
    stepBack(s, t >= 20 * TICK_HZ ? ev : null);
    onlyOn(s, { it: [C11], it2: [C12] });
  }
  const left = ev.filter((e) => e.v === BACK.binPay[1]).length, right = ev.filter((e) => e.v === BACK.binPay[2]).length;
  assert.equal(left, 30 * 6, 'the left row at the full rate');
  assert.equal(right, 30 * 6, 'the right row at the full rate');
});

test('a merge puts both rows of the feeder on the near row of the belt it joins, taking turns', () => {
  // The line runs east along row 5. A belt from the north joins it on its left side, one from the
  // south on its right; each feeder carries a different supply on each of its rows.
  const s = blank();
  row(s, 3, 12, 5, E);
  lay(s, 13, 5, 'bin');
  col(s, 6, 2, 4, S);
  col(s, 9, 6, 8, N);
  assert.equal(beltShape(s, idx(s, 6, 5)), 0, 'a merge, not a corner');
  const ev = [];
  for (let t = 0; t < 50 * TICK_HZ; t++) {
    give(s, idx(s, 6, 2), C11, S, 0, 0); give(s, idx(s, 6, 2), C13, S, 0, 1);
    give(s, idx(s, 9, 8), C22, N, 0, 0); give(s, idx(s, 9, 8), C24, N, 0, 1);
    stepBack(s, t >= 20 * TICK_HZ ? ev : null);
    for (let x = 6; x <= 12; x++) {
      for (const c of codesOn(at(s, x, 5).it)) assert.ok(c === C11 || c === C13, `left row: ${c}`);
      for (const c of codesOn(at(s, x, 5).it2)) assert.ok(c === C22 || c === C24, `right row: ${c}`);
    }
  }
  // Each near row takes one at the middle whenever the gap allows: six a second, shared evenly
  // between the two rows of its feeder.
  const n = (tier) => ev.filter((e) => e.v === BACK.binPay[tier]).length;
  assert.ok(Math.abs(n(1) - n(3)) <= 1 && n(1) + n(3) === 30 * 6, `the left feeder's rows: ${n(1)}, ${n(3)}`);
  assert.ok(Math.abs(n(2) - n(4)) <= 1 && n(2) + n(4) === 30 * 6, `the right feeder's rows: ${n(2)}, ${n(4)}`);
});

/** Sets a part to hand over `code` now (a Splitter's or an Intern's from row `hr`). */
function arm(p, code, hr = 0) {
  if (p.k === 'drop') p.t = 1;
  else if (p.k === 'still' || p.k === 'bundle') p.out = code;
  else { p.h = code; p.hr = hr; }
}
/** What a part still holds to hand over: a drop's junk waiting (t 0), a machine's out, a hand. */
const holding = (p) => (p.k === 'drop' ? p.t === 0 : p.k === 'still' || p.k === 'bundle' ? !!p.out : !!p.h);

test('a machine, a Bundler, a Returns Drop, a Splitter or an Intern beside a belt loads the row on its side', () => {
  // (0.5: the Bundler, which has no row of its own, took the Rebrander's place here.)
  for (const k of ['still', 'bundle', 'drop', 'split', 'intern']) {
    const code = k === 'drop' ? JUNK : C31;
    for (const [y, d, near] of [[4, S, 'it'], [6, N, 'it2']]) {
      for (const hr of [0, 1]) {
        const s = blank();
        row(s, 3, 12, 5, E);
        arm(lay(s, 6, y, k, d), code, hr);
        run(s, 1);
        const far = near === 'it' ? 'it2' : 'it';
        assert.deepEqual(at(s, 6, 5)[near], [code, MID], `${k} on the ${near === 'it' ? 'left' : 'right'}: the near row, at the middle (whatever row its item came off)`);
        assert.deepEqual(at(s, 6, 5)[far], [], `${k}: nothing on the far row`);
      }
    }
  }
});

test('the owner\'s rule (2026-12-01): straight behind a belt, a part with no row loads only the left row, and a Splitter or an Intern only its item\'s own row; a full row never spills onto the other', () => {
  // A machine, a Bundler (0.5; a Rebrander until then), a Returns Drop: the left row, waiting while
  // it is full, the right row empty or not.
  for (const k of ['still', 'bundle', 'drop', 'split', 'intern']) {
    const code = k === 'drop' ? JUNK : C31;
    const rows = k === 'split' || k === 'intern' ? [0, 1] : [0];
    for (const hr of rows) {
      const mine = hr ? 'it2' : 'it', other = hr ? 'it' : 'it2';
      for (const [onMine, onOther, goes] of [
        [[], [], true], [[99, 100], [], true], [[], [98, 40], true], [[99, 150], [98, 100], true],
        [[99, 40], [], false], [[99, 40], [98, 150], false],
      ]) {
        const s = blank();
        const b = lay(s, 3, 5, 'conv', E);
        b[mine] = onMine.slice();
        b[other] = onOther.slice();
        const p = lay(s, 2, 5, k, E);
        arm(p, code, hr);
        run(s, 1);
        const what = `${k}${rows.length > 1 ? ` holding from the ${hr ? 'right' : 'left'} row` : ''}, ${JSON.stringify([onMine, onOther])}`;
        assert.equal(b[other].length, onOther.length, `${what}: nothing onto the other row`);
        if (goes) assert.deepEqual(b[mine].slice(-2), [code, 0], `${what}: onto its own row`);
        else {
          assert.equal(b[mine].length, onMine.length, `${what}: its row has no room, so it waits`);
          assert.ok(holding(p), `${what}: still holding it`);
        }
      }
    }
  }
});

test('the same rule behind an Overpass lane: a part with no row loads the lane\'s left row only, a Splitter its item\'s own row', () => {
  for (const [k, hr, mine] of [['still', 0, 'a'], ['bundle', 0, 'a'], ['drop', 0, 'a'], ['split', 0, 'a'], ['split', 1, 'a2']]) {
    const code = k === 'drop' ? JUNK : C31;
    const other = mine === 'a' ? 'a2' : 'a';
    for (const [onMine, goes] of [[[], true], [[99, 100], true], [[99, 40], false]]) {
      const s = blank();
      const p = lay(s, 8, 7, k, E);
      arm(p, code, hr);
      const o = lay(s, 9, 7, 'over'); // its east-west lane runs east: the part behind it sends that way
      o[mine] = onMine.slice();
      run(s, 1);
      const what = `${k} (row ${hr}) behind, ${JSON.stringify(onMine)}`;
      assert.deepEqual(o[other], [], `${what}: never the other row`);
      if (goes) assert.deepEqual(o[mine].slice(-2), [code, 0], `${what}: onto ${mine}`);
      else assert.ok(holding(p) && o[mine].length === onMine.length, `${what}: waits`);
      assert.deepEqual([o.b, o.b2], [[], []], 'nothing on the other lane');
    }
  }
});

test('beside a corner-shaped belt, a part loads the near row, coming on at 0', () => {
  // Beside a corner (a belt with nothing behind it and this one feeder at its side): the near row,
  // coming on at 0 as round any corner.
  const s = blank();
  lay(s, 6, 5, 'conv', S);
  const m = lay(s, 5, 5, 'still', E);
  assert.equal(beltShape(s, idx(s, 6, 5)), 1, 'fed from its right (west, facing south)');
  m.out = C31;
  run(s, 1);
  assert.deepEqual(at(s, 6, 5).it2, [C31, 0]);
  assert.deepEqual(at(s, 6, 5).it, []);
});

test('two full rows into one place take turns, and neither row starves: a bin, a machine, a Splitter, a hatch (0.5)', () => {
  // A Clearance Bin takes both rows in the same tick.
  const b = blank();
  row(b, 3, 8, 5, E);
  lay(b, 9, 5, 'bin');
  for (let x = 3; x <= 8; x++) { at(b, x, 5).it = full(C11); at(b, x, 5).it2 = full(C12); }
  const paid = run(b, 10 * TICK_HZ);
  const n = (tier) => paid.filter((e) => e.v === BACK.binPay[tier]).length;
  assert.equal(n(1), 18);
  assert.equal(n(2), 18);
  // A machine takes one junk at a time: the rows hand it over in turn.
  const m = blank();
  row(m, 3, 8, 5, E);
  lay(m, 9, 5, 'still', E);
  lay(m, 10, 5, 'bin');
  for (let x = 3; x <= 8; x++) { at(m, x, 5).it = full(JUNK); at(m, x, 5).it2 = full(JUNK); }
  const [l0, r0] = load(m, 3, 8, 5);
  run(m, 30 * TICK_HZ);
  const [l1, r1] = load(m, 3, 8, 5);
  assert.ok(l0 - l1 >= 6 && Math.abs((l0 - l1) - (r0 - r1)) <= 1, `taken from each row: ${l0 - l1}, ${r0 - r1}`);
  // A Splitter with a slow way out (a BOGO Machine, 0.5; a Rebrander until then) holds one at a
  // time: the rows take turns into its hand.
  const sp = blank();
  row(sp, 3, 6, 5, E);
  lay(sp, 7, 5, 'split', E);
  lay(sp, 8, 5, 'bogo', E);
  lay(sp, 9, 5, 'bin');
  for (let x = 3; x <= 6; x++) { at(sp, x, 5).it = full(C11); at(sp, x, 5).it2 = full(C21); }
  const made = run(sp, 60 * TICK_HZ).filter((e) => e.e === 'made');
  const spite = made.filter((e) => e.c === C11).length, cola = made.filter((e) => e.c === C21).length;
  assert.ok(spite >= 5 && Math.abs(spite - cola) <= 1, `Spite ${spite}, Cola ${cola}`);
  // A building over the end of a belt (0.5: through its hatch; a Dumbwaiter until then), with room
  // for one more unit, takes from the row whose turn it is when the two front items are level.
  const s = stage();
  assert.ok(applyCommand(s, 0, { c: 'place', k: 'forklift', x: 10, y: 2 }).ok);
  const ai = idx(s, 10, 2), fork = s.grid[ai];
  row(s, 4, 10, 2, E);
  for (let x = 4; x <= 10; x++) { at(s, x, 2).it = full(C11); at(s, x, 2).it2 = full(C12); }
  run(s, 30);
  assert.equal(unitsIn(fork, 'dmg', s), stockCap(s), 'filled up from both rows');
  const tiers = [];
  for (let k = 0; k < 8; k++) {
    for (let u = 0; u < BUILD.forklift.shots; u++) useStock(fork, 'dmg', ai, null); // one unit used
    const ev = run(s, 1).filter((e) => e.e === 'stocked');
    assert.equal(ev.length, 1, 'room for one: one taken');
    tiers.push(ev[0].c);
    run(s, 10);
  }
  for (let k = 1; k < tiers.length; k++) assert.notEqual(tiers[k], tiers[k - 1], `turn by turn: ${tiers}`);
});

test('Unpaid Intern: takes from either row the item furthest along that the tile in front wants; level, the row he did not take from last', () => {
  const setup = (it, it2) => {
    const s = blank();
    lay(s, 4, 7, 'conv', S);
    const p = lay(s, 5, 7, 'intern', E);
    lay(s, 6, 7, 'bin');
    at(s, 4, 7).it = it;
    at(s, 4, 7).it2 = it2;
    return { s, p };
  };
  // Furthest along, whichever row.
  let { s, p } = setup([C11, 100], [C12, 150]);
  run(s, 1);
  assert.equal(p.h, C12);
  ({ s, p } = setup([C11, 150, C13, 40], [C12, 100]));
  run(s, 1);
  assert.equal(p.h, C11);
  // Level: first the left, then the row he did not take from last.
  ({ s, p } = setup([C11, 100], [C12, 100]));
  run(s, 1);
  assert.equal(p.h, C11, 'the first tie: the left row');
  p.h = 0;
  at(s, 4, 7).it = [C13, 120];
  at(s, 4, 7).it2 = [C12, 120];
  run(s, 1);
  assert.equal(p.h, C12, 'the next tie: the right row');
  p.h = 0;
  at(s, 4, 7).it = [C13, 120];
  at(s, 4, 7).it2 = [C14, 120];
  run(s, 1);
  assert.equal(p.h, C13, 'and back to the left');
});

test('Unpaid Intern: of two supplies, one on each row, he takes the one the building in front has room for; with room for both, the one further along', () => {
  for (const room of ['cola', 'both']) {
    const s = stage();
    assert.ok(applyCommand(s, 0, { c: 'place', k: 'forklift', x: 10, y: 2 }).ok);
    const fork = s.grid[idx(s, 10, 2)];
    assert.ok(BUILD.forklift.up.dmg && BUILD.forklift.up.spd, 'the forklift takes Spite and Cola');
    if (room === 'cola') for (let u = 0; u < stockCap(s); u++) addStock(fork, C11, s);
    assert.equal(takesSupply(fork, C11, s), room === 'both');
    assert.equal(takesSupply(fork, C21, s), true);
    lay(s, 8, 2, 'conv', S);
    const p = lay(s, 9, 2, 'intern', E);
    at(s, 8, 2).it = [C11, 200]; // Spite, further along, on the left row
    at(s, 8, 2).it2 = [C21, 100]; // Cola on the right
    const want = room === 'cola' ? C21 : C11;
    run(s, 1);
    assert.equal(p.h, want, room);
    // He hands it up after internSecs, into the building.
    const ev = run(s, Math.round(BACK.internSecs * TICK_HZ)).filter((e) => e.e === 'stocked');
    assert.deepEqual(ev.map((e) => e.c), [want]);
  }
});

test('Overpass: each lane carries two rows that stay apart, and crossing one two-row line over another mixes nothing', () => {
  for (const we of [E, W]) {
    for (const ns of [S, N]) {
      const s = blank();
      const cx = 10, cy = 7;
      lay(s, cx, cy, 'over');
      const x0 = we === E ? cx - 4 : cx + 4, x1 = we === E ? cx + 4 : cx - 4;
      row(s, cx - 4, cx - 1, cy, we); row(s, cx + 1, cx + 4, cy, we);
      const y0 = ns === S ? cy - 4 : cy + 4, y1 = ns === S ? cy + 4 : cy - 4;
      col(s, cx, cy - 4, cy - 1, ns); col(s, cx, cy + 1, cy + 4, ns);
      const bx = x1 + (we === E ? 1 : -1), by = y1 + (ns === S ? 1 : -1);
      lay(s, bx, cy, 'bin'); lay(s, cx, by, 'bin');
      const ev = [];
      for (let t = 0; t < 30 * TICK_HZ; t++) {
        give(s, idx(s, x0, cy), C11, we, 0, 0); give(s, idx(s, x0, cy), C12, we, 0, 1);
        give(s, idx(s, cx, y0), C23, ns, 0, 0); give(s, idx(s, cx, y0), C24, ns, 0, 1);
        stepBack(s, ev);
        const o = at(s, cx, cy);
        for (const [key, c] of [['a', C11], ['a2', C12], ['b', C23], ['b2', C24]]) for (const x of codesOn(o[key])) assert.equal(x, c, `${key}`);
        for (let x = cx - 4; x <= cx + 4; x++) if (x !== cx) { onlyRow(at(s, x, cy), C11, C12); }
        for (let y = cy - 4; y <= cy + 4; y++) if (y !== cy) { onlyRow(at(s, cx, y), C23, C24); }
      }
      const got = (i, tier) => ev.filter((e) => e.i === i && e.v === BACK.binPay[tier]).length;
      const a = idx(s, bx, cy), b = idx(s, cx, by);
      for (const [i, t1, t2] of [[a, 1, 2], [b, 3, 4]]) {
        assert.ok(got(i, t1) > 120 && got(i, t2) > 120, `${we}/${ns}: both rows of each lane flow`);
      }
      assert.equal(got(a, 3) + got(a, 4) + got(b, 1) + got(b, 2), 0, 'nothing crossed over');
    }
  }
  function onlyRow(p, l, r) {
    for (const c of codesOn(p.it)) assert.equal(c, l);
    for (const c of codesOn(p.it2)) assert.equal(c, r);
  }
});

test('takeOverBelt: an Overpass keeps both rows on its lane, a Splitter the item furthest along, anything else nothing', () => {
  const o = blank();
  col(o, 4, 2, 8, S);
  at(o, 4, 5).it.push(C11, 150, C13, 40);
  at(o, 4, 5).it2.push(C12, 200);
  assert.ok(applyCommand(o, 0, { c: 'place', k: 'over', x: 4, y: 5, f: 1 }).ok);
  const p = at(o, 4, 5);
  assert.deepEqual([p.a, p.a2, p.b, p.b2], [[], [], [C11, 150, C13, 40], [C12, 200]]);
  // Along an east-west belt: lane a.
  const q = newPart('over', 0);
  takeOverBelt({ k: 'conv', d: W, it: [C11, 100], it2: [C12, 50] }, q);
  assert.deepEqual([q.a, q.a2, q.b, q.b2], [[C11, 100], [C12, 50], [], []]);
  // A Splitter: the item furthest along over both rows; level, the left row's; and the row it was on.
  for (const [it, it2, h, hr] of [[[C11, 150], [C12, 200], C12, 1], [[C11, 150], [C12, 150], C11, 0], [[], [C12, 10], C12, 1], [[C11, 10], [], C11, 0], [[], [], 0, 0]]) {
    const sp = newPart('split', 0, E);
    takeOverBelt({ k: 'conv', d: E, it, it2 }, sp);
    assert.deepEqual([sp.h, sp.hr], [h, hr], JSON.stringify([it, it2]));
  }
  // Placed on a belt by the command: it then puts the item back onto that row of the belt after it.
  const c = blank();
  row(c, 3, 9, 5, E);
  at(c, 6, 5).it2.push(C21, 200);
  assert.ok(applyCommand(c, 0, { c: 'place', k: 'split', x: 6, y: 5, d: E, f: 1 }).ok);
  assert.deepEqual([at(c, 6, 5).h, at(c, 6, 5).hr], [C21, 1]);
  run(c, 1);
  assert.deepEqual([at(c, 7, 5).it, at(c, 7, 5).it2], [[], [C21, 0]]);
  const m = newPart('still', 0, E);
  takeOverBelt({ k: 'conv', d: E, it: [1, 100], it2: [1, 50] }, m);
  assert.deepEqual(m, newPart('still', 0, E));
  // A belt from before 0.4.03 (one row): as before.
  const old = newPart('split', 0, E);
  takeOverBelt({ k: 'conv', d: E, it: [C11, 100] }, old);
  assert.equal(old.h, C11);
});

test('a completely full ring of belts, both rows, circulates at full speed, every item a step a tick on its own row', () => {
  const s = blank();
  const path = [];
  for (let x = 4; x < 8; x++) path.push([x, 3, E]);
  for (let y = 3; y < 7; y++) path.push([8, y, S]);
  for (let x = 8; x > 4; x--) path.push([x, 7, W]);
  for (let y = 7; y > 3; y--) path.push([4, y, N]);
  for (const [x, y, d] of path) lay(s, x, y, 'conv', d);
  const tiles = path.map(([x, y]) => idx(s, x, y));
  let code = 100;
  for (const i of tiles) {
    s.back[i].it = [code++, END, code++, END - GAP, code++, END - 2 * GAP];
    s.back[i].it2 = [code++, END, code++, END - GAP, code++, END - 2 * GAP];
  }
  const where = () => {
    const m = new Map();
    for (const i of tiles) for (const [r, it] of [s.back[i].it, s.back[i].it2].entries()) for (let k = 0; k < it.length; k += 2) m.set(it[k], [i, it[k + 1], r]);
    return m;
  };
  const along = (i, pos) => tiles.indexOf(i) * SUB + pos;
  const lap = tiles.length * SUB;
  let was = where();
  assert.equal(was.size, 96);
  for (let t = 0; t < 40 * TICK_HZ; t++) {
    stepBack(s);
    const now = where();
    assert.equal(now.size, 96, `tick ${t}: nothing lost or made`);
    for (const [c, [i, pos, r]] of now) {
      const [i0, p0, r0] = was.get(c);
      assert.equal(r, r0, `tick ${t}: item ${c} kept its row`);
      assert.equal((along(i, pos) - along(i0, p0) + lap) % lap, STEP, `tick ${t}: item ${c}`);
    }
    was = now;
  }
});

test('the checksum sees which row an item is on, and every turn kept between the rows', () => {
  const s = blank();
  row(s, 3, 8, 5, E);
  lay(s, 9, 5, 'over');
  lay(s, 10, 5, 'intern', E);
  at(s, 5, 5).it = [C11, 100];
  const was = checksum(s);
  at(s, 5, 5).it = [];
  at(s, 5, 5).it2 = [C11, 100];
  assert.notEqual(checksum(s), was, 'the same item on the other row of the same tile');
  at(s, 5, 5).it2 = [];
  at(s, 5, 5).it = [C11, 100];
  assert.equal(checksum(s), was);
  const o = at(s, 9, 5);
  o.a.push(C12, 50);
  const was2 = checksum(s);
  o.a.length = 0;
  o.a2.push(C12, 50);
  assert.notEqual(checksum(s), was2, 'the same item on the other row of an Overpass lane');
  o.a2.length = 0;
  o.a.push(C12, 50);
  assert.equal(checksum(s), was2);
  for (const [x, r] of [[5, 1], [9, 2], [10, 1]]) {
    const p = at(s, x, 5);
    p.r = r;
    assert.notEqual(checksum(s), was2, `${p.k}.r`);
    delete p.r;
    assert.equal(checksum(s), was2);
  }
  // The row a held item came from (hr), on a Splitter and an Intern: the same item, the other row.
  lay(s, 11, 5, 'split', E);
  for (const x of [10, 11]) {
    const p = at(s, x, 5);
    p.h = 21; p.hr = 0;
    const was3 = checksum(s);
    p.hr = 1;
    assert.notEqual(checksum(s), was3, `${p.k}.hr`);
    delete p.hr;
    assert.equal(checksum(s), was3, `${p.k}: absent reads as the left row`);
    p.h = 0;
  }
});

/** A Back made as 0.4.02 made it: belts with one row, Overpasses with one row a lane, no turn memories. */
function oldBack(s) {
  for (const p of s.back) {
    if (!p) continue;
    if (p.k === 'conv') delete p.it2;
    if (p.k === 'over') { delete p.a2; delete p.b2; }
    if (p.k === 'conv' || p.k === 'over' || p.k === 'intern') delete p.r;
  }
  return s;
}

test('a game from before 0.4.03 loads and runs: its belts get an empty second row, nothing else changes', () => {
  const make = () => {
    const s = blank();
    s.wave = 2;
    row(s, 3, 8, 5, E);
    lay(s, 9, 5, 'over');
    row(s, 10, 12, 5, E);
    lay(s, 13, 5, 'bin');
    at(s, 4, 5).it = [C11, 150, C12, 40];
    at(s, 9, 5).a = [C13, 100];
    return oldBack(s);
  };
  const s = make();
  assert.equal(at(s, 4, 5).it2, undefined, 'one row, as 0.4.02 saved it');
  assert.equal(at(s, 9, 5).a2, undefined);
  const sum = checksum(s);
  // The engine fills them in itself the first time it works out the layout.
  run(s, 1);
  assert.deepEqual(at(s, 3, 5).it2, []);
  assert.deepEqual([at(s, 9, 5).a2, at(s, 9, 5).b2], [[], []]);
  // fillBack on its own: empty rows added, and the checksum is the same as before.
  const t = make();
  assert.equal(fillBack(t), true);
  assert.equal(fillBack(t), false, 'nothing more to add');
  assert.equal(checksum(t), sum);
  // A save of it is offered, resumed and played on.
  const data = new Map();
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  assert.equal(make().v, STATE_VERSION);
  assert.ok(writeSave(make(), { storage }));
  const save = readSave({ storage });
  assert.ok(save, 'offered for resuming');
  assert.equal(save.state.back[idx(s, 4, 5)].it2, undefined);
  const host = new HostSession({ name: 'Dave', state: save.state, resume: true });
  const hb = host.state.back;
  assert.deepEqual(hb[idx(s, 4, 5)].it2, [], 'the host fills it in as it takes the game on');
  assert.deepEqual(hb[idx(s, 4, 5)].it, [C11, 150, C12, 40], 'its items stay where they were');
  const ev = [];
  for (let n = 0; n < 10 * TICK_HZ; n++) stepBack(host.state, ev);
  assert.equal(ev.filter((e) => e.e === 'binned').length, 3, 'and every item reaches the bin');
  // A client given such a copy fills it in too.
  const [a, b] = memoryPair();
  host.accept(a);
  const steve = new ClientSession(b, 'Steve');
  steve._onMessage({ t: 'welcome', me: 1, n: 0, s: make() });
  assert.deepEqual(steve.state.back[idx(s, 4, 5)].it2, []);
  assert.deepEqual(steve.state.back[idx(s, 9, 5)].b2, []);
});

// ---------------------------------------------------------------------------------------------
// Gaps a review found (0.4.03 follow-up): tests only.

test('the near row, worked out by hand, for a belt running north and one running west, a feeder on each side', () => {
  // Travelling north, a belt's left is the west side and its right the east side. Travelling west,
  // its left is the south side and its right the north side. Each case: the belt being fed, where
  // the feeder stands, which way the feeder faces (into the belt), and the row expected.
  const cases = [
    { d: N, at: [10, 6], from: [9, 6], face: E, row: 'it', what: 'north-running, fed from the west (its left)' },
    { d: N, at: [10, 6], from: [11, 6], face: W, row: 'it2', what: 'north-running, fed from the east (its right)' },
    { d: W, at: [10, 6], from: [10, 7], face: N, row: 'it', what: 'west-running, fed from the south (its left)' },
    { d: W, at: [10, 6], from: [10, 5], face: S, row: 'it2', what: 'west-running, fed from the north (its right)' },
  ];
  for (const c of cases) {
    for (const feeder of ['still', 'conv']) {
      const s = blank();
      // A line through the tile, so it is fed from behind too: a merge, not a corner.
      if (c.d === N) col(s, 10, 3, 10, N); else row(s, 3, 14, 6, W);
      assert.equal(beltShape(s, idx(s, ...c.at)), 0, `${c.what}: a straight belt`);
      const p = lay(s, ...c.from, feeder, c.face);
      if (feeder === 'still') p.out = C31; else p.it2 = [C31, END]; // (the feeder's own row does not matter)
      run(s, 1);
      const far = c.row === 'it' ? 'it2' : 'it';
      assert.deepEqual(at(s, ...c.at)[c.row], [C31, MID], `${c.what}, from a ${feeder}`);
      assert.deepEqual(at(s, ...c.at)[far], [], `${c.what}, from a ${feeder}: nothing on the far row`);
    }
  }
});

test('Overpass: each lane\'s two rows take turns into a machine, and one lane\'s turn never disturbs the other\'s', () => {
  // Lane a runs east into a Spite Still, lane b south into another; nothing feeds either, so each
  // lane runs the way it leads out. Each Still is full (two waiting) and starts one now, so from
  // then on it has room for exactly one junk at a time: which row gives it shows whose turn it was.
  for (const late of ['a', 'b']) {
    const s = blank();
    const o = lay(s, 10, 7, 'over');
    const ma = lay(s, 11, 7, 'still', E), mb = lay(s, 10, 8, 'still', S);
    lay(s, 12, 7, 'bin'); lay(s, 10, 9, 'bin');
    for (const key of ['a', 'a2', 'b', 'b2']) o[key] = full(JUNK);
    ma.n = mb.n = 2;
    // One Still a second behind the other, so the two lanes hand over on different ticks, each way round.
    (late === 'a' ? ma : mb).t = TICK_HZ;
    const seq = { a: [], b: [] };
    let was = { a: o.a.length, a2: o.a2.length, b: o.b.length, b2: o.b2.length };
    for (let t = 0; t < 14 * TICK_HZ; t++) {
      stepBack(s);
      for (const lane of ['a', 'b']) {
        const l = was[lane] - o[lane].length, r = was[`${lane}2`] - o[`${lane}2`].length;
        assert.ok(l + r <= 2, 'one junk a tick at most');
        assert.ok(!(l && r), `${lane}: room for one, so never both rows in one tick`);
        if (l) seq[lane].push('L');
        if (r) seq[lane].push('R');
      }
      was = { a: o.a.length, a2: o.a2.length, b: o.b.length, b2: o.b2.length };
    }
    for (const lane of ['a', 'b']) {
      assert.ok(seq[lane].length >= 5, `${lane}: ${seq[lane]}`);
      assert.deepEqual(seq[lane], seq[lane].map((_, k) => (k % 2 ? 'R' : 'L')), `lane ${lane} (lane ${late} a second late): left, right, left, right`);
    }
  }
});

test('a client given an old-shape state by the lobby message or a full copy fills in the rows, and sums as the host does', () => {
  const s = blank();
  row(s, 3, 8, 5, E);
  lay(s, 9, 5, 'over');
  lay(s, 10, 5, 'bin');
  at(s, 4, 5).it = [C11, 150, C12, 40];
  at(s, 6, 5).it2 = [C13, 100];
  const host = new HostSession({ name: 'Dave', state: s });
  const [a, b] = memoryPair();
  host.accept(a);
  const steve = new ClientSession(b, 'Steve');
  const me = steve.me;
  assert.ok(me > 0, 'joined');
  /** The host's state as a 0.4.02 browser would have it: no second rows (the items there moved off first). */
  const oldCopy = () => {
    const c = JSON.parse(JSON.stringify(host.state));
    c.back[idx(c, 6, 5)].it2 = [];
    return oldBack(c);
  };
  host.state.back[idx(s, 6, 5)].it2 = [];
  for (const [path, msg] of [
    ['lobby', (st) => ({ t: 'lobby', me, n: steve._n, s: st })],
    ['full copy', (st) => ({ t: 'snap', n: steve._n, s: st })],
  ]) {
    const old = oldCopy();
    assert.equal(old.back[idx(s, 4, 5)].it2, undefined, `${path}: sent in the old shape`);
    steve._onMessage(msg(old));
    steve._stepOnce(false); // (a full copy waits in the queue until the client works through it)
    const back = steve.state.back;
    assert.equal(steve.state, old, `${path}: taken on`);
    for (const p of back) if (p && p.k === 'conv') assert.ok(Array.isArray(p.it2), `${path}: every belt has its right row`);
    assert.deepEqual([back[idx(s, 9, 5)].a2, back[idx(s, 9, 5)].b2], [[], []], `${path}: the Overpass too`);
    assert.equal(checksum(steve.state), checksum(host.state), `${path}: sums as the host's`);
    // And both play on alike.
    const twin = JSON.parse(JSON.stringify(host.state));
    for (let t = 0; t < 120; t++) { stepBack(twin); stepBack(steve.state); }
    assert.equal(checksum(steve.state), checksum(twin), `${path}: and plays on as the host's would`);
  }
});

test('the director calls a belt jammed when only its right row is jammed solid', () => {
  const s = blank();
  const p = lay(s, 5, 5, 'conv', E); // runs into bare floor at 6,5
  p.o = 0;
  p.it = [1, 220];
  p.it2 = [1, 220, 1, 140, 1, 60];
  assert.equal(jammedBelt(s), 0, 'the right row is full against nothing');
  p.it2 = [1, 220];
  assert.equal(jammedBelt(s), -1, 'neither row full');
  p.it = [1, 220, 1, 140, 1, 60];
  assert.equal(jammedBelt(s), 0, 'the left row on its own, as before');
  // Into a bin, a full right row is only waiting.
  p.it = [1, 220];
  p.it2 = [1, 220, 1, 140, 1, 60];
  lay(s, 6, 5, 'bin');
  assert.equal(jammedBelt(s), -1);
});

// ---------------------------------------------------------------------------------------------
// The owner's rule of 2026-12-01 (after 0.4.03 was first pushed): "If something is on the one side,
// it stays on that side, even if there's room on the other side of the belt." A Splitter and an
// Intern put each item back on the row it came from; nothing spills onto the other row for room.

test('Splitter: Spite on the left row and Cola on the right come out each on its own row, on every way into a belt', () => {
  const s = blank();
  row(s, 2, 6, 5, E);
  lay(s, 7, 5, 'split', E);
  row(s, 8, 10, 5, E); lay(s, 11, 5, 'bin'); // front
  col(s, 7, 2, 4, N); lay(s, 7, 1, 'bin'); // left way, north
  col(s, 7, 6, 8, S); lay(s, 7, 9, 'bin'); // right way, south
  const ways = { front: [8, 5], left: [7, 4], right: [7, 6] };
  const seen = { front: new Set(), left: new Set(), right: new Set() };
  for (let t = 0; t < 40 * TICK_HZ; t++) {
    give(s, idx(s, 2, 5), C11, E, 0, 0);
    give(s, idx(s, 2, 5), C21, E, 0, 1);
    stepBack(s);
    onlyOn(s, { it: [C11], it2: [C21] });
    const sp = at(s, 7, 5);
    if (sp.h) assert.equal(sp.hr, sp.h === C11 ? 0 : 1, 'it remembers the row it came in on');
    for (const [w, [x, y]] of Object.entries(ways)) for (const c of [...codesOn(at(s, x, y).it), ...codesOn(at(s, x, y).it2)]) seen[w].add(c);
  }
  for (const w of Object.keys(ways)) assert.deepEqual([...seen[w]].sort(), [C11, C21], `${w}: both, each on its own row`);
});

test('Splitter: holds an item whose row is full on a way, though the other row is free, and passes it to another way that has room on that row', () => {
  for (const other of [false, true]) {
    const s = blank();
    lay(s, 7, 5, 'split', E);
    lay(s, 8, 5, 'conv', E); // the front way: a dead end, its left row full, its right row empty
    at(s, 8, 5).it = full(11);
    if (other) { col(s, 7, 2, 4, N); lay(s, 7, 1, 'bin'); }
    Object.assign(at(s, 7, 5), { h: C11, hr: 0 });
    run(s, 30);
    assert.deepEqual(at(s, 8, 5).it2, [], 'never onto the free right row');
    if (other) assert.equal(at(s, 7, 5).h, 0, 'gone up the left way instead');
    else assert.equal(at(s, 7, 5).h, C11, 'held, waiting for its row');
  }
  // And the same item off a right row is not held up by a full left row.
  const s = blank();
  lay(s, 7, 5, 'split', E);
  lay(s, 8, 5, 'conv', E);
  at(s, 8, 5).it = full(11);
  Object.assign(at(s, 7, 5), { h: C21, hr: 1 });
  run(s, 1);
  assert.deepEqual([at(s, 7, 5).h, at(s, 8, 5).it2], [0, [C21, 0]]);
});

test('Unpaid Intern: puts each item back on the row he took it from, and does not take one whose row in front is full; he takes the other material if its row has room', () => {
  const setup = () => {
    const s = blank();
    lay(s, 4, 7, 'conv', S);
    const p = lay(s, 5, 7, 'intern', E);
    lay(s, 6, 7, 'conv', E); // in front: a dead end
    at(s, 4, 7).it = [C11, 150]; // Spite on the left row, further along
    at(s, 4, 7).it2 = [C21, 100]; // Cola on the right
    return { s, p };
  };
  // The left row in front is full: he leaves the Spite and takes the Cola, and puts it on the right.
  let { s, p } = setup();
  at(s, 6, 7).it = full(11);
  run(s, 1);
  assert.deepEqual([p.h, p.hr], [C21, 1]);
  assert.deepEqual(codesOn(at(s, 4, 7).it), [C11], 'the Spite stays');
  run(s, Math.round(BACK.internSecs * TICK_HZ));
  assert.deepEqual(at(s, 6, 7).it2, [C21, 0], 'onto the right row');
  assert.equal(at(s, 6, 7).it.length, 6);
  // Room on both: the Spite, further along, goes on the left row; then the Cola on the right.
  ({ s, p } = setup());
  run(s, 1);
  assert.deepEqual([p.h, p.hr], [C11, 0]);
  run(s, Math.round(BACK.internSecs * TICK_HZ));
  assert.deepEqual(at(s, 6, 7).it, [C11, 0]);
  assert.deepEqual([p.h, p.hr], [C21, 1], 'the Cola next');
  run(s, Math.round(BACK.internSecs * TICK_HZ));
  assert.deepEqual(codesOn(at(s, 6, 7).it), [C11]);
  assert.deepEqual(codesOn(at(s, 6, 7).it2), [C21]);
});

test('the owner\'s goal: Spite loaded on one side and Cola on the other stay apart through a corner, a Splitter, an Overpass and an Intern', () => {
  const s = blank();
  // A line east along row 6. A Spite Still stands north of it (its left side), a Cola Cannery south
  // (its right side); both are fed junk by hand.
  row(s, 3, 12, 6, E);
  const still = lay(s, 5, 5, 'still', S), cannery = lay(s, 7, 7, 'cannery', N);
  // Round a corner south, into a Splitter facing south.
  col(s, 13, 6, 8, S);
  lay(s, 13, 9, 'split', S);
  // Its front: on south through an Overpass, crossed by a line running west, into a bin.
  lay(s, 13, 10, 'conv', S); lay(s, 13, 11, 'over'); col(s, 13, 12, 13, S); lay(s, 13, 14, 'bin');
  row(s, 14, 15, 11, W); row(s, 10, 12, 11, W); lay(s, 9, 11, 'bin');
  // Its left way (east): a line past an Unpaid Intern, who lifts items onto a line going south.
  row(s, 14, 17, 9, E); lay(s, 18, 9, 'bin');
  lay(s, 16, 10, 'intern', S); col(s, 16, 11, 13, S); lay(s, 16, 14, 'bin');
  // Its right way (west).
  row(s, 10, 12, 9, W); lay(s, 9, 9, 'bin');
  assert.equal(beltShape(s, idx(s, 13, 6)), 1, 'a corner');
  const spite = itemCode(1, 1), cola = itemCode(2, 1), wire = itemCode(5, 1);
  const seen = new Map();
  for (let t = 0; t < 150 * TICK_HZ; t++) {
    if (still.n < 2) give(s, idx(s, 5, 5), JUNK, S);
    if (cannery.n < 2) give(s, idx(s, 7, 7), JUNK, N);
    // The crossing line carries Razor Wire on both rows, which must not get in either.
    give(s, idx(s, 15, 11), wire, W, 0, 0); give(s, idx(s, 15, 11), wire, W, 0, 1);
    stepBack(s);
    for (let i = 0; i < s.back.length; i++) {
      const p = s.back[i];
      if (!p) continue;
      const pairs = p.k === 'conv' ? [[p.it, p.it2]] : p.k === 'over' ? [[p.a, p.a2], [p.b, p.b2]] : [];
      for (const [l, r] of pairs) {
        for (const c of codesOn(l)) assert.ok(c === spite || c === wire, `tile ${i}, a left row: ${c}`);
        for (const c of codesOn(r)) assert.ok(c === cola || c === wire, `tile ${i}, a right row: ${c}`);
        for (const c of [...codesOn(l), ...codesOn(r)]) { if (!seen.has(i)) seen.set(i, new Set()); seen.get(i).add(c); }
      }
      if ((p.k === 'split' || p.k === 'intern') && p.h) assert.equal(p.hr | 0, p.h === spite ? 0 : 1, `${p.k}: its item's row`);
    }
  }
  // Both materials got everywhere: the corner, every way out of the Splitter, across the Overpass,
  // and down the Intern's line (he lifts each item off the tile behind him as it arrives).
  for (const [x, y] of [[13, 7], [13, 10], [13, 12], [15, 9], [16, 12], [11, 9]]) {
    const got = seen.get(idx(s, x, y)) || new Set();
    assert.ok(got.has(spite) && got.has(cola), `${x},${y}: ${[...got]}`);
  }
  const over = seen.get(idx(s, 13, 11));
  assert.ok(over.has(wire) && over.has(spite) && over.has(cola));
});

test('a Splitter or an Intern from before the owner\'s rule, holding an item with no row, puts it on the left row', () => {
  const s = blank();
  lay(s, 4, 5, 'conv', E);
  const sp = lay(s, 3, 5, 'split', E);
  sp.h = C21; delete sp.hr;
  lay(s, 4, 8, 'conv', E);
  const it = lay(s, 3, 8, 'intern', E);
  it.h = C21; it.t = 0; delete it.hr;
  const sum = checksum(s);
  sp.hr = 0; it.hr = 0;
  assert.equal(checksum(s), sum, 'no row reads as the left row');
  delete sp.hr; delete it.hr;
  run(s, 1);
  assert.deepEqual([at(s, 4, 5).it, at(s, 4, 5).it2], [[C21, 0], []]);
  assert.deepEqual([at(s, 4, 8).it, at(s, 4, 8).it2], [[C21, 0], []]);
});
