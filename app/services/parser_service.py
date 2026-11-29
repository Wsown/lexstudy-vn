"""Dịch vụ đọc tệp (PDF/DOCX/TXT/MD), tách đoạn theo cấu trúc Pháp lý & đồng bộ kho tài liệu nhóm."""
from __future__ import annotations

import hashlib
import re
import shutil
import sqlite3
from datetime import date
from pathlib import Path
from typing import Any

from app.config import (
    ALLOWED_UPLOAD_EXTENSIONS,
    INBOX_DIR,
    MAX_UPLOAD_BYTES,
    UPLOADS_DIR,
)
from app.database import log_team_activity, rebuild_search_index

# Biểu thức nhận diện cấu trúc phân cấp văn bản quy phạm pháp luật Việt Nam
RE_PART_OR_CHAPTER = re.compile(
    r"^(?:PHẦN\s+(?:THỨ\s+)?[^\n]{1,80}|CHƯƠNG\s+[IVXLCDM0-9]+\b[^\n]{0,120}|MỤC\s+[0-9IVXLCDM]+\b[^\n]{0,120})$",
    re.IGNORECASE,
)
RE_ARTICLE = re.compile(
    r"^Điều\s+(\d+[a-zA-Z]?)\s*[\.\:\-–]?\s*(.*)$",
    re.IGNORECASE,
)
RE_STUDY_QUESTION = re.compile(
    r"^Câu\s+(\d+[a-zA-Z]?(?:\s*[-,&]\s*\d+)?)\s*[\.\:\-–]\s*(.*)$",
    re.IGNORECASE,
)
RE_ACADEMIC_HEADING = re.compile(
    r"^(?:(?:[IVX]+|\d+)[\.\)]\s+[^\n]{3,140}|Ý\s*\d+\s*[\:\.\-]\s*[^\n]{3,140}|PHỦ ĐỊNH LẦN THỨ[^\n]{0,100}|NỘI DUNG ÁN LỆ[^\n]{0,80}|KHÁI QUÁT[^\n]{0,80})$",
    re.IGNORECASE,
)


def compute_sha256(data: bytes | str) -> str:
    """Tính mã băm SHA-256 phục vụ chống nạp trùng tài liệu khi nhiều bạn cùng tải lên."""
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


def extract_text_from_bytes(file_name: str, raw_bytes: bytes) -> str:
    """Trích xuất văn bản sạch từ tệp PDF, DOCX, TXT hoặc MD."""
    ext = Path(file_name).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise ValueError(
            f"Định dạng '{ext}' không được hỗ trợ. Chỉ chấp nhận: {', '.join(sorted(ALLOWED_UPLOAD_EXTENSIONS))}."
        )
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise ValueError("Dung lượng tệp vượt quá giới hạn 35 MB.")

    if ext == ".pdf":
        return _extract_pdf_bytes(raw_bytes)
    if ext == ".docx":
        return _extract_docx_bytes(raw_bytes)
    return _decode_text_bytes(raw_bytes)


def _decode_text_bytes(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1258", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _extract_pdf_bytes(raw_bytes: bytes) -> str:
    # Ưu tiên PyMuPDF (pymupdf) vì tốc độ nhanh và giữ dấu tiếng Việt chính xác
    try:
        import pymupdf

        pages: list[str] = []
        with pymupdf.open(stream=raw_bytes, filetype="pdf") as pdf_doc:
            for idx, page in enumerate(pdf_doc, start=1):
                page_txt = page.get_text("text").strip()
                if page_txt:
                    pages.append(page_txt)
        if pages:
            return "\n\n".join(pages)
    except Exception:
        pass

    # Fallback sang pypdf
    import io
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(raw_bytes))
    pages = []
    for page in reader.pages:
        txt = (page.extract_text() or "").strip()
        if txt:
            pages.append(txt)
    return "\n\n".join(pages)


