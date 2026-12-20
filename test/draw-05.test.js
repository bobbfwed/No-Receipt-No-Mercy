// The drawing and interface of 0.5's Back (work package 3), the parts that run without a browser:
// which hatch frame each tile under security gets and which buildings nothing can feed
// (src/render/hatches.js), a Returns Drop's faces in a wall (src/render/back.js), what a part's sheet
// says (partInfo in src/content/supplies.js), a bundle's name and swatch, the Side Shover's key and
// its flip (src/ui/input.js), and the handbook's words for 0.5 (src/content/facts.js, help.js).
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, addPlayer, applyCommand, supplyCode, singleSupply, BACK, BUILD, TICK_HZ, bundleTicks, bogoTicks,
} from '../src/sim/index.js';
import { hatchLayout, feedAt, wouldBeFed, supplyRoute, SUPPLY_WORDS, internTiles, internBuildings, NO_HATCH, HATCH_DIM, HATCH_ON_BELT, HATCH_ON_BRIDGE } from '../src/render/hatches.js';
import { dropFaces, dropOutlets } from '../src/render/back.js';
import { partInfo, itemName, shortItemName, itemColors, SIDE_KEY, SUPPLIES } from '../src/content/supplies.js';
import { backFacts, howItWorks, bundleText, hatchText } from '../src/content/facts.js';
import { BACK_HOW } from '../src/content/help.js';
import { createInput, HOTKEYS, BACK_HOTKEYS, TOOL_KEYS, PUT_DOWN_KEY, BACK_SHEETS } from '../src/ui/input.js';

const winListeners = new Map();
globalThis.addEventListener ??= (type, fn) => { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push(fn); };
globalThis.removeEventListener ??= () => {};

/** A game in its build pause on the bare default map, with Dave and plenty of cash. */
function game() {
  const s = createGame();
  addPlayer(s, 'Dave');
  s.players[0].cash = 1e6;
  s.phase = 'build';
  return s;
}
const at = (s, x, y) => y * s.w + x;
const put = (s, k, x, y, d = 0, back = true, extra = {}) => {
  const r = applyCommand(s, 0, { c: 'place', k, x, y, d, ...(back ? { f: 1 } : {}), ...extra });
  assert.equal(r.ok, true, `${k} at ${x},${y}: ${r.why}`);
};

test('hatch frames: bright over a belt, on the bridge over an Overpass, dim over anything else', () => {
  const s = game();
  for (let x = 2; x <= 11; x++) put(s, 'conv', x, 5, 0);
  put(s, 'conv', 6, 4, 1); put(s, 'over', 6, 5); put(s, 'conv', 6, 6, 1);
  put(s, 'still', 13, 5, 0);
  put(s, 'sprinkler', 3, 5, 0, false); // over a belt
  put(s, 'forklift', 6, 5, 0, false); // over the Overpass
  put(s, 'sprinkler', 13, 5, 0, false); // over a machine
  put(s, 'forklift', 15, 8, 0, false); // over nothing
  put(s, 'crate', 4, 5, 0, false); // no hatches
  put(s, 'salesman', 10, 4, 0, false); // two by two, half over the belt
  const L = hatchLayout(s);
  assert.equal(L.lane[at(s, 3, 5)], HATCH_ON_BELT);
  assert.equal(L.lane[at(s, 6, 5)], HATCH_ON_BRIDGE);
  assert.equal(L.lane[at(s, 13, 5)], HATCH_DIM);
  assert.equal(L.lane[at(s, 15, 8)], HATCH_DIM);
  assert.equal(L.lane[at(s, 4, 5)], NO_HATCH, 'a Crate Stack has no hatches');
  assert.equal(L.lane[at(s, 2, 5)], NO_HATCH, 'nothing over it');
  assert.deepEqual([L.lane[at(s, 10, 4)], L.lane[at(s, 11, 4)], L.lane[at(s, 10, 5)], L.lane[at(s, 11, 5)]], [HATCH_DIM, HATCH_DIM, HATCH_ON_BELT, HATCH_ON_BELT]);
  // One entry per building, on its anchor, and whether anything can feed it.
  const fedAt = (x, y) => L.fed[L.at[at(s, x, y)]];
  assert.equal(L.anchors.length, 5);
  assert.equal(fedAt(3, 5), 1);
  assert.equal(fedAt(6, 5), 1);
  assert.equal(fedAt(13, 5), 0, 'a machine under it feeds nothing');
  assert.equal(fedAt(15, 8), 0);
  assert.equal(fedAt(10, 4), 1, 'half over a belt is enough');
  assert.equal(L.at[at(s, 11, 4)], -1, 'only the anchor tile has an entry');
  // Cached until either floor changes; an Intern beside the forklift then feeds it.
  assert.equal(hatchLayout(s), L);
  put(s, 'intern', 16, 8, 0);
  const L2 = hatchLayout(s);
  assert.notEqual(L2, L);
  assert.equal(L2.fed[L2.at[at(s, 15, 8)]], 1);
  assert.equal(supplyRoute(s, at(s, 15, 8)), 'intern');
  assert.equal(supplyRoute(s, at(s, 3, 5)), 'belt');
  assert.equal(supplyRoute(s, at(s, 13, 5)), 'none');
  assert.equal(supplyRoute(s, at(s, 4, 5)), null, 'a crate takes no supplies');
  for (const k of ['belt', 'intern', 'both', 'none']) assert.ok(SUPPLY_WORDS[k].length > 20, k);
});

