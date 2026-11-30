/* ==========================================================================
   PHÂN KHU 3: TIN TỨC PHÁP LÝ & HIẾN PHÁP CHÍNH THỐNG (WHITELIST ONLY - PURE JS)
   ========================================================================== */

import {
  addWhitelistedNewsItem,
  getCurrentUser,
  loadState,
  saveState,
} from "../db.js";
import {
  ALLOWED_LEGAL_DOMAINS,
  closeModal,
  escapeHtml,
  extractWhitelistedDomain,
  OFFICIAL_RSS_FEEDS,
  openModal,
  showToast,
  topicBadgeHtml,
} from "../utils.js";

let newsFilter = { topic: "", domain: "", bookmarked: false };

function classifyTopicByTitle(title, fallback = "NEW_STATUTE") {
  const t = String(title || "").toLowerCase();
  if (t.includes("hiến pháp") || t.includes("quyền con người")) return "CONSTITUTION";
  if (t.includes("án lệ") || t.includes("giám đốc thẩm")) return "PRECEDENT";
  if (t.includes("dự thảo") || t.includes("lấy ý kiến")) return "DRAFT_LAW";
  if (t.includes("bình luận") || t.includes("nghiên cứu") || t.includes("trao đổi")) return "ACADEMIC";
  return fallback;
}

