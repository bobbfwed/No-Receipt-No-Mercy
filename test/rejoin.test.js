// Players coming back, silent devices, kicking, and Ready that has to be seen to work (0.5.02).
// From a four-player game on phones: a player who left and came back 20 seconds later was given
// about $800 (a new player's money at sales event 5, because his old page still counted as
// connected); a player who opened the invite link again was in the lobby twice; another's Ready
// press did nothing. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { HostSession, ClientSession, LINK, afterClose, handOverNow, slackAfter, versionWords } from '../src/net/session.js';
import { versionText } from '../src/version.js';
import { memoryPair } from '../src/net/transports.js';
import { pickDevice, deviceKey, newDeviceId } from '../src/net/device.js';
import { createDirector } from '../src/content/director.js';
import { LINES, textOf } from '../src/content/lines.js';
import { addPlayer, findPlace, applyCommand, createGame, TICK_HZ, TUNE, NEW_PLAYER_NAME } from '../src/sim/index.js';

const TICK_MS = 1000 / TICK_HZ;

/** A player's page joining the host over a fresh link. `dev`: its device id ('' for none). */
function join(host, name, dev = '', o = {}) {
  const [a, b] = memoryPair();
  host.accept(a);
  const c = new ClientSession(b, name, dev, o);
  c.hostEnd = a;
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

test('(5) a host whose own page slept does not remove everyone when it wakes, while the others ran on', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  host.send({ c: 'start' });
  let now = run(host, [steve, gaz], 2);
  // The host's phone is locked: first its page is hidden (everyone is told), then it stops. For two
  // minutes nothing reaches it: what the others send waits in the link. Their pages run on.
  host.setAway(true);
  const queued = [];
  for (const c of [steve, gaz]) { c.hostEnd._was = c.hostEnd._receive; c.hostEnd._receive = (m) => queued.push([c.hostEnd, m]); }
  for (let i = 0; i < 120 * TICK_HZ; i++) { now += TICK_MS; steve.update(now); gaz.update(now); }
  assert.ok(queued.filter(([, m]) => m.t === 'ping').length >= 100, 'they pinged all along');
  assert.deepEqual([steve.heard, gaz.heard], [[], []], 'and, the host being hidden, took no missing answer for a dead link');
  // It wakes. The worst order: its own timer runs before it reads what was waiting.
  now += TICK_MS;
  host.update(now);
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true, true], 'nobody removed on waking');
  for (const c of [steve, gaz]) c.hostEnd._receive = c.hostEnd._was;
  for (const [end, m] of queued) end._receive(m);
  host.setAway(false);
  now = run(host, [steve, gaz], 10, now);
  assert.deepEqual(host.state.players.map((p) => p.on), [true, true, true], 'and the players who answer stay');
  assert.deepEqual([steve.heard, gaz.heard], [[], []]);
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

