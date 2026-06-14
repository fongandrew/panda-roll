import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../physics/Physics';
import type { LevelData, CollectibleTier } from '../levels/types';
import { TrackSpline, type Frame } from './Spline';
import { getSurface, type SurfaceId, type SurfaceMaterial } from './Surfaces';
import { clamp, smoothstep } from '../util/math';

// Cross-section beyond the playable [-1, 1] band rises into grassy bamboo hills
// that keep the ball on the track; only the authored open edges drop away.
const BANK_OUTER = 2.4; // lateralNorm the side hills extend to
const CLIFF_DROP = 38; // how far an open edge falls away

export interface CollectibleInstance {
  pos: THREE.Vector3;
  tier: CollectibleTier;
  radius: number;
  collected: boolean;
  meshIndex: number;
  basePos: THREE.Vector3;
  phase: number;
}

export interface BouncePad {
  pos: THREE.Vector3;
  radius: number;
}

interface Checkpoint {
  t: number;
  pos: THREE.Vector3;
  frame: Frame;
}

const PICKUP_RADIUS: Record<CollectibleTier, number> = {
  fruit: 1.1,
  food: 1.2,
  coin: 1.3,
  envelope: 1.6,
};

/**
 * Generic level runner (§5/§10). Consumes LevelData and produces the visual
 * track + Rapier colliders + collectibles/obstacles/checkpoints. Adding a course
 * is data-only.
 */
export class World {
  readonly group = new THREE.Group();
  readonly spline: TrackSpline;
  readonly collectibles: CollectibleInstance[] = [];
  readonly bouncePads: BouncePad[] = [];
  readonly obstacleHandles = new Set<number>();
  readonly bouncePadRadius = 2.2;

  private checkpoints: Checkpoint[] = [];
  private collectMeshes = new Map<CollectibleTier, THREE.InstancedMesh>();
  private rampDirty: { t: number; lateral: number; length: number; rise: number; width: number }[];
  private dummy = new THREE.Object3D();

  constructor(
    private level: LevelData,
    private physics: Physics,
  ) {
    this.spline = new TrackSpline(level.controlPoints, level.halfWidths, level.banks);
    this.rampDirty = level.ramps;
    this.buildTrack();
    this.buildCheckpoints();
    this.buildObstacles();
    this.buildBouncePads();
    this.buildCollectibles();
    this.buildScenery();
    this.buildGaps();
    this.buildStartFinish();
  }

  /** Height the surface is raised at (t, lateralNorm) by any ramp. */
  private rampHeight(t: number, lateralNorm: number): number {
    let h = 0;
    for (const r of this.rampDirty) {
      const half = r.length / 2;
      if (t < r.t - half || t > r.t + half) continue;
      const along = (t - (r.t - half)) / r.length; // 0..1
      const latDist = Math.abs(lateralNorm - r.lateral);
      if (latDist > r.width) continue;
      const latFall = 1 - smoothstep(latDist / r.width);
      // Rise toward the lip, then a short steep drop creates the takeoff edge.
      let profile: number;
      if (along < 0.8) profile = smoothstep(along / 0.8);
      else profile = 1 - (along - 0.8) / 0.2;
      h = Math.max(h, r.rise * Math.max(0, profile) * latFall);
    }
    return h;
  }

  private isOpenEdge(t: number, side: 'left' | 'right'): boolean {
    for (const e of this.level.openEdges) {
      if (t < e.tStart || t > e.tEnd) continue;
      if (e.side === 'both' || e.side === side) return true;
    }
    return false;
  }

  /** True when (t) is over a chasm in the floor. */
  isOverGap(t: number): boolean {
    for (const g of this.level.gaps) {
      if (t >= g.tStart && t <= g.tEnd) return true;
    }
    return false;
  }

  /** Height of the side terrain at (t, lateralNorm) for |lateralNorm| > 1. */
  private bankHeight(t: number, lateralNorm: number): number {
    const a = Math.abs(lateralNorm);
    if (a <= 1) return 0;
    const f = clamp((a - 1) / (BANK_OUTER - 1), 0, 1);
    const side: 'left' | 'right' = lateralNorm < 0 ? 'left' : 'right';
    if (this.isOpenEdge(t, side)) return -CLIFF_DROP * f * f; // open cliff
    return this.level.bankHeight * f * f; // grassy hill
  }

