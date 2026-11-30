/* ==========================================================================
   BỘ TẠO CÂU HỎI HỎI TRỰC TIẾP VẤN ĐỀ, CHẤM ĐIỂM LẬP LUẬN & SM-2 (PURE JS)
   - Hỏi thẳng vào khái niệm, đặc trưng, tiêu chí phân biệt, tình huống pháp lý
   - Không bao giờ hỏi gián tiếp kiểu "Trong mục X của tài liệu nói gì?"
   ========================================================================== */

import {
  getCurrentUser,
  getGeminiConfig,
  loadState,
  logTeamActivity,
  recordDailyStudy,
  saveState,
} from "./db.js";
import { generateDirectQuestionsWithGemini } from "./gemini.js";
import { nowIsoLocal, removeVietnameseTones } from "./utils.js";

const FALSE_TRAPS = [
  {
    find: /chỉ có nhà nước mới có quyền/i,
    replace: "mọi tổ chức chính trị - xã hội trong nước đều có quyền",
    why: "Quyền năng này mang tính độc quyền thuộc về Nhà nước với tư cách đại diện chính thức cho toàn xã hội, các tổ chức xã hội khác không có thẩm quyền này.",
  },
  {
    find: /quản lý dân cư theo (?:đơn vị hành chính - )?lãnh thổ/i,
    replace: "chỉ quản lý công dân theo quan hệ huyết thống, nghề nghiệp và độ tuổi",
    why: "Đặc trưng riêng có của Nhà nước là phân chia và quản lý dân cư theo đơn vị hành chính - lãnh thổ chứ không theo huyết thống hay nghề nghiệp.",
  },
  {
    find: /không có chủ quyền riêng/i,
    replace: "đều có chủ quyền quốc gia độc lập và có hiến pháp riêng",
    why: "Trong nhà nước đơn nhất, chủ quyền quốc gia thuộc về chính quyền trung ương, các đơn vị hành chính địa phương không có chủ quyền riêng.",
  },
  {
    find: /không có tính hệ thống/i,
    replace: "luôn có tính hệ thống thứ bậc thành văn chặt chẽ nhất",
    why: "Chỉ pháp luật mới có tính hệ thống chặt chẽ và xác định về hình thức; còn đạo đức và tập quán hình thành tự phát, truyền miệng nên không có tính hệ thống.",
  },
  {
    find: /bất thành văn/i,
    replace: "văn bản quy phạm pháp luật do Quốc hội ban hành",
    why: "Đạo đức và tập quán gốc tồn tại chủ yếu dưới dạng bất thành văn, truyền miệng qua các thế hệ.",
  },
  {
    find: /chỉ có thể bị hạn chế theo quy định của luật/i,
    replace: "có thể bị hạn chế bằng mọi thông tư, công văn hành chính",
    why: "Quyền con người, quyền công dân chỉ có thể bị hạn chế theo quy định của đạo luật trong trường hợp thật sự cần thiết.",
  },
  {
    find: /tập trung toàn bộ.*vào tay một cá nhân/i,
    replace: "được phân chia đều cho các cơ quan do toàn dân bầu ra theo nhiệm kỳ",
    why: "Trong chính thể quân chủ tuyệt đối, quyền lực tối cao tập trung vô hạn vào tay nhà vua theo nguyên tắc thế tập.",
  },
  {
    find: /do nhà nước đặt ra hoặc thừa nhận/i,
    replace: "hình thành hoàn toàn tự phát không phụ thuộc vào ý chí của nhà nước",
    why: "Pháp luật luôn mang tính quyền lực nhà nước, chỉ hình thành bằng con đường do nhà nước đặt ra hoặc thừa nhận.",
  },
];

/**
 * Làm sạch tiêu đề câu đề cương thành chủ đề học thuật tự nhiên
 * VD: "Trình bày sự hiểu biết của anh/chị về khái niệm chức năng nhà nước" -> "khái niệm chức năng nhà nước"
 */
