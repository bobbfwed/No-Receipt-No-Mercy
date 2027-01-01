// Sessions connect the simulation to the screen and to the other players.
//
// The host's browser owns the real game state: it runs the simulation and checks every command.
// The simulation is deterministic (the same state and the same commands always give the same
// next state), so the other players do not need the whole state sent over and over. Instead:
//
//   - A joining player gets one full copy of the state ('welcome').
//   - Ten times a second the host sends a small 'adv' (advance) message: how far it has got (a
//     count of simulation steps), the commands it applied since the last one (each with the step
//     it took effect at and the player who gave it), and a checksum of its state.
//   - Each client replays that on its own copy: it applies each command at exactly the step the
//     host did, steps the simulation up to the host's count, and compares checksums. Clients
//     therefore run a fraction of a second behind the host, at an even pace, rather than ahead.
//   - A full copy ('snap') is sent only when the stream cannot say what happened (a player joined,
//     left or came back; fastForward), when a client reports a checksum that does not match
//     (different browsers can differ in the last digit of some maths, so copies can drift), when
//     a client has fallen far behind, and once a minute as a safety net (every ten seconds until
//     0.4; see FULL_EVERY_SECS). A copy fits into the stream at the step it was taken, so a routine
//     one causes no jump on screen.
//   - How far behind a client runs adapts to its link (0.4): close behind on a steady link, further
//     back after the stream has run dry and stopped the picture (see BUFFER below).
//   - A joined player sees his own building work at once (0.5.03): his page shows its copy of the
//     game with the commands the host has not answered yet done on top (predict.js). The copy itself
//     is only ever changed by what the host sends, so a command the host refuses needs no undoing.
//   - A host whose page is hidden says so ('away'), since a browser then runs its timer only about
//     once a second and everyone else's game moves in jerks until it comes back.
//
// Both kinds of session offer the same interface to the user interface:
//   session.state        the current game state (null on a client until it has joined; on a client,
//                        with his own building work on top before the host has confirmed it)
//   session.me           this player's id
//   session.isHost
//   session.send(cmd)    issue a command (see applyCommand in src/sim/commands.js). The host gets
//                        the answer back; a client gets what his own copy of the rules says to
//                        building work (0.5.03; the host decides), and nothing for the rest
//   session.on(type, fn) listen for messages; returns a function that stops listening
//   session.drainFx()    simulation events since the last call, for effects and sounds
//   session.alpha()      0..1 progress between ticks, for smooth drawing
//   session.start() / session.stop()   run on a timer
//   session.update(nowMs)              or drive it by hand (tests)
//
// Message types passed to on():
//   'ready'   {}                       client only: joined, state is available
//   'lobby'   {}                       the finished game was replaced by a fresh one in the lobby
//                                      (host: backToLobby() was called; client: the host did it)
//   'say'     {who, text, mood}        a character speaks (DEB the HR chatbot)
//   'review'  {stars, text, kind}      a customer review toast
//   'report'  {wave, bonus, rows, employee, deb, totals}  end-of-wave performance review
//   'players' {text}                   someone joined or left
//   'nope'    {why, cmd, undone}       your command was refused (undone, 0.5.03: a client had
//                                      already been shown it done, and it has just been taken back)
//   'cursor'  {pid, x, y}              where another player is pointing, in tiles
//   'chat'    {pid, name, color, text} a chat line
//   'closed'  {why}                    client only: lost the host ('lost'), or the host closed the
//                                      link and said why: 'full', 'replaced' (this device joined
//                                      again from another page, which now has the place),
//                                      'kicked' (the host sent this player home), 'silent' (the
//                                      host heard nothing for LINK.silentSecs), 'hostdevice' (this
//                                      device is the host of the game in another page) (0.5.02)
//   'stale'   {why}                    client only (0.5.02): the host has not answered a command or
//                                      a ping in time (LINK): the link is probably dead one way.
//                                      Said once; the page reconnects (main.js)
//   'away'    {on}                     the host's page was hidden (on: true) or is back (false);
//                                      the host gets it too, about itself (see watchVisibility)
//   'fx'      [event, ...]             the simulation events of one tick or one command (see
//                                      step() in src/sim/step.js), for sound and the tutorial. The
//                                      handler receives the array itself, not an object.
// On a client, 'say', 'review' and 'report' arrive when its replay reaches the moment the host
// said them, so a line about the wave ending comes as the wave is seen to end.
//
// Messages between host and client (the transport turns each into JSON and cuts big ones up):
//   client -> host  hello {name, dev, ping: 1} · cmd {c, k, need} · chat {text} · cursor {x, y} · sync {} (send me a copy)
//                   ping {k} (0.5.02: are you there? every LINK.pingMs)
//                   (dev: the browser's device id, src/net/device.js; k: a number counting up,
//                   which the host's answer repeats; need, 0.5.03: the k of earlier commands whose
//                   new buildings this one is about: refused ('gone') if one of those was)
//   host -> client  welcome {me, n, s} · adv {n, h, c: [[n, pid, cmd, k], ...]} · snap {n, s}
//                   at {n, m} (a message to show at step n) · nope {why, cmd, k, n} · cursor · chat
//                   players · closed {why} · ack {k, n} (a command was applied) · pong {k}
//                   (n in nope and ack, 0.5.03: the step the host was at)
//                   (the link is ordered, so an answer for k answers everything sent before it)
//                   away {on} (the host's page is hidden, or back: sent when it changes, and to a
//                   player who joins while it is hidden)
//                   lobby {me, n, s} (the game is over and a fresh one starts in the lobby: s is
//                   its state, me the client's id in it, n the step it starts at; anything the
//                   host sent about an earlier step is from the old game and is dropped)
import { createGame, addPlayer, findPlace, setPlayerOnline, applyCommand, step, TICK_HZ, SPEEDS, STOCK_TRACKS, fillBack } from '../sim/index.js';
import { deviceKey } from './device.js';
import { versionText } from '../version.js';
import { Predictor, isPredicted } from './predict.js';

const TICK_MS = 1000 / TICK_HZ;
/**
 * Keeping an eye on the links (0.5.02, after a four-player game on phones: a phone that went to
 * sleep stayed in the game as a connected player, and a player's Ready press could vanish without
 * a word). Times are counted only while the page counting them runs (`runMaxMs` below), so a page
 * that was asleep (a locked phone, a frozen background tab) never finds everyone silent at once on
 * waking: the time it slept counts as at most one update.
 */
export const LINK = {
  /** Host: a device it has heard nothing from for this many seconds (of the host's own running
   *  time) is removed, exactly as if it had left: in a game its money waits for it for the usual
   *  grace period (TUNE.graceSecs). It rejoins by itself when it wakes (see main.js). */
  silentSecs: 30,
  /** Client: how often it asks the host for an answer ('ping'), in ms of running time. The host
   *  counts anything as a sign of life; this is what an idle player sends. */
  pingMs: 2000,
  /** Host: a connected place it has not heard from for this long (two pings missed) may be taken
   *  by a player of the same name joining from a device it does not know (findPlace in state.js:
   *  the same man back from another browser before his old page was removed). */
  quietTakeMs: 5000,
  /**
   * Client: a command sent in the lobby (a Ready press above all) that the host has not answered
   * within this many ms means the link is not working ('stale'): the page says NOT CONNECTED and
   * joins again. 4 s, not 2: on a bad mobile link a round trip of 1.5 s happens, and a needless
   * reconnection there is worse than a short wait. The wait is not silent: after sendingMs the
   * Ready button says SENDING..., so a press is never met with nothing.
   */
  confirmLobbyMs: 4000,
  /** ...and in a game, and for the pings: a dead link with nothing pressed is found within about
   *  pingMs + confirmMs (10 s), long before the host's silentSecs. */
  confirmMs: 8000,
  /** Client: an unanswered command this old shows on the button that sent it (the lobby's Ready). */
  sendingMs: 1000,
  /** Client: each time a page goes stale again less than staleSoonMs after it joined again, its
   *  windows above are doubled, up to slackMax times: a reconnection can never set off a quicker
   *  one (a phone host on a weak uplink, busy, answers everyone late at once). */
  staleSoonMs: 60000,
  slackMax: 4,
  /** The most of one update() counted as running time. Timers in a hidden page run about once a
   *  second, which counts in full; anything longer is a page that slept. */
  runMaxMs: 1000,
  /** Client: a gap this long between two updates is a page that slept (a locked phone); a link
   *  that closes during it, or within wokeMs of the end of it, closed on this side, most likely. */
  sleepGapMs: 5000,
  wokeMs: 10000,
  /** Client: when the host was last heard to be hidden (a locked phone loses its place with the
   *  room's matchmaking service), a page joining again keeps trying this long before deciding the
   *  host has gone and taking the game over (handOverNow). */
  hiddenHostWaitMs: 60000,
  /** Host: how long after telling a connection why it is being closed it is closed, so the
   *  message gets out first (the page closes its end itself as soon as it reads it). */
  closeLaterMs: 1500,
};
/** Steps between advance messages at normal speed: one every step, thirty a second. They are
 *  tiny, and sending them this often is what lets clients run close behind the host. */
