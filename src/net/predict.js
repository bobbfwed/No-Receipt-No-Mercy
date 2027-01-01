// Showing a joined player his own building work at once (0.5.03), instead of after the trip to the
// host and back (a tenth of a second on one wifi, up to half a second on a bad mobile link).
//
// The host still decides everything. A joined player's page keeps two things apart:
//   - the confirmed game: its copy of the host's state, changed by nothing but what the host sends
//     (ClientSession in session.js). The checksum, full copies and a host hand-over use only this;
//   - the waiting list kept here: the building commands he has given and the host has not answered.
// What he sees is made from the two: the confirmed game with the waiting commands done on top.
//
// So a refusal needs no undoing: the command leaves the list, and what he sees is made again
// without it. The building is gone and the money is back because neither was ever in the confirmed
// game, and no step of the rules, no money and no item can come out of a guess that was wrong.
// A confirmed command leaves the list at the moment the confirmed game runs it, so it is never
// there twice either.
//
// How the two are put together. The waiting commands are run by the real rules (applyCommand) on a
// scratch copy, and what they changed is kept as a short list: which tiles of the two floors, how
// much of whose money, the wrecks. The picture is the confirmed game with that list laid over it,
// laid again after every step. The scratch copy never runs a step: the shoppers, the belts' items
// and everything else that moves are the confirmed game's own, so nothing but the new building
// itself appears early, and nothing jumps when the host's answer comes. (What a building does, such
// as shooting or carrying items, starts when the host has confirmed it.)
//
// Pure: no DOM, no network, no clock. Nothing here ever changes the confirmed state it is given.
import { applyCommand, anchorOf, inBounds } from '../sim/index.js';

/**
 * The commands shown at once: the building work. Everything else (Ready, the doors, pause, speed,
 * money given away, job titles, the deal) waits for the host as before: it changes the game for
 * everyone, and being shown the doors open and then not would be worse than a short wait.
 */
const SHOWN = new Set(['place', 'remove', 'rotate', 'line', 'wire', 'reinforce', 'upgrade', 'dropUp', 'rebuild']);

/** Commands about a building that is already there (see `on` in Predictor.add). */
const ON_BUILDING = new Set(['remove', 'rotate', 'wire', 'reinforce', 'upgrade', 'side']);

/** Whether a command is shown before the host has answered it. (`side` with f: 1 flips a Side
 *  Shover; without, it is the Head Office job.) */
export function isPredicted(cmd) {
  return !!cmd && typeof cmd === 'object' && (SHOWN.has(cmd.c) || (cmd.c === 'side' && cmd.f === 1));
}

/**
 * The layout versions of what is shown while it differs from the confirmed game. Path maps, routes
 * and hover checks are cached against gridVer and backVer, and the confirmed game's next number may
 * stand for a different layout (somebody else's building), so a shown layout gets a number the
 * confirmed game never reaches, and a new one each time it is worked out.
 */
const VER_BASE = 1e9;
let verCount = 0;
const newVer = () => VER_BASE + (verCount = (verCount + 1) % 1e9);

const copy = (v) => JSON.parse(JSON.stringify(v));

/**
 * A copy of the state for trying commands on. Everything a building command may change is copied
 * (buildings, parts, players, wrecks); the rest is shared and only read. `a0` and `b0` keep what
 * was put in each tile, so that a changed building can be told from one put in its place.
 * @param {boolean} noShoppers leave the shoppers out: see Predictor._rebuild
 */
function scratchOf(auth, noShoppers) {
  const one = (b) => (b ? { ...b } : b);
  const s = { ...auth };
  s.grid = auth.grid.map(one);
  if (auth.back) s.back = auth.back.map(one);
  s.players = auth.players.map((p) => ({ ...p, w: { ...p.w }, all: { ...p.all } }));
  s.rubble = auth.rubble.map(one);
  if (auth.mallcop) s.mallcop = auth.mallcop.slice();
  if (noShoppers) s.shoppers = [];
  return { s, a0: s.grid.slice(), b0: s.back ? s.back.slice() : null, r0: s.rubble.slice(), cash0: auth.players.map((p) => p.cash) };
}

/** What changed on a building that is still the same one: { field: new value (undefined: gone) }. */
function fieldsChanged(was, now) {
  let out = null;
  for (const key in now) if (now[key] !== was[key]) (out ||= {})[key] = now[key];
  for (const key in was) if (!(key in now)) (out ||= {})[key] = undefined;
  return out;
}