test('(D) a Ready press the host never confirms makes the page say its link is not working (LINK.confirmLobbyMs), saying SENDING first', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve');
  let now = run(host, [steve], 1);
  // Half a link: he still hears the host, but nothing he sends gets there.
  steve.conn.send = () => {};
  steve.send({ c: 'ready', on: true });
  now = run(host, [steve], LINK.sendingMs / 1000 + 0.1, now);
  assert.ok(steve.pendingMs() > LINK.sendingMs, 'the Ready button says SENDING... from here');
  now = run(host, [steve], (LINK.confirmLobbyMs - LINK.sendingMs) / 1000 - 0.3, now);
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
  for (let i = 0; i < (LINK.confirmMs / 1000 + 1) * TICK_HZ; i++) steve.update(now += TICK_MS);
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


// ---- After the review of 0.5.02 ------------------------------------------------------------------

/** A host from before 0.5.02, as far as a joining page can tell: it welcomes (with `ver` only when
 *  told to), never says it answers, and ignores pings and commands. Its replies wait for flush(). */
function oldHost({ ver } = {}) {
  const [a, b] = memoryPair();
  const out = [];
  a.onmessage = (m) => {
    if (m.t !== 'hello') return;
    const s = createGame({ seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
    addPlayer(s, 'Dave');
    const me = addPlayer(s, m.name);
    out.push({ t: 'welcome', me, n: 0, s, ...(ver ? { ver } : {}) });
  };
  return { end: b, hostEnd: a, flush: () => { while (out.length) a.send(out.shift()); } };
}

test('(review 1) a page joining a host from before 0.5.02 does not play, and never loops on a missing answer', () => {
  const old = oldHost();
  const c = new ClientSession(old.end, 'Steve', 'phone-steve');
  const heard = [];
  c.on('closed', (m) => heard.push(m));
  c.on('stale', () => heard.push('stale'));
  old.flush();
  assert.equal(c.state, null, 'it does not take the old host\'s game');
  assert.equal(c.ended, 'version');
  assert.deepEqual(heard, [{ why: 'version', host: null, mine: versionText() }]);
  assert.equal(afterClose('version'), 'final', 'the page shows both versions and a Refresh button; it does not join again');
  assert.equal(versionWords(null, '0.5.02'), 'The host is on an older version and you are on 0.5.02. Everyone refresh the page, then join again.');
  assert.equal(versionWords('0.5.01', '0.5.02'), 'The host is on 0.5.01 and you are on 0.5.02. Everyone refresh the page, then join again.');
});

test('(review 1a) until the host has shown it answers, a missing answer is not taken for a dead link', () => {
  // (A host of the same version that does not say it answers: the belt and braces of 1a.)
  const old = oldHost({ ver: versionText() });
  const c = new ClientSession(old.end, 'Steve', 'phone-steve');
  const heard = [];
  c.on('stale', () => heard.push('stale'));
  old.flush();
  assert.ok(c.state, 'it plays');
  let now = 0;
  for (let i = 0; i < 30 * TICK_HZ; i++) { c.update(now += TICK_MS); if (i === 30) c.send({ c: 'ready', on: true }); }
  assert.deepEqual(heard, [], 'no stale link, no reconnecting for ever');
});

test('(review 1b) a page from before 0.5.02, or of another version, is turned away and the host is told who must refresh', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const notices = [];
  host.on('players', (m) => notices.push(m.text));
  // A page of 0.5.01 sends this hello: no version, no device, no pings.
  const [a, b] = memoryPair();
  host.accept(a);
  const got = [];
  b.onmessage = (m) => got.push(m);
  b.send({ t: 'hello', name: 'Old Kev' });
  assert.deepEqual(got, [{ t: 'closed', why: 'version', ver: versionText() }], 'its page says the host hung up, the best a page that old can do');
  assert.equal(host.state.players.length, 1, 'not seated');
  assert.match(notices.at(-1), /^Old Kev needs to refresh the page: he is on an older version, this game is \d+\.\d+\.\d+\. Then he can join again\.$/);
  // A newer page meets an older host (or the other way round): both are told.
  const newer = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' }, version: '0.5.03' });
  const nn = [];
  newer.on('players', (m) => nn.push(m.text));
  const steve = join(newer, 'Steve', 'phone-steve');
  assert.equal(steve.ended, 'version');
  assert.equal(steve.hostVersion, '0.5.03');
  assert.equal(steve.state, null);
  assert.match(nn.at(-1), new RegExp(`^Steve needs to refresh the page: he is on ${versionText().replace(/\./g, '\\.')}, this game is 0\\.5\\.03`));
});

test('(review 2) a stale link joins again quietly: no notices, no DEB, no copies for the others, Ready kept', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' }, dev: 'd', director: createDirector() });
  const steve = join(host, 'Steve', 'phone-steve');
  const gaz = join(host, 'Gaz', 'phone-gaz');
  let now = run(host, [steve, gaz], 1);
  const toGaz = [];
  const send = gaz.hostEnd.send.bind(gaz.hostEnd);
  gaz.hostEnd.send = (m) => { toGaz.push(m.t === 'at' ? `at:${m.m.t}` : m.t); send(m); };
  const said = [];
  host.on('say', (m) => said.push(m.text));
  host.on('players', (m) => said.push(m.text));
  steve.send({ c: 'ready', on: true });
  assert.equal(host.state.players[1].ready, true);
  // What game.js does on 'stale': let the session go without closing its link, and join again.
  steve.abandon();
  const again = join(host, 'Steve', 'phone-steve', { again: true, slack: slackAfter(steve) });
  again.carryOver(steve);
  now = run(host, [gaz, again], 1, now);
  assert.equal(again.me, 1);
  assert.equal(host.state.players[1].ready, true, 'still ready, and nothing pressed twice');
  assert.deepEqual(said, [], 'nobody is told he left or came back, and DEB says nothing');
  assert.ok(!toGaz.includes('snap') && !toGaz.includes('players'), `Gaz gets no copy and no notice: ${[...new Set(toGaz)]}`);
  assert.deepEqual(steve.heard, [], 'the old session hears nothing more');
  assert.equal(host.conns.size, 2);
});

test('(review 2) a Ready press that never reached the host is sent again by the page that joins again', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve');
  let now = run(host, [steve], 1);
  steve.conn.send = () => {}; // his link to the host has died one way
  steve.send({ c: 'ready', on: true });
  now = run(host, [steve], LINK.confirmLobbyMs / 1000 + 0.5, now);
  assert.deepEqual(steve.heard, ['stale:confirm']);
  assert.equal(host.state.players[1].ready, false);
  steve.abandon();
  const again = join(host, 'Steve', 'phone-steve', { again: true });
  again.carryOver(steve);
  assert.equal(host.state.players[1].ready, true, 'his press counts');
  // (Not after a kick: that player pressed nothing since.)
  host.kick(1);
  const back = join(host, 'Steve', 'phone-steve', { again: true });
  back.carryOver(again);
  assert.equal(host.state.players[1].ready, false);
});

