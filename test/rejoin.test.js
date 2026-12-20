// Players coming back, silent devices, kicking, and Ready that has to be seen to work (0.5.02).
// From a four-player game on phones: a player who left and came back 20 seconds later was given
// about $800 (a new player's money at sales event 5, because his old page still counted as
// connected); a player who opened the invite link again was in the lobby twice; another's Ready
// press did nothing. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { HostSession, ClientSession, LINK, afterClose } from '../src/net/session.js';
import { memoryPair } from '../src/net/transports.js';
import { pickDevice, deviceKey, newDeviceId } from '../src/net/device.js';
import { createDirector } from '../src/content/director.js';
import { LINES, textOf } from '../src/content/lines.js';
import { addPlayer, findPlace, applyCommand, createGame, TICK_HZ, TUNE } from '../src/sim/index.js';

const TICK_MS = 1000 / TICK_HZ;

/** A player's page joining the host over a fresh link. `dev`: its device id ('' for none). */
function join(host, name, dev = '') {
  const [a, b] = memoryPair();
  host.accept(a);
  const c = new ClientSession(b, name, dev);
  c.heard = [];
  c.on('closed', (m) => c.heard.push(m.why));
  c.on('stale', (m) => c.heard.push(`stale:${m.why}`));
  return c;
}

/** Runs the host and the given pages for `secs` of pretend time from `now`; returns the new now. */
function run(host, pages, secs, now = 0) {
  const steps = Math.round(secs * TICK_HZ);
  for (let i = 1; i <= steps; i++) {
    now += TICK_MS;
    host.update(now);
    for (const p of pages) p.update(now);
  }
  return now;
}

/** A game under way at sales event 5, with the store kept open whatever happens. */
function midGame(o = {}) {
  const host = new HostSession({ name: 'Dave', seed: 9, dev: 'dev-dave', director: createDirector(), ...o });
  host.state.refundLimit = 1e9;
  return host;
}

const lateCash = (s) => s.startCash + TUNE.joinCash * s.wave;

test('the $800 of the playtest: by name only, a player whose old page still counts as connected is seated as a new one', () => {
  // This is how 0.5.01 behaved, and still does for a page that sends no device id (it can only be
  // matched by name, and only to a place whose player is away).
  const host = midGame();
  const steve = join(host, 'Steve');
  host.state.wave = 5;
  const again = join(host, 'Steve');
  assert.notEqual(again.me, steve.me, 'a second Steve');
  assert.equal(host.state.players[again.me].cash, lateCash(host.state), 'with a new player\'s money: $800 on the default $500 at event 5');
  assert.equal(lateCash(host.state), 800);
});

test('(1) the same device joining again while its old page still counts as connected takes its place over: lobby', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' }, dev: 'dev-dave' });
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  steve.send({ c: 'ready', on: true });
  assert.equal(host.state.players[steve.me].ready, true);
  // He opens the invite link again in a new tab. The old tab is still open and connected.
  const again = join(host, 'Steve', 'phone-steve');
  assert.equal(again.me, steve.me, 'his own place');
  assert.equal(host.state.players.length, 3, 'nobody added');
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true, true]);
  assert.equal(host.state.players[again.me].ready, false, 'not ready until he says so again');
  assert.deepEqual(steve.heard, ['replaced'], 'the old tab is told why');
  assert.equal(steve.ended, 'replaced');
  assert.equal(steve.conn.open, false, 'and its link is closed');
  assert.equal(host.conns.size, 2, 'the host keeps one link per player');
  // Gaz sees one Steve.
  run(host, [gaz, again], 0.5);
  assert.equal(gaz.state.players.filter((p) => p.name === 'Steve' && p.on).length, 1);
  assert.equal(again.state.players[again.me].name, 'Steve');
});

