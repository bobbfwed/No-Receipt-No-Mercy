// Tests for the "is or was married" mark on DEB's lines (mar(...) in lines.js): a player on
// UNMARRIED (Phantasm) never hears a line that says he has a wife, an ex or a divorce.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDirector } from '../src/content/director.js';
import {
  LINES, INTRO, SUPER_INTRO, STAMPS, MARRIED_STAMPS, NOPE, FRIENDS, UNMARRIED, HOLIDAY_LINES, HOST_AWAY, HOST_BACK,
  EMPLOYEES_OF_THE_WAVE, SOUND_CHECK, textOf, isMarried, isUnmarried, choose, friendOf, nopeLine, hostAwayLine, fill,
} from '../src/content/lines.js';
import { createGame, addPlayer, TICK_HZ } from '../src/sim/index.js';

function seeded(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function game(...names) {
  const state = createGame({ seed: 1 });
  for (const n of names) addPlayer(state, n);
  return state;
}

/** Every line (string or { t, w, m }) in a bank that may be nested in objects and lists. */
function linesIn(bank, out = []) {
  if (typeof bank === 'string') out.push(bank);
  else if (Array.isArray(bank)) for (const x of bank) linesIn(x, out);
  else if (bank && typeof bank === 'object') {
    if (typeof bank.t === 'string') out.push(bank);
    else for (const x of Object.values(bank)) linesIn(x, out);
  }
  return out;
}

/** The banks of lines said to a player (not the friends' own lines, not the customer reviews). */
const BANKS = { LINES, INTRO, SUPER_INTRO, NOPE, HOLIDAY_LINES, HOST_AWAY, HOST_BACK, EMPLOYEES_OF_THE_WAVE, SOUND_CHECK };
const everyLine = () => Object.entries(BANKS).flatMap(([name, bank]) => linesIn(bank).map((l) => ({ bank: name, line: l })));
const marked = () => everyLine().filter((x) => isMarried(x.line));

/** A pattern that matches a marked line with its placeholders filled in. */
const patternOf = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w\\\}/g, '.*')}$`);

test('the mark combines with the weights, and plain lines are unmarked', () => {
  const all = marked();
  assert.ok(all.length >= 25, `only ${all.length} marked lines`);
  assert.ok(all.some((x) => x.line.w === 0.35), 'a marked uncommon line keeps its weight');
  assert.ok(all.some((x) => x.line.w === 0.1), 'a marked rare line keeps its weight');
  assert.ok(all.some((x) => x.line.w === 1), 'a marked common line has weight 1');
  assert.equal(isMarried('plain'), false);
  assert.equal(isMarried({ t: 'x', w: 0.1 }), false);
  assert.equal(isMarried([1, 'review', 0.1]), false);
  assert.ok(MARRIED_STAMPS.every((s) => STAMPS.bottom.includes(s)));
});

test('Phantasm is on the unmarried list, whatever the capitals; the list is data, FRIENDS is unchanged', () => {
  assert.deepEqual(UNMARRIED, ['phantasm']);
  for (const n of ['Phantasm', 'phantasm', 'PHANTASM', ' pHaNtAsM ']) assert.ok(isUnmarried(n), n);
  for (const n of ['Dave', 'Bobb', '', undefined, null]) assert.ok(!isUnmarried(n), String(n));
  assert.ok(friendOf('Phantasm'), 'his own lines are still there');
  assert.ok(Object.keys(FRIENDS).every((k) => /^[a-z]+$/.test(k)));
});

test('choose leaves marked lines out for an unmarried player, and falls back when nothing else is left', () => {
  const bank = ['plain one', { t: 'wife one', w: 1, m: true }, { t: 'wife two', w: 0.1, m: true }];
  for (let i = 0; i < 300; i++) {
    assert.equal(textOf(choose(bank, seeded(i), { unmarried: true })), 'plain one');
  }
  const seen = new Set();
  for (let i = 0; i < 300; i++) seen.add(textOf(choose(bank, seeded(i))));
  assert.ok(seen.has('wife one'), 'without the option, marked lines come up as before');
  // A pool of nothing else behaves as today.
  const only = [{ t: 'wife one', m: true }];
  assert.equal(textOf(choose(only, () => 0, { unmarried: true })), 'wife one');
  // A line that does not fit is still just left out (no null from the fallback when others fit).
  assert.equal(choose([{ t: '{p} wife', m: true }], () => 0, { unmarried: true, vars: {} }), null);
});

test('no pool of lines is made only of marked lines', () => {
  const pools = [];
  const walk = (name, bank) => {
    if (Array.isArray(bank)) {
      const items = bank.filter((x) => typeof textOf(x) === 'string');
      if (items.length) pools.push([name, items]);
      for (const x of bank) if (x && typeof x === 'object' && !Array.isArray(x) && typeof x.t !== 'string') walk(name, x);
    } else if (bank && typeof bank === 'object') for (const [k, v] of Object.entries(bank)) walk(`${name}.${k}`, v);
  };
  for (const [name, bank] of Object.entries(BANKS)) walk(name, bank);
  for (const [name, items] of pools) {
    assert.ok(items.some((x) => !isMarried(x)), `every line in ${name} is marked`);
  }
});

test('bank by bank, a marked line is never chosen for an unmarried player', () => {
  for (const [name, bank] of Object.entries(BANKS)) {
    const walk = (path, b) => {
      if (Array.isArray(b)) {
        if (b.some((x) => typeof textOf(x) === 'string')) {
          for (let i = 0; i < 400; i++) {
            const got = choose(b, seeded(i + 1), { unmarried: true });
            assert.ok(!got || !isMarried(got), `${path}: ${textOf(got)}`);
          }
        }
      } else if (b && typeof b === 'object' && typeof b.t !== 'string') for (const [k, v] of Object.entries(b)) walk(`${path}.${k}`, v);
    };
    walk(name, bank);
  }
});

/** Events that make DEB say something about a player, with every kind of owner and pid. */
function events(pid, other) {
  const kinds = ['hunter', 'dad', 'karen', 'gymbro', 'boss', 'mom', 'baby', 'preggo', 'trader', 'dog'];
  const out = [
    { e: 'waveStart', wave: 5, kinds, supers: kinds, dads: 6, boss: 2, total: 20, office: true },
    { e: 'bossIn', tier: 2 }, { e: 'bossOut', tier: 3, bounty: 400 }, { e: 'pep', n: 3 },
    { e: 'escape', k: 'boss', tier: 4, refund: 500, n: 5 }, { e: 'escape', k: 'dad', n: 1 }, { e: 'left', k: 'karen' },
    { e: 'smash', k: 'forklift', owner: pid, left: 0 }, { e: 'smash', k: 'salesman', owner: pid, left: 2 },
    { e: 'smash', k: 'crate', owner: pid, left: 0 }, { e: 'rebuilt', by: pid, n: 4 }, { e: 'rebuildHeld', by: pid, n: 3 },
    { e: 'removed', x: 2, y: 2, f: 0, by: pid, owner: pid }, { e: 'removed', x: 2, y: 2, f: 0, by: pid, owner: other },
    { e: 'gave', by: pid, to: other, n: 50 }, { e: 'pause', on: true, by: pid }, { e: 'pause', on: false, by: pid },
    { e: 'side', by: pid, side: 'office' }, { e: 'side', by: pid, side: 'store' }, { e: 'ready', side: 'store' },
    { e: 'endless', by: pid }, { e: 'reinforce', x: 3, y: 3, r: 9, by: pid }, { e: 'upgrade', u: 4, by: pid },
    { e: 'dropUp', lv: 3, by: pid }, { e: 'sided', by: pid }, { e: 'sided', by: pid }, { e: 'sided', by: pid }, { e: 'sided', by: pid },
    { e: 'grab', i: 4, t: 'dmg', tier: 2 }, { e: 'rip', i: 4, t: 'rng', tier: 4, n: 3 }, { e: 'stockOut', i: 4, t: 'wire' },
    { e: 'stockOut', i: 4, t: 'dmg' }, { e: 'pee', k: 'sprinkler' }, { e: 'flash', n: 3 }, { e: 'waveEnd', wave: 5, pay: 300, speed: 0, took: 70 },
    { e: 'waveEnd', wave: 6, pay: 300, speed: 120, took: 5 }, { e: 'won' }, { e: 'lost' }, { e: 'joined', by: pid }, { e: 'quit', by: pid },
    { e: 'slip' }, { e: 'smash', k: 'crate' }, { e: 'caught', carry: 1 }, { e: 'kid' }, { e: 'crawl' }, { e: 'bolt' }, { e: 'mess' },
  ];
  for (const k of Object.keys(LINES.placed)) out.push({ e: 'placed', k, by: pid, x: 2, y: 2, f: 0 });
  return out;
}

/** Everything DEB says over many seeded games with these players, one text per message. */
function storm(names, seeds = 60, aimAt = names.map((_, i) => i)) {
  const texts = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const state = game(...names);
    state.holiday = Object.keys(HOLIDAY_LINES)[seed % Object.keys(HOLIDAY_LINES).length];
    const d = createDirector(seeded(seed));
    for (const pid of aimAt) {
      for (const e of events(pid, (pid + 1) % names.length)) {
        state.tick += 90 * TICK_HZ;
        state.phase = 'wave';
        for (const m of d.handle([e], state)) {
          if (m.t === 'say' || m.t === 'review') texts.push(m.text);
          if (m.t === 'report') texts.push(m.deb, ...m.rows.filter((r) => isUnmarried(r.name)).map((r) => r.stamp));
        }
      }
      // Build pauses: the holiday joke, the friends' jabs, the warnings.
      for (const phaseT of [60, 40, 25, 8]) {
        state.tick += 90 * TICK_HZ;
        state.phase = 'build';
        state.wave = 2 + (seed % 5);
        state.phaseT = phaseT * TICK_HZ;
        for (const m of d.idle(state)) if (m.t === 'say') texts.push(m.text);
      }
    }
  }
  return texts;
}

test('with Phantasm in the game, DEB never says a marked line, whatever the capitals of his name', () => {
  const patterns = marked().map((x) => patternOf(textOf(x.line)));
  const marks = MARRIED_STAMPS;
  for (const name of ['Phantasm', 'phantasm', 'PHANTASM']) {
    for (const names of [[name], [name, 'Dave'], ['Dave', name, 'Steve']]) {
      // (Lines aimed at a married player may still be marked, so only events aimed at Phantasm are
      // driven; the lines aimed at nobody in particular are checked against everyone connected.)
      const texts = storm(names, 60, [names.indexOf(name)]);
      assert.ok(texts.length > 200, `DEB said only ${texts.length} things`);
      for (const t of texts) {
        assert.ok(!patterns.some((p) => p.test(t)), `${names.join('/')}: "${t}"`);
        assert.ok(!marks.includes(t), t);
      }
    }
  }
});

test('with other players only, marked lines still come up (control for the test above)', () => {
  const patterns = marked().map((x) => patternOf(textOf(x.line)));
  const texts = storm(['Dave', 'Steve'], 120);
  const hits = new Set(texts.filter((t) => patterns.some((p) => p.test(t))));
  assert.ok(hits.size >= 5, `only ${hits.size} different marked lines came up`);
});

test('a line aimed at one player is checked against him alone; one aimed at nobody against everyone', () => {
  const patterns = marked().map((x) => patternOf(textOf(x.line)));
  const isMarkedText = (t) => patterns.some((p) => p.test(t));
  // Dave (pid 0) is married-able, Phantasm (pid 1) is not. Smashed things name their owner.
  const state = game('Dave', 'Phantasm');
  const owner = (pid) => {
    const got = [];
    for (let seed = 1; seed <= 400; seed++) {
      state.tick += 90 * TICK_HZ;
      const d = createDirector(seeded(seed));
      for (const e of [{ e: 'smash', k: 'forklift', owner: pid, left: 0 }, { e: 'rebuilt', by: pid, n: 4 }]) {
        state.tick += 90 * TICK_HZ;
        for (const m of d.handle([e], state)) if (m.t === 'say') got.push(m.text);
      }
    }
    return got;
  };
  assert.ok(owner(0).some(isMarkedText), 'Dave still gets marked lines');
  assert.ok(!owner(1).some(isMarkedText), 'Phantasm does not');
  // Lines aimed at nobody in particular (a slip on the floor) skip them while he is connected.
  const nobody = [];
  for (let seed = 1; seed <= 400; seed++) {
    const d = createDirector(seeded(seed));
    state.tick += 90 * TICK_HZ;
    for (const m of d.handle([{ e: 'grab', i: 4, t: 'dmg', tier: 2 }, { e: 'caught' }, { e: 'removed', x: 1, y: 1, f: 0, owner: 0, by: 0 }], state)) if (m.t === 'say') nobody.push(m.text);
  }
  assert.ok(!nobody.some(isMarkedText));
});

test('refusals and the host-away lines skip marked lines for an unmarried name too', () => {
  const patterns = marked().map((x) => patternOf(textOf(x.line)));
  const isMarkedText = (t) => patterns.some((p) => p.test(t));
  const whys = Object.keys(NOPE);
  let seenOther = false;
  for (let seed = 1; seed <= 300; seed++) {
    for (const why of whys) {
      assert.ok(!isMarkedText(nopeLine(why, 'Phantasm', seeded(seed))), `${why}`);
      assert.ok(!isMarkedText(nopeLine(why, 'PHANTASM', seeded(seed))), `${why}`);
      if (isMarkedText(nopeLine(why, 'Dave', seeded(seed)))) seenOther = true;
    }
    assert.ok(!isMarkedText(hostAwayLine('phantasm', seeded(seed))));
  }
  assert.ok(seenOther, 'Dave still gets marked refusals');
});

test('the performance-review stamp about a wife is never given to Phantasm', () => {
  let given = false;
  for (let seed = 1; seed <= 400; seed++) {
    for (const [names, who] of [[['Phantasm'], 'phantasm'], [['Dave'], 'dave']]) {
      const state = game(...names);
      state.players[0].w = { earned: 0, built: 0, stopped: 0, spent: 0, annoy: 0 };
      const d = createDirector(seeded(seed));
      for (const m of d.handle([{ e: 'waveEnd', wave: 3, pay: 100, speed: 10, took: 20 }], state)) {
        if (m.t !== 'report') continue;
        for (const r of m.rows) if (MARRIED_STAMPS.includes(r.stamp)) { given = true; assert.notEqual(who, 'phantasm'); }
      }
    }
  }
  assert.ok(given, 'Dave can still be told to ask his wife');
});

// ---------------------------------------------------------------------------------------------
// The guard: a new joke about a wife cannot slip past the mark.

const WORDS = /wife|wives|marri|divorce|husband|your ex|ex-wife|wedding|honeymoon|alimony|anniversar|mother-in-law|mothers-in-law|housewife/i;

/**
 * Lines with those words that are NOT said to a player as being married: [part of the text, why].
 * Anything not marked and not listed here fails the test below.
 */
const ALLOWED = [
  ['lost a wife and found God', 'a man in Ohio'],
  ["told his wife 'two minutes'", 'dads'],
  ["{n} wives said 'take your time'", "the dads' wives"],
  ['smile that ends marriages', 'DEB herself'],
  ['knees just filed for divorce', "a dad's knees"],
  ['Her husband found that out', 'a mother shopper'],
  ["that's a divorce", 'a figure of speech, says nothing about him'],
  ['wedding venue deposit', 'a lost deposit, not a claim that he married'],
  ['marriage after the second kid', 'a simile for the building'],
  ['his wife will find him', 'a small boy'],
  ['airport cologne and divorce', 'the Regional Manager'],
  ['Including his marriage', 'the Area Director'],
  ['returned three wives', 'the Vice President'],
  ['with a new wife', 'the CEO'],
  ["It's like marriage: no end", 'a simile for endless mode'],
  ['divorced realtor', 'the tanning salon customer'],
  ['Her husband said that once too', 'the pregnant lady'],
  ["He told his wife he'd be two minutes", 'a dad'],
  ["his daughter's wedding", 'a dad'],
  ["divorced dad's garage", 'dads'],
  ['closest thing you have to a husband', 'the intern as a husband, not a marriage'],
  ['Real Housewife', 'a TV show'],
  ['husband in the shed during a baby shower', 'a simile'],
  ['Like your exes', 'plural, to the whole group'],
  ['a divorce to build', 'a cosplayer'],
  ['Or a divorce.', 'a figure of speech, says nothing about him'],
  ['Marriages. Colonoscopies.', 'what dads get through'],
  ['Their wives asked if they can borrow some', "the dads' wives"],
  ['mothers-in-law knitted', 'what shoppers return'],
  ["Only one of them is his wife's", 'the boss'],
  ["managers' wives", 'a boss'],
  ['One married him', 'a CEO'],
  ['three ex-wives', 'the boss as the Easter Bunny'],
  ['His wife calls her', 'the Area Director'],
  ['three divorces', 'the Regional Manager'],
  ['kissed his wife', 'the Area Director'],
  ['giving up his wife', 'the Area Director'],
];

test('every line that mentions a wife, a marriage or a divorce is marked or on the allow-list, with a reason', () => {
  const unlisted = [];
  const used = new Set();
  for (const { bank, line } of everyLine()) {
    const text = textOf(line);
    if (!WORDS.test(text) || isMarried(line)) continue;
    const hit = ALLOWED.find(([part]) => text.includes(part));
    if (hit) used.add(hit[0]);
    else unlisted.push(`${bank}: ${text}`);
  }
  assert.deepEqual(unlisted, [], 'mark these with mar(...), or add them to ALLOWED with a reason');
  // The list cannot rot: every entry still matches a line that is not marked, and has a reason.
  for (const [part, why] of ALLOWED) {
    assert.ok(used.has(part), `allowed line gone or now marked: "${part}"`);
    assert.ok(why.length >= 3);
  }
  // Stamps are plain strings: the ones with the words must be in MARRIED_STAMPS.
  for (const tier of Object.values(STAMPS)) for (const s of tier) if (WORDS.test(s)) assert.ok(MARRIED_STAMPS.includes(s), s);
  // And a marked line should really say something about marriage.
  for (const { line } of marked()) assert.ok(WORDS.test(textOf(line)), `marked but no marriage in it: ${textOf(line)}`);
  assert.ok(fill, 'fill is exported');
});
