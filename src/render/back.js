// The Back (0.4): drawing the floor under the shop. Its belts look like the shop floor's (the same
// belt sprites, buildings.js), the items riding them glide between ticks, and the other parts are
// ported from the concept pictures the owner approved (docs/mockups/0.4/mockups.js).
//
//   const art = createBackArt();
//   art.setScale(r)                 when the zoom crosses a resolution step (sprites are repainted)
//   art.handle(events, now)         the session's events: a Clearance Bin's pay floats up from it
//   art.draw(ctx, s, vis, F, base, belts, now, floats)  every visible part and item
//   art.drawGhost(ctx, s, k, x, y, d, F, base, belts)   a part as the placement preview shows it
//
// Everything is drawn in world pixels (TILE a tile), like the rest of the renderer. Only the tiles
// in `vis` are visited, and every part and item is a sprite painted once per resolution step, so a
// big Back costs a few drawImage calls a tile.
//
// (0.5, the two floors stop blocking each other) No Dumbwaiters, Rebranders or Side Splitters. New:
// the Bundler (two intakes into a wrapping ring), the BOGO Machine (a copier with a "2 FOR 1" burst,
// one intake, two trays), the Side Shover (a plough blade, the closed row striped, a green arrow along
// the chosen row), bundles (one token sliced per supply, each slice's rim by its brand), Returns
// Drops set into walls (a chute door on each face meeting open floor), and the hatches: a frame on
// every tile under security that takes supplies (hatches.js), each building's gauges, its red wire
// lamp, a "not supplied" mark, and items rising out of The Back as they are taken up (the stocked event).
import {
  BACK, TICK_HZ, beltShape as backShape, overpassDirs, feedsInto, takesFrom, brandAt, itemMask, itemTop, unitsIn,
  stockCap, makeTicks, bundleTicks, bundleOf, wireLive, BUILD,
} from '../sim/index.js';
import { SUPPLIES, stockTracks } from '../content/supplies.js';
import { TILE, INK, C, rr, paint, box, circle, line, label, text, hazard, makeSprite } from './paint.js';
import { drawBeltTile, SP } from './buildings.js';
import { stockMark, useMarks, markRadius, drawMark, drawMarkLamp } from './marks.js';
import { createPaintBudget, createSpriteCache } from './spritecache.js';
import { matchLane, createGlides, ease, progress, glidePoint } from './glide.js';
import { hatchLayout, NO_HATCH, HATCH_DIM, HATCH_ON_BRIDGE } from './hatches.js';

const T = TILE, HALF = T / 2, TAU = Math.PI * 2;
const ROT = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const SUB = BACK.sub, GAP = BACK.gap, STEP = BACK.step, END = BACK.end;
/** How fast The Back's belts run, in tiles a second (2), for their chevrons. */
const SPEED = (STEP * TICK_HZ) / SUB;
/** Sprite box for an item, in world pixels (items are about 14 across, a tier ring 23). */
const ITEM = 24;
/**
 * (0.4.03) A belt has two rows: each runs this far from the belt's centre line, the left row to the
 * left of the way it travels and the right row to the right, on straights and round corners (an
 * inner and an outer curve). The belt's surface is 26 across and its rails 5 more each side.
 */
const ROW_OFF = 7.5;
/**
 * (0.4.03) Items riding a belt (and a Splitter's hand) are drawn at this size, so a branded item's
 * ring (23 across at full size, 15 at this) is no wider than its row: two rows side by side never
 * overlap, and the ring reaches no further out than the rail. Items held up in an Intern's hand or
 * waiting at a machine's front stay full size, and grow or shrink on the way between.
 */
const BELT_K = 0.65;
/** Sprite box for a part: a tile plus room for the Returns Drop's duct and the intern's head. */
const PART = 80;
/** Chevron steps per chevron spacing, as in the belt sprites (buildings.js). */
const PHASES = 8;
/** How far an item rides on a belt in a tick, in world pixels. */
const BELT_PX = (STEP * TILE) / SUB;
/**
 * An item crossing a part (0.4.01: into and out of a Splitter, out of a Returns Drop or a machine)
 * moves this many times belt speed: the rules move it across in a tick or two, so the drawing lags
 * a little behind and catches up, never more than MAX_GLIDE ticks.
 */
const TRANSIT = 1.5, MAX_GLIDE = 12;
/** Where a Splitter holds its item, and where the belt feeding it ends, behind its middle. */
const HOLD_AT = 6, IN_AT = TILE * (1.5 - END / SUB);
/** (0.4.04) The parts with a hand for each row: Side Swapper, Shuffler, and (0.5) Side Shover. */
const TWO = new Set(['swap', 'shuffle', 'shove']);
/** How long a Clearance Bin's "+$" floats, in milliseconds. */
const FLOAT_MS = 1300;

// ---------------------------------------------------------------------------------------------
// Items: returned junk and the four supplies, upright, about 14 world pixels across. A supply's
// tier is a ring round it: none for Store Brand, then bronze, silver and gold.

const TIER_RING = [null, null, '#c98a4b', '#e8ecf0', '#ffc928'];

/** The item drawings, by supply type (0 is junk). Ported from the concept pictures; wire is new. */
const ART = [
  function junk(g) {
    g.beginPath();
    g.moveTo(-7, -4.5); g.lineTo(-3, -6.5); g.lineTo(1, -5); g.lineTo(6.5, -6); g.lineTo(7, -0.5);
    g.lineTo(5.5, 5.5); g.lineTo(0.5, 4.5); g.lineTo(-4, 6); g.lineTo(-7, 3);
    g.closePath();
    g.lineJoin = 'round';
    paint(g, C.cardboard, 1.6);
    g.beginPath();
    g.moveTo(-3, -6.5); g.lineTo(-1, 0); g.lineTo(-4, 6); g.moveTo(-1, 0); g.lineTo(5.5, -1);
    g.strokeStyle = C.cardboardDark; g.lineWidth = 1; g.stroke();
    g.save();
    g.rotate(-0.25);
    rr(g, -1, -4.4, 8, 4.6, 0.8);
    paint(g, C.red, 1);
    g.fillStyle = '#fff';
    g.fillRect(0.3, -2.7, 5.4, 1.2);
    g.restore();
  },
  // 1 Bottled Spite (damage): a red bottle.
  function spite(g) {
    g.beginPath();
    g.moveTo(-1.7, -5); g.lineTo(1.7, -5); g.lineTo(1.7, -3);
    g.quadraticCurveTo(4.6, -2, 4.6, 1); g.lineTo(4.6, 6); g.quadraticCurveTo(4.6, 7.2, 3.4, 7.2);
    g.lineTo(-3.4, 7.2); g.quadraticCurveTo(-4.6, 7.2, -4.6, 6); g.lineTo(-4.6, 1);
    g.quadraticCurveTo(-4.6, -2, -1.7, -3);
    g.closePath();
    g.lineJoin = 'round';
    paint(g, C.red, 1.6);
    g.fillStyle = C.paper;
    g.fillRect(-3.9, 1.2, 7.8, 3.2);
    g.fillStyle = INK;
    g.fillRect(-1.2, 2.2, 2.4, 1.3);
    line(g, -2.9, -0.6, -2.9, 0.4, 'rgba(255,255,255,0.7)', 1.2);
    rr(g, -2.2, -8, 4.4, 3.4, 1);
    paint(g, '#2b2f34', 1.2);
  },
  // 2 Rage Cola (speed): a green can with a lightning bolt.
  function cola(g) {
    rr(g, -4.6, -6.6, 9.2, 13.4, 2.2);
    paint(g, C.green, 1.6);
    g.fillStyle = C.steelLight;
    g.fillRect(-3.6, -5.7, 7.2, 1.7);
    g.beginPath();
    g.moveTo(1.6, -3.6); g.lineTo(-2.6, 1.4); g.lineTo(0, 1.4); g.lineTo(-1.2, 5.6);
    g.lineTo(3, 0); g.lineTo(0.4, 0); g.lineTo(1.9, -3.6);
    g.closePath();
    paint(g, C.yellow, 0.9);
  },
  // 3 Extension Cord (range): an orange coil with a plug.
  function cord(g) {
    g.lineCap = 'round';
    for (const [r, w] of [[5.4, 3.2], [2.2, 2.4]]) {
      g.beginPath(); g.arc(-0.5, -0.5, r, 0, TAU);
      g.strokeStyle = INK; g.lineWidth = w + 2; g.stroke();
      g.strokeStyle = C.orange; g.lineWidth = w; g.stroke();
    }
    g.beginPath(); g.moveTo(3.5, 3.5); g.lineTo(5.5, 5.5);
    g.strokeStyle = INK; g.lineWidth = 3.4; g.stroke();
    g.strokeStyle = C.orange; g.lineWidth = 1.6; g.stroke();
    rr(g, 4.5, 4, 4, 4, 0.8);
    paint(g, C.steelLight, 1.1);
  },
  // 4 was Duct Tape, gone in 0.4.01 (the owner: security is reinforced for cash instead).
  null,
  // 5 Razor Wire (stops dads): a dark coil bristling with barbs, on a purple tag.
  function wire(g) {
    g.lineCap = 'round';
    for (const cx of [-1.8, 1.8]) {
      g.beginPath(); g.ellipse(cx, -0.5, 4.8, 5.4, 0, 0, TAU);
      g.strokeStyle = INK; g.lineWidth = 3.4; g.stroke();
      g.strokeStyle = '#8f979f'; g.lineWidth = 1.6; g.stroke();
    }
    g.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + 0.3, x = Math.cos(a) * 6.4, y = Math.sin(a) * 6 - 0.5;
      g.moveTo(x - 1.4, y - 1.4); g.lineTo(x + 1.4, y + 1.4);
      g.moveTo(x + 1.4, y - 1.4); g.lineTo(x - 1.4, y + 1.4);
    }
    g.strokeStyle = INK; g.lineWidth = 1.1; g.stroke();
    rr(g, -3, 4.2, 6, 3.6, 1);
    paint(g, '#a855f7', 1);
  },
];

/** (0.5) The item drawings by supply, in the order of its digits (SUPPLY_TRACKS): Spite, Cola, Cord, Wire. */
const ART_BY = [ART[1], ART[2], ART[3], ART[5]];

/** (0.4.03) Each supply's colour as a dot (see paintDot), in SUPPLY_TRACKS order (0.5). */
const DOT = [C.red, C.green, C.orange, '#8b5cf6'];
/** Item codes from here on are an item's dot (code + DOTS): the same item, zoomed out (0.5: items reach 14444). */
const DOTS = 100000;

/** (0.5) The supplies in an item, in SUPPLY_TRACKS order, as their numbers (0 to 3); empty for junk. */
function suppliesIn(code) {
  const m = itemMask(code), out = [];
  for (let n = 0; n < 4; n++) if (m & (1 << n)) out.push(n);
  return out;
}

/**
 * (0.5) The ring colour of one supply's share of a bundle's rim: its brand's ring (bronze, silver,
 * gold), and for Store Brand, which has no ring on a single item, a plain dark steel, so Store Brand
 * Spite with Premium Cola still shows two different colours round the rim.
 */
const BUNDLE_RING = ['#4b5058', '#4b5058', '#c98a4b', '#e8ecf0', '#ffc928'];

/**
 * (0.5) Where a bundle's slices start, by how many supplies it holds: two side by side (the first on
 * the left), three like a peace sign's thirds (the first on top), four in quarters (the first top left).
 */
const SLICE_FROM = [0, 0, Math.PI / 2, -Math.PI * 5 / 6, -Math.PI];

/**
 * (0.5) Each supply's glyph for a bundle's slice, white on its colour, about five world pixels across,
 * centred on (0, 0): a bottle for Spite, a bolt for Cola, a coil for Cord, a barbed cross for Wire.
 */
const GLYPH = [
  (g) => {
    g.beginPath();
    g.moveTo(-0.9, -3); g.lineTo(0.9, -3); g.lineTo(0.9, -1.6); g.quadraticCurveTo(2.3, -1, 2.3, 0.6);
    g.lineTo(2.3, 3); g.lineTo(-2.3, 3); g.lineTo(-2.3, 0.6); g.quadraticCurveTo(-2.3, -1, -0.9, -1.6);
    g.closePath();
  },
  (g) => {
    g.beginPath();
    g.moveTo(1, -3.4); g.lineTo(-2, 0.6); g.lineTo(-0.1, 0.6); g.lineTo(-1, 3.4); g.lineTo(2, -0.6); g.lineTo(0.1, -0.6);
    g.closePath();
  },
  (g) => {
    g.beginPath(); g.arc(0, 0, 2.6, 0, TAU); g.arc(0, 0, 1.1, 0, TAU, true);
  },
  (g) => {
    g.beginPath();
    g.moveTo(-2.8, -1); g.lineTo(-1, -2.8); g.lineTo(0, -1.8); g.lineTo(1, -2.8); g.lineTo(2.8, -1); g.lineTo(1.8, 0);
    g.lineTo(2.8, 1); g.lineTo(1, 2.8); g.lineTo(0, 1.8); g.lineTo(-1, 2.8); g.lineTo(-2.8, 1); g.lineTo(-1.8, 0);
    g.closePath();
  },
];

/**
 * (0.5) A bundle: one round token split into a slice for each supply in it, each in that supply's
 * colour with its glyph, and each slice's share of the rim in that supply's brand colour. As wide as
 * a branded single item's ring (23 world pixels), so it fits a belt's row at the belt's item size.
 * `dot`: the zoomed-out version, no glyphs and a bolder rim (see DOT_ZOOM).
 */
function paintBundle(g, code, dot = false) {
  const ns = suppliesIn(code), n = ns.length, from = SLICE_FROM[n];
  const R = dot ? 7.6 : 8, RIM = dot ? 9.4 : 9.6, step = TAU / n;
  // The rim: a dark ring, then each supply's share in its brand's colour.
  g.beginPath(); g.arc(0, 0, RIM, 0, TAU);
  g.lineWidth = dot ? 5 : 4.6; g.strokeStyle = INK; g.stroke();
  for (let k = 0; k < n; k++) {
    g.beginPath(); g.arc(0, 0, RIM, from + k * step + 0.12, from + (k + 1) * step - 0.12);
    g.lineWidth = dot ? 3 : 2.6; g.strokeStyle = BUNDLE_RING[brandAt(code, ns[k])]; g.stroke();
  }
  for (let k = 0; k < n; k++) {
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R, from + k * step, from + (k + 1) * step); g.closePath();
    g.fillStyle = DOT[ns[k]]; g.fill();
  }
  // The seams between the slices, like the banding round a bundle.
  g.beginPath();
  for (let k = 0; k < n; k++) { const a = from + k * step; g.moveTo(0, 0); g.lineTo(Math.cos(a) * R, Math.sin(a) * R); }
  g.lineWidth = 1.4; g.strokeStyle = INK; g.stroke();
  g.beginPath(); g.arc(0, 0, R, 0, TAU);
  g.lineWidth = 1.4; g.stroke();
  if (dot) return;
  for (let k = 0; k < n; k++) {
    const a = from + (k + 0.5) * step, at = n === 2 ? 4.2 : 4.6;
    g.save();
    g.translate(Math.cos(a) * at, Math.sin(a) * at);
    g.scale(n === 2 ? 0.95 : 0.8, n === 2 ? 0.95 : 0.8);
    GLYPH[ns[k]](g);
    g.fillStyle = '#ffffff'; g.fill('evenodd');
    g.lineWidth = 0.8; g.strokeStyle = INK; g.stroke();
    g.restore();
  }
  // A glint of shrink-wrap over the top.
  g.beginPath(); g.arc(0, 0, R - 1.6, -2.6, -1.9);
  g.lineWidth = 1.2; g.strokeStyle = 'rgba(255,255,255,0.55)'; g.stroke();
}
/**
 * Below this zoom (CSS pixels a tile, where the belts' chevrons turn bold) an item on a belt is
 * drawn as a dot: a disc in its supply's colour (cardboard for junk), ringed bronze, silver or gold
 * for its brand like the item itself. A shrunken drawing of a bottle is a smudge at a few pixels;
 * a red dot with a gold ring still says Platinum Spite.
 */
