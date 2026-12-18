import type { BuiltTrack } from '../track/builder.ts';
import { trackFingerprint, type Track } from '../track/schema.ts';

/** The parts of a built track that race timing needs (engine-agnostic, so other renderers can share it). */
export type RaceCourse = Pick<BuiltTrack, 'path' | 'startSample' | 'finishSample' | 'checkpointSamples'>;

export type Phase = 'countdown' | 'racing' | 'finished';

export interface RaceEvent {
  type: 'checkpoint' | 'lap' | 'finish';
  time: number;
  lapTime?: number;
  newBest?: boolean;
}

/**
 * Tracks progress along the course as an unwrapped sample count, so circuits
 * and sprints share one model: targets are checkpoint positions followed by
 * the finish line, repeated per lap.
 */
export class Race {
  phase: Phase = 'countdown';
  countdown = 3;
  time = 0;
  lap = 1;
  readonly laps: number;
  lapStart = 0;
  lapTimes: number[] = [];
  /** Unwrapped progress in samples relative to the start line. */
  progress = 0;
  private targets: number[] = [];
  private nextTarget = 0;
  lastCheckpointSample: number;
  private prevIdx: number;
  wrongWay = 0;
  readonly bestKey: string;
  readonly bestLapKey: string;
  best: number | null;
  bestLap: number | null;
  readonly M: number;

  constructor(
    readonly track: Track,
    readonly built: RaceCourse,
    spawnIdx: number,
  ) {
    const M = (this.M = built.path.samples.length);
    const closed = built.path.closed;
    this.laps = closed ? (track.laps ?? 3) : 1;
    const rel = (k: number) => (closed ? (k - built.startSample + M) % M : k - built.startSample);
    const cps = built.checkpointSamples.map(rel).filter((r) => r > 0 && (closed || r < rel(built.finishSample)));
    cps.sort((a, b) => a - b);
    for (let l = 0; l < this.laps; l++) {
      for (const c of cps) this.targets.push(c + l * M);
      this.targets.push(closed ? (l + 1) * M : rel(built.finishSample));
    }
    this.prevIdx = spawnIdx;
    let p0 = rel(spawnIdx);
    if (closed && p0 > M / 2) p0 -= M;
    this.progress = p0;
    this.lastCheckpointSample = built.startSample;
    const fp = trackFingerprint(track);
    this.bestKey = `brr:best:${track.id}:${fp}`;
    this.bestLapKey = `brr:bestlap:${track.id}:${fp}`;
    this.best = num(localStorage.getItem(this.bestKey));
    this.bestLap = num(localStorage.getItem(this.bestLapKey));
  }

  get totalTargets() {
    return this.targets.length;
  }

  /** Call each physics step with the kart's sample index and forward·tangent. */
  update(dt: number, idx: number, alignment: number): RaceEvent[] {
    const ev: RaceEvent[] = [];
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.phase = 'racing';
        this.time = 0;
      }
      this.prevIdx = idx;
      return ev;
    }
    if (this.phase === 'racing') this.time += dt;
    let d = idx - this.prevIdx;
    if (this.built.path.closed) {
      if (d > this.M / 2) d -= this.M;
      if (d < -this.M / 2) d += this.M;
    }
    this.prevIdx = idx;
    this.progress += d;
    this.wrongWay = alignment < -0.3 && this.phase === 'racing' ? this.wrongWay + dt : 0;

    while (this.phase === 'racing' && this.nextTarget < this.targets.length && this.progress >= this.targets[this.nextTarget]) {
      const t = this.targets[this.nextTarget];
      this.nextTarget++;
      const closed = this.built.path.closed;
      this.lastCheckpointSample = (this.built.startSample + (closed ? t % this.M : t)) % this.M;
      const isLineCross = closed ? t % this.M === 0 : this.nextTarget === this.targets.length;
      if (!isLineCross) {
        ev.push({ type: 'checkpoint', time: this.time });
        continue;
      }
      const lapTime = this.time - this.lapStart;
      this.lapTimes.push(lapTime);
      this.lapStart = this.time;
      let newBestLap = false;
      if (closed && (this.bestLap === null || lapTime < this.bestLap)) {
        this.bestLap = lapTime;
        localStorage.setItem(this.bestLapKey, String(lapTime));
        newBestLap = true;
      }
      if (this.nextTarget === this.targets.length) {
        this.phase = 'finished';
        const newBest = this.best === null || this.time < this.best;
        if (newBest) {
          this.best = this.time;
          localStorage.setItem(this.bestKey, String(this.time));
        }
        ev.push({ type: 'finish', time: this.time, lapTime, newBest });
      } else {
        this.lap++;
        ev.push({ type: 'lap', time: this.time, lapTime, newBest: newBestLap });
      }
    }
    return ev;
  }
}

function num(s: string | null): number | null {
  if (s === null) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

export function formatTime(t: number | null): string {
  if (t === null) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