const ADV_EVERY = 1;
/**
 * Client: how many steps behind the host to aim for, at normal speed (0.4: it adapts to the link).
 * It starts at `min` (3 steps, about 100 ms), enough to ride out a message that arrives a little
 * late on a steady link. Each time the stream runs dry for longer than `dryMs` (nothing to play
 * while a step is due: the picture stops) the aim moves `grow` steps further back, up to `max`;
 * after `calmSecs` of play without such a stop it comes one step closer again, down to `min`.
 * A change of aim is never a jump: the client runs a little slower or faster (the rate in
 * update()) until the gap matches. Stops while the game is paused or the host has said its page is
 * hidden ('away') do not count. The numbers come from the link model in tools/perf/netbench.mjs
 * (report: .claude/reports/2026-11-26-stutter-investigation.md): a fixed 3 steps stopped a phone's
 * picture about 15 times a minute on a typical mobile link; 9 steps removed every stop there and
 * nearly all on a poor signal, at most 0.3 s more delay, and only on a link that needs it.
 */
export const BUFFER = { min: 3, max: 9, grow: 2, dryMs: TICK_MS * 1.5, calmSecs: 45 };
/**
 * Seconds between routine full copies, the safety net for drift the checksum cannot see. It was
 * 10 until 0.4. In whole two-player games the checksum never disagreed once, and on a slow uplink
 * each routine copy (40-55 KB in a busy event, cut into several parts) held up the stream behind
 * it long enough to stop the joined player's picture. Drift the checksum does see is repaired
 * within a second (a client asks, SYNC_GAP), so this only covers what it cannot see.
 */
const FULL_EVERY_SECS = 60;
/** Host: the fewest steps between two copies sent because one client asked. */
const SYNC_GAP = TICK_HZ;
/**
 * Client: further behind the host than this (in seconds of play), it asks for a fresh copy;
 * a copy that arrives while it is more than JUMP_SECS behind is skipped to at once. Less than
 * that, it catches up by running faster for a moment.
 */
const FAR_BEHIND_SECS = 3, JUMP_SECS = 1;
/** The longest gap between two frames that is played in full (a hitch, a tab briefly hidden). */
const MAX_FRAME_MS = 3000;
/**
 * Host: the most steps it runs in one update(). Enough for a whole MAX_FRAME_MS at the fastest
 * speed (450 at 5x; it was 400 when 3x was the top), so a hitch is caught up rather than lost;
 * any more would mean a frame stuck for over a second. A heavy late-game step costs well under
 * a millisecond (0.3 ms on average with seven players and a thousand shoppers, on a desktop), so
 * even 5x, 150 steps a second, is a small share of a frame's time.
 */
const HOST_MAX_STEPS = Math.ceil(MAX_FRAME_MS * Math.max(...SPEEDS) / (1000 / TICK_HZ));
/** Client: the most steps it simulates in one update(), so a slow device never locks up. It was
 *  120 with 3x the top speed, and grows with the top speed so a client at 5x has the same
 *  headroom (a frame up to about 0.4 s long, at double pace while catching up). */
const MAX_STEPS = Math.ceil(120 * Math.max(...SPEEDS) / 3);
/** Host: how many of a client's latest refused commands it remembers (see `need`), and the most a
 *  command may name. Far more than anyone gives in the moment before he hears of a refusal. */
const REFUSED_MAX = 256, NEED_MAX = 64;
/** Chat: the longest line, and how many lines one player may send in a short while. */
const CHAT_MAX = 200, CHAT_BURST = 6, CHAT_WINDOW_MS = 8000;

/** Steps between advance messages right now. At 2x, 3x and 5x speed steps pass faster, so the count
 *  scales to keep the same number of messages a second. */
const advEvery = (state) => ADV_EVERY * (state.speed || 1);

/**
 * A cheap fingerprint of a game state, for spotting a client whose copy has drifted from the
 * host's. It covers what drifts first and matters most: the clock and random numbers, every
 * shopper's position and patience, money, refunds, and every building's timers. Decimals are
 * rounded so the result does not hang on the last digit, which is exactly where two browsers'
 * maths may differ; a real drift grows and is caught a moment later. Anything it misses is
 * repaired by the routine full copy.
 * @returns {number} a 32-bit unsigned number
 */
export function checksum(s) {
  let h = 0x811c9dc5;
  const mix = (v) => { h = Math.imul(h ^ (v | 0), 0x01000193); };
  const dec = (v) => mix(Math.round((v || 0) * 64));
  mix(s.tick); mix(s.rng); mix(s.gridVer); mix(s.refunds); mix(s.refundLimit); mix(s.wave);
  mix(s.nextId); mix(s.open); mix(s.phaseT); mix(s.speed); mix(s.waveAt);
  mix(s.phase.charCodeAt(0)); mix(s.phase.length);
  mix(s.spawnQ.length); mix(s.messes.length); mix(s.rubble.length); mix(s.carts ? s.carts.length : 0); mix(s.waves);
  // (Money held for rebuilds players have paid for and that are waiting, 0.3.04: it has left their
  // cash, so it is counted here. Nothing is mixed while nothing is held.)
  let held = 0;
  for (const r of s.rubble) if (r.by !== undefined) held += (r.res | 0) + 1;
  if (held) mix(held);
  mix(s.office ? s.office.pid + 1 : 0);
  // (The deal's clock, only in a game with cards while it runs.)
  if (s.dealT !== undefined) mix(s.dealT);
  // (Paused, and by whom. Only while it is: a game never paused sums as it always did.)
  if (s.pause) { mix(0x50415553); mix(s.pause.by); }
  // (The speed bonus's clock, 0.4: only once a sales event's last shopper is in. The event's counts
  // of stopped and refunded shoppers, which scale it, are summed too.)
  if (s.lastIn !== undefined) { mix(0x4c415354); mix(s.lastIn); }
  mix(s.ws ? s.ws.stopped : 0); mix(s.ws ? s.ws.escaped : 0);
  // (The head count the event's pay is worked out for, 0.4.00: payHeads in step.js. Only where
  // there is one.)
  if (s.ws && s.ws.heads !== undefined) { mix(0x48454144); mix(s.ws.heads); }
  // (How many times wire has been laid differently, 0.4: only once it has, as above.)
  if (s.wireGen !== undefined) { mix(0x5747454e); mix(s.wireGen); }
  // (The tiles the mallcop card has already stocked a new building on, 0.4.00: only in a game with
  // the card, once it has.)
  if (s.mallcop) { mix(0x4d43); mix(s.mallcop.length); for (let k = 0; k < s.mallcop.length; k++) mix(s.mallcop[k]); }
  // (A player's clicks through the deal, nx, 0.4.01: only where there are some.)
  for (const p of s.players) { mix(p.on ? 1 : 0); dec(p.cash); mix((p.side || '').length); mix(p.ready ? 1 : 0); dec(p.gone ?? -1); if (p.nx) mix(p.nx + 7); }
  for (const sh of s.shoppers) {
    mix(sh.id); mix(sh.st); dec(sh.x); dec(sh.y); dec(sh.hp); mix(sh.kd);
    mix(sh.kn); mix(sh.cd); mix(sh.pc); mix(sh.ru); dec(sh.sv); mix(sh.pp);
    // (A dad and the wire, 0.4: the wires that have charged him, in order (a list since 0.4.00's
    // second wire rule; one number before), whether he is going round one, and the wire generation
    // he last saw. Each only where there is one, so nobody else sums any differently.)
    if (sh.rw !== undefined) {
      mix(0x5257);
      if (Array.isArray(sh.rw)) { mix(sh.rw.length); for (let k = 0; k < sh.rw.length; k++) mix(sh.rw[k]); } else mix(sh.rw);
    }
    if (sh.dm !== undefined) { mix(0x444d); mix(sh.dm); }
    if (sh.wg !== undefined) { mix(0x5747); mix(sh.wg); }
  }
  const g = s.grid;
  for (let i = 0; i < g.length; i++) {
    const b = g[i];
    if (!b) continue;
    mix(i); mix(b.k.charCodeAt(0)); mix(b.part ?? -1); mix(b.o); mix(b.d); dec(b.cd);
    mix(b.hit); mix(b.off);
    // (Its wire's direction and a crate's reinforcement, 0.4: only where there are any.)
    if (b.wd !== undefined) { mix(0x5744); mix(b.wd); }
    if (b.r) { mix(0x5246); mix(b.r); mix(b.c); }
    // (What was spent on it where a card or a level changed that, 0.4.01: selling and rebuilding read it.)
    else if (b.c !== undefined) { mix(0x4343); dec(b.c); }
    // (A Wet Floor Sign's cash upgrades, 0.4.01: only where there are some.)
    if (b.u) { mix(0x5547); mix(b.u); mix(b.c); }
    // (Its stock from The Back, 0.4: every run's tier and uses, track by track in a fixed order.
    // Only on a stocked building, so an unstocked one sums as it did.)
    if (b.s) {
      for (let t = 0; t < STOCK_TRACKS.length; t++) {
        const run = b.s[STOCK_TRACKS[t]];
        if (!run) continue;
        mix(t + 1);
        for (let k = 0; k < run.length; k++) mix(run[k]);
      }
    }
  }
  // The Back (0.4), in one pass: how many items are on it (belts, Overpass lanes and the one-item
  // hands), the sums of their positions and codes, each weighted by a number from its tile so an
  // item on the wrong tile shows; the Splitters' hands and turns, the Interns' hands and timers, the
  // Returns Drops' timers and levels; the machines', Bundlers' and BOGO Machines' counters and what
  // they hold (0.4, stage 3; 0.5); and the layout's version. Whole numbers, so exact
  // (the sums stay far below where whole numbers stop being exact).
  if (s.back) {
    let n = 0, pos = 0, codes = 0, parts = 0, wt = 1;
    // (0.4.03: a belt's and an Overpass lane's right row is weighted apart from its left, 1032 to
    // 2052 where the left is 1 to 1021, so an item moved to the other row of its tile sums
    // differently. A part's turn memory `r` is in `parts` below, as every part's is.)
    const lane = (it, w) => { for (let k = 0; k < it.length; k += 2) { n++; codes += it[k] * w; pos += it[k + 1] * w; } };
    const back = s.back;
    for (let i = 0; i < back.length; i++) {
      const p = back[i];
      if (!p) continue;
      wt = (i % 1021) + 1;
      const wt2 = wt + 1031;
      if (p.it) lane(p.it, wt);
      if (p.it2) lane(p.it2, wt2);
      if (p.a) lane(p.a, wt);
      if (p.a2) lane(p.a2, wt2);
      if (p.b) lane(p.b, wt);
      if (p.b2) lane(p.b2, wt2);
      if (p.h) n++;
      if (p.out) { n++; codes += p.out * wt; }
      // (0.5: a Bundler's bundle in the making, a BOGO Machine's two copies, a Side Shover's side, an
      // Intern's turn among the buildings he hands up to.)
      if (p.m) { n++; codes += p.m * wt; }
      if (p.cp) { n++; codes += p.cp * wt; }
      if (p.cp2) { n++; codes += p.cp2 * wt2; }
      if (p.sd) parts += 43 * wt;
      if (p.hu) parts += (p.hu | 0) * 47 * wt;
      parts += ((p.h | 0) * 7 + (p.r | 0) * 3 + (p.t | 0) * 5 + (p.lv | 0) * 11 + (p.d | 0) + (p.n | 0) * 17) * wt;
      // (The row a Splitter's or an Intern's held item came from, 0.4.03: it goes back onto it.)
      if (p.hr) parts += 29 * wt;
      // (0.4.04: the second hand of a Side Splitter, Side Swapper or Shuffler, which hand goes first,
      // and a Shuffler's last item on each row.)
      if (p.h2) { n++; codes += p.h2 * wt2; }
      if (p.w) parts += 31 * wt;
      if (p.l || p.l2) parts += ((p.l | 0) * 37 + (p.l2 | 0) * 41) * wt;
      // (Who owns it and what was spent on it, 0.4.01: a part laid on a belt, backPrice, and selling
      // it back read them. Whole dollars, and a part bought at its plain price has no `c`.)
      parts += (((p.o ?? -1) + 1) * 19 + (p.c | 0) * 23) * wt;
    }
    mix(s.backVer); mix(n); mix(pos % 0x7fffffff); mix(codes % 0x7fffffff); mix(parts % 0x7fffffff);
  }
  return h >>> 0;
}

