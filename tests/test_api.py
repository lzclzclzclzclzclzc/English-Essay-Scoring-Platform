"""End-to-end API tests covering auth, settings, Shanghai rubric, calibration, and parallel LLM grading."""

from __future__ import annotations

import asyncio
import hashlib
import importlib
import io
import json
import os
import sqlite3
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw


def _make_essay_png_bytes(text: str, size: tuple[int, int] = (400, 300), color: str = "white") -> bytes:
    img = Image.new("RGB", size, color=color)
    draw = ImageDraw.Draw(img)
    draw.text((20, 20), text, fill="black")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    db_path = data_dir / "test.db"
    monkeypatch.setenv("ESSAY_DATA_DIR", str(data_dir))
    monkeypatch.setenv("ESSAY_DB_PATH", str(db_path))

    # Reload config & db modules so they pick up tmp_path env vars
    import backend.config as config_mod
    import backend.crypto as crypto_mod
    import backend.db as db_mod
    import backend.auth as auth_mod
    import backend.image_utils as img_mod
    import backend.llm_grader as grader_mod
    import backend.routers.auth_router as auth_router_mod
    import backend.routers.settings_router as settings_router_mod
    import backend.routers.tasks_router as tasks_router_mod
    import backend.main as main_mod

    importlib.reload(config_mod)
    importlib.reload(crypto_mod)
    importlib.reload(db_mod)
    importlib.reload(auth_mod)
    importlib.reload(img_mod)
    importlib.reload(grader_mod)
    importlib.reload(auth_router_mod)
    importlib.reload(settings_router_mod)
    importlib.reload(tasks_router_mod)
    importlib.reload(main_mod)

    with TestClient(main_mod.app) as c:
        yield c


def test_multi_user_auth_and_isolation(client: TestClient):
    # Weak password rejected
    r = client.post("/api/auth/register", json={"username": "teacher1", "password": "123"})
    assert r.status_code in (400, 422)

    # Register teacher1
    r = client.post(
        "/api/auth/register",
        json={"username": "teacher1", "password": "secret123", "display_name": "张老师"},
    )
    assert r.status_code == 200
    assert r.json()["user"]["display_name"] == "张老师"

    # Duplicate username rejected
    r_dup = client.post("/api/auth/register", json={"username": "Teacher1", "password": "secret123"})
    assert r_dup.status_code == 409

    # Teacher1 creates a task
    t_res = client.post(
        "/api/tasks",
        json={
            "title": "高三一模作文",
            "prompt_text": "Write an email to Mr. Zhang...",
            "rubric_notes": "Must include 3 points",
        },
    )
    assert t_res.status_code == 200
    task_id = t_res.json()["task"]["id"]

    # Logout and verify unauthenticated access fails
    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/tasks").status_code == 401

    # Register teacher2 and verify isolation
    r2 = client.post("/api/auth/register", json={"username": "teacher2", "password": "password2"})
    assert r2.status_code == 200
    assert client.get("/api/tasks").json()["tasks"] == []
    assert client.get(f"/api/tasks/{task_id}").status_code == 404


