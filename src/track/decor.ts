import { pointInRing, rng } from './geo.ts';
import { SHOULDER, type TrackPath } from './path.ts';
import type { AreaKind, DecorKind, Side } from './schema.ts';

export interface Placement {
  kind: DecorKind;
  x: number;
  y: number;
  z: number;
  /** Yaw in radians. */
  rot: number;
  scale: number;
}

interface IndexedArea {
  kind: AreaKind;
  ring: Float64Array;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const PRIORITY: AreaKind[] = ['water', 'residential', 'industrial', 'farmland', 'meadow', 'rock', 'woods', 'other'];

/** Layer 2: OSM context projected into world space for point queries. */
export class ContextIndex {
  readonly areas: IndexedArea[] = [];
  readonly buildings: { ring: Float64Array; height: number; cx: number; cz: number }[] = [];

  constructor(path: TrackPath) {
    const ctx = path.track.context;
    if (!ctx) return;
    const toRing = (ring: [number, number][]) => {
      const a = new Float64Array(ring.length * 2);
      ring.forEach(([lat, lon], i) => {
        const [x, n] = path.proj.toXY(lat, lon);
        a[i * 2] = x;
        a[i * 2 + 1] = -n;
      });
      return a;
    };
    for (const ar of ctx.areas) {
      const ring = toRing(ar.ring);
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (let i = 0; i < ring.length; i += 2) {
        minX = Math.min(minX, ring[i]);
        maxX = Math.max(maxX, ring[i]);
        minZ = Math.min(minZ, ring[i + 1]);
        maxZ = Math.max(maxZ, ring[i + 1]);
      }
      this.areas.push({ kind: ar.kind, ring, minX, maxX, minZ, maxZ });
    }
    this.areas.sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind));
    for (const b of ctx.buildings) {
      const ring = toRing(b.ring);
      let cx = 0,
        cz = 0;
      for (let i = 0; i < ring.length; i += 2) {
        cx += ring[i];
        cz += ring[i + 1];
      }
      this.buildings.push({ ring, height: b.height ?? 6, cx: cx / (ring.length / 2), cz: cz / (ring.length / 2) });
    }
  }

  get hasBuildings() {
    return this.buildings.length > 0;
  }

  areaAt(x: number, z: number): AreaKind | null {
    for (const a of this.areas) {
      if (x < a.minX || x > a.maxX || z < a.minZ || z > a.maxZ) continue;
      if (pointInRing(x, z, a.ring)) return a.kind;
    }
    return null;
  }

  insideBuilding(x: number, z: number): boolean {
    for (const b of this.buildings) {
      if (Math.abs(b.cx - x) > 40 || Math.abs(b.cz - z) > 40) continue;
      if (pointInRing(x, z, b.ring)) return true;
    }
    return false;
  }
}

const sideMatches = (side: Side | undefined, s: -1 | 1) => !side || side === 'both' || (side === 'left') === (s < 0);

/** Ground height at an arbitrary world point, using the nearest road sample. */
export function groundAt(path: TrackPath, x: number, z: number): number {
  const { k } = path.distanceToRoad(x, z);
  if (k < 0) return 0;
  const sm = path.samples[k];
  const lat = (x - sm.p.x) * sm.r.x + (z - sm.p.z) * sm.r.z;
  return path.terrainY(k, lat < 0 ? -1 : 1, Math.abs(lat));
}

/**
 * Decoration in priority order:
 *  1. manual overrides in the track file (clear / density / place) win,
 *  2. OSM context (areas, buildings, road class),
 *  3. seeded procedural rules fill the gaps.
 */
