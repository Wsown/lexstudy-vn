"""Định tuyến API Phân khu 4: Ngân hàng Câu hỏi (Gemini Trắc nghiệm dài), Flashcards SM-2 & Thi thử."""
from __future__ import annotations

import json
from datetime import date

from starlette.requests import Request
from starlette.routing import Route

from app.database import db_session
from app.routes.helpers import json_err, json_ok, resolve_current_user
from app.services.question_service import generate_grounded_questions
from app.services.study_service import (
    create_exam_session,
    evaluate_single_answer,
    review_flashcard_sm2,
    submit_exam_session,
)


async def list_questions(request: Request):
    doc_id = request.query_params.get("document_id")
    course_id = request.query_params.get("course_id")
    qtype = request.query_params.get("question_type")
    wrong_only = request.query_params.get("wrong_only") == "1"

    clauses = ["1=1"]
    params: list[object] = []
    if doc_id and doc_id.isdigit():
        clauses.append("q.document_id = ?")
        params.append(int(doc_id))
    if course_id and course_id.isdigit():
        clauses.append("d.course_id = ?")
        params.append(int(course_id))
    if qtype in ("MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY"):
        clauses.append("q.question_type = ?")
        params.append(qtype)
    if wrong_only:
        clauses.append("COALESCE(s.wrong_count, 0) > 0")

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else 0
        rows = conn.execute(
            f"""
            SELECT q.*,
                   d.title AS doc_title, d.effective_status AS doc_status, d.course_id,
                   c.name AS course_name,
                   u.display_name AS creator_name,
                   COALESCE(s.attempts_count, 0) AS my_attempts,
                   COALESCE(s.wrong_count, 0) AS my_wrong_count
            FROM questions q
            JOIN documents d ON d.id = q.document_id
            JOIN courses c ON c.id = d.course_id
            LEFT JOIN users u ON u.id = q.created_by_user_id
            LEFT JOIN user_question_stats s ON s.question_id = q.id AND s.user_id = ?
            WHERE {' AND '.join(clauses)}
            ORDER BY q.id DESC
            LIMIT 120
            """,
            (uid, *params),
        ).fetchall()

        out = []
        for r in rows:
            item = dict(r)
            item["options"] = json.loads(r["options_json"] or "[]")
            item["key_terms"] = json.loads(r["key_terms_json"] or "[]")
            out.append(item)
        return json_ok(out)


async def generate_questions_endpoint(request: Request):
    payload = await request.json()
    doc_ids = [int(x) for x in (payload.get("document_ids") or []) if str(x).isdigit()]
    qtypes = payload.get("question_types") or ["MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY"]
    count = max(1, min(25, int(payload.get("count") or 6)))
    difficulty = str(payload.get("difficulty") or "MEDIUM").upper()
    if difficulty not in ("EASY", "MEDIUM", "HARD"):
        difficulty = "MEDIUM"
    question_style = str(payload.get("question_style") or "LONG_DETAILED").upper()
    prefer_gemini = bool(payload.get("prefer_gemini", True))
    require_gemini = bool(payload.get("require_gemini", False))

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else None
        try:
            res = generate_grounded_questions(
                conn,
                document_ids=doc_ids,
                question_types=qtypes,
                count=count,
                difficulty=difficulty,
                question_style=question_style,
                prefer_gemini=prefer_gemini,
                require_gemini=require_gemini,
                user_id=uid,
            )
            return json_ok(res, 201)
        except ValueError as exc:
            return json_err(str(exc), 400)


