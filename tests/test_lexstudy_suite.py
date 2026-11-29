"""Bộ kiểm thử toàn diện: Khởi tạo Trống 100%, Gemini AI Trắc nghiệm dài, Bảo mật Nhóm & Whitelist."""
from __future__ import annotations

import asyncio
import base64
import json
from pathlib import Path
from urllib.parse import urlsplit

import pytest

import app.config as cfg
import app.database as db_mod
from app.main import create_app
from app.seed import ensure_seed_data
from app.services.gemini_service import (
    normalize_gemini_model,
    sanitize_gemini_error,
)
from app.services.news_service import (
    insert_whitelisted_article,
    parse_rss_xml,
    validate_whitelisted_url,
)
from app.services.parser_service import (
    append_to_document,
    chunk_legal_text,
    sync_inbox_directory,
)
from app.services.question_service import (
    generate_grounded_questions,
    verify_question_grounding,
)
from app.services.study_service import review_flashcard_sm2


class AsgiResponse:
    def __init__(self, status_code: int, body_bytes: bytes, headers: dict[str, str]):
        self.status_code = status_code
        self.content = body_bytes
        self.headers = headers

    def json(self):
        return json.loads(self.content.decode("utf-8"))


class AsgiTestClient:
    """Client kiểm thử ASGI trực tiếp không cần mở socket mạng."""

    def __init__(self, app):
        self.app = app

    def request(
        self,
        method: str,
        path: str,
        *,
        headers: dict[str, str] | None = None,
        json_body: object | None = None,
        raw_body: bytes = b"",
    ) -> AsgiResponse:
        parts = urlsplit(path)
        hdr_list = [(b"host", b"testserver")]
        if json_body is not None:
            raw_body = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
            hdr_list.append((b"content-type", b"application/json"))
        for k, v in (headers or {}).items():
            hdr_list.append((k.lower().encode("latin-1"), v.encode("latin-1")))

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method.upper(),
            "scheme": "http",
            "path": parts.path,
            "raw_path": parts.path.encode("utf-8"),
            "query_string": parts.query.encode("utf-8"),
            "headers": hdr_list,
            "client": ("127.0.0.1", 50000),
            "server": ("testserver", 80),
        }

        status_code = 500
        resp_headers: dict[str, str] = {}
        chunks: list[bytes] = []
        sent = False

        async def _run():
            nonlocal status_code, sent
            done_event = asyncio.Event()

            async def receive():
                nonlocal sent
                if not sent:
                    sent = True
                    return {"type": "http.request", "body": raw_body, "more_body": False}
                await done_event.wait()
                return {"type": "http.disconnect"}

            async def send(message):
                nonlocal status_code
                if message["type"] == "http.response.start":
                    status_code = message["status"]
                    for hk, hv in message.get("headers", []):
                        resp_headers[hk.decode("latin-1").lower()] = hv.decode("latin-1")
                elif message["type"] == "http.response.body":
                    chunks.append(message.get("body", b""))
                    if not message.get("more_body", False):
                        done_event.set()

            await self.app(scope, receive, send)

        coro = _run()
        try:
            while True:
                coro.send(None)
        except StopIteration:
            pass
        return AsgiResponse(status_code, b"".join(chunks), resp_headers)

    def get(self, path: str, headers: dict[str, str] | None = None) -> AsgiResponse:
        return self.request("GET", path, headers=headers)

    def post(self, path: str, json: object | None = None, headers: dict[str, str] | None = None) -> AsgiResponse:
        return self.request("POST", path, headers=headers, json_body=json)

    def put(self, path: str, json: object | None = None, headers: dict[str, str] | None = None) -> AsgiResponse:
        return self.request("PUT", path, headers=headers, json_body=json)


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    test_db = tmp_path / "test_lexstudy.db"
    test_uploads = tmp_path / "uploads"
    test_inbox = tmp_path / "inbox"
    test_uploads.mkdir(parents=True, exist_ok=True)
    test_inbox.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(cfg, "DB_PATH", test_db)
    monkeypatch.setattr(cfg, "UPLOADS_DIR", test_uploads)
    monkeypatch.setattr(cfg, "INBOX_DIR", test_inbox)
    monkeypatch.setattr(db_mod, "DB_PATH", test_db)
    monkeypatch.setattr("app.services.parser_service.UPLOADS_DIR", test_uploads)
    monkeypatch.setattr("app.services.parser_service.INBOX_DIR", test_inbox)

    db_mod.init_db(test_db)
    with db_mod.db_session(test_db) as conn:
        ensure_seed_data(conn)

    return {"db_path": test_db, "inbox": test_inbox, "uploads": test_uploads}


