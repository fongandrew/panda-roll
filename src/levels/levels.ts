import type {
  BouncePadPlacement,
  CollectiblePlacement,
  Gap,
  LevelData,
  ObstaclePlacement,
  ObstacleType,
  OpenEdge,
  RampPlacement,
  SurfaceZone,
  Vec3Lit,
} from './types';
import type { SurfaceId } from '../world/Surfaces';
import { LEVEL_1 } from './level1';

// Hand-tuned, distinct courses built from a parametrized generator that keeps
// all the guard rails (tapered descent + flat run-out, chasms only on straight
// sections with full bounce-pad rows, collectibles off chasms, etc.). Each
// config has a fixed seed so the course is consistent every time.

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

export interface LevelConfig {
  id: string;
  name: string;
  seed: number;
  desc: number; // length (control points)
  ampA: number;
  freqA: number; // broad curves (low amp = straight)
  ampB: number;
  freqB: number; // wiggle
  baseHW: number; // track width
  branches: number; // alternate "tracks down"
  grippy: SurfaceId[];
  slippery: SurfaceId[];
  patchCount: [number, number];
  iceBias: number; // 0..1 chance a patch uses the slippery palette
  cliffCount: [number, number];
  rampCount: [number, number];
  obstacleCount: [number, number];
  obstacleTypes: ObstacleType[];
  obstacleSpread: number; // lateral spread (small = central hurdles)
  hurdleLine: boolean; // align the collectible line with the hurdles
  iceBase: boolean; // the whole track is ice (a few grippier patches over it)
  laneLow: SurfaceId | null; // a grippier "low" lane on one side
  overpasses: number; // decorative bridge spans the path passes under
  gap: boolean;
  bridges: number; // narrow sections with drops on BOTH sides
  gradeBase: number;
  gradeSteep: number;
}

