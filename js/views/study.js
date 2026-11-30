/* ==========================================================================
   PHÂN KHU 4: ÔN TẬP & KIỂM TRA TRỰC TIẾP VẤN ĐỀ (PURE JAVASCRIPT)
   - Hỏi thẳng vào khái niệm, đặc trưng, phân biệt, tình huống pháp lý
   - Hỗ trợ Trắc nghiệm dài (Gemini AI & JS), Nhận định Đúng/Sai, Flashcards SM-2, Case Study
   ========================================================================== */

import {
  getCurrentUser,
  loadState,
  logTeamActivity,
  recordDailyStudy,
  saveState,
} from "../db.js";
import {
  evaluateUserAnswer,
  generateQuestionsFromDocuments,
  reviewFlashcardSm2,
} from "../question-engine.js";
import {
  escapeHtml,
  nowIsoLocal,
  showToast,
  statusBadgeHtml,
} from "../utils.js";

let studyState = {
  tab: "builder",
  activeSession: null,
  examReport: null,
  timerInterval: null,
  remainingSec: 0,
  elapsedSec: 0,
  showSplit: false,
  flashIdx: 0,
  flashFlipped: false,
  preselectDocId: null,
};

function stopTimer() {
  if (studyState.timerInterval) {
    clearInterval(studyState.timerInterval);
    studyState.timerInterval = null;
  }
}

export async function renderStudyView(container, nav, params = {}) {
  const state = await loadState();
  const me = getCurrentUser();
  const uid = me ? me.id : 0;

  if (params.tab) studyState.tab = params.tab;
  if (params.preselectDocId) studyState.preselectDocId = Number(params.preselectDocId);

  if (params.resumeSessionId) {
    stopTimer();
    const found = state.examSessions.find((s) => s.id === Number(params.resumeSessionId));
    if (found) {
      studyState.activeSession = found;
      studyState.examReport = null;
      studyState.remainingSec = found.durationSeconds;
      studyState.elapsedSec = 0;
      studyState.tab = "active_exam";
    }
  }

  if (params.startRetryWrong) {
    const wrongQs = state.questions.filter((q) => (state.questionStats[`${uid}_${q.id}`]?.wrong || 0) > 0);
    if (!wrongQs.length) {
      showToast("Bạn chưa có câu hỏi làm sai nào!");
    } else {
      const sess = {
        id: Date.now(),
        userId: uid,
        title: "Ôn lại các câu hay làm sai",
        mode: "RETRY_WRONG",
        questions: wrongQs.slice(0, 12),
        durationSeconds: 900,
        status: "IN_PROGRESS",
        startedAt: nowIsoLocal(),
      };
      state.examSessions.unshift(sess);
      await saveState(false);
      studyState.activeSession = sess;
      studyState.examReport = null;
      studyState.remainingSec = 900;
      studyState.elapsedSec = 0;
      studyState.tab = "active_exam";
    }
  }

  if (studyState.tab !== "active_exam") stopTimer();

  container.innerHTML = `
    <div style="margin-bottom:16px;">
      <h1 style="margin:0; font-size:22px;">🎓 Phòng Ôn Tập & Thi Thử Ngành Luật</h1>
      <p style="margin:4px 0 0; color:var(--text-secondary); font-size:14px;">
        Câu hỏi được đặt <strong>trực tiếp vào kiến thức, định nghĩa, tiêu chí phân biệt và tình huống pháp lý</strong> dựa trên nội dung tài liệu bạn đã tải lên.
      </p>
    </div>

    <div class="tabs-bar">
      <button class="tab-btn ${studyState.tab === "builder" ? "active" : ""}" data-tab="builder">⚡ Tạo Đề Thi / Luyện Tập</button>
      ${
        studyState.activeSession
          ? `<button class="tab-btn ${studyState.tab === "active_exam" ? "active" : ""}" data-tab="active_exam">📝 Bài Đang Mở (${studyState.activeSession.questions.length} câu)</button>`
          : ""
      }
      <button class="tab-btn ${studyState.tab === "flashcards" ? "active" : ""}" data-tab="flashcards">🃏 Flashcards (SM-2)</button>
      <button class="tab-btn ${studyState.tab === "bank" ? "active" : ""}" data-tab="bank">📚 Ngân Hàng Câu Hỏi (${state.questions.length})</button>
    </div>

    <div id="studyBody"></div>
  `;

  container.querySelectorAll(".tab-btn").forEach((b) => {
    b.addEventListener("click", () => {
      studyState.tab = b.dataset.tab;
      renderStudyView(container, nav);
    });
  });

  const body = container.querySelector("#studyBody");
  if (studyState.tab === "builder") {
    renderBuilder(body, container, nav, state);
  } else if (studyState.tab === "active_exam") {
    renderExamWorkspace(body, container, nav, state);
  } else if (studyState.tab === "flashcards") {
    renderFlashcards(body, state);
  } else {
    renderQuestionBank(body, container, nav, state);
  }
}

