"""Parallel multimodal LLM grading engine calibrated by human-graded essays."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

import httpx
from openai import APIConnectionError, APIError, APITimeoutError, AsyncOpenAI, AuthenticationError, RateLimitError

from backend.auth import utc_now_iso
from backend.config import (
    DEFAULT_BASE_URL,
    DEFAULT_CONCURRENCY,
    DEFAULT_MODEL,
    DEFAULT_TIMEOUT_SECONDS,
    MAX_CONCURRENCY,
    MAX_TIMEOUT_SECONDS,
    MIN_TIMEOUT_SECONDS,
)
from backend.crypto import decrypt_secret
from backend.db import get_db
from backend.image_utils import encode_image_for_llm
from backend.rubric import build_rubric_prompt_text, compute_band

logger = logging.getLogger(__name__)

# Track active batch tasks per task_id so duplicate triggers don't overlap
_ACTIVE_BATCH_TASKS: dict[str, asyncio.Task[None]] = {}
_TASK_LOCKS: dict[str, asyncio.Lock] = {}


def get_task_lock(task_id: str) -> asyncio.Lock:
    """Return the per-task asyncio lock, creating it on first access."""
    lock = _TASK_LOCKS.get(task_id)
    if lock is None:
        lock = asyncio.Lock()
        _TASK_LOCKS[task_id] = lock
    return lock


def normalize_base_url(raw_url: str | None) -> str:
    url = (raw_url or "").strip()
    if not url:
        return DEFAULT_BASE_URL
    return url.rstrip("/")


def select_calibration_examples(human_essays: list[dict[str, Any]], max_examples: int = 5) -> list[dict[str, Any]]:
    """Choose up to max_examples human-graded essays spanning low/mid/high score diversity."""
    if len(human_essays) <= max_examples:
        return human_essays
    sorted_essays = sorted(human_essays, key=lambda e: float(e.get("total_score") or 0.0))
    # Evenly sample across the sorted score spectrum so the model sees low, mid, and high anchors
    indices = sorted(
        {round(i * (len(sorted_essays) - 1) / (max_examples - 1)) for i in range(max_examples)}
    )
    return [sorted_essays[i] for i in indices]


def _round_half(value: float) -> float:
    return round(value * 2.0) / 2.0


def _synthesize_subscores(total: float) -> tuple[float, float, float]:
    """Synthesize 0.5-step (content, language, organization) subscores summing to total."""
    normalized_total = _round_half(max(0.0, min(25.0, total)))
    target_steps = int(round(normalized_total * 2.0))
    caps = [20, 20, 10]
    steps = [
        min(caps[0], max(0, int(round(_round_half(normalized_total * 0.4) * 2.0)))),
        min(caps[1], max(0, int(round(_round_half(normalized_total * 0.4) * 2.0)))),
        min(caps[2], max(0, int(round(_round_half(normalized_total * 0.2) * 2.0)))),
    ]
    idx = 0
    while sum(steps) != target_steps:
        if sum(steps) < target_steps:
            if steps[idx] < caps[idx]:
                steps[idx] += 1
        else:
            if steps[idx] > 0:
                steps[idx] -= 1
        idx = (idx + 1) % 3
    return steps[0] / 2.0, steps[1] / 2.0, steps[2] / 2.0


def _format_human_calibration_json(essay: dict[str, Any]) -> str:
    """Serialize a human-graded anchor essay into the expected JSON calibration format."""
    raw_total = float(essay.get("total_score") or 0.0)
    total = _round_half(max(0.0, min(25.0, raw_total)))
    content = essay.get("content_score")
    language = essay.get("language_score")
    org = essay.get("organization_score")
    if content is not None and language is not None and org is not None:
        content_val = _round_half(float(content))
        language_val = _round_half(float(language))
        org_val = _round_half(float(org))
    else:
        content_val, language_val, org_val = _synthesize_subscores(total)

    payload = {
        "transcription": essay.get("transcription") or "(人工标杆样本以教师评分与评语为准)",
        "word_count_estimate": essay.get("word_count_estimate") or 135,
        "content_score": content_val,
        "language_score": language_val,
        "organization_score": org_val,
        "total_score": total,
        "band": essay.get("band") or compute_band(total),
        "comment": essay.get("comment") or "",
        "strengths": [],
        "improvements": [],
    }
    return json.dumps(payload, ensure_ascii=False)


def build_grading_messages(
    task: dict[str, Any],
    calibration_essays: list[dict[str, Any]],
    target_essay: dict[str, Any],
    include_calibration_images: bool = True,
    preencoded_images: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Construct multimodal few-shot messages combining Shanghai rubric + human examples + target image."""
    def _get_encoded_image(image_path: str) -> str:
        if preencoded_images is not None and image_path in preencoded_images:
            return preencoded_images[image_path]
        return encode_image_for_llm(image_path)

    system_prompt = build_rubric_prompt_text(
        prompt_text=task["prompt_text"],
        rubric_notes=task.get("rubric_notes", ""),
        word_count_min=int(task.get("word_count_min") or 120),
        word_count_max=int(task.get("word_count_max") or 150),
    )

    messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    selected = select_calibration_examples(calibration_essays, max_examples=5)

    if include_calibration_images:
        for idx, anchor in enumerate(selected, start=1):
            anchor_data_uri = _get_encoded_image(anchor["image_path"])
            score_desc = f"总分 {anchor['total_score']}/25"
            if anchor.get("content_score") is not None:
                score_desc += (
                    f"（内容 {anchor['content_score']}/10，"
                    f"语言 {anchor['language_score']}/10，"
                    f"组织结构 {anchor['organization_score']}/5）"
                )
            messages.append(
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "text",
                            "text": (
                                f"【人工标杆样本 #{idx}】（学生：{anchor['student_label']}）\n"
                                f"教师评分：{score_desc}\n"
                                f"请参考这张手写作文照片的字迹与水平，记住教师的打分尺度。"
                            ),
                        },
                        {
                            "type": "image_url",
                            "image_url": {"url": anchor_data_uri},
                        },
                    ],
                }
            )
            messages.append(
                {
                    "role": "assistant",
                    "content": _format_human_calibration_json(anchor),
                }
            )
        calibration_intro = (
            f"以上共提供 {len(selected)} 篇由阅卷教师亲自批改的标杆样本。"
            "现在请你严格对齐该教师的评分松紧尺度、扣分标准和评语风格，批改下面这篇新的学生作文图片。"
        )
    else:
        summary_lines = ["【人工批改标杆参考（文本摘要模式）】"]
        for idx, anchor in enumerate(selected, start=1):
            summary_lines.append(
                f"- 样本 #{idx} ({anchor['student_label']}): 总分 {anchor['total_score']}/25 "
                f"(内容:{anchor.get('content_score')}, 语言:{anchor.get('language_score')}, 组织:{anchor.get('organization_score')}) | "
                f"教师意见: {anchor.get('comment', '')}"
            )
        calibration_intro = "\n".join(summary_lines) + "\n\n请对齐以上标杆尺度，批改以下待评作文图片。"

    target_data_uri = _get_encoded_image(target_essay["image_path"])
    messages.append(
        {
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": (
                        f"{calibration_intro}\n"
                        f"待批改学生：{target_essay['student_label']}\n"
                        "请仔细阅读图片中的手写作文全文，严格按 JSON Schema 输出批改结果，不要输出 Markdown 代码块以外的废话。"
                    ),
                },
                {
                    "type": "image_url",
                    "image_url": {"url": target_data_uri},
                },
            ],
        }
    )
    return messages


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse JSON robustly even if wrapped in markdown fences or extra prose."""
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("模型返回内容为空")

    # Direct parse first
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    # Strip markdown code fences ```json ... ```
    fence_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        try:
            parsed = json.loads(fence_match.group(1))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    # Outermost braces fallback
    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        parsed = json.loads(text[first_brace : last_brace + 1])
        if isinstance(parsed, dict):
            return parsed

    raise ValueError(f"无法解析模型返回的 JSON：{text[:200]}")


def normalize_grading_result(raw: dict[str, Any]) -> dict[str, Any]:
    """Clamp and normalize Shanghai Gaokao 25-point scores and metadata."""
    def _num(key: str, default: float, lo: float, hi: float) -> float:
        val = raw.get(key, default)
        try:
            f = float(val)
        except (TypeError, ValueError):
            f = default
        return _round_half(max(lo, min(hi, f)))

    content = _num("content_score", 6.0, 0.0, 10.0)
    language = _num("language_score", 6.0, 0.0, 10.0)
    organization = _num("organization_score", 3.0, 0.0, 5.0)
    total = _round_half(max(0.0, min(25.0, content + language + organization)))

    band = compute_band(total)

    def _str_list(key: str) -> list[str]:
        val = raw.get(key)
        if isinstance(val, list):
            return [str(x).strip() for x in val if str(x).strip()][:6]
        if isinstance(val, str) and val.strip():
            return [val.strip()]
        return []

    wc = raw.get("word_count_estimate")
    try:
        wc_int = max(0, int(wc)) if wc is not None else None
    except (TypeError, ValueError):
        wc_int = None

    return {
        "transcription": str(raw.get("transcription") or "").strip(),
        "word_count_estimate": wc_int,
        "content_score": content,
        "language_score": language,
        "organization_score": organization,
        "total_score": total,
        "band": band,
        "comment": str(raw.get("comment") or "").strip() or "已完成批改。",
        "strengths": _str_list("strengths"),
        "improvements": _str_list("improvements"),
        "calibration_comparison": str(raw.get("calibration_comparison") or "").strip(),
    }


CANDIDATE_REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "max"]


async def _probe_reasoning_efforts(client: AsyncOpenAI, model: str) -> list[str]:
    """Discover supported reasoning_effort options from model metadata or lightweight probes."""
    # 1. Check /models metadata if exposed by endpoint
    try:
        models_page = await client.models.list()
        for item in getattr(models_page, "data", []) or []:
            if getattr(item, "id", None) == model:
                raw_extra = getattr(item, "model_extra", None) or {}
                for key in ("supported_reasoning_efforts", "reasoning_efforts", "reasoning_levels"):
                    vals = raw_extra.get(key) or getattr(item, key, None)
                    if isinstance(vals, list) and vals:
                        return [str(v).strip().lower() for v in vals if str(v).strip()]
    except Exception:
        pass

    # 2. Empirically probe standard reasoning_effort values in parallel with tiny completion budget
    async def _check_one(level: str) -> str | None:
        try:
            await client.chat.completions.create(
                model=model,
                messages=[{"role": "user", "content": "Reply OK"}],
                max_tokens=16,
                reasoning_effort=level,
            )
            return level
        except Exception:
            return None

    results = await asyncio.gather(*(_check_one(lvl) for lvl in CANDIDATE_REASONING_EFFORTS))
    supported = [r for r in results if r is not None]

    # For DeepSeek models, DeepSeek maps minimal->low and medium->high internally;
    # keep canonical DeepSeek tiers if all standard tiers succeeded and model is deepseek*
    if model.lower().startswith("deepseek") and set(["none", "low", "high", "max"]).issubset(supported):
        return ["none", "low", "high", "max"]
    return supported


async def test_llm_connection(base_url: str, api_key: str, model: str) -> dict[str, Any]:
    """Verify that the configured base_url, api_key, and model respond cleanly and probe reasoning levels."""
    clean_key = (api_key or "").strip()
    if not clean_key:
        return {"ok": False, "message": "请先填写 API Key", "supported_reasoning_efforts": []}

    clean_model = (model or DEFAULT_MODEL).strip()
    client = AsyncOpenAI(
        api_key=clean_key,
        base_url=normalize_base_url(base_url),
        timeout=45.0,
        max_retries=0,
    )
    try:
        resp = await client.chat.completions.create(
            model=clean_model,
            messages=[{"role": "user", "content": "Reply with OK"}],
            max_tokens=16,
        )
        reply = resp.choices[0].message.content if resp.choices else ""
        supported_efforts = await _probe_reasoning_efforts(client, clean_model)
        effort_hint = (
            f"；检测到可选推理等级：{', '.join(supported_efforts)}"
            if supported_efforts
            else "；该模型未公开可选推理等级参数（将使用默认模式）"
        )
        return {
            "ok": True,
            "message": f"连接成功！模型 {resp.model or clean_model} 正常响应{('：' + str(reply).strip()) if reply else ''}{effort_hint}",
            "model": resp.model or clean_model,
            "supported_reasoning_efforts": supported_efforts,
        }
    except AuthenticationError as exc:
        return {"ok": False, "message": f"API Key 认证失败 (401)：{exc}", "supported_reasoning_efforts": []}
    except (APIConnectionError, APITimeoutError) as exc:
        return {"ok": False, "message": f"无法连接到接口地址 {base_url}：{exc}", "supported_reasoning_efforts": []}
    except APIError as exc:
        return {
            "ok": False,
            "message": f"接口返回错误 ({getattr(exc, 'status_code', 'APIError')})：{exc}",
            "supported_reasoning_efforts": [],
        }
    except Exception as exc:
        return {"ok": False, "message": f"测试失败：{exc}", "supported_reasoning_efforts": []}
    finally:
        await client.close()


async def query_account_balance(base_url: str, api_key: str) -> dict[str, Any]:
    """Query account balance via DeepSeek-compatible GET /user/balance endpoint."""
    clean_key = (api_key or "").strip()
    if not clean_key:
        return {"ok": False, "supported": False, "message": "未配置 API Key", "balances": []}

    root_url = normalize_base_url(base_url)
    candidate_urls = [f"{root_url}/user/balance"]
    if root_url.endswith("/v1"):
        candidate_urls.append(f"{root_url[:-3].rstrip('/')}/user/balance")

    headers = {"Authorization": f"Bearer {clean_key}", "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=15.0) as http:
            resp = None
            for url in candidate_urls:
                resp = await http.get(url, headers=headers)
                if resp.status_code != 404:
                    break

            assert resp is not None
            if resp.status_code == 401:
                return {"ok": False, "supported": True, "message": "API Key 认证失败 (401)", "balances": []}
            if resp.status_code in (404, 405, 501):
                return {"ok": False, "supported": False, "message": "当前接口不支持余额查询", "balances": []}
            if resp.status_code >= 400:
                return {
                    "ok": False,
                    "supported": False,
                    "message": f"余额查询失败 (HTTP {resp.status_code})",
                    "balances": [],
                }

            data = resp.json()
            raw_infos = data.get("balance_infos")
            if not isinstance(raw_infos, list):
                return {"ok": False, "supported": False, "message": "当前接口返回格式不支持余额解析", "balances": []}

            balances = []
            for item in raw_infos:
                if not isinstance(item, dict):
                    continue
                balances.append(
                    {
                        "currency": str(item.get("currency") or "CNY"),
                        "total_balance": str(item.get("total_balance") or "0.00"),
                        "granted_balance": str(item.get("granted_balance") or "0.00"),
                        "topped_up_balance": str(item.get("topped_up_balance") or "0.00"),
                    }
                )
            return {
                "ok": True,
                "supported": True,
                "is_available": bool(data.get("is_available", False)),
                "balances": balances,
                "message": "查询成功",
            }
    except Exception as exc:
        return {"ok": False, "supported": False, "message": f"余额查询异常：{exc}", "balances": []}


async def grade_single_essay(
    client: AsyncOpenAI,
    model: str,
    task: dict[str, Any],
    calibration_essays: list[dict[str, Any]],
    target_essay: dict[str, Any],
    reasoning_effort: str = "",
    calibration_image_cache: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Call multimodal LLM with retries and compatibility fallbacks for one essay."""
    include_images = True
    use_json_format = True
    use_reasoning_effort = bool((reasoning_effort or "").strip())
    last_error: Exception | None = None

    preencoded_images: dict[str, str] = dict(calibration_image_cache) if calibration_image_cache is not None else {}
    if calibration_image_cache is None and include_images and calibration_essays:
        for anchor in select_calibration_examples(calibration_essays, max_examples=5):
            anchor_path = anchor["image_path"]
            if anchor_path not in preencoded_images:
                preencoded_images[anchor_path] = await asyncio.to_thread(encode_image_for_llm, anchor_path)

    target_path = target_essay["image_path"]
    if target_path not in preencoded_images:
        target_uri = await asyncio.to_thread(encode_image_for_llm, target_path)
        preencoded_images[target_path] = target_uri

    for attempt in range(3):
        try:
            messages = build_grading_messages(
                task=task,
                calibration_essays=calibration_essays,
                target_essay=target_essay,
                include_calibration_images=include_images,
                preencoded_images=preencoded_images,
            )
            # Do not set max_tokens so thinking/reasoning models are never truncated mid-JSON
            kwargs: dict[str, Any] = {
                "model": model,
                "messages": messages,
                "temperature": 0.2,
            }
            if use_reasoning_effort:
                kwargs["reasoning_effort"] = reasoning_effort.strip()
            if use_json_format:
                kwargs["response_format"] = {"type": "json_object"}

            resp = await client.chat.completions.create(**kwargs)
            choice = resp.choices[0] if resp.choices else None
            content = (choice.message.content if choice and choice.message else "") or ""
            finish_reason = getattr(choice, "finish_reason", None)
            if finish_reason == "length" and not content.strip():
                raise ValueError("模型思考/输出长度达到上限，返回正文为空")
            try:
                parsed = _extract_json_object(content)
            except ValueError as parse_err:
                if finish_reason == "length":
                    raise ValueError(f"模型输出因达到长度上限被截断，导致 JSON 不完整：{content[:160]}") from parse_err
                raise
            return normalize_grading_result(parsed)

        except AuthenticationError:
            raise
        except APIError as exc:
            last_error = exc
            err_str = str(exc).lower()
            status_code = getattr(exc, "status_code", None)

            # Fallback 1: endpoint does not support reasoning_effort
            if status_code == 400 and use_reasoning_effort and ("reasoning" in err_str or "effort" in err_str):
                use_reasoning_effort = False
                continue

            # Fallback 2: endpoint does not support response_format=json_object
            if status_code == 400 and use_json_format and ("response_format" in err_str or "json_object" in err_str):
                use_json_format = False
                continue

            # Fallback 3: third-party endpoint limits images per request
            if status_code in (400, 413) and include_images and len(calibration_essays) > 0 and (
                "image" in err_str or "too many" in err_str or "size" in err_str or "token" in err_str
            ):
                include_images = False
                continue

            if status_code in (429, 500, 502, 503, 504) or isinstance(exc, RateLimitError):
                await asyncio.sleep(1.5 * (2**attempt))
                continue
            raise
        except (APIConnectionError, APITimeoutError, ValueError) as exc:
            last_error = exc
            if attempt < 2:
                await asyncio.sleep(1.2 * (2**attempt))
                continue
            raise

    assert last_error is not None
    raise last_error


