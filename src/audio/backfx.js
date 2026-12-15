// Sounds for 0.4 (stage 6): The Back and what it does for the shop floor. A part going down in The
// Back, a machine finishing a unit, an item taken up to security (0.5: through a hatch off a belt
// under it, or handed up by an Unpaid Intern; up a Dumbwaiter until then), a building running dry,
// a dad snagging on Razor Wire, laying wire, reinforcing a crate, the event pay with its speed
// bonus, and MORE JUNK. And for 0.5: a Bundler finishing a bundle, a BOGO Machine finishing its
// two copies, and a Side Shover flipped. Each is a play function shaped like the entries in
// effects.js (ctx, dest, t, opts) and returns the time it ends; opts.seed picks the version and
// nudges pitch and timing.
//
// They are meant to be lived with for an hour: the frequent ones (a unit made, a bundle, a copy, a
// delivery) are short and quiet and only play while The Back is on screen (sound.js), and crowd.js
// spaces them.
import { voice, tone, noise, bell, mtof, vary } from './synth.js';
import { clang } from './newfx.js';

/**
 * A part bolted down in The Back: a short steel clunk on concrete and a ratchet tick, lower and
 * duller than the shop floor's place sound, so the two floors sound different.
 */
export function placeBack(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 3);
  const p = x.j(0.06);
  tone(v, { t, f: 140 * p, f1: 70, glide: 0.08, peak: 0.22, a: 0.002, d: 0.12 });
  noise(v, { t, type: 'lowpass', f: 900 * p, q: 0.8, peak: 0.16, a: 0.002, d: 0.06 });
  clang(v, t + 0.005, [520, 610, 450][x.shape] * p, 0.05, 0.16, 3);
  // The ratchet: two or three ticks of a spanner.
  const ticks = 2 + (x.shape === 1 ? 1 : 0);
  for (let i = 0; i < ticks; i++) noise(v, { t: t + 0.07 + i * 0.045 * x.j(0.15), type: 'bandpass', f: 3200 * x.j(0.1), q: 6, peak: 0.07, a: 0.001, d: 0.012 });
  return v.end;
}

/**
 * A machine finishing a unit (only heard looking at The Back): a soft pneumatic "pff" and a small
 * high "tink" whose pitch says the brand that came out (Store Brand lowest, Platinum highest, with
 * a second shimmer). (Until 0.5 the Rebrander's too; the Bundler and BOGO Machine have their own.)
 */
export function madeSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 3);
  const tier = Math.max(1, Math.min(4, o.tier | 0 || 1));
  noise(v, { t, type: 'bandpass', f: 1800 * x.j(0.15), f1: 700, glide: 0.08, q: 1.2, peak: 0.035, a: 0.004, d: 0.07 });
  const f = mtof(84 + (tier - 1) * 3) * x.j(0.03);
  bell(v, { t: t + 0.03, f, ratio: 2.76, index: 0.5, peak: 0.045, d: 0.18 });
  if (tier >= 4) bell(v, { t: t + 0.09, f: f * 1.5, ratio: 2, index: 0.4, peak: 0.035, d: 0.3 });
  return v.end;
}

/**
 * An item taken up to a security building (only heard looking at The Back). Through a hatch, off a
 * belt running under it (0.5): a quick suck upward, a soft "fwip" as it leaves the belt, and the
 * hatch flap clacking shut. Handed up by an Unpaid Intern (`hand`): the old Dumbwaiter's soft
 * rising "whoop", slower, as a man lifting it over his head, and the same click.
 */
export function stockedSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 2);
  const p = x.j(0.08);
  if (o.hand) {
    tone(v, { t, f: 260 * p, f1: 640 * p, glide: 0.14, type: 'triangle', peak: 0.03, a: 0.01, h: 0.04, d: 0.08 });
    noise(v, { t, type: 'bandpass', f: 600, f1: 2000, glide: 0.14, q: 3, peak: 0.018, a: 0.01, h: 0.04, d: 0.06 });
    noise(v, { t: t + 0.16, type: 'bandpass', f: 4200 * p, q: 5, peak: 0.04, a: 0.001, d: 0.012 });
    return v.end;
  }
  // The suck: a short rising band of air, and a little upward chirp under it.
  noise(v, { t, type: 'bandpass', f: 900 * p, f1: 3400 * p, glide: 0.07, q: 2.2, peak: 0.03, a: 0.006, h: 0.02, d: 0.04 });
  tone(v, { t, f: 420 * p, f1: 980 * p, glide: 0.07, type: 'sine', peak: 0.02, a: 0.006, d: 0.06 });
  // The flap: a small hollow clack.
  noise(v, { t: t + 0.09, type: 'bandpass', f: 1500 * p, q: 4, peak: 0.04, a: 0.001, d: 0.02 });
  tone(v, { t: t + 0.09, f: 190 * p, f1: 150 * p, glide: 0.03, type: 'triangle', peak: 0.025, a: 0.002, d: 0.05 });
  return v.end;
}

