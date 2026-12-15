// Keeps the parts of README.md that change as the game grows up to date: the version number, the
// list of store designs with a picture of each, The Back's parts and supplies (0.4), and the list
// of shoppers with pictures and what they do. The text comes from the game's own data, so the
// README cannot drift from the game. The one exception is the release history: its one line per
// release comes from CHANGELOG.md, which is written by hand and is the only place a release is
// described (parseChangelog below reads it).
//
//   node tools/readme.mjs           rewrite those parts of README.md
//   node tools/readme.mjs --shots   also retake the pictures in docs/img/ first (the dev server
//                                   must be running: node tools/serve.mjs). Do this when a map
//                                   design or a shopper's drawing changes, or one is added.
//
// test/readme.test.js fails if README.md is out of date, so run this after every change to
// src/version.js, CHANGELOG.md, the maps, The Back or the shoppers.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAP_DESIGNS, MAP_SIZES, SHOPPERS, BUILD, TUNE, BACK, mapSize } from '../src/sim/index.js';
import { SHOPPER_HELP, SUPER_HELP, BOSS_HELP, BACK_HOW } from '../src/content/help.js';
import {
  SHOPPER_ORDER, SECURITY_ORDER, BACK_ORDER, shopperFacts, bossFacts, fmt, paceText, edgeText, releaseText,
  supplyFacts, tierFacts, payText, howItWorks,
} from '../src/content/facts.js';
import { versionText } from '../src/version.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://bobbfwed.github.io/No-Receipt-No-Mercy/';

