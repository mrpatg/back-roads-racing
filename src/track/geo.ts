/** Small geo helpers shared by the converter (no Three.js here so Node scripts can use it). */

export const EARTH_R = 6371008.8;
const DEG = Math.PI / 180;

/**
 * Local tangent-plane projection around an origin. Good to well under 1% over
 * the few kilometres a track spans. x = east metres, y = north metres.
 */
export interface Projection {
  lat0: number;
  lon0: number;
  toXY(lat: number, lon: number): [number, number];
  toLatLon(x: number, y: number): [number, number];
}

export function makeProjection(lat0: number, lon0: number): Projection {
  const kx = EARTH_R * DEG * Math.cos(lat0 * DEG);
  const ky = EARTH_R * DEG;
  return {
    lat0,
    lon0,
    toXY: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLatLon: (x, y) => [lat0 + y / ky, lon0 + x / kx],
  };
}

export function haversine(a: [number, number], b: [number, number]): number {
  const dLat = (b[0] - a[0]) * DEG;
  const dLon = (b[1] - a[1]) * DEG;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * DEG) * Math.cos(b[0] * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Ray-casting point in polygon on a flat XY ring. */
export function pointInRing(x: number, y: number, ring: ArrayLike<number>): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2],
      yi = ring[i * 2 + 1],
      xj = ring[j * 2],
      yj = ring[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Douglas-Peucker simplification on XY points. */
export function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = -1,
      idx = -1;
    const [ax, ay] = pts[a],
      [bx, by] = pts[b];
    const dx = bx - ax,
      dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tol) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Sutherland-Hodgman clip of a polygon ring to an axis-aligned rectangle. */
export function clipRingToRect(
  ring: [number, number][],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): [number, number][] {
  type P = [number, number];
  const clip = (pts: P[], inside: (p: P) => boolean, cut: (a: P, b: P) => P): P[] => {
    const out: P[] = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i],
        prev = pts[(i + pts.length - 1) % pts.length];
      const ci = inside(cur),
        pi = inside(prev);
      if (ci) {
        if (!pi) out.push(cut(prev, cur));
        out.push(cur);
      } else if (pi) out.push(cut(prev, cur));
    }
    return out;
  };
  const atX = (x: number) => (a: P, b: P): P => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atY = (y: number) => (a: P, b: P): P => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  let r = ring;
  r = clip(r, (p) => p[0] >= minX, atX(minX));
  if (r.length) r = clip(r, (p) => p[0] <= maxX, atX(maxX));
  if (r.length) r = clip(r, (p) => p[1] >= minY, atY(minY));
  if (r.length) r = clip(r, (p) => p[1] <= maxY, atY(maxY));
  return r;
}

/** Seeded PRNG (mulberry32). Same seed, same scenery on every device. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Smooth 1D value noise in [-1, 1], deterministic per seed. */
export function noise1(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const h = (k: number) => {
    let v = Math.imul((k + seed * 374761393) | 0, 668265263);
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return (((v ^ (v >>> 16)) >>> 0) / 4294967296) * 2 - 1;
  };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}