/** A link with `ms` of delay each way, driven by the test's clock (deliver(now) passes on what is due). */
function slowLink(host, name, dev, ms) {
  const [a, b] = memoryPair();
  const q = [];
  let clock = 0;
  for (const end of [a, b]) {
    const send = end.send.bind(end);
    end.send = (m) => { const copy = JSON.parse(JSON.stringify(m)); q.push([clock + ms(), () => send(copy)]); };
  }
  host.accept(a);
  const c = new ClientSession(b, name, dev);
  c.heard = [];
  c.on('stale', () => c.heard.push('stale'));
  c.deliver = (now) => {
    clock = now;
    q.sort((x, y) => x[0] - y[0]);
    while (q.length && q[0][0] <= now) q.shift()[1]();
  };
  return c;
}

test('(review 2) a 1.5 s round trip on a bad mobile link is not taken for a dead one, in the lobby or a game', () => {
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  host.state.refundLimit = 1e9;
  // 750 ms each way, and now and then a second more one way (a stall).
  let n = 0;
  const steve = slowLink(host, 'Steve', 'phone-steve', () => 750 + ((n++ % 23) === 0 ? 1000 : 0));
  let now = 0;
  const tick = (secs, act) => { for (let i = 0; i < secs * TICK_HZ; i++) { now += TICK_MS; steve.deliver(now); host.update(now); steve.update(now); if (act) act(i); } };
  tick(3);
  assert.ok(steve.state, 'joined');
  // He presses Ready and changes his mind over and over, in the lobby.
  tick(20, (i) => { if (i % 45 === 0) steve.send({ c: 'ready', on: !(steve.state.players[steve.me].ready) }); });
  assert.deepEqual(steve.heard, []);
  host.send({ c: 'ready', on: true });
  steve.send({ c: 'ready', on: true });
  tick(4);
  assert.notEqual(host.state.phase, 'lobby');
  tick(60, (i) => { if (i % 20 === 0) steve.send({ c: 'role', role: steve.state.players[steve.me].role }); });
  assert.deepEqual(steve.heard, [], 'not once in a minute and a half');
});

test('(review 2) a host busy enough to answer everyone 3 s late sets off no reconnection, and a reconnection cannot set off quicker ones', () => {
  const host = midGame();
  let late = 3000;
  const pages = [0, 1, 2, 3].map((i) => slowLink(host, `P${i}`, `dev-${i}`, () => late));
  let now = 0;
  for (let i = 0; i < 40 * TICK_HZ; i++) { now += TICK_MS; for (const p of pages) { p.deliver(now); p.update(now); } host.update(now); if (i === 90) host.send({ c: 'start' }); }
  assert.deepEqual(pages.map((p) => p.heard), [[], [], [], []]);
  // Each time a page goes stale again soon after joining, it waits twice as long, up to slackMax.
  const fake = (stale, ranMs, slack) => ({ stale, ranMs, slack });
  assert.equal(slackAfter(fake(null, 1000, 1)), 1);
  assert.equal(slackAfter(fake('confirm', 5000, 1)), 2);
  assert.equal(slackAfter(fake('confirm', 5000, 2)), 4);
  assert.equal(slackAfter(fake('confirm', 5000, 4)), LINK.slackMax);
  assert.equal(slackAfter(fake('confirm', LINK.staleSoonMs + 1, 4)), 1, 'after a calm spell, back to normal');
  const slow = new ClientSession(memoryPair()[1], 'X', 'x', { slack: 2 });
  slow.state = host.state;
  slow.send({ c: 'role', role: 'x' });
  assert.equal([...slow._wait.values()][0].lim, LINK.confirmMs * 2);
});

