/* ==========================================================================
   PHÂN KHU 2: KHO TÀI LIỆU & TRÌNH ĐỌC MỤC LỤC GỌN (CÂU 1, CÂU 2... + Ý NHỎ)
   ========================================================================== */

import {
  getCurrentUser,
  loadState,
  logTeamActivity,
  recordDailyStudy,
  saveState,
} from "../db.js";
import { analyzeDocumentWithGemini } from "../gemini.js";
import {
  extractTextFromBrowserFile,
  parseDocumentIntoSections,
} from "../parser.js";
import { generateQuestionsFromDocuments } from "../question-engine.js";
import {
  closeModal,
  docTypeLabel,
  escapeHtml,
  initialsOf,
  nowIsoLocal,
  openModal,
  showToast,
  simpleHash,
  statusBadgeHtml,
} from "../utils.js";

let matState = {
  courseId: "",
  docType: "",
  status: "",
  readDocId: null,
  focusSecId: null,
  fontMode: "sans", // mặc định chữ không chân hiện đại, có nút chuyển sang chữ có chân
};

export async function renderMaterialsView(container, nav, params = {}) {
  if (params.readDocId) {
    matState.readDocId = Number(params.readDocId);
    matState.focusSecId = params.focusSecId || null;
  } else if (params.resetReader) {
    matState.readDocId = null;
  }

  const state = await loadState();

  if (matState.readDocId) {
    const doc = state.documents.find((d) => d.id === matState.readDocId);
    if (doc) {
      await renderCleanDocumentReader(container, nav, state, doc, matState.focusSecId);
      return;
    }
    matState.readDocId = null;
  }

  const filteredDocs = state.documents.filter((d) => {
    if (matState.courseId && String(d.courseId) !== String(matState.courseId)) return false;
    if (matState.docType && d.docType !== matState.docType) return false;
    if (matState.status && d.effectiveStatus !== matState.status) return false;
    return true;
  });

  const countByCourse = (cid) => state.documents.filter((d) => d.courseId === cid).length;
  const foundation = state.courses.filter((c) => c.category === "FOUNDATION");
  const specialized = state.courses.filter((c) => c.category === "SPECIALIZED");

  container.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:14px; margin-bottom:20px;">
      <div>
        <h1 style="margin:0; font-size:22px;">📚 Kho Tài Liệu Môn Học & Nguồn Pháp Lý</h1>
        <p style="margin:4px 0 0; color:var(--text-secondary); font-size:14px;">
          Hỗ trợ đọc trực tiếp <code>.pdf</code>, <code>.docx</code>, <code>.md</code>, <code>.txt</code> ngay trên trình duyệt — tự động rút gọn mục lục chỉ còn <strong>Câu 1, Câu 2...</strong> (hoặc <strong>Điều 1, Điều 2...</strong>) kèm các ý nhỏ bên trong.
        </p>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:10px;">
        <button class="btn btn-outline" id="matSyncPackBtn">☁️ Xuất / Nhập Gói Nhóm</button>
        <button class="btn btn-soft" id="addCourseBtn">+ Thêm môn học</button>
        <button class="btn btn-primary" id="openUploadBtn">+ Tải lên tài liệu mới</button>
      </div>
    </div>

    <div class="materials-layout">
      <aside class="panel-card" style="padding:16px;">
        <button class="course-pill-item ${matState.courseId === "" ? "active" : ""}" data-cid="">
          <span>Tất cả môn học</span>
          <span class="badge badge-mint">${state.documents.length}</span>
        </button>

        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin:14px 8px 6px;">
          Kiến thức Cơ sở
        </div>
        ${foundation
          .map(
            (c) => `
          <button class="course-pill-item ${String(matState.courseId) === String(c.id) ? "active" : ""}" data-cid="${c.id}">
            <span>${escapeHtml(c.name)}</span>
            <span class="badge badge-sky">${countByCourse(c.id)}</span>
          </button>`
          )
          .join("")}

        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin:14px 8px 6px;">
          Chuyên ngành Luật
        </div>
        ${specialized
          .map(
            (c) => `
          <button class="course-pill-item ${String(matState.courseId) === String(c.id) ? "active" : ""}" data-cid="${c.id}">
            <span>${escapeHtml(c.name)}</span>
            <span class="badge badge-sky">${countByCourse(c.id)}</span>
          </button>`
          )
          .join("")}
      </aside>

      <div>
        <div class="panel-card" style="padding:13px 18px; margin-bottom:16px; display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between;">
          <div style="display:flex; flex-wrap:wrap; gap:10px;">
            <select id="filterTypeSel" style="width:auto;">
              <option value="">Tất cả loại tài liệu</option>
              <option value="STATUTE" ${matState.docType === "STATUTE" ? "selected" : ""}>Văn bản QPPL</option>
              <option value="TEXTBOOK" ${matState.docType === "TEXTBOOK" ? "selected" : ""}>Giáo trình / Bài giảng</option>
              <option value="PRECEDENT" ${matState.docType === "PRECEDENT" ? "selected" : ""}>Án lệ</option>
              <option value="NOTE" ${matState.docType === "NOTE" ? "selected" : ""}>Đề cương / Câu hỏi ôn tập</option>
            </select>
            <select id="filterStatusSel" style="width:auto;">
              <option value="">Mọi trạng thái hiệu lực</option>
              <option value="ACTIVE" ${matState.status === "ACTIVE" ? "selected" : ""}>● Còn hiệu lực</option>
              <option value="AMENDED" ${matState.status === "AMENDED" ? "selected" : ""}>◐ Đã sửa đổi, bổ sung</option>
              <option value="EXPIRED" ${matState.status === "EXPIRED" ? "selected" : ""}>✕ Hết hiệu lực</option>
            </select>
          </div>
          <span style="font-size:13px; color:var(--text-secondary);">Đang có <strong>${filteredDocs.length}</strong> nguồn tài liệu</span>
        </div>

        ${
          filteredDocs.length === 0
            ? `<div class="panel-card" style="text-align:center; padding:42px 20px;">
                <h3 style="margin-top:0;">Chưa có nguồn tài liệu nào</h3>
                <p style="color:var(--text-secondary);">Nhấn <strong>+ Tải lên tài liệu mới</strong> để chọn tệp <code>.docx</code>, <code>.pdf</code>, <code>.md</code> hoặc dán nội dung đề cương của bạn.</p>
              </div>`
            : `<div class="doc-grid">
                ${filteredDocs
                  .map((d) => {
                    const course = state.courses.find((c) => c.id === d.courseId);
                    const qCount = state.questions.filter((q) => q.documentId === d.id).length;
                    return `
                    <article class="doc-card">
                      <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start;">
                        <span class="badge badge-sky">${escapeHtml(course?.name || "Môn Luật")}</span>
                        ${statusBadgeHtml(d.effectiveStatus)}
                      </div>
                      <h3 style="margin:2px 0; font-size:16px; cursor:pointer;" class="open-doc-btn" data-id="${d.id}">
                        ${escapeHtml(d.title)}
                      </h3>
                      <div class="doc-meta-table">
                        <div><strong>Phân loại:</strong> ${escapeHtml(docTypeLabel(d.docType))}${d.docNumber ? ` • <strong>Số hiệu:</strong> ${escapeHtml(d.docNumber)}` : ""}</div>
                        <div><strong>Cơ quan / Tác giả:</strong> ${escapeHtml(d.issuer)}</div>
                        <div style="display:flex; justify-content:space-between;">
                          <span><strong>Mục lục gọn:</strong> ${d.sections?.length || 0} mục • ${qCount} câu hỏi thi</span>
                          ${d.sourceUrl ? `<a href="${escapeHtml(d.sourceUrl)}" target="_blank" rel="noopener" style="color:var(--accent-secondary); font-weight:600; text-decoration:none;">Nguồn gốc ↗</a>` : ""}
                        </div>
                      </div>
                      <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; color:var(--text-muted); margin-top:auto;">
                        <span style="display:inline-flex; align-items:center; gap:6px;">
                          <span class="avatar-circle" style="width:22px; height:22px; font-size:10px; background:${escapeHtml(d.contributorColor || "#0D9488")}">${escapeHtml(initialsOf(d.contributorName || "TV"))}</span>
                          Đóng góp: <strong>${escapeHtml(d.contributorName || "Thành viên")}</strong>
                        </span>
                        <button class="btn-icon-mini del-doc-btn" data-id="${d.id}" title="Xóa tài liệu này">Xóa</button>
                      </div>
                      <div style="display:flex; flex-wrap:wrap; gap:8px; padding-top:6px; border-top:1px solid var(--border-subtle);">
                        <button class="btn btn-primary btn-sm open-doc-btn" data-id="${d.id}">📖 Mở đọc (${d.sections?.length || 0} mục)</button>
                        <button class="btn btn-soft btn-sm gen-direct-q-btn" data-id="${d.id}">✨ Tạo câu hỏi trực tiếp</button>
                      </div>
                    </article>`;
                  })
                  .join("")}
              </div>`
        }
      </div>
    </div>
  `;

  container.querySelectorAll(".course-pill-item").forEach((b) => {
    b.addEventListener("click", () => {
      matState.courseId = b.dataset.cid || "";
      renderMaterialsView(container, nav);
    });
  });

  container.querySelector("#filterTypeSel")?.addEventListener("change", (e) => {
    matState.docType = e.target.value;
    renderMaterialsView(container, nav);
  });

  container.querySelector("#filterStatusSel")?.addEventListener("change", (e) => {
    matState.status = e.target.value;
    renderMaterialsView(container, nav);
  });

  container.querySelector("#matSyncPackBtn")?.addEventListener("click", () => nav.openSyncModal());
  container.querySelector("#openUploadBtn")?.addEventListener("click", () =>
    openUploadModal(state, () => renderMaterialsView(container, nav))
  );
  container.querySelector("#addCourseBtn")?.addEventListener("click", () =>
    openNewCourseModal(state, () => renderMaterialsView(container, nav))
  );

  container.querySelectorAll(".open-doc-btn").forEach((b) => {
    b.addEventListener("click", () => {
      matState.readDocId = Number(b.dataset.id);
      matState.focusSecId = null;
      renderMaterialsView(container, nav);
    });
  });

  container.querySelectorAll(".del-doc-btn").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = Number(b.dataset.id);
      if (!window.confirm("Xóa tài liệu này và các câu hỏi đi kèm khỏi kho?")) return;
      state.documents = state.documents.filter((d) => d.id !== id);
      state.questions = state.questions.filter((q) => q.documentId !== id);
      await saveState();
      showToast("Đã xóa tài liệu.");
      renderMaterialsView(container, nav);
    });
  });

  container.querySelectorAll(".gen-direct-q-btn").forEach((b) => {
    b.addEventListener("click", async () => {
      const docId = Number(b.dataset.id);
      b.disabled = true;
      b.textContent = "Đang tạo...";
      try {
        const res = await generateQuestionsFromDocuments({
          documentIds: [docId],
          questionTypes: ["MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY"],
          count: 8,
          difficulty: "MEDIUM",
          questionStyle: "LONG_DETAILED",
          preferGemini: true,
        });
        showToast(`Đã tạo ${res.generatedCount} câu hỏi trực tiếp (${res.engineUsed})!`);
        if (res.aiNotice) showToast(res.aiNotice, true);
        renderMaterialsView(container, nav);
      } catch (err) {
        showToast(err.message, true);
        b.disabled = false;
        b.textContent = "✨ Tạo câu hỏi trực tiếp";
      }
    });
  });

  if (params.openUpload) {
    openUploadModal(state, () => renderMaterialsView(container, nav));
  }
}

/* ======================== TRÌNH ĐỌC MỤC LỤC GỌN (CHỈ CÂU 1, CÂU 2...) ======================== */
async function renderCleanDocumentReader(container, nav, state, doc, focusSecId) {
  const me = getCurrentUser();
  const uid = me ? me.id : 0;
  const course = state.courses.find((c) => c.id === doc.courseId);
  const targetSecId = focusSecId || state.docProgress[`${uid}_${doc.id}`]?.lastSectionId || doc.sections[0]?.id;

  if (uid && targetSecId) {
    state.docProgress[`${uid}_${doc.id}`] = { lastSectionId: targetSecId, openedAt: nowIsoLocal() };
    await saveState(false);
  }

  const docNotes = state.annotations.filter(
    (a) => a.documentId === doc.id && (a.isShared || a.userId === uid)
  );

  container.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; margin-bottom:14px;">
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
        <button class="btn btn-outline btn-sm" id="backLibBtn">← Quay lại Kho tài liệu</button>
        <span class="badge badge-sky">${escapeHtml(course?.name || "Môn Luật")}</span>
        ${statusBadgeHtml(doc.effectiveStatus)}
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-soft btn-sm" id="fontSwitchBtn">
          Aa Font: ${matState.fontMode === "sans" ? "Hiện đại dễ đọc" : "Có chân sách luật"}
        </button>
        <button class="btn btn-soft btn-sm" id="geminiAnalyzeBtn">🤖 ${doc.aiAnalysis ? "Phân tích lại AI" : "Phân tích bằng Gemini AI"}</button>
        <button class="btn btn-primary btn-sm" id="examFromDocBtn">⚡ Luyện thi từ tài liệu này</button>
      </div>
    </div>

    <div class="panel-card" style="margin-bottom:16px;">
      <h1 style="margin:0 0 6px; font-size:20px;">${escapeHtml(doc.title)}</h1>
      <div style="display:flex; flex-wrap:wrap; gap:16px; font-size:13px; color:var(--text-secondary);">
        <span><strong>Số hiệu:</strong> ${escapeHtml(doc.docNumber || "Đề cương / Giáo trình")}</span>
        <span><strong>Cơ quan / Tác giả:</strong> ${escapeHtml(doc.issuer)}</span>
        <span><strong>Tổng số mục chính:</strong> ${doc.sections.length} mục gọn</span>
        ${doc.sourceUrl ? `<a href="${escapeHtml(doc.sourceUrl)}" target="_blank" rel="noopener" style="color:var(--accent-secondary); font-weight:600;">Xem nguồn gốc ↗</a>` : ""}
      </div>
    </div>

    ${
      doc.aiAnalysis
        ? `<section class="panel-card" style="margin-bottom:18px; border-color:var(--accent-primary); background:var(--bg-elevated);">
            <div class="panel-head">
              <h3>🤖 Tóm tắt & Phân tích học thuật (${escapeHtml(doc.aiAnalysis.analyzedByModel || "Gemini AI")})</h3>
            </div>
            <p style="margin-top:0;">${escapeHtml(doc.aiAnalysis.executiveSummary)}</p>
            <div class="grid-2col" style="margin-bottom:0;">
              <div>
                <h4 style="margin:0 0 8px; font-size:14px;">📌 Khái niệm & Quy định cốt lõi</h4>
                <div style="display:grid; gap:7px;">
                  ${(doc.aiAnalysis.coreConcepts || [])
                    .map(
                      (c) => `
                    <div style="padding:8px 11px; border-radius:9px; background:var(--bg-surface); border:1px solid var(--border-subtle); font-size:13px;">
                      <strong>${escapeHtml(c.title)}</strong> <span class="badge badge-sky">${escapeHtml(c.refLabel)}</span>
                      <div style="color:var(--text-secondary); margin-top:2px;">${escapeHtml(c.summary)}</div>
                    </div>`
                    )
                    .join("")}
                </div>
              </div>
              <div>
                <h4 style="margin:0 0 6px; font-size:14px;">⚠️ Điểm dễ nhầm & Bẫy đề thi</h4>
                <ul style="margin:0 0 12px; padding-left:18px; font-size:13px; color:var(--text-secondary);">
                  ${(doc.aiAnalysis.examTraps || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("")}
                </ul>
                <h4 style="margin:0 0 6px; font-size:14px;">🎯 Lời khuyên ôn tập</h4>
                <ul style="margin:0; padding-left:18px; font-size:13px; color:var(--text-secondary);">
                  ${(doc.aiAnalysis.studyTips || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("")}
                </ul>
              </div>
            </div>
          </section>`
        : ""
    }

    <div class="reader-shell">
      <!-- CỘT TRÁI: MỤC LỤC SIÊU GỌN (CHỈ HIỆN CÂU 1, CÂU 2, CÂU 3...) -->
      <aside class="panel-card reader-toc">
        <h3 style="margin:0 0 10px; font-size:14.5px;">📑 Mục lục (${doc.sections.length})</h3>
        <div class="compact-toc-grid">
          ${doc.sections
            .map(
              (sec) => `
            <button
              class="toc-short-btn ${sec.id === targetSecId ? "active" : ""}"
              data-sec-id="${sec.id}"
              title="${escapeHtml(sec.shortLabel + ": " + sec.title)}"
            >
              ${escapeHtml(sec.shortLabel)}
            </button>`
            )
            .join("")}
        </div>
      </aside>

      <!-- CỘT GIỮA: MỖI CÂU LÀ 1 KHỐI RÕ RÀNG, BÊN TRONG LÀ CÁC Ý NHỎ PHÂN CẤP -->
      <section>
        ${doc.sections
          .map(
            (sec) => `
          <article class="legal-clause-card ${sec.id === targetSecId ? "focused-clause" : ""}" id="sec-${sec.id}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <div>
                <span class="badge badge-mint" style="font-size:12.5px;">${escapeHtml(sec.shortLabel)}</span>
                ${sec.chapterContext ? `<span style="font-size:12px; color:var(--text-muted); margin-left:6px;">${escapeHtml(sec.chapterContext)}</span>` : ""}
              </div>
              <button class="btn btn-outline btn-sm note-sec-btn" data-sec-id="${sec.id}" data-label="${escapeHtml(sec.shortLabel)}">
                🖍 Ghi chú
              </button>
            </div>

            <h2 class="clause-main-title">${escapeHtml(sec.title)}</h2>

            <div class="sub-tree ${matState.fontMode === "serif" ? "serif-mode" : "sans-mode"}">
              ${(sec.subItems || [])
                .map((it) => {
                  if (it.kind === "sub_heading") {
                    return `<div class="sub-item-heading">${escapeHtml(it.text)}</div>`;
                  }
                  if (it.kind === "bullet") {
                    return `<div class="sub-item-bullet">${escapeHtml(it.text)}</div>`;
                  }
                  if (it.kind === "callout") {
                    return `<div class="sub-item-callout">${escapeHtml(it.text)}</div>`;
                  }
                  return `<div class="sub-item-paragraph">${escapeHtml(it.text)}</div>`;
                })
                .join("")}
            </div>
          </article>`
          )
          .join("")}
      </section>

      <!-- CỘT PHẢI: HIGHLIGHT & GHI CHÚ -->
      <aside class="panel-card reader-notes">
        <h3 style="margin:0 0 8px; font-size:15px;">🖍 Ghi chú (${docNotes.length})</h3>
        <p style="font-size:12px; color:var(--text-muted); margin-top:0;">
          Bôi đen ý quan trọng rồi bấm <strong>Ghi chú</strong> trên câu tương ứng để lưu tóm tắt nhanh.
        </p>
        ${
          docNotes.length === 0
            ? `<div style="font-size:13px; color:var(--text-secondary);">Chưa có ghi chú nào.</div>`
            : docNotes
                .map(
                  (n) => `
                <div style="padding:10px 12px; border-radius:10px; background:var(--bg-elevated); border:1px solid var(--border-subtle); margin-bottom:9px; font-size:13px;">
                  <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                    <span class="badge badge-sky">${escapeHtml(n.sectionLabel)}</span>
                    <button class="btn-icon-mini del-note-btn" data-id="${n.id}">Xóa</button>
                  </div>
                  ${n.highlight ? `<blockquote style="margin:4px 0; padding-left:8px; border-left:3px solid var(--accent-primary); font-style:italic; color:var(--text-secondary);">"${escapeHtml(n.highlight)}"</blockquote>` : ""}
                  <div style="font-weight:500; margin-top:4px;">${escapeHtml(n.note)}</div>
                </div>`
                )
                .join("")
        }
      </aside>
    </div>
  `;

  if (targetSecId) {
    setTimeout(() => {
      document.getElementById(`sec-${targetSecId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  }

  container.querySelector("#backLibBtn")?.addEventListener("click", () => {
    matState.readDocId = null;
    renderMaterialsView(container, nav);
  });

  container.querySelector("#fontSwitchBtn")?.addEventListener("click", () => {
    matState.fontMode = matState.fontMode === "sans" ? "serif" : "sans";
    renderCleanDocumentReader(container, nav, state, doc, targetSecId);
  });

  container.querySelector("#examFromDocBtn")?.addEventListener("click", () => {
    nav.navigate("study", { tab: "builder", preselectDocId: doc.id });
  });

  container.querySelector("#geminiAnalyzeBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "🤖 Gemini đang đọc...";
    try {
      doc.aiAnalysis = await analyzeDocumentWithGemini(doc);
      await saveState();
      showToast("Đã phân tích học thuật xong bằng Gemini AI!");
      renderCleanDocumentReader(container, nav, state, doc, targetSecId);
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
      btn.textContent = "🤖 Phân tích bằng Gemini AI";
    }
  });

  container.querySelectorAll(".toc-short-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = btn.dataset.secId;
      matState.focusSecId = sid;
      container.querySelectorAll(".toc-short-btn").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      container.querySelectorAll(".legal-clause-card").forEach((x) => x.classList.remove("focused-clause"));
      const card = document.getElementById(`sec-${sid}`);
      card?.classList.add("focused-clause");
      card?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (uid) {
        state.docProgress[`${uid}_${doc.id}`] = { lastSectionId: sid, openedAt: nowIsoLocal() };
        await saveState(false);
      }
    });
  });

  container.querySelectorAll(".note-sec-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sid = btn.dataset.secId;
      const sLabel = btn.dataset.label;
      const selected = window.getSelection()?.toString().trim() || "";
      const body = openModal(
        `Thêm Ghi chú — ${sLabel}`,
        `
        <form id="noteForm">
          <div class="form-group">
            <label>Đoạn bôi đen (tùy chọn)</label>
            <textarea name="highlight">${escapeHtml(selected)}</textarea>
          </div>
          <div class="form-group">
            <label>Nội dung ghi chú *</label>
            <textarea name="note" placeholder="Ghi ý chính hoặc mẹo nhớ nhanh..." required></textarea>
          </div>
          <label style="display:flex; align-items:center; gap:8px; font-size:13.5px; margin-bottom:14px;">
            <input type="checkbox" name="isShared" checked /> Chia sẻ ghi chú này khi đồng bộ với nhóm
          </label>
          <div style="display:flex; justify-content:flex-end; gap:10px;">
            <button type="button" class="btn btn-outline" id="cancelNote">Hủy</button>
            <button type="submit" class="btn btn-primary">Lưu ghi chú</button>
          </div>
        </form>`
      );
      body.querySelector("#cancelNote")?.addEventListener("click", closeModal);
      body.querySelector("#noteForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        state.annotations.unshift({
          id: Date.now(),
          documentId: doc.id,
          sectionId: sid,
          sectionLabel: sLabel,
          userId: uid,
          highlight: String(fd.get("highlight") || "").trim(),
          note: String(fd.get("note") || "").trim(),
          isShared: fd.get("isShared") === "on",
        });
        await saveState();
        closeModal();
        renderCleanDocumentReader(container, nav, state, doc, sid);
      });
    });
  });

  container.querySelectorAll(".del-note-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.annotations = state.annotations.filter((a) => String(a.id) !== String(btn.dataset.id));
      await saveState();
      renderCleanDocumentReader(container, nav, state, doc, targetSecId);
    });
  });
}

/* ======================== HỘP THOẠI TẢI LÊN TÀI LIỆU ======================== */
function openUploadModal(state, onDone) {
  const courseOpts = state.courses
    .map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.code)})</option>`)
    .join("");

  const body = openModal(
    "Tải Lên Nguồn Tài Liệu Mới (.pdf, .docx, .md, .txt)",
    `
    <form id="uploadForm">
      <div class="form-grid">
        <div class="form-group full">
          <label>Môn học *</label>
          <select name="courseId" required>${courseOpts}</select>
        </div>
        <div class="form-group full">
          <label>Tên tài liệu / văn bản (để trống sẽ tự lấy theo tên file)</label>
          <input type="text" name="title" placeholder="VD: Đề cương 35 câu Lý luận chung về Nhà nước và Pháp luật" />
        </div>
        <div class="form-group">
          <label>Loại tài liệu *</label>
          <select name="docType">
            <option value="NOTE">Đề cương / Câu hỏi ôn tập</option>
            <option value="STATUTE">Văn bản QPPL</option>
            <option value="TEXTBOOK">Giáo trình / Bài giảng</option>
            <option value="PRECEDENT">Án lệ</option>
          </select>
        </div>
        <div class="form-group">
          <label>Số hiệu / Ký hiệu ngắn</label>
          <input type="text" name="docNumber" placeholder="VD: 35 Câu LLC, 91/2015/QH13..." />
        </div>
        <div class="form-group">
          <label>Cơ quan ban hành / Tác giả *</label>
          <input type="text" name="issuer" placeholder="VD: ĐH Luật, Quốc hội, Nhóm học tập..." required />
        </div>
        <div class="form-group">
          <label>Trạng thái hiệu lực</label>
          <select name="effectiveStatus">
            <option value="ACTIVE">Còn hiệu lực</option>
            <option value="AMENDED">Đã sửa đổi, bổ sung</option>
            <option value="EXPIRED">Hết hiệu lực</option>
          </select>
        </div>
        <div class="form-group full">
          <label>Liên kết gốc (vbpl.vn, congbao.chinhphu.vn... nếu có)</label>
          <input type="url" name="sourceUrl" placeholder="https://vbpl.vn/..." />
        </div>
        <div class="form-group full">
          <label>Chọn tệp từ máy (.docx, .pdf, .md, .txt)</label>
          <input type="file" id="browserFileInput" accept=".docx,.pdf,.md,.txt" />
        </div>
        <div class="form-group full">
          <label>Hoặc dán văn bản trực tiếp vào đây</label>
          <textarea name="rawText" rows="4" placeholder="Câu 1: ... hoặc Điều 1. ..."></textarea>
        </div>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:8px;">
        <button type="button" class="btn btn-outline" id="cancelUpBtn">Hủy</button>
        <button type="submit" class="btn btn-primary" id="submitUpBtn">Tải lên & Gom mục lục gọn</button>
      </div>
    </form>`
  );

  body.querySelector("#cancelUpBtn")?.addEventListener("click", closeModal);
  body.querySelector("#uploadForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = body.querySelector("#submitUpBtn");
    btn.disabled = true;
    btn.textContent = "Đang bóc tách cấu trúc...";

    try {
      const fd = new FormData(e.target);
      const fileInput = body.querySelector("#browserFileInput");
      let rawText = String(fd.get("rawText") || "").trim();
      let title = String(fd.get("title") || "").trim();

      if (fileInput.files && fileInput.files[0]) {
        const f = fileInput.files[0];
        rawText = await extractTextFromBrowserFile(f);
        if (!title) {
          title = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
        }
      }
      if (!title) throw new Error("Vui lòng nhập tên tài liệu.");

      const hash = await simpleHash(rawText);
      const dup = state.documents.find((d) => d.hash === hash);
      if (dup) {
        closeModal();
        showToast(`Tài liệu "${dup.title}" đã có sẵn trong kho!`);
        onDone();
        return;
      }

      const docNumber = String(fd.get("docNumber") || "").trim();
      const sections = parseDocumentIntoSections(rawText, docNumber || title);
      const me = getCurrentUser();

      const newDoc = {
        id: Date.now(),
        courseId: Number(fd.get("courseId")),
        title,
        docType: String(fd.get("docType")),
        docNumber,
        issuer: String(fd.get("issuer")).trim(),
        effectiveStatus: String(fd.get("effectiveStatus")),
        sourceUrl: String(fd.get("sourceUrl") || "").trim(),
        hash,
        summary: sections[0]?.rawContent.slice(0, 180) + "...",
        sections,
        aiAnalysis: null,
        contributorName: me ? me.displayName : "Thành viên",
        contributorColor: me ? me.avatarColor : "#0D9488",
        createdAt: nowIsoLocal(),
      };

      state.documents.unshift(newDoc);
      if (me) {
        recordDailyStudy(me.id, { docs: 1, minutes: 5 });
        logTeamActivity(me.id, `Đã thêm "${title}"`, `Gom gọn thành ${sections.length} mục chính`);
      }
      await saveState();
      closeModal();
      showToast(`Đã nạp "${title}" — tách gọn thành đúng ${sections.length} mục!`);
      onDone();
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
      btn.textContent = "Tải lên & Gom mục lục gọn";
    }
  });
}

function openNewCourseModal(state, onDone) {
  const body = openModal(
    "Thêm Môn Học Ngành Luật",
    `
    <form id="courseForm">
      <div class="form-grid">
        <div class="form-group full">
          <label>Tên môn học *</label>
          <input type="text" name="name" placeholder="VD: Công pháp Quốc tế..." required />
        </div>
        <div class="form-group">
          <label>Mã môn</label>
          <input type="text" name="code" placeholder="VD: LAW-INT" />
        </div>
        <div class="form-group">
          <label>Nhóm môn</label>
          <select name="category">
            <option value="SPECIALIZED">Chuyên ngành Luật</option>
            <option value="FOUNDATION">Kiến thức Cơ sở</option>
          </select>
        </div>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px;">
        <button type="button" class="btn btn-outline" id="cancelC">Hủy</button>
        <button type="submit" class="btn btn-primary">Thêm môn</button>
      </div>
    </form>`
  );
  body.querySelector("#cancelC")?.addEventListener("click", closeModal);
  body.querySelector("#courseForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const name = String(fd.get("name")).trim();
    const code = String(fd.get("code") || "").trim().toUpperCase() || `LAW-${state.courses.length + 1}`;
    state.courses.push({
      id: Date.now(),
      code,
      name,
      category: String(fd.get("category")),
      description: "",
      targetScore: 8.5,
    });
    await saveState();
    closeModal();
    showToast("Đã thêm môn học mới!");
    onDone();
  });
}
