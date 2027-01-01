// Entry point: reads the page options, shows the menu, and starts games.
//
// Page options (see docs/architecture.md):
//   ?solo=1 [&name=Dave]          start a solo game straight away
//   ?tutorial=1 [&step=9]         start the training shift, optionally at a later lesson (0-based)
//   ?demo=1                       solo game with the ready-made layout, doors already open
//   &ff=900                       run that many ticks before the first frame (host only)
//   &seed=7                       fixed random seed
//   &map=showroom&size=m          the store: a design and a size (keys of MAP_DESIGNS and MAP_SIZES)
//   &lobby=1                      start in the lobby, as games started from the menu do
//   &waves=10&difficulty=hard&cash=800   the game's settings (see SETTINGS in src/sim/constants.js)
//   ?local=host&code=TEST         host between tabs of this browser
//   ?local=join&code=TEST         join a tab of this browser
//   ?join=ABCDE                   an invite link: opens the menu with the room code filled in
//   ?online=host&code=ABCDE       test only: host online with a fixed room code
//   ?online=join&code=ABCDE       test only: join online straight away
//   &relay=only                   test only: online connections go through a relay or not at all,
//                                 which proves on one computer that the relay carries a game
//   &autostart=1                  test only: open the doors whenever a build phase starts
//   &holiday=xmas                 test only: play as if it were that holiday (a key of HOLIDAYS),
//                                 or &holiday=none for no holiday, whatever today's date
//   &cards=1                      deal the game's cards (through the deal) where it would have none:
//                                 ?solo=1, ?demo=1 (there the hand is dealt with no deal phase,
//                                 since the layout is built at once). &cards=0: no cards, even
//                                 where the menu would deal them (&lobby=1)
//   &cards=litter,hardy:karen     test only: exactly that hand (ids of CARDS, a per-kind card with
//                                 its kind), with no deal phase
//   &back=1                       start looking at The Back (0.4), the floor under the shop
//   &cam=x,y,zoom                 test only: centre the view on tile x,y at zoom CSS pixels a tile
//   &outof=7,11,dmg               test only: the OUT OF ... warning over the building on that tile
//   &hold=conv&dir=1&hover=12,5   test only: hold a building or part (dir its facing) with the mouse
//                                 on that tile, so a screenshot shows the build bar's card and the
//                                 placement preview (also hold=wire or hold=reinforce, 0.4)
//   &wireprev=9,8,1               test only: the floor shows the wire of the building on 9,8 run in
//                                 direction 1 (0-3 east, south, west, north; -1 none) as if it were
//                                 being tried, with the dads' routes as they would be (0.4)
//   &device=abc                   test only (0.5.02): this page plays as device "abc" (two pages
//                                 given the same one count as one device: the second takes the
//                                 first one's place), or &device=new for a device of its own. Without
//                                 it, games through the menu use this browser's device id, and the
//                                 ?local= and ?online= addresses a device of their own per page
import { showError } from './ui/errors.js';
import { holidayFor } from './content/holidays.js';
import { HostSession, ClientSession, LINK, handOverNow, slackAfter, versionWords } from './net/session.js';
import { versionScreen } from './ui/overlays.js';
import { createDirector } from './content/director.js';
import { hostOnline, joinOnline, hostLocal, joinLocal, makeRoomCode, forceRelayOnly, laggy } from './net/transports.js';
import { keepRelayChecked } from './net/relaycheck.js';
import { pickDevice, newDeviceId } from './net/device.js';
import { applyDemoLayout, createGame, MAP_DESIGNS, MAP_SIZES, NEW_PLAYER_NAME } from './sim/index.js';
import { loadName, saveName } from './ui/dom.js';
import { showMenu } from './ui/menu.js';
import { startGame } from './ui/game.js';
import { keepSaved, readSave, clearSave, dropOldSave } from './ui/save.js';

const app = document.getElementById('app');

