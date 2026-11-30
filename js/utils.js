/* ==========================================================================
   TIỆN ÍCH CHUNG, CHUẨN HÓA TIẾNG VIỆT & DANH SÁCH TRẮNG NGUỒN PHÁP LÝ (PURE JS)
   ========================================================================== */

export const MEMBER_AVATAR_COLORS = [
  "#0D9488", // Mint Teal
  "#0284C7", // Sky Ocean
  "#10B981", // Fresh Emerald
  "#06B6D4", // Aqua Cyan
  "#3B82F6", // Clear Blue
  "#6366F1", // Breeze Indigo
  "#14B8A6", // Seafoam
  "#8B5CF6", // Cool Lavender
];

export const ALLOWED_LEGAL_DOMAINS = {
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
};

export const OFFICIAL_RSS_FEEDS = [
  {
    name: "Xây dựng Chính sách & Pháp luật (Chính phủ)",
    url: "https://xaydungchinhsach.chinhphu.vn/rss/chinh-sach-moi.rss",
    defaultTopic: "NEW_STATUTE",
  },
  {
    name: "Xây dựng Chính sách – Dự thảo văn bản",
    url: "https://xaydungchinhsach.chinhphu.vn/rss/du-thao.rss",
    defaultTopic: "DRAFT_LAW",
  },
  {
    name: "Báo Pháp luật Việt Nam – Pháp luật",
    url: "https://baophapluat.vn/rss/phap-luat-25.rss",
    defaultTopic: "NEW_STATUTE",
  },
  {
    name: "Tạp chí Tòa án nhân dân – Nghiên cứu & Án lệ",
    url: "https://tapchitoaan.vn/rss/nghien-cuu.rss",
    defaultTopic: "ACADEMIC",
  },
];

export function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function removeVietnameseTones(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export function normalizeSearchMatch(haystack, query) {
  const q = removeVietnameseTones(query).trim();
  if (!q) return false;
  const h = removeVietnameseTones(haystack);
  return q.split(/\s+/).every((tok) => h.includes(tok));
}

export function initialsOf(name) {
  const parts = String(name || "SV").trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export async function simpleHash(text) {
  const str = String(text || "");
  if (window.crypto?.subtle) {
    try {
      const buf = new TextEncoder().encode(str);
      const digest = await window.crypto.subtle.digest("SHA-256", buf);
      return [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 32);
    } catch {
      // Fallback bên dưới khi chạy giao thức file://
    }
  }
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export function extractWhitelistedDomain(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    let host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (ALLOWED_LEGAL_DOMAINS[host]) return host;
    for (const domain of Object.keys(ALLOWED_LEGAL_DOMAINS)) {
      if (host.endsWith("." + domain)) return domain;
    }
    return null;
  } catch {
    return null;
  }
}

export function canonicalizeUrl(rawUrl) {
  const u = new URL(String(rawUrl).trim());
  const dropPrefixes = ["utm_", "fbclid", "gclid", "zarsrc", "_ga"];
  for (const key of [...u.searchParams.keys()]) {
    if (dropPrefixes.some((p) => key.toLowerCase().startsWith(p))) {
      u.searchParams.delete(key);
    }
  }
  u.hash = "";
  return u.toString();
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
    NOTE: "Đề cương / Câu hỏi ôn tập",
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
  setTimeout(() => el.remove(), 4000);
}

export function openModal(title, htmlContent) {
  const backdrop = document.getElementById("modalBackdrop");
  document.getElementById("modalTitle").textContent = title;
  const bodyEl = document.getElementById("modalBody");
  bodyEl.innerHTML = htmlContent;
  backdrop.classList.remove("hidden");
  return bodyEl;
}

export function closeModal() {
  document.getElementById("modalBackdrop")?.classList.add("hidden");
}

export function nowIsoLocal() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function todayDateStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
