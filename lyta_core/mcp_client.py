"""LYTA MCP tool client — lightweight JSON-RPC over stdio or SSE.

Supports stdio servers (e.g. `python -m my_mcp_server`) and SSE endpoints.
Tools are discovered via `tools/list` and invoked via `tools/call`.
"""
import asyncio
import contextlib
import json
import os
import shutil
import time
import uuid
from dataclasses import dataclass
from typing import Any, Optional
from urllib.parse import urljoin

import aiohttp

from .config import HERE


MCP_CONFIG_PATH = os.path.expanduser(
    os.environ.get("LYTA_MCP_CONFIG", str(HERE / "lyta_mcp.json"))
)


@dataclass
class MCPTool:
    name: str
    description: str
    input_schema: dict
    server: str


class MCPStdioClient:
    def __init__(self, name: str, command: str, args: list[str], env: Optional[dict] = None):
        self.name = name
        self.command = command
        self.args = args
        self.env = env
        self.proc: Optional[asyncio.subprocess.Process] = None
        self._pending: dict[str, asyncio.Future] = {}
        self._read_task: Optional[asyncio.Task] = None
        self._stderr_task: Optional[asyncio.Task] = None
        self._tools: list[MCPTool] = []

    @staticmethod
    def _resolve_command(command: str) -> str:
        if os.path.isabs(command):
            if os.access(command, os.X_OK):
                return command
            raise FileNotFoundError(f"MCP command is not executable: {command}")
        resolved = shutil.which(command)
        if resolved:
            return resolved
        for base in (".local/bin", ".bun/bin"):
            candidate = os.path.expanduser(f"~/{base}/{command}")
            if os.access(candidate, os.X_OK):
                return candidate
        raise FileNotFoundError(f"MCP command not found: {command}")

    async def start(self):
        env = os.environ.copy()
        if self.env:
            env.update(self.env)
        command = self._resolve_command(self.command)
        args = [os.path.expandvars(os.path.expanduser(str(arg))) for arg in self.args]
        self.proc = await asyncio.create_subprocess_exec(
            command,
            *args,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        self._read_task = asyncio.create_task(self._read_loop())
        self._stderr_task = asyncio.create_task(self._stderr_loop())
        try:
            await self._initialize()
            self._tools = await self.list_tools()
        except Exception:
            await self.stop()
            raise

    async def _stderr_loop(self):
        try:
            while self.proc and self.proc.stderr:
                line = await self.proc.stderr.readline()
                if not line:
                    break
                text = line.decode("utf-8", errors="replace").strip()
                if text:
                    print(f"[LYTA MCP:{self.name}] {text}")
        except asyncio.CancelledError:
            raise
        except Exception as e:
            print(f"[LYTA MCP:{self.name}] stderr reader failed: {e}")

    async def _read_loop(self):
        try:
            while self.proc and self.proc.stdout:
                line = await self.proc.stdout.readline()
                if not line:
                    break
                try:
                    text = line.decode("utf-8").strip()
                    if not text:
                        continue
                    msg = json.loads(text)
                except Exception:
                    continue
                if "id" in msg and msg["id"] in self._pending:
                    fut = self._pending.pop(msg["id"])
                    if not fut.done():
                        fut.set_result(msg)
        except Exception as e:
            for fut in self._pending.values():
                if not fut.done():
                    fut.set_exception(e)
        finally:
            error = RuntimeError(f"MCP server '{self.name}' disconnected")
            for fut in self._pending.values():
                if not fut.done():
                    fut.set_exception(error)
            self._pending.clear()

    async def _send(self, method: str, params: dict) -> dict:
        if not self.proc or not self.proc.stdin:
            raise RuntimeError("MCP server not running")
        req_id = str(uuid.uuid4())
        fut = asyncio.get_event_loop().create_future()
        self._pending[req_id] = fut
        payload = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params,
        }
        self.proc.stdin.write((json.dumps(payload) + "\n").encode("utf-8"))
        await self.proc.stdin.drain()
        try:
            resp = await asyncio.wait_for(fut, timeout=30)
            if "error" in resp:
                raise RuntimeError(resp["error"])
            return resp
        except asyncio.TimeoutError:
            self._pending.pop(req_id, None)
            raise

    async def _initialize(self):
        await self._send("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {"tools": {}, "sampling": {}},
            "clientInfo": {"name": "LYTA Companion", "version": "4.0"},
        })
        # Some servers require notifications/initialized
        self.proc.stdin.write(
            (json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n").encode("utf-8")
        )
        await self.proc.stdin.drain()

    async def list_tools(self) -> list[MCPTool]:
        resp = await self._send("tools/list", {})
        result = resp.get("result", {})
        tools = []
        for t in result.get("tools", []):
            tools.append(MCPTool(
                name=t["name"],
                description=t.get("description", ""),
                input_schema=t.get("inputSchema", {}),
                server=self.name,
            ))
        return tools

    async def call(self, name: str, arguments: dict) -> dict:
        resp = await self._send("tools/call", {"name": name, "arguments": arguments})
        return resp.get("result", {})

    async def stop(self):
        for task in (self._read_task, self._stderr_task):
            if task:
                task.cancel()
        if self.proc and self.proc.stdin:
            self.proc.stdin.close()
            with contextlib.suppress(Exception):
                await self.proc.stdin.wait_closed()
        if self.proc:
            if self.proc.returncode is None:
                self.proc.terminate()
            try:
                await asyncio.wait_for(self.proc.wait(), timeout=5)
            except asyncio.TimeoutError:
                self.proc.kill()
                await self.proc.wait()
        for task in (self._read_task, self._stderr_task):
            if task:
                with contextlib.suppress(asyncio.CancelledError):
                    await task
        error = RuntimeError(f"MCP server '{self.name}' stopped")
        for fut in self._pending.values():
            if not fut.done():
                fut.set_exception(error)
        self._pending.clear()
        self._read_task = None
        self._stderr_task = None
        self.proc = None


class MCPHttpClient:
    def __init__(self, name: str, url: str, headers: Optional[dict] = None):
        self.name = name
        self.url = url.rstrip("/")
        self.headers = headers or {}
        self._session: Optional[aiohttp.ClientSession] = None
        self._tools: list[MCPTool] = []

    async def start(self):
        self._session = aiohttp.ClientSession(
            headers=self.headers,
            timeout=aiohttp.ClientTimeout(total=30),
        )
        try:
            self._tools = await self.list_tools()
        except Exception:
            await self.stop()
            raise

    async def list_tools(self) -> list[MCPTool]:
        async with self._session.post(
            self.url + "/mcp/tools/list",
            json={"jsonrpc": "2.0", "id": str(uuid.uuid4()), "method": "tools/list", "params": {}},
        ) as resp:
            resp.raise_for_status()
            result = (await resp.json()).get("result", {})
        tools = []
        for t in result.get("tools", []):
            tools.append(MCPTool(
                name=t["name"],
                description=t.get("description", ""),
                input_schema=t.get("inputSchema", {}),
                server=self.name,
            ))
        return tools

    async def call(self, name: str, arguments: dict) -> dict:
        async with self._session.post(
            self.url + "/mcp/tools/call",
            json={
                "jsonrpc": "2.0",
                "id": str(uuid.uuid4()),
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            },
        ) as resp:
            resp.raise_for_status()
            return (await resp.json()).get("result", {})

    async def stop(self):
        if self._session:
            await self._session.close()
            self._session = None


class MCPManager:
    def __init__(self):
        self._clients: dict[str, Any] = {}
        self._tools: list[MCPTool] = []
        self._last_load = 0.0
        self._lock = asyncio.Lock()

    def _load_config(self) -> dict:
        config_path = os.path.abspath(MCP_CONFIG_PATH)
        if not os.path.exists(config_path):
            return {}
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            print(f"[LYTA MCP] config load failed: {e}")
            return {}

    async def refresh(self, force: bool = False):
        async with self._lock:
            now = time.time()
            if not force and now - self._last_load < 30:
                return
            self._last_load = now
            cfg = self._load_config()
            for name, client in list(self._clients.items()):
                await client.stop()
            self._clients.clear()
            self._tools = []
            for name, spec in cfg.get("servers", {}).items():
                client = None
                try:
                    if "url" in spec:
                        client = MCPHttpClient(
                            name, spec["url"], headers=spec.get("headers", {})
                        )
                    else:
                        client = MCPStdioClient(
                            name,
                            command=spec["command"],
                            args=spec.get("args", []),
                            env=spec.get("env"),
                        )
                    await client.start()
                    self._clients[name] = client
                    self._tools.extend(client._tools)
                    print(f"[LYTA MCP] connected {name} with {len(client._tools)} tools")
                except Exception as e:
                    if client is not None:
                        with contextlib.suppress(Exception):
                            await client.stop()
                    print(f"[LYTA MCP] failed to connect {name}: {e}")

    async def tools(self) -> list[MCPTool]:
        await self.refresh()
        return self._tools

    async def call(self, name: str, arguments: dict) -> dict:
        await self.refresh()
        for tool in self._tools:
            if tool.name == name:
                client = self._clients.get(tool.server)
                if client:
                    return await client.call(name, arguments)
        return {"error": f"tool '{name}' not found"}

    async def stop(self):
        async with self._lock:
            for client in self._clients.values():
                await client.stop()
            self._clients.clear()
            self._tools = []


_MANAGER: Optional[MCPManager] = None


def get_manager() -> MCPManager:
    global _MANAGER
    if _MANAGER is None:
        _MANAGER = MCPManager()
    return _MANAGER


def tool_descriptions() -> list[dict]:
    return [
        {
            "name": "mcp_call",
            "description": "Call a local MCP tool by name with arguments.",
            "parameters": {
                "type": "object",
                "properties": {
                    "tool_name": {"type": "string", "description": "Name of the MCP tool"},
                    "arguments": {"type": "object", "description": "Arguments for the tool"},
                },
                "required": ["tool_name", "arguments"],
            },
        },
        {
            "name": "mcp_list",
            "description": "List available local MCP tools.",
            "parameters": {"type": "object", "properties": {}},
        },
    ]


async def mcp_call(tool_name: str, arguments: dict) -> dict:
    return await get_manager().call(tool_name, arguments)


async def mcp_list() -> list[dict]:
    tools = await get_manager().tools()
    return [
        {
            "name": t.name,
            "description": t.description,
            "input_schema": t.input_schema,
            "server": t.server,
        }
        for t in tools
    ]
