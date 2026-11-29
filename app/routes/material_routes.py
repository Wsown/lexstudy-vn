"""Định tuyến API Phân khu 2: Quản lý Môn học, Tải Tài liệu, Phân tích Gemini AI & Trình đọc Luật."""
from __future__ import annotations

import json
import re

from starlette.requests import Request
from starlette.routing import Route

from app.database import db_session, log_team_activity, rebuild_search_index
from app.routes.helpers import (
    json_err,
    json_ok,
    parse_upload_payload,
    resolve_current_user,
)
from app.services.gemini_service import analyze_document_with_gemini
from app.services.parser_service import (
    append_to_document,
    extract_text_from_bytes,
    ingest_document,
    sync_inbox_directory,
)


async def list_courses(request: Request):
    with db_session() as conn:
        resolve_current_user(conn, request)
        rows = conn.execute(
            """
            SELECT c.*,
                   COUNT(DISTINCT d.id) AS doc_count,
                   COUNT(DISTINCT q.id) AS question_count
            FROM courses c
            LEFT JOIN documents d ON d.course_id = c.id
            LEFT JOIN questions q ON q.document_id = d.id
            GROUP BY c.id
            ORDER BY c.category ASC, c.sort_order ASC, c.id ASC
            """
        ).fetchall()
        return json_ok([dict(r) for r in rows])