// Lets phones and tablets offer "Install app" / "Add to Home screen", which opens the game full
// screen like an app. The worker stores nothing (see sw.js). Only on a real web address.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
const q = new URLSearchParams(location.search);
const flag = (k) => q.has(k) && q.get(k) !== '0' && q.get(k) !== 'false';
const num = (k) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : undefined);
if (q.get('relay') === 'only') forceRelayOnly();
keepRelayChecked(); // quietly, so that hosting or joining later need not wait for it

const opts = {
  name: (q.get('name') || '').trim().slice(0, 14),
  seed: num('seed') !== undefined ? (num('seed') >>> 0) || 1 : undefined,
  ff: Math.max(0, Math.floor(num('ff') || 0)),
  autostart: flag('autostart'),
};
if (opts.name) saveName(opts.name);
/** How the first frame is looked at (see startGame's `look`): the page options above. */
const look = {
  floor: flag('back') ? 1 : 0,
  cam: q.get('cam'),
  hold: q.get('hold'),
  dir: num('dir'),
  // (0.5) With hold=shove: the row the held Side Shover goes down set to (1 right).
  side: flag('side'),
  hover: q.get('hover'),
  outof: q.get('outof'),
  select: q.get('select'),
  wireprev: q.get('wireprev'),
};
const defaultName = () => opts.name || loadName() || NEW_PLAYER_NAME;

/** This page's own device id, made once (see deviceFor). */
const pageDevice = newDeviceId();
/** The test-only addresses that start a game at once: test pages open several in one browser. */
const testAddress = q.has('local') || q.has('online');
/**
 * The device id this page joins and hosts with (0.5.02, src/net/device.js): the host gives a
 * device that comes back its own place. A game reached through the menu uses the id this browser
 * keeps, so on a phone the invite link opened again in a new tab replaces the old tab. The
 * between-tabs transport and the test-only addresses give each page an id of its own, so the
 * test pages that run several players in one browser keep working; &device= says otherwise.
 * @param {'online'|'local'} kind
 */
function deviceFor(kind) {
  let storage = null;
  try { storage = globalThis.localStorage || null; } catch { storage = null; }
  return pickDevice({ param: q.get('device'), ownId: kind === 'local' || testAddress, storage, page: pageDevice });
}

/** The store a new game is played in unless the player picks another: sized for one player. */
const DEFAULT_MAP = { design: 'warehouse', size: 's' };
/** Where a host learns that his page is hidden (0.4): the page itself, if there is one. */
const pageVisibility = () => (typeof document !== 'undefined' ? document : null);

/** A store named in the URL, if any. */
function urlMap() {
  const design = q.get('map'), size = q.get('size');
  if (!design && !size) return null;
  return {
    design: MAP_DESIGNS[design] ? design : DEFAULT_MAP.design,
    size: MAP_SIZES[size] ? size : DEFAULT_MAP.size,
  };
}

/**
 * @param {string} name
 * @param {boolean} [lobby] start in the lobby: players look at the store, the host may change
 *   it, and the game begins when everyone has pressed Ready. Games started from the menu do.
 * @param {{design: string, size: string}|null} [map] the store chosen in the menu. `null` means
 *   the original small warehouse with one entrance (which the ready-made demo layout is for).
 */
function newHost(name, map = urlMap() || DEFAULT_MAP, lobby = flag('lobby'), settings = urlSettings(), kind = 'online') {
  const inLobby = lobby && !!map;
  // Games through the lobby (every game from the menu) are dealt cards; the URL can say otherwise.
  const cards = urlCards() ?? inLobby;
  // (visibility: while this page is hidden, everyone else is told why the game crawls, 0.4.)
  return new HostSession({ name, seed: opts.seed, director: createDirector(), map, lobby: inLobby, settings, holiday: holidayNow(), cards, visibility: pageVisibility(), dev: deviceFor(kind) });
}

/**
 * The cards the address asks for: true (&cards=1, a deal), false (&cards=0, none), a list of card
 * ids (a forced hand), or undefined if it does not say.
 */