function renderBuilder(body, rootContainer, nav, state) {
  const preId = studyState.preselectDocId;
  studyState.preselectDocId = null;

  body.innerHTML = `
    <div class="grid-2col">
      <form class="panel-card" id="examBuilderForm">
        <div class="panel-head">
          <h2>Thiết lập Đề Kiểm Tra & Luyện Tập Trực Tiếp</h2>
          <span class="badge badge-mint">Đề hỏi thẳng vấn đề</span>
        </div>

        <div class="form-grid">
          <div class="form-group full">
            <label>Tên đề ôn tập</label>
            <input type="text" name="title" value="Đề ôn luyện Ngành Luật" required />
          </div>
          <div class="form-group">
            <label>Chế độ làm bài</label>
            <select name="mode">
              <option value="EXAM">⏱ Thi thử đếm ngược (Nộp bài mới hiện giải thích)</option>
              <option value="PRACTICE">💡 Luyện tập (Chấm tức thì từng câu)</option>
            </select>
          </div>
          <div class="form-group">
            <label>Độ khó</label>
            <select name="difficulty">
              <option value="MEDIUM">Trung bình – Vận dụng</option>
              <option value="EASY">Cơ bản – Nắm định nghĩa</option>
              <option value="HARD">Nâng cao – Tình huống & Bẫy nhận định</option>
            </select>
          </div>
          <div class="form-group">
            <label>Số lượng câu hỏi</label>
            <input type="number" name="count" min="3" max="30" value="8" required />
          </div>
          <div class="form-group">
            <label>Thời gian (phút)</label>
            <input type="number" name="minutes" min="5" max="120" value="15" required />
          </div>
          <div class="form-group full">
            <label>Phong cách đặt câu hỏi</label>
            <select name="questionStyle" id="styleSel">
              <option value="LONG_DETAILED" selected>🤖 Trắc nghiệm DÀI & Phân tích chuyên sâu (Ưu tiên Gemini AI)</option>
              <option value="CONCISE">⚡ Hỏi trực diện ngắn gọn (Khái niệm & Đặc trưng)</option>
            </select>
          </div>
        </div>

        <div class="form-group">
          <label>Loại câu hỏi</label>
          <div style="display:flex; flex-wrap:wrap; gap:14px; padding:10px 12px; background:var(--bg-elevated); border-radius:10px; border:1px solid var(--border-subtle);">
            <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" name="qtype" value="MCQ" checked /> Trắc nghiệm 4 lựa chọn</label>
            <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" name="qtype" value="TRUE_FALSE" checked /> Nhận định Đúng/Sai & Giải thích</label>
            <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" name="qtype" value="CASE_STUDY" /> Tự luận / Tình huống</label>
          </div>
        </div>

        <div class="form-group">
          <label>Chọn nguồn tài liệu dùng để ra đề</label>
          <div style="max-height:220px; overflow-y:auto; padding:10px 12px; border:1px solid var(--border-subtle); border-radius:10px; background:var(--bg-elevated); display:grid; gap:8px;">
            ${
              state.documents.length === 0
                ? `<div style="text-align:center; padding:14px; color:var(--text-secondary);">
                    Kho tài liệu đang trống.<br/>
                    <button type="button" class="btn btn-primary btn-sm" id="goUploadFromStudy" style="margin-top:8px;">+ Tải tài liệu lên trước</button>
                  </div>`
                : state.documents
                    .map(
                      (d) => `
                  <label style="display:flex; justify-content:space-between; align-items:center; gap:8px; cursor:pointer; font-size:13.5px;">
                    <span>
                      <input type="checkbox" name="docId" value="${d.id}" ${!preId || preId === d.id ? "checked" : ""} />
                      <strong>${escapeHtml(d.title)}</strong> (${d.sections?.length || 0} mục)
                    </span>
                    ${statusBadgeHtml(d.effectiveStatus)}
                  </label>`
                    )
                    .join("")
            }
          </div>
        </div>

        <button type="submit" class="btn btn-primary btn-full" id="startExamSubmitBtn" style="padding:12px;">
          🚀 Tạo Đề & Bắt Đầu Làm Bài
        </button>
      </form>

      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="panel-card">
          <h3 style="margin-top:0;">💡 Cải tiến cách đặt câu hỏi</h3>
          <ul style="margin:0; padding-left:18px; color:var(--text-secondary); font-size:14px; display:grid; gap:8px;">
            <li><strong>Hỏi trực tiếp vấn đề:</strong> Đề bài hỏi thẳng vào định nghĩa, đặc trưng, tiêu chí so sánh hoặc tình huống áp dụng (tuyệt đối không hỏi kiểu <em>"Trong mục 3 của tài liệu nói gì?"</em>).</li>
            <li><strong>Kết nối Gemini AI:</strong> Nhấn nút <strong>🤖 Gemini AI</strong> trên thanh trên cùng để dán khóa miễn phí từ Google AI Studio — Gemini sẽ đọc hiểu tài liệu của bạn để ra đề <strong>trắc nghiệm tình huống dài</strong> cực sát đề thi thật.</li>
            <li>Sau khi nộp bài, từng câu vẫn có nút nhảy nhanh về đúng <strong>Câu 1, Câu 2...</strong> tương ứng để bạn đối chiếu lại lý thuyết.</li>
          </ul>
        </div>

        <div class="panel-card" style="background:var(--bg-elevated);">
          <h3 style="margin-top:0;">➕ Tạo thêm câu hỏi mới vào Ngân hàng</h3>
          <p style="font-size:13.5px; color:var(--text-secondary);">Bấm nút dưới đây để sinh thêm 8 câu hỏi mới từ các tài liệu đang tích chọn bên trái:</p>
          <button type="button" class="btn btn-soft btn-full" id="genMoreBankBtn">✨ Tạo bổ sung 8 câu hỏi trực tiếp</button>
        </div>
      </div>
    </div>
  `;

  body.querySelector("#goUploadFromStudy")?.addEventListener("click", () =>
    nav.navigate("materials", { openUpload: true })
  );

  body.querySelector("#genMoreBankBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const docIds = [...body.querySelectorAll('input[name="docId"]:checked')].map((x) => Number(x.value));
    const qTypes = [...body.querySelectorAll('input[name="qtype"]:checked')].map((x) => x.value);
    const style = body.querySelector("#styleSel")?.value || "LONG_DETAILED";
    btn.disabled = true;
    btn.textContent = "Đang biên soạn câu hỏi...";
    try {
      const res = await generateQuestionsFromDocuments({
        documentIds: docIds,
        questionTypes: qTypes.length ? qTypes : ["MCQ", "TRUE_FALSE"],
        count: 8,
        questionStyle: style,
        preferGemini: true,
      });
      showToast(`Đã thêm ${res.generatedCount} câu hỏi mới (${res.engineUsed})!`);
      if (res.aiNotice) showToast(res.aiNotice, true);
      renderStudyView(rootContainer, nav);
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
      btn.textContent = "✨ Tạo bổ sung 8 câu hỏi trực tiếp";
    }
  });

  body.querySelector("#examBuilderForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const me = getCurrentUser();
    if (!me) {
      showToast("Vui lòng tạo hồ sơ thành viên của bạn (góc trên bên phải) trước khi thi!", true);
      nav.openMemberModal();
      return;
    }

    const fd = new FormData(e.target);
    const docIds = [...body.querySelectorAll('input[name="docId"]:checked')].map((x) => Number(x.value));
    const qTypes = [...body.querySelectorAll('input[name="qtype"]:checked')].map((x) => x.value);
    if (!docIds.length) {
      showToast("Hãy chọn ít nhất 1 tài liệu nguồn!", true);
      return;
    }
    if (!qTypes.length) {
      showToast("Hãy chọn ít nhất 1 loại câu hỏi!", true);
      return;
    }

    const count = Number(fd.get("count")) || 8;
    const difficulty = String(fd.get("difficulty"));
    const style = String(fd.get("questionStyle"));
    const submitBtn = body.querySelector("#startExamSubmitBtn");
    submitBtn.disabled = true;
    submitBtn.textContent = "Đang chuẩn bị đề thi...";

    try {
      let pool = state.questions.filter(
        (q) => docIds.includes(q.documentId) && qTypes.includes(q.questionType)
      );
      if (pool.length < count) {
        await generateQuestionsFromDocuments({
          documentIds: docIds,
          questionTypes: qTypes,
          count: count - pool.length,
          difficulty,
          questionStyle: style,
          preferGemini: true,
        });
        pool = state.questions.filter(
          (q) => docIds.includes(q.documentId) && qTypes.includes(q.questionType)
        );
      }

      const selected = [...pool].sort(() => Math.random() - 0.5).slice(0, count);
      if (!selected.length) throw new Error("Chưa tạo được câu hỏi từ tài liệu này.");

      const durationSec = Math.max(60, (Number(fd.get("minutes")) || 15) * 60);
      const sess = {
        id: Date.now(),
        userId: me.id,
        title: String(fd.get("title")).trim(),
        mode: String(fd.get("mode")),
        questions: selected,
        durationSeconds: durationSec,
        status: "IN_PROGRESS",
        startedAt: nowIsoLocal(),
      };
      state.examSessions.unshift(sess);
      await saveState(false);

      studyState.activeSession = sess;
      studyState.examReport = null;
      studyState.remainingSec = durationSec;
      studyState.elapsedSec = 0;
      studyState.tab = "active_exam";
      renderStudyView(rootContainer, nav);
    } catch (err) {
      showToast(err.message, true);
      submitBtn.disabled = false;
      submitBtn.textContent = "🚀 Tạo Đề & Bắt Đầu Làm Bài";
    }
  });
}

