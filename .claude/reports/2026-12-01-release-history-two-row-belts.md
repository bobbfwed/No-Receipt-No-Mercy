# Release history for players, and belts with two rows (release 0.4.03)

Date: 2026-12-01. Two requests in one session: a release history in the README with a changelog behind it, and belts in The Back that carry two rows of items. Both are in the push that carries this report, as release 0.4.03.

## Needs your attention

- **Belt items are drawn smaller now, and you should judge the size in play.** To fit two rows side by side, items on a belt are drawn at 65% of their old size, and when zoomed far out they become coloured dots. They are readable in the screenshots, but this is a matter of taste. The two numbers to change are `BELT_K` and `DOT_ZOOM` in `src/render/back.js`.
- **I chose the row rules from your description.** The main ones: whatever stands beside a belt loads the row on its own side; a belt joining from the side squeezes both its rows onto the near row; from directly behind, an item goes on the row with more room; where a belt ends in a machine, Dumbwaiter, Splitter or bin, its rows take turns. The full list is in `PLAN.md`, "Version 0.4.03".
- **Saved games from 0.4.01 and 0.4.02 still load.** Their belts start with an empty second row. Before this, a change of this kind threw old saves away.
- **The 0.4.02 changelog headline says friends on the same home network can now join each other.** `PLAN.md` records that as expected but not yet tried on two real devices. Reword it if the relay turns out not to work.
- **Commits made by the workers are credited to Claude Opus 5.5**, because Opus wrote them; the two I made are credited to Claude Fable 5.2. All are authored as `bobbfwed`.
- Not checked: the phone layout tool (`node tools/layout.mjs`) was not re-run. The Belt's card in the build bar is a few lines longer than before.

## Outline

### 1. Belts in The Back now carry two rows of items, at the same speed

- Each belt tile has a left row and a right row, three items each, so six a tile instead of three. No tuning number and no price changed.
- Unpaid Interns reach both rows and take the front-most item the thing in front of them has room for. When both rows are level they alternate, so neither material is starved.
- The Overpass carries two rows each way. The Splitter keeps one hand, which is still faster than a full belt.
- Screenshots:
  - [A belt fed from both sides, and a corner](img/0.4.03/rows-two-sided-feed.png): the Spite Still north of the belt loads the north row, the Cola Cannery south of it loads the south row, and the rows stay on their sides round the corner.
  - [Merges and corners](img/0.4.03/rows-corner-merge.png), [Overpass and Splitter](img/0.4.03/rows-overpass-splitter.png), [Intern taking from the far row](img/0.4.03/rows-intern-far-row.png).
  - [The demo game showing The Back](img/0.4.03/rows-demo-game.png), [furthest zoom out](img/0.4.03/rows-zoomed-out.png), [handbook text](img/0.4.03/rows-handbook-belt.png).

### 2. The rule change was reviewed independently and no defect was found

- A reviewer checked the committed change against the rules I set. It ran randomized trials on many generated layouts against its own model of the rules: no item was lost, created, moved twice or put on the wrong row, and the host's and a client's checksums always matched.
- Its only required fixes were texts that still said "three items to a tile"; those are fixed. It listed five untested cases; tests for all five were added and passed without exposing a bug.
- Balance (`node tools/balance.mjs --table`) is essentially unchanged: for one player on Normal, the "keen" bot went from 14.3 to 13.8 events and the others did not move. Nothing was retuned.
- Speed of the factory step on the largest store with 3,840 belt tiles: 0.09 ms a tick before, about 0.20 ms with both rows full (twice the items).

### 3. The README has a release history, and a new changelog sits behind it

- `CHANGELOG.md` (new, top of the repository) lists all 41 releases from 0.1.01 to 0.4.03, newest first, grouped by version. Each has one bold sentence naming its one or two key features and a few plain bullets, written for players.
- The README's new "Release history" section shows one line per release. Version 0.4 is open; 0.3, 0.2 and 0.1 are click-to-open. It links to the changelog.
- The README list is generated from the changelog by `node tools/readme.mjs`, so the two cannot disagree.