export function cleanTopicPhrase(rawTitle) {
  let s = String(rawTitle || "").trim();
  s = s.replace(
    /^(?:trình bày\s+)?(?:sự hiểu biết\s+(?:của\s+anh\s*\/?\s*chị\s+)?về\s+|trình bày\s+định nghĩa\s+và\s+|trình bày\s+|hãy\s+phân tích\s+|nêu\s+)/i,
    ""
  );
  s = s.replace(/[,;]\s*cho ví dụ.*$/i, "").replace(/\.\s*$/, "").trim();
  return s || "vấn đề pháp lý trọng tâm";
}

/**
 * Bóc tách trực tiếp các cặp { term, definition } từ văn bản nguồn
 * VD: "ĐỊNH NGHĨA: Nhà nước là tổ chức quyền lực đặc biệt..." -> term="Nhà nước", definition="Là tổ chức quyền lực đặc biệt..."
 */
function extractDefinitionsPool(sections) {
  const defs = [];
  const reDef = /^(?:[•\+\-\*]\s*)?(?:ĐỊNH NGHĨA|KHÁI NIỆM)?\s*[\:\-]?\s*([A-ZÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^:\n\.]{2,55}?)\s+là\s+(.{30,340})$/i;

  for (const sec of sections) {
    const lines = sec.rawContent.split("\n");
    for (const rawLn of lines) {
      const ln = rawLn.replace(/^(?:\(\d+\)|\d+[\.\)]|[a-zđ][\.\)])\s*/i, "").trim();
      const m = ln.match(reDef);
      if (m) {
        let term = m[1]
          .replace(/^(?:định nghĩa|khái niệm)\s*/i, "")
          .replace(/^[\+\-•\*]\s*/, "")
          .trim();
        const defBody = "Là " + m[2].trim().replace(/\.?$/, ".");
        if (term.length >= 3 && term.length <= 52 && !/^(đó|đây|nó|chúng|việc)$/i.test(term)) {
          defs.push({
            term,
            definition: defBody,
            quote: rawLn.trim(),
            section: sec,
          });
        }
      }
    }
  }
  return defs;
}

function extractSubstantiveStatements(sec) {
  const lines = sec.rawContent.split("\n").map((l) => l.trim()).filter(Boolean);
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i];
    if (/^(?:ví dụ|vd\d*|bảng so sánh)/i.test(raw)) continue;
    const cleaned = raw
      .replace(/^(?:[•\+\-\*]|=>|->|\(\d+\)|\d+[\.\)]|[a-zđ][\.\)])\s*/i, "")
      .replace(/^(?:ĐỊNH NGHĨA|KHÁI NIỆM)\s*:\s*/i, "")
      .trim();
    if (cleaned.length >= 45 && cleaned.length <= 360) {
      out.push({ statement: cleaned.replace(/\.?$/, "."), quote: raw });
    }
  }
  return out;
}

function extractKeyTermsFromText(text) {
  const terms = [];
  const matches = text.match(/(?:Điều\s+\d+|Hiến pháp\s+\d{4}|Án lệ số\s+[\w\/\-]+|quyền lực đặc biệt|chủ quyền quốc gia|lãnh thổ|quy phạm pháp luật|giả định|quy định|chế tài|tập quán pháp|tiền lệ pháp|đơn nhất|liên bang|quân chủ|cộng hòa)/gi);
  if (matches) {
    for (const m of matches) {
      if (!terms.some((t) => t.toLowerCase() === m.toLowerCase())) terms.push(m);
    }
  }
  if (terms.length < 3) {
    const chunks = text.split(/[,;:\(\)\.]/).map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 2 && s.split(/\s+/).length <= 5);
    for (const c of chunks) {
      if (c.length >= 8 && !terms.includes(c)) terms.push(c);
      if (terms.length >= 4) break;
    }
  }
  return terms.slice(0, 5);
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Tạo câu hỏi trực tiếp bằng bộ phân tích JavaScript nội bộ (khi chưa dùng khóa Gemini)
 */