/** The generated parts of the README, by name. Each goes between `<!-- gen:name -->` markers. */
export function generated() {
  // The opening line of the README: the one place the play link is given at the top.
  const version = `**Play version ${versionText()} now: ${SITE}** (nothing to install; works in a browser on a computer, a tablet or a phone).`;

  const maps = [
    'The host picks a design and a size before the game starts. Each player gets his own shopper entrance. The store\'s walls and shelves go all the way down, so The Back under it has the same shape, with the Returns Drops where the store put them.',
    '',
    ...Object.entries(MAP_DESIGNS).flatMap(([k, d]) => [`### ${d.name}`, d.desc, '', `![${d.name}](docs/img/map-${k}.png)`, '']),
    // (Two designs have plots of their own: the Back Passage's is taller, to stack up more
    // corridors, and the Strip Mall's bigger, as the middle of it is car park.)
    `| Size | Most designs | ${MAP_DESIGNS.corridors.name} | ${MAP_DESIGNS.horseshoe.name} | Suits |`,
    '|---|---|---|---|---|',
    ...Object.entries(MAP_SIZES).map(([k, z]) => {
      const [c, m] = ['corridors', 'horseshoe'].map((d) => mapSize(d, k));
      return `| ${z.name} | ${z.w} x ${z.h} | ${c.w} x ${c.h} | ${m.w} x ${m.h} | ${z.players ? `${z.players} player${z.players > 1 ? 's' : ''}` : 'the original; cramped'} |`;
    }),
  ].join('\n');

  const shoppers = [
    `Patience is what security wears down; when it runs out the shopper storms off and gets no refund. The numbers are for the first sales event at Normal difficulty; patience grows every event. Each picture shows the ordinary shopper and its super version, which turns up later and takes a double refund. The boss, last in the list, walks in with the crowd every ${TUNE.bossEvery}th sales event. ${paceText()}`,
    '',
    '| | Shopper |',
    '|---|---|',
    ...SHOPPER_ORDER.map((k) => {
      const f = shopperFacts(k), help = SHOPPER_HELP[k];
      // (An img tag, not Markdown, so the picture keeps a fixed width inside the table.)
      return `| <img src="docs/img/shopper-${k}.png" alt="${f.name} and ${f.superName}" width="200"> | **${f.name}** · ${f.releaseOnly ? `Midnight Release events only (from sales event ${f.first})` : `from sales event ${f.first}`} · patience ${fmt(f.hp)}, speed ${fmt(f.speed)}, refund $${f.refund}<br>${help.trick}${f.releaseOnly ? `<br>${releaseText()}.` : ''}${edgeText(k) ? `<br>${edgeText(k)}` : ''}<br>**Beat it with:** ${help.beat}<br>**Super: ${f.superName}** (from sales event ${f.superFrom}). ${SUPER_HELP[k]} |`;
    }),
    // The boss is not one of SHOPPERS: he has a row of his own, last.
    (() => {
      const b = bossFacts();
      const ranks = b.titles.map((t) => `${t.title} (event ${t.from}${t.tier === b.titles.length ? ' on' : ''})`).join(', ');
      return `| <img src="docs/img/shopper-boss.png" alt="The boss, ${b.name}" width="200"> | **${b.name}** (the boss) · every ${b.every}th sales event · patience ${fmt(b.hp)}, more for each rank, speed ${fmt(b.speed)}, refund $${b.refund} times his rank<br>${BOSS_HELP.trick}<br>Every ${fmt(b.pepEvery)} seconds his pep talk gives every shopper within ${fmt(b.pepRange)} tiles ${Math.round(b.pepHeal * 100)}% of their patience back. If he reaches a till he counts as ${b.refunds} refunds; if he storms out the store gets a bounty of $${TUNE.bossBounty} times his rank.<br>**Beat him with:** ${BOSS_HELP.beat}<br>**Ranks:** ${ranks}. |`;
    })(),
  ].join('\n');

  // The Back (0.4): the floor under the shop, its parts and the supplies it makes.
  const price = (k) => (k === 'drop' ? 'put down by the store' : `${BUILD[k].cost}`);
  const tiers = tierFacts();
  const back = [
    `Under the shop is **The Back** (Tab switches floors). Nothing down there gets in a shopper's way. Returns Drops, set into the store's walls, pillars and shelving, cough up returned junk; belts carry it to machines that turn it into supplies; more belts carry those under the security buildings, which take what they can use straight off a belt passing under them, and an Unpaid Intern hands them up to security over or beside him. Neither floor blocks the other. Security works as built until it is stocked, and better while it is, and every supply is used up as the building works. The Back makes no money, bar a Clearance Bin's pennies for leftovers. ${payText()}`,
    '',
    '| Part | Price | What it does |',
    '|---|---|---|',
    ...BACK_ORDER.map((k) => `| **${BUILD[k].name}** | ${price(k)} | ${BACK_HOW[k].does} |`),
    '',
    '| Supply | Made by | What it does upstairs |',
    '|---|---|---|',
    ...supplyFacts().map((s) => `| **${s.name}** | ${s.maker} | ${s.track === 'wire' ? 'Stops dads and walls off shoppers: a security building given a wire direction keeps everyone off its tiles and the ' + BACK.wireReach + ' beyond it that way while it holds wire' : `More ${s.gives}`} (${s.track === 'wire' ? 'every security building with a wire direction' : s.takers.length === SECURITY_ORDER.filter((k) => BUILD[k].hatch).length ? `every security building${SECURITY_ORDER.some((k) => !BUILD[k].hatch) ? ` but the ${SECURITY_ORDER.filter((k) => !BUILD[k].hatch).map((k) => BUILD[k].name).join(' and the ')}` : ''}` : s.takers.join(', ')}) |`),
    '',
    `Every supply comes in four brands. The machines make ${tiers[0].name}; a Bundler makes two of the same into one a brand up: ${tiers.slice(1).map((t, i) => `${t.name} in ${fmt(t.secs)} s from two ${tiers[i].name}`).join(', ')}. Two different items make one bundle holding both, each supply at the better of its brands, and a BOGO Machine turns one item into two, so a BOGO Machine straight into a Bundler puts a whole line up a brand. A better brand does more: Bottled Spite, Rage Cola and Extension Cord count as ${tiers.map((t) => `+${t.level}`).join(', ')} levels, and a unit of Razor Wire turns away ${tiers.map((t) => t.wire).join(', ')} dads.`,
  ].join('\n');

  // How the game works (0.4, stage 6), section by section: the Employee Handbook's first tab.
  const howto = howItWorks().map((s) => `**${s.title}.** ${s.text}`).join('\n\n');

  // The release history: one line a release, from CHANGELOG.md. The current big version is shown
  // open; older ones are folded so the list stays short. (GitHub needs the blank line after
  // </summary> for the list inside to be drawn as a list.)
  const line = (r) => `- **${r.version}** (${r.date}): ${r.headline}`;
  const [current, ...older] = parseChangelog(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'));
  const releases = [
    'One line for each release, newest first. For more about each one, see the [changelog](CHANGELOG.md).',
    '',
    `### Version ${current.version}`,
    current.description,
    '',
    ...current.releases.map(line),
    ...older.flatMap((b) => [
      '',
      '<details>',
      `<summary><b>Version ${b.version}</b>: ${b.description} (${b.releases.length} release${b.releases.length === 1 ? '' : 's'})</summary>`,
      '',
      ...b.releases.map(line),
      '',
      '</details>',
    ]),
  ].join('\n');

  return { version, howto, maps, back, shoppers, releases };
}

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';

/**
 * Reads CHANGELOG.md: the big versions in file order (newest first), each as
 * { version: '0.4', description, releases: [{ version: '0.4.02', date: '29 November 2026', headline }] }.
 * The description is the first paragraph under "## Version 0.4" (any later paragraph before the
 * first release is for the changelog's readers only); the headline is the bold line that opens a
 * release, without the bold. Throws, naming the place, when the file is not in that shape, so a
 * mistake in the changelog stops the README being written instead of showing up in it.
 */
export function parseChangelog(text) {
  const bigs = [];
  let big = null, rel = null, para = null;
  const endPara = () => {
    if (para && big && !rel && big.description === undefined) big.description = para.join(' ');
    para = null;
  };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const ln = raw.trimEnd();
    if (/^#+\s/.test(ln)) {
      if (!big && /^# /.test(ln)) continue; // the file's title
      endPara();
      if (rel && rel.headline === undefined) throw new Error(`CHANGELOG.md: release ${rel.version} has no bold headline line under its heading`);
      if (big && !rel && big.description === undefined && /^### /.test(ln)) throw new Error(`CHANGELOG.md: Version ${big.version} has no description sentence under its heading`);
      let m;
      if ((m = /^## Version (\d+\.\d+)$/.exec(ln))) {
        if (big && !big.releases.length) throw new Error(`CHANGELOG.md: Version ${big.version} has no releases`);
        big = { version: m[1], description: undefined, releases: [] };
        bigs.push(big);
        rel = null;
      } else if ((m = new RegExp(`^### (\\d+\\.\\d+\\.\\d{2}) - (\\d{1,2} (?:${MONTHS}) \\d{4})$`).exec(ln))) {
        if (!big) throw new Error(`CHANGELOG.md: release ${m[1]} comes before any "## Version" heading`);
        rel = { version: m[1], date: m[2], headline: undefined };
        big.releases.push(rel);
      } else {
        throw new Error(`CHANGELOG.md: the heading "${ln}" does not match "## Version 0.4" or "### 0.4.02 - 29 November 2026"`);
      }
      continue;
    }
    if (!big) continue; // the title and the opening paragraph
    if (!ln.trim()) { endPara(); continue; }
    if (rel) {
      if (rel.headline !== undefined) continue; // the release's list of changes
      const m = /^\*\*(.+)\*\*$/.exec(ln.trim());
      if (!m) throw new Error(`CHANGELOG.md: release ${rel.version} has no bold headline line under its heading (found "${ln.trim()}")`);
      rel.headline = m[1].trim();
    } else {
      (para ||= []).push(ln.trim());
    }
  }
  endPara();
  if (rel && rel.headline === undefined) throw new Error(`CHANGELOG.md: release ${rel.version} has no bold headline line under its heading`);
  if (!bigs.length) throw new Error('CHANGELOG.md has no "## Version" sections');
  for (const b of bigs) {
    if (b.description === undefined) throw new Error(`CHANGELOG.md: Version ${b.version} has no description sentence under its heading`);
    if (!b.releases.length) throw new Error(`CHANGELOG.md: Version ${b.version} has no releases`);
  }
  return bigs;
}

/** README text with the generated parts put in. */
export function fill(text) {
  let out = text;
  for (const [name, body] of Object.entries(generated())) {
    const re = new RegExp(`(<!-- gen:${name} -->)[\\s\\S]*?(<!-- /gen:${name} -->)`);
    if (!re.test(out)) throw new Error(`README.md has no <!-- gen:${name} --> ... <!-- /gen:${name} --> markers`);
    out = out.replace(re, (m, a, b) => `${a}\n${body}\n${b}`);
  }
  return out;
}

/** The pictures the README shows, as [file, page address, width, height]. */
export function pictures(base = 'http://localhost:5173') {
  return [
    ...Object.keys(MAP_DESIGNS).map((k) => [`docs/img/map-${k}.png`, `${base}/tools/render-harness.html?design=${k}&size=m&players=3&fitview=1&nostart=1&demo=0&route=1`, 1200, 660]),
    ...[...Object.keys(SHOPPERS), 'boss'].map((k) => [`docs/img/shopper-${k}.png`, `${base}/tools/portrait.html?k=${k}`, 340, 180]),
  ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--shots')) {
    fs.mkdirSync(path.join(root, 'docs/img'), { recursive: true });
    for (const [file, url, w, h] of pictures()) {
      execFileSync(process.execPath, [path.join(root, 'tools/realshot.mjs'), url, path.join(root, file), '1500', String(w), String(h)], { stdio: 'ignore' });
      console.log(`took ${file}`);
    }
  }
  const file = path.join(root, 'README.md');
  const before = fs.readFileSync(file, 'utf8');
  const after = fill(before);
  if (after !== before) { fs.writeFileSync(file, after); console.log('README.md updated'); } else console.log('README.md was already up to date');
}