### 4. Future releases are held to this by a rule and by tests

- `CLAUDE.md` now says: in the commit that raises `RELEASE`, add the release to `CHANGELOG.md` (heading, one bold sentence, a few bullets, plain wording), then run `node tools/readme.mjs`.
- Tests fail if the current version has no changelog entry, if the entries are out of order, or if the README list is stale.

### 5. Housekeeping

- Release 0.4.02 had been pushed without its git tag; I added `v0.4.02` on that commit. `v0.4.03` is on the last commit of this push.
- The demo layout (`/?demo=1`) now feeds one belt from both sides, and its showcase ring shows the 16 real supply and brand pairs (it still held Duct Tape, removed in 0.4.01).

## Test results

- `node --test`: 751 tests, 751 pass, 0 fail (run after the last code commit).
- `node tools/readme.mjs`: "README.md was already up to date".
- One speed test in `test/back.test.js` failed once under heavy machine load during the work and passed on every other run.

## What changed (files)

- New: `CHANGELOG.md`, `test/changelog.test.js`, `test/rows.test.js`, pictures in `.claude/reports/img/0.4.03/`.
- Rules: `src/sim/back.js`, `src/sim/index.js`, `src/sim/state.js` (comment), `src/net/session.js`, `src/content/director.js`, `src/version.js` (RELEASE 3).
- Drawing: `src/render/back.js`, `src/render/buildings.js`, `src/render/glide.js`. Demo: `src/sim/demo.js`.
- Text: `src/sim/constants.js` (descriptions only), `src/content/help.js`, `src/content/facts.js`, `src/tutorial/lessons.js`.
- Tools and tests: `tools/readme.mjs`, `tools/render-perf/scene.html`, `test/back.test.js`, `test/line.test.js`, `test/readme.test.js`.
- Documents: `README.md`, `CLAUDE.md`, `PLAN.md`, `docs/architecture.md`.

## How to verify

1. Open the README on GitHub and check the "Release history" section folds and opens, and its link to the changelog works.
2. Once GitHub Pages has updated, the menu should show 0.4.03.
3. Locally: `node tools/serve.mjs`, open `http://localhost:5173/?demo=1`, press Tab for The Back, and watch the belt fed from both sides and the Interns taking from both rows.
4. `node --test`.

## Suggested next steps

- Play a session and decide whether belt items are big enough; adjust `BELT_K` if not.
- Try the 0.4.02 relay on two real devices on the same network, still open from the last release.
- Run `node tools/layout.mjs` to check the longer Belt card on a phone.

## Addendum, same day: items keep their row (after the first push of 0.4.03)

The owner corrected one rule: an item must stay on its side even when the other row has room, so a player can run Bottled Spite down one side and Rage Cola down the other. The version stays 0.4.03 on his instruction, and the `v0.4.03` tag stays on the first push.

- The rule "from directly behind, the item goes on the row with more room" is gone.
- A Splitter and an Unpaid Intern put each item back on the row it came from, and wait if that row is full.
- A machine, Rebrander or Returns Drop pointing straight into a belt loads the left row only. Loading from beside a belt is unchanged (the near row).
- A new end-to-end test runs Spite on one side and Cola on the other round a corner, through a Splitter, across an Overpass and past an Intern for 150 seconds of game time: no row ever held both.
- `node --test`: 758 tests, 758 pass, 0 fail. Balance figures are unchanged. The handbook, build bar text, contract, plan and the 0.4.03 changelog entry are updated.
- Commits `a93006e` and `ddf24d1`, not pushed. When pushed, the published site changes behaviour under the same version number.

## Who did what

Conductor: Claude Fable 5.2 (scope, the row rules, briefs, checking, this report, the `CLAUDE.md` rule). Workers: scout on Haiku (fact finding); three workers on Opus 5.5 (changelog and README; belt rules and extra tests; drawing, text and demo); reviewer on Opus (the rule change). No `fable-specialist` run.
