import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import type { Track } from '../../src/track/schema.ts';
import { Input } from '../../src/game/input.ts';
import { Kart } from '../../src/game/kart.ts';
import { formatTime, Race } from '../../src/game/race.ts';
import { buildTrack, type BuiltTrack } from './builder.ts';
import { hex } from './geom.ts';
import { buildKart } from './models.ts';

const STEP = 1 / 120;
const DEG = Math.PI / 180;

export interface GameOptions {
  onExit: () => void;
}

/**
 * One race on one track, rendered with Babylon.js. Physics, input, timing and track
 * geometry rules are shared with the Three.js build (src/); only the rendering differs.
 */
export class Game {
  private canvas: HTMLCanvasElement;
  private engine: Engine;
  private scene: Scene;
  private camera: TargetCamera;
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
  private camPos = new Vector3();
  private camLook = new Vector3();
  private toastTimer = 0;
  private paused = false;
  private disposed = false;
  private fpsAcc = { t: 0, n: 0, slow: 0 };
  private pixelRatio: number;
  private baseFov = 66;
  private fovDeg = 66;
  private instr: SceneInstrumentation | null = null;

  constructor(
    private root: HTMLElement,
    private track: Track,
    private opts: GameOptions,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas';
    root.appendChild(this.canvas);
    this.engine = new Engine(this.canvas, false, { powerPreference: 'high-performance', stencil: false, preserveDrawingBuffer: false }, false);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
    this.engine.setHardwareScalingLevel(1 / this.pixelRatio);

    const scene = (this.scene = new Scene(this.engine));
    // Same right-handed world as the Three.js build (x = east, y = up, z = south).
    scene.useRightHandedSystem = true;
    scene.skipPointerMovePicking = true;
    scene.autoClearDepthAndStencil = true;
    const sky = hex('#9cc7e6');
    scene.clearColor = new Color4(sky.r, sky.g, sky.b, 1);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogColor = sky;
    scene.fogStart = 120;
    scene.fogEnd = 520;
    scene.ambientColor = Color3.Black();
    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
    hemi.diffuse = hex('#dbeeff');
    hemi.groundColor = hex('#4a5a2a');
    hemi.specular = Color3.Black();
    hemi.intensity = 0.72;
    const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, -0.3), scene);
    sun.diffuse = hex('#fff3dd');
    sun.specular = Color3.Black();
    sun.intensity = 0.62;

    this.camera = new TargetCamera('cam', new Vector3(0, 5, -10), scene);
    this.camera.minZ = 0.3;
    this.camera.maxZ = 900;

    this.built = buildTrack(track, scene);
    this.kart = new Kart(this.built.path);
    this.kartView = buildKart(scene, this.built.propMat);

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
      <div class="engine-tag">Babylon.js</div>
      <div class="attrib">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</div>
      <div class="overlay hidden" data-el="overlay"></div>`;
    root.appendChild(this.hud);
    this.hud.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));
    this.minimap = this.hud.querySelector('canvas.minimap')!;
    this.mapBase = document.createElement('canvas');
    this.drawMapBase();
    this.el.pause.addEventListener('click', () => this.togglePause());

    if (/[?&]debug/.test(location.search + location.hash)) {
      this.instr = new SceneInstrumentation(scene);
      this.instr.captureFrameTime = true;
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
    this.engine.resize();
    // Portrait phones need a wider vertical FOV to see the road ahead.
    this.baseFov = this.root.clientWidth < this.root.clientHeight ? 80 : 66;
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
    this.engine.beginFrame();
    this.scene.render();
    this.engine.endFrame();
    if (this.debugEl && this.instr && (this.fpsAcc.n === 0 || this.fpsAcc.n % 30 === 0)) {
      const tris = this.scene.getActiveIndices() / 3;
      this.debugEl.textContent = `${Math.round(1 / Math.max(dt, 1e-3))} fps · ${this.instr.drawCallsCounter.current} draws · ${(tris / 1000).toFixed(0)}k tris · px ${this.pixelRatio}`;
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
      this.engine.setHardwareScalingLevel(1 / this.pixelRatio);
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
    const p = this.kart.pos;
    this.camPos.set(p.x - f.x * 7, p.y + 3, p.z - f.z * 7);
    this.camLook.set(p.x + f.x * 5, p.y, p.z + f.z * 5);
  }

  private updateView(dt: number) {
    const k = this.kart;
    const v = this.kartView;
    v.group.position.set(k.pos.x, k.pos.y, k.pos.z);
    v.group.rotation.set(0, k.heading, 0);
    v.body.rotation.set(-k.pitch, k.bodyYaw, 0);
    const spin = k.speed * dt * 3;
    v.wheels.forEach((w) => (w.rotation.x += spin));
    v.shadow.position.y = k.loc.y - k.pos.y + 0.04;

    const f = k.forward();
    const sp = Math.abs(k.speed);
    const portrait = this.root.clientWidth < this.root.clientHeight;
    const dist = (portrait ? 7.8 : 6.2) + sp * 0.06;
    const want = new Vector3(k.pos.x - f.x * dist, 0, k.pos.z - f.z * dist);
    want.y = Math.max(k.pos.y, k.loc.y) + (portrait ? 3.6 : 2.6) + sp * 0.02;
    const lerp = 1 - Math.exp(-dt * 7);
    Vector3.LerpToRef(this.camPos, want, lerp, this.camPos);
    // Keep the camera above the road surface so it never clips into hills.
    const camLoc = this.built.path.locate(this.camPos.x, this.camPos.z, k.idx, 20);
    this.camPos.y = Math.max(this.camPos.y, camLoc.y + 1.2);
    const ahead = portrait ? 9 : 6;
    const look = new Vector3(k.pos.x + f.x * ahead, k.pos.y + (portrait ? 0.6 : 1.2), k.pos.z + f.z * ahead);
    Vector3.LerpToRef(this.camLook, look, 1 - Math.exp(-dt * 10), this.camLook);
    const shake = k.wallHit > 0 ? k.wallHit * 0.3 : 0;
    this.camera.position.set(
      this.camPos.x + (Math.random() - 0.5) * shake,
      this.camPos.y + (Math.random() - 0.5) * shake,
      this.camPos.z,
    );
    this.camera.setTarget(this.camLook);
    const fov = this.baseFov + Math.min(14, sp * 0.25) + (k.boost > 0 ? 6 : 0);
    this.fovDeg += (fov - this.fovDeg) * Math.min(1, dt * 4);
    this.camera.fov = this.fovDeg * DEG;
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
    this.scene.dispose();
    this.engine.dispose();
    this.canvas.remove();
    this.hud.remove();
  }
}
