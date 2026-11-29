/* ==========================================================================
   PHÂN KHU 2: TÀI LIỆU MÔN HỌC, KHO NGUỒN CHUNG & TRÌNH ĐỌC HIGHLIGHT
   ========================================================================== */

import {
  apiFetch,
  closeModal,
  docTypeLabel,
  escapeHtml,
  initialsOf,
  openModal,
  readFileAsDataUrl,
  showToast,
  statusBadgeHtml,
} from "../api.js";

let materialState = {
  selectedCourseId: "",
  statusFilter: "",
  typeFilter: "",
  readerDocId: null,
  focusChunkId: null,
  readerFont: "serif",
};

export async function renderMaterialsView(container, navCallbacks, params = {}) {
  if (params.readDocId) {
    materialState.readerDocId = Number(params.readDocId);
    materialState.focusChunkId = params.focusChunkId ? Number(params.focusChunkId) : null;
  } else if (params.resetReader) {
    materialState.readerDocId = null;
  }

  if (materialState.readerDocId) {
    await renderDocumentReader(container, navCallbacks, materialState.readerDocId, materialState.focusChunkId);
    return;
  }

  container.innerHTML = `<div class="panel-card">Đang tải danh mục môn học & kho tài liệu chung...</div>`;
  const [courses, docs] = await Promise.all([
    apiFetch("/api/courses"),
    apiFetch(
      `/api/documents?course_id=${materialState.selectedCourseId}&status=${materialState.statusFilter}&doc_type=${materialState.typeFilter}`
    ),
  ]);

  const foundationCourses = courses.filter((c) => c.category === "FOUNDATION");
  const specializedCourses = courses.filter((c) => c.category === "SPECIALIZED");

  container.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:14px; margin-bottom:20px;">
      <div>
        <h1 style="margin:0; font-size:22px;">📚 Kho Tài Liệu Môn Học & Nguồn Pháp Lý Chung</h1>
        <p style="margin:4px 0 0; color:var(--text-secondary); font-size:14px;">
          Mọi thành viên trong nhóm đều có thể tải lên tệp (PDF, DOCX, TXT, MD), dán văn bản luật hoặc thả tệp vào thư mục <code>data/inbox</code> để cập nhật dần dần.
        </p>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:10px;">
        <button class="btn btn-outline" id="syncInboxBtn">📂 Đồng bộ thư mục data/inbox</button>
        <button class="btn btn-soft" id="addCourseBtn">+ Thêm môn học</button>
        <button class="btn btn-primary" id="openUploadModalBtn">+ Đóng góp tài liệu mới</button>
      </div>
    </div>

    <div class="materials-layout">
      <!-- CỘT DANH MỤC MÔN HỌC NGÀNH LUẬT -->
      <aside class="panel-card" style="padding:16px;">
        <button class="course-pill-item ${materialState.selectedCourseId === "" ? "active" : ""}" data-cid="">
          <span>Tất cả môn học</span>
          <span class="badge badge-mint">${courses.reduce((s, c) => s + c.doc_count, 0)}</span>
        </button>

        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin:14px 8px 6px;">
          Khối Kiến thức Cơ sở
        </div>
        ${foundationCourses
          .map(
            (c) => `
          <button class="course-pill-item ${String(materialState.selectedCourseId) === String(c.id) ? "active" : ""}" data-cid="${c.id}">
            <span>${escapeHtml(c.name)}</span>
            <span class="badge badge-sky">${c.doc_count}</span>
          </button>
        `
          )
          .join("")}

        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin:14px 8px 6px;">
          Khối Chuyên ngành Luật
        </div>
        ${specializedCourses
          .map(
            (c) => `
          <button class="course-pill-item ${String(materialState.selectedCourseId) === String(c.id) ? "active" : ""}" data-cid="${c.id}">
            <span>${escapeHtml(c.name)}</span>
            <span class="badge badge-sky">${c.doc_count}</span>
          </button>
        `
          )
          .join("")}
      </aside>

      <!-- CỘT DANH SÁCH TÀI LIỆU & METADATA CHUẨN HÓA -->
      <div>
        <div class="panel-card" style="padding:14px 18px; margin-bottom:16px; display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between;">
          <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
            <select id="filterDocType" style="width:auto;">
              <option value="">Tất cả loại nguồn</option>
              <option value="STATUTE" ${materialState.typeFilter === "STATUTE" ? "selected" : ""}>Văn bản QPPL</option>
              <option value="TEXTBOOK" ${materialState.typeFilter === "TEXTBOOK" ? "selected" : ""}>Giáo trình / Bài giảng</option>
              <option value="PRECEDENT" ${materialState.typeFilter === "PRECEDENT" ? "selected" : ""}>Án lệ</option>
              <option value="NOTE" ${materialState.typeFilter === "NOTE" ? "selected" : ""}>Đề cương / Ghi chú nhóm</option>
            </select>
            <select id="filterDocStatus" style="width:auto;">
              <option value="">Mọi trạng thái hiệu lực</option>
              <option value="ACTIVE" ${materialState.statusFilter === "ACTIVE" ? "selected" : ""}>● Còn hiệu lực</option>
              <option value="AMENDED" ${materialState.statusFilter === "AMENDED" ? "selected" : ""}>◐ Đã sửa đổi, bổ sung</option>
              <option value="EXPIRED" ${materialState.statusFilter === "EXPIRED" ? "selected" : ""}>✕ Hết hiệu lực</option>
            </select>
          </div>
          <span style="font-size:13px; color:var(--text-secondary);">Hiển thị <strong>${docs.length}</strong> nguồn tài liệu</span>
        </div>

        ${
          docs.length === 0
            ? `<div class="panel-card" style="text-align:center; padding:42px 20px;">
                <h3 style="margin-top:0;">Chưa có tài liệu nào trong mục đang lọc</h3>
                <p style="color:var(--text-secondary);">Bạn và các thành viên trong nhóm có thể nhấn <strong>+ Đóng góp tài liệu mới</strong> để tải lên giáo trình, văn bản luật hoặc đề cương môn học này.</p>
              </div>`
            : `<div class="doc-grid">
                ${docs
                  .map(
                    (d) => `
                  <article class="doc-card">
                    <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start;">
                      <span class="badge badge-sky">${escapeHtml(d.course_name)}</span>
                      ${statusBadgeHtml(d.effective_status)}
                    </div>
                    <h3 style="margin:2px 0; font-size:16px; line-height:1.4; cursor:pointer;" class="open-reader-btn" data-doc-id="${d.id}">
                      ${escapeHtml(d.title)}
                    </h3>
                    <div class="doc-meta-table">
                      <div><strong>Phân loại:</strong> ${escapeHtml(docTypeLabel(d.doc_type))}${d.doc_number ? ` • <strong>Số hiệu:</strong> ${escapeHtml(d.doc_number)}` : ""}</div>
                      <div><strong>Cơ quan / Tác giả:</strong> ${escapeHtml(d.issuer_or_author)}</div>
                      <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                        <span><strong>Tách đoạn:</strong> ${d.chunk_count} mục • ${d.question_count} câu hỏi</span>
                        ${
                          d.source_url
                            ? `<a href="${escapeHtml(d.source_url)}" target="_blank" rel="noopener" style="color:var(--accent-secondary); font-weight:600; text-decoration:none;">Link gốc ↗</a>`
                            : ""
                        }
                      </div>
                    </div>
                    <div style="display:flex; align-items:center; justify-content:space-between; font-size:12px; color:var(--text-muted); margin-top:auto; padding-top:4px;">
                      <span style="display:inline-flex; align-items:center; gap:6px;">
                        <span class="avatar-circle" style="width:22px; height:22px; font-size:10px; background:${escapeHtml(d.contributor_color || "#0D9488")}">
                          ${escapeHtml(initialsOf(d.contributor_name || "TV"))}
                        </span>
                        Đóng góp: <strong>${escapeHtml(d.contributor_name || "Thành viên")}</strong>
                      </span>
                      ${d.has_ai_analysis ? `<span class="badge badge-mint">🤖 Đã phân tích AI</span>` : `<span>${escapeHtml(d.version_note || "")}</span>`}
                    </div>
                    <div style="display:flex; flex-wrap:wrap; gap:8px; padding-top:6px; border-top:1px solid var(--border-subtle);">
                      <button class="btn btn-primary btn-sm open-reader-btn" data-doc-id="${d.id}">📖 Đọc & Phân tích AI</button>
                      <button class="btn btn-soft btn-sm append-doc-btn" data-doc-id="${d.id}" data-doc-title="${escapeHtml(d.title)}">➕ Cập nhật thêm</button>
                      <button class="btn btn-outline btn-sm gen-q-doc-btn" data-doc-id="${d.id}" data-doc-title="${escapeHtml(d.title)}">🤖 Tạo Trắc nghiệm dài</button>
                    </div>
                  </article>
                `
                  )
                  .join("")}
              </div>`
        }
      </div>
    </div>
  `;

  // Sự kiện chọn môn học & bộ lọc
  container.querySelectorAll(".course-pill-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      materialState.selectedCourseId = btn.dataset.cid || "";
      renderMaterialsView(container, navCallbacks);
    });
  });

  container.querySelector("#filterDocType")?.addEventListener("change", (e) => {
    materialState.typeFilter = e.target.value;
    renderMaterialsView(container, navCallbacks);
  });

  container.querySelector("#filterDocStatus")?.addEventListener("change", (e) => {
    materialState.statusFilter = e.target.value;
    renderMaterialsView(container, navCallbacks);
  });

  container.querySelectorAll(".open-reader-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      materialState.readerDocId = Number(btn.dataset.docId);
      materialState.focusChunkId = null;
      renderMaterialsView(container, navCallbacks);
    });
  });

  container.querySelector("#openUploadModalBtn")?.addEventListener("click", () => {
    openUploadDocumentModal(courses, () => renderMaterialsView(container, navCallbacks));
  });

  container.querySelector("#addCourseBtn")?.addEventListener("click", () => {
    openAddCourseModal(() => renderMaterialsView(container, navCallbacks));
  });

  container.querySelector("#syncInboxBtn")?.addEventListener("click", async () => {
    try {
      const res = await apiFetch("/api/inbox/sync", {
        method: "POST",
        body: { course_id: materialState.selectedCourseId || (courses[0]?.id ?? 1) },
      });
      if (res.imported_count > 0) {
        showToast(`Đã đồng bộ mới ${res.imported_count} tài liệu từ thư mục data/inbox!`);
        renderMaterialsView(container, navCallbacks);
      } else {
        showToast("Thư mục data/inbox hiện chưa có tệp mới (hoặc các tệp đã được nạp trước đó).");
      }
    } catch (err) {
      showToast(err.message, true);
    }
  });

  container.querySelectorAll(".append-doc-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      openAppendModal(Number(btn.dataset.docId), btn.dataset.docTitle, () =>
        renderMaterialsView(container, navCallbacks)
      );
    });
  });

  container.querySelectorAll(".gen-q-doc-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const docId = Number(btn.dataset.docId);
      btn.disabled = true;
      btn.textContent = "Đang tạo...";
      try {
        const res = await apiFetch("/api/questions/generate", {
          method: "POST",
          body: {
            document_ids: [docId],
            question_types: ["MCQ", "TRUE_FALSE", "CASE_STUDY"],
            count: 6,
            difficulty: "MEDIUM",
            question_style: "LONG_DETAILED",
            prefer_gemini: true,
          },
        });
        showToast(`Đã tạo thêm ${res.generated_count} câu hỏi (${res.engine_used}) bám sát tài liệu gốc!`);
        renderMaterialsView(container, navCallbacks);
      } catch (err) {
        showToast(err.message, true);
        btn.disabled = false;
        btn.textContent = "🤖 Tạo Trắc nghiệm dài";
      }
    });
  });

  if (params.openUpload) {
    openUploadDocumentModal(courses, () => renderMaterialsView(container, navCallbacks));
  }
}

/* ======================== TRÌNH ĐỌC VĂN BẢN LUẬT & HIGHLIGHT ======================== */
async function renderDocumentReader(container, navCallbacks, docId, focusChunkId) {
  container.innerHTML = `<div class="panel-card">Đang mở trình đọc tài liệu pháp lý...</div>`;
  const doc = await apiFetch(`/api/documents/${docId}`);
  const targetChunkId = focusChunkId || doc.last_read_chunk_id;

  const statusWarning =
    doc.effective_status === "EXPIRED"
      ? `<div class="panel-card" style="background:var(--status-expired-bg); color:var(--status-expired-text); border-color:#f87171; margin-bottom:16px;">
          <strong>⚠️ Cảnh báo hiệu lực pháp lý:</strong> Tài liệu này đang có trạng thái <strong>Hết hiệu lực</strong>. Chỉ sử dụng để đối chiếu lịch sử lập pháp, tránh áp dụng nhầm vào bài tập tình huống hiện hành!
        </div>`
      : doc.effective_status === "AMENDED"
      ? `<div class="panel-card" style="background:var(--status-amended-bg); color:var(--status-amended-text); border-color:#fbbf24; margin-bottom:16px;">
          <strong>ℹ️ Lưu ý cập nhật:</strong> Văn bản này <strong>Đã sửa đổi, bổ sung</strong> (${escapeHtml(doc.version_note)}). Hãy kiểm tra kỹ các điều khoản hợp nhất mới nhất khi viện dẫn.
        </div>`
      : "";

  container.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px;">
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
        <button class="btn btn-outline btn-sm" id="backToLibraryBtn">← Quay lại Kho tài liệu</button>
        <span class="badge badge-sky">${escapeHtml(doc.course_name)}</span>
        ${statusBadgeHtml(doc.effective_status)}
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-soft btn-sm" id="toggleReaderFontBtn">
          Aa Font: ${materialState.readerFont === "serif" ? "Có chân học thuật" : "Không chân hiện đại"}
        </button>
        <button class="btn btn-soft btn-sm" id="runGeminiAnalyzeBtn">🤖 ${doc.ai_analysis ? "Phân tích lại bằng Gemini AI" : "Phân tích bằng Gemini AI"}</button>
        <button class="btn btn-soft btn-sm" id="readerAppendBtn">➕ Bổ sung điều khoản</button>
        <button class="btn btn-primary btn-sm" id="readerPracticeDocBtn">⚡ Tạo đề thi từ tài liệu này</button>
      </div>
    </div>

    <div class="panel-card" style="margin-bottom:18px;">
      <h1 style="margin:0 0 8px; font-size:21px;">${escapeHtml(doc.title)}</h1>
      <div style="display:flex; flex-wrap:wrap; gap:16px; font-size:13px; color:var(--text-secondary);">
        <span><strong>Số hiệu:</strong> ${escapeHtml(doc.doc_number || "Đề cương / Giáo trình")}</span>
        <span><strong>Cơ quan / Tác giả:</strong> ${escapeHtml(doc.issuer_or_author)}</span>
        <span><strong>Người đóng góp:</strong> ${escapeHtml(doc.contributor_name || "Thành viên nhóm")}</span>
        ${
          doc.source_url
            ? `<a href="${escapeHtml(doc.source_url)}" target="_blank" rel="noopener" style="color:var(--accent-secondary); font-weight:600;">Tra cứu văn bản gốc ↗</a>`
            : ""
        }
      </div>
    </div>

    ${
      doc.ai_analysis
        ? `<section class="panel-card" style="margin-bottom:18px; border-color:var(--accent-primary); background:var(--bg-elevated);">
            <div class="panel-head">
              <h3>🤖 Bản Phân Tích Học Thuật Chuyên Sâu (${escapeHtml(doc.ai_analysis.analyzed_by_model || "Gemini AI")})</h3>
              <span class="badge badge-mint">Bám sát tài liệu nguồn</span>
            </div>
            <p style="margin-top:0; font-size:14.5px; line-height:1.7;">${escapeHtml(doc.ai_analysis.executive_summary)}</p>
            <div class="grid-2col" style="margin-bottom:0;">
              <div>
                <h4 style="margin:0 0 8px; font-size:14px;">📌 Quy phạm & Nội dung cốt lõi</h4>
                <div style="display:grid; gap:8px;">
                  ${(doc.ai_analysis.core_provisions || [])
                    .map(
                      (p) => `
                    <div style="padding:9px 12px; border-radius:10px; background:var(--bg-surface); border:1px solid var(--border-subtle); font-size:13px;">
                      <div><strong>${escapeHtml(p.title)}</strong> <span class="badge badge-sky">${escapeHtml(p.citation)}</span></div>
                      <div style="color:var(--text-secondary); margin-top:3px;">${escapeHtml(p.analysis)}</div>
                    </div>`
                    )
                    .join("")}
                </div>
              </div>
              <div>
                <h4 style="margin:0 0 8px; font-size:14px;">⚠️ Ngoại lệ & Bẫy nhận định dễ mất điểm</h4>
                <ul style="margin:0 0 12px; padding-left:18px; font-size:13px; color:var(--text-secondary); display:grid; gap:5px;">
                  ${(doc.ai_analysis.common_exam_traps || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("")}
                </ul>
                <h4 style="margin:0 0 6px; font-size:14px;">🎯 Trọng tâm ôn thi gợi ý</h4>
                <ul style="margin:0; padding-left:18px; font-size:13px; color:var(--text-secondary); display:grid; gap:5px;">
                  ${(doc.ai_analysis.exam_focus_recommendations || []).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}
                </ul>
              </div>
            </div>
          </section>`
        : ""
    }

    ${statusWarning}

    <div class="reader-shell">
      <!-- CỘT MỤC LỤC ĐIỀU KHOẢN -->
      <aside class="panel-card reader-toc">
        <h3 style="margin:0 0 10px; font-size:14.5px;">📑 Mục lục (${doc.chunks.length} đoạn)</h3>
        <div style="display:flex; flex-direction:column; gap:4px;">
          ${doc.chunks
            .map(
              (ch) => `
            <button class="course-pill-item toc-jump-btn ${ch.id === targetChunkId ? "active" : ""}" data-chunk-id="${ch.id}" style="font-size:12.5px; padding:7px 10px;">
              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(ch.citation_label.split(",")[0])}</span>
            </button>
          `
            )
            .join("")}
        </div>
      </aside>

      <!-- CỘT NỘI DUNG VĂN BẢN CHÍNH -->
      <section id="readerClausesCol">
        ${doc.chunks
          .map(
            (ch) => `
          <article class="legal-clause-card ${ch.id === targetChunkId ? "focused-clause" : ""}" id="clause-${ch.id}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
              <div>
                <span class="badge badge-mint">${escapeHtml(ch.citation_label)}</span>
                ${ch.heading ? `<span style="font-size:12.5px; color:var(--text-muted); margin-left:6px;">${escapeHtml(ch.heading)}</span>` : ""}
              </div>
              <button class="btn btn-outline btn-sm add-clause-note-btn" data-chunk-id="${ch.id}" data-label="${escapeHtml(ch.citation_label)}">
                🖍 Đánh dấu / Ghi chú
              </button>
            </div>
            <div class="${materialState.readerFont === "serif" ? "legal-serif" : "legal-sans"}">${escapeHtml(ch.content)}</div>
          </article>
        `
          )
          .join("")}
      </section>

      <!-- CỘT GHI CHÚ CHUNG CỦA NHÓM & CÁ NHÂN -->
      <aside class="panel-card reader-notes">
        <div class="panel-head">
          <h3 style="font-size:15px;">🖍 Highlight & Ghi chú nhóm (${doc.annotations.length})</h3>
        </div>
        <p style="font-size:12px; color:var(--text-muted); margin-top:0;">
          Bôi đen một câu trong văn bản bên cạnh rồi bấm <strong>Đánh dấu / Ghi chú</strong> để lưu căn cứ chung cho cả nhóm.
        </p>
        ${
          doc.annotations.length === 0
            ? `<div style="font-size:13px; color:var(--text-secondary);">Chưa có ghi chú nào cho tài liệu này.</div>`
            : doc.annotations
                .map((a) => {
                  const tagBadge =
                    a.color_tag === "DEFINITION"
                      ? `<span class="badge badge-mint">Khái niệm</span>`
                      : a.color_tag === "WARNING"
                      ? `<span class="badge badge-amended">Lưu ý bẫy đề</span>`
                      : `<span class="badge badge-sky">Căn cứ pháp lý</span>`;
                  return `
                  <div style="padding:10px 12px; border-radius:10px; background:var(--bg-elevated); border:1px solid var(--border-subtle); margin-bottom:10px; font-size:13px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
                      ${tagBadge}
                      <button class="btn-icon-mini del-ann-btn" data-ann-id="${a.id}">Xóa</button>
                    </div>
                    ${a.highlight_text ? `<blockquote style="margin:4px 0; padding-left:8px; border-left:3px solid var(--accent-primary); font-style:italic; color:var(--text-secondary);">"${escapeHtml(a.highlight_text)}"</blockquote>` : ""}
                    ${a.note_content ? `<div style="margin-top:4px; font-weight:500;">${escapeHtml(a.note_content)}</div>` : ""}
                    <div style="font-size:11px; color:var(--text-muted); margin-top:5px;">
                      Bởi ${escapeHtml(a.author_name || "Thành viên")} • ${a.is_shared ? "Chia sẻ nhóm" : "Riêng tư"}
                    </div>
                  </div>
                `;
                })
                .join("")
        }
      </aside>
    </div>
  `;

  if (targetChunkId) {
    setTimeout(() => {
      document.getElementById(`clause-${targetChunkId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
  }

  container.querySelector("#backToLibraryBtn")?.addEventListener("click", () => {
    materialState.readerDocId = null;
    materialState.focusChunkId = null;
    renderMaterialsView(container, navCallbacks);
  });

  container.querySelector("#toggleReaderFontBtn")?.addEventListener("click", () => {
    materialState.readerFont = materialState.readerFont === "serif" ? "sans" : "serif";
    renderDocumentReader(container, navCallbacks, docId, targetChunkId);
  });

  container.querySelector("#runGeminiAnalyzeBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "🤖 Gemini đang đọc & phân tích...";
    try {
      await apiFetch(`/api/documents/${docId}/analyze`, { method: "POST" });
      showToast("Đã phân tích chuyên sâu tài liệu bằng Gemini AI!");
      await renderDocumentReader(container, navCallbacks, docId, targetChunkId);
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
      btn.textContent = "🤖 Phân tích bằng Gemini AI";
    }
  });

  container.querySelector("#readerAppendBtn")?.addEventListener("click", () => {
    openAppendModal(docId, doc.title, () => renderDocumentReader(container, navCallbacks, docId, targetChunkId));
  });

  container.querySelector("#readerPracticeDocBtn")?.addEventListener("click", () => {
    navCallbacks.navigate("study", { tab: "builder", preselectDocId: docId });
  });

  container.querySelectorAll(".toc-jump-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cid = Number(btn.dataset.chunkId);
      materialState.focusChunkId = cid;
      container.querySelectorAll(".legal-clause-card").forEach((c) => c.classList.remove("focused-clause"));
      document.getElementById(`clause-${cid}`)?.classList.add("focused-clause");
      document.getElementById(`clause-${cid}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      await apiFetch(`/api/documents/${docId}/progress`, { method: "POST", body: { chunk_id: cid } });
    });
  });

  container.querySelectorAll(".add-clause-note-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = Number(btn.dataset.chunkId);
      const selectedTxt = window.getSelection()?.toString().trim() || "";
      const body = openModal(
        `Đánh dấu & Ghi chú — ${btn.dataset.label}`,
        `
        <form id="annotationForm">
          <div class="form-group">
            <label>Đoạn văn bản đánh dấu (Highlight)</label>
            <textarea name="highlight_text" placeholder="Có thể bôi đen văn bản trước khi bấm nút hoặc dán câu trọng tâm vào đây...">${escapeHtml(selectedTxt)}</textarea>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label>Nhãn phân loại pháp lý</label>
              <select name="color_tag">
                <option value="LEGAL_BASIS">Căn cứ pháp lý trọng tâm</option>
                <option value="DEFINITION">Khái niệm / Định nghĩa</option>
                <option value="WARNING">Lưu ý ngoại lệ / Bẫy nhận định</option>
              </select>
            </div>
            <div class="form-group">
              <label>Quyền hiển thị trong nhóm</label>
              <select name="is_shared">
                <option value="1">Chia sẻ để cả nhóm cùng xem</option>
                <option value="0">Chỉ lưu ghi chú cá nhân</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Ghi chú / Tóm tắt dễ nhớ</label>
            <textarea name="note_content" placeholder="Ví dụ: Lưu ý phân biệt với khoản 1 Điều 124..." required></textarea>
          </div>
          <div style="display:flex; justify-content:flex-end; gap:10px;">
            <button type="button" class="btn btn-outline" id="cancelAnnBtn">Hủy</button>
            <button type="submit" class="btn btn-primary">Lưu ghi chú</button>
          </div>
        </form>
        `
      );
      body.querySelector("#cancelAnnBtn")?.addEventListener("click", closeModal);
      body.querySelector("#annotationForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch(`/api/documents/${docId}/annotations`, {
            method: "POST",
            body: {
              chunk_id: cid,
              highlight_text: fd.get("highlight_text"),
              color_tag: fd.get("color_tag"),
              note_content: fd.get("note_content"),
              is_shared: fd.get("is_shared") === "1",
            },
          });
          closeModal();
          showToast("Đã lưu ghi chú!");
          await renderDocumentReader(container, navCallbacks, docId, cid);
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  });

  container.querySelectorAll(".del-ann-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await apiFetch(`/api/annotations/${btn.dataset.annId}`, { method: "DELETE" });
      showToast("Đã xóa ghi chú.");
      await renderDocumentReader(container, navCallbacks, docId, targetChunkId);
    });
  });
}

