"""Định tuyến API Phân khu 3: Tin tức Pháp lý & Bài viết Hiến pháp (Strict Whitelist Only)."""
from __future__ import annotations

from starlette.requests import Request
from starlette.routing import Route

from app.config import ALLOWED_LEGAL_DOMAINS, NEWS_TOPIC_LABELS
from app.database import db_session
from app.routes.helpers import json_err, json_ok, resolve_current_user
from app.services.news_service import (
    insert_whitelisted_article,
    sync_official_rss_feeds,
)
from app.services.parser_service import ingest_document


async def list_news(request: Request):
    topic = request.query_params.get("topic")
    domain = request.query_params.get("domain")
    bookmarked = request.query_params.get("bookmarked")
    course_id = request.query_params.get("course_id")

    clauses = ["1=1"]
    params: list[object] = []
    if topic in NEWS_TOPIC_LABELS:
        clauses.append("n.topic_tag = ?")
        params.append(topic)
    if domain and domain in ALLOWED_LEGAL_DOMAINS:
        clauses.append("n.source_domain = ?")
        params.append(domain)
    if course_id and course_id.isdigit():
        clauses.append("n.linked_course_id = ?")
        params.append(int(course_id))
    if bookmarked == "1":
        clauses.append("b.article_id IS NOT NULL")

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else 0
        rows = conn.execute(
            f"""
            SELECT n.*,
                   c.name AS course_name,
                   u.display_name AS shared_by_name,
                   CASE WHEN b.article_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked
            FROM news_articles n
            LEFT JOIN courses c ON c.id = n.linked_course_id
            LEFT JOIN users u ON u.id = n.added_by_user_id
            LEFT JOIN user_news_bookmarks b ON b.article_id = n.id AND b.user_id = ?
            WHERE {' AND '.join(clauses)}
            ORDER BY n.published_at DESC, n.id DESC
            LIMIT 60
            """,
            (uid, *params),
        ).fetchall()

        sync_row = conn.execute(
            "SELECT value FROM settings WHERE key = 'last_news_sync'"
        ).fetchone()
        return json_ok(
            {
                "articles": [dict(r) for r in rows],
                "last_news_sync": sync_row["value"] if sync_row else "",
                "whitelisted_sources": [
                    {"domain": k, "name": v} for k, v in ALLOWED_LEGAL_DOMAINS.items()
                ],
            }
        )


async def trigger_news_sync(request: Request):
    res = await sync_official_rss_feeds(db_session)
    return json_ok(res)


async def share_official_article(request: Request):
    payload = await request.json()
    title = str(payload.get("title") or "").strip()
    url = str(payload.get("url") or "").strip()
    summary = str(payload.get("summary") or "").strip()
    topic_tag = payload.get("topic_tag")
    course_id = int(payload["linked_course_id"]) if payload.get("linked_course_id") else None

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        try:
            res = insert_whitelisted_article(
                conn,
                title=title,
                url=url,
                summary=summary,
                topic_tag=topic_tag,
                linked_course_id=course_id,
                user_id=uid,
            )
            return json_ok(res, 200 if res["deduplicated"] else 201)
        except ValueError as exc:
            return json_err(str(exc), 400)


async def toggle_bookmark(request: Request):
    art_id = int(request.path_params["article_id"])
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_err("Vui lòng tạo hồ sơ thành viên trước khi lưu bài viết đọc sau.", 400)
        uid = int(user["id"])
        exists = conn.execute(
            "SELECT 1 FROM user_news_bookmarks WHERE user_id = ? AND article_id = ?",
            (uid, art_id),
        ).fetchone()
        if exists:
            conn.execute(
                "DELETE FROM user_news_bookmarks WHERE user_id = ? AND article_id = ?",
                (uid, art_id),
            )
            return json_ok({"is_bookmarked": False})
        conn.execute(
            "INSERT INTO user_news_bookmarks (user_id, article_id) VALUES (?, ?)",
            (uid, art_id),
        )
        return json_ok({"is_bookmarked": True})


async def link_article_to_course(request: Request):
    art_id = int(request.path_params["article_id"])
    payload = await request.json()
    raw_cid = payload.get("course_id")
    cid = int(raw_cid) if raw_cid else None
    convert_to_doc = bool(payload.get("convert_to_study_note"))

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        art = conn.execute("SELECT * FROM news_articles WHERE id = ?", (art_id,)).fetchone()
        if not art:
            return json_err("Không tìm thấy bài viết.", 404)

        conn.execute(
            "UPDATE news_articles SET linked_course_id = ? WHERE id = ?",
            (cid, art_id),
        )
        created_doc_id = None
        if convert_to_doc and cid:
            note_text = f"{art['title']}\n\n{art['summary']}\n\nNguồn tra cứu chính thống: {art['canonical_url']}"
            doc_res = ingest_document(
                conn,
                course_id=cid,
                title=f"[Bài báo pháp lý] {art['title'][:110]}",
                raw_text=note_text,
                doc_type="NOTE",
                doc_number=art["source_domain"],
                issuer_or_author=art["source_name"],
                issued_date=art["published_at"][:10],
                effective_status="ACTIVE",
                source_url=art["canonical_url"],
                summary=art["summary"],
                version_note="Đính kèm từ Bản tin Pháp lý",
                uploaded_by_user_id=uid,
            )
            created_doc_id = doc_res["document_id"]

        return json_ok({"linked_course_id": cid, "created_document_id": created_doc_id})


news_routes = [
    Route("/api/news", list_news, methods=["GET"]),
    Route("/api/news", share_official_article, methods=["POST"]),
    Route("/api/news/sync", trigger_news_sync, methods=["POST"]),
    Route("/api/news/{article_id:int}/bookmark", toggle_bookmark, methods=["POST"]),
    Route("/api/news/{article_id:int}/course", link_article_to_course, methods=["PUT"]),
]
