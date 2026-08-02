"""faster-whisper STT engine with ffmpeg conversion and audio preprocessing."""
import io
import gc
import os
import shutil
import tempfile
import threading
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Optional

import numpy as np
import sounddevice as sd

try:
    import faster_whisper as _fast_whisper
except Exception:
    _fast_whisper = None

from .config import MAX_STT_JOBS, HERE, find_ffmpeg


class STTUnavailableError(RuntimeError):
    """The local transcription model cannot serve a request."""


class InvalidAudioError(ValueError):
    """Uploaded bytes cannot be decoded as audio."""


class WhisperEngine:
    """Lazily-loaded faster-whisper STT with VAD + preprocessing."""

    def __init__(self, model_name: str = "small"):
        self.model_name = model_name
        self._model = None
        self._load_lock = threading.Lock()
        self._loading = False
        self._closed = False
        self._load_thread = None
        self._executor = ThreadPoolExecutor(max_workers=MAX_STT_JOBS, thread_name_prefix="stt")
        self._load_model()

    def _load_model(self):
        if self._closed or self._loading or _fast_whisper is None:
            return
        self._loading = True
        def _load():
            try:
                # Hugging Face progress bars otherwise create a multiprocessing
                # RLock on macOS. A thread lock avoids leaked launchd semaphores.
                try:
                    from tqdm import tqdm
                    tqdm.set_lock(threading.RLock())
                except Exception:
                    pass
                model = _fast_whisper.WhisperModel(
                    self.model_name,
                    device="cpu",
                    compute_type="int8",
                    download_root=str(HERE / "models"),
                    local_files_only=False,
                )
                if not self._closed:
                    self._model = model
                    print(f"[WhisperEngine] model '{self.model_name}' loaded")
            except Exception as e:
                print(f"[WhisperEngine] load failed: {e}")
            finally:
                self._loading = False
        self._load_thread = threading.Thread(target=_load, daemon=True, name="stt-model-loader")
        self._load_thread.start()

    def _wait_for_model(self, timeout: float = 180) -> bool:
        start = time.time()
        while time.time() - start < timeout:
            if self._model is not None:
                return True
            if not self._loading:
                break
            time.sleep(0.2)
        return self._model is not None

    def _convert_to_wav(self, audio_bytes: bytes) -> Optional[bytes]:
        if not audio_bytes:
            raise InvalidAudioError("audio is empty")
        with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as fin:
            fin.write(audio_bytes)
            in_path = fin.name
        out_path = in_path.replace(".webm", "_16k.wav")
        try:
            ffmpeg = find_ffmpeg()
            if not (shutil.which(ffmpeg) or os.access(ffmpeg, os.X_OK) or os.path.exists(ffmpeg)):
                raise STTUnavailableError("ffmpeg is not installed")
            cmd = [
                ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", in_path,
                "-ar", "16000", "-ac", "1", "-sample_fmt", "s16", out_path,
            ]
            import subprocess
            subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=60)
            with open(out_path, "rb") as f:
                return f.read()
        except STTUnavailableError:
            raise
        except Exception as e:
            print(f"[WhisperEngine] ffmpeg convert error: {e}")
            raise InvalidAudioError("audio could not be decoded") from e
        finally:
            try:
                os.remove(in_path)
                if os.path.exists(out_path):
                    os.remove(out_path)
            except Exception:
                pass

    @staticmethod
    def _pcm_to_wav(audio: np.ndarray, sample_rate: int = 16000) -> bytes:
        """Wrap microphone PCM in a real WAV container before transcription."""
        output = io.BytesIO()
        with wave.open(output, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(sample_rate)
            wav.writeframes(np.asarray(audio, dtype=np.int16).tobytes())
        return output.getvalue()

    @staticmethod
    def _is_silent_wav(wav_bytes: bytes, threshold: float = 0.002) -> bool:
        """Reject deterministic near-silence before Whisper can hallucinate."""
        try:
            with wave.open(io.BytesIO(wav_bytes), "rb") as wav:
                width = wav.getsampwidth()
                raw = wav.readframes(wav.getnframes())
            if not raw:
                return True
            dtypes = {1: np.uint8, 2: np.int16, 4: np.int32}
            dtype = dtypes.get(width)
            if dtype is None:
                return False
            samples = np.frombuffer(raw, dtype=dtype).astype(np.float64)
            if width == 1:
                samples -= 128.0
            peak = float(2 ** (8 * width - 1))
            rms = float(np.sqrt(np.mean(np.square(samples)))) / peak
            return rms < threshold
        except (wave.Error, EOFError, ValueError):
            return False

    def _transcribe_sync(self, audio_bytes: bytes, language: Optional[str]) -> str:
        wav_bytes = self._convert_to_wav(audio_bytes)
        if self._is_silent_wav(wav_bytes):
            return ""
        if not self._wait_for_model():
            raise STTUnavailableError("Whisper model is unavailable")
        tmp = Path(HERE / "models" / f"stt_tmp_{threading.current_thread().ident}_{int(time.time()*1000)}.wav")
        tmp.parent.mkdir(exist_ok=True)
        try:
            with open(tmp, "wb") as f:
                f.write(wav_bytes)
            segments, _ = self._model.transcribe(
                str(tmp),
                language=language,
                task="transcribe",
                vad_filter=True,
                vad_parameters=dict(min_silence_duration_ms=300),
                beam_size=5,
                best_of=5,
                condition_on_previous_text=False,
            )
            return " ".join(s.text.strip() for s in segments).strip()
        except Exception as e:
            print(f"[WhisperEngine] transcribe error: {e}")
            raise STTUnavailableError("Whisper transcription failed") from e
        finally:
            try:
                tmp.unlink(missing_ok=True)
            except Exception:
                pass

    def _listen_sync(self, duration: int, language: Optional[str]) -> str:
        try:
            device = sd.default.device[0]
        except Exception:
            device = None
        if device is None:
            devices = sd.query_devices()
            for i, d in enumerate(devices):
                if d.get("max_input_channels", 0) > 0:
                    device = i
                    break
        if device is None:
            raise RuntimeError("No microphone found")
        sd.default.device = device
        sample_rate = 16000
        frames = int(duration * sample_rate)
        audio = sd.rec(frames, samplerate=sample_rate, channels=1, dtype="int16", device=device)
        sd.wait()
        wav_bytes = self._pcm_to_wav(audio, sample_rate)
        return self._transcribe_sync(wav_bytes, language=language)

    async def transcribe(self, audio_bytes: bytes, language: Optional[str] = None) -> str:
        loop = __import__("asyncio").get_running_loop()
        return await loop.run_in_executor(self._executor, self._transcribe_sync, audio_bytes, language)

    async def listen(self, duration: int = 5, language: Optional[str] = None) -> str:
        loop = __import__("asyncio").get_running_loop()
        return await loop.run_in_executor(self._executor, self._listen_sync, duration, language)

    def close(self):
        """Release workers and the native Whisper model during app shutdown."""
        if self._closed:
            return
        self._closed = True
        if self._load_thread and self._load_thread.is_alive():
            self._load_thread.join(timeout=10)
        self._executor.shutdown(wait=True, cancel_futures=True)
        self._model = None
        gc.collect()