const DOT_ZOOM = 28;

/** Draws item `code`'s dot centred on (0, 0), as big as the item's tier ring (see DOT_ZOOM). */
function paintDot(g, code) {
  const ns = suppliesIn(code);
  // (0.5) A bundle's dot is split into a slice per supply the same way, its rim by brand.
  if (ns.length > 1) { paintBundle(g, code, true); return; }
  const ring = TIER_RING[itemTop(code)];
  g.beginPath(); g.arc(0, 0, ring ? 9.5 : 9, 0, TAU);
  g.lineWidth = ring ? 4.5 : 3; g.strokeStyle = INK; g.stroke();
  if (ring) { g.lineWidth = 2.6; g.strokeStyle = ring; g.stroke(); }
  const r = ring ? 7.4 : 8;
  g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fillStyle = ns.length ? DOT[ns[0]] : C.cardboard; g.fill();
}

/** Draws item `code` centred on (0, 0) in a sprite painter: its tier ring, then the item. */
function paintItem(g, code) {
  if (code >= DOTS) { paintDot(g, code - DOTS); return; }
  const ns = suppliesIn(code);
  // (0.5) An item of several supplies is a bundle: one token, a slice for each.
  if (ns.length > 1) { paintBundle(g, code); return; }
  const ring = TIER_RING[itemTop(code)];
  if (ring) {
    g.beginPath(); g.arc(0, 0.5, 9, 0, TAU);
    g.lineWidth = 5; g.strokeStyle = INK; g.stroke();
    g.lineWidth = 3; g.strokeStyle = ring; g.stroke();
  }
  const draw = ns.length ? ART_BY[ns[0]] : ART[0];
  if (draw) draw(g);
}

// ---------------------------------------------------------------------------------------------
// Parts. Each painter draws one part centred on its tile's middle, in world pixels.

/** Small helpers in the shoppers' style, for the intern. */
function limb(g, x1, y1, x2, y2, color, w = 3.4) {
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2);
  g.lineCap = 'round';
  g.strokeStyle = INK; g.lineWidth = w + 2.4; g.stroke();
  g.strokeStyle = color; g.lineWidth = w; g.stroke();
}
function shoe(g, x, y, color) {
  g.beginPath(); g.ellipse(x + 1, y, 2.8, 1.7, 0, 0, TAU);
  paint(g, color, 1.4);
}
function hairCap(g, x, y, r, color) {
  g.beginPath();
  g.arc(x, y, r + 0.6, Math.PI * 0.92, Math.PI * 2.08);
  g.quadraticCurveTo(x + 2, y - 5, x - r - 0.4, y + 0.4);
  g.closePath();
  paint(g, color, 2);
}
/** A bored face: flat brows, no mouth worth mentioning. */
function face(g, x, y) {
  g.fillStyle = INK;
  g.beginPath();
  g.arc(x + 1.2, y - 0.4, 1.3, 0, TAU);
  g.arc(x + 5, y - 0.4, 1.3, 0, TAU);
  g.fill();
  g.beginPath();
  g.strokeStyle = INK; g.lineWidth = 1.4; g.lineCap = 'round';
  g.moveTo(x - 0.8, y - 3); g.lineTo(x + 2.6, y - 3);
  g.moveTo(x + 3.8, y - 3); g.lineTo(x + 6.6, y - 3);
  g.stroke();
}
function arrow(g, x1, y1, x2, y2, color = '#ffffff') {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const hx = x2 - Math.cos(a) * 5, hy = y2 - Math.sin(a) * 5;
  g.save();
  g.lineCap = 'round';
  line(g, x1, y1, hx, hy, INK, 5);
  line(g, x1, y1, hx, hy, color, 2.5);
  g.translate(x2, y2);
  g.rotate(a);
  g.beginPath(); g.moveTo(1, 0); g.lineTo(-6, -4.5); g.lineTo(-6, 4.5); g.closePath();
  g.lineJoin = 'round';
  paint(g, color, 1.6);
  g.restore();
}
function shadow(g, w = 34, h = 32) {
  g.fillStyle = 'rgba(0,0,0,0.3)';
  rr(g, -w / 2 + 3, -h / 2 + 5, w, h, 6);
  g.fill();
}

/** The yellow "out" arrow on side d, its tip just past the tile edge (as on the shop's machines). */
function outMark(g, d) {
  const path = () => {
    g.beginPath();
    g.moveTo(10, -3.5); g.lineTo(14, -3.5); g.lineTo(14, -8.5); g.lineTo(23, 0);
    g.lineTo(14, 8.5); g.lineTo(14, 3.5); g.lineTo(10, 3.5); g.closePath();
  };
  g.save();
  g.lineJoin = 'round';
  // A dark copy a little down and right, whichever way it points.
  g.save(); g.translate(1.5, 2); g.rotate(ROT[d]); path(); g.fillStyle = 'rgba(0,0,0,0.38)'; g.fill(); g.restore();
  g.rotate(ROT[d]);
  path(); paint(g, '#ffe14a', 2.2);
  g.restore();
}

/** Splitter: the steel Y-shaped divider plate, its stem toward the input (the belts are drawn under it). */
function paintSplitPlate(g, d) {
  g.save();
  g.rotate(ROT[d]); // local +x points away from the input
  const wedge = (ox, oy) => {
    g.beginPath();
    g.moveTo(-9 + ox, oy);
    g.lineTo(1 + ox, -4 + oy);
    g.lineTo(9 + ox, -15 + oy);
    g.lineTo(16 + ox, -11 + oy);
    g.lineTo(8 + ox, 0 + oy);
    g.lineTo(16 + ox, 11 + oy);
    g.lineTo(9 + ox, 15 + oy);
    g.lineTo(1 + ox, 4 + oy);
    g.closePath();
  };
  g.fillStyle = 'rgba(0,0,0,0.35)';
  wedge(2, 3); g.fill();
  wedge(0, 0);
  g.lineJoin = 'round';
  paint(g, C.steelLight, 2.2);
  circle(g, 1.5, 0, 1.8, C.steelDark, 1);
  g.restore();
}

/** A dark steel plate bolted over a belt, for the parts that sort its rows (0.4.04). */
function sortPlate(g, color) {
  g.fillStyle = 'rgba(0,0,0,0.35)';
  rr(g, -12, -12, 28, 28, 5); g.fill();
  rr(g, -14, -14, 28, 28, 5);
  paint(g, '#3b4148', 2.2);
  rr(g, -11, -11, 22, 22, 3);
  g.strokeStyle = color; g.lineWidth = 1.4; g.stroke();
  for (const sx of [-11, 11]) for (const sy of [-11, 11]) circle(g, sx, sy, 1.3, C.steelLight, 0.8);
}

/** An arrowhead pointing along +x with its tip at (x, y). */
function head(g, x, y, color) {
  g.beginPath(); g.moveTo(x, y); g.lineTo(x - 6.5, y - 4.5); g.lineTo(x - 6.5, y + 4.5); g.closePath();
  g.lineJoin = 'round';
  paint(g, color, 1.4);
}

/** A thick line along the current path: ink under colour. */
function stroke2(g, color) {
  g.lineCap = 'round';
  g.strokeStyle = INK; g.lineWidth = 5; g.stroke();
  g.strokeStyle = color; g.lineWidth = 2.6; g.stroke();
}

/** The left row's colour on the sorting parts' plates, and the right row's (0.4.04). */
const ROW_L = '#7dd3fc', ROW_R = '#fca5a5';

/**
 * Side Swapper facing d (0.4.04): the plate, and two arrows crossing over it, the left row's to the
 * right and the right row's to the left. (Local +x is the way it faces, +y its right.)
 */
function paintSwapPlate(g, d) {
  g.save();
  g.rotate(ROT[d]);
  sortPlate(g, '#a5b4fc');
  for (const [s, color] of [[-1, ROW_L], [1, ROW_R]]) {
    g.beginPath(); g.moveTo(-9, s * 6); g.bezierCurveTo(-1, s * 6, -1, -s * 6, 5, -s * 6);
    stroke2(g, color);
    head(g, 11, -s * 6, color);
  }
  g.restore();
}

/**
 * Shuffler facing d (0.4.04): the plate, and the two rows braided over it, crossing twice, in two
 * colours, so each comes out on both sides.
 */
function paintShufflePlate(g, d) {
  g.save();
  g.rotate(ROT[d]);
  sortPlate(g, '#fde047');
  for (const [s, color] of [[-1, ROW_L], [1, ROW_R]]) {
    g.beginPath(); g.moveTo(-10, s * 6);
    g.bezierCurveTo(-6, s * 6, -6, -s * 6, -2, -s * 6);
    g.bezierCurveTo(2, -s * 6, 2, s * 6, 6, s * 6);
    stroke2(g, color);
    head(g, 12, s * 6, color);
  }
  g.restore();
}

/** (0.5) The Side Shover's "everything goes this way" arrow: bright, so the chosen row is seen at once. */
const SHOVE_GO = '#7CFC00';

/**
 * Side Shover facing d (0.5, the owner: "it will need to be selectable and obvious which side things
 * are going"): the belt runs under it; a steel plough blade sweeps diagonally across the closed row
 * onto row sd (0 left, 1 right), the closed row beyond the blade is blocked off with hazard stripes
 * and a steel end stop, and a bold green arrow points along the chosen row. Steel guards along both
 * rails make it a part bolted over the belt. `bold` (zoomed out, under DOT_ZOOM): the arrow the
 * whole length of the tile, the stripes and the end stop heavier and nothing finer, so the side
 * still reads at a dozen pixels a tile. (Local +x is the way it faces, +y its right.)
 */
function paintShove(g, d, sd, bold) {
  g.save();
  g.rotate(ROT[d]);
  // cs: the closed row's side (+1 right, -1 left); the chosen row runs at -cs * ROW_OFF.
  const cs = sd ? -1 : 1, go = -cs * ROW_OFF;
  // Steel side guards along both rails.
  for (const sy of [-1, 1]) box(g, -19, sy > 0 ? 14.5 : -18.5, 38, 4, 1.5, C.steelDark, bold ? 2 : 1.4);
  // The closed row, from the blade to the front edge: hazard stripes inside a dark frame.
  g.save();
  g.beginPath();
  g.moveTo(-15, cs * 15); g.lineTo(bold ? 6 : 8, cs * 1.5); g.lineTo(19, cs * 1.5); g.lineTo(19, cs * 15); g.closePath();
  g.clip();
  hazard(g, -16, cs > 0 ? 0 : -16, 36, 16, bold ? 5 : 3.5);
  g.restore();
  g.beginPath();
  g.moveTo(-15, cs * 15); g.lineTo(bold ? 6 : 8, cs * 1.5); g.lineTo(19, cs * 1.5); g.lineTo(19, cs * 15); g.closePath();
  g.lineJoin = 'round'; g.lineWidth = bold ? 2.6 : 2; g.strokeStyle = INK; g.stroke();
  // The end stop across the closed row's front: a steel bar, nothing gets past it.
  box(g, 14, cs > 0 ? 1 : -16, 6, 15, 1.5, C.steelDark, bold ? 2.4 : 1.8);
  // The plough blade: a steel bar on the diagonal, its pivot at the back of the closed side.
  g.beginPath(); g.moveTo(-15, cs * 15); g.lineTo(bold ? 6 : 8, cs * 1.5);
  g.lineCap = 'round';
  g.lineWidth = bold ? 8 : 6.5; g.strokeStyle = INK; g.stroke();
  g.lineWidth = bold ? 4.6 : 3.6; g.strokeStyle = C.steelLight; g.stroke();
  // The blade's pivot bolt.
  if (!bold) circle(g, -14, cs * 14, 2.4, C.steelDark, 1.2);
  // The chosen row: one bold arrow over the front half, where nothing waits (the hands hold their
  // items behind the middle), so it is never hidden; zoomed out, the whole length of the tile.
  const w = bold ? 7 : 5.6, hw = bold ? 10 : 8.5, tail = bold ? -18 : -2, neck = bold ? 6 : 7;
  g.beginPath();
  g.moveTo(tail, go - w / 2); g.lineTo(neck, go - w / 2); g.lineTo(neck, go - hw); g.lineTo(20, go);
  g.lineTo(neck, go + hw); g.lineTo(neck, go + w / 2); g.lineTo(tail, go + w / 2); g.closePath();
  g.lineJoin = 'round';
  paint(g, SHOVE_GO, bold ? 2.4 : 2);
  g.restore();
}

/**
 * Overpass: the bridge carrying the north-south lane over the east-west one, running in direction
 * d (1 south or 3 north), its chevrons at animation step `step`. A belt between raised,
 * hazard-striped walls, with its shadow on the belt below, so the lower lane shows on both sides.
 * (0.4.03: its belt is wide enough for two rows, ROW_OFF either side of a seam, like any belt's;
 * the walls are thinner to make room.)
 */
function paintBridge(g, d, step) {
  const BW = 12.5, WALL = 4, OUT = BW + WALL;
  g.save();
  g.translate(4, 6);
  g.rotate(ROT[d]);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(-18, -OUT, 38, 2 * OUT);
  g.restore();
  g.save();
  g.rotate(ROT[d]);
  g.fillStyle = C.belt;
  g.fillRect(-HALF, -BW, T, 2 * BW);
  g.save();
  g.beginPath(); g.rect(-HALF, -BW, T, 2 * BW); g.clip();
  g.beginPath(); g.moveTo(-HALF, 0); g.lineTo(HALF, 0);
  g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 1.4; g.stroke();
  g.beginPath();
  const phase = (step * SP) / PHASES;
  for (let k = -1; k <= 3; k++) {
    const px = -HALF + k * SP + phase;
    g.moveTo(px - 4.5, -7); g.lineTo(px + 2, 0); g.lineTo(px - 4.5, 7);
  }
  g.strokeStyle = C.chevron; g.lineWidth = 3; g.lineJoin = 'miter'; g.stroke();
  g.restore();
  hazard(g, -HALF, -OUT, T, WALL, 4);
  hazard(g, -HALF, BW, T, WALL, 4);
  g.beginPath();
  g.moveTo(-HALF, -OUT); g.lineTo(HALF, -OUT); g.moveTo(-HALF, OUT); g.lineTo(HALF, OUT);
  g.strokeStyle = INK; g.lineWidth = 2.5; g.stroke();
  g.beginPath();
  g.moveTo(-HALF, -BW); g.lineTo(HALF, -BW); g.moveTo(-HALF, BW); g.lineTo(HALF, BW);
  g.lineWidth = 1; g.stroke();
  g.restore();
}