/** The tiles of one floor that differ: { i, b } put there (0: nothing), or { i, f } fields changed. */
function tilesChanged(auth, start, now) {
  const out = [];
  for (let i = 0; i < now.length; i++) {
    const b = now[i];
    if (b !== start[i]) out.push({ i, b });
    else if (b) {
      const f = fieldsChanged(auth[i], b);
      if (f) out.push({ i, f });
    }
  }
  return out;
}

/** A building as it is in the confirmed game, with the changed fields laid over it. */
function withFields(b, f) {
  const out = { ...b };
  for (const key in f) if (f[key] === undefined) delete out[key]; else out[key] = f[key];
  return out;
}

export class Predictor {
  constructor() {
    /** The commands shown and not yet answered, oldest first: { k, cmd, rng, crowd, at } (rng: the random number it was tried with,
     *  used again each time so a card's dice do not land differently while it waits; crowd: the
     *  shoppers it is done again with, see _rebuild; at: the step the host ran it at, once the host
     *  has said so). */
    this.list = [];
    /** What the player sees while anything is waiting; null otherwise. */
    this.view = null;
    this._dirty = true;
    this._sig = null;
    this._scratch = null;
    this._scratchN = -1;
  }

  get size() { return this.list.length; }

  /** Something changed the confirmed game other than a step: work the list out again. */
  touch() { this._dirty = true; }

  /** Forgets everything waiting (a new game, a lost link): what is shown is the confirmed game. */
  clear() {
    this.list = [];
    this._drop();
  }

  _drop() {
    this.view = null;
    this._scratch = null;
    this._sig = null;
    this._dirty = true;
  }

  /**
   * Tries a command the player has just given on what he sees. If it works there, it joins the list.
   * If not, the confirmed game may still differ from the host's, so it is sent all the same and
   * simply not shown early.
   * @param {Object} auth the confirmed state
   * @param {number} n the step the confirmed state is at
   * @param {number} me the player
   * @param {number} k the command's number (ClientSession.send)
   * @returns {{r: Object, ev: Object[], on: [string, number]|null}} the rules' answer, its events,
   *   and, for work on a building, the kind and owner of the one he sees there. The host refuses it
   *   if anything else stands there (somebody else built there first; a belt laid on another
   *   player's belt only turned it; a rebuild that could not put this one back), or "sell the crate
   *   I just placed" would sell the other player's.
   */
  add(auth, n, me, k, cmd) {
    let on = null;
    // (Usually the scratch copy is still good: several commands in one frame.)
    if (this._stale(auth) || !this._scratch || this._scratchN !== n) this._rebuild(auth, me, n);
    const s = this._scratch.s;
    if (ON_BUILDING.has(cmd.c) && inBounds(s, cmd.x, cmd.y)) {
      const i = cmd.y * s.w + cmd.x;
      const b = cmd.f ? s.back && s.back[i] : s.grid[anchorOf(s, i)];
      if (b) on = [b.k, b.o];
    }
    const ev = [], rng = s.rng;
    // (This first time with the shoppers in, so a tile a shopper stands on is refused as usual.)
    s.shoppers = auth.shoppers;
    const r = applyCommand(s, me, copy(cmd), ev);
    s.shoppers = [];
    if (!r.ok) {
      // (A refused rebuild may still have tidied a wreck away: start again from a clean copy.)
      if (cmd.c === 'rebuild') this._dirty = true;
      return { r, ev: [], on };
    }
    this.list.push({ k, cmd: copy(cmd), rng, crowd: cmd.c === 'rebuild' ? auth.shoppers.map((p) => ({ ...p })) : [], at: undefined });
    this._diff(auth);
    this.sync(auth, n, me);
    return { r, ev, on };
  }

  /** Takes a command off the list (confirmed or refused). Returns it, or null if it was not there. */
  take(k) {
    const j = this.list.findIndex((e) => e.k === k);
    if (j < 0) return null;
    const [e] = this.list.splice(j, 1);
    this._dirty = true;
    if (!this.list.length) this._drop();
    return e;
  }