/* ======================== MODALS QUẢN LÝ NGUỒN TÀI LIỆU ======================== */
function openUploadDocumentModal(courses, onDone) {
  const courseOpts = courses
    .map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.code)})</option>`)
    .join("");

  const body = openModal(
    "Đóng góp Tài liệu Mới vào Kho Chung Nhóm Học Tập",
    `
    <form id="uploadDocForm">
      <div class="form-grid">
        <div class="form-group full">
          <label>Môn học ngành Luật *</label>
          <select name="course_id" required>${courseOpts}</select>
        </div>
        <div class="form-group full">
          <label>Tên tài liệu / Văn bản pháp luật *</label>
          <input type="text" name="title" placeholder="VD: Luật Thương mại 2005 hoặc Đề cương Luật Hành chính" required />
        </div>
        <div class="form-group">
          <label>Loại tài liệu *</label>
          <select name="doc_type">
            <option value="STATUTE">Văn bản quy phạm pháp luật</option>
            <option value="TEXTBOOK">Giáo trình / Slide bài giảng</option>
            <option value="PRECEDENT">Án lệ</option>
            <option value="NOTE">Đề cương / Ghi chú nhóm</option>
          </select>
        </div>
        <div class="form-group">
          <label>Số hiệu văn bản (nếu có)</label>
          <input type="text" name="doc_number" placeholder="VD: 36/2005/QH11, Hiến pháp 2013..." />
        </div>
        <div class="form-group">
          <label>Cơ quan ban hành / Tác giả *</label>
          <input type="text" name="issuer_or_author" placeholder="VD: Quốc hội, ĐH Luật Hà Nội, Nhóm 2..." required />
        </div>
        <div class="form-group">
          <label>Trạng thái hiệu lực *</label>
          <select name="effective_status">
            <option value="ACTIVE">Còn hiệu lực</option>
            <option value="AMENDED">Đã sửa đổi, bổ sung</option>
            <option value="EXPIRED">Hết hiệu lực</option>
          </select>
        </div>
        <div class="form-group full">
          <label>Liên kết tra cứu gốc (vbpl.vn, congbao.chinhphu.vn, anle.toaan.gov.vn...)</label>
          <input type="url" name="source_url" placeholder="https://vbpl.vn/..." />
        </div>
        <div class="form-group full">
          <label>Cách 1: Chọn tệp tải lên (.pdf, .docx, .txt, .md — tối đa 35MB)</label>
          <input type="file" id="docFileInput" accept=".pdf,.docx,.txt,.md" />
        </div>
        <div class="form-group full">
          <label>Hoặc Cách 2: Dán trực tiếp nội dung văn bản luật / bài giảng vào đây</label>
          <textarea name="raw_text" rows="5" placeholder="Điều 1. Phạm vi điều chỉnh..."></textarea>
        </div>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:8px;">
        <button type="button" class="btn btn-outline" id="cancelUploadBtn">Hủy</button>
        <button type="submit" class="btn btn-primary" id="submitUploadBtn">Tải lên & Tách điều khoản</button>
      </div>
    </form>
    `
  );

  body.querySelector("#cancelUploadBtn")?.addEventListener("click", closeModal);
  body.querySelector("#uploadDocForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = body.querySelector("#submitUploadBtn");
    submitBtn.disabled = true;
    submitBtn.textContent = "Đang trích xuất & tách đoạn...";

    try {
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      const fileInput = body.querySelector("#docFileInput");
      if (fileInput.files && fileInput.files[0]) {
        const file = fileInput.files[0];
        payload.file_name = file.name;
        payload.file_base64 = await readFileAsDataUrl(file);
      }
      const res = await apiFetch("/api/documents", { method: "POST", body: payload });
      closeModal();
      if (res.deduplicated) {
        showToast(`Tài liệu '${res.title}' đã có sẵn trong kho nhóm (khử trùng tự động)!`);
      } else {
        showToast(`Đã thêm '${res.title}' (${res.chunk_count} mục/điều khoản) vào kho chung!`);
      }
      onDone();
    } catch (err) {
      showToast(err.message, true);
      submitBtn.disabled = false;
      submitBtn.textContent = "Tải lên & Tách điều khoản";
    }
  });
}

function openAppendModal(docId, docTitle, onDone) {
  const body = openModal(
    `Cập nhật bổ sung tài liệu — ${docTitle}`,
    `
    <form id="appendDocForm">
      <p style="font-size:13px; color:var(--text-secondary); margin-top:0;">
        Dùng khi bạn muốn bổ sung dần các Chương/Điều mới hoặc bài ghi chép buổi học tiếp theo vào cùng tài liệu này.
      </p>
      <div class="form-grid">
        <div class="form-group">
          <label>Ghi chú phiên bản cập nhật</label>
          <input type="text" name="version_note" value="Bổ sung nội dung mới" required />
        </div>
        <div class="form-group">
          <label>Cập nhật trạng thái hiệu lực</label>
          <select name="effective_status">
            <option value="ACTIVE">Giữ Còn hiệu lực</option>
            <option value="AMENDED">Đã sửa đổi, bổ sung</option>
            <option value="EXPIRED">Hết hiệu lực</option>
          </select>
        </div>
        <div class="form-group full">
          <label>Nội dung Chương / Điều / Bài giảng bổ sung thêm *</label>
          <textarea name="additional_text" rows="6" placeholder="Điều ... hoặc Mục mới..." required></textarea>
        </div>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px;">
        <button type="button" class="btn btn-outline" id="cancelAppendBtn">Hủy</button>
        <button type="submit" class="btn btn-primary">Lưu bổ sung</button>
      </div>
    </form>
    `
  );
  body.querySelector("#cancelAppendBtn")?.addEventListener("click", closeModal);
  body.querySelector("#appendDocForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiFetch(`/api/documents/${docId}`, {
        method: "PUT",
        body: Object.fromEntries(fd.entries()),
      });
      closeModal();
      showToast(`Đã nối thêm ${res.added_chunks} đoạn mới (Tổng: ${res.total_chunks} đoạn)!`);
      onDone();
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

function openAddCourseModal(onDone) {
  const body = openModal(
    "Thêm Danh mục Môn học Ngành Luật",
    `
    <form id="addCourseForm">
      <div class="form-grid">
        <div class="form-group full">
          <label>Tên môn học *</label>
          <input type="text" name="name" placeholder="VD: Công pháp Quốc tế, Luật Sở hữu trí tuệ..." required />
        </div>
        <div class="form-group">
          <label>Mã môn (tùy chọn)</label>
          <input type="text" name="code" placeholder="VD: LAW-INT" />
        </div>
        <div class="form-group">
          <label>Phân nhóm môn học</label>
          <select name="category">
            <option value="SPECIALIZED">Chuyên ngành Luật</option>
            <option value="FOUNDATION">Kiến thức cơ sở</option>
          </select>
        </div>
        <div class="form-group full">
          <label>Mô tả trọng tâm ôn tập</label>
          <textarea name="description" rows="3" placeholder="Các chế định và văn bản pháp luật trọng tâm của môn học..."></textarea>
        </div>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px;">
        <button type="button" class="btn btn-outline" id="cancelCourseBtn">Hủy</button>
        <button type="submit" class="btn btn-primary">Tạo môn học</button>
      </div>
    </form>
    `
  );
  body.querySelector("#cancelCourseBtn")?.addEventListener("click", closeModal);
  body.querySelector("#addCourseForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiFetch("/api/courses", { method: "POST", body: Object.fromEntries(fd.entries()) });
      closeModal();
      showToast("Đã thêm môn học mới cho cả nhóm!");
      onDone();
    } catch (err) {
      showToast(err.message, true);
    }
  });
}
