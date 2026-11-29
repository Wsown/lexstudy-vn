"""Cấu hình trung tâm cho LexStudy VN (Hỗ trợ Cloud/GitHub Deployment, Gemini AI & Whitelist)."""
from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("LEXSTUDY_DATA_DIR", str(BASE_DIR / "data")))
UPLOADS_DIR = DATA_DIR / "uploads"
INBOX_DIR = DATA_DIR / "inbox"
DB_PATH = DATA_DIR / "lexstudy.db"
STATIC_DIR = BASE_DIR / "static"

for _folder in (DATA_DIR, UPLOADS_DIR, INBOX_DIR):
    _folder.mkdir(parents=True, exist_ok=True)

# Hỗ trợ biến môi trường PORT chuẩn của Render / Railway / Fly.io / Koyeb khi deploy từ GitHub
SERVER_HOST = os.getenv("HOST", os.getenv("LEXSTUDY_HOST", "0.0.0.0"))
SERVER_PORT = int(os.getenv("PORT", os.getenv("LEXSTUDY_PORT", "8000")))
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", os.getenv("RENDER_EXTERNAL_URL", "")).strip().rstrip("/")
MAX_GROUP_MEMBERS = int(os.getenv("LEXSTUDY_MAX_MEMBERS", "15"))

# Cấu hình Gemini AI (ưu tiên biến môi trường GEMINI_API_KEY khi chạy trên Cloud Server)
ENV_GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
ENV_GROUP_PASSCODE = os.getenv("LEXSTUDY_GROUP_PASSCODE", "").strip()

SUPPORTED_GEMINI_MODELS: list[dict[str, str]] = [
    {
        "id": "gemini-3.8-flash",
        "label": "Gemini 3.8 Flash (Khuyên dùng – Nhanh, chuẩn xác, 1M ngữ cảnh)",
    },
    {
        "id": "gemini-4-argon",
        "label": "Gemini 4 Argon (Suy luận pháp lý chuyên sâu, tốc độ cao)",
    },
    {
        "id": "gemini-4-carbon",
        "label": "Gemini 4 Carbon (Phân tích tình huống & học thuật phức tạp nhất)",
    },
    {
        "id": "gemini-3.5-flash-lite",
        "label": "Gemini 3.5 Flash-Lite (Siêu nhanh, tiết kiệm hạn mức)",
    },
]
DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"

ALLOWED_UPLOAD_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}
MAX_UPLOAD_BYTES = 35 * 1024 * 1024  # 35 MB mỗi tệp

MEMBER_AVATAR_COLORS: list[str] = [
    "#0D9488",  # Mint Teal
    "#0284C7",  # Sky Ocean
    "#10B981",  # Fresh Emerald
    "#06B6D4",  # Aqua Cyan
    "#3B82F6",  # Clear Blue
    "#6366F1",  # Breeze Indigo
    "#14B8A6",  # Seafoam
    "#8B5CF6",  # Cool Lavender
]

ALLOWED_LEGAL_DOMAINS: dict[str, str] = {
    "chinhphu.vn": "Cổng Thông tin điện tử Chính phủ",
    "baochinhphu.vn": "Báo Điện tử Chính phủ",
    "xaydungchinhsach.chinhphu.vn": "Xây dựng Chính sách & Pháp luật (Chính phủ)",
    "congbao.chinhphu.vn": "Công báo Nước CHXHCN Việt Nam",
    "quochoi.vn": "Cổng Thông tin điện tử Quốc hội",
    "daibieunhandan.vn": "Báo Đại biểu Nhân dân (Quốc hội)",
    "vbpl.vn": "CSDL Quốc gia về Văn bản pháp luật",
    "moj.gov.vn": "Cổng Thông tin điện tử Bộ Tư pháp",
    "toaan.gov.vn": "Tòa án nhân dân tối cao",
    "anle.toaan.gov.vn": "Trang tin điện tử Án lệ – TANDTC",
    "tapchitoaan.vn": "Tạp chí Tòa án nhân dân",
    "vksndtc.gov.vn": "Viện Kiểm sát nhân dân tối cao",
    "kiemsat.vn": "Tạp chí Kiểm sát – VKSNDTC",
    "lapphap.vn": "Tạp chí Nghiên cứu Lập pháp",
    "baophapluat.vn": "Báo Pháp luật Việt Nam (Bộ Tư pháp)",
    "tapchiluathoc.vn": "Tạp chí Luật học – ĐH Luật Hà Nội",
    "vjls.hcmulaw.edu.vn": "Tạp chí Khoa học Pháp lý Việt Nam – ĐH Luật TP.HCM",
    "tckhplvn.hcmulaw.edu.vn": "Tạp chí Khoa học Pháp lý Việt Nam",
}

