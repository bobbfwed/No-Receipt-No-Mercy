// Tests for The Back (0.4): the floor under the shop, its belt engine and its first parts.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, addPlayer, applyCommand, step, makeDrops, makeMap, overpassDirs,
  BACK, BUILD, TUNE, TICK_HZ, MAP_DESIGNS, MAP_SIZES, JUNK, itemCode, itemTiers, itemTop, singleSupply, supplyCode, isSupply, dropTicks, newPart, wants, give, stepBack, canPlaceBack, canPlace,
  beltShape, bundleTicks, bogoTicks,
} from '../src/sim/index.js';
import { checksum } from '../src/net/session.js';

const { sub: SUB, gap: GAP, step: STEP, end: END } = BACK;
const E = 0, S = 1, W = 2, N = 3;

/** A game on the bare 30 x 16 map with its pillars taken away (only the outer wall is left), and Dave. */
function blank() {
  const s = createGame();
  let t = '';
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) t += x === 0 || y === 0 || x === s.w - 1 || y === s.h - 1 ? '#' : '.';
  s.tiles = t;
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  return s;
}

/** Puts a part straight into The Back (no command, no price), as a test needs it. */
function lay(s, x, y, k, d = 0, o = 0) {
  const p = k === 'drop' ? { k: 'drop', t: dropTicks(0), lv: 0, r: 3 } : newPart(k, o, d);
  s.back[y * s.w + x] = p;
  s.backVer++;
  return p;
}
/** A straight run of belts from (x0, y) to (x1, y), all facing d. */
function row(s, x0, x1, y, d) { for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) lay(s, x, y, 'conv', d); }
/** A straight run of belts from (x, y0) to (x, y1), all facing d. */
function col(s, x, y0, y1, d) { for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) lay(s, x, y, 'conv', d); }
const at = (s, x, y) => s.back[y * s.w + x];
const idx = (s, x, y) => y * s.w + x;
// (0.5) Supplies these tests were written with, by their old numbers (10 * type + tier): C11 is Store
// Brand Spite, C23 Premium Cola, C44 Platinum Razor Wire (type 4, Duct Tape, is gone). Items here are
// mostly just things to carry, but a Clearance Bin pays (and says so) only for a supply.
const C11 = itemCode(1, 1), C12 = itemCode(1, 2), C13 = itemCode(1, 3), C14 = itemCode(1, 4);
const C21 = itemCode(2, 1), C22 = itemCode(2, 2), C23 = itemCode(2, 3), C33 = itemCode(3, 3), C44 = itemCode(5, 4);

/** Every row of a part that carries items: a belt's two, an Overpass's four (0.4.03). */
const rowsOf = (p) => [p.it, p.it2, p.a, p.a2, p.b, p.b2].filter(Boolean);

/** Every item in The Back, hands included, as a sorted list of codes. */
function codes(s) {
  const out = [];
  for (const p of s.back) {
    if (!p) continue;
    for (const it of rowsOf(p)) for (let k = 0; k < it.length; k += 2) out.push(it[k]);
    if (p.h) out.push(p.h);
  }
  return out.sort((a, b) => a - b);
}

/** Checks the gap on every row, and across every straight join between two belts, row by row. */
function checkGaps(s) {
  for (let i = 0; i < s.back.length; i++) {
    const p = s.back[i];
    if (!p) continue;
    for (const it of rowsOf(p)) {
      for (let k = 1; k < it.length; k += 2) {
        assert.ok(Number.isInteger(it[k]) && it[k] >= 0 && it[k] < SUB, `position ${it[k]} on tile ${i}`);
        if (k > 1) assert.ok(it[k - 2] - it[k] >= GAP, `gap ${it[k - 2] - it[k]} on tile ${i}`);
      }
    }
    if (p.k !== 'conv') continue;
    const x = (i % s.w) + [1, 0, -1, 0][p.d], y = ((i / s.w) | 0) + [0, 1, 0, -1][p.d];
    const q = s.back[y * s.w + x];
    // (Straight on, or round a corner belt fed from this side: both join as if from behind, row to row.)
    const sh = q && q.k === 'conv' ? beltShape(s, y * s.w + x) : 0;
    const joins = q && q.k === 'conv' && (q.d === p.d || (sh === 1 && p.d === ((q.d + 3) & 3)) || (sh === -1 && p.d === ((q.d + 1) & 3)));
    if (!joins) continue;
    for (const [a, b] of [[p.it, q.it], [p.it2, q.it2]]) {
      if (!a.length || !b.length) continue;
      const across = SUB - a[1] + b[b.length - 1];
      assert.ok(across >= GAP, `gap ${across} across the join after tile ${i}`);
    }
  }
}

/** Steps The Back n times, collecting its events. */
function run(s, n, ev = []) { for (let t = 0; t < n; t++) stepBack(s, ev); return ev; }
/**
 * Steps The Back n times, putting `code` on tile (x, y) from behind (travelling d) whenever it fits,
 * on each of its two rows (0.4.03: as a part handing on items it took off each row; a part with no
 * row of its own, a machine or a drop, loads the left row only, and an item never spills onto the
 * other row).
 */
function feed(s, x, y, d, code, n, ev = [], check = false) {
  for (let t = 0; t < n; t++) {
    give(s, y * s.w + x, code, d, 0, -1);
    give(s, y * s.w + x, code, d, 0, -2);
    stepBack(s, ev);
    if (check) checkGaps(s);
  }
  return ev;
}
/** Fills every belt tile from (x0, y) to (x1, y) with three items, front at END, as a held-up line. */
function fill(s, x0, x1, y, code = C11) {
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) at(s, x, y).it = [code, END, code, END - GAP, code, END - 2 * GAP];
}

// ---------------------------------------------------------------------------------------------

test('items: junk is 1, a supply is 10000 + a brand digit for each supply (0.5)', () => {
  assert.equal(JUNK, 1);
  assert.equal(itemCode(2, 3), 10030, 'Premium Rage Cola, by its old type number');
  assert.equal(singleSupply('spd', 3), 10030);
  assert.equal(itemCode(0, 0), JUNK);
  assert.deepEqual(itemTiers(10030), [0, 3, 0, 0]);
  assert.deepEqual(itemTiers(JUNK), [0, 0, 0, 0]);
  assert.equal(itemTop(JUNK), 0);
  assert.ok(isSupply(10030) && !isSupply(JUNK) && !isSupply(10000) && !isSupply(10005));
  assert.equal(END, SUB - GAP / 2);
  assert.equal(BACK.step * TICK_HZ / BACK.sub, 2, 'two tiles a second');
});

test('a new game has an empty Back the size of its grid; the default map has no drops, a map has them', () => {
  const s = createGame();
  assert.equal(s.back.length, s.grid.length);
  assert.ok(s.back.every((p) => p === 0));
  assert.equal(s.backVer, 0);
  const m = createGame({ map: { design: 'warehouse', size: 's' } });
  const drops = m.back.filter((p) => p && p.k === 'drop');
  assert.equal(drops.length, 5, 'three until 0.5, half as many again since');
  for (const p of drops) assert.ok(!('o' in p), 'owned by nobody');
});

test('makeDrops: at least three Returns Drops on every design at every size, each on an obstacle next to open floor', () => {
  for (const design of Object.keys(MAP_DESIGNS)) {
    for (const size of Object.keys(MAP_SIZES)) {
      const s = createGame({ map: { design, size } });
      const drops = makeDrops(s.w, s.h, s.tiles, s.doors, design);
      assert.ok(drops.length >= 3, `${design} ${size}`);
      for (const { i } of drops) {
        // (Since 0.5 every drop stands in a shelf, a piece of furniture or a wall: test/drops.test.js.)
        assert.equal(s.tiles[i], '#', `${design} ${size}: on an obstacle`);
        const d = dropWay(s, i), x = (i % s.w) + [1, 0, -1, 0][d], y = ((i / s.w) | 0) + [0, 1, 0, -1][d];
        assert.notEqual(s.tiles[y * s.w + x], '#', `${design} ${size}: open floor beside it`);
        assert.deepEqual(s.back[i], { k: 'drop', t: dropTicks(0), lv: 0, r: 3 });
      }
      assert.equal(s.back.filter(Boolean).length, drops.length);
    }
  }
});

