"""Persistent SQLite memory with bounded rows and optional summarization."""
import threading
import sqlite3
from pathlib import Path
from typing import List, Tuple, Optional

from .config import MAX_MEMORY_ROWS, MEMORY_SUMMARY_THRESHOLD


class MemoryStore:
    """Thread-safe SQLite memory store with pruning and summarization."""

    def __init__(self, db_path: Path):
        self.db_path = db_path
        self._lock = threading.Lock()
        self._init_db()

    def _init_db(self):
        with sqlite3.connect(str(self.db_path)) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS memory (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    ts TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS summaries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    content TEXT NOT NULL,
                    ts TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.commit()

    def get(self, limit: int = 20) -> List[Tuple[str, str]]:
        with self._lock, sqlite3.connect(str(self.db_path)) as conn:
            cur = conn.execute(
                "SELECT role, content FROM memory ORDER BY id DESC LIMIT ?",
                (limit,),
            )
            return list(reversed(cur.fetchall()))

    def add(self, role: str, content: str):
        content = content.strip()
        if not content:
            return
        with self._lock, sqlite3.connect(str(self.db_path)) as conn:
            conn.execute(
                "INSERT INTO memory (role, content) VALUES (?, ?)",
                (role, content),
            )
            conn.execute(
                """
                DELETE FROM memory
                WHERE id <= (SELECT id FROM memory ORDER BY id DESC LIMIT 1 OFFSET ?)
                """,
                (MAX_MEMORY_ROWS,),
            )
            conn.commit()

    def count(self) -> int:
        with self._lock, sqlite3.connect(str(self.db_path)) as conn:
            cur = conn.execute("SELECT COUNT(*) FROM memory")
            return cur.fetchone()[0]

    def clear(self):
        with self._lock, sqlite3.connect(str(self.db_path)) as conn:
            conn.execute("DELETE FROM memory")
            conn.execute("DELETE FROM summaries")
            conn.commit()

    def latest_summary(self) -> Optional[str]:
        with self._lock, sqlite3.connect(str(self.db_path)) as conn:
            cur = conn.execute("SELECT content FROM summaries ORDER BY id DESC LIMIT 1")
            row = cur.fetchone()
            return row[0] if row else None

    def add_summary(self, content: str):
        with self._lock, sqlite3.connect(str(self.db_path)) as conn:
            conn.execute("INSERT INTO summaries (content) VALUES (?)", (content,))
            conn.commit()

    def context(self, limit: int = 20) -> str:
        """Return formatted memory context for prompts."""
        rows = self.get(limit=limit)
        summary = self.latest_summary()
        parts = []
        if summary:
            parts.append(f"[Summary of earlier conversation]: {summary}")
        parts.extend(f"{role}: {msg}" for role, msg in rows)
        return "\n".join(parts)

    def maybe_summarize(self, llm_callback) -> bool:
        """If memory is large, summarize older rows and store the summary.

        llm_callback receives a prompt and returns a summary string.
        Returns True if summarization happened.
        """
        if self.count() < MEMORY_SUMMARY_THRESHOLD:
            return False
        rows = self.get(limit=MEMORY_SUMMARY_THRESHOLD)
        transcript = "\n".join(f"{role}: {msg}" for role, msg in rows[:40])
        prompt = (
            "Summarize the following conversation in 2-3 sentences, keeping only "
            "important facts, user preferences, and emotional tone. Be concise.\n\n"
            f"{transcript}\n\nSummary:"
        )
        try:
            summary = llm_callback(prompt)
            if summary:
                self.add_summary(summary)
                with self._lock, sqlite3.connect(str(self.db_path)) as conn:
                    conn.execute(
                        "DELETE FROM memory WHERE id <= (SELECT id FROM memory ORDER BY id DESC LIMIT 1 OFFSET ?)",
                        (MAX_MEMORY_ROWS // 2,),
                    )
                    conn.commit()
                return True
        except Exception as e:
            print(f"[LYTA] summarization failed: {e}")
        return False