test('(1) the same device joining again mid-game keeps its place and its money, and nothing is shared out', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  steve.send({ c: 'place', k: 'crate', x: 5, y: 5 });
  host.send({ c: 'start' });
  let now = run(host, [steve], 3);
  host.state.wave = 5;
  const cash = host.state.players.map((p) => p.cash);
  // His phone left the page without closing the link; 20 seconds later he is back.
  now = run(host, [], 0.1, now);
  const again = join(host, 'Steve', 'phone-steve');
  assert.equal(again.me, steve.me);
  assert.equal(host.state.players.length, 2, 'no second Steve');
  assert.deepEqual(host.state.players.map((p) => p.cash), cash, 'his money, not a new player\'s');
  assert.notEqual(host.state.players[again.me].cash, lateCash(host.state));
  assert.equal(host.state.players[again.me].gone, undefined, 'no grace period was started');
  assert.deepEqual(steve.heard, ['replaced']);
  run(host, [again], 1, now);
  assert.equal(again.state.grid[5 * again.state.w + 5].k, 'crate', 'and the game carries on for him');
});

test('(1) a device coming back changes its name if it joins with another, and keeps its place', () => {
  const s = createGame({ seed: 1 });
  addPlayer(s, 'Dave', 'k-dave');
  const id = addPlayer(s, 'Steve', 'k-steve');
  assert.equal(findPlace(s, 'Stevo', 'k-steve').id, id);
  assert.equal(addPlayer(s, 'Stevo', 'k-steve'), id);
  assert.equal(s.players[id].name, 'Stevo');
  assert.equal(s.players.length, 2);
  // Without a device, or with one never seen, only an away player's place is given back by name.
  assert.equal(findPlace(s, 'Stevo', ''), null, 'he is connected');
  s.players[id].on = false;
  assert.equal(findPlace(s, 'Stevo', 'k-new').id, id, 'a browser whose storage was cleared still gets it by name');
});

test('(2) a device back after its grace period gets its place with no money, not a new player\'s', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  host.send({ c: 'start' });
  run(host, [steve], 2);
  host.state.wave = 5;
  steve.conn.close(); // his link closes for real
  assert.equal(host.state.players[1].on, false);
  host.fastForward(TUNE.graceSecs * TICK_HZ + 2);
  assert.equal(host.state.players[1].cash, 0, 'his money went to those who stayed');
  const again = join(host, 'Steve', 'phone-steve');
  assert.equal(again.me, 1);
  assert.equal(host.state.players.length, 2);
  assert.equal(host.state.players[1].cash, 0, 'he earns his share from now on');
});

test('(3) a new device mid-game still gets the new player\'s money', () => {
  const host = midGame();
  join(host, 'Steve', 'phone-steve');
  host.send({ c: 'start' });
  host.state.wave = 5;
  const gaz = join(host, 'Gaz', 'phone-gaz');
  assert.equal(gaz.me, 2);
  assert.equal(host.state.players[2].cash, lateCash(host.state));
  // ...and so does a new device that happens to share a name with a connected player.
  const steve2 = join(host, 'Steve', 'phone-other');
  assert.equal(steve2.me, 3);
  assert.equal(host.state.players[3].cash, lateCash(host.state));
});

test('(4) a device silent for 30 seconds is removed in the lobby, and can join again', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  // Gaz's page keeps running; Steve's phone locks its screen (his page stops: no updates, no pings).
  let now = run(host, [gaz], LINK.silentSecs - 1);
  assert.equal(host.state.players[steve.me].on, true, 'not yet');
  now = run(host, [gaz], 2, now);
  assert.equal(host.state.players[steve.me].on, false, 'removed');
  assert.equal(host.state.players[gaz.me].on, true, 'the one who answered stays');
  assert.deepEqual(steve.heard, ['silent'], 'told why, if his page ever reads it');
  assert.equal(afterClose('silent'), 'rejoin', 'which makes it join again by itself');
  const again = join(host, 'Steve', 'phone-steve');
  assert.equal(again.me, steve.me);
  assert.equal(host.state.players.length, 3);
});