// Where every Returns Drop is, and a hash of every store round them. The stores were recorded on
// 0.4.00 before the old marked floor went (removal step 3): the food court's and car park's furniture
// still keeps clear of where its patches were, so the layout code was kept (as factoryPatches in
// maps.js), and the tiles and furniture must never change. The drops were pinned there too until
// 0.5, which moved them into the store's obstacles and made half as many again (makeDrops in
// maps.js; the old places are loadingBays there): the tiles-and-furniture hashes below were checked
// against the old combined hashes then, and the drops were recorded again. Each design and size:
// the drops of a new game (tile indexes), a hash of the tiles and the furniture for every number of
// entrances from 1 to 7, and a hash of the drops for every number of entrances from 1 to 7.
const PINNED_DROPS = {
  'warehouse/xs': ['128 140 350', '1seoy9z', 'vvntim'],
  'warehouse/s': ['30 152 164 404 416', 'h80l93', 'px70ob'],
  'warehouse/m': ['184 196 208 800 812', '11bzhoy', '12nuc6e'],
  'warehouse/l': ['224 248 614 638 1370 1394', '9amcb', '1l89ev1'],
  'warehouse/xl': ['50 272 296 746 1658 1682 2132 2156 2168', 'ewo97g', '1wkzesk'],
  'warehouse/xxl': ['50 332 356 392 1478 1502 2033 2093 3179 3604 3624', '111p75z', '1t2hq6f'],
  'warehouse/huge': ['50 90 404 428 464 1802 1862 2531 3176 3200 4574 4598 4634 5406', '18bsaqc', '9w228e'],
  'warehouse/titan': ['110 492 516 528 552 576 3045 3105 3928 3976 4727 4751 7280 7340 8026 8046 8086', 'rcuz86', '4iecvq'],
  'showroom/xs': ['130 266 409', '3jd7o7', 'qq6ezb'],
  'showroom/s': ['30 120 275 408 599', 'bpqx46', 'qp93l5'],
  'showroom/m': ['30 187 664 700 902', 'nqazzk', '1g3tfx3'],
  'showroom/l': ['194 281 430 1191 1371 1500', '12n063q', '18c3vtt'],
  'showroom/xl': ['50 231 341 1033 1276 1453 1974 2068 2221', '1relrnz', '1dueavv'],
  'showroom/xxl': ['91 131 273 313 1559 1599 2350 2425 3280 3422 3462', '1u4agwa', 'lt826e'],
  'showroom/huge': ['406 425 445 465 484 2298 2335 2415 3070 3164 4871 4890 4910 4929', '1teb9fi', '1ncrcel'],
  'showroom/titan': ['131 211 393 433 473 655 2682 2762 3590 3791 4478 4591 7401 7441 7481 7663 7703', '1hi8twb', '1izwy1f'],
  'aisles/xs': ['99 365 381', '1wgtrkn', 'q3wojq'],
  'aisles/s': ['117 137 269 581 597', '1xznlgj', '5o9uoi'],
  'aisles/m': ['141 161 785 841 857', 'lrssyz', '1o3glp9'],
  'aisles/l': ['191 225 423 1193 1371 1445', '1cl9s4r', '3bnvqg'],
  'aisles/xl': ['227 247 273 941 1027 1655 2199 2219 2235', '1npg3g1', '1id6kj'],
  'aisles/xxl': ['252 292 312 353 1394 1495 2260 2354 3342 3362 3382', 'hdnjgv', 'xbtgtp'],
  'aisles/huge': ['306 326 346 366 386 1898 2433 3102 3158 3371 4971 4991 5110 5130', 'f641h7', 'fmtc1j'],
  'aisles/titan': ['372 392 432 452 472 533 2679 2719 3667 3707 4711 4845 7644 7664 7684 7704 7724', '1oibnr7', '1rjt0rf'],
  'food/xs': ['84 126 470', '1txbjgg', 'abav31'],
  'food/s': ['10 30 340 544 600', 'w7dao4', '1b5k0bi'],
  'food/m': ['30 102 566 816 927', 'q3dlmg', '6q7sq2'],
  'food/l': ['169 188 372 898 1366 1448', '1ocshis', 'mxzt7i'],
  'food/xl': ['232 244 278 981 1081 1322 2194 2215 2234', 'sjfvxw', 'blqowy'],
  'food/xxl': ['168 289 309 351 1393 1657 1858 2432 3304 3426 3604', '1e8ul24', '9snej7'],
  'food/huge': ['303 323 343 363 384 1957 2432 2501 3262 3368 4887 4974 5125 5205', '1m376m5', '1g5ei6o'],
  'food/titan': ['248 429 449 469 538 877 3343 4037 4109 4237 5229 5531 7320 7360 7640 7659 7700', 'hye8pt', '1496lwk'],
  'carpark/xs': ['85 127 347', 'qkcwpl', 'brpl3p'],
  'carpark/s': ['99 151 508 531 557', '9qmtx3', '1r30qfg'],
  'carpark/m': ['115 139 797 829 853', 'rf3d9z', '1y3pmd9'],
  'carpark/l': ['223 243 425 1354 1374 1387', '1gyvmyx', 'j4ok02'],
  'carpark/xl': ['232 245 271 883 1298 1588 2129 2169 2215', 'mx7415', 'umvsrg'],
  'carpark/xxl': ['169 270 290 310 1413 1434 2191 2262 3257 3277 3297', '1rrbwpx', '1q0eqht'],
  'carpark/huge': ['304 324 344 364 384 1997 2411 2937 3271 3361 4875 4987 5027 5106', '12db381', '1hdzktb'],
  'carpark/titan': ['249 349 430 450 531 877 2678 3333 4239 4280 4321 4713 7320 7599 7640 7660 7700', '13l08r', '10ls8ts'],
  'corridors/xs': ['160 395 410', 'vwr7rk', 's35abt'],
  'corridors/s': ['191 210 380 545 740', '1yudmcr', 'j4k607'],
  'corridors/m': ['274 294 709 944 963', '12czfhz', '1v4zug5'],
  'corridors/l': ['334 354 697 1192 1532 1552', '4mgoij', '31bkfa'],
  'corridors/xl': ['406 426 446 1395 1421 1442 2396 2416 2436', '10j62nv', '1o5qud7'],
  'corridors/xxl': ['496 516 536 556 1739 2121 2168 2989 3746 3766 3786', 'gpp8sa', '3exhe8'],
  'corridors/huge': ['604 624 644 664 684 2196 2258 3226 3676 3755 5762 5782 5802 5822', '1x5ss20', '1w6cs85'],
  'corridors/titan': ['736 756 776 796 816 836 3245 3774 4426 5586 5676 6243 8611 8631 8651 8671 8691', '1xk43if', 'b427q2'],
  'horseshoe/xs': ['5 25 560', '1c7kesn', '60xcgd'],
  'horseshoe/s': ['5 31 419 800 839', '1shde65', '8l04g6'],
  'horseshoe/m': ['7 38 599 1152 1199', '1hytuel', '15j9ipk'],
  'horseshoe/l': ['9 34 599 924 1860 1968', '1lg9i93', 'tjslcc'],
  'horseshoe/xl': ['6 30 54 1167 1354 1703 1825 2936 2984', '1k796tv', 'cm13zi'],
  'horseshoe/xxl': ['9 33 53 77 2090 2313 2581 2729 2877 4380 4428', '1wodflf', '1vw76u'],
  'horseshoe/huge': ['5 27 53 79 99 2986 3006 3378 3924 4977 5159 5994 6557 6629', '2yffyh', '1eeejgr'],
  'horseshoe/titan': ['6 24 51 71 95 115 1071 4287 4483 4503 5494 6208 7459 8576 9798 9818 9887 9907', '1vbbj87', '1lk5dwu'],
};

test('the Returns Drops are where 0.5 put them, and the stores round them exactly as before the marked floor went', () => {
  const fnv = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
  let n = 0;
  for (const design of Object.keys(MAP_DESIGNS)) {
    for (const size of Object.keys(MAP_SIZES)) {
      const key = `${design}/${size}`;
      assert.ok(Object.hasOwn(PINNED_DROPS, key), `${key} has no record: a new design or size needs one`);
      const s = createGame({ map: { design, size } });
      const drops = [];
      s.back.forEach((p, i) => { if (p && p.k === 'drop') drops.push(i); });
      assert.equal(drops.join(' '), PINNED_DROPS[key][0], `${key}: the drops of a new game`);
      let all = '', dropsAll = '';
      for (let slots = 1; slots <= 7; slots++) {
        const m = makeMap(design, size, slots);
        all += m.tiles + m.decor + '|';
        dropsAll += JSON.stringify(makeDrops(m.w, m.h, m.tiles, m.doors, design)) + '|';
      }
      assert.equal(fnv(all), PINNED_DROPS[key][1], `${key}: tiles and furniture for 1 to 7 entrances`);
      assert.equal(fnv(dropsAll), PINNED_DROPS[key][2], `${key}: drops for 1 to 7 entrances`);
      n++;
    }
  }
  assert.equal(n, Object.keys(PINNED_DROPS).length);
});

test('a line of belts carries junk from a Returns Drop to a Clearance Bin', () => {
  const s = blank();
  lay(s, 2, 5, 'drop', E);
  row(s, 3, 12, 5, E);
  lay(s, 13, 5, 'bin', 0);
  const cash = s.players[0].cash;
  run(s, 30 * TICK_HZ);
  // One junk every 3.5 s (1.5 until 0.5's balance); ten tiles at two a second take five seconds, a
  // little more at the end.
  const made = Math.floor(30 * TICK_HZ / dropTicks(0));
  assert.equal(codes(s).every((c) => c === JUNK), true);
  const onBelts = codes(s).length;
  assert.ok(onBelts >= 1 && onBelts <= 2, `${onBelts} on the way`);
  assert.equal(s.players[0].cash, cash, 'junk pays nothing');
  assert.ok(made - onBelts >= 6, 'the rest went into the bin');
});

test('a full line delivers twelve items a second, six a row, never closer than the gap, across joins and round corners', () => {
  // A snake: east along row 2, round a corner south, west along row 4, south again, east along row 6.
  const s = blank();
  row(s, 1, 20, 2, E);
  col(s, 21, 2, 3, S);
  row(s, 2, 21, 4, W);
  lay(s, 1, 4, 'conv', S); lay(s, 1, 5, 'conv', S);
  row(s, 1, 25, 6, E);
  lay(s, 26, 6, 'bin');
  const ev = feed(s, 1, 2, E, C14, 60 * TICK_HZ, [], true);
  // Count the last 30 seconds only, once the line is full.
  const late = [];
  feed(s, 1, 2, E, C14, 30 * TICK_HZ, late, true);
  assert.ok(ev.length > 0);
  // (0.4.03: fed on both rows, so twice the 0.4.02 rate.)
  assert.equal(late.length, 2 * 30 * STEP * TICK_HZ / GAP, '6 a second on each row');
  assert.equal(late.length, 360);
  for (const e of late) assert.equal(e.v, BACK.binPay[4]);
});

