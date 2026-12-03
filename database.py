"""SQLite persistence for decision audits and custom simulation presets."""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

DB_PATH = Path(__file__).resolve().parent / "behavior_alpha.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS audits (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at    TEXT    NOT NULL,
    title         TEXT    NOT NULL,
    decision      TEXT    NOT NULL,
    context_json  TEXT    NOT NULL,
    result_json   TEXT    NOT NULL,
    rationality   INTEGER NOT NULL,
    emotion       INTEGER NOT NULL,
    verdict_label TEXT    NOT NULL
);
CREATE TABLE IF NOT EXISTS presets (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at     TEXT    NOT NULL,
    name           TEXT    NOT NULL UNIQUE,
    fomo           INTEGER NOT NULL,
    loss_aversion  INTEGER NOT NULL,
    herd_panic     INTEGER NOT NULL,
    overconfidence INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS progress (
    handle     TEXT    NOT NULL COLLATE NOCASE,
    level_id   TEXT    NOT NULL,
    stars      INTEGER NOT NULL,
    best_score INTEGER NOT NULL,
    attempts   INTEGER NOT NULL,
    updated_at TEXT    NOT NULL,
    PRIMARY KEY (handle, level_id)
);
"""

XP_BASE = 50   # XP for passing a level
XP_STAR = 30   # extra XP per star earned


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------- audits

def _audit_summary(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "created_at": row["created_at"],
        "title": row["title"],
        "rationality": row["rationality"],
        "emotion": row["emotion"],
        "verdict_label": row["verdict_label"],
    }


def _audit_full(row: sqlite3.Row) -> dict[str, Any]:
    out = _audit_summary(row)
    out["decision"] = row["decision"]
    out["context"] = json.loads(row["context_json"])
    out["result"] = json.loads(row["result_json"])
    return out


def save_audit(title: str, decision: str, context: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    verdict = result["verdict"]
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO audits (created_at, title, decision, context_json, result_json,"
            " rationality, emotion, verdict_label) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                _now(),
                title,
                decision,
                json.dumps(context),
                json.dumps(result),
                verdict["rationality_score"],
                verdict["emotion_score"],
                verdict["verdict_label"],
            ),
        )
        row = conn.execute("SELECT * FROM audits WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _audit_full(row)


def list_audits(limit: int = 50) -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM audits ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    return [_audit_summary(r) for r in rows]


def get_audit(audit_id: int) -> dict[str, Any] | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM audits WHERE id = ?", (audit_id,)).fetchone()
    return _audit_full(row) if row else None


def delete_audit(audit_id: int) -> bool:
    with connect() as conn:
        cur = conn.execute("DELETE FROM audits WHERE id = ?", (audit_id,))
    return cur.rowcount > 0


# --------------------------------------------------------------- presets

def _preset(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "fomo": row["fomo"],
        "loss_aversion": row["loss_aversion"],
        "herd_panic": row["herd_panic"],
        "overconfidence": row["overconfidence"],
        "created_at": row["created_at"],
    }


def list_presets() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM presets ORDER BY name COLLATE NOCASE").fetchall()
    return [_preset(r) for r in rows]


def upsert_preset(name: str, fomo: int, loss_aversion: int, herd_panic: int, overconfidence: int) -> dict[str, Any]:
    """Create a preset, or overwrite the sliders of an existing one with the same name."""
    with connect() as conn:
        conn.execute(
            "INSERT INTO presets (created_at, name, fomo, loss_aversion, herd_panic, overconfidence)"
            " VALUES (?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(name) DO UPDATE SET fomo = excluded.fomo,"
            " loss_aversion = excluded.loss_aversion, herd_panic = excluded.herd_panic,"
            " overconfidence = excluded.overconfidence",
            (_now(), name, fomo, loss_aversion, herd_panic, overconfidence),
        )
        row = conn.execute("SELECT * FROM presets WHERE name = ?", (name,)).fetchone()
    return _preset(row)


def delete_preset(preset_id: int) -> bool:
    with connect() as conn:
        cur = conn.execute("DELETE FROM presets WHERE id = ?", (preset_id,))
    return cur.rowcount > 0


# -------------------------------------------------------------- academy

def get_progress(handle: str) -> dict[str, Any]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM progress WHERE handle = ?", (handle,)).fetchall()
    levels = {
        r["level_id"]: {"stars": r["stars"], "best_score": r["best_score"], "attempts": r["attempts"]}
        for r in rows
    }
    xp = sum(XP_BASE + XP_STAR * v["stars"] for v in levels.values() if v["stars"] > 0)
    return {"handle": handle, "levels": levels, "xp": xp}


def record_progress(handle: str, level_id: str, stars: int, score: int) -> dict[str, Any]:
    """Keep the best stars and score per level and count every attempt."""
    with connect() as conn:
        conn.execute(
            "INSERT INTO progress (handle, level_id, stars, best_score, attempts, updated_at)"
            " VALUES (?, ?, ?, ?, 1, ?)"
            " ON CONFLICT(handle, level_id) DO UPDATE SET"
            " stars = MAX(stars, excluded.stars), best_score = MAX(best_score, excluded.best_score),"
            " attempts = attempts + 1, updated_at = excluded.updated_at",
            (handle, level_id, stars, score, _now()),
        )
    return get_progress(handle)


def leaderboard(limit: int = 10) -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT MIN(handle) AS handle,"
            " SUM(CASE WHEN stars > 0 THEN ? + ? * stars ELSE 0 END) AS xp,"
            " SUM(stars) AS stars,"
            " SUM(CASE WHEN stars > 0 THEN 1 ELSE 0 END) AS cleared"
            " FROM progress GROUP BY handle ORDER BY xp DESC, stars DESC, handle LIMIT ?",
            (XP_BASE, XP_STAR, limit),
        ).fetchall()
    return [dict(r) for r in rows if r["xp"]]
