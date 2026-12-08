"""Event-driven LYTA core orchestrator."""
import hashlib
import re
from typing import Optional, Callable
from dataclasses import dataclass, field
from pathlib import Path

from .config import OUTPUT_DIR, MEM_DB
from .memory import MemoryStore
from .llm import LLMClient, system_for_language
from .stt import WhisperEngine
from .tts import TTSEngine, DEFAULT_PRESETS
from .emotion import detect_emotion


@dataclass
class LytaEvent:
    """A single event in the LYTA pipeline."""
    type: str
    data: dict = field(default_factory=dict)
    source: str = "user"


def strip_lyta_label(text: str) -> str:
    text = text.strip()
    if text.lower().startswith("lyta:"):
        text = text[5:].strip()
    if (text.startswith('"') and text.endswith('"')) or (text.startswith("'") and text.endswith("'")):
        text = text[1:-1].strip()
    return text


def format_response(text: str, language: str = "en") -> str:
    text = strip_lyta_label(text)
    if language == "en":
        text = re.sub(r'[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF\u3400-\u4DBF]', '', text)
    text = text.strip()
    parts = re.split(r'(?<=[.!?。！？])\s+', text)
    if len(parts) > 3:
        text = " ".join(parts[:3])
    return text[:500].strip()


def parse_bilingual_response(text: str) -> tuple[str, str]:
    text = text.strip()
    english_match = re.search(r'ENGLISH[:\s]+(.*?)(?=JAPANESE[:\s]+|\Z)', text, re.IGNORECASE | re.DOTALL)
    japanese_match = re.search(r'JAPANESE[:\s]+(.*?)(?=ENGLISH[:\s]+|\Z)', text, re.IGNORECASE | re.DOTALL)
    english = english_match.group(1).strip() if english_match else ""
    japanese = japanese_match.group(1).strip() if japanese_match else ""
    if not english and not japanese:
        return text.strip(), ""
    if not english:
        english = text.strip()
    if not japanese:
        japanese = english
    return english, japanese


class LytaCore:
    """Event-driven orchestrator for chat, memory, STT, and TTS."""

    def __init__(
        self,
        llm: Optional[LLMClient] = None,
        stt: Optional[WhisperEngine] = None,
        tts: Optional[TTSEngine] = None,
        memory: Optional[MemoryStore] = None,
    ):
        self.llm = llm or LLMClient()
        self.stt = stt or WhisperEngine()
        self.tts = tts or TTSEngine()
        self.memory = memory or MemoryStore(MEM_DB)
        self._handlers: dict[str, list[Callable]] = {}

    def on(self, event_type: str, handler: Callable):
        self._handlers.setdefault(event_type, []).append(handler)
        return handler

    def emit(self, event: LytaEvent):
        for handler in self._handlers.get(event.type, []):
            try:
                handler(event)
            except Exception as e:
                print(f"[LYTA] event handler error: {e}")

    def _build_prompt(self, user_text: str) -> str:
        context = self.memory.context(limit=10)
        if context:
            return f"{context}\n\nUser: {user_text}\nLYTA:"
        return f"User: {user_text}\nLYTA:"

    def chat(self, prompt: str, model: str, language: str = "en", remember: bool = True) -> dict:
        """Synchronous chat. Returns response dict."""
        prompt = prompt.strip()[:1000]
        if not prompt:
            return {"response": "", "emotion": "neutral", "tts_text": ""}
        if remember:
            self.memory.add("user", prompt)
            self.memory.maybe_summarize(lambda transcript: self.llm.summarize(transcript, model))

        if language == "bilingual":
            english, japanese = self.llm.generate_bilingual(self._build_prompt(prompt), model)
            response = format_response(english, "en")
            tts_text = format_response(japanese, "ja")
        else:
            raw = self.llm.generate(self._build_prompt(prompt), model, language)
            response = format_response(raw, language)
            tts_text = response

        if remember:
            self.memory.add("assistant", response)
        self.emit(LytaEvent("response", {"text": response, "emotion": detect_emotion(response)}))
        return {
            "response": response,
            "tts_text": tts_text,
            "emotion": detect_emotion(response),
        }

    def chat_bilingual(self, prompt: str, model: str, remember: bool = True) -> dict:
        return self.chat(prompt, model, language="bilingual", remember=remember)

    async def chat_async(self, prompt: str, model: str, language: str = "en", remember: bool = True) -> dict:
        loop = __import__("asyncio").get_running_loop()
        return await loop.run_in_executor(None, self.chat, prompt, model, language, remember)

    async def synthesize(self, text: str, voice: str) -> Optional[str]:
        if voice not in DEFAULT_PRESETS:
            voice = "lyta_bright"
        digest = hashlib.sha256(f"{voice}\0{text}".encode("utf-8")).hexdigest()[:16]
        out_name = f"lyta_{digest}.wav"
        return await self.tts.synthesize(text, voice, out_name)

    def health(self) -> dict:
        return {
            "status": "online",
            "system": "LYTA COMPANION v1.0",
            "voices": list(DEFAULT_PRESETS.keys()),
            "memory": self.memory.count(),
            "model": self.stt.model_name,
            "tts_stats": self.tts.stats(),
            "synth_files": len(list(OUTPUT_DIR.iterdir())),
        }

    def close(self):
        """Close bounded worker pools and native model resources."""
        self.stt.close()
        self.tts.close()
        self.llm.close()
