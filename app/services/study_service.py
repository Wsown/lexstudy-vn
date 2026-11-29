"""Dịch vụ chấm điểm chuyên ngành Luật, lặp lại ngắt quãng SM-2 Flashcard & thống kê Streak."""
from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime, timedelta
from typing import Any

from app.database import log_team_activity
from app.services.question_service import generate_grounded_questions


def evaluate_single_answer(
    question_row: sqlite3.Row | dict[str, Any],
    user_choice: str,
    user_reasoning: str = "",
) -> dict[str, Any]:
    """
    Chấm điểm từng câu hỏi theo đặc thù ngành Luật:
    - MCQ: Khớp đáp án A/B/C/D.
    - TRUE_FALSE: Kết hợp chọn Đúng/Sai (bắt buộc đúng) + đối chiếu các thuật ngữ căn cứ pháp lý trong lập luận.
    - CASE_STUDY: Đánh giá lập luận theo khung IRAC & mức độ bao phủ từ khóa pháp lý nguồn.
    - FLASHCARD: Đánh giá theo mức tự chấm ghi nhớ.
    """
    qtype = question_row["question_type"]
    correct = (question_row["correct_answer"] or "").strip()
    key_terms: list[str] = json.loads(question_row["key_terms_json"] or "[]")
    choice_clean = (user_choice or "").strip()
    reasoning_clean = (user_reasoning or "").strip()

    matched_terms = [
        term for term in key_terms if term.lower() in reasoning_clean.lower()
    ]

    if qtype == "MCQ":
        picked_letter = choice_clean[:1].upper() if choice_clean else ""
        is_ok = int(picked_letter == correct.upper())
        return {
            "is_correct": is_ok,
            "score_earned": 1.0 if is_ok else 0.0,
            "matched_terms": matched_terms,
            "feedback": (
                "Chính xác! Bạn đã nắm vững quy định gốc."
                if is_ok
                else f"Chưa chính xác. Đáp án đúng là {correct}."
            ),
        }

    if qtype == "TRUE_FALSE":
        choice_ok = choice_clean.lower() == correct.lower()
        if not choice_ok:
            return {
                "is_correct": 0,
                "score_earned": 0.0,
                "matched_terms": matched_terms,
                "feedback": f"Bạn chọn '{choice_clean or 'Chưa chọn'}' chưa đúng (Đáp án chuẩn: {correct}). Lưu ý đọc kỹ phần căn cứ trích dẫn bên dưới!",
            }
        # Nếu chọn đúng Đúng/Sai, tính thêm chất lượng phần giải thích căn cứ pháp lý
        if not reasoning_clean:
            return {
                "is_correct": 1,
                "score_earned": 0.75,
                "matched_terms": [],
                "feedback": "Chọn Đúng/Sai chính xác (0.75/1.0 điểm). Khi đi thi tự luận Luật, bạn nhớ viết thêm lập luận và viện dẫn Điều/Khoản để đạt điểm tối đa nhé!",
            }
        ratio = len(matched_terms) / max(len(key_terms), 1)
        earned = round(min(1.0, 0.75 + 0.25 * min(1.0, ratio * 1.6)), 2)
        return {
            "is_correct": 1,
            "score_earned": earned,
            "matched_terms": matched_terms,
            "feedback": (
                f"Xuất sắc ({earned}/1.0 điểm)! Lập luận của bạn đã nêu trúng căn cứ trọng tâm."
                if matched_terms
                else f"Chọn {correct} đúng ({earned}/1.0 điểm). Hãy bổ sung thêm từ khóa căn cứ ({', '.join(key_terms[:3])}) để lập luận chặt chẽ hơn."
            ),
        }

    if qtype == "CASE_STUDY":
        if len(reasoning_clean) < 25:
            return {
                "is_correct": 0,
                "score_earned": 0.0,
                "matched_terms": matched_terms,
                "feedback": "Bài phân tích tình huống còn quá ngắn. Hãy trình bày đủ 4 bước: Vấn đề pháp lý → Căn cứ điều luật → Phân tích → Kết luận.",
            }
        term_ratio = len(matched_terms) / max(len(key_terms), 1)
        length_bonus = 0.35 if len(reasoning_clean) >= 100 else 0.2
        earned = round(min(1.0, length_bonus + 0.65 * min(1.0, term_ratio * 1.5)), 2)
        is_ok = int(earned >= 0.5)
        return {
            "is_correct": is_ok,
            "score_earned": earned,
            "matched_terms": matched_terms,
            "feedback": f"Đã chấm khung phân tích IRAC ({earned}/1.0 điểm). Khớp {len(matched_terms)}/{len(key_terms)} từ khóa pháp lý cốt lõi.",
        }

    # FLASHCARD
    is_ok = int(choice_clean in ("GOOD", "EASY", "4", "5", "Đúng"))
    return {
        "is_correct": is_ok,
        "score_earned": 1.0 if is_ok else 0.0,
        "matched_terms": matched_terms,
        "feedback": "Đã cập nhật lịch ôn tập lặp lại ngắt quãng (SM-2).",
    }


