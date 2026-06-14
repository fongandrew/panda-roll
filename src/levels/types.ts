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
  /** Number of evenly spaced respawn checkpoints along the course. */
  checkpointCount: number;
}
