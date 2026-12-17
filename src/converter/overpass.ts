/** Overpass API access. Public instances are shared by every user of this app
 * (roughly <100 queries / 10 MB per day for regular app use), so the game only
 * queries while CREATING a track (2 queries), never while racing. */

export interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  geometry: { lat: number; lon: number }[];
  tags?: Record<string, string>;
}

export interface OverpassResponse {
  elements: (OsmWay | { type: string; id: number })[];
}

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

export const DRIVABLE =
  '^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|road|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$';

export function roadsQuery(s: number, w: number, n: number, e: number): string {
  return `[out:json][timeout:30];
way["highway"~"${DRIVABLE}"](${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)});
out body geom qt;`;
}

/** Surroundings within ~120 m of the route polyline (lat,lon,lat,lon,...). */
export function contextQuery(coords: [number, number][], radius = 120): string {
  const poly = coords.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join(',');
  return `[out:json][timeout:30];
(
  way(around:${radius},${poly})["landuse"];
  way(around:${radius},${poly})["natural"~"^(wood|water|scrub|grassland|heath|wetland|bare_rock|scree)$"];
  way(around:${radius},${poly})["leisure"~"^(park|golf_course|pitch)$"];
  way(around:${Math.round(radius * 0.6)},${poly})["building"];
);
out body geom qt;`;
}

/** Browser fetch with endpoint fallback. */
export async function fetchOverpass(query: string, log: (m: string) => void): Promise<OverpassResponse> {
  let lastErr: unknown;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      log(`Querying ${new URL(url).host}…`);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as OverpassResponse;
      if (!Array.isArray(json.elements)) throw new Error('unexpected response');
      return json;
    } catch (e) {
      lastErr = e;
      log(`  failed (${e instanceof Error ? e.message : e}), trying next server`);
    }
  }
  throw new Error(`All Overpass servers failed: ${lastErr instanceof Error ? lastErr.message : lastErr}`);
}
