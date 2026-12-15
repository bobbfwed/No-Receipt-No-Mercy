// The Back for the scripted players of tools/balance.mjs (0.5): supply lines from the Returns Drops
// to the security buildings, laid only with real commands (`place` and `remove` with `f: 1`, through
// applyCommand), so the bots play by the same rules as a person.
//
// Since 0.5 a security building takes what it can use straight off a belt running under it (its
// hatches), so a supply line is a belt that runs under the buildings it serves. What it builds, kept
// simple rather than clever:
//  - A "cell" at each Returns Drop: a Spite Still and a Cola Cannery right beside the drop (or, at a
//    drop with only one open side, beside a Splitter in front of it), both putting out into the first
//    tile of the drop's main bus: the Still from behind (the left row), the Cannery from the right
//    side (the right row). So Bottled Spite rides the left row and Rage Cola the right, and they never
//    mix. A Barb Bender on a third side has a bus of its own for Razor Wire.
//  - Machines that work on what passes go into a bus later, in place of belts of a straight run of
//    it, each downstream of the last (stage()): a Bundler (Spite and Cola into one item), then BOGO
//    Machine and Bundler pairs, each pair one brand up. A short straight "prefix" at the start of
//    each bus is kept for the first of them. (Keeping room for all of them there, up to nine tiles a
//    drop, cut the small stores' Back into pockets the buses could not leave.)
//  - The main bus goes on from its prefix to the buildings it serves one after the other, under each
//    of them (a breadth-first search over The Back's free floor from the bus's end to a tile under
//    the building), and ends in a Clearance Bin, so it never jams: what nobody wants now is sold for
//    pennies. A building put down over a belt of a main bus is served already. A building the bus
//    cannot reach from its end gets a branch: a Splitter put into a straight stretch of the bus sends
//    part of what passes down a new belt to it, ending in a bin of its own. A search may cross
//    another bus's straight belt with an Overpass.
//  - The wire bus runs the same way under the fence posts of one wall (Pepper Sprinklers with a wire
//    direction standing in the wall), with no bin: when every post is full it backs up and the Barb
//    Bender stops, so the drop gives its junk to the other machines. (Until a building is wired,
//    Razor Wire is no use to it, so a main bus carrying none is right for everything else.)
//  - (The ring player) self-feeding rings of BOGO Machines beside the main buses, downstream of the
//    brand machines: see planRing and addRing.
import { applyCommand, buildPrice, footprint, hatchOver, DIRS } from '../../src/sim/index.js';

/** The machine that makes each supply (by the track it stocks). */
export const MACHINE = { dmg: 'still', spd: 'cannery', rng: 'spooler', wire: 'bender' };
export const SUPPLIES = ['dmg', 'spd', 'rng', 'wire'];

const LEFT = (d) => (d + 3) & 3, RIGHT = (d) => (d + 1) & 3, BACKW = (d) => (d + 2) & 3;

export class Backroom {
  /**
   * @param s the game state (read only; every change goes through applyCommand)
   * @param {number} pid the player who pays
   * @param {object} o
   *   stages   the machines that go into each main bus, in order ('bundle', or 'bogo' followed by
   *            'bundle'): stage() puts the next in, in place of belts of a straight run of the bus,
   *            downstream of the last one
   *   wstages  the same for each wire bus
   *   prefix   straight tiles kept for them at the start of each main bus (wprefix: wire bus), so
   *            that the first can go in before the bus is long; the rest go wherever the bus runs
   *   fences   walls of fence posts, [{x, ys}] (the wall's column and the posts' rows): each wall's
   *            posts are wired by one cell's Barb Bender, whose bus runs from post to post
   *   ring     (the ring player) { n, after, most }: rings of n BOGO Machines beside main buses with
   *            `after` brand machines in (addOneRing); room for one is kept near each of the first
   *            `most` (2) drops' belts when they are started
   */
  constructor(s, pid, { stages = [], wstages = [], prefix = 0, wprefix = 0, fences = [], ring = null } = {}) {
    this.s = s;
    this.pid = pid;
    this.stages = stages;
    this.wstages = wstages;
    this.prefix = prefix;
    this.wprefix = wprefix;
    this.cellTiles = new Set(); // every tile the cells and rings will take, built or not
    this.noBelt = new Set(); // free tiles a belt must not use: something there would feed it
    this.info = new Map(); // bus tile -> { bus, inD, outD, end, fixed, kind }
    this.cells = [];
    this.wanted = new Map(); // anchor -> the supplies the bot wants it to have
    this.log = { parts: {}, failed: 0, crossings: 0, branches: 0, staged: 0, why: {} };
    this.drops = s.back.map((p, i) => (p && p.k === 'drop' ? i : -1)).filter((i) => i >= 0);
    // A belt beside any drop would be fed junk by it.
    for (const di of this.drops) for (let e = 0; e < 4; e++) { const t = this.nb(di, e); if (t >= 0 && !this.wall(t)) this.noBelt.add(t); }
    this.fenceOf = new Map(); // a fence post's anchor -> its wall's column
    for (const f of fences) for (const y of f.ys) this.fenceOf.set(y * s.w + f.x, f.x);
    this.fenceCell = new Map(); // a wall's column -> the cell whose Barb Bender wires it
    for (const di of this.drops) this.planCell(di);
    this.ring = ring;
    this.rings = 0;
    // Walls-only distance from each cell's bus, to give a building to the nearest drop.
    for (const c of this.cells) c.dist = this.flood(c.S);
  }

