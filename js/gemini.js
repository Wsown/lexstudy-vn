/* ==========================================================================
   TÍCH HỢP GOOGLE GEMINI AI TRỰC TIẾP TRÊN TRÌNH DUYỆT (PURE JAVASCRIPT FETCH)
   - Phân tích chuyên sâu tài liệu Luật
   - Biên soạn câu hỏi TRỰC TIẾP vào vấn đề & tình huống trắc nghiệm dài (Cấm hỏi gián tiếp tên mục)
   ========================================================================== */

import { getGeminiConfig } from "./db.js";

export const SUPPORTED_GEMINI_MODELS = [
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (Khuyên dùng – Nhanh, chuẩn xác, 1M ngữ cảnh)" },
  { id: "gemini-4-argon", label: "Gemini 4 Argon (Suy luận tình huống Luật chuyên sâu)" },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon (Phân tích học thuật phức tạp nhất)" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (Siêu nhanh, tiết kiệm hạn mức)" },
];

const INTERACTIONS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION = "2026-05-20";

function sanitizeApiError(msg, apiKey) {
  let out = String(msg || "Lỗi gọi Gemini API");
  if (apiKey && apiKey.length >= 6) {
    out = out.split(apiKey).join("[REDACTED_KEY]");
  }
  return out
    .replace(/AIza[0-9A-Za-z_\-]{25,}/g, "[REDACTED_KEY]")
    .replace(/AQ\.[0-9A-Za-z_\-]{20,}/g, "[REDACTED_KEY]")
    .slice(0, 320);
}

export async function callGeminiStructured({ systemInstruction, prompt, schema }) {
  const { apiKey, model } = getGeminiConfig();
  if (!apiKey) {
    throw new Error("Chưa nhập khóa Gemini API. Hãy bấm nút '🤖 Gemini AI' trên thanh trên cùng để dán khóa API!");
  }

  let resp;
  try {
    resp = await fetch(INTERACTIONS_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
        "Api-Revision": API_REVISION,
      },
      body: JSON.stringify({
        model: model || "gemini-3.8-flash",
        input: prompt,
        system_instruction: systemInstruction,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema,
        },
        store: false,
      }),
    });
  } catch (err) {
    throw new Error(sanitizeApiError(err.message, apiKey));
  }

  if (!resp.ok) {
    const errTxt = await resp.text().catch(() => "");
    throw new Error(`Gemini API HTTP ${resp.status}: ${sanitizeApiError(errTxt, apiKey)}`);
  }

  const data = await resp.json();
  let combined = "";
  for (const step of data.steps || []) {
    if (step.type === "model_output") {
      for (const part of step.content || []) {
        if (part.type === "text" && part.text) {
          combined += part.text;
        }
      }
    }
  }
  if (!combined && typeof data.output_text === "string") {
    combined = data.output_text;
  }
  if (!combined.trim()) {
    throw new Error("Gemini không trả về dữ liệu JSON hợp lệ.");
  }
  return JSON.parse(combined);
}

const DOC_ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    executiveSummary: { type: "string" },
    coreConcepts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          refLabel: { type: "string" },
          summary: { type: "string" },
        },
        required: ["title", "refLabel", "summary"],
      },
    },
    examTraps: { type: "array", items: { type: "string" } },
    studyTips: { type: "array", items: { type: "string" } },
  },
  required: ["executiveSummary", "coreConcepts", "examTraps", "studyTips"],
};

const DIRECT_QUESTIONS_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          sectionIndex: {
            type: "integer",
            description: "Số thứ tự section [SEC_INDEX=...] chứa kiến thức gốc.",
          },
          questionType: {
            type: "string",
            enum: ["MCQ", "TRUE_FALSE", "FLASHCARD", "CASE_STUDY"],
          },
          prompt: {
            type: "string",
            description: "Câu hỏi ĐẶT TRỰC TIẾP vào vấn đề pháp lý/lý luận hoặc tình huống thực tiễn. CẤM nhắc tên tài liệu hay số mục trong câu hỏi.",
          },
          options: {
            type: "array",
            items: { type: "string" },
          },
          correctAnswer: { type: "string" },
          explanation: {
            type: "string",
            description: "Giải thích trực tiếp bản chất pháp lý vì sao đúng/sai.",
          },
          keyTerms: {
            type: "array",
            items: { type: "string" },
          },
          verbatimQuote: {
            type: "string",
            description: "Câu trích nguyên văn từ kiến thức gốc dùng để đối chiếu sau khi làm xong.",
          },
        },
        required: [
          "sectionIndex",
          "questionType",
          "prompt",
          "options",
          "correctAnswer",
          "explanation",
          "keyTerms",
          "verbatimQuote",
        ],
      },
    },
  },
  required: ["questions"],
};

