# Handoff to Factory Spaghetti, part 2: phone battery and drawing cost (20 December 2026)

## Who this is for and how to use it

This is for the Claude session working in `C:\Apps\Factory Spaghetti`. It is the second of two notes; the first, `2026-12-20-handoff-factory-spaghetti.md` in the same folder, covers joining, leaving and the phone interface.

After a four-player game of No Receipt, No Mercy (`C:\Apps\No Receipt No Mercy`) on phones, one player said it used more battery than the other mobile games he plays. The owner asked for improvements there, done as part of release 0.5.02, and asked that whatever applies be passed to Factory Spaghetti.

As with the first note, treat this as leads to check:

- The description of Factory Spaghetti comes from one quick read of its code on 20 December 2026. Nothing there was run or measured.
- The two games draw very differently. No Receipt, No Mercy redrew a flat canvas on every frame the screen offered. Factory Spaghetti draws a 3D board with Three.js and, by the quick read, already draws only when something changes. So the biggest fix there (a frame limit) probably matters much less here, and other things matter more.
- Factory Spaghetti's own `CLAUDE.md` governs how changes are made, and the owner decides which to do.

## What was learned about measuring

Battery cannot be measured on a PC. These stand-ins worked, in a headless browser made to look like a phone (390 x 844, pixel ratio 3, touch):

| Stand-in | Dependable? |
|---|---|
| Frames drawn a second | Yes, exact |
| Drawing calls a second and pixels drawn a second | Yes, exact |
| Whether the audio context is running, and audio nodes made a second | Yes, exact |
| Network messages a second | Yes, exact |
| Main-thread busy share and processor time | Only as an indication: it swung up to 2x between identical runs when the PC was busy |

- Take before and after in the same scenes, interleaved, and report medians.
- Measure each kind of screen separately: menu, lobby, waiting for another player's turn, your own turn, paused, page hidden.
- A page that is not at the front of its browser window is slowed by the browser to about one frame a second. Bring every test page to the front before timing it, or the numbers are artefacts.
- The tool written for this is `tools/perf/power.mjs` with `tools/perf/power.html` in the other repository (read only). For a Three.js game, `renderer.info.render.calls` and `renderer.info.render.triangles` per second are the natural counters in place of canvas calls.

## What was changed in No Receipt, No Mercy, and the result

| Change | Result |
|---|---|
| A frame limit: 30 frames a second by default on touch devices, 60 elsewhere, with a setting (30, 60, Full) | Drawing halved on a 60 Hz phone, quartered on a 120 Hz one |
| Drawing resolution capped at 2 on touch devices (it used the full `devicePixelRatio`, 3 on most phones) | 44% of the pixels |
| Still screens (lobby, paused, end screens) drawn 10 times a second after 1.5 seconds without input; any input restores full speed at once | 83% fewer drawing calls there |
| The audio context sleeps when the page is hidden, when every volume is zero, and 5 seconds after the last sound if music is off | It used to run for ever after the first tap |

In a sales event, pixels drawn a second fell from 146 million to 32 million. Processor time fell 10 to 25% in play and more than half in the lobby and while paused.

Details that mattered:

- **Limit the whole frame, not only the drawing,** and sleep on a timer between frames. Skipping the drawing inside a `requestAnimationFrame` callback that still fires 120 times a second wakes the phone 120 times a second.
- **Move things by time, not by frame count.** Anything that advanced a fixed amount per frame would run at half speed at 30 frames.
- **Work budgeted per frame must scale with the frame time.** A budget of 3 ms a frame for preparing pictures ahead of need became half as much work a second at 30 frames, so it was changed to follow the frame time.
- **On iPhones the first tap must still start the audio context.** It may go back to sleep straight after.

## Measured but not built there

