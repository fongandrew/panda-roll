import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../physics/Physics';
import type { LevelData, CollectibleTier } from '../levels/types';
import { TrackSpline, type Frame } from './Spline';
import { getSurface, type SurfaceId, type SurfaceMaterial } from './Surfaces';
import { smoothstep } from '../util/math';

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
    const C = 10;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    for (let s = 0; s < S; s++) {
      const t = s / (S - 1);
      const fr = this.spline.frameAt(t);
      for (let c = 0; c < C; c++) {
        const lateralNorm = -1 + (2 * c) / (C - 1);
        const h = this.rampHeight(t, lateralNorm);
        const v = fr.pos
          .clone()
          .addScaledVector(fr.right, lateralNorm * fr.halfWidth)
          .addScaledVector(fr.up, h);
        positions.push(v.x, v.y, v.z);
        const surf = this.getSurfaceAt(t, lateralNorm);
        const col = new THREE.Color(surf.color);
        // Subtle stripe so motion/speed reads on plain surfaces.
        const stripe = (s % 8 < 4 ? 1.0 : 0.92);
        colors.push(col.r * stripe, col.g * stripe, col.b * stripe);
      }
    }

    for (let s = 0; s < S - 1; s++) {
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

  /** Last checkpoint at or before progress t (the respawn point, §5). */
  respawnFor(t: number): { pos: THREE.Vector3; frame: Frame } {
    let cp = this.checkpoints[0];
    for (const c of this.checkpoints) {
      if (c.t <= t + 1e-4) cp = c;
      else break;
    }
    return { pos: cp.pos.clone(), frame: cp.frame };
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
    // Instanced bamboo clusters along both edges for depth (§10 instancing).
    const count = 160;
    const geo = new THREE.CylinderGeometry(0.18, 0.22, 6, 6);
    const mat = new THREE.MeshStandardMaterial({ color: 0x6fae3f, roughness: 0.9 });
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const t = (i / count);
      const fr = this.spline.frameAt(t);
      const side = i % 2 === 0 ? 1 : -1;
      const off = fr.halfWidth + 1.5 + Math.random() * 6;
      const p = fr.pos
        .clone()
        .addScaledVector(fr.right, side * off)
        .addScaledVector(fr.up, -1 + Math.random() * 2);
      dummy.position.copy(p);
      dummy.rotation.set((Math.random() - 0.5) * 0.3, Math.random() * Math.PI, (Math.random() - 0.5) * 0.3);
      dummy.scale.setScalar(0.6 + Math.random() * 1.2);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.castShadow = true;
    this.group.add(inst);

    // Faint ground far below for depth (no collider; falls are handled by reset).
    const minY = Math.min(...this.level.controlPoints.map((p) => p.y));
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(2000, 2000),
      new THREE.MeshStandardMaterial({ color: 0x3c6b46, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, minY - 40, this.level.controlPoints[Math.floor(this.level.controlPoints.length / 2)].z);
    ground.receiveShadow = true;
    this.group.add(ground);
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
