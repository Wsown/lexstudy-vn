/* ==========================================================================
   CƠ SỞ DỮ LIỆU TRÌNH DUYỆT INDEXEDDB & ĐỒNG BỘ ĐÁM MÂY NHÓM HỌC TẬP (PURE JS)
   Khởi tạo sạch 100%: 0 tài liệu mẫu, 0 người đóng góp ảo, dung lượng lớn cho PDF/DOCX
   ========================================================================== */

import {
  ALLOWED_LEGAL_DOMAINS,
  canonicalizeUrl,
  extractWhitelistedDomain,
  MEMBER_AVATAR_COLORS,
  normalizeSearchMatch,
  nowIsoLocal,
  simpleHash,
  todayDateStr,
} from "./utils.js";

const DB_NAME = "LexStudyVN_PureJS_DB";
const DB_VERSION = 1;

const LS_ACTIVE_USER = "lexstudy_js_user_id";
const LS_THEME = "lexstudy_js_theme";
const LS_GEMINI_KEY = "lexstudy_js_gemini_key";
const LS_GEMINI_MODEL = "lexstudy_js_gemini_model";
const LS_CLOUD_SYNC_URL = "lexstudy_js_cloud_url";

export const DEFAULT_COURSES = [
  { id: 1, code: "LAW-THEORY", name: "Lý luận chung về Nhà nước & Pháp luật", category: "FOUNDATION", description: "Nguồn gốc, bản chất Nhà nước & Pháp luật, quy phạm pháp luật, quan hệ pháp luật.", targetScore: 8.5 },
  { id: 2, code: "LAW-CONST", name: "Luật Hiến pháp Việt Nam", category: "FOUNDATION", description: "Chế độ chính trị, quyền con người, quyền công dân, tổ chức bộ máy Nhà nước.", targetScore: 8.5 },
  { id: 3, code: "LAW-HIST", name: "Lịch sử Nhà nước và Pháp luật", category: "FOUNDATION", description: "Sự hình thành và phát triển Nhà nước & pháp luật Việt Nam và thế giới.", targetScore: 8.0 },
  { id: 4, code: "LAW-CIV", name: "Luật Dân sự", category: "SPECIALIZED", description: "Chủ thể, tài sản, giao dịch dân sự, thời hiệu, nghĩa vụ và hợp đồng.", targetScore: 8.5 },
  { id: 5, code: "LAW-CRIM", name: "Luật Hình sự", category: "SPECIALIZED", description: "Tội phạm, cấu thành tội phạm, đồng phạm, phòng vệ chính đáng và hình phạt.", targetScore: 8.5 },
  { id: 6, code: "LAW-ADMIN", name: "Luật Hành chính", category: "SPECIALIZED", description: "Quản lý hành chính nhà nước, công chức, xử lý vi phạm hành chính.", targetScore: 8.0 },
  { id: 7, code: "LAW-COMM", name: "Luật Thương mại & Doanh nghiệp", category: "SPECIALIZED", description: "Chủ thể kinh doanh, hợp đồng thương mại, giải quyết tranh chấp thương mại.", targetScore: 8.5 },
  { id: 8, code: "LAW-LABOR", name: "Luật Lao động", category: "SPECIALIZED", description: "Hợp đồng lao động, tiền lương, kỷ luật lao động và bảo hiểm xã hội.", targetScore: 8.0 },
  { id: 9, code: "LAW-LAND", name: "Luật Đất đai", category: "SPECIALIZED", description: "Quyền và nghĩa vụ người sử dụng đất, thu hồi, bồi thường và đăng ký đất đai.", targetScore: 8.5 },
  { id: 10, code: "LAW-PROC", name: "Tố tụng Dân sự & Hình sự", category: "SPECIALIZED", description: "Thẩm quyền Tòa án, chứng cứ và trình tự xét xử sơ thẩm, phúc thẩm.", targetScore: 8.5 },
];

function createEmptyState() {
  return {
    groupNotice: "Kho tài liệu học tập ngành Luật trên trình duyệt — tải lên đề cương, văn bản luật hoặc đồng bộ gói học tập cùng nhóm!",
    users: [], // Không tạo sẵn người đóng góp ảo
    courses: [...DEFAULT_COURSES],
    documents: [], // Không tạo sẵn tài liệu mẫu
    annotations: [],
    news: [],
    bookmarks: {}, // { [userId]: [newsId, ...] }
    docProgress: {}, // { [`${userId}_${docId}`]: { lastSectionId, openedAt } }
    questions: [],
    questionStats: {}, // { [`${userId}_${qId}`]: { attempts, correct, wrong, lastWrongAt } }
    flashcardStates: {}, // { [`${userId}_${qId}`]: { ease, interval, reps, nextReviewAt } }
    examSessions: [],
    activityLogs: {}, // { [`${userId}_${dateStr}`]: { questions, docs, exams, minutes } }
    teamActivities: [],
    lastNewsSync: "",
  };
}