async def create_course(request: Request):
    payload = await request.json()
    name = str(payload.get("name") or "").strip()
    if len(name) < 3:
        return json_err("Tên môn học cần ít nhất 3 ký tự.")
    category = str(payload.get("category") or "SPECIALIZED").upper()
    if category not in ("FOUNDATION", "SPECIALIZED"):
        category = "SPECIALIZED"
    raw_code = str(payload.get("code") or "").strip().upper()
    if not raw_code:
        slug = re.sub(r"[^A-Z0-9]+", "-", name.upper())[:12].strip("-")
        raw_code = f"LAW-{slug or 'NEW'}"
    desc = str(payload.get("description") or "").strip()
    target = max(5.0, min(10.0, float(payload.get("target_score") or 8.5)))

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        if conn.execute("SELECT 1 FROM courses WHERE code = ?", (raw_code,)).fetchone():
            return json_err(f"Mã môn học '{raw_code}' đã tồn tại.")
        cur = conn.execute(
            """
            INSERT INTO courses (code, name, category, description, target_score, created_by_user_id)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (raw_code, name, category, desc, target, uid),
        )
        cid = int(cur.lastrowid)
        log_team_activity(
            conn,
            uid,
            "ADD_COURSE",
            name,
            detail=f"Thêm danh mục môn học mới ({raw_code})",
            entity_type="COURSE",
            entity_id=cid,
        )
        rebuild_search_index(conn)
        return json_ok({"id": cid, "code": raw_code, "name": name}, 201)


async def update_course(request: Request):
    cid = int(request.path_params["course_id"])
    payload = await request.json()
    with db_session() as conn:
        resolve_current_user(conn, request)
        row = conn.execute("SELECT * FROM courses WHERE id = ?", (cid,)).fetchone()
        if not row:
            return json_err("Không tìm thấy môn học.", 404)
        name = str(payload.get("name") or row["name"]).strip()
        cat = str(payload.get("category") or row["category"]).upper()
        if cat not in ("FOUNDATION", "SPECIALIZED"):
            cat = row["category"]
        desc = str(payload.get("description") if "description" in payload else row["description"]).strip()
        target = float(payload.get("target_score") or row["target_score"])
        conn.execute(
            "UPDATE courses SET name = ?, category = ?, description = ?, target_score = ? WHERE id = ?",
            (name, cat, desc, target, cid),
        )
        rebuild_search_index(conn)
        return json_ok({"id": cid, "updated": True})


async def delete_course(request: Request):
    cid = int(request.path_params["course_id"])
    with db_session() as conn:
        resolve_current_user(conn, request)
        conn.execute("DELETE FROM courses WHERE id = ?", (cid,))
        rebuild_search_index(conn)
        return json_ok({"deleted": True})


async def list_documents(request: Request):
    course_id = request.query_params.get("course_id")
    status = request.query_params.get("status")
    doc_type = request.query_params.get("doc_type")

    clauses = ["1=1"]
    params: list[object] = []
    if course_id and course_id.isdigit():
        clauses.append("d.course_id = ?")
        params.append(int(course_id))
    if status in ("ACTIVE", "AMENDED", "EXPIRED"):
        clauses.append("d.effective_status = ?")
        params.append(status)
    if doc_type in ("STATUTE", "TEXTBOOK", "PRECEDENT", "NOTE"):
        clauses.append("d.doc_type = ?")
        params.append(doc_type)

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else 0
        rows = conn.execute(
            f"""
            SELECT d.id, d.course_id, d.title, d.doc_type, d.doc_number, d.issuer_or_author,
                   d.issued_date, d.effective_status, d.source_url, d.file_name, d.summary,
                   d.version_note, d.uploaded_by_user_id, d.created_at, d.updated_at,
                   CASE WHEN d.ai_analysis_json != '' THEN 1 ELSE 0 END AS has_ai_analysis,
                   c.name AS course_name, c.code AS course_code, c.category AS course_category,
                   u.display_name AS contributor_name, u.avatar_color AS contributor_color,
                   (SELECT COUNT(*) FROM document_chunks ch WHERE ch.document_id = d.id) AS chunk_count,
                   (SELECT COUNT(*) FROM questions q WHERE q.document_id = d.id) AS question_count,
                   p.last_read_chunk_id, p.last_opened_at
            FROM documents d
            JOIN courses c ON c.id = d.course_id
            LEFT JOIN users u ON u.id = d.uploaded_by_user_id
            LEFT JOIN user_doc_progress p ON p.document_id = d.id AND p.user_id = ?
            WHERE {' AND '.join(clauses)}
            ORDER BY d.updated_at DESC, d.id DESC
            """,
            (uid, *params),
        ).fetchall()
        return json_ok([dict(r) for r in rows])


async def upload_or_create_document(request: Request):
    try:
        fields, file_name, raw_file_bytes = await parse_upload_payload(request)
    except Exception as exc:
        return json_err(f"Dữ liệu tải lên không hợp lệ: {exc}")

    title = str(fields.get("title") or "").strip()
    course_id = int(fields.get("course_id") or 0)
    doc_type = str(fields.get("doc_type") or "TEXTBOOK").upper()
    if doc_type not in ("STATUTE", "TEXTBOOK", "PRECEDENT", "NOTE"):
        doc_type = "TEXTBOOK"
    effective_status = str(fields.get("effective_status") or "ACTIVE").upper()
    if effective_status not in ("ACTIVE", "AMENDED", "EXPIRED"):
        effective_status = "ACTIVE"

    doc_number = str(fields.get("doc_number") or "").strip()
    issuer = str(fields.get("issuer_or_author") or "").strip()
    issued_date = str(fields.get("issued_date") or "").strip()
    source_url = str(fields.get("source_url") or "").strip()
    summary = str(fields.get("summary") or "").strip()
    version_note = str(fields.get("version_note") or "Đóng góp vào kho nhóm").strip()
    pasted_text = str(fields.get("raw_text") or "").strip()

    if not course_id:
        return json_err("Vui lòng chọn Môn học cho tài liệu.")
    if not issuer:
        return json_err("Vui lòng nhập Cơ quan ban hành hoặc Tác giả (Metadata chuẩn hóa bắt buộc).")

    try:
        if raw_file_bytes is not None and file_name:
            extracted_text = extract_text_from_bytes(file_name, raw_file_bytes)
            if not title:
                title = file_name.rsplit(".", 1)[0].replace("_", " ").strip()
        else:
            extracted_text = pasted_text
            if not title:
                return json_err("Vui lòng nhập Tên tài liệu / văn bản pháp luật.")
    except ValueError as exc:
        return json_err(str(exc))

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        try:
            res = ingest_document(
                conn,
                course_id=course_id,
                title=title,
                raw_text=extracted_text,
                doc_type=doc_type,
                doc_number=doc_number,
                issuer_or_author=issuer,
                issued_date=issued_date,
                effective_status=effective_status,
                source_url=source_url,
                file_name=file_name,
                raw_file_bytes=raw_file_bytes,
                summary=summary,
                version_note=version_note,
                uploaded_by_user_id=uid,
            )
            return json_ok(res, 200 if res["deduplicated"] else 201)
        except ValueError as exc:
            return json_err(str(exc))


async def get_document_detail(request: Request):
    doc_id = int(request.path_params["doc_id"])
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else 0
        doc = conn.execute(
            """
            SELECT d.*, c.name AS course_name, c.code AS course_code,
                   u.display_name AS contributor_name, u.avatar_color AS contributor_color
            FROM documents d
            JOIN courses c ON c.id = d.course_id
            LEFT JOIN users u ON u.id = d.uploaded_by_user_id
            WHERE d.id = ?
            """,
            (doc_id,),
        ).fetchone()
        if not doc:
            return json_err("Không tìm thấy tài liệu.", 404)

        chunks = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM document_chunks WHERE document_id = ? ORDER BY chunk_index ASC",
                (doc_id,),
            ).fetchall()
        ]
        annotations = [
            dict(r)
            for r in conn.execute(
                """
                SELECT a.*, u.display_name AS author_name, u.avatar_color AS author_color
                FROM annotations a
                LEFT JOIN users u ON u.id = a.user_id
                WHERE a.document_id = ? AND (a.is_shared = 1 OR a.user_id = ?)
                ORDER BY a.id DESC
                """,
                (doc_id, uid),
            ).fetchall()
        ]

        last_chunk = chunks[0]["id"] if chunks else None
        if uid:
            prog = conn.execute(
                "SELECT last_read_chunk_id FROM user_doc_progress WHERE user_id = ? AND document_id = ?",
                (uid, doc_id),
            ).fetchone()
            if prog and prog["last_read_chunk_id"]:
                last_chunk = prog["last_read_chunk_id"]

            conn.execute(
                """
                INSERT INTO user_doc_progress (user_id, document_id, last_read_chunk_id, last_opened_at)
                VALUES (?, ?, ?, datetime('now', 'localtime'))
                ON CONFLICT(user_id, document_id) DO UPDATE SET
                    last_opened_at = datetime('now', 'localtime')
                """,
                (uid, doc_id, last_chunk),
            )

        payload = dict(doc)
        payload["ai_analysis"] = (
            json.loads(doc["ai_analysis_json"]) if doc["ai_analysis_json"] else None
        )
        payload["chunks"] = chunks
        payload["annotations"] = annotations
        payload["last_read_chunk_id"] = last_chunk
        return json_ok(payload)


async def analyze_document_ai_endpoint(request: Request):
    doc_id = int(request.path_params["doc_id"])
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        try:
            analysis = analyze_document_with_gemini(conn, document_id=doc_id)
            doc_row = conn.execute("SELECT title FROM documents WHERE id = ?", (doc_id,)).fetchone()
            log_team_activity(
                conn,
                uid,
                "AI_ANALYZE",
                doc_row["title"] if doc_row else f"Tài liệu #{doc_id}",
                detail=f"Đã phân tích học thuật chuyên sâu bằng {analysis.get('analyzed_by_model', 'Gemini AI')}",
                entity_type="DOCUMENT",
                entity_id=doc_id,
            )
            return json_ok(analysis)
        except Exception as exc:
            return json_err(str(exc), 400)


async def update_or_append_document(request: Request):
    doc_id = int(request.path_params["doc_id"])
    payload = await request.json()
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        doc = conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
        if not doc:
            return json_err("Không tìm thấy tài liệu.", 404)

        extra_text = str(payload.get("additional_text") or "").strip()
        if extra_text:
            try:
                res = append_to_document(
                    conn,
                    document_id=doc_id,
                    additional_text=extra_text,
                    version_note=str(payload.get("version_note") or "Bổ sung điều khoản/nội dung mới"),
                    effective_status=payload.get("effective_status"),
                    user_id=uid,
                )
                return json_ok(res)
            except ValueError as exc:
                return json_err(str(exc))

        title = str(payload.get("title") or doc["title"]).strip()
        doc_num = str(payload.get("doc_number") if "doc_number" in payload else doc["doc_number"]).strip()
        issuer = str(payload.get("issuer_or_author") or doc["issuer_or_author"]).strip()
        status = str(payload.get("effective_status") or doc["effective_status"]).upper()
        if status not in ("ACTIVE", "AMENDED", "EXPIRED"):
            status = doc["effective_status"]
        source_url = str(payload.get("source_url") if "source_url" in payload else doc["source_url"]).strip()
        course_id = int(payload.get("course_id") or doc["course_id"])

        conn.execute(
            """
            UPDATE documents
            SET course_id = ?, title = ?, doc_number = ?, issuer_or_author = ?,
                effective_status = ?, source_url = ?, updated_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (course_id, title, doc_num, issuer, status, source_url, doc_id),
        )
        rebuild_search_index(conn)
        return json_ok({"document_id": doc_id, "updated": True})


