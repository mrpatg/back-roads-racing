/**
 * Node version of the in-browser converter, for building tracks from a saved
 * Overpass response (useful when the build machine can't reach Overpass).
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/convert-track.ts \
 *     --osm scripts/fixtures/maple-fork-road.osm.json \
 *     --name "Maple Fork Road" --mode sprint \
 *     --waypoints "37.8717,-81.26325; 37.87621,-81.18573" \
 *     --out tracks/maple-fork-road.json [--context ctx.json]
 *
 * Elevation tiles are fetched live from AWS Terrain Tiles.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { convert, DEFAULT_OPTIONS, parseWaypoints } from '../src/converter/convert.ts';
import { tileUrl } from '../src/converter/elevation.ts';
import type { OverpassResponse } from '../src/converter/overpass.ts';
import { validateTrack } from '../src/track/schema.ts';
import { formatTrack } from './convert-track-format.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const need = (k: string) => {
  const v = args.get(k);
  if (!v) throw new Error(`missing --${k}`);
  return v;
};

const roads = JSON.parse(readFileSync(need('osm'), 'utf8')) as OverpassResponse;
const ctxFile = args.get('context');
let calls = 0;

const res = await convert(
  {
    ...DEFAULT_OPTIONS,
    name: need('name'),
    mode: (args.get('mode') as 'sprint' | 'circuit') ?? 'sprint',
    laps: Number(args.get('laps') ?? 3),
    waypoints: parseWaypoints(need('waypoints')),
    includeContext: !!ctxFile,
  },
  {
    async overpass() {
      calls++;
      if (calls === 1) return roads;
      return JSON.parse(readFileSync(ctxFile!, 'utf8')) as OverpassResponse;
    },
    async tiles(z, x, y) {
      const r = await fetch(tileUrl(z, x, y));
      if (!r.ok) throw new Error(`tile ${z}/${x}/${y}: HTTP ${r.status}`);
      const png = PNG.sync.read(Buffer.from(await r.arrayBuffer()));
      return { width: png.width, height: png.height, data: png.data };
    },
    log: (m) => console.log(m),
  },
);
const v = validateTrack(res.track);
if (!v.ok) throw new Error(v.errors.join('\n'));
if (res.track.source) res.track.source.generator += ' (node script)';
writeFileSync(need('out'), formatTrack(res.track) + '\n');
console.log(`wrote ${need('out')}: ${res.stats.points} points, ${(res.stats.lengthM / 1000).toFixed(2)} km, ${res.stats.bytes} bytes`);

