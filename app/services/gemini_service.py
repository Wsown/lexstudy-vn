"""Dịch vụ tích hợp Google Gemini AI (Interactions API) để phân tích tài liệu Luật & tạo câu hỏi trắc nghiệm dài."""
from __future__ import annotations

import json
import os
import re
import sqlite3
from typing import Any

import requests

from app.config import DEFAULT_GEMINI_MODEL, SUPPORTED_GEMINI_MODELS

VALID_MODEL_IDS = {m["id"] for m in SUPPORTED_GEMINI_MODELS}
INTERACTIONS_API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
INTERACTIONS_API_REVISION = "2026-05-20"


def normalize_gemini_model(model_id: str | None) -> str:
    """Đảm bảo luôn dùng các mô hình Gemini thế hệ mới (thay thế tự động các model cũ đã ngừng hỗ trợ)."""
    cleaned = (model_id or "").strip()
    if cleaned in VALID_MODEL_IDS:
        return cleaned
    return DEFAULT_GEMINI_MODEL


def mask_api_key(key: str) -> str:
    clean = (key or "").strip()
    if len(clean) <= 8:
        return "••••••••" if clean else ""
    return f"{clean[:4]}••••••••{clean[-4:]}"


def sanitize_gemini_error(err: Exception | str, active_key: str = "") -> str:
    """Làm sạch thông báo lỗi để tuyệt đối không làm lộ khóa API."""
    msg = str(err or "Lỗi kết nối tới Gemini API")
    if active_key and len(active_key) >= 6:
        msg = msg.replace(active_key, "[REDACTED_KEY]")
    msg = re.sub(r"AIza[0-9A-Za-z_\-]{25,}", "[REDACTED_KEY]", msg)
    msg = re.sub(r"AQ\.[0-9A-Za-z_\-]{20,}", "[REDACTED_KEY]", msg)
    msg = re.sub(r"Bearer\s+[A-Za-z0-9_\-\.]+", "Bearer [REDACTED]", msg, flags=re.IGNORECASE)
    msg = re.sub(r"\s+", " ", msg).strip()
    return msg[:360]


def resolve_gemini_config(conn: sqlite3.Connection) -> dict[str, Any]:
    """Lấy khóa Gemini API (ưu tiên biến môi trường GEMINI_API_KEY trên Server/Cloud, sau đó tới CSDL)."""
    env_key = os.getenv("GEMINI_API_KEY", "").strip()
    rows = {
        r["key"]: r["value"]
        for r in conn.execute(
            "SELECT key, value FROM settings WHERE key IN ('gemini_api_key', 'gemini_model')"
        ).fetchall()
    }
    db_key = (rows.get("gemini_api_key") or "").strip()
    active_key = env_key or db_key
    model_id = normalize_gemini_model(os.getenv("GEMINI_MODEL") or rows.get("gemini_model"))

    source = "ENV" if env_key else ("DB" if db_key else "NONE")
    return {
        "api_key": active_key,
        "has_key": bool(active_key),
        "masked_key": mask_api_key(active_key),
        "source": source,
        "model": model_id,
        "supported_models": SUPPORTED_GEMINI_MODELS,
    }


