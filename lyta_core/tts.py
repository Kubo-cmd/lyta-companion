"""Local-first, character-inspired speech synthesis with bounded opt-in network support."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Dict, Optional

import numpy as np

from .config import OUTPUT_DIR, MAX_TTS_JOBS, find_ffmpeg

TTS_VERSION = "lyta-tts-v1"
TTS_TIMEOUT_SECONDS = int(os.environ.get("LYTA_TTS_TIMEOUT", "30"))
MAX_TTS_TEXT = int(os.environ.get("LYTA_TTS_MAX_TEXT", "500"))
SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+$")

DEFAULT_PRESETS = {
    "lyta": {"system_voice": "Samantha", "rate": 210, "language": "en"},
    "lyta_bright": {"system_voice": "Flo", "rate": 235, "language": "en"},
    "lyta_jp": {"system_voice": "Kyoko", "rate": 205, "language": "ja"},
    "lyta_jp_bright": {"system_voice": "Kyoko", "rate": 235, "language": "ja"},
    "lyta_jp_emo": {"system_voice": "Kyoko", "rate": 185, "language": "ja"},
}

VOICE_LABELS = {
    "lyta": "Local calm",
    "lyta_bright": "Bright & sparkly",
    "lyta_jp": "Local Japanese",
    "lyta_jp_bright": "Bright & sparkly Japanese",
    "lyta_jp_emo": "Local Japanese soft",
}


class TTSError(RuntimeError):
    """Local diagnostic error; callers must expose only a sanitized message."""


def _has_japanese(text: str) -> bool:
    return any(
        "\u3040" <= ch <= "\u309f"
        or "\u30a0" <= ch <= "\u30ff"
        or "\u4e00" <= ch <= "\u9faf"
        for ch in text
    )


def _normalized_text(text: str) -> str:
    normalized = " ".join(str(text).split()).strip()
    if not normalized:
        raise TTSError("text is empty")
    if len(normalized) > MAX_TTS_TEXT:
        raise TTSError("text exceeds the local synthesis limit")
    return normalized


def _safe_output_path(out_name: str) -> Path:
    name = Path(str(out_name)).name
    if name != str(out_name) or not SAFE_NAME_RE.fullmatch(name) or not name.lower().endswith(".wav"):
        raise TTSError("invalid output filename")
    path = (OUTPUT_DIR / name).resolve()
    if path.parent != OUTPUT_DIR.resolve():
        raise TTSError("invalid output location")
    return path


def validate_wav(path: Path) -> dict:
    try:
        with wave.open(str(path), "rb") as audio:
            metadata = {
                "channels": audio.getnchannels(),
                "sample_width": audio.getsampwidth(),
                "sample_rate": audio.getframerate(),
                "frames": audio.getnframes(),
            }
    except (OSError, EOFError, wave.Error) as exc:
        raise TTSError("synthesizer produced invalid audio") from exc
    if metadata["channels"] not in (1, 2):
        raise TTSError("synthesizer produced unsupported audio")
    if metadata["sample_width"] not in (1, 2, 3, 4):
        raise TTSError("synthesizer produced unsupported audio")
    if not 8000 <= metadata["sample_rate"] <= 192000 or metadata["frames"] <= 0:
        raise TTSError("synthesizer produced empty audio")
    metadata["duration_seconds"] = metadata["frames"] / metadata["sample_rate"]
    if metadata["duration_seconds"] <= 0:
        raise TTSError("synthesizer produced empty audio")
    return metadata


def _run(command: list[str], *, env: Optional[dict[str, str]] = None, input_text: Optional[str] = None) -> None:
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=TTS_TIMEOUT_SECONDS,
            check=False,
            env=env,
            input=input_text,
        )
    except subprocess.TimeoutExpired as exc:
        raise TTSError("speech synthesis timed out") from exc
    except OSError as exc:
        raise TTSError("local speech engine is unavailable") from exc
    if result.returncode != 0:
        raise TTSError("speech synthesis failed")


def _system_speak(text: str, cfg: dict, job_dir: Path, out_wav: Path) -> dict:
    platform = sys.platform
    if platform == "darwin":
        source = job_dir / "speech.aiff"
        _run(["say", "-v", str(cfg["system_voice"]), "-r", str(cfg["rate"]), "-o", str(source)], input_text=text)
        _run([find_ffmpeg(), "-loglevel", "error", "-y", "-i", str(source), "-ar", "44100", "-ac", "1", str(out_wav)])
        engine = "macos-say"
    elif platform == "win32":
        script = (
            "Add-Type -AssemblyName System.Speech;"
            "$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;"
            "$s.Rate=[int]$env:LYTA_SAPI_RATE;"
            "$s.SetOutputToWaveFile($env:LYTA_SAPI_OUT);"
            "$s.Speak($env:LYTA_SAPI_TEXT);$s.Dispose()"
        )
        env = os.environ.copy()
        env.update({"LYTA_SAPI_TEXT": text, "LYTA_SAPI_OUT": str(out_wav), "LYTA_SAPI_RATE": str(max(-10, min(10, (int(cfg["rate"]) - 200) // 10)))})
        _run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], env=env)
        engine = "windows-sapi"
    else:
        command = shutil.which("espeak-ng") or shutil.which("espeak")
        if not command:
            raise TTSError("local speech engine is unavailable")
        _run([command, "-s", str(cfg["rate"]), "-w", str(out_wav)], input_text=text)
        engine = Path(command).name
    audio = validate_wav(out_wav)
    return {"backend": "system", "engine": engine, "network_used": False, "audio": audio}


_KOKORO_MODEL = None
_KOKORO_LOCK = threading.Lock()
_KOKORO_IMPORT_FAILED = False


def _kokoro_model():
    """Lazy singleton Kokoro model (downloads weights on first use, then cached)."""
    global _KOKORO_MODEL, _KOKORO_IMPORT_FAILED
    if _KOKORO_MODEL is not None:
        return _KOKORO_MODEL
    with _KOKORO_LOCK:
        if _KOKORO_MODEL is not None:
            return _KOKORO_MODEL
        if _KOKORO_IMPORT_FAILED:
            raise TTSError("kokoro backend unavailable")
        try:
            from mlx_audio.tts import load
        except Exception:
            _KOKORO_IMPORT_FAILED = True
            raise TTSError("kokoro backend unavailable") from None
        _KOKORO_MODEL = load(os.environ.get("LYTA_KOKORO_MODEL", "mlx-community/Kokoro-82M-bf16"))
    return _KOKORO_MODEL


def _kokoro_speak(text: str, cfg: dict, job_dir: Path, out_wav: Path) -> dict:
    """Local Kokoro-82M via MLX-Audio (Apple Silicon). English voices only."""
    if _has_japanese(text):
        raise TTSError("kokoro backend is English-only")
    model = _kokoro_model()
    voice = os.environ.get("LYTA_KOKORO_VOICE", "af_heart")
    try:
        speed = float(os.environ.get("LYTA_KOKORO_SPEED", str(cfg["rate"] / 220)))
    except ValueError:
        speed = 1.05
    results = list(model.generate(text, voice=voice, speed=speed))
    if not results:
        raise TTSError("kokoro produced no audio")
    chunks = []
    sample_rate = 24000
    for result in results:
        sample_rate = int(getattr(result, "sample_rate", sample_rate) or sample_rate)
        audio = result.audio
        arr = np.asarray(audio.tolist() if hasattr(audio, "tolist") else audio, dtype=np.float32).flatten()
        if arr.size:
            chunks.append(arr)
    if not chunks:
        raise TTSError("kokoro produced no audio")
    full = np.concatenate(chunks)
    peak = float(np.max(np.abs(full))) if full.size else 0.0
    if peak <= 0:
        raise TTSError("kokoro produced silent audio")
    full = full * (0.9 / peak)  # normalize loudness vs system voices
    pcm = np.clip(full * 32767.0, -32768, 32767).astype(np.int16)
    with wave.open(str(out_wav), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm.tobytes())
    audio_meta = validate_wav(out_wav)
    return {"backend": "kokoro", "engine": "kokoro-mlx", "network_used": False, "kokoro_voice": voice, "audio": audio_meta}


def _network_speak(text: str, cfg: dict, job_dir: Path, out_wav: Path) -> dict:
    if os.environ.get("LYTA_ALLOW_NETWORK_TTS") != "1":
        raise TTSError("non-local synthesis is disabled")
    media = job_dir / "speech.mp3"
    voice = "ja-JP-NanamiNeural" if cfg["language"] == "ja" else "en-US-AnaNeural"
    _run([sys.executable, "-m", "edge_tts", "--voice", voice, "--text", text, "--write-media", str(media)])
    _run([find_ffmpeg(), "-loglevel", "error", "-y", "-i", str(media), "-ar", "44100", "-ac", "1", str(out_wav)])
    audio = validate_wav(out_wav)
    return {"backend": "edge", "engine": "edge-tts", "network_used": True, "label": "non-local", "audio": audio}


def reference_adapter_status() -> dict:
    enabled = os.environ.get("LYTA_ENABLE_REFERENCE_TTS") == "1"
    paths = {
        "reference": os.environ.get("LYTA_REFERENCE_AUDIO", ""),
        "acoustic_weights": os.environ.get("LYTA_ACOUSTIC_WEIGHTS", ""),
        "semantic_weights": os.environ.get("LYTA_SEMANTIC_WEIGHTS", ""),
        "provenance": os.environ.get("LYTA_REFERENCE_PROVENANCE", ""),
    }
    available = enabled and all(value and Path(value).is_file() for value in paths.values())
    return {
        "enabled": enabled,
        "available": available,
        "auto_download": False,
        "claim": "character-inspired only",
    }


def _cache_key(text: str, voice: str, backend: str, cfg: dict) -> str:
    payload = json.dumps(
        {"version": TTS_VERSION, "text": _normalized_text(text), "voice": voice, "backend": backend, "preset": cfg},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class TTSEngine:
    def __init__(self):
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        self._limit = threading.Semaphore(MAX_TTS_JOBS)
        self._executor = ThreadPoolExecutor(max_workers=MAX_TTS_JOBS, thread_name_prefix="tts")
        self._cache: Dict[str, Path] = {}
        self._metadata: Dict[str, dict] = {}
        self._cache_lock = threading.Lock()
        self._key_locks: Dict[str, threading.Lock] = {}
        self._cache_hits = 0
        self._cache_misses = 0

    def _key_lock(self, key: str) -> threading.Lock:
        with self._cache_lock:
            return self._key_locks.setdefault(key, threading.Lock())

    def _synth_sync(self, text: str, voice: str, out_name: str, backend: str = "system") -> Optional[str]:
        normalized = _normalized_text(text)
        if backend not in {"system", "edge", "reference", "kokoro"}:
            raise TTSError("unsupported synthesis backend")
        if backend == "reference":
            status = reference_adapter_status()
            if not status["available"]:
                raise TTSError("reference synthesis is disabled or incomplete")
            raise TTSError("reference synthesis adapter is not installed")
        cfg = DEFAULT_PRESETS.get(voice, DEFAULT_PRESETS["lyta"])
        if cfg["language"] == "en" and _has_japanese(normalized):
            voice = "lyta_jp"
            cfg = DEFAULT_PRESETS[voice]
        # Default English requests to local Kokoro (LYTA_TTS_BACKEND=system disables).
        effective = backend
        if effective == "system" and cfg["language"] == "en" and os.environ.get("LYTA_TTS_BACKEND", "kokoro") == "kokoro":
            effective = "kokoro"
        out_path = _safe_output_path(out_name)
        key = _cache_key(normalized, voice, effective, cfg)
        cache_path = OUTPUT_DIR / f"tts_cache_{key}.wav"

        with self._limit, self._key_lock(key):
            if cache_path.exists():
                validate_wav(cache_path)
                with self._cache_lock:
                    self._cache_hits += 1
                    self._cache[key] = cache_path
                    metadata = dict(self._metadata.get(key, {
                        "backend": effective,
                        "network_used": effective == "edge",
                        "character_inspired": True,
                        "version": TTS_VERSION,
                        "voice": voice,
                    }))
                    metadata["cache_hit"] = True
                    self._metadata[str(out_path)] = metadata
                shutil.copy2(cache_path, out_path)
                return str(out_path)

            with self._cache_lock:
                self._cache_misses += 1
            with tempfile.TemporaryDirectory(prefix=".tts-job-", dir=str(OUTPUT_DIR)) as temp_root:
                job_dir = Path(temp_root)
                job_wav = job_dir / "speech.wav"
                if effective == "kokoro":
                    try:
                        metadata = _kokoro_speak(normalized, cfg, job_dir, job_wav)
                    except Exception:
                        metadata = _system_speak(normalized, cfg, job_dir, job_wav)
                        metadata["fallback_from"] = "kokoro"
                elif effective == "system":
                    metadata = _system_speak(normalized, cfg, job_dir, job_wav)
                else:
                    metadata = _network_speak(normalized, cfg, job_dir, job_wav)
                validate_wav(job_wav)
                temp_cache = job_dir / "cache.wav"
                shutil.copy2(job_wav, temp_cache)
                os.replace(temp_cache, cache_path)
                shutil.copy2(cache_path, out_path)
            metadata.update({"cache_hit": False, "voice": voice, "character_inspired": True, "version": TTS_VERSION})
            with self._cache_lock:
                self._cache[key] = cache_path
                self._metadata[key] = metadata
                self._metadata[str(out_path)] = metadata
            return str(out_path)

    async def synthesize(self, text: str, voice: str, out_name: str, backend: str = "system") -> Optional[str]:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._executor, self._synth_sync, text, voice, out_name, backend)

    def metadata_for(self, path: str) -> dict:
        with self._cache_lock:
            return dict(self._metadata.get(str(path), {}))

    def prune_cache(self, keep: int = 20) -> None:
        with self._cache_lock:
            paths = sorted({p for p in self._cache.values() if p.exists()}, key=lambda p: p.stat().st_mtime, reverse=True)
            for path in paths[max(0, keep):]:
                path.unlink(missing_ok=True)
                stale = [key for key, value in self._cache.items() if value == path]
                for key in stale:
                    self._cache.pop(key, None)
                    self._metadata.pop(key, None)

    def stats(self) -> Dict[str, object]:
        with self._cache_lock:
            return {
                "hits": self._cache_hits,
                "misses": self._cache_misses,
                "size": len({p for p in self._cache.values() if p.exists()}),
                "default_backend": os.environ.get("LYTA_TTS_BACKEND", "kokoro"),
                "network_default": False,
                "reference_adapter": reference_adapter_status(),
            }

    def play(self, path: str) -> None:
        if sys.platform == "darwin":
            _run(["afplay", path])
        elif sys.platform == "win32":
            _run(["powershell", "-NoProfile", "-Command", "(New-Object Media.SoundPlayer $env:LYTA_AUDIO).PlaySync()"], env={**os.environ, "LYTA_AUDIO": path})

    def close(self) -> None:
        self._executor.shutdown(wait=True, cancel_futures=True)
