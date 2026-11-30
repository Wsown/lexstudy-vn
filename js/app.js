/* ==========================================================================
   LEXSTUDY VN — ĐIỀU PHỐI ỨNG DỤNG THUẦN HTML & JAVASCRIPT (CHẠY GITHUB PAGES)
   ========================================================================== */

import {
  computeStreak,
  createMemberProfile,
  exportGroupPackJson,
  getCloudSyncUrl,
  getCurrentUser,
  getGeminiConfig,
  getSavedTheme,
  importGroupPackJson,
  loadState,
  pullFromCloudShared,
  pushToCloudShared,
   runGlobalSearch,
  saveGeminiConfig,
  saveTheme,
  setActiveUserId,
  setCloudSyncUrl,
} from "./db.js";
import { SUPPORTED_GEMINI_MODELS } from "./gemini.js";
import {
  closeModal,
  escapeHtml,
  initialsOf,
  MEMBER_AVATAR_COLORS,
  openModal,
  showToast,
} from "./utils.js";
import { renderDashboardView } from "./views/dashboard.js";
import { renderMaterialsView } from "./views/materials.js";
import { renderNewsView } from "./views/news.js";
import { renderStudyView } from "./views/study.js";

let currentZone = "dashboard";

async function refreshHeader() {
  const state = await loadState();
  const me = getCurrentUser();
  const aiCfg = getGeminiConfig();

  document.getElementById("aiStatusLabel").textContent = aiCfg.hasKey
    ? "Gemini Sẵn sàng"
    : "Cài đặt Gemini AI";

  const avatarEl = document.getElementById("topUserAvatar");
  const nameEl = document.getElementById("topUserName");
  const streakEl = document.getElementById("topStreakCount");

  if (me) {
    avatarEl.textContent = initialsOf(me.displayName);
    avatarEl.style.background = me.avatarColor;
    nameEl.textContent = me.displayName;
    streakEl.textContent = String(computeStreak(me.id));
  } else {
    avatarEl.textContent = "+";
    avatarEl.style.background = "#0D9488";
    nameEl.textContent = "Tạo hồ sơ";
    streakEl.textContent = "0";
  }

  document.getElementById("sidebarMemberCount").textContent =
    state.users.length === 0
      ? "Chưa có thành viên"
      : `${state.users.length} thành viên nhóm`;

  const strip = document.getElementById("sidebarAvatarStrip");
  if (!state.users.length) {
    strip.innerHTML = `<span style="font-size:12px; color:var(--text-muted);">Bấm Hồ sơ thành viên để bắt đầu</span>`;
  } else {
    strip.innerHTML = state.users
      .map(
        (u) => `
      <span
        class="avatar-circle"
        style="background:${escapeHtml(u.avatarColor)}; cursor:pointer; outline:${u.id === me?.id ? "2px solid var(--text-primary)" : "none"};"
        title="${escapeHtml(u.displayName)}"
        data-uid="${u.id}"
      >${escapeHtml(initialsOf(u.displayName))}</span>`
      )
      .join("");

    strip.querySelectorAll("[data-uid]").forEach((el) => {
      el.addEventListener("click", () => {
        setActiveUserId(Number(el.dataset.uid));
        refreshHeader();
        navigate(currentZone);
      });
    });
  }
}

