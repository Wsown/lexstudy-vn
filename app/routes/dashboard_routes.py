"""Định tuyến API Phân khu 1, Quản lý Nhóm Học Tập, Cấu hình Gemini AI & Tìm kiếm FTS5."""
from __future__ import annotations

import os
import re
from datetime import date, datetime, timedelta

from starlette.requests import Request
from starlette.routing import Route

from app.config import (
    ENV_GROUP_PASSCODE,
    INBOX_DIR,
    MAX_GROUP_MEMBERS,
    MEMBER_AVATAR_COLORS,
    PUBLIC_BASE_URL,
    SERVER_PORT,
)
from app.database import db_session, log_team_activity
from app.routes.helpers import (
    get_lan_ip,
    hash_pin,
    json_err,
    json_ok,
    resolve_current_user,
    slugify_username,
)
from app.services.gemini_service import (
    normalize_gemini_model,
    resolve_gemini_config,
)
from app.services.study_service import compute_user_streak


def _is_group_passcode_required(conn) -> tuple[bool, str]:
    if ENV_GROUP_PASSCODE:
        return True, hash_pin(ENV_GROUP_PASSCODE)
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'group_passcode_hash'"
    ).fetchone()
    val = (row["value"] if row else "").strip()
    return bool(val), val


async def list_users(request: Request):
    with db_session() as conn:
        current = resolve_current_user(conn, request)
        rows = conn.execute(
            """
            SELECT u.*,
                   (SELECT COUNT(*) FROM documents d WHERE d.uploaded_by_user_id = u.id) AS docs_contributed,
                   (SELECT COUNT(*) FROM exam_sessions es WHERE es.user_id = u.id AND es.status = 'COMPLETED') AS exams_done,
                   (SELECT ROUND(AVG(es.score_scale_10), 2) FROM exam_sessions es WHERE es.user_id = u.id AND es.status = 'COMPLETED') AS avg_score
            FROM users u
            ORDER BY u.id ASC
            """
        ).fetchall()

        now = datetime.now()
        members = []
        for r in rows:
            is_online = False
            try:
                seen_dt = datetime.strptime(r["last_seen_at"], "%Y-%m-%d %H:%M:%S")
                is_online = (now - seen_dt) <= timedelta(minutes=6)
            except Exception:
                pass
            members.append(
                {
                    "id": r["id"],
                    "username": r["username"],
                    "display_name": r["display_name"],
                    "avatar_color": r["avatar_color"],
                    "role": r["role"],
                    "has_pin": bool(r["pin_hash"]),
                    "exam_goal_title": r["exam_goal_title"],
                    "exam_goal_date": r["exam_goal_date"],
                    "daily_question_goal": r["daily_question_goal"],
                    "last_seen_at": r["last_seen_at"],
                    "is_online": is_online,
                    "streak_days": compute_user_streak(conn, int(r["id"])),
                    "docs_contributed": r["docs_contributed"],
                    "exams_done": r["exams_done"],
                    "avg_score": r["avg_score"] or 0.0,
                }
            )

        lan_ip = get_lan_ip()
        req_host = request.headers.get("host", "")
        share_url = (
            PUBLIC_BASE_URL
            or (f"https://{req_host}" if req_host and not req_host.startswith(("localhost", "127.0.0.1", "testserver")) and ":" not in req_host else f"http://{lan_ip}:{SERVER_PORT}")
        )

        settings_map = {
            r["key"]: r["value"]
            for r in conn.execute("SELECT key, value FROM settings").fetchall()
        }
        has_passcode, _ = _is_group_passcode_required(conn)
        gemini_cfg = resolve_gemini_config(conn)

        return json_ok(
            {
                "current_user_id": current["id"] if current else None,
                "members": members,
                "avatar_palette": MEMBER_AVATAR_COLORS,
                "ai_status": {
                    "has_key": gemini_cfg["has_key"],
                    "masked_key": gemini_cfg["masked_key"],
                    "model": gemini_cfg["model"],
                    "source": gemini_cfg["source"],
                },
                "server_info": {
                    "group_name": settings_map.get("group_name", "Không Gian Ôn Thi Ngành Luật"),
                    "group_notice": settings_map.get("group_notice", ""),
                    "lan_url": share_url,
                    "max_members": MAX_GROUP_MEMBERS,
                    "member_count": len(members),
                    "has_group_passcode": has_passcode,
                    "inbox_folder": str(INBOX_DIR),
                },
            }
        )


