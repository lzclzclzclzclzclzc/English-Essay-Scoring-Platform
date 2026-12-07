"""Grading tasks, batch essay photo uploads, human random calibration, parallel AI grading, and CSV export."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import random
import shutil
import uuid
from pathlib import Path
from urllib.parse import quote
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from backend import config
from backend.auth import get_current_user, utc_now_iso
from backend.crypto import decrypt_secret
from backend.db import get_db
from backend.image_utils import (
    get_image_version,
    get_or_create_thumbnail,
    infer_student_label,
    process_and_save_upload,
    remove_thumbnail,
    rotate_saved_image,
)
from backend.llm_grader import cancel_batch_task, get_task_lock, is_batch_running, start_batch_grading_task
from backend.rubric import SAMPLE_PROMPTS, SHANGHAI_RUBRIC_SPEC, compute_band

router = APIRouter(prefix="/api", tags=["tasks"])


class TaskCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    prompt_text: str = Field(..., min_length=1, max_length=5000)
    rubric_notes: str = Field(default="", max_length=3000)
    word_count_min: int = Field(default=120, ge=30, le=500)
    word_count_max: int = Field(default=150, ge=50, le=800)


class TaskUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    prompt_text: str | None = Field(default=None, min_length=1, max_length=5000)
    rubric_notes: str | None = Field(default=None, max_length=3000)
    word_count_min: int | None = Field(default=None, ge=30, le=500)
    word_count_max: int | None = Field(default=None, ge=50, le=800)
    stage: str | None = Field(default=None)


class HumanGradeRequest(BaseModel):
    total_score: float = Field(..., ge=0.0, le=25.0)
    content_score: float | None = Field(default=None, ge=0.0, le=10.0)
    language_score: float | None = Field(default=None, ge=0.0, le=10.0)
    organization_score: float | None = Field(default=None, ge=0.0, le=5.0)
    comment: str = Field(..., min_length=1, max_length=3000)
    transcription: str | None = Field(default=None, max_length=8000)


class EssayPatchRequest(BaseModel):
    student_label: str | None = Field(default=None, min_length=1, max_length=60)
    total_score: float | None = Field(default=None, ge=0.0, le=25.0)
    content_score: float | None = Field(default=None, ge=0.0, le=10.0)
    language_score: float | None = Field(default=None, ge=0.0, le=10.0)
    organization_score: float | None = Field(default=None, ge=0.0, le=5.0)
    comment: str | None = Field(default=None, max_length=3000)


class RotateRequest(BaseModel):
    angle_cw: int = Field(default=90)


class StartAiGradingRequest(BaseModel):
    regrade_all_ai: bool = False
    essay_ids: list[str] | None = None


def _round_half(v: float) -> float:
    return round(float(v) * 2.0) / 2.0


def _serialize_essay(row: Any) -> dict[str, Any]:
    d = dict(row)
    try:
        strengths = json.loads(d.pop("strengths_json", "[]") or "[]")
    except json.JSONDecodeError:
        strengths = []
    try:
        improvements = json.loads(d.pop("improvements_json", "[]") or "[]")
    except json.JSONDecodeError:
        improvements = []

    d["strengths"] = strengths
    d["improvements"] = improvements
    ver = get_image_version(d.get("image_path", ""), fallback=str(d.get("rotation_deg", 0)))
    d["image_url"] = f"/api/tasks/{d['task_id']}/essays/{d['id']}/image?v={ver}"
    d["thumb_url"] = f"/api/tasks/{d['task_id']}/essays/{d['id']}/image?thumb=1&v={ver}"
    return d


def _compute_stats(essays: list[dict[str, Any]]) -> dict[str, Any]:
    total_count = len(essays)
    pending_count = sum(1 for e in essays if e["status"] == "pending")
    human_count = sum(1 for e in essays if e["status"] == "human_graded")
    ai_count = sum(1 for e in essays if e["status"] == "ai_graded")
    queued_count = sum(1 for e in essays if e["status"] == "ai_queued")
    grading_count = sum(1 for e in essays if e["status"] == "ai_grading")
    failed_count = sum(1 for e in essays if e["status"] == "failed")

    scored = [
        e
        for e in essays
        if e["status"] in ("human_graded", "ai_graded") and e["total_score"] is not None
    ]
    scores = [float(e["total_score"]) for e in scored]
    avg_score = round(sum(scores) / len(scores), 2) if scores else None
    max_score = max(scores) if scores else None
    min_score = min(scores) if scores else None

    c_scores = [float(e["content_score"]) for e in scored if e["content_score"] is not None]
    l_scores = [float(e["language_score"]) for e in scored if e["language_score"] is not None]
    o_scores = [float(e["organization_score"]) for e in scored if e["organization_score"] is not None]

    band_dist = {"A": 0, "B": 0, "C": 0, "D": 0, "E": 0}
    for e in scored:
        b = e.get("band") or compute_band(float(e["total_score"]))
        if b in band_dist:
            band_dist[b] += 1

    return {
        "total_count": total_count,
        "pending_count": pending_count,
        "human_count": human_count,
        "ai_count": ai_count,
        "queued_count": queued_count,
        "grading_count": grading_count,
        "failed_count": failed_count,
        "graded_count": human_count + ai_count,
        "avg_score": avg_score,
        "max_score": max_score,
        "min_score": min_score,
        "avg_content": round(sum(c_scores) / len(c_scores), 2) if c_scores else None,
        "avg_language": round(sum(l_scores) / len(l_scores), 2) if l_scores else None,
        "avg_organization": round(sum(o_scores) / len(o_scores), 2) if o_scores else None,
        "band_distribution": band_dist,
    }


async def _get_owned_task(db: Any, task_id: str, user_id: str) -> dict[str, Any]:
    cur = await db.execute(
        "SELECT * FROM grading_tasks WHERE id = ? AND user_id = ?",
        (task_id, user_id),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="批改任务不存在或无权访问")
    return dict(row)


async def _build_task_detail(db: Any, task_id: str, user_id: str) -> dict[str, Any]:
    task = await _get_owned_task(db, task_id, user_id)
    cur = await db.execute(
        "SELECT * FROM essays WHERE task_id = ? ORDER BY created_at ASC",
        (task_id,),
    )
    essays = [_serialize_essay(r) for r in await cur.fetchall()]
    stats = _compute_stats(essays)
    task["stats"] = stats
    task["essays"] = essays
    task["is_batch_running"] = is_batch_running(task_id)
    return task


def _empty_stats() -> dict[str, Any]:
    return {
        "total_count": 0,
        "pending_count": 0,
        "human_count": 0,
        "ai_count": 0,
        "queued_count": 0,
        "grading_count": 0,
        "failed_count": 0,
        "graded_count": 0,
        "avg_score": None,
        "max_score": None,
        "min_score": None,
        "avg_content": None,
        "avg_language": None,
        "avg_organization": None,
        "band_distribution": {"A": 0, "B": 0, "C": 0, "D": 0, "E": 0},
    }


def _stats_from_agg_row(row: Any) -> dict[str, Any]:
    human_count = int(row["human_count"] or 0)
    ai_count = int(row["ai_count"] or 0)
    return {
        "total_count": int(row["total_count"] or 0),
        "pending_count": int(row["pending_count"] or 0),
        "human_count": human_count,
        "ai_count": ai_count,
        "queued_count": int(row["queued_count"] or 0),
        "grading_count": int(row["grading_count"] or 0),
        "failed_count": int(row["failed_count"] or 0),
        "graded_count": human_count + ai_count,
        "avg_score": round(float(row["avg_score"]), 2) if row["avg_score"] is not None else None,
        "max_score": float(row["max_score"]) if row["max_score"] is not None else None,
        "min_score": float(row["min_score"]) if row["min_score"] is not None else None,
        "avg_content": round(float(row["avg_content"]), 2) if row["avg_content"] is not None else None,
        "avg_language": round(float(row["avg_language"]), 2) if row["avg_language"] is not None else None,
        "avg_organization": round(float(row["avg_organization"]), 2) if row["avg_organization"] is not None else None,
        "band_distribution": {
            "A": int(row["band_a"] or 0),
            "B": int(row["band_b"] or 0),
            "C": int(row["band_c"] or 0),
            "D": int(row["band_d"] or 0),
            "E": int(row["band_e"] or 0),
        },
    }


@router.get("/rubric")
async def get_rubric() -> dict[str, Any]:
    return {"rubric": SHANGHAI_RUBRIC_SPEC, "samples": SAMPLE_PROMPTS}


@router.get("/tasks")
async def list_tasks(user: dict = Depends(get_current_user)) -> dict[str, Any]:
    db = await get_db()
    try:
        cur = await db.execute(
            "SELECT * FROM grading_tasks WHERE user_id = ? ORDER BY updated_at DESC",
            (user["id"],),
        )
        rows = [dict(r) for r in await cur.fetchall()]
        if not rows:
            return {"tasks": []}

        stats_cur = await db.execute(
            """
            SELECT
                e.task_id,
                COUNT(*) AS total_count,
                SUM(CASE WHEN e.status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN e.status = 'human_graded' THEN 1 ELSE 0 END) AS human_count,
                SUM(CASE WHEN e.status = 'ai_graded' THEN 1 ELSE 0 END) AS ai_count,
                SUM(CASE WHEN e.status = 'ai_queued' THEN 1 ELSE 0 END) AS queued_count,
                SUM(CASE WHEN e.status = 'ai_grading' THEN 1 ELSE 0 END) AS grading_count,
                SUM(CASE WHEN e.status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                AVG(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL THEN e.total_score END) AS avg_score,
                MAX(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL THEN e.total_score END) AS max_score,
                MIN(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL THEN e.total_score END) AS min_score,
                AVG(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL THEN e.content_score END) AS avg_content,
                AVG(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL THEN e.language_score END) AS avg_language,
                AVG(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL THEN e.organization_score END) AS avg_organization,
                SUM(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL AND (e.band = 'A' OR (e.band = '' AND e.total_score >= 21)) THEN 1 ELSE 0 END) AS band_a,
                SUM(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL AND (e.band = 'B' OR (e.band = '' AND e.total_score >= 17 AND e.total_score < 21)) THEN 1 ELSE 0 END) AS band_b,
                SUM(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL AND (e.band = 'C' OR (e.band = '' AND e.total_score >= 13 AND e.total_score < 17)) THEN 1 ELSE 0 END) AS band_c,
                SUM(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL AND (e.band = 'D' OR (e.band = '' AND e.total_score >= 8 AND e.total_score < 13)) THEN 1 ELSE 0 END) AS band_d,
                SUM(CASE WHEN e.status IN ('human_graded', 'ai_graded') AND e.total_score IS NOT NULL AND (e.band = 'E' OR (e.band = '' AND e.total_score < 8)) THEN 1 ELSE 0 END) AS band_e
            FROM essays e
            JOIN grading_tasks t ON t.id = e.task_id
            WHERE t.user_id = ?
            GROUP BY e.task_id
            """,
            (user["id"],),
        )
        stats_by_task = {
            r["task_id"]: _stats_from_agg_row(r)
            for r in await stats_cur.fetchall()
        }

        for t in rows:
            t["stats"] = stats_by_task.get(t["id"]) or _empty_stats()
            t["is_batch_running"] = is_batch_running(t["id"])
        return {"tasks": rows}
    finally:
        await db.close()


@router.post("/tasks")
async def create_task(payload: TaskCreateRequest, user: dict = Depends(get_current_user)) -> dict[str, Any]:
    if payload.word_count_min > payload.word_count_max:
        raise HTTPException(status_code=400, detail="最少词数不能大于最多词数")

    task_id = str(uuid.uuid4())
    now = utc_now_iso()
    db = await get_db()
    try:
        await db.execute(
            """
            INSERT INTO grading_tasks (
                id, user_id, title, prompt_text, rubric_notes,
                word_count_min, word_count_max, stage, ai_job_status, ai_job_error,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'upload', 'idle', '', ?, ?)
            """,
            (
                task_id,
                user["id"],
                payload.title.strip(),
                payload.prompt_text.strip(),
                payload.rubric_notes.strip(),
                payload.word_count_min,
                payload.word_count_max,
                now,
                now,
            ),
        )
        await db.commit()
        return {"task": await _build_task_detail(db, task_id, user["id"])}
    finally:
        await db.close()


@router.get("/tasks/{task_id}")
async def get_task(task_id: str, user: dict = Depends(get_current_user)) -> dict[str, Any]:
    db = await get_db()
    try:
        return {"task": await _build_task_detail(db, task_id, user["id"])}
    finally:
        await db.close()


@router.patch("/tasks/{task_id}")
async def update_task(
    task_id: str,
    payload: TaskUpdateRequest,
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    valid_stages = {"prompt", "upload", "calibrate", "ai_grading", "completed"}
    if payload.stage is not None and payload.stage not in valid_stages:
        raise HTTPException(status_code=400, detail="无效的流程阶段")

    db = await get_db()
    try:
        task = await _get_owned_task(db, task_id, user["id"])
        new_min = payload.word_count_min if payload.word_count_min is not None else task["word_count_min"]
        new_max = payload.word_count_max if payload.word_count_max is not None else task["word_count_max"]
        if new_min > new_max:
            raise HTTPException(status_code=400, detail="最少词数不能大于最多词数")

        await db.execute(
            """
            UPDATE grading_tasks
            SET title = ?, prompt_text = ?, rubric_notes = ?,
                word_count_min = ?, word_count_max = ?, stage = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (
                payload.title.strip() if payload.title is not None else task["title"],
                payload.prompt_text.strip() if payload.prompt_text is not None else task["prompt_text"],
                payload.rubric_notes.strip() if payload.rubric_notes is not None else task["rubric_notes"],
                new_min,
                new_max,
                payload.stage if payload.stage is not None else task["stage"],
                utc_now_iso(),
                task_id,
                user["id"],
            ),
        )
        await db.commit()
        return {"task": await _build_task_detail(db, task_id, user["id"])}
    finally:
        await db.close()


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: str, user: dict = Depends(get_current_user)) -> dict[str, Any]:
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
    finally:
        await db.close()

    await cancel_batch_task(task_id)

    db = await get_db()
    try:
        e_cur = await db.execute("SELECT image_path FROM essays WHERE task_id = ?", (task_id,))
        essay_paths = [r["image_path"] for r in await e_cur.fetchall()]
        await db.execute("DELETE FROM grading_tasks WHERE id = ? AND user_id = ?", (task_id, user["id"]))
        await db.commit()
    finally:
        await db.close()

    for rel_p in essay_paths:
        remove_thumbnail(rel_p)

    upload_root = config.UPLOAD_DIR.resolve()
    task_dir = (config.UPLOAD_DIR / task_id).resolve()
    if task_dir != upload_root and task_dir.is_relative_to(upload_root) and task_dir.exists():
        shutil.rmtree(task_dir, ignore_errors=True)
    return {"ok": True}