/**
 * Returns Drop (0.5: it stands in a wall, a pillar or a run of shelving, `'#'` tiles that go all the
 * way down, and feeds the open floor beside it). A chute set into the concrete, seen from above: a
 * hazard-striped steel collar round a dark mouth with junk tumbling out of it and the RETURNS plate,
 * the concrete still showing round it, so it reads as a hole in the wall and not as more wall. On each
 * face that meets open floor (bit d of `faces`) a chute door: lit, with a yellow arrow pointing out of
 * it onto the floor, where something takes the junk (bit d of `open`: a belt leading away or running
 * past, a machine); a shut steel flap where nothing does. Faces against more wall get nothing.
 */
function paintDrop(g, faces, open) {
  g.fillStyle = 'rgba(0,0,0,0.4)';
  rr(g, -12, -10, 27, 27, 4); g.fill();
  // The collar and the mouth, with the junk in it.
  hazard(g, -14, -14, 28, 28, 4);
  box(g, -10.5, -10.5, 21, 21, 3, '#121417', 2);
  g.save(); g.translate(-2.5, -3.5); g.rotate(-0.3); g.scale(0.6, 0.6); ART[0](g); g.restore();
  g.save(); g.translate(3.5, 0.5); g.rotate(0.5); g.scale(0.48, 0.48); ART[0](g); g.restore();
  // A chute door through the concrete on each face meeting open floor (over the collar's edge):
  // a steel frame with a dark slot, a lit yellow arrow out of it where something takes the junk,
  // a shut steel flap with a hazard edge where nothing does.
  for (let d = 0; d < 4; d++) {
    if (!(faces & (1 << d))) continue;
    g.save();
    g.rotate(ROT[d]);
    box(g, 10, -8.5, 10.5, 17, 1.5, C.steelDark, 1.8);
    if (open & (1 << d)) {
      box(g, 12, -6, 8.5, 12, 1, '#121417', 1.2);
      // Junk on its way out, and the arrow onto the floor.
      g.save(); g.translate(15.5, 0); g.scale(0.42, 0.42); ART[0](g); g.restore();
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(17, -3); g.lineTo(21, -3); g.lineTo(21, -7.5); g.lineTo(29, 0);
      g.lineTo(21, 7.5); g.lineTo(21, 3); g.lineTo(17, 3); g.closePath();
      paint(g, '#ffe14a', 1.8);
    } else {
      box(g, 12, -6, 7, 12, 1, C.steel, 1.2);
      hazard(g, 18, -6, 2.5, 12, 2);
    }
    g.restore();
  }
  box(g, -11.5, 5, 23, 7, 1.5, INK, 0);
  text(g, 'RETURNS', 0, 8.7, 5.3, '#ffd23f', 900);
}

/** Clearance Bin: a wire bin with leftovers in it and a red CLEARANCE tag. */
function paintBin(g) {
  shadow(g, 34, 32);
  box(g, -16, -16, 32, 31, 4, '#9aa1a9', 2.4);
  box(g, -12.5, -12.5, 25, 24, 2, '#2f3439', 1.5);
  for (const [type, x, y, k] of [[0, -5, -3, 0.85], [1, 4, 1, 0.85], [2, -2, 5, 0.8]]) {
    g.save(); g.translate(x, y); g.scale(k, k); ART[type](g); g.restore();
  }
  g.save();
  g.beginPath(); g.rect(-12.5, -12.5, 25, 24); g.clip();
  g.beginPath();
  for (let k = -30; k <= 30; k += 6) { g.moveTo(k - 15, -15); g.lineTo(k + 15, 15); g.moveTo(k + 15, -15); g.lineTo(k - 15, 15); }
  g.strokeStyle = 'rgba(212,216,220,0.75)'; g.lineWidth = 1; g.stroke();
  g.restore();
  g.save();
  g.rotate(-0.08);
  box(g, -18, 9, 36, 11, 2, C.red, 1.8);
  text(g, 'CLEARANCE', 0, 14.8, 6.6, '#ffffff', 900);
  g.restore();
}

/** Each machine's colours and the supply it makes (its type; see ART). */
const MACHINE = {
  still: { body: C.red, dark: C.redDark, type: 1 },
  cannery: { body: C.green, dark: C.greenDark, type: 2 },
  spooler: { body: C.orange, dark: C.orangeDark, type: 3 },
  bender: { body: '#8b5cf6', dark: '#5b21b6', type: 5 },
};

/**
 * A machine from above, facing d (the concept pictures' design): a steel housing with a top in its
 * own colour, a round window showing what it makes, and the yellow out arrow on its front. `on`: at
 * work, its lamp lit; idle, the lamp is dark.
 */
function paintMachine(g, kind, d, on) {
  const M = MACHINE[kind];
  shadow(g);
  box(g, -17, -17, 34, 34, 5, '#4b5058', 2.5);
  box(g, -14.5, -14.5, 29, 29, 4, M.body, 2);
  // Vent slots and corner bolts.
  g.fillStyle = M.dark;
  for (let k = 0; k < 3; k++) g.fillRect(-9 + k * 7, 11, 4, 2);
  for (const sx of [-11, 11]) for (const sy of [-11, 11]) circle(g, sx, sy, 1.5, C.steelLight, 1);
  circle(g, 0, -1, 9.5, C.paper, 2);
  g.save(); g.translate(0, -1); g.scale(0.92, 0.92); ART[M.type](g); g.restore();
  // The lamp: green while it works.
  circle(g, -11, 11.5, 2.4, on ? '#7CFC00' : '#2b2f34', 1.2);
  outMark(g, d);
}

/**
 * (0.5) Where things sit on a Bundler and a BOGO Machine, in its own frame (+x the way it faces, +y
 * its right): a Bundler's two intakes at the back (left, right) and its wrapping ring in the middle;
 * a BOGO Machine's one intake at the back and its two out-trays at the front (left, right).
 */
const BUN_IN_X = -10, BUN_IN_Y = 8.5, BUN_RING_X = 3, BUN_RING_R = 8;
const BOGO_IN_X = -12.5, BOGO_TRAY_X = 12.5, BOGO_TRAY_Y = 8.5;

/** A square intake mouth at (x, y), its rim in `rim` (a row's colour). */
function intake(g, x, y, s, rim) {
  box(g, x - s / 2, y - s / 2, s, s, 2, '#15191d', 2);
  rr(g, x - s / 2 + 1.6, y - s / 2 + 1.6, s - 3.2, s - 3.2, 1.4);
  g.lineWidth = 1.8; g.strokeStyle = rim; g.stroke();
}

/**
 * The Bundler facing d (0.5, the owner's "combines two materials into one"): a shrink-wrap station.
 * A blue machine with two intakes at its back, the left row's (blue rim) and the right row's (pink),
 * white chevrons from both running into the steel wrapping ring in the middle, and the yellow out
 * arrow at its front: two in, one out, readable zoomed out. `on` lights its lamp; the film roll going
 * round the ring and what is in the hands are drawn each frame (drawBundler).
 */
function paintBundler(g, d, on) {
  shadow(g);
  g.save();
  g.rotate(ROT[d]);
  box(g, -17, -17, 34, 34, 5, '#4b5058', 2.5);
  box(g, -14.5, -14.5, 29, 29, 4, C.blue, 2);
  // Two in: the chevrons from each intake into the ring.
  g.beginPath();
  g.moveTo(BUN_IN_X + 2, -BUN_IN_Y); g.lineTo(BUN_RING_X - 5, -3.2);
  g.moveTo(BUN_IN_X + 2, BUN_IN_Y); g.lineTo(BUN_RING_X - 5, 3.2);
  g.lineCap = 'round';
  g.lineWidth = 4.4; g.strokeStyle = INK; g.stroke();
  g.lineWidth = 2.2; g.strokeStyle = '#f5f5f5'; g.stroke();
  intake(g, BUN_IN_X, -BUN_IN_Y, 9, ROW_L);
  intake(g, BUN_IN_X, BUN_IN_Y, 9, ROW_R);
  // The wrapping ring: a steel hoop round the bundle being made, on a dark bed.
  circle(g, BUN_RING_X, 0, BUN_RING_R - 1.5, '#1f2a36', 1.2);
  g.beginPath(); g.arc(BUN_RING_X, 0, BUN_RING_R, 0, TAU);
  g.lineWidth = 5; g.strokeStyle = INK; g.stroke();
  g.lineWidth = 2.8; g.strokeStyle = C.steelLight; g.stroke();
  // One out: the front tray.
  box(g, 11, -4.5, 5, 9, 1.2, C.steelDark, 1.4);
  // The lamp, at its back between the intakes.
  circle(g, -14, 0, 2.1, on ? '#7CFC00' : '#2b2f34', 1.1);
  g.restore();
  outMark(g, d);
}

/**
 * The BOGO Machine facing d (0.5, the owner's duplicator: "buy one, get one"): an off-white copier
 * with a dark glass top, one intake at its back, two out-trays at its front, the left row's (blue rim)
 * and the right row's (pink), and a loud red-and-yellow "2 FOR 1" price burst stuck on its lid,
 * upright whichever way it faces: one in, two out. `on` lights its lamp; the item being copied, the
 * scanning light, the copies and the flash when they appear are drawn each frame (drawBogo).
 */
function paintBogo(g, d, on) {
  shadow(g);
  g.save();
  g.rotate(ROT[d]);
  box(g, -17, -17, 34, 34, 5, '#4b5058', 2.5);
  box(g, -14.5, -14.5, 29, 29, 4, '#ece7da', 2);
  box(g, -7, -12, 14, 24, 2, '#2b3a49', 1.6);
  // One in, two out: lines from the intake splitting to each tray (mostly under the burst).
  g.beginPath();
  g.moveTo(BOGO_IN_X + 3, 0); g.lineTo(-1, 0); g.lineTo(BOGO_TRAY_X - 4, -BOGO_TRAY_Y + 1);
  g.moveTo(-1, 0); g.lineTo(BOGO_TRAY_X - 4, BOGO_TRAY_Y - 1);
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = 4.2; g.strokeStyle = INK; g.stroke();
  g.lineWidth = 2; g.strokeStyle = '#f5f5f5'; g.stroke();
  intake(g, BOGO_IN_X, 0, 9, '#f5f5f5');
  intake(g, BOGO_TRAY_X, -BOGO_TRAY_Y, 8.5, ROW_L);
  intake(g, BOGO_TRAY_X, BOGO_TRAY_Y, 8.5, ROW_R);
  circle(g, -12.5, 11.5, 2, on ? '#7CFC00' : '#2b2f34', 1.1);
  g.restore();
  outMark(g, d);
  // The price burst, upright, over the lid: a red starburst, a yellow middle, "2 FOR 1" in two lines.
  g.beginPath();
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * TAU + 0.1, rad = k % 2 ? 6.6 : 9;
    if (k) g.lineTo(Math.cos(a) * rad, Math.sin(a) * rad); else g.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  g.closePath();
  g.lineJoin = 'round';
  paint(g, '#e0402f', 1.6);
  circle(g, 0, 0, 6, '#ffe14a', 0);
  text(g, '2 FOR', 0, -1.5, 3.6, '#b91c1c', 900);
  text(g, '1', 0, 2.9, 5, '#b91c1c', 900);
}

/**
 * True if the building b has a wire direction but no Razor Wire (0.4.01, the owner): its
 * mark in The Back shows a red lamp asking for some, which goes out the moment a unit arrives.
 */
export function wantsWire(b) {
  return !!b && b.wd !== undefined && b.wd !== null && !wireLive(b);
}

/** The lamp's slow pulse, 0 to 1, from the screen's clock in milliseconds (never the game's). */
export const lampPulse = (now) => 0.5 + 0.5 * Math.sin(((now || 0) / 1000) * TAU / 1.2);

/**
 * The red "send Razor Wire" lamp: a round beacon in a black housing, centred on (x, y), its glow
 * growing and fading with `k` (lampPulse). Round and glowing, so it never passes for one of the
 * supply gauges (flat bars) beside it.
 */
function drawWireLamp(ctx, x, y, k) {
  ctx.save();
  ctx.globalAlpha = 0.25 + 0.4 * k;
  ctx.fillStyle = '#ff2d2d';
  ctx.beginPath(); ctx.arc(x, y, 8 + 4 * k, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.arc(x, y, 6.2, 0, TAU);
  ctx.fillStyle = INK; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, 4.6, 0, TAU);
  // From a dull red to a hot one: it blinks without ever going dark enough to miss.
  const r = Math.round(150 + 105 * k), g = Math.round(20 + 50 * k);
  ctx.fillStyle = `rgb(${r},${g},${g})`; ctx.fill();
  ctx.beginPath(); ctx.arc(x - 1.5, y - 1.6, 1.4, 0, TAU);
  ctx.fillStyle = `rgba(255,255,255,${0.45 + 0.45 * k})`; ctx.fill();
  ctx.restore();
}

/**
 * (0.5) A hatch frame: yellow corner brackets round what the security building overhead can take
 * from, never a filled square, so the belt and its items show through. `kind` (hatches.js):
 * HATCH_ON_BELT round the whole tile (both rows of a belt); HATCH_ON_BRIDGE on the Overpass's bridge
 * only (its north-south lane, drawn on top; the lane underneath is out of reach), inset to the
 * bridge's walls; HATCH_DIM thin grey brackets: a tile of the building over something it cannot take
 * from. A small up arrow in the bottom left corner says which way things go.
 */
function paintHatchFrame(g, kind) {
  const bridge = kind === HATCH_ON_BRIDGE, hx = bridge ? 15.5 : 18.5, hy = 18.5, arm = 8;
  const path = () => {
    g.beginPath();
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        g.moveTo(sx * hx, sy * (hy - arm)); g.lineTo(sx * hx, sy * hy); g.lineTo(sx * (hx - arm), sy * hy);
      }
    }
  };
  g.lineCap = 'square'; g.lineJoin = 'miter';
  if (kind === HATCH_DIM) {
    path(); g.lineWidth = 3.4; g.strokeStyle = 'rgba(29,33,37,0.5)'; g.stroke();
    path(); g.lineWidth = 1.6; g.strokeStyle = 'rgba(205,211,217,0.6)'; g.stroke();
    return;
  }
  path(); g.lineWidth = 5.2; g.strokeStyle = INK; g.stroke();
  path(); g.lineWidth = 2.8; g.strokeStyle = '#ffe14a'; g.stroke();
  // The up arrow, tucked into the bottom left bracket.
  const ax = -hx + 5.5, ay = hy - 6;
  g.beginPath(); g.moveTo(ax, ay - 4); g.lineTo(ax + 3.6, ay + 1); g.lineTo(ax - 3.6, ay + 1); g.closePath();
  g.lineJoin = 'round';
  paint(g, '#ffe14a', 1.3);
}

