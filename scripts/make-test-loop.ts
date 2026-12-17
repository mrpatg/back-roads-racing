/**
 * Generates tracks/test-hollow-loop.json: a synthetic circuit (not a real road)
 * that exercises every schema feature: circuit laps, gravel + dirt segments,
 * a bridge, OSM-style context areas/buildings and decor overrides.
 *   npx tsx scripts/make-test-loop.ts
 */
import { writeFileSync } from 'node:fs';
import { makeProjection, round } from '../src/track/geo.ts';
import { validateTrack, type Track } from '../src/track/schema.ts';
import { formatTrack } from './convert-track-format.ts';

const proj = makeProjection(37.905, -81.17);
const N = 260;
const pts: [number, number, number][] = [];
for (let i = 0; i < N; i++) {
  const a = (i / N) * Math.PI * 2;
  const r = 330 + 90 * Math.sin(3 * a) + 45 * Math.cos(5 * a + 1);
  const x = Math.cos(a) * r * 1.3,
    y = Math.sin(a) * r;
  const ele = 640 + 22 * Math.sin(2 * a + 0.5) + 9 * Math.sin(7 * a);
  const [lat, lon] = proj.toLatLon(x, y);
  pts.push([round(lat, 6), round(lon, 6), round(ele, 1)]);
}
const ll = (x: number, y: number) => proj.toLatLon(x, y).map((v) => round(v, 6)) as [number, number];
const box = (cx: number, cy: number, w: number, h: number) => [ll(cx - w, cy - h), ll(cx + w, cy - h), ll(cx + w, cy + h), ll(cx - w, cy + h)];
const t: Track = {
  format: 'back-roads-track',
  version: 1,
  id: 'test-hollow-loop',
  name: 'Test Hollow Loop',
  description: 'Synthetic test circuit (not a real road) that exercises every track feature.',
  mode: 'circuit',
  laps: 3,
  attribution: '© OpenStreetMap contributors',
  source: { generator: 'scripts/make-test-loop.ts', notes: ['Synthetic geometry for testing.'] },
  centerline: pts,
  segments: [
    { from: 0, to: 79, surface: 'asphalt', width: 12, roadClass: 'secondary', name: 'Hollow Road' },
    { from: 80, to: 139, surface: 'gravel', width: 10.5, roadClass: 'unclassified' },
    { from: 140, to: 179, surface: 'dirt', width: 9.5, roadClass: 'track' },
    { from: 180, to: 259, surface: 'asphalt', width: 11, roadClass: 'residential', name: 'Mill Street' },
  ],
  structures: [{ type: 'bridge', from: 30, to: 38 }],
  checkpoints: [65, 130, 195],
  start: 0,
  decor: {
    seed: 4242,
    overrides: [
      { type: 'clear', from: 0, to: 6, side: 'both' },
      { type: 'barrier', from: 100, to: 120, side: 'right', style: 'guardrail' },
      { type: 'density', from: 140, to: 179, side: 'both', trees: 1.8 },
    ],
  },
  context: {
    areas: [
      { kind: 'farmland', ring: box(600, 0, 200, 250) },
      { kind: 'water', ring: box(-80, 0, 120, 80) },
      { kind: 'woods', ring: box(-500, -150, 260, 300) },
      { kind: 'residential', ring: box(-250, 320, 300, 160) },
    ],
    buildings: [
      { ring: box(-200, 380, 7, 5), height: 6 },
      { ring: box(-140, 390, 6, 6), height: 7 },
      { ring: box(-60, 400, 9, 5), height: 5 },
    ],
  },
};
const v = validateTrack(t);
if (!v.ok) throw new Error(v.errors.join('\n'));
writeFileSync('tracks/test-hollow-loop.json', formatTrack(t) + '\n');
console.log('wrote tracks/test-hollow-loop.json');
