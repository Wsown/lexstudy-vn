/* ==========================================================================
   LEXSTUDY VN — ĐIỀU PHỐI ỨNG DỤNG, HỒ SƠ THẬT, GEMINI AI & TÌM KIẾM FTS5
   ========================================================================== */

import {
  apiFetch,
  closeModal,
  escapeHtml,
  getActiveUserId,
  getSavedTheme,
  initialsOf,
  openModal,
  saveTheme,
  setActiveUserId,
  showToast,
} from "./api.js";
import { renderDashboardView } from "./views/dashboard.js";
import { renderMaterialsView } from "./views/materials.js";
import { renderNewsView } from "./views/news.js";
import { renderStudyView } from "./views/study.js";

let currentZone = "dashboard";
let cachedUsersPayload = null;
let searchDebounceTimer = null;

async function refreshHeaderAndGroupState() {
  const data = await apiFetch("/api/users");
  cachedUsersPayload = data;

  const activeId = Number(getActiveUserId());
  const me = data.members.find((m) => m.id === activeId) || data.members[0] || null;
  if (me && String(me.id) !== String(activeId)) {
    setActiveUserId(me.id);
  }

  // Cập nhật trạng thái Gemini AI trên Topbar
  const aiLabel = document.getElementById("aiStatusLabel");
  if (aiLabel) {
    aiLabel.textContent = data.ai_status?.has_key
      ? `Gemini Sẵn sàng`
      : `Cài đặt Gemini AI`;
  }

  // Cập nhật Topbar thành viên
  const avatarEl = document.getElementById("topUserAvatar");
  const nameEl = document.getElementById("topUserName");
  const streakEl = document.getElementById("topStreakCount");
  if (me) {
    avatarEl.textContent = initialsOf(me.display_name);
    avatarEl.style.background = me.avatar_color;
    nameEl.textContent = me.display_name;
    streakEl.textContent = String(me.streak_days || 0);
  } else {
    avatarEl.textContent = "+";
    avatarEl.style.background = "#0D9488";
    nameEl.textContent = "Tạo hồ sơ của bạn";
    streakEl.textContent = "0";
  }

  // Cập nhật Khối Nhóm Học Tập ở Sidebar
  const onlineCount = data.members.filter((m) => m.is_online).length;
  document.getElementById("sidebarMemberCount").textContent =
    data.members.length === 0
      ? "Chưa có thành viên nào"
      : `${data.members.length} thành viên (${onlineCount} online)`;

  const displayShareUrl =
    window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1"
      ? window.location.origin
      : data.server_info.lan_url;
  document.getElementById("lanUrlText").textContent = displayShareUrl;

  const strip = document.getElementById("sidebarAvatarStrip");
  if (data.members.length === 0) {
    strip.innerHTML = `<span style="font-size:12px; color:var(--text-muted);">Hãy tạo hồ sơ đầu tiên để bắt đầu!</span>`;
  } else {
    strip.innerHTML = data.members
      .map(
        (m) => `
        <span
          class="avatar-circle ${m.is_online ? "online" : ""}"
          style="background:${escapeHtml(m.avatar_color)}; cursor:pointer; outline:${m.id === me?.id ? "2px solid var(--text-primary)" : "none"};"
          title="${escapeHtml(m.display_name)} • Đóng góp ${m.docs_contributed} tài liệu"
          data-switch-uid="${m.id}"
        >
          ${escapeHtml(initialsOf(m.display_name))}
        </span>
      `
      )
      .join("");

    strip.querySelectorAll("[data-switch-uid]").forEach((badge) => {
      badge.addEventListener("click", () => {
        const targetId = Number(badge.dataset.switchUid);
        const targetMember = data.members.find((x) => x.id === targetId);
        if (targetMember) switchMemberProfile(targetMember);
      });
    });
  }

  return data;
}

async function switchMemberProfile(member) {
  if (member.has_pin) {
    const pin = window.prompt(`Nhập mã PIN cá nhân của ${member.display_name}:`);
    if (pin === null) return;
    try {
      await apiFetch("/api/users/verify-pin", {
        method: "POST",
        body: { user_id: member.id, pin },
      });
    } catch (err) {
      showToast(err.message, true);
      return;
    }
  }
  setActiveUserId(member.id);
  closeModal();
  showToast(`Đang học với hồ sơ của ${member.display_name}!`);
  await refreshHeaderAndGroupState();
  await navigateToZone(currentZone);
}

