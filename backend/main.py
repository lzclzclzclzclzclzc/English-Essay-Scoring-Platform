"""FastAPI entrypoint serving API endpoints and the React SPA over LAN."""

from __future__ import annotations

import logging
import socket
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.config import FRONTEND_DIST_DIR, HOST, PORT, ensure_data_dirs
from backend.db import init_db
from backend.llm_grader import cancel_all_batch_tasks
from backend.routers import auth_router, settings_router, tasks_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("essay_platform")


def get_lan_ips() -> list[str]:
    """Discover non-loopback IPv4 addresses on this machine for LAN access hints."""
    ips: set[str] = set()
    try:
        # Outbound UDP trick returns primary LAN interface without sending packets
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.168.0.1", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass

    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, family=socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_data_dirs()
    await init_db()
    lan_ips = get_lan_ips()
    logger.info("English Essay Grading Platform started.")
    logger.info("Local URL:  http://127.0.0.1:%s", PORT)
    for ip in lan_ips:
        logger.info("LAN URL:    http://%s:%s", ip, PORT)
    yield
    await cancel_all_batch_tasks()


app = FastAPI(
    title="上海高考英语作文智能批改平台",
    version="1.0.0",
    lifespan=lifespan,
)

# Allow LAN devices & local Vite dev server seamlessly
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router.router)
app.include_router(settings_router.router)
app.include_router(tasks_router.router)


@app.get("/api/health")
async def health() -> dict:
    return {"ok": True, "lan_ips": get_lan_ips(), "port": PORT}


if FRONTEND_DIST_DIR.exists() and (FRONTEND_DIST_DIR / "index.html").exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        base_dir = FRONTEND_DIST_DIR.resolve()
        candidate = (base_dir / full_path).resolve()
        if full_path and candidate.is_relative_to(base_dir) and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST_DIR / "index.html")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("backend.main:app", host=HOST, port=PORT, reload=False)