test('the result does not depend on the order the tiles were placed in or on which way the line runs', () => {
  // The same layout built in two orders with the commands, and turned half round (0.4.03: turned,
  // not mirrored as until 0.4.02, since a mirror swaps a belt's left and right rows, and a tie
  // between the rows goes to the left one).
  const build = (order, turn) => {
    const s = blank();
    const X = (x) => (turn ? s.w - 1 - x : x), Y = (y) => (turn ? s.h - 1 - y : y), D = (d) => (turn ? (d + 2) & 3 : d);
    const parts = [];
    for (let x = 3; x <= 14; x++) parts.push(['conv', x, 5, E]);
    for (let y = 2; y <= 4; y++) parts.push(['conv', 9, y, S]); // a side feed onto the line from its left
    for (let y = 6; y <= 8; y++) parts.push(['conv', 11, y, N]); // and one from its right
    for (let y = 5; y <= 9; y++) parts.push(['conv', 15, y, S]); // round a corner
    for (let x = 6; x <= 15; x++) if (x !== 10) parts.push(['conv', x, 10, W]);
    parts.push(['over', 10, 10, 0]); // crossed by a stream running south
    for (let y = 7; y <= 13; y++) if (y !== 10) parts.push(['conv', 10, y, S]);
    parts.push(['bin', 10, 14, 0]);
    parts.push(['intern', 7, 11, S], ['bin', 7, 12, 0]); // takes off the line into a bin
    parts.push(['bin', 5, 10, 0]);
    if (order) parts.reverse();
    for (const [k, x, y, d] of parts) assert.equal(applyCommand(s, 0, { c: 'place', k, x: X(x), y: Y(y), d: D(d), f: 1 }).ok, true, `${k} ${x},${y}`);
    const pick = [];
    for (let t = 0; t < 40 * TICK_HZ; t++) {
      give(s, Y(5) * s.w + X(3), C11, D(E));
      give(s, Y(2) * s.w + X(9), C22, D(S));
      give(s, Y(8) * s.w + X(11), C33, D(N));
      give(s, Y(7) * s.w + X(10), C44, D(S));
      stepBack(s, pick);
      checkGaps(s);
    }
    // The items, tile by tile and row by row, written as if it were never turned.
    const out = [];
    for (let y = 0; y < s.h; y++) {
      for (let x = 0; x < s.w; x++) {
        const p = s.back[Y(y) * s.w + X(x)];
        out.push(p ? rowsOf(p).map((it) => it.join(',')).join('/') + (p.h ? `h${p.h}` : '') : '');
      }
    }
    // (The pay summed in cents: the events of one tick may come in another order, and adding
    // fractions of a dollar in another order can differ in the last bit.)
    return { out: out.join('|'), paid: pick.length, cents: Math.round(pick.reduce((a, e) => a + e.v, 0) * 100), bins: pick.filter((e) => e.i === s.w * Y(12) + X(7)).length };
  };
  const a = build(false, false), b = build(true, false), c = build(false, true), d = build(true, true);
  assert.ok(a.paid > 100);
  assert.ok(a.bins > 10, 'the Intern took his share');
  assert.ok(a.out.includes(`${C22},`) && a.out.includes(`${C33},`) && a.out.includes(`${C44},`), 'every stream got on');
  assert.deepEqual(b, a, 'placed in the other order');
  assert.deepEqual(c, a, 'flowing west instead of east');
  assert.deepEqual(d, a);
});

test('a held-up line backs up to three items a row, six a tile, and starts again all together', () => {
  const s = blank();
  row(s, 3, 10, 5, E); // the last belt faces the empty tile at 11: nothing takes from it
  feed(s, 3, 5, E, C11, 20 * TICK_HZ, [], true);
  for (let x = 3; x <= 10; x++) {
    for (const it of [at(s, x, 5).it, at(s, x, 5).it2]) assert.deepEqual(it, [C11, END, C11, END - GAP, C11, END - 2 * GAP], `tile ${x}`);
  }
  // Unblocked: the front item of each row goes into the bin (a bin takes both in the same tick),
  // and every other item moves on in the same tick.
  lay(s, 11, 5, 'bin');
  const ev = run(s, 1);
  assert.equal(ev.length, 2);
  for (const it of [at(s, 10, 5).it, at(s, 10, 5).it2]) assert.deepEqual(it, [C11, END - GAP + STEP, C11, END - 2 * GAP + STEP]);
  for (let x = 3; x <= 9; x++) {
    for (const it of [at(s, x, 5).it, at(s, x, 5).it2]) assert.deepEqual(it, [C11, END + STEP, C11, END - GAP + STEP, C11, END - 2 * GAP + STEP], `tile ${x}`);
  }
});

test('a corner is not a side-load: an item goes round it with no jump, and a line keeps its spacing and rate', () => {
  const s = blank();
  row(s, 2, 8, 5, E);
  col(s, 9, 5, 10, S); // (9, 5) faces south, fed only from its west side: a corner
  lay(s, 9, 11, 'bin');
  const i = 5 * s.w + 9;
  // Fed from the west while facing south: from its right (the right of south is west).
  assert.equal(beltShape(s, i), 1);
  assert.equal(beltShape(s, 5 * s.w + 5), 0, 'a straight belt');
  // A lone item: every tick it moves exactly one step, and leaving one tile at overshoot x it
  // arrives on the next at x, round the corner too.
  at(s, 2, 5).it = [C11, 0];
  let was = { i: 5 * s.w + 2, pos: 0 }, corner = false;
  for (let t = 0; t < 8 * TICK_HZ && codes(s).length; t++) {
    run(s, 1);
    const j = s.back.findIndex((p) => p && p.it && p.it.length);
    if (j < 0) break;
    const pos = s.back[j].it[1];
    if (j === was.i) assert.equal(pos, was.pos + STEP, `tick ${t}`);
    else { assert.equal(pos, was.pos + STEP - SUB, `tick ${t}: onto tile ${j}`); if (j === i) corner = true; }
    was = { i: j, pos };
  }
  assert.ok(corner, 'it went round the corner');
  // A full line round the corner: six a second a row, never closer than the gap.
  feed(s, 2, 5, E, C14, 10 * TICK_HZ, [], true);
  const late = feed(s, 2, 5, E, C14, 20 * TICK_HZ, [], true);
  assert.equal(late.length, 20 * 12);
  // Both turns: a corner fed from the left is -1.
  const t = blank();
  row(t, 2, 8, 5, E);
  lay(t, 9, 5, 'conv', N);
  assert.equal(beltShape(t, 5 * t.w + 9), -1);
  // A feeder from behind as well, or one at each side, makes it a merge: straight, sides at the middle.
  lay(t, 9, 6, 'conv', N);
  assert.equal(beltShape(t, 5 * t.w + 9), 0);
  lay(t, 9, 6, 'conv', E);
  lay(t, 10, 5, 'conv', W);
  assert.equal(beltShape(t, 5 * t.w + 9), 0, 'one feeder at each side');
  // A Returns Drop, a Splitter's way or an Overpass lane feeding from one side also makes a corner;
  // an Unpaid Intern does not.
  for (const [k, d, want] of [['drop', E, 1], ['split', E, 1], ['over', 0, 1], ['intern', E, 0]]) {
    const u = blank();
    lay(u, 5, 5, k, d);
    lay(u, 6, 5, 'conv', S);
    assert.equal(beltShape(u, 5 * u.w + 6), want, k);
  }
});

test('side-loading lands in the middle of a belt; belts facing each other hand nothing over', () => {
  const s = blank();
  row(s, 3, 10, 5, E);
  lay(s, 11, 5, 'bin');
  lay(s, 6, 4, 'conv', S); // feeds the line from the north side: a T-junction, as (6, 5) is fed from behind too
  assert.equal(beltShape(s, 5 * s.w + 6), 0);
  at(s, 6, 4).it = [C22, END];
  run(s, 1);
  assert.deepEqual(at(s, 6, 4).it, []);
  assert.deepEqual(at(s, 6, 5).it, [C22, SUB / 2]);
  // Not while an item is within the gap of the middle.
  at(s, 6, 4).it = [C22, END];
  run(s, 1);
  assert.deepEqual(at(s, 6, 4).it, [C22, END], 'the first is still too close');
  assert.equal(wants(s, 6 * 1 + 5 * s.w, 22, S), false);
  run(s, 4);
  assert.deepEqual(at(s, 6, 4).it, [], 'once it has moved the gap on, the next lands');
  // Head on: two belts facing each other.
  const t = blank();
  lay(t, 5, 5, 'conv', E); lay(t, 6, 5, 'conv', W);
  at(t, 5, 5).it = [C11, 100];
  at(t, 6, 5).it = [C12, 100];
  run(t, 60);
  assert.deepEqual(at(t, 5, 5).it, [C11, END]);
  assert.deepEqual(at(t, 6, 5).it, [C12, END]);
  assert.equal(wants(t, 5 * t.w + 6, 11, E), false, 'head on');
  assert.equal(wants(t, 5 * t.w + 6, 11, S), true, 'from the side');
});

test('Splitter: one in, two or three out, shared evenly; a blocked way is skipped', () => {
  const setup = (outs) => {
    const s = blank();
    row(s, 1, 6, 7, E);
    lay(s, 7, 7, 'split', E);
    const bins = {};
    if (outs.includes('front')) { row(s, 8, 10, 7, E); lay(s, 11, 7, 'bin'); bins.front = 7 * s.w + 11; }
    if (outs.includes('left')) { col(s, 7, 4, 6, N); lay(s, 7, 3, 'bin'); bins.left = 3 * s.w + 7; }
    if (outs.includes('right')) { col(s, 7, 8, 10, S); lay(s, 7, 11, 'bin'); bins.right = 11 * s.w + 7; }
    return { s, bins };
  };
  const tally = (ev, bins) => Object.fromEntries(Object.entries(bins).map(([k, i]) => [k, ev.filter((e) => e.i === i).length]));
  for (const outs of [['front', 'left'], ['left', 'right'], ['front', 'left', 'right']]) {
    const { s, bins } = setup(outs);
    const ev = feed(s, 1, 7, E, C14, 30 * TICK_HZ, [], true);
    const n = tally(ev, bins);
    const counts = Object.values(n);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `${outs}: ${JSON.stringify(n)}`);
    assert.ok(counts.reduce((a, b) => a + b, 0) > 150, 'the full input rate gets through');
  }
  // The right-hand way is a dead end: once it is full, the other two take everything.
  const { s, bins } = setup(['front', 'left']);
  col(s, 7, 8, 10, S); // no bin at the end
  feed(s, 1, 7, E, C14, 10 * TICK_HZ);
  const late = feed(s, 1, 7, E, C14, 20 * TICK_HZ);
  const n = tally(late, bins);
  assert.equal(n.front + n.left, 20 * 12, 'all of it, at the full rate of both rows');
  assert.ok(Math.abs(n.front - n.left) <= 1);
  assert.equal(at(s, 7, 10).it.length + at(s, 7, 10).it2.length, 12, 'the dead end is full');
});

