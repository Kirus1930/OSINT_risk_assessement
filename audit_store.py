"""Постоянный лог аудита. Результаты сканирования и данные профилей сотрудников здесь не хранятся."""
from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path


def connect(db_path: str):
    path = Path(db_path).resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA synchronous=FULL")
    connection.execute("""
        CREATE TABLE IF NOT EXISTS audit_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            session_id TEXT NOT NULL,
            operator TEXT NOT NULL DEFAULT '',
            action TEXT NOT NULL,
            query_text TEXT NOT NULL DEFAULT '',
            site_name TEXT NOT NULL DEFAULT '',
            resource_url TEXT NOT NULL DEFAULT ''
        )
    """)
    connection.execute("CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_events(created_at DESC)")
    connection.commit()
    return connection


def main():
    request = json.load(sys.stdin)
    db_path = request["dbPath"]
    action = request["operation"]
    connection = connect(db_path)
    try:
        if action == "insert":
            event = request["event"]
            connection.execute("""
                INSERT INTO audit_events
                    (session_id, operator, action, query_text, site_name, resource_url)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (
                str(event.get("sessionId", ""))[:80],
                str(event.get("operator", ""))[:120],
                str(event.get("action", ""))[:40],
                str(event.get("queryText", ""))[:500],
                str(event.get("siteName", ""))[:160],
                str(event.get("resourceUrl", ""))[:1000],
            ))
            connection.commit()
            print(json.dumps({"ok": True}))
        elif action == "list":
            limit = max(1, min(int(request.get("limit", 100)), 500))
            rows = connection.execute("""
                SELECT id, created_at AS createdAt, session_id AS sessionId,
                       operator, action, query_text AS queryText,
                       site_name AS siteName, resource_url AS resourceUrl
                FROM audit_events ORDER BY id DESC LIMIT ?
            """, (limit,)).fetchall()
            print(json.dumps([dict(row) for row in rows], ensure_ascii=False))
        elif action == "get_source":
            row = connection.execute("""
                SELECT id, session_id AS sessionId, operator, query_text AS queryText,
                       site_name AS siteName, resource_url AS resourceUrl
                FROM audit_events WHERE id = ? AND action = 'source_view'
            """, (int(request["id"]),)).fetchone()
            print(json.dumps(dict(row) if row else None, ensure_ascii=False))
        elif action == "count":
            row = connection.execute("SELECT COUNT(*) AS count FROM audit_events").fetchone()
            print(json.dumps({"count": row["count"]}))
        else:
            raise ValueError("Unsupported audit operation")
    finally:
        connection.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        raise SystemExit(1)