def review_flashcard_sm2(
    conn: sqlite3.Connection,
    *,
    user_id: int,
    question_id: int,
    quality: int,
) -> dict[str, Any]:
    """
    Thuật toán lặp lại ngắt quãng SM-2 cho thẻ ghi nhớ ngành Luật:
    quality: 1 (Quên), 3 (Khó), 4 (Tốt), 5 (Dễ).
    """
    q_clamped = max(0, min(5, int(quality)))
    row = conn.execute(
        "SELECT * FROM flashcard_states WHERE user_id = ? AND question_id = ?",
        (user_id, question_id),
    ).fetchone()

    ease = float(row["ease_factor"]) if row else 2.5
    interval = int(row["interval_days"]) if row else 0
    reps = int(row["repetitions"]) if row else 0

    if q_clamped < 3:
        reps = 0
        interval = 1
    else:
        if reps == 0:
            interval = 1
        elif reps == 1:
            interval = 3
        else:
            interval = max(1, round(interval * ease))
        reps += 1

    ease = max(1.3, ease + (0.1 - (5 - q_clamped) * (0.08 + (5 - q_clamped) * 0.02)))
    next_dt = (datetime.now() + timedelta(days=interval)).strftime("%Y-%m-%d %H:%M:%S")
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn.execute(
        """
        INSERT INTO flashcard_states (
            user_id, question_id, ease_factor, interval_days, repetitions, next_review_at, last_reviewed_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, question_id) DO UPDATE SET
            ease_factor = excluded.ease_factor,
            interval_days = excluded.interval_days,
            repetitions = excluded.repetitions,
            next_review_at = excluded.next_review_at,
            last_reviewed_at = excluded.last_reviewed_at
        """,
        (user_id, question_id, round(ease, 2), interval, reps, next_dt, now_str),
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
        (user_id, today_str),
    )

    return {
        "question_id": question_id,
        "ease_factor": round(ease, 2),
        "interval_days": interval,
        "repetitions": reps,
        "next_review_at": next_dt,
    }


