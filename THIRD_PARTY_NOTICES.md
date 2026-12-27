# Third-Party Notices

LYTA Companion's original code and artwork are MIT-licensed (see `LICENSE`).
The components below are used under their respective licenses. This file is a
practical summary, not legal advice; the upstream license texts govern.

## Live2D Cubism SDK for Web — © Live2D Inc.

- Location in this repo: `static/cubism-sdk/` (Core + Framework/dist), vendored
  so the app runs from a fresh clone.
- License: [Live2D Proprietary Software License Agreement](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)
  (see also `static/cubism-sdk/Core/LICENSE.md`, retained in-tree).
- The Cubism Core binaries are redistributable under that license
  (`static/cubism-sdk/Core/RedistributableFiles.txt`). The Framework dist files
  are included unmodified with their license notices intact.

## Hiyori sample model — © Live2D Inc.

- Location: `static/models/hiyori/` — **not** in git; fetched by
  `scripts/fetch_assets.sh` from the official
  [CubismWebSamples](https://github.com/Live2D/CubismWebSamples) repository
  (tag `5-r.1`, `Samples/Resources/Hiyori/`).
- Hiyori is Live2D's sample character, provided for evaluation/development.
  Redistribution and commercial-use terms are governed by Live2D's license.
  Replace this model with your own `.model3.json` character for production use.

## MediaPipe Tasks Vision 0.10.14 — Google LLC

- License: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)
- Location: `static/vendor/mediapipe/` — **not** in git; fetched by
  `scripts/fetch_assets.sh` via the pinned npm package
  `@mediapipe/tasks-vision@0.10.14` plus the official face-landmarker model
  file. SHA-256 checksums are verified in the fetch script.

## Kokoro-82M — hexgrad / mlx-community

- Model: `mlx-community/Kokoro-82M-bf16`, downloaded at first use from
  Hugging Face. Weights are under the upstream Kokoro license
  (see <https://huggingface.co/hexgrad/Kokoro-82M>).
- Runtime: [MLX](https://github.com/mlx-explore/mlx) and
  [mlx-audio](https://github.com/Blaizzy/mlx-audio) (MIT License).
  The `misaki[en]` English phonemizer extras are required by mlx-audio's
  Kokoro frontend.

## Python dependencies

| Package | License (upstream) |
| --- | --- |
| FastAPI / Uvicorn / Starlette | MIT / BSD-3-Clause |
| Pydantic | MIT |
| NumPy | BSD-3-Clause |
| faster-whisper (STT) | MIT |
| sounddevice / soundfile | MIT / BSD |
| httpx / requests / aiohttp | BSD-3-Clause / Apache-2.0 |
| psutil | BSD-3-Clause |
| pytest | MIT |

## External runtime (not bundled)

- [Ollama](https://ollama.com) (MIT) — local LLM server; install separately.
  Model weights (e.g. `qwen2.5:3b-instruct`) are under their publishers' licenses.