/**
 * A Bundler finishing (0.5; only heard looking at The Back): a shrink-wrap film zipped round the
 * pair (a quick rising rip of plastic), then the band snapping tight. A bundle of several supplies
 * (`mixed`) gets a second, higher snap; the brand that came out (`tier`) lifts the snap a little.
 */
export function bundledSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 3);
  const p = x.j(0.06) * (1 + (Math.max(1, Math.min(4, o.tier | 0 || 1)) - 1) * 0.05);
  const zip = [0.09, 0.12, 0.07][x.shape];
  // The film: a crackly rising band of noise, with a thin squeal of stretched plastic.
  noise(v, { t, type: 'bandpass', f: 1600 * p, f1: 5200 * p, glide: zip, q: 3, peak: 0.035, a: 0.008, h: zip * 0.6, d: 0.03 });
  tone(v, { t, f: 1900 * p, f1: 2600 * p, glide: zip, type: 'triangle', peak: 0.008, a: 0.01, h: zip * 0.5, d: 0.03 });
  // The band: a dry snap and a tiny low thump of the pair pulled together.
  const s = t + zip + 0.02;
  noise(v, { t: s, type: 'highpass', f: 2600 * p, q: 0.8, peak: 0.035, a: 0.001, d: 0.018 });
  tone(v, { t: s, f: 160 * p, f1: 110 * p, glide: 0.04, peak: 0.03, a: 0.002, d: 0.06 });
  if (o.mixed) noise(v, { t: s + 0.06, type: 'bandpass', f: 4200 * p, q: 3, peak: 0.035, a: 0.001, d: 0.015 });
  return v.end;
}

/**
 * A BOGO Machine finishing its two copies (0.5; only heard looking at The Back): a photocopier's
 * pass (a soft hum with the scanning lamp's whirr sliding across), then the till's double ding for
 * "two for one", the second a step higher. Higher overall for a better brand (`tier`).
 */
export function bogoSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 3);
  const tier = Math.max(1, Math.min(4, o.tier | 0 || 1));
  const p = x.j(0.04);
  const pass = [0.16, 0.2, 0.13][x.shape];
  // The copier: a low hum and the lamp's carriage whirring across under it.
  tone(v, { t, f: 110 * p, type: 'sawtooth', lp: 500, peak: 0.022, a: 0.02, h: pass, d: 0.05 });
  noise(v, { t, type: 'bandpass', f: 900 * p, f1: 1700 * p, glide: pass, q: 5, peak: 0.022, a: 0.02, h: pass * 0.8, d: 0.05 });
  // Ding-ding.
  const f = mtof(81 + (tier - 1) * 2) * x.j(0.02);
  const d0 = t + pass + 0.05;
  bell(v, { t: d0, f, ratio: 2.4, index: 0.7, peak: 0.045, d: 0.16 });
  bell(v, { t: d0 + 0.1, f: f * 1.26, ratio: 2.4, index: 0.7, peak: 0.045, d: 0.22 });
  return v.end;
}

/**
 * A Side Shover flipped (0.5): a heavy steel lever thrown over, a dull clunk as the blade lands on
 * its stop and a short ratchet catch. The side it went to (`sd`, 1 the right row) is a shade lower.
 */