def call_gemini_structured(
    *,
    api_key: str,
    model: str,
    system_instruction: str,
    prompt: str,
    json_schema: dict[str, Any],
    timeout_seconds: int = 90,
) -> dict[str, Any]:
    """
    Gọi Gemini Interactions API chuẩn mới nhất với Structured Output JSON Schema:
    - Ưu tiên dùng SDK chính thức `google-genai` (>= 2.30.1) nếu đã cài đặt trên môi trường.
    - Tự động chuyển sang HTTP POST `/v1beta/interactions` (Api-Revision: 2026-05-20) nếu chạy máy cục bộ chưa cài gói SDK.
    """
    if not api_key:
        raise ValueError(
            "Chưa cấu hình khóa Gemini API. Hãy nhấn nút '🤖 Cấu hình Gemini AI' trên thanh công cụ hoặc đặt biến môi trường GEMINI_API_KEY."
        )

    safe_model = normalize_gemini_model(model)
    response_format = {
        "type": "text",
        "mime_type": "application/json",
        "schema": json_schema,
    }

    # 1. Thử dùng SDK google-genai chính thức nếu có sẵn
    try:
        from google import genai  # type: ignore

        if hasattr(genai, "Client"):
            client = genai.Client(api_key=api_key)
            if hasattr(client, "interactions"):
                interaction = client.interactions.create(
                    model=safe_model,
                    input=prompt,
                    system_instruction=system_instruction,
                    response_format=response_format,
                    store=False,
                )
                raw_txt = (interaction.output_text or "").strip()
                if not raw_txt:
                    raise ValueError("Gemini không trả về nội dung văn bản.")
                return json.loads(raw_txt)
    except ImportError:
        pass
    except Exception as exc:
        raise RuntimeError(sanitize_gemini_error(exc, api_key)) from exc

    # 2. Gọi trực tiếp REST Interactions API (/v1beta/interactions) qua HTTPS
    try:
        resp = requests.post(
            INTERACTIONS_API_URL,
            headers={
                "x-goog-api-key": api_key,
                "Api-Revision": INTERACTIONS_API_REVISION,
                "Content-Type": "application/json",
            },
            json={
                "model": safe_model,
                "input": prompt,
                "system_instruction": system_instruction,
                "response_format": response_format,
                "store": False,
            },
            timeout=timeout_seconds,
        )
        if resp.status_code >= 400:
            err_body = resp.text[:300]
            raise RuntimeError(
                f"Gemini API trả về HTTP {resp.status_code}: {sanitize_gemini_error(err_body, api_key)}"
            )

        payload = resp.json()
        text_parts: list[str] = []
        for step in payload.get("steps", []):
            if step.get("type") == "model_output":
                for content_item in step.get("content", []):
                    if content_item.get("type") == "text" and content_item.get("text"):
                        text_parts.append(content_item["text"])

        combined_text = "".join(text_parts).strip()
        if not combined_text and isinstance(payload.get("output_text"), str):
            combined_text = payload["output_text"].strip()
        if not combined_text:
            raise RuntimeError("Phản hồi từ Gemini API không chứa dữ liệu JSON hợp lệ.")
        return json.loads(combined_text)
    except Exception as exc:
        raise RuntimeError(sanitize_gemini_error(exc, api_key)) from exc


DOCUMENT_ANALYSIS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "executive_summary": {
            "type": "string",
            "description": "Tóm tắt học thuật chuyên sâu (4-6 câu) về nội dung, phạm vi điều chỉnh và ý nghĩa pháp lý của tài liệu.",
        },
        "core_provisions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "citation": {"type": "string"},
                    "analysis": {"type": "string"},
                },
                "required": ["title", "citation", "analysis"],
            },
        },
        "common_exam_traps": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Danh sách các ngoại lệ, điều kiện áp dụng dễ nhầm hoặc bẫy đề thi thường gặp từ văn bản này.",
        },
        "exam_focus_recommendations": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Gợi ý trọng tâm ôn luyện và dạng câu hỏi sinh viên cần chú ý.",
        },
    },
    "required": [
        "executive_summary",
        "core_provisions",
        "common_exam_traps",
        "exam_focus_recommendations",
    ],
}


