// Tests for where the Returns Drops stand (0.5): half as many again as before, all in the store's
// obstacles (shelves, furniture, parked cars, inside walls; the outer wall where those run out), so
// none takes open floor. The placement is makeDrops in src/sim/maps.js. test/back.test.js pins every
// drop on every design and size; a new game's drops reaching The Back is tested there too.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMap, makeDrops, loadingBays, MAP_DESIGNS, MAP_SIZES } from '../src/sim/maps.js';

/**
 * How many drops each size had before 0.5 (one per Loading Bay patch of the old marked floor), the
 * same on every design and for any number of entrances, except the biggest Strip Mall, which had 12.
 * Recorded from 0.4.04.
 */
const OLD_COUNT = { xs: 2, s: 3, m: 3, l: 4, xl: 6, xxl: 7, huge: 9, titan: 11 };
const oldCount = (design, size) => (design === 'horseshoe' && size === 'titan' ? 12 : OLD_COUNT[size]);

/** Every design, size and number of entrances the game offers, with its map and drops (made once). */
let stores = null;
function everyStore() {
  if (stores) return stores;
  stores = [];
  for (const design of Object.keys(MAP_DESIGNS)) {
    for (const size of Object.keys(MAP_SIZES)) {
      for (let slots = 1; slots <= 7; slots++) {
        const m = makeMap(design, size, slots);
        const drops = makeDrops(m.w, m.h, m.tiles, m.doors, design).map(({ i }) => i);
        stores.push({ design, size, slots, m, drops, key: `${design}/${size}/${slots}` });
      }
    }
  }
  return stores;
}

/** The tiles beside tile i, N, E, S and W, inside the map. */
function around(m, i) {
  const x = i % m.w, y = (i / m.w) | 0, out = [];
  if (y > 0) out.push(i - m.w);
  if (x < m.w - 1) out.push(i + 1);
  if (y < m.h - 1) out.push(i + m.w);
  if (x > 0) out.push(i - 1);
  return out;
}

test('the old rule still gives the drop counts recorded before 0.5', () => {
  for (const { design, size, m, key } of everyStore()) {
    assert.equal(loadingBays(m.w, m.h, m.tiles, m.doors, design).length, oldCount(design, size), key);
  }
});

test('every store has half as many drops again as before 0.5, rounded up', () => {
  for (const { design, size, drops, key } of everyStore()) {
    assert.equal(drops.length, Math.ceil(oldCount(design, size) * 1.5), key);
  }
  // (Spelt out for the common sizes: 2 become 3, 3 become 5, 4 become 6.)
  const count = (design, size) => { const m = makeMap(design, size); return makeDrops(m.w, m.h, m.tiles, m.doors, design).length; };
  assert.equal(count('warehouse', 'xs'), 3);
  assert.equal(count('warehouse', 's'), 5);
  assert.equal(count('showroom', 'l'), 6);
});

test('every drop stands on an obstacle with plain floor beside it, never only tills or entrances, one to a tile', () => {
  for (const { m, drops, key } of everyStore()) {
    assert.equal(new Set(drops).size, drops.length, `${key}: no two drops on one tile`);
    for (const i of drops) {
      assert.ok(Number.isInteger(i) && i >= 0 && i < m.w * m.h, `${key}: tile ${i} on the map`);
      assert.equal(m.tiles[i], '#', `${key}: tile ${i} is an obstacle`);
      const open = around(m, i).filter((j) => m.tiles[j] !== '#');
      assert.ok(open.some((j) => m.tiles[j] === '.'), `${key}: tile ${i} has plain floor beside it, not only tills or entrances`);
    }
  }
});

test('the drops are the same every time, listed by tile index', () => {
  for (const { design, m, drops, key } of everyStore()) {
    const again = makeDrops(m.w, m.h, m.tiles, m.doors, design).map(({ i }) => i);
    assert.deepEqual(again, drops, key);
    assert.deepEqual([...drops].sort((a, b) => a - b), drops, `${key}: in tile order`);
  }
});

test('drops are kept at least three tiles apart, so no two share a tile beside them', () => {
  for (const { m, drops, key } of everyStore()) {
    for (let a = 0; a < drops.length; a++) {
      for (let b = a + 1; b < drops.length; b++) {
        const dx = Math.abs((drops[a] % m.w) - (drops[b] % m.w)), dy = Math.abs(((drops[a] / m.w) | 0) - ((drops[b] / m.w) | 0));
        assert.ok(Math.max(dx, dy) >= 3, `${key}: drops ${drops[a]} and ${drops[b]}`);
      }
    }
  }
});

test('every place that had a drop before 0.5 still has one a few steps away', () => {
  for (const { design, m, drops, key } of everyStore()) {
    for (const { i: o } of loadingBays(m.w, m.h, m.tiles, m.doors, design)) {
      // Steps over anything but obstacles from the old spot, to the new drops (on obstacles).
      const dist = new Array(m.w * m.h).fill(Infinity);
      dist[o] = 0;
      const q = [o];
      for (let k = 0; k < q.length; k++) {
        for (const n of around(m, q[k])) {
          if (dist[n] !== Infinity) continue;
          dist[n] = dist[q[k]] + 1;
          if (m.tiles[n] !== '#') q.push(n);
        }
      }
      const near = Math.min(...drops.map((i) => dist[i]));
      assert.ok(near <= 8, `${key}: the drop that was on tile ${o} is ${near} steps from the nearest now`);
    }
  }
});

test('stores full of shelves, cars or inside walls keep their drops off the outer wall', () => {
  for (const { design, m, drops, key } of everyStore()) {
    if (design !== 'aisles' && design !== 'carpark' && design !== 'corridors') continue;
    const edge = drops.filter((i) => { const x = i % m.w, y = (i / m.w) | 0; return x === 0 || y === 0 || x === m.w - 1 || y === m.h - 1; });
    // (The smallest Car Park with few entrances open puts one there: its first Loading Bay was
    // nearer the wall than any car.)
    assert.ok(edge.length <= 1, `${key}: drops on the outer wall: ${edge.join(' ')}`);
  }
});