function buildDirectLocalQuestion({ sec, qType, difficulty, questionStyle, defsPool, allStatements }) {
  const secDefs = defsPool.filter((d) => d.section.id === sec.id);
  const stmts = extractSubstantiveStatements(sec);
  const topic = cleanTopicPhrase(sec.title);

  if (qType === "MCQ") {
    // Ưu tiên 1: Hỏi trực tiếp định nghĩa khái niệm pháp lý nếu câu này có định nghĩa rõ
    if (secDefs.length > 0 && Math.random() < 0.55) {
      const targetDef = secDefs[Math.floor(Math.random() * secDefs.length)];
      const otherDefs = shuffleArray(
        defsPool.filter((d) => removeVietnameseTones(d.term) !== removeVietnameseTones(targetDef.term))
      )
        .slice(0, 3)
        .map((d) => d.definition);

      while (otherDefs.length < 3) {
        otherDefs.push(
          otherDefs.length === 0
            ? "Là tập hợp các quy tắc đạo đức và phong tục tập quán tự phát truyền miệng trong đời sống cộng đồng dân cư địa phương."
            : otherDefs.length === 1
            ? "Là điều lệ nội bộ do các tổ chức nghề nghiệp tự thỏa thuận đặt ra và chỉ áp dụng riêng cho hội viên tự nguyện gia nhập."
            : "Là những quan điểm học thuật mang tính tham khảo, không mang tính quyền lực nhà nước và không có giá trị bắt buộc chung."
        );
      }

      const prompt =
        questionStyle === "LONG_DETAILED"
          ? `Trong khoa học pháp lý và lý luận chung về nhà nước và pháp luật, việc xác định chuẩn xác nội hàm khái niệm là cơ sở để phân biệt với các hiện tượng xã hội lân cận. Phát biểu nào dưới đây nêu ĐÚNG và ĐẦY ĐỦ NHẤT bản chất pháp lý của khái niệm "${targetDef.term}"?`
          : `Khái niệm "${targetDef.term}" được hiểu chính xác là gì?`;

      const choices = shuffleArray([targetDef.definition, ...otherDefs.slice(0, 3)]);
      const letters = ["A", "B", "C", "D"];
      let correctLetter = "A";
      const options = choices.map((txt, idx) => {
        if (txt === targetDef.definition) correctLetter = letters[idx];
        return `${letters[idx]}. ${txt}`;
      });

      return {
        questionType: "MCQ",
        difficulty,
        prompt,
        options,
        correctAnswer: correctLetter,
        explanation: `"${targetDef.term}" ${targetDef.definition.charAt(0).toLowerCase() + targetDef.definition.slice(1)} Các phương án còn lại là định nghĩa của khái niệm khác hoặc sai lệch về chủ thể, tính chất quyền lực nhà nước.`,
        keyTerms: extractKeyTermsFromText(targetDef.quote),
        verbatimQuote: targetDef.quote,
      };
    }

    // Ưu tiên 2: Hỏi trực tiếp bản chất / đặc điểm / phân biệt của chủ đề
    if (!stmts.length) return null;
    const picked = stmts[Math.floor(Math.random() * stmts.length)];
    const distractors = [];

    for (const trap of FALSE_TRAPS) {
      if (trap.find.test(picked.statement)) {
        distractors.push(picked.statement.replace(trap.find, trap.replace));
      }
    }

    // Tạo thêm phương án nhiễu bằng cách bóp méo chủ thể/tính chất pháp lý của các câu khác
    const otherStmts = shuffleArray(
      allStatements.filter((s) => s.secId !== sec.id && s.statement !== picked.statement)
    );
    for (const os of otherStmts) {
      if (distractors.length >= 3) break;
      const mutated = os.statement
        .replace(/nhà nước/gi, "tổ chức phi chính phủ")
        .replace(/bắt buộc chung/gi, "tự nguyện tham khảo");
      if (mutated !== os.statement && !distractors.includes(mutated)) {
        distractors.push(mutated);
      }
    }

    const fallbacks = [
      "Mọi tổ chức xã hội và đoàn thể quần chúng đều có thẩm quyền ban hành pháp luật và trực tiếp áp dụng biện pháp cưỡng chế nhà nước trên toàn lãnh thổ.",
      "Các quy định này hình thành hoàn toàn tự phát qua truyền miệng, không mang tính hệ thống và chỉ có giá trị khuyên răn về mặt đạo đức cá nhân.",
      "Chính quyền địa phương tại các quốc gia đơn nhất luôn có hiến pháp riêng, hệ thống tòa án tối cao riêng và chủ quyền quốc gia độc lập.",
    ];
    for (const fb of fallbacks) {
      if (distractors.length >= 3) break;
      distractors.push(fb);
    }

    const prompt =
      questionStyle === "LONG_DETAILED"
        ? `Khi nghiên cứu và vận dụng cơ sở lý luận về ${topic} để phân tích thực tiễn tổ chức và hoạt động của nhà nước - pháp luật, nhận định chuyên môn nào dưới đây là CHÍNH XÁC?`
        : `Khi phân tích về ${topic}, khẳng định nào dưới đây là ĐÚNG?`;

    const choices = shuffleArray([picked.statement, ...distractors.slice(0, 3)]);
    const letters = ["A", "B", "C", "D"];
    let correctLetter = "A";
    const options = choices.map((txt, idx) => {
      if (txt === picked.statement) correctLetter = letters[idx];
      return `${letters[idx]}. ${txt}`;
    });

    return {
      questionType: "MCQ",
      difficulty,
      prompt,
      options,
      correctAnswer: correctLetter,
      explanation: `Đáp án ${correctLetter} nêu đúng bản chất của ${topic}. Các phương án còn lại sai ở chủ thể thẩm quyền, tính chất quyền lực nhà nước hoặc phạm vi tác động.`,
      keyTerms: extractKeyTermsFromText(picked.quote),
      verbatimQuote: picked.quote,
    };
  }

  if (qType === "TRUE_FALSE") {
    if (!stmts.length) return null;
    const picked = stmts[Math.floor(Math.random() * stmts.length)];
    let shownStmt = picked.statement;
    let isTrue = true;
    let reason = `Nhận định ĐÚNG. Vì xét về mặt lý luận và pháp lý đối với ${topic}: ${picked.statement}`;

    if (Math.random() < 0.58) {
      for (const trap of FALSE_TRAPS) {
        if (trap.find.test(shownStmt)) {
          shownStmt = shownStmt.replace(trap.find, trap.replace);
          isTrue = false;
          reason = `Nhận định SAI. ${trap.why}`;
          break;
        }
      }
      if (isTrue && /\blà\b/i.test(shownStmt) && !/không phải là/i.test(shownStmt)) {
        shownStmt = shownStmt.replace(/\blà\b/i, "hoàn toàn không phải là");
        isTrue = false;
        reason = `Nhận định SAI vì phủ nhận trực tiếp bản chất của vấn đề: ${picked.statement}`;
      }
    }

    return {
      questionType: "TRUE_FALSE",
      difficulty,
      prompt: `Nhận định sau đây là Đúng hay Sai? Hãy giải thích rõ lý do:\n"${shownStmt}"`,
      options: ["Đúng", "Sai"],
      correctAnswer: isTrue ? "Đúng" : "Sai",
      explanation: reason,
      keyTerms: extractKeyTermsFromText(picked.quote),
      verbatimQuote: picked.quote,
    };
  }

  if (qType === "FLASHCARD") {
    const cleanFront = sec.title.endsWith("?") ? sec.title : `${sec.title}?`;
    const keyLines = stmts.slice(0, 4).map((s) => `• ${s.statement}`);
    if (!keyLines.length) return null;
    return {
      questionType: "FLASHCARD",
      difficulty,
      prompt: cleanFront,
      options: [],
      correctAnswer: keyLines.join("\n"),
      explanation: `Hệ thống ý cốt lõi cần nhớ về ${topic}.`,
      keyTerms: extractKeyTermsFromText(sec.rawContent),
      verbatimQuote: stmts[0].quote,
    };
  }

  // CASE_STUDY
  if (!stmts.length) return null;
  return {
    questionType: "CASE_STUDY",
    difficulty,
    prompt: `Câu hỏi phân tích & vận dụng: Hãy trình bày cơ sở lý luận về ${topic}, phân tích các khía cạnh cốt lõi và liên hệ thực tiễn nhà nước - pháp luật Việt Nam hiện nay theo cấu trúc lập luận chặt chẽ.`,
    options: [],
    correctAnswer: [
      `1. Xác định vấn đề trọng tâm: Làm rõ khái niệm và bản chất của ${topic}.`,
      `2. Nội dung lý luận & pháp lý cốt lõi: ${stmts.slice(0, 3).map((s) => s.statement).join(" ")}`,
      `3. Phân tích & Liên hệ thực tiễn: Đối chiếu với tổ chức và hoạt động của Nhà nước pháp quyền XHCN Việt Nam và hệ thống pháp luật hiện hành.`,
      `4. Kết luận: Khẳng định ý nghĩa lý luận và thực tiễn của vấn đề.`,
    ].join("\n"),
    explanation: `Cần làm nổi bật khái niệm, các đặc điểm/tiêu chí phân tích và lấy ví dụ thực tiễn minh họa.`,
    keyTerms: extractKeyTermsFromText(sec.rawContent),
    verbatimQuote: stmts[0].quote,
  };
}