function openMemberModal(forceOnboarding = false) {
  loadState().then((state) => {
    const me = getCurrentUser();
    const isFirst = state.users.length === 0;

    const body = openModal(
      isFirst ? "🌿 Chào mừng! Tạo Hồ Sơ Đầu Tiên Của Bạn" : "Hồ Sơ Thành Viên Nhóm Học Tập",
      `
      ${
        state.users.length > 0
          ? `<h4 style="margin:0 0 8px;">Chuyển nhanh thành viên:</h4>
             <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:8px; margin-bottom:16px;">
               ${state.users
                 .map(
                   (u) => `
                 <button type="button" class="panel-card pick-u-btn" data-id="${u.id}" style="padding:10px 12px; display:flex; align-items:center; gap:10px; cursor:pointer; border-color:${u.id === me?.id ? "var(--accent-primary)" : "var(--border-subtle)"};">
                   <span class="avatar-circle" style="background:${escapeHtml(u.avatarColor)}">${escapeHtml(initialsOf(u.displayName))}</span>
                   <strong>${escapeHtml(u.displayName)}</strong>
                 </button>`
                 )
                 .join("")}
             </div>
             <hr style="border:none; border-top:1px solid var(--border-subtle); margin:14px 0;" />`
          : ""
      }
      <h4 style="margin:0 0 10px;">${isFirst ? "Nhập tên của bạn để bắt đầu:" : "+ Thêm bạn mới"}</h4>
      <form id="newMemberForm">
        <div class="form-grid">
          <div class="form-group">
            <label>Họ tên / Biệt danh *</label>
            <input type="text" name="displayName" placeholder="VD: Gia Linh..." required />
          </div>
          <div class="form-group">
            <label>Màu đại diện</label>
            <select name="avatarColor">
              ${MEMBER_AVATAR_COLORS.map((hex, i) => `<option value="${hex}">Tông mát #${i + 1} (${hex})</option>`).join("")}
            </select>
          </div>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:10px;">
          ${forceOnboarding ? "" : `<button type="button" class="btn btn-outline" id="closeMemBtn">Đóng</button>`}
          <button type="submit" class="btn btn-primary">Lưu & Bắt đầu học</button>
        </div>
      </form>`
    );

    body.querySelector("#closeMemBtn")?.addEventListener("click", closeModal);
    body.querySelectorAll(".pick-u-btn").forEach((b) => {
      b.addEventListener("click", () => {
        setActiveUserId(Number(b.dataset.id));
        closeModal();
        refreshHeader();
        navigate(currentZone);
      });
    });

    body.querySelector("#newMemberForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const u = await createMemberProfile({
          displayName: fd.get("displayName"),
          avatarColor: fd.get("avatarColor"),
        });
        closeModal();
        showToast(`Chào mừng ${u.displayName}!`);
        await refreshHeader();
        await navigate(currentZone);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });
}

function openAiModal() {
  const cfg = getGeminiConfig();
  const body = openModal(
    "🤖 Kết nối Google Gemini AI (Chạy trực tiếp trên JavaScript)",
    `
    <form id="aiCfgForm">
      <div style="background:var(--bg-subtle); padding:12px 14px; border-radius:12px; margin-bottom:14px; font-size:13px;">
        <div><strong>Trạng thái:</strong> ${cfg.hasKey ? `<span class="badge badge-active">Đã lưu khóa (${escapeHtml(cfg.maskedKey)})</span>` : `<span class="badge badge-amended">Chưa nhập khóa API</span>`}</div>
        <div style="color:var(--text-secondary); margin-top:5px;">
          Khóa API chỉ lưu riêng trên trình duyệt của bạn (<code>localStorage</code>), không bao giờ bị đẩy lên GitHub. Lấy khóa miễn phí tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" style="color:var(--accent-secondary); font-weight:600;">Google AI Studio ↗</a>.
        </div>
      </div>

      <div class="form-group">
        <label>Mô hình Gemini sử dụng</label>
        <select name="model">
          ${SUPPORTED_GEMINI_MODELS.map((m) => `<option value="${m.id}" ${cfg.model === m.id ? "selected" : ""}>${escapeHtml(m.label)}</option>`).join("")}
        </select>
      </div>

      <div class="form-group">
        <label>Dán khóa Gemini API (gõ __CLEAR__ nếu muốn xóa khóa cũ)</label>
        <input type="password" name="apiKey" placeholder="AIzaSy..." />
      </div>

      <div style="display:flex; justify-content:flex-end; gap:10px;">
        <button type="button" class="btn btn-outline" id="cancelAi">Đóng</button>
        <button type="submit" class="btn btn-primary">Lưu cấu hình AI</button>
      </div>
    </form>`
  );

  body.querySelector("#cancelAi")?.addEventListener("click", closeModal);
  body.querySelector("#aiCfgForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    saveGeminiConfig({
      apiKey: String(fd.get("apiKey") || ""),
      model: String(fd.get("model") || "gemini-3.8-flash"),
    });
    closeModal();
    showToast("Đã lưu cấu hình Gemini AI!");
    refreshHeader();
    navigate(currentZone);
  });
}

function openSyncModal() {
  const cloudUrl = getCloudSyncUrl();
  const shareInvite = cloudUrl
    ? `${window.location.origin}${window.location.pathname}?cloud=${encodeURIComponent(cloudUrl)}`
    : `${window.location.origin}${window.location.pathname}`;

  const body = openModal(
    "☁️ Chia sẻ & Đồng bộ Kho Tài Liệu Nhóm (<10 người mọi mạng)",
    `
    <div style="background:var(--bg-subtle); padding:12px 14px; border-radius:12px; margin-bottom:16px; font-size:13px;">
      Vì trang web chạy <strong>100% bằng HTML + JavaScript trên GitHub Pages</strong> (không cần treo máy chủ Python), bạn có <strong>2 cách cực dễ</strong> để cả nhóm cùng góp tài liệu chung:
    </div>

    <h4 style="margin:0 0 8px;">Cách 1: Xuất / Nhập nhanh Gói Học Tập (.json) qua Zalo / Messenger</h4>
    <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:18px;">
      <button type="button" class="btn btn-primary btn-sm" id="exportPackBtn">📤 Tải xuống Gói tài liệu nhóm (.json)</button>
      <label class="btn btn-soft btn-sm" style="cursor:pointer;">
        📥 Nhập Gói tài liệu bạn bè gửi
        <input type="file" id="importPackInput" accept=".json" style="display:none;" />
      </label>
    </div>

    <hr style="border:none; border-top:1px solid var(--border-subtle); margin:16px 0;" />

    <h4 style="margin:0 0 8px;">Cách 2: Đồng bộ Đám mây Tự động Thời gian thực (Firebase Realtime DB miễn phí)</h4>
    <form id="cloudSyncForm">
      <div class="form-group">
        <label>URL Firebase Realtime Database của nhóm (tùy chọn)</label>
        <input type="url" name="cloudUrl" value="${escapeHtml(cloudUrl)}" placeholder="https://ten-nhom-default-rtdb.asia-southeast1.firebasedatabase.app" />
        <small style="color:var(--text-muted);">Khi dán URL này, mọi tài liệu thành viên tải lên sẽ tự động đồng bộ trực tiếp sang máy các bạn khác!</small>
      </div>
      ${
        cloudUrl
          ? `<div class="form-group">
              <label>Link mời bạn bè vào thẳng phòng đồng bộ này:</label>
              <input type="text" readonly value="${escapeHtml(shareInvite)}" onclick="this.select()" />
            </div>`
          : ""
      }
      <div style="display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap;">
        <button type="button" class="btn btn-soft btn-sm" id="pullCloudNowBtn">🔄 Kéo dữ liệu nhóm về ngay</button>
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-outline" id="closeSyncBtn">Đóng</button>
          <button type="submit" class="btn btn-primary">Lưu & Đồng bộ lên mây</button>
        </div>
      </div>
    </form>`
  );

  body.querySelector("#closeSyncBtn")?.addEventListener("click", closeModal);

  body.querySelector("#exportPackBtn")?.addEventListener("click", () => {
    const jsonStr = exportGroupPackJson();
    const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `LexStudy_NhomHocTap_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast("Đã xuất gói tài liệu nhóm (.json)!");
  });

  body.querySelector("#importPackInput")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const txt = await f.text();
      const res = await importGroupPackJson(txt);
      closeModal();
      showToast(`Đã gộp ${res.docsCount} tài liệu & ${res.questionsCount} câu hỏi từ gói nhóm!`);
      navigate(currentZone);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  body.querySelector("#pullCloudNowBtn")?.addEventListener("click", async () => {
    const ok = await pullFromCloudShared();
    showToast(ok ? "Đã kéo dữ liệu mới nhất từ đám mây nhóm!" : "Chưa có dữ liệu trên đám mây hoặc URL chưa đúng.", !ok);
    if (ok) navigate(currentZone);
  });

  body.querySelector("#cloudSyncForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const url = String(fd.get("cloudUrl") || "").trim();
    setCloudSyncUrl(url);
    if (url) {
      const ok = await pushToCloudShared();
      showToast(ok ? "Đã kết nối & đẩy kho chung lên đám mây!" : "Đã lưu URL, kiểm tra quyền Read/Write của Firebase nếu chưa đồng bộ.", !ok);
    } else {
      showToast("Đã tắt đồng bộ đám mây.");
    }
    closeModal();
    openSyncModal();
  });
}

