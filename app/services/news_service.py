"""Dịch vụ thu thập, kiểm duyệt Whitelist & đồng bộ tin tức pháp lý chính thống."""
from __future__ import annotations

import html
import re
import sqlite3
import xml.etree.ElementTree as ET
from datetime import datetime
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from app.config import (
    OFFICIAL_RSS_FEEDS,
    extract_registered_domain,
    get_source_display_name,
)
from app.database import log_team_activity, rebuild_search_index
from app.services.parser_service import compute_sha256

TRACKING_QUERY_PREFIXES = ("utm_", "fbclid", "gclid", "zarsrc", "_ga")


def canonicalize_url(raw_url: str) -> str:
    """Chuẩn hóa URL và loại bỏ các tham số tracking để chống trùng lặp chính xác."""
    parsed = urlparse(raw_url.strip())
    clean_query_items = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=False)
        if not any(k.lower().startswith(pref) for pref in TRACKING_QUERY_PREFIXES)
    ]
    normalized_path = parsed.path.rstrip("/") or "/"
    return urlunparse(
        (
            parsed.scheme.lower(),
            parsed.netloc.lower(),
            normalized_path,
            "",
            urlencode(sorted(clean_query_items)),
            "",
        )
    )


def validate_whitelisted_url(url: str) -> tuple[str, str, str]:
    """
    Kiểm tra nghiêm ngặt URL có thuộc ALLOWED_LEGAL_DOMAINS hay không.
    Trả về (canonical_url, matched_domain, source_display_name) hoặc ném ValueError.
    """
    matched_domain = extract_registered_domain(url)
    if not matched_domain:
        raise ValueError(
            "Nguồn bài viết không nằm trong Danh sách trắng (Whitelist) các cổng thông tin Chính phủ, Tư pháp và tạp chí học thuật ngành Luật."
        )
    canon = canonicalize_url(url)
    return canon, matched_domain, get_source_display_name(matched_domain)


def strip_html_tags(raw_html: str) -> str:
    if not raw_html:
        return ""
    unescaped = html.unescape(raw_html)
    text = re.sub(r"<[^>]+>", " ", unescaped)
    return re.sub(r"\s+", " ", text).strip()


def classify_legal_topic(title: str, summary: str = "", default_topic: str = "NEW_STATUTE") -> str:
    """Tự động phân loại chủ đề bài báo pháp lý dựa trên từ khóa chuyên ngành."""
    combined = f"{title} {summary}".lower()
    if any(kw in combined for kw in ("hiến pháp", "hiến định", "quyền con người", "quốc hội thông qua nghị quyết sửa đổi")):
        return "CONSTITUTION"
    if any(kw in combined for kw in ("án lệ", "hội đồng thẩm phán", "giám đốc thẩm")):
        return "PRECEDENT"
    if any(kw in combined for kw in ("dự thảo", "lấy ý kiến", "đề nghị xây dựng luật", "hồ sơ chính sách")):
        return "DRAFT_LAW"
    if any(kw in combined for kw in ("bình luận", "nghiên cứu", "khoa học pháp lý", "trao đổi", "hoàn thiện pháp luật", "góc nhìn")):
        return "ACADEMIC"
    return default_topic if default_topic in ("CONSTITUTION", "DRAFT_LAW", "NEW_STATUTE", "PRECEDENT", "ACADEMIC") else "NEW_STATUTE"


def parse_rss_xml(xml_text: str, default_topic: str = "NEW_STATUTE") -> list[dict[str, str]]:
    """Phân tích cú pháp RSS 2.0 hoặc Atom XML và lọc chỉ giữ lại các URL thuộc Whitelist."""
    items_out: list[dict[str, str]] = []
    try:
        root = ET.fromstring(xml_text.strip())
    except ET.ParseError:
        return items_out

    # Hỗ trợ cả RSS <item> và Atom <entry>
    nodes = root.findall(".//item")
    if not nodes:
        nodes = root.findall(".//{http://www.w3.org/2005/Atom}entry")

    for node in nodes:
        title_el = node.find("title")
        if title_el is None:
            title_el = node.find("{http://www.w3.org/2005/Atom}title")

        link_el = node.find("link")
        raw_link = ""
        if link_el is not None:
            raw_link = (link_el.text or link_el.attrib.get("href") or "").strip()
        else:
            atom_link = node.find("{http://www.w3.org/2005/Atom}link")
            if atom_link is not None:
                raw_link = (atom_link.attrib.get("href") or atom_link.text or "").strip()

        desc_el = node.find("description")
        if desc_el is None:
            desc_el = node.find("{http://www.w3.org/2005/Atom}summary")

        pub_el = node.find("pubDate")
        if pub_el is None:
            pub_el = node.find("{http://www.w3.org/2005/Atom}updated")

        title = strip_html_tags(title_el.text if title_el is not None and title_el.text else "")
        summary = strip_html_tags(desc_el.text if desc_el is not None and desc_el.text else "")[:420]
        if not title or not raw_link:
            continue

        try:
            canon_url, domain, source_name = validate_whitelisted_url(raw_link)
        except ValueError:
            # Bỏ qua tuyệt đối mọi liên kết ngoài danh sách trắng
            continue

        pub_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        if pub_el is not None and pub_el.text:
            try:
                dt = parsedate_to_datetime(pub_el.text.strip())
                pub_str = dt.strftime("%Y-%m-%d %H:%M:%S")
            except Exception:
                pass

        topic = classify_legal_topic(title, summary, default_topic=default_topic)
        items_out.append(
            {
                "title": title,
                "summary": summary,
                "canonical_url": canon_url,
                "url_hash": compute_sha256(canon_url),
                "source_domain": domain,
                "source_name": source_name,
                "topic_tag": topic,
                "published_at": pub_str,
            }
        )
    return items_out