def _extract_docx_bytes(raw_bytes: bytes) -> str:
    import io
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    document = docx.Document(io.BytesIO(raw_bytes))
    blocks: list[str] = []

    items = (
        document.iter_inner_content()
        if hasattr(document, "iter_inner_content")
        else [*document.paragraphs, *document.tables]
    )

    for item in items:
        if isinstance(item, Paragraph):
            cleaned = item.text.replace("\xa0", " ").strip()
            if cleaned:
                blocks.append(cleaned)
        elif isinstance(item, Table):
            for row in item.rows:
                cells = [c.text.replace("\xa0", " ").strip() for c in row.cells if c.text.strip()]
                if cells:
                    dedup_cells: list[str] = []
                    for c in cells:
                        if not dedup_cells or dedup_cells[-1] != c:
                            dedup_cells.append(c)
                    blocks.append(" | ".join(dedup_cells))

    return "\n".join(blocks)


def normalize_legal_text(raw_text: str) -> str:
    """Chuẩn hóa khoảng trắng mà vẫn bảo toàn cấu trúc xuống dòng của Điều/Khoản."""
    text = raw_text.replace("\r\n", "\n").replace("\r", "\n").replace("\xa0", " ")
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.split("\n")]
    cleaned_lines: list[str] = []
    blank_streak = 0
    for ln in lines:
        if not ln:
            blank_streak += 1
            if blank_streak <= 1:
                cleaned_lines.append("")
        else:
            blank_streak = 0
            cleaned_lines.append(ln)
    return "\n".join(cleaned_lines).strip()


def chunk_legal_text(
    raw_text: str,
    doc_title: str,
    doc_number: str = "",
    max_chars: int = 2400,
) -> list[dict[str, Any]]:
    """
    Tách văn bản thông minh theo cấu trúc Pháp lý Việt Nam:
    - Nếu văn bản có cấu trúc 'Điều 1, Điều 2...': tách nguyên vẹn theo từng Điều (và chia cụm Khoản nếu Điều quá dài).
    - Nếu là giáo trình / đề cương / án lệ: tách theo đề mục học thuật và đoạn logic kèm nhãn trích dẫn chuẩn.
    """
    text = normalize_legal_text(raw_text)
    if not text:
        return []

    short_ref = doc_number.strip() if doc_number.strip() else doc_title.strip()
    lines = [ln for ln in text.split("\n") if ln.strip()]

    article_matches = sum(1 for ln in lines if RE_ARTICLE.match(ln))
    question_matches = sum(1 for ln in lines if RE_STUDY_QUESTION.match(ln))
    if question_matches >= 2 and question_matches >= article_matches:
        return _chunk_by_study_questions(lines, short_ref, max_chars=max(max_chars, 6500))
    if article_matches >= 2:
        return _chunk_by_statute_articles(lines, short_ref, max_chars)
    return _chunk_by_academic_sections(lines, short_ref, max_chars)


def _chunk_by_study_questions(
    lines: list[str], short_ref: str, max_chars: int = 6500
) -> list[dict[str, Any]]:
    """Tách đề cương ôn tập theo từng 'Câu 1:', 'Câu 2:'... thành các mục độc lập rõ ràng."""
    chunks: list[dict[str, Any]] = []
    current_q_num = ""
    current_q_title = ""
    buffer: list[str] = []

    def flush_question() -> None:
        if not buffer:
            return
        # Bỏ qua dòng tiêu đề chung của tài liệu nằm trước Câu 1 (nếu rất ngắn)
        if not current_q_num and sum(len(x) for x in buffer) < 120:
            return
        body = "\n".join(buffer).strip()
        if not body:
            return
        q_label = f"Câu {current_q_num}" if current_q_num else "Mở đầu"
        heading = f"{q_label}: {current_q_title}" if current_q_title else q_label

        if len(body) <= max_chars:
            chunks.append(
                {
                    "heading": heading[:150],
                    "citation_label": f"{q_label}, {short_ref}",
                    "content": body,
                }
            )
        else:
            sub_parts = _split_oversized_block(body, max_chars)
            for idx, part in enumerate(sub_parts, start=1):
                chunks.append(
                    {
                        "heading": heading[:150],
                        "citation_label": f"{q_label} (Phần {idx}), {short_ref}",
                        "content": part,
                    }
                )

    for ln in lines:
        m_q = RE_STUDY_QUESTION.match(ln)
        if m_q:
            flush_question()
            buffer.clear()
            current_q_num = re.sub(r"\s+", "", m_q.group(1))
            current_q_title = m_q.group(2).strip(" .-–:")
            buffer.append(ln)
        else:
            buffer.append(ln)

    flush_question()

    for idx, ch in enumerate(chunks, start=1):
        ch["chunk_index"] = idx
        ch["char_count"] = len(ch["content"])
    return chunks