test('the shop floor cue: would a security building be fed where it is held?', () => {
  const s = game();
  for (let x = 2; x <= 6; x++) put(s, 'conv', x, 5, 0);
  put(s, 'intern', 10, 10, 0);
  assert.equal(wouldBeFed(s, 'sprinkler', 4, 5), true, 'a belt under it');
  assert.equal(wouldBeFed(s, 'sprinkler', 4, 7), false);
  assert.equal(wouldBeFed(s, 'forklift', 11, 10), true, 'an Intern beside it');
  assert.equal(wouldBeFed(s, 'salesman', 5, 3), false, 'two by two, just clear of the belt');
  assert.equal(wouldBeFed(s, 'salesman', 5, 4), true, 'its bottom row over the belt');
  assert.equal(wouldBeFed(s, 'crate', 4, 5), null, 'no hatches, no cue');
  assert.equal(wouldBeFed(s, 'wetfloor', 4, 5), null);
  assert.deepEqual(feedAt(s, [at(s, 3, 5), at(s, 4, 5), at(s, 9, 10)]), { belts: 2, bridges: 0, interns: 1 });
});

test("an Intern's reach: his tile and the four beside it, and the security over them", () => {
  const s = game();
  put(s, 'intern', 8, 8, 0);
  put(s, 'sprinkler', 8, 7, 0, false);
  put(s, 'samples', 9, 8, 0, false);
  put(s, 'crate', 7, 8, 0, false);
  put(s, 'forklift', 10, 10, 0, false);
  assert.deepEqual(internTiles(s, at(s, 8, 8)).sort((a, b) => a - b), [at(s, 8, 7), at(s, 7, 8), at(s, 8, 8), at(s, 9, 8), at(s, 8, 9)]);
  assert.equal(internTiles(s, 0).length, 3, 'in a corner, only the tiles on the map');
  assert.deepEqual(internBuildings(s, at(s, 8, 8)), [at(s, 8, 7), at(s, 9, 8)], 'not the crate, not the forklift out of reach');
});

test('a Returns Drop in a wall: a chute door on each face meeting open floor', () => {
  const s = game();
  // A drop in the outer wall faces the floor on one side; one in a lone pillar on all four.
  s.back[at(s, 6, 0)] = { k: 'drop', t: 0, lv: 0, r: 3 };
  assert.equal(dropFaces(s, at(s, 6, 0)), 1 << 1, 'the top wall: only south');
  const t = s.tiles.split('');
  t[at(s, 10, 10)] = '#'; t[at(s, 11, 10)] = '#'; t[at(s, 12, 10)] = '#';
  s.tiles = t.join('');
  s.back[at(s, 11, 10)] = { k: 'drop', t: 0, lv: 0, r: 3 };
  assert.equal(dropFaces(s, at(s, 11, 10)), (1 << 1) | (1 << 3), 'in a run of shelving: the two long sides');
  s.tiles = s.tiles.slice(0, at(s, 12, 10)) + '.' + s.tiles.slice(at(s, 12, 10) + 1);
  assert.equal(dropFaces(s, at(s, 11, 10)), (1 << 0) | (1 << 1) | (1 << 3), 'at the end of the run: three');
  put(s, 'conv', 11, 11, 1);
  assert.equal(dropOutlets(s, at(s, 11, 10)) & dropFaces(s, at(s, 11, 10)), 1 << 1, 'the door with a belt leading away is the open one');
});