/**
 * What a joined player's page does once its link to the host has closed (0.5.02; game.js follows
 * it), from the reason (the 'closed' message's `why`, or 'stale'):
 *   'final'    the host sent him home ('kicked'), his device took his place from another page
 *              ('replaced'), his device hosts this game in another page ('hostdevice'), or he and
 *              the host run different versions of the game ('version'). The page says so and never
 *              joins again by itself: two pages of one device would take the place from each other
 *              for ever. A button may (Rejoin, Play here instead, Refresh).
 *   'rejoin'   his own link stopped working: the host let him go for being silent ('silent'), it
 *              stopped answering ('stale'), or it closed while the page was asleep or had just woken
 *              (`slept`: the session works it out from its own gaps, ClientSession.slept), when
 *              it is far more likely his side than the host's. He joins the same room again as the
 *              same device.
 *   'closed'   the game is full.
 *   'handover' anything else: the host has gone, and one of the players takes the game over.
 * @param {string} why
 * @param {{slept?: boolean}} [o]
 */
export function afterClose(why, { slept = false } = {}) {
  if (why === 'kicked' || why === 'replaced' || why === 'hostdevice' || why === 'version') return 'final';
  if (why === 'silent' || why === 'stale' || (why === 'lost' && slept)) return 'rejoin';
  if (why === 'full') return 'closed';
  return 'handover';
}

/**
 * (0.5.02) A page joining its game again has been told `missing` times running that there is no
 * such room, over `waitedMs`: is the host gone, so that a player takes the game over? Not before
 * two such answers; and when the host was last heard to be hidden (`hostAway`: a locked phone,
 * which loses its place with the matchmaking service while it sleeps), not before
 * LINK.hiddenHostWaitMs, or the host would wake to find a second game running without him.
 */
export function handOverNow({ missing, waitedMs, hostAway }) {
  if (missing < 2) return false;
  return !hostAway || waitedMs >= LINK.hiddenHostWaitMs;
}

/**
 * (0.5.02) How much longer than usual a page joining again after a stale link waits for answers
 * (LINK.staleSoonMs, slackMax): 1 normally, doubled each time it went stale again soon after
 * joining. `old` is the session it replaces.
 */
export function slackAfter(old) {
  if (!old || old.stale === null || old.stale === undefined || old.ranMs >= LINK.staleSoonMs) return 1;
  return Math.min(LINK.slackMax, (old.slack || 1) * 2);
}

/**
 * (0.5.02) The plain words for two versions of the game that cannot play together. `host` is
 * the host's version text, or null for a host too old to say.
 */
export function versionWords(host, mine) {
  return `The host is on ${host || 'an older version'} and you are on ${mine}. Everyone refresh the page, then join again.`;
}

/** Milliseconds on this page's own clock (performance.now where there is one). */
const realClock = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

/** A copy of a command that nothing else holds on to (the state may keep parts of it). */
const copy = (cmd) => JSON.parse(JSON.stringify(cmd));

class Emitter {
  constructor() { this._handlers = {}; }
  on(type, fn) {
    (this._handlers[type] ||= []).push(fn);
    return () => { this._handlers[type] = this._handlers[type].filter((f) => f !== fn); };
  }
  emit(type, msg = {}) {
    for (const fn of this._handlers[type] || []) fn(msg);
  }
}

class Session extends Emitter {
  constructor() {
    super();
    this.state = null;
    this.me = -1;
    this.fx = [];
    this._acc = 0;
    this._last = null;
    this._timer = null;
  }
  drainFx() {
    const out = this.fx;
    this.fx = [];
    return out;
  }
  /** How far we are between two ticks, 0..1. Draw a shopper at x + vx * alpha() for smooth motion. */
  alpha() {
    return Math.max(0, Math.min(1, this._acc / TICK_MS));
  }
  /** Time in ms to simulate since the last call, capped so a sleeping tab does not explode. */
  _elapsed(now) {
    if (this._last === null) this._last = now;
    const dt = Math.max(0, Math.min(MAX_FRAME_MS, now - this._last));
    this._last = now;
    return dt;
  }
  _fx(ev) {
    if (!ev.length) return;
    for (const e of ev) this.fx.push(e);
    this.emit('fx', ev);
  }
  start() {
    if (this._timer) return;
    // A timer, not requestAnimationFrame: the game must keep running when the host's tab is hidden.
    this._timer = setInterval(() => this.update(performance.now()), 16);
  }
  stop() {
    clearInterval(this._timer);
    this._timer = null;
  }
}

