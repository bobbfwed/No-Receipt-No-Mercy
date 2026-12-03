// Tests for the parts that sort a belt's two rows (0.4.04, the owner's request): the Side
// Splitter, the Side Swapper and the Shuffler.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, addPlayer, applyCommand, BUILD, newPart, stepBack, give, wants, dropTicks,
} from '../src/sim/index.js';
import { checksum } from '../src/net/session.js';

const E = 0, S = 1, W = 2, N = 3;
const SPITE = 11, COLA = 21;

/** A game on the bare map with only its outer wall, and Dave with money. */
function blank() {
  const s = createGame();
  let t = '';
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) t += x === 0 || y === 0 || x === s.w - 1 || y === s.h - 1 ? '#' : '.';
  s.tiles = t;
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  return s;
}
function lay(s, x, y, k, d = 0) {
  const p = k === 'drop' ? { k: 'drop', t: dropTicks(0), lv: 0, r: 3 } : newPart(k, 0, d);
  s.back[y * s.w + x] = p;
  s.backVer++;
  return p;
}
function row(s, x0, x1, y, d) { for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) lay(s, x, y, 'conv', d); }
function col(s, x, y0, y1, d) { for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) lay(s, x, y, 'conv', d); }
const at = (s, x, y) => s.back[y * s.w + x];
const idx = (s, x, y) => y * s.w + x;
/** The codes on a row, front first. */
const codesOf = (it) => it.filter((_, k) => k % 2 === 0);
/** Every item in The Back, hands included, sorted. */
function all(s) {
  const out = [];
  for (const p of s.back) {
    if (!p) continue;
    for (const it of [p.it, p.it2, p.a, p.a2, p.b, p.b2]) if (Array.isArray(it)) out.push(...codesOf(it));
    if (p.h) out.push(p.h);
    if (p.h2) out.push(p.h2);
  }
  return out.sort((a, b) => a - b);
}
/**
 * Steps n ticks, putting `left` on the left row and `right` on the right row of the belt at (x, y)
 * from behind (travelling d) whenever it fits (0 for none). Returns the events.
 */
function feed(s, x, y, d, left, right, n) {
  const ev = [];
  for (let t = 0; t < n; t++) {
    if (left) give(s, idx(s, x, y), left, d, 0, -1);
    if (right) give(s, idx(s, x, y), right, d, 0, -2);
    stepBack(s, ev);
  }
  return ev;
}
/** A belt from x 2 to 5 along row 5 into part k at 6, 5, facing east, and belts on from 7 to 12. */
function line(k) {
  const s = blank();
  row(s, 2, 5, 5, E);
  const p = lay(s, 6, 5, k, E);
  row(s, 7, 12, 5, E);
  return { s, p };
}

test('the three parts: prices, names, the build bar group, and takes from behind only, a hand per row', () => {
  assert.deepEqual(['sidesplit', 'swap', 'shuffle'].map((k) => [BUILD[k].name, BUILD[k].cost]),
    [['Side Splitter', 15], ['Side Swapper', 10], ['Shuffler', 15]]);
  for (const k of ['sidesplit', 'swap', 'shuffle']) {
    assert.ok(BUILD[k].back && BUILD[k].rot && BUILD[k].sort, k);
    const s = blank();
    const p = lay(s, 6, 5, k, E);
    const i = idx(s, 6, 5);
    assert.equal(wants(s, i, SPITE, E, 0, 0), true, `${k}: from behind`);
    for (const dir of [S, W, N]) assert.equal(wants(s, i, SPITE, dir, 0, 0), false, `${k}: not travelling ${dir}`);
    give(s, i, SPITE, E, 0, 0);
    if (k !== 'shuffle') {
      assert.equal(p.h, SPITE, `${k}: the left row's item in the left hand`);
      assert.equal(wants(s, i, COLA, E, 0, 0), false, `${k}: left hand full`);
      assert.equal(wants(s, i, COLA, E, 0, 1), true, `${k}: the right hand still free`);
      give(s, i, COLA, E, 0, 1);
      assert.equal(p.h2, COLA);
    }
  }
});

