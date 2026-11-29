/* ==========================================================================
   PHÂN KHU 4: ÔN TẬP & KIỂM TRA BÁM SÁT NGUỒN (STRICT SOURCE GROUNDING)
   (Trắc nghiệm, Nhận định Đúng/Sai & Giải thích, Flashcards SM-2, Case Study IRAC)
   ========================================================================== */

import {
  apiFetch,
  escapeHtml,
  showToast,
  statusBadgeHtml,
} from "../api.js";

let studyState = {
  tab: "builder", // builder | active_exam | flashcards | bank
  activeSession: null,
  examReport: null,
  timerInterval: null,
  remainingSeconds: 0,
  elapsedSeconds: 0,
  splitDocCache: null,
  showSplitReader: false,
  flashIndex: 0,
  flashFlipped: false,
  preselectDocId: null,
};

function clearExamTimer() {
  if (studyState.timerInterval) {
    clearInterval(studyState.timerInterval);
    studyState.timerInterval = null;
  }
}

export async function renderStudyView(container, navCallbacks, params = {}) {
  if (params.tab) studyState.tab = params.tab;
  if (params.preselectDocId) studyState.preselectDocId = Number(params.preselectDocId);

  if (params.resumeSessionId) {
    clearExamTimer();
    const detail = await apiFetch(`/api/exams/${params.resumeSessionId}`);
    studyState.activeSession = {
      session_id: detail.id,
      title: detail.title,
      mode: detail.mode,
      duration_seconds: detail.duration_seconds,
      questions: detail.questions,
    };
    studyState.examReport = null;
    studyState.tab = "active_exam";
  }

  if (studyState.tab !== "active_exam") {
    clearExamTimer();
  }

  container.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px;">
      <div>
        <h1 style="margin:0; font-size:22px;">🎓 Phòng Ôn Luyện & Thi Thử Chuyên Biệt Ngành Luật</h1>
        <p style="margin:4px 0 0; color:var(--text-secondary); font-size:14px;">
          Nguyên tắc <strong>Strict Source Grounding</strong>: 100% câu hỏi và giải thích đều đối chiếu trực tiếp tới đoạn văn bản / Điều khoản nguồn do nhóm tải lên.
        </p>
      </div>
    </div>

    <div class="tabs-bar">
      <button class="tab-btn ${studyState.tab === "builder" ? "active" : ""}" data-tab="builder">⚡ Tạo Đề Thi / Luyện Tập</button>
      ${
        studyState.activeSession
          ? `<button class="tab-btn ${studyState.tab === "active_exam" ? "active" : ""}" data-tab="active_exam">📝 Bài Đang Mở (${studyState.activeSession.questions.length} câu)</button>`
          : ""
      }
      <button class="tab-btn ${studyState.tab === "flashcards" ? "active" : ""}" data-tab="flashcards">🃏 Flashcards (SM-2)</button>
      <button class="tab-btn ${studyState.tab === "bank" ? "active" : ""}" data-tab="bank">📚 Ngân Hàng Câu Hỏi & Lịch Sử Thi</button>
    </div>

    <div id="studySubView"></div>
  `;

  container.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      studyState.tab = btn.dataset.tab;
      renderStudyView(container, navCallbacks);
    });
  });

  const subView = container.querySelector("#studySubView");
  if (studyState.tab === "builder") {
    await renderExamBuilder(subView, container, navCallbacks);
  } else if (studyState.tab === "active_exam") {
    await renderActiveExamWorkspace(subView, container, navCallbacks);
  } else if (studyState.tab === "flashcards") {
    await renderFlashcardsDeck(subView);
  } else {
    await renderQuestionBankAndHistory(subView, container, navCallbacks);
  }
}

/* ======================== 1. TRÌNH TẠO ĐỀ THI THỬ / LUYỆN TẬP ======================== */
async function renderExamBuilder(subView, rootContainer, navCallbacks) {
  const docs = await apiFetch("/api/documents");
  const preId = studyState.preselectDocId;

  subView.innerHTML = `
    <div class="grid-2col">
      <form class="panel-card" id="createExamForm">
        <div class="panel-head">
          <h2>Thiết lập Phiên Ôn Tập hoặc Thi Thử Đếm Ngược</h2>
          <span class="badge badge-mint">Bám sát tài liệu gốc</span>
        </div>

        <div class="form-grid">
          <div class="form-group full">
            <label>Tên bài kiểm tra / phiên luyện tập</label>
            <input type="text" name="title" value="Đề tổng hợp Ngành Luật – Luyện thi Học kỳ" required />
          </div>

          <div class="form-group">
            <label>Chế độ làm bài</label>
            <select name="mode" id="examModeSelect">
              <option value="EXAM">⏱ Chế độ Thi thử (Đếm ngược, nộp bài mới hiện đáp án)</option>
              <option value="PRACTICE">💡 Chế độ Luyện tập (Chấm tức thì từng câu & mở tài liệu)</option>
              <option value="RETRY_WRONG">🔁 Làm lại các câu từng làm sai của tôi</option>
            </select>
          </div>

          <div class="form-group">
            <label>Độ khó ưu tiên</label>
            <select name="difficulty">
              <option value="ALL">Kết hợp mọi mức độ</option>
              <option value="EASY">Cơ bản (Nắm quy phạm)</option>
              <option value="MEDIUM">Trung bình (Vận dụng điều khoản)</option>
              <option value="HARD">Nâng cao (Bẫy nhận định & Tình huống)</option>
            </select>
          </div>

          <div class="form-group">
            <label>Số lượng câu hỏi</label>
            <input type="number" name="question_count" min="3" max="30" value="8" required />
          </div>

          <div class="form-group">
            <label>Thời gian làm bài (phút)</label>
            <input type="number" name="duration_minutes" min="5" max="120" value="15" required />
          </div>

          <div class="form-group full">
            <label>Kiểu biên soạn câu hỏi (Tối ưu cho Gemini AI)</label>
            <select name="question_style" id="questionStyleSelect">
              <option value="LONG_DETAILED" selected>🤖 Câu hỏi Trắc nghiệm DÀI (Dựng tình huống pháp lý nhiều dữ kiện & 4 đáp án lập luận chi tiết)</option>
              <option value="CONCISE">⚡ Câu hỏi Ngắn gọn (Hỏi nhanh quy phạm & khái niệm cốt lõi)</option>
            </select>
          </div>
        </div>

        <div class="form-group">
          <label>Hình thức câu hỏi đặc thù ngành Luật</label>
          <div style="display:flex; flex-wrap:wrap; gap:14px; padding:10px 12px; background:var(--bg-elevated); border-radius:10px; border:1px solid var(--border-subtle);">
            <label style="display:inline-flex; align-items:center; gap:6px; font-weight:500; cursor:pointer;">
              <input type="checkbox" name="qtype" value="MCQ" checked /> Trắc nghiệm 4 lựa chọn
            </label>
            <label style="display:inline-flex; align-items:center; gap:6px; font-weight:500; cursor:pointer;">
              <input type="checkbox" name="qtype" value="TRUE_FALSE" checked /> Nhận định Đúng/Sai & Giải thích
            </label>
            <label style="display:inline-flex; align-items:center; gap:6px; font-weight:500; cursor:pointer;">
              <input type="checkbox" name="qtype" value="CASE_STUDY" checked /> Bài tập tình huống (IRAC)
            </label>
          </div>
        </div>

        <div class="form-group">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <label>Chọn phạm vi tài liệu nguồn (tự sinh thêm câu hỏi nếu tài liệu mới tải lên)</label>
            <button type="button" class="btn-icon-mini" id="toggleAllDocsBtn">Chọn / Bỏ tất cả</button>
          </div>
          <div style="max-height:240px; overflow-y:auto; border:1px solid var(--border-subtle); border-radius:10px; padding:10px 12px; background:var(--bg-elevated); display:grid; gap:8px;">
            ${
              docs.length === 0
                ? `<div style="padding:14px; text-align:center; color:var(--text-secondary);">
                    Kho tài liệu hiện đang trống (chưa có nguồn tài liệu nào được thêm).<br/>
                    <button type="button" class="btn btn-primary btn-sm" id="emptyGoUploadBtn" style="margin-top:8px;">+ Sang Kho Tài liệu để tải lên tệp đầu tiên</button>
                  </div>`
                : docs
                    .map(
                      (d) => `
              <label style="display:flex; justify-content:space-between; align-items:center; gap:10px; font-weight:500; cursor:pointer; font-size:13.5px;">
                <span style="display:flex; align-items:center; gap:8px;">
                  <input type="checkbox" name="doc_id" value="${d.id}" ${!preId || preId === d.id ? "checked" : ""} />
                  <span>${escapeHtml(d.title)} <small style="color:var(--text-muted);">(${escapeHtml(d.course_name)})</small></span>
                </span>
                ${statusBadgeHtml(d.effective_status)}
              </label>
            `
                    )
                    .join("")
            }
          </div>
        </div>

        <button type="submit" class="btn btn-primary btn-full" style="padding:12px;">
          🚀 Bắt đầu Phiên Làm Bài
        </button>
      </form>

      <!-- HƯỚNG DẪN PHƯƠNG PHÁP ÔN LUYỆN NGÀNH LUẬT -->
      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="panel-card">
          <h3 style="margin-top:0;">✨ Cơ chế Chống Bịa Đặt Điều Luật (Strict Grounding)</h3>
          <ul style="margin:0; padding-left:18px; color:var(--text-secondary); font-size:14px; display:grid; gap:8px;">
            <li>Mọi câu hỏi sinh ra đều gắn khóa ngoại trực tiếp tới <code>chunk_id</code> của tài liệu do bạn hoặc các bạn trong nhóm đã tải lên.</li>
            <li>Ở dạng <strong>Nhận định Đúng / Sai & Giải thích</strong>, hệ thống chấm cả lựa chọn Đúng/Sai lẫn các <strong>từ khóa căn cứ pháp lý</strong> trong phần lập luận của bạn.</li>
            <li>Ở dạng <strong>Bài tập tình huống (Case Study)</strong>, bạn được rèn luyện tư duy chuẩn 4 bước <strong>IRAC</strong> (<em>Issue → Rule → Application → Conclusion</em>).</li>
            <li>Hỗ trợ bật <strong>Chia đôi màn hình (Split-Screen)</strong> ngay trong phòng làm bài để tra cứu văn bản luật gốc song song!</li>
          </ul>
        </div>

        <div class="panel-card" style="background:var(--bg-elevated);">
          <h3 style="margin-top:0;">➕ Muốn sinh thêm câu hỏi mới vào Ngân hàng chung?</h3>
          <p style="font-size:13.5px; color:var(--text-secondary);">
            Khi nhóm vừa cập nhật thêm giáo trình mới, bấm nút dưới đây để trích xuất tự động bộ câu hỏi mới cho các tài liệu đang chọn bên trái:
          </p>
          <button type="button" class="btn btn-soft btn-full" id="batchGenerateBtn">
            ✨ Sinh bổ sung 8 câu hỏi mới từ các tài liệu đã tích chọn
          </button>
        </div>
      </div>
    </div>
  `;

  studyState.preselectDocId = null;

  subView.querySelector("#emptyGoUploadBtn")?.addEventListener("click", () => {
    navCallbacks.navigate("materials", { openUpload: true });
  });

  subView.querySelector("#toggleAllDocsBtn")?.addEventListener("click", () => {
    const boxes = [...subView.querySelectorAll('input[name="doc_id"]')];
    const allChecked = boxes.every((b) => b.checked);
    boxes.forEach((b) => {
      b.checked = !allChecked;
    });
  });

  subView.querySelector("#batchGenerateBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const docIds = [...subView.querySelectorAll('input[name="doc_id"]:checked')].map((el) => Number(el.value));
    const qtypes = [...subView.querySelectorAll('input[name="qtype"]:checked')].map((el) => el.value);
    const qstyle = subView.querySelector("#questionStyleSelect")?.value || "LONG_DETAILED";
    btn.disabled = true;
    btn.textContent = "🤖 Đang phân tích tài liệu & tạo bộ câu hỏi dài...";
    try {
      const res = await apiFetch("/api/questions/generate", {
        method: "POST",
        body: {
          document_ids: docIds,
          question_types: qtypes,
          count: 8,
          difficulty: "MEDIUM",
          question_style: qstyle,
          prefer_gemini: true,
        },
      });
      showToast(`Đã tạo mới ${res.generated_count} câu hỏi (${res.engine_used}) vào ngân hàng chung!`);
      if (res.ai_notice) showToast(res.ai_notice, true);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "✨ Sinh bổ sung 8 câu hỏi mới từ các tài liệu đã tích chọn";
    }
  });

  subView.querySelector("#createExamForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const mode = fd.get("mode");
    const docIds = [...subView.querySelectorAll('input[name="doc_id"]:checked')].map((el) => Number(el.value));
    const qtypes = [...subView.querySelectorAll('input[name="qtype"]:checked')].map((el) => el.value);

    try {
      const session = await apiFetch("/api/exams", {
        method: "POST",
        body: {
          title: fd.get("title"),
          mode,
          difficulty: fd.get("difficulty"),
          question_count: Number(fd.get("question_count")),
          duration_minutes: Number(fd.get("duration_minutes")),
          document_ids: docIds,
          question_types: qtypes,
        },
      });
      studyState.activeSession = session;
      studyState.examReport = null;
      studyState.remainingSeconds = session.duration_seconds;
      studyState.elapsedSeconds = 0;
      studyState.tab = "active_exam";
      await renderStudyView(rootContainer, navCallbacks);
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

/* ======================== 2. PHÒNG LÀM BÀI & BÁO CÁO KẾT QUẢ ======================== */
async function renderActiveExamWorkspace(subView, rootContainer, navCallbacks) {
  const session = studyState.activeSession;
  if (!session) {
    studyState.tab = "builder";
    await renderStudyView(rootContainer, navCallbacks);
    return;
  }

  if (studyState.examReport) {
    renderExamResultReport(subView, rootContainer, navCallbacks, studyState.examReport);
    return;
  }

  if (!studyState.remainingSeconds) {
    studyState.remainingSeconds = session.duration_seconds || 900;
  }

  const formatTime = (sec) => {
    const m = Math.floor(Math.max(0, sec) / 60);
    const s = Math.max(0, sec) % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  subView.innerHTML = `
    <div class="timer-banner">
      <div>
        <div style="font-weight:700; font-size:15.5px;">${escapeHtml(session.title)}</div>
        <div style="font-size:12.5px; color:var(--text-secondary);">
          Chế độ: <strong>${session.mode === "EXAM" ? "Thi thử nghiêm túc" : session.mode === "RETRY_WRONG" ? "Ôn lại câu sai" : "Luyện tập mở"}</strong>
          • Tổng số: ${session.questions.length} câu hỏi
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
        <button type="button" class="btn btn-soft btn-sm" id="toggleSplitDocBtn">
          ${studyState.showSplitReader ? "✕ Đóng khung tra cứu tài liệu" : "📖 Chia đôi màn hình: Tra cứu luật"}
        </button>
        <div class="countdown-clock" id="examClockDisplay">⏱ ${formatTime(studyState.remainingSeconds)}</div>
        <button type="button" class="btn btn-primary" id="submitExamFinalBtn">Nộp bài & Chấm điểm</button>
      </div>
    </div>

    <div class="exam-split-workspace ${studyState.showSplitReader ? "with-reader" : ""}" id="examSplitGrid">
      <div id="examQuestionsColumn">
        ${session.questions
          .map((q, idx) => renderSingleExamQuestionCard(q, idx))
          .join("")}
      </div>

      ${
        studyState.showSplitReader
          ? `<aside class="panel-card" style="position:sticky; top:142px; max-height:calc(100vh - 165px); overflow-y:auto;" id="splitSourcePane">
              <div class="panel-head">
                <h3>📖 Tra cứu Tài liệu gốc song song</h3>
              </div>
              <div id="splitDocSelectorWrap" style="margin-bottom:12px;">Đang tải tài liệu nguồn...</div>
              <div id="splitDocContentWrap"></div>
            </aside>`
          : ""
      }
    </div>
  `;

  // Khởi động đồng hồ đếm ngược
  clearExamTimer();
  studyState.timerInterval = setInterval(() => {
    studyState.remainingSeconds -= 1;
    studyState.elapsedSeconds += 1;
    const clockEl = document.getElementById("examClockDisplay");
    if (clockEl) {
      clockEl.textContent = `⏱ ${formatTime(studyState.remainingSeconds)}`;
    }
    if (studyState.remainingSeconds <= 0) {
      clearExamTimer();
      showToast("Đã hết thời gian làm bài! Hệ thống tự động thu bài và chấm điểm.");
      triggerSubmitExam(subView, rootContainer, navCallbacks);
    }
  }, 1000);

  // Tương tác chọn đáp án MCQ / Đúng-Sai
  subView.querySelectorAll(".option-choice").forEach((optEl) => {
    optEl.addEventListener("click", () => {
      const qCard = optEl.closest(".exam-q-card");
      qCard.querySelectorAll(".option-choice").forEach((x) => x.classList.remove("selected"));
      optEl.classList.add("selected");
      qCard.dataset.selectedChoice = optEl.dataset.val;
    });
  });

  // Nút chấm thử tức thì từng câu ở chế độ PRACTICE / RETRY_WRONG
  subView.querySelectorAll(".instant-check-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const qCard = btn.closest(".exam-q-card");
      const qid = Number(qCard.dataset.qid);
      const uChoice = qCard.dataset.selectedChoice || "";
      const uReason = qCard.querySelector(".reasoning-input")?.value || "";
      try {
        const res = await apiFetch(`/api/questions/${qid}/check`, {
          method: "POST",
          body: { user_choice: uChoice, user_reasoning: uReason },
        });
        const fbBox = qCard.querySelector(".instant-feedback-box");
        fbBox.classList.remove("hidden");
        fbBox.innerHTML = `
          <div class="citation-box">
            <div style="font-weight:700; color:${res.is_correct ? "var(--status-active-text)" : "var(--status-expired-text)"}; margin-bottom:4px;">
              ${res.is_correct ? "✅" : "❌"} ${escapeHtml(res.feedback)}
            </div>
            <div style="margin-bottom:6px;"><strong>Giải thích chuẩn:</strong> ${escapeHtml(res.explanation)}</div>
            <div style="font-size:13px; color:var(--text-secondary);">
              <strong>Trích dẫn nguyên văn (${escapeHtml(res.citation_label)}):</strong>
              <em>"${escapeHtml(res.verbatim_quote)}"</em>
            </div>
          </div>
        `;
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  // Chế độ chia đôi màn hình đọc tài liệu gốc
  subView.querySelector("#toggleSplitDocBtn")?.addEventListener("click", () => {
    studyState.showSplitReader = !studyState.showSplitReader;
    renderActiveExamWorkspace(subView, rootContainer, navCallbacks);
  });

  if (studyState.showSplitReader) {
    loadSplitReaderPane(subView, session.questions);
  }

  subView.querySelector("#submitExamFinalBtn")?.addEventListener("click", () => {
    triggerSubmitExam(subView, rootContainer, navCallbacks);
  });
}

function renderSingleExamQuestionCard(q, idx) {
  const typeBadge =
    q.question_type === "MCQ"
      ? "Trắc nghiệm"
      : q.question_type === "TRUE_FALSE"
      ? "Nhận định Đúng / Sai & Giải thích"
      : q.question_type === "CASE_STUDY"
      ? "Bài tập tình huống (IRAC)"
      : "Thẻ ghi nhớ";

  let inputArea = "";
  if (q.question_type === "MCQ") {
    inputArea = q.options
      .map((opt) => {
        const letter = opt.slice(0, 1);
        return `<div class="option-choice" data-val="${escapeHtml(letter)}"><span>${escapeHtml(opt)}</span></div>`;
      })
      .join("");
  } else if (q.question_type === "TRUE_FALSE") {
    inputArea = `
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
        <div class="option-choice" data-val="Đúng" style="justify-content:center; font-weight:700;">✓ Nhận định ĐÚNG</div>
        <div class="option-choice" data-val="Sai" style="justify-content:center; font-weight:700;">✕ Nhận định SAI</div>
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <label>Lập luận giải thích & Viện dẫn căn cứ pháp lý (Điều, Khoản...):</label>
        <textarea class="reasoning-input" rows="3" placeholder="Giải thích vì sao Đúng/Sai và nêu rõ căn cứ theo Điều/Khoản..."></textarea>
      </div>
    `;
  } else {
    inputArea = `
      <div class="form-group" style="margin-bottom:0;">
        <label>Bài phân tích theo khung 4 bước IRAC (Vấn đề pháp lý → Căn cứ điều luật → Lập luận → Kết luận):</label>
        <textarea class="reasoning-input" rows="6" placeholder="1. Vấn đề pháp lý:\n2. Căn cứ pháp lý áp dụng:\n3. Phân tích & Lập luận:\n4. Kết luận:"></textarea>
      </div>
    `;
  }

  const instantBtn =
    studyState.activeSession.mode !== "EXAM"
      ? `<button type="button" class="btn btn-soft btn-sm instant-check-btn" style="margin-top:10px;">✔ Kiểm tra đáp án & Xem trích dẫn</button>`
      : "";

  return `
    <article class="panel-card exam-q-card" data-qid="${q.id}" data-selected-choice="" style="margin-bottom:16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
        <div style="display:flex; gap:8px; align-items:center;">
          <span class="badge badge-mint">Câu ${idx + 1}</span>
          <span class="badge badge-sky">${typeBadge}</span>
        </div>
        <span style="font-size:12.5px; color:var(--text-muted);">Nguồn: ${escapeHtml(q.doc_title)}</span>
      </div>
      <div style="font-size:15.5px; font-weight:600; margin-bottom:14px; white-space:pre-line;">${escapeHtml(q.prompt)}</div>
      ${inputArea}
      ${instantBtn}
      <div class="instant-feedback-box hidden"></div>
    </article>
  `;
}

async function loadSplitReaderPane(subView, questions) {
  const uniqueDocIds = [...new Set(questions.map((q) => q.document_id))];
  const wrapSel = subView.querySelector("#splitDocSelectorWrap");
  const wrapBody = subView.querySelector("#splitDocContentWrap");
  if (!wrapSel || !wrapBody || uniqueDocIds.length === 0) return;

  const docs = await Promise.all(uniqueDocIds.map((id) => apiFetch(`/api/documents/${id}`)));
  wrapSel.innerHTML = `
    <select id="splitPaneDocSelect">
      ${docs.map((d) => `<option value="${d.id}">${escapeHtml(d.title)}</option>`).join("")}
    </select>
  `;

  const renderDocChunks = (docObj) => {
    wrapBody.innerHTML = docObj.chunks
      .map(
        (c) => `
      <div style="padding:12px; border-radius:10px; background:var(--bg-elevated); border:1px solid var(--border-subtle); margin-bottom:10px;">
        <div class="badge badge-mint" style="margin-bottom:6px;">${escapeHtml(c.citation_label)}</div>
        <div class="legal-serif" style="font-size:14px;">${escapeHtml(c.content)}</div>
      </div>
    `
      )
      .join("");
  };

  renderDocChunks(docs[0]);
  wrapSel.querySelector("#splitPaneDocSelect")?.addEventListener("change", (e) => {
    const picked = docs.find((d) => String(d.id) === String(e.target.value)) || docs[0];
    renderDocChunks(picked);
  });
}

async function triggerSubmitExam(subView, rootContainer, navCallbacks) {
  clearExamTimer();
  const cards = [...subView.querySelectorAll(".exam-q-card")];
  const answers = cards.map((card) => ({
    question_id: Number(card.dataset.qid),
    user_choice: card.dataset.selectedChoice || "",
    user_reasoning: card.querySelector(".reasoning-input")?.value || "",
  }));

  try {
    const report = await apiFetch(`/api/exams/${studyState.activeSession.session_id}/submit`, {
      method: "POST",
      body: {
        answers,
        time_spent_seconds: Math.max(5, studyState.elapsedSeconds),
      },
    });
    studyState.examReport = report;
    await navCallbacks.refreshHeader();
    renderExamResultReport(subView, rootContainer, navCallbacks, report);
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderExamResultReport(subView, rootContainer, navCallbacks, report) {
  subView.innerHTML = `
    <section class="hero-breeze" style="margin-bottom:20px;">
      <div>
        <div style="font-size:13px; text-transform:uppercase; font-weight:600; opacity:0.9;">Kết quả chấm điểm & Đối chiếu căn cứ pháp lý</div>
        <h1>Điểm số: ${report.score_scale_10.toFixed(2)} / 10.0</h1>
        <p>Đạt chuẩn ${report.correct_count}/${report.total_questions} câu • Thời gian hoàn thành: ${report.time_spent_seconds} giây</p>
      </div>
      <div class="hero-actions">
        <button class="btn btn-white" id="reportNewExamBtn">+ Tạo đề mới</button>
        <button class="btn btn-glass" id="reportRetryWrongBtn">🔁 Làm lại các câu sai</button>
      </div>
    </section>

    <div class="panel-card" style="margin-bottom:20px;">
      <h3 style="margin-top:0;">📊 Phân tích Mức độ Vững Kiến thức theo Chương / Chế định</h3>
      <div style="display:grid; gap:10px;">
        ${report.topic_breakdown
          .map(
            (tb) => `
          <div>
            <div style="display:flex; justify-content:space-between; font-size:13.5px; margin-bottom:4px;">
              <span><strong>${escapeHtml(tb.topic)}</strong> <small style="color:var(--text-muted);">(${escapeHtml(tb.doc_title)})</small></span>
              <span class="badge ${tb.needs_review ? "badge-expired" : "badge-active"}">
                ${tb.correct}/${tb.total} câu (${tb.accuracy_percent}%) ${tb.needs_review ? "• Cần ôn lại" : "• Nắm vững"}
              </span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${tb.accuracy_percent}%;"></div>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    </div>

    <div>
      ${report.results
        .map(
          (r, i) => `
        <article class="panel-card" style="margin-bottom:16px; border-left:4px solid ${r.is_correct ? "#10b981" : "#ef4444"};">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <span class="badge ${r.is_correct ? "badge-active" : "badge-expired"}">
              Câu ${i + 1}: ${r.is_correct ? "Đạt yêu cầu" : "Cần xem lại"} (${r.score_earned}/1.0 điểm)
            </span>
            <button class="btn btn-outline btn-sm jump-source-chunk-btn" data-doc-id="${r.document_id}" data-chunk-id="${r.chunk_id}">
              📖 Mở đoạn gốc: ${escapeHtml(r.citation_label)}
            </button>
          </div>
          <div style="font-weight:600; margin-bottom:10px; white-space:pre-line;">${escapeHtml(r.prompt)}</div>

          <div style="font-size:13.5px; background:var(--bg-elevated); padding:10px 14px; border-radius:10px; margin-bottom:10px;">
            <div><strong>Bài làm của bạn:</strong> ${escapeHtml(r.user_choice || "(Chưa chọn)")} ${r.user_reasoning ? `— <em>${escapeHtml(r.user_reasoning)}</em>` : ""}</div>
            <div style="margin-top:4px;"><strong>Đáp án chuẩn:</strong> <span style="white-space:pre-line;">${escapeHtml(r.correct_answer)}</span></div>
            <div style="margin-top:4px; color:var(--accent-soft-text);"><strong>Nhận xét chấm bài:</strong> ${escapeHtml(r.feedback)}</div>
          </div>

          <div class="citation-box">
            <div><strong>Giải thích học thuật:</strong> ${escapeHtml(r.explanation)}</div>
            <div style="margin-top:6px;">
              <strong>Trích dẫn nguyên văn từ tài liệu nguồn (${escapeHtml(r.citation_label)}):</strong><br/>
              <em class="legal-serif" style="font-size:14px;">"${escapeHtml(r.verbatim_quote)}"</em>
            </div>
          </div>
        </article>
      `
        )
        .join("")}
    </div>
  `;

  subView.querySelector("#reportNewExamBtn")?.addEventListener("click", () => {
    studyState.activeSession = null;
    studyState.examReport = null;
    studyState.tab = "builder";
    renderStudyView(rootContainer, navCallbacks);
  });

  subView.querySelector("#reportRetryWrongBtn")?.addEventListener("click", async () => {
    try {
      const retrySession = await apiFetch("/api/exams", {
        method: "POST",
        body: { title: "Làm lại các câu sai", mode: "RETRY_WRONG", question_count: 10, duration_minutes: 15 },
      });
      studyState.activeSession = retrySession;
      studyState.examReport = null;
      studyState.remainingSeconds = retrySession.duration_seconds;
      studyState.elapsedSeconds = 0;
      renderStudyView(rootContainer, navCallbacks);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  subView.querySelectorAll(".jump-source-chunk-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      navCallbacks.navigate("materials", {
        readDocId: Number(btn.dataset.docId),
        focusChunkId: Number(btn.dataset.chunkId),
      });
    });
  });
}

