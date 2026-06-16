import type {
  BouncePadPlacement,
  CollectiblePlacement,
  Gap,
  LevelData,
  ObstaclePlacement,
  OpenEdge,
  RampPlacement,
  SurfaceZone,
  Vec3Lit,
} from './types';
import type { SurfaceId } from '../world/Surfaces';

// Procedural level generator. Goal: lots of variety with *sound* design — every
// output respects the guard rails we learned the hard way:
//
//  - Tapered descent + flat run-out plateau (finishControlIndex): never roll off
//    the end into the void.
//  - Bounded curvature so corners stay makeable at the (gentle) play speed.
//  - Mostly-grass surfaces with a few meaningful patches (never a rainbow), and
//    never a low-grip surface on a jump approach.
//  - At most one short chasm, on the straightest nearby section, always with a
//    grippy boost approach + a full row of bounce pads (and falling in respawns
//    you across — never a soft-lock).
//  - Sparse, short open cliffs that never overlap the chasm or its approach.
//  - Collectibles kept off the chasm; envelopes/coins kept low & reachable.
//
// Variety comes from a random "theme" plus widely-varied geometry. Content is
// authored in playable t-space (0..1 = start..finish); the run-out is appended
// beyond the finish control point.

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Band {
  start: number;
  end: number;
}
const overlaps = (a: Band, b: Band, pad = 0): boolean =>
  a.start < b.end + pad && b.start < a.end + pad;

interface Theme {
  name: string;
  grippy: SurfaceId[]; // weighted pool for "safe" patches (repeats = heavier)
  slippery: SurfaceId[]; // low-grip pool, only used away from jumps
  patchCount: [number, number];
  branchCount: number;
  cliffCount: [number, number];
  rampCount: [number, number];
  obstacleCount: [number, number];
  gapChance: number;
}

const THEMES: Theme[] = [
  {
    name: 'Bamboo Forest',
    grippy: ['stone', 'gravel', 'mud', 'water', 'boost'],
    slippery: ['leaves'],
    patchCount: [2, 4],
    branchCount: 1,
    cliffCount: [1, 2],
    rampCount: [1, 2],
    obstacleCount: [5, 8],
    gapChance: 0.55,
  },
  {
    name: 'Frozen Pass',
    grippy: ['stone', 'gravel', 'water'],
    slippery: ['ice', 'ice', 'leaves'],
    patchCount: [3, 5],
    branchCount: 1,
    cliffCount: [1, 3],
    rampCount: [1, 2],
    obstacleCount: [4, 7],
    gapChance: 0.5,
  },
  {
    name: 'Rocky Gorge',
    grippy: ['stone', 'stone', 'gravel', 'gravel', 'mud'],
    slippery: ['leaves'],
    patchCount: [3, 5],
    branchCount: 1,
    cliffCount: [2, 3],
    rampCount: [2, 3],
    obstacleCount: [6, 9],
    gapChance: 0.7,
  },
  {
    name: 'Speedway',
    grippy: ['boost', 'boost', 'stone', 'stone'],
    slippery: ['ice', 'leaves'],
    patchCount: [2, 4],
    branchCount: 2,
    cliffCount: [0, 1],
    rampCount: [2, 3],
    obstacleCount: [3, 5],
    gapChance: 0.45,
  },
  {
    name: 'Muddy Meadow',
    grippy: ['mud', 'mud', 'water', 'gravel', 'stone'],
    slippery: ['leaves'],
    patchCount: [3, 5],
    branchCount: 1,
    cliffCount: [0, 2],
    rampCount: [1, 2],
    obstacleCount: [5, 8],
    gapChance: 0.5,
  },
];

