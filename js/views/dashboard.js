/* ==========================================================================
   PHÂN KHU 1: TRANG CHỦ & TIẾN ĐỘ HỌC TẬP (PURE JAVASCRIPT)
   ========================================================================== */

import {
  computeStreak,
  getCurrentUser,
  getGeminiConfig,
  loadState,
  saveState,
} from "../db.js";
import {
  closeModal,
  docTypeLabel,
  escapeHtml,
  initialsOf,
  openModal,
  showToast,
  statusBadgeHtml,
  todayDateStr,
  topicBadgeHtml,
} from "../utils.js";

export async function renderDashboardView(container, nav) {
  const state = await loadState();
  const me = getCurrentUser();
  const uid = me ? me.id : 0;
  const aiCfg = getGeminiConfig();

  const coursesWithDocs = new Set(state.documents.map((d) => d.courseId)).size;
  const totalSections = state.documents.reduce((s, d) => s + (d.sections?.length || 0), 0);

  const myExams = state.examSessions
    .filter((ex) => ex.userId === uid && ex.status === "COMPLETED")
    .sort((a, b) => b.id - a.id);
  const recentExams = myExams.slice(0, 5);
  const avgScore = recentExams.length
    ? (recentExams.reduce((s, e) => s + e.scoreScale10, 0) / recentExams.length).toFixed(2)
    : "—";

  const inProgressExam = state.examSessions.find(
    (ex) => ex.userId === uid && ex.status === "IN_PROGRESS"
  );

  const todayLog = state.activityLogs[`${uid}_${todayDateStr()}`] || { questions: 0 };
  const dailyGoal = me ? me.dailyQuestionGoal : 20;
  const pctGoal = Math.min(100, Math.round((todayLog.questions / Math.max(dailyGoal, 1)) * 100));

  const wrongQuestions = state.questions.filter((q) => {
    const st = state.questionStats[`${uid}_${q.id}`];
    return st && st.wrong > 0;
  });

  const dueFlashcards = state.questions.filter((q) => {
    if (q.questionType !== "FLASHCARD") return false;
    const fs = state.flashcardStates[`${uid}_${q.id}`];
    return !fs || new Date(fs.nextReviewAt) <= new Date();
  }).length;

  const recentDocs = [...state.documents]
    .sort((a, b) => {
      const pa = state.docProgress[`${uid}_${a.id}`]?.openedAt || a.createdAt;
      const pb = state.docProgress[`${uid}_${b.id}`]?.openedAt || b.createdAt;
      return pb.localeCompare(pa);
    })
    .slice(0, 5);

  container.innerHTML = `
    <section class="hero-breeze">
      <div>
        <div style="font-size:12.5px; font-weight:600; text-transform:uppercase; letter-spacing:0.08em; opacity:0.92; margin-bottom:4px;">
          🌿 Không gian ôn thi Ngành Luật (HTML & JS) • ${me ? `Xin chào ${escapeHtml(me.displayName)}!` : "Chào mừng bạn mới!"}
        </div>
        <h1>${escapeHtml(me ? me.examGoalTitle : "Khởi tạo không gian ôn luyện Ngành Luật")}</h1>
        <p>${escapeHtml(state.groupNotice)}</p>
        <div style="margin-top:14px; max-width:430px;">
          <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:5px; font-weight:600;">
            <span>Hôm nay: ${todayLog.questions}/${dailyGoal} câu (${pctGoal}%)</span>
            <span>Ngày thi: ${escapeHtml(me ? me.examGoalDate : "2027-01-20")}</span>
          </div>
          <div class="progress-track" style="background:rgba(255,255,255,0.26);">
            <div class="progress-fill" style="width:${pctGoal}%; background:#ffffff;"></div>
          </div>
        </div>
      </div>

      <div class="hero-actions">
        <button class="btn btn-white" id="qaUploadBtn">+ Tải lên tài liệu</button>
        <button class="btn btn-glass" id="qaExamBtn">⚡ Tạo đề thi trực tiếp</button>
        <button class="btn btn-glass" id="qaAiBtn">🤖 ${aiCfg.hasKey ? "Gemini Sẵn sàng" : "Kết nối Gemini AI"}</button>
        ${
          me
            ? `<button class="btn btn-glass" id="qaGoalBtn">🎯 Sửa mục tiêu</button>`
            : `<button class="btn btn-white" id="qaCreateProfileBtn">👤 Tạo hồ sơ của bạn</button>`
        }
        ${
          inProgressExam
            ? `<button class="btn btn-white" id="qaResumeBtn">▶ Làm tiếp: ${escapeHtml(inProgressExam.title)}</button>`
            : ""
        }
      </div>
    </section>

    <section class="stats-grid">
      <div class="stat-card">
        <span class="stat-label">Môn học đã có tài liệu</span>
        <span class="stat-value">${coursesWithDocs} / ${state.courses.length}</span>
        <span class="stat-sub">Cơ sở & Chuyên ngành Luật</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Tài liệu đã nạp</span>
        <span class="stat-value">${state.documents.length}</span>
        <span class="stat-sub">${totalSections} câu/điều • ${state.questions.length} câu hỏi thi</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Điểm TB kiểm tra</span>
        <span class="stat-value">${avgScore}</span>
        <span class="stat-sub">${recentExams.length ? `Qua ${recentExams.length} đề gần nhất` : "Chưa có bài kiểm tra"}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Chuỗi ngày học & Flashcards</span>
        <span class="stat-value">🔥 ${computeStreak(uid)} ngày</span>
        <span class="stat-sub">${dueFlashcards} thẻ Flashcard cần ôn</span>
      </div>
    </section>

    <div class="grid-2col">
      <div style="display:flex; flex-direction:column; gap:20px;">
        <section class="panel-card">
          <div class="panel-head">
            <h2>📖 Tài liệu vừa xem & Mới tải lên</h2>
            <button class="btn btn-soft btn-sm" id="goMaterialsBtn">Mở kho tài liệu →</button>
          </div>
          ${
            recentDocs.length === 0
              ? `<p style="color:var(--text-secondary); margin:0;">Chưa có tài liệu nào. Hãy bấm <strong>+ Tải lên tài liệu</strong> để nạp tệp đề cương 35 câu của bạn!</p>`
              : recentDocs
                  .map((d) => {
                    const c = state.courses.find((x) => x.id === d.courseId);
                    const prog = state.docProgress[`${uid}_${d.id}`];
                    return `
                    <div class="list-item-row">
                      <div>
                        <div style="font-weight:600; cursor:pointer;" class="open-doc-shortcut" data-id="${d.id}" data-sec="${prog?.lastSectionId || ""}">
                          ${escapeHtml(d.title)}
                        </div>
                        <div style="font-size:12.5px; color:var(--text-secondary); margin-top:3px;">
                          <span class="badge badge-sky">${escapeHtml(c?.name || "Môn Luật")}</span>
                          • ${d.sections?.length || 0} mục gọn (${escapeHtml(docTypeLabel(d.docType))})
                          ${d.contributorName ? ` • Đóng góp: <strong>${escapeHtml(d.contributorName)}</strong>` : ""}
                        </div>
                      </div>
                      <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
                        ${statusBadgeHtml(d.effectiveStatus)}
                        <button class="btn btn-outline btn-sm open-doc-shortcut" data-id="${d.id}" data-sec="${prog?.lastSectionId || ""}">Đọc tiếp</button>
                      </div>
                    </div>`;
                  })
                  .join("")
          }
        </section>

        <section class="panel-card">
          <div class="panel-head">
            <h2>🎯 Câu hỏi hay làm sai cần ôn lại (${wrongQuestions.length})</h2>
            ${
              wrongQuestions.length > 0
                ? `<button class="btn btn-primary btn-sm" id="retryWrongNowBtn">🔁 Làm lại câu sai</button>`
                : ""
            }
          </div>
          ${
            wrongQuestions.length === 0
              ? `<p style="color:var(--text-secondary); margin:0;">Chưa có câu hỏi làm sai tồn đọng.</p>`
              : wrongQuestions
                  .slice(0, 5)
                  .map((q) => {
                    const st = state.questionStats[`${uid}_${q.id}`];
                    return `
                    <div class="list-item-row">
                      <div>
                        <div style="font-size:14px; font-weight:500;">${escapeHtml(q.prompt.slice(0, 150))}${q.prompt.length > 150 ? "..." : ""}</div>
                        <div style="font-size:12px; color:var(--text-muted); margin-top:3px;">
                          Đối chiếu: <span class="badge badge-mint">${escapeHtml(q.citationLabel)}</span> • ${escapeHtml(q.docTitle)}
                        </div>
                      </div>
                      <span class="badge badge-expired">Sai ${st.wrong} lần</span>
                    </div>`;
                  })
                  .join("")
          }
        </section>
      </div>

      <div style="display:flex; flex-direction:column; gap:20px;">
        <section class="panel-card">
          <div class="panel-head">
            <h2>⚖️ Tin pháp lý & Hiến pháp chính thống</h2>
            <button class="btn btn-soft btn-sm" id="goNewsBtn">Mở bản tin →</button>
          </div>
          ${
            state.news.length === 0
              ? `<p style="color:var(--text-secondary); margin:0;">Nhấn <strong>Mở bản tin</strong> → <strong>Đồng bộ RSS</strong> để kéo bài viết mới từ cổng Chính phủ, TANDTC & Báo Pháp luật VN.</p>`
              : state.news
                  .slice(0, 4)
                  .map(
                    (n) => `
                  <div class="list-item-row">
                    <div>
                      <div style="display:flex; gap:6px; align-items:center; margin-bottom:3px;">
                        ${topicBadgeHtml(n.topicTag)}
                        <span style="font-size:12px; font-weight:600; color:var(--accent-secondary);">${escapeHtml(n.sourceName)}</span>
                      </div>
                      <a href="${escapeHtml(n.canonicalUrl)}" target="_blank" rel="noopener" style="font-weight:600; color:var(--text-primary); text-decoration:none;">
                        ${escapeHtml(n.title)}
                      </a>
                    </div>
                  </div>`
                  )
                  .join("")
          }
        </section>

        <section class="panel-card">
          <div class="panel-head">
            <h2>🤝 Hoạt động Nhóm học tập</h2>
            <button class="btn btn-outline btn-sm" id="dashSyncBtn">☁️ Đồng bộ Nhóm</button>
          </div>
          ${
            state.teamActivities.length === 0
              ? `<p style="color:var(--text-secondary); margin:0;">Chưa có hoạt động nào. Hãy tạo hồ sơ và nạp tài liệu đầu tiên!</p>`
              : state.teamActivities
                  .slice(0, 6)
                  .map(
                    (a) => `
                  <div class="list-item-row" style="align-items:center;">
                    <div style="display:flex; align-items:center; gap:10px;">
                      <span class="avatar-circle" style="background:${escapeHtml(a.avatarColor)}">${escapeHtml(initialsOf(a.userName))}</span>
                      <div>
                        <div style="font-size:13.5px;"><strong>${escapeHtml(a.userName)}</strong> — ${escapeHtml(a.targetTitle)}</div>
                        <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(a.detail)} • ${escapeHtml(a.createdAt)}</div>
                      </div>
                    </div>
                  </div>`
                  )
                  .join("")
          }
        </section>
      </div>
    </div>
  `;

  container.querySelector("#qaUploadBtn")?.addEventListener("click", () => nav.navigate("materials", { openUpload: true }));
  container.querySelector("#qaExamBtn")?.addEventListener("click", () => nav.navigate("study", { tab: "builder" }));
  container.querySelector("#qaAiBtn")?.addEventListener("click", () => nav.openAiModal());
  container.querySelector("#qaCreateProfileBtn")?.addEventListener("click", () => nav.openMemberModal());
  container.querySelector("#dashSyncBtn")?.addEventListener("click", () => nav.openSyncModal());
  container.querySelector("#goMaterialsBtn")?.addEventListener("click", () => nav.navigate("materials", { resetReader: true }));
  container.querySelector("#goNewsBtn")?.addEventListener("click", () => nav.navigate("news"));
  container.querySelector("#qaResumeBtn")?.addEventListener("click", () => nav.navigate("study", { resumeSessionId: inProgressExam.id }));
  container.querySelector("#retryWrongNowBtn")?.addEventListener("click", () => nav.navigate("study", { startRetryWrong: true }));

  container.querySelectorAll(".open-doc-shortcut").forEach((el) => {
    el.addEventListener("click", () => {
      nav.navigate("materials", { readDocId: Number(el.dataset.id), focusSecId: el.dataset.sec || null });
    });
  });

  container.querySelector("#qaGoalBtn")?.addEventListener("click", () => {
    if (!me) return;
    const body = openModal(
      "Cập nhật Mục tiêu Cá nhân & Thông báo Nhóm",
      `
      <form id="goalForm">
        <div class="form-group">
          <label>Mục tiêu ôn thi của bạn</label>
          <input type="text" name="examGoalTitle" value="${escapeHtml(me.examGoalTitle)}" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label>Ngày thi dự kiến</label>
            <input type="date" name="examGoalDate" value="${escapeHtml(me.examGoalDate)}" required />
          </div>
          <div class="form-group">
            <label>Chỉ tiêu câu hỏi / ngày</label>
            <input type="number" name="dailyQuestionGoal" value="${me.dailyQuestionGoal}" min="5" max="200" required />
          </div>
        </div>
        <div class="form-group">
          <label>Thông báo bảng tin nhóm</label>
          <textarea name="groupNotice">${escapeHtml(state.groupNotice)}</textarea>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:10px;">
          <button type="button" class="btn btn-outline" id="cancelGoal">Hủy</button>
          <button type="submit" class="btn btn-primary">Lưu</button>
        </div>
      </form>`
    );
    body.querySelector("#cancelGoal")?.addEventListener("click", closeModal);
    body.querySelector("#goalForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      me.examGoalTitle = String(fd.get("examGoalTitle")).trim();
      me.examGoalDate = String(fd.get("examGoalDate")).trim();
      me.dailyQuestionGoal = Number(fd.get("dailyQuestionGoal")) || 20;
      state.groupNotice = String(fd.get("groupNotice")).trim();
      await saveState();
      closeModal();
      showToast("Đã cập nhật mục tiêu!");
      nav.refreshHeader();
      renderDashboardView(container, nav);
    });
  });
}
