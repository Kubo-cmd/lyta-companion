#!/usr/bin/env python3
"""Generate and verify the two local character-inspired speech samples."""
from __future__ import annotations

import asyncio
import hashlib
import json
from pathlib import Path

from lyta_core.tts import TTS_VERSION, TTSEngine, validate_wav


async def main() -> None:
    engine = TTSEngine()
    jobs = [
        (
            "Local character-inspired voice is ready. Everything here runs on this machine.",
            "miku",
            "miku_character_inspired_en.wav",
        ),
        (
            "こんにちは。ローカルのキャラクター風ボイスが準備できました。",
            "miku_jp",
            "miku_character_inspired_jp.wav",
        ),
    ]
    report = []
    try:
        for text, voice, filename in jobs:
            output = await engine.synthesize(text, voice, filename, backend="system")
            if not output:
                raise RuntimeError("local synthesis returned no output")
            path = Path(output)
            metadata = engine.metadata_for(output)
            if metadata.get("network_used") is not False or metadata.get("backend") != "system":
                raise RuntimeError("local synthesis metadata failed closed")
            if metadata.get("version") != TTS_VERSION:
                raise RuntimeError("speech artifact version mismatch")
            report.append(
                {
                    "path": str(path),
                    "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                    "wav": validate_wav(path),
                    "metadata": metadata,
                }
            )
        report_path = Path("assets/synthesized/miku_local_tts_verification.json")
        report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(report, indent=2))
    finally:
        engine.close()


if __name__ == "__main__":
    asyncio.run(main())