async def create_user(request: Request):
    payload = await request.json()
    display_name = str(payload.get("display_name") or "").strip()
    if len(display_name) < 2:
        return json_err("Tên thành viên cần có ít nhất 2 ký tự.")

    with db_session() as conn:
        total = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if total >= MAX_GROUP_MEMBERS:
            return json_err(
                f"Máy chủ nhóm hiện giới hạn tối đa {MAX_GROUP_MEMBERS} thành viên."
            )

        need_pass, expected_hash = _is_group_passcode_required(conn)
        if need_pass and total > 0:
            supplied_pass = str(payload.get("group_passcode") or "").strip()
            if hash_pin(supplied_pass) != expected_hash:
                return json_err("Mã tham gia nhóm chưa chính xác. Hãy hỏi bạn quản trị nhóm!", 403)

        base_slug = slugify_username(display_name)
        username = base_slug
        suffix = 2
        while conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
            username = f"{base_slug}_{suffix}"
            suffix += 1

        color = str(payload.get("avatar_color") or MEMBER_AVATAR_COLORS[total % len(MEMBER_AVATAR_COLORS)])
        pin = str(payload.get("pin") or "").strip()
        goal_title = str(payload.get("exam_goal_title") or "Ôn thi Học kỳ Ngành Luật").strip()
        daily_goal = max(5, min(200, int(payload.get("daily_question_goal") or 20)))
        # Thành viên đầu tiên tạo hồ sơ sẽ giữ vai trò ADMIN của nhóm
        assigned_role = "ADMIN" if total == 0 else "MEMBER"

        cur = conn.execute(
            """
            INSERT INTO users (username, display_name, avatar_color, role, pin_hash, exam_goal_title, daily_question_goal)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (username, display_name, color, assigned_role, hash_pin(pin), goal_title, daily_goal),
        )
        new_id = int(cur.lastrowid)
        log_team_activity(
            conn,
            new_id,
            "JOIN_GROUP",
            f"{display_name} đã tham gia không gian học tập",
            detail="Quản trị viên khởi tạo nhóm" if assigned_role == "ADMIN" else "Thành viên mới của nhóm",
            entity_type="USER",
            entity_id=new_id,
        )
        return json_ok(
            {"id": new_id, "display_name": display_name, "avatar_color": color, "role": assigned_role},
            201,
        )


async def verify_user_pin(request: Request):
    payload = await request.json()
    uid = int(payload.get("user_id") or 0)
    pin = str(payload.get("pin") or "").strip()
    with db_session() as conn:
        row = conn.execute("SELECT id, pin_hash, display_name FROM users WHERE id = ?", (uid,)).fetchone()
        if not row:
            return json_err("Không tìm thấy thành viên.", 404)
        if row["pin_hash"] and row["pin_hash"] != hash_pin(pin):
            return json_err("Mã PIN cá nhân chưa chính xác.", 403)
        return json_ok({"verified": True, "user_id": row["id"], "display_name": row["display_name"]})


async def update_my_profile(request: Request):
    payload = await request.json()
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_err("Vui lòng tạo hồ sơ thành viên trước khi cập nhật mục tiêu.", 400)

        goal_title = str(payload.get("exam_goal_title") or user["exam_goal_title"]).strip()
        goal_date = str(payload.get("exam_goal_date") or user["exam_goal_date"]).strip()
        daily_goal = max(5, min(200, int(payload.get("daily_question_goal") or user["daily_question_goal"])))
        color = str(payload.get("avatar_color") or user["avatar_color"]).strip()
        display_name = str(payload.get("display_name") or user["display_name"]).strip()

        conn.execute(
            """
            UPDATE users
            SET display_name = ?, avatar_color = ?, exam_goal_title = ?, exam_goal_date = ?, daily_question_goal = ?
            WHERE id = ?
            """,
            (display_name, color, goal_title, goal_date, daily_goal, user["id"]),
        )
        if "group_notice" in payload:
            notice = str(payload["group_notice"]).strip()
            conn.execute(
                """
                INSERT INTO settings (key, value, updated_at) VALUES ('group_notice', ?, datetime('now', 'localtime'))
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (notice,),
            )
        return json_ok({"updated": True})


