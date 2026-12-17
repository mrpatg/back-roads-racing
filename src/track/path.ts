import * as THREE from 'three';
import { makeProjection, noise1, type Projection } from './geo.ts';
import type { BarrierStyle, Segment, Surface, Track } from './schema.ts';

/** Distance between generated samples along the road, metres. */
export const SAMPLE_STEP = 2;
/** Grass/gravel shoulder outside the road edge before the barrier, metres. */
export const SHOULDER = 2.5;

export interface Sample {
  /** World position of the road center. x = east, y = up, z = south. */
  p: THREE.Vector3;
  /** Horizontal unit tangent (driving direction). */
  t: THREE.Vector3;
  /** Horizontal unit vector to the driver's right. */
  r: THREE.Vector3;
  /** Distance from sample 0, metres. */
  s: number;
  /** Fractional index into track.centerline. */
  ci: number;
  half: number;
  surface: Surface;
  roadClass: string;
  bridge: boolean;
  tunnel: boolean;
  /** Signed curvature 1/m, positive = turning right. */
  curv: number;
  /** Rise over run along the road. */
  grade: number;
  barrierL: BarrierStyle;
  barrierR: BarrierStyle;
}

export interface Located {
  i: number;
  /** 0..1 between sample i and i+1 */
  f: number;
  lateral: number;
  y: number;
  sample: Sample;
}

const MAJOR = /^(motorway|trunk|primary|secondary)(_link)?$/;
const MINOR_FENCE = /^(track|service|path)$/;
const CURB = /^(residential|living_street)$/;

export class TrackPath {
  readonly samples: Sample[];
  readonly closed: boolean;
  readonly length: number;
  readonly proj: Projection;
  readonly seed: number;
  /** Uniform grid for quick "how far is this point from any road" queries. */
  private grid = new Map<number, number[]>();
  private static CELL = 24;

  constructor(readonly track: Track) {
    this.closed = track.mode === 'circuit';
    this.seed = track.decor.seed;
    const c0 = track.centerline[0];
    this.proj = makeProjection(c0[0], c0[1]);
    const pts = track.centerline.map(([lat, lon, ele]) => {
      const [x, n] = this.proj.toXY(lat, lon);
      return new THREE.Vector3(x, ele, -n);
    });
    const curve = new THREE.CatmullRomCurve3(pts, this.closed, 'centripetal');
    const total = curve.getLength();
    const count = Math.max(8, Math.round(total / SAMPLE_STEP));
    const spaced = curve.getSpacedPoints(count);
    if (this.closed) spaced.pop();
    const N = track.centerline.length;
    const segFor = segmentLookup(track.segments, N);
    const structs = track.structures;

    const samples: Sample[] = spaced.map((p, k) => {
      const u = k / count;
      const ci = curve.getUtoTmapping(u, 0) * (this.closed ? N : N - 1);
      const seg = segFor(Math.round(ci) % N);
      const near = Math.round(ci) % N;
      const st = structs.find((s) => near >= s.from && near <= s.to);
      return {
        p,
        t: new THREE.Vector3(),
        r: new THREE.Vector3(),
        s: 0,
        ci,
        half: seg.width / 2,
        surface: seg.surface,
        roadClass: seg.roadClass ?? 'unclassified',
        bridge: st?.type === 'bridge',
        tunnel: st?.type === 'tunnel',
        curv: 0,
        grade: 0,
        barrierL: 'fence',
        barrierR: 'fence',
      };
    });
    this.samples = samples;
    const M = samples.length;

    // Tangents, distances, curvature, grade.
    let s = 0;
    for (let k = 0; k < M; k++) {
      const a = samples[this.wrap(k - 1)].p,
        b = samples[this.wrap(k + 1)].p;
      const sm = samples[k];
      const from = this.closed || k > 0 ? a : sm.p;
      const to = this.closed || k < M - 1 ? b : sm.p;
      sm.t.set(to.x - from.x, 0, to.z - from.z).normalize();
      sm.r.set(-sm.t.z, 0, sm.t.x);
      const horiz = Math.hypot(to.x - from.x, to.z - from.z) || 1;
      sm.grade = (to.y - from.y) / horiz;
      if (k > 0) s += samples[k - 1].p.distanceTo(sm.p);
      sm.s = s;
    }
    this.length = this.closed ? s + samples[M - 1].p.distanceTo(samples[0].p) : s;
    for (let k = 0; k < M; k++) {
      const a = samples[this.wrap(k - 2)],
        b = samples[this.wrap(k + 2)];
      const ha = Math.atan2(a.t.x, a.t.z),
        hb = Math.atan2(b.t.x, b.t.z);
      let dh = hb - ha;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      samples[k].curv = -dh / (4 * SAMPLE_STEP);
    }
    // Smooth curvature a little so barrier choices don't flicker.
    const raw = samples.map((x) => x.curv);
    for (let k = 0; k < M; k++) {
      let acc = 0;
      for (let j = -4; j <= 4; j++) acc += raw[this.wrap(k + j)];
      samples[k].curv = acc / 9;
    }

    this.assignBarriers();
    for (let k = 0; k < M; k++) {
      const p = samples[k].p;
      const key = this.cellKey(p.x, p.z);
      let arr = this.grid.get(key);
      if (!arr) this.grid.set(key, (arr = []));
      arr.push(k);
    }
  }