test('(4) a device silent for 30 seconds is removed mid-game like any drop: his money waits for the grace period', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  host.send({ c: 'start' });
  let now = run(host, [steve, gaz], 1);
  // (Until he is removed he counts as connected, and takes his share of what the store earns and loses.)
  let cash = null;
  host.on('players', () => { if (cash === null) cash = host.state.players[steve.me].cash; });
  now = run(host, [gaz], LINK.silentSecs + 1, now);
  const p = host.state.players[steve.me];
  assert.equal(p.on, false);
  assert.ok(p.gone >= 0 && p.gone < TUNE.graceSecs * TICK_HZ, 'his grace period is running');
  now = run(host, [gaz], 5, now);
  assert.ok(Math.abs(p.cash - cash) < 1e-6, 'his money is still his, untouched while he is away');
  const again = join(host, 'Steve', 'phone-steve');
  assert.equal(again.me, steve.me);
  assert.ok(Math.abs(host.state.players[again.me].cash - cash) < 1e-6, 'back within the grace period: all of it');
});

test('(4) a page that keeps running is never removed, however long it does nothing', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve');
  run(host, [steve], 3 * LINK.silentSecs);
  assert.equal(host.state.players[steve.me].on, true);
  assert.deepEqual(steve.heard, [], 'and his link is never taken for dead');
});

test('(5) a host whose own page slept does not remove everyone when it wakes', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  host.send({ c: 'start' });
  let now = run(host, [steve, gaz], 2);
  // The host's phone is locked for two minutes: neither its page nor anyone's messages to it run.
  now += 120000;
  host.update(now);
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true, true], 'nobody removed on waking');
  now = run(host, [steve, gaz], 10, now);
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true, true], 'and the players who answer stay');
  // Its timers running once a second (a hidden page) is running time: a page that is really gone
  // is still found out.
  for (let i = 0; i < LINK.silentSecs + 2; i++) { now += 1000; host.update(now); gaz.update(now); }
  assert.deepEqual(host.state.players.map((p) => p.on), [true, false, true], 'Steve, who stopped answering, is gone');
});

test('(6) the host kicks a player in the lobby; a kick from anyone else is refused', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' }, director: createDirector() });
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  const nopes = [];
  gaz.on('nope', (m) => nopes.push(m.why));
  gaz.send({ c: 'kick', id: steve.me });
  gaz.send({ c: 'kick', id: 0 });
  assert.deepEqual(nopes, ['host', 'host'], 'only the host may kick');
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true, true]);
  // (The rule itself, without a session.)
  assert.equal(applyCommand(host.state, steve.me, { c: 'kick', id: gaz.me }).why, 'host');
  assert.equal(applyCommand(host.state, 0, { c: 'kick', id: 0 }).why, 'bad', 'not himself');
  assert.equal(applyCommand(host.state, 0, { c: 'kick', id: 9 }).why, 'bad', 'nor nobody');

  const says = [];
  host.on('say', (m) => says.push(m.text));
  const notices = [];
  gaz.on('players', (m) => notices.push(m.text));
  steve.send({ c: 'ready', on: true });
  assert.equal(host.kick(steve.me).ok, true);
  assert.equal(host.state.players[steve.me].on, false);
  assert.equal(host.state.players[steve.me].ready, false);
  assert.deepEqual(steve.heard, ['kicked']);
  assert.equal(afterClose('kicked'), 'final', 'his page says so and does not join again by itself');
  assert.equal(notices.at(-1), 'Steve was sent home by the host.');
  const filled = LINES.kicked.map((l) => textOf(l).replace(/\{p\}/g, 'Steve').replace(/\{q\}/g, 'Dave'));
  assert.ok(says.some((t) => filled.includes(t)), 'DEB has a word for it, naming both');
  run(host, [gaz], 0.5);
  assert.equal(gaz.state.players[steve.me].on, false, 'the others see him gone');
  assert.equal(host.kick(steve.me).why, 'bad', 'a player already gone cannot be kicked again');
  // Not banned: he can come back with the link.
  const again = join(host, 'Steve', 'phone-steve');
  assert.equal(again.me, steve.me);
  assert.equal(host.state.players[again.me].on, true);
});

