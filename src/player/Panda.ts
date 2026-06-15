import * as THREE from 'three';
import { damp } from '../util/math';

export const BALL_RADIUS = 0.7;

export type Expression = 'content' | 'scream' | 'dazed';

/**
 * The panda ball (§9 feel): a chubby panda curled into a roll. The body
 * (`shell`) — belly, tucked arms & feet, ears, and face — tumbles with the
 * physics ball so you see it roll. Squash & stretch live on the non-rotating
 * `root`.
 */
export class Panda {
  readonly root = new THREE.Group();
  private shell = new THREE.Group();
  private face = new THREE.Group();
  private pupilL: THREE.Mesh;
  private pupilR: THREE.Mesh;
  private eyeL: THREE.Mesh;
  private eyeR: THREE.Mesh;
  private mouth: THREE.Mesh;

  private squash = new THREE.Vector3(1, 1, 1);
  private squashVel = new THREE.Vector3(0, 0, 0);
  private dazeTime = 0;
  private expression: Expression = 'content';

  constructor() {
    this.root.add(this.shell);
    // The face is part of the body, so it tumbles as the ball rolls.
    this.shell.add(this.face);

    const R = BALL_RADIUS;
    const white = new THREE.MeshStandardMaterial({ color: 0xf3f3f0, roughness: 0.75 });
    const black = new THREE.MeshStandardMaterial({ color: 0x1e1e1e, roughness: 0.65 });
    const pad = new THREE.MeshStandardMaterial({ color: 0x3a342f, roughness: 0.7 });

    // Reused unit sphere, scaled per "blob" — chunky panda parts are all ovoids.
    const unit = new THREE.SphereGeometry(1, 16, 12);
    const blob = (
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      sx: number,
      sy: number,
      sz: number,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(unit, mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.castShadow = true;
      this.shell.add(m);
      return m;
    };

    // Big round belly (the rolling body).
    const body = new THREE.Mesh(new THREE.SphereGeometry(R, 28, 20), white);
    body.castShadow = true;
    this.shell.add(body);

    // Chunky black ears with a darker inner.
    for (const sx of [-1, 1]) {
      blob(black, sx * R * 0.52, R * 0.82, -R * 0.05, R * 0.34, R * 0.34, R * 0.3);
      blob(pad, sx * R * 0.52, R * 0.82, R * 0.14, R * 0.17, R * 0.17, R * 0.1);
    }

    // Black shoulder band linking the arms over the top-front (panda "saddle").
    blob(black, 0, R * 0.52, R * 0.46, R * 0.72, R * 0.32, R * 0.42);

    // Front arms hugging the belly (shoulder + paw + pad), tucked & curled.
    for (const sx of [-1, 1]) {
      blob(black, sx * R * 0.62, R * 0.12, R * 0.42, R * 0.4, R * 0.5, R * 0.42); // upper arm
      blob(black, sx * R * 0.42, -R * 0.46, R * 0.72, R * 0.34, R * 0.32, R * 0.36); // paw
      blob(pad, sx * R * 0.42, -R * 0.5, R * 0.94, R * 0.15, R * 0.15, R * 0.08); // paw pad
    }

    // Hind feet tucked up at the bottom (curled), with soles showing.
    for (const sx of [-1, 1]) {
      blob(black, sx * R * 0.5, -R * 0.66, R * 0.34, R * 0.38, R * 0.34, R * 0.44); // foot
      blob(pad, sx * R * 0.5, -R * 0.58, R * 0.62, R * 0.2, R * 0.17, R * 0.1); // sole
    }

    // Little tail at the back.
    blob(white, 0, -R * 0.42, -R * 0.86, R * 0.2, R * 0.18, R * 0.18);

    // Face (billboarded). Built facing +Z.
    const eyePatch = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 });
    const sclera = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
    const pupilMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 });
    const noseMat = new THREE.MeshStandardMaterial({ color: 0x171717, roughness: 0.5 });

    const patchGeo = new THREE.SphereGeometry(R * 0.3, 14, 10);
    const eyeGeo = new THREE.SphereGeometry(R * 0.17, 14, 10);
    const pupilGeo = new THREE.SphereGeometry(R * 0.09, 12, 8);

    const mkEye = (sx: number) => {
      const patch = new THREE.Mesh(patchGeo, eyePatch);
      patch.scale.set(1, 1.25, 0.5);
      patch.position.set(sx * R * 0.32, R * 0.12, R * 0.86);
      const eye = new THREE.Mesh(eyeGeo, sclera);
      eye.position.set(sx * R * 0.32, R * 0.16, R * 0.99);
      const pupil = new THREE.Mesh(pupilGeo, pupilMat);
      pupil.position.set(sx * R * 0.32, R * 0.16, R * 1.06);
      this.face.add(patch, eye, pupil);
      return { eye, pupil };
    };
    const l = mkEye(-1);
    const r = mkEye(1);
    this.eyeL = l.eye;
    this.eyeR = r.eye;
    this.pupilL = l.pupil;
    this.pupilR = r.pupil;

    const nose = new THREE.Mesh(new THREE.SphereGeometry(R * 0.1, 12, 8), noseMat);
    nose.scale.set(1.4, 0.9, 0.7);
    nose.position.set(0, -R * 0.12, R * 1.0);
    this.face.add(nose);

    this.mouth = new THREE.Mesh(new THREE.TorusGeometry(R * 0.14, R * 0.03, 8, 16, Math.PI), noseMat);
    this.mouth.position.set(0, -R * 0.32, R * 0.95);
    this.face.add(this.mouth);
  }

  setExpression(e: Expression): void {
    this.expression = e;
    if (e === 'dazed') this.dazeTime = 1.6;
  }

  /** Drive the tumbling body from the physics ball rotation. */
  setBodyRotation(q: THREE.Quaternion): void {
    this.shell.quaternion.copy(q);
  }

  /** Trigger a squash impulse (e.g. on landing / bounce). */
  squashImpulse(amount: number): void {
    this.squash.set(1 + amount * 0.5, 1 - amount, 1 + amount * 0.5);
    this.squashVel.set(0, 0, 0);
  }

  update(dt: number, speed01: number): void {
    if (this.dazeTime > 0) this.dazeTime -= dt;

    // Expression.
    let pupilScale = 1;
    let mouthOpen = 0.4;
    if (this.expression === 'scream') {
      pupilScale = 1.5;
      mouthOpen = 1.4;
    } else if (this.expression === 'content') {
      pupilScale = 1;
      mouthOpen = 0.5;
    }
    if (this.dazeTime > 0) {
      // Spinning daze: wobble the pupils.
      const w = Math.sin(this.dazeTime * 20) * 0.4;
      this.pupilL.position.x = -BALL_RADIUS * 0.32 + w * 0.1;
      this.pupilR.position.x = BALL_RADIUS * 0.32 - w * 0.1;
      pupilScale = 0.8;
    }
    const ps = damp(this.pupilL.scale.x, pupilScale, 12, dt);
    this.pupilL.scale.setScalar(ps);
    this.pupilR.scale.setScalar(ps);
    const es = damp(this.eyeL.scale.y, 0.8 + speed01 * 0.6, 10, dt);
    this.eyeL.scale.y = es;
    this.eyeR.scale.y = es;
    this.mouth.scale.y = damp(this.mouth.scale.y, mouthOpen, 14, dt);

    // Spring the squash back to rest.
    for (const axis of ['x', 'y', 'z'] as const) {
      const k = 240;
      const c = 22;
      const accel = -k * (this.squash[axis] - 1) - c * this.squashVel[axis];
      this.squashVel[axis] += accel * dt;
      this.squash[axis] += this.squashVel[axis] * dt;
    }
    // Slight speed stretch (vertical squash) layered on top.
    const stretch = 1 + speed01 * 0.12;
    this.root.scale.set(this.squash.x / stretch, this.squash.y * stretch, this.squash.z / stretch);
  }
}