async def delete_document(request: Request):
    doc_id = int(request.path_params["doc_id"])
    with db_session() as conn:
        resolve_current_user(conn, request)
        conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        rebuild_search_index(conn)
        return json_ok({"deleted": True})


async def save_reading_progress(request: Request):
    doc_id = int(request.path_params["doc_id"])
    payload = await request.json()
    chunk_id = int(payload.get("chunk_id") or 0)
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_ok({"saved": False})
        conn.execute(
            """
            INSERT INTO user_doc_progress (user_id, document_id, last_read_chunk_id, last_opened_at)
            VALUES (?, ?, ?, datetime('now', 'localtime'))
            ON CONFLICT(user_id, document_id) DO UPDATE SET
                last_read_chunk_id = excluded.last_read_chunk_id,
                last_opened_at = datetime('now', 'localtime')
            """,
            (user["id"], doc_id, chunk_id or None),
        )
        return json_ok({"saved": True})


async def create_annotation(request: Request):
    doc_id = int(request.path_params["doc_id"])
    payload = await request.json()
    chunk_id = int(payload.get("chunk_id") or 0)
    highlight_text = str(payload.get("highlight_text") or "").strip()
    note_content = str(payload.get("note_content") or "").strip()
    color_tag = str(payload.get("color_tag") or "LEGAL_BASIS").upper()
    if color_tag not in ("DEFINITION", "LEGAL_BASIS", "WARNING"):
        color_tag = "LEGAL_BASIS"
    is_shared = 1 if payload.get("is_shared", True) else 0

    if not chunk_id or (not highlight_text and not note_content):
        return json_err("Vui lòng chọn đoạn văn bản hoặc nhập nội dung ghi chú.")

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        cur = conn.execute(
            """
            INSERT INTO annotations (
                document_id, chunk_id, user_id, highlight_text, color_tag, note_content, is_shared
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (doc_id, chunk_id, uid, highlight_text, color_tag, note_content, is_shared),
        )
        aid = int(cur.lastrowid)
        if is_shared:
            doc_row = conn.execute("SELECT title FROM documents WHERE id = ?", (doc_id,)).fetchone()
            log_team_activity(
                conn,
                uid,
                "ADD_NOTE",
                doc_row["title"] if doc_row else f"Tài liệu #{doc_id}",
                detail=f"Đã thêm ghi chú nhóm: {(note_content or highlight_text)[:60]}",
                entity_type="DOCUMENT",
                entity_id=doc_id,
            )
        return json_ok({"id": aid}, 201)


async def delete_annotation(request: Request):
    ann_id = int(request.path_params["ann_id"])
    with db_session() as conn:
        resolve_current_user(conn, request)
        conn.execute("DELETE FROM annotations WHERE id = ?", (ann_id,))
        return json_ok({"deleted": True})


async def sync_inbox_endpoint(request: Request):
    payload = {}
    try:
        payload = await request.json()
    except Exception:
        pass
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        first_course = conn.execute("SELECT id FROM courses ORDER BY id ASC LIMIT 1").fetchone()
        default_cid = int(payload.get("course_id") or (first_course["id"] if first_course else 1))
        res = sync_inbox_directory(conn, default_course_id=default_cid, user_id=uid)
        return json_ok(res)


material_routes = [
    Route("/api/courses", list_courses, methods=["GET"]),
    Route("/api/courses", create_course, methods=["POST"]),
    Route("/api/courses/{course_id:int}", update_course, methods=["PUT"]),
    Route("/api/courses/{course_id:int}", delete_course, methods=["DELETE"]),
    Route("/api/documents", list_documents, methods=["GET"]),
    Route("/api/documents", upload_or_create_document, methods=["POST"]),
    Route("/api/documents/{doc_id:int}", get_document_detail, methods=["GET"]),
    Route("/api/documents/{doc_id:int}/analyze", analyze_document_ai_endpoint, methods=["POST"]),
    Route("/api/documents/{doc_id:int}", update_or_append_document, methods=["PUT"]),
    Route("/api/documents/{doc_id:int}", delete_document, methods=["DELETE"]),
    Route("/api/documents/{doc_id:int}/progress", save_reading_progress, methods=["POST"]),
    Route("/api/documents/{doc_id:int}/annotations", create_annotation, methods=["POST"]),
    Route("/api/annotations/{ann_id:int}", delete_annotation, methods=["DELETE"]),
    Route("/api/inbox/sync", sync_inbox_endpoint, methods=["POST"]),
]