let memoryState = null;
let idbPromise = null;

function openIdb() {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) {
        db.createObjectStore("kv");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return idbPromise;
}

export async function loadState() {
  if (memoryState) return memoryState;
  try {
    const db = await openIdb();
    const saved = await new Promise((resolve) => {
      const tx = db.transaction("kv", "readonly");
      const req = tx.objectStore("kv").get("app_state");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    memoryState = saved ? { ...createEmptyState(), ...saved } : createEmptyState();
  } catch {
    memoryState = createEmptyState();
  }

  // Tự động nhận diện link mời phòng học đám mây (?cloud=...)
  const params = new URLSearchParams(window.location.search);
  const cloudParam = params.get("cloud");
  if (cloudParam && cloudParam.startsWith("https://")) {
    setCloudSyncUrl(cloudParam);
  }
  if (getCloudSyncUrl()) {
    await pullFromCloudShared().catch(() => {});
  }
  return memoryState;
}

export async function saveState(pushCloud = true) {
  if (!memoryState) return;
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(memoryState, "app_state");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("IndexedDB save warning:", err);
  }
  if (pushCloud && getCloudSyncUrl()) {
    pushToCloudShared().catch(() => {});
  }
}

/* ======================== CÀI ĐẶT CÁ NHÂN & GEMINI KEY ======================== */
export function getActiveUserId() {
  return Number(localStorage.getItem(LS_ACTIVE_USER) || "0");
}

export function setActiveUserId(id) {
  localStorage.setItem(LS_ACTIVE_USER, String(id));
}

export function getSavedTheme() {
  return localStorage.getItem(LS_THEME) || "light";
}

export function saveTheme(theme) {
  localStorage.setItem(LS_THEME, theme);
  document.documentElement.setAttribute("data-theme", theme);
}

export function getGeminiConfig() {
  const key = (localStorage.getItem(LS_GEMINI_KEY) || "").trim();
  const model = localStorage.getItem(LS_GEMINI_MODEL) || "gemini-3.8-flash";
  const masked = key.length > 8 ? `${key.slice(0, 4)}••••••••${key.slice(-4)}` : "";
  return { apiKey: key, hasKey: Boolean(key), maskedKey: masked, model };
}

export function saveGeminiConfig({ apiKey, model }) {
  if (apiKey !== undefined) {
    if (apiKey === "__CLEAR__") localStorage.removeItem(LS_GEMINI_KEY);
    else if (apiKey.trim()) localStorage.setItem(LS_GEMINI_KEY, apiKey.trim());
  }
  if (model) localStorage.setItem(LS_GEMINI_MODEL, model);
}

export function getCloudSyncUrl() {
  return (localStorage.getItem(LS_CLOUD_SYNC_URL) || "").trim().replace(/\/+$/, "");
}

export function setCloudSyncUrl(url) {
  const clean = (url || "").trim().replace(/\/+$/, "");
  if (!clean) localStorage.removeItem(LS_CLOUD_SYNC_URL);
  else localStorage.setItem(LS_CLOUD_SYNC_URL, clean);
}

/* ======================== ĐỒNG BỘ NHÓM HỌC TẬP (FIREBASE REST / FILE JSON) ======================== */
export async function pushToCloudShared() {
  const base = getCloudSyncUrl();
  if (!base || !memoryState) return false;
  const endpoint = base.endsWith(".json") ? base : `${base}/lexstudy_shared.json`;
  const sharedPayload = {
    updatedAt: nowIsoLocal(),
    groupNotice: memoryState.groupNotice,
    users: memoryState.users,
    courses: memoryState.courses,
    documents: memoryState.documents,
    annotations: memoryState.annotations.filter((a) => a.isShared),
    news: memoryState.news,
    questions: memoryState.questions,
    teamActivities: memoryState.teamActivities.slice(0, 25),
  };
  const resp = await fetch(endpoint, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sharedPayload),
  });
  return resp.ok;
}