export function buildLevel(cfg: LevelConfig): LevelData {
  const rnd = mulberry32(cfg.seed);
  const rng = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
  const irng = (lo: number, hi: number): number => Math.floor(rng(lo, hi + 1));
  const chance = (p: number): boolean => rnd() < p;
  const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];

  const DESC = cfg.desc;
  const PLATEAU = 4;
  const controlPoints: Vec3Lit[] = [];
  const halfWidths: number[] = [];
  const banks: number[] = [];

  const phaseA = rng(0, Math.PI * 2);
  const phaseB = rng(0, Math.PI * 2);
  const xOf = (p: number): number =>
    cfg.ampA * Math.sin(p * Math.PI * cfg.freqA + phaseA) +
    cfg.ampB * Math.sin(p * Math.PI * cfg.freqB + phaseB);

  // The "hurdle line": a gentle weave that both the hurdles and the dense
  // collectible line follow, so the rewarding line goes through the hurdles
  // while a clean line around them collects less.
  const hlPhase = rng(0, Math.PI * 2);
  const hlAt = (t: number): number => 0.5 * Math.sin(t * Math.PI * 2.4 + hlPhase);

  // Branch (widen) bands.
  const branches: Band[] = [];
  for (let k = 0; k < cfg.branches; k++) {
    const start = 0.3 + k * 0.3 + rng(-0.04, 0.04);
    const b: Band = { start, end: start + 0.12 };
    if (!branches.some((o) => overlaps(o, b, 0.04))) branches.push(b);
  }
  // Narrow bridge bands (drops on both sides), spread across the course.
  const bridgeBands: Band[] = [];
  for (let k = 0; k < cfg.bridges; k++) {
    const start = 0.18 + (k + 0.5) * (0.66 / Math.max(1, cfg.bridges)) + rng(-0.015, 0.015);
    const b: Band = { start, end: start + 0.04 };
    if (!bridgeBands.some((o) => overlaps(o, b, 0.04)) && !branches.some((o) => overlaps(o, b, 0.02))) {
      bridgeBands.push(b);
    }
  }

  const hwAt = (p: number): number => {
    if (p > 0.88) return cfg.baseHW + 1.5; // open finish straight
    if (bridgeBands.some((b) => p >= b.start && p <= b.end)) return 4.2; // narrow bridge
    if (branches.some((b) => p >= b.start && p <= b.end)) return cfg.baseHW + 4;
    return cfg.baseHW;
  };

  let y = 96;
  let z = 0;
  let descentLen = 0;
  const dz = 30;
  for (let i = 0; i <= DESC; i++) {
    const p = i / DESC;
    controlPoints.push({ x: xOf(p), y, z });
    halfWidths.push(hwAt(p));
    if (i > 0) {
      const a = controlPoints[i - 1];
      const b = controlPoints[i];
      descentLen += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
    const taper = p < 0.85 ? 1 : 1 - (p - 0.85) / 0.15;
    z -= dz;
    y -= dz * (cfg.gradeBase + p * cfg.gradeSteep) * taper;
  }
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
    halfWidths.push(cfg.baseHW + 3);
  }
  const M = controlPoints.length - 1;
  for (let i = 0; i <= M; i++) {
    const a = controlPoints[Math.max(0, i - 1)];
    const b = controlPoints[i];
    const c = controlPoints[Math.min(M, i + 1)];
    const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    const mag = Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(c.x - b.x, c.z - b.z) || 1;
    banks.push(Math.max(-0.32, Math.min(0.32, (-cross / mag) * 0.9)));
  }

  // --- Open cliffs + bridges (both-side drops) ---------------------------
  const openEdges: OpenEdge[] = [];
  const cliffBands: Band[] = [];
  for (const b of bridgeBands) {
    openEdges.push({ side: 'both', tStart: b.start, tEnd: b.end });
    cliffBands.push(b);
  }

  // --- Base surfaces (full-track ice + a grippier "low" lane) ------------
  const gaps: Gap[] = [];
  const bouncePads: BouncePadPlacement[] = [];
  const surfaceZones: SurfaceZone[] = [];
  if (cfg.iceBase) surfaceZones.push({ tStart: 0, tEnd: 1, surface: 'ice' });
  if (cfg.laneLow) {
    surfaceZones.push({ tStart: 0, tEnd: 1, lateralMin: -1, lateralMax: -0.25, surface: cfg.laneLow });
  }
  let gapBand: Band | null = null;
  let approachBand: Band | null = null;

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
  if (cfg.gap) {
    const windowed = (t: number): number => {
      let s = 0;
      let n = 0;
      for (let d = -0.04; d <= 0.041; d += 0.02) {
        s += curvatureAt(t + d);
        n++;
      }
      return s / n;
    };
    let gt = -1;
    let best = Infinity;
    for (let cand = 0.24; cand <= 0.66; cand += 0.01) {
      const onBridge = bridgeBands.some((b) => Math.abs((b.start + b.end) / 2 - cand) < 0.1);
      if (onBridge) continue;
      const cu = windowed(cand);
      if (cu < best) {
        best = cu;
        gt = cand;
      }
    }
    if (gt > 0 && best < 0.0055) {
      gaps.push({ tStart: gt, tEnd: gt + 0.006, exitT: gt + 0.02 });
      gapBand = { start: gt, end: gt + 0.006 };
      approachBand = { start: gt - 0.1, end: gt + 0.05 };
      surfaceZones.push({ tStart: gt - 0.05, tEnd: gt - 0.004, surface: 'boost' });
      for (const lateral of [-1.0, -0.5, 0, 0.5, 1.0]) bouncePads.push({ t: gt - 0.005, lateral });
    }
  }
  const clearOfChasm = (b: Band, pad = 0): boolean => !approachBand || !overlaps(b, approachBand, pad);

  // --- Surface patches (ice on the bridges; themed elsewhere) ------------
  for (const b of bridgeBands) surfaceZones.push({ tStart: b.start, tEnd: b.end, surface: 'ice' });
  const maxPatches = irng(cfg.patchCount[0], cfg.patchCount[1]);
  const placedBands: Band[] = approachBand ? [approachBand] : [];
  for (let i = 0; i < maxPatches * 4 && placedBands.length < maxPatches + (approachBand ? 1 : 0); i++) {
    const start = rng(0.1, 0.84);
    const band: Band = { start, end: start + rng(0.05, 0.09) };
    if (placedBands.some((bb) => overlaps(bb, band, 0.02))) continue;
    const allowSlippery = clearOfChasm(band, 0.04) && cfg.slippery.length > 0;
    const surface = allowSlippery && chance(cfg.iceBias) ? pick(cfg.slippery) : pick(cfg.grippy);
    surfaceZones.push({ tStart: band.start, tEnd: band.end, surface });
    placedBands.push(band);
  }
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

  // --- Extra open cliffs (one-sided), away from the chasm/bridges --------
  const maxCliffs = irng(cfg.cliffCount[0], cfg.cliffCount[1]);
  for (let i = 0; i < maxCliffs * 4 && cliffBands.length < bridgeBands.length + maxCliffs; i++) {
    const start = rng(0.15, 0.84);
    const band: Band = { start, end: start + rng(0.05, 0.08) };
    if (!clearOfChasm(band, 0.05)) continue;
    if (cliffBands.some((b) => overlaps(b, band, 0.06))) continue;
    openEdges.push({ side: pick(['left', 'right'] as const), tStart: band.start, tEnd: band.end });
    cliffBands.push(band);
  }

  // --- Ramps + extra bounce pads ----------------------------------------
  const ramps: RampPlacement[] = [];
  const rampTs: number[] = [];
  const maxRamps = irng(cfg.rampCount[0], cfg.rampCount[1]);
  const nearBridge = (t: number): boolean => bridgeBands.some((b) => t > b.start - 0.04 && t < b.end + 0.04);
  // Ramps may sit between bridges (tighter avoidance) so there's room for jumps.
  const onBridgeTight = (t: number): boolean => bridgeBands.some((b) => t > b.start - 0.018 && t < b.end + 0.018);
  for (let i = 0; i < maxRamps * 6 && ramps.length < maxRamps; i++) {
    const t = rng(0.16, 0.86);
    if (gapBand && Math.abs(t - gapBand.start) < 0.1) continue;
    if (onBridgeTight(t)) continue;
    if (rampTs.some((rt) => Math.abs(rt - t) < 0.07)) continue;
    ramps.push({ t, lateral: 0, length: rng(0.03, 0.05), rise: rng(2.4, 4), width: 0.6 });
    rampTs.push(t);
  }
  for (let i = 0; i < irng(1, 2); i++) {
    const t = rng(0.18, 0.86);
    if ((gapBand && Math.abs(t - gapBand.start) < 0.08) || nearBridge(t)) continue;
    bouncePads.push({ t, lateral: rng(-0.4, 0.4) });
  }

  const inChasm = (t: number): boolean => !!gapBand && t > gapBand.start - 0.02 && t < gapBand.end + 0.02;
  const onBridgeT = (t: number): boolean => bridgeBands.some((b) => t >= b.start - 0.01 && t <= b.end + 0.01);

  // --- Collectibles ------------------------------------------------------
  const collectibles: CollectiblePlacement[] = [];
  const fruitCount = irng(50, 70);
  const weaveFreq = rng(7, 12);
  const weavePhase = rng(0, Math.PI * 2);
  for (let i = 0; i < fruitCount; i++) {
    const t = 0.04 + (i / fruitCount) * 0.92;
    if (inChasm(t)) continue;
    let lateral: number;
    if (cfg.hurdleLine) {
      lateral = hlAt(t); // the fruit line runs right through the hurdles
    } else {
      // Keep the line near centre on narrow bridges so it doesn't lure you off.
      const amp = onBridgeT(t) ? 0.2 : 0.55;
      lateral = amp * Math.sin(t * weaveFreq + weavePhase);
    }
    collectibles.push({ t, lateral, tier: 'fruit' });
  }
  for (let i = 0; i < irng(7, 11); i++) {
    const t = rng(0.1, 0.9);
    if (inChasm(t) || onBridgeT(t)) continue;
    // On a hurdle level, the few "food" sit on the clean line away from hurdles.
    const lat = cfg.hurdleLine ? -Math.sign(hlAt(t) || 1) * rng(0.55, 0.8) : (chance(0.5) ? 1 : -1) * rng(0.55, 0.82);
    collectibles.push({ t, lateral: lat, tier: 'food' });
  }
  for (const rt of rampTs) collectibles.push({ t: rt, lateral: 0, tier: 'coin', height: 2.3 });
  for (const branch of branches)
    collectibles.push({ t: (branch.start + branch.end) / 2, lateral: rng(0.6, 0.82), tier: 'coin' });
  if (rampTs.length > 0) {
    collectibles.push({ t: rampTs[0], lateral: 0, tier: 'envelope', height: 2.8 });
  } else if (branches.length > 0) {
    collectibles.push({ t: (branches[0].start + branches[0].end) / 2, lateral: -0.78, tier: 'envelope' });
  }
  const safeCollectibles = collectibles.filter((c) => !inChasm(c.t));

  // --- Obstacles ---------------------------------------------------------
  const obstacles: ObstaclePlacement[] = [];
  const obsTs: number[] = [];
  const maxObstacles = irng(cfg.obstacleCount[0], cfg.obstacleCount[1]);
  for (let i = 0; i < maxObstacles * 4 && obstacles.length < maxObstacles; i++) {
    const t = rng(0.1, 0.92);
    if (approachBand && overlaps({ start: t, end: t }, approachBand, 0.01)) continue;
    if (onBridgeT(t)) continue; // keep bridges clear
    if (obsTs.some((ot) => Math.abs(ot - t) < 0.045)) continue;
    obstacles.push({
      t,
      // Hurdles sit on the reward line; otherwise spread laterally.
      lateral: cfg.hurdleLine ? hlAt(t) : rng(-cfg.obstacleSpread, cfg.obstacleSpread),
      type: pick(cfg.obstacleTypes),
    });
    obsTs.push(t);
  }

  // Decorative bridge spans the path passes under (visual variety).
  const overpasses: number[] = [];
  for (let k = 0; k < cfg.overpasses; k++) overpasses.push(0.3 + (k + 0.5) * (0.5 / Math.max(1, cfg.overpasses)));

  const parTime = Math.max(90, Math.min(280, Math.round((descentLen / 13) * 1.5)));

  return {
    id: cfg.id,
    name: cfg.name,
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
    overpasses,
    checkpointCount: Math.max(8, Math.round(DESC / 3)),
  };
}

