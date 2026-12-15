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
import {
  BACK, TICK_HZ, beltShape as backShape, overpassDirs, feedsInto, takesFrom, brandAt, itemMask, itemTop, unitsIn,
  stockCap, makeTicks, bundleTicks, bogoTicks, wireLive,
} from '../sim/index.js';
import { SUPPLIES, stockTracks } from '../content/supplies.js';
import { TILE, INK, C, rr, paint, box, circle, line, label, text, hazard, makeSprite } from './paint.js';
import { drawBeltTile, SP } from './buildings.js';
import { stockMark, useMarks, markRadius, drawMark, drawMarkLamp } from './marks.js';
import { createPaintBudget, createSpriteCache } from './spritecache.js';
import { matchLane, createGlides, ease, progress, glidePoint } from './glide.js';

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
 * Below this zoom (CSS pixels a tile, where the belts' chevrons turn bold) an item on a belt is
 * drawn as a dot: a disc in its supply's colour (cardboard for junk), ringed bronze, silver or gold
 * for its brand like the item itself. A shrunken drawing of a bottle is a smudge at a few pixels;
 * a red dot with a gold ring still says Platinum Spite.
 */
const DOT_ZOOM = 28;

/** Draws item `code`'s dot centred on (0, 0), as big as the item's tier ring (see DOT_ZOOM). */
function paintDot(g, code) {
  const ring = TIER_RING[itemTop(code)];
  g.beginPath(); g.arc(0, 0, ring ? 9.5 : 9, 0, TAU);
  g.lineWidth = ring ? 4.5 : 3; g.strokeStyle = INK; g.stroke();
  if (ring) { g.lineWidth = 2.6; g.strokeStyle = ring; g.stroke(); }
  const r = ring ? 7.4 : 8, ns = suppliesIn(code);
  if (!ns.length) { g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fillStyle = C.cardboard; g.fill(); return; }
  // (0.5, a placeholder until the drawing step) A bundle's dot is split into a slice per supply.
  for (let k = 0; k < ns.length; k++) {
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, r, -Math.PI / 2 + (k / ns.length) * TAU, -Math.PI / 2 + ((k + 1) / ns.length) * TAU); g.closePath();
    g.fillStyle = DOT[ns[k]]; g.fill();
  }
}