export async function pullFromCloudShared() {
  const base = getCloudSyncUrl();
  if (!base) return false;
  const endpoint = base.endsWith(".json") ? base : `${base}/lexstudy_shared.json`;
  const resp = await fetch(endpoint);
  if (!resp.ok) return false;
  const remote = await resp.json();
  if (!remote || typeof remote !== "object") return false;

  if (!memoryState) memoryState = createEmptyState();
  mergeById(memoryState.users, remote.users || []);
  mergeById(memoryState.courses, remote.courses || []);
  mergeById(memoryState.documents, remote.documents || []);
  mergeById(memoryState.questions, remote.questions || []);
  mergeById(memoryState.news, remote.news || []);
  mergeById(memoryState.annotations, remote.annotations || []);
  if (remote.groupNotice) memoryState.groupNotice = remote.groupNotice;
  if (Array.isArray(remote.teamActivities) && remote.teamActivities.length > memoryState.teamActivities.length) {
    memoryState.teamActivities = remote.teamActivities;
  }
  await saveState(false);
  return true;
}

function mergeById(targetArr, incomingArr) {
  const map = new Map(targetArr.map((item) => [String(item.id), item]));
  for (const inc of incomingArr) {
    if (inc && inc.id !== undefined) {
      map.set(String(inc.id), inc);
    }
  }
  targetArr.length = 0;
  targetArr.push(...map.values());
}

export function exportGroupPackJson() {
  const pack = {
    app: "LexStudyVN-HTML-JS",
    exportedAt: nowIsoLocal(),
    courses: memoryState.courses,
    documents: memoryState.documents,
    annotations: memoryState.annotations.filter((a) => a.isShared),
    questions: memoryState.questions,
    news: memoryState.news,
  };
  return JSON.stringify(pack, null, 2);
}

export async function importGroupPackJson(rawJsonText) {
  const pack = JSON.parse(rawJsonText);
  if (!pack || !Array.isArray(pack.documents)) {
    throw new Error("Tệp gói học tập không đúng định dạng .json của LexStudy VN.");
  }
  mergeById(memoryState.courses, pack.courses || []);
  mergeById(memoryState.documents, pack.documents || []);
  mergeById(memoryState.questions, pack.questions || []);
  mergeById(memoryState.annotations, pack.annotations || []);
  mergeById(memoryState.news, pack.news || []);
  await saveState();
  return {
    docsCount: (pack.documents || []).length,
    questionsCount: (pack.questions || []).length,
  };
}

/* ======================== NGHIỆP VỤ THÀNH VIÊN & TIẾN ĐỘ ======================== */
export function getCurrentUser() {
  if (!memoryState || !memoryState.users.length) return null;
  const activeId = getActiveUserId();
  return memoryState.users.find((u) => u.id === activeId) || memoryState.users[0];
}

export async function createMemberProfile({ displayName, avatarColor, dailyQuestionGoal = 20, examGoalTitle }) {
  const state = await loadState();
  const cleanName = String(displayName || "").trim();
  if (cleanName.length < 2) throw new Error("Tên thành viên cần ít nhất 2 ký tự.");

  const nextId = state.users.reduce((m, u) => Math.max(m, Number(u.id) || 0), 0) + 1;
  const user = {
    id: nextId,
    displayName: cleanName,
    avatarColor: avatarColor || MEMBER_AVATAR_COLORS[(nextId - 1) % MEMBER_AVATAR_COLORS.length],
    role: state.users.length === 0 ? "ADMIN" : "MEMBER",
    examGoalTitle: examGoalTitle || "Ôn thi Học kỳ Ngành Luật",
    examGoalDate: "2027-01-20",
    dailyQuestionGoal: Number(dailyQuestionGoal) || 20,
    createdAt: nowIsoLocal(),
  };
  state.users.push(user);
  logTeamActivity(user.id, `${cleanName} đã tham gia nhóm học tập`, user.role === "ADMIN" ? "Quản trị viên khởi tạo" : "Thành viên mới");
  setActiveUserId(user.id);
  await saveState();
  return user;
}

export function logTeamActivity(userId, targetTitle, detail = "") {
  if (!memoryState) return;
  const u = memoryState.users.find((x) => x.id === userId);
  memoryState.teamActivities.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    userId,
    userName: u ? u.displayName : "Thành viên",
    avatarColor: u ? u.avatarColor : "#0D9488",
    targetTitle,
    detail,
    createdAt: nowIsoLocal(),
  });
  if (memoryState.teamActivities.length > 30) {
    memoryState.teamActivities.length = 30;
  }
}