test('(6) the host kicks a player mid-game, also while paused: the money rule is the one for leaving', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  host.send({ c: 'start' });
  let now = run(host, [steve, gaz], 2);
  host.send({ c: 'pause', on: true });
  const cash = host.state.players[steve.me].cash;
  assert.equal(host.kick(steve.me).ok, true, 'paused or not');
  assert.equal(host.state.players[steve.me].gone, 0, 'his grace period starts');
  assert.deepEqual(steve.heard, ['kicked']);
  host.send({ c: 'pause', on: false });
  now = run(host, [gaz], 2, now);
  assert.ok(Math.abs(gaz.state.players[steve.me].cash - cash) < 1e-6, 'his money waits for him');
  assert.equal(gaz.state.players[steve.me].on, false);
  // Past the grace period it goes to the others, as for anyone who left.
  host.fastForward(TUNE.graceSecs * TICK_HZ + 2);
  assert.equal(host.state.players[steve.me].cash, 0);
});

test('(7) the replaced page and the kicked page do not join again by themselves', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  const again = join(host, 'Steve', 'phone-steve');
  host.kick(gaz.me);
  // Count what the two finished pages still send while they keep running.
  const sent = { steve: 0, gaz: 0 };
  const count = (c, k) => { const send = c.conn.send.bind(c.conn); c.conn.send = (m) => { sent[k]++; send(m); }; };
  count(steve, 'steve');
  count(gaz, 'gaz');
  run(host, [steve, gaz, again], 20);
  assert.deepEqual(sent, { steve: 0, gaz: 0 }, 'not a ping');
  assert.deepEqual(steve.heard, ['replaced'], 'no second message, no stale link');
  assert.deepEqual(gaz.heard, ['kicked']);
  assert.equal(afterClose('replaced'), 'final');
  assert.equal(afterClose('kicked'), 'final');
  assert.equal(afterClose('hostdevice'), 'final');
  // (What a page does after other closes: a link lost while awake is the host's going.)
  assert.equal(afterClose('lost'), 'handover');
  assert.equal(afterClose('lost', { slept: true }), 'rejoin');
  assert.equal(afterClose('stale'), 'rejoin');
  assert.equal(afterClose('full'), 'closed');
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true, false]);
});

test('(8) Ready after a takeover applies to the right place, and the old page can no longer press it', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  const again = join(host, 'Steve', 'phone-steve');
  again.send({ c: 'ready', on: true });
  assert.deepEqual(host.state.players.map((p) => p.ready), [false, true, false], 'Steve\'s place, not anyone else\'s');
  steve.send({ c: 'ready', on: false }); // the old tab: its link is gone
  assert.equal(host.state.players[again.me].ready, true);
  run(host, [gaz, again], 0.5);
  assert.equal(again.state.players[again.me].ready, true, 'his page sees it');
  assert.equal(again.me, 1);
  // Everyone ready: the game starts with three players, no ghost to wait for.
  host.send({ c: 'ready', on: true });
  gaz.send({ c: 'ready', on: true });
  run(host, [gaz, again], 0.5);
  assert.notEqual(host.state.phase, 'lobby');
  assert.equal(host.state.players.length, 3);
});

test('(D) a Ready press the host never confirms makes the page say its link is not working within about 2 seconds', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve');
  let now = run(host, [steve], 1);
  // Half a link: he still hears the host, but nothing he sends gets there.
  steve.conn.send = () => {};
  steve.send({ c: 'ready', on: true });
  now = run(host, [steve], LINK.confirmLobbyMs / 1000 - 0.2, now);
  assert.deepEqual(steve.heard, [], 'not yet');
  run(host, [steve], 0.4, now);
  assert.deepEqual(steve.heard, ['stale:confirm']);
  assert.equal(afterClose('stale'), 'rejoin', 'and it joins again');
  assert.equal(host.state.players[steve.me].ready, false);
});

test('(D) a dead link with nothing pressed is found by the pings within a few seconds, in a game too', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  host.send({ c: 'start' });
  let now = run(host, [steve], 2);
  steve.conn.send = () => {};
  now = run(host, [steve], (LINK.pingMs + LINK.confirmMs) / 1000 + 0.5, now);
  assert.deepEqual(steve.heard, ['stale:confirm']);
  // While the host has said its page is hidden, a slow answer is not taken for a dead link: a hidden
  // host may be a locked phone, and joining again would not help.
  const host2 = midGame();
  const gaz = join(host2, 'Gaz', 'phone-gaz');
  host2.setAway(true);
  gaz.conn.send = () => {};
  run(host2, [gaz], 20);
  assert.deepEqual(gaz.heard, []);
});

