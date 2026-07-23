const STUDENT_TASK_PATTERNS = [
  /在生成报告前/,
  /还差(?:一个|一步|一项|一些)?/,
  /请你(?:再|重新|继续|回看|补充|说明|回答|完成)/,
  /请(?:再|重新|继续|回看|补充|说明|回答|完成)/,
  /告诉我/,
  /再做一次/,
  /重新做/,
  /回到前面/,
  /纸面上是否/,
  /是否形成了清晰真实像/
];

const GENERIC_CLOSING_PATTERNS = [
  /你已经完成了最后的解释[^。！？]*[。！？]?/,
  /并能把本次实验中的操作、观察和证据联系起来/,
  /你已经完成了本次实验[^。！？]*[。！？]?/,
  /本次实验已完成[^。！？]*[。！？]?/,
  /你已经完成了主要操作、观察、测量和解释/
];

const CONCRETE_EXPERIMENT_PATTERN = /拖动|移动|测量|读数|比较|记录|白纸|光路|反射|对称|物距|像距|纸面|真实像|虚像|实验现象|数据|进入眼睛|观察者|改变位置|承接/;

function compact(text = "") {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function cleanListItem(text = "") {
  return compact(text).replace(/^[：:；，、\s]+|[。；，、\s]+$/g, "");
}

function uniqueItems(items = [], limit = 8) {
  const output = [];
  const seen = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    const cleaned = cleanListItem(item);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    output.push(cleaned);
    if (output.length >= limit) break;
  }
  return output;
}

function ensureSentence(text = "") {
  const source = compact(text);
  if (!source) return "";
  return /[。！？]$/.test(source) ? source : `${source}。`;
}

function conciseClause(text = "", maxLength = 92) {
  const source = compact(text).replace(/[。！？]+$/g, "");
  if (!source || source.length <= maxLength) return source;

  const sentence = source.split(/[。！？]/).find(Boolean) || source;
  if (sentence.length <= maxLength) return sentence;

  const boundaryChars = ["；", "，", "、"];
  let cut = -1;
  for (const char of boundaryChars) {
    const index = sentence.lastIndexOf(char, maxLength);
    if (index > cut) cut = index;
  }
  if (cut >= Math.floor(maxLength * 0.55)) return sentence.slice(0, cut);
  return sentence.slice(0, maxLength);
}