export function recordDailyStudy(userId, { questions = 0, docs = 0, exams = 0, minutes = 1 }) {
  if (!memoryState || !userId) return;
  const key = `${userId}_${todayDateStr()}`;
  const cur = memoryState.activityLogs[key] || { questions: 0, docs: 0, exams: 0, minutes: 0 };
  cur.questions += questions;
  cur.docs += docs;
  cur.exams += exams;
  cur.minutes += minutes;
  memoryState.activityLogs[key] = cur;
}

export function computeStreak(userId) {
  if (!memoryState || !userId) return 0;
  let streak = 0;
  const d = new Date();
  for (let i = 0; i < 365; i++) {
    const pad = (n) => String(n).padStart(2, "0");
    const ds = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const log = memoryState.activityLogs[`${userId}_${ds}`];
    if (log && (log.questions > 0 || log.docs > 0 || log.exams > 0)) {
      streak++;
    } else if (i > 0) {
      break;
    }
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

/* ======================== TÌM KIẾM TOÀN CỤC TIẾNG VIỆT (CÓ DẤU & KHÔNG DẤU) ======================== */
export function runGlobalSearch(query) {
  if (!memoryState || String(query || "").trim().length < 2) return [];
  const hits = [];

  for (const c of memoryState.courses) {
    if (normalizeSearchMatch(`${c.name} ${c.code} ${c.description}`, query)) {
      hits.push({ type: "COURSE", id: c.id, title: c.name, subtitle: c.code, snippet: c.description });
    }
  }

  for (const d of memoryState.documents) {
    const course = memoryState.courses.find((c) => c.id === d.courseId);
    if (normalizeSearchMatch(`${d.title} ${d.docNumber} ${d.issuer}`, query)) {
      hits.push({
        type: "DOCUMENT",
        id: d.id,
        title: d.title,
        subtitle: `${d.docNumber ? d.docNumber + " • " : ""}${course?.name || ""}`,
        snippet: d.summary,
      });
    }
    for (const sec of d.sections || []) {
      if (normalizeSearchMatch(`${sec.shortLabel} ${sec.title} ${sec.rawContent}`, query)) {
        hits.push({
          type: "SECTION",
          id: sec.id,
          docId: d.id,
          title: `${sec.shortLabel}${sec.title ? ": " + sec.title : ""}`,
          subtitle: d.title,
          snippet: sec.rawContent.slice(0, 150) + "...",
        });
      }
    }
  }

  for (const q of memoryState.questions) {
    if (normalizeSearchMatch(`${q.prompt} ${q.explanation}`, query)) {
      hits.push({
        type: "QUESTION",
        id: q.id,
        title: q.prompt.slice(0, 110) + (q.prompt.length > 110 ? "..." : ""),
        subtitle: `${q.questionType} • Đối chiếu: ${q.citationLabel}`,
        snippet: q.explanation.slice(0, 130) + "...",
      });
    }
  }

  for (const n of memoryState.news) {
    if (normalizeSearchMatch(`${n.title} ${n.summary} ${n.sourceName}`, query)) {
      hits.push({ type: "NEWS", id: n.id, title: n.title, subtitle: n.sourceName, snippet: n.summary });
    }
  }

  return hits.slice(0, 24);
}

/* ======================== THÊM TIN PHÁP LÝ WHITELIST ======================== */
export async function addWhitelistedNewsItem({ title, url, summary = "", topicTag = "NEW_STATUTE", linkedCourseId = null }) {
  const domain = extractWhitelistedDomain(url);
  if (!domain) {
    throw new Error(
      "Liên kết không thuộc Danh sách trắng (Whitelist) các cổng Chính phủ, Quốc hội, TANDTC, Bộ Tư pháp và tạp chí Luật uy tín."
    );
  }
  const canon = canonicalizeUrl(url);
  const hash = await simpleHash(canon);
  if (memoryState.news.some((n) => n.urlHash === hash)) {
    return { deduplicated: true };
  }
  const item = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    title: title.trim(),
    summary: summary.trim(),
    canonicalUrl: canon,
    urlHash: hash,
    sourceDomain: domain,
    sourceName: ALLOWED_LEGAL_DOMAINS[domain],
    topicTag,
    linkedCourseId: linkedCourseId ? Number(linkedCourseId) : null,
    publishedAt: nowIsoLocal(),
  };
  memoryState.news.unshift(item);
  await saveState();
  return { deduplicated: false, item };
}
