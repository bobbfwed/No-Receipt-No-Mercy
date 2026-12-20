// The Back's supplies (0.4) as the interface shows them: their names, colours and the words on the
// warnings, which tracks a building takes, what its stock is doing for it right now, what each
// track is called and its numbers look like, and a Returns Drop's rate. Pure: no DOM, so the tests
// and the README tool read it too. The numbers all come from the rules.
import {
  BUILD, BACK, TICK_HZ, SHOPPERS, STOCK_TRACKS, unitsIn, usesIn, stockLevel, stockCap, dropTicks, dropUpCost,
  reinforceCost, upgradeCost, statsOf, SUPPLY_TRACKS, isSupply, brandOf, bundleOf, bundleTicks, bogoTicks, internReach, singleSupply,
} from '../sim/index.js';

/**
 * One entry per stock track (0.4.01: four; Duct Tape is gone): the supply's name, the word on its "OUT OF ..." warning, its colour
 * (the items', the gauges' and the pips'), and what it gives a building.
 */
// (`n`: the supply's place in an item's number, SUPPLY_TRACKS in back.js, 0.5; until then `type`,
// the old item number's tens.)
// (0.5.02) `does`: what a security building holding it does better, the end of the sentence "Security
// holding it ...", for the first line players read about each machine (firstLine in facts.js).
export const SUPPLIES = {
  dmg: { n: 0, name: 'Bottled Spite', word: 'SPITE', color: '#e0402f', gives: 'damage', does: 'hits harder' },
  spd: { n: 1, name: 'Rage Cola', word: 'COLA', color: '#3fae49', gives: 'speed', does: 'fires faster' },
  rng: { n: 2, name: 'Extension Cord', word: 'CORD', color: '#ff8c1a', gives: 'range', does: 'reaches further' },
  wire: { n: 3, name: 'Razor Wire', word: 'WIRE', color: '#a855f7', gives: 'dads', does: 'turns dads away' },
};

/**
 * (0.5.02, the owner: the machines' icons should say what they are for) One symbol for what each
 * supply does to the security holding it, the same everywhere a supply is shown (the machines' icons,
 * a building's stock on its sheet, the handbook, the slices of a bundle on a belt), so a player
 * learns four symbols once: a hit for Bottled Spite (damage), fast-forward for Rage Cola (speed), a
 * two-way arrow for Extension Cord (reach) and a fence for Razor Wire (it stops dads). Path data in
 * a box from -5 to 5 round (0, 0) (the pieces of one may overlap: filled with the nonzero rule), filled white with a dark outline behind it (SVG in icons.js,
 * Path2D on the canvas in render/back.js). By track.
 */
export const SUPPLY_MARKS = {
  dmg: 'M0 -5.2L0.9 -2.1L3.7 -3.7L2.1 -0.9L5.2 0L2.1 0.9L3.7 3.7L0.9 2.1L0 5.2L-0.9 2.1L-3.7 3.7L-2.1 0.9L-5.2 0L-2.1 -0.9L-3.7 -3.7L-0.9 -2.1Z',
  spd: 'M-5 -4.3L-0.4 0L-5 4.3ZM0.4 -4.3L5 0L0.4 4.3Z',
  rng: 'M-5.2 0L-2 -3.4V-1.3H2V-3.4L5.2 0L2 3.4V1.3H-2V3.4Z',
  wire: 'M-5 -3.3L-4.3 -4.9L-3.6 -3.3V4.7H-5ZM-2.13 -3.3L-1.43 -4.9L-0.73 -3.3V4.7H-2.13ZM0.73 -3.3L1.43 -4.9L2.13 -3.3V4.7H0.73ZM3.6 -3.3L4.3 -4.9L5 -3.3V4.7H3.6ZM-5.3 -2.1H5.3V-0.8H-5.3ZM-5.3 1.3H5.3V2.6H-5.3Z',
};

/**
 * What an item is called, for words on screen (0.5): "junk", one supply's name with its brand
 * ("Name Brand Bottled Spite"), or for a bundle its supplies joined ("Store Brand Bottled Spite +
 * Premium Rage Cola").
 */
