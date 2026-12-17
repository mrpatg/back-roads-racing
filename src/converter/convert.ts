import { clipRingToRect, hashString, makeProjection, round, simplify } from '../track/geo.ts';
import {
  TRACK_FORMAT,
  TRACK_VERSION,
  type AreaKind,
  type CenterPoint,
  type ContextArea,
  type ContextBuilding,
  type LatLon,
  type Segment,
  type Structure,
  type Surface,
  type Track,
  type TrackMode,
} from '../track/schema.ts';
import { ElevationSampler, ELEVATION_ZOOM, type TileLoader } from './elevation.ts';
import { contextQuery, roadsQuery, type OsmWay, type OverpassResponse } from './overpass.ts';
import { buildGraph, routeThrough } from './route.ts';

export interface ConvertOptions {
  name: string;
  mode: TrackMode;
  laps: number;
  waypoints: LatLon[];
  /** Real lane widths are multiplied by this to reach kart scale. */
  widthScale: number;
  /** 0 = follow the real road closely, 1 = heavy corner softening. */
  softening: number;
  includeContext: boolean;
}

export const DEFAULT_OPTIONS: Omit<ConvertOptions, 'name' | 'waypoints'> = {
  mode: 'sprint',
  laps: 3,
  widthScale: 1.7,
  softening: 0.5,
  includeContext: true,
};

export interface ConvertDeps {
  overpass(query: string): Promise<OverpassResponse>;
  tiles: TileLoader;
  log(msg: string): void;
}

export interface ConvertResult {
  track: Track;
  warnings: string[];
  stats: { lengthM: number; minEle: number; maxEle: number; points: number; bytes: number };
}

const RESAMPLE = 4; // working spacing, metres
const OUT_EVERY = 2; // keep every 2nd point => ~8 m spacing in the file

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'track'
  );
}

export function parseWaypoints(text: string): LatLon[] {
  const out: LatLon[] = [];
  for (const line of text.split(/\n|;/)) {
    // Google Maps "@lat,lon", OSM "#map=z/lat/lon", or plain "lat, lon".
    const osm = line.match(/map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
    const m = osm ?? line.match(/(-?\d{1,2}\.\d+)\s*[,\s/]\s*(-?\d{1,3}\.\d+)/);
    if (!m) continue;
    const lat = parseFloat(m[1]),
      lon = parseFloat(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.push([lat, lon]);
  }
  return out;
}

export function surfaceFor(tags: Record<string, string>): Surface {
  const s = (tags.surface ?? '').toLowerCase();
  if (/^(asphalt|paved|concrete|concrete:plates|chipseal|paving_stones|sett|metal|wood)$/.test(s)) return 'asphalt';
  if (/^(gravel|fine_gravel|compacted|pebblestone|unpaved|rock)$/.test(s)) return 'gravel';
  if (/^(dirt|ground|earth|mud|sand|grass|soil)$/.test(s)) return 'dirt';
  const hw = tags.highway ?? '';
  if (hw === 'track') return /grade[12]/.test(tags.tracktype ?? '') ? 'gravel' : 'dirt';
  return 'asphalt';
}

export function realWidth(tags: Record<string, string>): number {
  const w = parseFloat(tags.width ?? '');
  if (w > 2 && w < 40) return w;
  const hw = tags.highway ?? '';
  let lanes = parseInt(tags.lanes ?? '', 10);
  if (!(lanes > 0)) lanes = /^(track|service|path)$/.test(hw) ? 1 : tags.oneway === 'yes' ? 1 : 2;
  const lane = /^(motorway|trunk|primary)/.test(hw) ? 3.6 : /^(track|service)$/.test(hw) ? 3 : 3.2;
  return Math.max(1.4, lanes) * lane;
}

type XY = [number, number];

function resample(pts: XY[], tags: number[], step: number, closed: boolean): { pts: XY[]; tags: number[] } {
  const src = closed ? [...pts, pts[0]] : pts;
  const srcTags = closed ? [...tags, tags[0]] : tags;
  const out: XY[] = [src[0]];
  const outTags = [srcTags[0]];
  let carry = 0;
  for (let i = 1; i < src.length; i++) {
    const [ax, ay] = src[i - 1],
      [bx, by] = src[i];
    const seg = Math.hypot(bx - ax, by - ay);
    let d = step - carry;
    while (d <= seg) {
      const t = d / seg;
      out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
      outTags.push(srcTags[i]);
      d += step;
    }
    carry = seg - (d - step);
  }
  if (!closed) {
    const last = src[src.length - 1];
    const pl = out[out.length - 1];
    if (Math.hypot(last[0] - pl[0], last[1] - pl[1]) > step * 0.3) {
      out.push(last);
      outTags.push(srcTags[srcTags.length - 1]);
    }
  } else {
    const f = out[0],
      l = out[out.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < step * 0.5) {
      out.pop();
      outTags.pop();
    }
  }
  return { pts: out, tags: outTags };
}

function smoothPass(pts: XY[], closed: boolean, from = 0, to = pts.length - 1, k = 0.5) {
  const n = pts.length;
  const copy = pts.map((p) => [p[0], p[1]] as XY);
  for (let i = from; i <= to; i++) {
    if (!closed && (i <= 0 || i >= n - 1)) continue;
    const ii = ((i % n) + n) % n;
    const a = copy[(ii - 1 + n) % n],
      b = copy[(ii + 1) % n],
      c = copy[ii];
    pts[ii] = [c[0] + k * ((a[0] + b[0]) / 2 - c[0]), c[1] + k * ((a[1] + b[1]) / 2 - c[1])];
  }
}

function radiusAt(pts: XY[], i: number, closed: boolean, span = 3): number {
  const n = pts.length;
  if (!closed && (i - span < 0 || i + span >= n)) return Infinity;
  const a = pts[(i - span + n) % n],
    b = pts[i],
    c = pts[(i + span) % n];
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]),
    bc = Math.hypot(c[0] - b[0], c[1] - b[1]),
    ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return cross < 1e-9 ? Infinity : (ab * bc * ca) / (2 * cross);
}