def _chunk_by_statute_articles(
    lines: list[str], short_ref: str, max_chars: int
) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    current_chapter = ""
    current_article_num = ""
    current_article_title = ""
    buffer: list[str] = []

    def flush_article() -> None:
        if not buffer:
            return
        body = "\n".join(buffer).strip()
        if not body:
            return
        art_label = f"Điều {current_article_num}" if current_article_num else "Quy định chung"
        heading = current_chapter
        if current_article_title:
            heading = (
                f"{current_chapter} • {current_article_title}"
                if current_chapter
                else current_article_title
            )

        if len(body) <= max_chars:
            chunks.append(
                {
                    "heading": heading,
                    "citation_label": f"{art_label}, {short_ref}",
                    "content": body,
                }
            )
        else:
            # Tách mềm theo các dòng Khoản mà vẫn giữ tiêu đề Điều
            sub_parts = _split_oversized_block(body, max_chars)
            for idx, part in enumerate(sub_parts, start=1):
                chunks.append(
                    {
                        "heading": heading,
                        "citation_label": f"{art_label} (Phần {idx}), {short_ref}",
                        "content": part,
                    }
                )

    for ln in lines:
        if RE_PART_OR_CHAPTER.match(ln):
            if not current_article_num and buffer:
                flush_article()
                buffer.clear()
            current_chapter = ln.strip()
            continue

        m_art = RE_ARTICLE.match(ln)
        if m_art:
            flush_article()
            buffer.clear()
            current_article_num = m_art.group(1).strip()
            current_article_title = m_art.group(2).strip(" .-–:")
            buffer.append(ln)
        else:
            buffer.append(ln)

    flush_article()

    for idx, ch in enumerate(chunks, start=1):
        ch["chunk_index"] = idx
        ch["char_count"] = len(ch["content"])
    return chunks


def _chunk_by_academic_sections(
    lines: list[str], short_ref: str, max_chars: int
) -> list[dict[str, Any]]:
    sections: list[tuple[str, list[str]]] = []
    current_heading = "Nội dung trọng tâm"
    current_lines: list[str] = []

    for ln in lines:
        is_heading = bool(RE_ACADEMIC_HEADING.match(ln)) or (
            10 <= len(ln) <= 95 and ln.isupper()
        )
        if is_heading and current_lines and sum(len(x) for x in current_lines) >= 260:
            sections.append((current_heading, current_lines))
            current_heading = ln.strip(" :-")
            current_lines = [ln]
        else:
            if is_heading and not current_lines:
                current_heading = ln.strip(" :-")
            current_lines.append(ln)

    if current_lines:
        sections.append((current_heading, current_lines))

    chunks: list[dict[str, Any]] = []
    seq = 1
    for heading, sec_lines in sections:
        joined = "\n".join(sec_lines).strip()
        for part in _split_oversized_block(joined, max_chars=min(max_chars, 1500)):
            chunks.append(
                {
                    "chunk_index": seq,
                    "heading": heading[:140],
                    "citation_label": f"Mục {seq} ({heading[:48]}), {short_ref}",
                    "content": part,
                    "char_count": len(part),
                }
            )
            seq += 1
    return chunks


def _split_oversized_block(text: str, max_chars: int) -> list[str]:
    if len(text) <= max_chars:
        return [text]
    paragraphs = [p.strip() for p in text.split("\n") if p.strip()]
    parts: list[str] = []
    cur: list[str] = []
    cur_len = 0
    for p in paragraphs:
        if cur and cur_len + len(p) + 1 > max_chars:
            parts.append("\n".join(cur))
            cur = [p]
            cur_len = len(p)
        else:
            cur.append(p)
            cur_len += len(p) + 1
    if cur:
        parts.append("\n".join(cur))
    return parts