function urlCards() {
  if (!q.has('cards')) return undefined;
  const v = (q.get('cards') || '').trim();
  if (v === '1' || v === 'true' || v === 'deal') return true;
  if (v === '' || v === '0' || v === 'false' || v === 'none') return false;
  return v.split(',').map((id) => id.trim()).filter(Boolean);
}

/**
 * The holiday a new game is played in: today's by this computer's date (the host's, since only
 * the host makes games), or the one the address asks for. See src/content/holidays.js.
 */
const holidayNow = () => holidayFor(q.get('holiday'));

/** Game settings named in the address, if any (anything not on the list falls back to the default). */
function urlSettings() {
  if (!q.has('waves') && !q.has('difficulty') && !q.has('cash')) return null;
  return { waves: num('waves'), difficulty: q.get('difficulty') || undefined, startCash: num('cash') };
}

// Sound is optional: if the module fails to load, the game still runs, silently.
let sound = null;
try {
  const { createSound } = await import('./audio/sound.js');
  sound = createSound();
  // Browsers only allow sound after the player has clicked or pressed a key.
  const unlock = () => sound.unlock();
  addEventListener('pointerdown', unlock, true);
  addEventListener('keydown', unlock, true);
} catch (err) {
  console.warn('Sound is unavailable:', err);
}

/** The game screen now showing, if any. */
let game = null;

/** Shows a game, replacing the one on screen (after a host hand-over or a reconnection). */
function show(session, options) {
  if (game) game.destroy();
  if (stopSaving) stopSaving();
  // The host of a multiplayer game can take the group back to the lobby when it ends, keeping
  // the room open. The new game gets a fresh joke director, which remembers only one game. Its cards
  // follow the last game (the host's Cards setting carries over) unless the address says otherwise.
  const onLobby = session.isHost && options.roomKind
    ? () => session.backToLobby({ seed: opts.seed, director: createDirector(), holiday: holidayNow(), cards: urlCards() })
    : null;
  game = startGame(session, { mount: app, sound, onLobby, look, ...options });
  // Whoever hosts keeps the game saved in his browser, so it can be carried on another day.
  // (Not the training shift, and not the test options that fast-forward or build by themselves.)
  const real = session.isHost && !options.tutorial && !options.prepare && !options.ff && !options.autostart;
  stopSaving = real ? keepSaved(session, { kind: options.roomKind || 'solo' }) : null;
  return game;
}
let stopSaving = null;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Tries something that may fail for a while (a room code still held, a host not up yet). */
async function keepTrying(fn, tries, pauseMs = 2000) {
  for (let n = 1; ; n++) {
    try { return await fn(); } catch (err) { if (n >= tries) throw err; }
    await wait(pauseMs);
  }
}

/**
 * What a joined player's game does when its host disappears: the game carries on with a new host.
 * Every player still in the game works out the same successor (the first of them in the list
 * of players). The successor's browser takes the game over from its own copy and opens the room
 * again under the same code; the others reconnect to it. The player who left can come back
 * with the original link and gets his place back by name.
 * @param {'online'|'local'} kind
 * @param {string} code the room code
 */