// The owner asked for the Splitter's sharing to be pinned (2026-11-26): every connected output gets
// the same share; one that is backed up is passed over and the others share what it would have had.

test('Splitter: an output that is slow, not stopped, gets exactly what it can take; the others share the rest evenly', () => {
  const s = blank();
  row(s, 1, 6, 7, E);
  lay(s, 7, 7, 'split', E);
  row(s, 8, 10, 7, E); lay(s, 11, 7, 'bin');
  col(s, 7, 4, 6, N); lay(s, 7, 3, 'bin');
  // The right-hand way is slow: its belt runs into a BOGO Machine (0.5; a Rebrander until then),
  // which takes a Store Brand unit only once it has copied the last, every bogoTicks + 1 ticks, and
  // puts both copies into a bin.
  col(s, 7, 8, 10, S); lay(s, 7, 11, 'bogo', S); lay(s, 7, 12, 'bin');
  const front = 7 * s.w + 11, left = 3 * s.w + 7, right = 12 * s.w + 7;
  // Long enough for the slow way to back up all the way to the Splitter.
  feed(s, 1, 7, E, C11, 30 * TICK_HZ);
  let given = 0;
  const ev = [];
  const secs = 60;
  for (let t = 0; t < secs * TICK_HZ; t++) {
    if (give(s, 7 * s.w + 1, C11, E, 0)) given++;
    stepBack(s, ev);
    checkGaps(s);
  }
  const n = (i) => ev.filter((e) => e.i === i).length;
  const slow = n(right) / 2, fast = [n(front), n(left)];
  // What the BOGO Machine can do in that time, give or take the one it is part way through.
  const can = (secs * TICK_HZ) / (bogoTicks(s, C11) + 1);
  assert.ok(Math.abs(slow - can) <= 1, `the slow way took ${slow}, it can do ${can}`);
  assert.ok(Math.abs(fast[0] - fast[1]) <= 1, `the other two share evenly: ${fast}`);
  assert.ok(given >= secs * 6 - 1, `the line in runs at the full rate (${given})`);
  // Everything that came in went out of one of the three, or is still on its way.
  assert.ok(given - (slow + fast[0] + fast[1]) <= 12, 'nothing piles up beyond the slow line itself');
});

test('Splitter: a backed-up output rejoins the rotation when it moves again; with every output backed up the line in backs up and loses nothing', () => {
  const s = blank();
  row(s, 1, 6, 7, E);
  lay(s, 7, 7, 'split', E);
  row(s, 8, 10, 7, E); lay(s, 11, 7, 'bin');
  col(s, 7, 4, 6, N); lay(s, 7, 3, 'bin');
  col(s, 7, 8, 10, S); // the right-hand way is a dead end for now
  const bins = { front: 7 * s.w + 11, left: 3 * s.w + 7, right: 11 * s.w + 7 };
  const tally = (ev) => Object.fromEntries(Object.entries(bins).map(([k, i]) => [k, ev.filter((e) => e.i === i).length]));
  feed(s, 1, 7, E, C14, 20 * TICK_HZ, [], true);
  assert.equal(at(s, 7, 10).it.length + at(s, 7, 10).it2.length, 12, 'the dead end is full');
  let n = tally(feed(s, 1, 7, E, C14, 10 * TICK_HZ));
  assert.equal(n.right, 0);
  assert.ok(Math.abs(n.front - n.left) <= 1 && n.front + n.left === 10 * 12, `two share it all: ${JSON.stringify(n)}`);
  // A bin at the end: the right-hand way moves again and is back in the even rotation.
  lay(s, 7, 11, 'bin');
  feed(s, 1, 7, E, C14, 5 * TICK_HZ, [], true); // its backlog drains
  n = tally(feed(s, 1, 7, E, C14, 30 * TICK_HZ, [], true));
  const counts = Object.values(n);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `three share evenly again: ${JSON.stringify(n)}`);
  assert.equal(counts.reduce((a, b) => a + b, 0), 30 * 12, 'at the full rate of both rows');
  // Every way backed up: take the three bins away.
  for (const i of Object.values(bins)) s.back[i] = 0;
  s.backVer++;
  const before = codes(s).length;
  let given = 0, refused = 0;
  const ev = [];
  for (let t = 0; t < 30 * TICK_HZ; t++) {
    for (const row of [-1, -2]) if (give(s, 7 * s.w + 1, C14, E, 0, row)) given++; else refused++;
    stepBack(s, ev);
    checkGaps(s);
  }
  assert.equal(ev.length, 0, 'nothing went anywhere');
  assert.equal(codes(s).length, before + given, 'not one item lost or made');
  assert.ok(refused > 0, 'the line in is full and takes no more');
  for (let x = 1; x <= 6; x++) assert.equal(at(s, x, 7).it.length + at(s, x, 7).it2.length, 12, `the line in is backed up to tile ${x}`);
  assert.ok(at(s, 7, 7).h, 'the Splitter holds one, waiting');
});

test('Overpass: two streams cross without mixing, in all four direction combinations', () => {
  for (const we of [E, W]) {
    for (const ns of [S, N]) {
      const s = blank();
      const cx = 10, cy = 7;
      lay(s, cx, cy, 'over');
      // East-west stream, Store Brand; north-south stream, Platinum.
      const x0 = we === E ? cx - 4 : cx + 4, x1 = we === E ? cx + 4 : cx - 4;
      row(s, cx - 4, cx - 1, cy, we); row(s, cx + 1, cx + 4, cy, we);
      const y0 = ns === S ? cy - 4 : cy + 4, y1 = ns === S ? cy + 4 : cy - 4;
      col(s, cx, cy - 4, cy - 1, ns); col(s, cx, cy + 1, cy + 4, ns);
      // Bins past both ends (moved one tile on).
      const bx = x1 + (we === E ? 1 : -1), by = y1 + (ns === S ? 1 : -1);
      lay(s, bx, cy, 'bin'); lay(s, cx, by, 'bin');
      assert.deepEqual(overpassDirs(s, cy * s.w + cx), [we, ns]);
      const ev = [];
      for (let t = 0; t < 30 * TICK_HZ; t++) {
        give(s, cy * s.w + x0, C11, we);
        give(s, y0 * s.w + cx, C14, ns);
        stepBack(s, ev);
        checkGaps(s);
      }
      const toA = ev.filter((e) => e.i === cy * s.w + bx), toB = ev.filter((e) => e.i === by * s.w + cx);
      assert.ok(toA.length > 150 && toB.length > 150, `${we}/${ns}: both flow (${toA.length}, ${toB.length})`);
      assert.ok(toA.every((e) => e.v === BACK.binPay[1]), 'only the east-west stream reaches its bin');
      assert.ok(toB.every((e) => e.v === BACK.binPay[4]), 'only the north-south stream reaches its bin');
    }
  }
  // With nothing feeding it, an Overpass runs east and south.
  const s = blank();
  lay(s, 5, 5, 'over');
  assert.deepEqual(overpassDirs(s, 5 * s.w + 5), [E, S]);
});

test('Unpaid Intern: takes from the belt behind, only when the tile in front wants it, and holds it for internSecs', () => {
  const s = blank();
  const hold = Math.round(BACK.internSecs * TICK_HZ);
  // He faces east; behind him (to his west) a belt running south into a dead end, so what he does
  // not take stays on it; in front of him a belt he puts things on from behind.
  lay(s, 4, 7, 'conv', S);
  lay(s, 5, 7, 'intern', E);
  lay(s, 6, 7, 'conv', E);
  at(s, 4, 7).it = [C11, 150, C12, 50];
  run(s, 1);
  assert.equal(at(s, 5, 7).h, C11, 'the front-most item that the tile in front wants');
  assert.equal(at(s, 4, 7).it.length, 2);
  for (let t = 1; t < hold; t++) { run(s, 1); assert.equal(at(s, 5, 7).h, C11, `still holding after ${t} ticks`); }
  run(s, 1);
  assert.deepEqual(at(s, 6, 7).it, [C11, 0], 'handed over after internSecs, onto the row it came from (the left)');
  // The left row in front has no room behind until that item has moved the gap on: he waits for
  // it, though the right row is empty (0.4.03: an item keeps its row).
  assert.equal(at(s, 5, 7).h, 0);
  run(s, GAP / STEP - 1);
  assert.equal(at(s, 5, 7).h, 0);
  run(s, 1);
  assert.equal(at(s, 5, 7).h, C12, 'then takes the next');
  // Holding an item off a right row: he waits for the right row in front, never using the left.
  const w = blank();
  lay(w, 4, 7, 'conv', S);
  lay(w, 5, 7, 'intern', E);
  lay(w, 6, 7, 'conv', E);
  at(w, 6, 7).it2 = [C11, STEP];
  Object.assign(at(w, 5, 7), { h: C13, hr: 1 });
  run(w, 1);
  assert.equal(at(w, 5, 7).h, C13, 'no room behind on his row yet, the left row empty');
  run(w, (GAP - 2 * STEP) / STEP - 1);
  assert.equal(at(w, 5, 7).h, C13);
  run(w, 1);
  assert.deepEqual(at(w, 6, 7).it2, [C11, GAP, C13, 0], 'onto his own row once it has room');
  assert.deepEqual(at(w, 6, 7).it, []);
  // He takes nothing the tile in front would not take now: a full belt facing a dead end.
  const t = blank();
  lay(t, 4, 7, 'conv', S);
  lay(t, 5, 7, 'intern', E);
  lay(t, 6, 7, 'conv', E);
  // (0.4.03) Only the row the item would go back onto counts: the right row in front is empty.
  at(t, 6, 7).it = [C11, END, C11, END - GAP, C11, 40];
  at(t, 4, 7).it = [C12, 100];
  run(t, 30);
  assert.equal(at(t, 5, 7).h, 0, 'nothing taken');
  assert.deepEqual(at(t, 4, 7).it, [C12, END]);
  // Into a bin, at one item per internSecs.
  const u = blank();
  col(u, 4, 1, 14, S);
  lay(u, 5, 7, 'intern', E);
  lay(u, 6, 7, 'bin');
  feed(u, 4, 1, S, C13, 10 * TICK_HZ); // (until items reach him)
  const ev = feed(u, 4, 1, S, C13, 12 * TICK_HZ);
  assert.ok(Math.abs(ev.length - (12 * TICK_HZ) / hold) <= 2, `${ev.length} in 12 s`);
  // He takes from belts himself, and nothing but another Intern gives to him (0.4.04).
  assert.equal(wants(u, 7 * u.w + 5, 11, E), false);
});

