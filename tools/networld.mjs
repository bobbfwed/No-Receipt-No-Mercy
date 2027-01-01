// A host and joined players over a pretend link with any delay, for the tests of what a joined player
// is shown before the host has answered (test/predict*.test.js; 0.5.03). Everything runs in pretend
// time, so a game on a terrible link takes no longer than one on a good one.
import assert from 'node:assert/strict';
import { HostSession, ClientSession, checksum } from '../src/net/session.js';
import { memoryPair } from '../src/net/transports.js';
import { applyCommand, TICK_HZ } from '../src/sim/index.js';

export const TICK_MS = 1000 / TICK_HZ;

/** A small repeatable random number maker for the tests' own choices. */
export function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A host and joined players over a pretend link: every message takes lag() ms each way, in order.
 * `tick(n)` plays n ticks of pretend time for everyone.
 */
export function world({ names = ['Steve'], seed = 5, lag = () => 100, prepare = null, map = null, cards = null } = {}) {
  const host = new HostSession({ name: 'Dave', seed, map, cards });
  if (prepare) prepare(host.state);
  const w = { host, clients: [], conns: [], now: 0, line: [], nopes: [] };
  const slow = (to) => {
    let last = 0;
    return (m) => {
      last = Math.max(last, w.now + lag());
      w.line.push({ at: last, to, m: JSON.parse(JSON.stringify(m)) });
    };
  };
  w.join = (name) => {
    const [a, b] = memoryPair();
    const up = slow(a), down = slow(b);
    // (Each end's send goes into the pretend line; the line hands it to the other end.)
    a.send = (m) => down(m);
    b.send = (m) => up(m);
    host.accept(a);
    const c = new ClientSession(b, name);
    c.on('nope', (m) => w.nopes.push({ name, ...m }));
    w.clients.push(c);
    w.conns.push(a);
    return c;
  };
  const deliver = () => {
    const due = w.line.filter((x) => x.at <= w.now).sort((x, y) => x.at - y.at);
    w.line = w.line.filter((x) => x.at > w.now);
    for (const x of due) x.to._receive(x.m);
  };
  w.tick = (n = 1, each = null) => {
    for (let i = 0; i < n; i++) {
      w.now += TICK_MS;
      deliver();
      if (each) each(i);
      host.update(w.now);
      for (const c of w.clients) c.update(w.now);
    }
  };
  for (const n of names) w.join(n);
  for (let n = 0; n < 300 && !w.clients.every((c) => c.state && c.state.players.length > names.length); n++) w.tick();
  w.tick(15);
  return w;
}

export const at = (s, x, y) => y * s.w + x;
export const json = (v) => JSON.stringify(v);
/** Plays until every answer is in, then checks that everybody has exactly the host's game. */
export function settled(w, what) {
  // (Long enough for the slowest command to reach the host and its answer to come back.)
  w.tick(60);
  for (let n = 0; n < 200 && w.clients.some((c) => c.unconfirmed); n++) w.tick();
  w.host._advance();
  // (The host stands still while the messages on the way arrive and are played.)
  w.now += 5000;
  for (const x of w.line.splice(0).sort((a, b) => a.at - b.at)) x.to._receive(x.m);
  for (const c of w.clients) {
    c._catchUp();
    c._refusals();
    assert.equal(c.unconfirmed, 0, `${what}: nothing left waiting`);
    assert.equal(c.state, c._auth, `${what}: what he sees is his copy of the game`);
    assert.equal(json(c.state), json(w.host.state), `${what}: the same game as the host's`);
  }
}

/** What he should be seeing, worked out the slow and obvious way: a whole copy of his game with every
 *  waiting command done on it. */
function sameAsDoneForReal(c, what) {
  const s = JSON.parse(json(c._auth));
  for (const e of c._pred.list) { s.rng = e.rng; s.shoppers = JSON.parse(json(e.crowd)); applyCommand(s, c.me, JSON.parse(json(e.cmd)), []); }
  // (As text, which is quick to compare; the long comparison is only for saying what differs.)
  const see = (x) => [built(x.grid), built(x.back), x.players.map((p) => p.cash), x.rubble.map(tidy), x.phase, x.phaseT];
  const shown = see(c.state), right = see(s);
  if (json(shown) !== json(right)) assert.deepEqual(JSON.parse(json(shown)), JSON.parse(json(right)), what);
}
/** Everything standing on a floor, each with its tile. */
const built = (tiles) => tiles.flatMap((b, i) => (b ? [[i, tidy(b)]] : []));
/** (The order of a building's fields is not part of it.) */
const tidy = (b) => (b ? Object.fromEntries(Object.entries(b).sort()) : b);

/** Notes on a sell, turn and so on what he sees there, where his copy of the game has something else. */
function withSight(cmd, c) {
  if (!['remove', 'rotate', 'wire', 'reinforce', 'upgrade', 'side'].includes(cmd.c)) return cmd;
  const look = (s) => {
    const i = at(s, cmd.x, cmd.y), g = s.grid[i];
    const b = cmd.f ? s.back[i] : g && g.part !== undefined ? s.grid[g.part] : g;
    return b ? [b.k, b.o] : null;
  };
  const saw = look(c.state);
  return saw && json(saw) !== json(look(c._auth)) ? { ...cmd, saw } : cmd;
}