@router.post("/tasks/{task_id}/essays")
async def upload_essays(
    task_id: str,
    files: list[UploadFile] = File(...),
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    if not files:
        raise HTTPException(status_code=400, detail="请至少选择一张作文图片上传")

    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
        count_cur = await db.execute("SELECT COUNT(*) AS cnt FROM essays WHERE task_id = ?", (task_id,))
        existing_cnt = int((await count_cur.fetchone())["cnt"])

        uploaded: list[dict[str, Any]] = []
        saved_paths: list[Path] = []
        upload_root = config.UPLOAD_DIR.resolve()
        now = utc_now_iso()

        try:
            for idx, file in enumerate(files, start=1):
                essay_id = str(uuid.uuid4())
                orig_name = file.filename or f"essay_{existing_cnt + idx}.jpg"
                buf = bytearray()
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    buf.extend(chunk)
                    if len(buf) > config.MAX_IMAGE_SIZE_BYTES:
                        raise HTTPException(status_code=400, detail=f"图片 {orig_name} 超过 20MB 限制")
                raw = bytes(buf)

                rel_path, mime_type, width, height = await asyncio.to_thread(
                    process_and_save_upload,
                    raw_bytes=raw,
                    original_filename=orig_name,
                    task_id=task_id,
                    essay_id=essay_id,
                )
                saved_paths.append((config.UPLOAD_DIR / rel_path).resolve())
                label = infer_student_label(orig_name, existing_cnt + idx)
                await db.execute(
                    """
                    INSERT INTO essays (
                        id, task_id, student_label, original_filename, image_path,
                        mime_type, width, height, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
                    """,
                    (essay_id, task_id, label, orig_name, rel_path, mime_type, width, height, now),
                )
                e_cur = await db.execute("SELECT * FROM essays WHERE id = ?", (essay_id,))
                uploaded.append(_serialize_essay(await e_cur.fetchone()))

            await db.execute(
                "UPDATE grading_tasks SET updated_at = ? WHERE id = ?",
                (now, task_id),
            )
            await db.commit()
        except Exception:
            try:
                await db.rollback()
            except Exception:
                pass
            for p in saved_paths:
                if p != upload_root and p.is_relative_to(upload_root):
                    p.unlink(missing_ok=True)
            raise
        return {"uploaded": uploaded, "task": await _build_task_detail(db, task_id, user["id"])}
    finally:
        await db.close()


@router.get("/tasks/{task_id}/essays/{essay_id}/image")
async def get_essay_image(
    task_id: str,
    essay_id: str,
    thumb: bool = Query(default=False),
    user: dict = Depends(get_current_user),
) -> FileResponse:
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
        cur = await db.execute(
            "SELECT image_path, mime_type FROM essays WHERE id = ? AND task_id = ?",
            (essay_id, task_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="作文不存在")
        cache_headers = {"Cache-Control": "private, max-age=3600"}
        if thumb:
            thumb_path = await asyncio.to_thread(get_or_create_thumbnail, row["image_path"])
            return FileResponse(thumb_path, media_type="image/jpeg", headers=cache_headers)
        upload_root = config.UPLOAD_DIR.resolve()
        full_path = (config.UPLOAD_DIR / row["image_path"]).resolve()
        if not full_path.is_relative_to(upload_root) or not full_path.exists():
            raise HTTPException(status_code=404, detail="作文图片文件已丢失")
        return FileResponse(full_path, media_type=row["mime_type"], headers=cache_headers)
    finally:
        await db.close()


@router.post("/tasks/{task_id}/essays/{essay_id}/rotate")
async def rotate_essay(
    task_id: str,
    essay_id: str,
    payload: RotateRequest,
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
        if is_batch_running(task_id):
            raise HTTPException(status_code=409, detail="当前任务正在并行批改中，暂不支持旋转作文图片")
        cur = await db.execute(
            "SELECT image_path, rotation_deg FROM essays WHERE id = ? AND task_id = ?",
            (essay_id, task_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="作文不存在")

        width, height = await asyncio.to_thread(rotate_saved_image, row["image_path"], angle_cw=payload.angle_cw)
        new_rot = (int(row["rotation_deg"] or 0) + payload.angle_cw) % 360
        await db.execute(
            "UPDATE essays SET width = ?, height = ?, rotation_deg = ? WHERE id = ?",
            (width, height, new_rot, essay_id),
        )
        await db.commit()
        e_cur = await db.execute("SELECT * FROM essays WHERE id = ?", (essay_id,))
        return {"essay": _serialize_essay(await e_cur.fetchone())}
    finally:
        await db.close()


@router.delete("/tasks/{task_id}/essays/{essay_id}")
async def delete_essay(
    task_id: str,
    essay_id: str,
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
        if is_batch_running(task_id):
            raise HTTPException(status_code=409, detail="当前任务正在并行批改中，暂不支持删除作文")
        cur = await db.execute(
            "SELECT image_path FROM essays WHERE id = ? AND task_id = ?",
            (essay_id, task_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="作文不存在")
        rel_path = row["image_path"]
        await db.execute("DELETE FROM essays WHERE id = ? AND task_id = ?", (essay_id, task_id))
        await db.execute("UPDATE grading_tasks SET updated_at = ? WHERE id = ?", (utc_now_iso(), task_id))
        await db.commit()
    finally:
        await db.close()

    upload_root = config.UPLOAD_DIR.resolve()
    full_path = (config.UPLOAD_DIR / rel_path).resolve()
    if full_path.is_relative_to(upload_root) and full_path.exists():
        full_path.unlink(missing_ok=True)
    remove_thumbnail(rel_path)
    return {"ok": True}


@router.get("/tasks/{task_id}/random-ungraded")
async def pick_random_ungraded(
    task_id: str,
    exclude_id: str | None = Query(default=None),
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    """Randomly pick one pending (ungraded) essay for human calibration."""
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
        cur = await db.execute(
            "SELECT * FROM essays WHERE task_id = ? AND status = 'pending'",
            (task_id,),
        )
        candidates = [_serialize_essay(r) for r in await cur.fetchall()]
        if not candidates:
            return {"essay": None, "remaining_pending": 0}

        filtered = [c for c in candidates if c["id"] != exclude_id] if exclude_id else candidates
        pool = filtered if filtered else candidates
        chosen = random.choice(pool)
        return {"essay": chosen, "remaining_pending": len(candidates)}
    finally:
        await db.close()


@router.post("/tasks/{task_id}/essays/{essay_id}/human-grade")
async def submit_human_grade(
    task_id: str,
    essay_id: str,
    payload: HumanGradeRequest,
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    """Save teacher's manual score and feedback as calibration basis for LLM."""
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
        cur = await db.execute(
            "SELECT * FROM essays WHERE id = ? AND task_id = ?",
            (essay_id, task_id),
        )
        if not await cur.fetchone():
            raise HTTPException(status_code=404, detail="作文不存在")

        c = _round_half(payload.content_score) if payload.content_score is not None else None
        l = _round_half(payload.language_score) if payload.language_score is not None else None
        o = _round_half(payload.organization_score) if payload.organization_score is not None else None

        if c is not None and l is not None and o is not None:
            total = _round_half(max(0.0, min(25.0, c + l + o)))
        else:
            total = _round_half(payload.total_score)

        band = compute_band(total)
        now = utc_now_iso()

        await db.execute(
            """
            UPDATE essays
            SET status = 'human_graded',
                grader_type = 'human',
                content_score = ?,
                language_score = ?,
                organization_score = ?,
                total_score = ?,
                band = ?,
                comment = ?,
                transcription = COALESCE(?, transcription),
                error_message = '',
                graded_at = ?
            WHERE id = ? AND task_id = ?
            """,
            (
                c,
                l,
                o,
                total,
                band,
                payload.comment.strip(),
                payload.transcription.strip() if payload.transcription is not None else None,
                now,
                essay_id,
                task_id,
            ),
        )
        await db.execute(
            "UPDATE grading_tasks SET stage = CASE WHEN stage IN ('prompt', 'upload') THEN 'calibrate' ELSE stage END, updated_at = ? WHERE id = ?",
            (now, task_id),
        )
        await db.commit()
        return {"task": await _build_task_detail(db, task_id, user["id"])}
    finally:
        await db.close()


@router.patch("/tasks/{task_id}/essays/{essay_id}")
async def patch_essay(
    task_id: str,
    essay_id: str,
    payload: EssayPatchRequest,
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    """Rename student label or manually adjust an AI-graded essay's score/comment."""
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
        cur = await db.execute(
            "SELECT * FROM essays WHERE id = ? AND task_id = ?",
            (essay_id, task_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="作文不存在")

        essay = dict(row)
        score_or_comment_changed = any(
            v is not None
            for v in (
                payload.total_score,
                payload.content_score,
                payload.language_score,
                payload.organization_score,
                payload.comment,
            )
        )
        if score_or_comment_changed and essay["status"] not in ("human_graded", "ai_graded"):
            raise HTTPException(
                status_code=400,
                detail="待批改或批改失败的作文不能直接微调分数，请先完成人工或 AI 批改",
            )

        new_label = payload.student_label.strip() if payload.student_label is not None else essay["student_label"]

        c = _round_half(payload.content_score) if payload.content_score is not None else essay["content_score"]
        l = _round_half(payload.language_score) if payload.language_score is not None else essay["language_score"]
        o = _round_half(payload.organization_score) if payload.organization_score is not None else essay["organization_score"]

        if payload.total_score is not None:
            total = _round_half(payload.total_score)
        elif (
            (payload.content_score is not None or payload.language_score is not None or payload.organization_score is not None)
            and c is not None
            and l is not None
            and o is not None
        ):
            total = _round_half(max(0.0, min(25.0, c + l + o)))
        else:
            total = essay["total_score"]

        new_band = compute_band(float(total)) if total is not None else essay["band"]
        new_comment = payload.comment.strip() if payload.comment is not None else essay["comment"]

        new_grader_type = essay["grader_type"]
        if score_or_comment_changed and essay["status"] == "ai_graded":
            new_grader_type = "ai_edited"

        await db.execute(
            """
            UPDATE essays
            SET student_label = ?,
                content_score = ?,
                language_score = ?,
                organization_score = ?,
                total_score = ?,
                band = ?,
                comment = ?,
                grader_type = ?
            WHERE id = ? AND task_id = ?
            """,
            (new_label, c, l, o, total, new_band, new_comment, new_grader_type, essay_id, task_id),
        )
        await db.execute("UPDATE grading_tasks SET updated_at = ? WHERE id = ?", (utc_now_iso(), task_id))
        await db.commit()
        return {"task": await _build_task_detail(db, task_id, user["id"])}
    finally:
        await db.close()


@router.post("/tasks/{task_id}/start-ai-grading")
async def start_ai_grading(
    task_id: str,
    payload: StartAiGradingRequest,
    user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    """Validate >=1 human calibration & API key, then trigger parallel LLM batch grading."""
    async with get_task_lock(task_id):
        db = await get_db()
        try:
            await _get_owned_task(db, task_id, user["id"])

            # Enforce requirement 3c: at least 1 human-graded essay
            h_cur = await db.execute(
                "SELECT COUNT(*) AS cnt FROM essays WHERE task_id = ? AND status = 'human_graded'",
                (task_id,),
            )
            human_cnt = int((await h_cur.fetchone())["cnt"])
            if human_cnt < 1:
                raise HTTPException(
                    status_code=400,
                    detail="请至少人工批改 1 篇作文作为评分标杆后，再开始 AI 并行批改。",
                )

            # Ensure user configured API key
            s_cur = await db.execute("SELECT api_key FROM user_settings WHERE user_id = ?", (user["id"],))
            s_row = await s_cur.fetchone()
            saved_api_key = decrypt_secret(s_row["api_key"]).strip() if s_row else ""
            if not s_row or not saved_api_key:
                raise HTTPException(
                    status_code=400,
                    detail="尚未配置 API Key，请先在右上角“模型配置”中填写 API Key（Base URL 默认为 DeepSeek）。",
                )

            if is_batch_running(task_id):
                raise HTTPException(status_code=409, detail="当前任务正在并行批改中，请等待本轮完成。")

            if payload.regrade_all_ai:
                await db.execute(
                    """
                    UPDATE essays
                    SET status = 'pending',
                        grader_type = '',
                        content_score = NULL,
                        language_score = NULL,
                        organization_score = NULL,
                        total_score = NULL,
                        band = '',
                        comment = '',
                        strengths_json = '[]',
                        improvements_json = '[]',
                        transcription = '',
                        word_count_estimate = NULL,
                        calibration_comparison = '',
                        error_message = '',
                        graded_at = NULL
                    WHERE task_id = ? AND status IN ('ai_graded', 'failed')
                    """,
                    (task_id,),
                )
                await db.commit()

            # Check whether there are remaining essays to grade
            if payload.essay_ids is not None:
                if len(payload.essay_ids) == 0:
                    return {
                        "started": False,
                        "message": "未选择待批改作文",
                        "task": await _build_task_detail(db, task_id, user["id"]),
                    }
                placeholders = ",".join("?" for _ in payload.essay_ids)
                r_cur = await db.execute(
                    f"SELECT COUNT(*) AS cnt FROM essays WHERE task_id = ? AND id IN ({placeholders}) AND status != 'human_graded'",
                    (task_id, *payload.essay_ids),
                )
                remaining_cnt = int((await r_cur.fetchone())["cnt"])
            else:
                r_cur = await db.execute(
                    "SELECT COUNT(*) AS cnt FROM essays WHERE task_id = ? AND status IN ('pending', 'failed')",
                    (task_id,),
                )
                remaining_cnt = int((await r_cur.fetchone())["cnt"])

            if remaining_cnt == 0:
                if payload.essay_ids is None:
                    await db.execute(
                        "UPDATE grading_tasks SET stage = 'completed', ai_job_status = 'completed', ai_job_error = '', updated_at = ? WHERE id = ?",
                        (utc_now_iso(), task_id),
                    )
                    await db.commit()
                return {
                    "started": False,
                    "message": "所有作文均已批改完成",
                    "task": await _build_task_detail(db, task_id, user["id"]),
                }

            # Mark remaining target essays queued before returning so UI immediately reflects active job
            if payload.essay_ids:
                placeholders = ",".join("?" for _ in payload.essay_ids)
                await db.execute(
                    f"UPDATE essays SET status = 'ai_queued', error_message = '' WHERE task_id = ? AND id IN ({placeholders}) AND status != 'human_graded'",
                    (task_id, *payload.essay_ids),
                )
            else:
                await db.execute(
                    "UPDATE essays SET status = 'ai_queued', error_message = '' WHERE task_id = ? AND status IN ('pending', 'failed')",
                    (task_id,),
                )
            await db.execute(
                "UPDATE grading_tasks SET stage = 'ai_grading', ai_job_status = 'running', ai_job_error = '', updated_at = ? WHERE id = ?",
                (utc_now_iso(), task_id),
            )
            await db.commit()

            started = start_batch_grading_task(task_id=task_id, user_id=user["id"], essay_ids=payload.essay_ids)
            if not started:
                raise HTTPException(status_code=409, detail="当前任务正在并行批改中，请等待本轮完成。")
            return {"started": True, "remaining_count": remaining_cnt, "task": await _build_task_detail(db, task_id, user["id"])}
        finally:
            await db.close()


@router.get("/tasks/{task_id}/events")
async def stream_task_events(
    task_id: str,
    request: Request,
    user: dict = Depends(get_current_user),
) -> StreamingResponse:
    """Server-Sent Events stream pushing live parallel grading updates."""
    db = await get_db()
    try:
        await _get_owned_task(db, task_id, user["id"])
    finally:
        await db.close()

    async def event_generator():
        last_fingerprint = ""
        idle_seconds = 0
        while True:
            if await request.is_disconnected():
                break

            conn = await get_db()
            try:
                detail = await _build_task_detail(conn, task_id, user["id"])
            except HTTPException as exc:
                if exc.status_code == 404:
                    yield "event: deleted\ndata: {}\n\n"
                    break
                raise
            finally:
                await conn.close()

            payload_str = json.dumps({"task": detail}, ensure_ascii=False)
            if payload_str != last_fingerprint:
                last_fingerprint = payload_str
                idle_seconds = 0
                yield f"data: {payload_str}\n\n"
            else:
                idle_seconds += 1
                if idle_seconds >= 15:
                    idle_seconds = 0
                    yield ": keepalive\n\n"

            if not detail["is_batch_running"] and detail["ai_job_status"] != "running":
                break
            await asyncio.sleep(1.0)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/tasks/{task_id}/export")
async def export_task_csv(task_id: str, user: dict = Depends(get_current_user)) -> StreamingResponse:
    """Export grading results as UTF-8 BOM CSV for Excel/WPS."""
    db = await get_db()
    try:
        detail = await _build_task_detail(db, task_id, user["id"])
    finally:
        await db.close()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "学生标识",
        "原始文件名",
        "批改方式",
        "状态",
        "总分(25)",
        "档次",
        "内容分(10)",
        "语言分(10)",
        "组织结构分(5)",
        "估算词数",
        "总评语",
        "亮点",
        "扣分点与修改建议",
        "识别作文原文",
    ])

    grader_label = {
        "human": "人工标杆",
        "ai": "AI 批改",
        "ai_edited": "AI 批改(教师微调)",
        "": "未批改",
    }

    for e in detail["essays"]:
        writer.writerow([
            e["student_label"],
            e["original_filename"],
            grader_label.get(e["grader_type"], e["grader_type"]),
            e["status"],
            e["total_score"] if e["total_score"] is not None else "",
            e["band"],
            e["content_score"] if e["content_score"] is not None else "",
            e["language_score"] if e["language_score"] is not None else "",
            e["organization_score"] if e["organization_score"] is not None else "",
            e["word_count_estimate"] if e["word_count_estimate"] is not None else "",
            e["comment"],
            " | ".join(e.get("strengths") or []),
            " | ".join(e.get("improvements") or []),
            e["transcription"],
        ])

    csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
    ascii_title = "".join(c for c in detail["title"] if c.isascii() and (c.isalnum() or c in "-_ ")).strip() or "essay_grades"
    utf8_name = quote(f"{detail['title']}_评分结果.csv")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{ascii_title}.csv"; filename*=UTF-8\'\'{utf8_name}'
        },
    )
