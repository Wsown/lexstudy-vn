"""Khởi tạo danh mục khung môn học ngành Luật trống (KHÔNG tạo sẵn tài liệu mẫu hay người đóng góp ảo)."""
from __future__ import annotations

import sqlite3

from app.database import rebuild_search_index

DEFAULT_LAW_COURSES = [
    (
        "LAW-THEORY",
        "Lý luận chung về Nhà nước & Pháp luật",
        "FOUNDATION",
        "Nguồn gốc, bản chất Nhà nước & Pháp luật, quy phạm pháp luật, quan hệ pháp luật và thực hiện pháp luật.",
        8.5,
        10,
    ),
    (
        "LAW-CONST",
        "Luật Hiến pháp Việt Nam",
        "FOUNDATION",
        "Chế độ chính trị, quyền con người, quyền và nghĩa vụ cơ bản của công dân, tổ chức bộ máy Nhà nước.",
        8.5,
        20,
    ),
    (
        "LAW-HIST",
        "Lịch sử Nhà nước và Pháp luật",
        "FOUNDATION",
        "Lịch sử hình thành, phát triển các kiểu Nhà nước và pháp luật Việt Nam & thế giới.",
        8.0,
        30,
    ),
    (
        "LAW-CIV",
        "Luật Dân sự",
        "SPECIALIZED",
        "Chủ thể, tài sản, quyền sở hữu, giao dịch dân sự, thời hiệu, nghĩa vụ, hợp đồng và bồi thường thiệt hại.",
        8.5,
        40,
    ),
    (
        "LAW-CRIM",
        "Luật Hình sự",
        "SPECIALIZED",
        "Tội phạm, cấu thành tội phạm, đồng phạm, các tình tiết loại trừ trách nhiệm hình sự và hình phạt.",
        8.5,
        50,
    ),
    (
        "LAW-ADMIN",
        "Luật Hành chính",
        "SPECIALIZED",
        "Quản lý hành chính nhà nước, cán bộ công chức, xử lý vi phạm hành chính và tố tụng hành chính.",
        8.0,
        60,
    ),
    (
        "LAW-COMM",
        "Luật Thương mại & Doanh nghiệp",
        "SPECIALIZED",
        "Chủ thể kinh doanh, hợp đồng thương mại, giải quyết tranh chấp kinh doanh thương mại và phá sản.",
        8.5,
        70,
    ),
    (
        "LAW-LABOR",
        "Luật Lao động",
        "SPECIALIZED",
        "Hợp đồng lao động, tiền lương, kỷ luật lao động, bảo hiểm xã hội và giải quyết tranh chấp lao động.",
        8.0,
        80,
    ),
    (
        "LAW-LAND",
        "Luật Đất đai",
        "SPECIALIZED",
        "Quyền và nghĩa vụ của người sử dụng đất, quy hoạch, thu hồi, bồi thường và đăng ký đất đai.",
        8.5,
        90,
    ),
    (
        "LAW-PROC",
        "Tố tụng Dân sự & Hình sự",
        "SPECIALIZED",
        "Thẩm quyền Tòa án, chứng cứ, biện pháp ngăn chặn và trình tự xét xử sơ thẩm, phúc thẩm, giám đốc thẩm.",
        8.5,
        100,
    ),
]


def ensure_seed_data(conn: sqlite3.Connection) -> None:
    """
    Chỉ khởi tạo khung danh mục môn học ngành Luật khi bảng courses đang trống.
    Tuyệt đối KHÔNG tạo người đóng góp ảo, KHÔNG nạp tài liệu mẫu hay câu hỏi mẫu.
    """
    course_count = conn.execute("SELECT COUNT(*) FROM courses").fetchone()[0]
    if course_count > 0:
        return

    for code, name, cat, desc, target, order in DEFAULT_LAW_COURSES:
        conn.execute(
            """
            INSERT INTO courses (code, name, category, description, target_score, sort_order, created_by_user_id)
            VALUES (?, ?, ?, ?, ?, ?, NULL)
            """,
            (code, name, cat, desc, target, order),
        )

    rebuild_search_index(conn)