/** Draws item `code` centred on (0, 0) in a sprite painter: its tier ring, then the item. */
function paintItem(g, code) {
  if (code >= DOTS) { paintDot(g, code - DOTS); return; }
  const ns = suppliesIn(code);
  // (0.5, a placeholder until the drawing step) A bundle of several supplies is drawn as its dot.
  if (ns.length > 1) { paintDot(g, code); return; }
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

/**
 * Side Shover facing d (0.5; a placeholder until the drawing step): the plate, both rows' arrows
 * bending onto row sd (0 left, 1 right) and a big white arrow along that row.
 */
function paintShovePlate(g, d, sd) {
  g.save();
  g.rotate(ROT[d]);
  sortPlate(g, sd ? ROW_R : ROW_L);
  const y = sd ? 6 : -6, color = sd ? ROW_R : ROW_L;
  for (const s of [-1, 1]) {
    g.beginPath(); g.moveTo(-10, s * 6); g.bezierCurveTo(-3, s * 6, -3, y, 4, y);
    stroke2(g, color);
  }
  head(g, 11, y, '#f5f5f5');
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
 * Returns Drop (0.4.01: it has no direction, and shares its junk between every side that takes
 * it): a steel chute coming down from the returns desk, seen from above, in a hazard frame, junk in
 * its mouth and the RETURNS plate across it, with an outlet on each side. `open` has bit d set for
 * each side d where something takes junk (a belt leading away or running past, a machine): that
 * outlet is lit, a yellow arrow pointing out of it; the others are shut steel flaps.
 */
function paintDrop(g, open) {
  shadow(g, 36, 36);
  hazard(g, -18, -18, 36, 36, 5);
  box(g, -14, -14, 28, 28, 3, C.steel, 2);
  for (let d = 0; d < 4; d++) {
    g.save();
    g.rotate(ROT[d]);
    if (open & (1 << d)) {
      box(g, 12.5, -6.5, 5.5, 13, 1.5, '#121417', 1.6);
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(13, -2.6); g.lineTo(16, -2.6); g.lineTo(16, -6.5); g.lineTo(23, 0);
      g.lineTo(16, 6.5); g.lineTo(16, 2.6); g.lineTo(13, 2.6); g.closePath();
      paint(g, '#ffe14a', 1.8);
    } else {
      box(g, 13, -6, 5, 12, 1.2, C.steelDark, 1.4);
      line(g, 15.5, -4, 15.5, 4, '#2a2d31', 1.4);
    }
    g.restore();
  }
  box(g, -9.5, -11, 19, 15, 3, '#121417', 2);
  g.save(); g.translate(0, -4); g.scale(0.82, 0.82); ART[0](g); g.restore();
  box(g, -12, 5, 24, 7, 1.5, INK, 0);
  text(g, 'RETURNS', 0, 8.8, 5.6, '#ffd23f', 900);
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
 * The Bundler facing d (0.5; the Rebrander's picture, a placeholder until the drawing step): a big
 * roll of labels on a blue machine with a gold star sticker, its stencil plate (BUNDLE) below the
 * arrows, and the yellow out arrow. `on` lights its lamp.
 */
function paintBundle(g, d, on) {
  shadow(g);
  box(g, -17, -17, 34, 34, 5, '#4b5058', 2.5);
  box(g, -14.5, -14.5, 29, 29, 4, C.blue, 2);
  g.fillStyle = C.paper;
  g.fillRect(-6, -4, 12, 6);
  box(g, -12, -14, 24, 11, 5, C.paper, 2);
  g.fillStyle = '#d9d4c2';
  g.fillRect(-11, -7, 22, 2.5);
  box(g, -14, -12.5, 4, 8, 1.5, C.steelDark, 1.4);
  box(g, 10, -12.5, 4, 8, 1.5, C.steelDark, 1.4);
  g.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = (k * Math.PI) / 5 - Math.PI / 2, rad = k % 2 ? 1.8 : 4;
    const px = Math.cos(a) * rad, py = -9.5 + Math.sin(a) * rad;
    if (k) g.lineTo(px, py); else g.moveTo(px, py);
  }
  g.closePath();
  paint(g, '#ffc928', 1);
  circle(g, 11, 4, 2.2, on ? '#7CFC00' : '#2b2f34', 1.1);
  outMark(g, d);
  box(g, -16, 8.5, 32, 9, 2, INK, 0);
  text(g, 'BUNDLE', 0, 13.2, 6.6, '#ffd23f', 900);
}

/** BOGO Machine facing d (0.5; a placeholder until the drawing step): a labelled box. */
function paintBogo(g, d, on) {
  shadow(g);
  box(g, -17, -17, 34, 34, 5, '#4b5058', 2.5);
  box(g, -14.5, -14.5, 29, 29, 4, '#d9a21b', 2);
  text(g, 'BOGO', 0, -4, 9, INK, 900);
  text(g, '1 = 2', 0, 6, 7, INK, 900);
  circle(g, 11, 11, 2.2, on ? '#7CFC00' : '#2b2f34', 1.1);
  outMark(g, d);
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
 * faces: out over the tile in front of him (a glide into a Dumbwaiter or onto a belt starts here).
 */
const HAND = [[16, -5], [-1, 9], [-18, -5], [-1, -25]];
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
 * every screen, and the item ends exactly where a glide into a Dumbwaiter or onto a belt begins.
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
 * The Returns Drop on tile i's open outlets (0.4.01: it shares its junk between every side that
 * takes it): bit d set for each side d where the part there takes junk from it, by the layout (a
 * belt leading away or running past, a machine, a Splitter from behind, a Clearance Bin). A
 * Dumbwaiter or a Rebrander takes from any side but never junk, so its side stays shut.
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
  /** Item sprites by code, and part sprites by key (kind * 64 + facing * 8 + chevron step). */
  const paintItemSprite = (code) => makeSprite(ITEM, scale, (g) => paintItem(g, code));
  const items = createSpriteCache(budget, paintItemSprite);
  const parts = createSpriteCache(budget, (key) => makeSprite(PART, scale, (g) => PAINT[key >> 6](g, (key >> 3) & 7, key & 7)));
  /** Pay floating up from Clearance Bins: { i, v, t }, oldest first. */
  const floats = [];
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

  /** Every item and part sprite, for the prepaint queue ([cache, key, args]). */
  function jobs() {
    const out = [[items, 1, 1], [items, DOTS + 1, DOTS + 1]];
    // (0.5: every single supply at every brand; bundles are painted when first seen.)
    for (let n = 0; n < 4; n++) for (let tier = 1; tier <= 4; tier++) for (const k of [0, DOTS]) { const c = k + 10000 + tier * 10 ** n; out.push([items, c, c]); }
    const add = (kind, d, step) => { const key = kind * 64 + d * 8 + step; out.push([parts, key, key]); };
    for (let d = 0; d < 4; d++) { add(SPLIT, d, 0); add(SHOVE, d, 0); add(SHOVE, d, 1); add(SWAP, d, 0); add(SHUFFLE, d, 0); add(INTERN, d, 0); add(INTERN, d, 1); add(INTERN, d, 2); add(BUNDLE, d, 0); add(BUNDLE, d, 1); add(BOGO, d, 0); add(BOGO, d, 1); }
    for (let open = 0; open < 16; open++) add(DROP, open >> 2, open & 3);
    for (const id of Object.values(MACHINE_ID)) for (let d = 0; d < 4; d++) { add(id, d, 0); add(id, d, 1); }
    for (const d of [1, 3]) for (let st = 0; st < PHASES; st++) add(BRIDGE, d, st);
    add(BIN, 0, 0);
    return out;
  }

  // (0.5: 11 was the Rebrander's and is the Bundler's; 12, the Dumbwaiter's, and 13, the Side Splitter's, are gone.)
  const SPLIT = 1, BRIDGE = 2, DROP = 3, BIN = 4, INTERN = 5, BUNDLE = 11, SHOVE = 16, BOGO = 17, SWAP = 14, SHUFFLE = 15;
  // (A machine's sprite is per kind: 6 to 10. For machines, the Bundler and the BOGO Machine `step` is 1
  // at work; for a Side Shover it is its side. A Returns Drop's sprite is one per
  // set of open outlets: bits 2 and 3 of the set in d, bits 0 and 1 in step.)
  const MACHINE_ID = { still: 6, cannery: 7, spooler: 8, bender: 10 };
  const PAINT = {
    [SPLIT]: paintSplitPlate, [BRIDGE]: paintBridge, [DROP]: (g, d, step) => paintDrop(g, d * 4 + step), [BIN]: paintBin, [INTERN]: (g, d, pose) => paintIntern(g, d, pose),
    [BUNDLE]: (g, d, on) => paintBundle(g, d, on === 1), [BOGO]: (g, d, on) => paintBogo(g, d, on === 1),
    [SHOVE]: paintShovePlate, [SWAP]: paintSwapPlate, [SHUFFLE]: paintShufflePlate,
  };
  /** (0.4.04) The plate sprite of each part with a hand for each row. */
  const PLATE = { shove: SHOVE, swap: SWAP, shuffle: SHUFFLE };
  for (const [k, id] of Object.entries(MACHINE_ID)) PAINT[id] = (g, d, on) => paintMachine(g, k, d, on === 1);
  function part(kind, d = 0, step = 0) {
    const key = kind * 64 + d * 8 + step;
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

  /** The session's events: a Clearance Bin paid for a supply floats "+$" up from it. */
  function handle(events, now) {
    if (!events) return;
    for (const e of events) {
      if (e.e !== 'binned' || !(e.v > 0)) continue;
      // Several sales from one bin close together add up into one figure, not a stack of them.
      const last = floats.findLast((f) => f.i === e.i);
      if (last && now - last.t < 350) last.v += e.v;
      else floats.push({ i: e.i, v: e.v, t: now });
    }
    if (floats.length > 40) floats.splice(0, floats.length - 40);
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

  /** True if the part on tile j swallows what is handed to it (a Dumbwaiter or a Clearance Bin). */
  const sink = (s, j) => { const q = j >= 0 ? s.back[j] : 0; return !!q && q.k === 'bin'; };
  /** True if the part on tile j works on what is handed to it (a machine or a Rebrander). */
  const maker = (s, j) => { const q = j >= 0 ? s.back[j] : 0; return !!q && (q.k === 'bundle' || q.k === 'bogo' || !!MACHINE_ID[q.k]); };

  /**
   * Where an item put out by the part on tile j (code `code`) was last seen, for its glide onto the
   * belt it went to: a Splitter's hand (where it was shown, or the end of the belt that fed it) with
   * the Splitter's middle to bend round; a Returns Drop's chute; a machine's or a Rebrander's front,
   * where its product waits. Into o = [x, y, cx, cy, curve, size there]; false for anything else.
   */
  function outOf(s, j, code, o) {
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
    if (q.k === 'bundle' || q.k === 'bogo' || MACHINE_ID[q.k]) { o[0] = x + AHEAD_X[q.d] * 13; o[1] = y + AHEAD_Y[q.d] * 13 - 1; o[4] = 0; o[5] = 1; return true; }
    return false;
  }
  const src = [0, 0, 0, 0, 0, 0];

  /** Starts the glide of an item (on row `row` of belt tile i at pos, now at about (tx, ty)) out of part j. */
  function glideOut(s, i, code, pos, j, tx, ty, tick, row) {
    if (!outOf(s, j, code, src)) return false;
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
            // The front item went on into a Dumbwaiter or a Bin (it drops in), a machine or a
            // Rebrander (it goes in at the side it came), or a Splitter (it slides on into the
            // Splitter's hand), from the end of its own row.
            const j = nb(s, x, y, d);
            if (left > 0 && j >= 0) {
              rowPoint(x, y, d, sh, row, END, pt);
              const ex = pt[0], ey = pt[1], code0 = snap[o + 1];
              const jx = (j % W) * T + HALF, jy = ((j / W) | 0) * T + HALF;
              if (sink(s, j)) startGlide(1, j, code0, 0, ex, ey, jx, jy + 4, tick);
              else if (maker(s, j)) startGlide(1, j, code0, 0, ex, ey, jx - AHEAD_X[d] * 8, jy - AHEAD_Y[d] * 8, tick);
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
    // this tick) straight into a machine, a Rebrander, a Bin or a Dumbwaiter: it goes in there, the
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
   * showed (empty now, or holding one that came in this tick) straight into a machine, a Rebrander,
   * a Bin or a Dumbwaiter: it goes in there. Out of a Side Splitter's hand, its own side if a part
   * like that stands there, else straight on; out of the others, straight on. (Onto a belt, the
   * belt's own glide takes it from the hand.)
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

  /** Items dropping into a Dumbwaiter or a Bin: moving in, shrinking and fading as they fall. */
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
              itemSmall(ctx, p.h, hx, hy, BELT_K);
              if (shown.length > i * 3) { shown[i * 3] = p.h; shown[i * 3 + 1] = hx; shown[i * 3 + 2] = hy; }
            } else if (shown.length > i * 3) shown[i * 3] = 0;
            break;
          case 'shove':
          case 'swap':
          case 'shuffle':
            // (0.4.04) The plate, then what each hand holds, on its own row's side. (A Side Shover's
            // plate shows its side, 0.5.)
            stamp(ctx, part(PLATE[p.k], p.d, p.k === 'shove' ? p.sd & 1 : 0), cx, cy);
            for (let k = 0; k < 2; k++) {
              const h = k ? p.h2 : p.h, sh = k ? shown2 : shown;
              if (!h) { if (sh.length > i * 3) sh[i * 3] = 0; continue; }
              handAt(cx, cy, p.d, k, pt);
              let hx = pt[0], hy = pt[1];
              const r = gliding ? glides.held(i, h, k) : null;
              if (r) { glidePoint(r, progress(r, t), r.x1, r.y1, pt); hx = pt[0]; hy = pt[1]; }
              itemSmall(ctx, h, hx, hy, BELT_K);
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
            const open = dropOutlets(s, i);
            stamp(ctx, part(DROP, open >> 2, open & 3), cx, cy);
            break;
          }
          case 'bin':
            stamp(ctx, part(BIN), cx, cy);
            break;
          case 'intern':
            drawIntern(ctx, p, i, cx, cy, F);
            break;
          case 'bundle':
            // (The time a bundle takes is set by what went in; read back from what is being made, near enough for a placeholder.)
            drawMaker(ctx, p, BUNDLE, cx, cy, F, p.t > 0 && p.m ? Math.max(p.t, bundleTicks(s, p.m, p.m)) : 0);
            break;
          case 'bogo':
            drawMaker(ctx, p, BOGO, cx, cy, F, p.t > 0 && p.h ? bogoTicks(s, p.h) : 0);
            break;
          default:
            if (MACHINE_ID[p.k]) drawMaker(ctx, p, MACHINE_ID[p.k], cx, cy, F, makeTicks(s));
        }
      }
    }
    // (0.5, a placeholder until the drawing step) Each security building's supply gauges, or its mark
    // zoomed out, on its anchor tile in The Back.
    const grid = s.grid;
    if (grid) {
      for (let y = y0; y < y1; y++) {
        for (let x = x0, i = y * W + x0; x < x1; x++, i++) {
          const b = grid[i];
          if (b && b.part === undefined && stockTracks(b.k).length) drawHatch(ctx, s, b, x * T + HALF, y * T + HALF, F);
        }
      }
    }
    // Items still crossing the part they came out of, over the parts.
    for (let k = 0; k < nLate; k++) itemSmall(ctx, lateCode[k], lateXY[3 * k], lateXY[3 * k + 1], lateXY[3 * k + 2]);
    nLate = 0;
    if (gliding) drawSinks(ctx, t);
    if (withFloats && floats.length) drawFloats(ctx, s, now);
    return n;
  }

  /**
   * A machine, a Bundler or a BOGO Machine (sprite `id`): at work, its lamp is lit, it shudders a
   * little and a ring fills round its window as the job goes on, `total` ticks a job; what a Bundler
   * is making shows in its roll and its two hands at its back, a BOGO Machine's item in its middle
   * and its two copies at its front; what a machine has made and cannot hand on yet waits at its
   * front; junk waiting to go into a machine shows as small pips at its back.
   */
  function drawMaker(ctx, p, id, cx, cy, F, total) {
    const on = p.t > 0;
    const jig = on ? Math.sin(F.time * 47) * 0.6 : 0;
    stamp(ctx, part(id, p.d, on ? 1 : 0), cx + jig, cy);
    const rebrand = id === BUNDLE, bogo = id === BOGO;
    if (on && total > 0) {
      const f = Math.max(0, Math.min(1, 1 - (p.t - F.alpha) / total));
      const ry = rebrand ? cy - 9.5 : cy - 1, r = rebrand ? 6.5 : 11.5;
      ctx.beginPath();
      ctx.arc(cx + jig, ry, r, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2);
      ctx.lineCap = 'round';
      ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.stroke();
      ctx.lineWidth = 2.2; ctx.strokeStyle = '#7CFC00'; ctx.stroke();
      ctx.lineCap = 'butt';
    }
    if (rebrand && on && p.m) itemSmall(ctx, p.m, cx + jig, cy - 1, 0.7);
    if (bogo && p.h) itemSmall(ctx, p.h, cx + jig, cy - 1, 0.7);
    if (p.out) item(ctx, p.out, cx + AHEAD_X[p.d] * 13, cy + AHEAD_Y[p.d] * 13 - 1);
    // (0.5) A BOGO Machine's two copies wait at its front, the left one on its left.
    if (bogo) {
      const fx = cx + AHEAD_X[p.d] * 13, fy = cy + AHEAD_Y[p.d] * 13 - 1, sx = -AHEAD_Y[p.d] * 6, sy = AHEAD_X[p.d] * 6;
      if (p.cp) itemSmall(ctx, p.cp, fx - sx, fy - sy, 0.7);
      if (p.cp2) itemSmall(ctx, p.cp2, fx + sx, fy + sy, 0.7);
    }
    // (A Bundler's two hands show as items at its back, the left hand on its left.)
    if (rebrand) {
      const bx = cx - AHEAD_X[p.d] * 15, by = cy - AHEAD_Y[p.d] * 15 - 1, sx = -AHEAD_Y[p.d] * 6, sy = AHEAD_X[p.d] * 6;
      if (p.h) itemSmall(ctx, p.h, bx - sx, by - sy, 0.6);
      if (p.h2) itemSmall(ctx, p.h2, bx + sx, by + sy, 0.6);
    }
    const waiting = rebrand || bogo ? 0 : p.n;
    for (let k = 0; k < waiting; k++) {
      // Along the back edge, across the line of travel.
      const bx = cx - AHEAD_X[p.d] * 18.5 + AHEAD_Y[p.d] * (k * 6 - 3), by = cy - AHEAD_Y[p.d] * 18.5 - AHEAD_X[p.d] * (k * 6 - 3);
      ctx.beginPath(); ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = rebrand ? '#ffc928' : C.cardboard; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = INK; ctx.stroke();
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
   */
  function drawIntern(ctx, p, i, cx, cy, F) {
    const d = p.d & 3;
    if (F.zoom > 0 && F.zoom < GLIDE_ZOOM) {
      stamp(ctx, part(INTERN, d, 0), cx, cy);
      if (p.h) item(ctx, p.h, cx + HAND[d][0], cy + HAND[d][1]);
      return;
    }
    const now = F.now || 0;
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
    internArms(ctx, cx, cy, pose.hx, pose.hy + jig);
    itemSmall(ctx, p.h, cx + pose.ix, cy + pose.iy + jig, pose.k);
  }

  /** An item sprite drawn smaller, centred on (x, y). */
  function itemSmall(ctx, code, x, y, k) {
    const sp = itemSprite(code);
    if (sp) ctx.drawImage(sp.canvas, x - (ITEM * k) / 2, y - (ITEM * k) / 2, ITEM * k, ITEM * k);
  }

  /**
   * (0.5, a placeholder until the drawing step) A security building's gauges in The Back, on its
   * anchor tile: one bar for each supply it takes, in that supply's colour, filled to the units it
   * holds out of stockCap; zoomed out, its status mark instead. A building with a wire direction and
   * no Razor Wire gets a blinking red lamp (wantsWire).
   */
  function drawHatch(ctx, s, b, cx, cy, F) {
    const asking = wantsWire(b);
    if (useMarks(F.zoom)) {
      const r = markRadius(F.zoom);
      if (asking) drawMarkLamp(ctx, cx, cy, r, lampPulse(F.now));
      drawMark(ctx, stockMark(b), cx, cy, r);
      return;
    }
    if (asking) drawWireLamp(ctx, cx - 6.5, cy - 13, lampPulse(F.now));
    const tracks = stockTracks(b.k), n = tracks.length;
    const x0 = cx + 9.2, w = 9.2, bw = (w - (n - 1) * 0.5) / n, top = cy - 16, h = 32;
    ctx.fillStyle = '#262b31';
    ctx.fillRect(x0 - 1.5, top - 1.5, w + 3, h + 3);
    for (let k = 0; k < n; k++) {
      const bx = x0 + k * (bw + 0.5);
      ctx.fillStyle = '#0d1014';
      ctx.fillRect(bx, top, bw, h);
      const f = Math.min(1, unitsIn(b, tracks[k], s) / stockCap(s));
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
   * ends (so it reads as a piece of a line), a Splitter with all three ways, an Overpass, and so on.
   */
  function drawGhost(ctx, s, k, x, y, d, F, base, belts) {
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
  /** For test pages: how many glides are under way onto belts (0) and into Dumbwaiters or Bins (1). */
  function gliders() {
    let a = 0, b = 0;
    for (const r of glides.pool) if (r.on) { if (r.kind) b++; else a++; }
    return [a, b];
  }
  return { setScale, handle, draw, drawGhost, jobs, idle, gliders, bounds };
}
