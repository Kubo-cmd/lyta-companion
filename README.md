# LYTA Companion

**A fully local AI companion with a Live2D face, a neural voice, and webcam face-driving — no cloud, no accounts, no telemetry.**

LYTA runs entirely on your machine: a local LLM (via [Ollama](https://ollama.com)) holds the conversation, the [Kokoro-82M](https://github.com/hexgrad/Kokoro-82M) MLX model synthesizes her voice, and [MediaPipe](https://github.com/google-ai-edge/mediapipe) face tracking lets your webcam drive the avatar in real time. Camera frames and chat never leave the device.

![LYTA live face-drive](docs/screenshot.png)

## Features

- **Live2D avatar** — smooth Cubism rendering with idle motion, blinking, mouse-follow gaze, and emotion expressions.
- **Face-driving** — turn your head, blink, and open your mouth; LYTA mirrors you (📷 FACE toggle). Processing is 100% on-device.
- **Neural voice** — Kokoro-82M on Apple Silicon via MLX (~82M params, 24 kHz), with automatic fallback to the OS system voice. Japanese presets use macOS Kyoko.
- **Lip-synced speech** — mouth movement follows the actual audio levels; TTS lip-sync always wins over face-drive mouth tracking while she speaks.
- **Local brain** — any Ollama chat model (default `qwen2.5:3b-instruct`); persistent per-user memory stored in a local SQLite database.
- **Multiple avatar modes** — Live2D, static image, and 3D, switchable in one click.
- **Kokoro voice presets** — bright English and Japanese voices via `lyta_bright`, `lyta_jp_bright`, `lyta_jp_emo`.

## Quick start

### Requirements

- macOS on Apple Silicon (for the MLX voice backend; the system-voice fallback works anywhere)
- Python 3.11+
- [Ollama](https://ollama.com) running locally with a chat model, e.g. `ollama pull qwen2.5:3b-instruct`
- `git`, `curl`, and `npm` (only used once by the asset fetch script)

### Install

```bash
git clone https://github.com/Kubo-cmd/lyta-companion.git
cd lyta-companion

# Fetch third-party runtime assets (Hiyori sample model + MediaPipe) — pinned versions
./scripts/fetch_assets.sh

# Python environment
python3.11 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

### Run

```bash
LYTA_PORT=18080 .venv/bin/python lyta_server.py
```

Open <http://127.0.0.1:18080/> in your browser. Grant camera access when prompted if you want to try face-driving (optional).

### Verify the voice stack

```bash
.venv/bin/python scripts/kokoro_proof.py   # writes kokoro_proof.wav
.venv/bin/python -m pytest tests/ -q       # TTS test suite (15 tests)
```

## Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `LYTA_PORT` | `8080` | HTTP port |
| `LYTA_TTS_BACKEND` | `kokoro` (English) | Set to `system` to disable Kokoro and use OS voices only |
| `LYTA_KOKORO_MODEL` | `mlx-community/Kokoro-82M-bf16` | Kokoro model on Hugging Face |
| `LYTA_KOKORO_VOICE` | `af_heart` | Kokoro voice shard |
| `LYTA_KOKORO_SPEED` | `1.05` | Speech rate |
| `LYTA_ALLOW_NETWORK_TTS` | unset | Explicit opt-in required before any network TTS backend may run |

## How it works

```
Browser (index.html + static/)
  ├─ lyta_live2d.js   Cubism engine: expressions, lip-sync, face-pose override
  ├─ lyta_face.js     MediaPipe FaceLandmarker → pose {yaw, pitch, eyes, mouth}
  └─ widget.js        chat UI, audio analyser lip-sync, avatar modes
        │  HTTP /api/chat, /api/speak (localhost only)
Python (lyta_server.py → lyta_core/)
  ├─ llm.py           Ollama client + LYTA persona prompts
  ├─ tts.py           Kokoro MLX backend, system-voice fallback, WAV cache
  ├─ core.py          conversation orchestration + memory
  └─ api.py           FastAPI routes
```

**Face-drive precedence:** mouse/idle animation runs first; a fresh webcam pose (< 1.5 s old) then overrides head/eye parameters with smoothing. While LYTA is speaking, audio-driven lip-sync takes priority for the mouth.

**Voice routing:** English requests go to Kokoro by default and fall back to the OS voice on any failure (`fallback_from` is recorded in metadata). Japanese presets stay on system voices. All synthesis is local unless `LYTA_ALLOW_NETWORK_TTS` is explicitly set.

## Project layout

```
index.html                  Widget page (served at /)
lyta_server.py              Server entrypoint
lyta_core/                  LLM, TTS, STT, memory, API
static/
  lyta_live2d.js            Live2D engine integration
  lyta_face.js              MediaPipe face driver
  widget.js / widget.css    Chat widget
  cubism-sdk/               Cubism SDK for Web (see THIRD_PARTY_NOTICES.md)
  vendor/mediapipe/         Fetched by scripts/fetch_assets.sh (not in git)
  models/hiyori/            Fetched by scripts/fetch_assets.sh (not in git)
scripts/
  fetch_assets.sh           One-time pinned asset download
  kokoro_proof.py           Standalone Kokoro smoke test
tests/                      pytest suite (TTS local-only guarantees)
assets/                     Original LYTA artwork (MIT, this repo)
```

## Privacy

Everything runs on `127.0.0.1`. There is no telemetry, no analytics, and no external service required: chat (Ollama), speech (Kokoro/system), and face tracking (MediaPipe) are all local. The only network use is the one-time asset/model download during setup, plus whatever your local Ollama setup does. Memory is stored in `lyta_memory.sqlite` next to the server and is git-ignored.

## Third-party software

LYTA Companion's own code is MIT-licensed (see `LICENSE`). Third-party components keep their own licenses — see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). In short: Cubism SDK for Web and the Hiyori sample model are © Live2D Inc. under the Live2D Proprietary Software License; MediaPipe is Apache-2.0; Kokoro-82M weights are under their upstream license.

## Troubleshooting

- **Avatar doesn't load after a fresh clone:** run `./scripts/fetch_assets.sh` once (fetches the Hiyori model and MediaPipe runtime), then hard-refresh the page.
- **FACE toggle says “Camera unavailable”:** allow camera permission for your browser on this site, and make sure no other app is using the camera exclusively.
- **Replies are missing:** make sure Ollama is running (`ollama serve`) and the default model is pulled (`ollama pull qwen2.5:3b-instruct`).
- **Voice falls back to system voice:** check the `/api/speak` response metadata (`fallback_from: kokoro`); the server log shows the underlying error. `LYTA_TTS_BACKEND=system` forces the OS voice.

## License

MIT for this project's original code and artwork — see [`LICENSE`](LICENSE). Third-party notices in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
