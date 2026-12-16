# Willow Strike 3D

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
- **Instant replays** of sixes and wickets in slow motion (skippable), plus fireworks
- **Quick Match**: full limited-overs match against the computer: toss, two innings, target chase and result with scorecards
- Batting: aimed shots (ground, lofted, block), timing feedback, edges, top edges, running between the wickets
- Bowling: pace and spin bowlers with variations (straight, inswing, outswing; turn, googly or arm ball, top-spinner), pitch-marker aiming, and a vertical pace bar (slower balls to max effort)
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
| Pause | Esc / P | ❚❚ |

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
1. `npm run build`, then upload the contents of `dist/` (a ready zip is in `store/willow-strike-3d-upload.zip`).
2. Covers in `store/`: 1920x1080, 800x1200, 800x800 (rendered in-engine; replace with nicer art if you can).
3. Preview video (15–20s, 1080p landscape and 2:3 portrait, no sound): record gameplay with OBS. Not included.
4. Test on the CrazyGames Preview tool (ads, Data module) before submitting.

## Debug URL parameters (dev server only, stripped from production)
- `?level=N`: start a challenge level; `&auto=1` lets the AI play it
- `?screen=levels|locker|revive|cresult|menu`, `&coins=N`, `&stars=N`: preview screens
- `?nosdk`: skip the CrazyGames SDK (headless testing)
- `?cover&freeze&force=loft&until=play&after=S&cam=x,y,z,lx,ly,lz,fov`: stage cover renders
- `?bat=1` / `?bowl=1`: skip menus and start batting or bowling
- `?auto=1`: AI vs AI demo match (`&overs=N`)
- `&warp=S`: fast-forward S seconds of game time
- `&stats`: dump ball-by-ball stats into the DOM
- `&debug`: on-screen error overlay