export class HostSession extends Session {
  /**
   * @param {Object} o
   * @param {string} o.name      the host player's name
   * @param {number} [o.seed]
   * @param {{design: string, size: string}} [o.map] the floor plan; left out, the original small warehouse
   * @param {boolean} [o.lobby] start in the lobby (players press Ready; the host may change the map)
   * @param {Object} [o.settings] waves, starting cash and difficulty (see SETTINGS in constants.js)
   * @param {Object} [o.director] turns simulation events into jokes; see src/content/director.js
   * @param {Object} [o.state]   continue an existing game instead of starting a new one
   * @param {boolean} [o.takeOver] `state` is a player's copy of a game whose host has left, and
   *   this player (found by `name`) is now its host. Everyone else counts as away until his
   *   browser reconnects, which gives him his place back by name. Each of them, the old host
   *   included, keeps his money for the usual grace period (TUNE.graceSecs) and loses it to the
   *   others only if he has not come back by then.
   * @param {boolean} [o.resume] `state` is a saved game being picked up again. Every player in it
   *   counts as away, with no grace period running and nobody's money shared out: each gets his
   *   place and money back by name whenever he rejoins. This player (found by `name`) is the host.
   * @param {string|null} [o.holiday] a new game's holiday (see createGame; main.js works it out
   *   from the date). Ignored with `state`, which keeps its own.
   * @param {boolean|string[]} [o.cards] a new game's cards (see createGame): true deals a hand
   *   (games from the menu), a list forces one (test options). Ignored with `state`.
   * @param {Object} [o.visibility] where to learn whether this page is hidden: anything with a
   *   `hidden` property and `addEventListener('visibilitychange', fn)`, such as the page's
   *   `document` (passed in by the page; see watchVisibility). Left out, the host never says it
   *   is away.
   * @param {string} [o.dev] this browser's device id (src/net/device.js, 0.5.02): the host's own
   *   place remembers it, so after a hand-over this device gets its place back as a player
   * @param {string} [o.version] the game's version text (versionText() in src/version.js; tests
   *   give another): a page of another version may not join (0.5.02)
   */
  constructor({ name, seed = (Date.now() & 0x7fffffff) || 1, director = null, state = null, map = null, lobby = false, takeOver = false, resume = false, settings = null, holiday = null, cards = null, visibility = null, dev = '', version = versionText() }) {
    super();
    this.isHost = true;
    this.state = state || createGame({ seed, map, lobby, settings, holiday, cards });
    const s = this.state;
    // (A game saved before 0.4.03 has belts with one row of items: they get an empty second one.)
    if (state) fillBack(s);
    if (resume) {
      // (Only a save of this version of the rules is ever offered: readSave in src/ui/save.js.)
      // Nobody is here yet, and nobody has walked out on anyone either.
      for (const p of s.players) { p.on = false; delete p.gone; }
    } else if (takeOver) {
      // Everyone, the old host included, is away for now. Their grace periods start (or carry on,
      // for anyone who had already dropped out); see setPlayerOnline in src/sim/state.js. This is
      // done by hand rather than through setPlayerOnline so the Head Office job is not taken
      // away in the moment nobody is connected.
      for (const p of s.players) {
        if (!p.on) continue;
        p.on = false;
        if (s.phase !== 'lobby') p.gone = 0;
      }
    }
    this.version = version;
    this.me = addPlayer(s, name, deviceKey(dev));
    s.host = this.me;
    this.director = director;
    /** Milliseconds this page has been running (LINK.runMaxMs), and when each connection was last
     *  heard from on that clock (0.5.02: silent devices are removed, see LINK.silentSecs). */
    this._clock = 0;
    /** @type {Map<Object, number>} */
    this._heard = new Map();
    /** @type {Map<Object, number>} connection -> player id */
    this.conns = new Map();
    /** Simulation steps run by this session. Clients count the same way. */
    this._n = 0;
    /** Commands applied since the last advance message, as [step, player, command, k] (k: the
     *  number a client gave it, 0.5.03; left out for the host's own). */
    this._log = [];
    this._sinceAdv = 0;
    /** The step of the last advance message, and of the last full copy sent to everyone. */
    this._advN = -1;
    this._fullN = 0;
    /** @type {Map<Object, number>} connection -> the step it last got a full copy at */
    this._copyN = new Map();
    /** @type {Set<Object>} connections that have asked for a full copy */
    this._asked = new Set();
    /** (0.5.03) @type {WeakMap<Object, Set<number>>} connection -> its latest refused commands (k) */
    this._refused = new WeakMap();
    /** @type {Map<number, number[]>} player id -> when his recent chat lines were sent */
    this._chatTimes = new Map();
    /** True while this host's page is hidden (see watchVisibility). */
    this.away = false;
    this._unwatch = visibility ? this.watchVisibility(visibility) : null;
  }

  /**
   * Follows whether this page is hidden and tells everyone when that changes: a browser runs a
   * hidden page's timers about once a second, so while the host's page is hidden every other
   * player's game moves in jerks, standing still between them. The session never looks at the page
   * itself: it is handed something that knows (the page's `document`, or a stand-in in tests).
   * @param {{hidden: boolean, addEventListener: Function, removeEventListener?: Function}} source
   * @returns {() => void} stops following it
   */
  watchVisibility(source) {
    const look = () => this.setAway(!!source.hidden);
    source.addEventListener('visibilitychange', look);
    look();
    return () => { if (source.removeEventListener) source.removeEventListener('visibilitychange', look); };
  }

  /**
   * Says whether the host's page is hidden: 'away' {on} to every client and on this session, when
   * it changes (nothing when it does not). watchVisibility calls it; tests may call it directly.
   */
  setAway(on) {
    on = !!on;
    if (on === this.away) return;
    this.away = on;
    const msg = { t: 'away', on };
    this.emit('away', msg);
    this._broadcast(msg);
  }

  /**
   * Once a game is over (won or lost), takes everyone back to the lobby for another round, over
   * the connections already open: same room code, nobody reconnects. A fresh game is made in the
   * lobby on the same store and settings, holding the players still here in the order they were
   * in (so the host can change the store, the settings, and everyone presses Ready again). Each
   * client gets the new game in a 'lobby' message with his new player id. Only the host can do
   * this; a client has no way to ask for it.
   * @param {Object} [o]
   * @param {number} [o.seed]     the new game's random seed; left out, a new one
   * @param {Object} [o.director] a fresh joke director: the old one remembers what it said this game
   * @param {string|null} [o.holiday] the new game's holiday (main.js gives today's, which may differ
   *   from the old game's); left out, the old game's
   * @param {boolean|string[]} [o.cards] the new game's cards (see createGame); left out, a fresh
   *   deal if the old game had cards, none if it had not (main.js always asks for a deal)
   * @returns {boolean} false if the game is not over yet
   */
  backToLobby({ seed = (Date.now() & 0x7fffffff) || 1, director = null, holiday = this.state.holiday, cards = !!(this.state.cards && this.state.cards.length) } = {}) {
    const old = this.state;
    if (old.phase !== 'won' && old.phase !== 'lost') return false;
    const s = createGame({ seed, map: old.map, lobby: true, settings: old, holiday, cards });
    // Drawing code keeps pictures of the floor keyed on this number; never let it repeat one.
    s.gridVer = (old.gridVer | 0) + 1;
    const connected = new Set([this.me, ...this.conns.values()]);
    const newId = new Map();
    for (const p of old.players) {
      // (Each keeps his device's fingerprint, 0.5.02: it is already one, so it goes in as it is.)
      if (p.on && connected.has(p.id)) newId.set(p.id, addPlayer(s, p.name, p.dev));
    }
    this.me = newId.get(this.me);
    s.host = this.me;
    for (const [conn, pid] of this.conns) this.conns.set(conn, newId.get(pid));
    this.state = s;
    if (director) this.director = director;
    // Nothing from the old game is owed to anyone. The step count moves on by one, so every
    // message of the old game has a smaller count than anything of the new one; a client drops
    // any old-game message that turns up late (see ClientSession._floor).
    this._n++;
    this._log = [];
    this._sinceAdv = 0;
    this._acc = 0;
    this._advN = this._fullN = this._n;
    this._asked.clear();
    this._chatTimes.clear();
    this.fx = [];
    for (const [conn, pid] of this.conns) {
      conn.send({ t: 'lobby', me: pid, n: this._n, s });
      this._copyN.set(conn, this._n);
    }
    this.emit('lobby', {});
    return true;
  }

  /** Takes over a new connection from a transport. The client must send 'hello' next. */
  accept(conn) {
    conn.onmessage = (m) => this._onMessage(conn, m);
    conn.onclose = () => this._onClose(conn);
  }

  /** On the host the answer is known at once and returned; a client's send() returns nothing. */
  send(cmd) {
    return this._apply(this.me, cmd);
  }

  /**
   * Sends another player home (0.5.02): the 'kick' command (only the host may give it; see
   * applyCommand), after which his page is told why and his connection closed. He is not banned:
   * he can come back with the link, and in a game his money waits for him as for anyone who left.
   */
  kick(pid) {
    return this.send({ c: 'kick', id: pid });
  }