async def _run_batch_job(task_id: str, user_id: str, essay_ids: list[str] | None = None) -> None:
    """Background coroutine executing parallel multimodal LLM grading for a task."""
    db = await get_db()
    client: AsyncOpenAI | None = None
    try:
        task_cur = await db.execute(
            "SELECT * FROM grading_tasks WHERE id = ? AND user_id = ?",
            (task_id, user_id),
        )
        task_row = await task_cur.fetchone()
        if not task_row:
            return
        task = dict(task_row)

        settings_cur = await db.execute("SELECT * FROM user_settings WHERE user_id = ?", (user_id,))
        settings_row = await settings_cur.fetchone()
        api_key = decrypt_secret(settings_row["api_key"]).strip() if settings_row else ""
        if not settings_row or not api_key:
            await db.execute(
                "UPDATE grading_tasks SET ai_job_status = 'partial_failed', ai_job_error = ?, updated_at = ? WHERE id = ?",
                ("尚未配置 API Key，请前往右上角配置页面填写后重试。", utc_now_iso(), task_id),
            )
            await db.commit()
            return

        base_url = normalize_base_url(settings_row["base_url"])
        model = (settings_row["model"] or DEFAULT_MODEL).strip()
        concurrency = max(1, min(MAX_CONCURRENCY, int(settings_row["concurrency"] or DEFAULT_CONCURRENCY)))
        raw_timeout = settings_row["request_timeout"] if "request_timeout" in settings_row.keys() else DEFAULT_TIMEOUT_SECONDS
        request_timeout = max(
            MIN_TIMEOUT_SECONDS,
            min(MAX_TIMEOUT_SECONDS, int(raw_timeout or DEFAULT_TIMEOUT_SECONDS)),
        )
        reasoning_effort = (
            (settings_row["reasoning_effort"] or "").strip()
            if "reasoning_effort" in settings_row.keys()
            else ""
        )

        # Gather human calibration essays
        cal_cur = await db.execute(
            "SELECT * FROM essays WHERE task_id = ? AND status = 'human_graded' ORDER BY graded_at ASC",
            (task_id,),
        )
        calibration_essays = [dict(r) for r in await cal_cur.fetchall()]
        if not calibration_essays:
            await db.execute(
                "UPDATE grading_tasks SET ai_job_status = 'partial_failed', ai_job_error = ?, updated_at = ? WHERE id = ?",
                ("至少需要人工批改 1 篇作文作为评分依据。", utc_now_iso(), task_id),
            )
            await db.commit()
            return

        # Select target essays (remaining ungraded or specified essay IDs)
        if essay_ids:
            placeholders = ",".join("?" for _ in essay_ids)
            target_cur = await db.execute(
                f"SELECT * FROM essays WHERE task_id = ? AND id IN ({placeholders}) AND status != 'human_graded'",
                (task_id, *essay_ids),
            )
        else:
            target_cur = await db.execute(
                "SELECT * FROM essays WHERE task_id = ? AND status IN ('pending', 'failed', 'ai_queued')",
                (task_id,),
            )
        targets = [dict(r) for r in await target_cur.fetchall()]

        if not targets:
            await db.execute(
                "UPDATE grading_tasks SET stage = 'completed', ai_job_status = 'completed', ai_job_error = '', updated_at = ? WHERE id = ?",
                (utc_now_iso(), task_id),
            )
            await db.commit()
            return

        # Mark all target essays as queued
        target_id_list = [t["id"] for t in targets]
        placeholders = ",".join("?" for _ in target_id_list)
        await db.execute(
            f"UPDATE essays SET status = 'ai_queued', error_message = '' WHERE id IN ({placeholders})",
            target_id_list,
        )
        await db.execute(
            "UPDATE grading_tasks SET stage = 'ai_grading', ai_job_status = 'running', ai_job_error = '', updated_at = ? WHERE id = ?",
            (utc_now_iso(), task_id),
        )
        await db.commit()

        selected_anchors = select_calibration_examples(calibration_essays, max_examples=5)
        calibration_image_cache: dict[str, str] = {}
        for anchor in selected_anchors:
            anchor_path = anchor["image_path"]
            if anchor_path not in calibration_image_cache:
                calibration_image_cache[anchor_path] = await asyncio.to_thread(
                    encode_image_for_llm, anchor_path
                )

        client = AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=float(request_timeout), max_retries=0)
        semaphore = asyncio.Semaphore(concurrency)
        db_lock = asyncio.Lock()

        async def _process_one(essay: dict[str, Any]) -> bool:
            async with semaphore:
                async with db_lock:
                    await db.execute(
                        "UPDATE essays SET status = 'ai_grading', error_message = '' WHERE id = ?",
                        (essay["id"],),
                    )
                    await db.commit()
                try:
                    result = await grade_single_essay(
                        client=client,
                        model=model,
                        task=task,
                        calibration_essays=calibration_essays,
                        target_essay=essay,
                        reasoning_effort=reasoning_effort,
                        calibration_image_cache=calibration_image_cache,
                    )
                    now = utc_now_iso()
                    async with db_lock:
                        await db.execute(
                            """
                            UPDATE essays
                            SET status = 'ai_graded',
                                grader_type = 'ai',
                                content_score = ?,
                                language_score = ?,
                                organization_score = ?,
                                total_score = ?,
                                band = ?,
                                comment = ?,
                                strengths_json = ?,
                                improvements_json = ?,
                                transcription = ?,
                                word_count_estimate = ?,
                                calibration_comparison = ?,
                                error_message = '',
                                graded_at = ?
                            WHERE id = ?
                            """,
                            (
                                result["content_score"],
                                result["language_score"],
                                result["organization_score"],
                                result["total_score"],
                                result["band"],
                                result["comment"],
                                json.dumps(result["strengths"], ensure_ascii=False),
                                json.dumps(result["improvements"], ensure_ascii=False),
                                result["transcription"],
                                result["word_count_estimate"],
                                result["calibration_comparison"],
                                now,
                                essay["id"],
                            ),
                        )
                        await db.commit()
                    return True
                except Exception as exc:
                    logger.exception("Failed grading essay %s", essay["id"])
                    async with db_lock:
                        await db.execute(
                            "UPDATE essays SET status = 'failed', error_message = ? WHERE id = ?",
                            (str(exc)[:500], essay["id"]),
                        )
                        await db.commit()
                    return False

        outcomes = await asyncio.gather(*(_process_one(t) for t in targets))
        status_cur = await db.execute(
            "SELECT status, COUNT(*) AS cnt FROM essays WHERE task_id = ? GROUP BY status",
            (task_id,),
        )
        status_counts = {r["status"]: int(r["cnt"]) for r in await status_cur.fetchall()}
        has_failed = (not all(outcomes)) or (status_counts.get("failed", 0) > 0)
        has_unfinished = (
            status_counts.get("pending", 0)
            + status_counts.get("ai_queued", 0)
            + status_counts.get("ai_grading", 0)
        ) > 0
        if has_failed:
            final_job_status = "partial_failed"
            final_stage = "ai_grading"
        elif has_unfinished:
            final_job_status = "idle"
            final_stage = "ai_grading"
        else:
            final_job_status = "completed"
            final_stage = "completed"
        await db.execute(
            "UPDATE grading_tasks SET stage = ?, ai_job_status = ?, updated_at = ? WHERE id = ?",
            (final_stage, final_job_status, utc_now_iso(), task_id),
        )
        await db.commit()
    except asyncio.CancelledError:
        logger.info("Batch job cancelled for task %s", task_id)
        raise
    except Exception as exc:
        logger.exception("Batch job crashed for task %s", task_id)
        await db.execute(
            "UPDATE grading_tasks SET ai_job_status = 'partial_failed', ai_job_error = ?, updated_at = ? WHERE id = ?",
            (str(exc)[:500], utc_now_iso(), task_id),
        )
        await db.commit()
    finally:
        if client is not None:
            await client.close()
        await db.close()
        _ACTIVE_BATCH_TASKS.pop(task_id, None)


