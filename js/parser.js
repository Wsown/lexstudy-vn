/* ==========================================================================
   BỘ ĐỌC TỆP (PDF / DOCX / TXT / MD) & TÁCH CẤU TRÚC GỌN GÀNG (PURE JAVASCRIPT)
   - Mục lục (TOC) chỉ giữ cấp cao nhất: "Câu 1", "Câu 2"... hoặc "Điều 1", "Điều 2"...
   - Các ý nhỏ (1., (1), a), •, +, -, Ví dụ...) được gom gọn thành cây ý phụ bên trong từng câu
   ========================================================================== */

const RE_QUESTION_LINE = /^(?:câu|cau)\s+(\d+[a-zA-Z]?(?:\s*[-,&]\s*\d+)?)\s*[\.\:\-–\)]?\s*(.*)$/i;
const RE_ARTICLE_LINE = /^điều\s+(\d+[a-zA-Z]?)\s*[\.\:\-–\)]?\s*(.*)$/i;
const RE_CHAPTER_LINE = /^(?:chương|phần(?:\s+thứ)?)\s+([IVXLCDM0-9]+)\b[\.\:\-–]?\s*(.*)$/i;
const RE_ROMAN_HEADING = /^([IVX]{1,5})[\.\)]\s+(.{4,120})$/;

/**
 * Sửa tự động các lỗi vỡ ký tự ligature phổ biến trong file PDF tiếng Việt của sinh viên
 */
export function cleanVietnameseText(raw) {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/Ɵếp/g, "tiếp")
    .replace(/Ɵền/g, "tiền")
    .replace(/Ɵêu/g, "tiêu")
    .replace(/Ɵến/g, "tiến")
    .replace(/Ɵnh/g, "tinh")
    .replace(/Ơnh/g, "tình")
    .replace(/ơnh/g, "tính")
    .replace(/ơn\b/g, "tín")
    .split("\n")
    .map((ln) => ln.replace(/[ \t]+/g, " ").trim())
    .filter((ln, idx, arr) => ln !== "" || (idx > 0 && arr[idx - 1] !== ""))
    .join("\n")
    .trim();
}

/**
 * Trích xuất văn bản từ File (.pdf, .docx, .txt, .md) hoàn toàn trên trình duyệt
 */
export async function extractTextFromBrowserFile(file) {
  const name = file.name || "";
  const ext = name.includes(".") ? "." + name.split(".").pop().toLowerCase() : "";

  if (ext === ".txt" || ext === ".md") {
    const raw = await file.text();
    return cleanVietnameseText(raw);
  }

  if (ext === ".docx") {
    const arrayBuffer = await file.arrayBuffer();
    if (window.mammoth) {
      const res = await window.mammoth.extractRawText({ arrayBuffer });
      return cleanVietnameseText(res.value || "");
    }
    throw new Error("Trình đọc DOCX (Mammoth) chưa tải xong. Vui lòng kiểm tra kết nối mạng hoặc dùng tệp .md / .txt.");
  }

  if (ext === ".pdf") {
    const arrayBuffer = await file.arrayBuffer();
    const pdfjs = window.pdfjsLib;
    if (!pdfjs) {
      throw new Error("Trình đọc PDF (PDF.js) chưa tải xong. Vui lòng thử lại sau 2 giây.");
    }
    const loadingTask = pdfjs.getDocument({ data: arrayBuffer });
    const pdf = await loadingTask.promise;
    const pageTexts = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      let lastY = null;
      let lines = [];
      let currentLine = [];

      for (const item of content.items) {
        const str = item.str || "";
        const y = item.transform ? Math.round(item.transform[5]) : 0;
        if (lastY !== null && Math.abs(y - lastY) > 5) {
          if (currentLine.length) lines.push(currentLine.join(" ").trim());
          currentLine = [str];
        } else {
          currentLine.push(str);
        }
        lastY = y;
      }
      if (currentLine.length) lines.push(currentLine.join(" ").trim());
      pageTexts.push(lines.filter(Boolean).join("\n"));
    }
    return cleanVietnameseText(pageTexts.join("\n\n"));
  }

  throw new Error(`Định dạng tệp "${ext}" chưa hỗ trợ. Vui lòng chọn .pdf, .docx, .txt hoặc .md.`);
}