test('Unpaid Intern (0.4.04): hands to an Intern facing away from him, who holds it for internSecs too; a chain moves an item every internSecs', () => {
  const hold = Math.round(BACK.internSecs * TICK_HZ);
  // A belt running south past three Interns in a row facing west, the last putting into a bin.
  const s = blank();
  col(s, 10, 1, 14, S);
  lay(s, 9, 7, 'intern', W);
  lay(s, 8, 7, 'intern', W);
  lay(s, 7, 7, 'intern', W);
  lay(s, 6, 7, 'bin');
  at(s, 10, 7).it = [C11, 100];
  run(s, 1);
  assert.equal(at(s, 9, 7).h, C11, 'the first takes off the belt');
  run(s, hold);
  assert.deepEqual([at(s, 9, 7).h, at(s, 8, 7).h], [0, C11], 'and after internSecs puts it in the next one\'s hand');
  assert.equal(at(s, 8, 7).t, hold, 'who holds it for his own internSecs');
  run(s, hold);
  assert.deepEqual([at(s, 8, 7).h, at(s, 7, 7).h], [0, C11]);
  const ev = run(s, hold);
  assert.equal(at(s, 7, 7).h, 0);
  assert.equal(ev.filter((e) => e.e === 'binned').length, 1, 'into the bin at the end');
  // Busy, the chain still takes the next item while the one before is on its way.
  const u = blank();
  col(u, 10, 1, 14, S);
  lay(u, 9, 7, 'intern', W);
  lay(u, 8, 7, 'intern', W);
  lay(u, 7, 7, 'intern', W);
  lay(u, 6, 7, 'bin');
  feed(u, 10, 1, S, C13, 10 * TICK_HZ);
  const got = feed(u, 10, 1, S, C13, 12 * TICK_HZ).filter((e) => e.e === 'binned').length;
  assert.ok(Math.abs(got - (12 * TICK_HZ) / hold) <= 2, `${got} in 12 s`);
});

test('Unpaid Intern (0.4.04): a chain takes only what its far end has room for, and only from an Intern facing it', () => {
  // The chain ends at a Spite Still, which takes only junk: of a supply and junk, the junk.
  const s = blank();
  lay(s, 4, 7, 'conv', S);
  lay(s, 5, 7, 'intern', E);
  lay(s, 6, 7, 'intern', E);
  const still = lay(s, 7, 7, 'still', S);
  at(s, 4, 7).it = [C11, 150, JUNK, 50];
  run(s, 1);
  assert.equal(at(s, 5, 7).h, JUNK, 'the item the far end takes, though another is further along');
  // A full far end: nothing taken at all, though both hands are empty.
  const t = blank();
  lay(t, 4, 7, 'conv', S);
  lay(t, 5, 7, 'intern', E);
  lay(t, 6, 7, 'intern', E);
  Object.assign(lay(t, 7, 7, 'still', S), { n: 2, t: 1e6 });
  at(t, 4, 7).it = [JUNK, 100];
  run(t, 30);
  assert.equal(at(t, 5, 7).h, 0);
  assert.deepEqual(at(t, 4, 7).it, [JUNK, END]);
  // A busy hand ahead only makes him wait: the next Intern holds one, the far end has room.
  const u = blank();
  lay(u, 5, 7, 'intern', E);
  Object.assign(lay(u, 6, 7, 'intern', E), { h: JUNK, t: 5 });
  lay(u, 7, 7, 'still', S);
  assert.equal(wants(u, idx(u, 6, 7), JUNK, E), false, 'his hand is full');
  run(u, 5);
  assert.equal(still.n, 0); // (the first test's Still, untouched)
  assert.equal(at(u, 7, 7).n, 1, 'he put it in');
  assert.equal(wants(u, idx(u, 6, 7), JUNK, E), true, 'now he takes one');
  // From an Intern facing him only: not from one facing elsewhere, nor from a belt or a Splitter
  // pointing into him, nor from one standing in front of him facing back.
  const v = blank();
  lay(v, 6, 7, 'intern', E);
  lay(v, 7, 7, 'bin');
  const i = idx(v, 6, 7);
  for (const [k, x, y, d, dir] of [['intern', 5, 7, N, E], ['conv', 5, 7, E, E], ['split', 5, 7, E, E], ['intern', 7, 6, S, S]]) {
    lay(v, x, y, k, d);
    assert.equal(wants(v, i, 11, dir), false, `${k} at ${x},${y} facing ${d}`);
    v.back[idx(v, x, y)] = 0;
    v.backVer++;
  }
  lay(v, 6, 6, 'intern', S);
  assert.equal(wants(v, i, 11, S), true, 'from one at his side, facing him');
  lay(v, 5, 7, 'intern', E);
  assert.equal(wants(v, i, 11, E), true, 'and from one behind him');
  lay(v, 7, 7, 'intern', W);
  assert.equal(wants(v, i, 11, E), false, 'not when the one in front of him faces back at him: nowhere to go');
});

test('Unpaid Intern (0.4.04): an item keeps its row down a chain; a ring of Interns, with no end, holds what it has', () => {
  const s = blank();
  lay(s, 4, 7, 'conv', S);
  lay(s, 5, 7, 'intern', E);
  lay(s, 6, 7, 'intern', E);
  lay(s, 7, 7, 'conv', E);
  at(s, 4, 7).it2 = [C11, 100];
  run(s, 1 + 2 * Math.round(BACK.internSecs * TICK_HZ));
  assert.deepEqual(at(s, 7, 7).it2, [C11, 0], 'off the right row, back onto the right row');
  assert.deepEqual(at(s, 7, 7).it, []);
  // Four Interns in a square, each facing the next.
  const r = blank();
  const a = lay(r, 5, 5, 'intern', E);
  lay(r, 6, 5, 'intern', S);
  lay(r, 6, 6, 'intern', W);
  lay(r, 5, 6, 'intern', N);
  Object.assign(a, { h: C11, t: 1 });
  run(r, 60);
  assert.equal(codes(r).join(), String(C11), 'nothing lost or made');
  assert.equal(a.h, C11, 'and it stays put: no end of the chain wants it');
});

test('Returns Drop: one junk every dropSecs; waits while nothing round it will take one; cannot be removed or turned', () => {
  const s = blank();
  addPlayer(s, 'Steve');
  lay(s, 3, 5, 'drop');
  row(s, 4, 5, 5, E); // two belts into nothing: they fill up
  run(s, dropTicks(0) - 1);
  assert.equal(codes(s).length, 0);
  run(s, 1);
  assert.deepEqual(codes(s), [JUNK], 'the first after dropTicks');
  run(s, 3 * dropTicks(0));
  assert.equal(codes(s).length, 4);
  run(s, 60 * TICK_HZ);
  assert.equal(codes(s).length, 6, 'a drop behind a belt loads its left row only (0.4.03): two belts take six, and the drop waits');
  assert.ok(s.back.every((p) => !p || !p.it2 || !p.it2.length), 'nothing on the right rows');
  assert.equal(at(s, 3, 5).t, 0);
  // Commands: nobody can place, remove or turn one (0.4.01: it has no facing).
  s.phase = 'build';
  assert.equal(applyCommand(s, 0, { c: 'remove', x: 3, y: 5, f: 1 }).why, 'fixed');
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'drop', x: 8, y: 8, f: 1 }).why, 'kind');
  assert.equal(applyCommand(s, 1, { c: 'rotate', x: 3, y: 5, f: 1 }).why, 'empty');
  // A bin on another side: the junk flows again, at once.
  lay(s, 3, 6, 'bin');
  run(s, 1);
  assert.equal(at(s, 3, 5).t, dropTicks(0), 'it put one out at once');
  assert.equal(at(s, 3, 5).r, S);
});

