"""Shared configuration and constants for LYTA CORE."""
import os
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent


def find_ffmpeg() -> str:
    """Resolve an ffmpeg executable across platforms.
    Order: PATH, bundled bin/ (ffmpeg.exe / ffmpeg), ~/.local/bin. Returns the
    command name/path; caller validates executability."""
    on_path = shutil.which("ffmpeg")
    if on_path:
        return on_path
    exe = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
    for cand in (HERE / "bin" / exe, Path.home() / ".local" / "bin" / exe):
        if cand.exists():
            return str(cand)
    return "ffmpeg"

OUTPUT_DIR = Path(os.environ.get("LYTA_OUTPUT_DIR", str(HERE / "assets" / "synthesized"))).expanduser()
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

MEM_DB = Path(os.environ.get("LYTA_MEMORY_DB", str(HERE / "lyta_memory.sqlite"))).expanduser()

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434/api/generate")
OLLAMA_LIST_URL = os.environ.get("OLLAMA_LIST_URL", "http://127.0.0.1:11434/api/tags")

# Concurrency limits
MAX_TTS_JOBS = 2
MAX_LLM_JOBS = 2
MAX_STT_JOBS = 1

# Memory bounds
MAX_MEMORY_ROWS = 1000
MEMORY_SUMMARY_THRESHOLD = 60