export async function renderNewsView(container) {
  const state = await loadState();
  const me = getCurrentUser();
  const uid = me ? me.id : 0;
  const myBookmarks = new Set(state.bookmarks[uid] || []);

  const articles = state.news.filter((n) => {
    if (newsFilter.topic && n.topicTag !== newsFilter.topic) return false;
    if (newsFilter.domain && n.sourceDomain !== newsFilter.domain) return false;
    if (newsFilter.bookmarked && !myBookmarks.has(n.id)) return false;
    return true;
  });

  const topics = [
    ["", "Tất cả"],
    ["CONSTITUTION", "Hiến pháp"],
    ["NEW_STATUTE", "Văn bản mới"],
    ["DRAFT_LAW", "Dự thảo luật"],
    ["PRECEDENT", "Án lệ"],
    ["ACADEMIC", "Bình luận học thuật"],
  ];

  container.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:14px; margin-bottom:18px;">
      <div>
        <h1 style="margin:0; font-size:22px;">⚖️ Bài Báo, Án Lệ & Tin Pháp Lý Chính Thống</h1>
        <p style="margin:4px 0 0; color:var(--text-secondary); font-size:14px;">
          Kiểm duyệt 100% theo Danh sách trắng (Cổng TTĐT Chính phủ, Quốc hội, TANDTC, Bộ Tư pháp, Tạp chí Nghiên cứu Lập pháp...).
        </p>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:10px;">
        <button class="btn btn-outline" id="showWhitelistBtn">🛡 Nguồn Whitelist (${Object.keys(ALLOWED_LEGAL_DOMAINS).length})</button>
        <button class="btn btn-soft" id="addNewsLinkBtn">+ Chia sẻ bài báo uy tín</button>
        <button class="btn btn-primary" id="syncRssJsBtn">🔄 Đồng bộ RSS chính thống</button>
      </div>
    </div>

    <div class="panel-card" style="padding:13px 18px; margin-bottom:18px; display:flex; flex-wrap:wrap; gap:10px; justify-content:space-between; align-items:center;">
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        ${topics
          .map(
            ([k, label]) => `
          <button class="btn btn-sm ${newsFilter.topic === k && !newsFilter.bookmarked ? "btn-primary" : "btn-outline"} topic-btn" data-t="${k}">
            ${label}
          </button>`
          )
          .join("")}
        <button class="btn btn-sm ${newsFilter.bookmarked ? "btn-primary" : "btn-soft"}" id="bmOnlyBtn">★ Đã lưu đọc sau</button>
      </div>
      <select id="domainSel" style="width:auto; max-width:280px;">
        <option value="">Tất cả nguồn phát hành</option>
        ${Object.entries(ALLOWED_LEGAL_DOMAINS)
          .map(
            ([dom, name]) =>
              `<option value="${dom}" ${newsFilter.domain === dom ? "selected" : ""}>${escapeHtml(name)} (${dom})</option>`
          )
          .join("")}
      </select>
    </div>

    ${
      articles.length === 0
        ? `<div class="panel-card" style="text-align:center; padding:42px 20px;">
            <h3 style="margin-top:0;">Chưa có bài viết nào trong danh sách</h3>
            <p style="color:var(--text-secondary);">Nhấn <strong>🔄 Đồng bộ RSS chính thống</strong> để tải tin mới hoặc chia sẻ link từ <code>chinhphu.vn</code>, <code>vbpl.vn</code>, <code>toaan.gov.vn</code>...</p>
          </div>`
        : `<div class="doc-grid">
            ${articles
              .map((a) => {
                const isBm = myBookmarks.has(a.id);
                const course = state.courses.find((c) => c.id === a.linkedCourseId);
                return `
                <article class="doc-card">
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    ${topicBadgeHtml(a.topicTag)}
                    <button class="btn-icon-mini bm-toggle" data-id="${a.id}" style="${isBm ? "background:var(--accent-primary); color:#fff;" : ""}">
                      ${isBm ? "★ Đã lưu" : "☆ Lưu"}
                    </button>
                  </div>
                  <a href="${escapeHtml(a.canonicalUrl)}" target="_blank" rel="noopener" style="font-size:16px; font-weight:700; color:var(--text-primary); text-decoration:none; line-height:1.45;">
                    ${escapeHtml(a.title)}
                  </a>
                  <p style="margin:0; font-size:13.5px; color:var(--text-secondary);">
                    ${escapeHtml(a.summary || "Xem toàn văn trên cổng thông tin chính thống.")}
                  </p>
                  <div class="doc-meta-table" style="margin-top:auto;">
                    <div><strong>Nguồn:</strong> ${escapeHtml(a.sourceName)} (<code>${escapeHtml(a.sourceDomain)}</code>)</div>
                    <div><strong>Cập nhật:</strong> ${escapeHtml(a.publishedAt)}${course ? ` • <strong>Môn:</strong> ${escapeHtml(course.name)}` : ""}</div>
                  </div>
                </article>`;
              })
              .join("")}
          </div>`
    }
  `;

  container.querySelectorAll(".topic-btn").forEach((b) => {
    b.addEventListener("click", () => {
      newsFilter.topic = b.dataset.t || "";
      newsFilter.bookmarked = false;
      renderNewsView(container);
    });
  });

  container.querySelector("#bmOnlyBtn")?.addEventListener("click", () => {
    newsFilter.bookmarked = !newsFilter.bookmarked;
    renderNewsView(container);
  });

  container.querySelector("#domainSel")?.addEventListener("change", (e) => {
    newsFilter.domain = e.target.value;
    renderNewsView(container);
  });

  container.querySelectorAll(".bm-toggle").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = Number(b.dataset.id);
      const list = state.bookmarks[uid] || [];
      state.bookmarks[uid] = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      await saveState(false);
      renderNewsView(container);
    });
  });

  container.querySelector("#showWhitelistBtn")?.addEventListener("click", () => {
    openModal(
      "Danh sách trắng (Whitelist) Nguồn Pháp lý Uy tín",
      `<div style="display:grid; gap:8px;">
        ${Object.entries(ALLOWED_LEGAL_DOMAINS)
          .map(
            ([dom, name]) => `
          <div style="display:flex; justify-content:space-between; padding:8px 12px; border-radius:8px; background:var(--bg-elevated); border:1px solid var(--border-subtle); font-size:13px;">
            <strong>${escapeHtml(name)}</strong>
            <code style="color:var(--accent-secondary);">${dom}</code>
          </div>`
          )
          .join("")}
      </div>`
    );
  });

  container.querySelector("#addNewsLinkBtn")?.addEventListener("click", () => {
    const courseOpts =
      `<option value="">-- Không gắn môn cụ thể --</option>` +
      state.courses.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
    const body = openModal(
      "Chia sẻ Bài báo / Văn bản từ Nguồn Chính thống",
      `
      <form id="shareNewsForm">
        <div class="form-group">
          <label>Liên kết bài viết gốc (Bắt buộc thuộc Whitelist) *</label>
          <input type="url" name="url" placeholder="https://chinhphu.vn/... hoặc https://vbpl.vn/..." required />
        </div>
        <div class="form-group">
          <label>Tiêu đề bài viết *</label>
          <input type="text" name="title" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label>Chủ đề</label>
            <select name="topicTag">
              <option value="NEW_STATUTE">Văn bản mới</option>
              <option value="CONSTITUTION">Hiến pháp</option>
              <option value="DRAFT_LAW">Dự thảo luật</option>
              <option value="PRECEDENT">Án lệ</option>
              <option value="ACADEMIC">Bình luận học thuật</option>
            </select>
          </div>
          <div class="form-group">
            <label>Đính kèm môn học</label>
            <select name="linkedCourseId">${courseOpts}</select>
          </div>
        </div>
        <div class="form-group">
          <label>Tóm tắt ngắn</label>
          <textarea name="summary" rows="3"></textarea>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:10px;">
          <button type="button" class="btn btn-outline" id="cancelN">Hủy</button>
          <button type="submit" class="btn btn-primary">Kiểm duyệt & Lưu</button>
        </div>
      </form>`
    );
    body.querySelector("#cancelN")?.addEventListener("click", closeModal);
    body.querySelector("#shareNewsForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await addWhitelistedNewsItem(Object.fromEntries(fd.entries()));
        closeModal();
        showToast("Đã thêm bài viết chính thống!");
        renderNewsView(container);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  container.querySelector("#syncRssJsBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Đang kéo RSS...";
    let added = 0;

    for (const feed of OFFICIAL_RSS_FEEDS) {
      try {
        const proxyUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`;
        const resp = await fetch(proxyUrl);
        if (!resp.ok) continue;
        const json = await resp.json();
        for (const item of (json.items || []).slice(0, 8)) {
          if (!extractWhitelistedDomain(item.link)) continue;
          const cleanDesc = String(item.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 280);
          const res = await addWhitelistedNewsItem({
            title: item.title,
            url: item.link,
            summary: cleanDesc,
            topicTag: classifyTopicByTitle(item.title, feed.defaultTopic),
          });
          if (!res.deduplicated) added++;
        }
      } catch {
        // Bỏ qua nếu mạng chặn proxy
      }
    }
    showToast(added > 0 ? `Đã đồng bộ thêm ${added} tin pháp lý mới!` : "Bản tin đã ở trạng thái mới nhất.");
    renderNewsView(container);
  });
}
