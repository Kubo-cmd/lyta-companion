# Companion Audit — Device, MikuCompanion, Hakko Pipeline, Animates
Date: 2026-12-08 · Device: MacBook Pro (Mac14,9), Apple M2 Pro 10-core / 16-core GPU (Metal 4), 16 GB RAM, macOS 27.2.1, ~196 GiB free disk, FaceTime HD camera.
Tools present: ffmpeg 9.1, node v22.23.5, Xcode/swift, Ollama (gemma2:9b 5.4 GB, qwen2.5-coder:7b 4.7 GB).

## What Animates.app actually is (installed-bundle inspection, metadata only)
- Native Swift shell `inc.animation.AniClaw` v1.2.1 (31 MB arm64 binary) + **Unity** RenderHelper (GameAssembly 219 MB IL2CPP): characters/scenes are Unity Addressables bundles (per-character scene+asset bundles, e.g. nixie/yuki ~45/37 MB).
- On-device **PocketVQE CoreML model** (`pocket-vqe-v1.2-coreml-t1-fp32-cpu`, 5 MB) = neural voice enhancement for mic audio.
- Brain is **cloud**: `API_URL=https://api.animates.ai`; plus RevenueCat paywall, Sentry, PostHog, Sparkle updates, Google/Apple sign-in.
- Permissions reveal features: camera "drive your avatar with your face", mic voice chat, audio capture BPM-matched dance, screen-capture reacting to focused window title.
- Takeaway: "Animates quality" = expressive rendered avatar + face tracking + lip-sync/gesture + dance + clean voice + polished native UI — with a cloud LLM we intentionally replace locally.
- We will NOT copy Animates' code/assets (proprietary). We rebuild the same *innards* with our own stack.

## MikuCompanion state (ran live 2026-12-08)
Stack: FastAPI/uvicorn (`lyta_server.py`, port via LYTA_PORT), `lyta_core/` (api 475L, llm, core, memory sqlite, stt faster-whisper-small already downloaded 464 MB, tts, emotion, mcp_client), `static/widget.js` (1148L) + miku_widget.html, GPT-SoVITS code vendored, Cubism Web SDK + Hiyori Live2D sample model bundled in static/.
Verified working after fixes: GET / (200), /api/health (Ollama true, memory rows persist), /api/speak (macOS `say` backends, 1.8 s audio clip in 1.4 s), /api/chat (Ollama).

### Bugs found & FIXED 2026-12-08
1. **No uvicorn in any existing env** → installed `uvicorn faster-whisper soundfile` into `sovits_venv` (the env that already held FastAPI et al.).
2. **Default model `qwen2.5:3b-instruct` not installed** → Ollama 404 → CLI fallback hung 120 s (ollama pull) → canned fallback echoed the raw prompt transcript (`I'm here. I heard you about user: hi...`). Fixed:
   - api.py defaults (3 sites) → `gemma2:9b`.
   - `LLMClient._resolve_model()` in llm.py: requested model used only if installed, else gemma2:9b/qwen2.5-coder:7b/installed[0]; wired into `_generate_http` and `_stream`.
   - CLI fallback: installed-only guard + timeout 120 s → 25 s; HTTP non-stream timeout 120 → 60 s.
   - Canned fallback no longer echoes prompt.
   Retest: chat 2m00s garbled → **18 s cold / 6 s warm, in-character** ("My lucky number is 39! ufufu…").
Server now running: `LYTA_PORT=18080 ./sovits_venv/bin/python lyta_server.py` (background proc_a601a62bb963 in launching session; .lyta_port updated).