def test_settings_defaults_masking_and_test_connection(client: TestClient):
    client.post("/api/auth/register", json={"username": "cfg_user", "password": "secret123"})
    s = client.get("/api/settings").json()
    assert s["base_url"] == "https://api.deepseek.com"
    assert s["model"] == "deepseek-flash"
    assert s["has_api_key"] is False
    assert s["request_timeout"] == 600
    assert s["reasoning_effort"] == ""
    assert s["available_reasoning_efforts"] == []

    # Concurrency > 30 is rejected
    bad_conc = client.put(
        "/api/settings",
        json={"base_url": "https://api.deepseek.com", "model": "deepseek-flash", "concurrency": 31},
    )
    assert bad_conc.status_code == 422

    # Update API key, concurrency (30), timeout (900), and reasoning_effort
    u = client.put(
        "/api/settings",
        json={
            "base_url": "https://api.deepseek.com/",
            "api_key": "sk-test-1234567890abcd",
            "model": "deepseek-flash",
            "concurrency": 30,
            "request_timeout": 900,
            "reasoning_effort": "high",
        },
    ).json()
    assert u["base_url"] == "https://api.deepseek.com"
    assert u["has_api_key"] is True
    assert u["concurrency"] == 30
    assert u["request_timeout"] == 900
    assert u["reasoning_effort"] == "high"
    assert "sk-t" in u["masked_api_key"]
    assert "abcd" in u["masked_api_key"]
    assert "1234567890" not in u["masked_api_key"]

    # Updating concurrency without re-sending api_key preserves saved api_key
    u2 = client.put(
        "/api/settings",
        json={
            "base_url": "https://api.deepseek.com",
            "model": "deepseek-flash",
            "concurrency": 8,
            "request_timeout": 600,
            "reasoning_effort": "low",
        },
    ).json()
    assert u2["has_api_key"] is True
    assert u2["concurrency"] == 8
    assert u2["request_timeout"] == 600
    assert u2["reasoning_effort"] == "low"

    # Test connection probes and returns supported reasoning efforts
    class ProbeCompletions:
        async def create(self, **kwargs):
            return SimpleNamespace(
                model="deepseek-flash",
                choices=[SimpleNamespace(message=SimpleNamespace(content="OK"))],
            )

    class ProbeModels:
        async def list(self):
            return SimpleNamespace(data=[])

    class ProbeClient:
        def __init__(self, *args, **kwargs):
            self.chat = SimpleNamespace(completions=ProbeCompletions())
            self.models = ProbeModels()

        async def close(self):
            return None

    with patch("backend.llm_grader.AsyncOpenAI", ProbeClient):
        t_res = client.post("/api/settings/test", json={}).json()
    assert t_res["ok"] is True
    assert t_res["supported_reasoning_efforts"] == ["none", "low", "high", "max"]
    assert client.get("/api/settings").json()["available_reasoning_efforts"] == ["none", "low", "high", "max"]

    # Balance query endpoint returns DeepSeek balance_infos cleanly
    import httpx

    class FakeHttpClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def get(self, url, headers=None):
            req = httpx.Request("GET", url)
            return httpx.Response(
                200,
                request=req,
                json={
                    "is_available": True,
                    "balance_infos": [
                        {
                            "currency": "CNY",
                            "total_balance": "110.00",
                            "granted_balance": "10.00",
                            "topped_up_balance": "100.00",
                        }
                    ],
                },
            )

    with patch("backend.llm_grader.httpx.AsyncClient", FakeHttpClient):
        b_res = client.post("/api/settings/balance", json={}).json()
    assert b_res["ok"] is True
    assert b_res["is_available"] is True
    assert b_res["balances"][0]["total_balance"] == "110.00"