test('Side Swapper: the left row goes on along the right and the right along the left; a full row holds up only its own hand', () => {
  const { s } = line('swap');
  feed(s, 2, 5, E, SPITE, COLA, 200);
  // The line in front is full by now: every item on it swapped sides.
  for (let x = 7; x <= 12; x++) {
    assert.ok(codesOf(at(s, x, 5).it).every((c) => c === COLA), `left row at ${x}: Cola only`);
    assert.ok(codesOf(at(s, x, 5).it2).every((c) => c === SPITE), `right row at ${x}: Spite only`);
  }
  assert.ok(codesOf(at(s, 12, 5).it).length === 3 && codesOf(at(s, 12, 5).it2).length === 3, 'both rows filled');
  // With the right row in front full and the left row free, Cola from the right row still gets
  // through, and Spite waits in its hand.
  const u = blank();
  row(u, 2, 5, 5, E);
  const p = lay(u, 6, 5, 'swap', E);
  lay(u, 7, 5, 'conv', E); // a dead end, its right row full
  at(u, 7, 5).it2 = [COLA, 200, COLA, 120, COLA, 40];
  feed(u, 2, 5, E, SPITE, COLA, 120);
  assert.equal(p.h, SPITE, 'Spite waits for the right row');
  assert.ok(codesOf(at(u, 7, 5).it).includes(COLA), 'Cola went on along the left row');
});

test('Shuffler: one line comes out evenly on both rows; Spite on one row and Cola on the other comes out taking turns on each', () => {
  // One line of Spite on the left row only.
  const a = line('shuffle');
  feed(a.s, 2, 5, E, SPITE, 0, 300);
  const l = codesOf(at(a.s, 12, 5).it).length, r = codesOf(at(a.s, 12, 5).it2).length;
  assert.ok(l === 3 && r === 3, `both rows of the last belt full (${l}, ${r})`);
  let nl = 0, nr = 0;
  for (let x = 7; x <= 12; x++) { nl += codesOf(at(a.s, x, 5).it).length; nr += codesOf(at(a.s, x, 5).it2).length; }
  assert.ok(Math.abs(nl - nr) <= 1, `even: ${nl} and ${nr}`);
  // Spite on the left, Cola on the right: on each row in front no two of a kind follow each other.
  const b = line('shuffle');
  feed(b.s, 2, 5, E, SPITE, COLA, 300);
  for (const which of ['it', 'it2']) {
    const seq = [];
    for (let x = 12; x >= 7; x--) seq.push(...codesOf(at(b.s, x, 5)[which]));
    assert.ok(seq.length >= 15, `${which}: filled (${seq.length})`);
    for (let k = 1; k < seq.length; k++) assert.notEqual(seq[k], seq[k - 1], `${which} takes turns: ${seq.join(',')}`);
  }
  // Into a bin at its own pace: everything that went in came out, half on each hand's way.
  const c = blank();
  row(c, 2, 5, 5, E);
  lay(c, 6, 5, 'shuffle', E);
  lay(c, 7, 5, 'bin');
  const ev = feed(c, 2, 5, E, SPITE, 0, 30 * 20);
  assert.ok(ev.filter((e) => e.e === 'binned').length > 100, 'a line flows straight through');
});

test('Side Splitter: the left row out of its left side, the right out of its right; what a side will not take goes straight on, on its own row', () => {
  const s = blank();
  row(s, 2, 5, 5, E);
  lay(s, 6, 5, 'sidesplit', E);
  col(s, 6, 1, 4, N); // its left (north): a belt leading away
  col(s, 6, 6, 9, S); // its right (south)
  row(s, 7, 12, 5, E); // straight on: the overflow
  feed(s, 2, 5, E, SPITE, COLA, 60);
  assert.ok(all(s).length > 10);
  const north = [], south = [], front = [];
  for (let y = 1; y <= 4; y++) north.push(...codesOf(at(s, 6, y).it), ...codesOf(at(s, 6, y).it2));
  for (let y = 6; y <= 9; y++) south.push(...codesOf(at(s, 6, y).it), ...codesOf(at(s, 6, y).it2));
  for (let x = 7; x <= 12; x++) front.push(...codesOf(at(s, x, 5).it), ...codesOf(at(s, x, 5).it2));
  assert.ok(north.length && north.every((c) => c === SPITE), `left: Spite only (${north})`);
  assert.ok(south.length && south.every((c) => c === COLA), `right: Cola only (${south})`);
  assert.equal(front.length, 0, 'nothing overflows while the sides take it');
  // Each item keeps its row: onto a belt leading away from behind, the left row.
  assert.equal(codesOf(at(s, 6, 4).it2).length, 0, 'the left side carries it on its left row');
  assert.equal(codesOf(at(s, 6, 6).it).length, 0, 'the right side on its right row');
  // The sides dead-end and fill: the rest goes straight on, Spite on the left row, Cola on the right.
  feed(s, 2, 5, E, SPITE, COLA, 500);
  assert.deepEqual(codesOf(at(s, 12, 5).it), [SPITE, SPITE, SPITE]);
  assert.deepEqual(codesOf(at(s, 12, 5).it2), [COLA, COLA, COLA]);
  // Nothing at a side at all: everything straight on.
  const u = line('sidesplit');
  feed(u.s, 2, 5, E, SPITE, COLA, 100);
  assert.ok(codesOf(at(u.s, 8, 5).it).every((c) => c === SPITE) && codesOf(at(u.s, 8, 5).it).length > 0);
  // Its left side full and straight on full: its left hand waits, the right row keeps going right.
  const v = blank();
  row(v, 2, 5, 5, E);
  lay(v, 6, 5, 'sidesplit', E);
  col(v, 6, 6, 9, S);
  lay(v, 7, 5, 'still', S); // straight on: a machine, which takes no Spite
  feed(v, 2, 5, E, SPITE, COLA, 100);
  assert.equal(at(v, 6, 5).h, SPITE, 'the Spite waits');
  const right = [];
  for (let y = 6; y <= 9; y++) right.push(...codesOf(at(v, 6, y).it2));
  assert.ok(right.includes(COLA), `the Cola still goes right (${right})`);
});