function hostLost(kind, code) {
  return async (old) => {
    const s = old.state;
    const name = s.players[old.me].name;
    const gone = s.host | 0;
    const staying = s.players.filter((p) => p.on && p.id !== gone);
    const successor = staying.length ? staying[0].id : old.me;
    if (successor === old.me) {
      const session = new HostSession({ name, director: createDirector(), state: JSON.parse(JSON.stringify(s)), takeOver: true, visibility: pageVisibility(), dev: deviceFor(kind) });
      const accept = (conn) => session.accept(conn);
      // The old host's room code is released a few seconds after his page closes. (0.5.02) While
      // it is still taken, the host may in fact still be there, and it was this player's own link
      // that went: then joining it again works, and he gets his place back.
      let rejoined = null;
      const room = await keepTrying(async () => {
        try {
          return await (kind === 'online' ? hostOnline(code, accept, { onTaken: roomTaken('online', code, () => (game && game.session === session ? session : null)) }) : hostLocal(code, accept));
        } catch (err) {
          if (err && err.code === 'taken') rejoined = await joinRoom(kind, code, name, 6000).catch(() => null);
          if (rejoined) return null;
          throw err;
        }
      }, 30);
      if (rejoined) {
        if (session._unwatch) session._unwatch(); // (the host session made for nothing stops watching the page)
        showClient(rejoined, kind, code);
        return;
      }
      addEventListener('pagehide', () => room.close());
      show(session, { roomCode: code, roomKind: kind, autostart: opts.autostart });
    } else {
      await wait(1500);
      const session = await keepTrying(() => joinRoom(kind, code, name), 30);
      showClient(session, kind, code);
    }
  };
}

/**
 * Joins a room as a player (this page's device: deviceFor), once the host has let him in.
 * Rejects with the reason; `err.code` is 'none' when there is no such room, 'final' when the host
 * turned him away for good (the game is full, this device is its host, or the two run different
 * versions: then `err.why` is 'version', with `err.host` and `err.mine`).
 * @param {Object} [o] options for the ClientSession (again, slack)
 */
async function joinRoom(kind, code, name, timeoutMs, o = {}) {
  let conn = await (kind === 'online' ? joinOnline(code, timeoutMs) : joinLocal(code));
  if (num('lag') > 0) conn = laggy(conn, Math.min(2000, num('lag')));
  const client = new ClientSession(conn, name, deviceFor(kind), o);
  try { await whenReady(client); } catch (err) { conn.close(); throw err; }
  return client;
}

/** Shows a joined player's game, which carries on if its host leaves or its own link goes. */
function showClient(session, kind, code) {
  return show(session, { roomCode: code, roomKind: kind, onHostLost: hostLost(kind, code), onReconnect: reconnect(kind, code) });
}

/**
 * (0.5.02) What a joined player's game does when its own link has stopped working: the host did
 * not answer in time (the 'stale' message), the host let it go for being silent, the link died
 * while the page slept, or the player pressed Rejoin. It joins the same room again as the same
 * device, which gets its place back (and its money, within the grace period). If the room is not
 * there at all, the host has really gone, and the game carries on as when a host leaves.
 * @param {'online'|'local'} kind
 * @param {string} code the room code
 */
function reconnect(kind, code) {
  return async (old) => {
    const name = old.state?.players[old.me]?.name || defaultName();
    // (A page that goes stale again soon after joining waits longer each time: slackAfter.)
    const slack = slackAfter(old);
    // (When the host was last heard to be hidden, a locked phone, it may take a minute to be
    // found again: keep trying past LINK.hiddenHostWaitMs, which handOverNow waits for.)
    const tryFor = old.hostAway ? LINK.hiddenHostWaitMs + RECONNECT_MS : RECONNECT_MS;
    const started = Date.now();
    let missing = 0;
    for (;;) {
      try {
        const client = await joinRoom(kind, code, name, undefined, { again: true, slack });
        // (A Ready press the host never confirmed is sent again: he does not press twice.)
        client.carryOver(old);
        showClient(client, kind, code);
        return;
      } catch (err) {
        if (err && err.code === 'final') throw err;
        if (err && err.code === 'none') missing++;
        const waitedMs = Date.now() - started;
        if (old.state && handOverNow({ missing, waitedMs, hostAway: !!old.hostAway })) return hostLost(kind, code)(old);
        if (waitedMs >= tryFor) throw err;
      }
      await wait(2000);
    }
  };
}
/** How long a page tries to join again before it offers a button to try again (ms). */
const RECONNECT_MS = 30000;

