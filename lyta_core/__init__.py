"""LYTA CORE v4.0 — event-driven sovereign companion backend.

Modular refactor of lyta_server.py inspired by AITuber OnAir architecture:
- core: LytaCore orchestrator
- memory: persistent SQLite memory with summarization
- llm: Ollama client
- stt: faster-whisper engine
- tts: edge-tts engine
- emotion: simple keyword detection
- api: FastAPI routes
"""

from .core import LytaCore
from .memory import MemoryStore
from .llm import LLMClient
from .stt import WhisperEngine
from .tts import TTSEngine
from .emotion import detect_emotion
from .config import OUTPUT_DIR, MEM_DB, HERE, OLLAMA_URL, OLLAMA_LIST_URL

__all__ = [
    "LytaCore",
    "MemoryStore",
    "LLMClient",
    "WhisperEngine",
    "TTSEngine",
    "detect_emotion",
    "OUTPUT_DIR",
    "MEM_DB",
    "HERE",
    "OLLAMA_URL",
    "OLLAMA_LIST_URL",
]
