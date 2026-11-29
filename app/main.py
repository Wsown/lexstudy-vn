"""Khởi tạo ứng dụng Starlette ASGI, tiến trình đồng bộ RSS định kỳ 6 giờ & phục vụ SPA."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from app.config import NEWS_SYNC_INTERVAL_SECONDS, STATIC_DIR
from app.database import db_session, init_db
from app.routes.dashboard_routes import dashboard_routes
from app.routes.exam_routes import exam_routes
from app.routes.material_routes import material_routes
from app.routes.news_routes import news_routes
from app.seed import ensure_seed_data
from app.services.news_service import sync_official_rss_feeds

STATIC_DIR.mkdir(parents=True, exist_ok=True)


async def _periodic_rss_worker() -> None:
    """Tác vụ nền tự động cập nhật tin tức pháp lý từ nguồn Whitelist mỗi 6 giờ."""
    await asyncio.sleep(3)
    while True:
        try:
            await sync_official_rss_feeds(db_session)
        except asyncio.CancelledError:
            break
        except Exception:
            pass
        await asyncio.sleep(NEWS_SYNC_INTERVAL_SECONDS)


def bootstrap_storage() -> None:
    """Đảm bảo CSDL và dữ liệu mẫu sơ bộ luôn sẵn sàng trước khi nhận request."""
    init_db()
    with db_session() as conn:
        ensure_seed_data(conn)


@asynccontextmanager
async def lifespan(app: Starlette):
    bootstrap_storage()
    bg_task = asyncio.create_task(_periodic_rss_worker())
    try:
        yield
    finally:
        bg_task.cancel()
        try:
            await bg_task
        except asyncio.CancelledError:
            pass


async def serve_spa_index(request: Request):
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        return JSONResponse({"ok": True, "message": "LexStudy VN Backend Ready"})
    return FileResponse(index_path)


async def health_check(request: Request):
    return JSONResponse({"ok": True, "service": "LexStudy VN Small Group Server"})


def create_app(enable_lifespan_sync: bool = True) -> Starlette:
    bootstrap_storage()
    routes = [
        Route("/", serve_spa_index, methods=["GET"]),
        Route("/api/health", health_check, methods=["GET"]),
        *dashboard_routes,
        *material_routes,
        *news_routes,
        *exam_routes,
        Mount("/static", app=StaticFiles(directory=str(STATIC_DIR)), name="static"),
    ]
    return Starlette(
        debug=False,
        routes=routes,
        lifespan=lifespan if enable_lifespan_sync else None,
    )


app = create_app()
