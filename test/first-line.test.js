// 0.5.02, the owner after a four-player game on phones: "The Back's Machines didn't have sufficient
// descriptions on the phone to say what they were going to do (maybe more buildings were like this).
// It was unclear that the Still, Cannery, Spooler, and Bender were upgrades, and what they upgraded.
// Make sure that part of the description is visible on the phone without clicking the arrow."
// Every entry on both build bars has a first line (firstLine in facts.js): one short sentence on what
// it is for, shown on the held tool's card even folded, in its tooltip and on its sheet. And the four
// symbols of what the supplies do, the same on the machines, the sheet and the handbook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILD, TUNE, statsOf, singleSupply, createGame } from '../src/sim/index.js';
import { firstLine, FIRST_LINE_MAX, BAR_TOOLS, fmt } from '../src/content/facts.js';
import { SUPPLIES, SUPPLY_MARKS, partInfo } from '../src/content/supplies.js';
import { BUILD_KEYS, BACK_KEYS, BACK_SHEETS } from '../src/ui/input.js';
import { BAR_TOOL_KEYS } from '../src/ui/buildbar.js';
import { buildingIcon, supplyBadge } from '../src/ui/icons.js';
import { wireLabel, wirePicker, WIRE_CYCLE, wireArrow } from '../src/ui/wiretool.js';

// (Comments taken out: they name classes too.)
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const barJs = readFileSync(new URL('../src/ui/buildbar.js', import.meta.url), 'utf8');
const sheetJs = readFileSync(new URL('../src/ui/touch.js', import.meta.url), 'utf8');

/** True if a rule of the style sheet hides elements of class `cls` (leaving out `:not(...)`). */
function hides(cls) {
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/display:\s*none/.test(body)) continue;
    for (const one of sel.split(',')) if (one.replace(/:not\([^)]*\)/g, '').includes(`.${cls}`)) return true;
  }
  return false;
}

const EVERY = [...BUILD_KEYS, ...BACK_KEYS, ...BAR_TOOL_KEYS];

test('every entry on both build bars, and every tool, has a first line: one short sentence', () => {
  assert.deepEqual(BAR_TOOL_KEYS, BAR_TOOLS, 'the bar has exactly the tools facts.js words');
  for (const k of [...EVERY, 'drop']) {
    const t = firstLine(k);
    assert.ok(t, `${k} has a first line`);
    assert.ok(t.length <= FIRST_LINE_MAX, `${k}: ${t.length} characters, at most ${FIRST_LINE_MAX}: "${t}"`);
    assert.match(t, /^[A-Z].*\.$/, `${k}: a sentence`);
    assert.ok(!/\. [A-Z]/.test(t), `${k}: one sentence: "${t}"`);
  }
  assert.equal(firstLine('nonsense'), '');
  assert.equal(new Set(EVERY.map(firstLine)).size, EVERY.length, 'no two say the same');
});

test("a machine's first line says what it makes and what that does for security, from the rules", () => {
  const machines = BACK_KEYS.filter((k) => BUILD[k].supply);
  assert.deepEqual(machines.sort(), ['bender', 'cannery', 'spooler', 'still']);
  const said = new Set();
  for (const k of machines) {
    const s = SUPPLIES[BUILD[k].supply];
    assert.equal(firstLine(k), `Makes ${s.name}: security holding it ${s.does}.`);
    said.add(s.does);
  }
  assert.equal(said.size, 4, 'four different effects');
  // The effect is the track's: Spite the damage track, Cola speed (only the towers take it: they
  // fire), Cord range, Wire the dads.
  assert.equal(SUPPLIES.dmg.does, 'hits harder');
  assert.equal(SUPPLIES.spd.does, 'fires faster');
  for (const k of Object.keys(BUILD)) if (BUILD[k].up?.spd) assert.ok(BUILD[k].tower, `${k} takes Cola and fires`);
  assert.equal(SUPPLIES.rng.does, 'reaches further');
  assert.equal(SUPPLIES.wire.does, 'turns dads away');
});