test('Returns Drop: deals its junk out to its sides in turn, at the same rate in all (0.4.01)', () => {
  for (const ways of [[E, W], [E, S, W], [E, S, W, N]]) {
    const s = blank();
    lay(s, 10, 7, 'drop');
    const bins = [];
    for (const d of ways) {
      // A belt leading away on that side, into a bin.
      const x = 10 + [1, 0, -1, 0][d], y = 7 + [0, 1, 0, -1][d];
      lay(s, x, y, 'conv', d);
      lay(s, x + [1, 0, -1, 0][d], y + [0, 1, 0, -1][d], 'bin');
      bins.push([x, y]);
    }
    for (const [x, y] of bins) assert.equal(beltShape(s, y * s.w + x), 0, 'a belt leading away is fed from behind');
    const got = ways.map(() => 0);
    const n = 24 * ways.length;
    for (let t = 0; t < n * dropTicks(0); t++) {
      const before = ways.map((d, k) => at(s, ...bins[k]).it.length);
      stepBack(s);
      ways.forEach((d, k) => { if (at(s, ...bins[k]).it.length > before[k] && at(s, ...bins[k]).it.at(-1) === 0) got[k]++; });
    }
    assert.equal(got.reduce((a, b) => a + b, 0), n, `${ways.length} ways: one junk every dropTicks in all`);
    for (const g of got) assert.equal(g, n / ways.length, `${ways.length} ways: an even share`);
  }
});

test('Returns Drop: a backed-up side is passed over and the others share its part; it picks up again when it clears', () => {
  const s = blank();
  lay(s, 10, 7, 'drop');
  lay(s, 11, 7, 'conv', E); // east: a dead end that fills up
  lay(s, 9, 7, 'conv', W);
  lay(s, 8, 7, 'bin');
  lay(s, 10, 8, 'conv', S);
  lay(s, 10, 9, 'bin');
  // A belt pointing into the drop gets nothing, and a belt running past its side takes from it.
  lay(s, 10, 6, 'conv', S);
  run(s, 40 * dropTicks(0));
  assert.equal(at(s, 11, 7).it.length / 2, 3, 'east is full (one tile holds three)');
  assert.equal(at(s, 10, 6).it.length, 0, 'the belt pointing into it gets nothing');
  const t0 = s.back.filter((p) => p && p.k === 'bin').length;
  assert.equal(t0, 2);
  // Both open ways keep getting junk, at the drop's full rate between them.
  let w = 0, south = 0;
  for (let t = 0; t < 20 * dropTicks(0); t++) {
    stepBack(s);
    if (at(s, 9, 7).it.at(-1) === 0) w++;
    if (at(s, 10, 8).it.at(-1) === 0) south++;
  }
  assert.equal(w + south, 20);
  assert.equal(w, 10);
  // East clears (a bin at its end): it gets its share again.
  lay(s, 12, 7, 'bin');
  run(s, 4 * dropTicks(0));
  let e = 0;
  for (let t = 0; t < 30 * dropTicks(0); t++) { stepBack(s); if (at(s, 11, 7).it.at(-1) === 0) e++; }
  assert.equal(e, 10, 'a third again');
  // Beside a belt running past it: side-loaded (the belt has a feeder behind it, so a merge).
  const m = blank();
  lay(m, 10, 7, 'drop');
  row(m, 8, 12, 8, E);
  assert.equal(beltShape(m, 8 * m.w + 10), 0);
  run(m, 3 * dropTicks(0));
  assert.ok(codes(m).length >= 2, 'junk on the passing belt');
  assert.ok(m.back[8 * m.w + 10].it.length + m.back[8 * m.w + 11].it.length + m.back[8 * m.w + 12].it.length >= 1);
});

test('Returns Drop: a machine right beside it is fed straight from it', () => {
  const s = blank();
  lay(s, 10, 7, 'drop');
  lay(s, 11, 7, 'still', E);
  lay(s, 12, 7, 'bin');
  run(s, 20 * dropTicks(0));
  const p = at(s, 11, 7);
  assert.ok(p.n > 0 || p.t > 0, 'the still has junk');
  assert.equal(codes(s).length, 0, 'nothing on belts');
});

test('a part laid on a plain belt replaces it, for its price less what the belt cost (0.4.01)', () => {
  const s = blank();
  addPlayer(s, 'Steve');
  s.phase = 'build';
  const cash = () => s.players[0].cash;
  // A belt line east, carrying junk; a Splitter dropped into the middle of it keeps it flowing.
  row(s, 3, 9, 5, E);
  lay(s, 10, 5, 'bin');
  lay(s, 6, 6, 'conv', S); lay(s, 6, 7, 'bin');
  at(s, 6, 5).it.push(JUNK, 50);
  at(s, 6, 5).o = 1; // Steve's belt: anyone may replace it
  let c0 = cash();
  const ev = [];
  assert.equal(canPlaceBack(s, 'split', 6, 5, 0, E), null);
  assert.deepEqual(applyCommand(s, 0, { c: 'place', k: 'split', x: 6, y: 5, d: E, f: 1 }, ev), { ok: true });
  assert.deepEqual(ev, [{ e: 'placed', k: 'split', x: 6, y: 5, d: E, by: 0, f: 1 }]);
  assert.equal(c0 - cash(), BUILD.split.cost - BUILD.conv.cost);
  const sp = at(s, 6, 5);
  assert.equal(sp.k, 'split');
  assert.equal(sp.o, 0);
  assert.equal(sp.c, undefined, 'spent: the belt and the difference, which is just its price');
  assert.equal(sp.h, JUNK, 'it took the front item in its hand');
  let east = 0, south = 0;
  for (let t = 0; t < 30 * TICK_HZ; t++) {
    if (wants(s, idx(s, 3, 5), JUNK, E)) give(s, idx(s, 3, 5), JUNK, E);
    stepBack(s);
    if (at(s, 7, 5).it.at(-1) === 0) east++;
    if (at(s, 6, 6).it.at(-1) === 0) south++;
  }
  assert.ok(east > 20 && south > 20, `flow continues through it both ways (${east}, ${south})`);
  // Sold back: the usual share of everything spent on that tile.
  c0 = cash();
  applyCommand(s, 1, { c: 'remove', x: 6, y: 5, f: 1 });
  assert.equal(cash() - c0, Math.floor(BUILD.split.cost * TUNE.sellBack));

  // An Overpass keeps the belt's items on its lane.
  const o = blank();
  o.phase = 'build';
  col(o, 4, 2, 8, S);
  at(o, 4, 5).it.push(C11, 150, C21, 40);
  assert.ok(applyCommand(o, 0, { c: 'place', k: 'over', x: 4, y: 5, f: 1 }).ok);
  assert.deepEqual(at(o, 4, 5).b, [C11, 150, C21, 40]);
  assert.deepEqual(at(o, 4, 5).a, []);
  // A machine over a belt: the belt goes, the machine works.
  const m = blank();
  m.phase = 'build';
  row(m, 3, 9, 5, E);
  const before = m.players[0].cash;
  assert.ok(applyCommand(m, 0, { c: 'place', k: 'cannery', x: 6, y: 5, d: E, f: 1 }).ok);
  assert.equal(before - m.players[0].cash, BUILD.cannery.cost - BUILD.conv.cost);
  assert.equal(at(m, 6, 5).k, 'cannery');
  // Short by the difference: refused, nothing changes; a card's belt price counts.
  const p = blank();
  p.phase = 'build';
  lay(p, 5, 5, 'conv', E).c = 5; // (a belt bought dearer: $5 spent)
  p.players[0].cash = BUILD.over.cost - 5 - 1;
  assert.equal(canPlaceBack(p, 'over', 5, 5, 0), 'cash');
  const was = JSON.stringify(p);
  assert.equal(applyCommand(p, 0, { c: 'place', k: 'over', x: 5, y: 5, f: 1 }).why, 'cash');
  assert.equal(JSON.stringify(p), was);
  p.players[0].cash += 1;
  assert.ok(applyCommand(p, 0, { c: 'place', k: 'over', x: 5, y: 5, f: 1 }).ok);
  assert.equal(p.players[0].cash, 0);
  assert.equal(at(p, 5, 5).c ?? BUILD.over.cost, BUILD.over.cost, 'five on the belt, ten more: spent in all');
  // Anything that is not a plain belt still refuses: a drop, a Bundler (0.5; a Dumbwaiter until then).
  lay(p, 7, 5, 'drop');
  lay(p, 8, 5, 'bundle', E);
  p.players[0].cash = 1e6;
  for (const [x, k] of [[5, 'split'], [7, 'split'], [8, 'still']]) assert.equal(canPlaceBack(p, k, x, 5, 0), 'occupied', `${k} on ${x}`);
});

test('Clearance Bin: pays binPay by tier for supplies, shared like income; nothing for junk', () => {
  const s = blank();
  addPlayer(s, 'Steve');
  for (const p of s.players) p.cash = 100;
  lay(s, 5, 5, 'bin', 0, 1);
  const i = 5 * s.w + 5;
  for (const d of [E, S, W, N]) assert.equal(wants(s, i, JUNK, d), true, 'from any side');
  assert.equal(give(s, i, JUNK, E), true);
  assert.deepEqual(s.players.map((p) => p.cash), [100, 100]);
  assert.deepEqual(BACK.binPay, [0, 0.2, 0.5, 1, 2], 'doubled in 0.4.01');
  give(s, i, itemCode(1, 4), N); // Platinum: $2, split two ways
  give(s, i, itemCode(3, 3), W); // Premium: $1
  assert.deepEqual(s.players.map((p) => p.cash), [101.5, 101.5]);
  assert.equal(s.players[1].all.earned, 3, 'credited to its owner');
  // Through a belt, with the event.
  row(s, 1, 4, 5, E);
  at(s, 1, 5).it = [itemCode(2, 2), 100];
  const ev = run(s, 60);
  assert.deepEqual(ev, [{ e: 'binned', i, v: BACK.binPay[2], by: 1 }]);
});