def test_clean_slate_has_zero_fake_documents_and_zero_fake_users(isolated_env):
    """Xác nhận hệ thống mới khởi tạo hoàn toàn KHÔNG có tài liệu mẫu hay người đóng góp ảo."""
    app = create_app(enable_lifespan_sync=False)
    client = AsgiTestClient(app)

    users_data = client.get("/api/users").json()["data"]
    assert users_data["members"] == []
    assert users_data["current_user_id"] is None

    docs_data = client.get("/api/documents").json()["data"]
    assert docs_data == []

    q_data = client.get("/api/questions").json()["data"]
    assert q_data == []

    dash_resp = client.get("/api/dashboard")
    assert dash_resp.status_code == 200
    dash = dash_resp.json()["data"]
    assert dash["has_user"] is False
    assert dash["stats"]["total_documents"] == 0
    assert dash["stats"]["total_questions"] == 0
    assert dash["stats"]["total_courses"] == 10


def test_gemini_ai_analysis_and_long_detailed_mcq_generation(isolated_env, monkeypatch: pytest.MonkeyPatch):
    """Kiểm thử cấu hình khóa Gemini AI, phân tích chuyên sâu tài liệu và tạo câu hỏi trắc nghiệm dài."""
    app = create_app(enable_lifespan_sync=False)
    client = AsgiTestClient(app)

    # Kiểm tra bảo mật che khóa API & tự động nâng cấp model cũ sang gemini-3.8-flash
    assert normalize_gemini_model("gemini-2.0-flash") == "gemini-3.8-flash"
    redacted = sanitize_gemini_error("Error with key AIzaSyB1234567890abcdefghijklmnopqrstuvwx")
    assert "AIzaSy" not in redacted
    assert "[REDACTED_KEY]" in redacted

    # 1. Tạo thành viên đầu tiên (Admin) và cấu hình khóa Gemini
    u_resp = client.post("/api/users", json={"display_name": "Gia Linh"})
    assert u_resp.status_code == 201
    assert u_resp.json()["data"]["role"] == "ADMIN"
    uid = str(u_resp.json()["data"]["id"])

    cfg_put = client.put(
        "/api/ai/config",
        headers={"X-User-Id": uid},
        json={
            "gemini_api_key": "AIzaSyTestMockKeyForUnitTesting123456",
            "gemini_model": "gemini-3.8-flash",
            "group_passcode": "luat2026",
        },
    )
    assert cfg_put.status_code == 200
    assert cfg_put.json()["data"]["has_key"] is True
    assert "TestMockKey" not in cfg_put.json()["data"]["masked_key"]

    # 2. Tải lên tài liệu thật đầu tiên của người dùng
    statute_text = (
        "CHƯƠNG VIII: GIAO DỊCH DÂN SỰ\n"
        "Điều 117. Điều kiện có hiệu lực của giao dịch dân sự\n"
        "1. Giao dịch dân sự có hiệu lực khi chủ thể có năng lực pháp luật dân sự, năng lực hành vi dân sự phù hợp với giao dịch dân sự được xác lập; chủ thể tham gia hoàn toàn tự nguyện; mục đích và nội dung không vi phạm điều cấm của luật, không trái đạo đức xã hội.\n"
        "2. Hình thức của giao dịch dân sự là điều kiện có hiệu lực của giao dịch dân sự trong trường hợp luật có quy định.\n"
        "Điều 124. Giao dịch dân sự vô hiệu do giả tạo\n"
        "1. Khi các bên xác lập giao dịch dân sự một cách giả tạo nhằm che giấu một giao dịch dân sự khác thì giao dịch dân sự giả tạo vô hiệu, còn giao dịch dân sự bị che giấu vẫn có hiệu lực, trừ trường hợp giao dịch đó cũng vô hiệu theo quy định của Bộ luật này."
    )
    up_resp = client.post(
        "/api/documents",
        headers={"X-User-Id": uid},
        json={
            "course_id": 4,
            "title": "Bộ luật Dân sự 2015 – Giao dịch dân sự",
            "doc_type": "STATUTE",
            "doc_number": "91/2015/QH13",
            "issuer_or_author": "Quốc hội",
            "effective_status": "ACTIVE",
            "raw_text": statute_text,
        },
    )
    assert up_resp.status_code == 201
    doc_id = up_resp.json()["data"]["document_id"]

    doc_detail = client.get(f"/api/documents/{doc_id}", headers={"X-User-Id": uid}).json()["data"]
    first_chunk_id = doc_detail["chunks"][0]["id"]

    # 3. Giả lập phản hồi chuẩn của Gemini Interactions API cho cả Phân tích & Trắc nghiệm dài
    def fake_gemini_call(*, api_key, model, system_instruction, prompt, json_schema, timeout_seconds=90):
        if "executive_summary" in json_schema.get("properties", {}):
            return {
                "executive_summary": "Chế định giao dịch dân sự quy định 3 điều kiện nội dung bắt buộc và 1 điều kiện hình thức có điều kiện tại Điều 117, đồng thời phân hóa hậu quả pháp lý đối với giao dịch giả tạo tại Điều 124.",
                "core_provisions": [
                    {
                        "title": "Điều kiện có hiệu lực của giao dịch dân sự",
                        "citation": "Điều 117, 91/2015/QH13",
                        "analysis": "Hình thức chỉ là điều kiện có hiệu lực khi đạo luật có quy định rõ ràng.",
                    }
                ],
                "common_exam_traps": [
                    "Nhầm lẫn rằng mọi giao dịch giả tạo đều kéo theo giao dịch bị che giấu vô hiệu đương nhiên."
                ],
                "exam_focus_recommendations": [
                    "Luyện kỹ dạng trắc nghiệm tình huống kết hợp Điều 117 và khoản 1 Điều 124."
                ],
            }
        return {
            "questions": [
                {
                    "chunk_id": first_chunk_id,
                    "question_type": "MCQ",
                    "prompt": (
                        "Ông A và bà B ký kết hợp đồng mua bán tài sản thông thường bằng giấy viết tay, các bên đều có đầy đủ năng lực hành vi dân sự, "
                        "hoàn toàn tự nguyện và nội dung mua bán không vi phạm điều cấm của luật. Tuy nhiên sau khi giá thị trường biến động, ông A khởi kiện "
                        "yêu cầu tuyên hợp đồng vô hiệu chỉ vì hợp đồng không được công chứng mặc dù luật chuyên ngành không bắt buộc công chứng đối với tài sản này. "
                        "Căn cứ Điều 117 Bộ luật Dân sự 2015, hướng giải quyết nào dưới đây của Tòa án là đúng pháp luật?"
                    ),
                    "options": [
                        "A. Bác yêu cầu tuyên hợp đồng vô hiệu về hình thức của ông A, vì hình thức của giao dịch dân sự chỉ là điều kiện có hiệu lực trong trường hợp luật có quy định.",
                        "B. Chấp nhận yêu cầu của ông A và tuyên hợp đồng vô hiệu toàn bộ do mọi hợp đồng mua bán tài sản có giá trị đều bắt buộc phải công chứng.",
                        "C. Tuyên hợp đồng vô hiệu một phần và buộc các bên nộp phạt vi phạm hành chính trước khi khôi phục tình trạng ban đầu.",
                        "D. Đình chỉ giải quyết vụ án vì tranh chấp hình thức hợp đồng thuộc thẩm quyền giải quyết riêng của Ủy ban nhân dân cấp xã.",
                    ],
                    "correct_answer": "A",
                    "explanation": "Theo khoản 2 Điều 117 BLDS 2015, hình thức chỉ là điều kiện có hiệu lực của giao dịch dân sự trong trường hợp luật có quy định. Khi luật không quy định bắt buộc công chứng thì hợp đồng giấy tay thỏa mãn khoản 1 Điều 117 vẫn có hiệu lực.",
                    "key_terms": ["Điều 117", "hình thức", "luật có quy định", "tự nguyện"],
                    "verbatim_quote": "Hình thức của giao dịch dân sự là điều kiện có hiệu lực của giao dịch dân sự trong trường hợp luật có quy định.",
                }
            ]
        }

    monkeypatch.setattr("app.services.gemini_service.call_gemini_structured", fake_gemini_call)

    # Kiểm chứng API Phân tích tài liệu bằng Gemini AI
    an_resp = client.post(f"/api/documents/{doc_id}/analyze", headers={"X-User-Id": uid})
    assert an_resp.status_code == 200
    assert "Điều 117" in an_resp.json()["data"]["executive_summary"]

    re_detail = client.get(f"/api/documents/{doc_id}", headers={"X-User-Id": uid}).json()["data"]
    assert re_detail["ai_analysis"] is not None
    assert len(re_detail["ai_analysis"]["common_exam_traps"]) == 1

    # Kiểm chứng API Sinh câu hỏi Trắc nghiệm dài bằng Gemini AI
    gen_resp = client.post(
        "/api/questions/generate",
        headers={"X-User-Id": uid},
        json={
            "document_ids": [doc_id],
            "question_types": ["MCQ"],
            "count": 1,
            "difficulty": "HARD",
            "question_style": "LONG_DETAILED",
            "prefer_gemini": True,
            "require_gemini": True,
        },
    )
    assert gen_resp.status_code == 201
    gen_data = gen_resp.json()["data"]
    assert gen_data["generated_count"] == 1
    assert "GEMINI" in gen_data["engine_used"]
    assert len(gen_data["questions"][0]["prompt"]) > 180
    assert len(gen_data["questions"][0]["options"]) == 4

    # 4. Kiểm chứng mật khẩu bảo vệ nhóm khi mở Server công khai ra mạng ngoài
    blocked_join = client.post(
        "/api/users",
        json={"display_name": "Người Lạ", "group_passcode": "sai_mat_khau"},
    )
    assert blocked_join.status_code == 403

    valid_join = client.post(
        "/api/users",
        json={"display_name": "Bạn Cùng Lớp", "group_passcode": "luat2026"},
    )
    assert valid_join.status_code == 201
    assert valid_join.json()["data"]["role"] == "MEMBER"