/**
 * Hàm tổng hợp: Sinh câu hỏi trực tiếp (ưu tiên Gemini AI nếu đã nhập Key, tự động fallback sang JS nội bộ)
 */
export async function generateQuestionsFromDocuments({
  documentIds,
  questionTypes = ["MCQ", "TRUE_FALSE"],
  count = 6,
  difficulty = "MEDIUM",
  questionStyle = "LONG_DETAILED",
  preferGemini = true,
}) {
  const state = await loadState();
  const docs = state.documents.filter((d) => documentIds.includes(d.id));
  if (!docs.length) {
    throw new Error("Vui lòng tải lên và chọn ít nhất 01 tài liệu nguồn trước khi tạo câu hỏi.");
  }

  const allSections = [];
  for (const d of docs) {
    for (const s of d.sections || []) {
      allSections.push({ ...s, docId: d.id, docTitle: d.title });
    }
  }
  if (!allSections.length) {
    throw new Error("Tài liệu được chọn chưa có nội dung hợp lệ.");
  }

  const { hasKey, model } = getGeminiConfig();
  let engineUsed = "Bộ phân tích trực tiếp nội bộ";
  let aiNotice = "";
  const created = [];
  const existingPrompts = new Set(state.questions.map((q) => removeVietnameseTones(q.prompt)));

  if (preferGemini && hasKey) {
    try {
      const shuffledForAi = shuffleArray(allSections);
      const aiQuestions = await generateDirectQuestionsWithGemini({
        sections: shuffledForAi,
        questionTypes,
        count,
        difficulty,
        questionStyle,
      });

      for (const item of aiQuestions) {
        const sec =
          allSections.find((s) => s.index === Number(item.sectionIndex)) || shuffledForAi[0];
        const normP = removeVietnameseTones(item.prompt || "");
        if (!normP || existingPrompts.has(normP)) continue;
        existingPrompts.add(normP);

        let opts = Array.isArray(item.options) ? item.options : [];
        let corr = String(item.correctAnswer || "").trim();
        if (item.questionType === "MCQ") {
          if (opts.length < 4) continue;
          corr = corr.slice(0, 1).toUpperCase();
          if (!["A", "B", "C", "D"].includes(corr)) corr = "A";
        } else if (item.questionType === "TRUE_FALSE") {
          opts = ["Đúng", "Sai"];
          corr = corr.toLowerCase().includes("đúng") ? "Đúng" : "Sai";
        }

        const qObj = {
          id: Date.now() + Math.floor(Math.random() * 100000) + created.length,
          documentId: sec.docId,
          docTitle: sec.docTitle,
          sectionId: sec.id,
          citationLabel: sec.shortLabel,
          questionType: item.questionType,
          difficulty,
          prompt: item.prompt.trim(),
          options: opts,
          correctAnswer: corr,
          explanation: item.explanation.trim(),
          keyTerms: item.keyTerms || extractKeyTermsFromText(sec.rawContent),
          verbatimQuote: item.verbatimQuote || sec.rawContent.slice(0, 220),
          generatedBy: `Gemini (${model})`,
          createdAt: nowIsoLocal(),
        };
        state.questions.unshift(qObj);
        created.push(qObj);
      }
      if (created.length > 0) {
        engineUsed = `Gemini AI (${model})`;
      }
    } catch (err) {
      aiNotice = `Không thể kết nối Gemini (${err.message}); đã dùng bộ tạo câu hỏi trực tiếp nội bộ.`;
    }
  }

  // Fallback hoặc bổ sung phần thiếu bằng bộ tạo câu hỏi trực tiếp JS
  if (created.length < count) {
    const defsPool = extractDefinitionsPool(allSections);
    const allStatements = [];
    for (const s of allSections) {
      for (const st of extractSubstantiveStatements(s)) {
        allStatements.push({ secId: s.id, ...st });
      }
    }

    const shuffledSecs = shuffleArray(allSections);
    let attempts = 0;
    const maxAttempts = Math.max((count - created.length) * 6, 30);

    while (created.length < count && attempts < maxAttempts) {
      const sec = shuffledSecs[attempts % shuffledSecs.length];
      const qType = questionTypes[attempts % questionTypes.length];
      attempts++;

      const built = buildDirectLocalQuestion({
        sec,
        qType,
        difficulty,
        questionStyle,
        defsPool,
        allStatements,
      });
      if (!built) continue;

      const normP = removeVietnameseTones(built.prompt);
      if (existingPrompts.has(normP)) continue;
      existingPrompts.add(normP);

      const qObj = {
        id: Date.now() + Math.floor(Math.random() * 100000) + attempts,
        documentId: sec.docId,
        docTitle: sec.docTitle,
        sectionId: sec.id,
        citationLabel: sec.shortLabel,
        ...built,
        generatedBy: "JS Trực tiếp",
        createdAt: nowIsoLocal(),
      };
      state.questions.unshift(qObj);
      created.push(qObj);
    }
  }

  const me = getCurrentUser();
  if (created.length > 0) {
    logTeamActivity(
      me?.id,
      `Đã tạo ${created.length} câu hỏi ôn tập mới (${engineUsed})`,
      `Từ tài liệu: ${docs.map((d) => d.title).join(", ").slice(0, 70)}`
    );
    await saveState();
  }

  return { generatedCount: created.length, engineUsed, aiNotice, questions: created };
}