export function openGroupMembersModal(forceOnboarding = false) {
  if (!cachedUsersPayload) return;
  const { members, avatar_palette, server_info } = cachedUsersPayload;
  const activeId = Number(getActiveUserId());
  const isFirstAdmin = members.length === 0;

  const body = openModal(
    isFirstAdmin
      ? "🌿 Chào mừng! Tạo Hồ Sơ Quản Trị Viên Đầu Tiên"
      : `Nhóm Học Tập (${members.length}/${server_info.max_members} thành viên)`,
    `
    <div style="background:var(--bg-subtle); padding:12px 14px; border-radius:12px; margin-bottom:16px; font-size:13px;">
      ${
        isFirstAdmin
          ? `<div><strong>Kho tài liệu đang sạch 100%:</strong> Chưa có tài liệu mẫu hay người đóng góp ảo nào. Bạn hãy tạo hồ sơ của mình trước, sau đó tải lên giáo trình / văn bản luật và gửi link cho các bạn trong nhóm nhé!</div>`
          : `<div><strong>🌐 Link chia sẻ cho nhóm:</strong> <code>${escapeHtml(window.location.origin.includes("localhost") ? server_info.lan_url : window.location.origin)}</code></div>
             <div style="color:var(--text-secondary); margin-top:4px;">Mọi thành viên dùng chung kho tài liệu & ngân hàng câu hỏi; điểm số và Streak tách riêng cho từng bạn.</div>`
      }
    </div>

    ${
      members.length > 0
        ? `<h4 style="margin:0 0 8px;">Chọn hồ sơ của bạn:</h4>
           <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:10px; margin-bottom:18px;">
             ${members
               .map(
                 (m) => `
               <button
                 type="button"
                 class="panel-card member-pick-btn"
                 data-uid="${m.id}"
                 style="padding:12px; display:flex; align-items:center; gap:10px; cursor:pointer; text-align:left; border-color:${m.id === activeId ? "var(--accent-primary)" : "var(--border-subtle)"};"
               >
                 <span class="avatar-circle ${m.is_online ? "online" : ""}" style="background:${escapeHtml(m.avatar_color)}; width:36px; height:36px;">
                   ${escapeHtml(initialsOf(m.display_name))}
                 </span>
                 <div>
                   <div style="font-weight:700; font-size:14px;">${escapeHtml(m.display_name)} ${m.has_pin ? "🔒" : ""}</div>
                   <div style="font-size:11.5px; color:var(--text-muted);">
                     🔥 ${m.streak_days} ngày • ${m.docs_contributed} tài liệu • TB ${m.avg_score || "—"}
                   </div>
                 </div>
               </button>
             `
               )
               .join("")}
           </div>
           <hr style="border:none; border-top:1px solid var(--border-subtle); margin:16px 0;" />`
        : ""
    }

    <h4 style="margin:0 0 10px;">${isFirstAdmin ? "Nhập thông tin của bạn:" : "+ Tham gia Nhóm Học Tập"}</h4>
    <form id="joinGroupForm">
      <div class="form-grid">
        <div class="form-group">
          <label>Họ tên / Biệt danh *</label>
          <input type="text" name="display_name" placeholder="VD: Gia Linh..." required />
        </div>
        <div class="form-group">
          <label>Mã PIN cá nhân bảo vệ điểm thi (tùy chọn)</label>
          <input type="password" name="pin" maxlength="8" placeholder="Để trống nếu không cần khóa" />
        </div>
        ${
          server_info.has_group_passcode && !isFirstAdmin
            ? `<div class="form-group full">
                 <label>Mã tham gia nhóm (Do quản trị viên nhóm cung cấp) *</label>
                 <input type="password" name="group_passcode" placeholder="Nhập mật khẩu nhóm..." required />
               </div>`
            : ""
        }
        <div class="form-group">
          <label>Màu đại diện tươi mát</label>
          <select name="avatar_color">
            ${avatar_palette
              .map((hex, i) => `<option value="${hex}">Tông mát #${i + 1} (${hex})</option>`)
              .join("")}
          </select>
        </div>
        <div class="form-group">
          <label>Chỉ tiêu câu hỏi / ngày</label>
          <input type="number" name="daily_question_goal" value="20" min="5" max="150" />
        </div>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px;">
        ${forceOnboarding ? "" : `<button type="button" class="btn btn-outline" id="closeGroupModalBtn">Đóng</button>`}
        <button type="submit" class="btn btn-primary">${isFirstAdmin ? "Tạo hồ sơ Quản trị viên" : "Tạo hồ sơ & Vào học"}</button>
      </div>
    </form>
    `
  );

  body.querySelector("#closeGroupModalBtn")?.addEventListener("click", closeModal);
  body.querySelectorAll(".member-pick-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = members.find((x) => x.id === Number(btn.dataset.uid));
      if (m) switchMemberProfile(m);
    });
  });

  body.querySelector("#joinGroupForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const created = await apiFetch("/api/users", {
        method: "POST",
        body: Object.fromEntries(fd.entries()),
      });
      setActiveUserId(created.id);
      closeModal();
      showToast(`Chào mừng ${created.display_name}! Bạn đã sẵn sàng thêm nguồn tài liệu đầu tiên.`);
      await refreshHeaderAndGroupState();
      await navigateToZone(currentZone);
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

export async function openAiConfigModal() {
  const cfg = await apiFetch("/api/ai/config");
  const modelOptions = cfg.supported_models
    .map(
      (m) =>
        `<option value="${escapeHtml(m.id)}" ${cfg.model === m.id ? "selected" : ""}>${escapeHtml(m.label)}</option>`
    )
    .join("");

  const body = openModal(
    "🤖 Cấu hình Google Gemini AI & Bảo mật Server Công khai",
    `
    <form id="aiConfigForm">
      <div style="background:var(--bg-subtle); padding:12px 14px; border-radius:12px; margin-bottom:16px; font-size:13px;">
        <div><strong>Trạng thái khóa Gemini hiện tại:</strong> ${
          cfg.has_key
            ? `<span class="badge badge-active">Đã kết nối (${escapeHtml(cfg.masked_key)} • Nguồn: ${cfg.source})</span>`
            : `<span class="badge badge-amended">Chưa thiết lập khóa API</span>`
        }</div>
        <div style="color:var(--text-secondary); margin-top:6px;">
          Khi có khóa Gemini API, hệ thống sẽ <strong>phân tích chuyên sâu văn bản luật</strong> và biên soạn các <strong>câu hỏi trắc nghiệm dài dạng tình huống nhiều dữ kiện</strong> bám sát tài liệu của nhóm.
          Lấy khóa miễn phí tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" style="color:var(--accent-secondary); font-weight:600;">Google AI Studio ↗</a>.
        </div>
      </div>

      <div class="form-group">
        <label>Mô hình Gemini AI sử dụng</label>
        <select name="gemini_model">${modelOptions}</select>
      </div>

      <div class="form-group">
        <label>${cfg.source === "ENV" ? "Khóa đang lấy từ biến môi trường GEMINI_API_KEY trên Server" : "Nhập khóa Gemini API mới (Để trống nếu muốn giữ nguyên khóa cũ)"}</label>
        <input type="password" name="gemini_api_key" placeholder="AIzaSy..." ${cfg.source === "ENV" ? "disabled" : ""} />
      </div>

      <hr style="border:none; border-top:1px solid var(--border-subtle); margin:16px 0;" />

      <div class="form-group">
        <label>🛡 Mã tham gia nhóm khi mở Server công khai ra mạng ngoài (Tùy chọn)</label>
        <input type="password" name="group_passcode" placeholder="${cfg.has_group_passcode ? "Đang bật bảo vệ — nhập mới để đổi hoặc gõ __CLEAR__ để tắt" : "Đặt mật khẩu ngắn để người lạ trên Internet không tự ý vào nhóm"}" ${cfg.env_passcode_locked ? "disabled" : ""} />
        <small style="color:var(--text-muted);">Giúp nhóm dưới 10 người của bạn an toàn tuyệt đối khi deploy từ GitHub lên Render / Railway.</small>
      </div>

      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:12px;">
        <button type="button" class="btn btn-outline" id="cancelAiCfgBtn">Đóng</button>
        <button type="submit" class="btn btn-primary">Lưu cấu hình</button>
      </div>
    </form>
    `
  );

  body.querySelector("#cancelAiCfgBtn")?.addEventListener("click", closeModal);
  body.querySelector("#aiConfigForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = { gemini_model: fd.get("gemini_model") };
    const k = (fd.get("gemini_api_key") || "").toString().trim();
    if (k) payload.gemini_api_key = k;
    const gp = (fd.get("group_passcode") || "").toString().trim();
    if (gp) payload.group_passcode = gp;

    try {
      await apiFetch("/api/ai/config", { method: "PUT", body: payload });
      closeModal();
      showToast("Đã lưu cấu hình Gemini AI & Bảo mật nhóm!");
      await refreshHeaderAndGroupState();
      await navigateToZone(currentZone);
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

/* ======================== ĐIỀU HƯỚNG 4 PHÂN KHU ======================== */
const navCallbacks = {
  navigate: (zone, params = {}) => navigateToZone(zone, params),
  refreshHeader: () => refreshHeaderAndGroupState(),
  openAiConfig: () => openAiConfigModal(),
  openMemberModal: () => openGroupMembersModal(false),
};

async function navigateToZone(zone, params = {}) {
  currentZone = zone;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.zone === zone);
  });
  document.getElementById("sidebar")?.classList.remove("open");

  const container = document.getElementById("viewContainer");
  try {
    if (zone === "dashboard") {
      await renderDashboardView(container, navCallbacks);
    } else if (zone === "materials") {
      await renderMaterialsView(container, navCallbacks, params);
    } else if (zone === "news") {
      await renderNewsView(container, navCallbacks, params);
    } else if (zone === "study") {
      await renderStudyView(container, navCallbacks, params);
    }
  } catch (err) {
    container.innerHTML = `<div class="panel-card" style="color:#ef4444;">Lỗi tải phân khu: ${escapeHtml(err.message)}</div>`;
  }
}

/* ======================== TÌM KIẾM TOÀN CỤC (GLOBAL FTS5 SEARCH) ======================== */
function setupGlobalSearch() {
  const input = document.getElementById("globalSearchInput");
  const dropdown = document.getElementById("searchDropdown");

  const typeLabelMap = {
    COURSE: "Môn học",
    DOCUMENT: "Tài liệu",
    CHUNK: "Điều khoản",
    NEWS: "Tin pháp lý",
    QUESTION: "Câu hỏi",
  };

  input.addEventListener("input", () => {
    clearTimeout(searchDebounceTimer);
    const q = input.value.trim();
    if (q.length < 2) {
      dropdown.classList.add("hidden");
      return;
    }
    searchDebounceTimer = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/search?q=${encodeURIComponent(q)}`);
        if (!res.results.length) {
          dropdown.innerHTML = `<div style="padding:12px; color:var(--text-muted); font-size:13.5px;">Không tìm thấy kết quả nào khớp với "${escapeHtml(q)}".</div>`;
        } else {
          dropdown.innerHTML = res.results
            .map(
              (item, idx) => `
              <div class="search-hit" data-idx="${idx}">
                <div style="display:flex; align-items:center; gap:8px;">
                  <span class="badge badge-mint">${typeLabelMap[item.entity_type] || item.entity_type}</span>
                  <strong style="font-size:13.5px;">${escapeHtml(item.title)}</strong>
                </div>
                <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(item.subtitle || "")}</div>
                ${item.snippet_html ? `<div style="font-size:12.5px; color:var(--text-secondary);">${item.snippet_html}</div>` : ""}
              </div>
            `
            )
            .join("");

          dropdown.querySelectorAll(".search-hit").forEach((el) => {
            el.addEventListener("click", () => {
              const hit = res.results[Number(el.dataset.idx)];
              dropdown.classList.add("hidden");
              input.value = "";
              if (hit.entity_type === "DOCUMENT") {
                navigateToZone("materials", { readDocId: hit.entity_id });
              } else if (hit.entity_type === "CHUNK") {
                navigateToZone("materials", { readDocId: hit.parent_id, focusChunkId: hit.entity_id });
              } else if (hit.entity_type === "COURSE") {
                navigateToZone("materials", { resetReader: true });
              } else if (hit.entity_type === "NEWS") {
                navigateToZone("news");
              } else {
                navigateToZone("study", { tab: "bank" });
              }
            });
          });
        }
        dropdown.classList.remove("hidden");
      } catch (err) {
        console.error(err);
      }
    }, 220);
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

