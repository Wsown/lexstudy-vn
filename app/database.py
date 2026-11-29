"""Quản lý kết nối SQLite 3 (WAL + Concurrency cho <15 users), Schema Nhóm Học Tập & FTS5."""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from app.config import DB_PATH, DEFAULT_GEMINI_MODEL


SCHEMA_SQL = """
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 10000;

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    avatar_color TEXT NOT NULL DEFAULT '#0D9488',
    role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('ADMIN', 'MEMBER')),
    pin_hash TEXT NOT NULL DEFAULT '',
    exam_goal_title TEXT NOT NULL DEFAULT 'Ôn thi Học kỳ – Ngành Luật',
    exam_goal_date TEXT NOT NULL DEFAULT '2027-01-20',
    daily_question_goal INTEGER NOT NULL DEFAULT 20,
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS team_activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action_type TEXT NOT NULL,
    target_title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    entity_type TEXT NOT NULL DEFAULT '',
    entity_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS courses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('FOUNDATION', 'SPECIALIZED')),
    description TEXT NOT NULL DEFAULT '',
    target_score REAL NOT NULL DEFAULT 8.5,
    sort_order INTEGER NOT NULL DEFAULT 100,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    doc_type TEXT NOT NULL DEFAULT 'TEXTBOOK'
        CHECK (doc_type IN ('STATUTE', 'TEXTBOOK', 'PRECEDENT', 'NOTE')),
    doc_number TEXT NOT NULL DEFAULT '',
    issuer_or_author TEXT NOT NULL DEFAULT '',
    issued_date TEXT NOT NULL DEFAULT '',
    effective_status TEXT NOT NULL DEFAULT 'ACTIVE'
        CHECK (effective_status IN ('ACTIVE', 'AMENDED', 'EXPIRED')),
    source_url TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL DEFAULT '',
    file_hash TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    ai_analysis_json TEXT NOT NULL DEFAULT '',
    version_note TEXT NOT NULL DEFAULT 'Bản khởi tạo',
    uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS document_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    heading TEXT NOT NULL DEFAULT '',
    citation_label TEXT NOT NULL,
    content TEXT NOT NULL,
    char_count INTEGER NOT NULL DEFAULT 0,
    UNIQUE(document_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS user_doc_progress (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    last_read_chunk_id INTEGER REFERENCES document_chunks(id) ON DELETE SET NULL,
    last_opened_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (user_id, document_id)
);

CREATE TABLE IF NOT EXISTS annotations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_id INTEGER NOT NULL REFERENCES document_chunks(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    highlight_text TEXT NOT NULL DEFAULT '',
    color_tag TEXT NOT NULL DEFAULT 'LEGAL_BASIS'
        CHECK (color_tag IN ('DEFINITION', 'LEGAL_BASIS', 'WARNING')),
    note_content TEXT NOT NULL DEFAULT '',
    is_shared INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS news_articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    canonical_url TEXT NOT NULL UNIQUE,
    url_hash TEXT NOT NULL UNIQUE,
    source_domain TEXT NOT NULL,
    source_name TEXT NOT NULL,
    topic_tag TEXT NOT NULL DEFAULT 'NEW_STATUTE'
        CHECK (topic_tag IN ('CONSTITUTION', 'DRAFT_LAW', 'NEW_STATUTE', 'PRECEDENT', 'ACADEMIC')),
    linked_course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
    added_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    published_at TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS user_news_bookmarks (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    article_id INTEGER NOT NULL REFERENCES news_articles(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (user_id, article_id)
);

CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_id INTEGER NOT NULL REFERENCES document_chunks(id) ON DELETE CASCADE,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    question_type TEXT NOT NULL
        CHECK (question_type IN ('MCQ', 'TRUE_FALSE', 'FLASHCARD', 'CASE_STUDY')),
    difficulty TEXT NOT NULL DEFAULT 'MEDIUM'
        CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL DEFAULT '[]',
    correct_answer TEXT NOT NULL,
    explanation TEXT NOT NULL,
    key_terms_json TEXT NOT NULL DEFAULT '[]',
    verbatim_quote TEXT NOT NULL,
    citation_label TEXT NOT NULL,
    generated_by TEXT NOT NULL DEFAULT 'LOCAL',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS user_question_stats (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    attempts_count INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    last_wrong_at TEXT,
    last_answered_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS flashcard_states (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    interval_days INTEGER NOT NULL DEFAULT 0,
    repetitions INTEGER NOT NULL DEFAULT 0,
    next_review_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    last_reviewed_at TEXT,
    PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS exam_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'EXAM' CHECK (mode IN ('PRACTICE', 'EXAM', 'RETRY_WRONG')),
    scope_doc_ids_json TEXT NOT NULL DEFAULT '[]',
    question_ids_json TEXT NOT NULL DEFAULT '[]',
    total_questions INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 900,
    time_spent_seconds INTEGER NOT NULL DEFAULT 0,
    score_scale_10 REAL NOT NULL DEFAULT 0.0,
    topic_breakdown_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
    started_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    completed_at TEXT
);

CREATE TABLE IF NOT EXISTS exam_answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    user_choice TEXT NOT NULL DEFAULT '',
    user_reasoning TEXT NOT NULL DEFAULT '',
    score_earned REAL NOT NULL DEFAULT 0.0,
    is_correct INTEGER NOT NULL DEFAULT 0,
    matched_terms_json TEXT NOT NULL DEFAULT '[]',
    answered_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    UNIQUE(session_id, question_id)
);

CREATE TABLE IF NOT EXISTS study_activity_logs (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_date TEXT NOT NULL,
    minutes_studied INTEGER NOT NULL DEFAULT 0,
    questions_practiced INTEGER NOT NULL DEFAULT 0,
    docs_added INTEGER NOT NULL DEFAULT 0,
    exams_completed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, activity_date)
);

CREATE INDEX IF NOT EXISTS idx_docs_course ON documents(course_id);
CREATE INDEX IF NOT EXISTS idx_docs_hash ON documents(file_hash);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_questions_doc ON questions(document_id);
CREATE INDEX IF NOT EXISTS idx_user_qstats_wrong ON user_question_stats(user_id, wrong_count DESC);
CREATE INDEX IF NOT EXISTS idx_news_topic ON news_articles(topic_tag, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_team_activity_time ON team_activities(created_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS global_search_fts USING fts5(
    entity_type UNINDEXED,
    entity_id UNINDEXED,
    parent_id UNINDEXED,
    title,
    subtitle,
    body,
    tokenize = 'unicode61 remove_diacritics 2'
);
"""