def create_exam_session(
    conn: sqlite3.Connection,
    *,
    user_id: int,
    title: str,
    mode: str = "EXAM",
    document_ids: list[int] | None = None,
    question_types: list[str] | None = None,
    difficulty: str = "ALL",
    question_count: int = 8,
    duration_minutes: int = 15,
) -> dict[str, Any]:
    """Khởi tạo phiên Thi thử hoặc Luyện tập (tự động sinh thêm câu hỏi bám sát nguồn nếu kho chưa đủ)."""
    if mode == "RETRY_WRONG":
        wrong_rows = conn.execute(
            """
            SELECT q.*, d.title AS doc_title, d.effective_status AS doc_status
            FROM user_question_stats s
            JOIN questions q ON q.id = s.question_id
            JOIN documents d ON d.id = q.document_id
            WHERE s.user_id = ? AND s.wrong_count > 0
            ORDER BY s.wrong_count DESC, s.last_wrong_at DESC
            LIMIT ?
            """,
            (user_id, question_count),
        ).fetchall()
        if not wrong_rows:
            raise ValueError("Tuyệt vời! Hiện tại bạn không có câu hỏi nào nằm trong danh sách làm sai cần ôn lại.")
        selected_questions = [dict(r) for r in wrong_rows]
        doc_scope = sorted({int(q["document_id"]) for q in selected_questions})
    else:
        if not document_ids:
            all_docs = conn.execute("SELECT id FROM documents ORDER BY id ASC").fetchall()
            document_ids = [int(r["id"]) for r in all_docs]
        if not document_ids:
            raise ValueError("Kho tài liệu hiện đang trống. Hãy tải lên ít nhất 1 tài liệu trước khi tạo đề.")

        doc_scope = [int(x) for x in document_ids]
        qtypes = [
            qt
            for qt in (question_types or ["MCQ", "TRUE_FALSE", "CASE_STUDY"])
            if qt in ("MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY")
        ]
        if not qtypes:
            qtypes = ["MCQ", "TRUE_FALSE"]

        doc_ph = ",".join("?" for _ in doc_scope)
        type_ph = ",".join("?" for _ in qtypes)
        params: list[Any] = [*doc_scope, *qtypes]
        diff_clause = ""
        if difficulty in ("EASY", "MEDIUM", "HARD"):
            diff_clause = " AND q.difficulty = ?"
            params.append(difficulty)

        existing = conn.execute(
            f"""
            SELECT q.*, d.title AS doc_title, d.effective_status AS doc_status
            FROM questions q
            JOIN documents d ON d.id = q.document_id
            WHERE q.document_id IN ({doc_ph})
              AND q.question_type IN ({type_ph})
              {diff_clause}
            ORDER BY RANDOM()
            LIMIT ?
            """,
            (*params, question_count),
        ).fetchall()

        if len(existing) < question_count:
            needed = question_count - len(existing)
            generate_grounded_questions(
                conn,
                document_ids=doc_scope,
                question_types=qtypes,
                count=needed,
                difficulty=difficulty if difficulty in ("EASY", "MEDIUM", "HARD") else "MEDIUM",
                question_style="LONG_DETAILED",
                prefer_gemini=True,
                user_id=user_id,
            )
            existing = conn.execute(
                f"""
                SELECT q.*, d.title AS doc_title, d.effective_status AS doc_status
                FROM questions q
                JOIN documents d ON d.id = q.document_id
                WHERE q.document_id IN ({doc_ph})
                  AND q.question_type IN ({type_ph})
                  {diff_clause}
                ORDER BY RANDOM()
                LIMIT ?
                """,
                (*params, question_count),
            ).fetchall()

        selected_questions = [dict(r) for r in existing]

    if not selected_questions:
        raise ValueError("Không tìm thấy hoặc sinh được câu hỏi phù hợp từ phạm vi tài liệu đã chọn.")

    q_ids = [int(q["id"]) for q in selected_questions]
    dur_sec = max(60, int(duration_minutes) * 60)
    cur = conn.execute(
        """
        INSERT INTO exam_sessions (
            user_id, title, mode, scope_doc_ids_json, question_ids_json,
            total_questions, duration_seconds, status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 'IN_PROGRESS')
        """,
        (
            user_id,
            title.strip() or "Đề ôn luyện tổng hợp",
            mode,
            json.dumps(doc_scope),
            json.dumps(q_ids),
            len(q_ids),
            dur_sec,
        ),
    )
    session_id = int(cur.lastrowid)

    # Trả về câu hỏi cho giao diện (ẩn đáp án ở chế độ EXAM cho đến khi nộp bài)
    hide_answers = mode == "EXAM"
    serialized_questions = []
    for q in selected_questions:
        item = {
            "id": q["id"],
            "document_id": q["document_id"],
            "doc_title": q["doc_title"],
            "doc_status": q["doc_status"],
            "chunk_id": q["chunk_id"],
            "question_type": q["question_type"],
            "difficulty": q["difficulty"],
            "prompt": q["prompt"],
            "options": json.loads(q["options_json"] or "[]"),
            "citation_label": q["citation_label"],
        }
        if not hide_answers:
            item["correct_answer"] = q["correct_answer"]
            item["explanation"] = q["explanation"]
            item["verbatim_quote"] = q["verbatim_quote"]
            item["key_terms"] = json.loads(q["key_terms_json"] or "[]")
        serialized_questions.append(item)

    return {
        "session_id": session_id,
        "title": title,
        "mode": mode,
        "duration_seconds": dur_sec,
        "total_questions": len(serialized_questions),
        "questions": serialized_questions,
    }


