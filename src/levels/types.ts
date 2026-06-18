// Data-driven level format (§5/§10). A generic runner (World/TrackBuilder)
// consumes this; adding a new course means adding another LevelData object,
// no engine changes.

import type { SurfaceId } from '../world/Surfaces';

export interface Vec3Lit {
  x: number;
  y: number;
  z: number;
}

export type CollectibleTier = 'fruit' | 'food' | 'coin' | 'envelope';

export interface CollectiblePlacement {
  /** Normalized progress along the centerline, 0 (start) .. 1 (finish). */
  t: number;
  /** Lateral offset across the track, -1 (left edge) .. 1 (right edge). */
  lateral: number;
  tier: CollectibleTier;
  /** Optional extra height above the surface (for items over ramps/jumps). */
  height?: number;
}

export type ObstacleType = 'rock' | 'log' | 'fence';

export interface ObstaclePlacement {
  t: number;
  lateral: number;
  type: ObstacleType;
}

export interface BouncePadPlacement {
  t: number;
  lateral: number;
}

export interface SurfaceZone {
  tStart: number;
  tEnd: number;
  /** Lateral band the zone covers, -1 .. 1. Defaults to full width. */
  lateralMin?: number;
  lateralMax?: number;
  surface: SurfaceId;
}

export interface RampPlacement {
  /** Center of the ramp along the track. */
  t: number;
  lateral: number;
  /** How far along t the ramp extends. */
  length: number;
  /** Peak lip height. */
  rise: number;
  width: number;
}

/**
 * A stretch where the grassy side hill is removed, leaving an open cliff you can
 * fall off (§5 edges & falling). These are the deliberate, sparse fall spots —
 * everywhere else the raised sides keep you on the track.
 */
export interface OpenEdge {
  side: 'left' | 'right' | 'both';
  tStart: number;
  tEnd: number;
}

/**
 * A chasm across the floor that must be jumped. Falling in resets the panda to
 * `exitT` — i.e. on the far side, so it never traps you (§5).
 */
export interface Gap {
  tStart: number;
  tEnd: number;
  /** Centerline progress to respawn at after a fall (the far side). */
  exitT: number;
}

export interface LevelData {
  id: string;
  name: string;
  /** Target clean-run time in seconds (§4 TimeBonus, §5). */
  parTime: number;
  /** Centerline control points, top of hill first. Catmull-Rom interpolated. */
  controlPoints: Vec3Lit[];
  /** Half-width of the track ribbon in world units (per control point). */
  halfWidths: number[];
  /** Banking angle (radians) per control point; positive banks toward +lateral. */
  banks?: number[];
  surfaceZones: SurfaceZone[];
  collectibles: CollectiblePlacement[];
  obstacles: ObstaclePlacement[];
  bouncePads: BouncePadPlacement[];
  ramps: RampPlacement[];
  /** Open-cliff fall spots; elsewhere the raised sides block falling. */
  openEdges: OpenEdge[];
  /** Chasms to jump across. */
  gaps: Gap[];
  /** Tall central hills that split the (widened) track into left/right forks. */
  mounds?: { tStart: number; tEnd: number }[];
  /** A continuous raised "high lane" on one side with fork on/off ramps. */
  shelf?: {
    side: 1 | -1;
    height: number;
    innerLN: number;
    tStart: number;
    /** End of the high-lane segment (defaults to 0.86 = most of the course). */
    tEnd?: number;
    forks: { tStart: number; tEnd: number }[];
  };
  /** How high (world units) the grassy side hills rise at the track edge. */
  bankHeight: number;
  /**
   * Visual theme for the side terrain & scenery. 'snow' frosts the banks,
   * mountainsides, trees and distant valley so the course reads as a snowy
   * mountain; defaults to the green meadow/forest look.
   */
  theme?: 'green' | 'snow';
  /**
   * Control-point index of the finish line. Control points beyond it form a
   * flat run-out plateau so the panda rolls out instead of off the edge.
   * Placements use playable t (0..1 = start..finish); the runner maps them onto
   * the spline so the run-out doesn't shift content.
   */
  finishControlIndex: number;
  /** Number of evenly spaced respawn checkpoints along the course. */
  checkpointCount: number;
}