export async function analyzeDocumentWithGemini(doc) {
  const { model } = getGeminiConfig();
  const blocks = (doc.sections || [])
    .slice(0, 38)
    .map((s) => `[${s.shortLabel}: ${s.title}]\n${s.rawContent}`)
    .join("\n\n");

  const systemInstruction =
    "Bạn là Giảng viên cao cấp ngành Luật tại Việt Nam. Hãy phân tích sâu sắc nội dung kiến thức trong tài liệu dưới đây để giúp sinh viên nắm vững định nghĩa cốt lõi, điểm phân biệt quan trọng và các bẫy nhận định thường gặp khi đi thi.";

  const prompt =
    `Tài liệu: ${doc.title}\n\n=== NỘI DUNG ===\n${blocks.slice(0, 48000)}\n=== HẾT ===\n\n` +
    "Hãy tổng hợp bản tóm tắt học thuật, các khái niệm/quy định cốt lõi, các điểm dễ nhầm lẫn khi thi và lời khuyên ôn tập.";

  const res = await callGeminiStructured({
    systemInstruction,
    prompt,
    schema: DOC_ANALYSIS_SCHEMA,
  });
  res.analyzedByModel = model || "gemini-3.8-flash";
  return res;
}

export async function generateDirectQuestionsWithGemini({
  sections,
  questionTypes,
  count,
  difficulty,
  questionStyle,
}) {
  const picked = sections.slice(0, 35);
  const sourceBlocks = picked
    .map((s) => `[SEC_INDEX=${s.index} | CHỦ ĐỀ: ${s.title}]\n${s.rawContent}`)
    .join("\n\n");

  const detailRule =
    questionStyle === "LONG_DETAILED"
      ? "ƯU TIÊN TRẮC NGHIỆM DÀI & TÌNH HUỐNG THỰC TIỄN: Với câu MCQ, phần dẫn đề (prompt) dài 3–7 câu dựng bối cảnh tình huống thực tế (ví dụ hành vi của cơ quan X, tổ chức Y, công dân A...) hoặc vấn đề so sánh lý luận sâu sắc; 4 phương án 'A. ...', 'B. ...', 'C. ...', 'D. ...' diễn đạt đầy đủ cả kết luận lẫn lập luận pháp lý để rèn tư duy phân tích."
      : "Đặt câu hỏi trực diện, ngắn gọn, sắc bén thẳng vào khái niệm, đặc trưng, phân loại hoặc điều kiện pháp lý.";

  const systemInstruction = [
    "Bạn là Giảng viên ra đề thi kết thúc học phần tại Trường Đại học Luật.",
    "NGUYÊN TẮC BẮT BUỘC:",
    "1. HỎI TRỰC TIẾP VẤN ĐỀ — CẤM HỎI GIÁN TIẾP: Câu hỏi (`prompt`) và các phương án (`options`) PHẢI hỏi thẳng vào kiến thức pháp lý, định nghĩa, đặc trưng, phân biệt khái niệm hoặc tình huống vận dụng (ví dụ: 'Đặc trưng nào sau đây phân biệt Nhà nước với các tổ chức xã hội khác?', 'Theo lý luận về quy phạm pháp luật, bộ phận chế tài có vai trò gì?').",
    "2. TUYỆT ĐỐI CẤM dùng các cụm từ gián tiếp như: 'Theo tài liệu nguồn...', 'Trong mục X...', 'Theo Câu Y trong đề cương 35 câu...', 'Khẳng định nào phản ánh nội dung tài liệu...'. Đề thi thật không bao giờ nhắc tên đề cương ôn tập!",
    "3. TOÀN BỘ KIẾN THỨC ĐỂ RA ĐỀ VÀ CHẤM ĐÁP ÁN phải lấy chuẩn xác từ nội dung các đoạn [SEC_INDEX=...] bên dưới, không bịa đặt kiến thức sai lệch ngoài nguồn.",
    "4. Với MCQ: `options` gồm đúng 4 lựa chọn bắt đầu bằng 'A. ', 'B. ', 'C. ', 'D. ' và `correctAnswer` chỉ ghi 1 chữ cái ('A', 'B', 'C' hoặc 'D'). Với TRUE_FALSE: `options` là ['Đúng', 'Sai'] và `correctAnswer` là 'Đúng' hoặc 'Sai'.",
    detailRule,
  ].join("\n");

  const prompt =
    `Hãy biên soạn đúng ${count} câu hỏi thi trực tiếp ở mức độ khó '${difficulty}', thuộc các dạng: ${questionTypes.join(", ")}.\n\n` +
    `=== NGUỒN KIẾN THỨC ===\n${sourceBlocks.slice(0, 52000)}\n=== HẾT NGUỒN ===`;

  const res = await callGeminiStructured({
    systemInstruction,
    prompt,
    schema: DIRECT_QUESTIONS_SCHEMA,
  });
  return res.questions || [];
}
