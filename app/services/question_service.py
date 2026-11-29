"""Dịch vụ sinh câu hỏi BÁM SÁT TÀI LIỆU GỐC (Tích hợp Gemini AI tạo Trắc nghiệm dài + Local Fallback)."""
from __future__ import annotations

import json
import random
import re
import sqlite3
from typing import Any

from app.database import log_team_activity, rebuild_search_index
from app.services.gemini_service import (
    generate_long_questions_with_gemini,
    resolve_gemini_config,
)

STOPWORDS_VI = {
    "trong", "ngoài", "những", "trường", "không", "được", "phải", "theo",
    "của", "và", "hoặc", "nhưng", "rằng", "này", "đó", "các", "một", "nhiều",
    "việc", "người", "khi", "nếu", "thì", "với", "cho", "tại", "bởi", "như",
}

FALSE_MUTATION_PAIRS: list[tuple[str, str, str]] = [
    (
        "chỉ có thể bị hạn chế theo quy định của luật",
        "có thể bị hạn chế bằng mọi văn bản dưới luật như nghị định hoặc thông tư",
        "Theo nguyên tắc hiến định, việc hạn chế quyền chỉ được quy định bằng đạo luật của Quốc hội, không phải văn bản dưới luật.",
    ),
    (
        "phải được công khai",
        "cũng được thực hiện kín hoàn toàn không công bố",
        "Dù xét xử kín trong trường hợp luật định thì phần tuyên án vẫn bắt buộc phải công khai.",
    ),
    (
        "chỉ áp dụng quy định về thời hiệu theo yêu cầu",
        "luôn chủ động áp dụng thời hiệu ngay cả khi các bên không có yêu cầu",
        "Tòa án không tự ý áp dụng thời hiệu nếu các bên không đưa ra yêu cầu trước khi Tòa sơ thẩm ra bản án, quyết định.",
    ),
    (
        "không phải là tội phạm",
        "vẫn bị coi là tội phạm ít nghiêm trọng và phải chịu hình phạt cảnh cáo",
        "Văn bản nguồn khẳng định rõ trường hợp này không phải là tội phạm.",
    ),
    (
        "không xóa bỏ hoàn toàn",
        "phủ nhận sạch trơn và xóa bỏ hoàn toàn mọi yếu tố của",
        "Nội dung nguồn nhấn mạnh tính kế thừa chọn lọc chứ không xóa bỏ sạch trơn.",
    ),
    (
        "trong trường hợp luật có quy định",
        "trong mọi trường hợp không phụ thuộc vào quy định của luật",
        "Điều kiện này chỉ bắt buộc trong trường hợp luật có quy định cụ thể.",
    ),
    (
        "hoàn toàn tự nguyện",
        "bắt buộc theo sự áp đặt đơn phương của một bên",
        "Sự tự nguyện của chủ thể là điều kiện cốt lõi được ghi nhận trong tài liệu nguồn.",
    ),
    (
        "vẫn có hiệu lực",
        "cũng đương nhiên bị vô hiệu trong mọi trường hợp",
        "Theo tài liệu nguồn, phần nội dung này vẫn có hiệu lực trừ khi vi phạm điều kiện vô hiệu khác.",
    ),
    (
        "từ đủ 16 tuổi trở lên",
        "từ đủ 12 tuổi trở lên",
        "Độ tuổi chuẩn xác được quy định trong tài liệu gốc là từ đủ 16 tuổi trở lên.",
    ),
]