/**
 * (0.5.02) What a host's page does when it finds that its room code has been taken by another
 * browser: it slept (a locked phone lost its place with the matchmaking service), the others took
 * the game over, and one of them now holds the room. Rather than play on alone in a second game,
 * it joins theirs, where its device gets its own place back. (Only online: the between-tabs
 * transport has no such service.)
 * @param {() => Object} current the host session now on screen, if it is still the one
 */
function roomTaken(kind, code, current) {
  return async () => {
    const session = current();
    if (!session || !session.isHost || !session.state) return;
    session.stop();
    const name = session.state.players[session.me]?.name || defaultName();
    try {
      showClient(await keepTrying(() => joinRoom(kind, code, name), 10), kind, code);
    } catch {
      if (game) { game.destroy(); game = null; }
      if (stopSaving) { stopSaving(); stopSaving = null; }
      menu(`While this page slept, the others carried on without it under the same room code (${code}). Join them with the code or the link.`);
    }
  };
}

/**
 * Joins from the menu (or a test address). (0.5.02) A game of another version cannot be joined:
 * the page says which two versions they are, with a Refresh button, over the menu.
 */
async function joinFromMenu(kind, code, name) {
  try {
    showClient(await joinRoom(kind, code, name), kind, code.toUpperCase());
  } catch (err) {
    if (err && err.why === 'version') {
      // (Fixed: the menu may be scrolled, and it is not the game screen the overlay is made for.)
      const screen = versionScreen(err.host, err.mine);
      screen.style.position = 'fixed';
      app.append(screen);
      return;
    }
    throw err;
  }
}

/** Leaves a game for the menu or a fresh solo game by reloading the page. */
function leaveTo(where) {
  if (game) game.allowLeave(); // he pressed a button to leave: do not ask "are you sure"
  location.assign(where === 'solo' ? `${location.pathname}?solo=1` : location.pathname);
}

/** Waits for a client's first state, or for the host to turn it away. */
function whenReady(session, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); offReady(); offClosed(); };
    const timer = setTimeout(() => { stop(); reject(new Error('Connected, but the host never let us in. Try again.')); }, timeoutMs);
    const offReady = session.on('ready', () => { stop(); resolve(); });
    const offClosed = session.on('closed', (m) => {
      stop();
      const err = new Error(m.why === 'full'
        ? 'The game is full. Seven people already work there, which is six too many.'
        : m.why === 'hostdevice' ? 'This device is already the host of that game, in another tab. Play there.'
          : m.why === 'version' ? versionWords(m.host, m.mine)
            : 'The host hung up on you before you got in. Rude, but fair.');
      // (0.5.02) Nothing to try again: the game is full, this device is its host, or it runs
      // another version of the game.
      if (m.why === 'full' || m.why === 'hostdevice' || m.why === 'version') err.code = 'final';
      if (m.why === 'version') Object.assign(err, { why: 'version', host: m.host ?? null, mine: m.mine });
      reject(err);
    });
  });
}