export function itemName(code) {
  if (!isSupply(code)) return 'junk';
  return SUPPLY_TRACKS.filter((t) => brandOf(code, t)).map((t) => `${TIER_NAMES[brandOf(code, t)]} ${SUPPLIES[t].name}`).join(' + ');
}

/**
 * (0.5) An item's name in a few words, for a label on the floor: "Junk", "Premium Spite", or for a
 * bundle "Store Brand Spite + Premium Cola" (each supply by the word on its warning).
 */
export function shortItemName(code) {
  if (!isSupply(code)) return 'Junk';
  return SUPPLY_TRACKS.filter((t) => brandOf(code, t))
    .map((t) => `${TIER_NAMES[brandOf(code, t)]} ${SUPPLIES[t].word[0]}${SUPPLIES[t].word.slice(1).toLowerCase()}`).join(' + ');
}

/** The brand tiers' names, by tier (index 0: nothing in stock). */
export const TIER_NAMES = ['', 'Store Brand', 'Name Brand', 'Premium', 'Platinum'];
/** The ring a tier wears, on an item and on a pip: none for Store Brand, then bronze, silver, gold. */
export const TIER_RINGS = [null, null, '#c98a4b', '#e8ecf0', '#ffc928'];

/** The words on a building's warning when a track has run dry: "OUT OF SPITE". */
export const outOfText = (track) => `OUT OF ${SUPPLIES[track] ? SUPPLIES[track].word : 'STOCK'}`;

const tracksCache = new Map();
/**
 * The tracks a building of kind k takes supplies for, in STOCK_TRACKS order: the tracks it has
 * (BUILD[k].up) that are supplies (not durability: reinforced for cash), and Razor Wire for every kind with hatches (`hatch`). Empty for anything else. The same
 * list every time for a kind (the renderer asks every frame).
 */
export function stockTracks(k) {
  let out = tracksCache.get(k);
  if (!out) {
    const def = Object.hasOwn(BUILD, k) ? BUILD[k] : null;
    out = def && def.hatch ? STOCK_TRACKS.filter((t) => Object.hasOwn(SUPPLIES, t) && (t === 'wire' || (def.up && def.up[t]))) : [];
    tracksCache.set(k, out);
  }
  return out;
}

