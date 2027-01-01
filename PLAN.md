# No Receipt, No Mercy: plan

This file lists only what is still open. Finished work was removed on 15 December 2026; the full earlier file, with every version's decisions and the numbers tried, is in git: `git show v0.5.00:PLAN.md`. Source comments that say "see PLAN.md, version X" mean that copy. Players' history: `CHANGELOG.md`. Rules: `docs/architecture.md`. Reports: `.claude/reports/`.

## Waiting for the owner's answer

1. **Hard: what should happen to it?** The owner asked on 15 December 2026 for Hard to be tuned, because on Hard the careful scripted player does no better than the careless one (7.8 against 8.0). It could not be done with Hard's own numbers. At every patience from x1.1 to x2.1 and every pay from x0.75 to x1.5 the two lose in the same sales event, because a Hard game ends at about event 8 and a higher brand costs two items of the brand below, so brands do not pay back that early. Hard is unchanged (patience x1.3, pay x0.85). The choices:
   - Leave Hard as it is. It is about two sales events harder than Normal for every scripted player, and on Hard the right plan is security first, brands later.
   - Make brands pay back sooner (for example a cheaper or quicker first brand step). This changes Normal as well, so it is a new round of balance.
   - Teach the careful scripted player a different plan for Hard. This changes how Hard is measured, not the game; the best plan tried led by 0.7 of an event.