def test_full_workflow_upload_random_calibrate_and_parallel_ai(client: TestClient):
    # 1. Login & set API key
    client.post("/api/auth/register", json={"username": "ms_li", "password": "secret123"})
    client.put(
        "/api/settings",
        json={
            "base_url": "https://api.deepseek.com",
            "api_key": "sk-mock-key-9999",
            "model": "deepseek-flash",
            "concurrency": 3,
        },
    )

    # Verify Shanghai rubric endpoint
    rubric_res = client.get("/api/rubric").json()
    assert rubric_res["rubric"]["total_max"] == 25
    assert len(rubric_res["rubric"]["dimensions"]) == 3

    # 2. Step A: Create task
    task_res = client.post(
        "/api/tasks",
        json={
            "title": "上海高考模拟：科技节建议信",
            "prompt_text": "Write an email proposing activities for the Campus Science Festival.",
            "rubric_notes": "1. Willingness 2. Concrete proposal 3. Expected impact",
            "word_count_min": 120,
            "word_count_max": 150,
        },
    )
    assert task_res.status_code == 200
    task_id = task_res.json()["task"]["id"]

    # 3. Step B: Upload 4 essay photos (1 photo per essay)
    files = [
        ("files", ("alice.png", _make_essay_png_bytes("Alice essay", (400, 300)), "image/png")),
        ("files", ("bob.png", _make_essay_png_bytes("Bob essay", (400, 300)), "image/png")),
        ("files", ("carol.png", _make_essay_png_bytes("Carol essay", (400, 300)), "image/png")),
        ("files", ("david.png", _make_essay_png_bytes("David essay", (400, 300)), "image/png")),
    ]
    up_res = client.post(f"/api/tasks/{task_id}/essays", files=files)
    assert up_res.status_code == 200
    essays = up_res.json()["task"]["essays"]
    assert len(essays) == 4

    # Verify rotate changes 400x300 -> 300x400
    rot_res = client.post(f"/api/tasks/{task_id}/essays/{essays[0]['id']}/rotate", json={"angle_cw": 90})
    assert rot_res.status_code == 200
    assert rot_res.json()["essay"]["width"] == 300
    assert rot_res.json()["essay"]["height"] == 400

    # Verify image serving works for owner
    img_res = client.get(f"/api/tasks/{task_id}/essays/{essays[0]['id']}/image")
    assert img_res.status_code == 200
    assert img_res.headers["content-type"].startswith("image/")

    # 4. Step C: Enforce at least 1 human-graded essay before AI batch grading
    blocked = client.post(f"/api/tasks/{task_id}/start-ai-grading", json={})
    assert blocked.status_code == 400
    assert "至少人工批改 1 篇" in blocked.json()["detail"]

    # Random ungraded selection + exclusion
    pick1 = client.get(f"/api/tasks/{task_id}/random-ungraded").json()
    assert pick1["essay"] is not None
    assert pick1["remaining_pending"] == 4
    first_id = pick1["essay"]["id"]

    pick2 = client.get(f"/api/tasks/{task_id}/random-ungraded?exclude_id={first_id}").json()
    assert pick2["essay"] is not None
    assert pick2["essay"]["id"] != first_id

    # Human grade the randomly selected essay
    hg_res = client.post(
        f"/api/tasks/{task_id}/essays/{first_id}/human-grade",
        json={
            "total_score": 21.5,
            "content_score": 8.5,
            "language_score": 8.5,
            "organization_score": 4.5,
            "comment": "要点齐全，句式丰富，过渡自然，符合上海高考 A 档标准。",
        },
    )
    assert hg_res.status_code == 200
    assert hg_res.json()["task"]["stats"]["human_count"] == 1

    # 5. Step D: Parallel LLM grading with mocked AsyncOpenAI
    seen_calls: list[dict] = []

    class FakeCompletions:
        async def create(self, **kwargs):
            seen_calls.append(kwargs)
            await asyncio.sleep(0.05)  # exercise real asyncio concurrency
            payload = {
                "transcription": "Dear Mr. Zhang, I am writing to suggest...",
                "word_count_estimate": 138,
                "content_score": 8.0,
                "language_score": 7.5,
                "organization_score": 3.5,
                "total_score": 19.0,
                "band": "B",
                "comment": "紧扣校园科技节主题，要点清晰，语法基本准确。",
                "strengths": ["格式规范", "建议具体可行"],
                "improvements": ["部分长难句可进一步润色"],
                "calibration_comparison": "参考人工标杆 21.5 分样本，本篇语言复杂度略低一档。",
            }
            return SimpleNamespace(
                model="deepseek-flash",
                choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(payload, ensure_ascii=False)))],
            )

    class FakeClient:
        def __init__(self, *args, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

        async def close(self):
            return None

    with patch("backend.llm_grader.AsyncOpenAI", FakeClient):
        start_res = client.post(f"/api/tasks/{task_id}/start-ai-grading", json={})
        assert start_res.status_code == 200
        assert start_res.json()["started"] is True
        assert start_res.json()["remaining_count"] == 3

        # Wait briefly for background asyncio task to finish
        import time

        final_task = None
        for _ in range(40):
            detail = client.get(f"/api/tasks/{task_id}").json()["task"]
            if detail["ai_job_status"] != "running" and not detail["is_batch_running"]:
                final_task = detail
                break
            time.sleep(0.05)

    assert final_task is not None
    assert final_task["ai_job_status"] == "completed"
    assert final_task["stats"]["human_count"] == 1
    assert final_task["stats"]["ai_count"] == 3
    assert len(seen_calls) == 3

    # Verify multimodal few-shot calibration images & rubric were sent to deepseek-flash without max_tokens cap
    for call in seen_calls:
        assert call["model"] == "deepseek-flash"
        assert "max_tokens" not in call
        msgs = call["messages"]
        assert "上海高考英语书面表达" in msgs[0]["content"]
        # Turn 1: calibration user image + Turn 2: calibration assistant score + Turn 3: target user image
        assert len(msgs) == 4
        assert msgs[1]["content"][1]["image_url"]["url"].startswith("data:image/")
        assert msgs[3]["content"][1]["image_url"]["url"].startswith("data:image/")

    # Teacher edits one AI result -> grader_type becomes ai_edited
    ai_essay = next(e for e in final_task["essays"] if e["status"] == "ai_graded")
    patch_res = client.patch(
        f"/api/tasks/{task_id}/essays/{ai_essay['id']}",
        json={"content_score": 8.5, "language_score": 8.0, "organization_score": 4.0},
    )
    assert patch_res.status_code == 200
    edited = next(e for e in patch_res.json()["task"]["essays"] if e["id"] == ai_essay["id"])
    assert edited["total_score"] == 20.5
    assert edited["grader_type"] == "ai_edited"

    # CSV export includes UTF-8 BOM and all 4 essays
    csv_res = client.get(f"/api/tasks/{task_id}/export")
    assert csv_res.status_code == 200
    csv_text = csv_res.content.decode("utf-8-sig")
    lines = [line for line in csv_text.strip().splitlines() if line]
    assert len(lines) == 5  # header + 4 essays
    assert "人工标杆" in csv_text
    assert "AI 批改(教师微调)" in csv_text


def test_ai_fallback_partial_failure_and_retry(client: TestClient):
    """Verify json_object fallback, single-essay failure handling, and retry flow."""
    client.post("/api/auth/register", json={"username": "retry_teacher", "password": "secret123"})
    client.put(
        "/api/settings",
        json={"base_url": "https://custom-proxy.example/v1", "api_key": "sk-custom", "model": "deepseek-flash"},
    )
    t_id = client.post(
        "/api/tasks",
        json={"title": "重试测试", "prompt_text": "Write an essay."},
    ).json()["task"]["id"]

    up = client.post(
        f"/api/tasks/{t_id}/essays",
        files=[
            ("files", ("s1.png", _make_essay_png_bytes("One"), "image/png")),
            ("files", ("s2.png", _make_essay_png_bytes("Two"), "image/png")),
        ],
    ).json()["task"]
    e1, e2 = up["essays"][0]["id"], up["essays"][1]["id"]
    client.post(f"/api/tasks/{t_id}/essays/{e1}/human-grade", json={"total_score": 18, "comment": "Good"})

    attempts = {"count": 0}
    should_fail = {"flag": True}

    class FallbackCompletions:
        async def create(self, **kwargs):
            attempts["count"] += 1
            if "response_format" in kwargs:
                from openai import BadRequestError
                import httpx

                req = httpx.Request("POST", "https://custom-proxy.example/v1/chat/completions")
                resp = httpx.Response(400, request=req)
                raise BadRequestError("response_format json_object unsupported", response=resp, body=None)
            if should_fail["flag"]:
                raise ValueError("temporary malformed output")
            return SimpleNamespace(
                model="deepseek-flash",
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content="```json\n{\"content_score\": 7, \"language_score\": 7, \"organization_score\": 3, \"total_score\": 17, \"band\": \"B\", \"comment\": \"Recovered\"}\n```"
                        )
                    )
                ],
            )

    class FallbackClient:
        def __init__(self, *args, **kwargs):
            self.chat = SimpleNamespace(completions=FallbackCompletions())

        async def close(self):
            return None

    import time

    with patch("backend.llm_grader.AsyncOpenAI", FallbackClient):
        client.post(f"/api/tasks/{t_id}/start-ai-grading", json={})
        for _ in range(50):
            detail = client.get(f"/api/tasks/{t_id}").json()["task"]
            if detail["ai_job_status"] != "running" and not detail["is_batch_running"]:
                break
            time.sleep(0.05)

        assert detail["ai_job_status"] == "partial_failed"
        assert detail["stats"]["failed_count"] == 1

        # Now succeed on retry
        should_fail["flag"] = False
        client.post(f"/api/tasks/{t_id}/start-ai-grading", json={})
        for _ in range(40):
            detail2 = client.get(f"/api/tasks/{t_id}").json()["task"]
            if detail2["ai_job_status"] != "running" and not detail2["is_batch_running"]:
                break
            time.sleep(0.05)

    assert detail2["ai_job_status"] == "completed"
    assert detail2["stats"]["ai_count"] == 1
    assert attempts["count"] >= 2


