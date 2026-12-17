import * as THREE from 'three';
import { buildTrack, type BuiltTrack } from '../track/builder.ts';
import { buildKart } from '../track/models.ts';
import type { Track } from '../track/schema.ts';
import { Input } from './input.ts';
import { Kart } from './kart.ts';
import { formatTime, Race } from './race.ts';

const STEP = 1 / 120;

export interface GameOptions {
  onExit: () => void;
}

/** One race on one track: scene, loop, HUD. */
export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(68, 1, 0.3, 900);
  private built: BuiltTrack;
  private kart: Kart;
  private kartView: ReturnType<typeof buildKart>;
  private input: Input;
  private race!: Race;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private hud: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private minimap: HTMLCanvasElement;
  private mapBase: HTMLCanvasElement;
  private mapXf = { s: 1, ox: 0, oz: 0 };
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private toastTimer = 0;
  private paused = false;
  private disposed = false;
  private fpsAcc = { t: 0, n: 0, slow: 0 };
  private pixelRatio: number;

  constructor(
    private root: HTMLElement,
    private track: Track,
    private opts: GameOptions,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    root.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'game-canvas';

    const sky = new THREE.Color('#9cc7e6');
    this.scene.background = sky;
    this.scene.fog = new THREE.Fog(sky, 120, 520);
    this.scene.add(new THREE.HemisphereLight('#dbeeff', '#4a5a2a', 1.6));
    const sun = new THREE.DirectionalLight('#fff3dd', 1.9);
    sun.position.set(0.5, 1, 0.3);
    this.scene.add(sun);

    this.built = buildTrack(track);
    this.scene.add(this.built.group);
    this.kart = new Kart(this.built.path);
    this.kartView = buildKart();
    this.scene.add(this.kartView.group);

    this.hud = document.createElement('div');
    this.hud.className = 'hud';
    this.hud.innerHTML = `
      <div class="hud-top">
        <div class="hud-box"><div class="lbl">TIME</div><div class="big" data-el="time">0:00.000</div>
          <div class="sub" data-el="lap"></div><div class="sub" data-el="best"></div></div>
        <div class="hud-right">
          <button class="icon" data-el="pause" aria-label="Pause">❚❚</button>
          <canvas class="minimap" width="140" height="140"></canvas>
        </div>
      </div>
      <div class="speedo"><span data-el="speed">0</span> km/h</div>
      <div class="center-msg" data-el="msg"></div>
      <div class="toast" data-el="toast"></div>
      <div class="attrib">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</div>
      <div class="overlay hidden" data-el="overlay"></div>`;
    root.appendChild(this.hud);
    this.hud.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));
    this.minimap = this.hud.querySelector('canvas.minimap')!;
    this.mapBase = document.createElement('canvas');
    this.drawMapBase();
    this.el.pause.addEventListener('click', () => this.togglePause());

    if (/[?&]debug/.test(location.search + location.hash)) {
      this.debugEl = document.createElement('div');
      this.debugEl.className = 'debug';
      this.hud.appendChild(this.debugEl);
    }
    this.input = new Input(root);
    this.restart();
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('keydown', this.onKey);
    this.onResize();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'p') this.togglePause();
    if (e.key === 'Enter' && this.race.phase === 'finished') this.restart();
  };

  private onVisibility = () => {
    if (document.hidden && this.race.phase === 'racing' && !this.paused) this.togglePause();
  };

  private onResize = () => {
    const w = this.root.clientWidth,
      h = this.root.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Portrait phones need a wider vertical FOV to see the road ahead.
    this.camera.fov = w < h ? 80 : 66;
    this.camera.updateProjectionMatrix();
  };

  restart() {
    const spawn = this.built.path.closed ? this.built.path.wrap(this.built.startSample - 4) : this.built.path.wrap(this.built.startSample + 2);
    this.kart.placeAt(spawn);
    this.race = new Race(this.track, this.built, this.kart.idx);
    this.paused = false;
    this.el.overlay.classList.add('hidden');
    this.snapCamera();
    this.updateBest();
  }

  private respawn() {
    const k = this.race.lastCheckpointSample;
    this.kart.placeAt(this.built.path.wrap(k + 1));
    this.snapCamera();
    this.toast('Reset to checkpoint');
  }

  private togglePause() {
    if (this.race.phase === 'finished') return;
    this.paused = !this.paused;
    const o = this.el.overlay;
    if (this.paused) {
      o.innerHTML = `<div class="panel"><h2>Paused</h2>
        <button data-a="resume" class="primary">Resume</button>
        <button data-a="reset">Reset to checkpoint</button>
        <button data-a="restart">Restart race</button>
        <button data-a="exit">Back to tracks</button>
        <p class="hint">Keys: ←/→ or A/D steer · ↑/W gas · ↓/S brake · Space drift · R reset</p></div>`;
      o.classList.remove('hidden');
      o.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
        b.addEventListener('click', () => {
          const a = b.dataset.a;
          if (a === 'resume') this.togglePause();
          if (a === 'reset') {
            this.togglePause();
            this.respawn();
          }
          if (a === 'restart') this.restart();
          if (a === 'exit') this.opts.onExit();
        }),
      );
    } else o.classList.add('hidden');
    this.last = performance.now();
  }

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > 0.1) dt = 0.1;
    this.adaptQuality(dt);
    if (!this.paused) {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.tick(STEP);
        this.acc -= STEP;
      }
    }
    this.updateView(dt);
    this.updateHud();
    this.renderer.render(this.scene, this.camera);
    if (this.debugEl && (this.fpsAcc.n === 0 || this.fpsAcc.n % 30 === 0)) {
      const i = this.renderer.info.render;
      this.debugEl.textContent = `${Math.round(1 / Math.max(dt, 1e-3))} fps · ${i.calls} draws · ${(i.triangles / 1000).toFixed(0)}k tris · px ${this.pixelRatio}`;
    }
  };
  private debugEl: HTMLElement | null = null;

  /** Drop resolution on slow phones; keep it crisp on fast ones. */
  private adaptQuality(dt: number) {
    const f = this.fpsAcc;
    f.t += dt;
    f.n++;
    if (f.t < 2) return;
    const fps = f.n / f.t;
    f.t = 0;
    f.n = 0;
    if (fps < 45 && this.pixelRatio > 0.75) {
      this.pixelRatio = Math.max(0.75, this.pixelRatio - 0.25);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.onResize();
    }
  }

  private tick(dt: number) {
    const inp = this.input.read(dt);
    if (inp.reset && this.race.phase === 'racing') this.respawn();
    this.kart.step(dt, inp, this.race.phase === 'countdown');
    const sm = this.kart.loc.sample;
    const fwd = this.kart.forward();
    const align = fwd.x * sm.t.x + fwd.z * sm.t.z;
    for (const ev of this.race.update(dt, this.kart.idx, Math.abs(this.kart.speed) > 3 ? align * Math.sign(this.kart.speed) : 1)) {
      if (ev.type === 'checkpoint') this.toast(`Checkpoint ${formatTime(ev.time)}`);
      if (ev.type === 'lap') {
        this.toast(`Lap ${formatTime(ev.lapTime!)}${ev.newBest ? ' · best lap!' : ''}`);
        this.updateBest();
      }
      if (ev.type === 'finish') this.showFinish(ev.time, !!ev.newBest);
    }
    if (this.race.phase === 'finished') this.kart.speed *= 1 - dt * 1.5;
  }

  private snapCamera() {
    const f = this.kart.forward();
    this.camPos.copy(this.kart.pos).addScaledVector(f, -7).add(new THREE.Vector3(0, 3, 0));
    this.camLook.copy(this.kart.pos).addScaledVector(f, 5);
  }

  private updateView(dt: number) {
    const k = this.kart;
    const v = this.kartView;
    v.group.position.copy(k.pos);
    v.group.rotation.set(0, k.heading, 0);
    v.body.rotation.set(-k.pitch, k.bodyYaw, 0);
    const spin = k.speed * dt * 3;
    v.wheels.forEach((w) => (w.rotation.x += spin));
    v.shadow.position.y = k.loc.y - k.pos.y + 0.04;

    const f = k.forward();
    const sp = Math.abs(k.speed);
    const portrait = this.root.clientWidth < this.root.clientHeight;
    const dist = (portrait ? 7.8 : 6.2) + sp * 0.06;
    const want = new THREE.Vector3().copy(k.pos).addScaledVector(f, -dist);
    want.y = Math.max(k.pos.y, k.loc.y) + (portrait ? 3.6 : 2.6) + sp * 0.02;
    const lerp = 1 - Math.exp(-dt * 7);
    this.camPos.lerp(want, lerp);
    // Keep the camera above the road surface so it never clips into hills.
    const camLoc = this.built.path.locate(this.camPos.x, this.camPos.z, k.idx, 20);
    this.camPos.y = Math.max(this.camPos.y, camLoc.y + 1.2);
    const look = new THREE.Vector3().copy(k.pos).addScaledVector(f, portrait ? 9 : 6);
    look.y = k.pos.y + (portrait ? 0.6 : 1.2);
    this.camLook.lerp(look, 1 - Math.exp(-dt * 10));
    let shake = 0;
    if (k.wallHit > 0) shake = k.wallHit * 0.3;
    this.camera.position.copy(this.camPos).add(new THREE.Vector3((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0));
    this.camera.lookAt(this.camLook);
    const baseFov = this.root.clientWidth < this.root.clientHeight ? 80 : 66;
    const fov = baseFov + Math.min(14, sp * 0.25) + (k.boost > 0 ? 6 : 0);
    if (Math.abs(this.camera.fov - fov) > 0.1) {
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
      this.camera.updateProjectionMatrix();
    }
  }

  private updateHud() {
    const r = this.race;
    this.el.time.textContent = formatTime(r.phase === 'countdown' ? 0 : r.time);
    this.el.lap.textContent = this.built.path.closed ? `Lap ${Math.min(r.lap, r.laps)}/${r.laps}` : `${Math.round((this.kart.loc.sample.s / this.built.path.length) * 100)}% · sprint`;
    this.el.speed.textContent = String(Math.round(Math.abs(this.kart.speed) * 3.6));
    const msg = this.el.msg;
    if (r.phase === 'countdown') {
      msg.textContent = r.countdown > 0 ? String(Math.ceil(r.countdown)) : '';
      msg.className = 'center-msg show';
    } else if (r.phase === 'racing' && r.time < 0.8) {
      msg.textContent = 'GO!';
      msg.className = 'center-msg show go';
    } else if (r.wrongWay > 1.2) {
      msg.textContent = 'WRONG WAY';
      msg.className = 'center-msg show warn';
    } else msg.className = 'center-msg';
    if (this.toastTimer > 0 && performance.now() > this.toastTimer) {
      this.el.toast.classList.remove('show');
      this.toastTimer = 0;
    }
    this.drawMinimap();
  }

  private updateBest() {
    const r = this.race;
    this.el.best.textContent = this.built.path.closed
      ? `Best ${formatTime(r.best)} · lap ${formatTime(r.bestLap)}`
      : `Best ${formatTime(r.best)}`;
  }

  private toast(text: string) {
    this.el.toast.textContent = text;
    this.el.toast.classList.add('show');
    this.toastTimer = performance.now() + 1800;
  }

  private showFinish(time: number, newBest: boolean) {
    const r = this.race;
    const o = this.el.overlay;
    const laps = this.built.path.closed
      ? `<ol class="laps">${r.lapTimes.map((t) => `<li>${formatTime(t)}</li>`).join('')}</ol>`
      : '';
    o.innerHTML = `<div class="panel"><h2>${newBest ? 'New best!' : 'Finished'}</h2>
      <div class="big">${formatTime(time)}</div>
      <div class="sub">Best ${formatTime(r.best)}</div>${laps}
      <button data-a="restart" class="primary">Race again</button>
      <button data-a="exit">Back to tracks</button></div>`;
    o.classList.remove('hidden');
    o.querySelector('[data-a=restart]')!.addEventListener('click', () => this.restart());
    o.querySelector('[data-a=exit]')!.addEventListener('click', () => this.opts.onExit());
    this.updateBest();
  }

  private drawMapBase() {
    const S = this.built.path.samples;
    const b = this.built.bounds;
    const W = 140,
      pad = 10;
    const span = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) || 1;
    const s = (W - pad * 2) / span;
    this.mapXf = {
      s,
      ox: pad + (W - pad * 2 - (b.max.x - b.min.x) * s) / 2 - b.min.x * s,
      oz: pad + (W - pad * 2 - (b.max.z - b.min.z) * s) / 2 - b.min.z * s,
    };
    const c = this.mapBase;
    c.width = c.height = W;
    const ctx = c.getContext('2d')!;
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const [w, col] of [
      [6, 'rgba(0,0,0,0.55)'],
      [3, '#f4f1e8'],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = w;
      ctx.beginPath();
      S.forEach((sm, i) => {
        const x = sm.p.x * s + this.mapXf.ox,
          y = sm.p.z * s + this.mapXf.oz;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      if (this.built.path.closed) ctx.closePath();
      ctx.stroke();
    }
    const dot = (k: number, col: string) => {
      const p = S[k].p;
      ctx.fillStyle = col;
      ctx.fillRect(p.x * s + this.mapXf.ox - 3, p.z * s + this.mapXf.oz - 3, 6, 6);
    };
    dot(this.built.startSample, '#2d7a3e');
    if (!this.built.path.closed) dot(this.built.finishSample, '#d6332a');
  }

  private drawMinimap() {
    const ctx = this.minimap.getContext('2d')!;
    ctx.clearRect(0, 0, 140, 140);
    ctx.drawImage(this.mapBase, 0, 0);
    const p = this.kart.pos;
    const { s, ox, oz } = this.mapXf;
    const x = p.x * s + ox,
      y = p.z * s + oz;
    const h = this.kart.heading;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-h);
    ctx.fillStyle = '#e8432e';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.lineTo(4.5, -4);
    ctx.lineTo(-4.5, -4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.input.dispose();
    this.built.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.hud.remove();
  }
}