  /** Where the local player is pointing, in tiles. */
  sendCursor(x, y) {
    this._broadcast({ t: 'cursor', pid: this.me, x, y });
  }

  /** Says something to everyone in the game. */
  chat(text) {
    this._chat(this.me, text);
  }

  /**
   * A chat line from a player. The host tidies it (one line, at most 200 characters), drops it
   * if that player is talking too fast, and sends it to everyone, the sender included.
   */
  _chat(pid, text) {
    const p = this.state.players[pid];
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
    if (!p || !clean) return;
    const now = Date.now();
    const recent = (this._chatTimes.get(pid) || []).filter((t) => now - t < CHAT_WINDOW_MS);
    if (recent.length >= CHAT_BURST) return;
    recent.push(now);
    this._chatTimes.set(pid, recent);
    this._announce({ t: 'chat', pid, name: p.name, color: p.color, text: clean });
  }

  update(now) {
    const dt = this._elapsed(now);
    this._acc += dt * (this.state.speed || 1);
    let n = 0;
    while (this._acc >= TICK_MS && n++ < HOST_MAX_STEPS) {
      this._acc -= TICK_MS;
      this._tick();
    }
    if (this._acc > TICK_MS * HOST_MAX_STEPS) this._acc = 0;
    this._sendDue();
    this._watchLinks(dt);
  }

  /**
   * Removes every device that has been silent for LINK.silentSecs of this page's running time
   * (0.5.02). A phone that locks its screen or switches apps stops running the game's page, often
   * without closing its link, and stayed in the game as a connected player for as long as the
   * link took to die, if it ever did. The clock only moves while this page runs, by at most
   * LINK.runMaxMs an update: a host whose own page slept (a phone host, locked) does not find
   * everyone silent when it wakes, and the others' pings, queued meanwhile, arrive first.
   */
  _watchLinks(dt) {
    this._clock += Math.min(dt, LINK.runMaxMs);
    const limit = LINK.silentSecs * 1000;
    const silent = [];
    for (const conn of this.conns.keys()) {
      // (Only pages that ping: see the hello.)
      const at = this._heard.get(conn);
      if (at !== undefined && this._clock - at > limit) silent.push(conn);
    }
    for (const conn of silent) {
      const pid = this._cut(conn, 'silent');
      if (pid !== undefined) this._left(pid);
    }
  }

  /**
   * Takes a connection out of the game and tells its page why ('closed' {why}), closing it a
   * moment later. The player's place is left as it is: the caller decides (a kick has already
   * marked him away; a silent device is marked away by _left; a replaced page's place goes on
   * with the new page).
   * @returns {number|undefined} the player id it had
   */
  _cut(conn, why) {
    const pid = this.conns.get(conn);
    this.conns.delete(conn);
    this._copyN.delete(conn);
    this._asked.delete(conn);
    this._heard.delete(conn);
    conn.send({ t: 'closed', why });
    const t = setTimeout(() => conn.close(), LINK.closeLaterMs);
    if (t && typeof t.unref === 'function') t.unref(); // (tests in Node need not wait for it)
    return pid;
  }

  /**
   * Runs the game forward a number of ticks at once (testing and screenshots). Clients are not
   * made to replay all of it: they get a fresh copy afterwards. (On a paused game it runs the
   * steps, which change nothing, and returns as usual.)
   */
  fastForward(ticks) {
    this._advance();
    for (let i = 0; i < ticks; i++) this._tick();
    this._copy(null, true);
  }

  _tick() {
    const ev = step(this.state);
    this._n++;
    this._sinceAdv++;
    if (ev.length) this._onSimEvents(ev);
    // About once a second of play. While the game is paused the step count goes on (messages,
    // copies and joins all keep working) but state.tick stands still, so without the check a pause
    // on a whole second would ask the director every step.
    if (this.director && !this.state.pause && this.state.tick % TICK_HZ === 0) {
      for (const msg of this.director.idle(this.state)) this._announce(msg, true);
    }
  }

  /** Sends whatever is due: an advance message, the routine full copy, copies clients asked for. */
  _sendDue() {
    if (!this.conns.size) {
      // Nobody to tell. Forget what would have been said, so the first to join starts clean.
      this._log = [];
      this._sinceAdv = 0;
      this._fullN = this._n;
      return;
    }
    if (this._n - this._fullN >= FULL_EVERY_SECS * TICK_HZ * (this.state.speed || 1)) this._copy();
    else if (this._sinceAdv >= advEvery(this.state)) this._advance();
    for (const conn of this._asked) {
      if (this._n - (this._copyN.get(conn) ?? -Infinity) < SYNC_GAP) continue;
      this._asked.delete(conn);
      this._copy([conn]);
    }
  }

  /** Tells every client how far the game has got, what was done on the way, and the checksum. */
  _advance() {
    this._sinceAdv = 0;
    if (!this.conns.size) { this._log = []; return; }
    if (this._n === this._advN && !this._log.length) return; // they know all this already
    const msg = { t: 'adv', n: this._n, h: checksum(this.state) };
    if (this._log.length) msg.c = this._log;
    this._log = [];
    this._advN = this._n;
    this._broadcast(msg);
  }

  /**
   * Sends a full copy of the state to some clients (all, if none are named). Everyone is brought
   * up to this step first, so the copy fits seamlessly onto what the clients already have.
   * @param {boolean} [jump] everyone gets it, and nobody is to replay the steps before it
   *   (after fastForward): the clients skip straight to it.
   */
  _copy(conns = null, jump = false) {
    if (jump) {
      // The copy holds everything up to now, so there is nothing else to tell.
      this._log = [];
      this._sinceAdv = 0;
      this._advN = this._n;
    } else {
      this._advance();
    }
    const to = conns || [...this.conns.keys()];
    if (!to.length) return;
    const msg = { t: 'snap', n: this._n, s: this.state };
    for (const c of to) {
      c.send(msg);
      this._copyN.set(c, this._n);
      this._asked.delete(c);
    }
    if (!conns) this._fullN = this._n;
  }