def get_connection(db_path: Path | str | None = None) -> sqlite3.Connection:
    target = Path(db_path) if db_path else DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 10000;")
    return conn


@contextmanager
def db_session(db_path: Path | str | None = None) -> Iterator[sqlite3.Connection]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path | str | None = None) -> None:
    with db_session(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        # Bổ sung cột mới an toàn nếu nâng cấp từ DB cũ
        existing_doc_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(documents)").fetchall()
        }
        if "ai_analysis_json" not in existing_doc_cols:
            conn.execute("ALTER TABLE documents ADD COLUMN ai_analysis_json TEXT NOT NULL DEFAULT ''")

        existing_q_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(questions)").fetchall()
        }
        if "generated_by" not in existing_q_cols:
            conn.execute("ALTER TABLE questions ADD COLUMN generated_by TEXT NOT NULL DEFAULT 'LOCAL'")

        defaults = {
            "group_name": "Không Gian Ôn Thi Ngành Luật – LexStudy VN",
            "group_notice": "Chào mừng nhóm học tập! Hãy tạo hồ sơ thành viên và tải lên tài liệu đầu tiên để Gemini AI hỗ trợ phân tích & tạo bộ đề trắc nghiệm dài.",
            "gemini_api_key": "",
            "gemini_model": DEFAULT_GEMINI_MODEL,
            "group_passcode_hash": "",
            "last_news_sync": "",
        }
        for k, v in defaults.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (k, v),
            )


def log_team_activity(
    conn: sqlite3.Connection,
    user_id: int | None,
    action_type: str,
    target_title: str,
    detail: str = "",
    entity_type: str = "",
    entity_id: int | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO team_activities (user_id, action_type, target_title, detail, entity_type, entity_id)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (user_id, action_type, target_title, detail, entity_type, entity_id),
    )


def rebuild_search_index(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM global_search_fts;")

    conn.execute(
        """
        INSERT INTO global_search_fts (entity_type, entity_id, parent_id, title, subtitle, body)
        SELECT 'COURSE', CAST(id AS TEXT), '', name, code, description
        FROM courses;
        """
    )

    conn.execute(
        """
        INSERT INTO global_search_fts (entity_type, entity_id, parent_id, title, subtitle, body)
        SELECT 'DOCUMENT', CAST(d.id AS TEXT), CAST(d.course_id AS TEXT),
               d.title,
               CASE WHEN d.doc_number != '' THEN d.doc_number || ' • ' || c.name ELSE c.name END,
               d.issuer_or_author || ' ' || d.summary
        FROM documents d
        JOIN courses c ON c.id = d.course_id;
        """
    )

    conn.execute(
        """
        INSERT INTO global_search_fts (entity_type, entity_id, parent_id, title, subtitle, body)
        SELECT 'CHUNK', CAST(ch.id AS TEXT), CAST(ch.document_id AS TEXT),
               ch.citation_label || ' — ' || d.title,
               ch.heading,
               ch.content
        FROM document_chunks ch
        JOIN documents d ON d.id = ch.document_id;
        """
    )

    conn.execute(
        """
        INSERT INTO global_search_fts (entity_type, entity_id, parent_id, title, subtitle, body)
        SELECT 'NEWS', CAST(id AS TEXT), '', title, source_name, summary
        FROM news_articles;
        """
    )

    conn.execute(
        """
        INSERT INTO global_search_fts (entity_type, entity_id, parent_id, title, subtitle, body)
        SELECT 'QUESTION', CAST(q.id AS TEXT), CAST(q.document_id AS TEXT),
               q.prompt, q.citation_label || ' • ' || d.title, q.explanation
        FROM questions q
        JOIN documents d ON d.id = q.document_id;
        """
    )