export function shoveSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 2);
  const p = x.j(0.05) * (o.sd ? 0.9 : 1);
  // The throw: a short scrape of steel.
  noise(v, { t, type: 'bandpass', f: 2200 * p, f1: 1200 * p, glide: 0.06, q: 2, peak: 0.04, a: 0.004, d: 0.05 });
  // The landing.
  const s = t + 0.07;
  tone(v, { t: s, f: 120 * p, f1: 70 * p, glide: 0.08, peak: 0.16, a: 0.002, d: 0.12 });
  noise(v, { t: s, type: 'lowpass', f: 800 * p, q: 0.8, peak: 0.1, a: 0.002, d: 0.05 });
  clang(v, s + 0.004, 380 * p, 0.05, 0.14, 2.5);
  // The catch: two ratchet ticks.
  for (const dt of [0.11, 0.15]) noise(v, { t: s + dt * x.j(0.1), type: 'bandpass', f: 3400 * x.j(0.1), q: 6, peak: 0.05, a: 0.001, d: 0.012 });
  return v.end;
}

/**
 * A building's supply has run out (heard from either floor): a warning that cannot be mistaken
 * for anything else in the store, a falling two-note "bom-bowm" on a hollow square wave (an empty
 * can knocked), then a dry rattle. Razor Wire running out (t 'wire') adds a low buzzer, because
 * the dads are free.
 */
export function stockOutSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 2);
  const p = x.j(0.03);
  const hi = mtof(69) * p, lo = mtof(62) * p;
  tone(v, { t, f: hi, type: 'square', lp: 1600, peak: 0.07, a: 0.004, h: 0.08, d: 0.06 });
  tone(v, { t: t + 0.16, f: lo, f1: lo * 0.94, glide: 0.25, type: 'square', lp: 1300, peak: 0.08, a: 0.004, h: 0.14, d: 0.16 });
  tone(v, { t, f: hi / 2, type: 'triangle', peak: 0.05, a: 0.004, h: 0.08, d: 0.06 });
  tone(v, { t: t + 0.16, f: lo / 2, type: 'triangle', peak: 0.06, a: 0.004, h: 0.14, d: 0.16 });
  // The empty can rattling.
  for (let i = 0; i < 3; i++) noise(v, { t: t + 0.45 + i * 0.05 * x.j(0.2), type: 'bandpass', f: 2400 * x.j(0.15), q: 3, peak: 0.035, a: 0.002, d: 0.025 });
  if (o.t === 'wire') tone(v, { t: t + 0.32, f: 92 * p, type: 'sawtooth', lp: 700, peak: 0.06, a: 0.01, h: 0.2, d: 0.08 });
  return v.end;
}

/**
 * A dad snagging on Razor Wire: a taut steel wire plucked (a bright twang that bends down and
 * buzzes as it rattles against its barbs) and a scrape of cloth. A dad bumping a wire that has
 * charged him already (free) twangs quieter.
 */
export function wireSnag(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, (o.level ?? 1) * (o.free ? 0.6 : 1));
  const x = vary(o.seed, 3);
  const f = [330, 294, 370][x.shape] * x.j(0.04);
  tone(v, { t, f, f1: f * 0.9, glide: 0.25, type: 'sawtooth', lp: 3200, peak: 0.1, a: 0.002, d: 0.45 });
  tone(v, { t, f: f * 2.01, f1: f * 1.8, glide: 0.25, type: 'triangle', peak: 0.05, a: 0.002, d: 0.3 });
  // The buzz against the barbs.
  tone(v, { t: t + 0.02, f: f * 0.5, type: 'square', lp: 1800, peak: 0.03, a: 0.004, h: 0.06, d: 0.18, vib: { rate: 34, depth: 18 } });
  noise(v, { t, type: 'highpass', f: 3800, q: 0.7, peak: 0.05, a: 0.002, d: 0.05 });
  // Cloth catching on a barb.
  noise(v, { t: t + 0.05, type: 'bandpass', f: 1400 * x.j(0.2), f1: 700, glide: 0.12, q: 1.4, peak: 0.05, a: 0.01, d: 0.1 });
  return v.end;
}

