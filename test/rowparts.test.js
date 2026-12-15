// Tests for the parts that sort a belt's two rows (0.4.04, the owner's request): the Side Swapper,
// the Shuffler and (0.5, in the Side Splitter's place) the Side Shover.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, addPlayer, applyCommand, BUILD, newPart, stepBack, give, wants, dropTicks, itemCode,
} from '../src/sim/index.js';
import { checksum } from '../src/net/session.js';

const E = 0, S = 1, W = 2, N = 3;
// (Store Brand Spite and Cola: 11 and 21 until 0.5.)
const SPITE = itemCode(1, 1), COLA = itemCode(2, 1);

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
  assert.deepEqual(['shove', 'swap', 'shuffle'].map((k) => [BUILD[k].name, BUILD[k].cost]),
    [['Side Shover', 10], ['Side Swapper', 10], ['Shuffler', 15]]);
  assert.equal(BUILD.sidesplit, undefined, 'the Side Splitter went in 0.5');
  for (const k of ['shove', 'swap', 'shuffle']) {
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

test('Side Shover (0.5): both rows onto the row it is set to, and the side command flips it', () => {
  const { s, p } = line('shove');
  assert.equal(p.sd, 0, 'the left row as built');
  feed(s, 2, 5, E, SPITE, COLA, 200);
  // Both kinds went on, all on the left row; the line in front is full on that row.
  const ahead = [];
  for (let x = 7; x <= 12; x++) {
    assert.deepEqual(codesOf(at(s, x, 5).it2), [], `nothing on the right row at ${x}`);
    ahead.push(...codesOf(at(s, x, 5).it));
  }
  assert.ok(ahead.includes(SPITE) && ahead.includes(COLA), 'from both rows');
  assert.equal(codesOf(at(s, 12, 5).it).length, 3);
  // Flipped (by anyone in the store, free): from now on onto the right row.
  const ev = [];
  assert.deepEqual(applyCommand(s, 0, { c: 'side', f: 1, x: 6, y: 5 }, ev), { ok: true });
  assert.deepEqual(ev, [{ e: 'sided', x: 6, y: 5, sd: 1, by: 0, f: 1 }]);
  assert.equal(p.sd, 1);
  for (let x = 7; x <= 12; x++) { at(s, x, 5).it = []; at(s, x, 5).it2 = []; }
  feed(s, 2, 5, E, SPITE, COLA, 200);
  for (let x = 7; x <= 12; x++) assert.deepEqual(codesOf(at(s, x, 5).it), [], `nothing on the left row at ${x}`);
  assert.equal(codesOf(at(s, 12, 5).it2).length, 3, 'the right row filled');
  // Its row ahead full: both hands wait, even with the other row free.
  assert.ok(p.h && p.h2, 'both hands held');
  assert.ok(!give(s, idx(s, 6, 5), SPITE, E, 0, 0), 'and it takes no more');
  // Into anything but a belt: handed over as an item of row sd (a Splitter keeps that row).
  const u = blank();
  row(u, 2, 5, 5, E);
  const q = lay(u, 6, 5, 'shove', E);
  q.sd = 1;
  lay(u, 7, 5, 'split', E);
  row(u, 8, 10, 5, E);
  feed(u, 2, 5, E, SPITE, COLA, 100);
  assert.ok(codesOf(at(u, 9, 5).it2).length > 0 && codesOf(at(u, 9, 5).it).length === 0, 'the Splitter puts them back on the right row');
  // Refused: no Side Shover there; once the game is over; paused; Head Office; a bad floor.
  assert.equal(applyCommand(u, 0, { c: 'side', f: 1, x: 7, y: 5 }).why, 'empty');
  assert.equal(applyCommand(u, 0, { c: 'side', f: 1, x: -1, y: 5 }).why, 'bounds');
  assert.equal(applyCommand(u, 0, { c: 'side', f: 2, x: 6, y: 5 }).why, 'bad');
  addPlayer(u, 'Steve');
  u.players[1].side = 'office';
  assert.equal(applyCommand(u, 1, { c: 'side', f: 1, x: 6, y: 5 }).why, 'office');
  u.pause = { by: 0 };
  assert.equal(applyCommand(u, 0, { c: 'side', f: 1, x: 6, y: 5 }).why, 'paused');
  delete u.pause;
  u.phase = 'lost';
  assert.equal(applyCommand(u, 0, { c: 'side', f: 1, x: 6, y: 5 }).why, 'over');
  // Placed with a side remembered (sd 1), or the left as built; anything else is refused.
  const w = blank();
  assert.ok(applyCommand(w, 0, { c: 'place', k: 'shove', x: 6, y: 5, d: E, f: 1, sd: 1 }).ok);
  assert.equal(at(w, 6, 5).sd, 1);
  assert.equal(applyCommand(w, 0, { c: 'place', k: 'shove', x: 8, y: 5, d: E, f: 1, sd: 2 }).why, 'bad');
  assert.ok(applyCommand(w, 0, { c: 'place', k: 'shove', x: 8, y: 5, d: E, f: 1 }).ok);
  assert.equal(at(w, 8, 5).sd, 0);
  // The checksum sees its side.
  const a = blank(), b = blank();
  lay(a, 6, 5, 'shove', E);
  lay(b, 6, 5, 'shove', E).sd = 1;
  assert.notEqual(checksum(a), checksum(b));
});

test('the three parts: in a ring of belts nothing is lost or made; placed on a belt they keep its front items; a copy plays on alike', () => {
  for (const k of ['shove', 'swap', 'shuffle']) {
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

test('the row parts, the Bundler and the BOGO Machine: a line of belts ends at them from behind and starts from where they put out', () => {
  for (const [k, outs] of [['shove', [E]], ['swap', [E]], ['shuffle', [E]], ['bundle', [E]], ['bogo', [E]]]) {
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
