"""Authentication, password hashing, and session management."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import aiosqlite
from fastapi import Cookie, Header, HTTPException, Request, status

from backend.config import DEFAULT_BASE_URL, DEFAULT_CONCURRENCY, DEFAULT_MODEL, SESSION_COOKIE_NAME, SESSION_TTL_DAYS
from backend.crypto import hash_session_token
from backend.db import get_db


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_password(password: str) -> str:
    """Hash a password using scrypt with a random 16-byte salt."""
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a password against a stored scrypt hash in constant time."""
    try:
        algo, salt_hex, hash_hex = stored_hash.split("$", 2)
        if algo != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


async def create_user(
    db: aiosqlite.Connection,
    username: str,
    password: str,
    display_name: str | None = None,
) -> dict[str, Any]:
    """Create a new user and initialize default DeepSeek settings."""
    clean_username = username.strip()
    if len(clean_username) < 2 or len(clean_username) > 40:
        raise HTTPException(status_code=400, detail="用户名长度需在 2 至 40 个字符之间")
    if len(password) < 6:
        raise HTTPException(status_code=400, detail="密码长度至少为 6 位")

    cursor = await db.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (clean_username,))
    if await cursor.fetchone():
        raise HTTPException(status_code=409, detail="该用户名已被注册")

    user_id = str(uuid.uuid4())
    now = utc_now_iso()
    final_display = (display_name or "").strip() or clean_username
    pw_hash = await asyncio.to_thread(hash_password, password)

    await db.execute(
        "INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
        (user_id, clean_username, final_display, pw_hash, now),
    )
    await db.execute(
        """
        INSERT INTO user_settings (user_id, base_url, api_key, model, concurrency, updated_at)
        VALUES (?, ?, '', ?, ?, ?)
        """,
        (user_id, DEFAULT_BASE_URL, DEFAULT_MODEL, DEFAULT_CONCURRENCY, now),
    )
    await db.commit()
    return {"id": user_id, "username": clean_username, "display_name": final_display, "created_at": now}


async def authenticate_user(db: aiosqlite.Connection, username: str, password: str) -> dict[str, Any] | None:
    """Validate username/password credentials and return user record if valid."""
    cursor = await db.execute(
        "SELECT id, username, display_name, password_hash, created_at FROM users WHERE LOWER(username) = LOWER(?)",
        (username.strip(),),
    )
    row = await cursor.fetchone()
    if not row or not await asyncio.to_thread(verify_password, password, row["password_hash"]):
        return None
    return {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "created_at": row["created_at"],
    }


async def create_session(db: aiosqlite.Connection, user_id: str) -> str:
    """Create a persistent session token."""
    token = secrets.token_urlsafe(32)
    token_hash = hash_session_token(token)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=SESSION_TTL_DAYS)
    await db.execute(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (token_hash, user_id, now.isoformat(), expires.isoformat()),
    )
    # Prune expired sessions opportunistically
    await db.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))
    await db.commit()
    return token


async def delete_session(db: aiosqlite.Connection, token: str) -> None:
    await db.execute("DELETE FROM sessions WHERE token = ?", (hash_session_token(token),))
    await db.commit()


def extract_session_token(
    cookie_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: str | None = Header(default=None),
) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return cookie_token


async def get_current_user(
    request: Request,
    cookie_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    """FastAPI dependency returning the authenticated user or raising 401."""
    token = extract_session_token(cookie_token=cookie_token, authorization=authorization)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="未登录或登录已过期")

    token_hash = hash_session_token(token)
    db = await get_db()
    try:
        now = utc_now_iso()
        cursor = await db.execute(
            """
            SELECT u.id, u.username, u.display_name, u.created_at, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (token_hash,),
        )
        row = await cursor.fetchone()
        if not row or row["expires_at"] < now:
            if row:
                await db.execute("DELETE FROM sessions WHERE token = ?", (token_hash,))
                await db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="会话已失效，请重新登录")

        request.state.session_token = token
        return {
            "id": row["id"],
            "username": row["username"],
            "display_name": row["display_name"],
            "created_at": row["created_at"],
        }
    finally:
        await db.close()
