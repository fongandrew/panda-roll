import { InputSettings } from './Settings';

// On-screen touch controls (§8). Redesigned to be hand-agnostic and forgiving:
// the WHOLE screen is a drag surface — touch anywhere and slide left/right to
// steer (relative to where you touched, like an anywhere-joystick), and TAP
// anywhere to jump. While holding to steer, a second finger tapping also jumps.
// Less sensitive than a fixed stick (larger travel for full deflection).
export class TouchControls {
  steer = 0;
  jumpEdge = false;
  pauseEdge = false;
  active = false;

  private root: HTMLElement;
  private base: HTMLElement;
  private knob: HTMLElement;

  private steerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private startT = 0;
  private moved = 0;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'touch-surface';
    this.root.innerHTML = `
      <div class="touch-stick-base"></div>
      <div class="touch-stick-knob"></div>
      <div class="touch-hint">drag to steer · tap to jump</div>
    `;
    parent.appendChild(this.root);
    this.base = this.root.querySelector('.touch-stick-base') as HTMLElement;
    this.knob = this.root.querySelector('.touch-stick-knob') as HTMLElement;

    // pointerdown only on the surface (so taps on the pause button, which sits
    // above it, don't also register as a jump). Move/up on window to keep
    // tracking when the finger leaves the surface.
    this.root.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
  }

  private onDown = (e: PointerEvent) => {
    e.preventDefault();
    this.active = true;
    if (this.steerId === null) {
      // First finger becomes the steering anchor.
      this.steerId = e.pointerId;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.startT = performance.now();
      this.moved = 0;
      this.base.style.left = `${e.clientX}px`;
      this.base.style.top = `${e.clientY}px`;
      this.knob.style.left = `${e.clientX}px`;
      this.knob.style.top = `${e.clientY}px`;
      this.base.classList.add('active');
      this.knob.classList.add('active');
    } else {
      // A second finger while steering is a jump.
      this.jumpEdge = true;
    }
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerId !== this.steerId) return;
    const dx = e.clientX - this.startX;
    const dy = e.clientY - this.startY;
    this.moved = Math.max(this.moved, Math.hypot(dx, dy));
    const r = InputSettings.touchStickRadius;
    this.steer = Math.max(-1, Math.min(1, dx / r));
    const cx = Math.max(-r, Math.min(r, dx));
    const cy = Math.max(-r, Math.min(r, dy));
    this.knob.style.left = `${this.startX + cx}px`;
    this.knob.style.top = `${this.startY + cy}px`;
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerId !== this.steerId) return;
    // A quick touch that barely moved is a tap -> jump.
    if (performance.now() - this.startT < 250 && this.moved < 18) this.jumpEdge = true;
    this.steerId = null;
    this.steer = 0;
    this.base.classList.remove('active');
    this.knob.classList.remove('active');
  };

  /** Pause button lives above the surface; tapping it must not also jump. */
  setPauseButton(btn: HTMLElement): void {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.pauseEdge = true;
    });
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? 'block' : 'none';
    if (!v) {
      this.steerId = null;
      this.steer = 0;
      this.base.classList.remove('active');
      this.knob.classList.remove('active');
    }
  }
}
