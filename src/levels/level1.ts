import type {
  CollectiblePlacement,
  LevelData,
  ObstaclePlacement,
  Vec3Lit,
} from './types';

// "Bamboo Descent" — the v1 course (§5/§11). Authored entirely as data and
// consumed by the generic runner in World/TrackBuilder. A winding, net-downhill
// kart-style track with S-curves, a widened risk/reward branch, ramps, and a
// steepening final plunge so the pace rises toward the finish (§2).

const N = 22;
const controlPoints: Vec3Lit[] = [];
const halfWidths: number[] = [];
const banks: number[] = [];

{
  let y = 96;
  let z = 0;
  for (let i = 0; i <= N; i++) {
    const p = i / N;
    // Two combined sines: broad S-curves plus tighter switchbacks late.
    const x = 24 * Math.sin(p * Math.PI * 3.1) + 11 * Math.sin(p * Math.PI * 6.5 + 0.8);
    controlPoints.push({ x, y, z });

    // Widen through the branch section, pinch the late switchback.
    let hw = 6.5;
    if (p > 0.42 && p < 0.64) hw = 11.5; // branch: room for two lanes
    else if (p > 0.7 && p < 0.84) hw = 4.8; // tight switchback
    else if (p > 0.9) hw = 7.5; // open finish straight
    halfWidths.push(hw);

    // Advance downhill; grade steepens so the bottom is genuinely fast (§2).
    const grade = 0.11 + p * 0.34;
    const dz = 30;
    z -= dz;
    y -= dz * grade;
  }

  // Banking: tilt into the turns based on discrete heading change.
  for (let i = 0; i <= N; i++) {
    const a = controlPoints[Math.max(0, i - 1)];
    const b = controlPoints[i];
    const c = controlPoints[Math.min(N, i + 1)];
    const inDir = { x: b.x - a.x, z: b.z - a.z };
    const outDir = { x: c.x - b.x, z: c.z - b.z };
    // 2D cross product (y-up) gives turn direction & sharpness.
    const cross = inDir.x * outDir.z - inDir.z * outDir.x;
    const mag = Math.hypot(inDir.x, inDir.z) * Math.hypot(outDir.x, outDir.z) || 1;
    const turn = cross / mag; // -1..1-ish
    banks.push(Math.max(-0.32, Math.min(0.32, -turn * 0.9)));
  }
}

// Densely scatter fruit to draw lines; weave the lateral offset (§4).
const fruit: CollectiblePlacement[] = [];
for (let i = 0; i < 46; i++) {
  const t = 0.04 + (i / 46) * 0.92;
  const lateral = 0.55 * Math.sin(t * Math.PI * 9 + 0.5);
  fruit.push({ t, lateral, tier: 'fruit' });
}

const collectibles: CollectiblePlacement[] = [
  ...fruit,
  // Chinese food on riskier outer lines.
  { t: 0.2, lateral: -0.85, tier: 'food' },
  { t: 0.27, lateral: 0.85, tier: 'food' },
  { t: 0.36, lateral: -0.8, tier: 'food' },
  { t: 0.5, lateral: -0.85, tier: 'food' }, // collectible lane of the branch
  { t: 0.54, lateral: -0.8, tier: 'food' },
  { t: 0.58, lateral: -0.85, tier: 'food' },
  { t: 0.76, lateral: 0.7, tier: 'food' },
  { t: 0.88, lateral: -0.7, tier: 'food' },
  // Coins: sparse, on ramps & risky lines.
  { t: 0.31, lateral: 0.0, tier: 'coin', height: 3.2 }, // over first ramp
  { t: 0.52, lateral: 0.85, tier: 'coin' }, // ice fast-lane of the branch
  { t: 0.6, lateral: 0.85, tier: 'coin' },
  { t: 0.82, lateral: 0.0, tier: 'coin', height: 3.5 }, // over big ramp
  // Red envelope jackpots — worth going out of your way for.
  { t: 0.56, lateral: 0.92, tier: 'envelope' }, // deep in the ice lane
  { t: 0.83, lateral: 0.0, tier: 'envelope', height: 5.0 }, // top of the big ramp arc
];

const obstacles: ObstaclePlacement[] = [
  { t: 0.14, lateral: 0.2, type: 'rock' },
  { t: 0.23, lateral: -0.3, type: 'log' },
  { t: 0.4, lateral: 0.0, type: 'fence' },
  { t: 0.47, lateral: 0.0, type: 'rock' }, // sits near the branch fork
  { t: 0.68, lateral: -0.4, type: 'log' },
  { t: 0.72, lateral: 0.5, type: 'rock' },
  { t: 0.79, lateral: -0.2, type: 'fence' },
  { t: 0.91, lateral: 0.3, type: 'log' },
];

export const LEVEL_1: LevelData = {
  id: 'bamboo-descent',
  name: 'Bamboo Descent',
  parTime: 30,
  controlPoints,
  halfWidths,
  banks,
  surfaceZones: [
    // Default is grass; zones override bands of the ribbon.
    { tStart: 0.08, tEnd: 0.14, surface: 'stone' },
    { tStart: 0.24, tEnd: 0.3, surface: 'gravel' },
    { tStart: 0.33, tEnd: 0.4, surface: 'stone' },
    // The branch (≈0.43–0.63): fast/risky ice+boost on the right, safe
    // collectible-dense grass on the left (§5 branching).
    { tStart: 0.43, tEnd: 0.63, lateralMin: 0.1, lateralMax: 1, surface: 'ice' },
    { tStart: 0.5, tEnd: 0.6, lateralMin: 0.4, lateralMax: 1, surface: 'boost' },
    { tStart: 0.64, tEnd: 0.68, surface: 'water' }, // scrub speed into the switchback
    { tStart: 0.7, tEnd: 0.84, surface: 'leaves' }, // slippery tight section
    { tStart: 0.86, tEnd: 0.94, surface: 'mud', lateralMin: -1, lateralMax: -0.2 },
    { tStart: 0.94, tEnd: 1.0, surface: 'stone' }, // finish straight
  ],
  ramps: [
    { t: 0.31, lateral: 0.0, length: 0.03, rise: 2.6, width: 0.5 },
    { t: 0.82, lateral: 0.0, length: 0.045, rise: 4.2, width: 0.6 },
  ],
  bouncePads: [
    { t: 0.45, lateral: -0.6 },
    { t: 0.74, lateral: 0.4 },
  ],
  collectibles,
  obstacles,
  checkpointCount: 8,
};