/**
 * Phân loại các ý nhỏ bên trong từng Câu / Điều để hiển thị phân cấp rõ ràng, dễ học
 */
export function parseSubItems(bodyLines) {
  const items = [];
  for (const ln of bodyLines) {
    if (!ln) continue;

    // Ý lớn cấp 1 trong câu: • ĐỊNH NGHĨA..., (1) ..., 1. ..., a) ..., a. ...
    if (
      /^(?:[•▪♦\*]\s*|(?:PHẦN|MỤC)\s+|\(\d+\)\s*|\d+[\.\)]\s+|[a-zđ][\.\)]\s+)/i.test(ln)
    ) {
      items.push({
        kind: "sub_heading",
        text: ln.replace(/^[•▪♦\*]\s*/, "").trim(),
      });
    }
    // Ví dụ / Dẫn chứng / Kết luận suy ra (=>)
    else if (/^(?:ví dụ|vd\d*|dẫn chứng|kết luận|tóm lại|căn cứ pháp lý|=>|->)/i.test(ln)) {
      items.push({
        kind: "callout",
        text: ln,
      });
    }
    // Ý gạch đầu dòng chi tiết (+ ..., - ...)
    else if (/^[\+\-–]\s*/.test(ln)) {
      items.push({
        kind: "bullet",
        text: ln.replace(/^[\+\-–]\s*/, "").trim(),
      });
    } else {
      items.push({
        kind: "paragraph",
        text: ln,
      });
    }
  }
  return items;
}

/**
 * Tách tài liệu thành danh sách các mục cấp cao nhất (Gọn mục lục: chỉ Câu 1, Câu 2... hoặc Điều 1, Điều 2...)
 */
export function parseDocumentIntoSections(rawText, docRef = "") {
  const cleaned = cleanVietnameseText(rawText);
  if (!cleaned || cleaned.length < 15) {
    throw new Error("Nội dung văn bản quá ngắn hoặc tệp PDF chỉ chứa ảnh chụp chưa có lớp chữ.");
  }

  const lines = cleaned.split("\n").map((l) => l.trim()).filter(Boolean);
  const questionMatches = lines.filter((l) => RE_QUESTION_LINE.test(l)).length;
  const articleMatches = lines.filter((l) => RE_ARTICLE_LINE.test(l)).length;

  let rawSections = [];

  if (questionMatches >= 2 && questionMatches >= articleMatches) {
    rawSections = splitByQuestions(lines);
  } else if (articleMatches >= 2) {
    rawSections = splitByArticles(lines);
  } else {
    rawSections = splitByMajorHeadings(lines);
  }

  return rawSections.map((sec, idx) => {
    const id = `sec_${Date.now()}_${idx + 1}`;
    const citationLabel = docRef ? `${sec.shortLabel} (${docRef})` : sec.shortLabel;
    return {
      id,
      index: idx + 1,
      shortLabel: sec.shortLabel, // Hiển thị cực gọn ở Mục lục: "Câu 1", "Câu 2" / "Điều 1"...
      title: sec.title,           // Tiêu đề đầy đủ của câu đó khi đọc ở khung giữa
      chapterContext: sec.chapterContext || "",
      citationLabel,
      subItems: parseSubItems(sec.bodyLines),
      rawContent: [sec.headerLine, ...sec.bodyLines].filter(Boolean).join("\n"),
    };
  });
}