// ---- The six courses (#3 is the hand-tuned Bamboo Descent) --------------

const GRASS: SurfaceId[] = ['stone', 'gravel', 'mud', 'water'];
const BROWN: SurfaceId[] = ['gravel', 'gravel', 'mud', 'mud', 'stone'];
const STONE: SurfaceId[] = ['stone', 'stone', 'gravel'];
const ICE: SurfaceId[] = ['ice', 'ice', 'ice', 'leaves'];

const base = {
  hurdleLine: false,
  iceBase: false,
  laneLow: null as SurfaceId | null,
  overpasses: 0,
};

const GENTLE_MEADOW = buildLevel({
  ...base,
  id: 'gentle-meadow',
  name: 'Gentle Meadow',
  seed: 101,
  desc: 34,
  ampA: 9,
  freqA: 1.7,
  ampB: 3,
  freqB: 4,
  baseHW: 9.5, // wide
  branches: 3, // different tracks down
  grippy: GRASS,
  slippery: ['leaves'],
  patchCount: [2, 3],
  iceBias: 0.1,
  cliffCount: [0, 1],
  rampCount: [1, 2],
  obstacleCount: [3, 5],
  obstacleTypes: ['rock', 'log'],
  obstacleSpread: 0.5,
  gap: false,
  bridges: 0,
  gradeBase: 0.09,
  gradeSteep: 0.22,
});