function renderExamWorkspace(body, rootContainer, nav, state) {
  const sess = studyState.activeSession;
  if (!sess) return;

  if (studyState.examReport) {
    renderReport(body, rootContainer, nav, studyState.examReport);
    return;
  }

  const fmt = (sec) => {
    const m = Math.floor(Math.max(0, sec) / 60);
    const s = Math.max(0, sec) % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const docIdsInExam = [...new Set(sess.questions.map((q) => q.documentId))];
  const examDocs = state.documents.filter((d) => docIdsInExam.includes(d.id));

  body.innerHTML = `
    <div class="timer-banner">
      <div>
        <div style="font-weight:700; font-size:15.5px;">${escapeHtml(sess.title)}</div>
        <div style="font-size:12.5px; color:var(--text-secondary);">${sess.questions.length} câu hỏi trực tiếp</div>
      </div>
      <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
        <button type="button" class="btn btn-soft btn-sm" id="splitBtn">
          ${studyState.showSplit ? "✕ Đóng khung tài liệu" : "📖 Chia đôi màn hình xem tài liệu"}
        </button>
        <div class="countdown-clock" id="clockText">⏱ ${fmt(studyState.remainingSec)}</div>
        <button type="button" class="btn btn-primary" id="finishExamBtn">Nộp bài & Chấm điểm</button>
      </div>
    </div>

    <div class="exam-split-workspace ${studyState.showSplit ? "with-reader" : ""}">
      <div>
        ${sess.questions
          .map((q, idx) => {
            const typeName =
              q.questionType === "MCQ"
                ? "Trắc nghiệm"
                : q.questionType === "TRUE_FALSE"
                ? "Nhận định Đúng / Sai & Giải thích"
                : "Tự luận / Tình huống";
            let inputs = "";
            if (q.questionType === "MCQ") {
              inputs = (q.options || [])
                .map(
                  (opt) =>
                    `<div class="option-choice" data-val="${escapeHtml(opt.slice(0, 1))}"><span>${escapeHtml(opt)}</span></div>`
                )
                .join("");
            } else if (q.questionType === "TRUE_FALSE") {
              inputs = `
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
                  <div class="option-choice" data-val="Đúng" style="justify-content:center; font-weight:700;">✓ ĐÚNG</div>
                  <div class="option-choice" data-val="Sai" style="justify-content:center; font-weight:700;">✕ SAI</div>
                </div>
                <textarea class="reason-box" rows="3" placeholder="Giải thích ngắn gọn lý do vì sao Đúng hoặc Sai..."></textarea>`;
            } else {
              inputs = `<textarea class="reason-box" rows="5" placeholder="Trình bày khái niệm, phân tích lập luận và liên hệ thực tiễn..."></textarea>`;
            }

            return `
            <article class="panel-card q-card" data-qid="${q.id}" data-choice="" style="margin-bottom:16px;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <div style="display:flex; gap:8px;">
                  <span class="badge badge-mint">Câu ${idx + 1}</span>
                  <span class="badge badge-sky">${typeName}</span>
                </div>
                <span style="font-size:12px; color:var(--text-muted);">${escapeHtml(q.generatedBy || "")}</span>
              </div>
              <div style="font-size:15.5px; font-weight:600; margin-bottom:14px; white-space:pre-line;">${escapeHtml(q.prompt)}</div>
              ${inputs}
              ${
                sess.mode !== "EXAM"
                  ? `<button type="button" class="btn btn-soft btn-sm check-one-btn" style="margin-top:10px;">✔ Kiểm tra ngay</button>
                     <div class="instant-fb hidden"></div>`
                  : ""
              }
            </article>`;
          })
          .join("")}
      </div>

      ${
        studyState.showSplit && examDocs.length
          ? `<aside class="panel-card" style="position:sticky; top:140px; max-height:calc(100vh - 160px); overflow-y:auto;">
              <h3 style="margin-top:0; font-size:15px;">📖 Tra cứu nhanh (${escapeHtml(examDocs[0].title)})</h3>
              ${examDocs[0].sections
                .map(
                  (s) => `
                <div style="padding:10px 12px; border-radius:10px; background:var(--bg-elevated); border:1px solid var(--border-subtle); margin-bottom:8px;">
                  <div class="badge badge-mint">${escapeHtml(s.shortLabel)}</div>
                  <div style="font-weight:700; font-size:13.5px; margin:4px 0;">${escapeHtml(s.title)}</div>
                  <div style="font-size:13px; color:var(--text-secondary); white-space:pre-line;">${escapeHtml(s.rawContent.slice(0, 420))}...</div>
                </div>`
                )
                .join("")}
            </aside>`
          : ""
      }
    </div>
  `;

  stopTimer();
  studyState.timerInterval = setInterval(() => {
    studyState.remainingSec -= 1;
    studyState.elapsedSec += 1;
    const el = document.getElementById("clockText");
    if (el) el.textContent = `⏱ ${fmt(studyState.remainingSec)}`;
    if (studyState.remainingSec <= 0) {
      stopTimer();
      showToast("Hết giờ! Hệ thống tự động chấm bài.");
      gradeFullSession(body, rootContainer, nav, state);
    }
  }, 1000);

  body.querySelectorAll(".option-choice").forEach((opt) => {
    opt.addEventListener("click", () => {
      const card = opt.closest(".q-card");
      card.querySelectorAll(".option-choice").forEach((x) => x.classList.remove("selected"));
      opt.classList.add("selected");
      card.dataset.choice = opt.dataset.val;
    });
  });

  body.querySelectorAll(".check-one-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest(".q-card");
      const q = sess.questions.find((x) => x.id === Number(card.dataset.qid));
      const res = evaluateUserAnswer(q, card.dataset.choice || "", card.querySelector(".reason-box")?.value || "");
      const fb = card.querySelector(".instant-fb");
      fb.classList.remove("hidden");
      fb.innerHTML = `
        <div class="citation-box">
          <div style="font-weight:700; color:${res.isCorrect ? "var(--status-active-text)" : "var(--status-expired-text)"};">
            ${res.isCorrect ? "✅" : "❌"} ${escapeHtml(res.feedback)}
          </div>
          <div style="margin-top:4px;"><strong>Giải thích:</strong> ${escapeHtml(q.explanation)}</div>
          <div style="margin-top:4px; font-size:12.5px; color:var(--text-muted);">Đối chiếu lý thuyết tại: <strong>${escapeHtml(q.citationLabel)}</strong></div>
        </div>`;
    });
  });

  body.querySelector("#splitBtn")?.addEventListener("click", () => {
    studyState.showSplit = !studyState.showSplit;
    renderExamWorkspace(body, rootContainer, nav, state);
  });

  body.querySelector("#finishExamBtn")?.addEventListener("click", () => {
    gradeFullSession(body, rootContainer, nav, state);
  });
}