  getSurfaceAt(t: number, lateralNorm: number): SurfaceMaterial {
    let id: SurfaceId = 'grass';
    for (const z of this.level.surfaceZones) {
      if (t < z.tStart || t > z.tEnd) continue;
      const lo = z.lateralMin ?? -1;
      const hi = z.lateralMax ?? 1;
      if (lateralNorm < lo || lateralNorm > hi) continue;
      id = z.surface;
    }
    return getSurface(id);
  }

  private buildTrack(): void {
    const S = 480;
    const C = 20; // columns span -BANK_OUTER..BANK_OUTER (playable is |l|<=1)
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const grass = new THREE.Color(0x5fae54);
    const hillTop = new THREE.Color(0x3c7a3a);
    const cliff = new THREE.Color(0x6b5d4a);

    for (let s = 0; s < S; s++) {
      const t = s / (S - 1);
      const fr = this.spline.frameAt(t);
      for (let c = 0; c < C; c++) {
        const lateralNorm = -BANK_OUTER + (2 * BANK_OUTER * c) / (C - 1);
        const playable = Math.abs(lateralNorm) <= 1;
        const h = playable ? this.rampHeight(t, lateralNorm) : this.bankHeight(t, lateralNorm);
        const v = fr.pos
          .clone()
          .addScaledVector(fr.right, lateralNorm * fr.halfWidth)
          .addScaledVector(fr.up, h);
        positions.push(v.x, v.y, v.z);

        let col: THREE.Color;
        if (playable) {
          col = new THREE.Color(this.getSurfaceAt(t, lateralNorm).color);
          // Subtle stripe so motion/speed reads on plain surfaces.
          const stripe = s % 8 < 4 ? 1.0 : 0.93;
          col.multiplyScalar(stripe);
        } else {
          const side: 'left' | 'right' = lateralNorm < 0 ? 'left' : 'right';
          const f = clamp((Math.abs(lateralNorm) - 1) / (BANK_OUTER - 1), 0, 1);
          col = this.isOpenEdge(t, side) ? cliff.clone() : grass.clone().lerp(hillTop, f);
        }
        colors.push(col.r, col.g, col.b);
      }
    }

    for (let s = 0; s < S - 1; s++) {
      // Skip the whole cross-section across a chasm so there is a real hole.
      const tMid = (s + 0.5) / (S - 1);
      if (this.isOverGap(tMid)) continue;
      for (let c = 0; c < C - 1; c++) {
        const a = s * C + c;
        const b = a + 1;
        const d = a + C;
        const e = d + 1;
        indices.push(a, d, b, b, d, e);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);

    // Rapier trimesh collider for the track surface.
    const verts = new Float32Array(positions);
    const idx = new Uint32Array(indices);
    const body = this.physics.world.createRigidBody(
      this.physics.RAPIER.RigidBodyDesc.fixed(),
    );
    const desc = this.physics.RAPIER.ColliderDesc.trimesh(verts, idx)
      .setFriction(1.0)
      .setRestitution(0.0);
    this.physics.world.createCollider(desc, body);
  }

  private buildCheckpoints(): void {
    const n = this.level.checkpointCount;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const frame = this.spline.frameAt(t);
      const pos = frame.pos.clone().addScaledVector(frame.up, 1.0);
      this.checkpoints.push({ t, pos, frame });
    }
  }

  /**
   * Where to drop the panda after a fall (§5). Always on the centerline (the
   * middle of the track, so you don't immediately fall off again). If the fall
   * happened at a chasm, respawn on the far side; otherwise at the last safe
   * spot, never earlier than the last checkpoint passed.
   */
  respawnFor(fallT: number, lastSafeT: number): { pos: THREE.Vector3; frame: Frame } {
    let t = lastSafeT;
    for (const c of this.checkpoints) {
      if (c.t <= fallT + 1e-4) t = Math.max(t, c.t);
      else break;
    }
    for (const g of this.level.gaps) {
      if (fallT >= g.tStart - 0.02 && fallT <= g.tEnd + 0.08) {
        t = g.exitT;
        break;
      }
    }
    t = clamp(t, 0, 1);
    const frame = this.spline.frameAt(t);
    const pos = frame.pos.clone().addScaledVector(frame.up, 1.6);
    return { pos, frame };
  }

  startFrame(): Frame {
    return this.spline.frameAt(0);
  }

