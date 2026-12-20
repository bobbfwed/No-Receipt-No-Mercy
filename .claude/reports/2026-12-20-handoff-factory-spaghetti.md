# Handoff to Factory Spaghetti: lessons from a four-player phone session of No Receipt, No Mercy (20 December 2026)

## Who this is for and how to use it

This is for the Claude session working in `C:\Apps\Factory Spaghetti`. The owner played a four-player game of his other browser game, No Receipt, No Mercy (`C:\Apps\No Receipt No Mercy`), on phones on 19 December 2026. Some players were on the same wifi and some were not. He reported problems, and they were fixed there as release 0.5.02. He asked for this note because the two games are built on similar platforms: one player's browser is the host, the others join by room code or link over PeerJS, there is no game server, and both are played on phones.

Treat everything here as leads to check, not as instructions:

- The description of Factory Spaghetti comes from one quick read of its code by a low-cost search agent on 20 December 2026. It has file and line references, but nothing was run. Verify each point before acting.
- Factory Spaghetti's own `CLAUDE.md` governs how changes, versions, commits, rules files and pushes are handled. The owner decides which of these to do.
- Phone battery and drawing performance are not covered here. A separate note will follow.
- Read the real implementation in the other repository where it helps (read only): `src/net/session.js`, `src/net/device.js`, `src/sim/state.js` (function `findPlace`), `src/main.js`, `src/ui/game.js`, `test/rejoin.test.js`, and the network sections of `docs/architecture.md`. The work is in commits `30f7808` to `2f435b1` on its `main` branch.

## Summary: what to look at first

| # | Problem seen on the night | Likely state in Factory Spaghetti | Priority |
|---|---|---|---|
| 1 | A host phone that locks or sleeps removes every player when it wakes | Likely present: the heartbeat uses wall-clock time | High |
| 2 | A returning player appears twice, or is seated as a new player | Partly covered by the device token; the still-connected case needs checking | High |
| 3 | A button (Ready) does nothing because the link is dead, with no sign of it | Probably present | High |
| 4 | Players on different versions of the game in one room | Probably unchecked | High |
| 5 | A locked host phone leads to two separate games | Needs checking | Medium |
| 6 | Leaving the lobby for a few seconds loses the seat | Present by design: no grace in the lobby | Medium |
| 7 | Kick: easy to mis-tap, and a kicked page may rejoin by itself | Kick exists; the details need checking | Medium |
| 8 | On a phone, nothing says what a piece does until the player opens more | Needs checking | Medium |
| 9 | A direction picker that stays in preview after a tap | Check any control that previews on hover or focus | Low |
| 10 | Nothing placed could be selected, so it could not be turned | Depends on the board game's rules | Low |

## 1. A host that slept must not remove everyone

**What happened in No Receipt, No Mercy.** While adding "remove a device that has been silent for 30 seconds", the obvious version was wrong: when the host's own phone locks, its scripts stop. On waking, every player looks silent for the whole sleep, and the host would remove all of them at once.

**The fix there.** The host counts silence only in time it was actually running: each update adds at most 1 second to a player's silence clock, however long the real gap was. A test puts the host to sleep for two minutes with the clients still running and checks that nobody is removed. The same idea is used for "did this page just sleep": a gap of 5 seconds or more between the session's own updates means it slept. That check does not rely on `visibilitychange` arriving before the queued "link closed" event, because the order is not dependable.

**What to check in Factory Spaghetti.** `src/net/heartbeat.ts` line 74 closes a link when `now - this.lastHeard >= this.deadAfter` (10 seconds), on a timer. If `now` is wall-clock time, a host whose page was suspended for more than 10 seconds will close every link the moment its timer next runs. Combined with point 6 below, every lobby seat would then open and every Ready would reset. The same applies to each client's side of the link after its own sleep. Reproduce it with a fake clock in a test: advance the clock by 60 seconds with no timer runs, then run the timer once.

## 2. A returning player must get his own seat back, exactly once

**What happened.** Two reports with one cause:
- A player left mid-game and came back about 20 seconds later. He was given about $800 he should not have had.
- In the lobby a player reopened the invite link and appeared twice. The game could then never start, because the leftover copy was never ready.

**Cause, proven from the code.** A returning player was matched by name, and only against places already marked as away. A phone that leaves a page often does not close its connection, so his old copy still counted as connected. He was seated as a brand-new player, with the money a new player gets.

