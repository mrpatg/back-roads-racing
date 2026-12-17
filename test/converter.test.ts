import { describe, expect, it } from 'vitest';
import { parseWaypoints, realWidth, slugify, surfaceFor } from '../src/converter/convert.ts';
import { buildGraph, routeThrough } from '../src/converter/route.ts';
import type { OverpassResponse } from '../src/converter/overpass.ts';

describe('parseWaypoints', () => {
  it('reads plain pairs, Google and OSM links', () => {
    const w = parseWaypoints(
      '37.8717, -81.2632\nhttps://www.google.com/maps/@37.8762,-81.1857,15z\nhttps://www.openstreetmap.org/#map=17/37.87/-81.20\nnonsense',
    );
    expect(w).toEqual([
      [37.8717, -81.2632],
      [37.8762, -81.1857],
      [37.87, -81.2],
    ]);
  });
});

describe('tag defaults', () => {
  it('maps surfaces and widths', () => {
    expect(surfaceFor({ highway: 'tertiary' })).toBe('asphalt');
    expect(surfaceFor({ highway: 'track', tracktype: 'grade2' })).toBe('gravel');
    expect(surfaceFor({ highway: 'track' })).toBe('dirt');
    expect(surfaceFor({ surface: 'compacted' })).toBe('gravel');
    expect(realWidth({ highway: 'tertiary', lanes: '2' })).toBeCloseTo(6.4);
    expect(realWidth({ highway: 'service' })).toBeCloseTo(4.2);
    expect(slugify('Maple Fork Road!')).toBe('maple-fork-road');
  });
});

describe('routing', () => {
  // A plus-shaped network: W-C-E main road and a N spur.
  const g = (id: number, lat: number, lon: number) => ({ id, lat, lon });
  const n = [g(1, 0, -0.01), g(2, 0, 0), g(3, 0, 0.01), g(4, 0.01, 0)];
  const way = (id: number, ids: number[], hw = 'tertiary') => ({
    type: 'way' as const,
    id,
    nodes: ids,
    geometry: ids.map((i) => ({ lat: n[i - 1].lat, lon: n[i - 1].lon })),
    tags: { highway: hw },
  });
  const res: OverpassResponse = { elements: [way(10, [1, 2, 3]), way(11, [2, 4], 'service')] };
  it('routes between waypoints along the roads', () => {
    const r = routeThrough(buildGraph(res), [[0, -0.01], [0, 0.01]], false, () => {});
    expect(r.map((p) => p.node)).toEqual([1, 2, 3]);
  });
  it('drops a spur caused by a waypoint dropped beside the road', () => {
    const r = routeThrough(buildGraph(res), [[0, -0.01], [0.0099, 0], [0, 0.01]], false, () => {});
    expect(r.map((p) => p.node)).toEqual([1, 2, 3]);
  });
});
