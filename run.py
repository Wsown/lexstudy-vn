"""Điểm khởi chạy Small Server Nhóm Học Tập (<10 người) của LexStudy VN."""
from __future__ import annotations

import uvicorn

from app.config import INBOX_DIR, SERVER_HOST, SERVER_PORT
from app.routes.helpers import get_lan_ip


def main() -> None:
    lan_ip = get_lan_ip()
    print("=" * 72)
    print("  LEXSTUDY VN — KHÔNG GIAN ÔN LUYỆN THI NGÀNH LUẬT (NHÓM HỌC TẬP)")
    print("=" * 72)
    print(f"  • Truy cập trên máy này   : http://localhost:{SERVER_PORT}")
    print(f"  • Gửi cho bạn cùng mạng   : http://{lan_ip}:{SERVER_PORT}  (dưới 10-15 người)")
    print(f"  • Thư mục thả tài liệu    : {INBOX_DIR}")
    print("=" * 72)
    uvicorn.run(
        "app.main:app",
        host=SERVER_HOST,
        port=SERVER_PORT,
        reload=False,
        workers=1,
        log_level="info",
    )


if __name__ == "__main__":
    main()
