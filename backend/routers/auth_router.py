"""Authentication API endpoints (register, login, logout, current user)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from backend.auth import (
    authenticate_user,
    create_session,
    create_user,
    delete_session,
    get_current_user,
)
from backend.config import SESSION_COOKIE_NAME, SESSION_TTL_DAYS
from backend.db import get_db

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=40)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str | None = Field(default=None, max_length=50)


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=40)
    password: str = Field(..., min_length=1, max_length=128)


def _set_session_cookie(response: Response, token: str) -> None:
    # Note: secure=False is intentional so LAN HTTP clients (e.g. http://192.168.x.x:8000) persist session cookies.
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=False,
        max_age=SESSION_TTL_DAYS * 86400,
        path="/",
    )


@router.post("/register")
async def register(payload: RegisterRequest, response: Response) -> dict:
    db = await get_db()
    try:
        user = await create_user(
            db,
            username=payload.username,
            password=payload.password,
            display_name=payload.display_name,
        )
        token = await create_session(db, user["id"])
        _set_session_cookie(response, token)
        return {"user": user, "token": token}
    finally:
        await db.close()


@router.post("/login")
async def login(payload: LoginRequest, response: Response) -> dict:
    db = await get_db()
    try:
        user = await authenticate_user(db, payload.username, payload.password)
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="用户名或密码错误",
            )
        token = await create_session(db, user["id"])
        _set_session_cookie(response, token)
        return {"user": user, "token": token}
    finally:
        await db.close()


@router.post("/logout")
async def logout(request: Request, response: Response, user: dict = Depends(get_current_user)) -> dict:
    token = getattr(request.state, "session_token", None)
    if token:
        db = await get_db()
        try:
            await delete_session(db, token)
        finally:
            await db.close()
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
async def me(user: dict = Depends(get_current_user)) -> dict:
    return {"user": user}
