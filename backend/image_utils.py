"""Image validation, EXIF auto-orientation, rotation, and LLM base64 preparation."""

from __future__ import annotations

import base64
import hashlib
import io
import os
import re
import tempfile
from pathlib import Path

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError

from backend import config
from backend.config import ALLOWED_IMAGE_EXTENSIONS, MAX_IMAGE_SIZE_BYTES

MIME_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
}


def infer_student_label(filename: str, fallback_index: int) -> str:
    """Derive a readable student name/label from an uploaded filename."""
    stem = Path(filename or "").stem.strip()
    stem = re.sub(r"[_-]+", " ", stem).strip()
    return stem[:60] if stem else f"作文 #{fallback_index}"


def process_and_save_upload(
    raw_bytes: bytes,
    original_filename: str,
    task_id: str,
    essay_id: str,
) -> tuple[str, str, int, int]:
    """Validate uploaded image, apply EXIF orientation, and store under data/uploads/{task_id}/."""
    if not raw_bytes:
        raise HTTPException(status_code=400, detail=f"文件 {original_filename} 为空")
    if len(raw_bytes) > MAX_IMAGE_SIZE_BYTES:
        raise HTTPException(status_code=400, detail=f"图片 {original_filename} 超过 20MB 限制")

    ext = Path(original_filename or "").suffix.lower()
    if ext and ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"不支持的图片格式: {original_filename}")

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img_format = (img.format or "").upper()
            transposed = ImageOps.exif_transpose(img)
            width, height = transposed.size

            task_dir = config.UPLOAD_DIR / task_id
            task_dir.mkdir(parents=True, exist_ok=True)

            # Store BMP/GIF/PNG/WEBP/JPEG cleanly; convert BMP/RGBA-JPEG safely
            if img_format == "PNG" or ext == ".png":
                out_ext = ".png"
                mime_type = "image/png"
                save_path = task_dir / f"{essay_id}{out_ext}"
                transposed.save(save_path, format="PNG", optimize=True)
            elif img_format == "WEBP" or ext == ".webp":
                out_ext = ".webp"
                mime_type = "image/webp"
                save_path = task_dir / f"{essay_id}{out_ext}"
                transposed.save(save_path, format="WEBP", quality=92)
            else:
                out_ext = ".jpg"
                mime_type = "image/jpeg"
                save_path = task_dir / f"{essay_id}{out_ext}"
                rgb_img = transposed.convert("RGB") if transposed.mode != "RGB" else transposed
                rgb_img.save(save_path, format="JPEG", quality=92, optimize=True)

            rel_path = f"{task_id}/{essay_id}{out_ext}"
            return rel_path, mime_type, width, height
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(status_code=400, detail=f"无法识别为有效图片文件 ({original_filename}): {exc}") from exc


def rotate_saved_image(rel_path: str, angle_cw: int = 90) -> tuple[int, int]:
    """Physically rotate a stored essay image clockwise by 90/180/270 degrees."""
    upload_root = config.UPLOAD_DIR.resolve()
    full_path = (config.UPLOAD_DIR / rel_path).resolve()
    if not full_path.is_relative_to(upload_root) or not full_path.exists():
        raise HTTPException(status_code=404, detail="图片文件不存在")

    angle_cw = angle_cw % 360
    if angle_cw not in (90, 180, 270):
        raise HTTPException(status_code=400, detail="仅支持 90 / 180 / 270 度旋转")

    with Image.open(full_path) as img:
        # PIL rotate is counter-clockwise, so clockwise angle = -angle_cw
        rotated = img.rotate(-angle_cw, expand=True)
        width, height = rotated.size
        fmt = (img.format or "JPEG").upper()
        if fmt == "PNG":
            rotated.save(full_path, format="PNG", optimize=True)
        elif fmt == "WEBP":
            rotated.save(full_path, format="WEBP", quality=92)
        else:
            rgb_img = rotated.convert("RGB") if rotated.mode != "RGB" else rotated
            rgb_img.save(full_path, format="JPEG", quality=92, optimize=True)
        return width, height


def encode_image_for_llm(rel_path: str, max_side: int = 2048, max_bytes: int = 3_500_000) -> str:
    """Return a data:image/...;base64,... URI optimized for multimodal LLM handwriting recognition."""
    upload_root = config.UPLOAD_DIR.resolve()
    full_path = (config.UPLOAD_DIR / rel_path).resolve()
    if not full_path.is_relative_to(upload_root) or not full_path.exists():
        raise FileNotFoundError(f"Essay image not found: {rel_path}")

    raw = full_path.read_bytes()
    ext = full_path.suffix.lower()
    mime = MIME_BY_EXT.get(ext, "image/jpeg")

    with Image.open(io.BytesIO(raw)) as img:
        w, h = img.size
        needs_resize = max(w, h) > max_side or len(raw) > max_bytes
        if not needs_resize and mime in ("image/jpeg", "image/png", "image/webp"):
            b64 = base64.b64encode(raw).decode("ascii")
            return f"data:{mime};base64,{b64}"

        working = img.convert("RGB") if img.mode not in ("RGB", "L") else img
        if max(w, h) > max_side:
            working.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        quality = 90
        working.save(buf, format="JPEG", quality=quality, optimize=True)
        while buf.tell() > max_bytes and quality > 65:
            buf = io.BytesIO()
            quality -= 10
            working.save(buf, format="JPEG", quality=quality, optimize=True)

        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/jpeg;base64,{b64}"


def _resolve_upload_image(rel_path: str) -> Path | None:
    """Resolve rel_path inside UPLOAD_DIR and return it if it points to an existing file."""
    if not rel_path:
        return None
    upload_root = config.UPLOAD_DIR.resolve()
    full_path = (config.UPLOAD_DIR / rel_path).resolve()
    if not full_path.is_relative_to(upload_root) or not full_path.exists() or not full_path.is_file():
        return None
    return full_path


def _thumbnail_path(rel_path: str) -> Path:
    """Return the deterministic cache path under UPLOAD_DIR/_thumbs for rel_path."""
    thumb_dir = config.UPLOAD_DIR / "_thumbs"
    digest = hashlib.sha256(rel_path.encode("utf-8")).hexdigest()[:32]
    return thumb_dir / f"{digest}.jpg"


def get_or_create_thumbnail(rel_path: str, max_side: int = 420) -> Path:
    """Return a cached JPEG thumbnail for rel_path, regenerating if missing or stale."""
    full_path = _resolve_upload_image(rel_path)
    if full_path is None:
        raise HTTPException(status_code=404, detail="作文图片文件已丢失")

    thumb_path = _thumbnail_path(rel_path)
    src_mtime_ns = full_path.stat().st_mtime_ns
    if thumb_path.exists() and thumb_path.stat().st_mtime_ns >= src_mtime_ns:
        return thumb_path

    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=thumb_path.parent, prefix=f"{thumb_path.stem}.", suffix=".tmp")
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with Image.open(full_path) as img:
            working = img.convert("RGB") if img.mode != "RGB" else img.copy()
            working.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
            working.save(tmp_path, format="JPEG", quality=82, optimize=True)
        os.replace(tmp_path, thumb_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    return thumb_path


def remove_thumbnail(rel_path: str) -> None:
    """Delete the cached thumbnail for rel_path if present."""
    if not rel_path:
        return
    _thumbnail_path(rel_path).unlink(missing_ok=True)


def get_image_version(rel_path: str, fallback: str = "0") -> str:
    """Return the source image's mtime_ns as a cache-busting version string."""
    full_path = _resolve_upload_image(rel_path)
    if full_path is None:
        return fallback
    return str(full_path.stat().st_mtime_ns)