export function generateLevel(seed: number = (Math.random() * 1e9) | 0): LevelData {
  const rnd = mulberry32(seed);
  const rng = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
  const irng = (lo: number, hi: number): number => Math.floor(rng(lo, hi + 1));
  const chance = (p: number): boolean => rnd() < p;
  const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];

  const theme = pick(THEMES);

  // --- Geometry: descent control points + flat run-out --------------------
  // ~50% longer than before, with wide variance.
  const DESC = irng(30, 42);
  const PLATEAU = 4;
  const controlPoints: Vec3Lit[] = [];
  const halfWidths: number[] = [];
  const banks: number[] = [];

  // Varied weave: two (sometimes three) sines with bounded amplitude/frequency
  // so corners are always makeable. Long, gentle vs. tight & wiggly per seed.
  const ampA = rng(14, 30);
  const freqA = rng(2.0, 4.2);
  const phaseA = rng(0, Math.PI * 2);
  const ampB = rng(4, 14);
  const freqB = rng(4.5, 8);
  const phaseB = rng(0, Math.PI * 2);
  const useC = chance(0.5);
  const ampC = useC ? rng(3, 8) : 0;
  const freqC = rng(8, 12);
  const phaseC = rng(0, Math.PI * 2);
  const xOf = (p: number): number =>
    ampA * Math.sin(p * Math.PI * freqA + phaseA) +
    ampB * Math.sin(p * Math.PI * freqB + phaseB) +
    ampC * Math.sin(p * Math.PI * freqC + phaseC);

  const baseHW = rng(6, 8);
  const dz = rng(28, 34);
  const gradeBase = rng(0.08, 0.13);
  const gradeSteep = rng(0.22, 0.4);

  // Branch (widen) bands and an optional pinch band.
  const branches: Band[] = [];
  for (let k = 0; k < theme.branchCount; k++) {
    const start = 0.32 + k * 0.28 + rng(-0.04, 0.04);
    const b: Band = { start, end: start + rng(0.1, 0.14) };
    if (!branches.some((o) => overlaps(o, b, 0.04))) branches.push(b);
  }
  const hasPinch = chance(0.6);
  const pinchStart = rng(0.68, 0.82);
  const pinch: Band = { start: pinchStart, end: pinchStart + 0.07 };

  const hwAt = (p: number): number => {
    if (p > 0.88) return Math.max(8, baseHW + 1.5); // open finish straight
    if (branches.some((b) => p >= b.start && p <= b.end)) return baseHW + 4;
    if (hasPinch && p >= pinch.start && p <= pinch.end) return Math.max(5.6, baseHW - 1.5);
    return baseHW;
  };

  let y = 96;
  let z = 0;
  let descentLen = 0;
  for (let i = 0; i <= DESC; i++) {
    const p = i / DESC;
    const x = xOf(p);
    controlPoints.push({ x, y, z });
    halfWidths.push(hwAt(p));
    if (i > 0) {
      const a = controlPoints[i - 1];
      const b = controlPoints[i];
      descentLen += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
    const taper = p < 0.85 ? 1 : 1 - (p - 0.85) / 0.15;
    const grade = (gradeBase + p * gradeSteep) * taper;
    z -= dz;
    y -= dz * grade;
  }
  // Flat run-out continuing the final heading.
  const last = controlPoints[DESC];
  const prev = controlPoints[DESC - 1];
  const ddx = last.x - prev.x;
  const ddz = last.z - prev.z;
  const len = Math.hypot(ddx, ddz) || 1;
  let px = last.x;
  let pz = last.z;
  for (let k = 1; k <= PLATEAU; k++) {
    px += (ddx / len) * dz;
    pz += (ddz / len) * dz;
    controlPoints.push({ x: px, y, z: pz });
    halfWidths.push(baseHW + 3);
  }
  // Banks from discrete curvature.
  const M = controlPoints.length - 1;
  for (let i = 0; i <= M; i++) {
    const a = controlPoints[Math.max(0, i - 1)];
    const b = controlPoints[i];
    const c = controlPoints[Math.min(M, i + 1)];
    const inX = b.x - a.x;
    const inZ = b.z - a.z;
    const outX = c.x - b.x;
    const outZ = c.z - b.z;
    const cross = inX * outZ - inZ * outX;
    const mag = Math.hypot(inX, inZ) * Math.hypot(outX, outZ) || 1;
    banks.push(Math.max(-0.32, Math.min(0.32, (-cross / mag) * 0.9)));
  }

  // --- One optional chasm, always made fair ------------------------------
  const gaps: Gap[] = [];
  const bouncePads: BouncePadPlacement[] = [];
  const surfaceZones: SurfaceZone[] = [];
  let gapBand: Band | null = null;
  let approachBand: Band | null = null;

  if (chance(theme.gapChance)) {
    const curvatureAt = (t: number): number => {
      const idx = Math.max(1, Math.min(DESC - 1, Math.round(t * DESC)));
      const a = controlPoints[idx - 1];
      const b = controlPoints[idx];
      const c = controlPoints[idx + 1];
      const i1 = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const o1 = Math.hypot(c.x - b.x, c.z - b.z) || 1;
      const dot = ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z)) / (i1 * o1);
      return 1 - Math.max(-1, Math.min(1, dot));
    };
    // Average curvature over the approach+landing window — a jump on a curve
    // drifts you into the side wall and into the cut, so require it genuinely
    // straight; if nowhere qualifies, skip the chasm for this seed.
    const windowed = (t: number): number => {
      let sum = 0;
      let n = 0;
      for (let d = -0.04; d <= 0.041; d += 0.02) {
        sum += curvatureAt(t + d);
        n++;
      }
      return sum / n;
    };
    let gt = -1;
    let bestCurv = Infinity;
    for (let cand = 0.24; cand <= 0.66; cand += 0.01) {
      const cu = windowed(cand);
      if (cu < bestCurv) {
        bestCurv = cu;
        gt = cand;
      }
    }
    if (gt > 0 && bestCurv < 0.0055) {
      gaps.push({ tStart: gt, tEnd: gt + 0.006, exitT: gt + 0.02 });
      gapBand = { start: gt, end: gt + 0.006 };
      approachBand = { start: gt - 0.1, end: gt + 0.05 };
      surfaceZones.push({ tStart: gt - 0.05, tEnd: gt - 0.004, surface: 'boost' });
      // Pads right at the lip, so the bounce only has to clear the gap itself.
      for (const lateral of [-1.0, -0.5, 0, 0.5, 1.0]) bouncePads.push({ t: gt - 0.005, lateral });
    }
  }

  const clearOfChasm = (b: Band, pad = 0): boolean => !approachBand || !overlaps(b, approachBand, pad);

  // --- Surface patches: mostly grass, a few themed ones ------------------
  const maxPatches = irng(theme.patchCount[0], theme.patchCount[1]);
  const placedBands: Band[] = approachBand ? [approachBand] : [];
  for (let i = 0; i < maxPatches * 4 && placedBands.length < maxPatches + (approachBand ? 1 : 0); i++) {
    const start = rng(0.1, 0.84);
    const band: Band = { start, end: start + rng(0.05, 0.09) };
    if (placedBands.some((b) => overlaps(b, band, 0.02))) continue;
    const allowSlippery = clearOfChasm(band, 0.04) && theme.slippery.length > 0;
    const surface = allowSlippery && chance(0.45) ? pick(theme.slippery) : pick(theme.grippy);
    surfaceZones.push({ tStart: band.start, tEnd: band.end, surface });
    placedBands.push(band);
  }
  // Boost reward lane in each branch (one side) for risk/reward.
  for (const branch of branches) {
    if (!clearOfChasm(branch, 0.02)) continue;
    const right = chance(0.5);
    surfaceZones.push({
      tStart: branch.start + 0.01,
      tEnd: branch.end - 0.01,
      lateralMin: right ? 0.2 : -1,
      lateralMax: right ? 1 : -0.2,
      surface: 'boost',
    });
  }

  // --- Sparse open cliffs (never near the chasm) -------------------------
  const openEdges: OpenEdge[] = [];
  const cliffBands: Band[] = [];
  const maxCliffs = irng(theme.cliffCount[0], theme.cliffCount[1]);
  for (let i = 0; i < maxCliffs * 4 && openEdges.length < maxCliffs; i++) {
    const start = rng(0.15, 0.84);
    const band: Band = { start, end: start + rng(0.05, 0.08) };
    if (!clearOfChasm(band, 0.05)) continue;
    if (cliffBands.some((b) => overlaps(b, band, 0.06))) continue;
    openEdges.push({ side: pick(['left', 'right'] as const), tStart: band.start, tEnd: band.end });
    cliffBands.push(band);
  }

  // --- Ramps (air / coins), away from the chasm -------------------------
  const ramps: RampPlacement[] = [];
  const rampTs: number[] = [];
  const maxRamps = irng(theme.rampCount[0], theme.rampCount[1]);
  for (let i = 0; i < maxRamps * 4 && ramps.length < maxRamps; i++) {
    const t = rng(0.16, 0.86);
    if (gapBand && Math.abs(t - gapBand.start) < 0.1) continue;
    if (rampTs.some((rt) => Math.abs(rt - t) < 0.1)) continue;
    ramps.push({ t, lateral: 0, length: rng(0.03, 0.05), rise: rng(2.4, 4), width: 0.6 });
    rampTs.push(t);
  }
  for (let i = 0; i < irng(1, 3); i++) {
    const t = rng(0.18, 0.86);
    if (gapBand && Math.abs(t - gapBand.start) < 0.08) continue;
    bouncePads.push({ t, lateral: rng(-0.5, 0.5) });
  }

  const inChasm = (t: number): boolean => !!gapBand && t > gapBand.start - 0.02 && t < gapBand.end + 0.02;

  // --- Collectibles ------------------------------------------------------
  const collectibles: CollectiblePlacement[] = [];
  const fruitCount = irng(48, 70); // more, since the track is longer
  const weaveFreq = rng(7, 12);
  const weavePhase = rng(0, Math.PI * 2);
  const weaveAmp = rng(0.4, 0.6);
  for (let i = 0; i < fruitCount; i++) {
    const t = 0.04 + (i / fruitCount) * 0.92;
    if (inChasm(t)) continue;
    collectibles.push({ t, lateral: weaveAmp * Math.sin(t * weaveFreq + weavePhase), tier: 'fruit' });
  }
  for (let i = 0; i < irng(7, 11); i++) {
    const t = rng(0.1, 0.9);
    if (inChasm(t)) continue;
    collectibles.push({ t, lateral: (chance(0.5) ? 1 : -1) * rng(0.55, 0.82), tier: 'food' });
  }
  // Coins over ramps (kept low) and in the branches.
  for (const rt of rampTs) collectibles.push({ t: rt, lateral: 0, tier: 'coin', height: 2.3 });
  for (const branch of branches)
    collectibles.push({ t: (branch.start + branch.end) / 2, lateral: rng(0.6, 0.82), tier: 'coin' });
  // Envelope jackpots — low/reachable. One over a ramp, one near a cliff if any.
  if (rampTs.length > 0) {
    collectibles.push({ t: rampTs[0], lateral: 0, tier: 'envelope', height: 2.8 });
  } else if (branches.length > 0) {
    collectibles.push({ t: (branches[0].start + branches[0].end) / 2, lateral: -0.78, tier: 'envelope' });
  }
  if (cliffBands.length > 0) {
    const c = cliffBands[0];
    const side = openEdges[0].side === 'left' ? -1 : 1;
    collectibles.push({ t: (c.start + c.end) / 2, lateral: side * 0.85, tier: 'envelope' });
  }
  const safeCollectibles = collectibles.filter((c) => !inChasm(c.t));

  // --- Obstacles (spaced, off the chasm & jump lane) ---------------------
  const obstacles: ObstaclePlacement[] = [];
  const obsTs: number[] = [];
  const maxObstacles = irng(theme.obstacleCount[0], theme.obstacleCount[1]);
  const types: ('rock' | 'log' | 'fence')[] = ['rock', 'log', 'fence'];
  for (let i = 0; i < maxObstacles * 4 && obstacles.length < maxObstacles; i++) {
    const t = rng(0.1, 0.92);
    if (approachBand && overlaps({ start: t, end: t }, approachBand, 0.01)) continue;
    if (obsTs.some((ot) => Math.abs(ot - t) < 0.05)) continue;
    obstacles.push({ t, lateral: rng(-0.45, 0.45), type: pick(types) });
    obsTs.push(t);
  }

  // Generous par scaled to the actual course length & gentle play speed.
  const parTime = Math.max(90, Math.min(260, Math.round((descentLen / 13) * 1.5)));

  return {
    id: `random-${seed}`,
    name: `${theme.name} #${seed % 10000}`,
    parTime,
    controlPoints,
    halfWidths,
    banks,
    bankHeight: 9,
    finishControlIndex: DESC,
    openEdges,
    gaps,
    surfaceZones,
    ramps,
    bouncePads,
    collectibles: safeCollectibles,
    obstacles,
    checkpointCount: Math.max(8, Math.round(DESC / 3)),
  };
}