def ingest_document(
    conn: sqlite3.Connection,
    *,
    course_id: int,
    title: str,
    raw_text: str,
    doc_type: str = "TEXTBOOK",
    doc_number: str = "",
    issuer_or_author: str = "",
    issued_date: str = "",
    effective_status: str = "ACTIVE",
    source_url: str = "",
    file_name: str = "",
    raw_file_bytes: bytes | None = None,
    summary: str = "",
    version_note: str = "Đóng góp mới",
    uploaded_by_user_id: int | None = None,
    rebuild_fts: bool = True,
) -> dict[str, Any]:
    """Lưu tài liệu mới vào kho chung của nhóm học tập, tách Điều/Khoản & lập chỉ mục FTS5."""
    cleaned_text = normalize_legal_text(raw_text)
    if len(cleaned_text) < 20:
        raise ValueError("Nội dung tài liệu quá ngắn hoặc không trích xuất được chữ (ví dụ PDF scan ảnh).")

    file_hash = compute_sha256(raw_file_bytes if raw_file_bytes is not None else cleaned_text)

    existing = conn.execute(
        "SELECT id, title FROM documents WHERE file_hash = ? LIMIT 1",
        (file_hash,),
    ).fetchone()
    if existing:
        return {
            "document_id": existing["id"],
            "title": existing["title"],
            "deduplicated": True,
            "chunk_count": conn.execute(
                "SELECT COUNT(*) FROM document_chunks WHERE document_id = ?",
                (existing["id"],),
            ).fetchone()[0],
        }

    saved_path = ""
    if file_name and raw_file_bytes is not None:
        safe_name = re.sub(r"[^\w\.\-\s]", "_", Path(file_name).name)
        dest = UPLOADS_DIR / f"{file_hash[:10]}_{safe_name}"
        dest.write_bytes(raw_file_bytes)
        saved_path = str(dest.relative_to(UPLOADS_DIR.parent))

    chunks = chunk_legal_text(cleaned_text, doc_title=title, doc_number=doc_number)
    if not summary.strip():
        first_preview = chunks[0]["content"].replace("\n", " ")[:220]
        summary = first_preview + ("..." if len(chunks[0]["content"]) > 220 else "")

    cur = conn.execute(
        """
        INSERT INTO documents (
            course_id, title, doc_type, doc_number, issuer_or_author,
            issued_date, effective_status, source_url, file_name, file_path,
            file_hash, summary, version_note, uploaded_by_user_id
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            course_id,
            title.strip(),
            doc_type,
            doc_number.strip(),
            issuer_or_author.strip() or "Nhóm Học Tập đóng góp",
            issued_date.strip(),
            effective_status,
            source_url.strip(),
            file_name,
            saved_path,
            file_hash,
            summary.strip(),
            version_note.strip() or "Đóng góp mới",
            uploaded_by_user_id,
        ),
    )
    doc_id = int(cur.lastrowid)

    for ch in chunks:
        conn.execute(
            """
            INSERT INTO document_chunks (
                document_id, chunk_index, heading, citation_label, content, char_count
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                doc_id,
                ch["chunk_index"],
                ch["heading"],
                ch["citation_label"],
                ch["content"],
                ch["char_count"],
            ),
        )

    if uploaded_by_user_id:
        today_str = date.today().isoformat()
        conn.execute(
            """
            INSERT INTO study_activity_logs (user_id, activity_date, docs_added, minutes_studied)
            VALUES (?, ?, 1, 5)
            ON CONFLICT(user_id, activity_date) DO UPDATE SET
                docs_added = docs_added + 1,
                minutes_studied = minutes_studied + 5
            """,
            (uploaded_by_user_id, today_str),
        )
        log_team_activity(
            conn,
            uploaded_by_user_id,
            "UPLOAD_DOC",
            title.strip(),
            detail=f"Đã thêm {len(chunks)} mục/điều khoản vào kho chung",
            entity_type="DOCUMENT",
            entity_id=doc_id,
        )

    if rebuild_fts:
        rebuild_search_index(conn)

    return {
        "document_id": doc_id,
        "title": title.strip(),
        "deduplicated": False,
        "chunk_count": len(chunks),
    }


