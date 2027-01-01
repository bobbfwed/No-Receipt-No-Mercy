// A joined player sees his own building work at once, and the host still decides (0.5.03,
// src/net/predict.js): what is shown, what happens on a yes and on a no, and that a wrong guess can
// never leave anything behind: no building, no money, no item, no difference from the host.
// (The long random games are in predict-steady, predict-mobile and predict-terrible.test.js: one
// file each, so that they run side by side.)
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPredicted } from '../src/net/predict.js';
import { applyDemoLayout, BUILD, TUNE } from '../src/sim/index.js';
import { world, settled, at, json, TICK_MS } from '../tools/networld.mjs';
import { nopeKey, NOPE } from '../src/content/lines.js';

test('what a joined player builds is there at once, paid for, and confirmed without a change', () => {
  const w = world();
  const c = w.clients[0], s0 = c._auth;
  const cash = c.state.players[1].cash, copyBefore = json(s0), heard = [];
  c.on('fx', (ev) => heard.push(...ev.filter((e) => e.e === 'placed')));
  const r = c.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  assert.equal(r.ok, true, 'send gives his own copy\'s answer');
  assert.equal(c.state.grid[at(c.state, 9, 6)].k, 'crate');
  assert.equal(c.state.players[1].cash, cash - BUILD.crate.cost);
  assert.equal(json(s0), copyBefore, 'his copy of the host\'s game is untouched');
  assert.equal(w.host.state.grid[at(c.state, 9, 6)], 0, 'the host has not even heard yet');
  // It never goes away again, and the money never moves, tick by tick until long after the answer.
  w.tick(30, () => {
    assert.equal(c.state.grid[at(c.state, 9, 6)].k, 'crate');
    assert.equal(c.state.players[1].cash, cash - BUILD.crate.cost);
  });
  assert.equal(c.unconfirmed, 0);
  assert.equal(heard.length, 1, 'the event came once, not again with the confirmation');
  settled(w, 'one crate');
});

test('two players build on one tile: the host\'s first wins, the other\'s goes, and his money is whole', () => {
  const w = world({ names: ['Steve', 'Gaz'] });
  const [steve, gaz] = w.clients, i = at(steve.state, 9, 6);
  const cash = gaz.state.players[2].cash;
  steve.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  w.tick(1);
  gaz.send({ c: 'place', k: 'sprinkler', x: 9, y: 6 });
  assert.equal(gaz.state.grid[i].k, 'sprinkler', 'Gaz sees his own at first');
  let bare = 0;
  w.tick(30, () => { if (!gaz.state.grid[i]) bare++; });
  assert.equal(bare, 0, 'his goes as the other one comes: the tile is never empty in between');
  assert.equal(gaz.state.grid[i].k, 'crate');
  assert.equal(gaz.state.grid[i].o, 1, 'Steve\'s');
  assert.equal(gaz.state.players[2].cash, cash, 'every dollar back');
  assert.deepEqual(w.nopes.map((m) => [m.name, m.why, m.undone]), [['Gaz', 'occupied', true]], 'and he alone is told');
  assert.equal(nopeKey('occupied', { c: 'place' }, true), 'undone');
  assert.equal(nopeKey('occupied', { c: 'place' }), 'occupied');
  assert.ok(NOPE.undone.length);
  settled(w, 'one tile');
});

test('work on a building the host refused never touches the other player\'s building there', () => {
  for (const then of [{ c: 'remove' }, { c: 'rotate' }, { c: 'reinforce' }, { c: 'wire', d: 1 }]) {
    const w = world({ names: ['Steve', 'Gaz'], prepare: (s) => { s.players[0].cash = 900; } });
    const [steve, gaz] = w.clients, i = at(steve.state, 9, 6);
    const k = then.c === 'rotate' ? 'railgun' : 'forklift'; // (the one that turns)
    w.host.state.players[1].cash = w.host.state.players[2].cash = 900;
    w.host._copy(null, true);
    w.tick(15);
    steve.send({ c: 'place', k, x: 9, y: 6, d: 0 });
    w.tick(1);
    gaz.send({ c: 'place', k, x: 9, y: 6, d: 2 });
    gaz.send({ ...then, x: 9, y: 6 });
    w.tick(40);
    const b = w.host.state.grid[i];
    assert.ok(b && b.k === k && b.o === 1 && !b.d && !b.r && b.wd === undefined, `${then.c}: Steve's building is as he built it (${json(b)})`);
    assert.equal(w.host.state.players[1].cash, 900 - BUILD[k].cost, `${then.c}: and paid for once`);
    assert.equal(w.host.state.players[2].cash, 900, `${then.c}: Gaz has all his money`);
    assert.equal(w.nopes.length, 1, `${then.c}: one word about it, not two`);
    settled(w, then.c);
  }
});