test('the three parts: in a ring of belts nothing is lost or made; placed on a belt they keep its front items; a copy plays on alike', () => {
  for (const k of ['sidesplit', 'swap', 'shuffle']) {
    // A ring of belts round a 5 x 4 box with the part in its top side, full of both kinds.
    const s = blank();
    row(s, 4, 8, 4, E); col(s, 8, 5, 7, S); row(s, 4, 7, 7, W); col(s, 4, 5, 6, N);
    for (let x = 4; x <= 7; x++) { at(s, x, 7).it = [SPITE, 200, COLA, 40]; at(s, x, 7).it2 = [COLA, 120]; }
    // Laid with a command on the ring's belt, it keeps that belt's front item of each row.
    at(s, 6, 4).it = [SPITE, 100]; at(s, 6, 4).it2 = [COLA, 50];
    const withIt = all(s);
    const r = applyCommand(s, 0, { c: 'place', k, x: 6, y: 4, d: E, f: 1 });
    assert.equal(r.ok, true, k);
    const p = at(s, 6, 4);
    assert.deepEqual([p.h, p.h2], [SPITE, COLA], `${k}: the belt's front items, one in each hand`);
    assert.deepEqual(all(s), withIt, `${k}: nothing lost by placing it`);
    const start = all(s);
    for (let t = 0; t < 400; t++) stepBack(s, []);
    assert.deepEqual(all(s), start, `${k}: nothing lost or made going round`);
    // A copy through JSON, as a joining player gets it, plays on exactly alike.
    const copy = JSON.parse(JSON.stringify(s));
    for (let t = 0; t < 200; t++) { stepBack(s, []); stepBack(copy, []); }
    assert.equal(checksum(copy), checksum(s), `${k}: copy alike`);
  }
  // The checksum sees the second hand.
  const a = blank(), b = blank();
  lay(a, 6, 5, 'swap', E).h2 = SPITE;
  lay(b, 6, 5, 'swap', E).h = SPITE;
  assert.notEqual(checksum(a), checksum(b));
});

test('the three parts: a line of belts ends at them from behind and starts from where they put out', () => {
  for (const [k, outs] of [['sidesplit', [E, S, N]], ['swap', [E]], ['shuffle', [E]]]) {
    const s = blank();
    lay(s, 10, 5, k, E);
    assert.equal(applyCommand(s, 0, { c: 'line', f: 1, x: 5, y: 5, x2: 10, y2: 5, a: 0 }).ok, true, `${k}: a line into its back`);
    assert.equal(at(s, 9, 5).k, 'conv');
    assert.equal(at(s, 9, 5).d, E);
    for (const d of outs) {
      const x = 10 + [1, 0, -1, 0][d], y = 5 + [0, 1, 0, -1][d];
      const x2 = 10 + 3 * [1, 0, -1, 0][d], y2 = 5 + 3 * [0, 1, 0, -1][d];
      const t = blank();
      lay(t, 10, 5, k, E);
      assert.equal(applyCommand(t, 0, { c: 'line', f: 1, x: 10, y: 5, x2, y2, a: d & 1 }).ok, true, `${k}: a line out of side ${d}`);
      assert.equal(at(t, x, y).d, d);
    }
  }
});