test("a part's sheet: a Bundler's hands, what it makes and how long; a BOGO Machine's copies; a Side Shover's side; an Intern's reach", () => {
  const s = game();
  const spite = singleSupply('dmg', 1), cola = singleSupply('spd', 3);
  const b = { k: 'bundle', o: 0, d: 0, h: spite, h2: 0, m: 0, t: 0, out: 0 };
  let info = partInfo(b, s, 0);
  assert.deepEqual(info.rows.slice(0, 2).map((r) => [r.label, r.text]), [['Left hand', 'Store Brand Bottled Spite'], ['Right hand', 'empty']]);
  assert.match(info.rows[2].text, /for an item on each row/);
  b.h2 = cola;
  info = partInfo(b, s, 0);
  assert.equal(info.rows[2].label, 'Next');
  assert.equal(info.rows[2].code, supplyCode(1, 3));
  assert.equal(info.rows[2].text, `Store Brand Bottled Spite + Premium Rage Cola, in ${bundleTicks(s, spite, cola) / TICK_HZ} s`);
  Object.assign(b, { h: 0, h2: 0, m: supplyCode(1, 3), t: 45, out: supplyCode(2, 2) });
  info = partInfo(b, s, 0);
  assert.equal(info.rows[2].text, 'Store Brand Bottled Spite + Premium Rage Cola · 1.5 s left');
  assert.equal(info.rows[3].text, 'Name Brand Bottled Spite + Name Brand Rage Cola');
  for (const n of BACK.bundleSecs.slice(1)) assert.ok(info.note.includes(`${n} s`), `the times from the rules: ${n}`);
  const g = { k: 'bogo', o: 0, d: 0, h: cola, t: 30, cp: 0, cp2: 0 };
  info = partInfo(g, s, 0);
  assert.equal(info.rows[0].text, `Premium Rage Cola · 1 s left of ${bogoTicks(s, cola) / TICK_HZ} s`);
  assert.deepEqual(info.rows.slice(1).map((r) => r.text), ['none waiting', 'none waiting']);
  assert.equal(partInfo({ k: 'shove', d: 0, h: 0, h2: 0, sd: 1 }, s, 0).side, 1);
  assert.equal(partInfo({ k: 'shove', d: 0, h: 0, h2: 0 }, s, 0).side, 0);
  assert.match(partInfo({ k: 'shove', d: 0, sd: 1 }, s, 0).note, /right row/);
  put(s, 'intern', 8, 8, 0);
  put(s, 'sprinkler', 8, 7, 0, false);
  info = partInfo(s.back[at(s, 8, 8)], s, at(s, 8, 8));
  assert.deepEqual(info.rows.map((r) => r.text), ['nothing', 'Pepper Sprinkler']);
  // (0.5.02) Every part has a sheet, so every part can be turned in place: a belt's rows, for one.
  assert.deepEqual(partInfo({ k: 'conv', it: [singleSupply('dmg', 1), 200], it2: [] }, s, 0).rows.map((r) => r.text), ['1 item, Store Brand Bottled Spite in front', 'empty']);
  assert.equal(partInfo({ k: 'drop' }, s, 0), null, 'a Returns Drop has a sheet of its own');
  assert.equal(partInfo(null, s, 0), null);
  assert.deepEqual([...BACK_SHEETS].sort(), Object.keys(BUILD).filter((k) => BUILD[k].back).sort());
  for (const k of BACK_SHEETS) if (k !== 'drop') assert.ok(partInfo({ k, d: 0 }, s, 0), `${k} has rows for its sheet`);
});