/** Laying a wire: a coil unspooling with a zip and two clicks of the barbs catching. */
export function wireLay(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 2);
  const p = x.j(0.05);
  noise(v, { t, type: 'bandpass', f: 1800 * p, f1: 5200 * p, glide: 0.18, q: 4, peak: 0.07, a: 0.01, h: 0.12, d: 0.05 });
  tone(v, { t, f: 500 * p, f1: 1300 * p, glide: 0.18, type: 'sawtooth', lp: 2500, peak: 0.025, a: 0.01, h: 0.12, d: 0.05 });
  for (const dt of [0.21, 0.27]) noise(v, { t: t + dt, type: 'bandpass', f: 4500 * x.j(0.1), q: 7, peak: 0.07, a: 0.001, d: 0.012 });
  tone(v, { t: t + 0.22, f: 1100 * p, f1: 990 * p, glide: 0.2, type: 'triangle', peak: 0.03, a: 0.002, d: 0.22 });
  return v.end;
}

/**
 * Reinforcing a Crate Stack: a steel strap slapped on and two rivets hammered home ("clank,
 * tok-tok"), a little heavier for each level (r).
 */
export function reinforceSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 3);
  const r = Math.max(1, Math.min(8, o.r | 0 || 1));
  const p = x.j(0.05) * (1 - (r - 1) * 0.03);
  noise(v, { t, type: 'lowpass', f: 1400 * p, q: 0.8, peak: 0.16, a: 0.002, d: 0.05 }); // the wood
  clang(v, t, 300 * p, 0.08, 0.25, 4); // the strap
  tone(v, { t, f: 120 * p, f1: 60, glide: 0.1, peak: 0.16, a: 0.002, d: 0.12 });
  for (const dt of [0.13, 0.22]) {
    clang(v, t + dt * x.j(0.1), 1100 * p, 0.05, 0.08, 2);
    noise(v, { t: t + dt, type: 'bandpass', f: 2600, q: 3, peak: 0.06, a: 0.001, d: 0.02 });
  }
  return v.end;
}

/**
 * The sales event's pay (with its speed bonus, `share` 0 to 1 of the most there is): a till drawer
 * and a coin for the pay, then for a bonus a run of coins, longer the bigger it is; three quarters
 * of it or more and the run ends on a bright little jackpot bell.
 */
export function payout(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 2);
  const share = Math.max(0, Math.min(1, Number(o.share) || 0));
  // The drawer.
  noise(v, { t, type: 'bandpass', f: 900, f1: 500, glide: 0.1, q: 1.5, peak: 0.09, a: 0.004, d: 0.1 });
  tone(v, { t: t + 0.1, f: 180, f1: 140, glide: 0.04, peak: 0.1, a: 0.002, d: 0.06 });
  bell(v, { t: t + 0.12, f: 2350 * x.j(0.03), ratio: 2.3, index: 0.8, peak: 0.08, d: 0.25 });
  const coins = Math.round(share * 7);
  for (let i = 0; i < coins; i++) bell(v, { t: t + 0.22 + i * 0.06 * x.j(0.15), f: x.between(2600, 4200), ratio: 2.7, index: 0.7, peak: 0.05, d: 0.16 });
  if (share >= 0.75) {
    const end = t + 0.26 + coins * 0.06;
    [72, 76, 79, 84].forEach((m, i) => bell(v, { t: end + i * 0.07, f: mtof(m + 12), ratio: 2, index: 0.5, peak: 0.07, d: 0.4 }));
  }
  return v.end;
}

/** MORE JUNK bought: a coin into a slot, then a hatch thrown open and a rumble of junk down a chute. */
export function moreJunkSound(ctx, dest, t, o = {}) {
  const v = voice(ctx, dest, o.level);
  const x = vary(o.seed, 2);
  bell(v, { t, f: 3100 * x.j(0.04), ratio: 2.7, index: 0.6, peak: 0.07, d: 0.12 }); // the coin
  noise(v, { t: t + 0.06, type: 'bandpass', f: 2400, q: 4, peak: 0.05, a: 0.002, d: 0.03 });
  clang(v, t + 0.15, 210 * x.j(0.06), 0.07, 0.25, 3); // the hatch
  noise(v, { t: t + 0.18, type: 'lowpass', f: 700, f1: 300, glide: 0.5, q: 0.7, peak: 0.12, a: 0.03, h: 0.25, d: 0.25 }); // junk tumbling
  for (let i = 0; i < 5; i++) noise(v, { t: t + 0.2 + i * 0.09 * x.j(0.25), type: 'bandpass', f: x.between(400, 1300), q: 2, peak: 0.07, a: 0.002, d: 0.05 });
  return v.end;
}