OFFICIAL_RSS_FEEDS: list[dict[str, str]] = [
    {
        "name": "Xây dựng Chính sách & Pháp luật (Chính phủ)",
        "url": "https://xaydungchinhsach.chinhphu.vn/rss/chinh-sach-moi.rss",
        "default_topic": "NEW_STATUTE",
    },
    {
        "name": "Xây dựng Chính sách – Dự thảo văn bản",
        "url": "https://xaydungchinhsach.chinhphu.vn/rss/du-thao.rss",
        "default_topic": "DRAFT_LAW",
    },
    {
        "name": "Báo Pháp luật Việt Nam – Pháp luật",
        "url": "https://baophapluat.vn/rss/phap-luat-25.rss",
        "default_topic": "NEW_STATUTE",
    },
    {
        "name": "Tạp chí Tòa án nhân dân – Nghiên cứu & Án lệ",
        "url": "https://tapchitoaan.vn/rss/nghien-cuu.rss",
        "default_topic": "ACADEMIC",
    },
    {
        "name": "Tạp chí Kiểm sát – Nghiên cứu & Trao đổi",
        "url": "https://kiemsat.vn/rss/nghien-cuu-trao-doi-108.rss",
        "default_topic": "ACADEMIC",
    },
]

NEWS_TOPIC_LABELS: dict[str, str] = {
    "CONSTITUTION": "Hiến pháp",
    "DRAFT_LAW": "Dự thảo luật",
    "NEW_STATUTE": "Văn bản mới",
    "PRECEDENT": "Án lệ",
    "ACADEMIC": "Bình luận học thuật",
}

EFFECTIVE_STATUS_LABELS: dict[str, str] = {
    "ACTIVE": "Còn hiệu lực",
    "AMENDED": "Đã sửa đổi, bổ sung",
    "EXPIRED": "Hết hiệu lực",
}

DOC_TYPE_LABELS: dict[str, str] = {
    "STATUTE": "Văn bản QPPL",
    "TEXTBOOK": "Giáo trình / Bài giảng",
    "PRECEDENT": "Án lệ",
    "NOTE": "Đề cương / Ghi chú nhóm",
}

NEWS_SYNC_INTERVAL_SECONDS = 6 * 3600


def extract_registered_domain(url: str) -> str | None:
    if not url:
        return None
    try:
        parsed = urlparse(url.strip())
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return None
        host = parsed.hostname.lower().strip(".")
        if host.startswith("www."):
            host = host[4:]
        if host in ALLOWED_LEGAL_DOMAINS:
            return host
        for allowed_domain in ALLOWED_LEGAL_DOMAINS:
            if host.endswith("." + allowed_domain):
                return allowed_domain
        return None
    except Exception:
        return None


def get_source_display_name(domain_or_url: str) -> str:
    matched = extract_registered_domain(
        domain_or_url if "://" in domain_or_url else f"https://{domain_or_url}"
    )
    if matched and matched in ALLOWED_LEGAL_DOMAINS:
        return ALLOWED_LEGAL_DOMAINS[matched]
    return domain_or_url