- **The store music is the biggest remaining audio cost.** While it plays, the audio context can never sleep, so the phone's sound hardware stays awake. It made 43 audio nodes a second.
- **The network.** The host sent about 30 messages a second to every player in every phase, including the lobby and while paused. A packet every 33 ms never lets a phone's radio drop into its low-power state; gaps of half a second do. The recommendation was about 2 messages a second whenever nothing moves.
- **A timer that fires every 16 ms** for the whole session, whatever the frame limit.

## What to check in Factory Spaghetti

In rough order of likely value. Measure before changing anything.

### 1. The screen wake lock

`src/app/main.ts` lines 135 to 139 and `src/app/controller.ts` lines 1310 to 1313 keep the screen awake while a game screen is shown. In a turn-based board game a player spends most of the time waiting for others, and a lit screen is usually a phone's largest single cost. No Receipt, No Mercy uses no wake lock at all. Options for the owner: keep the screen awake only on the player's own turn, release the lock after some minutes without input, or make it a setting. This is a choice about how the game feels, so it is the owner's.

### 2. The graphics settings for phones

`src/table/table.ts` line 54 creates the renderer with `antialias: true` and `powerPreference: 'high-performance'`.
- `high-performance` asks the device for its fastest graphics mode. On a phone a board game rarely needs it. Try `'default'` or `'low-power'` on touch devices and measure frame time for the heaviest board.
- Antialiasing at a pixel ratio of 2 multiplies the cost of every pixel. Compare antialiasing off at ratio 2 against on at ratio 1.5 on a phone-sized screen, by eye and by frame time.
- The pixel ratio is already capped at 2 (line 55), which is the same cap chosen in the other game.

### 3. Is drawing really on demand in every situation?

The quick read says frames are requested only by `invalidate()` (`table.ts` lines 157 to 160), which is the right design. Check the cases that can turn it into continuous drawing:
- The hover pick, described as another `requestAnimationFrame` loop at `table.ts` line 371. Does it run on every frame for ever, or only while a pointer moves? On a phone there is no hover.
- Dragging a piece or a placement preview: on a 120 Hz phone, is the board redrawn 120 times a second while a finger moves? A limit of 30 or 60 there costs nothing visible.
- Camera easing and any other animation: do they stop requesting frames when they finish?
- The portal animation (`PORTAL_FPS = 15`, `table.ts` line 36): it redraws the whole board 15 times a second for as long as a Teleporter is on the board. Check what one such frame costs on a full board.
- Count frames a second on each kind of screen with nothing being touched. The right answer for a board game waiting on another player is zero.

### 4. Sound

`src/ui/game/sound.ts` makes every sound with Web Audio and creates the context after the first tap. Check whether the context is suspended when the Sound switch is off, when the page is hidden, and between sounds. In the other game it ran for ever, which keeps the phone's audio hardware awake even in silence. A board game has long silences, so letting the context sleep a few seconds after the last sound should cost nothing.

### 5. The network while waiting

The quick read found no periodic room broadcast, which is good: the host sends only when something changes.
- Heartbeats go every 2 seconds on each idle link (`src/net/heartbeat.ts`). That is a reasonable price for noticing a dead link, and the first note asks for the silence rules to be reviewed anyway. If they are changed, do not make the beat faster than about 2 seconds.
- Drag previews are sent up to about 12 times a second while a player holds a placement (`PREVIEW_INTERVAL_MS = 80`, `src/session/preview.ts` line 46). Check that they stop the moment the finger lifts, and consider whether the watching players need them that often.

### 6. A hidden page

`src/app/main.ts` line 114 pauses only a solo game when the page is hidden. Check that nothing draws, plays or animates on a hidden page in multiplayer, and that timers there do nothing that matters.

### 7. Timers that run for ever

Search for `setInterval` and for `setTimeout` chains that re-arm themselves (the turn reminder after 45 seconds idle is one, `src/ui/game/feel.ts`). Each should stop when the screen it serves is gone.

## What only a real phone can show

- Actual battery drain, and the cost of the graphics chip.
- Whether a lower frame rate or resolution looks acceptable to the players.
- How long sound takes to start after the audio context has slept, and whether an iPhone lets it wake without a tap.