  _onMessage(conn, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      if (this.conns.has(conn)) return;
      const name = String(m.name ?? '').trim().slice(0, 14) || 'Somebody';
      // (0.5.02) Two versions of the game run different rules, so they cannot share one. A page that
      // names another version, or none (a page from before 0.5.02), is turned away with the reason,
      // and the host is told who has to refresh.
      if (m.ver !== this.version) {
        this._refuse(conn, { t: 'closed', why: 'version', ver: this.version });
        this.emit('players', { t: 'players', text: `${name} needs to refresh the page: he is on ${typeof m.ver === 'string' ? m.ver.slice(0, 12) : 'an older version'}, this game is ${this.version}. Then he can join again.` });
        return;
      }
      // (0.5.02) Who he is (findPlace): the place of the same device first, then a place of the same
      // name whose player is away, or still connected but quiet for LINK.quietTakeMs (the same man
      // back from a browser that does not keep his device id). The host's own device is the host
      // already: another page of it may not take the host's place, nor be seated as a second player.
      const dev = deviceKey(m.dev);
      const quiet = new Set();
      for (const [c, id] of this.conns) {
        const at = this._heard.get(c);
        if (at !== undefined && this._clock - at >= LINK.quietTakeMs) quiet.add(id);
      }
      const place = findPlace(this.state, m.name, dev, quiet);
      if (place && place.id === this.me) {
        this._refuse(conn, { t: 'closed', why: 'hostdevice' });
        return;
      }
      // A place that still counts as connected: this page takes it over, and the old one is told
      // why and let go (usually a phone page that went to sleep without closing its link; or the
      // invite link opened again in another tab). It keeps the place and the money; nothing is
      // shared out, since he never left.
      let old = null;
      if (place && place.on) for (const [c, id] of this.conns) if (id === place.id) old = c;
      if (old) this._cut(old, 'replaced');
      // The same page coming back after its own link failed ('again', the same device and name): a
      // quiet takeover. Nothing in the game changes (not even Ready), so nobody else is told
      // anything or sent a copy; only he gets one, his welcome.
      const quietly = !!old && !!m.again && !!dev && place.dev === dev && place.name === (String(m.name || '').trim().slice(0, 14) || 'Player');
      const wasAway = !!place && !place.on;
      // The others are brought up to now before the player list changes under them (and the
      // welcome, a copy as of now, must not be followed by commands it already holds).
      this._advance();
      const pid = quietly ? place.id : addPlayer(this.state, m.name, dev, quiet);
      if (pid < 0) {
        conn.send({ t: 'closed', why: 'full' });
        conn.close();
        return;
      }
      const others = [...this.conns.keys()];
      this.conns.set(conn, pid);
      // (A page says in its hello that it pings, 0.5.02. One that does not is an older version of the
      // game, still open from before an update: it is never taken for silent, or it would be removed
      // every 30 seconds it sat idle.)
      if (m.ping) this._heard.set(conn, this._clock);
      // (ver and ack, 0.5.02: the version this host runs, and that it answers every command and ping,
      // so the page may take a missing answer for a dead link. A host from before says neither.)
      conn.send({ t: 'welcome', me: pid, n: this._n, s: this.state, ver: this.version, ack: 1 });
      if (this.away) conn.send({ t: 'away', on: true });
      this._copyN.set(conn, this._n);
      if (quietly) return;
      if (others.length) this._copy(others);
      const who = this.state.players[pid].name;
      this._announce({ t: 'players', text: old ? `${who} reconnected.` : wasAway ? `${who} is back.` : `${who} has clocked in.` });
      // (Nobody saw him go when his page was simply replaced, so DEB has nothing to say about it.)
      if (!old) this._direct([{ e: 'joined', by: pid }]);
      return;
    }
    const pid = this.conns.get(conn);
    if (pid === undefined) return;
    if (this._heard.has(conn)) this._heard.set(conn, this._clock);
    // (The number a client gives its command or ping, which the answer repeats; 0.5.02.)
    const k = Number.isInteger(m.k) ? m.k : undefined;
    if (m.t === 'cmd') {
      // (0.5.03) He sees his building work before it is confirmed, so he may already have sold or
      // turned a building the host has just refused him. On that tile there may now be another
      // player's: a command that needs a refused one is refused with it.
      const gone = this._needsRefused(conn, m.need);
      const r = gone ? { ok: false, why: 'gone' } : this._apply(pid, m.c, k);
      if (!r.ok) {
        if (k !== undefined) this._noteRefused(conn, k);
        conn.send({ t: 'nope', why: r.why, cmd: m.c, k, n: this._n });
      } else if (k !== undefined && this.conns.has(conn)) conn.send({ t: 'ack', k, n: this._n });
    } else if (m.t === 'ping') {
      conn.send({ t: 'pong', k });
    } else if (m.t === 'sync') {
      // His copy has drifted, or he has fallen behind. He gets a fresh one as soon as allowed.
      this._asked.add(conn);
    } else if (m.t === 'chat') {
      this._chat(pid, m.text);
    } else if (m.t === 'cursor' && Number.isFinite(m.x) && Number.isFinite(m.y)) {
      const msg = { t: 'cursor', pid, x: m.x, y: m.y };
      this.emit('cursor', msg);
      for (const c of this.conns.keys()) if (c !== conn) c.send(msg);
    }
  }

  _noteRefused(conn, k) {
    let set = this._refused.get(conn);
    if (!set) this._refused.set(conn, set = new Set());
    set.add(k);
    if (set.size > REFUSED_MAX) set.delete(set.values().next().value);
  }

  _needsRefused(conn, need) {
    const set = this._refused.get(conn);
    return !!set && Array.isArray(need) && need.slice(0, NEED_MAX).some((k) => set.has(k));
  }

  /** Turns a page away before it has a place: tells it why, and closes the link a moment later. */
  _refuse(conn, msg) {
    conn.send(msg);
    const t = setTimeout(() => conn.close(), LINK.closeLaterMs);
    if (t && typeof t.unref === 'function') t.unref();
  }

  _onClose(conn) {
    const pid = this.conns.get(conn);
    if (pid === undefined) return; // (also a connection already taken out with _cut)
    this.conns.delete(conn);
    this._copyN.delete(conn);
    this._asked.delete(conn);
    this._heard.delete(conn);
    this._left(pid);
  }

  /** A player's link is gone (closed, or silent too long): he is away, and everyone is told. */
  _left(pid) {
    this._advance();
    setPlayerOnline(this.state, pid, false);
    this._copy();
    this._announce({ t: 'players', text: `${this.state.players[pid].name} has left the building.` });
    this._direct([{ e: 'quit', by: pid }]);
  }

  _apply(pid, cmd, k = undefined) {
    const ev = [];
    let mine = cmd;
    try { if (cmd && typeof cmd === 'object') mine = copy(cmd); } catch { mine = null; }
    const r = applyCommand(this.state, pid, mine, ev);
    // Clients replay what the host did. A refused command changes nothing, except that refusing
    // a rebuild can tidy away rubble that has been built over (giving back any money held for
    // it), so that one goes too.
    if (r.ok || (mine && mine.c === 'rebuild')) this._log.push(k === undefined ? [this._n, pid, copy(mine)] : [this._n, pid, copy(mine), k]);
    if (!r.ok && pid === this.me) this.emit('nope', { why: r.why, cmd });
    // (0.5.02) A kick: the player is already marked away (the clients replay the command); his page
    // is told and his link closed.
    if (r.ok && mine.c === 'kick') {
      for (const [c, id] of [...this.conns]) if (id === mine.id) this._cut(c, 'kicked');
      this._announce({ t: 'players', text: `${this.state.players[mine.id].name} was sent home by the host.` });
    }
    if (ev.length) this._onSimEvents(ev);
    return r;
  }

  _onSimEvents(ev) {
    this._fx(ev);
    this._direct(ev);
  }

  _direct(ev) {
    if (!this.director) return;
    for (const msg of this.director.handle(ev, this.state)) this._announce(msg, true);
  }

  /**
   * Tells every player something: the host's own screen and all clients.
   * @param {boolean} [timed] it is about something in the game: clients show it when their
   *   replay reaches this moment, not the moment it arrives
   */
  _announce(msg, timed = false) {
    this.emit(msg.t, msg);
    this._broadcast(timed ? { t: 'at', n: this._n, m: msg } : msg);
  }

  _broadcast(msg) {
    for (const c of this.conns.keys()) c.send(msg);
  }
}

export class ClientSession extends Session {
  /**
   * @param {Object} conn a connection to the host, from a transport
   * @param {string} name this player's name
   * @param {string} [dev] this browser's device id (src/net/device.js, 0.5.02): the host gives a
   *   device that comes back its own place, even while its old page still counts as connected
   * @param {Object} [o] (0.5.02)
   * @param {string} [o.version] the game's version text (versionText(); tests give another): the
   *   host must run the same, or this page does not play
   * @param {boolean} [o.again] this page is joining again after its own link failed: if its place
   *   still counts as connected the host gives it back quietly (nobody else hears of it)
   * @param {number} [o.slack] how many times the usual time it waits for answers (slackAfter)
   * @param {() => number} [o.clock] milliseconds, for telling that the page slept (tests give one)
   */
  constructor(conn, name, dev = '', { version = versionText(), again = false, slack = 1, clock = realClock } = {}) {
    super();
    this.isHost = false;
    this.conn = conn;
    /** (0.5.03) His building work the host has not answered yet, and what he sees with it done. */
    this._pred = new Predictor();
    /** Refusals of work he has been shown, as the host's messages: each is acted on when this copy
     *  has played the step it was refused at, so his building goes at the moment the one that was
     *  there first comes. */
    this._nopes = [];
    /** Steps this copy has run, counted the host's way, and the furthest the host has told of. */
    this._n = 0;
    this._top = 0;
    /** What the host has sent and this copy has not caught up with yet: adv and snap messages. */
    this._q = [];
    /** Messages to show when the replay reaches a step, as [step, message], oldest first. */
    this._later = [];
    /** A smoothed measure of how far behind the host this copy runs, in steps. */
    this._lag = 0;
    /** The step at which a fresh copy was asked for, or -1. */
    this._askedAt = -1;
    /** The step the current game began at (after a return to the lobby). Anything the host sent
     *  about an earlier step belongs to the game before and is ignored. */
    this._floor = 0;
    /** Counters, for tests and for anyone curious. `stops`: times the stream ran dry long enough
     *  to stop the picture (BUFFER.dryMs); `want`: the steps behind the host it aims for now, at 1x. */
    this.stats = { checks: 0, mismatches: 0, copies: 0, jumps: 0, stops: 0, want: BUFFER.min };
    /** How many steps behind the host to aim for at 1x (it adapts: see BUFFER). */
    this._want = BUFFER.min;
    /** Milliseconds the stream has been dry for (a step due and nothing to play), and of play since the last stop. */
    this._dryMs = 0;
    this._calmMs = 0;
    /** True while the host has said its page is hidden ('away'). */
    this.hostAway = false;
    // Watching the link (0.5.02, see LINK). Every command and ping carries a number counting up;
    // `_wait` holds those the host has not answered yet, with how long they have waited (ms of
    // this page's running time) and how long they may.
    this._k = 0;
    /** @type {Map<number, {age: number, lim: number}>} */
    this._wait = new Map();
    this._sincePing = 0;
    /** Why the link was found not to work ('confirm'), once it has been: see 'stale'. */
    this.stale = null;
    /** Why this session ended ('lost', or what the host said in 'closed', or 'left'), once it has. */
    this.ended = null;
    this.version = version;
    /** The host's version, once it has said it (or null for a host too old to say). */
    this.hostVersion = undefined;
    /** True once the host has shown it answers commands and pings (its welcome says so, or an
     *  answer came): until then a missing answer means nothing. A host from before 0.5.02 never
     *  answers, and the page would take its link for dead every few seconds. */
    this._answers = false;
    this.slack = Math.max(1, slack || 1);
    /** Milliseconds this page has run since it joined (LINK.runMaxMs an update at most). */
    this.ranMs = 0;
    /** What this player last asked for with Ready (true, false), or undefined: carried over to a
     *  session joining again (carryOver), so a press the host never got is not lost. */
    this.wantReady = undefined;
    this._clockFn = clock;
    this._lastReal = null;
    this._wokeReal = -Infinity;
    conn.onmessage = (m) => this._onMessage(m);
    conn.onclose = () => {
      // Everything the host managed to send is real: play it all, so that a player who takes
      // over as host starts from the freshest copy there is.
      if (this._auth) this._catchUp();
      // (Work the host never answered is not part of the game: a player who takes over as host
      // must not start from it.)
      this._forget();
      // (Not when the host has already said why, or this page closed it.)
      if (this.ended) return;
      this.ended = 'lost';
      this.emit('closed', { why: 'lost', slept: this.slept });
    };
    // (ver: this page's version; ping: it pings the host, so it may be removed when it falls
    // silent; again: see o.again. All 0.5.02.)
    const hello = { t: 'hello', name, ver: version, ping: 1 };
    if (dev) hello.dev = dev;
    if (again) hello.again = 1;
    conn.send(hello);
  }