test('(review 3) the same name from an unknown device takes a connected place gone quiet: not $800 from another browser', () => {
  const host = midGame();
  const steve = join(host, 'Steve', 'phone-steve');
  host.send({ c: 'start' });
  let now = run(host, [steve], 2);
  host.state.wave = 5;
  // (A moment after his phone locks, one ping missed at most, a joiner called Steve from an unknown
  // device is still a new player: too soon to tell. Seen on a copy of this game.)
  {
    const twin = midGame();
    const s2 = join(twin, 'Steve', 'phone-steve');
    let t2 = run(twin, [s2], 2);
    t2 = run(twin, [], (LINK.quietTakeMs - 2500) / 1000, t2);
    assert.equal(join(twin, 'Steve', 'chat-app-browser').me, 2, 'too soon to tell');
  }
  // Two pings missed: he opens the link in his chat app's own browser, which does not know his device.
  now = run(host, [], LINK.quietTakeMs / 1000 + 0.5, now);
  const cash = host.state.players[1].cash;
  const back = join(host, 'Steve', 'chat-app-browser-2');
  assert.equal(back.me, 1, 'his own place');
  assert.equal(host.state.players[1].cash, cash, 'his own money');
  assert.deepEqual(steve.heard, ['replaced']);
  assert.equal(host.state.players[1].dev, deviceKey('chat-app-browser-2'), 'it is his device now');
});

test('(review 3) by the default name, no place is ever given to another device; by a chosen name, as before', () => {
  const host = midGame();
  const a = join(host, NEW_PLAYER_NAME, 'phone-a');
  let now = run(host, [a], 1);
  now = run(host, [], 6, now); // a has gone quiet
  const b = join(host, NEW_PLAYER_NAME, 'phone-b');
  assert.equal(b.me, 2, 'a second New Guy, not the first one\'s place');
  assert.deepEqual(a.heard, []);
  a.conn.close(); // and away
  const c = join(host, NEW_PLAYER_NAME, 'phone-c');
  assert.equal(c.me, 3, 'nor an away New Guy\'s');
  assert.equal(host.state.players[1].dev, deviceKey('phone-a'), 'whose device is left alone');
  // A place by the default name with no device (an old save) is still found by name.
  const s = createGame({ seed: 1 });
  addPlayer(s, 'Dave');
  const old = addPlayer(s, 'Player');
  s.players[old].on = false;
  assert.equal(findPlace(s, 'Player', 'k-new').id, old);
  // A chosen name finds an away place of another device (a browser whose storage was cleared).
  const steve = join(host, 'Steve', 'phone-s');
  steve.conn.close();
  assert.equal(join(host, 'Steve', 'phone-s2').me, steve.me);
});

test('(review 4) a page joining again waits a minute for a hidden host before taking the game over', () => {
  assert.equal(handOverNow({ missing: 1, waitedMs: 1e6, hostAway: false }), false, 'one "no such room" is not enough');
  assert.equal(handOverNow({ missing: 2, waitedMs: 4000, hostAway: false }), true, 'a host that was in front: about 4 s');
  assert.equal(handOverNow({ missing: 10, waitedMs: 30000, hostAway: true }), false, 'a hidden host: not at 30 s');
  assert.equal(handOverNow({ missing: 2, waitedMs: LINK.hiddenHostWaitMs, hostAway: true }), true, 'but at a minute');
  assert.equal(LINK.hiddenHostWaitMs, 60000);
});

test('(review 5) the session knows its page slept, whether or not anything said so first', () => {
  let t = 0;
  const host = new HostSession({ name: 'Dave', seed: 3, lobby: true, map: { design: 'warehouse', size: 's' } });
  const steve = join(host, 'Steve', 'phone-steve', { clock: () => t });
  for (let i = 0; i < 30; i++) { t += TICK_MS; steve.update(t); }
  assert.equal(steve.slept, false);
  // The phone locks for 40 s; on waking, the first thing the page reads is that its link closed.
  t += 40000;
  const closes = [];
  steve.on('closed', (m) => closes.push(m));
  steve.conn._closed();
  assert.deepEqual(closes, [{ why: 'lost', slept: true }]);
  assert.equal(afterClose('lost', { slept: true }), 'rejoin');
  // Or its timer runs first: it still knows for LINK.wokeMs.
  const gaz = join(host, 'Gaz', 'phone-gaz', { clock: () => t });
  gaz.update(t); t += 40000; gaz.update(t);
  const step = (ms) => { for (let x = 0; x < ms; x += 100) { t += 100; gaz.update(t); } };
  step(LINK.wokeMs - 1000);
  assert.equal(gaz.slept, true);
  step(2000);
  assert.equal(gaz.slept, false, 'and after that, a closed link is the host going');
  assert.equal(afterClose('lost', { slept: false }), 'handover');
});