async function gradeFullSession(body, rootContainer, nav, state) {
  stopTimer();
  const sess = studyState.activeSession;
  const me = getCurrentUser();
  const uid = me ? me.id : 0;

  let totalEarned = 0;
  let correctCount = 0;
  const results = [];

  for (const card of body.querySelectorAll(".q-card")) {
    const q = sess.questions.find((x) => x.id === Number(card.dataset.qid));
    if (!q) continue;
    const uChoice = card.dataset.choice || "";
    const uReason = card.querySelector(".reason-box")?.value || "";
    const ev = evaluateUserAnswer(q, uChoice, uReason);
    totalEarned += ev.scoreEarned;
    if (ev.isCorrect) correctCount++;

    const statKey = `${uid}_${q.id}`;
    const prev = state.questionStats[statKey] || { attempts: 0, correct: 0, wrong: 0 };
    prev.attempts += 1;
    if (ev.isCorrect) {
      prev.correct += 1;
      if (sess.mode === "RETRY_WRONG") prev.wrong = Math.max(0, prev.wrong - 1);
    } else {
      prev.wrong += 1;
    }
    state.questionStats[statKey] = prev;

    results.push({ q, uChoice, uReason, ...ev });
  }

  const score10 = Number(((totalEarned / Math.max(sess.questions.length, 1)) * 10).toFixed(2));
  sess.status = "COMPLETED";
  sess.scoreScale10 = score10;
  sess.correctCount = correctCount;

  recordDailyStudy(uid, {
    questions: sess.questions.length,
    exams: 1,
    minutes: Math.max(1, Math.round(studyState.elapsedSec / 60)),
  });
  logTeamActivity(uid, `Hoàn thành "${sess.title}"`, `Đạt ${score10}/10 điểm (${correctCount}/${sess.questions.length} câu)`);
  await saveState();
  nav.refreshHeader();

  studyState.examReport = {
    title: sess.title,
    score10,
    correctCount,
    total: sess.questions.length,
    elapsed: studyState.elapsedSec,
    results,
  };
  renderReport(body, rootContainer, nav, studyState.examReport);
}

