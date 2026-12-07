"""Per-user LLM API settings (Base URL, API Key, Model, Concurrency, Timeout, Reasoning Effort) and connection test."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from backend.auth import get_current_user, utc_now_iso
from backend.config import (
    DEFAULT_BASE_URL,
    DEFAULT_CONCURRENCY,
    DEFAULT_MODEL,
    DEFAULT_REASONING_EFFORT,
    DEFAULT_TIMEOUT_SECONDS,
    MAX_CONCURRENCY,
    MAX_TIMEOUT_SECONDS,
    MIN_TIMEOUT_SECONDS,
)
from backend.crypto import decrypt_secret, encrypt_secret
from backend.db import get_db
from backend.llm_grader import normalize_base_url, query_account_balance, test_llm_connection

router = APIRouter(prefix="/api/settings", tags=["settings"])


def mask_api_key(key: str) -> str:
    clean = (key or "").strip()
    if not clean:
        return ""
    if len(clean) <= 8:
        return "*" * len(clean)
    return f"{clean[:4]}{'*' * min(16, len(clean) - 8)}{clean[-4:]}"


def _parse_efforts_json(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except json.JSONDecodeError:
        pass
    return []


class SettingsUpdateRequest(BaseModel):
    base_url: str = Field(default=DEFAULT_BASE_URL, max_length=300)
    api_key: str | None = Field(default=None, max_length=500)
    clear_api_key: bool = False
    model: str = Field(default=DEFAULT_MODEL, max_length=120)
    concurrency: int = Field(default=DEFAULT_CONCURRENCY, ge=1, le=MAX_CONCURRENCY)
    request_timeout: int = Field(
        default=DEFAULT_TIMEOUT_SECONDS,
        ge=MIN_TIMEOUT_SECONDS,
        le=MAX_TIMEOUT_SECONDS,
    )
    reasoning_effort: str = Field(default=DEFAULT_REASONING_EFFORT, max_length=40)
    available_reasoning_efforts: list[str] | None = None


class TestConnectionRequest(BaseModel):
    base_url: str | None = Field(default=None, max_length=300)
    api_key: str | None = Field(default=None, max_length=500)
    model: str | None = Field(default=None, max_length=120)


@router.get("")
async def get_settings(user: dict = Depends(get_current_user)) -> dict:
    db = await get_db()
    try:
        cur = await db.execute("SELECT * FROM user_settings WHERE user_id = ?", (user["id"],))
        row = await cur.fetchone()
        if not row:
            now = utc_now_iso()
            await db.execute(
                """
                INSERT INTO user_settings (
                    user_id, base_url, api_key, model, concurrency,
                    request_timeout, reasoning_effort, available_reasoning_efforts, updated_at
                ) VALUES (?, ?, '', ?, ?, ?, '', '[]', ?)
                """,
                (user["id"], DEFAULT_BASE_URL, DEFAULT_MODEL, DEFAULT_CONCURRENCY, DEFAULT_TIMEOUT_SECONDS, now),
            )
            await db.commit()
            base_url = DEFAULT_BASE_URL
            api_key = ""
            model = DEFAULT_MODEL
            concurrency = DEFAULT_CONCURRENCY
            request_timeout = DEFAULT_TIMEOUT_SECONDS
            reasoning_effort = DEFAULT_REASONING_EFFORT
            available_efforts: list[str] = []
            updated_at = now
        else:
            row_dict = dict(row)
            base_url = row_dict.get("base_url") or DEFAULT_BASE_URL
            api_key = decrypt_secret(row_dict.get("api_key"))
            model = row_dict.get("model") or DEFAULT_MODEL
            concurrency = int(row_dict.get("concurrency") or DEFAULT_CONCURRENCY)
            request_timeout = int(row_dict.get("request_timeout") or DEFAULT_TIMEOUT_SECONDS)
            reasoning_effort = (row_dict.get("reasoning_effort") or "").strip()
            available_efforts = _parse_efforts_json(row_dict.get("available_reasoning_efforts"))
            updated_at = row_dict["updated_at"]

        return {
            "base_url": base_url,
            "has_api_key": bool(api_key.strip()),
            "masked_api_key": mask_api_key(api_key),
            "model": model,
            "concurrency": concurrency,
            "request_timeout": request_timeout,
            "reasoning_effort": reasoning_effort,
            "available_reasoning_efforts": available_efforts,
            "updated_at": updated_at,
            "defaults": {
                "base_url": DEFAULT_BASE_URL,
                "model": DEFAULT_MODEL,
                "model_label": "DeepSeek-V4.1-Flash-1017 (deepseek-flash)",
                "concurrency": DEFAULT_CONCURRENCY,
                "max_concurrency": MAX_CONCURRENCY,
                "request_timeout": DEFAULT_TIMEOUT_SECONDS,
                "reasoning_effort": DEFAULT_REASONING_EFFORT,
            },
        }
    finally:
        await db.close()


@router.put("")
async def update_settings(payload: SettingsUpdateRequest, user: dict = Depends(get_current_user)) -> dict:
    db = await get_db()
    try:
        cur = await db.execute(
            "SELECT api_key, available_reasoning_efforts FROM user_settings WHERE user_id = ?",
            (user["id"],),
        )
        existing = await cur.fetchone()
        current_key = decrypt_secret(existing["api_key"]) if existing else ""
        existing_efforts = _parse_efforts_json(existing["available_reasoning_efforts"] if existing else "[]")

        if payload.clear_api_key:
            new_key = ""
        elif payload.api_key is not None and payload.api_key.strip() != "":
            new_key = payload.api_key.strip()
        else:
            new_key = current_key

        base_url = normalize_base_url(payload.base_url)
        model = (payload.model or "").strip() or DEFAULT_MODEL
        concurrency = max(1, min(MAX_CONCURRENCY, int(payload.concurrency)))
        request_timeout = max(MIN_TIMEOUT_SECONDS, min(MAX_TIMEOUT_SECONDS, int(payload.request_timeout)))
        reasoning_effort = (payload.reasoning_effort or "").strip().lower()
        available_efforts = (
            [str(x).strip().lower() for x in payload.available_reasoning_efforts if str(x).strip()]
            if payload.available_reasoning_efforts is not None
            else existing_efforts
        )
        now = utc_now_iso()

        await db.execute(
            """
            INSERT INTO user_settings (
                user_id, base_url, api_key, model, concurrency,
                request_timeout, reasoning_effort, available_reasoning_efforts, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                base_url = excluded.base_url,
                api_key = excluded.api_key,
                model = excluded.model,
                concurrency = excluded.concurrency,
                request_timeout = excluded.request_timeout,
                reasoning_effort = excluded.reasoning_effort,
                available_reasoning_efforts = excluded.available_reasoning_efforts,
                updated_at = excluded.updated_at
            """,
            (
                user["id"],
                base_url,
                encrypt_secret(new_key),
                model,
                concurrency,
                request_timeout,
                reasoning_effort,
                json.dumps(available_efforts, ensure_ascii=False),
                now,
            ),
        )
        await db.commit()
        return {
            "ok": True,
            "base_url": base_url,
            "has_api_key": bool(new_key),
            "masked_api_key": mask_api_key(new_key),
            "model": model,
            "concurrency": concurrency,
            "request_timeout": request_timeout,
            "reasoning_effort": reasoning_effort,
            "available_reasoning_efforts": available_efforts,
            "updated_at": now,
        }
    finally:
        await db.close()


@router.post("/test")
async def test_connection(payload: TestConnectionRequest, user: dict = Depends(get_current_user)) -> dict:
    db = await get_db()
    try:
        cur = await db.execute("SELECT * FROM user_settings WHERE user_id = ?", (user["id"],))
        row = await cur.fetchone()
        base_url = normalize_base_url(
            payload.base_url if payload.base_url else (row["base_url"] if row else DEFAULT_BASE_URL)
        )
        model = (payload.model or (row["model"] if row else DEFAULT_MODEL) or DEFAULT_MODEL).strip()
        api_key = (payload.api_key or "").strip() or (decrypt_secret(row["api_key"]) if row else "")
    finally:
        await db.close()

    result = await test_llm_connection(base_url=base_url, api_key=api_key, model=model)
    if result.get("ok"):
        efforts = result.get("supported_reasoning_efforts") or []
        db2 = await get_db()
        try:
            await db2.execute(
                "UPDATE user_settings SET available_reasoning_efforts = ?, updated_at = ? WHERE user_id = ?",
                (json.dumps(efforts, ensure_ascii=False), utc_now_iso(), user["id"]),
            )
            await db2.commit()
        finally:
            await db2.close()
    return result


@router.post("/balance")
async def get_balance(payload: TestConnectionRequest, user: dict = Depends(get_current_user)) -> dict:
    db = await get_db()
    try:
        cur = await db.execute("SELECT base_url, api_key FROM user_settings WHERE user_id = ?", (user["id"],))
        row = await cur.fetchone()
        base_url = normalize_base_url(
            payload.base_url if payload.base_url else (row["base_url"] if row else DEFAULT_BASE_URL)
        )
        api_key = (payload.api_key or "").strip() or (decrypt_secret(row["api_key"]) if row else "")
    finally:
        await db.close()

    return await query_account_balance(base_url=base_url, api_key=api_key)