def test_secrets_encryption_and_session_hashing(client: TestClient, tmp_path: Path):
    """Verify API keys are encrypted at rest and session tokens are stored as SHA-256 digests."""
    reg_res = client.post("/api/auth/register", json={"username": "sec_teacher", "password": "secret123"})
    assert reg_res.status_code == 200
    returned_token = reg_res.json()["token"]
    user_id = reg_res.json()["user"]["id"]

    secret_api_key = "sk-super-secret-987654321"
    put_res = client.put(
        "/api/settings",
        json={"base_url": "https://api.deepseek.com", "api_key": secret_api_key, "model": "deepseek-flash"},
    )
    assert put_res.status_code == 200

    conn = sqlite3.connect(tmp_path / "data" / "test.db")
    try:
        stored_api_key = conn.execute(
            "SELECT api_key FROM user_settings WHERE user_id = ?", (user_id,)
        ).fetchone()[0]
        assert stored_api_key.startswith("enc1$")
        assert secret_api_key not in stored_api_key

        session_rows = conn.execute(
            "SELECT token FROM sessions WHERE user_id = ?", (user_id,)
        ).fetchall()
        assert len(session_rows) == 1
        stored_session_token = session_rows[0][0]
        expected_hash = hashlib.sha256(returned_token.encode()).hexdigest()
        assert stored_session_token == expected_hash
        assert stored_session_token != returned_token
    finally:
        conn.close()

    settings = client.get("/api/settings").json()
    assert settings["has_api_key"] is True
    assert settings["masked_api_key"].startswith("sk-s")
    assert settings["masked_api_key"].endswith("4321")
    assert "987654" not in settings["masked_api_key"]