/**
 * (0.5) "Not supplied": a building nothing in The Back can feed (no belt under it, no Intern beside
 * it; isSupplied). A belt's chevrons in a dark disc, struck through with a red ring and slash.
 */
function paintNoFeed(g) {
  circle(g, 0, 0, 10.5, '#20262c', 2.2);
  g.beginPath();
  for (const ox of [-3.5, 2]) { g.moveTo(ox - 2.5, -4.5); g.lineTo(ox + 2, 0); g.lineTo(ox - 2.5, 4.5); }
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = 2.6; g.strokeStyle = C.chevron; g.stroke();
  g.beginPath(); g.arc(0, 0, 8.6, 0, TAU);
  g.moveTo(-6.1, -6.1); g.lineTo(6.1, 6.1);
  g.lineCap = 'butt';
  g.lineWidth = 5.2; g.strokeStyle = INK; g.stroke();
  g.lineWidth = 3; g.strokeStyle = '#ff3b30'; g.stroke();
}

/** One step in each direction (0 east, 1 south, 2 west, 3 north). */
const AHEAD_X = [1, 0, -1, 0], AHEAD_Y = [0, 1, 0, -1];

/**
 * (0.4.04) Where hand k (0 left, 1 right) of a part facing d with a hand for each row holds its
 * item, from the tile's middle (cx, cy), into out = [x, y]: behind its middle like a Splitter's, on
 * that row's side of the belt.
 */
function handAt(cx, cy, d, k, out) {
  const sd = k ? (d + 1) & 3 : (d + 3) & 3;
  out[0] = cx - AHEAD_X[d] * HOLD_AT + AHEAD_X[sd] * ROW_OFF;
  out[1] = cy - AHEAD_Y[d] * HOLD_AT + AHEAD_Y[sd] * ROW_OFF - 1;
  return out;
}

/**
 * Where the Unpaid Intern holds his item as he hands it over, from the tile's middle, by the way he
 * faces: out over the tile in front of him (a glide into a Bin or onto a belt starts here).
 */
const HAND = [[16, -5], [-1, 9], [-18, -5], [-1, -25]];
/**
 * (0.5) Where his hands go when he hands something up to the security overhead: above his head,
 * whichever way he faces. UP_TICKS is how long the arms stay up (game ticks); the item leaves his
 * hands RAISE ticks in and rises from there.
 */
const UP = [-1, -28], UP_TICKS = 10, RAISE = 3;
/** (0.5) How long an item taken up through a hatch takes to rise and fade, in game ticks. */
const RISE_TICKS = 9;
/** Where he picks it up: the edge of the belt behind him. */
const PICK = [[-18, 0], [-1, -22], [18, 0], [-1, 17]];
/** His shoulders, from the tile's middle (his body stands the same way whatever he faces). */
const SHOULDERS = [[-6, -5], [3, -5]];

/**
 * Unpaid Intern facing d: a small man in a hi-vis vest, and a white arrow beside him from the belt
 * behind him to the tile in front. `pose`: 0 arms out toward the tile he hands to (the placement
 * preview, and far zoomed out); 1 no arms (the arms are drawn each frame, internArms, as he works);
 * 2 bored: both hands on his phone, head down. (His item is drawn on top, so one sprite per facing
 * and pose does for whatever he holds.)
 */
