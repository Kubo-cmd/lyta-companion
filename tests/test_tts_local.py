from __future__ import annotations

import asyncio
import base64
import hashlib
import os
import subprocess
import tempfile
import unittest
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

from fastapi import HTTPException
from starlette.requests import Request

from lyta_core import tts
from lyta_core import api
from lyta_core.core import LytaCore


class LocalTTSTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.pop("LYTA_ALLOW_NETWORK_TTS", None)
        cls.engine = tts.TTSEngine()

    @classmethod
    def tearDownClass(cls):
        cls.engine.close()

    def test_cache_key_is_stable_and_private(self):
        text = "sensitive punctuation: / ? #"
        cfg = tts.DEFAULT_PRESETS["lyta_bright"]
        key_one = tts._cache_key(text, "lyta_bright", "system", cfg)
        key_two = tts._cache_key(text, "lyta_bright", "system", cfg)
        self.assertEqual(key_one, key_two)
        self.assertRegex(key_one, r"^[0-9a-f]{64}$")
        self.assertNotIn("sensitive", key_one)
        other = tts._cache_key(text, "lyta_bright", "edge", cfg)
        self.assertNotEqual(key_one, other)

    def test_output_path_rejects_traversal(self):
        for name in ["../escape.wav", "/tmp/escape.wav", "bad:name.wav", "not-wave.mp3"]:
            with self.assertRaises(tts.TTSError):
                tts._safe_output_path(name)

    def test_malformed_wav_rejected(self):
        with tempfile.TemporaryDirectory() as root:
            bad = Path(root) / "bad.wav"
            bad.write_bytes(b"not a wave")
            with self.assertRaises(tts.TTSError):
                tts.validate_wav(bad)

    def test_timeout_is_bounded_and_sanitized(self):
        with mock.patch.object(tts.subprocess, "run", side_effect=subprocess.TimeoutExpired(["probe"], 1)):
            with self.assertRaisesRegex(tts.TTSError, "timed out"):
                tts._run(["probe"])

    def test_reference_adapter_fails_closed(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            for key in ["LYTA_ENABLE_REFERENCE_TTS", "LYTA_REFERENCE_AUDIO", "LYTA_ACOUSTIC_WEIGHTS", "LYTA_SEMANTIC_WEIGHTS", "LYTA_REFERENCE_PROVENANCE"]:
                os.environ.pop(key, None)
            self.assertFalse(tts.reference_adapter_status()["available"])
            with self.assertRaises(tts.TTSError):
                self.engine._synth_sync("hello", "lyta_bright", "reference_gate.wav", "reference")

    def test_network_backend_requires_explicit_opt_in(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("LYTA_ALLOW_NETWORK_TTS", None)
            with tempfile.TemporaryDirectory() as root:
                with self.assertRaisesRegex(tts.TTSError, "non-local synthesis is disabled"):
                    tts._network_speak("hello", tts.DEFAULT_PRESETS["lyta_bright"], Path(root), Path(root) / "out.wav")

    def test_local_synthesis_produces_real_wav(self):
        out = self.engine._synth_sync("Local character inspired voice is ready.", "lyta_bright", "local_verified_en.wav", "system")
        self.assertIsNotNone(out)
        metadata = tts.validate_wav(Path(out))
        self.assertGreater(metadata["frames"], 0)
        details = self.engine.metadata_for(str(out))
        self.assertIn(details["backend"], {"system", "kokoro"})
        self.assertFalse(details["network_used"])
        self.assertTrue(details["character_inspired"])

    def test_windows_system_lane_uses_environment_not_command_text(self):
        captured = {}

        def fake_run(command, *, env=None):
            captured["command"] = command
            captured["env"] = env
            out = Path(env["LYTA_SAPI_OUT"])
            with wave.open(str(out), "wb") as audio:
                audio.setnchannels(1)
                audio.setsampwidth(2)
                audio.setframerate(16000)
                audio.writeframes(b"\x00\x00" * 160)

        with tempfile.TemporaryDirectory() as root, mock.patch.object(tts.sys, "platform", "win32"), mock.patch.object(tts, "_run", side_effect=fake_run):
            out = Path(root) / "out.wav"
            details = tts._system_speak("private synthesis text", tts.DEFAULT_PRESETS["lyta_bright"], Path(root), out)
        self.assertEqual(details["engine"], "windows-sapi")
        self.assertNotIn("private synthesis text", " ".join(captured["command"]))
        self.assertEqual(captured["env"]["LYTA_SAPI_TEXT"], "private synthesis text")

    def test_concurrent_jobs_are_distinct_and_clean(self):
        jobs = [
            ("First local concurrency phrase.", "concurrent_one.wav"),
            ("Second local concurrency phrase with different words.", "concurrent_two.wav"),
        ]
        with ThreadPoolExecutor(max_workers=2) as pool:
            paths = list(pool.map(lambda item: self.engine._synth_sync(item[0], "lyta_bright", item[1], "system"), jobs))
        self.assertEqual(len(set(paths)), 2)
        digests = []
        for path in paths:
            tts.validate_wav(Path(path))
            digests.append(hashlib.sha256(Path(path).read_bytes()).hexdigest())
        self.assertEqual(len(set(digests)), 2)
        self.assertEqual(list(tts.OUTPUT_DIR.glob(".tts-job-*")), [])


class LocalAPIControlsTests(unittest.IsolatedAsyncioTestCase):
    def test_base64_validation_and_bounds(self):
        with self.assertRaises(HTTPException) as invalid:
            api._decode_inline_audio("not-base64!")
        self.assertEqual(invalid.exception.status_code, 422)
        with self.assertRaises(HTTPException) as oversized:
            api._decode_inline_audio("A" * (api.MAX_INLINE_AUDIO_B64 + 1))
        self.assertEqual(oversized.exception.status_code, 413)
        fake = base64.b64encode(b"RIFF" + b"\x00" * 4 + b"NOPE" + b"\x00" * 32).decode()
        with self.assertRaises(HTTPException) as malformed:
            api._decode_inline_audio(fake)
        self.assertEqual(malformed.exception.status_code, 422)

    def test_cors_is_loopback_only_without_credentials(self):
        middleware = next(item for item in api.app.user_middleware if item.cls.__name__ == "CORSMiddleware")
        options = middleware.kwargs
        self.assertNotIn("*", options["allow_origins"])
        self.assertFalse(options["allow_credentials"])
        self.assertIn("127\\.0\\.0\\.1", options["allow_origin_regex"])

    async def test_global_error_is_sanitized(self):
        scope = {"type": "http", "method": "GET", "path": "/probe", "headers": [], "query_string": b"", "server": ("127.0.0.1", 8000), "client": ("127.0.0.1", 1), "scheme": "http"}
        response = await api.global_exception_handler(Request(scope), RuntimeError("private path /tmp/internal and command details"))
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.body, b'{"detail":"internal service error"}')
        self.assertNotIn(b"/tmp/internal", response.body)

    async def test_speak_default_is_local_and_metadata_is_truthful(self):
        response = await api.speak(api.SpeakRequest(text="Local endpoint verification.", voice="lyta_bright"))
        self.assertIn(response["tts"]["backend"], {"system", "kokoro"})
        self.assertFalse(response["tts"]["network_used"])
        self.assertTrue(response["tts"]["character_inspired"])

    async def test_speak_network_request_fails_without_opt_in(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("LYTA_ALLOW_NETWORK_TTS", None)
            with self.assertRaises(HTTPException) as failure:
                await api.speak(api.SpeakRequest(text="No network fallback.", backend="edge"))
            self.assertEqual(failure.exception.status_code, 500)
            self.assertEqual(failure.exception.detail, "synthesis failed")

    async def test_core_output_name_is_stable_and_voice_scoped(self):
        class FakeTTS:
            async def synthesize(self, text, voice, out_name):
                return out_name

        marker = object()
        core = LytaCore(llm=marker, stt=marker, tts=FakeTTS(), memory=marker)
        first = await core.synthesize("Stable local artifact.", "lyta_bright")
        second = await core.synthesize("Stable local artifact.", "lyta_bright")
        other = await core.synthesize("Stable local artifact.", "lyta_jp_bright")
        self.assertEqual(first, second)
        self.assertNotEqual(first, other)
        self.assertRegex(first, r"^lyta_[0-9a-f]{16}\.wav$")


if __name__ == "__main__":
    unittest.main()