function stripReportAnnouncement(text = "") {
  return compact(text)
    .replace(/我(?:已经|已)生成(?:了)?实验报告[^。！？]*[。！？]?/g, "")
    .replace(/(?:实验)?报告(?:已经|已)生成[^。！？]*[。！？]?/g, "")
    .replace(/点击[“\"]?查看报告详情[”\"]?[^。！？]*[。！？]?/g, "")
    .trim();
}

export function closingFeedbackContainsNewTask(text = "") {
  const source = compact(text);
  return STUDENT_TASK_PATTERNS.some((pattern) => pattern.test(source)) || /[？?]/.test(source);
}

export function closingFeedbackIsGeneric(text = "") {
  const source = stripReportAnnouncement(text);
  if (!source) return true;
  const genericHits = GENERIC_CLOSING_PATTERNS.filter((pattern) => pattern.test(source)).length;
  const concreteHits = (source.match(new RegExp(CONCRETE_EXPERIMENT_PATTERN.source, "g")) || []).length;
  if (genericHits >= 1 && concreteHits < 2) return true;
  return source.length < 55 && concreteHits < 2;
}

function inferEvidenceFromHistory({ sessionLogs = [], dialogueHistory = [] } = {}) {
  const logTexts = (Array.isArray(sessionLogs) ? sessionLogs : [])
    .map((item) => compact(item?.content || item?.message || ""))
    .filter(Boolean);
  const dialogueTexts = (Array.isArray(dialogueHistory) ? dialogueHistory : [])
    .map((item) => compact(item?.content || ""))
    .filter(Boolean);
  const allText = [...logTexts, ...dialogueTexts].join(" ");
  const inferred = [];

  if (/学生移动了物体|拖动(?:了)?(?:镜前)?物体|移动(?:了)?蜡烛/.test(allText)) {
    inferred.push("拖动物体后像随位置发生对应变化");
  }

  const measurementStatements = dialogueTexts
    .filter((text) => /(物距|像距|距离|读数)/.test(text) && /\d/.test(text))
    .slice(-2);
  if (measurementStatements.length) {
    inferred.push(`测量读数为${measurementStatements.join("，")}`);
  } else if (/A\/B|距离尺|调整了.*尺|测量/.test(allText)) {
    inferred.push("使用距离工具完成测量和比较");
  }

  if (/对称辅助线|镜面两侧|镜子在中间|距离是相同|关于镜面.*对称/.test(allText)) {
    inferred.push("物体和像分居镜面两侧并保持等距关系");
  }

  if (/学生移动了白纸|拖动(?:了)?白纸|白纸.*像/.test(allText)) {
    inferred.push("白纸放到像附近后纸面没有形成清晰真实像");
  }

  if (/光路提示|光从.*出发.*平面镜.*反射|反射.*进入眼睛|反射.*观察者/.test(allText)) {
    inferred.push("光从物体出发，经镜面反射后进入眼睛");
  }

  return uniqueItems(inferred, 4);
}

function buildFinalAnswerOpening({ studentMessage = "", evaluation = null, report = null } = {}) {
  const latest = compact(studentMessage);
  const finalExplanation = conciseClause(
    report?.finalExplanation
    || evaluation?.dimensions?.scientificExplanation?.summary
    || evaluation?.dimensions?.conceptUnderstanding?.summary
    || "",
    72
  );

  if (finalExplanation) {
    return ensureSentence(`你的最后解释抓住了关键：${finalExplanation}`);
  }
  if (latest) {
    return "你的最后解释抓住了关键，导师已经结合实验现象把科学含义补充完整。";
  }
  return "你已经完成最后的解释，并能用实验现象支持结论。";
}

function buildConciseExperimentReview({ evaluation = null, report = null, sessionLogs = [], dialogueHistory = [] } = {}) {
  const reportedEvidence = uniqueItems(report?.observedEvidence || [], 2);
  const inferredEvidence = inferEvidenceFromHistory({ sessionLogs, dialogueHistory });
  const evidence = uniqueItems([...reportedEvidence, ...inferredEvidence], 2);
  const conclusions = uniqueItems(report?.studentConclusions || [], 2);
  const strengths = uniqueItems(evaluation?.strengths || [], 2);
  const tasks = uniqueItems(report?.completedTasks || [], 2);

  if (evidence.length && conclusions.length) {
    return ensureSentence(`本次实验中，${evidence.join("；")}，这些证据支持${conclusions.join("、")}`);
  }
  if (tasks.length && conclusions.length) {
    return ensureSentence(`本次实验中，你完成了${tasks.join("、")}，并验证了${conclusions.join("、")}`);
  }
  if (evidence.length) {
    return ensureSentence(`本次实验中，${evidence.join("；")}，这些证据支持了最后的解释`);
  }
  if (strengths.length) {
    return ensureSentence(`本次实验中，你已经做到${strengths.join("、")}`);
  }
  return "本次实验中，你已经完成关键操作，并能用观察和证据支持最后的解释。";
}

export function buildFallbackClosingFeedback({
  studentMessage = "",
  evaluation = null,
  report = null,
  sessionLogs = [],
  dialogueHistory = []
} = {}) {
  const opening = buildFinalAnswerOpening({ studentMessage, evaluation, report });
  const review = buildConciseExperimentReview({ evaluation, report, sessionLogs, dialogueHistory });
  return compact(`${opening}${review}`);
}

export function composeStudentFacingClosure({
  evaluation = null,
  report = null,
  studentMessage = "",
  sessionLogs = [],
  dialogueHistory = []
} = {}) {
  const candidate = stripReportAnnouncement(evaluation?.studentFacingFeedback || evaluation?.closingFeedback || "");
  const candidateIsUsable = candidate
    && !closingFeedbackContainsNewTask(candidate)
    && !closingFeedbackIsGeneric(candidate);

  const opening = candidateIsUsable
    ? ensureSentence(conciseClause(candidate, 72))
    : buildFinalAnswerOpening({ studentMessage, evaluation, report });

  const review = buildConciseExperimentReview({
    evaluation,
    report,
    sessionLogs,
    dialogueHistory
  });

  return compact(`${opening}${review}实验报告已生成，可点击“查看报告详情”。`);
}