test("a bundle's name and swatch: every supply with its own brand", () => {
  const c = supplyCode(4, 1, 3, 2);
  assert.equal(itemName(c), 'Platinum Bottled Spite + Store Brand Rage Cola + Premium Extension Cord + Name Brand Razor Wire');
  assert.equal(shortItemName(c), 'Platinum Spite + Store Brand Cola + Premium Cord + Name Brand Wire');
  assert.equal(shortItemName(1), 'Junk');
  assert.equal(shortItemName(singleSupply('spd', 2)), 'Name Brand Cola');
  assert.equal(itemColors(singleSupply('rng', 1)), SUPPLIES.rng.color);
  assert.equal(itemColors(supplyCode(1, 1)), `conic-gradient(${SUPPLIES.dmg.color} 0% 50%, ${SUPPLIES.spd.color} 50% 100%)`);
  assert.equal(itemColors(1), '#c8924f');
});

test('the Side Shover key: E, clear of every other key', () => {
  assert.equal(SIDE_KEY, 'e');
  const taken = new Set([...HOTKEYS, ...BACK_HOTKEYS, ...Object.values(TOOL_KEYS), PUT_DOWN_KEY, 'w', 'a', 's', 'd', 'p', 'r', 'b', 'f', 'h']);
  assert.ok(!taken.has(SIDE_KEY));
});

/** createInput with stand-ins (as in input-line.test.js); `sent` collects the commands it sends. */
function rig(s) {
  const Z = 30, canvasListeners = new Map();
  const canvas = {
    dataset: {},
    addEventListener(type, fn) { canvasListeners.set(type, fn); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: s.w * Z, height: s.h * Z, right: s.w * Z, bottom: s.h * Z }),
    setPointerCapture() {}, releasePointerCapture() {},
    ownerDocument: { elementFromPoint: () => canvas },
  };
  const renderer = {
    cam: { x: s.w / 2, y: s.h / 2, zoom: Z },
    tileAt(cx, cy) { const x = Math.floor(cx / Z), y = Math.floor(cy / Z); return x >= 0 && y >= 0 && x < s.w && y < s.h ? { x, y } : null; },
    pan() {}, zoomBy() {}, centerOn() {},
  };
  const sent = [];
  const session = { state: s, me: 0, send(c) { sent.push(c); return applyCommand(s, 0, c); }, on: () => () => {}, sendCursor() {} };
  const input = createInput({ canvas, renderer, session });
  const fire = (type, o) => canvasListeners.get(type)({ preventDefault() {}, type, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, ...o });
  const px = (x) => x * Z + Z / 2;
  const mouse = {
    move: (x, y) => fire('pointermove', { clientX: px(x), clientY: px(y) }),
    down: (x, y) => fire('pointerdown', { clientX: px(x), clientY: px(y) }),
    up: (x, y) => fire('pointerup', { clientX: px(x), clientY: px(y), buttons: 0 }),
  };
  const key = (k) => { for (const fn of winListeners.get('keydown') || []) fn({ key: k, code: '', preventDefault() {}, target: {}, repeat: false }); };
  return { input, sent, mouse, key };
}

test('E flips the Side Shover under the mouse, or the one whose sheet is open; held, the side it goes down with', () => {
  const s = game();
  const r = rig(s);
  r.input.setFloor(1);
  r.input.setTool('shove');
  assert.equal(r.input.view().sd, 0);
  r.key('e');
  assert.equal(r.input.side, 1);
  assert.equal(r.input.view().sd, 1, 'the ghost shows it');
  r.mouse.down(5, 5); r.mouse.up(5, 5);
  assert.deepEqual(r.sent.at(-1), { c: 'place', k: 'shove', x: 5, y: 5, d: 0, f: 1, sd: 1 });
  assert.equal(s.back[at(s, 5, 5)].sd, 1, 'put down set to the right row');
  r.key('e');
  r.mouse.down(6, 5); r.mouse.up(6, 5);
  assert.equal(r.sent.at(-1).sd, undefined, 'the left row, as built');
  // With nothing held: the one under the mouse.
  r.input.setTool(null);
  r.mouse.move(5, 5);
  r.key('e');
  assert.deepEqual(r.sent.at(-1), { c: 'side', x: 5, y: 5, f: 1 });
  assert.equal(s.back[at(s, 5, 5)].sd ?? 0, 0, 'flipped back to the left');
  // The mouse elsewhere: the one whose sheet is open.
  r.mouse.down(6, 5); r.mouse.up(6, 5);
  assert.deepEqual(r.input.selected, { x: 6, y: 5 }, 'a Side Shover opens a sheet');
  r.mouse.move(9, 9);
  r.key('e');
  assert.deepEqual(r.sent.at(-1), { c: 'side', x: 6, y: 5, f: 1 });
  assert.equal(s.back[at(s, 6, 5)].sd, 1);
  // Nothing to flip: nothing is sent. And on the shop floor E does nothing.
  r.input.select(null);
  const n = r.sent.length;
  r.key('e');
  r.input.setFloor(0);
  r.mouse.move(5, 5);
  r.key('e');
  assert.equal(r.sent.length, n);
});