export function placeDecor(path: TrackPath, ctx: ContextIndex): Placement[] {
  const R = rng(path.seed);
  const S = path.samples;
  const overrides = path.track.decor.overrides;
  const out: Placement[] = [];

  const cleared = (ci: number, side: -1 | 1) =>
    overrides.some((o) => o.type === 'clear' && ci >= o.from - 0.5 && ci <= o.to + 0.5 && sideMatches(o.side, side));
  const densityMul = (ci: number, side: -1 | 1) => {
    let m = 1;
    for (const o of overrides)
      if (o.type === 'density' && ci >= o.from - 0.5 && ci <= o.to + 0.5 && sideMatches(o.side, side)) m *= o.trees;
    return m;
  };

  const push = (kind: DecorKind, x: number, z: number, rot: number, scale: number) => {
    out.push({ kind, x, y: groundAt(path, x, z), z, rot, scale });
  };

  // Trees, bushes, rocks, hay: scatter candidates along both sides.
  for (let k = 0; k < S.length; k += 3) {
    const sm = S[k];
    if (sm.tunnel) continue;
    for (const side of [-1, 1] as const) {
      if (cleared(sm.ci, side)) continue;
      const dm = densityMul(sm.ci, side);
      for (let c = 0; c < 3; c++) {
        const off = sm.half + SHOULDER + 2.5 + Math.pow(R(), 0.8) * 75;
        const jit = (R() - 0.5) * 6;
        const x = sm.p.x + sm.r.x * side * off + sm.t.x * jit;
        const z = sm.p.z + sm.r.z * side * off + sm.t.z * jit;
        const roll = R(),
          pick = R(),
          rot = R() * Math.PI * 2,
          sc = 0.75 + R() * 0.6;
        const dr = path.distanceToRoad(x, z);
        if (dr.d < SHOULDER + 2.5) continue;
        if (ctx.insideBuilding(x, z)) continue;
        const area = ctx.areaAt(x, z);
        let kind: DecorKind | null = null;
        let p = 0;
        switch (area) {
          case 'water':
            break;
          case 'woods':
            p = 0.92;
            kind = pick < 0.55 ? 'pine' : 'tree';
            break;
          case 'farmland':
            if (roll < 0.035) kind = 'hay';
            else {
              p = 0.04;
              kind = 'tree';
            }
            break;
          case 'meadow':
            p = 0.1;
            kind = pick < 0.5 ? 'bush' : 'tree';
            break;
          case 'residential':
            p = 0.22;
            kind = pick < 0.4 ? 'bush' : 'tree';
            break;
          case 'industrial':
            p = 0.05;
            kind = 'bush';
            break;
          case 'rock':
            p = 0.4;
            kind = 'rock';
            break;
          default: {
            // Layer 3: Appalachian back-road defaults. Thicker woods further out.
            const steep = Math.abs(path.terrainY(k, side, off + 6) - path.terrainY(k, side, off)) / 6;
            if (steep > 0.45 && pick < 0.35) {
              kind = 'rock';
              p = 0.6;
            } else {
              p = 0.38 + Math.min(0.35, (off - sm.half) / 120);
              kind = pick < 0.5 ? 'pine' : pick < 0.9 ? 'tree' : 'bush';
            }
          }
        }
        if (kind && kind !== 'hay') {
          if (roll >= p * dm) continue;
        } else if (kind === 'hay' && dm === 0) continue;
        if (!kind) continue;
        push(kind, x, z, rot, kind === 'rock' ? sc * 1.3 : sc);
      }
    }
  }

  // Houses + mailboxes. OSM buildings win; otherwise sprinkle farmhouses.
  const mailboxOk = (cls: string) => /^(residential|unclassified|tertiary|secondary|road|living_street)$/.test(cls);
  if (ctx.hasBuildings) {
    for (const b of ctx.buildings) {
      const dr = path.distanceToRoad(b.cx, b.cz);
      if (dr.k < 0 || dr.d > 40) continue;
      const sm = S[dr.k];
      if (!mailboxOk(sm.roadClass) || R() > 0.6) continue;
      const lat = (b.cx - sm.p.x) * sm.r.x + (b.cz - sm.p.z) * sm.r.z;
      const side = lat < 0 ? -1 : 1;
      if (cleared(sm.ci, side)) continue;
      const off = path.wallOffset(sm) + 1.2;
      push('mailbox', sm.p.x + sm.r.x * side * off, sm.p.z + sm.r.z * side * off, Math.atan2(-sm.r.x * side, -sm.r.z * side), 1);
    }
  } else {
    for (let k = 40; k < S.length - 40; k += 60) {
      if (R() > 0.35) continue;
      const sm = S[k];
      if (sm.bridge || sm.tunnel || Math.abs(sm.curv) > 1 / 60) continue;
      const side: -1 | 1 = R() < 0.5 ? -1 : 1;
      if (cleared(sm.ci, side)) continue;
      const area = ctx.areaAt(sm.p.x, sm.p.z);
      if (area === 'water' || area === 'woods') continue;
      const off = path.wallOffset(sm) + 12 + R() * 8;
      const x = sm.p.x + sm.r.x * side * off,
        z = sm.p.z + sm.r.z * side * off;
      if (path.distanceToRoad(x, z).d < 9) continue;
      const face = Math.atan2(-sm.r.x * side, -sm.r.z * side);
      push(R() < 0.25 ? 'barn' : 'house', x, z, face, 0.9 + R() * 0.3);
      if (mailboxOk(sm.roadClass)) {
        const mo = path.wallOffset(sm) + 1.2;
        push('mailbox', sm.p.x + sm.r.x * side * mo, sm.p.z + sm.r.z * side * mo, face, 1);
      }
    }
  }

  // Chevron signs on the outside of tight corners, facing oncoming karts.
  let lastSign = -999;
  for (let k = 0; k < S.length; k++) {
    const sm = S[k];
    if (Math.abs(sm.curv) < 1 / 40 || k - lastSign < 8 || sm.bridge || sm.tunnel) continue;
    const side: -1 | 1 = sm.curv > 0 ? -1 : 1; // outside of the turn
    if (cleared(sm.ci, side)) continue;
    lastSign = k;
    const off = path.wallOffset(sm) + 1.4;
    // The plate is double-sided: its back shows the arrow mirrored, which is
    // exactly the left-turn chevron.
    const rot = sm.curv > 0 ? Math.atan2(-sm.t.x, -sm.t.z) : Math.atan2(sm.t.x, sm.t.z);
    push('sign', sm.p.x + sm.r.x * side * off, sm.p.z + sm.r.z * side * off, rot, 1);
  }

  // Layer 1: explicit placements.
  for (const o of overrides) {
    if (o.type !== 'place') continue;
    const [x, n] = path.proj.toXY(o.at[0], o.at[1]);
    push(o.kind, x, -n, ((o.rotation ?? 0) * Math.PI) / 180, o.scale ?? 1);
  }
  return out;
}
