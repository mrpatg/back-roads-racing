# Back Roads Racing: Godot 4 build

A Godot 4.8 port of Milestone 1 (same tracks, kart physics, drift + mini-boost,
chase camera, timer, minimap, touch + keyboard), so the engine can be compared
with the Three.js build at the site root. Live at `/back-roads-racing/godot/`.

- Track JSON comes from the repo's `/tracks` folder (`sync_tracks.sh` copies it in).
- Everything is generated in code (`scripts/`), no asset files.
- Renderer: GL Compatibility (WebGL 2), single-threaded web export so it runs on
  GitHub Pages without cross-origin isolation headers.

```
./export_web.sh                                  # needs godot 4.8 + web export templates
godot --headless -s res://tests/autopilot.gd     # builds every track and drives it to the finish
```

CI builds it in the `barichello/godot-ci:4.8` container (see `.github/workflows/deploy.yml`).