function renderReport(body, rootContainer, nav, rep) {
  body.innerHTML = `
    <section class="hero-breeze">
      <div>
        <div style="font-size:13px; font-weight:600; opacity:0.9;">KẾT QUẢ BÀI KIỂM TRA</div>
        <h1>Điểm số: ${rep.score10.toFixed(2)} / 10.0</h1>
        <p>Đúng chuẩn ${rep.correctCount}/${rep.total} câu • Thời gian làm bài: ${rep.elapsed} giây</p>
      </div>
      <div class="hero-actions">
        <button class="btn btn-white" id="newExamBtn">+ Tạo đề mới</button>
        <button class="btn btn-glass" id="retryWrongBtn">🔁 Làm lại câu sai</button>
      </div>
    </section>

    ${rep.results
      .map(
        (r, idx) => `
      <article class="panel-card" style="margin-bottom:14px; border-left:4px solid ${r.isCorrect ? "#10b981" : "#ef4444"};">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <span class="badge ${r.isCorrect ? "badge-active" : "badge-expired"}">Câu ${idx + 1}: ${r.scoreEarned}/1.0 điểm</span>
          <button class="btn btn-outline btn-sm jump-sec-btn" data-doc="${r.q.documentId}" data-sec="${r.q.sectionId}">
            📖 Xem lại lý thuyết tại ${escapeHtml(r.q.citationLabel)}
          </button>
        </div>
        <div style="font-weight:600; margin-bottom:10px; white-space:pre-line;">${escapeHtml(r.q.prompt)}</div>
        <div style="font-size:13.5px; background:var(--bg-elevated); padding:10px 14px; border-radius:10px;">
          <div><strong>Bài làm của bạn:</strong> ${escapeHtml(r.uChoice || "(Chưa chọn)")} ${r.uReason ? `— <em>${escapeHtml(r.uReason)}</em>` : ""}</div>
          <div style="margin-top:4px;"><strong>Đáp án chuẩn:</strong> <span style="white-space:pre-line;">${escapeHtml(r.q.correctAnswer)}</span></div>
          <div style="margin-top:4px; color:var(--accent-soft-text);"><strong>Nhận xét:</strong> ${escapeHtml(r.feedback)}</div>
        </div>
        <div class="citation-box">
          <div><strong>Giải thích học thuật:</strong> ${escapeHtml(r.q.explanation)}</div>
        </div>
      </article>`
      )
      .join("")}
  `;

  body.querySelector("#newExamBtn")?.addEventListener("click", () => {
    studyState.activeSession = null;
    studyState.examReport = null;
    studyState.tab = "builder";
    renderStudyView(rootContainer, nav);
  });

  body.querySelector("#retryWrongBtn")?.addEventListener("click", () => {
    renderStudyView(rootContainer, nav, { startRetryWrong: true });
  });

  body.querySelectorAll(".jump-sec-btn").forEach((b) => {
    b.addEventListener("click", () => {
      nav.navigate("materials", { readDocId: Number(b.dataset.doc), focusSecId: b.dataset.sec });
    });
  });
}

