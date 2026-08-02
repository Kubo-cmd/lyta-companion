# MIKU COMPANION — local-first build

A free local companion with a bright, character-inspired system voice.
The included voice is an independent local preset, not an official identity,
performer voice, or endorsement.

## Requirements

- Windows 10 or 11
- Python 3.11+
- Ollama for local chat
- The built-in Windows speech engine for local TTS

## Setup

1. Place this folder beside the application source and `requirements.txt`.
2. Double-click `setup.bat`.
3. Double-click `start.bat`.
4. Keep the terminal window open while using the browser interface.

The service binds to `127.0.0.1` by default. Local system TTS is the default
and does not require an account or network speech provider.

## Voice modes

- `system` — default, local, character-inspired speech.
- `edge` — optional non-local speech. It is disabled unless
  `LYTA_ALLOW_NETWORK_TTS=1` is explicitly set for that run and the optional
  dependency is installed.
- `reference` — disabled and fail-closed. It cannot run without explicitly
  supplied lawful reference assets, provenance documentation, and compatible
  weights. Nothing is downloaded or scraped automatically.

## Privacy boundary

Local chat uses Ollama and local speech uses the operating-system voice. The
application does not need account credentials for these paths. Optional
non-local speech sends only the requested synthesis text to its provider and
is never selected silently.

Input text is excluded from cache filenames. Temporary synthesis files are
isolated per job and removed after each request. Cache cleanup is manual via
the local prune endpoint.

## Controls

- TTS: enable spoken replies.
- JP Speech: use the local Japanese preset.
- V2V: transcribe local microphone input, generate a reply, then speak it.

## Troubleshooting

- Python missing: reinstall Python and enable “Add python.exe to PATH”.
- Ollama missing: install it, then rerun setup.
- Local voice silent: verify Windows Speech services are available.
- Browser does not open: run `start.bat` from `cmd` to inspect local logs.

The character and associated marks remain the property of their respective
rights holders. This project provides a character-inspired local interface,
not an official voice or endorsement.