def test_strict_news_whitelist_and_incremental_inbox_sync(isolated_env):
    canon, dom, _ = validate_whitelisted_url(
        "https://xaydungchinhsach.chinhphu.vn/bai-viet-moi?utm_source=zalo&fbclid=12345"
    )
    assert dom == "xaydungchinhsach.chinhphu.vn"
    assert "utm_source" not in canon

    for bad_url in [
        "https://facebook.com/tin-phap-luat",
        "https://chinhphu.vn.evil-domain.com/bai-viet",
        "https://trangtin-khong-kiem-duyet.org/luat",
    ]:
        with pytest.raises(ValueError):
            validate_whitelisted_url(bad_url)

    rss_sample = """<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Nghị quyết hướng dẫn áp dụng Bộ luật Dân sự</title>
        <link>https://toaan.gov.vn/webcenter/portal/tatc/nghi-quyet-moi?utm_medium=rss</link>
        <description>Hướng dẫn mới của Hội đồng Thẩm phán TANDTC.</description>
      </item>
      <item>
        <title>Tin ngoài Whitelist</title>
        <link>https://untrusted-news.example.com/tin-tuc</link>
        <description>Bị loại bỏ</description>
      </item>
    </channel></rss>
    """
    parsed = parse_rss_xml(rss_sample)
    assert len(parsed) == 1

    # Kiểm thử thả file vào thư mục inbox & nối thêm điều khoản mới
    inbox_file = isolated_env["inbox"] / "luat_lao_dong.txt"
    inbox_file.write_text(
        "Điều 13. Hợp đồng lao động\n"
        "1. Hợp đồng lao động là sự thỏa thuận giữa người lao động và người sử dụng lao động về việc làm có trả công, tiền lương, điều kiện lao động.\n"
        "Điều 14. Hình thức hợp đồng lao động\n"
        "1. Hợp đồng lao động phải được giao kết bằng văn bản và được làm thành 02 bản.",
        encoding="utf-8",
    )
    with db_mod.db_session() as conn:
        r1 = insert_whitelisted_article(
            conn,
            title=parsed[0]["title"],
            url="https://toaan.gov.vn/webcenter/portal/tatc/nghi-quyet-moi",
            summary=parsed[0]["summary"],
        )
        assert r1["deduplicated"] is False

        chunks = chunk_legal_text(inbox_file.read_text(encoding="utf-8"), doc_title="BLLĐ", doc_number="45/2019/QH14")
        assert len(chunks) == 2

        # Kiểm tra bộ tách đề cương dạng 'Câu 1:', 'Câu 2:'... giữ nguyên vẹn từng câu hỏi
        outline_sample = (
            "ĐỀ CƯƠNG ÔN TẬP\n"
            "CÂU 1: TRÌNH BÀY ĐỊNH NGHĨA NHÀ NƯỚC\n"
            "Nhà nước là tổ chức quyền lực đặc biệt của xã hội.\n"
            "1. Đặc trưng thứ nhất của nhà nước.\n"
            "CÂU 2: PHÂN BIỆT NHÀ NƯỚC VỚI TỔ CHỨC XÃ HỘI KHÁC\n"
            "Nhà nước quản lý dân cư theo lãnh thổ và thu thuế.\n"
        )
        q_chunks = chunk_legal_text(outline_sample, doc_title="Đề cương Lý luận", doc_number="35 Câu LLC")
        assert len(q_chunks) == 2
        assert q_chunks[0]["citation_label"] == "Câu 1, 35 Câu LLC"
        assert q_chunks[1]["citation_label"] == "Câu 2, 35 Câu LLC"

        sync_res = sync_inbox_directory(conn, default_course_id=8)
        assert sync_res["imported_count"] == 1
        doc_id = sync_res["imported"][0]["document_id"]

        app_res = append_to_document(
            conn,
            document_id=doc_id,
            additional_text="Điều 15. Nguyên tắc giao kết hợp đồng lao động\n1. Tự nguyện, bình đẳng, thiện chí, hợp tác và trung thực.",
        )
        assert app_res["total_chunks"] == 3

        gen_local = generate_grounded_questions(
            conn,
            document_ids=[doc_id],
            question_types=["MCQ", "FLASHCARD"],
            count=2,
            prefer_gemini=False,
        )
        assert gen_local["generated_count"] >= 2
        chunk_map = {
            r["id"]: dict(r)
            for r in conn.execute("SELECT * FROM document_chunks WHERE document_id = ?", (doc_id,)).fetchall()
        }
        for q in gen_local["questions"]:
            assert verify_question_grounding(q, chunk_map) is True