  /**
   * What the player sees (0.5.03): this page's copy of the host's game (`_auth`), with his own
   * unanswered building work on top while there is any. Everything that keeps the copy in step with
   * the host uses `_auth`.
   */
  get state() { return (this._pred && this._pred.view) || this._auth; }
  set state(s) {
    this._auth = s;
    if (this._pred) this._pred.touch();
  }

  /** Drops the work the host has not answered: what is shown is the copy of the host's game. */
  _forget() {
    this._pred.clear();
    this._nopes = [];
  }

  /** How many of this player's commands are shown before the host has answered (for tests). */
  get unconfirmed() { return this._pred.size; }

  /**
   * (0.5.02) Whether this page slept a moment ago: a gap of LINK.sleepGapMs between two updates
   * (a locked phone, an app in front) that ended less than LINK.wokeMs ago, or is still going on
   * (the first thing a page does on waking may be to read that its link closed, before any timer
   * has run). A link that closes then is far more likely to have died on this side.
   */
  get slept() {
    if (this._lastReal === null) return false;
    const t = this._clockFn();
    return t - this._lastReal > LINK.sleepGapMs || t - this._wokeReal < LINK.wokeMs;
  }

  /**
   * (0.5.02) Stops using this session after its link was found not to work, without closing the
   * link: the page joining again takes the place over quietly (the host lets this link go then),
   * whereas closing it would have the host tell everyone he left, send them all a copy, and DEB
   * say goodbye and hello. Nothing more is said about this session.
   */
  abandon() {
    if (!this.ended) this.ended = 'stale';
    this._forget();
    this.stop();
    this.conn.onmessage = () => {};
  }

  /**
   * (0.5.02) Picks up from the session this one replaces: a Ready press (or un-press) the host
   * never confirmed is sent again, so the player does not have to press twice.
   */
  carryOver(old) {
    if (!old || old.wantReady === undefined || !this.state) return;
    // (Not after a kick, or after another page took the place: he has pressed nothing since.)
    if (old.ended === 'kicked' || old.ended === 'replaced') return;
    this.wantReady = old.wantReady;
    const me = this.state.players[this.me];
    if (this.state.phase === 'lobby' && me && !!me.ready !== old.wantReady) this.send({ c: 'ready', on: old.wantReady });
  }

  /** (0.5.02) How long the oldest command still unanswered has waited (ms), or 0. */
  pendingMs() {
    let most = 0;
    for (const w of this._wait.values()) if (w.cmd && w.age > most) most = w.age;
    return most;
  }

  send(cmd) {
    const k = ++this._k;
    if (cmd && cmd.c === 'ready') this.wantReady = cmd.on !== false;
    // (0.5.03) Building work is shown at once, if the rules allow it on what he sees; the host's
    // answer settles it (_run for a yes, _refusals for a no).
    const msg = { t: 'cmd', c: cmd, k };
    let tried = null;
    if (isPredicted(cmd) && this._auth && !this.ended && !this.stale) {
      tried = this._pred.add(this._auth, this._n, this.me, k, cmd);
      if (tried.need.length) msg.need = tried.need.slice(-NEED_MAX);
    }
    this.conn.send(msg);
    // A lobby action (a Ready press above all) has to be seen to work, or the page says it is not
    // connected: the owner's player tapped Ready and nothing happened.
    const lim = this.state && this.state.phase === 'lobby' ? LINK.confirmLobbyMs : LINK.confirmMs;
    this._wait.set(k, { age: 0, lim: lim * this.slack, cmd: true });
    if (!tried) return undefined;
    // (A rebuild says how many wrecks went back and how many wait, which the host may count
    // otherwise: its events come with the answer.)
    if (cmd.c !== 'rebuild') this._fx(tried.ev);
    return tried.r;
  }

  /** Asks the host for an answer (LINK.confirmMs): sent every LINK.pingMs, and by the page when it
   *  wakes (main.js), since a link may have died while it slept. */
  probe() {
    if (this.ended) return;
    const k = ++this._k;
    this.conn.send({ t: 'ping', k });
    this._wait.set(k, { age: 0, lim: LINK.confirmMs * this.slack });
  }

  /** Ends this session from this side: the link is closed, and nothing more is said about it. */
  close(why = 'left') {
    if (!this.ended) this.ended = why;
    this._forget();
    this.stop();
    this.conn.close();
  }

  /** The host answered k: the link is ordered, so everything sent before it is answered too. */
  _answered(k) {
    if (!Number.isInteger(k)) return;
    this._answers = true;
    for (const key of [...this._wait.keys()]) if (key <= k) this._wait.delete(key);
  }

  /**
   * Pings the host now and then, and says once ('stale') when an answer is overdue (LINK). Not
   * while the host has said its page is hidden: a hidden host may be a locked phone that answers
   * nothing until it wakes, and reconnecting to it would not help. Nor before the host has shown
   * that it answers at all (_answers).
   */
  _watchLink(dt) {
    if (this.ended) return;
    const run = Math.min(dt, LINK.runMaxMs);
    this.ranMs += run;
    this._sincePing += run;
    if (this._sincePing >= LINK.pingMs) { this._sincePing = 0; this.probe(); }
    if (!this._answers || this.hostAway || this.stale) return;
    for (const w of this._wait.values()) {
      w.age += run;
      if (w.age > w.lim) {
        this.stale = 'confirm';
        this._forget(); // (none of it may ever have arrived)
        this.emit('stale', { why: 'confirm' });
        return;
      }
    }
  }

  sendCursor(x, y) {
    this.conn.send({ t: 'cursor', x, y });
  }

  /** Says something to everyone in the game (the host passes it on). */
  chat(text) {
    this.conn.send({ t: 'chat', text: String(text ?? '').slice(0, 400) });
  }

  update(now) {
    const dt = this._elapsed(now);
    // (Whether the page slept: see slept. On this page's own clock, which a test may give.)
    const real = this._clockFn();
    if (this._lastReal !== null && real - this._lastReal > LINK.sleepGapMs) this._wokeReal = real;
    this._lastReal = real;
    if (!this._auth) return;
    this._watchLink(dt);
    const speed = this._auth.speed || 1;
    // Stay a few steps behind the host (this._want, which adapts: BUFFER): enough to ride out a
    // late message without stopping. Run a little slower when closer than that and faster when
    // further, so the gap settles there by itself without visible jumps, also when the aim moves.
    const behind = this._top - this._n;
    const want = this._want * speed;
    this._lag += (behind - this._lag) * 0.05;
    const rate = 1 + Math.max(-0.15, Math.min(1, (this._lag - want) / (3 * want)));
    if (behind > FAR_BEHIND_SECS * TICK_HZ * speed) this._ask();
    // Copies and commands due at this very step take effect now; only steps wait for the clock.
    this._stepOnce(false);
    this._acc += dt * speed * rate;
    let steps = 0, dry = false;
    while (this._acc >= TICK_MS) {
      if (steps >= MAX_STEPS) { this._acc = Math.min(this._acc, TICK_MS * 2); break; }
      if (!this._stepOnce()) {
        // Nothing more from the host yet: hold the picture at the end of this tick.
        this._acc = Math.min(this._acc, TICK_MS);
        dry = true;
        break;
      }
      this._acc -= TICK_MS;
      steps++;
    }
    this._buffer(dry, dt);
    this._refusals();
    this._pred.sync(this._auth, this._n, this.me);
    if (this._askedAt >= 0 && this._n - this._askedAt > 10 * TICK_HZ * speed) {
      this._askedAt = -1; // no answer: ask again
      this._ask();
    }
  }