const nav = {
  navigate: (zone, params = {}) => navigate(zone, params),
  refreshHeader: () => refreshHeader(),
  openMemberModal: () => openMemberModal(false),
  openAiModal: () => openAiModal(),
  openSyncModal: () => openSyncModal(),
};

async function navigate(zone, params = {}) {
  currentZone = zone;
  document.querySelectorAll(".nav-item").forEach((b) => {
    b.classList.toggle("active", b.dataset.zone === zone);
  });
  document.getElementById("sidebar")?.classList.remove("open");

  const container = document.getElementById("viewContainer");
  if (zone === "dashboard") await renderDashboardView(container, nav);
  else if (zone === "materials") await renderMaterialsView(container, nav, params);
  else if (zone === "news") await renderNewsView(container, nav);
  else if (zone === "study") await renderStudyView(container, nav, params);
}

function setupSearch() {
  const input = document.getElementById("globalSearchInput");
  const dropdown = document.getElementById("searchDropdown");
  const labels = { COURSE: "Môn học", DOCUMENT: "Tài liệu", SECTION: "Mục / Câu", QUESTION: "Câu hỏi", NEWS: "Tin tức" };

  input.addEventListener("input", () => {
    const q = input.value.trim();
    if (q.length < 2) {
      dropdown.classList.add("hidden");
      return;
    }
    const results = runGlobalSearch(q);
    if (!results.length) {
      dropdown.innerHTML = `<div style="padding:12px; color:var(--text-muted); font-size:13.5px;">Không tìm thấy kết quả cho "${escapeHtml(q)}".</div>`;
    } else {
      dropdown.innerHTML = results
        .map(
          (r, i) => `
        <div class="search-hit" data-idx="${i}">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="badge badge-mint">${labels[r.type] || r.type}</span>
            <strong style="font-size:13.5px;">${escapeHtml(r.title)}</strong>
          </div>
          <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(r.subtitle || "")}</div>
        </div>`
        )
        .join("");

      dropdown.querySelectorAll(".search-hit").forEach((el) => {
        el.addEventListener("click", () => {
          const hit = results[Number(el.dataset.idx)];
          dropdown.classList.add("hidden");
          input.value = "";
          if (hit.type === "DOCUMENT") navigate("materials", { readDocId: hit.id });
          else if (hit.type === "SECTION") navigate("materials", { readDocId: hit.docId, focusSecId: hit.id });
          else if (hit.type === "COURSE") navigate("materials", { resetReader: true });
          else if (hit.type === "NEWS") navigate("news");
          else navigate("study", { tab: "bank" });
        });
      });
    }
    dropdown.classList.remove("hidden");
  });

  document.addEventListener("click", (e) => {
    if (!document.getElementById("globalSearchWrap")?.contains(e.target)) {
      dropdown.classList.add("hidden");
    }
  });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      input.focus();
    }
    if (e.key === "Escape") {
      dropdown.classList.add("hidden");
      closeModal();
    }
  });
}