QUESTION_BATCH_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "chunk_id": {
                        "type": "integer",
                        "description": "ID số nguyên chính xác của đoạn nguồn [CHUNK_ID=...] được dùng làm căn cứ.",
                    },
                    "question_type": {
                        "type": "string",
                        "enum": ["MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY"],
                    },
                    "prompt": {
                        "type": "string",
                        "description": "Nội dung câu hỏi. Với MCQ dài: dựng tình huống pháp lý chi tiết 4-8 câu kèm đầy đủ dữ kiện.",
                    },
                    "options": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Với MCQ: đúng 4 phương án dài ['A. ...', 'B. ...', 'C. ...', 'D. ...'] có lập luận pháp lý rõ ràng. Với TRUE_FALSE: ['Đúng', 'Sai']. Các loại khác để mảng rỗng [].",
                    },
                    "correct_answer": {
                        "type": "string",
                        "description": "Với MCQ: chỉ ghi 'A', 'B', 'C' hoặc 'D'. Với TRUE_FALSE: 'Đúng' hoặc 'Sai'. Với FLASHCARD/CASE_STUDY: đáp án chi tiết.",
                    },
                    "explanation": {
                        "type": "string",
                        "description": "Giải thích chi tiết căn cứ pháp lý vì sao đáp án đúng là đúng và vì sao các phương án nhiễu khác là sai.",
                    },
                    "key_terms": {
                        "type": "array",
                        "items": {"type": "string"},
                    },
                    "verbatim_quote": {
                        "type": "string",
                        "description": "Câu hoặc đoạn trích NGUYÊN VĂN 100% từ nội dung của CHUNK_ID tương ứng.",
                    },
                },
                "required": [
                    "chunk_id",
                    "question_type",
                    "prompt",
                    "options",
                    "correct_answer",
                    "explanation",
                    "key_terms",
                    "verbatim_quote",
                ],
            },
        }
    },
    "required": ["questions"],
}


def analyze_document_with_gemini(
    conn: sqlite3.Connection,
    *,
    document_id: int,
) -> dict[str, Any]:
    """Phân tích học thuật toàn diện một tài liệu pháp lý do thành viên tải lên bằng Gemini AI."""
    cfg = resolve_gemini_config(conn)
    doc = conn.execute("SELECT * FROM documents WHERE id = ?", (document_id,)).fetchone()
    if not doc:
        raise ValueError("Không tìm thấy tài liệu cần phân tích.")

    chunks = conn.execute(
        "SELECT id, citation_label, heading, content FROM document_chunks WHERE document_id = ? ORDER BY chunk_index ASC LIMIT 40",
        (document_id,),
    ).fetchall()
    if not chunks:
        raise ValueError("Tài liệu chưa có nội dung đoạn văn bản nào.")

    corpus_blocks = "\n\n".join(
        f"[{c['citation_label']}] {c['heading']}\n{c['content']}" for c in chunks
    )

    sys_inst = (
        "Bạn là Giáo sư Luật học và Chuyên gia khảo thí ngành Luật tại Việt Nam. "
        "Nhiệm vụ của bạn là phân tích CHỈ DỰA TRÊN văn bản nguồn người dùng cung cấp bên dưới. "
        "Tuyệt đối không bịa đặt thêm điều khoản nằm ngoài tài liệu. Trình bày khúc chiết, chuẩn thuật ngữ pháp lý tiếng Việt."
    )
    user_prompt = (
        f"Tên tài liệu: {doc['title']}\n"
        f"Số hiệu: {doc['doc_number'] or 'Không có'} | Cơ quan/Tác giả: {doc['issuer_or_author']}\n"
        f"Trạng thái hiệu lực: {doc['effective_status']}\n\n"
        f"=== NỘI DUNG TÀI LIỆU NGUỒN ===\n{corpus_blocks[:48000]}\n=== HẾT NỘI DUNG NGUỒN ===\n\n"
        "Hãy phân tích chuyên sâu tài liệu trên để giúp nhóm sinh viên Luật nắm chắc cốt lõi, điều kiện áp dụng, ngoại lệ và các bẫy đề thi."
    )

    analysis = call_gemini_structured(
        api_key=cfg["api_key"],
        model=cfg["model"],
        system_instruction=sys_inst,
        prompt=user_prompt,
        json_schema=DOCUMENT_ANALYSIS_SCHEMA,
    )
    analysis["analyzed_by_model"] = cfg["model"]

    conn.execute(
        "UPDATE documents SET ai_analysis_json = ?, updated_at = datetime('now', 'localtime') WHERE id = ?",
        (json.dumps(analysis, ensure_ascii=False), document_id),
    )
    return analysis