def test_pdf_multipart_upload_and_exam_flow(isolated_env):
    import pymupdf

    app = create_app(enable_lifespan_sync=False)
    client = AsgiTestClient(app)

    u = client.post("/api/users", json={"display_name": "Thành Viên Thật"}).json()["data"]
    uid = str(u["id"])

    pdf = pymupdf.open()
    page = pdf.new_page()
    page.insert_text(
        (50, 72),
        "Dieu 10. Nguyen tac binh dang trong thuong mai\n"
        "Thuong nhan thuoc moi thanh phan kinh te binh dang truoc phap luat trong hoat dong thuong mai.\n"
        "Dieu 11. Nguyen tac tu do thoa thuan trong thuong mai\n"
        "Cac ben co quyen tu do thoa thuan khong trai voi cac quy dinh cua phap luat va dao duc xa hoi.",
    )
    pdf_bytes = pdf.tobytes()
    pdf.close()

    b64_pdf = base64.b64encode(pdf_bytes).decode("ascii")
    up_resp = client.post(
        "/api/documents",
        headers={"X-User-Id": uid},
        json={
            "course_id": 7,
            "title": "Luật Thương mại PDF",
            "issuer_or_author": "Quốc hội",
            "file_name": "luat_tm.pdf",
            "file_base64": b64_pdf,
        },
    )
    assert up_resp.status_code == 201
    doc_id = up_resp.json()["data"]["document_id"]

    ex_resp = client.post(
        "/api/exams",
        headers={"X-User-Id": uid},
        json={
            "title": "Đề Thương mại",
            "mode": "EXAM",
            "document_ids": [doc_id],
            "question_types": ["MCQ", "FLASHCARD"],
            "question_count": 2,
            "duration_minutes": 10,
        },
    )
    assert ex_resp.status_code == 201
    sid = ex_resp.json()["data"]["session_id"]

    sub_resp = client.post(
        f"/api/exams/{sid}/submit",
        headers={"X-User-Id": uid},
        json={"answers": [], "time_spent_seconds": 45},
    )
    assert sub_resp.status_code == 200

    with db_mod.db_session() as conn:
        fc = conn.execute("SELECT id FROM questions WHERE question_type = 'FLASHCARD' LIMIT 1").fetchone()
        if fc:
            sm2 = review_flashcard_sm2(conn, user_id=int(uid), question_id=fc["id"], quality=4)
            assert sm2["interval_days"] == 1