**The fix there.**
- Each browser keeps a random device ID in `localStorage` and sends it when joining. The host matches by device first, then by name.
- If the device's place is still connected, the new connection takes it over: same place, same money, nothing announced. The old page is told why, shows "You joined from another tab or device" with a button to play there instead, and never reconnects by itself. Without that last rule, two pages of one device replace each other for ever.
- A returning device never gets a new player's starting money.
- A player returning from different storage (another browser, a chat app's built-in browser, a private tab, cleared storage) has an unknown device. He may take, by name, a connected place the host has not heard from for 5 seconds.
- A guard for the default name: two different people both left on the default name must not take each other's place. Under the default name, a name match never takes a place that has a different device stored.
- A page from the host's own device is refused, so the host opening his own invite link does not seat a second player.
- For testing, a URL option makes a tab count as its own device, because tests and test pages need several players in one browser.

**What to check in Factory Spaghetti.** It already has a device token (`fs.token`, `src/app/controller.ts` around lines 176 and 379) and `findSeat` (`src/session/hostSession.ts` lines 495 to 514) tries the token's seat, then an away seat with the same name, then an open seat. Check these cases with the in-memory transport:
- The token's seat is still connected because the old page never closed its link. Does the new connection replace the old one, and is the old page stopped from reconnecting? Its client reconnects automatically (`recover()` in `src/online/onlineRoom.ts`), so a ping-pong between two pages of one device is possible.
- The host's own device opens the invite link.
- A player comes back from a different browser on the same phone inside the heartbeat window. Name matching only looks at away seats.
- Two players with the same name.
- In a game, after the 90-second grace a bot takes the seat. Confirm what a returning player gets back.

## 3. Never leave a player tapping a dead button

**What happened.** One player pressed Ready and nothing happened. The most likely cause is a link that died while his page was in the background. Nothing on his screen said so. Two other explanations were ruled out: the press could not land on another player's place, and nothing covered the button at five phone widths.

**The fix there.**
- The host answers every command. A page that gets no answer knows its link is not working.
- The Ready button says SENDING... after 1 second.
- After 4 seconds in the lobby, or 8 seconds in a game, the page says NOT CONNECTED and joins again by itself. The first version used 2 and 5 seconds; a review showed that an ordinary bad mobile link has round trips of 1.5 seconds, and a needless reconnect costs more than a short wait.
- The reconnect is quiet: the page stops using the old session without closing its link, and joins again from the same device. Nobody else gets a notice or a fresh copy of the game, and a Ready press that never got through is sent again by itself. The first version closed the old link first, which announced "left" and "is back" to everyone, sent everyone a full copy twice, and dropped Ready.
- A page that goes stale again soon after rejoining waits twice as long each time, so one reconnect cannot set off a chain of them.

**What to check in Factory Spaghetti.** Find out what a client shows between pressing a lobby or game control and the host's next room broadcast, and what it shows if that broadcast never comes while the link still looks open. The 10-second heartbeat will close a fully dead link, but a link that works in one direction only may not be caught. Check whether a reconnect is announced to the other players and whether it resets Ready.

## 4. Check versions when joining

**What a review found.** A page on the new version joining a host still on the old one misbehaved badly. This is likely on any release day, because a host's tab can be open from before the update, and GitHub Pages caches pages for about ten minutes.

**The fix there.** The join messages carry the game's version in both directions. On a mismatch the joining page does not play. It shows "The host is on 0.5.01 and you are on 0.5.02. Everyone refresh the page, then join again." with a Refresh button, and the host sees which player needs to refresh. An old page that sends no version is refused. The new waiting rules of point 3 also only start once the host has shown that it answers, so a new page never misreads an old host as dead.

**What to check in Factory Spaghetti.** Whether `hello` and the host's reply in `src/session/protocol.ts` carry a version, and what happens today when two builds meet. It deploys from `main` on every push and is a built application, so an open tab keeps running the old build.

## 5. A locked host phone must not split the game

**What a review found.** When the host's phone locks, it loses its connection to the PeerJS matchmaking server, which then tells reconnecting players that the room does not exist. After two such answers (about 4 seconds) the next player in line took over as host. The original host then woke and carried on alone: two games.

**The fix there.**
- The host tells the others when its page is hidden. A reconnecting page that last heard "hidden" keeps trying for 60 seconds before any hand-over.
- A host that wakes and finds its room code taken stops its own game and joins the other one as a returning player; its device gets its place back. This part was written from the PeerJS source and has not been run on real phones.

**What to check in Factory Spaghetti.** `recover()` in `src/online/onlineRoom.ts` tries to rejoin, then takes over if this seat is the successor, with a 1.5-second retry. The host re-registers with the broker in `src/net/peer.ts` lines 207 to 221. Work out what happens when the host returns after a successor has taken the room code, and how long a successor waits when the host has only switched apps.

## 6. Give the lobby a grace period

**What was decided there.** A device silent for about 30 seconds is removed, in the lobby and in a game, and rejoins by itself when it wakes. Thirty seconds was the owner's choice: long enough to read a text message, short enough that a dead player does not hold up the others.

**What to check in Factory Spaghetti.** The quick read says a non-host player's lobby seat is opened at once when his link closes (`markLeft`, `src/session/hostSession.ts` lines 1192 to 1199), his token is forgotten and Ready is reset, and the heartbeat closes a silent link after 10 seconds. On a phone that means switching to the messaging app for 10 seconds to copy the room code gives up the seat. Consider holding a lobby seat for a short time for the same device, and consider whether 10 seconds is too short for phones.

## 7. Kick: two taps, visible, and it must stick

**What was built there.** The host has a Kick button beside each other player, in the lobby list and in the in-game players list. It takes two taps: the first turns it into "Sure? Kick" for 4 seconds. One tap was not safe, because the list redraws when someone leaves and the tap can land on the next row. A dialog box was avoided because it covers a phone's whole screen. A kicked player is not banned: his page says "The host removed you" with a Rejoin button and does not rejoin by itself. Only the host's kick is accepted, checked on the host.

**What to check in Factory Spaghetti.** Kick exists (`src/session/hostSession.ts` lines 1084 to 1107, `src/ui/removePlayer.ts`, `src/app/lobby.ts`). Check three things: that a phone player can find it without being told, that a tap cannot land on the wrong row after the list redraws, and that a kicked page's automatic reconnect does not put the player straight back in.

## 8. On a phone, the first visible text must say what a thing does

**What happened.** Players did not understand that four machines were upgrades, or what they upgraded. On a phone the description was hidden behind a "more" arrow; the folded card showed only a name, a tag and a price.

**The fix there.**
- Every building, part and tool has one sentence of at most 60 characters saying what it is for, built from the rules' own numbers. It is the first line of the card a player sees when he picks the thing, and it sits under the name on a placed thing's sheet. Example: "Makes Bottled Spite: security holding it hits harder."
- A test fails if any entry has no such sentence or one that is too long.
- Four small symbols stand for the four effects (hits harder, fires faster, reaches further, stops one kind of enemy). The same symbol appears on the machine's icon, on a building's stock, in the handbook and on items in transit, so a player learns four symbols once.

**What to check in Factory Spaghetti.** Tapping a building opens an information card with a link to the guide (`src/ui/game/aboutCard.ts`). Read each card at phone size and ask whether its first visible line says what the piece does and what it costs or gives, without opening the guide. A test over every piece keeps it that way.

## 9. Touch controls that preview: three traps

**What happened.** After choosing a direction in a small picker, the sheet behind stayed greyed out and it was not clear how to move on. Three causes were found:
- The picker previewed a direction whenever its button had focus. On a phone a tapped button keeps focus, so the preview never ended.
- The help text told players to hold a finger on a direction to preview it. A long hold does not produce a click, so lifting the finger chose nothing, and the old choice stayed lit under text naming the new one.
- The picker's ✕ meant "none", not "close", and sat near the sheet's own close button.

**The fix there.** A tap chooses and ends the preview at once. Holding a finger previews, lifting on the button chooses, and sliding off first changes nothing. The ✕ became a button labelled with what it does. The help line floats above the row instead of adding a line that moved the buttons under the finger. Hover colours apply only inside `@media (hover: hover)`, because a phone keeps the hover colour on the last button tapped.

**What to check in Factory Spaghetti.** Any control that previews on hover or focus, for example piece rotation in `src/play/controller.ts` and the placement preview. Try each with a tap, a long hold, and a hold followed by sliding off.

## 10. Selecting what is already placed

**What happened.** The owner asked to turn a belt after laying it. The rule already allowed it, and a key press worked on a desktop. The real gap was on a phone: tapping most placed parts did nothing, so there was nowhere to put a Rotate button. Now every placed part opens a small sheet with what it is, Rotate and Remove. A tapped part low on the screen is kept in view above its own sheet.

**What to check in Factory Spaghetti.** Belts there are routes between connection points, removed in a separate "Remove a belt" mode, with no turning after placing. It is a board game with written rules (`RULES.md`), so whether a placed piece may be changed is a rules question for the owner, not an interface gap. The part that carries over is narrower: on a phone, can a player tap any placed piece to see what it is and what he may do with it, and does the card ever cover the piece he tapped?

## Not relevant to Factory Spaghetti

- The fix for jokes that wrongly called an unmarried player married. Factory Spaghetti has no spoken or written joke lines.

## What could not be checked without real phones

These are open in No Receipt, No Mercy too, so do not assume they are solved:
- Whether a real iOS or Android page that slept closes its link, keeps a dead one open, or receives a "removed" notice on waking.
- The waiting times (4 and 8 seconds) on real mobile links over PeerJS.
- How quickly the matchmaking service frees a dead host's room code.
- The woken host joining the game that replaced his.