/** A random building command, mostly about a small patch of floor everybody fights over. */
function randomCommand(rnd, s) {
  const pick = (a) => a[(rnd() * a.length) | 0];
  const x = 9 + ((rnd() * 7) | 0), y = 5 + ((rnd() * 5) | 0), d = (rnd() * 4) | 0;
  const roll = rnd();
  if (roll < 0.28) return { c: 'place', k: pick(['crate', 'crate', 'sprinkler', 'forklift', 'wetfloor', 'samples', 'salesman', 'railgun']), x, y, d };
  if (roll < 0.46) return { c: 'place', f: 1, k: pick(['conv', 'conv', 'split', 'over', 'bin', 'bundle', 'bogo', 'shove', 'intern', 'shuffle', 'still']), x, y, d };
  if (roll < 0.58) return { c: 'remove', x, y, ...(rnd() < 0.5 ? { f: 1 } : {}) };
  if (roll < 0.7) return { c: 'rotate', x, y, ...(rnd() < 0.6 ? { f: 1 } : {}) };
  if (roll < 0.78) return { c: 'line', f: 1, x, y, x2: 9 + ((rnd() * 7) | 0), y2: 5 + ((rnd() * 5) | 0), a: rnd() < 0.5 ? 0 : 1 };
  if (roll < 0.84) return { c: 'wire', x, y, d: d - 1 };
  if (roll < 0.88) return { c: 'reinforce', x, y };
  if (roll < 0.91) return { c: 'upgrade', x, y };
  if (roll < 0.94) return { c: 'side', f: 1, x, y };
  if (roll < 0.96) { const i = s.back.findIndex((p) => p && p.k === 'drop'); return { c: 'dropUp', x: i % s.w, y: (i / s.w) | 0 }; }
  if (roll < 0.98) return { c: 'rebuild', all: rnd() < 0.5 };
  return { c: 'give', to: (rnd() * 4) | 0, n: 5 };
}

/**
 * Three joined players and the host fight over the same few tiles while a sales event runs: six
 * games of about 25 seconds. No copy may ever drift from the host's, a guess may never touch the
 * copy, what is shown must be what the rules make of it, and all must end with the host's game.
 * @param {string} name   the link, for the messages
 * @param {(rnd: () => number) => () => number} lag makes the one-way delay of each message, in ms
 * @param {string[]|null} [cards] the game's cards
 */
export function fight(name, lag, cards = null) {
  let confirmed = 0, undone = 0, gone = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const rnd = dice(seed * 7919);
    const w = world({ names: ['Steve', 'Gaz', 'Kev'], seed, lag: lag(dice(seed)), cards });
    if (w.host.state.phase === 'cards') w.host.state.phase = 'build';
    // (Gym bros wreck things from the start, so there is rubble to fight over as well.)
    w.host.state.wave = 8;
    for (const p of w.host.state.players) p.cash = 400 + 300 * p.id;
    w.host._copy(null, true);
    w.tick(60);
    const before = w.clients.map((c) => c.stats.mismatches);
    // A command on something he only thinks he has built must never reach another player's building:
    // each says what he saw, and the host's side is checked just before it is carried out.
    const apply = w.host._apply.bind(w.host);
    w.host._apply = (pid, cmd, k) => {
      if (cmd && cmd.saw) {
        const s = w.host.state, i = at(s, cmd.x, cmd.y), g = s.grid[i];
        const b = cmd.f ? s.back[i] : g && g.part !== undefined ? s.grid[g.part] : g;
        assert.deepEqual(b && [b.k, b.o], cmd.saw, `${cmd.c} by ${pid} reached something he never saw`);
      }
      return apply(pid, cmd, k);
    };
    for (const conn of w.conns) {
      const send = conn.send;
      conn.send = (m) => { if (m.t === 'nope' && m.why === 'gone') gone++; send(m); };
    }
    w.tick(700, (i) => {
      if (i === 120) w.host.send({ c: 'start' });
      if (rnd() < 0.1) w.host.send(randomCommand(rnd, w.host.state));
      for (const c of w.clients) {
        for (let n = rnd() < 0.25 ? 1 + ((rnd() * 3) | 0) : 0; n > 0; n--) {
          const cmd = withSight(randomCommand(rnd, c.state), c), was = checksum(c._auth);
          const r = c.send(cmd);
          if (r && r.ok) confirmed++;
          if (c.unconfirmed && rnd() < 0.3) sameAsDoneForReal(c, `seed ${seed}, tick ${i}: ${json(cmd)}`);
          assert.equal(checksum(c._auth), was, `a guess never touches the copy (${json(cmd)})`);
        }
        // What he sees is always a possible game: whole buildings, nobody in debt.
        const s = c.state;
        for (let t = 0; t < s.grid.length; t++) {
          const b = s.grid[t];
          if (b && b.part !== undefined) assert.equal(s.grid[b.part] && s.grid[b.part].k, b.k, 'no half buildings');
        }
        if (c.unconfirmed) for (const p of s.players) assert.ok(Number.isFinite(p.cash), 'money is a number');
      }
    });
    undone += w.nopes.filter((m) => m.undone).length;
    settled(w, `${name}, seed ${seed}`);
    assert.deepEqual(w.clients.map((c) => c.stats.mismatches), before, `seed ${seed}: no checksum ever disagreed`);
  }
  console.log(`  ${name}: ${confirmed} shown at once, ${undone} taken back, ${gone} follow-ups refused with them`);
  assert.ok(confirmed > 500 && undone > 20, 'plenty of both');
}
