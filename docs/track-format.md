# Track file format (v1)

Every track is one human-readable JSON file in [`/tracks`](../tracks), named `<id>.json`.
A track is **self-contained**: racing never touches OpenStreetMap, Overpass or the
elevation servers. Those are only used once, by the converter, when the track is created.

The source of truth for the format is [`src/track/schema.ts`](../src/track/schema.ts)
(types + `validateTrack`). `npm test` validates every file in `/tracks`.

## Top level

| Field | Type | Notes |
| --- | --- | --- |
| `format` | `"back-roads-track"` | Always this string. |
| `version` | integer | Schema version. Currently `1`. The game refuses newer versions and will migrate older ones in `parseTrack`. |
| `id` | slug | Lowercase `a-z0-9-`, must match the file name. Best times are stored per id + a fingerprint of the geometry. |
| `name` | string | Shown in the menu. |
| `description` | string? | Optional. |
| `mode` | `"circuit"` \| `"sprint"` | Circuit: the last centerline point joins the first; lap timing. Sprint: A → B. |
| `laps` | integer? | Circuit only, 1–20, default 3. |
| `attribution` | string | Must credit `© OpenStreetMap contributors` for OSM-derived tracks. |
| `source` | object? | Provenance: `waypoints` (the `[lat, lon]` points the creator picked), `generator`, `generatedAt`, `elevation`, `notes[]` (converter warnings). Informational only. |
| `centerline` | `[lat, lon, ele][]` | The smoothed, kart-scale road centerline. About 8 m apart. Elevation in metres. For a circuit do **not** repeat the first point at the end. |
| `segments` | Segment[] | Road properties by centerline index range. |
| `structures` | Structure[] | Bridges and tunnels. May be empty. |
| `checkpoints` | integer[] | Centerline indices of checkpoint gates, in driving order. You must pass all of them to complete a lap / finish. |
| `start` | integer | Centerline index of the start line (circuit: also the finish line). |
| `finish` | integer? | Sprint only. Defaults to the last point. |
| `decor` | `{ seed, overrides[] }` | Scenery. See below. |
| `context` | `{ areas[], buildings[] }`? | OSM surroundings captured at creation time (layer 2 decoration). Optional. |

Centerline indices are used everywhere a range is needed (`from`/`to` are **inclusive**).
When you hand-edit, keep ranges inside `0 … centerline.length - 1`.

## Segment

```json
{ "from": 0, "to": 211, "surface": "asphalt", "width": 11, "roadClass": "tertiary", "name": "Maple Fork Road" }
```

- `surface`: `asphalt` | `gravel` | `dirt`. Gravel and dirt have less grip and a lower top speed.
- `width`: drivable road width in metres **after** widening to kart scale (4–40; the converter produces 9–20).
  A grass shoulder (2.5 m, slow) runs outside it on both sides, then the barrier.
- `roadClass`: the OSM `highway=*` value. Drives roadside style: major roads get guardrails, residential
  streets get curbs, rural roads get wooden fences with guardrails on the outside of tight corners,
  tracks/service roads get fences. Also decides where mailboxes appear.

## Structure

```json
{ "type": "bridge", "from": 120, "to": 131 }
```

Elevation along a structure is already flattened by the converter (terrain data is ground level, so a
bridge would otherwise dip into the valley). Bridges get guardrails, a deck edge and pillars; tunnels
get a tube. Because the game tracks karts along the course (not by nearest road), routes that cross
over themselves on a bridge work.

## Decoration

Scenery is built in three layers, highest priority first:

1. **Manual overrides** in `decor.overrides` (always win).
2. **OSM context** from `context`: `woods` → dense trees, `farmland` → open striped fields + hay bales,
   `meadow` → sparse bushes, `water` → water surface, `residential` → lawns and trees,
   `buildings` → extruded blocks (procedural farmhouses are then turned off) with mailboxes by the road.
3. **Seeded procedural rules** fill the rest from `decor.seed`: mixed Appalachian woods getting thicker
   away from the road, rocks on steep slopes, chevron signs on the outside of tight corners, occasional
   farmhouses with mailboxes. Same seed ⇒ every player sees identical scenery.

Override types:

```jsonc
{ "type": "clear",   "from": 0,   "to": 12,  "side": "both" }             // no generated decor here
{ "type": "density", "from": 40,  "to": 90,  "side": "left", "trees": 2 }  // tree density multiplier (0 = none)
{ "type": "barrier", "from": 300, "to": 340, "side": "right", "style": "guardrail" } // guardrail | fence | curb | none
{ "type": "place",   "kind": "barn", "at": [37.8731, -81.2412], "rotation": 90, "scale": 1.2 }
```

`side` is `left`, `right` or `both` (default) relative to the driving direction.
`place` kinds: `tree pine bush rock house barn mailbox sign hay post`.
`barrier` style `none` is still a wall for physics; it only hides the visual barrier.

## Context

```jsonc
"context": {
  "areas": [ { "kind": "woods", "ring": [[37.87, -81.26], [37.871, -81.259], ...] } ],
  "buildings": [ { "ring": [[...], ...], "height": 6, "kind": "house" } ]
}
```

Area kinds: `woods farmland meadow water residential industrial rock other`. Rings are clipped to
about 160 m around the route and simplified, so files stay small.

## Terrain

The file stores no terrain grid. The ground beside the road is synthesized from the road elevation plus
seeded slopes (see `TrackPath.terrainY`), so it is deterministic per track.

## Versioning

- Additive, optional fields can be added without bumping `version`.
- Anything that changes the meaning of existing fields bumps `version`, and `parseTrack` gets a
  `migrateN to N+1` step so old files keep working.
