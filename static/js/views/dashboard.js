/* ==========================================================================
   PHÂN KHU 1: TRANG CHỦ, TIẾN ĐỘ CÁ NHÂN & HOẠT ĐỘNG NHÓM HỌC TẬP
   ========================================================================== */

import {
  apiFetch,
  docTypeLabel,
  escapeHtml,
  initialsOf,
  openModal,
  closeModal,
  showToast,
  statusBadgeHtml,
  topicBadgeHtml,
} from "../api.js";

export async function renderDashboardView(container, navCallbacks) {
  container.innerHTML = `<div class="panel-card">Đang tải bảng điều khiển học tập...</div>`;
  const data = await apiFetch("/api/dashboard");
  const { user, stats, in_progress_exam } = data;
  const pctGoal = Math.min(100, Math.round((stats.today_questions / Math.max(user.daily_question_goal, 1)) * 100));

  container.innerHTML = `
    <section class="hero-breeze">
      <div>
        <div style="font-size:12.5px; font-weight:600; text-transform:uppercase; letter-spacing:0.08em; opacity:0.9; margin-bottom:4px;">
          🌿 Không gian ôn thi chung • Xin chào ${escapeHtml(user.display_name)}!
        </div>
        <h1>${escapeHtml(user.exam_goal_title)}</h1>
        <p>${escapeHtml(data.group_notice || "Cùng các bạn đóng góp giáo trình, văn bản pháp luật & luyện đề bám sát nguồn.")}</p>
        <div style="margin-top:14px; max-width:440px;">
          <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:5px; font-weight:600;">
            <span>Mục tiêu hôm nay: ${stats.today_questions}/${user.daily_question_goal} câu (${pctGoal}%)</span>
            <span>Ngày thi dự kiến: ${escapeHtml(user.exam_goal_date)}</span>
          </div>
          <div class="progress-track" style="background:rgba(255,255,255,0.26);">
            <div class="progress-fill" style="width:${pctGoal}%; background:#ffffff;"></div>
          </div>
        </div>
      </div>

      <div class="hero-actions">
        <button class="btn btn-white" id="qaUploadDocBtn">+ Đóng góp tài liệu</button>
        <button class="btn btn-glass" id="qaQuickExamBtn">⚡ Tạo đề trắc nghiệm dài</button>
        <button class="btn btn-glass" id="qaOpenAiCfgBtn">🤖 ${data.ai_status?.has_key ? "Gemini AI Sẵn sàng" : "Kết nối Gemini AI"}</button>
        ${
          data.has_user
            ? `<button class="btn btn-glass" id="qaEditGoalBtn">🎯 Sửa mục tiêu</button>`
            : `<button class="btn btn-white" id="qaCreateFirstProfileBtn">👤 Tạo hồ sơ của bạn</button>`
        }
        ${
          in_progress_exam
            ? `<button class="btn btn-white" id="qaResumeExamBtn">▶ Tiếp tục: ${escapeHtml(in_progress_exam.title)}</button>`
            : ""
        }
      </div>
    </section>

    <section class="stats-grid">
      <div class="stat-card">
        <span class="stat-label">Môn học đã có tài liệu</span>
        <span class="stat-value">${stats.courses_studying} / ${stats.total_courses}</span>
        <span class="stat-sub">Cơ sở & Chuyên ngành Luật</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Kho tài liệu nhóm đã gom</span>
        <span class="stat-value">${stats.total_documents}</span>
        <span class="stat-sub">${stats.total_chunks} điều khoản/mục • ${stats.total_questions} câu hỏi</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Điểm TB kiểm tra gần nhất</span>
        <span class="stat-value">${stats.avg_recent_score ? stats.avg_recent_score.toFixed(2) : "—"}</span>
        <span class="stat-sub">${data.recent_exams.length ? `Trên ${data.recent_exams.length} đề đã hoàn thành` : "Hãy thử làm đề đầu tiên!"}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Chuỗi ngày học & Thẻ nhớ</span>
        <span class="stat-value">🔥 ${stats.streak_days} ngày</span>
        <span class="stat-sub">${stats.due_flashcards} thẻ Flashcard đến hạn ôn</span>
      </div>
    </section>

    <div class="grid-2col">
      <!-- CỘT TRÁI: TÀI LIỆU VỪA XEM & CÂU HỎI CẦN ÔN LẠI -->
      <div style="display:flex; flex-direction:column; gap:20px;">
        <section class="panel-card">
          <div class="panel-head">
            <h2>📖 Tài liệu vừa xem & Mới đóng góp</h2>
            <button class="btn btn-soft btn-sm" id="dashGoMaterialsBtn">Mở kho chung →</button>
          </div>
          ${
            data.recent_documents.length === 0
              ? `<p style="color:var(--text-muted); margin:0;">Chưa có tài liệu nào. Hãy tải lên tệp PDF/DOCX/TXT đầu tiên!</p>`
              : data.recent_documents
                  .map(
                    (d) => `
                <div class="list-item-row">
                  <div>
                    <div style="font-weight:600; color:var(--text-primary); cursor:pointer;" class="dash-open-doc" data-doc-id="${d.id}" data-chunk-id="${d.last_read_chunk_id || ""}">
                      ${escapeHtml(d.title)}
                    </div>
                    <div style="font-size:12.5px; color:var(--text-secondary); display:flex; flex-wrap:wrap; gap:8px; margin-top:4px; align-items:center;">
                      <span class="badge badge-sky">${escapeHtml(d.course_name)}</span>
                      <span>${escapeHtml(docTypeLabel(d.doc_type))}</span>
                      ${d.doc_number ? `<span>• ${escapeHtml(d.doc_number)}</span>` : ""}
                      ${d.contributor_name ? `<span>• Đóng góp: <strong>${escapeHtml(d.contributor_name)}</strong></span>` : ""}
                    </div>
                  </div>
                  <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
                    ${statusBadgeHtml(d.effective_status)}
                    <button class="btn btn-outline btn-sm dash-open-doc" data-doc-id="${d.id}" data-chunk-id="${d.last_read_chunk_id || ""}">Đọc tiếp</button>
                  </div>
                </div>
              `
                  )
                  .join("")
          }
        </section>

        <section class="panel-card">
          <div class="panel-head">
            <h2>🎯 Bộ câu hỏi cần ôn lại (Hay làm sai)</h2>
            ${
              data.wrong_questions.length > 0
                ? `<button class="btn btn-primary btn-sm" id="dashRetryWrongBtn">🔁 Làm lại ${data.wrong_questions.length} câu sai</button>`
                : ""
            }
          </div>
          ${
            data.wrong_questions.length === 0
              ? `<p style="color:var(--text-secondary); margin:0;">Tuyệt vời! Bạn chưa có câu hỏi nào bị sai tồn đọng. Hãy tạo đề thi thử để kiểm tra kiến thức nhé.</p>`
              : data.wrong_questions
                  .map(
                    (q) => `
                <div class="list-item-row">
                  <div>
                    <div style="font-size:14px; font-weight:500;">${escapeHtml(q.prompt.slice(0, 155))}${q.prompt.length > 155 ? "..." : ""}</div>
                    <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">
                      <span class="badge badge-mint">${escapeHtml(q.citation_label)}</span>
                      • ${escapeHtml(q.doc_title)}
                    </div>
                  </div>
                  <span class="badge badge-expired">Sai ${q.wrong_count} lần</span>
                </div>
              `
                  )
                  .join("")
          }
        </section>
      </div>

      <!-- CỘT PHẢI: TIN PHÁP LÝ MỚI & HOẠT ĐỘNG NHÓM -->
      <div style="display:flex; flex-direction:column; gap:20px;">
        <section class="panel-card">
          <div class="panel-head">
            <h2>⚖️ Tin pháp lý & Hiến pháp mới cập nhật</h2>
            <button class="btn btn-soft btn-sm" id="dashGoNewsBtn">Xem & Đồng bộ RSS →</button>
          </div>
          ${
            data.latest_news.length === 0
              ? `<p style="color:var(--text-secondary); margin:0;">Chưa có tin tức lưu đệm. Nhấn <strong>Xem & Đồng bộ RSS</strong> để kéo tin trực tiếp từ Cổng TTĐT Chính phủ, Báo Pháp luật VN & Tạp chí TAND.</p>`
              : data.latest_news
                  .map(
                    (n) => `
            <div class="list-item-row">
              <div>
                <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
                  ${topicBadgeHtml(n.topic_tag)}
                  <span style="font-size:12px; font-weight:600; color:var(--accent-secondary);">${escapeHtml(n.source_name)}</span>
                </div>
                <a href="${escapeHtml(n.canonical_url)}" target="_blank" rel="noopener" style="font-weight:600; color:var(--text-primary); text-decoration:none;">
                  ${escapeHtml(n.title)}
                </a>
                <div style="font-size:12px; color:var(--text-muted); margin-top:3px;">Cập nhật: ${escapeHtml(n.published_at.slice(0, 16))}</div>
              </div>
            </div>
          `
                  )
                  .join("")
          }
        </section>

        <section class="panel-card">
          <div class="panel-head">
            <h2>🤝 Hoạt động đóng góp của Nhóm học tập</h2>
            <span class="badge badge-mint">Kho chung trực tuyến</span>
          </div>
          ${
            data.team_activities.length === 0
              ? `<p style="color:var(--text-secondary); margin:0;">Chưa có hoạt động nào. Khi bạn hoặc các thành viên thật trong nhóm tham gia và tải tài liệu lên, lịch sử đóng góp sẽ hiển thị tại đây.</p>`
              : data.team_activities
                  .map(
                    (act) => `
            <div class="list-item-row" style="align-items:center;">
              <div style="display:flex; align-items:center; gap:10px;">
                <span class="avatar-circle" style="background:${escapeHtml(act.avatar_color || "#0D9488")}">
                  ${escapeHtml(initialsOf(act.user_name || "Nhóm"))}
                </span>
                <div>
                  <div style="font-size:13.5px;">
                    <strong>${escapeHtml(act.user_name || "Thành viên")}</strong> — ${escapeHtml(act.target_title)}
                  </div>
                  <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(act.detail)} • ${escapeHtml(act.created_at.slice(5, 16))}</div>
                </div>
              </div>
            </div>
          `
                  )
                  .join("")
          }
        </section>
      </div>
    </div>
  `;

  // Gắn sự kiện lối tắt nhanh
  container.querySelector("#qaUploadDocBtn")?.addEventListener("click", () => {
    navCallbacks.navigate("materials", { openUpload: true });
  });
  container.querySelector("#qaOpenAiCfgBtn")?.addEventListener("click", () => {
    navCallbacks.openAiConfig?.();
  });
  container.querySelector("#qaCreateFirstProfileBtn")?.addEventListener("click", () => {
    navCallbacks.openMemberModal?.();
  });
  container.querySelector("#qaQuickExamBtn")?.addEventListener("click", () => {
    navCallbacks.navigate("study", { tab: "builder" });
  });
  container.querySelector("#qaResumeExamBtn")?.addEventListener("click", () => {
    navCallbacks.navigate("study", { resumeSessionId: in_progress_exam.id });
  });
  container.querySelector("#dashGoMaterialsBtn")?.addEventListener("click", () => {
    navCallbacks.navigate("materials");
  });
  container.querySelector("#dashGoNewsBtn")?.addEventListener("click", () => {
    navCallbacks.navigate("news");
  });
  container.querySelector("#dashRetryWrongBtn")?.addEventListener("click", async () => {
    try {
      const session = await apiFetch("/api/exams", {
        method: "POST",
        body: {
          title: "Ôn lại các câu hay làm sai",
          mode: "RETRY_WRONG",
          question_count: 10,
          duration_minutes: 15,
        },
      });
      navCallbacks.navigate("study", { resumeSessionId: session.session_id });
    } catch (err) {
      showToast(err.message, true);
    }
  });

  container.querySelectorAll(".dash-open-doc").forEach((el) => {
    el.addEventListener("click", () => {
      const docId = Number(el.dataset.docId);
      const chunkId = el.dataset.chunkId ? Number(el.dataset.chunkId) : null;
      navCallbacks.navigate("materials", { readDocId: docId, focusChunkId: chunkId });
    });
  });

  container.querySelector("#qaEditGoalBtn")?.addEventListener("click", () => {
    const body = openModal(
      "Cập nhật Mục tiêu Ôn thi Cá nhân & Thông báo Nhóm",
      `
      <form id="goalEditForm">
        <div class="form-group">
          <label>Mục tiêu kỳ thi của bạn</label>
          <input type="text" name="exam_goal_title" value="${escapeHtml(user.exam_goal_title)}" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label>Ngày thi dự kiến</label>
            <input type="date" name="exam_goal_date" value="${escapeHtml(user.exam_goal_date)}" required />
          </div>
          <div class="form-group">
            <label>Số câu luyện mỗi ngày</label>
            <input type="number" name="daily_question_goal" min="5" max="200" value="${user.daily_question_goal}" required />
          </div>
        </div>
        <div class="form-group">
          <label>Ghi chú bảng tin chung cho cả nhóm học tập</label>
          <textarea name="group_notice">${escapeHtml(data.group_notice)}</textarea>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:8px;">
          <button type="button" class="btn btn-outline" id="cancelGoalBtn">Hủy</button>
          <button type="submit" class="btn btn-primary">Lưu cập nhật</button>
        </div>
      </form>
      `
    );
    body.querySelector("#cancelGoalBtn")?.addEventListener("click", closeModal);
    body.querySelector("#goalEditForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await apiFetch("/api/users/me", {
          method: "PUT",
          body: Object.fromEntries(fd.entries()),
        });
        closeModal();
        showToast("Đã lưu mục tiêu ôn thi!");
        await navCallbacks.refreshHeader();
        await renderDashboardView(container, navCallbacks);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });
}