### Remaining known defects (next work)
- **Double greeting** on load (two MIKU bubbles same timestamp — double-trigger in widget.js/core).
- **Static PNG avatar** on main page; Live2D (Hiyori + Cubism SDK + hakko-live2d Vue components) is bundled but **not wired** into miku_widget/widget.js. No lip-sync, no face tracking, no expressions/motions yet.
- **Layout clipping** at small window sizes (avatar tabs cut, title-bar artifact) — CSS min-size/responsive fix.
- **Emotion detection shallow** (`emotion.py` 18 lines; replies tagged neutral/confused) — needs real mapping LLM-emotion → expressions/motions.
- **GPT-SoVITS weights absent** (`pretrained_models/` empty; reference adapter disabled) → TTS is macOS `say` caricature voices ("character-inspired"), not cloned voice. Options: Kokoro-82M (fast, expressive, local) or actually installing GPT-SoVITS weights (heavier, CPU-slow).
- STT path exists (faster-whisper-small) but mic/VAD UX in widget is WebSpeech-first with whisper fallback — test on device.

## hakko-model-pipeline state
Blueprint + `curate_data.py` only (36 KB total). Phases 3–4 (QLoRA training, Ollama registration) **not built**.
Defects: script hardcodes `/Users/test/hakkoai/...` (actual folder is `hakko-model-pipeline`); corpus is the 4-line seed sample (incl. spam + keyboard-mash lines that the current filters actually PASS). Persona fine-tune is a later side-quest; companion persona already works via system prompt. Fix paths + real corpus (companion chat logs) before any training.

## Route to Animates-class quality, locally ($0, this device)
Phase 1 — **Live avatar**: wire Cubism Hiyori into the widget (replace static PNG): idle blink/breath (SDK effects already bundled), emotion→expression + motion triggers (Hiyori motions m01–m10), **lip-sync** from TTS audio (WebAudio analyser already used for mic VAD in widget.js), gaze/head sway. Fixes double-greeting + clipping.
Phase 2 — **Face driving**: MediaPipe FaceLandmarker (local JS) webcam → head pose + eye/mouth params on the avatar ("drive your avatar with your face" parity). Background scenes: original gradient/glow canvas (own art).
Phase 3 — **Voice**: evaluate Kokoro (82M, MLX/CoreML-friendly, fast on M2) vs GPT-SoVITS full install; sentence-chunked streaming TTS so first audio < ~1 s; optional PocketVQE-class denoise via CoreML (own model, e.g. DeepFilterNet) for mic input.
Phase 4 — **Persona/memory**: richer emotion tagging, memory summaries (already scaffolded: MEMORY_SUMMARY_THRESHOLD=60), optional hakko LoRA later.
Phase 5 — **Native shell** (optional): wrap in WKWebView Swift app (transparent overlay pet mode) — `hakko-live2d-pet.js` suggests this was already the intent.
Device fit: Live2D web + gemma2:9b + whisper-small + Kokoro all run comfortably in 16 GB alongside Hermes; target streaming chat + chunked TTS keeps perceived latency Animates-like.

## IP notes
Hiyori is Cubism's sample model (personal/local use OK; redistribution has terms). Miku artwork carries the existing Crypton attribution in UI. Animates assets are not reused.

## Update — Live2D Phase 1 DONE (2026-12-08, verified live)
- Cubism SDK wired into widget (`static/lyta_live2d.js`, Hiyori model, `?v=20`): idle blink/breath/sway via SDK effects, tap motions (TapBody), emotion expressions (happy/sad/angular/surprised/shy), mouse-follow gaze/head (ParamAngleX ±30 proven).
- Lip-sync: widget `playAudio` analyser → `LYTALive2D.setAudioLevel` + `setTalking`; loop smoothing + synthetic fallback when silent; ParamMouthOpenY proven tracking 0.85↔0. Mouth-open param needs `_model.update()` after `saveParameters()` — engine orders this correctly.
- Bust framing in circle: model matrix scale 3.0, ty -0.8 (head clear of speech bubble, crop at waist). NOTE: headless harness tab throttles RAF, so animation was proven by stepping `update()` manually (userTime 9.6s/600f, blink min eye = 0) — same code path as RAF loop.
- Double-greeting fixed: removed hardcoded HTML greeting (flash), dedupe consecutive rows in `loadMemory`, cleaned corrupted memory row 40 (embedded transcript echo) in `lyta_memory.sqlite`.
- Layout: avatar circle 240→216px (container 216→192px), mode row `flex-shrink:0`, toggles `white-space:nowrap` — LIVE2D/MIKU/HAKKO/3D tabs now fully visible at small window heights (row bottom 285 < input top 311).
- Echo (parrot) default OFF: AI chat is now first-run default; Echo toggle re-enables read-back mode. End-to-end UI test: message → gemma2:9b reply "Hello, Producer!" → TTS playback (talking flag seen) → lip-sync → memory persisted.
- hakko-model-pipeline: `curate_data.py` paths now script-relative (`data/raw`, `data/curated`); runs from any cwd (4 clean docs). Training phases still not built (later side-quest).
- Still TODO: Phase 2 face-driving (MediaPipe), Phase 3 voice upgrade (Kokoro eval; GPT-SoVITS weights not downloaded), custom Live2D model beyond Hiyori sample.