  /** Whether the list has to be worked out again: the layout, the phase or the state itself changed. */
  _stale(auth) {
    const g = this._sig;
    return this._dirty || !g || g.auth !== auth || g.gridVer !== auth.gridVer || g.backVer !== auth.backVer
      || g.phase !== auth.phase || g.pause !== !!auth.pause || g.rubble !== auth.rubble || g.wrecks !== auth.rubble.length;
  }

  /**
   * Does the waiting commands again on a fresh copy of the confirmed game. One that no longer works
   * there (another player's building has come up on its tile) changes nothing, and stays on the
   * list until the host's answer, which is on its way. The shoppers are left out: one who has
   * wandered onto a tile since is no reason to take the building off the screen again, when
   * he was not there when the host got the command. A rebuild is done again with the shoppers as they
   * stood when he pressed it: a wreck that had to wait for one of them is still shown waiting.
   */
  _rebuild(auth, me, n) {
    this._scratch = scratchOf(auth, true);
    this._scratchN = n;
    for (const e of this.list) {
      this._scratch.s.rng = e.rng;
      this._scratch.s.shoppers = e.crowd;
      applyCommand(this._scratch.s, me, copy(e.cmd), []);
    }
    this._scratch.s.shoppers = [];
    this._dirty = false;
    this._sig = { auth, gridVer: auth.gridVer, backVer: auth.backVer, phase: auth.phase, pause: !!auth.pause, rubble: auth.rubble, wrecks: auth.rubble.length };
    this._diff(auth);
  }

  /** Notes what the scratch copy has that the confirmed game has not. */
  _diff(auth) {
    const { s, a0, b0, r0, cash0 } = this._scratch;
    const d = this._d = {
      grid: tilesChanged(auth.grid, a0, s.grid),
      back: b0 ? tilesChanged(auth.back, b0, s.back) : [],
      cash: s.players.map((p, i) => p.cash - cash0[i]),
      // (A wreck untouched is the confirmed game's own; `null` when none changed.)
      rubble: null,
      // The build timer starts with the first thing placed.
      timer: auth.phaseT === -1 && s.phaseT !== -1 ? s.phaseT : null,
      gridVer: s.gridVer !== this._sig.gridVer ? newVer() : null,
      backVer: s.backVer !== this._sig.backVer ? newVer() : null,
    };
    const wrecks = s.rubble.map((r) => {
      const j = r0.indexOf(r);
      return j >= 0 && auth.rubble[j] && !fieldsChanged(auth.rubble[j], r) ? auth.rubble[j] : r;
    });
    if (wrecks.length !== auth.rubble.length || wrecks.some((r, j) => r !== auth.rubble[j])) d.rubble = wrecks;
  }

  /**
   * Brings what the player sees up to date with the confirmed game; called after its steps.
   * @returns {Object|null} what to show, or null for the confirmed game itself
   */
  sync(auth, n, me) {
    if (!this.list.length) { this.view = null; return null; }
    if (this._stale(auth)) this._rebuild(auth, me, n);
    const d = this._d, v = this.view || (this.view = {});
    const grid = v.grid && v.grid.length === auth.grid.length ? v.grid : new Array(auth.grid.length);
    const back = !auth.back ? null : v.back && v.back.length === auth.back.length ? v.back : new Array(auth.back.length);
    for (const key in v) if (!(key in auth)) delete v[key];
    Object.assign(v, auth);
    v.grid = lay(grid, auth.grid, d.grid);
    if (back) v.back = lay(back, auth.back, d.back);
    v.players = auth.players.map((p, i) => (d.cash[i] ? { ...p, cash: p.cash + d.cash[i] } : p));
    if (d.rubble) v.rubble = d.rubble;
    if (d.timer !== null && auth.phaseT === -1) v.phaseT = d.timer;
    if (d.gridVer !== null) v.gridVer = d.gridVer;
    if (d.backVer !== null) v.backVer = d.backVer;
    return v;
  }
}

/** Fills `out` with the confirmed tiles and lays the changes over them. */
function lay(out, tiles, changes) {
  for (let i = 0; i < tiles.length; i++) out[i] = tiles[i];
  for (const c of changes) {
    // (A building with only some fields changed stays the confirmed one otherwise: the items on a
    // turned belt go on moving.)
    if (c.f) { if (tiles[c.i]) out[c.i] = withFields(tiles[c.i], c.f); } else out[c.i] = c.b;
  }
  return out;
}
