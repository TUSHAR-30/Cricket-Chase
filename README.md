# Cricket Chase 3D

A 3D cricket game that runs in the browser on desktop and mobile. Built with three.js and Vite.
All models, animations, textures and sounds are generated in code, so the game needs no asset files.

## Run it

```bash
npm install
npm run dev      # open http://localhost:5173 (also reachable from a phone on the same Wi-Fi)
npm run build    # production build in dist/ (static files, host anywhere)
```

## Features
- **Challenges**: 30 levels (chases and defences) with 1–3 stars, a tutorial on the first levels, and saved progress
- **Coins and Locker**: earn coins and unlock bats (small power boost) and kits
- **Instant replays** of sixes and wickets in slow motion (skippable, sometimes from the spider-cam), plus fireworks
- **Third umpire and DRS**: close run outs go upstairs (side-on crease replay); LBWs get an on-field call that either side can review with ball tracking (pitching, impact, wickets, umpire's call); caught-behind appeals use UltraEdge
- **Rewatch and highlights**: replay any of the last 8 balls, the match highlights, or one player's innings highlights, at any time from the pause menu or the result screen
- **Analysis**: wagon wheel, pitch map, runs per over and run-rate worm on the pause, innings-break and result screens
- **Stadium**: two big screens with the live score and decisions, animated crowd in team colours with flags, banners and the Mexican wave, LED boards, dugouts, pavilion, cameramen, spider-cam, day and night matches under floodlights
- **Cut-scenes** (skippable): batters walking off and out, the physio after a blow to the helmet
- **Quick Match**: full limited-overs match against the computer: toss, two innings, target chase and result with scorecards
- Batting: aimed shots (ground, lofted, block) with drives, cover drives, flicks, pulls, cuts, sweeps, upper cuts and scoops; the swing is timed and aimed to meet the ball; timing feedback, edges, top edges, running between the wickets
- Bowling: choose your bowler each over, over or around the wicket, pace and spin bowlers with variations (straight, inswing, outswing; turn, googly or arm ball, top-spinner), pitch-marker aiming, a vertical pace bar (slower balls to max effort), seam movement and a pitch that wears
- Dismissals: bowled, caught (including caught and bowled and keeper catches), LBW and run out
- AI: field placings, fielders chasing, diving, catching and throwing; AI batters pick gaps and judge runs; AI bowlers plan line and length; aggression changes with the match situation
- 6 fictional teams, 1–20 overs, 3 difficulty levels
- Procedural stadium with an animated crowd, umpire signals and synthesised sound

## Controls
| | Desktop | Mobile |
|---|---|---|
| Aim shot | Arrow keys / WASD (centre = auto shot) | Left joystick |
| Ground shot | J or Space | HIT |
| Lofted shot | K or Shift | LOFT |
| Block | L | BLOCK |
| Run | R (press again while running for another) | RUN |
| Delivery type | 1–3 | Delivery cards |
| Pitch marker | Mouse / arrow keys | Drag |
| Over / around the wicket | O | OVER / AROUND |
| Bowl / lock pace | Space (twice) | BOWL (twice) |
| Choose bowler | 1–7 or Space (suggested) | Tap a bowler |
| Review (DRS) | V | REVIEW |
| Skip replay / cut-scene | Any key | Tap |
| Pause | Esc / P | ❚❚ |
| Settings | ⚙ on the menu or pause screen | ⚙ |

## Project layout
```
src/
  main.js        bootstrap, render loop, screen flow
  gameplay.js    ball-by-ball controller: delivery, batting, fielding AI, running, wickets
  match.js       rules and scoring (overs, strike rotation, innings, result)
  physics.js     ball flight, swing, spin, bounce, rolling (pure JS, used for AI prediction)
  humanoid.js    procedural low-poly players and keyframed animations
  stadium.js     ground, pitch, stumps, stands, crowd, lights
  cameraRig.js   broadcast and follow cameras
  input.js       keyboard, touch joystick, buttons, aiming
  ui.js          HUD, menus, scorecards
  audio.js       WebAudio-synthesised sound effects
  teams.js       fictional teams and players
  constants.js   dimensions and difficulty tuning
```

## CrazyGames integration (`src/platform.js`)
- SDK v3 loaded in `index.html`. All calls are guarded, so the game also runs on other hosts.
- `loadingStart/Stop`, `gameplayStart/Stop` (menus, pause, results), `happytime` (milestones), `reportGameCompletedPercentage`, `setGameContext`.
- Midgame ads only at level transitions (Next/Retry, innings break, Play again). Never on navigation.
- Rewarded ad: "revive" (+1 wicket or +3 balls) when you narrowly lose a chase. Offered at most once per attempt and never on two attempts in a row. There's always a coin alternative, it's hidden with an adblocker or when ads are disabled, and no reward is given on error.
- Game paused and UI blocked during ads; audio muted on `adStarted`. The SDK `muteAudio` setting overrides the in-game toggle.
- Progress saved with the Data module (falls back to localStorage). **In the submission form, choose "Yes, using the Data Module".**
- Relative asset paths (`vite.config.js` `base: './'`); arrow keys and space don't scroll the host page.

## Submission checklist
1. `npm run build`, then upload the contents of `dist/` (a ready zip is in `store/cricket-chase-3d-upload.zip`).
2. Covers in `store/`: 1920x1080, 800x1200, 800x800 (rendered in-engine; replace with nicer art if you can).
3. Preview video (15–20s, 1080p landscape and 2:3 portrait, no sound): record gameplay with OBS. Not included.
4. Test on the CrazyGames Preview tool (ads, Data module) before submitting.

## Character viewer (dev only)

With the dev server running, open `/viewer.html` (for example `http://localhost:5173/viewer.html`). It isn't part of the production build.

- The scene is laid out like the game: the pitch with both sets of stumps, and each character where it stands in a match (batter at the crease, keeper behind the stumps, umpire behind the bowler's stumps, bowler at the crease, fielder at cover point); the gallery stands on the outfield. The camera can't go below the ground.
- **Gallery**: every character in its kit variants and poses, one category at a time: batters (with or without helmet, gloves, bat), batting shots, keeper, bowlers (with or without the ball), fielders, umpires. Untick "Animate the poses" to freeze each on its key frame; click a figure to open it in the player.
- **Animation player**: any character and any clip, with play/pause, speed, a time scrubber, loop, the shot angle for batting clips, a bat-path trail, ball in hand, and camera presets (front, side, back, top, bowler's end, hands close-up, face, face ¾).
- **Sequences**: pace run-up and delivery, the four spinners' run-ups, batter running, fielder sprinting, run and dive into the crease.
- Deep links: `viewer.html?cat=shots`, `viewer.html?mode=player&preset=bowler&seq=pace&cam=side`, `...&preset=fielder&clip=catch&ball&cam=hands`.
  Player deep links also take `team=N`, `who=N` (player), `params={"a":-1.4}`, `t=0.45` (freeze the clip at that time), `vcam=x,y,z,tx,ty,tz` (free camera relative to the feet), `fov=30` and `nopanel` (for screenshots).

## Debug URL parameters (dev server only, stripped from production)
- `?level=N`: start a challenge level; `&auto=1` lets the AI play it
- `?screen=levels|locker|revive|cresult|menu|settings|howto|toss|drs`, `&coins=N`, `&stars=N`: preview screens
- `?nosdk`: skip the CrazyGames SDK (headless testing)
- `&until=bdry&after=S`: with `&warp`, stop S seconds after the first boundary (`until=wkt` after a wicket, `until=replay` during a replay)
- `&drop`: every catch is dropped; with `&trace&until=drop` it stops after a drop and traces who fields the ball
- `&mclick=x,y` / `&mhover=x,y`: with `&bowl&until=aim`, a mouse click / hover at screen fractions (click places the marker, hover shows the faint preview)
- `&padtap=u,v`: with `&bowl&until=aim`, simulate a tap on the line-and-length pad (u across from the off side, v down from the stumps)
- `&shuf=l|r`: hold a footwork button (shuffle left / right on screen) while you bat; `&batlog` entries now note left-handers (`L`)
- `&ushot=ground|loft|defend` / `&urun`: when you're batting, press that shot on time / call a run once the ball's in play; `&eyecam`: the batter's-eye camera- `&usherr=S`: with `&ushot`, a human-like timing error (S seconds); `&urun=hint` only runs when RUN glows. Dev runs (`&ushot`, `&auto`, `&botbowl`) never wait for a tip's READY
- `&uback`: with `&ushot&urun`, send the batters back just after they set off
- `&seed=N`: repeatable randomness; `&hq`: high quality at any window size; `&cover`: no HUD, title over the scene (store covers); `&trailer[&rec=PORT]`: record the store preview video frame by frame at 30 fps (a lofted shot from behind the batter, then a drive in the broadcast view; `&s1/&a1/&s2/&a2` choose the shots). Covers and videos in `store/` were made with `seed=5&time=night&hq&s2=ground&a2=1.25`
- `&perf`: show draw calls, triangles and texture/geometry counts each frame (to tune for phones)
- `&lod=lo|hi`: force every character into its low-detail (one skinned mesh) or full-detail model
- `?cover&freeze&force=loft&until=play&after=S&cam=x,y,z,lx,ly,lz,fov`: stage cover renders
- `?bat=1` / `?bowl=1`: skip menus and start batting or bowling
- `?auto=1`: AI vs AI demo match (`&overs=N`)
- `&warp=S`: fast-forward S seconds of game time
- `&stats`: dump ball-by-ball stats into the DOM
- `&debug`: on-screen error overlay
- `&tv=lbw`: every ball strikes the pad at a different point; on-field call plus DRS review each ball (mix of out and not out)
- `&tv=runout`: the batter pushes every ball to a ring fielder and runs; third umpire gives it out
- `&tv=runnotout`: the same, but the throw arrives just after he's home; third umpire gives it not out
- `&tv=edge`: half the balls nicked to the keeper, half played and missed; 50/50 umpire call, then DRS with UltraEdge
- `&forcereview`: the computer always reviews when it may; `&noreplay`: no automatic replays
- `&sheet=drive@0.2@{"a":0.3}|pull@0.2|...`: pose contact sheet of the striker (each clip at time t with optional params), seen from the off side, the bowler's end and the leg side; with `&nosdk&auto=1&freeze`
- `&batcam`: behind-the-batter camera even when the computer bats (with `&auto=1`); `&aispin`: the computer bowls spin (keeper up to the stumps)
- `&force=loft|ground|defend|leave|none&angle=A`, `&deliv=x,z`: force the computer batter's shot / bowler's pitching spot
- `&time=day|night`, `&diff=easy|medium|hard`