/** Steve and Gaz with $900 each, and `wrecks` of Gaz's crates lying about. */
function pair(wrecks = []) {
  const w = world({ names: ['Steve', 'Gaz'] });
  const s = w.host.state;
  s.players[1].cash = s.players[2].cash = 900;
  for (const [x, y] of wrecks) s.rubble.push({ i: at(s, x, y), k: 'crate', o: 2, d: 0 });
  w.host._copy(null, true);
  w.tick(15);
  return w;
}

test('a first command that is accepted but comes out differently: the follow-up still never touches the other player\'s', () => {
  const cases = {
    'a rebuild that could not put that one back': [[[9, 6], [12, 6]], { c: 'place', k: 'sprinkler', x: 9, y: 6 }, { c: 'rebuild' }, 'grid', ['remove']],
    'a belt on his belt': [[], { c: 'place', f: 1, k: 'conv', x: 9, y: 6, d: 0 }, { c: 'place', f: 1, k: 'conv', x: 9, y: 6, d: 0 }, 'back', ['remove', 'rotate']],
    'a line over his belt': [[], { c: 'place', f: 1, k: 'conv', x: 9, y: 6, d: 0 }, { c: 'line', f: 1, x: 7, y: 6, x2: 11, y2: 6, a: 0 }, 'back', ['remove', 'rotate']],
  };
  for (const [what, [wrecks, his, mine, floor, then]] of Object.entries(cases)) for (const c of then) {
    const w = pair(wrecks);
    const [steve, gaz] = w.clients, i = at(steve.state, 9, 6);
    steve.send(his);
    w.tick(1);
    assert.equal(gaz.send(mine).ok, true);
    assert.equal(gaz.state[floor][i].o, 2, `${what}: Gaz sees his own there`);
    gaz.send({ c, x: 9, y: 6, ...(floor === 'back' ? { f: 1 } : {}) });
    w.tick(40);
    const b = w.host.state[floor][i];
    assert.ok(b && b.o === 1 && b.k === his.k && !b.d, `${what}, then ${c}: Steve's is still there as he built it`);
    assert.equal(w.host.state.players[1].cash, 900 - BUILD[his.k].cost);
    settled(w, `${what}, ${c}`);
  }
});

test('building there again after losing the spot: work on the new one goes through', () => {
  const w = pair();
  const [steve, gaz] = w.clients, i = at(steve.state, 9, 6);
  steve.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  w.tick(1);
  gaz.send({ c: 'place', k: 'forklift', x: 9, y: 6 });
  gaz.send({ c: 'remove', x: 9, y: 6 });
  steve.send({ c: 'remove', x: 9, y: 6 });
  w.tick(1);
  gaz.send({ c: 'place', k: 'forklift', x: 9, y: 6 });
  gaz.send({ c: 'reinforce', x: 9, y: 6 });
  w.tick(40);
  const b = w.host.state.grid[i];
  assert.deepEqual([b.k, b.o, b.r], ['forklift', 2, 1]);
  settled(w, 'built again');
});

test('a rebuild that has to wait for a shopper is shown waiting until the host answers', () => {
  const w = pair([[9, 6]]);
  const gaz = w.clients[1], i = at(gaz.state, 9, 6);
  gaz._auth.shoppers.push({ id: 999, k: 'karen', st: 0, x: 9.5, y: 6.5, hp: 1 });
  gaz.send({ c: 'rebuild' });
  assert.equal(gaz.state.grid[i], 0);
  assert.equal(gaz.state.rubble[0].by, 2, 'paid for and waiting');
  gaz._pred.touch();
  gaz.send({ c: 'place', k: 'crate', x: 12, y: 8 });
  assert.equal(gaz.state.grid[i], 0, 'still waiting after another command');
  assert.equal(gaz.state.rubble[0].by, 2);
});

test('build, turn and sell again faster than the link: every step shows at once, and it all comes out right', () => {
  const w = world({ lag: () => 300 });
  const c = w.clients[0], i = at(c.state, 9, 6), cash = c.state.players[1].cash;
  c.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  c.send({ c: 'remove', x: 9, y: 6 });
  assert.equal(c.state.grid[i], 0);
  const sold = cash - BUILD.crate.cost + Math.floor(BUILD.crate.cost * TUNE.sellBack);
  assert.equal(c.state.players[1].cash, sold);
  c.send({ c: 'place', f: 1, k: 'conv', x: 9, y: 6, d: 0 });
  c.send({ c: 'rotate', f: 1, x: 9, y: 6 });
  c.send({ c: 'rotate', f: 1, x: 9, y: 6 });
  assert.equal(c.state.back[i].d, 2);
  w.tick(45, () => { assert.equal(c.state.back[i].d, 2, 'turned twice, whatever has been confirmed'); assert.equal(c.state.grid[i], 0); });
  assert.equal(c.unconfirmed, 0);
  assert.equal(c.state.players[1].cash, sold - BUILD.conv.cost);
  settled(w, 'build, turn, sell');
});

