"""Application configuration for the English Essay Grading Platform."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("ESSAY_DATA_DIR", BASE_DIR / "data")).resolve()
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = Path(os.environ.get("ESSAY_DB_PATH", DATA_DIR / "app.db")).resolve()
FRONTEND_DIST_DIR = (BASE_DIR / "frontend" / "dist").resolve()

DEFAULT_BASE_URL = "https://api.deepseek.com"
DEFAULT_MODEL = "deepseek-flash"  # DeepSeek-V4.1-Flash-1017 multimodal checkpoint
DEFAULT_CONCURRENCY = 5
MAX_CONCURRENCY = 30
DEFAULT_TIMEOUT_SECONDS = 600  # 10 minutes per essay request
MIN_TIMEOUT_SECONDS = 30
MAX_TIMEOUT_SECONDS = 3600
DEFAULT_REASONING_EFFORT = ""  # Empty means model default

SESSION_TTL_DAYS = 14
SESSION_COOKIE_NAME = "essay_session"

MAX_IMAGE_SIZE_BYTES = 20 * 1024 * 1024  # 20 MB per photo
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}

PORT = int(os.environ.get("PORT", "8000"))
HOST = os.environ.get("HOST", "0.0.0.0")


def ensure_data_dirs() -> None:
    """Create persistent storage directories if they do not exist."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