/* ======================== 3. THẺ GHI NHỚ FLASHCARDS (SM-2) ======================== */
async function renderFlashcardsDeck(subView) {
  const cards = await apiFetch("/api/flashcards");
  if (cards.length === 0) {
    subView.innerHTML = `
      <div class="panel-card" style="text-align:center; padding:42px;">
        <h3>Chưa có thẻ ghi nhớ Flashcard nào</h3>
        <p style="color:var(--text-secondary);">Hãy bấm <strong>Sinh câu hỏi</strong> trong Kho tài liệu để tạo bộ thẻ ghi nhớ khái niệm, thời hiệu và thẩm quyền Hiến định!</p>
      </div>
    `;
    return;
  }

  if (studyState.flashIndex >= cards.length) {
    studyState.flashIndex = 0;
  }
  const card = cards[studyState.flashIndex];

  subView.innerHTML = `
    <div class="flashcard-stage">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <span class="badge badge-mint">Thẻ ${studyState.flashIndex + 1} / ${cards.length} • ${escapeHtml(card.course_name)}</span>
        <span style="font-size:12.5px; color:var(--text-muted);">
          Chu kỳ SM-2 hiện tại: ${card.interval_days} ngày (Hệ số dễ: ${card.ease_factor})
        </span>
      </div>

      <div class="flashcard-box" id="flashcardFlipBox">
        <span class="badge badge-sky" style="margin-bottom:14px;">
          ${studyState.flashFlipped ? "MẶT SAU — ĐÁP ÁN & TRÍCH DẪN NGUỒN" : "MẶT TRƯỚC — BẤM ĐỂ LẬT THẺ"}
        </span>
        <div style="font-size:18px; font-weight:600; line-height:1.65; white-space:pre-line;">
          ${escapeHtml(studyState.flashFlipped ? card.correct_answer : card.prompt)}
        </div>
        ${
          studyState.flashFlipped
            ? `<div class="citation-box" style="text-align:left; width:100%; margin-top:18px;">
                <strong>Căn cứ: ${escapeHtml(card.citation_label)}</strong><br/>
                <em>"${escapeHtml(card.verbatim_quote)}"</em>
              </div>`
            : `<p style="font-size:12.5px; color:var(--text-muted); margin-top:18px;">Nhấp vào thẻ để đối chiếu khái niệm & điều luật gốc</p>`
        }
      </div>

      <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:10px; margin-top:16px;">
        <button class="btn btn-danger-soft sm2-rate-btn" data-q="1">1 • Quên (Ôn lại ngày mai)</button>
        <button class="btn btn-outline sm2-rate-btn" data-q="3">3 • Hơi khó</button>
        <button class="btn btn-soft sm2-rate-btn" data-q="4">4 • Nhớ tốt</button>
        <button class="btn btn-primary sm2-rate-btn" data-q="5">5 • Rất dễ</button>
      </div>
    </div>
  `;

  subView.querySelector("#flashcardFlipBox")?.addEventListener("click", () => {
    studyState.flashFlipped = !studyState.flashFlipped;
    renderFlashcardsDeck(subView);
  });

  subView.querySelectorAll(".sm2-rate-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const quality = Number(btn.dataset.q);
      const res = await apiFetch(`/api/flashcards/${card.id}/review`, {
        method: "POST",
        body: { quality },
      });
      showToast(`Đã lưu lịch SM-2: hẹn ôn lại sau ${res.interval_days} ngày!`);
      studyState.flashFlipped = false;
      studyState.flashIndex = (studyState.flashIndex + 1) % cards.length;
      renderFlashcardsDeck(subView);
    });
  });
}

