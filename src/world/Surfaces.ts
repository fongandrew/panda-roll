// Surface materials (§3). Authored as pure data so designers add surfaces
// without touching physics code. Each surface modifies friction/speed and grip.
//
//  - frictionMultiplier  : how aggressively the surface scrubs speed (1 = baseline)
//  - gripMultiplier      : steering authority scale on this surface (1 = baseline)
//  - maxSpeedMultiplier  : scales the soft top speed the ball will tend toward
//  - color               : tint for the track ribbon zone
//  - sfx                 : readability audio cue id (see audio/Audio.ts)

export type SurfaceId =
  | 'grass'
  | 'stone'
  | 'ice'
  | 'mud'
  | 'gravel'
  | 'leaves'
  | 'boost'
  | 'water';

export interface SurfaceMaterial {
  id: SurfaceId;
  label: string;
  frictionMultiplier: number;
  gripMultiplier: number;
  maxSpeedMultiplier: number;
  color: number;
  sfx: 'roll' | 'ice' | 'gravel' | 'mud' | 'boost' | 'water';
}

// [OPEN] final tuning values (§3 / §12.1). These are reasonable starting points.
export const SURFACES: Record<SurfaceId, SurfaceMaterial> = {
  grass: {
    id: 'grass',
    label: 'Grass',
    frictionMultiplier: 1.0,
    gripMultiplier: 1.0,
    maxSpeedMultiplier: 1.0,
    color: 0x5fae54,
    sfx: 'roll',
  },
  stone: {
    id: 'stone',
    label: 'Stone path',
    frictionMultiplier: 0.85,
    gripMultiplier: 1.0,
    maxSpeedMultiplier: 1.12,
    color: 0x9a9488,
    sfx: 'roll',
  },
  ice: {
    id: 'ice',
    label: 'Ice',
    frictionMultiplier: 0.4,
    gripMultiplier: 0.35,
    maxSpeedMultiplier: 1.4,
    color: 0xb8e6f0,
    sfx: 'ice',
  },
  mud: {
    id: 'mud',
    label: 'Mud',
    frictionMultiplier: 1.9,
    gripMultiplier: 1.25,
    maxSpeedMultiplier: 0.75,
    color: 0x6b4f33,
    sfx: 'mud',
  },
  gravel: {
    id: 'gravel',
    label: 'Gravel',
    frictionMultiplier: 1.35,
    gripMultiplier: 1.0,
    maxSpeedMultiplier: 0.9,
    color: 0x8a7f70,
    sfx: 'gravel',
  },
  leaves: {
    id: 'leaves',
    label: 'Wet leaves',
    frictionMultiplier: 0.8,
    gripMultiplier: 0.55,
    maxSpeedMultiplier: 1.18,
    color: 0xb5762f,
    sfx: 'water',
  },
  boost: {
    id: 'boost',
    label: 'Boost strip',
    frictionMultiplier: 0.3,
    gripMultiplier: 1.0,
    maxSpeedMultiplier: 1.85,
    color: 0xe7c43a,
    sfx: 'boost',
  },
  water: {
    id: 'water',
    label: 'Shallow water',
    frictionMultiplier: 1.6,
    gripMultiplier: 1.0,
    maxSpeedMultiplier: 0.8,
    color: 0x3f7fb0,
    sfx: 'water',
  },
};

export const getSurface = (id: SurfaceId): SurfaceMaterial => SURFACES[id];