  wrap(k: number): number {
    const M = this.samples.length;
    if (this.closed) return ((k % M) + M) % M;
    return Math.max(0, Math.min(M - 1, k));
  }

  /** Sample index nearest to a centerline index. */
  sampleForCenterIndex(ci: number): number {
    let best = 0,
      bd = Infinity;
    for (let k = 0; k < this.samples.length; k++) {
      const d = Math.abs(this.samples[k].ci - ci);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  }

  private assignBarriers() {
    const S = this.samples;
    const M = S.length;
    // Outside of tight corners on minor roads gets guardrail.
    const tight = new Array<number>(M).fill(0);
    for (let k = 0; k < M; k++) if (Math.abs(S[k].curv) > 1 / 70) tight[k] = Math.sign(S[k].curv);
    for (let k = 0; k < M; k++) {
      const sm = S[k];
      let style: BarrierStyle;
      if (sm.bridge) style = 'guardrail';
      else if (sm.tunnel) style = 'none';
      else if (MAJOR.test(sm.roadClass)) style = 'guardrail';
      else if (CURB.test(sm.roadClass)) style = 'curb';
      else if (MINOR_FENCE.test(sm.roadClass)) style = 'fence';
      else style = 'fence';
      sm.barrierL = style;
      sm.barrierR = style;
      if (style === 'fence' && !MINOR_FENCE.test(sm.roadClass)) {
        // Look around for a tight corner; its outside gets guardrail.
        for (let j = -12; j <= 12; j++) {
          const tt = tight[this.wrap(k + j)];
          if (tt > 0) sm.barrierL = 'guardrail';
          if (tt < 0) sm.barrierR = 'guardrail';
        }
      }
    }
    for (const o of this.track.decor.overrides) {
      if (o.type !== 'barrier') continue;
      for (const sm of S) {
        if (sm.ci < o.from - 0.5 || sm.ci > o.to + 0.5) continue;
        if (o.side !== 'right') sm.barrierL = o.style;
        if (o.side !== 'left') sm.barrierR = o.style;
      }
    }
  }

  /** Lateral distance to the barrier from the center line. */
  wallOffset(sm: Sample): number {
    return sm.half + SHOULDER;
  }

  /** Find where a world position sits on the track, searching near `hint`. */
  locate(x: number, z: number, hint: number, window = 40): Located {
    const S = this.samples;
    let best = hint,
      bd = Infinity;
    const lo = this.closed ? hint - window : Math.max(0, hint - window);
    const hi = this.closed ? hint + window : Math.min(S.length - 1, hint + window);
    for (let k = lo; k <= hi; k++) {
      const p = S[this.wrap(k)].p;
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = this.wrap(k);
      }
    }
    return this.refine(best, x, z);
  }