def insert_whitelisted_article(
    conn: sqlite3.Connection,
    *,
    title: str,
    url: str,
    summary: str = "",
    topic_tag: str | None = None,
    linked_course_id: int | None = None,
    user_id: int | None = None,
    published_at: str | None = None,
) -> dict[str, Any]:
    """Thêm 01 bài báo/văn bản từ nguồn Whitelist với cơ chế khử trùng lặp SHA-256."""
    canon_url, domain, source_name = validate_whitelisted_url(url)
    url_hash = compute_sha256(canon_url)
    clean_title = strip_html_tags(title)
    if len(clean_title) < 5:
        raise ValueError("Tiêu đề bài viết quá ngắn.")

    existing = conn.execute(
        "SELECT id, title FROM news_articles WHERE url_hash = ? LIMIT 1",
        (url_hash,),
    ).fetchone()
    if existing:
        return {"article_id": existing["id"], "deduplicated": True, "source_name": source_name}

    final_topic = (
        topic_tag
        if topic_tag in ("CONSTITUTION", "DRAFT_LAW", "NEW_STATUTE", "PRECEDENT", "ACADEMIC")
        else classify_legal_topic(clean_title, summary)
    )
    pub_time = published_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    cur = conn.execute(
        """
        INSERT INTO news_articles (
            title, summary, canonical_url, url_hash, source_domain, source_name,
            topic_tag, linked_course_id, added_by_user_id, published_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            clean_title,
            strip_html_tags(summary)[:500],
            canon_url,
            url_hash,
            domain,
            source_name,
            final_topic,
            linked_course_id,
            user_id,
            pub_time,
        ),
    )
    art_id = int(cur.lastrowid)
    if user_id:
        log_team_activity(
            conn,
            user_id,
            "SHARE_NEWS",
            clean_title,
            detail=f"Chia sẻ từ nguồn {source_name}",
            entity_type="NEWS",
            entity_id=art_id,
        )
    rebuild_search_index(conn)
    return {"article_id": art_id, "deduplicated": False, "source_name": source_name}


async def sync_official_rss_feeds(conn_factory: Any) -> dict[str, Any]:
    """Đồng bộ bất đồng bộ các nguồn RSS chính thống; hoạt động an toàn kể cả khi offline."""
    import aiohttp

    fetched_items: list[dict[str, str]] = []
    feed_errors: list[str] = []

    timeout = aiohttp.ClientTimeout(total=8)
    headers = {"User-Agent": "LexStudyVN-AcademicLegalReader/1.0"}

    try:
        async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
            for feed in OFFICIAL_RSS_FEEDS:
                try:
                    # Kiểm tra cả bản thân URL của feed phải nằm trong Whitelist
                    validate_whitelisted_url(feed["url"])
                    async with session.get(feed["url"]) as resp:
                        if resp.status == 200:
                            xml_text = await resp.text(errors="replace")
                            parsed = parse_rss_xml(
                                xml_text, default_topic=feed.get("default_topic", "NEW_STATUTE")
                            )
                            fetched_items.extend(parsed[:15])
                        else:
                            feed_errors.append(f"{feed['name']}: HTTP {resp.status}")
                except Exception as exc:
                    feed_errors.append(f"{feed['name']}: {type(exc).__name__}")
    except Exception as exc:
        feed_errors.append(f"Network: {type(exc).__name__}")

    inserted_count = 0
    duplicate_count = 0
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    with conn_factory() as conn:
        for item in fetched_items:
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO news_articles (
                    title, summary, canonical_url, url_hash, source_domain,
                    source_name, topic_tag, published_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item["title"],
                    item["summary"],
                    item["canonical_url"],
                    item["url_hash"],
                    item["source_domain"],
                    item["source_name"],
                    item["topic_tag"],
                    item["published_at"],
                ),
            )
            if cur.rowcount > 0:
                inserted_count += 1
            else:
                duplicate_count += 1

        conn.execute(
            """
            INSERT INTO settings (key, value, updated_at)
            VALUES ('last_news_sync', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (now_str, now_str),
        )
        if inserted_count > 0:
            rebuild_search_index(conn)

    return {
        "synced_at": now_str,
        "inserted_count": inserted_count,
        "duplicate_count": duplicate_count,
        "feeds_checked": len(OFFICIAL_RSS_FEEDS),
        "offline_or_partial": len(feed_errors) > 0,
        "notes": feed_errors,
    }
