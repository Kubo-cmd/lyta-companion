#!/usr/bin/env bash
# Fetch third-party runtime assets that are intentionally not committed to git:
#   1. Hiyori sample model (Live2D CubismWebSamples, tag 5-r.1)
#   2. MediaPipe Tasks Vision 0.10.14 runtime + face_landmarker model
# Idempotent: safe to re-run; existing files are kept.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}';
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}

# ---------------------------------------------------------------- Hiyori model
HIYORI_DIR="static/models/hiyori"
if [ -f "$HIYORI_DIR/Hiyori.model3.json" ]; then
  echo "[fetch] Hiyori model already present — skipping."
else
  echo "[fetch] Hiyori sample model (Live2D/CubismWebSamples @ 5-r.1)..."
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  git clone --depth 1 --branch 5-r.1 --filter=blob:none --sparse \
    https://github.com/Live2D/CubismWebSamples.git "$TMP/samples" >/dev/null 2>&1
  (cd "$TMP/samples" && git sparse-checkout set Samples/Resources/Hiyori >/dev/null 2>&1)
  mkdir -p "$HIYORI_DIR"
  cp -R "$TMP/samples/Samples/Resources/Hiyori/." "$HIYORI_DIR/"
  rm -rf "$TMP"; trap - EXIT
  echo "[fetch] Hiyori model installed -> $HIYORI_DIR"
fi

# ------------------------------------------------------------------- MediaPipe
MP_DIR="static/vendor/mediapipe"
MP_WASM="$MP_DIR/wasm"
TASK_FILE="$MP_DIR/face_landmarker.task"
TASK_URL="https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
TASK_SHA256="64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"
BUNDLE_SHA256="e77f281f9619150d937023c355bae170e9120e3b9e43f1e23a2a7bee07197669"

if [ -f "$MP_DIR/vision_bundle.mjs" ] && [ -f "$TASK_FILE" ]; then
  echo "[fetch] MediaPipe runtime already present — skipping."
else
  echo "[fetch] MediaPipe Tasks Vision 0.10.14 (npm)..."
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  (cd "$TMP" && npm pack @mediapipe/tasks-vision@0.10.14 >/dev/null 2>&1)
  mkdir -p "$MP_WASM"
  tar -xzf "$TMP"/mediapipe-tasks-vision-0.10.14.tgz -C "$TMP"
  cp "$TMP/package/vision_bundle.mjs" "$MP_DIR/vision_bundle.mjs"
  cp "$TMP/package/wasm/"*.wasm "$TMP/package/wasm/"*.js "$MP_WASM/"
  rm -rf "$TMP"; trap - EXIT

  echo "[fetch] Face landmarker model..."
  curl -fsSL -o "$TASK_FILE" "$TASK_URL"
fi

# Verify pinned checksums (task model + JS bundle)
echo "[fetch] Verifying checksums..."
[ "$(sha256 "$TASK_FILE")" = "$TASK_SHA256" ] || { echo "[fetch] ERROR: face_landmarker.task checksum mismatch" >&2; exit 1; }
[ "$(sha256 "$MP_DIR/vision_bundle.mjs")" = "$BUNDLE_SHA256" ] || { echo "[fetch] ERROR: vision_bundle.mjs checksum mismatch" >&2; exit 1; }

echo "[fetch] All assets ready."
echo "  Hiyori:   $HIYORI_DIR"
echo "  MediaPipe: $MP_DIR"
