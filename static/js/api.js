/* ==========================================================================
   TẦNG GIAO TIẾP API, QUẢN LÝ PHIÊN THÀNH VIÊN & TIỆN ÍCH CHUNG
   ========================================================================== */

const STORAGE_USER_KEY = "lexstudy_active_user_id";
const STORAGE_THEME_KEY = "lexstudy_theme";

export function getActiveUserId() {
  return localStorage.getItem(STORAGE_USER_KEY) || "1";
}

export function setActiveUserId(uid) {
  localStorage.setItem(STORAGE_USER_KEY, String(uid));
}

export function getSavedTheme() {
  return localStorage.getItem(STORAGE_THEME_KEY) || "light";
}

export function saveTheme(theme) {
  localStorage.setItem(STORAGE_THEME_KEY, theme);
  document.documentElement.setAttribute("data-theme", theme);
}

export function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function initialsOf(name) {
  const parts = String(name || "SV").trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function statusBadgeHtml(status) {
  const map = {
    ACTIVE: ["badge-active", "● Còn hiệu lực"],
    AMENDED: ["badge-amended", "◐ Đã sửa đổi, bổ sung"],
    EXPIRED: ["badge-expired", "✕ Hết hiệu lực"],
  };
  const [cls, label] = map[status] || map.ACTIVE;
  return `<span class="badge ${cls}">${label}</span>`;
}

export function docTypeLabel(type) {
  const map = {
    STATUTE: "Văn bản QPPL",
    TEXTBOOK: "Giáo trình / Bài giảng",
    PRECEDENT: "Án lệ",
    NOTE: "Đề cương / Ghi chú nhóm",
  };
  return map[type] || type;
}

export function topicBadgeHtml(topic) {
  const map = {
    CONSTITUTION: ["badge-mint", "Hiến pháp"],
    DRAFT_LAW: ["badge-amended", "Dự thảo luật"],
    NEW_STATUTE: ["badge-active", "Văn bản mới"],
    PRECEDENT: ["badge-sky", "Án lệ"],
    ACADEMIC: ["badge-mint", "Bình luận học thuật"],
  };
  const [cls, label] = map[topic] || ["badge-sky", topic];
  return `<span class="badge ${cls}">${label}</span>`;
}

export function showToast(message, isError = false) {
  const stack = document.getElementById("toastStack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = `toast-item${isError ? " error" : ""}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3800);
}

export function openModal(title, htmlContent) {
  const backdrop = document.getElementById("modalBackdrop");
  const titleEl = document.getElementById("modalTitle");
  const bodyEl = document.getElementById("modalBody");
  titleEl.textContent = title;
  bodyEl.innerHTML = htmlContent;
  backdrop.classList.remove("hidden");
  return bodyEl;
}

export function closeModal() {
  document.getElementById("modalBackdrop")?.classList.add("hidden");
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Không thể đọc tệp đã chọn."));
    reader.readAsDataURL(file);
  });
}

export async function apiFetch(path, options = {}) {
  const headers = {
    "X-User-Id": getActiveUserId(),
    ...(options.headers || {}),
  };
  if (options.body && typeof options.body === "object" && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  const resp = await fetch(path, { ...options, headers });
  const payload = await resp.json().catch(() => ({ ok: false, error: "Phản hồi máy chủ không hợp lệ." }));
  if (!resp.ok || !payload.ok) {
    throw new Error(payload.error || `Lỗi HTTP ${resp.status}`);
  }
  return payload.data;
}