def test_calibration_subscore_synthesis_and_authoritative_band():
    """Verify synthesized calibration subscores and authoritative band calculation."""
    from backend.llm_grader import _format_human_calibration_json, normalize_grading_result

    cal_data = json.loads(_format_human_calibration_json({"total_score": 21.5, "comment": "ok"}))
    c = cal_data["content_score"]
    l = cal_data["language_score"]
    o = cal_data["organization_score"]

    assert 0.0 <= c <= 10.0
    assert 0.0 <= l <= 10.0
    assert 0.0 <= o <= 5.0
    for val in (c, l, o):
        assert val * 2 == int(val * 2)
    assert c + l + o == 21.5

    norm = normalize_grading_result(
        {"content_score": 8, "language_score": 8, "organization_score": 4, "band": "A"}
    )
    assert norm["total_score"] == 20.0
    assert norm["band"] == "B"


def test_upload_orphan_cleanup_and_thumbnails(client: TestClient, tmp_path: Path):
    """Verify rollback removes orphan upload files on batch error and thumbnails are generated/cached."""
    client.post("/api/auth/register", json={"username": "img_teacher", "password": "secret123"})
    task_id = client.post(
        "/api/tasks",
        json={"title": "图片上传与缩略图测试", "prompt_text": "Write an essay."},
    ).json()["task"]["id"]

    bad_batch = client.post(
        f"/api/tasks/{task_id}/essays",
        files=[
            ("files", ("good.png", _make_essay_png_bytes("Valid essay"), "image/png")),
            ("files", ("corrupt.png", b"not-a-valid-png-payload", "image/png")),
        ],
    )
    assert bad_batch.status_code == 400

    conn = sqlite3.connect(tmp_path / "data" / "test.db")
    try:
        cnt = conn.execute("SELECT COUNT(*) FROM essays WHERE task_id = ?", (task_id,)).fetchone()[0]
        assert cnt == 0
    finally:
        conn.close()

    task_upload_dir = tmp_path / "data" / "uploads" / task_id
    remaining_files = list(task_upload_dir.iterdir()) if task_upload_dir.exists() else []
    assert remaining_files == []

    up_res = client.post(
        f"/api/tasks/{task_id}/essays",
        files=[("files", ("large.png", _make_essay_png_bytes("Large essay", size=(900, 600)), "image/png"))],
    )
    assert up_res.status_code == 200
    essay = up_res.json()["uploaded"][0]
    assert "thumb_url" in essay and essay["thumb_url"]
    assert "image_url" in essay and essay["image_url"]

    thumb_res = client.get(essay["thumb_url"])
    assert thumb_res.status_code == 200
    assert thumb_res.headers["content-type"].startswith("image/jpeg")
    assert thumb_res.headers.get("cache-control") == "private, max-age=3600"

    with Image.open(io.BytesIO(thumb_res.content)) as thumb_img:
        assert max(thumb_img.size) <= 420