/** The tier of the stock a building is using in one track now (its oldest run), 0 for none. */
export function tierIn(b, track) {
  const run = b && b.s && b.s[track];
  return run && run.length ? run[0] : 0;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What one track of a building's stock is doing for it right now, in a few words: "+2 levels of
 * damage", or "EMPTY".
 */
export function stockGives(b, track) {
  if (track === 'wire') return wireStatus(b);
  if (!usesIn(b, track)) return 'EMPTY';
  return `+${plural(stockLevel(b, track), 'level')} of ${SUPPLIES[track].gives}`;
}

/**
 * What a building's Razor Wire is doing, in plain words (0.4, stage 4b): it works only with a wire
 * direction (the `wire` command) and while there is wire in stock, each dad it turns away using one.
 */
export function wireStatus(b) {
  const n = usesIn(b, 'wire');
  if (!b || b.wd === undefined) return n ? `No direction set (${n === 1 ? "1 dad's" : `${n} dads'`} worth waiting)` : 'No direction set';
  return n ? `LIVE, enough for ${plural(n, 'more dad')}` : 'PLANNED, no wire in stock';
}

/** Why the wire picker cannot lay a direction, in the game's words, by the rules' reason (canWire). */
export const WIRE_WHY = {
  blocked: 'Would cut shoppers or dads off from the tills',
  paused: 'The game is paused',
  over: 'The store is closed',
  lobby: 'Not open yet',
  cards: 'Still dealing the cards',
  office: 'Head Office keeps its hands off',
};
export const wireWhyText = (why) => (why ? (Object.hasOwn(WIRE_WHY, why) ? WIRE_WHY[why] : 'Not allowed') : '');

/**
 * What a building's sheet says about reinforcing it (0.4 for Crate Stacks; 0.4.01 every security
 * building too): { r (its level), max, hits (gym bro hits it takes a sales event), cost (of the next
 * level, 0 at the top), why ('' when the REINFORCE button works, else why not) }, or null for a
 * kind that cannot be reinforced. With `state` the game's cards count, as in the rules.
 */
export function reinforceInfo(b, cash, state = null) {
  const rf = b && Object.hasOwn(BUILD, b.k) ? BUILD[b.k].reinforce : null;
  if (!rf) return null;
  const r = b.r | 0, cost = reinforceCost(b, state);
  let why = '';
  if (r >= rf.max) why = 'Top level';
  else if (cash < cost) why = `$${Math.ceil(cost - cash).toLocaleString('en-US')} short`;
  return { r, max: rf.max, hits: statsOf(b, state).hits, cost, why };
}
/**
 * What a building's sheet says about upgrading it with cash (0.4.01: the Wet Floor Sign, which takes
 * no supplies): { u (its level), max, cost (of the next level, 0 at the top), why ('' when the
 * UPGRADE button works, else why not) }, or null for a kind that is not upgraded with cash.
 */
export function upgradeInfo(b, cash, state = null) {
  const up = b && Object.hasOwn(BUILD, b.k) ? BUILD[b.k].upgrade : null;
  if (!up) return null;
  const u = Math.min(up.max, b.u | 0), cost = upgradeCost(b, state);
  let why = '';
  if (u >= up.max) why = 'Top level';
  else if (cash < cost) why = `$${Math.ceil(cost - cash).toLocaleString('en-US')} short`;
  return { u, max: up.max, cost, why };
}

/** The name it had while only Crate Stacks could be reinforced. */
export const crateInfo = reinforceInfo;

const one = (n) => (Math.round(n * 10) / 10).toString();
const pct = (n) => `${Math.round(n * 100)}%`;
/** Seconds: short times need two decimals, or a 10% faster sprinkler reads "0.5 → 0.5". */
const sec = (n) => (n < 2 ? (Math.round(n * 100) / 100).toString() : one(n));

/** What a track is called on a kind of building ("Damage" on a tower, "Pitch" on the salesman). */
export function trackName(k, track) {
  if (track === 'dmg') {
    if (k === 'wetfloor') return 'Slipperiness';
    if (k === 'samples') return 'Hold time';
    if (k === 'salesman') return 'Pitch';
    return 'Damage';
  }
  if (track === 'spd') return 'Speed';
  if (track === 'rng') return k === 'railgun' ? 'Beam length' : 'Range';
  return 'Durability';
}

/** A dad's chances at a salesman with these numbers: the owner's yardstick for the pitch. */
const dadStops = (st) => 1 - (1 - SHOPPERS.dad.pitch[0]) * st.stopLeft;
const dadRushes = (st) => SHOPPERS.dad.pitch[1] * st.rushMul;

/**
 * What the numbers of one track look like, as [label, value] pairs, for a building's stats (statsOf):
 * the building sheet's working numbers, and the handbook's and README's tables by tier.
 */
export function trackNumbers(k, track, st) {
  const def = BUILD[k];
  if (track === 'dmg') {
    if (def.tower) return [['hit', one(st.dmg)]];
    if (k === 'wetfloor') return [['walking speed', pct(st.slow)], ['dads slip', pct(st.slip)]];
    if (k === 'samples') return [['holds for', `${one(st.secs)} s`]];
    if (k === 'salesman') return [['they watch', `${one(st.secs)} s`], ['dads stop', pct(dadStops(st))], ['dads hurry', pct(dadRushes(st))]];
  }
  if (track === 'spd') return [['fires every', `${sec(st.cd)} s`]];
  if (track === 'rng') return [[k === 'railgun' ? 'beam' : 'reach', `${one(st.range)} tiles`]];
  return [['survives', `${st.hits} gym bro hit${st.hits === 1 ? '' : 's'} a sales event`]];
}

/**
 * One row per track a building takes, for its sheet: { track, name, color, tier, tierName, units,
 * cap, gives }. `units` counts a unit partly used as a whole one (unitsIn), against the most it holds
 * (stockCap). With `state`, the game's cards count (regifting holds more, artisanal fills a unit
 * with more uses).
 */
export function stockRows(b, state = null) {
  if (!b) return [];
  return stockTracks(b.k).map((track) => {
    const tier = tierIn(b, track);
    return {
      track, name: SUPPLIES[track].name, color: SUPPLIES[track].color, tier, tierName: TIER_NAMES[tier] || '',
      units: unitsIn(b, track, state), cap: stockCap(state), gives: stockGives(b, track),
    };
  });
}

/**
 * (0.5) An item as a small round swatch in the interface: a CSS background, the supply's colour for a
 * single supply (cardboard for junk), and for a bundle a slice of each supply's colour, as the floor
 * draws it.
 */
export function itemColors(code) {
  if (!isSupply(code)) return '#c8924f';
  const cols = SUPPLY_TRACKS.filter((t) => brandOf(code, t)).map((t) => SUPPLIES[t].color);
  if (cols.length === 1) return cols[0];
  const step = 100 / cols.length;
  return `conic-gradient(${cols.map((c, n) => `${c} ${n * step}% ${(n + 1) * step}%`).join(', ')})`;
}

/** Ticks as seconds on a sheet: "2 s", "3.5 s". */
const secsOf = (ticks) => `${Math.round((ticks / TICK_HZ) * 10) / 10} s`;

/**
 * (0.5) What the sheet of one of The Back's working parts says, from the part itself (p, on Back tile
 * i of game s): { rows: [{ label, code (an item, or 0), text }], note, side (a Side Shover's row, 0
 * left or 1 right; absent for the others) }. A Bundler: each hand, what it is making and how long is
 * left, or what it will make next and how long that takes, and what waits at its front. A BOGO
 * Machine: what it is copying and how long is left, and the copies waiting. A Side Shover: its hands
 * and its side. An Unpaid Intern: what he holds and the security he hands up to. (0.5.02) A belt: each
 * row's items; an Overpass: each lane's; a Splitter, Side Swapper or Shuffler: its hands; a machine:
 * the junk waiting, what it is making and what waits at its front; a Clearance Bin: one line. Null for
 * anything else (a Returns Drop has a sheet of its own: dropInfo).
 */
export function partInfo(p, s, i) {
  if (!p) return null;
  const item = (label, code, none = 'empty') => ({ label, code: code || 0, text: code ? itemName(code) : none });
  const line = (label, text) => ({ label, code: 0, text });
  if (p.k === 'bundle') {
    const rows = [item('Left hand', p.h), item('Right hand', p.h2)];
    if (p.t > 0 && p.m) rows.push({ label: 'Making', code: p.m, text: `${itemName(p.m)} · ${secsOf(p.t)} left` });
    else if (p.h && p.h2) rows.push({ label: 'Next', code: bundleOf(p.h, p.h2), text: `${itemName(bundleOf(p.h, p.h2))}, in ${secsOf(bundleTicks(s, p.h, p.h2))}` });
    else rows.push(line('Waiting', 'for an item on each row of the belt behind it'));
    if (p.out) rows.push(item('Made, waiting to go out', p.out));
    const times = TIER_NAMES.slice(1).map((name, t) => `${name} ${secsOf(bundleTicks(s, singleOf(t + 1), singleOf(t + 1)))}`).join(', ');
    return { rows, note: `Two the same come out one brand better; two different, as one item holding both. A job takes as long as the best brand going in: ${times}.` };
  }
  if (p.k === 'bogo') {
    const rows = [];
    if (p.t > 0 && p.h) rows.push({ label: 'Copying', code: p.h, text: `${itemName(p.h)} · ${secsOf(p.t)} left of ${secsOf(bogoTicks(s, p.h))}` });
    else if (p.h) rows.push(item('Holding', p.h));
    else rows.push(line('Waiting', p.cp || p.cp2 ? 'for its copies to go out' : 'for an item from the belt behind it'));
    rows.push(item('Left copy', p.cp, 'none waiting'), item('Right copy', p.cp2, 'none waiting'));
    const times = TIER_NAMES.slice(1).map((name, t) => `${name} ${secsOf(bogoTicks(s, singleOf(t + 1)))}`).join(', ');
    return { rows, note: `Buy one, get one: one item in, two out, one on each row of a belt straight ahead. Copying takes as long as the item's best brand: ${times}.` };
  }
  if (p.k === 'shove') {
    const sd = p.sd ? 1 : 0;
    return {
      rows: [item('Left hand', p.h), item('Right hand', p.h2)],
      note: `Everything from both rows goes on along the ${sd ? 'right' : 'left'} row. Flip it with the buttons, or ${SIDE_KEY_NAME} with the mouse on it.`,
      side: sd,
    };
  }
  if (p.k === 'intern') {
    const up = s && s.grid ? internReach(s, i).map((ai) => s.grid[ai] && BUILD[s.grid[ai].k] ? BUILD[s.grid[ai].k].name : '').filter(Boolean) : [];
    return {
      rows: [item('Holding', p.h, 'nothing'), line('Hands up to', up.length ? up.join(', ') : 'no security over him or beside him')],
      note: `He takes what security over him or beside him can use off the belt behind him and hands it up, taking turns between them; anything else that the tile in front of him wants, he puts there. ${BACK.internSecs} s an item.`,
    };
  }
  // (0.5.02) Every other part has a sheet too, so that it can be turned in place: what is on it.
  // A row or lane of a belt: how many items, and the one at the front.
  const lane = (label, it) => {
    const n = it ? it.length >> 1 : 0;
    return { label, code: n ? it[0] : 0, text: n ? `${plural(n, 'item')}, ${itemName(it[0])} in front` : 'empty' };
  };
  if (p.k === 'conv') return { rows: [lane('Left row', p.it), lane('Right row', p.it2)], note: 'Rotate turns it with everything on it: each item stays on its row.' };
  if (p.k === 'over') return { rows: [lane('North-south, on top', [...(p.b || []), ...(p.b2 || [])]), lane('East-west, underneath', [...(p.a || []), ...(p.a2 || [])])], note: 'Each lane runs the way the belt feeding it runs.' };
  if (p.k === 'split') return { rows: [item('Holding', p.h, 'nothing')], note: 'Deals to its front, left and right in turn, skipping a way that will not take it.' };
  if (p.k === 'swap' || p.k === 'shuffle') return { rows: [item('Left hand', p.h), item('Right hand', p.h2)], note: '' };
  if (p.k === 'bin') return { rows: [line('Takes', 'anything, from any side')], note: '' };
  const def = Object.hasOwn(BUILD, p.k) ? BUILD[p.k] : null;
  if (def && def.supply) {
    const made = singleSupply(def.supply, 1);
    const rows = [line('Junk waiting', String(p.n | 0))];
    if (p.t > 0) rows.push({ label: 'Making', code: made, text: `${itemName(made)} · ${secsOf(p.t)} left` });
    if (p.out) rows.push(item('Made, waiting to go out', p.out));
    return { rows, note: '' };
  }
  return null;
}

/**
 * (0.5) The key that flips a Side Shover (input.js listens for it; the words here and in the handbook
 * name it). F was taken: it shows the whole map. E sits beside R, which turns things.
 */
export const SIDE_KEY = 'e';
const SIDE_KEY_NAME = SIDE_KEY.toUpperCase();
/** One supply's item at a brand, for working out times by brand (Bottled Spite; any would do). */
const singleOf = (brand) => singleSupply('dmg', brand);

/**
 * Pieces of junk a minute from a Returns Drop with `lv` cash levels, to one decimal place. With
 * `state`, the game's cards count (offatruck: dropTicks).
 */
export const junkPerMinute = (lv, state = null) => Math.round((600 * TICK_HZ) / dropTicks(lv, state)) / 10;

/**
 * What a Returns Drop's sheet says: { perMin, lv, max, cost (0 at the top), next (junk a minute
 * after one more level, or 0), why ('' when the MORE JUNK button works, else why it does not) }.
 */
export function dropInfo(p, cash, state = null) {
  const lv = (p && p.lv) | 0, max = BACK.dropUpMax;
  const cost = dropUpCost(lv);
  let why = '';
  if (lv >= max) why = 'Top level';
  else if (cash < cost) why = `$${Math.ceil(cost - cash).toLocaleString('en-US')} short`;
  return { perMin: junkPerMinute(lv, state), lv, max, cost, next: lv < max ? junkPerMinute(lv + 1, state) : 0, why };
}