2. **Ideas for more shoppers and bosses** were put to the owner on 17 November 2026 (`.claude/reports/2026-11-17-car-park.md`). Nothing is to be built until he approves or changes them.
3. **Battery: which further savings, if any?** 0.5.02 took the savings that do not change the look (30 frames a second on phones, a lower drawing resolution, still screens at 10 frames, sound that rests). These would save more but change the look or feel, so they wait for the owner: the store music off by default on phones, or only during sales events (the biggest: with music on, the phone's sound hardware never rests); still screens at 2 or 3 frames a second (about 75% less drawing there; the route dashes would step); the build phase at 15 frames (half the drawing in every build pause; belts less smooth); a drawing resolution of 1.5 instead of 2 (softer text); the small map redrawn twice a second instead of eight times.

Answered on 15 December 2026 and left as built: a machine straight into a Bundler does not upgrade on its own; a Returns Drop gives junk every 3.5 seconds ("works for now"); a Bundler fed by a BOGO Machine pairs each copy with the one before; the Mall Cop Academy card keeps stocking new security buildings.

## Not yet checked by a person

**Play.** The owner and three friends played 0.5.01 on phones on 19 December 2026, some on one wifi and some not; what they reported became 0.5.02. No player has yet reported on the balance of 0.5 (prices, the junk rate, BOGO rings, Hard) or on the 23-lesson training shift.
- Head Office (one player sending the shoppers in): there is no record of people playing it.
- "Back to the lobby" after a multiplayer game: there is no record of people using it.
- Endless games past sales event 30, where every event adds 5.5% patience and 2% more shoppers. The owner's aim was "very challenging" at 40 and "nearly impossible" at 50; the levers are `TUNE.surgeHp` and `TUNE.surgeCrowd`.
- Store designs other than the Open Warehouse: the scripted players are built for it, so the difficulty of the Showroom, Supermarket Aisles, Food Court, Car Park (two banks of tills), Back Passage and Strip Mall (a walk about 20% longer, so possibly easier) is not measured.
- Razor Wire runs 3 tiles beyond its building (`BACK.wireReach`), a number meant to be tuned by playing.
- Cards the scripted players cannot judge: Eyes Up Here, Dad; Emotional Support Animal; anything about the Barcode Laser; the cards about babies, puppies, gym bros' hits, pee and bosses. Two to watch: Double Dipping (one shopper in five takes double refund cash, `CARDS.doubledip.share`) may feel brutal, and Five-Finger Discount (`CARDS.klepto.heal`) may feel like nothing. These were measured in 0.3, before The Back existed.
- More than four players in one game: four played on 19 December 2026; five to seven have never been tried, and the scripted players measure up to three.

**Sound.** No one has listened to the sounds on purpose and reported back; they were checked by measuring levels only. This covers the sound variety of 0.1 (the doubts noted then, most doubtful first: the muttered voices may sound like a kazoo; the teenager's "uuugh" and the hunter's raspberry; a late-event storm-out may feel too sparse; the super scooter's and super dad's beeps are plain; the dad's and gym bro's grunts are the two most alike), the card deal, the Card Trader and Midnight Release, pause and resume, the sounds of The Back from 0.4, and the Bundler, BOGO Machine, Side Shover and hatch sounds of 0.5. The volume sliders were never judged by ear, and DEB's spoken voice level depends on the browser.

**Phones and tablets.** The touch checks were run once on a real Android phone (Chrome, held upright) early on; everything since was checked in Edge's phone emulation with simulated fingers. A friend played 0.3.03 on a phone. Still to try with a real finger:
- Anything on an iPhone; a real phone on its side; installing the game from the live site; sound starting on the first tap.
- Dragging a building up from the build bar (0.3.03): that Android Chrome and iPhone Safari hand the upward drag to the game and keep sideways swipes for scrolling the bar, that the finger is still followed over the floor, that no stray click follows a drop, and whether the lift (1.5 tiles above the finger), the 8-pixel tap allowance and the edge slide (up to 8 tiles a second) feel right under a thumb.
- A second finger's tap reaching the Rotate button while the first finger is down.
- The training shift's arrow, a selected building's reach, the phone layout of 0.4 (DEB at the bottom, the panels as a row of chips, the compact building sheet) and all of 0.5 by touch.
- New in 0.5.02: whether 30 frames a second feels smooth on a phone with a 90 or 120 Hz screen; whether the floor drawn at twice the screen's points (it was three times) is sharp enough; whether sound starts promptly after it has rested (music off), and whether an iPhone lets it wake without a tap; the four effect symbols at the build bar's size; holding a finger on a wire direction on a real phone (checked with touch emulation only).

**Online play.**
- Same-wifi play: the four-player game of 19 December 2026 had some players on one wifi and they connected. Whether the game's own relay (0.4.02) or a direct link carried them is not known; `tools/net-check.html` shows whether "our relay" answered. The nearer relay of 26 December 2026 was tried between two browser profiles on one PC (about 60 ms there and back, against 340 ms through the old one), not yet between two real devices.
- New in 0.5.03 and tried only on one PC with a pretend delay: a joined player's building work showing at once. To watch for with real players: whether a new building standing idle until the host has confirmed it (a fraction of a second) looks odd, whether shoppers walking through a new crate for that moment is noticed, and whether DEB's word about a lost spot is clear.
- New in 0.5.02 and tried only with several pages in one browser on a PC: a phone that sleeps being removed after 30 seconds and rejoining when it wakes; a returning phone taking its place back while its old page still counts as connected; NOT CONNECTED after 4 seconds in the lobby and 8 in a game on a real mobile link; a player on another version being told to refresh; and a host phone that locks (the others wait 60 seconds before one of them takes over, and the woken host joins the game that replaced his: this last path has never run at all, it was written from how PeerJS behaves).
- The host leaving over the internet (the room code takes a few seconds to be released, so the hand-over can take up to a minute).
- Pause with two browsers over the internet.
- Joining from a second browser in the middle of the card deal.
- The top bar fitting itself to the window was checked in Edge only, and its copy-the-invite-link click could not be tried in the test browser.

## Known problems and open points

**From the 0.5 browser play-through (cosmetic, not fixed):**
- On a big screen a selected part's sheet can cover the part itself when it is low on the screen.
- In two training lessons the arrow to CHECK IN THE BACK sits over the end of DEB's speech bubble.
- The "Two supplies in one" lesson's text is long.
- After Q then Escape, a build bar button can stay outlined for a moment.

**Balance outside the target** (numbers in the last section):
- Three players are 2.3 events easier than one for the careful scripted player. Left for now at the owner's word (15 December 2026). If it feels too easy in play, the lever is the crowd for the third player and up.
- On Hard the careful player loses his lead (question 1 above). In 0.5.01 no Hard patience and pay between x1.1 and x2.1 patience and x0.75 and x1.5 pay gave him one: he and the careless player lose in the same sales event at every setting, because Hard games end at about event 8, before his brands pay back. On Normal his lead goes too at only x1.1 patience.
- The scripted player who puts his forklifts where the fence sends the dads (`focus`) lasts one event longer than the careful one (`keen`). It is the better way to play, and no price tells the two apart, so it was left.
- The careful player is uneven: one of the eight seeds ends at sales event 10, the rest at 11 to 14.
- Not tried: Extension Cord in bundles, and a ring player tuned to its best.

**Smoothness on a slow phone** (from the stutter investigation of 0.4; measured on a desktop slowed to stand in for a phone):
- In one stretch of sales event 14, frames took 100 to 170 ms while few sprites were being painted. Not explained.
- The first sight of a shopper kind or a new store still paints everything at once: about 600 pictures in the first second at a new store, a frame of 170 to 280 ms.

**Online:**
- Games can only start while the free PeerJS service that introduces browsers to each other is up. Solo and same-computer play do not need it.
- Battery, the network part (measured in 0.5.02, not built): the host sends about 30 messages a second to every player in every phase, also in the lobby, while paused and on the end screens, and every page's session timer wakes about 62 times a second whatever the frame limit. Both keep a phone's radio and processor awake. Three recommendations with their risks are in `.claude/reports/2026-12-20-v0.5.02.md`: about 2 messages a second in the still phases, a slower session timer, and checking one checksum in five.
- The relay's free plan (Metered, since 26 December 2026) carries only a small amount a month, probably 500 MB, shared by all the owner's games. When it is used up, the far spare relay (ExpressTURN, port 3478 only) takes over until the next month: games still work, but slowly, and not from networks that block all but web ports. The use is shown at dashboard.metered.ca; `src/net/relay.js` takes any other provider's details.
- Host hand-over limits: the new host's copy can be a fraction of a second behind, so the last moment may be replayed; if the new host also leaves during the hand-over, the game is lost.

**Interface and teaching:**
- On a touch screen, a drag from the build bar that starts more sideways than up scrolls the bar instead; a player aiming far to one side has to start upward.
- Nothing on screen shows that a gym bro is resting between hits or has used up his hits; players only see him walk round crates.
- The training shift does not teach the cards.
- On a phone the Head Office planner is cramped.
- On a phone the sheets of the Clearance Bin and the Overpass put the close button on a row of its own, which leaves a blank gap above the text (seen in the 0.5.02 browser check).
- On a phone, when a lesson shows a long hint, a sliver of the lesson panel's More button may show under it (seen in 0.3.03; the lessons have been rewritten since).

**Other:**
- A saved game is checked only by its version number (`STATE_VERSION`). A rule change that keeps the same shape could load an older save that then behaves oddly.
- `.claude/scratch/` (untracked) holds the 0.5 workers' throwaway scripts and raw balance output. It can be deleted; the script that measures a BOGO ring on its own is kept as `tools/balance/ringrate.mjs`.

## Ideas for later (not started)

- **Head Office, the parts not built:** one-off abilities bought from his budget (a "flash sale" that speeds one group up, a power cut that stops the belts for a few seconds), two organisers splitting the budget, and hiding his plan from the store's players (it is in the shared game state, though the interface does not show it to them).
- **More shopper types and more kinds of boss** (today the boss is one man with four titles). Waiting for the owner, question 2 above.
- **More store designs:** the three offered with the Car Park and not chosen (a mall atrium with two ways round, a garden centre of hedges, a stockroom of racking blocks), and tills on more than one wall on designs other than the Car Park.
- **Role restrictions** as an optional hard mode (today anyone can build anything).
- **Fewer gym bros in the middle of the game.** The owner lost his first Normal game to them (2026-11-16) and asked to keep this as a possible change only. Gym bros have been weakened since (two hits a visit from 0.2.12), so it may no longer be wanted.
- **A recorded voice for DEB.** Looked at on 20 December 2026 and set aside by the owner. Kokoro (a free speech model, as used in `C:\Apps\WordShip`) renders lines to MP3 ahead of time; the owner liked the voice `bf_emma` at speed 1.08. Set aside because clips cannot say the name of a player other than Bobb, Phantasm and Tusker, and DEB calling players by name is part of the game's charm; 865 of her 1,708 lines name a player. The audition clips are in `.claude/reports/voice-audition/` (not committed).

## Balance to compare against (0.5.01)

Command: `node tools/balance.mjs --table` (about 20 seconds). Normal, one player, Outlet Open Warehouse, the eight seeds 11, 5, 23, 7, 42, 3, 99, 1234; the number is the average sales event lost in, a win counting as 21. The full write-up, with everything tried, is `.claude/reports/2026-12-15-v0.5-balance.md`.

The scripted players: `nothing` builds nothing. `floor` builds Crate Stack walls ten tiles apart with the gap at alternate ends, security round each gap and then Forklift Turrets, and nothing in The Back. `honest` adds, at each Returns Drop, a Spite Still behind a belt and a Cola Cannery beside it (Spite on the left row, Cola on the right), the belt running under the security it serves and ending in a Clearance Bin, and four fence posts on the first wall fed Razor Wire by a belt of their own. `keen` adds BOGO Machine and Bundler pairs for brands, bundled Spite and Cola, Returns Drop levels and reinforcing. `focus` is keen with his forklifts in the first channel, where the fence sends the dads. `ring` is keen plus self-feeding rings of four BOGO Machines.

| | nothing | floor | honest | keen | focus | ring |
|---|---|---|---|---|---|---|
| 0.5.01, eight seeds | 3.0 | 7.4 | 10.1 | 12.0 | 13.0 | 11.1 |
| 0.5.01, 24 seeds (1 to 24) | | 7.4 | 10.5 | 12.3 | 13.2 | 11.3 |
| 0.5.00, eight seeds | 3.0 | 7.4 | 10.1 | 12.3 | 14.3 | 10.6 |
| 0.5.00, 24 seeds | | 7.4 | 10.5 | 12.1 | 13.7 | 11.3 |
| Target (0.3.04 was 9.4 / 12.4 / 12.1) | 3 | 7 to 8 | 9 to 10 | 12 to 13 | as keen | |

Per seed, eight seeds (11, 5, 23, 7, 42, 3, 99, 1234): honest 10 11 10 10 10 11 9 10; keen 14 11 12 13 11 13 10 12; focus 14 12 14 15 11 14 10 14.

A ring of four BOGO Machines on its own (`node tools/balance/ringrate.mjs`: filled once, no junk) puts out 84, 48, 14 and 5 items a minute of Store Brand, Name Brand, Premium and Platinum Spite-and-Cola (0.5.00: 84, 48, 26, 14). Each item is two units; keen's whole Back delivers about 24 units a minute.

Other settings, not tuned separately:
- Hard, one player: floor 6.3, honest 8.0, keen 7.8 (as in 0.5.00; see "Balance outside the target").
- Brutal, one player: floor 6.0, honest 7.0, keen 7.0 (as in 0.5.00).
- Two players, Superstore: honest 8.9, keen 10.6 (0.5.00: 11.1).
- Three players, Megastore: honest 9.0, keen 14.3 (0.5.00: 14.8).

The numbers this rests on (all in `src/sim/constants.js`): Bundler $40, BOGO Machine $70, Side Shover $10; Bundler times 2, 4, 8 and 16 seconds by brand (`BACK.bundleSecs`), BOGO Machine times 2, 4, 16 and 48 (`BACK.bogoSecs`); Hard x1.3 patience and x0.85 pay, Brutal x1.65 and x0.7 (`SETTINGS.difficulty`); a Returns Drop gives a piece of junk every 3.5 seconds (`BACK.dropSecs`), and every store has half as many drops again as in 0.4; event pay is round((160 + 34 x the event) x the difficulty x the cards) (`TUNE.payBase`, `TUNE.payStep`): $194 for the first, $500 for the tenth, $840 for the twentieth; dads from sales event 4 (`TUNE.dadFrom`, `TUNE.dadEarly`) with the dad line x3.5 from event 5 to 20, easing to x1.75 at 30 (`TUNE.dadCurve`); each player after the first adds half a solo game's crowd (`TUNE.crowdPerPlayer` 0.5) and the event pay is shared in the same proportion; Razor Wire runs 3 tiles (`BACK.wireReach`).

# Gameplay Notes and Feedback

*Nothing waiting. The notes for 0.5 were built in 0.5.00.*
