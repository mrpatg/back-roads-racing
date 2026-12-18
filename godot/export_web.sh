#!/bin/sh
# Export the Godot web build to ../build/godot (needs Godot 4.8 + web templates).
set -e
cd "$(dirname "$0")"
./sync_tracks.sh
mkdir -p ../build/godot
godot --headless --import >/dev/null 2>&1 || true
godot --headless --export-release Web ../build/godot/index.html
