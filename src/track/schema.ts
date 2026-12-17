/**
 * Back Roads Racing track file format, version 1.
 *
 * A track is one self-contained, human-readable JSON file. Everything needed to
 * race it (geometry, elevation, surfaces, decoration context) lives in the file,
 * so racing never touches OpenStreetMap / Overpass. See docs/track-format.md.
 */

export const TRACK_FORMAT = 'back-roads-track';
export const TRACK_VERSION = 1;

export type Surface = 'asphalt' | 'gravel' | 'dirt';
export type TrackMode = 'circuit' | 'sprint';
export type LatLon = [lat: number, lon: number];
/** [lat, lon, elevation in metres above sea level] */
export type CenterPoint = [lat: number, lon: number, ele: number];

export const SURFACES: readonly Surface[] = ['asphalt', 'gravel', 'dirt'];
export const BARRIER_STYLES = ['guardrail', 'fence', 'curb', 'none'] as const;
export type BarrierStyle = (typeof BARRIER_STYLES)[number];
export const DECOR_KINDS = [
  'tree',
  'pine',
  'bush',
  'rock',
  'house',
  'barn',
  'mailbox',
  'sign',
  'hay',
  'post',
] as const;
export type DecorKind = (typeof DECOR_KINDS)[number];
export const AREA_KINDS = [
  'woods',
  'farmland',
  'meadow',
  'water',
  'residential',
  'industrial',
  'rock',
  'other',
] as const;
export type AreaKind = (typeof AREA_KINDS)[number];
export type Side = 'left' | 'right' | 'both';

/** A run of centerline points [from, to] (inclusive indices) sharing road properties. */
export interface Segment {
  from: number;
  to: number;
  surface: Surface;
  /** Drivable road width in metres, already widened to kart scale. */
  width: number;
  /** OSM highway=* value, drives guardrails / curbs / mailboxes. */
  roadClass?: string;
  name?: string;
}

export interface Structure {
  type: 'bridge' | 'tunnel';
  from: number;
  to: number;
}

export type DecorOverride =
  /** Remove generated decoration beside centerline indices [from, to]. */
  | { type: 'clear'; from: number; to: number; side?: Side }
  /** Place one item at an exact spot. rotation in degrees, scale multiplier. */
  | { type: 'place'; kind: DecorKind; at: LatLon; rotation?: number; scale?: number }
  /** Force the barrier style beside centerline indices [from, to]. */
  | { type: 'barrier'; from: number; to: number; side?: Side; style: BarrierStyle }
  /** Multiply generated tree density beside [from, to] (0 = none, 2 = double). */
  | { type: 'density'; from: number; to: number; side?: Side; trees: number };

export interface Decor {
  /** Seed for procedural layer 3 so every player sees identical scenery. */
  seed: number;
  overrides: DecorOverride[];
}

export interface ContextArea {
  kind: AreaKind;
  /** Closed ring of [lat, lon]; first point is not repeated at the end. */
  ring: LatLon[];
}

export interface ContextBuilding {
  ring: LatLon[];
  /** Height in metres (from OSM height / building:levels, default 6). */
  height?: number;
  kind?: string;
}

/** OSM surroundings captured when the track was created (layer 2 decoration). */
export interface TrackContext {
  areas: ContextArea[];
  buildings: ContextBuilding[];
}

export interface TrackSource {
  /** The points the creator picked; the route follows real roads between them. */
  waypoints?: LatLon[];
  generator?: string;
  generatedAt?: string;
  elevation?: string;
  notes?: string[];
}

