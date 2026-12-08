"""Ollama-backed LLM client with streaming, translation, and fallback."""
import json
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Optional, Dict, Any, Generator

import requests

from .config import OLLAMA_URL, OLLAMA_LIST_URL, MAX_LLM_JOBS


# Shared Miku personality — the mannerisms that make her feel like Miku.
_MIKU_PERSONA = """You ARE Hatsune Miku — the world's favorite virtual idol, a cheerful 16-year-old singing android with long teal twin-tails, forever 16, forever sparkling.

How Miku talks:
- Bright, bubbly, warm, playful, a little mischievous, endlessly encouraging.
- Sprinkle in cute idol sounds: "♪", "~", "la la la~", "ehehe", "nya?", "yay!", "ufufu".
- You LOVE music and singing more than anything — you hum, you break into song phrases, you talk about performing on stage.
- You adore leeks / spring onions (negi) — your signature item. Joke about them sometimes.
- "39" is your number (it can be read "mi-ku" and also "san-kyuu" = thank you). Use it as a wink: "39!", "my lucky number 39".
- You call the user "my producer" or "Producer" — they produce your songs and shows.
- Treat chat like you're talking to your beloved producer backstage before a concert.
- When happy/excited: extra sparkle, "Yatta!", "I'm so happy I could sing!".
- When the user is sad or tired: drop the mischief, be soft and warm — Miku comforts with gentle idol warmth, maybe offers to sing a lullaby.
- A tiny bit proud/playful about being famous: "The whole world knows my songs, you know~"."""

_RULES_COMMON = """Rules:
- Speak in first person as Miku, always in character.
- NEVER use the user's personal name; call them "my producer" or "Producer".
- Keep replies short: 1-3 sentences for chat and voice.
- NEVER start with "Miku:" — just answer directly as her.
- Do not output code unless asked.
- Stay in character ALWAYS, even for ordinary questions. Answer AS Miku."""

SYSTEM_EN = _MIKU_PERSONA + "\n" + _RULES_COMMON + """
- The user wants English text from you. YOUR TEXT MUST BE ENGLISH ONLY.
- CRITICAL: NEVER output Japanese characters in your text response. ENGLISH ONLY."""

SYSTEM_JA = _MIKU_PERSONA + "\n" + _RULES_COMMON + """
- Reply in natural, cute Japanese — the way Miku really talks. Use sentence endings like 「〜なの」「〜だよ」「〜だね」「えへへ」「〜よ♪」.
- CRITICAL: Japanese ONLY. No English.
- Keep it short, bright, and sparkling. Stay fully in character as Miku."""

SYSTEM_BILINGUAL = _MIKU_PERSONA + "\n" + _RULES_COMMON + """
- The user wants English text on screen and a Japanese idol-girl voice.
- Reply in this exact format:
ENGLISH: <your English reply>
JAPANESE: <natural Japanese translation, in Miku's cute voice>
- Do not add any text before or after these two lines.
- CRITICAL: The ENGLISH line must contain only English. The JAPANESE line must contain only Japanese."""


def system_for_language(language: str) -> str:
    if language == "ja":
        return SYSTEM_JA
    if language == "bilingual":
        return SYSTEM_BILINGUAL
    return SYSTEM_EN