def test_regrade_stats_ungraded_patch_and_single_regrade_status(client: TestClient):
    """Verify ungraded PATCH rejection, partial_failed status preservation, stats consistency, and empty essay_ids."""
    import time

    client.post("/api/auth/register", json={"username": "regrade_teacher", "password": "secret123"})
    client.put(
        "/api/settings",
        json={"base_url": "https://api.deepseek.com", "api_key": "sk-test-regrade", "model": "deepseek-flash"},
    )
    task_id = client.post(
        "/api/tasks",
        json={"title": "重批状态与统计测试", "prompt_text": "Write an essay."},
    ).json()["task"]["id"]

    up = client.post(
        f"/api/tasks/{task_id}/essays",
        files=[
            ("files", ("e1.png", _make_essay_png_bytes("Anchor essay"), "image/png")),
            ("files", ("e2.png", _make_essay_png_bytes("Essay two"), "image/png")),
            ("files", ("e3.png", _make_essay_png_bytes("Essay three"), "image/png")),
        ],
    ).json()["task"]
    e1, e2, e3 = [e["id"] for e in up["essays"]]

    hg_res = client.post(
        f"/api/tasks/{task_id}/essays/{e1}/human-grade",
        json={"total_score": 20.0, "comment": "Benchmark essay"},
    )
    assert hg_res.status_code == 200

    # Reject direct score patching on ungraded essays
    ungraded_patch = client.patch(f"/api/tasks/{task_id}/essays/{e2}", json={"total_score": 18.0})
    assert ungraded_patch.status_code == 400

    should_fail = {"flag": True}

    class ControlledCompletions:
        async def create(self, **kwargs):
            if should_fail["flag"]:
                raise RuntimeError("simulated LLM outage")
            payload = {
                "transcription": "Sample transcription",
                "word_count_estimate": 130,
                "content_score": 7.5,
                "language_score": 7.5,
                "organization_score": 4.0,
                "total_score": 19.0,
                "band": "B",
                "comment": "Good effort",
                "strengths": ["Clear structure"],
                "improvements": ["More varied vocabulary"],
                "calibration_comparison": "Slightly below benchmark",
            }
            return SimpleNamespace(
                model="deepseek-flash",
                choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(payload)))],
            )

    class ControlledClient:
        def __init__(self, *args, **kwargs):
            self.chat = SimpleNamespace(completions=ControlledCompletions())

        async def close(self):
            return None

    with patch("backend.llm_grader.AsyncOpenAI", ControlledClient):
        start1 = client.post(f"/api/tasks/{task_id}/start-ai-grading", json={})
        assert start1.status_code == 200
        assert start1.json()["started"] is True

        detail1 = None
        for _ in range(50):
            d = client.get(f"/api/tasks/{task_id}").json()["task"]
            if d["ai_job_status"] != "running" and not d["is_batch_running"]:
                detail1 = d
                break
            time.sleep(0.05)

        assert detail1 is not None
        assert detail1["ai_job_status"] == "partial_failed"
        assert detail1["stats"]["failed_count"] == 2

        # Single regrade succeeds for e2 while e3 remains failed -> task remains partial_failed
        should_fail["flag"] = False
        start2 = client.post(f"/api/tasks/{task_id}/start-ai-grading", json={"essay_ids": [e2]})
        assert start2.status_code == 200
        assert start2.json()["started"] is True

        detail2 = None
        for _ in range(50):
            d = client.get(f"/api/tasks/{task_id}").json()["task"]
            if d["ai_job_status"] != "running" and not d["is_batch_running"]:
                detail2 = d
                break
            time.sleep(0.05)

        assert detail2 is not None
        assert detail2["ai_job_status"] == "partial_failed"
        assert detail2["stats"]["ai_count"] == 1
        assert detail2["stats"]["failed_count"] == 1
        e3_state = next(e for e in detail2["essays"] if e["id"] == e3)
        assert e3_state["status"] == "failed"

        list_tasks = client.get("/api/tasks").json()["tasks"]
        list_task = next(t for t in list_tasks if t["id"] == task_id)
        assert list_task["stats"] == detail2["stats"]

        # Empty essay_ids must not start grading or overwrite partial_failed with completed
        empty_res = client.post(f"/api/tasks/{task_id}/start-ai-grading", json={"essay_ids": []})
        assert empty_res.status_code == 200
        assert empty_res.json()["started"] is False
        assert empty_res.json()["task"]["ai_job_status"] == "partial_failed"