function boxSmooth(v: number[], win: number, closed: boolean, passes = 3): number[] {
  let cur = v.slice();
  const n = v.length,
    h = Math.floor(win / 2);
  for (let p = 0; p < passes; p++) {
    const next = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      let acc = 0,
        cnt = 0;
      for (let j = -h; j <= h; j++) {
        let k = i + j;
        if (closed) k = (k + n) % n;
        else if (k < 0 || k >= n) continue;
        acc += cur[k];
        cnt++;
      }
      next[i] = acc / cnt;
    }
    cur = next;
  }
  return cur;
}

function segIntersect(a: XY, b: XY, c: XY, d: XY): boolean {
  const o = (p: XY, q: XY, r: XY) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c),
    d2 = o(a, b, d),
    d3 = o(c, d, a),
    d4 = o(c, d, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function areaKind(tags: Record<string, string>): AreaKind | null {
  const lu = tags.landuse,
    nat = tags.natural,
    lei = tags.leisure;
  if (nat === 'water' || lu === 'reservoir' || lu === 'basin') return 'water';
  if (nat === 'wood' || lu === 'forest' || nat === 'scrub') return 'woods';
  if (lu === 'farmland' || lu === 'farmyard' || lu === 'orchard' || lu === 'vineyard') return 'farmland';
  if (lu === 'meadow' || lu === 'grass' || nat === 'grassland' || nat === 'heath' || nat === 'wetland' || lei) return 'meadow';
  if (lu === 'residential') return 'residential';
  if (lu === 'industrial' || lu === 'commercial' || lu === 'retail' || lu === 'quarry' || lu === 'railway') return 'industrial';
  if (nat === 'bare_rock' || nat === 'scree') return 'rock';
  if (lu || nat) return 'other';
  return null;
}

/** The whole pipeline: waypoints -> OSM roads -> route -> spline -> elevation -> track JSON. */
export async function convert(opts: ConvertOptions, deps: ConvertDeps): Promise<ConvertResult> {
  const { log } = deps;
  const warnings: string[] = [];
  const warn = (m: string) => {
    warnings.push(m);
    log('⚠ ' + m);
  };
  const closed = opts.mode === 'circuit';
  if (opts.waypoints.length < 2) throw new Error('Need at least 2 waypoints (3+ for a circuit).');
  if (closed && opts.waypoints.length < 3) throw new Error('A circuit needs at least 3 waypoints around the loop.');

  // 1. Roads around the waypoints (one Overpass query).
  const lats = opts.waypoints.map((w) => w[0]),
    lons = opts.waypoints.map((w) => w[1]);
  const pad = 0.012;
  const s = Math.min(...lats) - pad,
    n = Math.max(...lats) + pad,
    w = Math.min(...lons) - pad * 1.3,
    e = Math.max(...lons) + pad * 1.3;
  if (n - s > 0.3 || e - w > 0.4) throw new Error('Waypoints span too large an area. Keep a track within about 20 km.');
  log('Fetching roads from OpenStreetMap…');
  const roads = await deps.overpass(roadsQuery(s, w, n, e));
  const graph = buildGraph(roads);
  log(`  ${graph.ways.length} road ways, ${graph.nodes.size} nodes`);
  if (!graph.ways.length) throw new Error('No roads found around these waypoints.');

  // 2. Route along real roads.
  const route = routeThrough(graph, opts.waypoints, closed, log);
  const proj = makeProjection(route[0].lat, route[0].lon);
  let pts: XY[] = route.map((p) => proj.toXY(p.lat, p.lon));
  const routeWays = route.map((p) => p.way);
  const wayTags = (wi: number): Record<string, string> => graph.ways[wi]?.tags ?? {};

  // Repeated edges => out-and-back.
  const edgeSeen = new Set<string>();
  let repeats = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1].node,
      b = route[i].node;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (edgeSeen.has(key)) repeats++;
    edgeSeen.add(key);
  }
  if (repeats > 3)
    warn('The route drives the same road twice (out and back). The two passes will overlap; a sprint or a different loop is better.');

  // 3. Resample + corner softening.
  let rs = resample(pts, routeWays, RESAMPLE, closed);
  pts = rs.pts;
  const passes = Math.round(2 + opts.softening * 14);
  for (let p = 0; p < passes; p++) smoothPass(pts, closed);
  const rMin = 9 + opts.softening * 14;
  let tight = 0;
  for (let iter = 0; iter < 80; iter++) {
    tight = 0;
    for (let i = 0; i < pts.length; i++) {
      if (radiusAt(pts, i, closed) < rMin) {
        tight++;
        smoothPass(pts, closed, i - 4, i + 4, 0.6);
      }
    }
    if (!tight) break;
  }
  if (tight) warn(`${tight} corners are still tighter than ${Math.round(rMin)} m radius (hairpins).`);
  rs = resample(pts, rs.tags, RESAMPLE, closed);
  pts = rs.pts;
  const tagsAt = rs.tags.map(wayTags);
  const N = pts.length;
  log(`Route: ${((N * RESAMPLE) / 1000).toFixed(2)} km, ${route.length} OSM nodes`);
  if (N * RESAMPLE < 300) throw new Error('Route is shorter than 300 m. Pick waypoints further apart.');
  if (N * RESAMPLE > 25000) throw new Error('Route is longer than 25 km. Pick a shorter stretch.');

  // 4. Widths (kart scale) + surfaces.
  const widths = boxSmooth(
    tagsAt.map((t) => Math.min(20, Math.max(9, realWidth(t) * opts.widthScale))),
    9,
    closed,
    2,
  );
  const surfaces = tagsAt.map(surfaceFor);
  const missingSurface = tagsAt.filter((t) => !t.surface).length / N;
  if (missingSurface > 0.3)
    log(`  ${Math.round(missingSurface * 100)}% of the route has no OSM surface tag; defaulted by road type.`);
  const isBridge = tagsAt.map((t) => !!t.bridge && t.bridge !== 'no');
  const isTunnel = tagsAt.map((t) => !!t.tunnel && t.tunnel !== 'no');

  // 5. Self-crossing detection (overpasses are fine; at-grade crossings get a warning).
  const crossings: { i: number; j: number; level: boolean }[] = [];
  const cell = 40;
  const grid = new Map<string, number[]>();
  const segCount = closed ? N : N - 1;
  for (let i = 0; i < segCount; i++) {
    const a = pts[i],
      b = pts[(i + 1) % N];
    const keys = new Set([`${Math.floor(a[0] / cell)},${Math.floor(a[1] / cell)}`, `${Math.floor(b[0] / cell)},${Math.floor(b[1] / cell)}`]);
    for (const k of keys) {
      const arr = grid.get(k) ?? [];
      for (const j of arr) {
        const gap = Math.min(Math.abs(i - j), closed ? N - Math.abs(i - j) : Infinity);
        if (gap < 12) continue;
        if (segIntersect(a, b, pts[j], pts[(j + 1) % N]))
          crossings.push({ i, j, level: isBridge[i] || isBridge[j] || isTunnel[i] || isTunnel[j] });
      }
      arr.push(i);
      grid.set(k, arr);
    }
  }
  const dedup = crossings.filter((c, k) => crossings.findIndex((d) => Math.abs(d.i - c.i) < 6 && Math.abs(d.j - c.j) < 6) === k);
  const atGrade = dedup.filter((c) => !c.level).length;
  if (dedup.length - atGrade) log(`  ${dedup.length - atGrade} overpass(es) where the route crosses itself on a bridge/tunnel.`);
  if (atGrade) warn(`Route crosses itself at road level ${atGrade} time(s). Karts drive through; the crossing will look busy.`);

  // 6. Elevation (AWS Terrarium), smoothed, bridges/tunnels flattened.
  log('Fetching elevation tiles…');
  const latlon = pts.map(([x, y]) => proj.toLatLon(x, y));
  const sampler = new ElevationSampler(deps.tiles);
  const tileCount = await sampler.preload(latlon);
  log(`  ${tileCount} tiles`);
  let ele: number[] = [];
  for (const [la, lo] of latlon) ele.push(await sampler.sample(la, lo));
  const flatten = (v: number[]) => {
    const out = v.slice();
    const flag = isBridge.map((b, i) => b || isTunnel[i]);
    for (let i = 0; i < N; i++) {
      if (!flag[i] || (i > 0 && flag[i - 1])) continue;
      let j = i;
      while (j + 1 < N && flag[j + 1]) j++;
      const a = Math.max(0, i - 3),
        b = Math.min(N - 1, j + 3);
      for (let k = a; k <= b; k++) out[k] = out[a] + ((out[b] - out[a]) * (k - a)) / Math.max(1, b - a);
      i = j;
    }
    return out;
  };
  ele = flatten(ele);
  ele = boxSmooth(ele, 9, closed, 3); // ~ +/-18 m window x3 => gentle
  ele = flatten(ele);
  // Cap grades at 16% so karts can always climb.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < N; i++) {
      const d = ele[i] - ele[i - 1];
      const max = 0.16 * RESAMPLE;
      if (Math.abs(d) > max) ele[i] = ele[i - 1] + Math.sign(d) * max;
    }
    for (let i = N - 2; i >= 0; i--) {
      const d = ele[i] - ele[i + 1];
      const max = 0.16 * RESAMPLE;
      if (Math.abs(d) > max) ele[i] = ele[i + 1] + Math.sign(d) * max;
    }
  }
  const minEle = Math.min(...ele),
    maxEle = Math.max(...ele);
  log(`  elevation ${Math.round(minEle)}–${Math.round(maxEle)} m`);
  const inUS = latlon[0][0] > 24 && latlon[0][0] < 50 && latlon[0][1] > -125 && latlon[0][1] < -66;

  // 7. Decimate to file spacing and build segments / structures / checkpoints.
  const keepIdx: number[] = [];
  for (let i = 0; i < N; i += OUT_EVERY) keepIdx.push(i);
  if (!closed && keepIdx[keepIdx.length - 1] !== N - 1) keepIdx.push(N - 1);
  const centerline: CenterPoint[] = keepIdx.map((i) => [round(latlon[i][0], 6), round(latlon[i][1], 6), round(ele[i], 1)]);
  const M = centerline.length;
  const segments: Segment[] = [];
  keepIdx.forEach((i, k) => {
    const t = tagsAt[i];
    const seg: Segment = { from: k, to: k, surface: surfaces[i], width: round(widths[i] * 2, 0) / 2, roadClass: t.highway ?? 'unclassified' };
    if (t.name) seg.name = t.name;
    const last = segments[segments.length - 1];
    if (last && last.surface === seg.surface && last.width === seg.width && last.roadClass === seg.roadClass && last.name === seg.name)
      last.to = k;
    else segments.push(seg);
  });
  const structures: Structure[] = [];
  keepIdx.forEach((i, k) => {
    const type = isBridge[i] ? 'bridge' : isTunnel[i] ? 'tunnel' : null;
    const last = structures[structures.length - 1];
    if (!type) return;
    if (last && last.type === type && last.to === k - 1) last.to = k;
    else structures.push({ type, from: k, to: k });
  });
  const lengthM = N * RESAMPLE;
  const cpCount = Math.max(2, Math.min(12, Math.round(lengthM / 400)));
  const checkpoints: number[] = [];
  for (let c = 1; c <= cpCount; c++) {
    const k = Math.round((c / (cpCount + 1)) * (M - 1));
    if (k > 8 && k < M - 8) checkpoints.push(k);
  }

  // 8. OSM context for decoration (second and last Overpass query).
  let context: Track['context'];
  if (opts.includeContext) {
    log('Fetching surroundings (woods, fields, water, buildings)…');
    const step = Math.max(1, Math.round(150 / (RESAMPLE * OUT_EVERY)));
    let coords = centerline.filter((_, k) => k % step === 0).map((c) => [c[0], c[1]] as [number, number]);
    if (coords.length > 150) coords = coords.filter((_, k) => k % Math.ceil(coords.length / 150) === 0);
    try {
      const res = await deps.overpass(contextQuery(coords));
      context = buildContext(res, proj, pts);
      log(`  ${context.areas.length} areas, ${context.buildings.length} buildings`);
    } catch (err) {
      warn(`Could not load surroundings (${err instanceof Error ? err.message : err}); scenery will be procedural.`);
    }
  }

  const routeName = tagsAt.find((t) => t.name)?.name;
  const track: Track = {
    format: TRACK_FORMAT,
    version: TRACK_VERSION,
    id: slugify(opts.name || routeName || 'track'),
    name: opts.name || routeName || 'Untitled road',
    mode: opts.mode,
    ...(closed ? { laps: opts.laps } : {}),
    attribution: '© OpenStreetMap contributors',
    source: {
      waypoints: opts.waypoints.map(([a, b]) => [round(a, 6), round(b, 6)]),
      generator: 'back-roads-racing converter v1',
      generatedAt: new Date().toISOString(),
      elevation: `AWS Terrain Tiles (Terrarium z${ELEVATION_ZOOM})${inUS ? '' : ', coarse ~30 m outside the US'}`,
      notes: warnings.slice(),
    },
    centerline,
    segments,
    structures,
    checkpoints,
    start: 0,
    ...(closed ? {} : { finish: M - 1 }),
    decor: { seed: hashString(JSON.stringify(opts.waypoints)) % 1000000, overrides: [] },
    ...(context ? { context } : {}),
  };
  const bytes = JSON.stringify(track).length;
  return { track, warnings, stats: { lengthM, minEle, maxEle, points: M, bytes } };
}

