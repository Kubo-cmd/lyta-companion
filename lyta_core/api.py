"""FastAPI routes for LYTA COMPANION v4.0."""
import base64
import contextlib
import json
import os
import random
import binascii
import logging
import secrets
import time
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Form, UploadFile, File, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
import psutil

from .config import HERE, OUTPUT_DIR
from .core import LytaCore, LytaEvent, format_response, parse_bilingual_response
from .tts import TTSEngine, DEFAULT_PRESETS, _has_japanese
from .emotion import detect_emotion
from .llm import system_for_language
from .mcp_client import get_manager, mcp_list, mcp_call
from .stt import InvalidAudioError, STTUnavailableError


core = LytaCore()
START_TIME = time.time()
LOGGER = logging.getLogger("lyta.local")
MAX_INLINE_AUDIO_BYTES = 10 * 1024 * 1024
MAX_INLINE_AUDIO_B64 = ((MAX_INLINE_AUDIO_BYTES + 2) // 3) * 4


@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI):
    """Own every background task and local integration for clean shutdown."""
    try:
        try:
            await get_manager().refresh(force=True)
        except Exception as e:
            print(f"[LYTA] MCP refresh failed: {e}")
        yield
    finally:
        await get_manager().stop()
        core.close()


app = FastAPI(title="LYTA COMPANION", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:8000", "http://localhost:8000"],
    allow_origin_regex=r"^https?://(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?$",
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


class ChatRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=1000)
    model: str = "qwen2.5:3b-instruct"
    tts: bool = False
    voice: str = "lyta_bright"
    remember: bool = True
    language: str = "en"
    tts_language: Optional[str] = None
    audio: Optional[str] = Field(default=None, max_length=MAX_INLINE_AUDIO_B64)
    use_mcp: bool = False


class MCPRequest(BaseModel):
    tool: str
    arguments: dict = Field(default_factory=dict)


class ListenRequest(BaseModel):
    duration: int = Field(default=5, ge=1, le=30)
    language: str = "ja"


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    voice: str = "lyta_bright"
    play: bool = False
    language: Optional[str] = None
    backend: str = "system"


class EmotionRequest(BaseModel):
    text: str


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    LOGGER.error("unhandled local service error on %s (%s)", request.url.path, type(exc).__name__)
    return JSONResponse(status_code=500, content={"detail": "internal service error"})


def _decode_inline_audio(value: str) -> bytes:
    if len(value) > MAX_INLINE_AUDIO_B64:
        raise HTTPException(413, "audio too large")
    try:
        decoded = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(422, "invalid base64 audio") from exc
    if len(decoded) > MAX_INLINE_AUDIO_BYTES:
        raise HTTPException(413, "audio too large")
    if len(decoded) < 12 or decoded[:4] not in {b"RIFF", b"OggS", b"fLaC", b"ID3\x03", b"ID3\x04"}:
        raise HTTPException(422, "unsupported audio payload")
    if decoded[:4] == b"RIFF" and decoded[8:12] != b"WAVE":
        raise HTTPException(422, "unsupported audio payload")
    return decoded


def _audio_suffix(decoded: bytes) -> str:
    if decoded[:4] == b"RIFF":
        return ".wav"
    if decoded[:4] == b"OggS":
        return ".ogg"
    if decoded[:4] == b"fLaC":
        return ".flac"
    return ".mp3"


def _voice_for_language(voice: str, lang: str) -> str:
    """Return a valid voice matching the requested TTS language."""
    preset = DEFAULT_PRESETS.get(voice)
    if preset and preset.get("language") == lang:
        return voice
    base = voice.replace("_jp", "").replace("_soft", "").replace("_emo", "")
    if lang == "ja":
        for candidate in [f"{base}_jp", f"{base}_jp_emo", f"{base}_soft_jp", "lyta_jp_bright", "lyta_jp_emo", "lyta_jp"]:
            if candidate in DEFAULT_PRESETS:
                return candidate
        return "lyta_jp_bright" if "lyta_jp_bright" in DEFAULT_PRESETS else "lyta_bright"
    return "lyta_bright"


@app.post("/api/transcribe")
async def transcribe(audio: UploadFile = File(...), language: str = Form("ja")):
    try:
        audio_bytes = await audio.read()
        if len(audio_bytes) < 1000:
            return {"text": "", "status": "no_speech", "emotion": "neutral"}
        if len(audio_bytes) > 10 * 1024 * 1024:
            raise HTTPException(413, "audio too large (>10MB)")
        text = await core.stt.transcribe(audio_bytes, language=language)
        if not text:
            return {"text": "", "status": "no_speech", "emotion": "neutral"}
        return {"text": text, "status": "ok", "emotion": detect_emotion(text)}
    except HTTPException:
        raise
    except InvalidAudioError as e:
        raise HTTPException(422, str(e))
    except STTUnavailableError as e:
        raise HTTPException(503, str(e))
    except Exception as e:
        print(f"[LYTA] /api/transcribe error: {e}")
        raise HTTPException(500, "transcription failed") from None