def start_batch_grading_task(task_id: str, user_id: str, essay_ids: list[str] | None = None) -> bool:
    """Schedule background parallel grading if not already running for task_id."""
    existing = _ACTIVE_BATCH_TASKS.get(task_id)
    if existing and not existing.done():
        return False
    job = asyncio.create_task(_run_batch_job(task_id=task_id, user_id=user_id, essay_ids=essay_ids))
    _ACTIVE_BATCH_TASKS[task_id] = job
    return True


def is_batch_running(task_id: str) -> bool:
    existing = _ACTIVE_BATCH_TASKS.get(task_id)
    return bool(existing and not existing.done())


async def cancel_batch_task(task_id: str) -> None:
    """Cancel an active batch grading task if running and wait for cleanup."""
    job = _ACTIVE_BATCH_TASKS.get(task_id)
    if job and not job.done():
        job.cancel()
        try:
            await job
        except asyncio.CancelledError:
            pass
        except Exception:
            pass


async def cancel_all_batch_tasks() -> None:
    """Cancel all active batch grading tasks during application shutdown."""
    jobs = [job for job in list(_ACTIVE_BATCH_TASKS.values()) if not job.done()]
    if not jobs:
        return
    for job in jobs:
        job.cancel()
    await asyncio.gather(*jobs, return_exceptions=True)
