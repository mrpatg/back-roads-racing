#!/bin/sh
# Copy the shared track files into the Godot project so they get packed.
set -e
cd "$(dirname "$0")"
mkdir -p tracks
cp ../tracks/*.json tracks/
