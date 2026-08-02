#!/usr/bin/env python3
"""LYTA COMPANION v4.0 — thin entrypoint for the modular backend."""
import os
import socket
import sys
from pathlib import Path

import uvicorn

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def bind_server_socket(base: int) -> tuple[socket.socket, int]:
    """Atomically reserve the requested port, with opt-in fallback only."""
    allow_fallback = os.environ.get("LYTA_ALLOW_PORT_FALLBACK") == "1"
    ports = range(base, base + 20) if allow_fallback else (base,)
    last_error = None
    for port in ports:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", port))
            sock.listen(128)
            return sock, port
        except OSError as exc:
            last_error = exc
            sock.close()
    detail = f"port {base} is occupied"
    if not allow_fallback:
        detail += "; set LYTA_ALLOW_PORT_FALLBACK=1 only for an intentional second instance"
    raise RuntimeError(f"LYTA Companion is already running or {detail}") from last_error


def select_port(base: int) -> int:
    """Compatibility probe; the entrypoint uses atomic bind_server_socket()."""
    sock, port = bind_server_socket(base)
    sock.close()
    return port


def main() -> None:
    base_port = int(os.environ.get("LYTA_PORT", 8000))
    try:
        sock, port = bind_server_socket(base_port)
    except RuntimeError as exc:
        raise SystemExit(str(exc)) from None

    # Import only after the listener is reserved so duplicate launches do not
    # allocate Whisper, executors, or MCP resources.
    from lyta_core.api import app

    print(f"[LYTA] binding to http://127.0.0.1:{port}")
    port_file = HERE / ".lyta_port"
    pid_file = HERE / ".lyta_pid"
    port_file.write_text(str(port))
    pid_file.write_text(str(os.getpid()))
    try:
        config = uvicorn.Config(app, host="127.0.0.1", port=port)
        uvicorn.Server(config).run(sockets=[sock])
    finally:
        sock.close()
        if pid_file.exists() and pid_file.read_text().strip() == str(os.getpid()):
            pid_file.unlink(missing_ok=True)
        if port_file.exists() and port_file.read_text().strip() == str(port):
            port_file.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
