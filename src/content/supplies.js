// The Back's supplies (0.4) as the interface shows them: their names, colours and the words on the
// warnings, which tracks a building takes, what its stock is doing for it right now, what each
// track is called and its numbers look like, and a Returns Drop's rate. Pure: no DOM, so the tests
// and the README tool read it too. The numbers all come from the rules.
import {
  BUILD, BACK, TICK_HZ, SHOPPERS, STOCK_TRACKS, unitsIn, usesIn, stockLevel, stockCap, dropTicks, dropUpCost,
  reinforceCost, upgradeCost, statsOf, SUPPLY_TRACKS, isSupply, brandOf,
} from '../sim/index.js';

/**
 * One entry per stock track (0.4.01: four; Duct Tape is gone): the supply's name, the word on its "OUT OF ..." warning, its colour
 * (the items', the gauges' and the pips'), and what it gives a building.
 */
// (`n`: the supply's place in an item's number, SUPPLY_TRACKS in back.js, 0.5; until then `type`,
// the old item number's tens.)
export const SUPPLIES = {
  dmg: { n: 0, name: 'Bottled Spite', word: 'SPITE', color: '#e0402f', gives: 'damage' },
  spd: { n: 1, name: 'Rage Cola', word: 'COLA', color: '#3fae49', gives: 'speed' },
  rng: { n: 2, name: 'Extension Cord', word: 'CORD', color: '#ff8c1a', gives: 'range' },
  wire: { n: 3, name: 'Razor Wire', word: 'WIRE', color: '#a855f7', gives: 'dads' },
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