/* ======================== KHỞI CHẠY ỨNG DỤNG ======================== */
async function initApp() {
  const initialTheme = getSavedTheme();
  saveTheme(initialTheme);
  document.getElementById("themeIcon").textContent = initialTheme === "dark" ? "☀️" : "🌙";

  document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
    const next = getSavedTheme() === "dark" ? "light" : "dark";
    saveTheme(next);
    document.getElementById("themeIcon").textContent = next === "dark" ? "☀️" : "🌙";
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      navigateToZone(btn.dataset.zone, { resetReader: true });
    });
  });

  document.getElementById("mobileMenuBtn")?.addEventListener("click", () => {
    document.getElementById("sidebar")?.classList.toggle("open");
  });

  document.getElementById("modalCloseBtn")?.addEventListener("click", closeModal);
  document.getElementById("modalBackdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "modalBackdrop") closeModal();
  });

  document.getElementById("currentUserBtn")?.addEventListener("click", () => openGroupMembersModal(false));
  document.getElementById("openGroupModalBtn")?.addEventListener("click", () => openGroupMembersModal(false));
  document.getElementById("aiConfigBtn")?.addEventListener("click", openAiConfigModal);

  document.getElementById("copyLanBtn")?.addEventListener("click", async () => {
    const txt = document.getElementById("lanUrlText")?.textContent || "";
    try {
      await navigator.clipboard.writeText(txt);
      showToast(`Đã sao chép địa chỉ ${txt} để gửi cho nhóm!`);
    } catch {
      showToast(`Địa chỉ truy cập nhóm: ${txt}`);
    }
  });

  setupGlobalSearch();
  const usersInfo = await refreshHeaderAndGroupState();
  await navigateToZone("dashboard");

  // Nếu hệ thống hoàn toàn mới chưa có thành viên nào, mở lời mời tạo hồ sơ đầu tiên
  if (usersInfo.members.length === 0) {
    openGroupMembersModal(true);
  }
}

initApp();
