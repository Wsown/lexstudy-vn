"""Các tiện ích HTTP, xác thực thành viên nhóm học tập & bóc tách tệp tải lên không phụ thuộc gói ngoài."""
from __future__ import annotations

import base64
import hashlib
import re
import socket
import sqlite3
from email.parser import BytesParser
from email.policy import default as default_email_policy
from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse


def json_ok(data: Any, status_code: int = 200) -> JSONResponse:
    return JSONResponse({"ok": True, "data": data}, status_code=status_code)


def json_err(message: str, status_code: int = 400) -> JSONResponse:
    return JSONResponse({"ok": False, "error": message}, status_code=status_code)


def hash_pin(pin: str) -> str:
    clean = (pin or "").strip()
    if not clean:
        return ""
    return hashlib.sha256(f"lexstudy_pin::{clean}".encode("utf-8")).hexdigest()


def slugify_username(name: str) -> str:
    s = re.sub(r"[^\w\s]", "", name.lower().strip())
    s = re.sub(r"\s+", "_", s)
    return s[:30] or "sinh_vien"


def get_lan_ip() -> str:
    """Lấy địa chỉ IP mạng nội bộ (LAN) để các bạn trong nhóm dưới 10 người truy cập dễ dàng."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        try:
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            return "127.0.0.1"


def resolve_current_user(conn: sqlite3.Connection, request: Request) -> sqlite3.Row:
    """Xác định thành viên đang thao tác qua Header X-User-Id hoặc tham số user_id và cập nhật trạng thái online."""
    raw_uid = request.headers.get("X-User-Id") or request.query_params.get("user_id") or ""
    user_row = None
    if raw_uid.isdigit():
        user_row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (int(raw_uid),)
        ).fetchone()
    if not user_row:
        user_row = conn.execute("SELECT * FROM users ORDER BY id ASC LIMIT 1").fetchone()
    if user_row:
        conn.execute(
            "UPDATE users SET last_seen_at = datetime('now', 'localtime') WHERE id = ?",
            (user_row["id"],),
        )
    return user_row


async def parse_upload_payload(request: Request) -> tuple[dict[str, Any], str, bytes | None]:
    """
    Hỗ trợ đồng thời cả 2 chuẩn gửi dữ liệu từ trình duyệt / API:
    1. application/json (kèm file_base64 nếu có tệp đính kèm)
    2. multipart/form-data (phân tích bằng thư viện chuẩn email.parser.BytesParser của Python)
    """
    content_type = request.headers.get("content-type", "")
    if "multipart/form-data" in content_type.lower():
        raw_body = await request.body()
        header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
        msg = BytesParser(policy=default_email_policy).parsebytes(header_bytes + raw_body)

        fields: dict[str, Any] = {}
        uploaded_name = ""
        uploaded_bytes: bytes | None = None

        for part in msg.iter_parts():
            disp = part.get_content_disposition()
            if disp != "form-data":
                continue
            field_name = part.get_param("name", header="content-disposition") or ""
            filename = part.get_filename()
            payload = part.get_payload(decode=True) or b""
            if filename:
                uploaded_name = filename
                uploaded_bytes = payload
            else:
                fields[field_name] = payload.decode("utf-8", errors="replace")
        return fields, uploaded_name, uploaded_bytes

    data = await request.json()
    file_name = str(data.get("file_name") or "").strip()
    b64_str = str(data.get("file_base64") or "").strip()
    raw_bytes = None
    if b64_str:
        if "," in b64_str and b64_str.startswith("data:"):
            b64_str = b64_str.split(",", 1)[1]
        raw_bytes = base64.b64decode(b64_str)
    return data, file_name, raw_bytes
