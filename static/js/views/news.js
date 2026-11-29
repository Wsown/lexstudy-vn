/* ==========================================================================
   PHÂN KHU 3: BÀI BÁO & BÀI VIẾT PHÁP LÝ (STRICT WHITELIST ONLY)
   ========================================================================== */

import {
  apiFetch,
  closeModal,
  escapeHtml,
  openModal,
  showToast,
  topicBadgeHtml,
} from "../api.js";

let newsState = {
  topic: "",
  domain: "",
  bookmarkedOnly: false,
};

export async function renderNewsView(container) {
  container.innerHTML = `<div class="panel-card">Đang tải bản tin pháp lý & Hiến pháp từ nguồn chính thống...</div>`;

  const qs = new URLSearchParams();
  if (newsState.topic) qs.set("topic", newsState.topic);
  if (newsState.domain) qs.set("domain", newsState.domain);
  if (newsState.bookmarkedOnly) qs.set("bookmarked", "1");

  const [newsData, courses] = await Promise.all([
    apiFetch(`/api/news?${qs.toString()}`),
    apiFetch("/api/courses"),
  ]);

  const topics = [
    ["", "Tất cả chủ đề"],
    ["CONSTITUTION", "Hiến pháp"],
    ["NEW_STATUTE", "Văn bản mới"],
    ["DRAFT_LAW", "Dự thảo luật"],
    ["PRECEDENT", "Án lệ"],
    ["ACADEMIC", "Bình luận học thuật"],
  ];

  container.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:14px; margin-bottom:18px;">
      <div>
        <h1 style="margin:0; font-size:22px;">⚖️ Bài Báo, Án Lệ & Tin Tức Hiến Pháp – Pháp Luật</h1>
        <p style="margin:4px 0 0; color:var(--text-secondary); font-size:14px;">
          Chỉ tiếp nhận từ <strong>Danh sách trắng (Whitelist)</strong> gồm các cổng Chính phủ, Quốc hội, Bộ Tư pháp, TANDTC, VKSNDTC và tạp chí học thuật uy tín.
          ${newsData.last_news_sync ? `<span>• Đồng bộ gần nhất: <strong>${escapeHtml(newsData.last_news_sync)}</strong></span>` : ""}
        </p>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:10px;">
        <button class="btn btn-outline" id="viewWhitelistBtn">🛡 Xem nguồn Whitelist (${newsData.whitelisted_sources.length})</button>
        <button class="btn btn-soft" id="shareArticleBtn">+ Chia sẻ bài báo uy tín</button>
        <button class="btn btn-primary" id="syncNewsNowBtn">🔄 Đồng bộ RSS ngay</button>
      </div>
    </div>

    <div class="panel-card" style="padding:14px 18px; margin-bottom:20px; display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between;">
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        ${topics
          .map(
            ([code, label]) => `
          <button class="btn btn-sm ${newsState.topic === code && !newsState.bookmarkedOnly ? "btn-primary" : "btn-outline"} topic-filter-btn" data-topic="${code}">
            ${label}
          </button>
        `
          )
          .join("")}
        <button class="btn btn-sm ${newsState.bookmarkedOnly ? "btn-primary" : "btn-soft"}" id="bookmarkFilterBtn">
          ★ Đọc sau của tôi
        </button>
      </div>

      <select id="domainFilterSelect" style="width:auto; max-width:290px;">
        <option value="">Tất cả cơ quan / tạp chí phát hành</option>
        ${newsData.whitelisted_sources
          .map(
            (s) => `
          <option value="${escapeHtml(s.domain)}" ${newsState.domain === s.domain ? "selected" : ""}>
            ${escapeHtml(s.name)} (${escapeHtml(s.domain)})
          </option>
        `
          )
          .join("")}
      </select>
    </div>

    ${
      newsData.articles.length === 0
        ? `<div class="panel-card" style="text-align:center; padding:40px 20px;">
            <h3 style="margin-top:0;">Chưa có bài viết nào khớp bộ lọc hiện tại</h3>
            <p style="color:var(--text-secondary);">Hãy thử bỏ lọc hoặc nhấn <strong>Đồng bộ RSS ngay</strong> để cập nhật tin mới.</p>
          </div>`
        : `<div class="doc-grid">
            ${newsData.articles
              .map(
                (art) => `
              <article class="doc-card">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                  ${topicBadgeHtml(art.topic_tag)}
                  <button class="btn-icon-mini toggle-bm-btn" data-id="${art.id}" style="${art.is_bookmarked ? "background:var(--accent-primary); color:#fff;" : ""}">
                    ${art.is_bookmarked ? "★ Đã lưu" : "☆ Lưu đọc sau"}
                  </button>
                </div>

                <a href="${escapeHtml(art.canonical_url)}" target="_blank" rel="noopener" style="font-size:16px; font-weight:700; color:var(--text-primary); text-decoration:none; line-height:1.45;">
                  ${escapeHtml(art.title)}
                </a>

                <p style="margin:0; font-size:13.5px; color:var(--text-secondary); line-height:1.6;">
                  ${escapeHtml(art.summary || "Xem toàn văn bài viết gốc trên cổng thông tin chính thống.")}
                </p>

                <div class="doc-meta-table" style="margin-top:auto;">
                  <div><strong>Nguồn phát hành:</strong> ${escapeHtml(art.source_name)} (<code>${escapeHtml(art.source_domain)}</code>)</div>
                  <div><strong>Thời gian:</strong> ${escapeHtml(art.published_at.slice(0, 16))}${art.course_name ? ` • <strong>Môn gắn kèm:</strong> ${escapeHtml(art.course_name)}` : ""}</div>
                </div>

                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; padding-top:6px; border-top:1px solid var(--border-subtle);">
                  <a href="${escapeHtml(art.canonical_url)}" target="_blank" rel="noopener" class="btn btn-soft btn-sm">
                    Đọc bài gốc ↗
                  </a>
                  <button class="btn btn-outline btn-sm attach-course-btn" data-id="${art.id}" data-cid="${art.linked_course_id || ""}">
                    📎 Đính kèm môn học
                  </button>
                </div>
              </article>
            `
              )
              .join("")}
          </div>`
    }
  `;

  container.querySelectorAll(".topic-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      newsState.topic = btn.dataset.topic || "";
      newsState.bookmarkedOnly = false;
      renderNewsView(container);
    });
  });

  container.querySelector("#bookmarkFilterBtn")?.addEventListener("click", () => {
    newsState.bookmarkedOnly = !newsState.bookmarkedOnly;
    renderNewsView(container);
  });

  container.querySelector("#domainFilterSelect")?.addEventListener("change", (e) => {
    newsState.domain = e.target.value;
    renderNewsView(container);
  });

  container.querySelector("#syncNewsNowBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Đang đồng bộ...";
    try {
      const res = await apiFetch("/api/news/sync", { method: "POST" });
      showToast(
        res.inserted_count > 0
          ? `Đã cập nhật thêm ${res.inserted_count} bài viết mới từ nguồn chính thống!`
          : "Kho bản tin đã ở trạng thái mới nhất (đã khử trùng lặp URL)."
      );
      await renderNewsView(container);
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
      btn.textContent = "🔄 Đồng bộ RSS ngay";
    }
  });

  container.querySelector("#viewWhitelistBtn")?.addEventListener("click", () => {
    openModal(
      "Danh sách trắng (Whitelist) Nguồn Pháp lý & Học thuật được kiểm duyệt",
      `
      <p style="font-size:13.5px; color:var(--text-secondary); margin-top:0;">
        Để bảo đảm tính chính xác pháp lý, hệ thống tự động từ chối mọi bài viết nằm ngoài danh sách cơ quan Nhà nước và tạp chí khoa học sau:
      </p>
      <div style="display:grid; gap:8px;">
        ${newsData.whitelisted_sources
          .map(
            (s) => `
          <div style="display:flex; justify-content:space-between; padding:8px 12px; border-radius:8px; background:var(--bg-elevated); border:1px solid var(--border-subtle); font-size:13px;">
            <strong>${escapeHtml(s.name)}</strong>
            <code style="color:var(--accent-secondary);">${escapeHtml(s.domain)}</code>
          </div>
        `
          )
          .join("")}
      </div>
      `
    );
  });

  container.querySelector("#shareArticleBtn")?.addEventListener("click", () => {
    const courseOpts =
      `<option value="">-- Không gắn môn cụ thể --</option>` +
      courses.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");

    const body = openModal(
      "Chia sẻ Bài báo / Án lệ từ Nguồn Chính thống cho Nhóm",
      `
      <form id="shareNewsForm">
        <div class="form-group">
          <label>Liên kết bài viết gốc (Bắt buộc thuộc tên miền Whitelist) *</label>
          <input type="url" name="url" placeholder="https://chinhphu.vn/... hoặc https://lapphap.vn/..." required />
        </div>
        <div class="form-group">
          <label>Tiêu đề bài báo / bình luận *</label>
          <input type="text" name="title" placeholder="Nhập tiêu đề bài viết..." required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label>Chủ đề pháp lý</label>
            <select name="topic_tag">
              <option value="NEW_STATUTE">Văn bản mới</option>
              <option value="CONSTITUTION">Hiến pháp</option>
              <option value="DRAFT_LAW">Dự thảo luật</option>
              <option value="PRECEDENT">Án lệ</option>
              <option value="ACADEMIC">Bình luận học thuật</option>
            </select>
          </div>
          <div class="form-group">
            <label>Đính kèm môn học</label>
            <select name="linked_course_id">${courseOpts}</select>
          </div>
        </div>
        <div class="form-group">
          <label>Tóm tắt nội dung chính</label>
          <textarea name="summary" rows="3" placeholder="Tóm tắt ngắn gọn điểm mới pháp lý cho các bạn trong nhóm..."></textarea>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:10px;">
          <button type="button" class="btn btn-outline" id="cancelShareNewsBtn">Hủy</button>
          <button type="submit" class="btn btn-primary">Kiểm duyệt & Chia sẻ</button>
        </div>
      </form>
      `
    );
    body.querySelector("#cancelShareNewsBtn")?.addEventListener("click", closeModal);
    body.querySelector("#shareNewsForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await apiFetch("/api/news", {
          method: "POST",
          body: Object.fromEntries(fd.entries()),
        });
        closeModal();
        showToast(
          res.deduplicated
            ? "Bài viết này đã có sẵn trong bản tin nhóm!"
            : `Đã chia sẻ bài viết từ ${res.source_name}!`
        );
        renderNewsView(container);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  container.querySelectorAll(".toggle-bm-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await apiFetch(`/api/news/${btn.dataset.id}/bookmark`, { method: "POST" });
      renderNewsView(container);
    });
  });

  container.querySelectorAll(".attach-course-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const artId = Number(btn.dataset.id);
      const curCid = btn.dataset.cid || "";
      const opts =
        `<option value="">-- Bỏ đính kèm môn học --</option>` +
        courses
          .map(
            (c) =>
              `<option value="${c.id}" ${String(c.id) === String(curCid) ? "selected" : ""}>${escapeHtml(c.name)}</option>`
          )
          .join("");

      const body = openModal(
        "Đính kèm Bài báo Pháp lý vào Môn học",
        `
        <form id="attachCourseForm">
          <div class="form-group">
            <label>Chọn môn học liên quan</label>
            <select name="course_id">${opts}</select>
          </div>
          <label style="display:flex; align-items:center; gap:8px; font-size:13.5px; margin-bottom:16px; cursor:pointer;">
            <input type="checkbox" name="convert_to_study_note" />
            <span>Đồng thời lưu tóm tắt bài viết này thành 1 Tài liệu ghi chú trong môn học để đưa vào ôn thi</span>
          </label>
          <div style="display:flex; justify-content:flex-end; gap:10px;">
            <button type="button" class="btn btn-outline" id="cancelAttachBtn">Hủy</button>
            <button type="submit" class="btn btn-primary">Lưu liên kết</button>
          </div>
        </form>
        `
      );
      body.querySelector("#cancelAttachBtn")?.addEventListener("click", closeModal);
      body.querySelector("#attachCourseForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        await apiFetch(`/api/news/${artId}/course`, {
          method: "PUT",
          body: {
            course_id: fd.get("course_id") || null,
            convert_to_study_note: fd.get("convert_to_study_note") === "on",
          },
        });
        closeModal();
        showToast("Đã cập nhật liên kết môn học!");
        renderNewsView(container);
      });
    });
  });
}