  /** Global search (spawn / respawn); prefers the closest road in 3D-ish sense. */
  locateGlobal(x: number, z: number): Located {
    let best = 0,
      bd = Infinity;
    this.samples.forEach((sm, k) => {
      const d = (sm.p.x - x) ** 2 + (sm.p.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = k;
      }
    });
    return this.refine(best, x, z);
  }

  private refine(k: number, x: number, z: number): Located {
    const S = this.samples;
    const sm = S[k];
    const dx = x - sm.p.x,
      dz = z - sm.p.z;
    const along = dx * sm.t.x + dz * sm.t.z;
    let i = k,
      f: number;
    if (along >= 0) {
      const nxt = S[this.wrap(k + 1)];
      const segLen = Math.hypot(nxt.p.x - sm.p.x, nxt.p.z - sm.p.z) || 1;
      f = Math.min(1, along / segLen);
      if (!this.closed && k === S.length - 1) f = 0;
    } else {
      i = this.wrap(k - 1);
      const prv = S[i];
      const segLen = Math.hypot(sm.p.x - prv.p.x, sm.p.z - prv.p.z) || 1;
      f = Math.max(0, 1 + along / segLen);
      if (!this.closed && k === 0) {
        i = 0;
        f = 0;
      }
    }
    const a = S[i],
      b = S[this.wrap(i + 1)];
    const y = a.p.y + (b.p.y - a.p.y) * f;
    const lateral = dx * sm.r.x + dz * sm.r.z;
    return { i, f, lateral, y, sample: sm };
  }

  private cellKey(x: number, z: number) {
    const c = TrackPath.CELL;
    return Math.floor(x / c) * 100003 + Math.floor(z / c);
  }

  /** Distance from (x,z) to the nearest road edge (negative = on the road). */
  distanceToRoad(x: number, z: number): { d: number; k: number } {
    const c = TrackPath.CELL;
    const cx = Math.floor(x / c),
      cz = Math.floor(z / c);
    let best = Infinity,
      bk = -1;
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++) {
        const arr = this.grid.get((cx + i) * 100003 + (cz + j));
        if (!arr) continue;
        for (const k of arr) {
          const sm = this.samples[k];
          const d = Math.hypot(sm.p.x - x, sm.p.z - z) - sm.half;
          if (d < best) {
            best = d;
            bk = k;
          }
        }
      }
    return { d: best, k: bk };
  }

  /**
   * Height of the ground beside the road. Terrain is not stored in the track,
   * so it is synthesized from the road height plus seeded slopes; every player
   * gets the same hills.
   */
  terrainY(k: number, side: -1 | 1, off: number): number {
    const sm = this.samples[k];
    const beyond = Math.max(0, off - sm.half - SHOULDER);
    const sl =
      0.32 * noise1(this.seed + (side > 0 ? 11 : 29), sm.s / 160) +
      0.12 * noise1(this.seed + (side > 0 ? 7 : 3), sm.s / 45);
    // Mountain-road feel: one side tends to rise, the other to fall.
    const bias = 0.18 * side * noise1(this.seed + 101, sm.s / 400);
    let y = sm.p.y - 0.12 + (sl + bias) * beyond + 0.8 * noise1(this.seed + 5, sm.s / 13 + side * 31) * Math.min(1, beyond / 10);
    if (sm.bridge) y = sm.p.y - 9 + 0.15 * beyond;
    // Ditch right after the shoulder.
    if (beyond > 0 && beyond < 3) y -= 0.35 * Math.sin((beyond / 3) * Math.PI);
    return y;
  }
}

function segmentLookup(segments: Segment[], n: number) {
  const table: Segment[] = new Array(n);
  const def: Segment = { from: 0, to: n - 1, surface: 'asphalt', width: 10, roadClass: 'unclassified' };
  for (const s of segments) for (let k = Math.max(0, s.from); k <= Math.min(n - 1, s.to); k++) table[k] = s;
  return (k: number) => table[k] ?? def;
}