  /**
   * Adapts how far behind the host this copy aims to run (BUFFER). `dry`: this update had a step
   * due and nothing to play. A stop counts once a dry spell outlasts BUFFER.dryMs (a shorter one is
   * not seen); each stop aims further back, and a long calm spell one step closer.
   */
  _buffer(dry, dt) {
    if (dry && !this.hostAway && !this._auth.pause) {
      const was = this._dryMs;
      this._dryMs += dt;
      if (was <= BUFFER.dryMs && this._dryMs > BUFFER.dryMs) {
        this.stats.stops++;
        this._want = Math.min(BUFFER.max, this._want + BUFFER.grow);
        this._calmMs = 0;
      }
    } else {
      if (!dry) this._dryMs = 0;
      this._calmMs += dt;
      if (this._calmMs >= BUFFER.calmSecs * 1000 && this._want > BUFFER.min) {
        this._want--;
        this._calmMs = 0;
      }
    }
    this.stats.want = this._want;
  }

  /** Milliseconds of play this copy aims to run behind the host right now (for display and tests). */
  get buffer() {
    return this._want * TICK_MS;
  }

  /**
   * Works through what the host has sent until one simulation step has been run.
   * @param {boolean} [mayStep] false: do only what is due before the next step
   * @returns {boolean} true if it ran a step
   */
  _stepOnce(mayStep = true) {
    const q = this._q;
    for (;;) {
      const m = q[0];
      if (!m) return false;
      if (m.t === 'snap') {
        q.shift();
        this._adopt(m);
        continue;
      }
      const cmds = m.c || [];
      while (m.i < cmds.length && cmds[m.i][0] <= this._n) this._run(cmds[m.i++]);
      if (this._n >= m.n) {
        while (m.i < cmds.length) this._run(cmds[m.i++]);
        q.shift();
        this._check(m);
        continue;
      }
      if (!mayStep) return false;
      this._n++;
      this._fx(step(this._auth));
      this._release();
      return true;
    }
  }

  /** Plays everything received so far, at once. */
  _catchUp() {
    while (this._stepOnce());
    this._release(true);
  }

  /**
   * Applies one command the host applied, at the same step. One of this player's own that he has
   * been shown already (0.5.03) leaves the waiting list as it becomes part of the game here, and its
   * events are not sent a second time.
   */
  _run([, pid, cmd, k]) {
    const ev = [];
    applyCommand(this._auth, pid, cmd, ev);
    this._pred.touch();
    const shown = pid === this.me && k !== undefined && this._pred.take(k);
    if (!shown || cmd.c === 'rebuild') this._fx(ev);
  }

  /**
   * Takes back the work the host refused (0.5.03), once this copy has played the step it was refused
   * at, and says so ('nope'). Work that depended on a refused command goes without a word of its own
   * ('gone'). Also lets go of anything the host confirmed for a step this copy is past: it can only
   * have come in with a full copy.
   */
  _refusals() {
    while (this._nopes.length && !(this._nopes[0].n >= this._n)) {
      const m = this._nopes.shift();
      const shown = this._pred.take(m.k);
      if (m.why !== 'gone') this.emit('nope', shown ? { ...m, undone: true } : m);
    }
    for (const e of this._pred.list.filter((x) => x.at < this._n)) this._pred.take(e.k);
  }

  /** Compares this copy with the host's at the end of an advance message. */
  _check(m) {
    if (m.h === undefined || this._askedAt >= 0) return;
    this.stats.checks++;
    if (checksum(this._auth) === m.h) return;
    this.stats.mismatches++;
    this._ask();
  }

  /** Asks the host for a fresh copy (once; it is repeated only if none comes). */
  _ask() {
    if (this._askedAt >= 0) return;
    this._askedAt = this._n;
    this.conn.send({ t: 'sync' });
  }

  /** Takes on a full copy from the host. */
  _adopt(m) {
    if (m.n !== this._n) this.stats.jumps++;
    this.stats.copies++;
    this.state = m.s;
    fillBack(this._auth); // (see the constructor of HostSession)
    this._n = m.n;
    for (const k of m.mine || []) this._pred.take(k);
    this._askedAt = -1;
    this._release();
  }

  /** Shows the messages whose moment has come (all of them, with `all`). */
  _release(all = false) {
    while (this._later.length && (all || this._later[0][0] <= this._n)) {
      const msg = this._later.shift()[1];
      if (msg && typeof msg.t === 'string') this.emit(msg.t, msg);
    }
  }

  _onMessage(m) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'welcome':
        // (0.5.02) A host of another version, or one too old to say (it sends no ver): the two run
        // different rules, so this page does not play. It says so (main.js and game.js show the
        // two versions and a Refresh button) and lets the link go.
        if (m.ver !== this.version) {
          this.hostVersion = typeof m.ver === 'string' ? m.ver : null;
          this.ended = 'version';
          this.emit('closed', { why: 'version', host: this.hostVersion, mine: this.version });
          this.conn.close();
          break;
        }
        this.hostVersion = m.ver;
        this._answers = !!m.ack;
        this.me = m.me;
        this._forget();
        this.state = m.s;
        fillBack(this._auth); // (see the constructor of HostSession)
        this._n = this._top = m.n | 0;
        this._q = [];
        this._lag = 0;
        this._acc = 0;
        this.emit('ready', {});
        break;
      case 'lobby':
        // The host took everyone back to the lobby. The new game replaces the old one outright:
        // whatever of the old game is still waiting to be played or shown is thrown away.
        if (!this.state || !m.s) break;
        this.me = m.me;
        this._forget();
        this.state = m.s;
        fillBack(this._auth);
        this._n = this._top = this._floor = m.n | 0;
        this._q = [];
        this._later = [];
        this._lag = 0;
        this._acc = 0;
        this._askedAt = -1;
        this.fx = [];
        this.emit('lobby', {});
        break;
      case 'adv':
        if (!this.state || m.n < this._floor) break;
        m.i = 0;
        this._q.push(m);
        this._top = Math.max(this._top, m.n);
        break;
      case 'snap':
        if (!this.state || m.n < this._floor) break;
        // Far behind (a tab that was hidden, a slow device): skip straight to this copy rather
        // than replay everything before it.
        if (m.n - this._n > JUMP_SECS * TICK_HZ * (this._auth.speed || 1)) {
          // (His own commands among what is skipped are in the copy: they stop waiting with it.)
          m.mine = [];
          for (const q of this._q) {
            if (q.mine) m.mine.push(...q.mine);
            for (const [, pid, , k] of (q.c || []).slice(q.i || 0)) if (pid === this.me && k !== undefined) m.mine.push(k);
          }
          this._q = [];
        }
        this._q.push(m);
        this._top = Math.max(this._top, m.n);
        break;
      case 'at':
        if (m.n < this._floor) break;
        this._later.push([m.n, m.m]);
        this._release(); // at once, if the replay is already there
        break;
      case 'closed':
        // The host closed the link and said why. This side closes its end too (the host does a
        // moment later anyway), and the link closing says nothing more.
        if (this.ended) break;
        this.ended = typeof m.why === 'string' ? m.why : 'lost';
        if (this.ended === 'version') this.hostVersion = typeof m.ver === 'string' ? m.ver : null;
        this._forget();
        this.emit('closed', { why: this.ended, host: this.hostVersion ?? null, mine: this.version });
        this.stop();
        this.conn.close();
        break;
      case 'ack': {
        this._answered(m.k);
        const e = this._pred.list.find((x) => x.k === m.k);
        if (e && Number.isInteger(m.n)) e.at = m.n;
        break;
      }
      case 'pong':
        this._answered(m.k);
        break;
      case 'nope':
        this._answered(m.k);
        // (0.5.03: work he has been shown is taken back in its turn, _refusals; the rest at once.)
        if (this._pred.list.some((x) => x.k === m.k)) this._nopes.push(m);
        else if (m.why !== 'gone') this.emit('nope', m);
        break;
      case 'away':
        // The host's page was hidden, or is back. Stops meanwhile are its timer's, not the link's.
        this.hostAway = !!m.on;
        this._dryMs = 0;
        this.emit('away', { on: this.hostAway });
        break;
      default:
        this.emit(m.t, m);
    }
  }
}
