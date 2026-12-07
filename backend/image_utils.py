"""Image validation, EXIF auto-orientation, rotation, and LLM base64 preparation."""

from __future__ import annotations

import base64
import io
import re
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
