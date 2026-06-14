import { InputSettings } from './Settings';

// On-screen touch controls (§8): virtual steer stick (lower-left), single-tap
// jump (lower-right), pause (top corner). Multi-touch via pointer ids so steer
// and jump work simultaneously. Laid out clear of safe areas (CSS).

export class TouchControls {
  steer = 0;
  jumpEdge = false;
  pauseEdge = false;
  active = false;

  private root: HTMLElement;
  private stickBase: HTMLElement;
  private stickKnob: HTMLElement;
  private stickPointer: number | null = null;
  private stickOrigin = { x: 0, y: 0 };

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'touch-controls';
    this.root.innerHTML = `
      <div class="touch-stick" id="touch-stick">
        <div class="touch-stick-base"></div>
        <div class="touch-stick-knob"></div>
      </div>
      <button class="touch-btn touch-jump" id="touch-jump" aria-label="Jump">JUMP</button>
    `;
    parent.appendChild(this.root);

    const stickZone = this.root.querySelector('#touch-stick') as HTMLElement;
    this.stickBase = this.root.querySelector('.touch-stick-base') as HTMLElement;
    this.stickKnob = this.root.querySelector('.touch-stick-knob') as HTMLElement;
    const jumpBtn = this.root.querySelector('#touch-jump') as HTMLElement;

    stickZone.addEventListener('pointerdown', this.onStickDown);
    window.addEventListener('pointermove', this.onStickMove);
    window.addEventListener('pointerup', this.onStickUp);
    window.addEventListener('pointercancel', this.onStickUp);

    jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.jumpEdge = true;
      this.active = true;
    });
  }

  private onStickDown = (e: PointerEvent) => {
    if (this.stickPointer !== null) return;
    e.preventDefault();
    this.stickPointer = e.pointerId;
    this.stickOrigin = { x: e.clientX, y: e.clientY };
    this.stickBase.style.left = `${e.clientX}px`;
    this.stickBase.style.top = `${e.clientY}px`;
    this.stickKnob.style.left = `${e.clientX}px`;
    this.stickKnob.style.top = `${e.clientY}px`;
    this.stickBase.classList.add('active');
    this.stickKnob.classList.add('active');
    this.active = true;
  };

  private onStickMove = (e: PointerEvent) => {
    if (e.pointerId !== this.stickPointer) return;
    const dx = e.clientX - this.stickOrigin.x;
    const dy = e.clientY - this.stickOrigin.y;
    const r = InputSettings.touchStickRadius;
    this.steer = Math.max(-1, Math.min(1, dx / r));
    const clampedX = Math.max(-r, Math.min(r, dx));
    const clampedY = Math.max(-r, Math.min(r, dy));
    this.stickKnob.style.left = `${this.stickOrigin.x + clampedX}px`;
    this.stickKnob.style.top = `${this.stickOrigin.y + clampedY}px`;
    this.active = true;
  };

  private onStickUp = (e: PointerEvent) => {
    if (e.pointerId !== this.stickPointer) return;
    this.stickPointer = null;
    this.steer = 0;
    this.stickBase.classList.remove('active');
    this.stickKnob.classList.remove('active');
  };

  setPauseButton(btn: HTMLElement) {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.pauseEdge = true;
    });
  }

  setVisible(v: boolean) {
    this.root.style.display = v ? 'block' : 'none';
  }
}
