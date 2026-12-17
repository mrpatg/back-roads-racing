/** Keyboard + on-screen touch controls, merged into one state. */
export interface InputState {
  steer: number; // -1 left .. 1 right
  throttle: number; // 0..1
  brake: number; // 0..1 (also reverse)
  drift: boolean;
  reset: boolean;
}

export class Input {
  private keys = new Set<string>();
  private touch = { left: false, right: false, brake: false, drift: false, gas: false };
  /** On touch devices the kart accelerates by itself unless braking. */
  autoGas = false;
  readonly root: HTMLElement;
  private resetQueued = false;
  private steerSmooth = 0;

  constructor(parent: HTMLElement) {
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', () => this.keys.clear());
    this.root = document.createElement('div');
    this.root.className = 'touch';
    this.root.innerHTML = `
      <div class="pad left">
        <button data-k="left" aria-label="Steer left">◀</button>
        <button data-k="right" aria-label="Steer right">▶</button>
      </div>
      <div class="pad right">
        <button data-k="brake" class="small" aria-label="Brake / reverse">BRAKE</button>
        <button data-k="drift" aria-label="Drift">DRIFT</button>
      </div>`;
    parent.appendChild(this.root);
    const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.autoGas = isTouch;
    this.root.classList.toggle('visible', isTouch);
    // Pointer events with capture so sliding a thumb between buttons works.
    const update = (e: PointerEvent) => {
      e.preventDefault();
      const active = new Set<string>();
      for (const p of this.pointers.values()) {
        const el = document.elementFromPoint(p.x, p.y) as HTMLElement | null;
        const k = el?.closest<HTMLElement>('[data-k]')?.dataset.k;
        if (k) active.add(k);
      }
      for (const k of Object.keys(this.touch) as (keyof typeof this.touch)[]) this.touch[k] = active.has(k);
      this.root.querySelectorAll<HTMLElement>('[data-k]').forEach((b) => b.classList.toggle('on', active.has(b.dataset.k!)));
    };
    const down = (e: PointerEvent) => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.autoGas = this.autoGas || e.pointerType === 'touch';
      update(e);
    };
    const move = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      update(e);
    };
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      update(e);
    };
    this.root.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private pointers = new Map<number, { x: number; y: number }>();

  private onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    if (e.type === 'keydown') {
      if (k === 'r' && !this.keys.has('r')) this.resetQueued = true;
      this.keys.add(k);
    } else this.keys.delete(k);
  };

  queueReset() {
    this.resetQueued = true;
  }

  read(dt: number): InputState {
    const k = this.keys;
    const kl = k.has('arrowleft') || k.has('a');
    const kr = k.has('arrowright') || k.has('d');
    const left = kl || this.touch.left;
    const right = kr || this.touch.right;
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    // Digital steering eased in/out so taps make small corrections.
    const rate = target === 0 ? 8 : 5;
    this.steerSmooth += Math.max(-rate * dt, Math.min(rate * dt, target - this.steerSmooth));
    const brake = k.has('arrowdown') || k.has('s') || this.touch.brake;
    const gas = k.has('arrowup') || k.has('w') || this.touch.gas || (this.autoGas && !brake);
    const reset = this.resetQueued;
    this.resetQueued = false;
    return {
      steer: this.steerSmooth,
      throttle: gas ? 1 : 0,
      brake: brake ? 1 : 0,
      drift: k.has(' ') || k.has('shift') || this.touch.drift,
      reset,
    };
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    this.root.remove();
  }
}