test('a page that wakes asks the host at once; an answer that does not come is a stale link', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  let now = run(host, [steve], 1);
  steve.conn.send = () => {};
  steve.probe();
  now += 1;
  steve.update(now); // (the first update after a sleep: its long gap counts as at most LINK.runMaxMs)
  for (let i = 0; i < 6 * TICK_HZ; i++) steve.update(now += TICK_MS);
  assert.deepEqual(steve.heard, ['stale:confirm']);
});

test('the host\'s own device joining its game from another tab is turned away, not seated twice', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' }, dev: 'browser-dave' });
  const tab = join(host, 'Dave', 'browser-dave');
  // (The in-memory link answers the hello before join() can listen, so read what it ended with.)
  assert.equal(tab.ended, 'hostdevice');
  assert.equal(host.state.players.length, 1);
  assert.equal(afterClose('hostdevice'), 'final');
});

test('after a hand-over, the old host\'s device gets its place back, whatever name it comes with', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  host.send({ c: 'start' });
  run(host, [steve], 2);
  const next = new HostSession({ name: 'Steve', state: JSON.parse(JSON.stringify(steve.state)), takeOver: true, dev: 'phone-steve' });
  assert.equal(next.me, 1);
  const dave = join(next, 'Dave the Host', 'dev-dave');
  assert.equal(dave.me, 0, 'his old place, found by device');
  assert.equal(next.state.players[0].name, 'Dave the Host');
});

test('device ids: the browser keeps one; &device= and test pages give a page its own', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const a = pickDevice({ storage, page: 'page-a' });
  const b = pickDevice({ storage, page: 'page-b' });
  assert.equal(a, b, 'two tabs of one browser are one device');
  assert.ok(a.length >= 8 && a !== 'page-a');
  assert.equal(pickDevice({ storage, page: 'page-c', ownId: true }), 'page-c', 'the between-tabs transport and the test addresses');
  assert.equal(pickDevice({ storage, page: 'page-c', param: 'abc' }), 'abc');
  assert.equal(pickDevice({ storage, page: 'page-c', param: 'new' }), 'page-c');
  assert.equal(pickDevice({ storage: { getItem() { throw new Error('private'); } }, page: 'page-d' }), 'page-d', 'no storage: the page\'s own');
  assert.notEqual(newDeviceId(), newDeviceId());
  // The state holds a fingerprint, never the id.
  assert.equal(deviceKey('abc'), deviceKey('abc'));
  assert.notEqual(deviceKey('abc'), deviceKey('abd'));
  assert.equal(deviceKey(''), '');
  assert.equal(deviceKey(42), '');
  const host = new HostSession({ name: 'Dave', seed: 3, dev: 'secret-id-dave' });
  const steve = join(host, 'Steve', 'secret-id-steve');
  assert.ok(!JSON.stringify(steve.state).includes('secret-id'), 'no device id in the shared state');
  assert.equal(host.state.players[1].dev, deviceKey('secret-id-steve'));
});

test('going back to the lobby keeps each player\'s device', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  host.state.phase = 'won';
  assert.equal(host.backToLobby(), true);
  assert.equal(host.state.players[1].dev, deviceKey('phone-steve'));
  const again = join(host, 'Steve', 'phone-steve');
  assert.equal(again.me, 1, 'and so a device joining again finds its place there too');
  assert.deepEqual(steve.heard, ['replaced']);
});

test('a page from before 0.5.02 (no pings) is never taken for silent', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const [a, b] = memoryPair();
  host.accept(a);
  b.onmessage = () => {};
  b.send({ t: 'hello', name: 'Old Kev' }); // what a page of 0.5.01 sends: no device, no ping
  run(host, [], 3 * LINK.silentSecs);
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true]);
});
