import * as THREE from 'three';
import { Panda, type Expression } from '../player/Panda';

// A tiny standalone 3D viewer that shows the actual in-game Panda model on the
// menus, rotatable by dragging (and idly spinning). Renders to its own
// transparent canvas with its own loop only while mounted, so it costs nothing
// during gameplay. Lets the player play with — and us inspect — the panda.
export class PandaViewer {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
  private panda = new Panda();

  private rotY = 0.4;
  private rotX = 0.08;
  private fling = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private running = false;
  private last = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.style.touchAction = 'none';
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0);

    this.camera.position.set(0, 0.35, 3.15);
    this.camera.lookAt(0, -0.05, 0);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x4a5a3a, 1.15));
    const dir = new THREE.DirectionalLight(0xfff3d6, 1.5);
    dir.position.set(2.5, 3.5, 2.5);
    this.scene.add(dir);
    this.scene.add(this.panda.root);

    this.canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
  }

  private onDown = (e: PointerEvent) => {
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.fling = 0;
    this.canvas.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };

  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dx = (e.clientX - this.lastX) * 0.01;
    const dy = (e.clientY - this.lastY) * 0.008;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.rotY += dx;
    this.rotX = Math.max(-0.7, Math.min(0.7, this.rotX + dy));
    this.fling = dx;
  };

  private onUp = () => {
    this.dragging = false;
  };

  /** Attach into a container, size to it, and start rendering. */
  mount(parent: HTMLElement, expression: Expression = 'content'): void {
    parent.appendChild(this.canvas);
    const px = Math.max(80, Math.round(parent.clientWidth || 160));
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(px, px, false);
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();
    this.panda.setExpression(expression);
    this.rotY = 0.4;
    this.rotX = 0.08;
    this.fling = 0;
    this.start();
  }

  unmount(): void {
    this.stop();
    this.canvas.parentElement?.removeChild(this.canvas);
  }

  private start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }

  private stop(): void {
    this.running = false;
  }

  private loop = (now: number): void => {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.dragging) {
      this.rotY += 0.5 * dt + this.fling; // gentle idle spin + fling momentum
      this.fling *= Math.pow(0.02, dt);
    }
    this.panda.root.rotation.set(this.rotX, this.rotY, 0);
    this.panda.update(dt, 0);
    this.renderer.render(this.scene, this.camera);
  };
}