test('a ring of belts keeps circulating without losing or making items', () => {
  const s = blank();
  // A 6 x 4 ring, clockwise.
  row(s, 5, 10, 3, E); col(s, 11, 3, 6, S); row(s, 6, 11, 7, W); col(s, 5, 4, 7, N);
  lay(s, 11, 3, 'conv', S); lay(s, 11, 7, 'conv', W); lay(s, 5, 7, 'conv', N); lay(s, 5, 3, 'conv', E);
  // A few items with their own numbers, packed tight on two tiles.
  at(s, 6, 3).it = [101, 200, 102, 120, 103, 40];
  at(s, 8, 7).it = [104, 200, 105, 120];
  const before = codes(s);
  const path = [];
  for (let t = 0; t < 120 * TICK_HZ; t++) {
    stepBack(s);
    checkGaps(s);
    const where = s.back.findIndex((p) => p && p.it && p.it.includes(101));
    if (path[path.length - 1] !== where) path.push(where);
  }
  assert.deepEqual(codes(s), before, 'the same items, no more, no fewer');
  // It went round several times (20 tiles round, two tiles a second: 12 laps in 120 s, less for
  // the corners and the break in the ring).
  assert.ok(path.length > 20 * 6, `${path.length} tiles visited`);
  // One item alone moves exactly one step a tick everywhere, corners and the ring's break included:
  // on a new tile it is at its overshoot, never a step further and never jumping to the middle.
  for (const p of s.back) if (p && p.it) p.it.length = 0;
  at(s, 6, 3).it = [101, 0];
  let was = null;
  for (let t = 0; t < 30 * TICK_HZ; t++) {
    stepBack(s);
    const i = s.back.findIndex((p) => p && p.it && p.it.length);
    const pos = s.back[i].it[1];
    if (was && was.i === i) assert.equal(pos, was.pos + STEP, `tick ${t}`);
    else if (was) assert.equal(pos, was.pos + STEP - SUB, `tick ${t}: onto tile ${i}`);
    was = { i, pos };
  }
});

/** A clockwise square ring of belts with its top-left corner at (x0, y0), n tiles a side; its tiles in flow order. */
function ring(s, x0, y0, n) {
  const path = [];
  for (let x = x0; x < x0 + n - 1; x++) path.push([x, y0, E]);
  for (let y = y0; y < y0 + n - 1; y++) path.push([x0 + n - 1, y, S]);
  for (let x = x0 + n - 1; x > x0; x--) path.push([x, y0 + n - 1, W]);
  for (let y = y0 + n - 1; y > y0; y--) path.push([x0, y, N]);
  for (const [x, y, d] of path) lay(s, x, y, 'conv', d);
  return path.map(([x, y]) => y * s.w + x);
}

/** Where every numbered item is: code -> [tile, pos, row], or [tile, -1, -1] in a hand. */
function where(s) {
  const m = new Map();
  s.back.forEach((p, i) => {
    if (!p) return;
    if (p.it) for (const [row, it] of [p.it, p.it2].entries()) for (let k = 0; k < it.length; k += 2) m.set(it[k], [i, it[k + 1], row]);
    if (p.h) m.set(p.h, [i, -1, -1]);
  });
  return m;
}

test('a completely full ring of belts circulates at full speed, every item a step a tick', () => {
  const s = blank();
  const tiles = ring(s, 4, 3, 5); // 16 tiles
  assert.equal(tiles.length, 16);
  let code = 100;
  for (const i of tiles) s.back[i].it = [code++, END, code++, END - GAP, code++, END - 2 * GAP];
  const before = codes(s);
  assert.equal(before.length, 48);
  const along = (i, pos) => tiles.indexOf(i) * SUB + pos;
  const lap = tiles.length * SUB;
  let was = where(s);
  for (let t = 0; t < 40 * TICK_HZ; t++) {
    stepBack(s);
    checkGaps(s);
    const now = where(s);
    for (const [c, [i, pos]] of now) {
      const [i0, p0] = was.get(c);
      assert.equal((along(i, pos) - along(i0, p0) + lap) % lap, STEP, `tick ${t}: item ${c}`);
    }
    was = now;
  }
  assert.deepEqual(codes(s), before);
});

test('a Splitter at the break of a ring passes nothing on in the tick it gets it; a ring jammed there keeps every item and runs again', () => {
  // The Splitter faces north and is the ring's lowest tile; the ring leaves by its right-hand way
  // (east), runs round clockwise and comes back up into it from below.
  const s = blank();
  lay(s, 4, 3, 'split', N);
  row(s, 5, 7, 3, E); col(s, 8, 3, 6, S); row(s, 5, 8, 7, W); col(s, 4, 4, 7, N);
  lay(s, 8, 3, 'conv', S); lay(s, 8, 7, 'conv', W); lay(s, 4, 7, 'conv', N);
  const feeder = 4 * s.w + 4, out = 3 * s.w + 5, split = 3 * s.w + 4;
  let code = 200;
  for (const [x, y] of [[5, 3], [8, 4], [8, 6], [6, 7], [4, 6], [4, 5], [4, 4]]) at(s, x, y).it = [code++, END, code++, END - GAP];
  const before = codes(s);
  let was = where(s);
  const throughSplit = () => {
    let n = 0;
    for (let t = 0; t < 30 * TICK_HZ; t++) {
      stepBack(s);
      checkGaps(s);
      const now = where(s);
      for (const [c, [i]] of now) {
        const [i0] = was.get(c);
        // Off the feeder belt into the hand, then a tick later onto the way out: never both at once.
        if (i === out && i0 !== out) { assert.equal(i0, split, `tick ${t}: item ${c} came from the hand`); n++; }
        if (i === split && i0 !== split) assert.equal(i0, feeder);
      }
      was = now;
    }
    return n;
  };
  assert.ok(throughSplit() > 50, 'it circulates');
  assert.deepEqual(codes(s), before);
  // Jam it: the belt after the Splitter turned to face it head on.
  at(s, 5, 3).d = W;
  s.backVer++;
  run(s, 30 * TICK_HZ);
  assert.deepEqual(codes(s), before, 'jammed, nothing lost or made');
  const stuck = JSON.stringify(s.back);
  run(s, 1);
  assert.equal(JSON.stringify(s.back), stuck, 'and nothing moves');
  // Turned back: it runs again.
  at(s, 5, 3).d = E;
  s.backVer++;
  was = where(s);
  assert.ok(throughSplit() > 50, 'it circulates again');
  assert.deepEqual(codes(s), before);
});

test('commands on The Back: price, sell-back, walls, occupied tiles, belt over belt, backVer', () => {
  const s = createGame({ map: { design: 'warehouse', size: 's' } });
  addPlayer(s, 'Dave');
  addPlayer(s, 'Steve');
  const cash = s.players[0].cash;
  const wall = s.tiles.indexOf('#');
  // The Back's parts are not shop-floor buildings, and shop-floor buildings do not go in The Back.
  assert.equal(canPlace(s, 'conv', 5, 5, 0), 'kind');
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'conv', x: 5, y: 5 }).why, 'kind');
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'sprinkler', x: 5, y: 5, f: 1 }).why, 'kind');
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'conv', x: 5, y: 5, f: 2 }).why, 'bad');
  // Walls go all the way down; tills and entrances have open floor under them.
  assert.equal(canPlaceBack(s, 'conv', wall % s.w, (wall / s.w) | 0, 0), 'bounds');
  const till = s.tiles.indexOf('T');
  assert.equal(canPlaceBack(s, 'conv', till % s.w, (till / s.w) | 0, 0), null);
  const v0 = s.backVer;
  const ev = [];
  assert.deepEqual(applyCommand(s, 0, { c: 'place', k: 'conv', x: 5, y: 5, d: S, f: 1 }, ev), { ok: true });
  assert.deepEqual(ev, [{ e: 'placed', k: 'conv', x: 5, y: 5, d: S, by: 0, f: 1 }]);
  assert.equal(s.players[0].cash, cash - BUILD.conv.cost);
  assert.ok(s.backVer > v0);
  assert.ok(s.phaseT > 0, 'the first thing placed starts the build timer, on either floor');
  assert.equal(s.grid[5 * s.w + 5], 0, 'the shop floor above is untouched');
  // (From stage 3 to 0.4.04 a security building needed the tile below clear for its Dumbwaiter;
  // since 0.5 neither floor blocks the other.)
  assert.equal(canPlace(s, 'sprinkler', 5, 5, 0), null, 'security goes over a Back part');
  assert.equal(canPlace(s, 'crate', 5, 5, 0), null, 'and so does a crate');
  // (Anything but a plain belt is occupied: 0.4.01 lets a part replace a belt, below.)
  assert.ok(applyCommand(s, 0, { c: 'place', k: 'bin', x: 9, y: 9, f: 1 }).ok);
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'split', x: 9, y: 9, f: 1 }).why, 'occupied');
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'conv', x: 9, y: 9, f: 1 }).why, 'occupied');
  applyCommand(s, 0, { c: 'remove', x: 9, y: 9, f: 1 });
  s.players[0].cash = cash - BUILD.conv.cost;
  // A belt on a belt turns it, free.
  const v1 = s.backVer;
  assert.equal(applyCommand(s, 1, { c: 'place', k: 'conv', x: 5, y: 5, d: E, f: 1 }).turned, true);
  assert.equal(at(s, 5, 5).d, E);
  assert.equal(s.players[1].cash, cash);
  assert.ok(s.backVer > v1);
  // Turning, by anyone; a bin does not turn.
  applyCommand(s, 1, { c: 'rotate', x: 5, y: 5, f: 1 });
  assert.equal(at(s, 5, 5).d, S);
  applyCommand(s, 0, { c: 'place', k: 'bin', x: 6, y: 5, f: 1 });
  assert.equal(applyCommand(s, 0, { c: 'rotate', x: 6, y: 5, f: 1 }).why, 'empty');
  // Sold back by anyone; the money goes to whoever paid.
  applyCommand(s, 0, { c: 'place', k: 'intern', x: 7, y: 5, d: E, f: 1 });
  const before = s.players[0].cash;
  const v2 = s.backVer;
  assert.equal(applyCommand(s, 1, { c: 'remove', x: 7, y: 5, f: 1 }).ok, true);
  assert.equal(s.players[0].cash, before + Math.floor(BUILD.intern.cost * TUNE.sellBack));
  assert.equal(at(s, 7, 5), 0);
  assert.ok(s.backVer > v2);
  assert.equal(applyCommand(s, 0, { c: 'remove', x: 7, y: 5, f: 1 }).why, 'empty');
  // Not without the money; nothing in the lobby or when paused.
  s.players[0].cash = 1;
  assert.equal(applyCommand(s, 0, { c: 'place', k: 'split', x: 8, y: 5, f: 1 }).why, 'cash');
  s.pause = { by: 0 };
  assert.equal(canPlaceBack(s, 'conv', 8, 5, 1), 'paused');
  delete s.pause;
  // Every Back kind may be bought (all but the drop) and has a price and a name.
  for (const k of ['conv', 'split', 'over', 'intern', 'bin']) assert.equal(canPlaceBack(s, k, 9, 9, 1), null, k);
  assert.deepEqual([BUILD.conv.cost, BUILD.split.cost, BUILD.over.cost, BUILD.intern.cost, BUILD.bin.cost], [2, 15, 15, 20, 20]);
});