@app.get("/")
def root():
    return FileResponse(HERE / "index.html")


@app.post("/api/chat")
async def chat(req: ChatRequest):
    prompt = req.prompt.strip()[:1000]
    if not prompt:
        raise HTTPException(400, "prompt is empty")
    voice = req.voice if req.voice in DEFAULT_PRESETS else "lyta_bright"
    model = req.model
    language = req.language or "en"
    tts_language = req.tts_language or language
    is_bilingual = (language == "en" and tts_language == "ja")

    lang = "bilingual" if is_bilingual else language
    result = await core.chat_async(prompt, model, lang, remember=req.remember)

    response = result["response"]
    tts_text = result["tts_text"]
    emotion = result["emotion"]
    audio_url = None
    used_voice = voice

    if req.use_mcp:
        try:
            detected = detect_emotion(response)
            tool_result = await mcp_call("emotion_analyze", {"text": response, "emotion": detected})
            if tool_result and "error" not in tool_result:
                response += f"\n\n[MCP] {tool_result}"
        except Exception as e:
            print(f"[LYTA] mcp chat error: {e}")

    if req.audio:
        audio_bytes = _decode_inline_audio(req.audio)
        out_path = OUTPUT_DIR / f"audio_{secrets.token_hex(8)}{_audio_suffix(audio_bytes)}"
        with open(out_path, "xb") as f:
            f.write(audio_bytes)
        return {"status": "success", "audio_url": f"/synth/{out_path.name}"}

    if req.tts:
        try:
            tts_lang = req.tts_language or language or "en"
            used_voice = _voice_for_language(req.voice, tts_lang)
            out = await core.tts.synthesize(
                tts_text,
                voice=used_voice,
                out_name=f"chat_{random.randint(10000, 99999)}.wav",
            )
            if out:
                audio_url = f"/synth/{Path(out).name}"
        except Exception as e:
            print(f"[LYTA] tts error: {e}")

    return {
        "response": response,
        "emotion": emotion,
        "audio_url": audio_url,
        "voice": used_voice,
        "tts_text": tts_text,
    }


@app.post("/api/chat_stream")
async def chat_stream(req: ChatRequest):
    prompt = req.prompt.strip()[:1000]
    if not prompt:
        raise HTTPException(400, "prompt is empty")
    model = req.model
    language = req.language or "en"
    tts_language = req.tts_language or language
    is_bilingual = (language == "en" and tts_language == "ja")
    if req.remember:
        core.memory.add("user", prompt)
        core.memory.maybe_summarize(lambda transcript: core.llm.summarize(transcript, model))

    def event_generator():
        full = []
        stream_language = "bilingual" if is_bilingual else language
        for chunk in core.llm.stream(core._build_prompt(prompt), model, stream_language):
            full.append(chunk)
            yield f"data: {json.dumps({'chunk': chunk})}\n\n"
        full_text = "".join(full)
        if is_bilingual:
            english_text, japanese_text = parse_bilingual_response(full_text)
            if not japanese_text and english_text:
                japanese_text = core.llm.translate_to_japanese(english_text, model)
            display_text = format_response(english_text, "en")
            tts_text = format_response(japanese_text, "ja")
        else:
            display_text = format_response(full_text, language)
            tts_text = display_text
        if req.remember:
            core.memory.add("assistant", display_text)
        yield f"data: {json.dumps({'done': True, 'response': display_text, 'tts_text': tts_text, 'emotion': detect_emotion(display_text)})}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/listen")
async def listen(req: ListenRequest):
    try:
        text = await core.stt.listen(duration=req.duration, language=req.language)
        if not text:
            return {"text": "", "status": "no_speech", "emotion": "neutral"}
        return {"text": text, "status": "ok", "emotion": detect_emotion(text)}
    except Exception as e:
        print(f"[LYTA] /api/listen error: {e}")
        raise HTTPException(500, "speech recognition failed") from None


@app.get("/api/tts_stats")
async def tts_stats():
    return core.tts.stats()


@app.post("/api/tts_prune")
async def tts_prune():
    core.tts.prune_cache()
    return {"status": "pruned"}


@app.post("/api/speak")
async def speak(req: SpeakRequest):
    text = req.text.strip()[:500]
    if not text:
        raise HTTPException(400, "text is empty")
    voice = req.voice if req.voice in DEFAULT_PRESETS else "lyta_bright"
    if req.language == "ja" or _has_japanese(text):
        if "_jp" not in voice:
            voice = voice + "_jp"
        if voice not in DEFAULT_PRESETS:
            voice = "lyta_jp_bright"
    if req.backend not in {"system", "edge", "reference", "kokoro"}:
        raise HTTPException(400, "unsupported synthesis backend")
    try:
        out = await core.tts.synthesize(
            text,
            voice=voice,
            out_name=f"web_{random.randint(10000, 99999)}.wav",
            backend=req.backend,
        )
        if not out:
            raise HTTPException(500, "synthesis failed")
        metadata = core.tts.metadata_for(out)
        return {
            "status": "success",
            "text": text,
            "voice": voice,
            "audio_url": f"/synth/{Path(out).name}",
            "tts": metadata,
        }
    except HTTPException:
        raise
    except Exception as exc:
        LOGGER.warning("local synthesis request failed (%s)", type(exc).__name__)
        raise HTTPException(500, "synthesis failed") from None


