# Contributing

Thanks for your interest in LYTA Companion.

## Ground rules

- **Local-first.** New features must work offline by default. Anything that
  needs the network must be behind an explicit opt-in (see
  `LYTA_ALLOW_NETWORK_TTS` in `lyta_core/tts.py`).
- **No secrets in git.** Tokens, `.env` files, and local state
  (`lyta_memory.sqlite`) are git-ignored — keep it that way.
- **Third-party assets** (MediaPipe runtime, Hiyori model) are fetched by
  `scripts/fetch_assets.sh`, not committed. If you bump a pinned version,
  update the checksums in the script and note it in your PR.
- **Keep TTS honest.** The test suite asserts that default synthesis is local
  (`network_used == False`). Don't weaken those assertions.

## Development

```bash
./scripts/fetch_assets.sh
python3.11 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest tests/ -q
LYTA_PORT=18080 .venv/bin/python lyta_server.py
```

## Pull requests

- One logical change per PR; describe the behavior change and how you verified it.
- Run the test suite before submitting.
- Match the existing code style (no drive-by reformatting).