function paintIntern(g, d, pose = 0) {
  if (d === 3 || d === 1) {
    const s = d === 3 ? -1 : 1;
    arrow(g, 14, -s * 11, 14, s * 11);
  } else {
    const s = d === 0 ? 1 : -1;
    arrow(g, -s * 11, 16, s * 11, 16);
  }
  g.save();
  g.translate(-2, 12);
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath(); g.ellipse(1, 0, 9, 3, 0, 0, TAU); g.fill();
  limb(g, -2.5, -9, -3.2, -1.5, '#2e3b55');
  shoe(g, -3.2, -0.8, '#2a2a2a');
  limb(g, 2, -9, 2.8, -1.5, '#2e3b55');
  shoe(g, 2.8, -0.8, '#2a2a2a');
  // Hi-vis vest over a grey T-shirt, with reflective stripes.
  g.beginPath(); g.ellipse(0, -14, 7.2, 7.6, 0, 0, TAU);
  paint(g, C.orange, 2);
  g.save();
  g.beginPath(); g.ellipse(0, -14, 6.2, 6.6, 0, 0, TAU); g.clip();
  g.fillStyle = '#f7f3b0';
  g.fillRect(-8, -15.5, 16, 2);
  g.fillRect(-8, -10.5, 16, 2);
  g.fillStyle = '#7b828a';
  g.fillRect(-1, -22, 2.4, 6);
  g.restore();
  circle(g, 1, -25.5, 6.6, C.skin, 2);
  hairCap(g, 1, -25.5, 6.6, '#6b4423');
  if (pose === 2) {
    // Head down over his phone: eyes on the screen, a flat little mouth.
    g.fillStyle = INK;
    g.beginPath(); g.arc(2.2, -22.6, 1.1, 0, TAU); g.arc(5.6, -22.6, 1.1, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(2.4, -20); g.lineTo(5, -20);
    g.strokeStyle = INK; g.lineWidth = 1.1; g.lineCap = 'round'; g.stroke();
    limb(g, -4, -16, -1, -10.5, C.orange, 3);
    limb(g, 5, -16, 3, -10.5, C.orange, 3);
    // The phone, its screen lit.
    rr(g, -2.6, -13.5, 6.2, 4.4, 1);
    paint(g, '#1f2937', 1.2);
    g.fillStyle = '#7dd3fc';
    g.fillRect(-1.6, -12.6, 4.2, 2.6);
  } else {
    face(g, 1, -24.5);
  }
  if (pose === 0) {
    if (d === 3) {
      limb(g, -4.5, -17, -4, -31, C.orange, 3);
      limb(g, 5, -17, 6, -31, C.orange, 3);
    } else if (d === 1) {
      limb(g, -4, -16, -1, -9, C.orange, 3);
      limb(g, 5, -16, 3, -9, C.orange, 3);
    } else {
      const s = d === 0 ? 1 : -1;
      limb(g, 1, -16, 1 + s * 9, -17, C.orange, 3);
    }
  }
  g.restore();
}

/** Both arms from the shoulders to his hands at (hx, hy), from the tile's middle (cx, cy). */
function internArms(ctx, cx, cy, hx, hy) {
  ctx.save();
  for (const [sx, sy] of SHOULDERS) limb(ctx, cx + sx, cy + sy, cx + hx, cy + hy, C.orange, 3);
  circle(ctx, cx + hx, cy + hy, 2.4, C.skin, 1.2);
  ctx.restore();
}

const smooth = (u) => u * u * (3 - 2 * u);

/**
 * Where the intern facing d has his hands, and where the item he holds is, `f` of the way through
 * his hold (0 just taken off the belt, 1 handed over), from the tile's middle: { hx, hy, ix, iy }.
 * A fifth of the way he reaches back from where he last let go to the belt, where the item still
 * lies; then he grabs it, swings it up and over, and holds it out over the tile in front.
 * Only the rules' own numbers (the item and the hold time left) decide f, so it looks the same on
 * every screen, and the item ends exactly where a glide into a Bin or onto a belt begins.
 * (0.4.03) `ox, oy`: where the item lay on the belt behind him (from the tile's middle), on
 * whichever of its two rows he took it from: while he reaches back it is pulled off that spot to
 * the belt's edge, where he grabs it. Left out, it lies at the edge already. `k` is the size to
 * draw it at: a belt's item size until he lifts it, full size in his hand.
 */
export function internPose(d, f, ox, oy) {
  const [px, py] = PICK[d], [fx, fy] = HAND[d];
  if (f < 0.2) {
    const u = smooth(f / 0.2);
    const sx = ox === undefined ? px : ox, sy = oy === undefined ? py : oy;
    return { hx: fx + (px - fx) * u, hy: fy + (py - fy) * u - 5 * Math.sin(u * Math.PI), ix: sx + (px - sx) * u, iy: sy + (py - sy) * u, k: BELT_K };
  }
  if (f < 0.3) return { hx: px, hy: py, ix: px, iy: py - 2 * ((f - 0.2) / 0.1), k: BELT_K };
  const u = smooth(Math.min(1, (f - 0.3) / 0.55)), arc = Math.sin(u * Math.PI);
  // Swung up and over; facing up or down the screen, round his right side, not through his head.
  const x = px + (fx - px) * u + (d & 1 ? 11 * arc : 0), y = py - 2 + (fy - py + 2) * u - (d & 1 ? 3 : 9) * arc;
  return { hx: x, hy: y, ix: x, iy: y, k: BELT_K + (1 - BELT_K) * u };
}

// ---------------------------------------------------------------------------------------------
// The layout, as drawing needs it.

/** The tile next to (x, y) in direction d, or -1 off the map. */
function nb(s, x, y, d) {
  const nx = x + (d === 0 ? 1 : d === 2 ? -1 : 0), ny = y + (d === 1 ? 1 : d === 3 ? -1 : 0);
  return nx < 0 || ny < 0 || nx >= s.w || ny >= s.h ? -1 : ny * s.w + nx;
}

/**
 * The Returns Drop on tile i's faces (0.5: it stands in a wall, a pillar or shelving): bit d set for
 * each side d with open floor next to it (on the map and not '#'), where a chute door is drawn.
 */
export function dropFaces(s, i) {
  const x = i % s.w, y = (i / s.w) | 0, tiles = s.tiles;
  let faces = 0;
  for (let d = 0; d < 4; d++) {
    const j = nb(s, x, y, d);
    if (j >= 0 && (!tiles || tiles[j] !== '#')) faces |= 1 << d;
  }
  return faces;
}

/**
 * The Returns Drop on tile i's open outlets (0.4.01: it shares its junk between every side that
 * takes it): bit d set for each side d where the part there takes junk from it, by the layout (a
 * belt leading away or running past, a machine, a Splitter from behind, a Clearance Bin). A Bundler
 * or a BOGO Machine (0.5) never takes junk, so its side stays shut.
 */
export function dropOutlets(s, i) {
  const x = i % s.w, y = (i / s.w) | 0;
  let open = 0;
  for (let d = 0; d < 4; d++) {
    const j = nb(s, x, y, d), q = j >= 0 ? s.back[j] : 0;
    if (q && q.k !== 'bundle' && q.k !== 'bogo' && takesFrom(s, j, d)) open |= 1 << d;
  }
  return open;
}

/**
 * Whether something on tile j puts items onto the belt next to it travelling in direction dir: the
 * rules' own feedsInto (back.js), plus an Unpaid Intern, who sets things down on a belt from behind.
 * (Only for where a belt gets an end roller.)
 */
function sendsInto(s, j, dir) {
  if (feedsInto(s, j, dir)) return true;
  const p = j >= 0 ? s.back[j] : 0;
  return !!p && p.k === 'intern' && p.d === dir;
}

/**
 * How far the front item of row `row` (0 left, 1 right) of a lane heading in direction dir into
 * tile j may get this tick, as in back.js (frontCap): into a lane it joins as if from behind, onto
 * the same row (0.4.03), up to GAP behind that row's last item (one STEP on when that row is empty);
 * otherwise END, where it waits to be handed over.
 */
function frontCap(s, j, dir, row) {
  const q = j >= 0 ? s.back[j] : 0;
  let lane = null;
  if (q && q.k === 'conv') {
    const sh = backShape(s, j);
    if (dir === q.d || (sh === 1 && dir === ((q.d + 3) & 3)) || (sh === -1 && dir === ((q.d + 1) & 3))) lane = row ? q.it2 : q.it;
  } else if (q && q.k === 'over' && overpassDirs(s, j)[dir & 1] === dir) lane = dir & 1 ? (row ? q.b2 : q.b) : (row ? q.a2 : q.a);
  if (!lane) return END;
  return lane.length ? SUB + lane[lane.length - 1] - GAP : SUB + STEP;
}

/**
 * (0.4.03) Where an item `p` units along row `row` (0 left, 1 right) of a belt on tile (x, y) is
 * drawn, in world pixels, into out = [x, y]: heading in direction d, shaped `shape` (0 straight, 1
 * or -1 a corner fed from its right or left). On a straight the rows run ROW_OFF either side of the
 * centre line; round a corner they follow two curves about the corner's centre, the row on the
 * inside of the turn (the right row turning right, the left turning left) on the tighter one. An
 * item keeps its row from tile to tile, so the curves meet the straights on either side exactly.
 */
function rowPoint(x, y, d, shape, row, p, out) {
  const f = p / SUB, o = row ? ROW_OFF : -ROW_OFF;
  let lx, ly;
  if (shape === 0) { lx = (f - 0.5) * T; ly = o; } else {
    // The belt's own frame for a corner fed from its right: in at the bottom edge, out at the
    // right, round the tile's bottom-right corner; fed from its left, the same mirrored top to
    // bottom (ly times shape), which also swaps which row is inside.
    const a = Math.PI + f * Math.PI / 2, rad = HALF - o * shape;
    lx = HALF + rad * Math.cos(a);
    ly = (HALF + rad * Math.sin(a)) * shape;
  }
  let wx = lx, wy = ly;
  if (d === 1) { wx = -ly; wy = lx; } else if (d === 2) { wx = -lx; wy = -ly; } else if (d === 3) { wx = ly; wy = -lx; }
  out[0] = x * T + HALF + wx;
  out[1] = y * T + HALF + wy - 1;
  return out;
}

// ---------------------------------------------------------------------------------------------

/**
 * @param {Object} [budget] the renderer's painting budget (spritecache.js): on a new scale the old
 *   sprites are drawn scaled until each is painted again, and jobs() lists them all for painting
 *   ahead of need.
 */
export function createBackArt(budget = createPaintBudget({ ms: Infinity })) {
  let scale = 1;
  /**
   * Item sprites by code, and part sprites by key (kind * 4096 + a * 64 + b: a is the facing and b the
   * chevron step or state for most parts; a Returns Drop's faces and open outlets; 0.5).
   */
  const paintItemSprite = (code) => makeSprite(ITEM, scale, (g) => paintItem(g, code));
  const items = createSpriteCache(budget, paintItemSprite);
  const parts = createSpriteCache(budget, (key) => makeSprite(PART, scale, (g) => PAINT[key >> 12](g, (key >> 6) & 63, key & 63)));
  /** Pay floating up from Clearance Bins: { i, v, t }, oldest first. */
  const floats = [];
  /** (0.5) Items going up through a hatch: a fixed pool, { on, code, x, y (where it starts), sc (its size there), t0 (game tick) }. */
  const risers = [];
  for (let k = 0; k < 24; k++) risers.push({ on: false, code: 0, x: 0, y: 0, sc: 1, t0: 0 });
  /**
   * (0.5) Per Back tile, the game tick + 1 of its part's last one-off moment (an Intern handing up, a
   * BOGO Machine's copies, a Side Shover flipped; 0 none), and for an Intern the item he handed up.
   */
  let fxAt = new Int32Array(0), fxCode = new Int32Array(0);
  /**
   * (0.5) Per Bundler tile: [the bundle being made, its job's length in ticks, the left and the right
   * hand as last seen], so its ring fills at the right pace (the part does not keep the length).
   */
  let jobs4 = new Float64Array(0);
  /** The tiles the last draw() drew parts on: x0, y0 to x1, y1 (end exclusive). */
  const bounds = { x0: 0, y0: 0, x1: 0, y1: 0 };

  function setScale(r) {
    if (r === scale) return;
    scale = r;
    items.rescale();
    parts.rescale();
  }

  /** An item's sprite (null for a code that is no item). */
  function itemSprite(code) {
    const c = code % DOTS;
    if (!(c === 1 || itemMask(c))) return null;
    let sp = items.have(code);
    if (!sp) {
      budget.begin();
      sp = paintItemSprite(code);
      budget.end();
      items.put(code, sp, code);
    }
    return sp;
  }

  /** Every item and part sprite the game `s` can need, for the prepaint queue ([cache, key, args]). */
  function jobs(s = null) {
    const out = [[items, 1, 1], [items, DOTS + 1, DOTS + 1]];
    // (0.5: every single supply at every brand; bundles are painted when first seen.)
    for (let n = 0; n < 4; n++) for (let tier = 1; tier <= 4; tier++) for (const k of [0, DOTS]) { const c = k + 10000 + tier * 10 ** n; out.push([items, c, c]); }
    const add = (kind, d, step) => { const key = kind * 4096 + d * 64 + step; out.push([parts, key, key]); };
    for (let d = 0; d < 4; d++) {
      add(SPLIT, d, 0); add(SWAP, d, 0); add(SHUFFLE, d, 0); add(INTERN, d, 0); add(INTERN, d, 1); add(INTERN, d, 2);
      add(BUNDLE, d, 0); add(BUNDLE, d, 1); add(BOGO, d, 0); add(BOGO, d, 1);
      for (let st = 0; st < 4; st++) add(SHOVE, d, st);
    }
    // (A Returns Drop's faces and open outlets, for the store's own drops: every way its open faces
    // could be taken from.)
    const back = s && s.back;
    if (back) {
      for (let i = 0; i < back.length; i++) {
        if (!back[i] || back[i].k !== 'drop') continue;
        const faces = dropFaces(s, i);
        for (let open = 0; open < 16; open++) if ((open & faces) === open) add(DROP, faces, open);
      }
    }
    for (const id of Object.values(MACHINE_ID)) for (let d = 0; d < 4; d++) { add(id, d, 0); add(id, d, 1); }
    for (const d of [1, 3]) for (let st = 0; st < PHASES; st++) add(BRIDGE, d, st);
    for (let k = 0; k < 3; k++) add(HATCH, k, 0);
    add(BIN, 0, 0); add(NOFEED, 0, 0);
    return out;
  }

  // (0.5: 11 was the Rebrander's and is the Bundler's; 12, the Dumbwaiter's, and 13, the Side
  // Splitter's, are gone. 18 is a hatch frame, 19 the "not supplied" badge.)
  const SPLIT = 1, BRIDGE = 2, DROP = 3, BIN = 4, INTERN = 5, BUNDLE = 11, SHOVE = 16, BOGO = 17, SWAP = 14, SHUFFLE = 15, HATCH = 18, NOFEED = 19;
  // (A machine's sprite is per kind: 6 to 10. For machines, the Bundler and the BOGO Machine the
  // second number is 1 at work; for a Side Shover its side plus 2 when bold (zoomed out); for a
  // Returns Drop its faces and its open outlets; for a hatch frame its kind, HATCH_DIM to HATCH_ON_BRIDGE.)
  const MACHINE_ID = { still: 6, cannery: 7, spooler: 8, bender: 10 };
  const PAINT = {
    [SPLIT]: paintSplitPlate, [BRIDGE]: paintBridge, [DROP]: paintDrop, [BIN]: paintBin, [INTERN]: (g, d, pose) => paintIntern(g, d, pose),
    [BUNDLE]: (g, d, on) => paintBundler(g, d, on === 1), [BOGO]: (g, d, on) => paintBogo(g, d, on === 1),
    [SHOVE]: (g, d, st) => paintShove(g, d, st & 1, st > 1), [SWAP]: paintSwapPlate, [SHUFFLE]: paintShufflePlate,
    [HATCH]: (g, kind) => paintHatchFrame(g, kind), [NOFEED]: paintNoFeed,
  };
  /** (0.4.04) The plate sprite of each part with a hand for each row. */
  const PLATE = { shove: SHOVE, swap: SWAP, shuffle: SHUFFLE };
  for (const [k, id] of Object.entries(MACHINE_ID)) PAINT[id] = (g, d, on) => paintMachine(g, k, d, on === 1);
  function part(kind, d = 0, step = 0) {
    const key = kind * 4096 + d * 64 + step;
    let sp = parts.have(key);
    if (!sp) {
      budget.begin();
      sp = makeSprite(PART, scale, (g) => PAINT[kind](g, d, step));
      budget.end();
      parts.put(key, sp, key);
    }
    return sp.canvas;
  }
  const stamp = (ctx, img, cx, cy) => ctx.drawImage(img, cx - PART / 2, cy - PART / 2, PART, PART);
  function item(ctx, code, x, y) {
    const sp = itemSprite(code);
    if (sp) ctx.drawImage(sp.canvas, x - ITEM / 2, y - ITEM / 2, ITEM, ITEM);
  }

  /**
   * The session's events: a Clearance Bin paid for a supply floats "+$" up from it; (0.5) an item
   * taken up through a hatch rises from where it was and fades, an Unpaid Intern handing up raises his
   * arms, a BOGO Machine flashes as its copies appear, and a Side Shover flipped pulses. `s` is the
   * game the events came from (for where things are; without it only the bins' pay is shown).
   */
  function handle(events, now, s = null) {
    if (!events) return;
    for (const e of events) {
      if (e.e === 'binned' && e.v > 0) {
        // Several sales from one bin close together add up into one figure, not a stack of them.
        const last = floats.findLast((f) => f.i === e.i);
        if (last && now - last.t < 350) last.v += e.v;
        else floats.push({ i: e.i, v: e.v, t: now });
        continue;
      }
      if (!s || !s.back) continue;
      if (e.e === 'stocked') rise(s, e.c, e.at | 0);
      else if (e.e === 'made') { const p = s.back[e.i]; if (p && p.k === 'bogo') mark(s, e.i, 0); }
      else if (e.e === 'sided' && Number.isInteger(e.x) && Number.isInteger(e.y)) mark(s, e.y * s.w + e.x, 0);
    }
    if (floats.length > 40) floats.splice(0, floats.length - 40);
  }

  /** Notes the game tick of a one-off moment on tile i (an Intern's hand-up, a copy, a flip) for its part's drawing. */
  function mark(s, i, code) {
    if (fxAt.length !== s.back.length) { fxAt = new Int32Array(s.back.length); fxCode = new Int32Array(s.back.length); }
    if (!(i >= 0 && i < fxAt.length)) return;
    fxAt[i] = s.tick + 1;
    fxCode[i] = code;
  }

  /**
   * (0.5) Item `code` taken up into the building overhead from Back tile `at` (the stocked event):
   * it rises and fades there. Off a belt, from where it rode, as last seen; from an Unpaid Intern's
   * hands, held up over his head (he raises his arms first).
   */
  function rise(s, code, at) {
    const p = s.back[at];
    if (!p) return;
    const x = at % s.w, y = (at / s.w) | 0;
    let rx = x * T + HALF, ry = y * T + HALF, sc = BELT_K, delay = 0;
    if (p.k === 'intern') {
      mark(s, at, code);
      rx += UP[0]; ry += UP[1]; sc = 1; delay = RAISE;
    } else if (p.k === 'conv' && snap.length === s.back.length * SNAP) {
      // The item furthest along with that code on either row, as the belt was last seen.
      const b = at * SNAP;
      if (snap[b] && s.tick - (snap[b] - 1) <= 3) {
        let best = -1, row = 0;
        for (let r = 0; r < 2; r++) {
          const o = b + 1 + r * ROWSNAP;
          for (let k = 0; k < snap[o]; k++) if (snap[o + 1 + 2 * k] === code) { if (snap[o + 2 + 2 * k] > best) { best = snap[o + 2 + 2 * k]; row = r; } break; }
        }
        if (best >= 0) { rowPoint(x, y, p.d, backShape(s, at), row, Math.min(SUB, best + STEP), pt); rx = pt[0]; ry = pt[1]; }
      }
    }
    // A fixed pool: the oldest is reused in a burst.
    let r = risers[0];
    for (const c of risers) { if (!c.on) { r = c; break; } if (c.t0 < r.t0) r = c; }
    r.on = true; r.code = code; r.x = rx; r.y = ry; r.sc = sc; r.t0 = s.tick + delay;
  }

  /** (0.5) Items going up through the hatches: rising, growing a little and fading (game time). */
  function drawRisers(ctx, t) {
    for (const r of risers) {
      if (!r.on) continue;
      const dt = t - r.t0;
      // (Finished, or from the future: a reloaded game.)
      if (dt >= RISE_TICKS || dt < -RAISE - 2) { r.on = false; continue; }
      if (dt < 0) continue;
      const u = dt / RISE_TICKS, e = ease(u);
      ctx.globalAlpha = 1 - u * u;
      itemSmall(ctx, r.code, r.x, r.y - 18 * e, r.sc + (1 - r.sc) * e * 0.6);
    }
    ctx.globalAlpha = 1;
  }

  /**
   * The items of one row (`it`: code, pos, ... front first; `row` 0 the left, 1 the right) of a
   * lane on tile (x, y), heading in direction d, shaped `shape` (0 straight, 1 or -1 a corner fed
   * from its right or left), each on its own side of the belt (rowPoint). They are moved on by
   * `alpha` of a tick, as far as they will really get (see frontCap), so they glide smoothly and an
   * item waiting at the end does not creep forward and jump back each tick.
   */
  function laneItems(ctx, s, it, row, x, y, d, shape, alpha, tile = -1, t = 0) {
    const n = it ? it.length : 0;
    if (!n) return;
    const adv = STEP * alpha;
    let cap = frontCap(s, nb(s, x, y, d), d, row);
    for (let k = 0; k < n; k += 2) {
      const p0 = it[k + 1];
      const p = Math.max(p0, Math.min(cap, p0 + adv));
      cap = p - GAP;
      rowPoint(x, y, d, shape, row, p, pt);
      let ix = pt[0], iy = pt[1], sc = BELT_K;
      // An item that has just come on from the side, from an intern's hand or out of a part slides
      // in from there (only tiles with a glide started lately are searched: cheap with many items).
      if (gliding && tile >= 0 && marks[tile] && t - (marks[tile] - 1) <= MAX_GLIDE + 1) {
        const r = glides.find(tile, it[k], p0, s.tick, STEP, row);
        if (r) {
          const u = progress(r, t);
          glidePoint(r, u, ix, iy, pt);
          ix = pt[0]; iy = pt[1];
          // Out of a hand or a machine's front, it shrinks to its size on the belt on the way.
          sc = r.sc + (BELT_K - r.sc) * (r.lin ? u : ease(u));
          // Still crossing the part it came out of: drawn over it, after the parts.
          if (r.late && nLate < LATE) {
            lateCode[nLate] = it[k] + dots; lateXY[3 * nLate] = ix; lateXY[3 * nLate + 1] = iy; lateXY[3 * nLate + 2] = sc; nLate++;
            continue;
          }
        }
      }
      itemSmall(ctx, it[k] + dots, ix, iy, sc);
    }
  }

  // --- Glides (0.4, stage 5b; the rules in glide.js) ------------------------------------------
  // Per tile, what was on it when last looked at: belts [tick + 1, then for each of its two rows
  // (0.4.03) n, code, pos, ...] (SNAP numbers a tile, ROWSNAP a row), interns [tick + 1, held
  // code, hold time]. 0 for the tick means never seen. A row of a tile holds at most four items
  // (GAP apart, or a STEP less across a ring's break, within SUB).
  const MAXI = 4, ROWSNAP = 1 + 2 * MAXI, SNAP = 1 + 2 * ROWSNAP;
  let snap = new Int32Array(0), hands = new Int32Array(0);
  const glides = createGlides(160);
  // Per tile, the game tick + 1 of the last glide started there (so a belt with none skips the
  // search); per Splitter tile, the item it last showed in its hand and where: [code, x, y]; per
  // Intern tile (0.4.03), the item he last took and where it lay on the belt: [code, x, y] from his
  // tile's middle, so his reach starts from the row it really came off.
  let marks = new Int32Array(0), shown = new Float64Array(0), picked = new Float64Array(0);
  // (0.4.04) The same as `shown` for the right hand of a part with a hand for each row (its left
  // hand uses `shown`).
  let shown2 = new Float64Array(0);
  const pt = [0, 0];
  // Items still crossing a part, drawn after the parts (up to LATE a frame): code; x, y, size.
  const LATE = 96;
  const lateCode = new Int32Array(LATE), lateXY = new Float64Array(3 * LATE);
  let nLate = 0;
  const fresh = new Int32Array(MAXI + 2);
  /** Interns who handed something over this tick: their tiles (up to 32 a tick on screen). */
  const gave = new Int32Array(32);
  /** (0.4.04) Interns who took something this tick, looked at once every intern has been (notePick). */
  const took = new Int32Array(32);
  let nGave = 0, nTook = 0, gliding = 0, seenTick = -1;
  /** DOTS while zoomed out past DOT_ZOOM (items on belts are drawn as dots), else 0: set by draw(). */
  let dots = 0;
  /** Below this zoom (CSS pixels a tile) a glide would be a pixel or two: none are started. */
  const GLIDE_ZOOM = 14;

  /**
   * Starts a record: from (x0, y0) to (x1, y1), at game tick t0, onto row `row` of a belt (kind 0),
   * the item starting at size `sc` (BELT_K off a belt, 1 out of a hand or a machine's front).
   * Returns it, for more settings.
   */
  function startGlide(kind, tile, code, pos, x0, y0, x1, y1, t0, row = 0, sc = BELT_K) {
    const r = glides.take(t0);
    r.kind = kind; r.tile = tile; r.code = code; r.pos = pos; r.row = row; r.sc = sc;
    r.x0 = x0; r.y0 = y0; r.x1 = x1; r.y1 = y1;
    if (tile >= 0 && tile < marks.length) marks[tile] = t0 + 1;
    return r;
  }

  /**
   * A glide through a part (0.4.01): at about TRANSIT times belt speed, as long as its path of
   * `dist` world pixels needs (never more than MAX_GLIDE ticks), at an even pace, drawn over parts.
   */
  function transit(r, dist) {
    r.len = Math.max(2, Math.min(MAX_GLIDE, Math.round(dist / (BELT_PX * TRANSIT))));
    r.lin = 1; r.late = 1;
    return r;
  }

  /** True if the part on tile j swallows what is handed to it (a Clearance Bin). */
  const sink = (s, j) => { const q = j >= 0 ? s.back[j] : 0; return !!q && q.k === 'bin'; };
  /** True if the part on tile j works on what is handed to it (a machine, a Bundler, a BOGO Machine). */
  const maker = (s, j) => { const q = j >= 0 ? s.back[j] : 0; return !!q && (q.k === 'bundle' || q.k === 'bogo' || !!MACHINE_ID[q.k]); };

  /**
   * (0.5) Where a Bundler or BOGO Machine on tile j (facing d) holds what it took in, into out = [x, y]:
   * a Bundler's left (k 0) or right (k 1) intake; a BOGO Machine's one intake (k ignored).
   */
  function intakeAt(s, j, q, k, out) {
    const d = q.d & 3, x = (j % s.w) * T + HALF, y = ((j / s.w) | 0) * T + HALF;
    const lx = q.k === 'bundle' ? BUN_IN_X : BOGO_IN_X, ly = q.k === 'bundle' ? (k ? BUN_IN_Y : -BUN_IN_Y) : 0;
    out[0] = x + AHEAD_X[d] * lx - AHEAD_Y[d] * ly;
    out[1] = y + AHEAD_Y[d] * lx + AHEAD_X[d] * ly - 1;
    return out;
  }

  /**
   * Where an item put out by the part on tile j (code `code`, onto row `row`) was last seen, for its
   * glide onto the belt it went to: a Splitter's hand (where it was shown, or the end of the belt that
   * fed it) with the Splitter's middle to bend round; a Returns Drop's chute; a machine's or a
   * Bundler's front, where its product waits; (0.5) a BOGO Machine's tray for that row. Into o = [x, y,
   * cx, cy, curve, size there]; false for anything else.
   */
  function outOf(s, j, code, o, row = 0) {
    const q = j >= 0 ? s.back[j] : 0;
    if (!q) return false;
    const x = (j % s.w) * T + HALF, y = ((j / s.w) | 0) * T + HALF;
    if (q.k === 'split') {
      const b = j * 3;
      if (shown[b] === code) { o[0] = shown[b + 1]; o[1] = shown[b + 2]; } else {
        o[0] = x - AHEAD_X[q.d] * IN_AT; o[1] = y - AHEAD_Y[q.d] * IN_AT - 1;
      }
      o[2] = x; o[3] = y - 1; o[4] = 1; o[5] = BELT_K;
      return true;
    }
    if (TWO.has(q.k)) {
      // (0.4.04) Out of whichever hand showed that item; if both did, the one that let go of it.
      const b = j * 3, in0 = shown[b] === code, in1 = shown2[b] === code;
      const k = in0 && in1 ? (q.h === code && q.h2 !== code ? 1 : 0) : in1 ? 1 : 0;
      const sh = k ? shown2 : shown;
      if (sh[b] === code) { o[0] = sh[b + 1]; o[1] = sh[b + 2]; } else handAt(x, y, q.d, k, o);
      o[2] = x; o[3] = y - 1; o[4] = 1; o[5] = BELT_K;
      return true;
    }
    if (q.k === 'drop') { o[0] = x; o[1] = y - 4; o[4] = 0; o[5] = BELT_K; return true; }
    if (q.k === 'bogo') {
      const d = q.d & 3, ly = row ? BOGO_TRAY_Y : -BOGO_TRAY_Y;
      o[0] = x + AHEAD_X[d] * BOGO_TRAY_X - AHEAD_Y[d] * ly; o[1] = y + AHEAD_Y[d] * BOGO_TRAY_X + AHEAD_X[d] * ly - 1; o[4] = 0; o[5] = 0.7;
      return true;
    }
    if (q.k === 'bundle' || MACHINE_ID[q.k]) { o[0] = x + AHEAD_X[q.d] * 13; o[1] = y + AHEAD_Y[q.d] * 13 - 1; o[4] = 0; o[5] = 1; return true; }
    return false;
  }
  const src = [0, 0, 0, 0, 0, 0];

  /** Starts the glide of an item (on row `row` of belt tile i at pos, now at about (tx, ty)) out of part j. */
  function glideOut(s, i, code, pos, j, tx, ty, tick, row) {
    if (!outOf(s, j, code, src, row)) return false;
    const r = startGlide(0, i, code, pos, src[0], src[1], 0, 0, tick, row, src[5]);
    const dist = src[4] ? Math.hypot(src[2] - src[0], src[3] - src[1]) + Math.hypot(tx - src[2], ty - src[3]) : Math.hypot(tx - src[0], ty - src[1]);
    transit(r, dist);
    if (src[4]) { r.curve = 1; r.cx = src[2]; r.cy = src[3]; }
    return true;
  }

  /**
   * (0.4.03) The Unpaid Intern p on tile i (x, y) has just taken p.h off the belt behind him (or,
   * 0.4.04, from another intern's hand): notes where it lay, from his tile's middle, in picked[], so
   * his reach starts there. The rules keep
   * the row he took it from as `hr`; the spot is that row's front-most item of that code as the
   * belt was last seen (the belt's snapshot is still last tick's: interns are looked at first), a
   * step on. Unseen, the middle of that row.
   */
  function notePick(s, p, i, x, y, tick) {
    const c = i * 3;
    picked[c] = 0;
    const j = nb(s, x, y, ((p.d & 3) + 2) & 3), q = j >= 0 ? s.back[j] : 0;
    // (0.4.04) Handed to him by another intern facing him, one who let go this tick (only he can
    // have taken it: that intern's front is this tile): from that one's outstretched hand. He is
    // crossed off, so no belt takes him for the one who put its item down.
    for (let k = 0; k < nGave; k++) {
      const g = gave[k], r = g >= 0 ? s.back[g] : 0;
      if (!r || r.k !== 'intern' || nb(s, g % s.w, (g / s.w) | 0, r.d & 3) !== i) continue;
      gave[k] = -1;
      picked[c] = p.h;
      picked[c + 1] = ((g % s.w) - x) * T + HAND[r.d & 3][0];
      picked[c + 2] = (((g / s.w) | 0) - y) * T + HAND[r.d & 3][1];
      return;
    }
    if (!q || q.k !== 'conv') return;
    const row = p.hr ? 1 : 0, b = j * SNAP, o = b + 1 + row * ROWSNAP;
    let pos = SUB / 2;
    if (snap[b] && tick - (snap[b] - 1) <= 6) {
      for (let k = 0; k < snap[o]; k++) if (snap[o + 1 + 2 * k] === p.h) { pos = Math.min(END, snap[o + 2 + 2 * k] + STEP); break; }
    }
    rowPoint(j % s.w, (j / s.w) | 0, q.d, backShape(s, j), row, pos, pt);
    picked[c] = p.h; picked[c + 1] = pt[0] - (x * T + HALF); picked[c + 2] = pt[1] - (y * T + HALF);
  }

  /**
   * Once per tick: compares the visible interns and belts with what they held when last seen, and
   * starts a glide for each item that jumped (see glide.js). Cheap: a few numbers a visible belt.
   */
  function spot(s, vis, F) {
    const back = s.back, W = s.w, n = back.length;
    if (snap.length !== n * SNAP) {
      snap = new Int32Array(n * SNAP); hands = new Int32Array(n * 3); marks = new Int32Array(n); shown = new Float64Array(n * 3);
      picked = new Float64Array(n * 3); shown2 = new Float64Array(n * 3);
      glides.clear();
    }
    const tick = s.tick;
    const on = F.zoom >= GLIDE_ZOOM;
    nGave = 0; nTook = 0;
    const { x0, y0, x1, y1 } = vis;
    // Interns first, so a belt can tell an item from a hand from one from the side, and so where
    // an intern took his item from is read from the belts as they were last tick.
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
        const p = back[i];
        if (!p || p.k !== 'intern') continue;
        const b = i * 3, dt = tick - (hands[b] - 1);
        const held = hands[b + 1], was = hands[b + 2];
        const seen = on && hands[b] && dt >= 1 && dt <= 6;
        if (seen && held && (!p.h || p.h !== held || p.t > was)) {
          const j = nb(s, x, y, p.d);
          const hx = x * T + HALF + HAND[p.d][0], hy = y * T + HALF + HAND[p.d][1];
          if (sink(s, j)) startGlide(1, j, held, 0, hx, hy, (j % W) * T + HALF, ((j / W) | 0) * T + HALF + 4, tick, 0, 1);
          else if (nGave < gave.length) gave[nGave++] = i;
        }
        // (0.4.03) He has just taken something: from which row, and where it lay.
        // (Afterwards, 0.4.04: whether another intern handed it to him is known only once every
        // intern has been looked at.)
        if (p.h && (p.h !== held || p.t > was)) {
          picked[b] = 0;
          if (seen && nTook < took.length) took[nTook++] = i;
        }
        hands[b] = tick + 1; hands[b + 1] = p.h | 0; hands[b + 2] = p.t | 0;
      }
    }
    for (let k = 0; k < nTook; k++) { const i = took[k]; notePick(s, back[i], i, i % W, (i / W) | 0, tick); }
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
        const p = back[i];
        if (!p || p.k !== 'conv') continue;
        const b = i * SNAP, dt = tick - (snap[b] - 1);
        if (on && snap[b] && dt >= 1 && dt <= 6) {
          const cx = x * T + HALF, cy = y * T + HALF, d = p.d, sh = backShape(s, i);
          // Each row on its own (0.4.03): an item never changes row on a tile, so a row is
          // compared only with itself.
          for (let row = 0; row < 2; row++) {
            const it = row ? p.it2 : p.it, o = b + 1 + row * ROWSNAP;
            if (!it || it.length > 2 * MAXI) continue;
            const left = matchLane(snap, o + 1, snap[o], it, dt, STEP, fresh);
            for (let k = 0; k < it.length >> 1; k++) {
              if (!fresh[k]) continue;
              const code = it[2 * k], pos = it[2 * k + 1];
              rowPoint(x, y, d, sh, row, pos, pt);
              const tx = pt[0], ty = pt[1];
              // From an intern's hand: one who stands facing this tile and just let go (each
              // intern puts down one item, so he is crossed off once matched).
              let from = -1;
              for (let g = 0; g < nGave; g++) {
                const q = gave[g] >= 0 ? back[gave[g]] : null;
                if (q && nb(s, gave[g] % W, (gave[g] / W) | 0, q.d) === i) { from = gave[g]; gave[g] = -1; break; }
              }
              if (from >= 0) {
                const q = back[from];
                startGlide(0, i, code, pos, (from % W) * T + HALF + HAND[q.d][0], ((from / W) | 0) * T + HALF + HAND[q.d][1], 0, 0, tick, row, 1);
                continue;
              }
              // Come on at the start: out of the part behind (a Splitter, a Returns Drop, a
              // machine), or on a corner the part at its feeding side, from where it was last
              // seen; off another belt it moved on as usual.
              if (pos <= STEP * dt + 1) {
                const from2 = sh === 0 ? (d + 2) & 3 : sh === 1 ? (d + 1) & 3 : (d + 3) & 3;
                glideOut(s, i, code, pos, nb(s, x, y, from2), tx, ty, tick, row);
                continue;
              }
              // Too far along to have come on at the start: from the side its row is on (whatever
              // feeds a belt from the side loads the row nearest it).
              const side = row ? (d + 1) & 3 : (d + 3) & 3;
              if (!sendsInto(s, nb(s, x, y, side), (side + 2) & 3)) continue;
              if (glideOut(s, i, code, pos, nb(s, x, y, side), tx, ty, tick, row)) continue;
              startGlide(0, i, code, pos, cx + AHEAD_X[side] * HALF, cy + AHEAD_Y[side] * HALF - 1, 0, 0, tick, row);
            }
            // The front item went on into a Bin (it drops in), a machine (it goes in at the side
            // it came), (0.5) a Bundler's or a BOGO Machine's intake from behind (it slides into
            // the intake and is held there), or a Splitter (it slides on into the Splitter's hand),
            // from the end of its own row. (One taken up through a hatch rises: rise().)
            const j = nb(s, x, y, d);
            if (left > 0 && j >= 0) {
              rowPoint(x, y, d, sh, row, END, pt);
              const ex = pt[0], ey = pt[1], code0 = snap[o + 1];
              const jx = (j % W) * T + HALF, jy = ((j / W) | 0) * T + HALF;
              const q = back[j];
              if (sink(s, j)) startGlide(1, j, code0, 0, ex, ey, jx, jy + 4, tick);
              else if (q && (q.k === 'bundle' || q.k === 'bogo') && q.d === d) {
                // (A Bundler's left row fills its left hand; whatever its hands got, the drawing
                // looks for a hold of that item into that hand.)
                const k = q.k === 'bundle' ? row : 0;
                intakeAt(s, j, q, k, pt);
                const hx = pt[0], hy = pt[1];
                transit(startGlide(2, j, code0, 0, ex, ey, hx, hy, tick, k), Math.hypot(hx - ex, hy - ey));
              } else if (maker(s, j)) startGlide(1, j, code0, 0, ex, ey, jx - AHEAD_X[d] * 8, jy - AHEAD_Y[d] * 8, tick);
              else if (back[j] && back[j].k === 'split' && back[j].d === d) {
                const hx = jx - AHEAD_X[d] * HOLD_AT, hy = jy - AHEAD_Y[d] * HOLD_AT - 1;
                transit(startGlide(2, j, code0, 0, ex, ey, hx, hy, tick), Math.hypot(hx - ex, hy - ey));
              } else if (back[j] && TWO.has(back[j].k) && back[j].d === d) {
                // (0.4.04) Into the hand for its row; for a Shuffler, whichever hand it went to.
                const q = back[j];
                const k = q.k === 'shuffle' ? (q.h2 === code0 && q.h !== code0 ? 1 : 0) : row;
                handAt(jx, jy, d, k, pt);
                const hx = pt[0], hy = pt[1];
                transit(startGlide(2, j, code0, 0, ex, ey, hx, hy, tick, k), Math.hypot(hx - ex, hy - ey));
              }
            }
          }
        }
        snap[b] = tick + 1;
        for (let row = 0; row < 2; row++) {
          const it = row ? p.it2 : p.it, o = b + 1 + row * ROWSNAP;
          const m = it ? Math.min(MAXI, it.length >> 1) : 0;
          snap[o] = m;
          for (let k = 0; k < 2 * m; k++) snap[o + 1 + k] = it[k];
        }
      }
    }
    if (!on) return;
    // A Splitter that let go of what it showed in its hand (empty now, or holding one that came in
    // this tick) straight into a machine, a Bundler, a BOGO Machine or a Bin: it goes in there, the
    // way it took last (r). (Onto a belt, the belt's own glide above takes it from the hand.)
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
        const p = back[i];
        if (p && TWO.has(p.k)) { letGo(s, p, i, x, y, tick); continue; }
        if (!p || p.k !== 'split' || !shown[i * 3]) continue;
        const r = p.h ? glides.held(i, p.h) : null;
        if (p.h && !(r && r.t0 === tick)) continue;
        const d = p.d, way = p.r === 0 ? d : p.r === 1 ? (d + 3) & 3 : (d + 1) & 3;
        const j = nb(s, x, y, way);
        if (!(sink(s, j) || maker(s, j))) continue;
        const jx = (j % W) * T + HALF, jy = ((j / W) | 0) * T + HALF;
        startGlide(1, j, shown[i * 3], 0, shown[i * 3 + 1], shown[i * 3 + 2], jx - AHEAD_X[way] * 6, jy - AHEAD_Y[way] * 6, tick).len = 7;
      }
    }
  }

  /**
   * (0.4.04) A part with a hand for each row (p, on tile i at x, y) that let go of what a hand
   * showed (empty now, or holding one that came in this tick) straight on into a machine, a Bundler,
   * a BOGO Machine or a Bin: it goes in there. (Onto a belt, the belt's own glide takes it from the
   * hand.)
   */
  function letGo(s, p, i, x, y, tick) {
    const W = s.w;
    for (let k = 0; k < 2; k++) {
      const sh = k ? shown2 : shown, b = i * 3, code = sh[b];
      if (!code) continue;
      const h = k ? p.h2 : p.h;
      const r = h ? glides.held(i, h, k) : null;
      if (h && !(r && r.t0 === tick)) continue;
      const way = p.d, j = nb(s, x, y, way);
      if (!(sink(s, j) || maker(s, j))) continue;
      const jx = (j % W) * T + HALF, jy = ((j / W) | 0) * T + HALF;
      startGlide(1, j, code, 0, sh[b + 1], sh[b + 2], jx - AHEAD_X[way] * 6, jy - AHEAD_Y[way] * 6, tick).len = 7;
    }
  }

  /** Items dropping into a Bin or a machine: moving in, shrinking and fading as they fall. */
  function drawSinks(ctx, t) {
    for (const r of glides.pool) {
      if (!r.on || r.kind !== 1) continue;
      const f = progress(r, t), e = ease(f);
      ctx.globalAlpha = 1 - f * 0.7;
      itemSmall(ctx, r.code, r.x0 + (r.x1 - r.x0) * e, r.y0 + (r.y1 - r.y0) * e, r.sc * (1 - 0.65 * f));
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Every part and item of The Back on the visible tiles `vis` ({x0, y0, x1, y1}, end exclusive),
   * in three passes: belts flat on the floor, the items riding them, then everything standing up
   * (row by row, so an intern's head goes over the part above him). `floats`: draw the Clearance
   * Bins' pay too. Returns how many parts it drew.
   */
  function draw(ctx, s, vis, F, base, belts, now, withFloats = false) {
    const back = s.back;
    if (!back) return 0;
    const W = s.w;
    const { x0, y0, x1, y1 } = vis;
    const phase = (((F.time * SPEED * T) % SP) + SP) % SP;
    const step = Math.min(PHASES - 1, ((phase / SP) * PHASES) | 0);
    let n = 0;
    bounds.x0 = x1; bounds.y0 = y1; bounds.x1 = x0; bounds.y1 = y0;
    // 1. Belts: every belt tile, the belts under a Splitter, and an Overpass's lower lane.
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
        const p = back[i];
        if (!p) continue;
        n++;
        // (The box round everything drawn, for the renderer's faint layer.)
        if (x < bounds.x0) bounds.x0 = x;
        if (x >= bounds.x1) bounds.x1 = x + 1;
        if (y < bounds.y0) bounds.y0 = y;
        if (y >= bounds.y1) bounds.y1 = y + 1;
        if (p.k === 'conv') {
          const d = p.d, sh = backShape(s, i);
          let type = 4;
          if (!sh) type = (sendsInto(s, nb(s, x, y, (d + 2) & 3), d) ? 0 : 1) | (takesFrom(s, nb(s, x, y, d), d) ? 0 : 2);
          drawBeltTile(ctx, x, y, d, sh, type, phase, belts, base);
        } else if (p.k === 'split') {
          // In from behind and straight on, and curving off to each side that something takes from.
          const d = p.d, l = (d + 3) & 3, r = (d + 1) & 3;
          drawBeltTile(ctx, x, y, d, 0, takesFrom(s, nb(s, x, y, d), d) ? 0 : 2, phase, belts, base);
          if (takesFrom(s, nb(s, x, y, l), l)) drawBeltTile(ctx, x, y, l, -1, 4, phase, belts, base);
          if (takesFrom(s, nb(s, x, y, r), r)) drawBeltTile(ctx, x, y, r, 1, 4, phase, belts, base);
        } else if (TWO.has(p.k)) {
          // (0.4.04) In from behind and straight on.
          const d = p.d;
          drawBeltTile(ctx, x, y, d, 0, takesFrom(s, nb(s, x, y, d), d) ? 0 : 2, phase, belts, base);
        } else if (p.k === 'over') {
          drawBeltTile(ctx, x, y, overpassDirs(s, i)[0], 0, 0, phase, belts, base);
        }
      }
    }
    if (!n) return 0;
    // Items that jumped since the last tick start gliding (once a tick; see glide.js).
    if (s.tick !== seenTick) { seenTick = s.tick; spot(s, vis, F); }
    const t = s.tick + F.alpha;
    glides.expire(t);
    gliding = 0;
    for (const r of glides.pool) if (r.on) { gliding = 1; break; }
    // 2. Items on belts and on the Overpass's lower lane, both rows (0.4.03); dots when zoomed out.
    const alpha = F.alpha;
    dots = F.zoom > 0 && F.zoom < DOT_ZOOM ? DOTS : 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
        const p = back[i];
        if (!p) continue;
        if (p.k === 'conv') {
          const sh = backShape(s, i);
          laneItems(ctx, s, p.it, 0, x, y, p.d, sh, alpha, i, t);
          laneItems(ctx, s, p.it2, 1, x, y, p.d, sh, alpha, i, t);
        } else if (p.k === 'over') {
          const da = overpassDirs(s, i)[0];
          laneItems(ctx, s, p.a, 0, x, y, da, 0, alpha);
          laneItems(ctx, s, p.a2, 1, x, y, da, 0, alpha);
        }
      }
    }
    // 3. What stands up, row by row.
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
        const p = back[i];
        if (!p) continue;
        const cx = x * T + HALF, cy = y * T + HALF;
        switch (p.k) {
          case 'split':
            stamp(ctx, part(SPLIT, p.d), cx, cy);
            if (p.h) {
              // What it holds, on the input side of the plate: still sliding in off the belt, or
              // waiting there while every way out is backed up.
              let hx = cx - AHEAD_X[p.d] * HOLD_AT, hy = cy - AHEAD_Y[p.d] * HOLD_AT - 1;
              const r = gliding ? glides.held(i, p.h) : null;
              if (r) { glidePoint(r, progress(r, t), r.x1, r.y1, pt); hx = pt[0]; hy = pt[1]; }
              // (At a belt's item size: it slides in off a belt and out onto one.)
              itemSmall(ctx, p.h + dots, hx, hy, BELT_K);
              if (shown.length > i * 3) { shown[i * 3] = p.h; shown[i * 3 + 1] = hx; shown[i * 3 + 2] = hy; }
            } else if (shown.length > i * 3) shown[i * 3] = 0;
            break;
          case 'shove':
          case 'swap':
          case 'shuffle':
            // (0.4.04) The plate, then what each hand holds, on its own row's side. (0.5: a Side
            // Shover is its plough and the side it pushes to, bolder when zoomed out; it pulses a
            // moment when flipped.)
            if (p.k === 'shove') {
              stamp(ctx, part(SHOVE, p.d, (p.sd & 1) + (dots ? 2 : 0)), cx, cy);
              flipPulse(ctx, i, cx, cy, t);
            } else stamp(ctx, part(PLATE[p.k], p.d, 0), cx, cy);
            for (let k = 0; k < 2; k++) {
              const h = k ? p.h2 : p.h, sh = k ? shown2 : shown;
              if (!h) { if (sh.length > i * 3) sh[i * 3] = 0; continue; }
              handAt(cx, cy, p.d, k, pt);
              let hx = pt[0], hy = pt[1];
              const r = gliding ? glides.held(i, h, k) : null;
              if (r) { glidePoint(r, progress(r, t), r.x1, r.y1, pt); hx = pt[0]; hy = pt[1]; }
              itemSmall(ctx, h + dots, hx, hy, BELT_K);
              if (sh.length > i * 3) { sh[i * 3] = h; sh[i * 3 + 1] = hx; sh[i * 3 + 2] = hy; }
            }
            break;
          case 'over': {
            const db = overpassDirs(s, i)[1];
            stamp(ctx, part(BRIDGE, db, step), cx, cy);
            laneItems(ctx, s, p.b, 0, x, y, db, 0, alpha);
            laneItems(ctx, s, p.b2, 1, x, y, db, 0, alpha);
            break;
          }
          case 'drop': {
            // (0.5) Set into the wall: a door on each face meeting open floor.
            const faces = dropFaces(s, i), open = dropOutlets(s, i) & faces;
            stamp(ctx, part(DROP, faces, open), cx, cy);
            break;
          }
          case 'bin':
            stamp(ctx, part(BIN), cx, cy);
            break;
          case 'intern':
            drawIntern(ctx, p, i, cx, cy, F, t);
            break;
          case 'bundle':
            drawBundler(ctx, s, p, i, cx, cy, F, t);
            break;
          case 'bogo':
            drawBogo(ctx, s, p, i, cx, cy, F, t);
            break;
          default:
            if (MACHINE_ID[p.k]) drawMaker(ctx, p, MACHINE_ID[p.k], cx, cy, F, makeTicks(s));
        }
      }
    }
    // (0.5) The hatches under the shop's security: their frames, and each building's gauges or mark.
    // (Not in the shop floor's faint layer, where the buildings themselves stand over them.)
    if (withFloats) drawHatches(ctx, s, vis, F);
    // Items still crossing the part they came out of, over the parts.
    for (let k = 0; k < nLate; k++) itemSmall(ctx, lateCode[k], lateXY[3 * k], lateXY[3 * k + 1], lateXY[3 * k + 2]);
    nLate = 0;
    if (gliding) drawSinks(ctx, t);
    drawRisers(ctx, t);
    if (withFloats && floats.length) drawFloats(ctx, s, now);
    return n;
  }

  /** How long a BOGO Machine's flash and a Side Shover's flip pulse last, in game ticks. */
  const FLASH_TICKS = 7;
  /** Game ticks since tile i's last one-off moment (see mark), or Infinity for none. */
  const since = (i, t) => (fxAt.length > i && fxAt[i] ? t - (fxAt[i] - 1) : Infinity);

  /** (0.5) A Side Shover just flipped: a bright ring round it, spreading and fading. */
  function flipPulse(ctx, i, cx, cy, t) {
    const dt = since(i, t);
    if (!(dt >= 0 && dt < FLASH_TICKS)) return;
    const u = dt / FLASH_TICKS;
    ctx.globalAlpha = 1 - u;
    ctx.beginPath(); ctx.arc(cx, cy - 1, 16 + 10 * u, 0, TAU);
    ctx.lineWidth = 4; ctx.strokeStyle = SHOVE_GO; ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** World point of (lx, ly) in the frame of a part facing d centred on (cx, cy), into pt. */
  function local(cx, cy, d, lx, ly) {
    pt[0] = cx + AHEAD_X[d] * lx - AHEAD_Y[d] * ly;
    pt[1] = cy + AHEAD_Y[d] * lx + AHEAD_X[d] * ly;
    return pt;
  }

  /**
   * A machine (sprite `id`): at work, its lamp is lit, it shudders a little and a ring fills round its
   * window as the job goes on, `total` ticks a job; what it has made and cannot hand on yet waits at
   * its front; junk waiting to go into it shows as small pips at its back.
   */
  function drawMaker(ctx, p, id, cx, cy, F, total) {
    const on = p.t > 0;
    const jig = on ? Math.sin(F.time * 47) * 0.6 : 0;
    stamp(ctx, part(id, p.d, on ? 1 : 0), cx + jig, cy);
    if (on && total > 0) {
      const f = Math.max(0, Math.min(1, 1 - (p.t - F.alpha) / total));
      ctx.beginPath();
      ctx.arc(cx + jig, cy - 1, 11.5, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2);
      ctx.lineCap = 'round';
      ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.stroke();
      ctx.lineWidth = 2.2; ctx.strokeStyle = '#7CFC00'; ctx.stroke();
      ctx.lineCap = 'butt';
    }
    if (p.out) item(ctx, p.out, cx + AHEAD_X[p.d] * 13, cy + AHEAD_Y[p.d] * 13 - 1);
    for (let k = 0; k < p.n; k++) {
      // Along the back edge, across the line of travel.
      const bx = cx - AHEAD_X[p.d] * 18.5 + AHEAD_Y[p.d] * (k * 6 - 3), by = cy - AHEAD_Y[p.d] * 18.5 - AHEAD_X[p.d] * (k * 6 - 3);
      ctx.beginPath(); ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = C.cardboard; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = INK; ctx.stroke();
    }
  }

  /**
   * (0.5) The Bundler on tile i at work: what each hand holds in its intake (sliding in off the belt),
   * and while it makes a bundle (t > 0), the bundle inside the wrapping ring, the ring filling green
   * as the job goes on and the roll of film going round it. Its job's length is worked out from the
   * two items last seen in its hands (the part does not keep it); seen only mid-job, from what it is
   * making, which is right unless both were the same (then a brand too slow, so the ring starts part
   * full: never wrong by more than that). What it made waits at its front.
   */
  function drawBundler(ctx, s, p, i, cx, cy, F, t) {
    const on = p.t > 0, d = p.d & 3;
    const jig = on ? Math.sin(F.time * 47) * 0.6 : 0;
    stamp(ctx, part(BUNDLE, d, on ? 1 : 0), cx + jig, cy);
    if (jobs4.length !== s.back.length * 4) jobs4 = new Float64Array(s.back.length * 4);
    const b = i * 4;
    if (on && p.m) {
      if (jobs4[b] !== p.m) {
        jobs4[b] = p.m;
        const known = jobs4[b + 2] && jobs4[b + 3] && bundleOf(jobs4[b + 2], jobs4[b + 3]) === p.m;
        jobs4[b + 1] = Math.max(p.t, known ? bundleTicks(s, jobs4[b + 2], jobs4[b + 3]) : bundleTicks(s, p.m, p.m));
      }
    } else jobs4[b] = 0;
    jobs4[b + 2] = p.h | 0; jobs4[b + 3] = p.h2 | 0;
    for (let k = 0; k < 2; k++) {
      const h = k ? p.h2 : p.h;
      if (!h) continue;
      local(cx, cy - 1, d, BUN_IN_X, k ? BUN_IN_Y : -BUN_IN_Y);
      let hx = pt[0], hy = pt[1];
      const r = gliding ? glides.held(i, h, k) : null;
      if (r) { glidePoint(r, progress(r, t), r.x1, r.y1, pt); hx = pt[0]; hy = pt[1]; }
      itemSmall(ctx, h + dots, hx, hy, BELT_K);
    }
    local(cx + jig, cy, d, BUN_RING_X, 0);
    const rx = pt[0], ry = pt[1];
    if (on && p.m) {
      itemSmall(ctx, p.m + dots, rx, ry - 0.5, 0.6);
      const f = Math.max(0, Math.min(1, 1 - (p.t - F.alpha) / (jobs4[b + 1] || p.t)));
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(rx, ry, BUN_RING_R, -Math.PI / 2, -Math.PI / 2 + f * TAU);
      ctx.lineWidth = 2.6; ctx.strokeStyle = '#7CFC00'; ctx.stroke();
      // The film roll going round, trailing film: from the game's clock, so it stops when paused.
      const a = F.time * 7;
      ctx.beginPath(); ctx.arc(rx, ry, BUN_RING_R, a - 1.3, a);
      ctx.lineWidth = 3.2; ctx.strokeStyle = 'rgba(220,240,255,0.7)'; ctx.stroke();
      ctx.lineCap = 'butt';
      circle(ctx, rx + Math.cos(a) * BUN_RING_R, ry + Math.sin(a) * BUN_RING_R, 2.8, C.paper, 1.3);
    }
    if (p.out) item(ctx, p.out, cx + AHEAD_X[d] * 13, cy + AHEAD_Y[d] * 13 - 1);
  }

  /**
   * (0.5) The BOGO Machine on tile i: the item it is copying in its intake (sliding in off the belt),
   * a scanning light sweeping its glass while it copies, the two copies in their trays (the left one
   * on its left) and a white flash in the trays the moment they appear (the made event).
   */
  function drawBogo(ctx, s, p, i, cx, cy, F, t) {
    const on = p.t > 0, d = p.d & 3;
    const jig = on ? Math.sin(F.time * 47) * 0.6 : 0;
    stamp(ctx, part(BOGO, d, on ? 1 : 0), cx + jig, cy);
    if (on) {
      // The copier's light: a bright bar across the glass, sweeping back to front.
      const u = (F.time * 1.6) % 1, lx = -6 + 12 * u;
      local(cx + jig, cy, d, lx, -10); const ax = pt[0], ay = pt[1];
      local(cx + jig, cy, d, lx, 10);
      ctx.globalAlpha = 0.75;
      line(ctx, ax, ay, pt[0], pt[1], '#b9f3ff', 2.4);
      ctx.globalAlpha = 1;
    }
    if (p.h) {
      local(cx, cy - 1, d, BOGO_IN_X, 0);
      let hx = pt[0], hy = pt[1];
      const r = gliding ? glides.held(i, p.h, 0) : null;
      if (r) { glidePoint(r, progress(r, t), r.x1, r.y1, pt); hx = pt[0]; hy = pt[1]; }
      itemSmall(ctx, p.h + dots, hx, hy, BELT_K);
    }
    const dt = since(i, t);
    for (let k = 0; k < 2; k++) {
      local(cx, cy - 1, d, BOGO_TRAY_X, k ? BOGO_TRAY_Y : -BOGO_TRAY_Y);
      const tx = pt[0], ty = pt[1], c = k ? p.cp2 : p.cp;
      if (c) itemSmall(ctx, c + dots, tx, ty, 0.7);
      if (dt >= 0 && dt < FLASH_TICKS) {
        const u = dt / FLASH_TICKS;
        ctx.globalAlpha = 0.85 * (1 - u);
        ctx.beginPath(); ctx.arc(tx, ty, 5 + 7 * u, 0, TAU);
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  /** Ticks an Unpaid Intern holds an item before handing it over (the rules' own number). */
  const HOLD = Math.max(1, Math.round(BACK.internSecs * TICK_HZ));

  /**
   * An Unpaid Intern at work (0.4.01, the owner): he reaches back to the belt, grabs the item, swings
   * it over and holds it out over the tile in front until it is taken; with nothing to do he stands
   * on his phone, swaying a little. The swing is worked out from his hold time left (p.t) and the
   * tick's fraction, so it is smooth between ticks and the same on every screen; the sway and a
   * blocked intern's impatient jiggle come from the screen's clock. Far zoomed out, one still pose.
   * (0.5) Having just handed something up to the security overhead, he raises it over his head,
   * arms up, and lets go (the item rises on from there: rise()).
   */
  function drawIntern(ctx, p, i, cx, cy, F, t) {
    const d = p.d & 3;
    if (F.zoom > 0 && F.zoom < GLIDE_ZOOM) {
      stamp(ctx, part(INTERN, d, 0), cx, cy);
      if (p.h) item(ctx, p.h, cx + HAND[d][0], cy + HAND[d][1]);
      return;
    }
    const now = F.now || 0;
    const up = since(i, t);
    if (!p.h && up >= 0 && up < UP_TICKS) {
      stamp(ctx, part(INTERN, d, 1), cx, cy);
      // From where he held it out, up over his head in RAISE ticks; arms stay up a moment after.
      const u = smooth(Math.min(1, up / RAISE));
      const hx = HAND[d][0] + (UP[0] - HAND[d][0]) * u, hy = HAND[d][1] + (UP[1] - HAND[d][1]) * u;
      internArms(ctx, cx, cy, hx, hy);
      if (up < RAISE && fxCode[i]) itemSmall(ctx, fxCode[i], cx + hx, cy + hy - 2, 1);
      return;
    }
    if (!p.h) {
      // Bored: on his phone, swaying on his feet, each intern to his own beat.
      const sway = Math.sin(now / 900 + (i % 7)) * 0.9;
      stamp(ctx, part(INTERN, d, 2), cx + sway, cy);
      return;
    }
    stamp(ctx, part(INTERN, d, 1), cx, cy);
    const f = p.t > 0 ? Math.max(0, Math.min(1, (HOLD - p.t + F.alpha) / HOLD)) : 1;
    // (0.4.03) Pulled off the row it lay on, when that was seen (notePick).
    const c = i * 3, seen = picked.length > c && picked[c] === p.h;
    const pose = seen ? internPose(d, f, picked[c + 1], picked[c + 2]) : internPose(d, f);
    // Held out and nobody taking it: he jiggles it at them.
    const jig = p.t > 0 ? 0 : Math.sin(now / 70) * 1.3;
    let hx = pose.hx, hy = pose.hy + jig;
    // (0.5) He has just handed something up and already picked the next off the belt (a busy belt):
    // his arms go up over his head first, then swing down to the new item over two ticks.
    if (up >= 0 && up < RAISE + 2) {
      const u = smooth(Math.min(1, up / RAISE)), k = smooth(Math.max(0, Math.min(1, (up - RAISE) / 2)));
      const ux = HAND[d][0] + (UP[0] - HAND[d][0]) * u, uy = HAND[d][1] + (UP[1] - HAND[d][1]) * u;
      hx = ux + (hx - ux) * k; hy = uy + (hy - uy) * k;
    }
    internArms(ctx, cx, cy, hx, hy);
    itemSmall(ctx, p.h, cx + pose.ix, cy + pose.iy + jig, pose.k);
  }

  /** An item sprite drawn smaller, centred on (x, y). */
  function itemSmall(ctx, code, x, y, k) {
    const sp = itemSprite(code);
    if (sp) ctx.drawImage(sp.canvas, x - (ITEM * k) / 2, y - (ITEM * k) / 2, ITEM * k, ITEM * k);
  }

  /** The dash of the red outline round a building nothing in The Back can feed (made once). */
  const NOFEED_DASH = [6, 4], NO_DASH = [];

  /**
   * (0.5) The hatches on the visible tiles: a frame on every tile under a security building with
   * hatches (hatches.js: bright brackets over a belt, on an Overpass's bridge only, dim over anything
   * else), then for each such building on screen, on its anchor tile, where its Dumbwaiter's gauges
   * used to be: a bar for each supply it takes (filled to its units out of the most it holds) in a
   * small panel in the tile's top right corner, the red lamp at its top left while it has a wire
   * direction and no Razor Wire (wantsWire), and, if nothing in The Back can feed it (no belt under
   * it, no Intern beside it), a dashed red outline round it with the "not supplied" badge in its
   * middle. Zoomed out (marks.js), the gauges become its status mark, with the badge beside it.
   */
  function drawHatches(ctx, s, vis, F) {
    const grid = s.grid;
    if (!grid || grid.length !== s.back.length) return;
    const L = hatchLayout(s), lane = L.lane, W = s.w;
    const { x0, y0, x1, y1 } = vis;
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
        const k = lane[i];
        if (k !== NO_HATCH) stamp(ctx, part(HATCH, k), x * T + HALF, y * T + HALF);
      }
    }
    const marks = useMarks(F.zoom), pulse = lampPulse(F.now);
    const an = L.anchors;
    for (let n = 0; n < an.length; n++) {
      const ai = an[n], ax = ai % W, ay = (ai / W) | 0;
      // (A building reaches at most three tiles from its anchor.)
      if (ax < x0 - 3 || ax >= x1 || ay < y0 - 3 || ay >= y1) continue;
      const b = grid[ai];
      if (!b) continue;
      // (Its footprint as sizeOf gives it, without making an array each frame.)
      const sz = BUILD[b.k] && BUILD[b.k].size, turned = (b.d | 0) & 1;
      const bw = sz ? sz[turned] : 1, bh = sz ? sz[1 - turned] : 1;
      const cx = ax * T + HALF, cy = ay * T + HALF, asking = wantsWire(b), fed = L.fed[n] === 1;
      if (marks) {
        const r = markRadius(F.zoom);
        if (asking) drawMarkLamp(ctx, cx, cy, r, pulse);
        drawMark(ctx, stockMark(b), cx, cy, r);
        if (!fed) stamp2(ctx, part(NOFEED), cx + r * 0.95, cy + r * 0.95, (r * 1.3) / 10.5);
        continue;
      }
      if (!fed) {
        ctx.setLineDash(NOFEED_DASH);
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#ff4d40';
        ctx.strokeRect(ax * T + 3, ay * T + 3, bw * T - 6, bh * T - 6);
        ctx.setLineDash(NO_DASH);
        stamp(ctx, part(NOFEED), ax * T + (bw * T) / 2, ay * T + (bh * T) / 2);
      }
      if (asking) drawWireLamp(ctx, cx - 14, cy - 14, pulse);
      drawGauges(ctx, s, b, cx + 16, cy - 16);
    }
  }

  /** A part sprite drawn at k times its size, centred on (x, y). */
  function stamp2(ctx, img, x, y, k) {
    ctx.drawImage(img, x - (PART * k) / 2, y - (PART * k) / 2, PART * k, PART * k);
  }

  /**
   * (0.5) A security building's gauges, centred on (x, y): a small dark panel with one bar for each
   * supply it takes, in that supply's colour (red Spite, green Cola, orange Cord, purple Wire),
   * filled from the bottom to the units it holds out of the most it holds (stockCap).
   */
  function drawGauges(ctx, s, b, x, y) {
    const tracks = stockTracks(b.k), n = tracks.length;
    if (!n) return;
    const bw = 2.8, gap = 1, h = 12, w = n * bw + (n - 1) * gap;
    const left = x - w / 2, top = y - h / 2;
    rr(ctx, left - 2, top - 2, w + 4, h + 4, 2);
    ctx.fillStyle = '#1b2026'; ctx.fill();
    ctx.lineWidth = 1.6; ctx.strokeStyle = INK; ctx.stroke();
    const cap = stockCap(s);
    for (let k = 0; k < n; k++) {
      const bx = left + k * (bw + gap);
      // (An empty bar a lighter grey than the panel, so it reads as an empty slot, as a dark pip does.)
      ctx.fillStyle = '#3a4048';
      ctx.fillRect(bx, top, bw, h);
      const f = Math.min(1, unitsIn(b, tracks[k], s) / cap);
      if (f > 0) {
        ctx.fillStyle = SUPPLIES[tracks[k]].color;
        ctx.fillRect(bx, top + h * (1 - f), bw, h * f);
      }
    }
  }

  /** "+$0.25" rising from a Clearance Bin and fading, for a moment after it is paid. */
  function drawFloats(ctx, s, now) {
    let gone = 0;
    for (const f of floats) {
      const k = (now - f.t) / FLOAT_MS;
      if (k >= 1) { gone++; continue; }
      const x = (f.i % s.w) * T + HALF + 14, y = ((f.i / s.w) | 0) * T + 2 - 22 * k;
      ctx.globalAlpha = k < 0.7 ? 1 : (1 - k) / 0.3;
      label(ctx, `+$${f.v < 1 ? f.v.toFixed(2) : String(Math.round(f.v * 100) / 100)}`, x, y, 12, '#7CFC00');
    }
    ctx.globalAlpha = 1;
    // They finish in the order they started.
    if (gone) floats.splice(0, gone);
  }

  /**
   * Part k as the placement preview shows it on tile (x, y), facing d: the belt straight with open
   * ends (so it reads as a piece of a line), a Splitter with all three ways, an Overpass, and so on;
   * (0.5) a Side Shover set to row `sd` (0 left, 1 right), as it will be placed.
   */
  function drawGhost(ctx, s, k, x, y, d, F, base, belts, sd = 0) {
    const cx = x * T + HALF, cy = y * T + HALF;
    switch (k) {
      case 'conv':
        drawBeltTile(ctx, x, y, d, 0, 0, 0, belts, base);
        break;
      case 'split':
        drawBeltTile(ctx, x, y, d, 0, 0, 0, belts, base);
        drawBeltTile(ctx, x, y, (d + 3) & 3, -1, 4, 0, belts, base);
        drawBeltTile(ctx, x, y, (d + 1) & 3, 1, 4, 0, belts, base);
        stamp(ctx, part(SPLIT, d), cx, cy);
        break;
      case 'over':
        drawBeltTile(ctx, x, y, 0, 0, 0, 0, belts, base);
        stamp(ctx, part(BRIDGE, 1, 0), cx, cy);
        break;
      case 'shove':
        drawBeltTile(ctx, x, y, d, 0, 0, 0, belts, base);
        stamp(ctx, part(SHOVE, d, (sd & 1) + (F.zoom > 0 && F.zoom < DOT_ZOOM ? 2 : 0)), cx, cy);
        break;
      case 'swap':
      case 'shuffle':
        drawBeltTile(ctx, x, y, d, 0, 0, 0, belts, base);
        stamp(ctx, part(PLATE[k], d), cx, cy);
        break;
      case 'intern':
        stamp(ctx, part(INTERN, d), cx, cy);
        break;
      case 'bin':
        stamp(ctx, part(BIN), cx, cy);
        break;
      case 'bundle':
        stamp(ctx, part(BUNDLE, d, 0), cx, cy);
        break;
      case 'bogo':
        stamp(ctx, part(BOGO, d, 0), cx, cy);
        break;
      default:
        if (MACHINE_ID[k]) stamp(ctx, part(MACHINE_ID[k], d, 0), cx, cy);
    }
  }

  const idle = () => { items.idle(); parts.idle(); };
  /** For test pages: how many glides are under way onto belts (0) and into Bins and machines, or held in a part (1). */
  function gliders() {
    let a = 0, b = 0;
    for (const r of glides.pool) if (r.on) { if (r.kind) b++; else a++; }
    return [a, b];
  }
  return { setScale, handle, draw, drawGhost, jobs, idle, gliders, bounds };
}
