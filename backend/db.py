"""SQLite database initialization and connection management."""

from __future__ import annotations

import os

import aiosqlite

from backend import config
from backend.crypto import ENC_PREFIX, encrypt_secret

DEFAULT_BASE_URL = config.DEFAULT_BASE_URL
DEFAULT_CONCURRENCY = config.DEFAULT_CONCURRENCY
DEFAULT_MODEL = config.DEFAULT_MODEL
DEFAULT_TIMEOUT_SECONDS = config.DEFAULT_TIMEOUT_SECONDS
DEFAULT_REASONING_EFFORT = config.DEFAULT_REASONING_EFFORT

SCHEMA_SQL = f"""
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    base_url TEXT NOT NULL DEFAULT '{DEFAULT_BASE_URL}',
    api_key TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '{DEFAULT_MODEL}',
    concurrency INTEGER NOT NULL DEFAULT {DEFAULT_CONCURRENCY},
    request_timeout INTEGER NOT NULL DEFAULT {DEFAULT_TIMEOUT_SECONDS},
    reasoning_effort TEXT NOT NULL DEFAULT '{DEFAULT_REASONING_EFFORT}',
    available_reasoning_efforts TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS grading_tasks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    prompt_text TEXT NOT NULL,
    rubric_notes TEXT NOT NULL DEFAULT '',
    word_count_min INTEGER NOT NULL DEFAULT 120,
    word_count_max INTEGER NOT NULL DEFAULT 150,
    stage TEXT NOT NULL DEFAULT 'prompt',
    ai_job_status TEXT NOT NULL DEFAULT 'idle',
    ai_job_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS essays (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    student_label TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    image_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    rotation_deg INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    grader_type TEXT NOT NULL DEFAULT '',
    content_score REAL,
    language_score REAL,
    organization_score REAL,
    total_score REAL,
    band TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    strengths_json TEXT NOT NULL DEFAULT '[]',
    improvements_json TEXT NOT NULL DEFAULT '[]',
    transcription TEXT NOT NULL DEFAULT '',
    word_count_estimate INTEGER,
    calibration_comparison TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    graded_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (task_id) REFERENCES grading_tasks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON grading_tasks(user_id);
CREATE INDEX IF NOT EXISTS idx_essays_task_id ON essays(task_id);
CREATE INDEX IF NOT EXISTS idx_essays_status ON essays(task_id, status);
"""


async def get_db() -> aiosqlite.Connection:
    """Open an async SQLite connection configured with Row factory and foreign keys."""
    config.ensure_data_dirs()
    db = await aiosqlite.connect(config.DB_PATH)
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA foreign_keys = ON;")
    await db.execute("PRAGMA busy_timeout = 5000;")
    return db


async def init_db() -> None:
    """Initialize SQLite schema and ensure clean startup state."""
    config.ensure_data_dirs()
    async with aiosqlite.connect(config.DB_PATH) as db:
        await db.executescript(SCHEMA_SQL)
        # Migrate existing user_settings tables cleanly if columns are missing
        col_cur = await db.execute("PRAGMA table_info(user_settings)")
        existing_cols = {row[1] for row in await col_cur.fetchall()}
        if "request_timeout" not in existing_cols:
            await db.execute(
                f"ALTER TABLE user_settings ADD COLUMN request_timeout INTEGER NOT NULL DEFAULT {DEFAULT_TIMEOUT_SECONDS}"
            )
        if "reasoning_effort" not in existing_cols:
            await db.execute(
                "ALTER TABLE user_settings ADD COLUMN reasoning_effort TEXT NOT NULL DEFAULT ''"
            )
        if "available_reasoning_efforts" not in existing_cols:
            await db.execute(
                "ALTER TABLE user_settings ADD COLUMN available_reasoning_efforts TEXT NOT NULL DEFAULT '[]'"
            )

        # Encrypt any legacy plaintext api_key entries in user_settings
        key_cur = await db.execute(
            "SELECT user_id, api_key FROM user_settings WHERE api_key != '' AND api_key NOT LIKE ?",
            (f"{ENC_PREFIX}%",),
        )
        for user_id, raw_key in await key_cur.fetchall():
            if raw_key and not raw_key.startswith(ENC_PREFIX):
                await db.execute(
                    "UPDATE user_settings SET api_key = ? WHERE user_id = ?",
                    (encrypt_secret(raw_key), user_id),
                )

        # Recover any interrupted 'ai_grading'/'ai_queued' rows from an ungraceful shutdown
        await db.execute(
            "UPDATE essays SET status = 'pending', error_message = '' WHERE status IN ('ai_queued', 'ai_grading')"
        )
        await db.execute(
            "UPDATE grading_tasks SET ai_job_status = 'idle' WHERE ai_job_status = 'running'"
        )
        await db.commit()
    try:
        os.chmod(config.DB_PATH, 0o600)
    except OSError:
        pass