def _normalize_for_match(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip().lower()


def verify_question_grounding(
    candidate: dict[str, Any], chunk_map: dict[int, dict[str, Any]]
) -> bool:
    """
    Hậu kiểm nghiêm ngặt (Post-Generation Verifier):
    1. chunk_id phải nằm trong tập đoạn tài liệu nguồn đã chọn.
    2. verbatim_quote phải khớp với nội dung trong chunk_id (hoặc tự động sửa trích dẫn chuẩn nếu Gemini lược bớt dấu câu).
    """
    cid = candidate.get("chunk_id")
    if cid not in chunk_map:
        return False
    quote = (candidate.get("verbatim_quote") or "").strip()
    if len(quote) < 12:
        return False
    norm_quote = _normalize_for_match(quote)
    norm_chunk = _normalize_for_match(chunk_map[cid]["content"])
    if norm_quote in norm_chunk:
        return True

    # Nếu Gemini trích dẫn có chênh lệch nhẹ dấu câu, kiểm tra khớp 70% cụm từ hoặc gán câu gốc sát nhất
    words = [w for w in norm_quote.split() if len(w) > 2]
    if len(words) >= 5:
        hit_count = sum(1 for w in words if w in norm_chunk)
        if hit_count / len(words) >= 0.75:
            sents = _extract_candidate_sentences(chunk_map[cid]["content"])
            if sents:
                # Gắn lại câu nguyên văn chính xác 100% từ tài liệu gốc
                best_sent = max(
                    sents,
                    key=lambda s: sum(1 for w in words if w in _normalize_for_match(s)),
                )
                candidate["verbatim_quote"] = best_sent
                return True
    return False


def extract_key_terms(sentence: str, max_terms: int = 5) -> list[str]:
    terms: list[str] = []
    for m in re.finditer(r"(?:Điều\s+\d+[a-zA-Z]?|khoản\s+\d+|Án lệ số\s+[\w\/\-]+)", sentence, re.IGNORECASE):
        val = m.group(0).strip()
        if val not in terms:
            terms.append(val)

    phrases = re.split(r"[,;:\(\)\.\n]", sentence)
    for ph in phrases:
        words = [w for w in ph.strip().split() if len(w) >= 2]
        if 2 <= len(words) <= 5:
            candidate = " ".join(words).strip(" -–\"'")
            if candidate.lower() not in STOPWORDS_VI and len(candidate) >= 7:
                if all(candidate.lower() != t.lower() for t in terms):
                    terms.append(candidate)
        if len(terms) >= max_terms:
            break

    if not terms:
        words = [w.strip(".,;:()\"'") for w in sentence.split() if len(w) > 4]
        terms = words[:3]
    return terms[:max_terms]


def _extract_candidate_sentences(chunk_content: str) -> list[str]:
    lines = [ln.strip() for ln in chunk_content.split("\n") if ln.strip()]
    sentences: list[str] = []
    for ln in lines:
        if re.match(r"^(?:CHƯƠNG|PHẦN|MỤC)\b", ln, re.IGNORECASE):
            continue
        if re.match(r"^Điều\s+\d+[a-zA-Z]?\.\s*[^\.]{3,70}$", ln, re.IGNORECASE) and len(lines) > 1:
            continue
        parts = re.split(r"(?<=[^\d\s])\.\s+", ln)
        for p in parts:
            s = p.strip()
            if not s.endswith(".") and ln.endswith("."):
                s += "."
            if 35 <= len(s) <= 520:
                sentences.append(s)
    if not sentences and len(chunk_content.strip()) >= 20:
        sentences.append(chunk_content.strip()[:450])
    return sentences


def _clean_leading_numbering(text: str) -> str:
    return re.sub(r"^(?:[0-9]+|[a-zđ]|[IVX]+)[\.\)\-]\s*", "", text.strip(), flags=re.IGNORECASE)


def _build_local_mcq(
    chunk: dict[str, Any],
    doc_title: str,
    peer_sentences: list[str],
    difficulty: str,
    question_style: str,
    rng: random.Random,
) -> dict[str, Any] | None:
    sentences = _extract_candidate_sentences(chunk["content"])
    if not sentences:
        return None
    target_quote = rng.choice(sentences)
    clean_correct = _clean_leading_numbering(target_quote)

    distractors: list[str] = []
    for mutated_src, mutated_dst, _ in FALSE_MUTATION_PAIRS:
        if mutated_src in clean_correct.lower():
            pattern = re.compile(re.escape(mutated_src), re.IGNORECASE)
            distractors.append(pattern.sub(mutated_dst, clean_correct, count=1))

    other_pool = [
        _clean_leading_numbering(s)
        for s in peer_sentences
        if _normalize_for_match(s) != _normalize_for_match(target_quote)
    ]
    rng.shuffle(other_pool)
    for other in other_pool:
        if len(distractors) >= 3:
            break
        if other not in distractors and other != clean_correct:
            distractors.append(other[:260])

    fallback_distractors = [
        "Quy định này cho phép các bên hoặc cơ quan tiến hành tố tụng tự thỏa thuận loại trừ hoàn toàn hiệu lực bắt buộc của luật trong mọi trường hợp.",
        "Nội dung này chỉ mang tính khuyến nghị tham khảo, không làm phát sinh quyền hay nghĩa vụ pháp lý ràng buộc đối với các chủ thể liên quan.",
        "Trường hợp này đương nhiên bị coi là vi phạm điều cấm của luật và không có bất kỳ ngoại lệ nào được xem xét.",
    ]
    for fb in fallback_distractors:
        if len(distractors) >= 3:
            break
        distractors.append(fb)

    if question_style == "LONG_DETAILED":
        correct_opt_text = f"Áp dụng đúng căn cứ tại {chunk['citation_label']}: {clean_correct}"
        distractor_texts = [
            f"Áp dụng theo hướng: {d}" for d in distractors[:3]
        ]
        heading_ctx = chunk.get("heading") or doc_title
        prompt = (
            f"[Tình huống & Phân tích chuyên sâu — {chunk['citation_label']}]\n"
            f"Trong quá trình nghiên cứu hồ sơ vụ việc liên quan đến chủ đề '{heading_ctx}' thuộc phạm vi điều chỉnh của '{doc_title}', "
            f"nhóm sinh viên Luật phát sinh tranh luận về điều kiện áp dụng, giới hạn pháp lý và hậu quả phát sinh từ quy định tại {chunk['citation_label']}. "
            f"Dựa chặt chẽ trên nguyên văn tài liệu nguồn đã nạp, phương án lập luận nào dưới đây thể hiện CHÍNH XÁC NHẤT quy tắc pháp lý cần áp dụng?"
        )
    else:
        correct_opt_text = clean_correct[:220]
        distractor_texts = [d[:220] for d in distractors[:3]]
        prompt = f"Căn cứ theo {chunk['citation_label']} ({doc_title}), nhận định nào sau đây phản ánh chính xác nội dung tài liệu nguồn?"

    raw_choices = [correct_opt_text] + distractor_texts
    rng.shuffle(raw_choices)

    letters = ["A", "B", "C", "D"]
    correct_letter = "A"
    formatted_options: list[str] = []
    for idx, choice_txt in enumerate(raw_choices):
        letter = letters[idx]
        if choice_txt == correct_opt_text:
            correct_letter = letter
        formatted_options.append(f"{letter}. {choice_txt}")

    return {
        "document_id": chunk["document_id"],
        "chunk_id": chunk["id"],
        "question_type": "MCQ",
        "difficulty": difficulty,
        "prompt": prompt,
        "options": formatted_options,
        "correct_answer": correct_letter,
        "explanation": (
            f"Phương án {correct_letter} là đáp án chính xác vì bám sát nguyên văn quy định tại {chunk['citation_label']} ({doc_title}). "
            f"Các phương án còn lại làm sai lệch phạm vi chủ thể, điều kiện áp dụng hoặc đánh tráo sang quy phạm của điều khoản khác."
        ),
        "key_terms": extract_key_terms(target_quote),
        "verbatim_quote": target_quote,
        "citation_label": chunk["citation_label"],
    }


def _build_local_true_false(
    chunk: dict[str, Any],
    doc_title: str,
    difficulty: str,
    rng: random.Random,
) -> dict[str, Any] | None:
    sentences = _extract_candidate_sentences(chunk["content"])
    if not sentences:
        return None
    target_quote = rng.choice(sentences)
    clean_stmt = _clean_leading_numbering(target_quote)

    make_false = rng.random() < 0.55
    statement = clean_stmt
    is_true = True
    reason_detail = f"Nhận định ĐÚNG. Mệnh đề hoàn toàn phù hợp với quy định tại {chunk['citation_label']} ({doc_title})."

    if make_false:
        mutated_done = False
        for src_phrase, false_phrase, trap_note in FALSE_MUTATION_PAIRS:
            if src_phrase in clean_stmt.lower():
                pattern = re.compile(re.escape(src_phrase), re.IGNORECASE)
                statement = pattern.sub(false_phrase, clean_stmt, count=1)
                is_true = False
                reason_detail = f"Nhận định SAI. {trap_note} Căn cứ chuẩn tại {chunk['citation_label']}."
                mutated_done = True
                break

        if not mutated_done:
            num_match = re.search(r"\b(\d{1,2})\s+(năm|tuổi|tháng|ngày|loại|bản)\b", clean_stmt)
            if num_match:
                orig_num = int(num_match.group(1))
                unit = num_match.group(2)
                fake_num = orig_num + 2 if orig_num < 20 else orig_num - 3
                statement = (
                    clean_stmt[: num_match.start()]
                    + f"{fake_num} {unit}"
                    + clean_stmt[num_match.end() :]
                )
                is_true = False
                reason_detail = f"Nhận định SAI. Theo {chunk['citation_label']}, con số chính xác là '{orig_num} {unit}' chứ không phải '{fake_num} {unit}'."
            elif " là " in clean_stmt and " không phải là " not in clean_stmt.lower():
                statement = clean_stmt.replace(" là ", " hoàn toàn không phải là ", 1)
                is_true = False
                reason_detail = f"Nhận định SAI vì phủ nhận trực tiếp nội dung gốc tại {chunk['citation_label']}."

    return {
        "document_id": chunk["document_id"],
        "chunk_id": chunk["id"],
        "question_type": "TRUE_FALSE",
        "difficulty": difficulty,
        "prompt": f"Nhận định Đúng hay Sai và giải thích rõ căn cứ pháp lý:\n\"{statement}\"",
        "options": ["Đúng", "Sai"],
        "correct_answer": "Đúng" if is_true else "Sai",
        "explanation": reason_detail,
        "key_terms": extract_key_terms(target_quote),
        "verbatim_quote": target_quote,
        "citation_label": chunk["citation_label"],
    }


def _build_local_flashcard(
    chunk: dict[str, Any],
    doc_title: str,
    difficulty: str,
) -> dict[str, Any] | None:
    sentences = _extract_candidate_sentences(chunk["content"])
    if not sentences:
        return None
    target_quote = sentences[0]
    topic_label = chunk["heading"] or chunk["citation_label"]
    front = f"[{chunk['citation_label']}] Trình bày quy định / nội dung cốt lõi về: {topic_label}?"
    back = "\n".join(_clean_leading_numbering(s) for s in sentences[:2])

    return {
        "document_id": chunk["document_id"],
        "chunk_id": chunk["id"],
        "question_type": "FLASHCARD",
        "difficulty": difficulty,
        "prompt": front,
        "options": [],
        "correct_answer": back,
        "explanation": f"Nguồn chuẩn hóa: {chunk['citation_label']} — {doc_title}.",
        "key_terms": extract_key_terms(target_quote),
        "verbatim_quote": target_quote,
        "citation_label": chunk["citation_label"],
    }


def _build_local_case_study(
    chunk: dict[str, Any],
    doc_title: str,
    difficulty: str,
) -> dict[str, Any] | None:
    sentences = _extract_candidate_sentences(chunk["content"])
    if not sentences:
        return None
    target_quote = sentences[0]
    topic_title = chunk["heading"] or chunk["citation_label"]

    prompt = (
        f"Bài tập tình huống ({chunk['citation_label']}): Trong một vụ việc thực tế liên quan đến '{topic_title}', "
        f"một bên đương sự viện dẫn cách hiểu trái ngược với quy định tại {chunk['citation_label']} ({doc_title}) để bảo vệ quyền lợi của mình. "
        f"Hãy vận dụng mô hình 4 bước IRAC (Vấn đề pháp lý → Căn cứ điều luật → Phân tích lập luận → Kết luận) để giải quyết tình huống."
    )
    irac_answer = (
        f"1. Vấn đề pháp lý (Issue): Xác định điều kiện và phạm vi áp dụng của quy định về '{topic_title}'.\n"
        f"2. Căn cứ pháp lý (Rule): {chunk['citation_label']} ({doc_title}).\n"
        f"3. Phân tích & Lập luận (Application): Căn cứ nguyên văn: \"{target_quote}\" — đối chiếu hành vi và điều kiện của chủ thể với quy phạm gốc.\n"
        f"4. Kết luận (Conclusion): Áp dụng chuẩn xác {chunk['citation_label']} để giải quyết quyền và nghĩa vụ của các bên."
    )

    return {
        "document_id": chunk["document_id"],
        "chunk_id": chunk["id"],
        "question_type": "CASE_STUDY",
        "difficulty": difficulty,
        "prompt": prompt,
        "options": [],
        "correct_answer": irac_answer,
        "explanation": f"Đối chiếu khung phân tích IRAC với đoạn nguồn nguyên văn tại {chunk['citation_label']}.",
        "key_terms": extract_key_terms(chunk["content"]),
        "verbatim_quote": target_quote,
        "citation_label": chunk["citation_label"],
    }


def generate_grounded_questions(
    conn: sqlite3.Connection,
    *,
    document_ids: list[int],
    question_types: list[str] | None = None,
    count: int = 6,
    difficulty: str = "MEDIUM",
    question_style: str = "LONG_DETAILED",
    prefer_gemini: bool = True,
    require_gemini: bool = False,
    user_id: int | None = None,
) -> dict[str, Any]:
    """
    Sinh câu hỏi BÁM SÁT NGUỒN 100%:
    - Khi đã cấu hình Gemini API Key và `prefer_gemini=True`: sử dụng Gemini AI (`gemini-3.8-flash` / `gemini-4-argon` / `gemini-4-carbon`)
      để tạo bộ câu hỏi trắc nghiệm dài (tình huống phân tích nhiều dữ kiện) & kiểm chứng `verbatim_quote`.
    - Nếu chưa có khóa Gemini API (và `require_gemini=False`): tự động chuyển sang bộ NLP Pháp lý cục bộ để không gián đoạn việc học.
    """
    if not document_ids:
        raise ValueError("Vui lòng tải lên và chọn ít nhất 01 tài liệu nguồn trước khi sinh câu hỏi.")

    valid_types = [
        qt
        for qt in (question_types or ["MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY"])
        if qt in ("MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY")
    ]
    if not valid_types:
        valid_types = ["MCQ"]

    placeholders = ",".join("?" for _ in document_ids)
    rows = conn.execute(
        f"""
        SELECT ch.*, d.title AS doc_title, d.effective_status AS doc_status
        FROM document_chunks ch
        JOIN documents d ON d.id = ch.document_id
        WHERE ch.document_id IN ({placeholders})
        ORDER BY ch.document_id, ch.chunk_index
        """,
        tuple(document_ids),
    ).fetchall()

    if not rows:
        raise ValueError("Tài liệu được chọn chưa có nội dung. Hãy tải lên văn bản hợp lệ.")

    chunks = [dict(r) for r in rows]
    chunk_map = {c["id"]: c for c in chunks}
    existing_prompts = {
        _normalize_for_match(r["prompt"])
        for r in conn.execute(
            f"SELECT prompt FROM questions WHERE document_id IN ({placeholders})",
            tuple(document_ids),
        ).fetchall()
    }

    expired_warnings = sorted(
        {f"{c['doc_title']} ({c['doc_status']})" for c in chunks if c["doc_status"] in ("EXPIRED", "AMENDED")}
    )

    gemini_cfg = resolve_gemini_config(conn)
    used_engine = "LOCAL"
    ai_notice = ""
    raw_candidates: list[dict[str, Any]] = []

    if require_gemini and not gemini_cfg["has_key"]:
        raise ValueError(
            "Bạn đã chọn chế độ bắt buộc dùng Gemini AI nhưng chưa nhập khóa API. Hãy bấm nút '🤖 Cấu hình Gemini AI' trên thanh trên cùng!"
        )

    if prefer_gemini and gemini_cfg["has_key"]:
        try:
            ai_items = generate_long_questions_with_gemini(
                api_key=gemini_cfg["api_key"],
                model=gemini_cfg["model"],
                chunks=chunks,
                question_types=valid_types,
                count=count,
                difficulty=difficulty,
                question_style=question_style,
            )
            for item in ai_items:
                cid = int(item.get("chunk_id") or 0)
                if cid not in chunk_map:
                    continue
                src_chunk = chunk_map[cid]
                qtype = str(item.get("question_type") or "MCQ").upper()
                if qtype not in valid_types:
                    qtype = valid_types[0]
                opts = list(item.get("options") or [])
                corr = str(item.get("correct_answer") or "").strip()
                if qtype == "MCQ":
                    if len(opts) < 4:
                        continue
                    corr = corr[:1].upper()
                    if corr not in ("A", "B", "C", "D"):
                        corr = "A"
                elif qtype == "TRUE_FALSE":
                    opts = ["Đúng", "Sai"]
                    corr = "Đúng" if "đúng" in corr.lower() else "Sai"

                cand = {
                    "document_id": src_chunk["document_id"],
                    "chunk_id": cid,
                    "question_type": qtype,
                    "difficulty": difficulty,
                    "prompt": str(item.get("prompt") or "").strip(),
                    "options": opts,
                    "correct_answer": corr,
                    "explanation": str(item.get("explanation") or "").strip(),
                    "key_terms": list(item.get("key_terms") or extract_key_terms(src_chunk["content"])),
                    "verbatim_quote": str(item.get("verbatim_quote") or "").strip(),
                    "citation_label": src_chunk["citation_label"],
                    "generated_by": f"GEMINI ({gemini_cfg['model']})",
                }
                if verify_question_grounding(cand, chunk_map):
                    raw_candidates.append(cand)
            if raw_candidates:
                used_engine = f"GEMINI ({gemini_cfg['model']})"
        except Exception as exc:
            if require_gemini:
                raise ValueError(str(exc)) from exc
            ai_notice = f"Không thể gọi Gemini ({exc}); đã chuyển sang bộ sinh câu hỏi cục bộ."

    # Bổ sung bằng Local Legal Engine nếu chưa dùng Gemini hoặc số câu còn thiếu
    if len(raw_candidates) < count:
        all_peer_sentences: list[str] = []
        for c in chunks:
            all_peer_sentences.extend(_extract_candidate_sentences(c["content"]))

        rng = random.Random()
        shuffled_chunks = list(chunks)
        rng.shuffle(shuffled_chunks)
        attempt = 0
        max_attempts = max((count - len(raw_candidates)) * 5, 20)

        while len(raw_candidates) < count and attempt < max_attempts:
            chunk = shuffled_chunks[attempt % len(shuffled_chunks)]
            qtype = valid_types[attempt % len(valid_types)]
            attempt += 1

            if qtype == "MCQ":
                cand = _build_local_mcq(
                    chunk, chunk["doc_title"], all_peer_sentences, difficulty, question_style, rng
                )
            elif qtype == "TRUE_FALSE":
                cand = _build_local_true_false(chunk, chunk["doc_title"], difficulty, rng)
            elif qtype == "FLASHCARD":
                cand = _build_local_flashcard(chunk, chunk["doc_title"], difficulty)
            else:
                cand = _build_local_case_study(chunk, chunk["doc_title"], difficulty)

            if not cand or not verify_question_grounding(cand, chunk_map):
                continue
            cand["generated_by"] = "LOCAL"
            raw_candidates.append(cand)

    saved_questions: list[dict[str, Any]] = []
    for cand in raw_candidates:
        norm_p = _normalize_for_match(cand["prompt"])
        if not norm_p or norm_p in existing_prompts:
            continue
        existing_prompts.add(norm_p)

        cur = conn.execute(
            """
            INSERT INTO questions (
                document_id, chunk_id, created_by_user_id, question_type, difficulty,
                prompt, options_json, correct_answer, explanation, key_terms_json,
                verbatim_quote, citation_label, generated_by
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cand["document_id"],
                cand["chunk_id"],
                user_id,
                cand["question_type"],
                cand["difficulty"],
                cand["prompt"],
                json.dumps(cand["options"], ensure_ascii=False),
                cand["correct_answer"],
                cand["explanation"],
                json.dumps(cand["key_terms"], ensure_ascii=False),
                cand["verbatim_quote"],
                cand["citation_label"],
                cand.get("generated_by", "LOCAL"),
            ),
        )
        qid = int(cur.lastrowid)
        cand["id"] = qid
        if cand["question_type"] == "FLASHCARD" and user_id:
            conn.execute(
                "INSERT OR IGNORE INTO flashcard_states (user_id, question_id) VALUES (?, ?)",
                (user_id, qid),
            )
        saved_questions.append(cand)
        if len(saved_questions) >= count:
            break

    if saved_questions:
        log_team_activity(
            conn,
            user_id,
            "GENERATE_QUESTIONS",
            f"Đã tạo {len(saved_questions)} câu hỏi mới ({used_engine})",
            detail=", ".join(sorted({c["citation_label"] for c in saved_questions})[:3]),
            entity_type="QUESTION",
        )
        rebuild_search_index(conn)

    return {
        "generated_count": len(saved_questions),
        "engine_used": used_engine,
        "ai_notice": ai_notice,
        "questions": saved_questions,
        "status_warnings": expired_warnings,
    }