test('the store carries on underneath: shoppers and belts move as the host says while work waits', () => {
  const w = world({ lag: () => 250, prepare: (s) => applyDemoLayout(s, 0) });
  const c = w.clients[0];
  w.host.send({ c: 'start' });
  w.tick(200);
  const belt = c._auth.back.findIndex((p) => p && p.k === 'conv' && p.it.length);
  const W = c._auth.w, d = c._auth.back[belt].d;
  c.send({ c: 'rotate', f: 1, x: belt % W, y: (belt / W) | 0 });
  w.tick(8, () => {
    assert.ok(c.unconfirmed > 0, 'still waiting');
    assert.equal(c.state.back[belt].d, (d + 1) & 3);
    assert.equal(c.state.back[belt].it, c._auth.back[belt].it, 'the turned belt\'s items are the real ones');
    assert.equal(c.state.shoppers, c._auth.shoppers, 'and so are the shoppers');
    assert.equal(c.state.tick, c._auth.tick);
  });
  settled(w, 'mid-wave');
});

test('a shopper wandering onto the tile while the answer is on its way does not make the building flicker', () => {
  const w = world({ lag: () => 300 });
  const c = w.clients[0], i = at(c.state, 9, 6);
  c.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  c._auth.shoppers.push({ id: 999, k: 'karen', st: 0, x: 9.5, y: 6.5, hp: 1 });
  c._pred.touch();
  c._pred.sync(c._auth, c._n, c.me);
  assert.equal(c.state.grid[i].k, 'crate');
});

test('the host leaving, a dead link and a return to the lobby drop unanswered work: nobody carries on from a guess', () => {
  const lost = world({ lag: () => 200 });
  const a = lost.clients[0];
  a.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  lost.conns[0].onclose = null;
  a.conn.onclose();
  assert.equal(a.state, a._auth);
  assert.equal(a.state.grid[at(a.state, 9, 6)], 0, 'a player taking over as host starts without it');

  const stale = world({ lag: () => 200 });
  const b = stale.clients[0];
  b.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  b.abandon();
  assert.equal(b.state, b._auth);

  const over = world({ lag: () => 200 });
  const c = over.clients[0];
  c.send({ c: 'place', k: 'crate', x: 9, y: 6 });
  over.host.state.phase = 'lost';
  over.host.backToLobby({ seed: 3 });
  over.tick(20);
  assert.equal(c.unconfirmed, 0);
  assert.equal(c.state.phase, 'lobby');
  assert.equal(json(c.state), json(over.host.state));
});

test('a full copy that skips over the confirmation still settles the work, once', () => {
  const w = world({ lag: () => 50 });
  const c = w.clients[0], i = at(c.state, 9, 6);
  c.send({ c: 'place', f: 1, k: 'conv', x: 9, y: 6, d: 0 });
  c.send({ c: 'rotate', f: 1, x: 9, y: 6 });
  // The host goes on; this page does nothing for three seconds (a hidden tab) and gets a copy.
  for (let n = 0; n < 90; n++) { w.now += TICK_MS; for (const x of w.line.filter((m) => m.at <= w.now)) x.to._receive(x.m); w.line = w.line.filter((m) => m.at > w.now); w.host.update(w.now); }
  w.host._copy();
  w.now += 60;
  for (const x of w.line.splice(0)) x.to._receive(x.m);
  c.update(w.now);
  assert.ok(c.stats.jumps > 0, 'it skipped ahead');
  assert.equal(c.unconfirmed, 0);
  assert.equal(c.state.back[i].d, 1, 'turned once, not twice');
  settled(w, 'skipped ahead');
});

test('only building work is shown early', () => {
  for (const c of ['place', 'remove', 'rotate', 'line', 'wire', 'reinforce', 'upgrade', 'dropUp', 'rebuild']) assert.ok(isPredicted({ c }), c);
  assert.ok(isPredicted({ c: 'side', f: 1, x: 1, y: 1 }), 'a Side Shover');
  for (const c of ['side', 'start', 'pause', 'speed', 'give', 'ready', 'kick', 'map', 'settings', 'plan', 'endless', 'role', 'skipCards', 'nextCard']) assert.ok(!isPredicted({ c }), c);
  assert.ok(!isPredicted(null) && !isPredicted('place'));
  // Nonsense from a page's console does no harm to what he sees.
  const w = world();
  for (const cmd of [{ c: 'place' }, { c: 'remove', x: 'a' }, { c: 'line', f: 1 }, { c: 'rotate', x: -5, y: 1e9 }, { c: 'wire', x: 1.5, y: 2 }, { c: 'place', k: '__proto__', x: 5, y: 5 }]) {
    assert.equal(w.clients[0].send(cmd).ok, false, json(cmd));
  }
  assert.equal(w.clients[0].unconfirmed, 0);
  settled(w, 'nonsense');
});