async def get_ai_and_server_config(request: Request):
    with db_session() as conn:
        cfg = resolve_gemini_config(conn)
        has_pass, _ = _is_group_passcode_required(conn)
        return json_ok(
            {
                "has_key": cfg["has_key"],
                "masked_key": cfg["masked_key"],
                "source": cfg["source"],
                "model": cfg["model"],
                "supported_models": cfg["supported_models"],
                "has_group_passcode": has_pass,
                "env_passcode_locked": bool(ENV_GROUP_PASSCODE),
            }
        )


async def update_ai_and_server_config(request: Request):
    payload = await request.json()
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if "gemini_api_key" in payload:
            raw_key = str(payload.get("gemini_api_key") or "").strip()
            if raw_key == "__CLEAR__":
                raw_key = ""
            if raw_key or payload.get("gemini_api_key") == "__CLEAR__":
                conn.execute(
                    """
                    INSERT INTO settings (key, value, updated_at)
                    VALUES ('gemini_api_key', ?, datetime('now', 'localtime'))
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (raw_key,),
                )

        if "gemini_model" in payload:
            safe_model = normalize_gemini_model(str(payload.get("gemini_model")))
            conn.execute(
                """
                INSERT INTO settings (key, value, updated_at)
                VALUES ('gemini_model', ?, datetime('now', 'localtime'))
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (safe_model,),
            )

        if "group_passcode" in payload and not ENV_GROUP_PASSCODE:
            gp = str(payload.get("group_passcode") or "").strip()
            hashed = "" if gp == "__CLEAR__" else (hash_pin(gp) if gp else None)
            if hashed is not None:
                conn.execute(
                    """
                    INSERT INTO settings (key, value, updated_at)
                    VALUES ('group_passcode_hash', ?, datetime('now', 'localtime'))
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (hashed,),
                )

        if user:
            log_team_activity(
                conn,
                int(user["id"]),
                "CONFIG_AI",
                "Cập nhật cấu hình Gemini AI & Bảo mật nhóm",
                detail=f"Mô hình đang chọn: {normalize_gemini_model(payload.get('gemini_model'))}",
                entity_type="SYSTEM",
            )
        updated_cfg = resolve_gemini_config(conn)
        return json_ok(
            {
                "has_key": updated_cfg["has_key"],
                "masked_key": updated_cfg["masked_key"],
                "model": updated_cfg["model"],
                "source": updated_cfg["source"],
            }
        )


async def get_dashboard(request: Request):
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else 0

        total_courses = conn.execute("SELECT COUNT(*) FROM courses").fetchone()[0]
        courses_with_docs = conn.execute(
            "SELECT COUNT(DISTINCT course_id) FROM documents"
        ).fetchone()[0]
        total_docs = conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
        total_chunks = conn.execute("SELECT COUNT(*) FROM document_chunks").fetchone()[0]
        total_questions = conn.execute("SELECT COUNT(*) FROM questions").fetchone()[0]

        recent_exams = (
            [
                dict(r)
                for r in conn.execute(
                    """
                    SELECT id, title, mode, total_questions, correct_count, score_scale_10,
                           time_spent_seconds, completed_at
                    FROM exam_sessions
                    WHERE user_id = ? AND status = 'COMPLETED'
                    ORDER BY completed_at DESC
                    LIMIT 5
                    """,
                    (uid,),
                ).fetchall()
            ]
            if uid
            else []
        )
        avg_score = (
            round(sum(float(e["score_scale_10"]) for e in recent_exams) / len(recent_exams), 2)
            if recent_exams
            else 0.0
        )

        in_progress_exam = (
            conn.execute(
                """
                SELECT id, title, mode, total_questions, duration_seconds, started_at
                FROM exam_sessions
                WHERE user_id = ? AND status = 'IN_PROGRESS'
                ORDER BY started_at DESC
                LIMIT 1
                """,
                (uid,),
            ).fetchone()
            if uid
            else None
        )

        today_row = (
            conn.execute(
                "SELECT * FROM study_activity_logs WHERE user_id = ? AND activity_date = ?",
                (uid, date.today().isoformat()),
            ).fetchone()
            if uid
            else None
        )

        latest_news = [
            dict(r)
            for r in conn.execute(
                """
                SELECT n.*,
                       c.name AS course_name,
                       CASE WHEN b.article_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked
                FROM news_articles n
                LEFT JOIN courses c ON c.id = n.linked_course_id
                LEFT JOIN user_news_bookmarks b ON b.article_id = n.id AND b.user_id = ?
                ORDER BY n.published_at DESC
                LIMIT 5
                """,
                (uid,),
            ).fetchall()
        ]

        recent_docs = [
            dict(r)
            for r in conn.execute(
                """
                SELECT d.id, d.title, d.doc_type, d.doc_number, d.effective_status,
                       c.name AS course_name, u.display_name AS contributor_name,
                       u.avatar_color AS contributor_color,
                       p.last_read_chunk_id,
                       COALESCE(p.last_opened_at, d.updated_at) AS sort_time
                FROM documents d
                JOIN courses c ON c.id = d.course_id
                LEFT JOIN users u ON u.id = d.uploaded_by_user_id
                LEFT JOIN user_doc_progress p ON p.document_id = d.id AND p.user_id = ?
                ORDER BY (p.last_opened_at IS NOT NULL) DESC, sort_time DESC
                LIMIT 5
                """,
                (uid,),
            ).fetchall()
        ]

        wrong_questions = (
            [
                dict(r)
                for r in conn.execute(
                    """
                    SELECT q.id, q.prompt, q.question_type, q.citation_label, q.document_id,
                           d.title AS doc_title, s.wrong_count, s.attempts_count
                    FROM user_question_stats s
                    JOIN questions q ON q.id = s.question_id
                    JOIN documents d ON d.id = q.document_id
                    WHERE s.user_id = ? AND s.wrong_count > 0
                    ORDER BY s.wrong_count DESC, s.last_wrong_at DESC
                    LIMIT 6
                    """,
                    (uid,),
                ).fetchall()
            ]
            if uid
            else []
        )

        due_flashcards = conn.execute(
            """
            SELECT COUNT(*) FROM questions q
            LEFT JOIN flashcard_states fs ON fs.question_id = q.id AND fs.user_id = ?
            WHERE q.question_type = 'FLASHCARD'
              AND (fs.next_review_at IS NULL OR fs.next_review_at <= datetime('now', 'localtime'))
            """,
            (uid,),
        ).fetchone()[0]

        team_feed = [
            dict(r)
            for r in conn.execute(
                """
                SELECT ta.*, u.display_name AS user_name, u.avatar_color
                FROM team_activities ta
                LEFT JOIN users u ON u.id = ta.user_id
                ORDER BY ta.id DESC
                LIMIT 8
                """
            ).fetchall()
        ]

        settings_map = {
            r["key"]: r["value"]
            for r in conn.execute("SELECT key, value FROM settings").fetchall()
        }
        gemini_cfg = resolve_gemini_config(conn)

        return json_ok(
            {
                "has_user": bool(user),
                "user": (
                    {
                        "id": uid,
                        "display_name": user["display_name"],
                        "avatar_color": user["avatar_color"],
                        "exam_goal_title": user["exam_goal_title"],
                        "exam_goal_date": user["exam_goal_date"],
                        "daily_question_goal": user["daily_question_goal"],
                    }
                    if user
                    else {
                        "id": 0,
                        "display_name": "Sinh viên mới",
                        "avatar_color": "#0D9488",
                        "exam_goal_title": "Khởi tạo không gian ôn luyện Ngành Luật",
                        "exam_goal_date": "2027-01-20",
                        "daily_question_goal": 20,
                    }
                ),
                "ai_status": {
                    "has_key": gemini_cfg["has_key"],
                    "model": gemini_cfg["model"],
                },
                "stats": {
                    "courses_studying": courses_with_docs,
                    "total_courses": total_courses,
                    "total_documents": total_docs,
                    "total_chunks": total_chunks,
                    "total_questions": total_questions,
                    "avg_recent_score": avg_score,
                    "streak_days": compute_user_streak(conn, uid) if uid else 0,
                    "today_questions": int(today_row["questions_practiced"]) if today_row else 0,
                    "today_minutes": int(today_row["minutes_studied"]) if today_row else 0,
                    "due_flashcards": due_flashcards,
                    "wrong_questions_count": len(wrong_questions),
                },
                "group_notice": settings_map.get("group_notice", ""),
                "in_progress_exam": dict(in_progress_exam) if in_progress_exam else None,
                "recent_exams": recent_exams,
                "latest_news": latest_news,
                "recent_documents": recent_docs,
                "wrong_questions": wrong_questions,
                "team_activities": team_feed,
            }
        )


async def global_search(request: Request):
    raw_q = (request.query_params.get("q") or "").strip()
    if len(raw_q) < 2:
        return json_ok({"query": raw_q, "results": []})

    tokens = [re.sub(r"[^\w]", "", tok) for tok in raw_q.split() if re.sub(r"[^\w]", "", tok)]
    if not tokens:
        return json_ok({"query": raw_q, "results": []})
    fts_expr = " AND ".join(f'"{tok}"*' for tok in tokens[:6])

    with db_session() as conn:
        resolve_current_user(conn, request)
        rows = conn.execute(
            """
            SELECT entity_type, entity_id, parent_id, title, subtitle,
                   snippet(global_search_fts, 5, '<mark>', '</mark>', ' … ', 22) AS snippet_html
            FROM global_search_fts
            WHERE global_search_fts MATCH ?
            ORDER BY rank
            LIMIT 25
            """,
            (fts_expr,),
        ).fetchall()

        results = [
            {
                "entity_type": r["entity_type"],
                "entity_id": int(r["entity_id"]) if str(r["entity_id"]).isdigit() else r["entity_id"],
                "parent_id": int(r["parent_id"]) if str(r["parent_id"]).isdigit() else None,
                "title": r["title"],
                "subtitle": r["subtitle"],
                "snippet_html": r["snippet_html"],
            }
            for r in rows
        ]
        return json_ok({"query": raw_q, "results": results})


dashboard_routes = [
    Route("/api/users", list_users, methods=["GET"]),
    Route("/api/users", create_user, methods=["POST"]),
    Route("/api/users/verify-pin", verify_user_pin, methods=["POST"]),
    Route("/api/users/me", update_my_profile, methods=["PUT"]),
    Route("/api/ai/config", get_ai_and_server_config, methods=["GET"]),
    Route("/api/ai/config", update_ai_and_server_config, methods=["PUT"]),
    Route("/api/dashboard", get_dashboard, methods=["GET"]),
    Route("/api/search", global_search, methods=["GET"]),
]