  finishPos(): THREE.Vector3 {
    const fr = this.spline.frameAt(1);
    return fr.pos.clone().addScaledVector(fr.up, 1);
  }

  private buildObstacles(): void {
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x7c7c7c, roughness: 1, flatShading: true });
    const logMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9 });
    const fenceMat = new THREE.MeshStandardMaterial({ color: 0xb98a4a, roughness: 0.8 });
    const RAPIER = this.physics.RAPIER;

    for (const o of this.level.obstacles) {
      const fr = this.spline.frameAt(o.t);
      const base = fr.pos
        .clone()
        .addScaledVector(fr.right, o.lateral * fr.halfWidth)
        .addScaledVector(fr.up, this.rampHeight(o.t, o.lateral));

      let mesh: THREE.Mesh;
      let colliderDesc: RAPIER.ColliderDesc;
      let pos = base.clone();
      let quat = new THREE.Quaternion();

      if (o.type === 'rock') {
        const r = 1.1;
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), rockMat);
        pos = base.clone().addScaledVector(fr.up, r * 0.6);
        colliderDesc = RAPIER.ColliderDesc.ball(r);
      } else if (o.type === 'log') {
        const r = 0.7;
        const len = Math.min(fr.halfWidth * 1.3, 5);
        const geo = new THREE.CylinderGeometry(r, r, len, 14);
        mesh = new THREE.Mesh(geo, logMat);
        // Lay the cylinder across the track (local Y -> right).
        quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), fr.right);
        pos = base.clone().addScaledVector(fr.up, r);
        colliderDesc = RAPIER.ColliderDesc.cylinder(len / 2, r).setRotation({
          x: quat.x,
          y: quat.y,
          z: quat.z,
          w: quat.w,
        });
      } else {
        // fence: thin wide box standing up, across the track.
        const w = Math.min(fr.halfWidth * 1.0, 4);
        const hgt = 1.4;
        const thick = 0.3;
        mesh = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, thick), fenceMat);
        const m = new THREE.Matrix4().makeBasis(fr.right, fr.up, fr.tangent);
        quat.setFromRotationMatrix(m);
        pos = base.clone().addScaledVector(fr.up, hgt / 2);
        colliderDesc = RAPIER.ColliderDesc.cuboid(w / 2, hgt / 2, thick / 2).setRotation({
          x: quat.x,
          y: quat.y,
          z: quat.z,
          w: quat.w,
        });
      }

      mesh.position.copy(pos);
      mesh.quaternion.copy(quat);
      mesh.castShadow = true;
      this.group.add(mesh);

      const body = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(pos.x, pos.y, pos.z),
      );
      const collider = this.physics.world.createCollider(
        colliderDesc.setFriction(0.8).setRestitution(0.2).setActiveEvents(
          RAPIER.ActiveEvents.COLLISION_EVENTS,
        ),
        body,
      );
      this.obstacleHandles.add(collider.handle);
    }
  }

  private buildBouncePads(): void {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xff5fa2,
      emissive: 0x551133,
      roughness: 0.5,
    });
    for (const b of this.level.bouncePads) {
      const fr = this.spline.frameAt(b.t);
      const pos = fr.pos
        .clone()
        .addScaledVector(fr.right, b.lateral * fr.halfWidth)
        .addScaledVector(fr.up, this.rampHeight(b.t, b.lateral) + 0.25);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(this.bouncePadRadius, this.bouncePadRadius * 1.1, 0.5, 18), mat);
      const m = new THREE.Matrix4().makeBasis(fr.right, fr.up, fr.tangent);
      mesh.quaternion.setFromRotationMatrix(m);
      mesh.position.copy(pos);
      this.group.add(mesh);
      this.bouncePads.push({ pos: pos.clone(), radius: this.bouncePadRadius });
    }
  }

  private collectibleMaterial(tier: CollectibleTier): { geo: THREE.BufferGeometry; mat: THREE.Material } {
    switch (tier) {
      case 'fruit':
        return {
          geo: new THREE.SphereGeometry(0.45, 12, 10),
          mat: new THREE.MeshStandardMaterial({ color: 0xff6b3d, roughness: 0.5, emissive: 0x3a1500 }),
        };
      case 'food':
        return {
          geo: new THREE.SphereGeometry(0.5, 14, 8).scale(1, 0.7, 1.2),
          mat: new THREE.MeshStandardMaterial({ color: 0xf5e6c0, roughness: 0.6, emissive: 0x2a2410 }),
        };
      case 'coin':
        return {
          geo: new THREE.CylinderGeometry(0.55, 0.55, 0.12, 20),
          mat: new THREE.MeshStandardMaterial({ color: 0xffd23d, metalness: 0.8, roughness: 0.25, emissive: 0x4a3500 }),
        };
      case 'envelope':
        return {
          geo: new THREE.BoxGeometry(0.7, 1.0, 0.12),
          mat: new THREE.MeshStandardMaterial({ color: 0xe0322f, roughness: 0.4, emissive: 0x550f0e }),
        };
    }
  }

  private buildCollectibles(): void {
    const byTier = new Map<CollectibleTier, number>();
    for (const c of this.level.collectibles) byTier.set(c.tier, (byTier.get(c.tier) ?? 0) + 1);

    const counters = new Map<CollectibleTier, number>();
    for (const [tier, count] of byTier) {
      const { geo, mat } = this.collectibleMaterial(tier);
      const inst = new THREE.InstancedMesh(geo, mat, count);
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.castShadow = true;
      inst.frustumCulled = false;
      this.collectMeshes.set(tier, inst);
      this.group.add(inst);
      counters.set(tier, 0);
    }

    for (const c of this.level.collectibles) {
      const fr = this.spline.frameAt(c.t);
      const surfH = this.rampHeight(c.t, c.lateral);
      const pos = fr.pos
        .clone()
        .addScaledVector(fr.right, c.lateral * fr.halfWidth)
        .addScaledVector(fr.up, surfH + 1.0 + (c.height ?? 0));
      const idx = counters.get(c.tier)!;
      counters.set(c.tier, idx + 1);
      // Initialize the instance matrix so it renders before the first update().
      const mesh = this.collectMeshes.get(c.tier)!;
      this.dummy.position.copy(pos);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(idx, this.dummy.matrix);
      this.collectibles.push({
        pos: pos.clone(),
        basePos: pos.clone(),
        tier: c.tier,
        radius: PICKUP_RADIUS[c.tier],
        collected: false,
        meshIndex: idx,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  collect(item: CollectibleInstance): void {
    item.collected = true;
    const mesh = this.collectMeshes.get(item.tier);
    if (!mesh) return;
    this.dummy.position.copy(item.pos);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(item.meshIndex, this.dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }

  resetCollectibles(): void {
    for (const c of this.collectibles) c.collected = false;
  }

  private buildScenery(): void {
    const dummy = new THREE.Object3D();

    // Bamboo forest growing up the grassy side hills (skipped at open cliffs so
    // the fall spots read as gaps). Instanced for perf (§10).
    const bambooCount = 420;
    const bambooGeo = new THREE.CylinderGeometry(0.16, 0.22, 6, 6);
    const bambooMat = new THREE.MeshStandardMaterial({ color: 0x6fae3f, roughness: 0.9 });
    const bamboo = new THREE.InstancedMesh(bambooGeo, bambooMat, bambooCount);
    let bi = 0;
    for (let i = 0; i < bambooCount * 2 && bi < bambooCount; i++) {
      const t = Math.random();
      const side: 'left' | 'right' = Math.random() < 0.5 ? 'left' : 'right';
      if (this.isOpenEdge(t, side)) continue; // leave cliffs open
      const fr = this.spline.frameAt(t);
      const lateralNorm = (side === 'left' ? -1 : 1) * (1.15 + Math.random() * 1.2);
      const h = this.bankHeight(t, lateralNorm) + 2.4;
      const p = fr.pos
        .clone()
        .addScaledVector(fr.right, lateralNorm * fr.halfWidth)
        .addScaledVector(fr.up, h);
      dummy.position.copy(p);
      dummy.rotation.set((Math.random() - 0.5) * 0.2, Math.random() * Math.PI, (Math.random() - 0.5) * 0.2);
      dummy.scale.setScalar(0.7 + Math.random() * 1.6);
      dummy.updateMatrix();
      bamboo.setMatrixAt(bi++, dummy.matrix);
    }
    bamboo.count = bi;
    bamboo.castShadow = true;
    this.group.add(bamboo);

    // A few darker conifers up top for a wooded mountain feel.
    const treeCount = 90;
    const treeGeo = new THREE.ConeGeometry(2.2, 7, 7);
    const treeMat = new THREE.MeshStandardMaterial({ color: 0x2f6b3a, roughness: 1, flatShading: true });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
    let ti = 0;
    for (let i = 0; i < treeCount * 2 && ti < treeCount; i++) {
      const t = Math.random();
      const side: 'left' | 'right' = Math.random() < 0.5 ? 'left' : 'right';
      if (this.isOpenEdge(t, side)) continue;
      const fr = this.spline.frameAt(t);
      const lateralNorm = (side === 'left' ? -1 : 1) * (2.0 + Math.random() * 0.8);
      const h = this.bankHeight(t, lateralNorm) + 3;
      const p = fr.pos
        .clone()
        .addScaledVector(fr.right, lateralNorm * fr.halfWidth)
        .addScaledVector(fr.up, h);
      dummy.position.copy(p);
      dummy.rotation.set(0, Math.random() * Math.PI, 0);
      dummy.scale.setScalar(0.8 + Math.random() * 1.4);
      dummy.updateMatrix();
      trees.setMatrixAt(ti++, dummy.matrix);
    }
    trees.count = ti;
    trees.castShadow = true;
    this.group.add(trees);

    // Faint ground far below for depth (no collider; falls are handled by reset).
    const minY = Math.min(...this.level.controlPoints.map((p) => p.y));
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000),
      new THREE.MeshStandardMaterial({ color: 0x3c6b46, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, minY - 60, this.level.controlPoints[Math.floor(this.level.controlPoints.length / 2)].z);
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  /** River/water visuals sitting below each chasm. */
  private buildGaps(): void {
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x3f7fb0,
      transparent: true,
      opacity: 0.8,
      roughness: 0.3,
    });
    for (const g of this.level.gaps) {
      const positions: number[] = [];
      const indices: number[] = [];
      const steps = 8;
      const depth = 7;
      for (let i = 0; i <= steps; i++) {
        const t = g.tStart + (g.tEnd - g.tStart) * (i / steps);
        const fr = this.spline.frameAt(t);
        for (const ln of [-BANK_OUTER, BANK_OUTER]) {
          const v = fr.pos
            .clone()
            .addScaledVector(fr.right, ln * fr.halfWidth)
            .addScaledVector(fr.up, -depth);
          positions.push(v.x, v.y, v.z);
        }
      }
      for (let i = 0; i < steps; i++) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setIndex(indices);
      geom.computeVertexNormals();
      const water = new THREE.Mesh(geom, waterMat);
      this.group.add(water);
    }
  }

  private gate(t: number, color: number, label: 'start' | 'finish'): void {
    const fr = this.spline.frameAt(t);
    const postMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const postGeo = new THREE.BoxGeometry(0.5, 5, 0.5);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.copy(fr.pos.clone().addScaledVector(fr.right, side * (fr.halfWidth + 0.5)).addScaledVector(fr.up, 2.5));
      this.group.add(post);
    }
    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(fr.halfWidth * 2 + 1.5, 1.4, 0.3),
      new THREE.MeshStandardMaterial({
        color: label === 'finish' ? 0xffffff : color,
        roughness: 0.5,
        emissive: label === 'finish' ? 0x222222 : 0x000000,
      }),
    );
    const m = new THREE.Matrix4().makeBasis(fr.right, fr.up, fr.tangent);
    banner.quaternion.setFromRotationMatrix(m);
    banner.position.copy(fr.pos.clone().addScaledVector(fr.up, 5));
    this.group.add(banner);
  }

  private buildStartFinish(): void {
    this.gate(0.002, 0x55c2ff, 'start');
    this.gate(0.998, 0x222222, 'finish');
  }

  /** Animate collectibles (spin + bob). */
  update(time: number): void {
    for (const item of this.collectibles) {
      if (item.collected) continue;
      const mesh = this.collectMeshes.get(item.tier)!;
      const bob = Math.sin(time * 2 + item.phase) * 0.18;
      item.pos.copy(item.basePos).addScaledVector(new THREE.Vector3(0, 1, 0), bob);
      this.dummy.position.copy(item.pos);
      // Coins stand upright (disc facing sideways) and flash as they spin.
      this.dummy.rotation.set(item.tier === 'coin' ? Math.PI / 2 : 0, time * 1.6 + item.phase, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(item.meshIndex, this.dummy.matrix);
    }
    for (const mesh of this.collectMeshes.values()) mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
  }
}