const actions = {
  async solo(name, map, lobby, settings) {
    show(newHost(name, map, lobby, settings), { ff: opts.ff, autostart: opts.autostart });
  },
  /** The training shift: a guided game that cannot be lost. `step` jumps ahead (for screenshots). */
  async tutorial(name, step = 0) {
    const session = new HostSession({
      name, director: createDirector(), state: createGame({ seed: opts.seed || 7, training: true }),
    });
    show(session, { tutorial: true, tutorialStep: step, onExit: leaveTo });
  },
  async host(name, fixedCode, map, lobby, settings) {
    const code = fixedCode || makeRoomCode();
    const session = newHost(name, map, lobby, settings);
    const room = await hostOnline(code, (conn) => session.accept(conn), { onTaken: roomTaken('online', code, () => (game && game.session === session ? session : null)) });
    addEventListener('pagehide', () => room.close());
    show(session, { roomCode: code, roomKind: 'online', ff: opts.ff, autostart: opts.autostart });
  },
  async join(name, code) {
    await joinFromMenu('online', code, name);
  },
  async hostLocal(name, code, map, lobby, settings) {
    const session = newHost(name, map, lobby, settings, 'local');
    const room = hostLocal(code, (conn) => session.accept(conn));
    addEventListener('pagehide', () => room.close());
    show(session, { roomCode: code.toUpperCase(), roomKind: 'local', ff: opts.ff, autostart: opts.autostart });
  },
  /**
   * Carries on the game saved in this browser, with this browser as its host. A game that had
   * other players in it reopens online under a new room code; they join with it and get their
   * places and money back by name.
   */
  async resume() {
    const save = readSave();
    if (!save) throw new Error('The saved game could not be read. It may be from an older version.');
    const session = new HostSession({ name: save.host, director: createDirector(), state: save.state, resume: true, visibility: pageVisibility(), dev: deviceFor(save.kind === 'local' ? 'local' : 'online') });
    if (save.players.length > 1 && save.kind !== 'local') {
      const code = makeRoomCode();
      const room = await hostOnline(code, (conn) => session.accept(conn), { onTaken: roomTaken('online', code, () => (game && game.session === session ? session : null)) });
      addEventListener('pagehide', () => room.close());
      show(session, { roomCode: code, roomKind: 'online' });
    } else if (save.kind === 'local') {
      const code = makeRoomCode();
      const room = hostLocal(code, (conn) => session.accept(conn));
      addEventListener('pagehide', () => room.close());
      show(session, { roomCode: code, roomKind: 'local' });
    } else {
      show(session, {});
    }
  },
  /** Throws the saved game away. */
  forget() { clearSave(); },
  async joinLocal(name, code) {
    await joinFromMenu('local', code, name);
  },
};

/** The room code from an invite link (?join=ABCDE), tidied up. */
const inviteCode = (q.get('join') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

function menu(error = '') {
  // A save from an older version of the rules (0.5: before the Back was rebuilt) cannot be carried
  // on: say so once, and it is gone.
  const old = dropOldSave();
  const note = old === null ? '' : `Your saved game${old ? ` (from version ${old})` : ''} was thrown out: The Back has been rebuilt since then, and old saves cannot follow it. Start a new one.`;
  showMenu(app, actions, { error, note, name: opts.name, code: inviteCode, map: urlMap(), settings: urlSettings(), save: readSave() });
}

async function boot() {
  const name = defaultName();
  if (flag('demo')) {
    // The demo builds its layout and opens the doors at once, which the deal would refuse: asked
    // for a deal, it gets the hand the deal would have given, without the deal.
    const host = newHost(name, null);
    const s = host.state;
    if (s.phase === 'cards') { s.phase = 'build'; delete s.dealT; }
    show(host, {
      ff: opts.ff, autostart: opts.autostart,
      prepare(session) {
        const problems = applyDemoLayout(session.state, session.me);
        if (problems.length) showError(`Demo layout: ${problems.join('; ')}`);
        session.send({ c: 'start' });
      },
    });
  } else if (flag('tutorial')) {
    await actions.tutorial(name, Math.max(0, Math.floor(num('step') || 0)));
  } else if (flag('solo')) {
    await actions.solo(name);
  } else if (q.get('online') === 'host' || q.get('online') === 'join') {
    // Test only: host or join over the internet without touching the menu.
    const code = (q.get('code') || '').toUpperCase();
    try {
      await (q.get('online') === 'host' ? actions.host(name, code) : actions.join(name, code));
    } catch (err) {
      menu(err && err.message ? err.message : String(err));
    }
  } else if (q.get('local') === 'host' || q.get('local') === 'join') {
    const code = (q.get('code') || 'TEST').toUpperCase();
    try {
      await (q.get('local') === 'host' ? actions.hostLocal(name, code) : actions.joinLocal(name, code));
    } catch (err) {
      menu(err && err.message ? err.message : String(err));
    }
  } else {
    menu();
  }
}

boot();