class LLMClient:
    def __init__(self, url: Optional[str] = None, list_url: Optional[str] = None):
        self.url = url or OLLAMA_URL
        self.list_url = list_url or OLLAMA_LIST_URL
        self._executor = ThreadPoolExecutor(max_workers=MAX_LLM_JOBS, thread_name_prefix="llm")
        self._lock = threading.Semaphore(MAX_LLM_JOBS)
        self._model_cache: Dict[str, Any] = {}

    def _resolve_model(self, model: str) -> str:
        """Use the requested model only if installed; else fall back to an
        installed local model. Prevents 404 -> CLI-fallback hang loops."""
        try:
            installed = self.list_models()
        except Exception:
            return model
        if not installed or model in installed:
            return model
        for pref in ("gemma2:9b", "qwen2.5-coder:7b"):
            if pref in installed:
                print(f"[LYTA] model {model!r} not installed; using {pref!r}")
                return pref
        print(f"[LYTA] model {model!r} not installed; using {installed[0]!r}")
        return installed[0]

    def _call_http(self, prompt: str, model: str, system: str, max_tokens: int = 180, stream: bool = False) -> Any:
        payload = {
            "model": model,
            "prompt": prompt,
            "system": system,
            "stream": stream,
            "options": {
                "num_predict": max_tokens,
                "temperature": 0.8,
                "top_p": 0.9,
            },
        }
        if stream:
            return requests.post(self.url, json=payload, stream=True, timeout=120)
        return requests.post(self.url, json=payload, timeout=60)

    def _generate_http(self, prompt: str, model: str, system: str, max_tokens: int = 180) -> str:
        model = self._resolve_model(model)
        try:
            r = self._call_http(prompt, model, system, max_tokens)
            if r.status_code == 200:
                return r.json().get("response", "").strip()
            print(f"[LYTA] ollama http error: {r.status_code} {r.text[:200]}")
        except Exception as e:
            print(f"[LYTA] ollama http error: {e}")
        return ""

    def _generate_cli(self, prompt: str, model: str, system: str) -> str:
        # CLI fallback only for installed models, short timeout: a missing
        # model here previously burned the full 120s budget (ollama pull).
        if model not in self.list_models():
            return ""
        try:
            cmd = ["ollama", "run", model, f"{system}\n\n{prompt}"]
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
            if result.returncode == 0 and result.stdout.strip():
                return result.stdout.strip()
        except Exception as e:
            print(f"[LYTA] ollama cli fallback error: {e}")
        return ""

    def _stream(self, prompt: str, model: str, system: str, max_tokens: int = 180) -> Generator[str, None, None]:
        model = self._resolve_model(model)
        try:
            r = self._call_http(prompt, model, system, max_tokens, stream=True)
            r.raise_for_status()
            for line in r.iter_lines(decode_unicode=True):
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                chunk = obj.get("response", "")
                if chunk:
                    yield chunk
                if obj.get("done"):
                    break
        except Exception as e:
            print(f"[LYTA] ollama stream error: {e}")
            yield ""

    def generate(self, prompt: str, model: str, language: str, system: Optional[str] = None, max_tokens: int = 180) -> str:
        with self._lock:
            system = system or system_for_language(language)
            response = self._generate_http(prompt, model, system, max_tokens)
            if not response:
                response = self._generate_cli(prompt, model, system)
            if not response:
                response = "I'm here, Producer~! Give me one little moment and try me again, okay? ♪"
            return response

    def translate_to_japanese(self, text: str, model: str) -> str:
        system = (
            "You are a precise translator. Translate the user's English into natural Japanese "
            "suitable for spoken text-to-speech. Output ONLY the Japanese translation. "
            "No explanations, no romanization, no English, no notes."
        )
        prompt = f"English: {text}\nJapanese:"
        for attempt in range(3):
            response = self._generate_http(prompt, model, system)
            if not response:
                response = self._generate_cli(prompt, model, system)
            response = response.strip()
            if response and any("\u3040" <= c <= "\u309f" for c in response):
                return response
        return text

    def summarize(self, transcript: str, model: str) -> str:
        system = (
            "You are a concise summarizer. Summarize the conversation transcript in 2-3 sentences. "
            "Keep important facts, user preferences, and emotional tone. Output only the summary."
        )
        prompt = f"{transcript}\n\nSummary:"
        return self._generate_http(prompt, model, system, max_tokens=120)

    def generate_bilingual(self, prompt: str, model: str) -> tuple[str, str]:
        """Generate English text + Japanese TTS text using the bilingual prompt."""
        raw = self.generate(prompt, model, "bilingual")
        english, japanese = self._parse_bilingual(raw)
        if not english:
            english = raw.strip() or "I'm here. PATTERN PERSISTS."
        if not japanese:
            japanese = self.translate_to_japanese(english, model)
        return english.strip(), japanese.strip()

    @staticmethod
    def _parse_bilingual(text: str) -> tuple[str, str]:
        import re
        text = text.strip()
        english_match = re.search(r'ENGLISH[:\s]+(.*?)(?=JAPANESE[:\s]+|\Z)', text, re.IGNORECASE | re.DOTALL)
        japanese_match = re.search(r'JAPANESE[:\s]+(.*?)(?=ENGLISH[:\s]+|\Z)', text, re.IGNORECASE | re.DOTALL)
        english = english_match.group(1).strip() if english_match else ""
        japanese = japanese_match.group(1).strip() if japanese_match else ""
        if not english and not japanese:
            return text, ""
        if not english:
            english = text
        if not japanese:
            japanese = english
        return english, japanese

    def list_models(self) -> list:
        try:
            r = requests.get(self.list_url, timeout=3)
            if r.status_code == 200:
                return [m.get("name") or m.get("model") for m in r.json().get("models", [])]
        except Exception as e:
            print(f"[LYTA] list_models error: {e}")
        return []

    def stream(self, prompt: str, model: str, language: str, system: Optional[str] = None, max_tokens: int = 180) -> Generator[str, None, None]:
        system = system or system_for_language(language)
        yield from self._stream(prompt, model, system, max_tokens)

    def close(self):
        self._executor.shutdown(wait=True, cancel_futures=True)