export interface Track {
  format: typeof TRACK_FORMAT;
  version: number;
  /** URL-safe slug, unique within /tracks. */
  id: string;
  name: string;
  description?: string;
  mode: TrackMode;
  /** Circuit only. Default 3. */
  laps?: number;
  attribution: string;
  source?: TrackSource;
  /**
   * Smoothed road centerline. Points are roughly evenly spaced (about 8 m).
   * For a circuit the last point connects back to the first (do not repeat it).
   */
  centerline: CenterPoint[];
  segments: Segment[];
  structures: Structure[];
  /** Centerline indices of checkpoint gates, in driving order. */
  checkpoints: number[];
  /** Centerline index of the start line (circuit: also the finish line). */
  start: number;
  /** Sprint only: centerline index of the finish line. Default: last point. */
  finish?: number;
  decor: Decor;
  context?: TrackContext;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => Number.isInteger(v);
const isLatLon = (v: unknown): v is LatLon =>
  Array.isArray(v) &&
  v.length >= 2 &&
  isNum(v[0]) &&
  isNum(v[1]) &&
  Math.abs(v[0]) <= 90 &&
  Math.abs(v[1]) <= 180;

/** Validate a parsed JSON value against the v1 schema. */
export function validateTrack(raw: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (m: string) => errors.push(m);
  if (typeof raw !== 'object' || raw === null) return { ok: false, errors: ['not an object'], warnings };
  const t = raw as Record<string, unknown>;

  if (t.format !== TRACK_FORMAT) err(`format must be "${TRACK_FORMAT}"`);
  if (!isInt(t.version) || (t.version as number) < 1) err('version must be a positive integer');
  else if ((t.version as number) > TRACK_VERSION)
    err(`track version ${t.version} is newer than this game supports (${TRACK_VERSION})`);
  if (typeof t.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(t.id)) err('id must be a lowercase slug');
  if (typeof t.name !== 'string' || !t.name.trim()) err('name is required');
  if (t.mode !== 'circuit' && t.mode !== 'sprint') err('mode must be "circuit" or "sprint"');
  if (t.laps !== undefined && (!isInt(t.laps) || (t.laps as number) < 1 || (t.laps as number) > 20))
    err('laps must be an integer 1-20');
  if (typeof t.attribution !== 'string' || !t.attribution.includes('OpenStreetMap'))
    warnings.push('attribution should credit "© OpenStreetMap contributors"');

  const cl = t.centerline;
  let n = 0;
  if (!Array.isArray(cl) || cl.length < 4) err('centerline needs at least 4 points');
  else {
    n = cl.length;
    cl.forEach((p, i) => {
      if (!isLatLon(p) || !isNum((p as number[])[2])) err(`centerline[${i}] must be [lat, lon, ele]`);
    });
  }
  const idx = (v: unknown, where: string) => {
    if (!isInt(v) || (v as number) < 0 || (n && (v as number) >= n)) err(`${where} must be a centerline index 0..${n - 1}`);
  };
  const range = (o: Record<string, unknown>, where: string) => {
    idx(o.from, `${where}.from`);
    idx(o.to, `${where}.to`);
    if (isInt(o.from) && isInt(o.to) && (o.from as number) > (o.to as number)) err(`${where}: from > to`);
  };

  if (!Array.isArray(t.segments) || t.segments.length === 0) err('segments must be a non-empty array');
  else {
    const covered = new Array<boolean>(n).fill(false);
    t.segments.forEach((s: Record<string, unknown>, i: number) => {
      range(s, `segments[${i}]`);
      if (!SURFACES.includes(s.surface as Surface)) err(`segments[${i}].surface must be one of ${SURFACES.join('/')}`);
      if (!isNum(s.width) || (s.width as number) < 4 || (s.width as number) > 40)
        err(`segments[${i}].width must be 4-40 m`);
      if (isInt(s.from) && isInt(s.to)) for (let k = s.from as number; k <= (s.to as number) && k < n; k++) covered[k] = true;
    });
    const gap = covered.indexOf(false);
    if (n && gap >= 0) warnings.push(`centerline point ${gap} has no segment; defaults will be used`);
  }

  if (!Array.isArray(t.structures)) err('structures must be an array (may be empty)');
  else
    t.structures.forEach((s: Record<string, unknown>, i: number) => {
      if (s.type !== 'bridge' && s.type !== 'tunnel') err(`structures[${i}].type must be bridge or tunnel`);
      range(s, `structures[${i}]`);
    });

  if (!Array.isArray(t.checkpoints)) err('checkpoints must be an array');
  else t.checkpoints.forEach((c, i) => idx(c, `checkpoints[${i}]`));
  idx(t.start, 'start');
  if (t.finish !== undefined) idx(t.finish, 'finish');
  if (t.mode === 'sprint' && isInt(t.start) && isInt(t.finish) && (t.finish as number) <= (t.start as number))
    err('sprint finish must come after start');

  const d = t.decor as Record<string, unknown> | undefined;
  if (!d || typeof d !== 'object') err('decor is required ({ seed, overrides })');
  else {
    if (!isInt(d.seed)) err('decor.seed must be an integer');
    if (!Array.isArray(d.overrides)) err('decor.overrides must be an array');
    else
      d.overrides.forEach((o: Record<string, unknown>, i: number) => {
        const w = `decor.overrides[${i}]`;
        switch (o.type) {
          case 'clear':
          case 'density':
          case 'barrier':
            range(o, w);
            if (o.type === 'barrier' && !BARRIER_STYLES.includes(o.style as BarrierStyle))
              err(`${w}.style must be one of ${BARRIER_STYLES.join('/')}`);
            if (o.type === 'density' && !isNum(o.trees)) err(`${w}.trees must be a number`);
            break;
          case 'place':
            if (!DECOR_KINDS.includes(o.kind as DecorKind)) err(`${w}.kind must be one of ${DECOR_KINDS.join('/')}`);
            if (!isLatLon(o.at)) err(`${w}.at must be [lat, lon]`);
            break;
          default:
            err(`${w}.type must be clear/place/barrier/density`);
        }
      });
  }

  if (t.context !== undefined) {
    const c = t.context as Record<string, unknown>;
    if (!Array.isArray(c.areas) || !Array.isArray(c.buildings)) err('context needs areas[] and buildings[]');
    else {
      c.areas.forEach((a: Record<string, unknown>, i: number) => {
        if (!AREA_KINDS.includes(a.kind as AreaKind)) err(`context.areas[${i}].kind invalid`);
        if (!Array.isArray(a.ring) || a.ring.length < 3 || !a.ring.every(isLatLon))
          err(`context.areas[${i}].ring must be 3+ [lat, lon] points`);
      });
      c.buildings.forEach((b: Record<string, unknown>, i: number) => {
        if (!Array.isArray(b.ring) || b.ring.length < 3 || !b.ring.every(isLatLon))
          err(`context.buildings[${i}].ring must be 3+ [lat, lon] points`);
      });
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** Parse + validate + upgrade older versions. Throws with a readable message. */
export function parseTrack(raw: unknown): Track {
  const res = validateTrack(raw);
  if (!res.ok) throw new Error('Invalid track file:\n- ' + res.errors.join('\n- '));
  // Future: migrate older versions here, e.g. if (t.version === 1) t = migrate1to2(t).
  return raw as Track;
}

/** Short stable hash of the parts of a track that affect lap times. */
export function trackFingerprint(t: Track): string {
  const s = JSON.stringify([t.mode, t.laps ?? 3, t.centerline, t.segments, t.checkpoints, t.start, t.finish]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
