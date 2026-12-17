# Back Roads Racing

Arcade kart racing on real roads. Pick a stretch of road, turn it into a 3D track, share the link,
and see who's fastest.

**Play:** https://mrpatg.github.io/back-roads-racing/

- Phone: hold the ◀ ▶ buttons to steer; the kart accelerates by itself. Hold **DRIFT** while steering
  through a corner and release after a second or two for a mini-boost. **BRAKE** also reverses.
- Keyboard: ←/→ or A/D steer, ↑/W gas, ↓/S brake, Space/Shift drift, R reset to checkpoint, Esc pause.

## Make a track from a real road

Open **Create a track from real roads** in the menu (`#/create`):

1. Paste 2+ points along the road (`lat, lon` per line, or Google Maps / OpenStreetMap links), in
   driving order. For a loop pick **Circuit**; for point-to-point pick **Sprint**.
2. **Build track**. The converter fetches the roads from OpenStreetMap (Overpass API), routes along real
   roads through your points, widens and smooths it to kart scale, adds elevation from AWS Terrain Tiles,
   and captures nearby woods, fields, water and buildings for scenery.
3. **Race it** on this device, or **Download / Share** the JSON and commit it to [`/tracks`](tracks) so
   it ships with the game.

Track files are documented in [docs/track-format.md](docs/track-format.md).

## Develop

```bash
npm install
npm run dev     # http://localhost:5173 (also on your LAN)
npm test        # schema + converter tests, and an autopilot that drives every track
npm run lint
npm run build
```

Every push to `main` deploys to GitHub Pages.

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.
Elevation: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen and others).