function renderFlashcards(body, state) {
  const me = getCurrentUser();
  const uid = me ? me.id : 0;
  const cards = state.questions.filter((q) => q.questionType === "FLASHCARD");

  if (!cards.length) {
    body.innerHTML = `
      <div class="panel-card" style="text-align:center; padding:42px;">
        <h3 style="margin-top:0;">Chưa có thẻ ghi nhớ Flashcard</h3>
        <p style="color:var(--text-secondary);">Hãy vào Kho tài liệu bấm <strong>✨ Tạo câu hỏi trực tiếp</strong> để tạo bộ thẻ ghi nhớ khái niệm.</p>
      </div>`;
    return;
  }

  if (studyState.flashIdx >= cards.length) studyState.flashIdx = 0;
  const card = cards[studyState.flashIdx];
  const fs = state.flashcardStates[`${uid}_${card.id}`] || { interval: 0, ease: 2.5 };

  body.innerHTML = `
    <div class="flashcard-stage">
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span class="badge badge-mint">Thẻ ${studyState.flashIdx + 1} / ${cards.length}</span>
        <span style="font-size:12.5px; color:var(--text-muted);">Chu kỳ SM-2: ${fs.interval} ngày (Hệ số: ${fs.ease})</span>
      </div>
      <div class="flashcard-box" id="flipCardEl">
        <span class="badge badge-sky" style="margin-bottom:14px;">${studyState.flashFlipped ? "MẶT SAU — Ý CHÍNH CẦN NHỚ" : "MẶT TRƯỚC — BẤM ĐỂ LẬT THẺ"}</span>
        <div style="font-size:17.5px; font-weight:600; white-space:pre-line; text-align:${studyState.flashFlipped ? "left" : "center"};">
          ${escapeHtml(studyState.flashFlipped ? card.correctAnswer : card.prompt)}
        </div>
      </div>
      <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:10px; margin-top:14px;">
        <button class="btn btn-danger-soft rate-fc" data-q="1">1 • Quên</button>
        <button class="btn btn-outline rate-fc" data-q="3">3 • Hơi khó</button>
        <button class="btn btn-soft rate-fc" data-q="4">4 • Nhớ tốt</button>
        <button class="btn btn-primary rate-fc" data-q="5">5 • Rất dễ</button>
      </div>
    </div>
  `;

  body.querySelector("#flipCardEl")?.addEventListener("click", () => {
    studyState.flashFlipped = !studyState.flashFlipped;
    renderFlashcards(body, state);
  });

  body.querySelectorAll(".rate-fc").forEach((b) => {
    b.addEventListener("click", async () => {
      const st = await reviewFlashcardSm2(card.id, Number(b.dataset.q));
      showToast(`Hẹn ôn lại thẻ này sau ${st.interval} ngày!`);
      studyState.flashFlipped = false;
      studyState.flashIdx = (studyState.flashIdx + 1) % cards.length;
      renderFlashcards(body, state);
    });
  });
}