async def check_instant_practice(request: Request):
    qid = int(request.path_params["question_id"])
    payload = await request.json()
    u_choice = str(payload.get("user_choice") or "")
    u_reason = str(payload.get("user_reasoning") or "")

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        q_row = conn.execute(
            """
            SELECT q.*, d.title AS doc_title, d.effective_status AS doc_status
            FROM questions q
            JOIN documents d ON d.id = q.document_id
            WHERE q.id = ?
            """,
            (qid,),
        ).fetchone()
        if not q_row:
            return json_err("Không tìm thấy câu hỏi.", 404)

        eval_res = evaluate_single_answer(q_row, u_choice, u_reason)
        is_ok = int(eval_res["is_correct"])

        if user:
            uid = int(user["id"])
            if is_ok:
                conn.execute(
                    """
                    INSERT INTO user_question_stats (user_id, question_id, attempts_count, correct_count, wrong_count)
                    VALUES (?, ?, 1, 1, 0)
                    ON CONFLICT(user_id, question_id) DO UPDATE SET
                        attempts_count = attempts_count + 1,
                        correct_count = correct_count + 1,
                        last_answered_at = datetime('now', 'localtime')
                    """,
                    (uid, qid),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO user_question_stats (
                        user_id, question_id, attempts_count, correct_count, wrong_count, last_wrong_at
                    )
                    VALUES (?, ?, 1, 0, 1, datetime('now', 'localtime'))
                    ON CONFLICT(user_id, question_id) DO UPDATE SET
                        attempts_count = attempts_count + 1,
                        wrong_count = wrong_count + 1,
                        last_wrong_at = datetime('now', 'localtime'),
                        last_answered_at = datetime('now', 'localtime')
                    """,
                    (uid, qid),
                )

            today_str = date.today().isoformat()
            conn.execute(
                """
                INSERT INTO study_activity_logs (user_id, activity_date, questions_practiced, minutes_studied)
                VALUES (?, ?, 1, 1)
                ON CONFLICT(user_id, activity_date) DO UPDATE SET
                    questions_practiced = questions_practiced + 1,
                    minutes_studied = minutes_studied + 1
                """,
                (uid, today_str),
            )

        return json_ok(
            {
                **eval_res,
                "correct_answer": q_row["correct_answer"],
                "explanation": q_row["explanation"],
                "verbatim_quote": q_row["verbatim_quote"],
                "citation_label": q_row["citation_label"],
                "key_terms": json.loads(q_row["key_terms_json"] or "[]"),
                "document_id": q_row["document_id"],
                "chunk_id": q_row["chunk_id"],
                "doc_title": q_row["doc_title"],
            }
        )


async def list_flashcards(request: Request):
    course_id = request.query_params.get("course_id")
    due_only = request.query_params.get("due_only") == "1"

    clauses = ["q.question_type = 'FLASHCARD'"]
    params: list[object] = []
    if course_id and course_id.isdigit():
        clauses.append("d.course_id = ?")
        params.append(int(course_id))
    if due_only:
        clauses.append("(fs.next_review_at IS NULL OR fs.next_review_at <= datetime('now', 'localtime'))")

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        uid = int(user["id"]) if user else 0
        rows = conn.execute(
            f"""
            SELECT q.*, d.title AS doc_title, c.name AS course_name,
                   COALESCE(fs.ease_factor, 2.5) AS ease_factor,
                   COALESCE(fs.interval_days, 0) AS interval_days,
                   COALESCE(fs.repetitions, 0) AS repetitions,
                   fs.next_review_at
            FROM questions q
            JOIN documents d ON d.id = q.document_id
            JOIN courses c ON c.id = d.course_id
            LEFT JOIN flashcard_states fs ON fs.question_id = q.id AND fs.user_id = ?
            WHERE {' AND '.join(clauses)}
            ORDER BY COALESCE(fs.next_review_at, '1970-01-01') ASC, q.id ASC
            """,
            (uid, *params),
        ).fetchall()
        return json_ok([dict(r) for r in rows])


async def review_flashcard_endpoint(request: Request):
    qid = int(request.path_params["question_id"])
    payload = await request.json()
    quality = int(payload.get("quality") or 4)
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_err("Vui lòng tạo hồ sơ thành viên trước khi lưu tiến độ Flashcard.", 400)
        res = review_flashcard_sm2(conn, user_id=int(user["id"]), question_id=qid, quality=quality)
        return json_ok(res)


async def create_exam_endpoint(request: Request):
    payload = await request.json()
    title = str(payload.get("title") or "Đề kiểm tra tổng hợp Ngành Luật").strip()
    mode = str(payload.get("mode") or "EXAM").upper()
    if mode not in ("PRACTICE", "EXAM", "RETRY_WRONG"):
        mode = "EXAM"
    doc_ids = [int(x) for x in (payload.get("document_ids") or []) if str(x).isdigit()]
    qtypes = payload.get("question_types") or ["MCQ", "TRUE_FALSE", "CASE_STUDY"]
    difficulty = str(payload.get("difficulty") or "ALL").upper()
    q_count = max(1, min(40, int(payload.get("question_count") or 8)))
    duration_min = max(3, min(180, int(payload.get("duration_minutes") or 15)))

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_err("Vui lòng tạo hồ sơ thành viên của bạn (góc trên bên phải) trước khi bắt đầu bài thi!", 400)
        try:
            res = create_exam_session(
                conn,
                user_id=int(user["id"]),
                title=title,
                mode=mode,
                document_ids=doc_ids,
                question_types=qtypes,
                difficulty=difficulty,
                question_count=q_count,
                duration_minutes=duration_min,
            )
            return json_ok(res, 201)
        except ValueError as exc:
            return json_err(str(exc), 400)


async def list_exam_history(request: Request):
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_ok([])
        rows = conn.execute(
            """
            SELECT * FROM exam_sessions
            WHERE user_id = ?
            ORDER BY id DESC
            LIMIT 30
            """,
            (user["id"],),
        ).fetchall()
        out = []
        for r in rows:
            item = dict(r)
            item["topic_breakdown"] = json.loads(r["topic_breakdown_json"] or "[]")
            out.append(item)
        return json_ok(out)


async def get_exam_detail(request: Request):
    sid = int(request.path_params["session_id"])
    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_err("Vui lòng chọn hồ sơ thành viên.", 400)
        session = conn.execute(
            "SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?",
            (sid, user["id"]),
        ).fetchone()
        if not session:
            return json_err("Không tìm thấy phiên thi.", 404)

        q_ids: list[int] = json.loads(session["question_ids_json"] or "[]")
        questions_out = []
        if q_ids:
            ph = ",".join("?" for _ in q_ids)
            q_rows = conn.execute(
                f"""
                SELECT q.*, d.title AS doc_title, d.effective_status AS doc_status
                FROM questions q
                JOIN documents d ON d.id = q.document_id
                WHERE q.id IN ({ph})
                """,
                tuple(q_ids),
            ).fetchall()
            q_map = {int(r["id"]): r for r in q_rows}
            ans_rows = conn.execute(
                "SELECT * FROM exam_answers WHERE session_id = ?", (sid,)
            ).fetchall()
            ans_map = {int(a["question_id"]): dict(a) for a in ans_rows}

            is_done = session["status"] == "COMPLETED"
            for qid in q_ids:
                r = q_map.get(qid)
                if not r:
                    continue
                q_obj = {
                    "id": r["id"],
                    "document_id": r["document_id"],
                    "doc_title": r["doc_title"],
                    "doc_status": r["doc_status"],
                    "chunk_id": r["chunk_id"],
                    "question_type": r["question_type"],
                    "difficulty": r["difficulty"],
                    "prompt": r["prompt"],
                    "options": json.loads(r["options_json"] or "[]"),
                    "citation_label": r["citation_label"],
                    "generated_by": r["generated_by"],
                    "saved_answer": ans_map.get(qid),
                }
                if is_done or session["mode"] != "EXAM":
                    q_obj["correct_answer"] = r["correct_answer"]
                    q_obj["explanation"] = r["explanation"]
                    q_obj["verbatim_quote"] = r["verbatim_quote"]
                questions_out.append(q_obj)

        data = dict(session)
        data["topic_breakdown"] = json.loads(session["topic_breakdown_json"] or "[]")
        data["questions"] = questions_out
        return json_ok(data)


async def submit_exam_endpoint(request: Request):
    sid = int(request.path_params["session_id"])
    payload = await request.json()
    answers = payload.get("answers") or []
    spent = int(payload.get("time_spent_seconds") or 0)

    with db_session() as conn:
        user = resolve_current_user(conn, request)
        if not user:
            return json_err("Vui lòng chọn hồ sơ thành viên.", 400)
        try:
            res = submit_exam_session(
                conn,
                session_id=sid,
                user_id=int(user["id"]),
                answers=answers,
                time_spent_seconds=spent,
            )
            return json_ok(res)
        except ValueError as exc:
            return json_err(str(exc), 400)


exam_routes = [
    Route("/api/questions", list_questions, methods=["GET"]),
    Route("/api/questions/generate", generate_questions_endpoint, methods=["POST"]),
    Route("/api/questions/{question_id:int}/check", check_instant_practice, methods=["POST"]),
    Route("/api/flashcards", list_flashcards, methods=["GET"]),
    Route("/api/flashcards/{question_id:int}/review", review_flashcard_endpoint, methods=["POST"]),
    Route("/api/exams", list_exam_history, methods=["GET"]),
    Route("/api/exams", create_exam_endpoint, methods=["POST"]),
    Route("/api/exams/{session_id:int}", get_exam_detail, methods=["GET"]),
    Route("/api/exams/{session_id:int}/submit", submit_exam_endpoint, methods=["POST"]),
]