// (0.5.02, the owner: a belt should be clicked and turned like other buildings) Every part opens a
// sheet now, a belt and a machine included; empty floor closes it.
test('a click in The Back opens a sheet for any part, a belt and a machine included', () => {
  const s = game();
  put(s, 'conv', 4, 4, 0); put(s, 'bundle', 5, 4, 0); put(s, 'bogo', 6, 6, 0); put(s, 'intern', 8, 8, 0); put(s, 'still', 10, 10, 0);
  const r = rig(s);
  r.input.setFloor(1);
  const click = (x, y) => { r.mouse.down(x, y); r.mouse.up(x, y); return r.input.selected; };
  assert.deepEqual(click(4, 4), { x: 4, y: 4 }, 'a belt');
  assert.deepEqual(click(5, 4), { x: 5, y: 4 });
  assert.deepEqual(click(6, 6), { x: 6, y: 6 });
  assert.deepEqual(click(8, 8), { x: 8, y: 8 });
  assert.deepEqual(click(10, 10), { x: 10, y: 10 }, 'a machine');
  assert.equal(click(12, 12), null, 'empty floor closes it');
});

test("the handbook's words for 0.5: the new parts' numbers from the rules, bundles, hatches, and nothing about Dumbwaiters", () => {
  const bundle = backFacts('bundle').map(([, v]) => v).join(' ');
  for (const n of BACK.bundleSecs.slice(1)) assert.ok(bundle.includes(`${n} s`), `Bundler time ${n}`);
  const bogo = backFacts('bogo').map(([, v]) => v).join(' ');
  for (const n of BACK.bogoSecs.slice(1)) assert.ok(bogo.includes(`${n} s`), `BOGO time ${n}`);
  const shove = backFacts('shove').map(([, v]) => v).join(' ');
  assert.ok(shove.includes(`${SIDE_KEY.toUpperCase()} with the mouse`) && /LEFT ROW \/ RIGHT ROW/.test(shove));
  assert.ok(backFacts('drop').some(([k, v]) => k === 'Where' && /walls, pillars and shelving/.test(v)));
  assert.match(bundleText(), /slice per supply/);
  for (const v of BACK.binPay.slice(1)) assert.ok(bundleText().includes(`$${v.toFixed(2)}`), `bin pay ${v}`);
  for (const k of Object.keys(BUILD).filter((k) => BUILD[k].hatch)) assert.ok(hatchText().includes(BUILD[k].name), k);
  const all = howItWorks().map((s) => s.text).join(' ');
  for (const w of ['Bundler', 'BOGO Machine', 'Side Shover', 'hatch', 'Unpaid Intern', 'shelving', 'bundle']) assert.ok(all.includes(w), w);
  const words = [all, bundleText(), hatchText(), ...Object.values(BACK_HOW).flatMap((h) => [h.does, h.use]), ...['drop', 'conv', 'split', 'shove', 'over', 'intern', 'bundle', 'bogo'].flatMap((k) => backFacts(k).map(([, v]) => v))].join(' ');
  for (const gone of ['Dumbwaiter', 'Rebrander', 'Side Splitter']) assert.ok(!words.includes(gone), gone);
});
