#!/usr/bin/env python3
"""Standalone Kokoro-82M (MLX) smoke test.

Loads mlx-community/Kokoro-82M-bf16, synthesizes one line with the af_heart
voice, peak-normalizes, and writes a 24 kHz WAV next to this script's parent
directory (repo root) as kokoro_proof.wav.

Usage: python scripts/kokoro_proof.py ["optional text"] [voice] [speed]
Requires: mlx-audio (+ misaki[en]) — see requirements.txt.
"""
import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf


def main() -> int:
    text = sys.argv[1] if len(sys.argv) > 1 else "Hello from LYTA. Local voice, zero cloud."
    voice = sys.argv[2] if len(sys.argv) > 2 else "af_heart"
    speed = float(sys.argv[3]) if len(sys.argv) > 3 else 1.05
    model_id = os.environ.get("LYTA_KOKORO_MODEL", "mlx-community/Kokoro-82M-bf16")

    from mlx_audio.tts import load

    model = load(model_id)
    results = list(model.generate(text, voice=voice, speed=speed, lang="en"))
    if not results:
        print("ERROR: Kokoro produced no audio", file=sys.stderr)
        return 1
    audio = np.concatenate([np.asarray(r.audio, dtype=np.float32) for r in results])
    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    if peak > 0:
        audio = audio * (0.9 / peak)
    out = Path(__file__).resolve().parent.parent / "kokoro_proof.wav"
    sf.write(str(out), audio, 24000)
    print(f"Wrote {out} ({len(audio) / 24000:.2f}s, 24 kHz, voice={voice})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