/**
 * The way a line from the Returns Drop on tile i is laid out in these tests: toward the store's
 * middle from top to bottom, else the next open way (the facing drops had until 0.4.01; since then
 * a drop deals out to all four sides, so any open side works).
 */
function dropWay(s, i) {
  const x = i % s.w, y = (i / s.w) | 0;
  const down = y * 2 < s.h - 1 ? 1 : 3, across = x * 2 < s.w - 1 ? 0 : 2;
  for (const d of [down, across, (across + 2) & 3, (down + 2) & 3]) {
    const fx = x + [1, 0, -1, 0][d], fy = y + [0, 1, 0, -1][d];
    if (fx >= 0 && fy >= 0 && fx < s.w && fy < s.h && s.tiles[fy * s.w + fx] !== '#') return d;
  }
  return down;
}

/** A busy Back on a real map: drops, belts, a splitter, an overpass, an intern and bins. */
function busy() {
  const s = createGame({ seed: 7, map: { design: 'warehouse', size: 's' } });
  addPlayer(s, 'Dave');
  const send = (k, x, y, d) => assert.equal(applyCommand(s, 0, { c: 'place', k, x, y, d, f: 1 }).ok, true, `${k} at ${x},${y}`);
  const drops = [];
  s.back.forEach((p, i) => { if (p) drops.push(i); });
  // From each drop, a belt two tiles on, then a splitter into two bins (in front and to its left).
  // (Three of them: since 0.5 a store has half as many drops again, and the patterns of two of
  // these would run into each other.)
  for (const i of drops.slice(0, 3)) {
    const p = { d: dropWay(s, i) };
    const dx = [1, 0, -1, 0][p.d], dy = [0, 1, 0, -1][p.d];
    let x = i % s.w, y = (i / s.w) | 0;
    for (let n = 0; n < 2; n++) { x += dx; y += dy; send('conv', x, y, p.d); }
    x += dx; y += dy; send('split', x, y, p.d);
    send('bin', x + dx, y + dy);
    send('bin', x + dy, y - dx);
  }
  // And an overpass crossing with an intern, fed by hand below.
  for (let x = 2; x <= 8; x++) if (x !== 5) send('conv', x, 9, E);
  send('over', 5, 9);
  send('bin', 9, 9);
  for (let y = 6; y <= 12; y++) if (y !== 9) send('conv', 5, y, S);
  send('intern', 5, 13, S);
  send('bin', 5, 14);
  s.players[0].cash = 1000;
  // (Its drops at cash level 5, a piece every 1.55 s, about what level 0 gave until 0.5's balance
  // made drops slower, so that its belts always carry something.)
  for (const i of drops) s.back[i].lv = 5;
  for (let t = 0; t < 200; t++) {
    if (t % 7 === 0) give(s, 9 * s.w + 2, C23, E);
    if (t % 5 === 0) give(s, 6 * s.w + 5, C12, S);
    step(s);
  }
  return s;
}

test('a busy Back survives a copy through JSON and plays on identically; the checksum sees its items', () => {
  const s = busy();
  assert.ok(codes(s).length > 10, `${codes(s).length} items about`);
  const copy = JSON.parse(JSON.stringify(s));
  assert.deepEqual(copy, s);
  for (let t = 0; t < 400; t++) { step(s); step(copy); }
  assert.equal(JSON.stringify(copy), JSON.stringify(s));
  assert.equal(checksum(copy), checksum(s));
  // One item one unit along, or one item of another kind: a different checksum.
  const lane = s.back.find((p) => p && p.it && p.it.length);
  const was = checksum(s);
  lane.it[1] -= 1;
  assert.notEqual(checksum(s), was);
  lane.it[1] += 1;
  lane.it[0] += 1;
  assert.notEqual(checksum(s), was);
  lane.it[0] -= 1;
  assert.equal(checksum(s), was);
  // The same item on another tile (moved to an empty belt, same position).
  const i = s.back.indexOf(lane), other = s.back.findIndex((p, j) => p && p.k === 'conv' && !p.it.length && j !== i);
  assert.ok(other >= 0);
  s.back[other].it.push(...lane.it.splice(0, 2));
  assert.notEqual(checksum(s), was, 'the same item on another tile');
  lane.it.unshift(...s.back[other].it.splice(0, 2));
  assert.equal(checksum(s), was);
  // The parts' own numbers: a Splitter's hand and turn, an Intern's hand and timer, a drop's timer and level.
  const change = (k, f) => {
    const p = s.back.find((q) => q && q.k === k);
    const saved = { ...p };
    p[f] = (p[f] | 0) + 1;
    assert.notEqual(checksum(s), was, `${k}.${f}`);
    Object.assign(p, saved);
    if (!(f in saved)) delete p[f];
    assert.equal(checksum(s), was);
  };
  for (const [k, f] of [['split', 'h'], ['split', 'r'], ['intern', 'h'], ['intern', 't'], ['drop', 't'], ['drop', 'lv'],
    // (0.4.01: who owns a part and what was spent on it.)
    ['conv', 'o'], ['conv', 'c'], ['split', 'c'], ['drop', 'r']]) change(k, f);
  // And a shop building's spent amount where it has one (0.4.01).
  const g = createGame({ seed: 2 });
  addPlayer(g, 'Dave');
  applyCommand(g, 0, { c: 'place', k: 'sprinkler', x: 5, y: 5 });
  const sum = checksum(g);
  g.grid[5 * g.w + 5].c = 72;
  assert.notEqual(checksum(g), sum, 'a sprinkler bought for less');
});

test('step runs The Back in the build pause and in sales events; opening early does not run it ahead (0.4)', () => {
  const s = blank();
  s.phase = 'build';
  lay(s, 2, 5, 'drop', E);
  row(s, 3, 6, 5, E);
  lay(s, 7, 5, 'bin');
  // Nothing runs before the first build; placing on The Back starts the clock like anything else.
  step(s);
  assert.equal(at(s, 2, 5).t, dropTicks(0));
  applyCommand(s, 0, { c: 'place', k: 'conv', x: 3, y: 9, d: E, f: 1 });
  for (let t = 0; t < dropTicks(0); t++) step(s);
  assert.deepEqual(codes(s), [JUNK]);
  // Opening the doors early just opens them: The Back is exactly as it was (the time skipped is
  // given up), and runs on from there in the sales event.
  assert.ok(s.phaseT > 1);
  const twin = JSON.parse(JSON.stringify(s.back));
  const ev = [];
  applyCommand(s, 0, { c: 'start' }, ev);
  assert.equal(s.phase, 'wave');
  assert.deepEqual(s.back, twin);
  assert.ok(!ev.some((e) => e.e === 'early' || e.e === 'binned'));
  const drop = at(s, 2, 5).t;
  step(s);
  assert.equal(at(s, 2, 5).t, drop - 1, 'and it runs during the event');
});

test('speed: the largest store with thousands of belt tiles full of items', () => {
  const s = createGame({ map: { design: 'warehouse', size: 'titan' } });
  let t = '';
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) t += x === 0 || y === 0 || x === s.w - 1 || y === s.h - 1 ? '#' : '.';
  s.tiles = t;
  s.back.fill(0);
  // A snake over every other row, each full: three items a row, six a tile (0.4.03), into a bin.
  let belts = 0;
  for (let y = 1; y < s.h - 2; y += 2) {
    const east = ((y - 1) / 2) % 2 === 0;
    for (let x = 1; x < s.w - 1; x++) { lay(s, x, y, 'conv', east ? E : W); belts++; }
    // The turn down to the next row at the far end.
    lay(s, east ? s.w - 2 : 1, y, 'conv', S);
    lay(s, east ? s.w - 2 : 1, y + 1, 'conv', S);
    belts++;
  }
  for (const p of s.back) if (p && p.k === 'conv') { p.it = [C11, END, C11, END - GAP, C11, END - 2 * GAP]; p.it2 = [C12, END, C12, END - GAP, C12, END - 2 * GAP]; }
  const last = s.back.findLastIndex((p) => p && p.k === 'conv');
  lay(s, (last % s.w) + 1, (last / s.w) | 0, 'bin');
  stepBack(s); // (works out the order once)
  const n = 300;
  const t0 = performance.now();
  for (let k = 0; k < n; k++) stepBack(s);
  const ms = (performance.now() - t0) / n;
  console.log(`  The Back: ${belts} belt tiles, ${codes(s).length} items: ${ms.toFixed(3)} ms a tick`);
  assert.ok(belts > 3000);
  assert.ok(ms < 5, `${ms} ms a tick`);
});