  // ------------------------------------------------------------------ geometry helpers
  nb(i, d) {
    const { w, h } = this.s;
    const x = (i % w) + DIRS[d][0], y = ((i / w) | 0) + DIRS[d][1];
    return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x;
  }
  go(i, d, n) { for (let k = 0; k < n && i >= 0; k++) i = this.nb(i, d); return i; }
  wall(i) { return i < 0 || this.s.tiles[i] === '#'; }
  /** A tile a new part may go on: empty in The Back, not a wall, not planned for something else. */
  free(i) { return i >= 0 && !this.wall(i) && !this.s.back[i] && !this.cellTiles.has(i); }
  /** A tile a new belt may go on (a fence post's own tile only for a wire bus: wireOk). */
  beltOk(i) { return this.free(i) && !this.noBelt.has(i) && !this.fenceOf.has(i); }
  wireOk(i) { return this.free(i) && !this.noBelt.has(i); }
  dirTo(a, b) {
    const w = this.s.w;
    const dx = (b % w) - (a % w), dy = ((b / w) | 0) - ((a / w) | 0);
    return DIRS.findIndex(([x, y]) => x === dx && y === dy);
  }
  flood(from) {
    const n = this.s.tiles.length, d = new Int32Array(n).fill(-1);
    if (from < 0) return d;
    d[from] = 0;
    const q = [from];
    for (let k = 0; k < q.length; k++) {
      for (let e = 0; e < 4; e++) {
        const t = this.nb(q[k], e);
        if (t < 0 || d[t] >= 0 || this.wall(t)) continue;
        d[t] = d[q[k]] + 1;
        q.push(t);
      }
    }
    return d;
  }

  /**
   * Works out (does not build) the cell at drop di. With F the way the main bus leaves and L, R the
   * ways to its left and right:
   *   beside the drop D (every side open): the Still on D+L facing F, the Cannery on D+F facing L,
   *     the Barb Bender on D+R facing R; the main bus starts on S = D+F+L, so the Still is behind it
   *     (its left row) and the Cannery on its right side (its right row); D-F is kept clear;
   *   at a drop with fewer open sides: the same round a Splitter on D+F facing F (its left, front and
   *     right ways are the three machines), the drop behind it.
   * The main bus's prefix runs from S along F, `prefix` + 2 tiles, then its bin; the wire bus's from
   * two tiles right of the hub along R, `wprefix` + 2 tiles. Tried with less room if there is none.
   */
  planCell(di) {
    const s = this.s, x = di % s.w, y = (di / s.w) | 0;
    const down = y * 2 < s.h - 1 ? 1 : 3, across = x * 2 < s.w - 1 ? 0 : 2;
    const order = [down, across, BACKW(across), BACKW(down)];
    const open = [0, 1, 2, 3].filter((e) => !this.wall(this.nb(di, e)));
    for (let cut = 0; cut <= this.prefix; cut++) {
      const P = this.prefix - cut + 2;
      for (let wcut = 0; wcut <= this.wprefix; wcut++) {
        const Q = this.wprefix - wcut + 2;
        for (const split of [false, true]) {
          for (const F of order) {
            const L = LEFT(F), R = RIGHT(F);
            if (!split && open.length < 4) continue;
            const H = split ? this.nb(di, F) : di;
            if (split && (H < 0 || this.wall(H))) continue; // (a drop itself stands in a wall)
            const M1 = this.nb(H, L), M2 = this.nb(H, F), BEN = this.nb(H, R);
            const S = this.nb(M2, L);
            const parts = [M1, M2, BEN].concat(split ? [H] : []);
            const prefix = [], wpre = [];
            for (let k = 0; k < P; k++) prefix.push(this.go(S, F, k));
            const bin = this.go(S, F, P);
            for (let k = 0; k < Q; k++) wpre.push(this.go(H, R, 2 + k));
            if (parts.some((t) => !this.free(t))) continue;
            if ([...prefix, bin, ...wpre].some((t) => !this.beltOk(t))) continue;
            for (const t of [...parts, ...prefix, ...wpre]) this.cellTiles.add(t);
            // (The drop's other sides: a belt there would be fed junk by it. Its fourth side when the
            // machines stand round it is kept for nothing at all.)
            if (!split) this.cellTiles.add(this.nb(di, BACKW(F)));
            // (Where the wire bus goes on from: kept clear of other belts until it does.)
            const wnext = this.go(H, R, 2 + Q);
            if (wnext >= 0 && !this.wall(wnext)) this.noBelt.add(wnext);
            const c = {
              drop: di, F, H, split, S, M1, M2, BEN, prefix, wpre, built: false, staged: 0, wstaged: 0,
              slots: [
                { supply: 'dmg', tile: M1, d: F, built: false, on: false },
                { supply: 'spd', tile: M2, d: L, built: false, on: false },
                { supply: 'wire', tile: BEN, d: R, built: false, on: false },
              ],
            };
            c.main = { cell: c, wire: false, tiles: prefix.slice(), binAt: bin, pending: [], served: new Map(), failed: new Set() };
            c.wire = { cell: c, wire: true, tiles: wpre.slice(), binAt: -1, next: wnext, pending: [], served: new Map(), failed: new Set() };
            this.cells.push(c);
            return;
          }
        }
      }
    }
    if (process.env.BACKDEBUG) console.log('no cell at drop', x, y);
  }