function renderQuestionBank(body, rootContainer, nav, state) {
  body.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <h2>📚 Ngân hàng Câu hỏi Trực tiếp (${state.questions.length})</h2>
        ${
          state.questions.length > 0
            ? `<button class="btn btn-danger-soft btn-sm" id="clearBankBtn">Xóa làm mới ngân hàng câu hỏi</button>`
            : ""
        }
      </div>
      ${
        state.questions.length === 0
          ? `<p style="color:var(--text-secondary);">Ngân hàng đang trống. Hãy tạo câu hỏi từ tài liệu bạn đã tải lên!</p>`
          : state.questions
              .slice(0, 80)
              .map(
                (q) => `
              <div class="list-item-row">
                <div>
                  <div style="display:flex; gap:6px; margin-bottom:4px;">
                    <span class="badge badge-sky">${escapeHtml(q.questionType)}</span>
                    <span class="badge badge-mint">${escapeHtml(q.generatedBy || "JS")}</span>
                    <span style="font-size:12px; color:var(--text-muted);">Đối chiếu: ${escapeHtml(q.citationLabel)}</span>
                  </div>
                  <div style="font-weight:600; font-size:14.5px; white-space:pre-line;">${escapeHtml(q.prompt)}</div>
                </div>
              </div>`
              )
              .join("")
      }
    </div>
  `;

  body.querySelector("#clearBankBtn")?.addEventListener("click", async () => {
    if (!window.confirm("Xóa toàn bộ câu hỏi hiện có để tạo lại bộ câu hỏi mới?")) return;
    state.questions = [];
    await saveState();
    showToast("Đã làm mới ngân hàng câu hỏi!");
    renderStudyView(rootContainer, nav);
  });
}