def append_to_document(
    conn: sqlite3.Connection,
    *,
    document_id: int,
    additional_text: str,
    version_note: str = "Cập nhật bổ sung nội dung",
    effective_status: str | None = None,
    user_id: int | None = None,
) -> dict[str, Any]:
    """Cho phép thành viên cập nhật bổ sung thêm chương/điều khoản mới vào tài liệu sẵn có."""
    doc = conn.execute("SELECT * FROM documents WHERE id = ?", (document_id,)).fetchone()
    if not doc:
        raise ValueError("Không tìm thấy tài liệu cần cập nhật.")

    cleaned_extra = normalize_legal_text(additional_text)
    if len(cleaned_extra) < 15:
        raise ValueError("Phần nội dung bổ sung quá ngắn.")

    max_idx_row = conn.execute(
        "SELECT COALESCE(MAX(chunk_index), 0) AS max_idx FROM document_chunks WHERE document_id = ?",
        (document_id,),
    ).fetchone()
    start_idx = int(max_idx_row["max_idx"]) + 1

    new_chunks = chunk_legal_text(
        cleaned_extra, doc_title=doc["title"], doc_number=doc["doc_number"]
    )
    for offset, ch in enumerate(new_chunks):
        idx = start_idx + offset
        conn.execute(
            """
            INSERT INTO document_chunks (
                document_id, chunk_index, heading, citation_label, content, char_count
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                document_id,
                idx,
                ch["heading"],
                ch["citation_label"],
                ch["content"],
                ch["char_count"],
            ),
        )

    new_status = effective_status if effective_status in ("ACTIVE", "AMENDED", "EXPIRED") else doc["effective_status"]
    conn.execute(
        """
        UPDATE documents
        SET version_note = ?,
            effective_status = ?,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
        """,
        (version_note.strip() or "Đã bổ sung nội dung", new_status, document_id),
    )

    if user_id:
        log_team_activity(
            conn,
            user_id,
            "APPEND_DOC",
            doc["title"],
            detail=f"Bổ sung thêm {len(new_chunks)} đoạn/điều khoản ({version_note})",
            entity_type="DOCUMENT",
            entity_id=document_id,
        )

    rebuild_search_index(conn)
    return {
        "document_id": document_id,
        "added_chunks": len(new_chunks),
        "total_chunks": start_idx - 1 + len(new_chunks),
    }


def sync_inbox_directory(
    conn: sqlite3.Connection,
    *,
    default_course_id: int,
    user_id: int | None = None,
) -> dict[str, Any]:
    """Quét thư mục data/inbox/ để nạp hàng loạt các tệp tài liệu mới được chép vào server."""
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    course_map = {
        r["code"].upper(): int(r["id"])
        for r in conn.execute("SELECT id, code FROM courses").fetchall()
    }

    imported: list[dict[str, Any]] = []
    skipped: list[str] = []
    errors: list[str] = []

    candidate_files = sorted(
        p for p in INBOX_DIR.rglob("*") if p.is_file() and p.suffix.lower() in ALLOWED_UPLOAD_EXTENSIONS
    )

    for file_path in candidate_files:
        try:
            raw_bytes = file_path.read_bytes()
            text = extract_text_from_bytes(file_path.name, raw_bytes)
            # Nếu đặt trong thư mục con trùng mã môn (VD: data/inbox/LAW-CIV/blds.pdf) thì tự gán môn
            parent_code = file_path.parent.name.upper()
            target_course_id = course_map.get(parent_code, default_course_id)
            inferred_title = file_path.stem.replace("_", " ").replace("-", " ").strip().title()

            result = ingest_document(
                conn,
                course_id=target_course_id,
                title=inferred_title,
                raw_text=text,
                doc_type="TEXTBOOK",
                issuer_or_author="Đồng bộ từ thư mục chung (data/inbox)",
                file_name=file_path.name,
                raw_file_bytes=raw_bytes,
                version_note="Đồng bộ tự động từ data/inbox",
                uploaded_by_user_id=user_id,
                rebuild_fts=False,
            )
            # Dọn tệp đã xử lý khỏi inbox để lần quét sau gọn nhẹ
            processed_dir = INBOX_DIR / "_da_nap"
            processed_dir.mkdir(exist_ok=True)
            shutil.move(str(file_path), str(processed_dir / file_path.name))

            if result["deduplicated"]:
                skipped.append(file_path.name)
            else:
                imported.append(result)
        except Exception as exc:
            errors.append(f"{file_path.name}: {exc}")

    if imported:
        rebuild_search_index(conn)

    return {
        "imported_count": len(imported),
        "imported": imported,
        "skipped_duplicates": skipped,
        "errors": errors,
    }