/* ======================== CHẤM ĐIỂM BÀI LÀM & SM-2 FLASHCARD ======================== */
export function evaluateUserAnswer(question, userChoice, userReasoning = "") {
  const choice = String(userChoice || "").trim();
  const reason = String(userReasoning || "").trim();
  const keyTerms = question.keyTerms || [];
  const matchedTerms = keyTerms.filter((t) =>
    removeVietnameseTones(reason).includes(removeVietnameseTones(t))
  );

  if (question.questionType === "MCQ") {
    const picked = choice.slice(0, 1).toUpperCase();
    const ok = picked === String(question.correctAnswer).toUpperCase();
    return {
      isCorrect: ok,
      scoreEarned: ok ? 1.0 : 0.0,
      matchedTerms,
      feedback: ok ? "Chính xác!" : `Chưa chính xác. Đáp án đúng là ${question.correctAnswer}.`,
    };
  }

  if (question.questionType === "TRUE_FALSE") {
    const ok = removeVietnameseTones(choice) === removeVietnameseTones(question.correctAnswer);
    if (!ok) {
      return {
        isCorrect: false,
        scoreEarned: 0.0,
        matchedTerms,
        feedback: `Chưa đúng (Đáp án chuẩn: ${question.correctAnswer}). Xem kỹ giải thích bản chất bên dưới!`,
      };
    }
    if (!reason) {
      return {
        isCorrect: true,
        scoreEarned: 0.75,
        matchedTerms: [],
        feedback: "Chọn Đúng/Sai chính xác (0.75/1.0 điểm). Hãy tập viết thêm lập luận giải thích để đạt trọn điểm tự luận nhé!",
      };
    }
    const ratio = matchedTerms.length / Math.max(keyTerms.length, 1);
    const earned = Math.min(1.0, Number((0.75 + 0.25 * Math.min(1, ratio * 1.6)).toFixed(2)));
    return {
      isCorrect: true,
      scoreEarned: earned,
      matchedTerms,
      feedback: `Rất tốt (${earned}/1.0 điểm)! Bạn vừa chọn đúng vừa lập luận trúng ý cốt lõi.`,
    };
  }

  if (question.questionType === "CASE_STUDY") {
    if (reason.length < 25) {
      return {
        isCorrect: false,
        scoreEarned: 0.0,
        matchedTerms,
        feedback: "Bài phân tích còn quá ngắn. Hãy trình bày đầy đủ khái niệm, lập luận và liên hệ thực tiễn.",
      };
    }
    const ratio = matchedTerms.length / Math.max(keyTerms.length, 1);
    const earned = Math.min(1.0, Number(((reason.length >= 100 ? 0.4 : 0.25) + 0.6 * Math.min(1, ratio * 1.5)).toFixed(2)));
    return {
      isCorrect: earned >= 0.5,
      scoreEarned: earned,
      matchedTerms,
      feedback: `Điểm bài phân tích: ${earned}/1.0 điểm (Nêu trúng ${matchedTerms.length}/${keyTerms.length} ý từ khóa).`,
    };
  }

  return { isCorrect: true, scoreEarned: 1.0, matchedTerms, feedback: "Đã ghi nhận!" };
}

export async function reviewFlashcardSm2(questionId, quality) {
  const state = await loadState();
  const me = getCurrentUser();
  const uid = me ? me.id : 0;
  const key = `${uid}_${questionId}`;
  const prev = state.flashcardStates[key] || { ease: 2.5, interval: 0, reps: 0 };

  let { ease, interval, reps } = prev;
  const q = Math.max(0, Math.min(5, Number(quality)));
  if (q < 3) {
    reps = 0;
    interval = 1;
  } else {
    if (reps === 0) interval = 1;
    else if (reps === 1) interval = 3;
    else interval = Math.max(1, Math.round(interval * ease));
    reps += 1;
  }
  ease = Math.max(1.3, Number((ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));

  const nextDt = new Date();
  nextDt.setDate(nextDt.getDate() + interval);
  state.flashcardStates[key] = {
    ease,
    interval,
    reps,
    nextReviewAt: nextDt.toISOString(),
  };
  recordDailyStudy(uid, { questions: 1, minutes: 1 });
  await saveState();
  return state.flashcardStates[key];
}
