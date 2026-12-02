// Tests that CHANGELOG.md (written by hand, the one place a release is described) is in the shape
// tools/readme.mjs reads, that it has an entry for the version the game shows, and that the
// README's release history carries it. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseChangelog } from '../tools/readme.mjs';
import { versionText } from '../src/version.js';

const changelog = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const nums = (v) => v.split('.').map(Number);
const newer = (a, b) => { const [x, y] = [nums(a), nums(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

test('CHANGELOG.md parses, and every release has a date and a headline', () => {
  const bigs = parseChangelog(changelog);
  assert.ok(bigs.length >= 4, 'versions 0.1 to 0.4 at least');
  for (const b of bigs) {
    assert.ok(b.description.length > 20, `Version ${b.version} has a description`);
    assert.ok(b.releases.length > 0, `Version ${b.version} has releases`);
    for (const r of b.releases) {
      assert.match(r.date, /^\d{1,2} [A-Z][a-z]+ \d{4}$/, `${r.version}: date`);
      assert.ok(!Number.isNaN(Date.parse(r.date)), `${r.version}: "${r.date}" is a real date`);
      assert.ok(r.headline.length > 10, `${r.version}: headline`);
    }
  }
});

test('the version the game shows is the newest entry in CHANGELOG.md', () => {
  const first = parseChangelog(changelog)[0].releases[0];
  assert.equal(first.version, versionText(),
    `CHANGELOG.md's newest entry is ${first.version}, but the game is ${versionText()}: add the release to CHANGELOG.md (newest first), then run "node tools/readme.mjs"`);
});

test('releases are newest first, each under its own big version, with no number twice', () => {
  const bigs = parseChangelog(changelog);
  const all = bigs.flatMap((b) => b.releases);
  for (let i = 1; i < all.length; i++) assert.ok(newer(all[i - 1].version, all[i].version), `${all[i - 1].version} comes before ${all[i].version}`);
  for (let i = 1; i < all.length; i++) assert.ok(Date.parse(all[i - 1].date) >= Date.parse(all[i].date), `${all[i - 1].version} is no older than ${all[i].version}`);
  for (const b of bigs) for (const r of b.releases) assert.ok(r.version.startsWith(`${b.version}.`), `${r.version} sits under "Version ${b.version}"`);
  // (newer() above already rules out a number listed twice, and big versions out of order.)
  assert.equal(new Set(all.map((r) => r.version)).size, all.length);
  // The tagged releases are all there.
  for (const v of ['0.3.03', '0.3.04', '0.4.00', '0.4.01', '0.4.02']) assert.ok(all.some((r) => r.version === v), v);
});

test("the README's release history has the current version and links to the changelog", () => {
  assert.ok(readme.includes(`- **${versionText()}** (`), `README.md has no line for ${versionText()}: run "node tools/readme.mjs"`);
  assert.ok(readme.includes('](CHANGELOG.md)'), 'README.md links to CHANGELOG.md');
  // The current big version is open; every older one is folded.
  const bigs = parseChangelog(changelog);
  assert.ok(readme.includes(`### Version ${bigs[0].version}\n${bigs[0].description}`));
  for (const b of bigs.slice(1)) assert.ok(readme.includes(`<summary><b>Version ${b.version}</b>: ${b.description}`), `Version ${b.version} folded`);
});

test('a changelog in the wrong shape is refused, naming the place', () => {
  const ok = '# Changelog\n\nIntro.\n\n## Version 1.2\n\nWhat 1.2 is about.\n\n### 1.2.01 - 1 December 2026\n\n**The headline.**\n\n- A change.\n';
  const bigs = parseChangelog(ok);
  assert.deepEqual(bigs, [{ version: '1.2', description: 'What 1.2 is about.', releases: [{ version: '1.2.01', date: '1 December 2026', headline: 'The headline.' }] }]);
  // A release without its bold headline line.
  assert.throws(() => parseChangelog(ok.replace('**The headline.**', 'The headline.')), /release 1\.2\.01 has no bold headline/);
  assert.throws(() => parseChangelog(ok.replace('**The headline.**\n\n- A change.\n', '')), /release 1\.2\.01 has no bold headline/);
  assert.throws(() => parseChangelog(ok + '\n### 1.2.00 - 30 November 2026\n\n- No headline.\n'), /release 1\.2\.00 has no bold headline/);
  // A heading not in the shape (an em dash, a missing date, a word for a number).
  assert.throws(() => parseChangelog(ok.replace(' - 1 December', ' — 1 December')), /heading "### 1\.2\.01/);
  assert.throws(() => parseChangelog(ok.replace(' - 1 December 2026', '')), /does not match/);
  assert.throws(() => parseChangelog(ok.replace('## Version 1.2', '## Version one')), /does not match/);
  // A big version with no sentence saying what it is about.
  assert.throws(() => parseChangelog(ok.replace('What 1.2 is about.\n\n', '')), /Version 1\.2 has no description/);
  // A release before any big version.
  assert.throws(() => parseChangelog('# Changelog\n\n### 1.2.01 - 1 December 2026\n\n**H.**\n'), /before any "## Version"/);
});
