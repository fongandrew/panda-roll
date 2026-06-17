# 🐼 Panda Roll

A cute downhill rolling-ball game. A panda rolls down a winding hill — you
**steer** through the curves and **jump** over trouble. Speed earns points but
fights your steering, so the game is about finding the perfect line and riding
it clean.

Single web build that runs in a desktop browser and on mobile / iPad touch,
built with **Three.js + Rapier** (per the design spec).

## Run it

```bash
npm install
npm run dev      # http://localhost:5173  (vite dev server)
```

```bash
npm run build    # type-check + production build into dist/
npm run preview  # serve the production build
```

## Controls

| Action | Desktop | Touch |
|---|---|---|
| Steer | A/D or ← → / left stick | drag the lower-left virtual stick |
| Jump | Space / face button | tap **JUMP** (lower-right) |
| Camera nudge | drag mouse / right stick | auto-follow only |
| Pause | Esc / Start | pause button (top-center) |

All input routes through an abstract action map (`steerAxis`, `jump`,
`cameraNudge`, `pause`) — gameplay never reads raw keys/touches. The last-used
device is detected to swap prompts and hide touch controls when a physical input
is active. Plays in **landscape**; a rotate-device gate shows in portrait.

## How it plays (design → code)

- **Speed vs. control (core):** steering authority drops as speed rises —
  `authority = baseAuthority * clamp(1 - speed/maxSteerSpeed, minAuthority, 1) * grip`
  (`player/PandaController.ts`).
- **Rising pace:** the track grade steepens toward the bottom and a gentle pace
  assist ramps with progress, so the final stretch is genuinely fast.
- **Surfaces:** data-driven materials (`{frictionMultiplier, gripMultiplier,
  maxSpeedMultiplier}`) — grass, stone, ice, mud, gravel, wet leaves, boost
  strip, shallow water (`world/Surfaces.ts`).
- **Scoring:** `CollectibleValue * Combo + TimeBonus + AirBonus`. Combo builds on
  quick successive pickups and resets on a miss or a fall (`scoring/Scoring.ts`).
- **Collectibles:** fruit (common) → Chinese food (riskier) → coins → red
  envelope jackpot, contactless-on-touch.
- **Forgiving valley:** grassy bamboo hills rise on both sides and keep you on
  the track. Falling is rare and deliberate — only a couple of open cliffs and
  one chasm to jump.
- **Off-track reset:** falling resets the panda to the **center** of the track
  (so you don't immediately fall off again), and to the **far side** of a chasm
  you fell into — with a brief dazed beat. It costs time and breaks the combo,
  but never ends the run.
- **Feel:** squash & stretch, speed lines + camera pullback + dust trail,
  rumble that tracks speed, panda expressions (scream at top speed, dazed on a
  fall), pickup pops, and finish-line confetti + score count-up.
- **Mood-o-meter:** a top-center bar (😢 → 😄) that fills as the panda is fed
  fruit/food/coins/hóngbāo and drops when it hits things or falls — it roughly
  tracks how well you're doing.

## Architecture

```
src/
  main.ts                 bootstrap (awaits Rapier WASM)
  game/Game.ts            orchestrator: loop, state machine, wiring
  physics/Physics.ts      Rapier world wrapper (capped fixed step)
  world/
    Spline.ts             arc-length Catmull-Rom centerline + banked frame
    World.ts              generic level runner: track mesh + trimesh collider,
                          collectibles, obstacles, bounce pads, checkpoints
    Surfaces.ts           data-driven surface materials
  player/
    Panda.ts              character: tumbling body + billboarded face, S&S
    PandaController.ts    steering / jump / surfaces / pace / pickups / reset
  camera/ChaseCamera.ts   damped chase cam, speed pullback, turn lead, shake
  input/                  abstract action map: keyboard/mouse, gamepad, touch
  scoring/Scoring.ts      collectible value, combo, time, air
  fx/Particles.ts         pooled additive particles (pops, dust, confetti)
  audio/Audio.ts          fully synthesized WebAudio (no binary assets)
  ui/                     HUD, menus, orientation gate, styles
  levels/                 data-driven level format + level1 ("Bamboo Descent")
```

## Data-driven levels

Levels are pure data (`levels/types.ts`): centerline control points, per-point
half-widths and banks, surface zones, collectible/obstacle/bounce-pad/ramp
placements, checkpoint count, and `parTime`. The generic `World` runner builds
everything from a `LevelData` object, so adding a course is data-only — no engine
changes. `levels/level1.ts` is the v1 course (one winding ~30s valley descent
with side hills, a boost-lane vs. collectible-line **branch**, two open-cliff
fall spots, and one chasm to jump).

### The six courses

The title screen lets you pick from **six distinct courses** (`levels/levels.ts`):
Gentle Meadow (wide, straight, branching tracks), Hurdle Run (straight + lots of
jumps), Bamboo Descent (the original hand-tuned course), Frozen Rush (fast & icy),
Winding Way (very curvy), and Icy Bridges (curvy + narrow bridges with drops on
both sides + icy patches). Each is produced by a parametrized `buildLevel(config)`
with a fixed seed (so it's consistent), reusing the guard rails distilled from
playtesting: a tapered descent + flat run-out, bounded curvature, never a low-grip
surface on a jump approach, chasms only on the straightest nearby section with a
boost approach + a full row of bounce pads (and falling in always respawns you
across — never a soft-lock), and collectibles kept off chasms. Swapping levels
rebuilds the Rapier world and the runner.

## Tuning knobs

Gameplay constants live at the top of `PandaController.ts` (speed, steering
authority, pace ramp, jump/bounce strength, respawn time), `Scoring.ts` (combo
window/step, time & air rates), `Surfaces.ts` (per-surface values), and
`ChaseCamera.ts` (distances, FOV, turn lead). These map directly to the spec's
"remaining tuning" list and are meant to be dialed in on a real device.

## Performance notes

Targets 60 fps on desktop / mid-tier tablet with a 30 fps floor on older phones:
capped device pixel ratio, instanced collectibles/scenery, shadows enabled on
desktop only, fog-limited draw distance, a capped fixed physics step, and a
single pooled particle system.