function buildContext(res: OverpassResponse, proj: ReturnType<typeof makeProjection>, route: XY[]): NonNullable<Track['context']> {
  const xs = route.map((p) => p[0]),
    ys = route.map((p) => p[1]);
  const m = 160;
  const minX = Math.min(...xs) - m,
    maxX = Math.max(...xs) + m,
    minY = Math.min(...ys) - m,
    maxY = Math.max(...ys) + m;
  const areas: ContextArea[] = [];
  const buildings: ContextBuilding[] = [];
  const toLL = (r: XY[]): LatLon[] =>
    r.map(([x, y]) => {
      const [la, lo] = proj.toLatLon(x, y);
      return [round(la, 6), round(lo, 6)];
    });
  for (const el of res.elements) {
    if (el.type !== 'way') continue;
    const wy = el as OsmWay;
    const tags = wy.tags ?? {};
    if (!wy.geometry || wy.geometry.length < 4) continue;
    let ring: XY[] = wy.geometry.map((g) => proj.toXY(g.lat, g.lon));
    const f = ring[0],
      l = ring[ring.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) > 1) continue; // not closed
    ring.pop();
    if (tags.building) {
      if (buildings.length >= 400) continue;
      ring = simplify(ring, 0.6);
      if (ring.length < 3) continue;
      const lv = parseFloat(tags['building:levels'] ?? '');
      const h = parseFloat(tags.height ?? '') || (lv > 0 ? lv * 3 + 1.5 : tags.building === 'garage' || tags.building === 'shed' ? 3 : 6);
      buildings.push({ ring: toLL(ring), height: round(Math.min(40, h), 1), ...(tags.building !== 'yes' ? { kind: tags.building } : {}) });
      continue;
    }
    const kind = areaKind(tags);
    if (!kind) continue;
    ring = clipRingToRect(ring, minX, minY, maxX, maxY);
    ring = simplify(ring, 4);
    if (ring.length < 3) continue;
    areas.push({ kind, ring: toLL(ring) });
  }
  return { areas, buildings };
}