function splitByQuestions(lines) {
  const sections = [];
  let curNum = "";
  let curTitle = "";
  let curHeader = "";
  let buffer = [];

  const flush = () => {
    if (!curNum) return; // Bỏ qua dòng tiêu đề bìa ngắn trước Câu 1
    sections.push({
      shortLabel: `Câu ${curNum}`,
      title: toReadableSentenceCase(curTitle) || `Nội dung Câu ${curNum}`,
      headerLine: curHeader,
      bodyLines: [...buffer],
    });
  };

  for (const ln of lines) {
    const m = ln.match(RE_QUESTION_LINE);
    if (m) {
      flush();
      buffer = [];
      curNum = m[1].replace(/\s+/g, "");
      curTitle = (m[2] || "").replace(/^[\.\:\-–\s]+/, "").trim();
      curHeader = ln;
    } else if (curNum) {
      // Nếu dòng đầu tiên ngay dưới "Câu X:" mới là phần tiếp nối tên câu hỏi bị xuống dòng trong PDF
      if (!curTitle && buffer.length === 0 && ln.length < 140) {
        curTitle = ln;
      } else {
        buffer.push(ln);
      }
    }
  }
  flush();
  return sections;
}

function splitByArticles(lines) {
  const sections = [];
  let currentChapter = "";
  let curNum = "";
  let curTitle = "";
  let curHeader = "";
  let buffer = [];

  const flush = () => {
    if (!curNum) return;
    sections.push({
      shortLabel: `Điều ${curNum}`,
      title: curTitle || `Quy định tại Điều ${curNum}`,
      chapterContext: currentChapter,
      headerLine: curHeader,
      bodyLines: [...buffer],
    });
  };

  for (const ln of lines) {
    const mChap = ln.match(RE_CHAPTER_LINE);
    if (mChap) {
      currentChapter = ln;
      continue;
    }
    const mArt = ln.match(RE_ARTICLE_LINE);
    if (mArt) {
      flush();
      buffer = [];
      curNum = mArt[1].trim();
      curTitle = (mArt[2] || "").replace(/^[\.\:\-–\s]+/, "").trim();
      curHeader = ln;
    } else if (curNum) {
      buffer.push(ln);
    }
  }
  flush();
  return sections;
}

function splitByMajorHeadings(lines) {
  const sections = [];
  let curTitle = "";
  let buffer = [];

  const flush = () => {
    if (!buffer.length && !curTitle) return;
    const idx = sections.length + 1;
    sections.push({
      shortLabel: `Phần ${idx}`,
      title: curTitle || `Nội dung trọng tâm ${idx}`,
      headerLine: curTitle,
      bodyLines: [...buffer],
    });
  };

  for (const ln of lines) {
    const mChap = ln.match(RE_CHAPTER_LINE);
    const mRom = ln.match(RE_ROMAN_HEADING);
    if ((mChap || mRom) && buffer.join(" ").length >= 450) {
      flush();
      buffer = [];
      curTitle = ln;
    } else {
      if (!curTitle && (mChap || mRom || sections.length === 0)) {
        curTitle = ln.length <= 120 ? ln : "Tổng quan tài liệu";
        if (ln.length > 120) buffer.push(ln);
      } else {
        buffer.push(ln);
      }
    }
  }
  flush();

  // Nếu cả bài viết liền mạch không có Chương/La Mã nhưng quá dài (>4000 chữ), chia gọn thành tối đa vài Phần lớn
  if (sections.length === 1 && sections[0].bodyLines.join("\n").length > 4500) {
    const all = sections[0].bodyLines;
    const chunked = [];
    let part = [];
    let len = 0;
    for (const l of all) {
      if (len > 3000 && part.length > 0) {
        chunked.push({
          shortLabel: `Phần ${chunked.length + 1}`,
          title: part[0].slice(0, 90),
          headerLine: "",
          bodyLines: part,
        });
        part = [l];
        len = l.length;
      } else {
        part.push(l);
        len += l.length;
      }
    }
    if (part.length) {
      chunked.push({
        shortLabel: `Phần ${chunked.length + 1}`,
        title: part[0].slice(0, 90),
        headerLine: "",
        bodyLines: part,
      });
    }
    return chunked;
  }

  return sections;
}

function toReadableSentenceCase(str) {
  const s = String(str || "").trim();
  if (!s) return "";
  // Nếu tiêu đề đang viết IN HOA TOÀN BỘ, chuyển nhẹ sang viết hoa chữ đầu cho dễ đọc mắt
  if (s === s.toUpperCase() && s.length > 10) {
    const lower = s.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }
  return s;
}