const HURDLE_RUN = buildLevel({
  ...base,
  id: 'hurdle-run',
  name: 'Hurdle Run',
  seed: 202,
  desc: 36,
  ampA: 7,
  freqA: 1.5, // straight
  ampB: 4,
  freqB: 5,
  baseHW: 7,
  branches: 1,
  grippy: BROWN,
  slippery: ['leaves'],
  patchCount: [3, 4],
  iceBias: 0.05,
  cliffCount: [0, 1],
  rampCount: [3, 4],
  obstacleCount: [12, 15], // lots of hurdles, on the reward line
  obstacleTypes: ['fence', 'fence', 'log'],
  obstacleSpread: 0.25,
  hurdleLine: true, // fruit line runs through the hurdles
  gap: false,
  bridges: 0,
  gradeBase: 0.1,
  gradeSteep: 0.28,
});

const FROZEN_RUSH = buildLevel({
  ...base,
  id: 'frozen-rush',
  name: 'Frozen Rush',
  seed: 404,
  desc: 36,
  ampA: 16,
  freqA: 2.4,
  ampB: 8,
  freqB: 6,
  baseHW: 9.5, // wide, so there's room for a high & low line
  branches: 1,
  grippy: STONE,
  slippery: ICE,
  patchCount: [1, 2], // ice base covers most of it
  iceBias: 0.9,
  cliffCount: [1, 2],
  rampCount: [1, 2],
  obstacleCount: [4, 6],
  obstacleTypes: ['rock', 'log'],
  obstacleSpread: 0.4,
  iceBase: true, // frozen the whole way
  laneLow: 'gravel', // a grippier, slower "low" lane on one side
  gap: true,
  bridges: 0,
  gradeBase: 0.14,
  gradeSteep: 0.46, // steep & fast
});

