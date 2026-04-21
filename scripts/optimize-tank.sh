#!/usr/bin/env bash
#
# optimize-tank.sh — one-shot pipeline to take a raw Sketchfab/Fab GLB and
# produce a web-ready version at public/assets/models/tanks/leopard-2a4.glb.
#
# Usage:
#   scripts/optimize-tank.sh path/to/leopard-raw.glb
#
# Requires Node 18+. Uses npx so no install is needed.
#
# Pipeline (pick-and-mix from gltf-transform):
#   weld       — merge duplicate vertices
#   simplify   — mesh decimation (meshopt-simplifier), preserving shape
#   resample   — remove redundant animation keyframes (no-op for static meshes)
#   dedup      — drop duplicate meshes / materials
#   prune      — remove unused data
#   compress   — Draco geometry compression
#   texture    — convert to WebP, resize down to 2048
#
# Tuning:
#   SIMPLIFY_RATIO (default 0.4) — fraction of triangles to keep after decimate.
#     Drop to 0.25 if the output is still > 30 MB or renders slowly.
#   TEXTURE_SIZE (default 2048) — max texture dimension. Drop to 1024 if
#     texture storage dominates the file.

set -euo pipefail

INPUT="${1:-}"
OUTPUT="public/assets/models/tanks/leopard-2a4.glb"
SIMPLIFY_RATIO="${SIMPLIFY_RATIO:-0.4}"
TEXTURE_SIZE="${TEXTURE_SIZE:-2048}"

if [[ -z "$INPUT" ]]; then
  echo "usage: $0 <path-to-raw-tank.glb>"
  echo ""
  echo "Download the raw GLB first (requires your Sketchfab account):"
  echo "  https://sketchfab.com/3d-models/leopard-2a4-bd878f6be7d34e5ea93fad2b8ca8f997"
  echo "Then run this script pointing at the downloaded file."
  exit 1
fi

if [[ ! -f "$INPUT" ]]; then
  echo "error: input file not found: $INPUT" >&2
  exit 1
fi

mkdir -p "$(dirname "$OUTPUT")"

echo "==> Optimizing $INPUT → $OUTPUT"
echo "    simplify ratio: $SIMPLIFY_RATIO"
echo "    max texture size: ${TEXTURE_SIZE}px"
echo ""

# Using the `optimize` convenience command which chains weld → simplify → prune
# → dedup → resample → draco → texture re-encode internally.
npx --yes @gltf-transform/cli optimize "$INPUT" "$OUTPUT" \
  --compress draco \
  --texture-compress webp \
  --texture-size "$TEXTURE_SIZE" \
  --simplify-ratio "$SIMPLIFY_RATIO"

echo ""
echo "==> Done."
ls -lh "$OUTPUT"
echo ""
echo "Next: flip MODEL_URL in app/components/three/ShowcaseTank.tsx to:"
echo "  /assets/models/tanks/leopard-2a4.glb"