@app.post("/api/emotion")
async def emotion(req: EmotionRequest):
    text = req.text.strip()[:500]
    if not text:
        raise HTTPException(400, "text is empty")
    return {"emotion": detect_emotion(text), "text": text}


@app.post("/api/mcp/tools")
async def mcp_tools():
    try:
        return {"tools": await mcp_list()}
    except Exception as exc:
        LOGGER.warning("local tool listing failed (%s)", type(exc).__name__)
        raise HTTPException(500, "tool listing failed") from None


@app.post("/api/mcp/call")
async def mcp_call_endpoint(req: MCPRequest):
    try:
        result = await mcp_call(req.tool, req.arguments)
        return {"result": result}
    except Exception as exc:
        LOGGER.warning("local tool call failed (%s)", type(exc).__name__)
        raise HTTPException(500, "tool call failed") from None


@app.get("/api/models")
async def models():
    return {"models": core.llm.list_models(), "default": "qwen2.5:3b-instruct"}


@app.get("/api/tts_voices")
async def tts_voices():
    return {
        "voices": {
            name: {
                "language": cfg.get("language", "en"),
                "rate": cfg.get("rate", 200),
                "label": "character-inspired local system voice",
                "default_backend": "system",
            }
            for name, cfg in DEFAULT_PRESETS.items()
        }
    }


@app.get("/api/voices")
async def voices_alias():
    return {"voices": list(DEFAULT_PRESETS.keys())}


@app.post("/api/voice_to_voice")
async def voice_to_voice(
    audio: UploadFile = File(...),
    model: str = Form("qwen2.5:3b-instruct"),
    language: str = Form("en"),
    voice: str = Form("lyta_bright"),
    remember: bool = Form(True),
    tts_language: Optional[str] = Form(None),
):
    audio_bytes = await audio.read()
    if len(audio_bytes) < 1000:
        raise HTTPException(400, "audio too short")
    try:
        text = await core.stt.transcribe(audio_bytes, language=language)
    except InvalidAudioError as e:
        raise HTTPException(422, str(e))
    except STTUnavailableError as e:
        raise HTTPException(503, str(e))
    if not text:
        return {"text": "", "response": "", "emotion": "neutral", "audio_url": None, "voice": voice}

    if remember:
        core.memory.add("user", text)
        core.memory.maybe_summarize(lambda transcript: core.llm.summarize(transcript, model))

    llm_language = tts_language or language
    result = await core.chat_async(text, model, llm_language, remember=remember)
    response = result["response"]
    emotion = result["emotion"]

    audio_url = None
    used_voice = voice
    try:
        tts_lang = tts_language or language or "en"
        used_voice = _voice_for_language(voice, tts_lang)
        out = await core.tts.synthesize(
            response,
            voice=used_voice,
            out_name=f"v2v_{random.randint(10000, 99999)}.wav",
        )
        if out:
            audio_url = f"/synth/{Path(out).name}"
    except Exception as e:
        print(f"[LYTA] v2v tts error: {e}")

    return {"text": text, "response": response, "emotion": emotion, "audio_url": audio_url, "voice": used_voice}


@app.get("/api/health")
async def health():
    h = core.health()
    h["ollama"] = bool(core.llm.list_models())
    h["sigil"] = "LYTA-TTS-LOCAL-v1"
    h["tts_stats"] = core.tts.stats()
    h["synth_files"] = len(list(OUTPUT_DIR.iterdir()))
    return h


@app.get("/api/stats")
async def stats():
    process = psutil.Process(os.getpid())
    memory_info = process.memory_info()
    return {
        "uptime": time.time() - START_TIME,
        "memory_bytes": memory_info.rss,
        "memory_mb": round(memory_info.rss / 1024 / 1024, 2),
        "cpu_percent": process.cpu_percent(interval=0.1),
        "threads": process.num_threads(),
        "tts": core.tts.stats(),
        "synth_files": len(list(OUTPUT_DIR.iterdir())),
        "memory_rows": core.memory.count(),
    }


@app.get("/api/memory")
def memory():
    return {"memory": [{"role": r, "content": c} for r, c in core.memory.get(limit=50)]}


@app.post("/api/memory/clear")
def clear_mem():
    core.memory.clear()
    return {"status": "cleared"}


app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
app.mount("/synth", StaticFiles(directory=OUTPUT_DIR), name="synth")
app.mount("/assets", StaticFiles(directory=HERE / "assets"), name="assets")