const WINDING_WAY = buildLevel({
  ...base,
  id: 'winding-way',
  name: 'Winding Way',
  seed: 505,
  desc: 54, // longer, so the extra curves stay makeable
  ampA: 30,
  freqA: 6.0, // much windier than the others
  ampB: 13,
  freqB: 10,
  baseHW: 7.5,
  branches: 3, // path forks
  grippy: GRASS,
  slippery: ['leaves'],
  patchCount: [3, 5],
  iceBias: 0.2,
  cliffCount: [1, 3],
  rampCount: [2, 3],
  obstacleCount: [5, 8],
  obstacleTypes: ['rock', 'log', 'fence'],
  obstacleSpread: 0.4,
  gap: true,
  bridges: 0,
  gradeBase: 0.1,
  gradeSteep: 0.32,
});

const ICY_BRIDGES = buildLevel({
  ...base,
  id: 'icy-bridges',
  name: 'Icy Bridges',
  seed: 606,
  desc: 46,
  ampA: 26,
  freqA: 4.6, // windier
  ampB: 12,
  freqB: 8,
  baseHW: 7,
  branches: 1, // a fork; the bridges add the other "different paths"
  grippy: STONE,
  slippery: ICE,
  patchCount: [10, 12],
  iceBias: 0.95,
  cliffCount: [1, 2],
  rampCount: [3, 4], // more jumps
  obstacleCount: [5, 8],
  obstacleTypes: ['rock', 'log', 'fence'],
  obstacleSpread: 0.35,
  overpasses: 2, // the path winds under a couple of bridges
  gap: true,
  bridges: 6, // lots of narrow drops-both-sides crossings
  gradeBase: 0.11,
  gradeSteep: 0.34,
});

/** The six selectable courses, in order. */
export const LEVELS: LevelData[] = [
  GENTLE_MEADOW,
  HURDLE_RUN,
  LEVEL_1, // Bamboo Descent — the original, hand-tuned
  FROZEN_RUSH,
  WINDING_WAY,
  ICY_BRIDGES,
];