test("the security buildings' and the tools' first lines take their numbers from the rules", () => {
  const range = (k) => fmt(statsOf({ k, d: 0 }).range);
  assert.ok(firstLine('sprinkler').includes(`${BUILD.sprinkler.targets} shoppers within ${range('sprinkler')} tiles`));
  assert.ok(firstLine('forklift').includes(`${range('forklift')} tiles`));
  assert.ok(firstLine('railgun').includes(`${range('railgun')} tiles`));
  assert.ok(firstLine('samples').includes(`${range('samples')} tiles`));
  assert.ok(firstLine('salesman').includes(`${range('salesman')} tiles`));
  assert.ok(firstLine('wetfloor').includes(`${Math.round(statsOf({ k: 'wetfloor', d: 0 }).slow * 100)}%`));
  assert.ok(firstLine('remove').includes(`${Math.round(TUNE.sellBack * 100)}%`));
});

test('the first line is shown on a folded card, in the tooltip and on a phone\'s compact sheet', () => {
  // The card and the tooltip put it in a paragraph of its own...
  assert.match(barJs, /h\('p', \{ class: 'bbi-first' \}, firstLine\(k\)\)/);
  assert.match(barJs, /h\('p', \{ class: 'tip-first' \}, firstLine\(k\)\)/);
  // ...which every rule that folds the card leaves showing.
  const folds = css.match(/\.bb-info\.(?:folded|tut-fold) p:not\([^{]*\{ display: none; \}/g) || [];
  assert.ok(folds.length >= 3, 'the folding rules');
  for (const r of folds) assert.ok(r.includes(':not(.bbi-first)'), r);
  assert.ok(!hides('bbi-first'), 'nothing hides it');
  // The sheet: its own line under the heading, for a shop building, a part and a Returns Drop.
  assert.equal((sheetJs.match(/setText\(sheetWhat, firstLine\(/g) || []).length, 3);
  assert.ok(!hides('ts-what'), 'the compact sheet does not hide it');
});

test('the four symbols of what supplies do: on the machines, as badges, and on a bundle', () => {
  assert.deepEqual(Object.keys(SUPPLY_MARKS).sort(), Object.keys(SUPPLIES).sort());
  for (const [track, d] of Object.entries(SUPPLY_MARKS)) {
    assert.match(d, /^M[-\d. MLHVZ]+$/, `${track}: plain path data, for SVG and the canvas alike`);
    const machine = Object.keys(BUILD).find((k) => BUILD[k].supply === track);
    assert.ok(buildingIcon(machine).includes(d), `${machine}'s icon carries the ${track} symbol`);
    const badge = supplyBadge(track);
    assert.ok(badge.includes(d) && badge.includes(SUPPLIES[track].color), `${track}'s badge`);
  }
  assert.equal(supplyBadge('dur'), '', 'nothing for what is not a supply');
  // The sheet's stock and the handbook use the badges; the bundle's slices the same paths.
  assert.match(sheetJs, /supplyBadge\(r\.track\)/);
  const back = readFileSync(new URL('../src/render/back.js', import.meta.url), 'utf8');
  assert.match(back, /new Path2D\(SUPPLY_MARKS\[t\]\)/);
  const book = readFileSync(new URL('../src/ui/handbook.js', import.meta.url), 'utf8');
  assert.match(book, /supplyBadge\(s\.track\)/);
});

test('every part in The Back has a sheet with something to show (so each can be turned in place)', () => {
  for (const k of BACK_KEYS) {
    assert.ok(BACK_SHEETS.has(k), k);
    const info = partInfo({ k, d: 0, it: [], it2: [], a: [], a2: [], b: [], b2: [] }, createGame(), 0);
    assert.ok(info && Array.isArray(info.rows), k);
  }
  const still = partInfo({ k: 'still', d: 0, n: 2, t: 30, out: 0 }, createGame(), 0);
  assert.deepEqual(still.rows.map((r) => r.label), ['Junk waiting', 'Making']);
  assert.equal(still.rows[1].code, singleSupply('dmg', 1));
});

test('the wire picker: "no wire" says so in words, and the lit button is always the direction the wire runs', () => {
  assert.deepEqual(wireLabel(-1), ['NO', 'WIRE']);
  assert.ok(!wireLabel(-1).join(' ').includes('✕'), 'not the cross, which is the sheet\'s close button');
  for (const d of [0, 1, 2, 3]) assert.deepEqual(wireLabel(d), [wireArrow(d)]);
  assert.deepEqual(WIRE_CYCLE, [3, 0, 1, 2, -1], 'north, east, south, west, none');
  assert.deepEqual([3, 0, 1, 2].map(wireArrow), ['↑', '→', '↓', '←']);
});