async function bootstrap() {
  const theme = getSavedTheme();
  saveTheme(theme);
  document.getElementById("themeIcon").textContent = theme === "dark" ? "☀️" : "🌙";

  document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
    const next = getSavedTheme() === "dark" ? "light" : "dark";
    saveTheme(next);
    document.getElementById("themeIcon").textContent = next === "dark" ? "☀️" : "🌙";
  });

  document.querySelectorAll(".nav-item").forEach((b) => {
    b.addEventListener("click", () => navigate(b.dataset.zone, { resetReader: true }));
  });

  document.getElementById("mobileMenuBtn")?.addEventListener("click", () => {
    document.getElementById("sidebar")?.classList.toggle("open");
  });

  document.getElementById("modalCloseBtn")?.addEventListener("click", closeModal);
  document.getElementById("modalBackdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "modalBackdrop") closeModal();
  });

  document.getElementById("currentUserBtn")?.addEventListener("click", () => openMemberModal(false));
  document.getElementById("openGroupModalBtn")?.addEventListener("click", () => openMemberModal(false));
  document.getElementById("aiConfigBtn")?.addEventListener("click", openAiModal);
  document.getElementById("openSyncModalBtn")?.addEventListener("click", openSyncModal);

  setupSearch();
  const state = await loadState();
  await refreshHeader();
  await navigate("dashboard");

  if (state.users.length === 0) {
    openMemberModal(true);
  }
}

bootstrap();