/* ======================== 4. NGÂN HÀNG CÂU HỎI & LỊCH SỬ BÀI THI ======================== */
async function renderQuestionBankAndHistory(subView, rootContainer, navCallbacks) {
  const [questions, exams] = await Promise.all([
    apiFetch("/api/questions"),
    apiFetch("/api/exams"),
  ]);

  subView.innerHTML = `
    <div class="grid-2col">
      <section class="panel-card">
        <div class="panel-head">
          <h2>📚 Ngân hàng Câu hỏi Bám sát Nguồn (${questions.length})</h2>
        </div>
        <div style="max-height:560px; overflow-y:auto;">
          ${questions
            .map(
              (q) => `
            <div class="list-item-row">
              <div>
                <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
                  <span class="badge badge-sky">${escapeHtml(q.question_type)}</span>
                  <span class="badge badge-mint">${escapeHtml(q.citation_label)}</span>
                  ${q.my_wrong_count > 0 ? `<span class="badge badge-expired">Bạn sai ${q.my_wrong_count} lần</span>` : ""}
                </div>
                <div style="font-weight:600; font-size:14px;">${escapeHtml(q.prompt)}</div>
                <div style="font-size:12.5px; color:var(--text-muted); margin-top:3px;">
                  Trích nguyên văn: <em>"${escapeHtml(q.verbatim_quote.slice(0, 140))}..."</em>
                </div>
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      </section>

      <section class="panel-card">
        <div class="panel-head">
          <h2>🕒 Lịch sử Bài Thi Cá nhân của Bạn (${exams.length})</h2>
        </div>
        ${
          exams.length === 0
            ? `<p style="color:var(--text-secondary);">Bạn chưa có bài kiểm tra nào được lưu. Hãy tạo đề thi thử đầu tiên!</p>`
            : exams
                .map(
                  (ex) => `
              <div class="list-item-row">
                <div>
                  <div style="font-weight:600;">${escapeHtml(ex.title)}</div>
                  <div style="font-size:12.5px; color:var(--text-muted);">
                    ${escapeHtml(ex.started_at.slice(0, 16))} • ${ex.total_questions} câu • ${ex.status === "COMPLETED" ? `Đúng ${ex.correct_count}/${ex.total_questions}` : "Đang làm dở"}
                  </div>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                  ${
                    ex.status === "COMPLETED"
                      ? `<span class="badge badge-active">${ex.score_scale_10.toFixed(2)} / 10</span>`
                      : `<button class="btn btn-primary btn-sm resume-hist-btn" data-sid="${ex.id}">Làm tiếp</button>`
                  }
                </div>
              </div>
            `
                )
                .join("")
        }
      </section>
    </div>
  `;

  subView.querySelectorAll(".resume-hist-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      renderStudyView(rootContainer, navCallbacks, { resumeSessionId: Number(btn.dataset.sid) });
    });
  });
}
