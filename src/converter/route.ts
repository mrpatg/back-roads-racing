import { haversine } from '../track/geo.ts';
import type { LatLon } from '../track/schema.ts';
import type { OsmWay, OverpassResponse } from './overpass.ts';

interface Edge {
  to: number;
  way: number; // index into ways
  len: number;
}

export interface RoadGraph {
  ways: OsmWay[];
  nodes: Map<number, { lat: number; lon: number; edges: Edge[] }>;
}

/** Point along the route, carrying the OSM way it came from. */
export interface RoutePoint {
  lat: number;
  lon: number;
  way: number;
  node: number;
}

const COST: Record<string, number> = {
  service: 2.5,
  track: 1.8,
  living_street: 1.5,
  residential: 1.1,
};

export function buildGraph(res: OverpassResponse): RoadGraph {
  const ways = res.elements.filter(
    (e): e is OsmWay => e.type === 'way' && Array.isArray((e as OsmWay).nodes) && Array.isArray((e as OsmWay).geometry),
  );
  const nodes: RoadGraph['nodes'] = new Map();
  ways.forEach((w, wi) => {
    for (let i = 0; i < w.nodes.length; i++) {
      const id = w.nodes[i];
      const g = w.geometry[i];
      if (!g) continue;
      if (!nodes.has(id)) nodes.set(id, { lat: g.lat, lon: g.lon, edges: [] });
      if (i > 0 && w.geometry[i - 1]) {
        const prev = w.nodes[i - 1];
        const len = haversine([w.geometry[i - 1].lat, w.geometry[i - 1].lon], [g.lat, g.lon]);
        nodes.get(prev)!.edges.push({ to: id, way: wi, len });
        nodes.get(id)!.edges.push({ to: prev, way: wi, len });
      }
    }
  });
  return { ways, nodes };
}

export function nearestNode(g: RoadGraph, p: LatLon): { id: number; dist: number } {
  let best = -1,
    bd = Infinity;
  for (const [id, n] of g.nodes) {
    if (!n.edges.length) continue;
    const d = haversine(p, [n.lat, n.lon]);
    if (d < bd) {
      bd = d;
      best = id;
    }
  }
  return { id: best, dist: bd };
}

/** Dijkstra with a small binary heap. Returns node ids + the way used to reach each. */
export function shortestPath(g: RoadGraph, from: number, to: number): { node: number; way: number }[] | null {
  const dist = new Map<number, number>([[from, 0]]);
  const prev = new Map<number, { node: number; way: number }>();
  const heap: [number, number][] = [[0, from]];
  const push = (item: [number, number]) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1,
          r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, u] = pop();
    if (u === to) break;
    if (d > (dist.get(u) ?? Infinity)) continue;
    for (const e of g.nodes.get(u)!.edges) {
      const cls = g.ways[e.way].tags?.highway ?? '';
      const nd = d + e.len * (COST[cls] ?? 1);
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        prev.set(e.to, { node: u, way: e.way });
        push([nd, e.to]);
      }
    }
  }
  if (!dist.has(to)) return null;
  const out: { node: number; way: number }[] = [];
  let cur = to;
  while (cur !== from) {
    const p = prev.get(cur)!;
    out.push({ node: cur, way: p.way });
    cur = p.node;
  }
  out.push({ node: from, way: out.length ? out[out.length - 1].way : -1 });
  return out.reverse();
}

/**
 * Route along real roads through every waypoint (and back to the first for a
 * circuit). Removes little spurs caused by a waypoint dropped beside the road.
 */
export function routeThrough(g: RoadGraph, waypoints: LatLon[], closed: boolean, log: (m: string) => void): RoutePoint[] {
  const snapped = waypoints.map((w, i) => {
    const n = nearestNode(g, w);
    if (n.id < 0) throw new Error('No roads found near the waypoints.');
    if (n.dist > 80) log(`⚠ waypoint ${i + 1} is ${Math.round(n.dist)} m from the nearest road`);
    return n.id;
  });
  const legs = snapped.map((id, i) => [id, snapped[i + 1]] as const).slice(0, -1);
  if (closed) legs.push([snapped[snapped.length - 1], snapped[0]]);
  let seq: { node: number; way: number }[] = [];
  legs.forEach(([a, b], i) => {
    if (a === b) return;
    const p = shortestPath(g, a, b);
    if (!p) throw new Error(`No road connection between waypoint ${i + 1} and ${((i + 1) % snapped.length) + 1}.`);
    seq = seq.length ? seq.concat(p.slice(1)) : p;
  });
  if (seq.length < 2) throw new Error('Route is too short. Add waypoints further apart.');
  if (seq.length > 2) seq[0].way = seq[1].way;
  // Remove spurs: a -> b -> a  becomes a.
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < seq.length - 1; i++) {
      if (seq[i - 1].node === seq[i + 1].node) {
        seq.splice(i, 2);
        changed = true;
        break;
      }
    }
  }
  if (closed && seq.length > 1 && seq[0].node === seq[seq.length - 1].node) seq.pop();
  return seq.map((s) => {
    const n = g.nodes.get(s.node)!;
    return { lat: n.lat, lon: n.lon, way: s.way, node: s.node };
  });
}
