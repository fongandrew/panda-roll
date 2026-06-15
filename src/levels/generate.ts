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

// Procedural level generator. The goal is variety with *sound* design, so every
// output respects the guard rails we learned the hard way:
//
//  - A tapered descent + flat run-out plateau (finishControlIndex), so you never
//    roll off the end into the void.
//  - Bounded curvature so corners stay makeable at the (gentle) play speed.
//  - Mostly-grass surfaces with a few meaningful patches (never a rainbow), and
//    never a low-grip surface on a jump approach.
//  - At most one short chasm, always with a grippy boost approach + a full row
//    of bounce pads right before it, so it's a guaranteed-fun crossing.
//  - Sparse, short open cliffs that never overlap the chasm or its approach.
//  - Collectibles/obstacles kept off the chasm and out of the jump lane.
//
// Content is authored in playable t-space (0..1 = start..finish); the run-out is
// appended beyond the finish control point.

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

export function generateLevel(seed: number = (Math.random() * 1e9) | 0): LevelData {
  const rnd = mulberry32(seed);
  const rng = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
  const irng = (lo: number, hi: number): number => Math.floor(rng(lo, hi + 1));
  const chance = (p: number): boolean => rnd() < p;
  const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];

  // --- Geometry: descent control points + flat run-out --------------------
  const DESC = irng(20, 25);
  const PLATEAU = 4;
  const controlPoints: Vec3Lit[] = [];
  const halfWidths: number[] = [];
  const banks: number[] = [];

  // Bounded weave so corners are never too tight to make.
  const ampA = rng(16, 26);
  const freqA = rng(2.4, 3.4);
  const phaseA = rng(0, Math.PI * 2);
  const ampB = rng(6, 12);
  const freqB = rng(5, 7);
  const phaseB = rng(0, Math.PI * 2);

  // One branch (widen) band and an optional pinch (switchback) band.
  const branch: Band = { start: rng(0.45, 0.62), end: 0 };
  branch.end = branch.start + 0.12;
  const hasPinch = chance(0.6);
  const pinch: Band = { start: rng(0.7, 0.82), end: 0 };
  pinch.end = pinch.start + 0.07;

  const hwAt = (p: number): number => {
    if (p > 0.88) return 8; // open finish straight
    if (p >= branch.start && p <= branch.end) return 11;
    if (hasPinch && p >= pinch.start && p <= pinch.end) return 5.2;
    return rng(6.5, 7.5);
  };

  let y = 96;
  let z = 0;
  for (let i = 0; i <= DESC; i++) {
    const p = i / DESC;
    const x = ampA * Math.sin(p * Math.PI * freqA + phaseA) + ampB * Math.sin(p * Math.PI * freqB + phaseB);
    controlPoints.push({ x, y, z });
    halfWidths.push(hwAt(p));
    const taper = p < 0.85 ? 1 : 1 - (p - 0.85) / 0.15;
    const grade = (0.1 + p * 0.32) * taper;
    z -= 30;
    y -= 30 * grade;
  }
  // Flat run-out continuing the final heading.
  const last = controlPoints[DESC];
  const prev = controlPoints[DESC - 1];
  const dx = last.x - prev.x;
  const dz = last.z - prev.z;
  const len = Math.hypot(dx, dz) || 1;
  let px = last.x;
  let pz = last.z;
  for (let k = 1; k <= PLATEAU; k++) {
    px += (dx / len) * 28;
    pz += (dz / len) * 28;
    controlPoints.push({ x: px, y, z: pz });
    halfWidths.push(10);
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

  if (chance(0.6)) {
    // Put the chasm on the straightest section in range, so the bounce-jump
    // lands cleanly on track (a jump on a sharp curve is unfair).
    const curvatureAt = (t: number): number => {
      const idx = Math.max(1, Math.min(DESC - 1, Math.round(t * DESC)));
      const a = controlPoints[idx - 1];
      const b = controlPoints[idx];
      const c = controlPoints[idx + 1];
      const i1 = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const o1 = Math.hypot(c.x - b.x, c.z - b.z) || 1;
      const dot = ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z)) / (i1 * o1);
      return 1 - Math.max(-1, Math.min(1, dot)); // 0 = straight
    };
    let gt = 0.5;
    let bestCurv = Infinity;
    for (let cand = 0.42; cand <= 0.58; cand += 0.02) {
      const cu = curvatureAt(cand);
      if (cu < bestCurv) {
        bestCurv = cu;
        gt = cand;
      }
    }
    gaps.push({ tStart: gt, tEnd: gt + 0.006, exitT: gt + 0.02 });
    gapBand = { start: gt, end: gt + 0.006 };
    approachBand = { start: gt - 0.1, end: gt + 0.05 };
    // Boost strip + a full row of bounce pads right before the lip.
    surfaceZones.push({ tStart: gt - 0.05, tEnd: gt - 0.008, surface: 'boost' });
    for (const lateral of [-0.7, 0, 0.7]) bouncePads.push({ t: gt - 0.012, lateral });
  }

  const clearOfChasm = (b: Band, pad = 0): boolean => !approachBand || !overlaps(b, approachBand, pad);

  // --- Surface patches: mostly grass, a few meaningful ones ---------------
  const grippy: SurfaceId[] = ['stone', 'gravel', 'mud', 'water'];
  const slippery: SurfaceId[] = ['ice', 'leaves'];
  const patchCount = irng(2, 4);
  const placedBands: Band[] = approachBand ? [approachBand] : [];
  for (let i = 0; i < patchCount * 3 && surfaceZones.length < (gapBand ? 5 : 4); i++) {
    const start = rng(0.1, 0.84);
    const band: Band = { start, end: start + rng(0.05, 0.08) };
    if (placedBands.some((b) => overlaps(b, band, 0.02))) continue;
    // Low-grip surfaces are never allowed on/near a jump approach.
    const allowSlippery = clearOfChasm(band, 0.04);
    const surface = allowSlippery && chance(0.4) ? pick(slippery) : pick(grippy);
    surfaceZones.push({ tStart: band.start, tEnd: band.end, surface });
    placedBands.push(band);
  }
  // A boost reward lane in the branch (one side only) for risk/reward.
  if (clearOfChasm(branch, 0.02)) {
    const lo = chance(0.5) ? 0.2 : -1;
    surfaceZones.push({
      tStart: branch.start + 0.01,
      tEnd: branch.end - 0.01,
      lateralMin: lo,
      lateralMax: lo === 0.2 ? 1 : -0.2,
      surface: 'boost',
    });
  }

  // --- Sparse open cliffs (never near the chasm) -------------------------
  const openEdges: OpenEdge[] = [];
  const cliffBands: Band[] = [];
  const cliffCount = irng(0, 2);
  for (let i = 0; i < cliffCount * 3 && openEdges.length < cliffCount; i++) {
    const start = rng(0.18, 0.82);
    const band: Band = { start, end: start + rng(0.05, 0.07) };
    if (!clearOfChasm(band, 0.05)) continue;
    if (cliffBands.some((b) => overlaps(b, band, 0.06))) continue;
    openEdges.push({ side: pick(['left', 'right'] as const), tStart: band.start, tEnd: band.end });
    cliffBands.push(band);
  }

  // --- Ramps (air / coins), away from the chasm -------------------------
  const ramps: RampPlacement[] = [];
  const rampTs: number[] = [];
  const rampCount = irng(1, 2);
  for (let i = 0; i < rampCount * 3 && ramps.length < rampCount; i++) {
    const t = rng(0.18, 0.85);
    if (gapBand && Math.abs(t - gapBand.start) < 0.1) continue;
    if (rampTs.some((rt) => Math.abs(rt - t) < 0.12)) continue;
    ramps.push({ t, lateral: 0, length: rng(0.03, 0.05), rise: rng(2.4, 4), width: 0.6 });
    rampTs.push(t);
  }
  // Extra bounce pad or two for fun (away from the chasm).
  for (let i = 0; i < irng(1, 2); i++) {
    const t = rng(0.2, 0.85);
    if (gapBand && Math.abs(t - gapBand.start) < 0.08) continue;
    bouncePads.push({ t, lateral: rng(-0.5, 0.5) });
  }

  const inChasm = (t: number): boolean => !!gapBand && t > gapBand.start - 0.02 && t < gapBand.end + 0.02;

  // --- Collectibles ------------------------------------------------------
  const collectibles: CollectiblePlacement[] = [];
  const fruitCount = irng(36, 50);
  const weaveFreq = rng(7, 11);
  const weavePhase = rng(0, Math.PI * 2);
  for (let i = 0; i < fruitCount; i++) {
    const t = 0.04 + (i / fruitCount) * 0.92;
    if (inChasm(t)) continue;
    collectibles.push({ t, lateral: 0.5 * Math.sin(t * weaveFreq + weavePhase), tier: 'fruit' });
  }
  // Food on outer lines.
  for (let i = 0; i < irng(5, 8); i++) {
    const t = rng(0.12, 0.9);
    if (inChasm(t)) continue;
    collectibles.push({ t, lateral: (chance(0.5) ? 1 : -1) * rng(0.6, 0.85), tier: 'food' });
  }
  // Coins over ramps and in the branch.
  for (const rt of rampTs) collectibles.push({ t: rt, lateral: 0, tier: 'coin', height: 3.2 });
  collectibles.push({ t: (branch.start + branch.end) / 2, lateral: rng(0.6, 0.85), tier: 'coin' });
  // Envelope jackpots: one over a ramp, one near a cliff if present.
  if (rampTs.length > 0) {
    collectibles.push({ t: rampTs[0], lateral: 0, tier: 'envelope', height: 5 });
  } else {
    collectibles.push({ t: (branch.start + branch.end) / 2, lateral: -0.8, tier: 'envelope' });
  }
  if (cliffBands.length > 0) {
    const c = cliffBands[0];
    const side = openEdges[0].side === 'left' ? -1 : 1;
    collectibles.push({ t: (c.start + c.end) / 2, lateral: side * 0.95, tier: 'envelope' });
  }
  // Final guard: nothing floating over the chasm.
  const safeCollectibles = collectibles.filter((c) => !inChasm(c.t));

  // --- Obstacles (spaced, off the chasm & jump lane) ---------------------
  const obstacles: ObstaclePlacement[] = [];
  const obsTs: number[] = [];
  const obstacleCount = irng(4, 7);
  const types = ['rock', 'log', 'fence'] as const;
  for (let i = 0; i < obstacleCount * 3 && obstacles.length < obstacleCount; i++) {
    const t = rng(0.1, 0.92);
    if (approachBand && overlaps({ start: t, end: t }, approachBand, 0.01)) continue;
    if (obsTs.some((ot) => Math.abs(ot - t) < 0.06)) continue;
    obstacles.push({ t, lateral: rng(-0.4, 0.4), type: pick(types as unknown as ('rock' | 'log' | 'fence')[]) });
    obsTs.push(t);
  }

  return {
    id: `random-${seed}`,
    name: `Random Descent #${seed % 10000}`,
    parTime: 90,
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
    checkpointCount: 8,
  };
}