def generate_long_questions_with_gemini(
    *,
    api_key: str,
    model: str,
    chunks: list[dict[str, Any]],
    question_types: list[str],
    count: int,
    difficulty: str,
    question_style: str = "LONG_DETAILED",
) -> list[dict[str, Any]]:
    """
    Sử dụng Gemini AI để sinh bộ câu hỏi chất lượng cao (đặc biệt là câu hỏi TRẮC NGHIỆM DÀI dạng tình huống
    phân tích nhiều dữ kiện pháp lý) bám sát 100% các đoạn nguồn được chọn.
    """
    selected_chunks = chunks[:28]
    formatted_sources = "\n\n".join(
        f"[CHUNK_ID={c['id']} | NGUỒN: {c['citation_label']} — {c['doc_title']}]\n{c['content']}"
        for c in selected_chunks
    )

    style_instruction = (
        "ĐẶC BIỆT ƯU TIÊN DẠNG CÂU HỎI DÀI & CHUYÊN SÂU (LONG ANALYTICAL / SCENARIO QUESTIONS):\n"
        "- Với câu hỏi MCQ (Trắc nghiệm): Phần dẫn đề (prompt) PHẢI DÀI từ 4 đến 8 câu (khoảng 90–220 từ), "
        "xây dựng một tình huống pháp lý giả định chi tiết (có chủ thể cụ thể như anh A, chị B, Công ty X, mốc thời gian, "
        "hành vi giao kết/thực hiện, tình tiết ngoại lệ...) hoặc một vấn đề phân tích lý luận nhiều chiều dựa sát vào quy định trong CHUNK_ID. "
        "Bốn phương án lựa chọn ('A. ...', 'B. ...', 'C. ...', 'D. ...') cũng PHẢI DÀI và đầy đủ lập luận (mỗi phương án 20–55 từ, nêu rõ cả kết luận pháp lý lẫn lý do/căn cứ để tạo độ nhiễu học thuật cao sát đề thi đại học Luật).\n"
        "- Với TRUE_FALSE: Tạo nhận định dài, lồng ghép khéo léo điều kiện/ngoại lệ để kiểm tra tư duy đọc hiểu sâu.\n"
        "- Với CASE_STUDY: Dựng tình huống tranh chấp thực tế nhiều tình tiết và giải chi tiết đủ 4 bước IRAC."
        if question_style == "LONG_DETAILED"
        else "Tạo câu hỏi rõ ràng, súc tích, bám sát quy phạm và thuật ngữ pháp lý trong văn bản nguồn."
    )

    sys_inst = (
        "Bạn là Giảng viên cao cấp biên soạn ngân hàng đề thi cho sinh viên Đại học Luật tại Việt Nam.\n"
        "NGUYÊN TẮC BẮT BUỘC (STRICT SOURCE GROUNDING):\n"
        "1. Mọi câu hỏi, đáp án và lời giải thích PHẢI dựa 100% vào các đoạn [CHUNK_ID=...] được cung cấp. TUYỆT ĐỐI KHÔNG tự bịa đặt điều luật, con số hay án lệ không có trong đoạn nguồn.\n"
        "2. Trường `chunk_id` phải khớp chính xác số nguyên trong [CHUNK_ID=...].\n"
        "3. Trường `verbatim_quote` BẮT BUỘC trích nguyên văn một câu hoặc mệnh đề có thật nằm bên trong đoạn nguồn đó (không viết lại khác chữ).\n"
        "4. Với MCQ: `options` phải gồm đúng 4 chuỗi bắt đầu bằng 'A. ', 'B. ', 'C. ', 'D. ' và `correct_answer` chỉ ghi duy nhất 1 chữ cái ('A', 'B', 'C' hoặc 'D').\n"
        f"{style_instruction}"
    )

    user_prompt = (
        f"Hãy biên soạn đúng {count} câu hỏi ôn thi ở mức độ khó '{difficulty}', "
        f"phân bổ trong các định dạng sau: {', '.join(question_types)}.\n\n"
        f"=== DỮ LIỆU TÀI LIỆU NGUỒN ===\n{formatted_sources[:52000]}\n=== HẾT TÀI LIỆU NGUỒN ==="
    )

    result = call_gemini_structured(
        api_key=api_key,
        model=model,
        system_instruction=sys_inst,
        prompt=user_prompt,
        json_schema=QUESTION_BATCH_SCHEMA,
    )
    return result.get("questions") or []
