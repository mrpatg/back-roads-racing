# Back Roads Racing: context for Claude

Mobile-first arcade kart racer on **real roads**. A player picks a stretch of road on a map
(OpenStreetMap data), the game turns it into a 3D track, and they share a link so friends race the
same course on their phones and compare times. Feel: arcade kart racer, chase camera behind the kart.

Owner: Patrick (`mrpatg`). He judges the feel on his phone; work in small playable steps, push often,
and send him the GitHub Pages link after each meaningful step.

Live build: https://mrpatg.github.io/back-roads-racing/ (every push to `main` deploys via
`.github/workflows/deploy.yml`).

## Decisions already made (do not relitigate)

- **Web first**: plays in the phone browser from a link. Later: Capacitor wrapper for Android, then iOS;
  Tauri for desktop. Keep `vite.config.ts` `base: './'` so wrappers work.
- **Stack**: Three.js + TypeScript + Vite. ESLint (typescript-eslint). Vitest for tests.
- **Map data**: OpenStreetMap via the public **Overpass API**. **Never Google Maps** (terms forbid this
  use). Show "© OpenStreetMap contributors" in-game (HUD + menu + converter).
- **Overpass limits are shared across ALL users of the app** (roughly <100 queries / 10 MB per day for
  regular app use). Fetch road data **only when a track is created** (the converter does 2 queries:
  roads, then surroundings), never when racing. Saved tracks are self-contained. Converter caches
  answers in sessionStorage.
- **Elevation**: AWS Terrain Tiles (Terrarium PNGs, free, no key), z14. Smoothed; bridges/tunnels
  flattened using OSM `bridge`/`tunnel` tags (terrain is ground level, bridges would dip otherwise).
  Coarse (~30 m) outside the US.
- **Map picker (later milestone)**: MapLibre + OpenFreeMap tiles (free, no key).
- **Backend (later)**: Cloudflare (D1/KV) for saved tracks, short share links, per-track leaderboards.
- **Art**: stylized low-poly, generated in code (no asset files). Must run smoothly on mid-range phones:
  no shadow maps, instanced props, vertex colors, fog, adaptive pixel ratio.
- **Later layers, not now**: day/night, weather, ghost replays, AI opponents, items, in-game track editor.

## Track files

- JSON in `/tracks/<id>.json`, human-readable, hand-editable, versioned. Spec: `docs/track-format.md`,
  types + validator: `src/track/schema.ts`. Holds name, mode (circuit/sprint), centerline
  `[lat, lon, ele]`, segments (surface asphalt/gravel/dirt, width, roadClass), bridges/tunnels,
  checkpoints, start/finish, `decor { seed, overrides }`, optional OSM `context`.
- Every JSON in `/tracks` is bundled into the game automatically (`import.meta.glob`).
- Decoration priority: 1) manual overrides in the file, 2) OSM context (landuse/natural/buildings,
  road class → guardrails/curbs/fences/mailboxes), 3) seeded procedural rules (`decor.seed`) so every
  player sees identical scenery.

## Known real-road limitations we design around

- Real roads are widened to kart scale (`widthScale`, default 1.7×, min 9 m) and corners softened
  (Laplacian smoothing + minimum radius pass).
- Lap times need a closed loop: converter offers **circuit** (routes back to the first waypoint) and
  **A→B sprint**.
- Self-crossing routes and overpasses are detected; the kart is tracked along the course with a local
  search window, so bridges over the same route work.
- Missing OSM `surface`/`lanes` tags get defaults by `highway` class (`surfaceFor`, `realWidth`).

## Layout

```
src/track/      schema, geo helpers, TrackPath (spline, samples, locate), builder (meshes), decor, models
src/game/       kart physics, input (keyboard + touch), race timing, game loop/HUD/camera
src/converter/  overpass, elevation (Terrarium), route (graph + Dijkstra), convert pipeline, ui page
src/ui/         local track storage
scripts/        convert-track.ts (Node converter using a saved Overpass JSON), make-test-loop.ts
scripts/fixtures/  saved Overpass answers
tracks/         bundled tracks
docs/           track-format.md
babylon/        Babylon.js build of the same game (engine comparison), served at /babylon/. Shares
                src/track (schema, path, decor), src/game (kart, input, race) and style.css; only
                rendering (builder, models, textures, game loop) is Babylon-specific.
godot/          Godot 4.8 port of the same game (engine comparison), served at /godot/. GDScript in
                godot/scripts mirrors src/ (path, builder, decor, kart, race, game); reads /tracks
                via godot/sync_tracks.sh. CI exports it in the barichello/godot-ci:4.8 container.
test/           vitest: schema, converter, headless autopilot drive of every track
```

## Commands

```
npm run dev        # vite dev server (--host so a phone on the LAN can open it)
npm run build      # typecheck + production build (Three.js build in dist/, Babylon build in dist/babylon/)
npm run dev:babylon  # dev server for the Babylon.js build
godot/export_web.sh  # Godot web export to build/godot (CI copies it to dist/godot)
npm run lint
npm test           # includes an autopilot that must finish every bundled track
npx tsx scripts/convert-track.ts --osm <overpass.json> --name "..." --mode sprint --waypoints "lat,lon; lat,lon" --out tracks/<id>.json
```

Notes for Claude sessions: the cloud build container may not reach Overpass (only AWS elevation tiles).
The converter runs in the browser for Patrick; if you need OSM data, fetch it another way and save it in
`scripts/fixtures/`, then use `scripts/convert-track.ts` (run with `NODE_USE_ENV_PROXY=1` behind a proxy).
Headless Chrome is at `/usr/bin/google-chrome` for screenshots (playwright-core is a dev dependency).

URLs: `#/` menu, `#/race/<id>` bundled track, `#/race/local/<id>` track saved on this device,
`#/create` converter. Append `?debug` to the hash for an fps / draw-call overlay.