## Update — Phase 3 voice DONE (2026-12-08, verified live)
- Kokoro-82M (bf16) via MLX-Audio 0.6.10 + misaki[en] in `sovits_venv`; model `mlx-community/Kokoro-82M-bf16`, voice `af_heart`, peak-normalized to 0.9.
- New `kokoro` backend in `lyta_core/tts.py` (`_kokoro_speak`, lazy singleton model). English `system` requests resolve to Kokoro by default; any Kokoro failure falls back to macOS `say` with `fallback_from` metadata. Japanese presets stay on system voices (Kokoro MLX pipeline is English-only here).
- Knobs: `LYTA_TTS_BACKEND=system` disables Kokoro; `LYTA_KOKORO_VOICE`, `LYTA_KOKORO_SPEED`, `LYTA_KOKORO_MODEL` override voice/model.
- Proof: engine test 7.0s audio / 6.5s cold (model load), cache hits instant; HTTP `/api/speak` returned `engine: kokoro-mlx` (4.4s, 24 kHz); UI chat end-to-end with lip-sync riding the Kokoro WAV (talking flag seen, `/synth/web_*.wav` fetched).
- Note: `misaki` needs its `[en]` extras (num2words etc.) or `misaki.en` import fails behind a generic message — check `import misaki.en` directly when diagnosing.
- Still TODO: Phase 2 face-driving (MediaPipe), GPT-SoVITS cloned voice (weights not downloaded; CPU-slow), custom Live2D model beyond Hiyori sample, Kokoro Japanese voices if/when MLX pipeline supports them.

## Update — Phase 2 face-driving DONE (2026-12-08, verified headless; webcam pending on-device)
- Routed via LYTA semantic substrate (new concept row added there): existing Live2D engine path extended, no new subsystem.
- `static/lyta_face.js`: pure `landmarksToPose` (468-pt FaceMesh → yaw/pitch/eyeL/eyeR/mouth, mirror-selfie convention) + `FaceDriver` (getUserMedia → vendored FaceLandmarker VIDEO mode → pose callback). MediaPipe tasks-vision 0.10.14 vendored locally (`static/vendor/mediapipe/`, ~22 MB: bundle + wasm + float16 model) — runs fully offline.
- Engine: `setFacePose/clearFacePose`; override in `update()` after mouse/lip sets, smoothed (k=0.35), freshness window 1.5 s; face mouth yields to TTS lip-sync while speaking. Widget `#faceToggle` button + circular camera preview pip; denial shows bubble, no crash.
- Proof: synthetic landmarks exact (neutral yaw 0 / eyes 1 / mouth 0.06; turn ±0.94; look-down pitch −0.72; closed-eye 0; mouth-open 1); engine core params at draw AngleX 25.5 / AngleY −12 / eyeL 0.2 / mouth 0.7 for pose {0.8,−0.4,0.2,0.9,0.7}, returns to 0 after clear; vendored MediaPipe CPU `detect()` OK offline; headless toggle → graceful "Camera unavailable". Real-camera steering needs user's on-device click-through (browser permission prompt).
- Still TODO: GPT-SoVITS cloned voice, custom Live2D model, push commits (`af70c7b`, `03932fa`, face-drive) on approval.