def submit_exam_session(
    conn: sqlite3.Connection,
    *,
    session_id: int,
    user_id: int,
    answers: list[dict[str, Any]],
    time_spent_seconds: int = 0,
) -> dict[str, Any]:
    """Chấm toàn bộ bài thi, phân tích lỗ hổng kiến thức theo tài liệu/chương và lưu lịch sử cá nhân."""
    session = conn.execute(
        "SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?",
        (session_id, user_id),
    ).fetchone()
    if not session:
        raise ValueError("Không tìm thấy phiên làm bài của thành viên hiện tại.")

    q_ids: list[int] = json.loads(session["question_ids_json"] or "[]")
    if not q_ids:
        raise ValueError("Phiên thi không có câu hỏi.")

    q_ph = ",".join("?" for _ in q_ids)
    q_rows = conn.execute(
        f"""
        SELECT q.*, d.title AS doc_title, ch.heading AS chunk_heading
        FROM questions q
        JOIN documents d ON d.id = q.document_id
        JOIN document_chunks ch ON ch.id = q.chunk_id
        WHERE q.id IN ({q_ph})
        """,
        tuple(q_ids),
    ).fetchall()
    q_map = {int(r["id"]): r for r in q_rows}

    ans_by_qid = {int(a["question_id"]): a for a in answers if "question_id" in a}
    total_earned = 0.0
    correct_count = 0
    detailed_results: list[dict[str, Any]] = []
    topic_stats: dict[str, dict[str, Any]] = {}

    for qid in q_ids:
        q_row = q_map.get(qid)
        if not q_row:
            continue
        submitted = ans_by_qid.get(qid, {})
        u_choice = str(submitted.get("user_choice", ""))
        u_reason = str(submitted.get("user_reasoning", ""))

        eval_res = evaluate_single_answer(q_row, u_choice, u_reason)
        is_ok = int(eval_res["is_correct"])
        earned = float(eval_res["score_earned"])
        total_earned += earned
        if is_ok:
            correct_count += 1

        conn.execute(
            """
            INSERT INTO exam_answers (
                session_id, question_id, user_choice, user_reasoning,
                score_earned, is_correct, matched_terms_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(session_id, question_id) DO UPDATE SET
                user_choice = excluded.user_choice,
                user_reasoning = excluded.user_reasoning,
                score_earned = excluded.score_earned,
                is_correct = excluded.is_correct,
                matched_terms_json = excluded.matched_terms_json
            """,
            (
                session_id,
                qid,
                u_choice,
                u_reason,
                earned,
                is_ok,
                json.dumps(eval_res["matched_terms"], ensure_ascii=False),
            ),
        )

        # Cập nhật thống kê câu đúng/sai riêng cho từng sinh viên
        if is_ok:
            # Nếu làm lại đúng câu từng sai ở chế độ RETRY_WRONG thì giảm mức ưu tiên sai
            wrong_delta = -1 if session["mode"] == "RETRY_WRONG" else 0
            conn.execute(
                """
                INSERT INTO user_question_stats (user_id, question_id, attempts_count, correct_count, wrong_count)
                VALUES (?, ?, 1, 1, 0)
                ON CONFLICT(user_id, question_id) DO UPDATE SET
                    attempts_count = attempts_count + 1,
                    correct_count = correct_count + 1,
                    wrong_count = MAX(0, wrong_count + ?),
                    last_answered_at = datetime('now', 'localtime')
                """,
                (user_id, qid, wrong_delta),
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
                (user_id, qid),
            )

        topic_key = q_row["chunk_heading"] or q_row["doc_title"]
        bucket = topic_stats.setdefault(
            topic_key,
            {"topic": topic_key, "doc_title": q_row["doc_title"], "total": 0, "correct": 0},
        )
        bucket["total"] += 1
        bucket["correct"] += is_ok

        detailed_results.append(
            {
                "question_id": qid,
                "question_type": q_row["question_type"],
                "prompt": q_row["prompt"],
                "options": json.loads(q_row["options_json"] or "[]"),
                "user_choice": u_choice,
                "user_reasoning": u_reason,
                "correct_answer": q_row["correct_answer"],
                "is_correct": bool(is_ok),
                "score_earned": earned,
                "feedback": eval_res["feedback"],
                "matched_terms": eval_res["matched_terms"],
                "key_terms": json.loads(q_row["key_terms_json"] or "[]"),
                "explanation": q_row["explanation"],
                "citation_label": q_row["citation_label"],
                "verbatim_quote": q_row["verbatim_quote"],
                "document_id": q_row["document_id"],
                "chunk_id": q_row["chunk_id"],
                "doc_title": q_row["doc_title"],
            }
        )

    total_q = max(len(q_ids), 1)
    score_10 = round((total_earned / total_q) * 10.0, 2)
    breakdown = []
    for b in topic_stats.values():
        acc = round((b["correct"] / max(b["total"], 1)) * 100)
        breakdown.append({**b, "accuracy_percent": acc, "needs_review": acc < 70})
    breakdown.sort(key=lambda x: x["accuracy_percent"])

    spent = max(5, int(time_spent_seconds))
    conn.execute(
        """
        UPDATE exam_sessions
        SET correct_count = ?,
            time_spent_seconds = ?,
            score_scale_10 = ?,
            topic_breakdown_json = ?,
            status = 'COMPLETED',
            completed_at = datetime('now', 'localtime')
        WHERE id = ?
        """,
        (correct_count, spent, score_10, json.dumps(breakdown, ensure_ascii=False), session_id),
    )

    today_str = date.today().isoformat()
    minutes_inc = max(1, round(spent / 60))
    conn.execute(
        """
        INSERT INTO study_activity_logs (
            user_id, activity_date, minutes_studied, questions_practiced, exams_completed
        )
        VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(user_id, activity_date) DO UPDATE SET
            minutes_studied = minutes_studied + excluded.minutes_studied,
            questions_practiced = questions_practiced + excluded.questions_practiced,
            exams_completed = exams_completed + 1
        """,
        (user_id, today_str, minutes_inc, len(q_ids)),
    )

    log_team_activity(
        conn,
        user_id,
        "COMPLETE_EXAM",
        session["title"],
        detail=f"Đạt {score_10}/10 điểm ({correct_count}/{len(q_ids)} câu chuẩn)",
        entity_type="EXAM",
        entity_id=session_id,
    )

    return {
        "session_id": session_id,
        "title": session["title"],
        "mode": session["mode"],
        "score_scale_10": score_10,
        "correct_count": correct_count,
        "total_questions": len(q_ids),
        "time_spent_seconds": spent,
        "topic_breakdown": breakdown,
        "results": detailed_results,
    }


def compute_user_streak(conn: sqlite3.Connection, user_id: int) -> int:
    """Tính chuỗi ngày học liên tiếp (Streak) của từng sinh viên."""
    rows = conn.execute(
        """
        SELECT activity_date
        FROM study_activity_logs
        WHERE user_id = ? AND (questions_practiced > 0 OR docs_added > 0 OR minutes_studied > 0)
        ORDER BY activity_date DESC
        """,
        (user_id,),
    ).fetchall()
    if not rows:
        return 0

    active_dates = {date.fromisoformat(r["activity_date"]) for r in rows}
    today = date.today()
    cursor = today if today in active_dates else (today - timedelta(days=1))
    if cursor not in active_dates:
        return 0

    streak = 0
    while cursor in active_dates:
        streak += 1
        cursor -= timedelta(days=1)
    return streak