  /**
   * (The ring player.) Works out a self-feeding ring of n BOGO Machines beside cell c's main bus, in a
   * free rectangle as near the bus's tile `near` as there is one. Rows run along `rowD`, steps
   * along `stepD`:
   *   row 0  the belt in: a branch from the bus arrives at its way in, at(-1, 0), and the ring's
   *          return joins it from the side there; a dead end, so what is on it waits for the Interns;
   *   row 1  n Unpaid Interns facing stepD, each taking for the BOGO Machine in front of him;
   *   row 2  n BOGO Machines facing stepD, each putting its two copies onto
   *   row 3  the belt out, running along rowD, which ends in a Splitter (column n): straight on is
   *          the ring's output, a belt that joins the bus again further on; the side way toward row 2
   *          the return, a belt that steps out to column n + 1, runs back up it to row -1, along row
   *          -1 and down into the way in from its side. (Column n of rows 0 and 1 stays empty: row
   *          0's dead end points there.)
   * So every copy made is either sent on or copied again: once anything is in it, the ring keeps
   * making copies of it with no junk at all, n every bogoSecs of its brand.
   */
  planRing(c, { n }, near) {
    const s = this.s, w = s.w, h = s.h;
    const from = this.flood(near);
    let best = null;
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      for (let y0 = 0; y0 < h; y0++) {
        for (let x0 = 0; x0 < w; x0++) {
          const at = (x, y) => {
            const X = x0 + sx * x, Y = y0 + sy * y;
            return X < 0 || Y < 0 || X >= w || Y >= h ? -1 : Y * w + X;
          };
          // The ring's whole block: rows -1 to 4, columns -1 to n + 1 (the return runs round row -1
          // and column n + 1; row 4 kept so other belts stay off the Splitter's far side).
          const tiles = [];
          for (let y = -1; y <= 4; y++) for (let x = -1; x <= n + 1; x++) tiles.push(at(x, y));
          if (!tiles.every((i) => i >= 0 && this.beltOk(i))) continue;
          const d = from[at(-1, 0)];
          if (d >= 0 && (!best || d < best.d)) best = { d, at };
        }
      }
    }
    if (process.env.BACKDEBUG) console.log('ring for drop', c.drop % w, (c.drop / w) | 0, best ? 'found' : 'NO ROOM');
    if (!best) return null;
    const { at } = best;
    const rowD = this.dirTo(at(0, 0), at(1, 0)), stepD = this.dirTo(at(0, 0), at(0, 1));
    const parts = []; // [kind, tile, facing], in the order to lay them
    // Row 0: the belt in, toward the far end (a dead end there).
    for (let x = 0; x < n; x++) parts.push(['conv', at(x, 0), rowD]);
    for (let x = 0; x < n; x++) parts.push(['intern', at(x, 1), stepD], ['bogo', at(x, 2), stepD]);
    // Row 3: the belt out, to the Splitter at column n, facing rowD.
    for (let x = 0; x < n; x++) parts.push(['conv', at(x, 3), rowD]);
    parts.push(['split', at(n, 3), rowD]);
    // The return: from the Splitter's side out to column n + 1, up it to row -1 (against stepD),
    // along row -1 back to column -1, then down into the way in, at(-1, 0), from its side.
    const back = BACKW(stepD), home = BACKW(rowD);
    parts.push(['conv', at(n, 2), rowD]);
    for (let y = 2; y >= 0; y--) parts.push(['conv', at(n + 1, y), back]);
    parts.push(['conv', at(n + 1, -1), home]);
    for (let x = n; x >= 0; x--) parts.push(['conv', at(x, -1), home]);
    parts.push(['conv', at(-1, -1), stepD]);
    return { entry: at(-1, 0), rowD, parts, out: at(n + 1, 3), keep: [at(-1, 0), at(n, 0), at(n, 1), at(n, 4), at(n + 1, 3)], n };
  }

  /**
   * (The ring player.) Puts a ring beside cell c's main bus, downstream of its brand machines: a
   * Splitter in a straight stretch of the bus sends what passes into the ring while it has room, and
   * the ring's output joins the bus again from the side further on. 'ok', 'cash' or 'none'.
   */
  addRing(c) {
    const bus = c.main, lo = c.last ?? 0;
    const idx = new Map(bus.tiles.map((t, k) => [t, k]));
    const rg = c.ringPlan || this.planRing(c, this.ring, bus.tiles[Math.min(lo + 1, bus.tiles.length - 1)]);
    if (!rg) return 'none';
    const reserve = (on) => { for (const i of [...rg.parts.map((q) => q[1]), ...rg.keep]) if (on) this.cellTiles.add(i); else if (!c.ringPlan) this.cellTiles.delete(i); };
    reserve(true);
    // The way in: a branch from a Splitter downstream of the brands.
    this.cellTiles.delete(rg.entry);
    const found = this.search(bus, new Map([[rg.entry, { I: -1 }]]), true, true, (S) => (idx.get(S) ?? -1) > lo);
    this.cellTiles.add(rg.entry);
    if (!found) { reserve(false); return 'none'; }
    const si = idx.get(found.split);
    // The way out: from the ring's output to the side of a straight belt of the bus further on.
    const inPath = new Set(found.path.map((q) => q.t));
    const joins = (u) => {
      for (let e = 0; e < 4; e++) {
        const B = this.nb(u, e), k = idx.get(B), inf = this.info.get(B);
        if (k === undefined || k <= si + 1 || k >= bus.tiles.length - 1 || !inf || inf.kind || inf.inD !== inf.outD) continue;
        if ((e & 1) !== (inf.outD & 1) && this.s.back[B] && this.s.back[B].k === 'conv') return B;
      }
      return -1;
    };
    const way = this.route(rg.out, joins, inPath);
    if (!way) { reserve(false); return 'none'; }
    const cost = rg.parts.reduce((m, [k]) => m + this.price(k), 0) + this.price('split') + this.price('conv') * (found.path.length + way.path.length);
    if (this.cash() < cost) { reserve(false); return 'cash'; }
    const ts = found.path.map((q) => q.t);
    const from = this.startFrom(bus, found.split, ts[0]);
    ts.forEach((x, k) => {
      const d = k + 1 < ts.length ? this.dirTo(x, ts[k + 1]) : rg.rowD;
      this.place('conv', x, d);
      this.info.set(x, { bus, inD: this.dirTo(k ? ts[k - 1] : from, x), outD: d, kind: 'ring' });
    });
    for (const [k, i, d] of rg.parts) { this.place(k, i, d); this.info.set(i, { bus, kind: 'ring' }); }
    way.path.forEach((x, k) => {
      const next = k + 1 < way.path.length ? way.path[k + 1] : way.into;
      this.place('conv', x, this.dirTo(x, next));
      this.info.set(x, { bus, kind: 'ring' });
    });
    this.noBelt.add(rg.keep[3]);
    c.ring = rg;
    this.rings++;
    return 'ok';
  }

  /**
   * Breadth-first search for a belt from tile `from` (itself the first tile) over free floor to a
   * tile u where target(u) gives the tile it should point into (or -1). Returns { path, into } or null.
   */
  route(from, target, avoid) {
    const n = this.s.tiles.length, prev = new Int32Array(n).fill(-2);
    prev[from] = -1;
    const q = [from];
    for (let k = 0; k < q.length; k++) {
      const u = q[k], into = target(u);
      if (into >= 0) {
        const path = [];
        for (let x = u; x !== -1; x = prev[x]) path.unshift(x);
        return { path, into };
      }
      for (let e = 0; e < 4; e++) {
        const v = this.nb(u, e);
        if (v < 0 || prev[v] !== -2 || !this.beltOk(v) || avoid.has(v)) continue;
        prev[v] = u; q.push(v);
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ wanting
  /**
   * Building on anchor tile ai should get `supply`. Razor Wire (for fence posts only) comes from the
   * Barb Bender of the cell that wires that post's wall: the nearest cell not wiring a wall yet (else
   * the nearest). Anything else from the nearest cell's main bus. This switches the machine on and
   * puts the building on the bus. Asking twice does nothing.
   */
  want(ai, supply) {
    if (!this.wanted.has(ai)) this.wanted.set(ai, new Set());
    this.wanted.get(ai).add(supply);
    const wire = supply === 'wire';
    let c = null;
    if (wire) {
      const x = this.fenceOf.get(ai);
      if (x === undefined) return; // (wire only for fence posts)
      c = this.fenceCell.get(x);
      if (!c) {
        let bd = Infinity;
        const busy = new Set(this.fenceCell.values());
        for (const free of [true, false]) {
          for (const cc of this.cells) if ((!free || !busy.has(cc)) && cc.dist[ai] >= 0 && cc.dist[ai] < bd) { bd = cc.dist[ai]; c = cc; }
          if (c) break;
        }
        if (!c) return;
        this.fenceCell.set(x, c);
      }
    } else {
      c = this.cells.find((x) => x.main.served.has(ai) || x.main.pending.includes(ai) || x.main.failed.has(ai));
      if (!c) {
        let bd = Infinity;
        for (const x of this.cells) if (x.dist[ai] >= 0 && x.dist[ai] < bd) { bd = x.dist[ai]; c = x; }
      }
    }
    if (!c) return;
    const sl = c.slots.find((x) => x.supply === supply);
    if (!sl) return;
    sl.on = true;
    const bus = wire ? c.wire : c.main;
    if (!bus.served.has(ai) && !bus.pending.includes(ai) && !bus.failed.has(ai)) bus.pending.push(ai);
  }

  /** Every building served, with the supplies it is meant to get that reach it: Map ai -> Set. */
  servedMap() {
    const m = new Map();
    for (const c of this.cells) {
      for (const bus of [c.main, c.wire]) {
        for (const ai of bus.served.keys()) {
          if (!m.has(ai)) m.set(ai, new Set());
          for (const sl of c.slots) if (sl.built && (sl.supply === 'wire') === bus.wire && (this.wanted.get(ai) || new Set()).has(sl.supply)) m.get(ai).add(sl.supply);
        }
      }
    }
    return m;
  }

  // ------------------------------------------------------------------ building
  cmd(c) {
    const r = applyCommand(this.s, this.pid, c);
    if (r.ok && c.c === 'place') this.log.parts[c.k] = (this.log.parts[c.k] || 0) + 1;
    if (r.ok && c.c === 'remove' && this.log.parts[this.lastRemoved]) this.log.parts[this.lastRemoved]--;
    return r.ok;
  }
  cash() { return this.s.players[this.pid].cash; }
  price(k) { return buildPrice(this.s, k); }
  place(k, i, d) { return this.cmd({ c: 'place', k, x: i % this.s.w, y: (i / this.s.w) | 0, d, f: 1 }); }
  take(i) {
    const p = this.s.back[i];
    this.lastRemoved = p && p.k;
    return this.cmd({ c: 'remove', x: i % this.s.w, y: (i / this.s.w) | 0, f: 1 });
  }

  /**
   * The next machine of `stages` (or `wstages`) on cell c's main (or wire) bus: a BOGO Machine goes in
   * with the Bundler after it, the pair in place of two belts in a straight line; a Bundler alone in
   * place of one. They go on the first straight run downstream of the last ones (from the bus's
   * second tile: its first is fed by the machines), not its last tile (where it goes on), preferring
   * a run with no security over it (a building takes nothing from a tile that is not a belt).
   * 'ok', 'cash' or 'none' (nothing left to put in, or no room yet: tried again later).
   */
  stage(c, wire = false) {
    const s = this.s, list = wire ? this.wstages : this.stages, bus = wire ? c.wire : c.main;
    const n = wire ? c.wstaged : c.staged;
    if (!c.slots[wire ? 2 : 0].built || n >= list.length) return 'none';
    const kinds = list[n] === 'bogo' && list[n + 1] === 'bundle' ? ['bogo', 'bundle'] : [list[n]];
    const cost = kinds.reduce((m, k) => m + this.price(k) - this.price('conv'), 0);
    if (this.cash() < cost) return 'cash';
    const chain = bus.tiles;
    const ok = (t) => {
      const p = s.back[t], inf = this.info.get(t);
      return p && p.k === 'conv' && inf && inf.inD === inf.outD && !inf.end && (!inf.kind || inf.kind === 'prefix');
    };
    let best = -1;
    for (let i = Math.max(1, (wire ? c.wlast : c.last) + 1 || 1); i + kinds.length < chain.length; i++) {
      const run = chain.slice(i, i + kinds.length), d = this.info.get(run[0])?.outD;
      if (!run.every((t, j) => ok(t) && this.info.get(t).outD === d && (!j || this.dirTo(run[j - 1], t) === d))) continue;
      if (!run.some((t) => hatchOver(s, t) >= 0)) { best = i; break; }
      if (best < 0) best = i;
    }
    if (best < 0) return 'none';
    const run = chain.slice(best, best + kinds.length);
    kinds.forEach((k, j) => {
      const inf = this.info.get(run[j]);
      this.place(k, run[j], inf.outD);
      inf.kind = 'stage';
    });
    if (wire) { c.wstaged += kinds.length; c.wlast = best + kinds.length - 1; } else { c.staged += kinds.length; c.last = best + kinds.length - 1; }
    this.log.staged += kinds.length;
    return 'ok';
  }

  /**
   * Does what it can afford, cell by cell: the hub (a Splitter, where there is one), a machine for
   * each supply wanted with its bus's prefix, then the buses out to each building waiting.
   * Stops at the first thing it cannot pay for, so cash is not spread thinly.
   */
  work() {
    for (const c of this.cells) {
      if (!c.slots.some((sl) => sl.on)) continue;
      if (c.split && !c.built) {
        if (this.cash() < this.price('split')) return;
        this.place('split', c.H, c.F);
      }
      c.built = true;
      for (const sl of c.slots) {
        if (!sl.on || sl.built) continue;
        const wire = sl.supply === 'wire';
        // The main bus's prefix and bin come with its first machine; the wire bus's with the Bender.
        const first = !wire && !c.slots.some((x) => x.built && x.supply !== 'wire');
        const belts = wire ? c.wpre.length : first ? c.prefix.length : 0;
        const cost = this.price(MACHINE[sl.supply]) + belts * this.price('conv') + (first ? this.price('bin') : 0);
        if (this.cash() < cost) return;
        this.place(MACHINE[sl.supply], sl.tile, sl.d);
        // (Prefix belts are `kind` prefix: never crossed by an Overpass, since a stage goes there.)
        if (wire) {
          c.wpre.forEach((t, n) => {
            this.place('conv', t, RIGHT(c.F));
            this.info.set(t, { bus: c.wire, inD: RIGHT(c.F), outD: RIGHT(c.F), fixed: true, kind: 'prefix', end: n === c.wpre.length - 1 });
          });
        }
        if (first) {
          c.prefix.forEach((t, n) => {
            this.place('conv', t, c.F);
            this.info.set(t, { bus: c.main, inD: c.F, outD: c.F, fixed: true, kind: 'prefix', end: n === c.prefix.length - 1 });
          });
          this.place('bin', c.main.binAt, 0);
        }
        sl.built = true;
        // (The ring player: room for a ring kept near the first drops' belts from the start.)
        if (first && this.ring && (this.ringPlans | 0) < (this.ring.most ?? 2)) {
          c.ringPlan = this.planRing(c, this.ring, c.main.binAt);
          if (c.ringPlan) {
            this.ringPlans = (this.ringPlans | 0) + 1;
            for (const i of [...c.ringPlan.parts.map((q) => q[1]), ...c.ringPlan.keep]) this.cellTiles.add(i);
          }
        }
      }
      for (const bus of [c.main, c.wire]) {
        if (!c.slots.some((sl) => sl.built && (sl.supply === 'wire') === bus.wire)) continue;
        while (bus.pending.length) {
          const ai = bus.pending[0];
          const b = this.s.grid[ai];
          if (!b || b.part !== undefined) {
            // Not standing (wrecked, or not built yet): try the others first.
            if (bus.pending.length > 1) bus.pending.push(bus.pending.shift());
            break;
          }
          const r = this.extend(bus, ai);
          if (r === 'cash') return;
          bus.pending.shift();
          if (r !== 'ok') {
            bus.failed.add(ai);
            this.log.failed++;
            this.log.why[r] = (this.log.why[r] || 0) + 1;
            if (process.env.BACKDEBUG) console.log('no line to', b.k, ai % this.s.w, (ai / this.s.w) | 0, 'from drop', c.drop % this.s.w, (c.drop / this.s.w) | 0, r, 'event', this.s.wave);
          }
        }
      }
    }
  }

  /**
   * (The ring player.) One more ring, beside the busiest main bus that has none and has `ring.after`
   * brand machines (default all). 'ok', 'cash' (wait), 'later' (no bus ready yet) or 'none'.
   */
  addOneRing() {
    if (!this.ring) return 'none';
    const ready = this.cells.filter((c) => c.slots[0].built && !c.ring && !c.noRing);
    const list = ready.filter((c) => c.staged >= (this.ring.after ?? this.stages.length)).sort((a, b) => b.main.served.size - a.main.served.size);
    for (const c of list) {
      const r = this.addRing(c);
      if (r !== 'none') return r;
      c.noRing = true;
    }
    return ready.length ? 'later' : 'none';
  }

  /**
   * Whether Back tile t carries a bus like `bus` (main, or this very wire bus) where a building over
   * it can take from it: a belt (an Overpass's top lane is not kept track of, so not counted).
   */
  busUnder(t, bus) {
    const p = this.s.back[t], inf = this.info.get(t);
    if (!p || !inf || p.k !== 'conv') return false;
    return bus.wire ? inf.bus === bus : !inf.bus.wire;
  }

  /**
   * Lays bus on to run under building ai (a main bus ends in a bin; a wire bus is a dead end).
   * 'ok', 'cash' (waits), or why there is no way.
   */
  extend(bus, ai) {
    const s = this.s, b = s.grid[ai];
    const tiles = footprint(s, b.k, ai % s.w, (ai / s.w) | 0, b.d | 0) || [ai];
    // Over such a bus already (for a main bus, this one or another drop's): served as it stands.
    for (const t of tiles) if (this.busUnder(t, bus)) { bus.served.set(ai, t); return 'ok'; }
    const goal = new Map();
    for (const t of tiles) if ((bus.wire ? this.wireOk(t) : this.beltOk(t)) || t === bus.binAt) goal.set(t, { I: -1 });
    if (!goal.size) return 'nothing free under it';
    // On from the end of the bus; failing that, a branch from a Splitter put into a straight stretch.
    const found = this.search(bus, goal, false) || this.search(bus, goal, true);
    if (!found) return 'no way';
    const { path, binAt, split } = found;
    const bin = binAt >= 0;
    let cost = (bin ? this.price('bin') : 0) + (split >= 0 ? this.price('split') : 0);
    for (const p of path) cost += this.price(p.over ? 'over' : 'conv');
    if (this.cash() < cost) return 'cash';
    const ts = path.map((p) => p.t);
    const last = ts[ts.length - 1];
    const from = this.startFrom(bus, split, ts[0]);
    for (let n = 0; n < ts.length; n++) {
      const x = ts[n];
      const next = n + 1 < ts.length ? ts[n + 1] : binAt;
      const inD = this.dirTo(n > 0 ? ts[n - 1] : from, x);
      const d = next >= 0 ? this.dirTo(x, next) : this.deadEnd(x, inD);
      if (path[n].over) { this.cross(x); continue; }
      this.place('conv', x, d);
      this.info.set(x, { bus, inD, outD: d });
      if (split < 0) bus.tiles.push(x);
    }
    this.info.get(last).end = true;
    if (bin) this.place('bin', binAt, 0);
    if (split < 0) bus.binAt = binAt;
    bus.served.set(ai, last);
    return 'ok';
  }

  /**
   * The way the last belt of a wire bus (a dead end) points, arriving along inD: on if it can,
   * else to a side; at a wall, or at a free tile then kept clear of belts, so nothing takes from it.
   */
  deadEnd(x, inD) {
    for (const e of [inD, LEFT(inD), RIGHT(inD)]) {
      const t = this.nb(x, e);
      if (t < 0 || this.wall(t)) return e;
      if (this.free(t)) { this.noBelt.add(t); return e; }
    }
    return inD;
  }

  /** Crosses another bus's straight belt on tile x with an Overpass. */
  cross(x) {
    this.place('over', x, 0); // (a part laid on a plain belt replaces it, keeping its items)
    this.info.get(x).kind = 'over';
    this.log.crossings++;
  }

  /**
   * Gets ready to lay a new stretch whose first tile is t0: with a Splitter (a branch) on tile
   * `split`, or else from the end of the bus (its bin taken up, its last belt turned toward t0).
   * Returns the tile the new stretch is fed from.
   */
  startFrom(bus, split, t0) {
    if (split >= 0) {
      // The Splitter takes the belt's place, facing the way it ran; its far side must stay empty.
      const inf = this.info.get(split);
      this.place('split', split, inf.outD);
      inf.kind = 'split';
      const far = this.nb(split, BACKW(this.dirTo(split, t0)));
      if (far >= 0) this.noBelt.add(far);
      this.log.branches++;
      return split;
    }
    const from = bus.tiles[bus.tiles.length - 1];
    if (bus.binAt >= 0) this.take(bus.binAt);
    const d0 = this.dirTo(from, t0);
    this.place('conv', from, d0); // (a belt laid on a belt only turns it)
    const inf = this.info.get(from);
    inf.outD = d0;
    inf.end = false;
    return from;
  }

  /**
   * Breadth-first search for a new stretch of `bus` to any tile of `goal` (with, on a main bus, a
   * free tile beside it for the bin, unless noBin): from the tiles beside the bus's end (`branch`
   * false), or from the free tiles beside any straight belt of the bus or its branches, where a
   * Splitter would go (true). Steps over free floor (the end's bin's tile counts as free); may jump
   * across another bus's straight belt, at right angles, with an Overpass.
   * Returns { path: [{t, over}], binAt (-1 on a wire bus), split (the Splitter's tile, or -1) }, or null.
   */
  search(bus, goal, branch, noBin = false, seedOk = null) {
    const s = this.s, n = s.tiles.length;
    const from = new Int32Array(n).fill(-2), over = new Uint8Array(n), seed = new Map();
    const mine = (x) => !branch && (x === bus.binAt || x === bus.next);
    const ok = (x) => (bus.wire ? this.wireOk(x) : this.beltOk(x)) || mine(x);
    const straight = (inf) => inf && !inf.fixed && !inf.end && !inf.kind && inf.inD === inf.outD;
    const q = [];
    if (!branch) {
      const end = bus.tiles[bus.tiles.length - 1];
      const inf = this.info.get(end);
      for (let e = 0; e < 4; e++) {
        // (Not back the way the bus came in.)
        if (inf && inf.inD !== undefined && e === BACKW(inf.inD)) continue;
        const x = this.nb(end, e);
        if (x < 0 || !ok(x)) continue;
        from[x] = -1; q.push(x);
      }
    } else {
      for (const [S, inf] of this.info) {
        if (inf.bus !== bus || !straight(inf) || !s.back[S] || s.back[S].k !== 'conv' || (seedOk && !seedOk(S))) continue;
        for (const e of [LEFT(inf.outD), RIGHT(inf.outD)]) {
          const x = this.nb(S, e), y = this.nb(S, BACKW(e));
          if (x < 0 || from[x] !== -2 || !ok(x)) continue;
          // (The Splitter's other side: empty or a wall; anything there might take from it.)
          if (y >= 0 && s.back[y]) continue;
          from[x] = -1; seed.set(x, S); q.push(x);
        }
      }
    }
    for (let k = 0; k < q.length; k++) {
      const u = q[k];
      if (goal.has(u)) {
        const path = [];
        let x = u;
        for (; ; x = from[x]) { path.unshift({ t: x, over: !!over[x] }); if (from[x] === -1) break; }
        const split = branch ? seed.get(x) : -1;
        if (bus.wire || noBin) return { path, binAt: -1, split };
        const on = new Set(path.map((p) => p.t));
        // Somewhere beside it for the bin: free, not on the new stretch.
        for (let e = 0; e < 4; e++) {
          const z = this.nb(u, e);
          if (z < 0 || on.has(z) || !ok(z)) continue;
          return { path, binAt: z, split };
        }
      }
      for (let e = 0; e < 4; e++) {
        const v = this.nb(u, e);
        if (v < 0 || from[v] !== -2) continue;
        if (ok(v)) { from[v] = u; q.push(v); continue; }
        // A jump: v another bus's straight belt at right angles, w beyond it free. (A wire lane may be
        // crossed: it runs north-south, so it is the Overpass's top lane, and its posts still reach it.)
        const inf = this.info.get(v);
        const p = s.back[v];
        const crossable = inf && !inf.end && !inf.kind && inf.inD === inf.outD && (!inf.fixed || inf.lane);
        if (!crossable || !p || p.k !== 'conv' || (inf.outD & 1) === (e & 1)) continue;
        const w = this.nb(v, e);
        if (w < 0 || from[w] !== -2 || !ok(w)) continue;
        from[v] = u; over[v] = 1;
        from[w] = v; q.push(w);
      }
    }
    return null;
  }
}
