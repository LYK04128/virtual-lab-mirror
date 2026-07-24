import { registerConceptRevisionApi } from "./services/concepts/conceptApi.js";
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import OpenAI from "openai";
import path from "node:path";
import { fileURLToPath } from "url";
import { buildTutorState } from "./tutor_state.js";
import { invokeTutorGraph } from "./graph/index.js";
import { setLegacyTutorLogic } from "./services/legacyTutorLogic.js";
import { assessCompletionContract } from "./graph/nodes/routeSlotAssessment.js";
import {
  resolveSessionRoute,
  getSessionRoute,
  updateSessionRoutePosition,
  applyRouteRevision,
  startTeacherIntervention,
  getActiveTeacherIntervention,
  consumeTeacherIntervention,
  clearTeacherIntervention,
  saveFinalEvaluation,
  getFinalEvaluation,
  getSessionControlSnapshot,
  resetSessionControl
} from "./services/sessionControl.js";
import { composeStudentFacingClosure } from "./services/finalClosure.js";
import { shouldRouteContractVeto } from "./services/stageAuthorityPolicy.js";

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), ".env") });

const app = express();
const PORT = process.env.PORT || 3000;
const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.static(__dirname));

const client = process.env.OPENAI_API_KEY
  ? new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      baseURL: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"
    })
  : null;

const BUILD_TAG = "langgraph-phase1-6-no-student-facing-internal-guards";
// LangGraph / route completion contracts are kept as shadow diagnostics in this stable version.
// They may block an unsafe stage advance, but they must not replace the AI tutor's natural reply.
// Re-enabling reply override caused student-facing system language such as "请补充当前任务还缺少的观察、操作或解释证据".
const ENABLE_ROUTE_CONTRACT_REPLY_OVERRIDE = false;
const sessionLogs = new Map();
const sessionLearnerMemories = new Map();
const sessionStatuses = new Map();
const sessionReports = new Map();

// 最后一阶段会先调用导师模型，再生成实验报告。报告节点必须有超时兜底，
// 否则前端会长时间停留在“思考中”，学生以为系统卡住。
const REPORT_GENERATION_TIMEOUT_MS = Number(process.env.REPORT_GENERATION_TIMEOUT_MS || 6500);
function withTimeout(promise, ms, fallbackValue, label = "operation") {
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[${label} timeout] fallback after ${ms}ms`);
      resolve(fallbackValue);
    }, ms);
  });
  return Promise.race([
    Promise.resolve(promise).finally(() => { if (timer) clearTimeout(timer); }),
    timeoutPromise
  ]);
}

const MIRROR_SCHEMA = {
  experimentType: "plane_mirror",
  title: "平面镜成像实验",
  corePhenomenon: "光在平面镜表面反射后，观察者会看到一个位于镜后对称位置、与物体等大、等距但不能被触碰的虚像",
  coreConcept: "平面镜成像与光的反射",
  observableEvidence: [
    "镜中的像无法被触碰",
    "真实物体移动时，镜中像同步移动",
    "物距与像距相等",
    "上下移动真实物体时，像也保持同一高度变化"
  ],
  commonMisconceptions: [
    "像在镜子表面",
    "镜子里真的有一个物体",
    "镜子复制了物体",
    "只要看得见就说明它是真实物体"
  ],
  supportedSceneUpdate: {
    predictionMode: "显示预测提示",
    promptOverlay: "显示预测或观察提示语",
    showSymmetryLine: "显示对称辅助线",
    showDistance: "显示 A/B 双端点手动测距工具",
    measurementMode: "开启 A/B 双端点手动测距工具",
    showRuler: "显示 A/B 双端点手动测距工具",
    showProbeObject: "显示验证物体",
    showRay: "显示光路提示"
  }
};


// 低层平台能力清单：这里只描述“界面真实有什么”，不预设教学任务。
// 支持的学生实验操作由大模型根据这个 affordance manifest 动态生成。
const LAB_AFFORDANCE_MANIFESTS = {
  plane_mirror: {
    experimentType: "plane_mirror",
    title: "平面镜虚拟实验室运行能力清单",
    principle: "本清单只描述前端可拖动对象、可打开的可视化层、可读状态和缺失变量；不要把它当作固定任务模板。",
    manipulableObjects: [
      {
        id: "real_object",
        label: "镜前真实物体/蜡烛",
        canDrag: true,
        degreesOfFreedom: ["水平移动", "上下移动"],
        observableState: ["objectX", "objectY", "objectDistance", "objectHeightFromTable"]
      },
      {
        id: "paper_probe",
        label: "白纸/承接参照物",
        canDrag: true,
        degreesOfFreedom: ["水平移动", "上下移动"],
        requiresSceneUpdate: "showProbeObject",
        observableState: ["paper.x", "paper.y"]
      },
      {
        id: "draggable_ruler",
        label: "A/B 双端点手动测距工具",
        canDrag: true,
        degreesOfFreedom: ["水平移动", "上下移动", "拖动端点改变测量区间"],
        requiresSceneUpdate: "measurementMode",
        observableState: [
          "ruler.x1",
          "ruler.x2",
          "ruler.y",
          "ruler.measuringTarget",
          "measurementMode",
          "measurementStep",
          "ruler.x1 / ruler.x2 / ruler.measuredLength",
          "manualMeasurement.toolVisible",
          "manualMeasurement.studentMustReportReadout"
        ]
      }
    ],
    visualSupports: [
      {
        id: "draggable_ruler_measurement",
        label: "A/B 双端点手动测距辅助",
        sceneUpdate: "measurementMode",
        exposes: ["学生拖动距离尺 A/B 两端对齐物距区间", "学生拖动距离尺 A/B 两端对齐像距区间", "学生读取 A-B 工具读数并口头比较"]
      },
      {
        id: "symmetry_overlay",
        label: "对称辅助线",
        sceneUpdate: "showSymmetryLine",
        exposes: ["物体与像关于镜面的对应关系", "对应点等距"]
      },
      {
        id: "ray_overlay",
        label: "光路提示",
        sceneUpdate: "showRay",
        exposes: ["光从物体到镜面再反射进入眼睛", "反向延长线指向镜后像的位置"]
      },
      {
        id: "prediction_overlay",
        label: "预测/观察提示层",
        sceneUpdate: "predictionMode 或 promptOverlay",
        exposes: ["学生先说预测", "把预测和证据比较"]
      }
    ],
    readableStates: [
      "objectDistance",
      "imageDistance",
      "objectHeightFromTable",
      "objectX/objectY",
      "imageX/imageY",
      "showDistance",
      "measurementMode",
      "measurementStep",
      "manualMeasurement",
      "showRay",
      "showProbeObject",
      "showSymmetryLine"
    ],
    missingVariables: [
      {
        id: "movable_observer",
        label: "可拖动观察者/眼睛位置",
        consequence: "不能要求学生通过移动观察者或改变观察位置完成实验任务。"
      },
      {
        id: "rotatable_mirror",
        label: "可旋转镜面",
        consequence: "不能要求学生转动镜面或改变镜面角度。"
      },
      {
        id: "real_world_body_position",
        label: "现实空间站位/走动",
        consequence: "任务必须发生在网页平台内部，不能要求学生离开屏幕或现实换位置。"
      },
      {
        id: "direct_image_height_measurement",
        label: "像高的直接数值测量工具",
        consequence: "如需比较大小，优先使用外观、参照物或对称辅助，而不是要求直接读出像高。"
      }
    ],
    allowedSceneUpdates: ["predictionMode", "promptOverlay", "showSymmetryLine", "showDistance", "measurementMode", "showRuler", "showProbeObject", "showRay"]
  }
};

function getLabAffordanceManifest(experimentType = "plane_mirror", providedManifest = null) {
  const base = LAB_AFFORDANCE_MANIFESTS[experimentType] || {
    experimentType,
    title: "通用虚拟实验室能力清单",
    principle: "只描述界面真实存在的对象、控件、状态和缺失变量。",
    manipulableObjects: [],
    visualSupports: [],
    readableStates: [],
    missingVariables: [],
    allowedSceneUpdates: []
  };
  if (!providedManifest || typeof providedManifest !== "object") return base;
  return {
    ...base,
    ...providedManifest,
    manipulableObjects: Array.isArray(providedManifest.manipulableObjects) ? providedManifest.manipulableObjects : base.manipulableObjects,
    visualSupports: Array.isArray(providedManifest.visualSupports) ? providedManifest.visualSupports : base.visualSupports,
    readableStates: Array.isArray(providedManifest.readableStates) ? providedManifest.readableStates : base.readableStates,
    missingVariables: Array.isArray(providedManifest.missingVariables) ? providedManifest.missingVariables : base.missingVariables,
    allowedSceneUpdates: Array.isArray(providedManifest.allowedSceneUpdates) ? providedManifest.allowedSceneUpdates : base.allowedSceneUpdates
  };
}

function isModelGeneratedCapabilitySpec(spec = {}) {
  return !!(
    spec &&
    typeof spec === "object" &&
    spec.generatedByModel === true &&
    Array.isArray(spec.supportedStudentActions) &&
    spec.supportedStudentActions.length
  );
}

function normalizeGeneratedCapabilitySpec(spec = {}, experimentType = "plane_mirror", manifest = null) {
  const labManifest = getLabAffordanceManifest(experimentType, manifest);
  const normalizeAction = (action, index) => ({
    id: String(action?.id || `generated_action_${index + 1}`),
    actionType: String(action?.actionType || action?.type || "model_generated_operation"),
    description: cleanModelChinese(compactText(action?.description || action?.name || "", 80)),
    sourceAffordanceIds: Array.isArray(action?.sourceAffordanceIds) ? action.sourceAffordanceIds.map(String) : [],
    keywords: Array.isArray(action?.keywords) ? action.keywords.map(String).filter(Boolean) : [],
    observableChanges: Array.isArray(action?.observableChanges) ? action.observableChanges.map(String).filter(Boolean) : [],
    allowedSceneUpdates: Array.isArray(action?.allowedSceneUpdates)
      ? action.allowedSceneUpdates.filter((key) => labManifest.allowedSceneUpdates.includes(key))
      : [],
    supportedConcepts: Array.isArray(action?.supportedConcepts) ? action.supportedConcepts.map(String).filter(Boolean) : [],
    taskDesignHint: cleanModelChinese(compactText(action?.taskDesignHint || "", 90))
  });
  const normalizeUnsupported = (item, index) => ({
    id: String(item?.id || `unsupported_${index + 1}`),
    description: cleanModelChinese(compactText(item?.description || item?.label || "", 80)),
    keywords: Array.isArray(item?.keywords) ? item.keywords.map(String).filter(Boolean) : [],
    reason: cleanModelChinese(compactText(item?.reason || item?.consequence || "", 100))
  });
  return {
    experimentType,
    generatedByModel: spec.generatedByModel === true,
    generatedAt: spec.generatedAt || Date.now(),
    source: spec.source || "llm_from_lab_affordance_manifest",
    purpose: cleanModelChinese(compactText(spec.purpose || "由大模型根据当前虚拟实验室 affordance 生成可用于任务设计的学生操作空间。", 120)),
    capabilityDesignRationale: cleanModelChinese(compactText(spec.capabilityDesignRationale || spec.rationale || "", 180)),
    supportedStudentActions: (Array.isArray(spec.supportedStudentActions) ? spec.supportedStudentActions : [])
      .map(normalizeAction)
      .filter((action) => action.description || action.keywords.length || action.observableChanges.length),
    unsupportedStudentActions: (Array.isArray(spec.unsupportedStudentActions) ? spec.unsupportedStudentActions : [])
      .map(normalizeUnsupported)
      .filter((item) => item.description || item.keywords.length || item.reason),
    generationRules: Array.isArray(spec.generationRules) ? spec.generationRules.map(String).filter(Boolean) : [],
    labAffordanceManifest: labManifest
  };
}

function heuristicCapabilitySpecFromManifest(experimentType = "plane_mirror", manifest = null) {
  const labManifest = getLabAffordanceManifest(experimentType, manifest);
  const supportedStudentActions = [];
  for (const object of labManifest.manipulableObjects || []) {
    supportedStudentActions.push({
      id: `operate_${object.id}`,
      actionType: "operate_manifest_object",
      description: `围绕${object.label}进行移动、比较或观察。`,
      sourceAffordanceIds: [object.id],
      keywords: [object.label, ...(object.degreesOfFreedom || []), "观察", "比较", "记录"].filter(Boolean),
      observableChanges: object.observableState || [],
      allowedSceneUpdates: object.requiresSceneUpdate ? [object.requiresSceneUpdate] : [],
      supportedConcepts: [],
      taskDesignHint: "把界面对象的变化转化为学生可记录的证据。"
    });
  }
  for (const support of labManifest.visualSupports || []) {
    supportedStudentActions.push({
      id: `use_${support.id}`,
      actionType: "use_manifest_visual_support",
      description: `打开或使用${support.label}，观察它显化的关系。`,
      sourceAffordanceIds: [support.id],
      keywords: [support.label, support.sceneUpdate, ...(support.exposes || [])].filter(Boolean),
      observableChanges: support.exposes || [],
      allowedSceneUpdates: labManifest.allowedSceneUpdates.includes(support.sceneUpdate) ? [support.sceneUpdate] : [],
      supportedConcepts: [],
      taskDesignHint: "用平台可视化层支持学生形成证据解释。"
    });
  }
  return normalizeGeneratedCapabilitySpec({
    generatedByModel: false,
    source: "heuristic_manifest_fallback",
    capabilityDesignRationale: "模型能力生成失败时的 affordance 兜底；正常情况下应由大模型生成。",
    supportedStudentActions,
    unsupportedStudentActions: (labManifest.missingVariables || []).map((item) => ({
      id: item.id,
      description: item.label,
      keywords: [item.label],
      reason: item.consequence
    })),
    generationRules: [
      "任务必须来自 labAffordanceManifest 中真实存在的可拖动对象、可视化层或可读状态。",
      "不要把 heuristic fallback 当成固定模板；下一次有模型时应重新生成。"
    ]
  }, experimentType, labManifest);
}

async function generateVirtualLabCapabilitySpecNode({
  experimentType = "plane_mirror",
  learningGoal = "",
  studentLevel = "junior_high",
  conceptStrategy = null,
  labAffordanceManifest = null,
  refreshNonce = "",
  forceRefresh = false
} = {}) {
  const labManifest = getLabAffordanceManifest(experimentType, labAffordanceManifest);
  const previousSpec = conceptStrategy?.virtualLabCapabilitySpec;
  if (!forceRefresh && isModelGeneratedCapabilitySpec(previousSpec)) {
    return normalizeGeneratedCapabilitySpec(previousSpec, experimentType, labManifest);
  }
  if (!client) return heuristicCapabilitySpecFromManifest(experimentType, labManifest);

  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: forceRefresh ? 0.72 : 0.52,
    messages: [
      {
        role: "system",
        content: [
          "你是虚拟实验室 affordance 分析助手。",
          "你的任务不是生成实验任务，而是根据 labAffordanceManifest 中真实存在的前端对象、控件、可视化层和可读状态，动态生成‘本轮可用于教学任务设计的学生操作空间’。",
          "supportedStudentActions 必须由你根据 affordance 推断和命名，不要照搬固定模板；每个 action 要说明它来自哪些 sourceAffordanceIds、能显化什么 observableChanges、可用于哪些 supportedConcepts。",
          "unsupportedStudentActions 也要由你根据 missingVariables 推断：凡是前端没有变量、对象或控件支撑的现实课堂操作，都应列为不支持。",
          "注意：这里的 supportedStudentActions 是能力空间，不是最终任务列表；后续任务可以基于这些能力组合、换顺序、换认知切入点。",
          "不得发明 labAffordanceManifest 里不存在的控件、对象或场景更新；allowedSceneUpdates 只能从 manifest.allowedSceneUpdates 选择。",
          "中文输出，短句准确。只返回 JSON，不要 markdown。",
          'JSON 格式：{"generatedByModel":true,"purpose":"...","capabilityDesignRationale":"...","supportedStudentActions":[{"id":"...","actionType":"...","description":"...","sourceAffordanceIds":["..."],"keywords":["..."],"observableChanges":["..."],"allowedSceneUpdates":["showDistance"],"supportedConcepts":["..."],"taskDesignHint":"..."}],"unsupportedStudentActions":[{"id":"...","description":"...","keywords":["..."],"reason":"..."}],"generationRules":["..."]}'
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify({
          experimentType,
          learningGoal,
          studentLevel,
          refreshNonce,
          labAffordanceManifest: labManifest,
          previousCapabilitySpec: forceRefresh ? previousSpec || null : null,
          instruction: forceRefresh
            ? "请在同一平台 affordance 内重新生成一版能力空间，可以改变分类和教学切入提示，但不得发明不存在的前端能力。"
            : "请生成本实验可用于后续任务设计的学生操作能力空间。"
        })
      }
    ]
  });
  const raw = completion.choices?.[0]?.message?.content || "";
  console.log("\n===== GENERATE VIRTUAL LAB CAPABILITY RAW RESPONSE =====");
  console.log(raw);
  console.log("======================================================\n");
  const parsed = safeJsonParse(raw, null);
  if (!parsed) return heuristicCapabilitySpecFromManifest(experimentType, labManifest);
  const normalized = normalizeGeneratedCapabilitySpec({ ...parsed, generatedByModel: true, generatedAt: Date.now() }, experimentType, labManifest);
  return normalized.supportedStudentActions.length ? normalized : heuristicCapabilitySpecFromManifest(experimentType, labManifest);
}


const VIRTUAL_LAB_CAPABILITY_SPECS = {
  plane_mirror: {
    experimentType: "plane_mirror",
    purpose: "约束核心概念外显任务必须来自当前虚拟实验室真实支持的操作与可视化辅助，避免生成现实课堂可行但平台不可执行的任务。",
    supportedStudentActions: [
      {
        id: "move_object",
        actionType: "manipulate_object_position",
        description: "移动镜前真实物体，改变物体到镜面的距离或高度。",
        keywords: ["移动物体", "拖动物体", "移动蜡烛", "拖动蜡烛", "靠近镜面", "远离镜面", "上下移动"],
        observableChanges: [
          "镜中像随物体位置对应变化",
          "物距改变时像距同步改变",
          "物体上下移动时像保持对应高度变化"
        ],
        supportedConcepts: ["物距等于像距", "平面镜成像的对称性", "像与物大小相等"]
      },
      {
        id: "measure_with_draggable_ruler",
        actionType: "evidence_acquisition_measurement",
        description: "拖动可测量刻度尺的 A/B 两端，对齐物体到镜面、镜面到像的区间，并读取工具显示的 A-B 距离。系统不自动记录数据。",
        keywords: ["拖动刻度尺", "距离测量", "比较物距", "比较像距", "物距像距", "读取距离", "A-B读数"],
        observableChanges: ["ruler.measuredLength 显示 A/B 两端距离", "manualMeasurement 表示学生正在使用工具读数", "比较两侧距离是否相等"],
        allowedSceneUpdates: ["measurementMode", "showRuler"],
        supportedConcepts: ["物距等于像距", "平面镜成像的对称性"]
      },
      {
        id: "show_symmetry_overlay",
        actionType: "use_visual_relation_support",
        description: "打开对称辅助线，比较物体和像关于镜面的位置关系。",
        keywords: ["对称辅助线", "对称线", "比较对称", "对应位置", "关于镜面对称", "对应点"],
        observableChanges: ["物体和像关于镜面对称", "对应点到镜面的距离相等"],
        allowedSceneUpdates: ["showSymmetryLine"],
        supportedConcepts: ["平面镜成像的对称性", "物距等于像距"]
      },
      {
        id: "show_ray_overlay",
        actionType: "use_visual_mechanism_support",
        description: "打开光路提示，解释反射光进入眼睛以及反向延长线指向镜后像的位置。",
        keywords: ["光路提示", "光路", "反射光", "进入眼睛", "反向延长线", "光的反射", "视线"],
        observableChanges: ["光从物体到镜面再进入眼睛", "反向延长线指向镜后像的位置"],
        allowedSceneUpdates: ["showRay"],
        supportedConcepts: ["光的反射", "虚像"]
      },
      {
        id: "use_probe_or_paper",
        actionType: "test_image_receivability_or_reference",
        description: "使用平台提供的白纸或验证物体作为参照，比较镜中像是否能被承接或触碰。",
        keywords: ["白纸", "光屏", "接像", "接住像", "承接", "验证物体", "验证蜡烛", "触碰像", "遮挡"],
        observableChanges: ["看得见镜中像但不能在纸面形成清晰真实像", "验证物体只能作参照，不能真正触碰镜后虚像"],
        allowedSceneUpdates: ["showProbeObject"],
        supportedConcepts: ["虚像"]
      },
      {
        id: "record_and_explain",
        actionType: "record_observation_and_explain",
        description: "学生记录观察结果，并用自己的话把实验现象与核心概念联系起来。",
        keywords: ["记录", "说出", "解释", "比较结果", "总结", "判断"],
        observableChanges: ["形成学生可追踪的观察记录和概念表达"],
        supportedConcepts: ["光的反射", "虚像", "物距等于像距", "平面镜成像的对称性", "像与物大小相等"]
      }
    ],
    unsupportedStudentActions: [
      {
        id: "change_observer_position",
        description: "当前平台没有可拖动观察者，也没有观察者位置变量。",
        keywords: ["改变观察位置", "移动观察位置", "换个观察位置", "不同观察位置", "左右改变观察位置", "观察位置", "观察者位置", "观察者", "站在不同位置", "换个位置观察", "从不同位置观察", "左右观察", "改变视角", "移动眼睛"],
        reason: "不能生成要求学生改变观察位置来判断像是否可见的任务；如需解释可见性，应使用光路提示。"
      },
      {
        id: "rotate_mirror",
        description: "当前平台中的平面镜是固定参照，不能旋转。",
        keywords: ["转动镜面", "旋转镜子", "改变镜面角度", "调整镜面角度"],
        reason: "不能生成要求学生转动镜面观察反射方向变化的任务。"
      },
      {
        id: "real_world_body_movement",
        description: "当前平台不支持学生在现实空间中走动或改变身体位置。",
        keywords: ["走到", "站到", "离开屏幕", "现实中移动", "换个角度站"],
        reason: "虚拟实验任务必须发生在平台界面内。"
      }
    ],
    generationRules: [
      "核心概念可以保持教科书完整性，但任务只能使用 supportedStudentActions 中的平台可执行行为或可视化辅助。",
      "如果某个概念在真实课堂中常用的证据当前平台不支持，应改用 supportedStudentActions 中最接近的可视化支持或对话外显方式。",
      "禁止把 unsupportedStudentActions 中的行为写入任务标题、任务步骤、路线 studentAction 或导师操作。",
      "任务生成顺序必须是：核心概念 → 平台可外显证据 → 可执行实验任务。"
    ]
  }
};

function getVirtualLabCapabilitySpec(experimentType = "plane_mirror") {
  return VIRTUAL_LAB_CAPABILITY_SPECS[experimentType] || {
    experimentType,
    purpose: "通用虚拟实验能力说明。",
    supportedStudentActions: [],
    unsupportedStudentActions: [],
    generationRules: [
      "只生成当前虚拟实验室明确支持的学生操作、观察和可视化辅助。",
      "如果平台能力未知，不要生成现实课堂特有但界面没有变量支撑的任务。"
    ]
  };
}

function capabilitySpecForPrompt(experimentType = "plane_mirror", explicitSpec = null, labAffordanceManifest = null) {
  const rawSpec = explicitSpec || getVirtualLabCapabilitySpec(experimentType);
  const spec = explicitSpec
    ? normalizeGeneratedCapabilitySpec(rawSpec, experimentType, labAffordanceManifest)
    : rawSpec;
  return {
    experimentType: spec.experimentType || experimentType,
    generatedByModel: spec.generatedByModel === true,
    source: spec.source || (explicitSpec ? "llm_from_lab_affordance_manifest" : "static_fallback"),
    purpose: spec.purpose,
    capabilityDesignRationale: spec.capabilityDesignRationale || "",
    supportedStudentActions: (spec.supportedStudentActions || []).map((action) => ({
      id: action.id,
      actionType: action.actionType,
      description: action.description,
      sourceAffordanceIds: action.sourceAffordanceIds || [],
      keywords: action.keywords || [],
      observableChanges: action.observableChanges || [],
      allowedSceneUpdates: action.allowedSceneUpdates || [],
      supportedConcepts: action.supportedConcepts || [],
      taskDesignHint: action.taskDesignHint || ""
    })),
    unsupportedStudentActions: (spec.unsupportedStudentActions || []).map((action) => ({
      id: action.id,
      description: action.description,
      keywords: action.keywords || [],
      reason: action.reason
    })),
    generationRules: spec.generationRules || [],
    labAffordanceManifest: spec.labAffordanceManifest || labAffordanceManifest || getLabAffordanceManifest(experimentType)
  };
}

function textMatchesAny(text = "", keywords = []) {
  const source = String(text || "");
  return (keywords || []).some((keyword) => keyword && source.includes(String(keyword)));
}

function capabilityTextForTask(task = {}) {
  return [
    task.title,
    task.taskTitle,
    task.coreContent,
    task.purpose,
    task.intention,
    task.expectedOutput,
    ...(Array.isArray(task.steps) ? task.steps : []),
    ...(Array.isArray(task.evidenceToCollect) ? task.evidenceToCollect : []),
    ...(Array.isArray(task.requiredMaterialFunctions) ? task.requiredMaterialFunctions : [])
  ].filter(Boolean).join(" ");
}

function taskCapabilityValidationIssuesForText(text = "", capabilitySpec = null, options = {}) {
  const spec = capabilitySpec || getVirtualLabCapabilitySpec("plane_mirror");
  const issues = [];
  const source = String(text || "");
  for (const action of spec.unsupportedStudentActions || []) {
    if (textMatchesAny(source, action.keywords || [])) {
      issues.push(`包含当前虚拟实验室不支持的行为：${action.description}${action.reason ? `（${action.reason}）` : ""}`);
    }
  }
  // 注意：supportedStudentActions 现在由大模型根据 affordance 动态生成，不能再用关键词硬性收窄任务空间。
  // 默认只硬拦 unsupported；只有显式 strictSupportedMatch=true 时才要求标题命中某个 action 关键词。
  if (options.strictSupportedMatch) {
    const supported = (spec.supportedStudentActions || []).some((action) => textMatchesAny(source, action.keywords || []));
    if ((spec.supportedStudentActions || []).length && !supported) {
      issues.push("没有匹配到本轮由大模型生成的虚拟实验室学生操作能力。请改写为可执行任务。 ");
    }
  }
  return issues;
}

function taskMatchesVirtualLabCapabilities(task = {}, experimentType = "plane_mirror", capabilitySpec = null, options = {}) {
  const spec = capabilitySpec || getVirtualLabCapabilitySpec(experimentType);
  return taskCapabilityValidationIssuesForText(capabilityTextForTask(task), spec, options);
}

function capabilityValidationSummary(experimentType = "plane_mirror", explicitSpec = null) {
  const spec = explicitSpec || getVirtualLabCapabilitySpec(experimentType);
  const supported = (spec.supportedStudentActions || [])
    .map((action) => `${action.description}${action.allowedSceneUpdates?.length ? `（可打开：${action.allowedSceneUpdates.join("、")}）` : ""}`)
    .join("；");
  const unsupported = (spec.unsupportedStudentActions || [])
    .map((action) => `${action.description}：${action.reason}`)
    .join("；");
  const source = spec.generatedByModel ? "大模型根据当前虚拟实验室 affordance 生成" : "后端兜底能力清单";
  return `能力来源：${source}。可用操作空间：${supported || "未列出"}。不可执行边界：${unsupported || "未列出"}。`;
}


const SCIENTIFIC_THINKING_DIALOGUE_MECHANISM = {
  name: "认知状态驱动的科学思维建构机制",
  purpose: "让 AI 先判断学生可能处于什么认知状态，再设计最有价值的认知冲突、证据比较或批判性思维与模型修正机会，而不是生成线性的实验步骤。",
  coreIdea: [
    "路线不是实验操作流程，也不是固定探究循环。",
    "路线是学生认知状态的变化链：已有想法 → 说出解释 → 用图或语言表示关系 → 证据挑战 → 修正解释 → 论证或迁移。",
    "每一步必须说明：学生可能带着什么想法进入、本步要暴露或推进什么思维、本步为什么有训练价值。",
    "不能只写观察、预测、验证、修正；必须写出具体学生想法、证据机会和认知变化。",
    "先分析学生可能误解和认知冲突，再设计路线；实验辅助工具最后才匹配。",
    "推进条件是学生表现出目标思维行为，而不是完成一次实验操作。"
  ],
  thinkingSkills: ["观察与问题发现与聚焦", "论证解释", "模型建构", "演绎推理", "数量与空间关系运用", "批判性思维与模型修正", "高阶迁移与决策"],
  exampleTutorMoves: ["暴露原有想法", "追问理由", "外显解释", "制造可检验预测", "比较证据", "暴露矛盾", "修正解释", "组织论证", "迁移判断"],
  importantRule: "defaultRoadmap 只允许作为后端失败时的本地兜底，绝不能作为模型输入或路线模板。"
};

const SCIENTIFIC_THINKING_CONSTRUCTION_FRAMEWORK = {
  name: "学生想法变化驱动的科学思维建构过程",
  notTemplate: true,
  designOrder: [
    "先识别学生在这个实验中最可能产生的初始想法或误解。",
    "再判断这些想法可以被哪些现象、操作或证据挑战。",
    "再设计让学生外显解释、表达想法、比较证据、修正解释的训练机会。",
    "最后才选择合适的实验辅助工具。"
  ],
  requiredAnalysis: {
    corePhenomenon: "最值得解释的现象",
    likelyStudentIdeas: "学生可能形成的初始想法或误解",
    evidenceOpportunities: "哪些观察、测量、比较或反例可以挑战这些模型",
    cognitiveConflicts: "哪些地方可能让学生意识到原解释不足",
    thinkingTargets: "本实验最值得训练的科学思维能力"
  },
  routePrinciples: [
    "不要把路线写成观察→预测→验证→修正的普通实验流程。",
    "不要让每一步只是教师命令学生做什么，而要写学生思维如何变化。",
    "每一步都应围绕一个具体学生想法或一个具体证据机会。",
    "允许 4-7 步，但每步必须有清晰的认知推进价值。",
    "如果没有认知冲突或模型外显，路线通常是不合格的。"
  ]
};

const DIALOGUE_MOVES = [
  "phenomenon_elicitation",
  "observation_focus",
  "prediction_prompt",
  "evidence_prompt",
  "model_construction",
  "explanation_revision",
  "mechanism_linking",
  "transfer_prompt"
];

function displayMoveName(move = "") {
  const map = {
    phenomenon_elicitation: "引发现象",
    observation_focus: "追问解释",
    prediction_prompt: "引导预测",
    evidence_prompt: "操作验证",
    model_construction: "要求建模",
    explanation_revision: "制造冲突",
    mechanism_linking: "联系机制",
    transfer_prompt: "推动迁移"
  };
  return map[move] || move || "引发现象";
}

const PEDAGOGICAL_MOVES = [
  "引发现象",
  "追问解释",
  "要求建模",
  "引导预测",
  "操作验证",
  "制造冲突",
  "推动迁移"
];

const SCIENTIFIC_THINKING_SKILL_TAXONOMY = {
  "基础性思维技能": [
    "精确描述与观察技能技能",
    "数量与空间关系运用",
    "问题发现与聚焦与聚焦"
  ],
  "核心专属思维技能": [
    "模型建构",
    "论证解释",
    "演绎推理",
    "归纳推理",
    "变量识别与控制",
    "下操作性定义"
  ],
  "高阶发展性思维技能": [
    "批判性思维与模型修正",
    "创造性思维",
    "高阶迁移与决策"
  ]
};

const PEDAGOGICAL_MOVE_SKILL_MAP = {
  "引发现象": ["精确描述与观察技能技能", "问题发现与聚焦与聚焦"],
  "追问解释": ["归纳推理"],
  "要求建模": ["模型建构"],
  "引导预测": ["演绎推理"],
  "操作验证": ["变量识别与控制", "数量与空间关系运用"],
  "制造冲突": ["批判性思维与模型修正"],
  "推动迁移": ["创造性思维", "高阶迁移与决策"]
};

function canonicalPedagogicalMove(move = "") {
  const raw = displayMoveName(String(move || "")).trim();
  if (PEDAGOGICAL_MOVES.includes(raw)) return raw;

  if (/现象|观察|看见|描述/.test(raw)) return "引发现象";
  if (/解释|理由|为什么|追问|想法/.test(raw)) return "追问解释";
  if (/建模|模型|图示|结构|位置关系|表达/.test(raw)) return "要求建模";
  if (/预测|假设|如果|那么|推测/.test(raw)) return "引导预测";
  if (/操作|验证|测量|证据|比较|数据/.test(raw)) return "操作验证";
  if (/冲突|矛盾|挑战|反证|不一致|修正/.test(raw)) return "制造冲突";
  if (/迁移|应用|新情境|推广|决策|创造/.test(raw)) return "推动迁移";

  return "追问解释";
}

function skillsForMove(move = "", fallbackSkills = []) {
  const canonical = canonicalPedagogicalMove(move);
  const mapped = PEDAGOGICAL_MOVE_SKILL_MAP[canonical] || [];

  const allowed = new Set(Object.values(SCIENTIFIC_THINKING_SKILL_TAXONOMY).flat());
  const cleaned = (fallbackSkills || []).map(String).filter((s) => allowed.has(s));
  const merged = [...new Set([...cleaned, ...mapped])];
  return merged.length ? merged.slice(0, 4) : ["问题发现与聚焦与聚焦"];
}

function skillLevelForSkill(skill = "") {
  for (const [level, skills] of Object.entries(SCIENTIFIC_THINKING_SKILL_TAXONOMY)) {
    if (skills.includes(skill)) return level;
  }
  return "";
}



const ALLOWED_SCENE_UPDATES = [
  "predictionMode",
  "promptOverlay",
  "showSymmetryLine",
  "showDistance",
  "measurementMode",
  "showRuler",
  "showProbeObject",
  "showRay"
];

function shouldShowConflictSource(step = {}) {
  const action = String(step.pedagogicalMove || step.mechanismReference || step.dialogueMove || "");
  const skills = Array.isArray(step.targetThinkingSkills)
    ? step.targetThinkingSkills.join("、")
    : String(step.targetThinkingSkills || "");
  return /操作验证|证据|比较|冲突|修正|验证|矛盾|校验/.test(action + " " + skills);
}

function supportNames(keys = []) {
  const nameMap = {
    predictionMode: "预测提示",
    promptOverlay: "屏幕提示语",
    showSymmetryLine: "对称辅助线",
    showDistance: "距离测量",
    measurementMode: "A/B 双端点手动测距",
    showRuler: "A/B 距离尺",
    showProbeObject: "验证物体",
    showRay: "光路提示"
  };

  if (!Array.isArray(keys) || keys.length === 0) return "无";
  return keys.map((key) => nameMap[key] || key).join("、");
}

function normalizeShortStringList(value = [], maxItems = 5, maxChars = 44) {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\n；;、,，]/)
      : [];
  return raw
    .map((item) => cleanModelChinese(compactText(item, maxChars)))
    .filter(Boolean)
    .slice(0, maxItems);
}


function defaultRoadmap() {
  const steps = [
    {
      id: "step_1",
      title: "现象观察与问题发现与聚焦",
      pedagogicalMove: "引发现象",
      experimentTask: "学生自由观察和拖动物体，描述镜中像的位置、可见性和不可触碰性。",
      tutorAction: "引导学生先描述看到的现象，再追问这个现象中哪里值得解释。",
      studentCognitiveState: "学生正在注意镜中像的关键现象，并尝试把普通观察转化为可探究问题。",
      expectedStudentThinkingBehavior: "学生能够说出观察到的关键现象，并把普通观察转化为一个可探究的问题。",
      conflictSource: "无。此步重点是引出现象和问题，而不是制造冲突。",
      advanceCondition: "学生能够描述镜中像的关键现象，并提出一个关于像的位置、真实性或形成原因的问题。",
      targetThinkingSkills: ["观察与问题发现与聚焦", "论证解释"],
      allowedSceneUpdates: [],
      dialogueMove: "phenomenon_elicitation"
    },
    {
      id: "step_2",
      title: "初始解释外显",
      pedagogicalMove: "追问解释",
      experimentTask: "学生说明自己认为镜中像为什么会出现在那个位置。",
      tutorAction: "追问学生的理由，让学生把自己的想法说出来，不直接判断对错。",
      studentCognitiveState: "学生正在形成初步解释，并尝试用已有经验说明现象。",
      expectedStudentThinkingBehavior: "学生提出至少一个关于镜中像位置或形成原因的解释、疑问或猜想。",
      conflictSource: "学生的初始解释可能与后续证据不一致，为后续验证埋下冲突。",
      advanceCondition: "学生提出至少一个解释或疑问，即使这个解释还不完整。",
      targetThinkingSkills: ["论证解释"],
      allowedSceneUpdates: [],
      dialogueMove: "observation_focus"
    },
    {
      id: "step_3",
      title: "解释模型建构",
      pedagogicalMove: "要求建模",
      experimentTask: "学生用语言或图示表达物体、镜面和像之间的位置关系。",
      tutorAction: "要求学生把自己的想法说清楚，或画出物体、镜面和像的位置关系。",
      studentCognitiveState: "学生正在把自己的想法整理成可以讨论的位置关系解释。",
      expectedStudentThinkingBehavior: "学生用语言或图示表达自己的解释，并指出物体、镜面和像的位置关系。",
      conflictSource: "学生模型中的位置关系可能与后续测量或对称证据发生冲突。",
      advanceCondition: "学生能够表达自己的解释，并说明图中物体、镜面和像分别在哪里。",
      targetThinkingSkills: ["模型建构", "论证解释"],
      allowedSceneUpdates: [],
      dialogueMove: "model_construction"
    },
    {
      id: "step_4",
      title: "基于解释进行预测",
      pedagogicalMove: "引导预测",
      experimentTask: "学生根据当前模型预测移动真实物体时镜中像会怎样变化。",
      tutorAction: "引导学生先预测，再进行操作观察，并要求说明预测理由。",
      studentCognitiveState: "学生正在根据自己的解释预测接下来会看到什么。",
      expectedStudentThinkingBehavior: "学生根据自己的解释提出预测，并说明为什么会这样变化。",
      conflictSource: "学生预测可能与真实拖动后的像的位置变化不一致。",
      advanceCondition: "学生能够给出预测，并说明预测背后的理由。",
      targetThinkingSkills: ["演绎推理"],
      allowedSceneUpdates: ["predictionMode", "promptOverlay"],
      dialogueMove: "prediction_prompt"
    },
    {
      id: "step_5",
      title: "证据收集与比较",
      pedagogicalMove: "操作验证",
      experimentTask: "学生拖动物体并观察镜中像的变化，比较预测与实际结果是否一致。",
      tutorAction: "引导学生通过操作检验预测，并描述实验结果。",
      studentCognitiveState: "学生正在比较自己的预测与真实实验结果。",
      expectedStudentThinkingBehavior: "学生说出操作结果，并比较预测与结果是否一致。",
      conflictSource: "真实观察结果可能支持或挑战学生原先的预测。",
      advanceCondition: "学生能够说出实验结果，并尝试判断结果是否支持原预测。",
      targetThinkingSkills: ["数量与空间关系运用", "操作验证"],
      allowedSceneUpdates: ["promptOverlay"],
      dialogueMove: "evidence_prompt"
    },
    {
      id: "step_6",
      title: "认知冲突与批判性思维与模型修正",
      pedagogicalMove: "制造冲突",
      experimentTask: "学生利用距离测量、对称辅助线或验证物体检查原来的解释是否说得通。",
      tutorAction: "通过证据比较制造认知冲突，推动学生修正解释：‘像在镜面上/像是真实物体’等初始想法。",
      studentCognitiveState: "学生开始意识到原有解释可能存在不足，正在寻找更合理的解释。",
      expectedStudentThinkingBehavior: "学生指出原解释不足，并尝试用距离、对称或验证物体等证据修正解释。",
      conflictSource: "距离测量、对称辅助线或验证物体结果挑战‘像在镜面上/像是真实物体’等原有解释。",
      advanceCondition: "学生能用新证据修正原有解释，并形成更合理的位置关系解释。",
      targetThinkingSkills: ["批判性思维与模型修正", "数量与空间关系运用"],
      allowedSceneUpdates: ["showSymmetryLine", "showDistance", "showProbeObject"],
      dialogueMove: "explanation_revision"
    },
    {
      id: "step_7",
      title: "完整解释与迁移应用",
      pedagogicalMove: "推动迁移",
      experimentTask: "学生用证据组织完整解释，并尝试把规律迁移到新位置、新物体或类似镜面情境。",
      tutorAction: "引导学生用证据说清楚完整解释，并提出一个新的情境让学生迁移判断。",
      studentCognitiveState: "学生正在把已有证据和模型组织成完整解释，并尝试迁移到新情境。",
      expectedStudentThinkingBehavior: "学生用证据组织完整解释，并尝试把规律迁移到新位置、新物体或类似镜面情境。",
      conflictSource: "新情境可能检验学生解释是否只是记住结论，还是能够真正迁移应用。",
      advanceCondition: "学生能用证据支持自己的解释，并尝试提出新的应用或判断。",
      targetThinkingSkills: ["论证解释", "高阶迁移与决策"],
      allowedSceneUpdates: ["showRay"],
      dialogueMove: "transfer_prompt"
    }
  ];
  return steps.map((s, i) => normalizeStepRoadmapItem(s, i));
}

function moveToDialogueMove(move = "") {
  if (/观察|现象|引发/.test(move)) return "phenomenon_elicitation";
  if (/预测/.test(move)) return "prediction_prompt";
  if (/证据|验证|操作/.test(move)) return "evidence_prompt";
  if (/建模|模型/.test(move)) return "model_construction";
  if (/冲突|修正/.test(move)) return "explanation_revision";
  if (/迁移|创造/.test(move)) return "transfer_prompt";
  if (/解释/.test(move)) return "mechanism_linking";
  return "observation_focus";
}

function normalizeStepRoadmapItem(stage, index) {
  const title = String(stage.title || stage.stageName || stage.stepName || `步骤 ${index + 1}`);

  const rawMove = String(
    stage.pedagogicalMove ||
    stage.tutorMove ||
    stage.mechanismReference ||
    stage.dialogueMoveLabel ||
    stage.dialogueMove ||
    title ||
    "引出思考"
  );
  const pedagogicalMove = canonicalPedagogicalMove(rawMove);

  const experimentTask = String(stage.experimentTask || stage.inquiryTask || stage.task || "");
  const tutorAction = String(stage.tutorAction || stage.aiTutorAction || stage.starterPrompt || "");
  const studentAction = String(stage.studentAction || stage.studentOperation || stage.operation || experimentTask || "");
  const aiTutorOperations = normalizeShortStringList(
    stage.aiTutorOperations || stage.tutorOperations || stage.tutorActionSteps || stage.aiOperationRoute || [],
    5,
    58
  );
  const targetConcepts = normalizeShortStringList(
    stage.targetConcepts || stage.raw?.targetConcepts || stage.concepts || stage.conceptNames || stage.trainConcepts || [],
    4,
    32
  );
  const operationRouteSummary = cleanModelChinese(compactText(stage.operationRouteSummary || stage.routeLogic || stage.operationLogic || "", 90));
  const studentCognitiveState = String(stage.studentCognitiveState || stage.thinkingGoal || "");
  const expectedStudentThinkingBehavior = String(
    stage.expectedStudentThinkingBehavior ||
    stage.expectedThinkingBehavior ||
    stage.studentThinkingBehavior ||
    stage.studentAction ||
    studentCognitiveState ||
    ""
  );

  const advanceCondition = String(stage.advanceCondition || (Array.isArray(stage.completionEvidence) ? stage.completionEvidence.join("；") : "") || "");

  let targetThinkingSkills = Array.isArray(stage.targetThinkingSkills)
    ? stage.targetThinkingSkills.map(String).filter(Boolean)
    : Array.isArray(stage.thinkingSkills)
      ? stage.thinkingSkills.map(String).filter(Boolean)
      : Array.isArray(stage.skills)
        ? stage.skills.map(String).filter(Boolean)
        : typeof stage.targetThinkingSkills === "string"
          ? stage.targetThinkingSkills.split(/[、,，]/).map(s => s.trim()).filter(Boolean)
          : [];

  targetThinkingSkills = skillsForMove(pedagogicalMove, targetThinkingSkills);

  const rawConflictSource = String(stage.conflictSource || stage.cognitiveConflictSource || stage.conflictTrigger || "");
  const conflictSource = shouldShowConflictSource({ pedagogicalMove, targetThinkingSkills }) ? rawConflictSource : "";

  const allowedSceneUpdates = Array.isArray(stage.allowedSceneUpdates)
    ? stage.allowedSceneUpdates.filter((x) => ALLOWED_SCENE_UPDATES.includes(x))
    : [];
  const requiredMaterials = Array.isArray(stage.requiredMaterials)
    ? stage.requiredMaterials.map(String).filter(Boolean)
    : Array.isArray(stage.materialIds)
      ? stage.materialIds.map(String).filter(Boolean)
      : [];
  const sourceTaskIds = Array.isArray(stage.sourceTaskIds)
    ? stage.sourceTaskIds.map(String).filter(Boolean)
    : Array.isArray(stage.raw?.sourceTaskIds)
      ? stage.raw.sourceTaskIds.map(String).filter(Boolean)
      : Array.isArray(stage.taskIds)
        ? stage.taskIds.map(String).filter(Boolean)
        : [];

  const sourceTaskTitles = normalizeShortStringList(
    stage.sourceTaskTitles || stage.raw?.sourceTaskTitles || stage.sourceTasks || [],
    8,
    80
  );
  const conceptIds = Array.isArray(stage.conceptIds)
    ? stage.conceptIds.map(String).filter(Boolean)
    : Array.isArray(stage.raw?.conceptIds)
      ? stage.raw.conceptIds.map(String).filter(Boolean)
      : [];

  const dialogueMove = DIALOGUE_MOVES.includes(stage.dialogueMove)
    ? stage.dialogueMove
    : moveToDialogueMove(pedagogicalMove);

  return {
    id: String(stage.id || `step_${index + 1}`),
    title,
    pedagogicalMove,
    experimentTask,
    tutorAction,
    studentAction,
    aiTutorOperations,
    targetConcepts,
    operationRouteSummary,
    studentCognitiveState,
    expectedStudentThinkingBehavior,
    conflictSource,
    advanceCondition,
    targetThinkingSkills,
    allowedSceneUpdates,
    requiredMaterials,
    sourceTaskIds,
    sourceTaskTitles,
    conceptIds,
    dialogueMove,

    // compatibility fields for existing pages and tutor code
    stageName: title,
    inquiryTask: experimentTask,
    thinkingGoal: studentCognitiveState || expectedStudentThinkingBehavior,
    expectedThinkingBehavior: expectedStudentThinkingBehavior,
    starterPrompt: tutorAction,
    completionEvidence: advanceCondition ? [advanceCondition] : [],
    mechanismReference: pedagogicalMove,
    raw: stage.raw && typeof stage.raw === "object"
      ? { ...stage.raw, sourceTaskIds, sourceTaskTitles, conceptIds, targetConcepts }
      : { sourceTaskIds, sourceTaskTitles, conceptIds, targetConcepts }
  };
}

function normaliseRoadmap(roadmap) {
  if (!Array.isArray(roadmap) || roadmap.length === 0) return defaultRoadmap();
  return roadmap.map((stage, index) => normalizeStepRoadmapItem(stage, index));
}

function firstNonEmptyArray(...candidates) {
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      const values = candidate.map((item) => String(item || "").trim()).filter((item) => item && !/未指定|待明确|相关科学概念/.test(item));
      if (values.length) return values;
    }
    if (typeof candidate === "string") {
      const values = candidate.split(/[、,，;；\n]/).map((item) => item.trim()).filter(Boolean);
      if (values.length) return values;
    }
  }
  return [];
}

function routeIdentityKey(step = {}, index = 0) {
  return String(
    step.id ||
    step.stageId ||
    step.taskId ||
    step.raw?.id ||
    step.raw?.stageId ||
    step.title ||
    step.stageName ||
    `__index_${index}`
  );
}

function mergeEditedRoadmapWithPreviousBindings(editedRoadmap = [], previousRoadmap = []) {
  const edited = Array.isArray(editedRoadmap) ? editedRoadmap : [];
  const previous = Array.isArray(previousRoadmap) ? previousRoadmap : [];
  const previousByKey = new Map(previous.map((step, index) => [routeIdentityKey(step, index), step]));

  return edited.map((editedStep, index) => {
    const previousStep = previousByKey.get(routeIdentityKey(editedStep, index)) || previous[index] || {};
    const editedRaw = editedStep?.raw && typeof editedStep.raw === "object" ? editedStep.raw : {};
    const previousRaw = previousStep?.raw && typeof previousStep.raw === "object" ? previousStep.raw : {};

    const sourceTaskIds = firstNonEmptyArray(
      editedStep?.sourceTaskIds,
      editedRaw.sourceTaskIds,
      editedStep?.taskIds,
      previousStep?.sourceTaskIds,
      previousRaw.sourceTaskIds,
      previousStep?.taskIds
    );
    const sourceTaskTitles = firstNonEmptyArray(
      editedStep?.sourceTaskTitles,
      editedRaw.sourceTaskTitles,
      editedStep?.sourceTasks,
      previousStep?.sourceTaskTitles,
      previousRaw.sourceTaskTitles,
      previousStep?.sourceTasks
    );
    const conceptIds = firstNonEmptyArray(
      editedStep?.conceptIds,
      editedRaw.conceptIds,
      editedStep?.dependsOnConceptIds,
      previousStep?.conceptIds,
      previousRaw.conceptIds,
      previousStep?.dependsOnConceptIds
    );
    const targetConcepts = firstNonEmptyArray(
      editedStep?.targetConcepts,
      editedRaw.targetConcepts,
      editedStep?.concepts,
      editedStep?.conceptNames,
      previousStep?.targetConcepts,
      previousRaw.targetConcepts,
      previousStep?.concepts,
      previousStep?.conceptNames
    ).filter((item) => !/未指定|待明确|相关科学概念/.test(item));

    return normalizeStepRoadmapItem({
      ...previousStep,
      ...editedStep,
      sourceTaskIds,
      sourceTaskTitles,
      conceptIds,
      targetConcepts,
      raw: {
        ...previousRaw,
        ...editedRaw,
        sourceTaskIds,
        sourceTaskTitles,
        conceptIds,
        targetConcepts
      }
    }, index);
  });
}

function conceptNameMapFromStrategy(conceptStrategy = {}) {
  return new Map(
    (Array.isArray(conceptStrategy.coreConcepts) ? conceptStrategy.coreConcepts : [])
      .map((concept, index) => [String(concept.id || `concept_${index + 1}`), concept.name || concept.definition || ""])
  );
}

function taskByIdFromStrategy(conceptStrategy = {}) {
  return new Map(
    (Array.isArray(conceptStrategy.externalizationTasks) ? conceptStrategy.externalizationTasks : [])
      .map((task, index) => [String(task.id || `task_${index + 1}`), { ...task, id: String(task.id || `task_${index + 1}`) }])
  );
}

function taskConceptNames(task = {}, conceptStrategy = {}, step = {}) {
  const conceptMap = conceptNameMapFromStrategy(conceptStrategy);
  const allConcepts = Array.isArray(conceptStrategy.coreConcepts) ? conceptStrategy.coreConcepts : [];
  const ids = [
    ...(Array.isArray(task.conceptIds) ? task.conceptIds : []),
    ...(Array.isArray(step.conceptIds) ? step.conceptIds : [])
  ].map(String);
  const names = ids.map((id) => conceptMap.get(id)).filter(Boolean);
  const explicit = normalizeShortStringList(step.targetConcepts || task.targetConcepts || task.conceptFocus || [], 4, 32)
    .filter((item) => !/未指定|待明确|相关科学概念/.test(item));
  const taskText = [
    task.taskTitle,
    task.intention,
    task.purpose,
    task.expectedOutput,
    ...(Array.isArray(task.steps) ? task.steps : [])
  ].join(" ");
  const matched = allConcepts
    .map((concept) => concept.name || concept.definition || "")
    .filter((name) => name && taskText.includes(name));
  const fallback = normalizeShortStringList(task.intention || task.purpose || task.taskTitle || "", 3, 32)
    .filter((item) => /反射|虚像|对称|等距|像距|物距|大小|运动|同步|位置/.test(item));
  const firstConcept = allConcepts[0]?.name ? [allConcepts[0].name] : [];
  return [...new Set([...names, ...explicit, ...matched, ...fallback, ...firstConcept])].slice(0, 4);
}

function inferThinkingSkillsFromConcepts(concepts = [], taskText = "", move = "") {
  const text = `${concepts.join(" ")} ${taskText} ${move}`;
  const skills = [];
  if (/观察|位置|可见|看见|移动|变化|同步/.test(text)) skills.push("精确描述与观察技能技能");
  if (/物距|像距|等距|对称|大小|空间|距离|测量|位置关系/.test(text)) skills.push("数量与空间关系运用");
  if (/虚像|不能承接|不能触碰|真实|证据|验证/.test(text)) skills.push("批判性思维与模型修正", "论证解释");
  if (/反射|光路|进入眼睛|解释|机制|为什么/.test(text)) skills.push("论证解释", "模型建构");
  if (/预测|新位置|迁移|应用|如果/.test(text)) skills.push("演绎推理", "高阶迁移与决策");
  return [...new Set(skills)].slice(0, 4);
}

function materialIdsForTask(taskId = "", conceptStrategy = {}) {
  return (Array.isArray(conceptStrategy.materialRegistry) ? conceptStrategy.materialRegistry : [])
    .filter((material) => (material.appearsInTaskIds || []).map(String).includes(String(taskId)))
    .map((material) => String(material.id))
    .filter(Boolean);
}

function materialIdsForStageText(text = "", conceptStrategy = {}) {
  const registry = Array.isArray(conceptStrategy.materialRegistry) ? conceptStrategy.materialRegistry : [];
  const normalizedText = String(text || "");
  const ids = [];
  const pushMatching = (pattern) => {
    const found = registry.find((material) => pattern.test([
      material.id,
      material.name,
      material.role,
      material.affordance,
      ...(material.evidenceSupported || [])
    ].filter(Boolean).join(" ")));
    if (found?.id) ids.push(String(found.id));
  };

  if (/白纸|光屏|纸屏|屏幕|承接|接像|接住|虚像|不能触碰/.test(normalizedText)) {
    pushMatching(/白纸|光屏|纸屏|屏幕|承接|接像/);
  }
  if (/刻度尺|直尺|测量|物距|像距|距离|等距/.test(normalizedText)) {
    pushMatching(/刻度尺|直尺|测量|物距|像距|距离/);
  }
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|放大|缩小|等大/.test(normalizedText)) {
    pushMatching(/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大/);
  }
  if (/对称|对应|垂直|辅助线/.test(normalizedText)) {
    pushMatching(/对称|对应|垂直|辅助线/);
  }
  if (/光路|反射|进入眼睛|视线/.test(normalizedText)) {
    pushMatching(/光路|反射|进入眼睛|视线/);
  }
  return [...new Set(ids)];
}

function supplementStageRequiredMaterials(existing = [], taskText = "", conceptStrategy = {}) {
  return compactList(existing, materialIdsForStageText(taskText, conceptStrategy), 8, 28).map(String);
}

function sceneUpdatesForTaskText(text = "") {
  const updates = [];
  if (/预测|先判断|如果/.test(text)) updates.push("predictionMode", "promptOverlay");
  if (/测量|物距|像距|距离|等距/.test(text)) updates.push("measurementMode", "showRuler");
  if (/对称|对应点|垂直|位置关系/.test(text)) updates.push("showSymmetryLine");
  if (/白纸|光屏|承接|接像|探测|触碰/.test(text)) updates.push("showProbeObject");
  if (/反射|光路|进入眼睛|视线/.test(text)) updates.push("showRay");
  return [...new Set(updates)].filter((x) => ALLOWED_SCENE_UPDATES.includes(x));
}

function aiTutorOperationsForTask(task = {}, concepts = []) {
  const title = cleanModelChinese(compactText(task.taskTitle || "实验任务", 40));
  const firstStep = (task.steps || [])[0] || "完成对应实验操作";
  const conceptText = concepts.join("、") || "相关科学概念";
  return [
    `先让学生预测：${title}会看到什么现象。`,
    `提示学生操作：${firstStep}`,
    "追问学生记录看到的现象和与预测不一致的地方。",
    `引导学生把证据与${conceptText}联系起来。`,
    "要求学生用一句话说明当前证据支持了什么判断。"
  ].map((item) => cleanModelChinese(compactText(item, 58))).slice(0, 5);
}

function buildTaskDrivenRoadmapFromConceptStrategy(conceptStrategy = {}) {
  const tasks = Array.isArray(conceptStrategy.externalizationTasks) ? conceptStrategy.externalizationTasks.slice(0, 5) : [];
  if (!tasks.length) return defaultRoadmap();
  return normaliseRoadmap(tasks.map((task, index) => {
    const id = String(task.id || `task_${index + 1}`);
    const concepts = taskConceptNames(task, conceptStrategy);
    const steps = Array.isArray(task.steps) ? task.steps : [];
    const taskText = [task.taskTitle, task.intention, task.purpose, ...steps].join(" ");
    const skills = inferThinkingSkillsFromConcepts(concepts, taskText, index === tasks.length - 1 ? "迁移" : "操作验证");
    const move = index === 0
      ? "引导预测"
      : /白纸|光屏|承接|不能/.test(taskText)
        ? "制造冲突"
        : index === tasks.length - 1
          ? "推动迁移"
          : /测量|比较|距离|等距|对称/.test(taskText)
            ? "操作验证"
            : "追问解释";
    return {
      id: `step_${index + 1}`,
      title: task.taskTitle || `任务${index + 1}`,
      pedagogicalMove: move,
      sourceTaskIds: [id],
      targetConcepts: concepts,
      experimentTask: task.taskTitle || steps[0] || "",
      studentAction: steps.join("；") || task.taskTitle || "",
      tutorAction: aiTutorOperationsForTask(task, concepts)[0],
      aiTutorOperations: aiTutorOperationsForTask(task, concepts),
      expectedStudentThinkingBehavior: task.expectedOutput || task.intention || "学生能根据操作证据修正或说明自己的判断。",
      advanceCondition: task.expectedOutput || task.expectedConclusion || "学生能说出本任务得到的关键证据，并说明它支持的科学概念。",
      targetThinkingSkills: skills,
      allowedSceneUpdates: sceneUpdatesForTaskText(taskText),
      requiredMaterials: supplementStageRequiredMaterials(materialIdsForTask(id, conceptStrategy), taskText, conceptStrategy),
      operationRouteSummary: `由${task.taskTitle || `任务${index + 1}`}分化为预测、操作、追问、证据判断和阶段总结。`
    };
  }));
}

function enrichRoadmapWithConceptTasks(roadmap = [], conceptStrategy = {}) {
  const tasksById = taskByIdFromStrategy(conceptStrategy);
  return normaliseRoadmap(roadmap).map((step, index) => {
    const sourceTaskId = (step.sourceTaskIds || [])[0] || `task_${index + 1}`;
    const task = tasksById.get(String(sourceTaskId)) || Array.from(tasksById.values())[index] || {};
    const cleanStepConcepts = (step.targetConcepts || []).filter((item) => !/未指定|待明确|相关科学概念/.test(String(item || "")));
    const concepts = cleanStepConcepts.length ? cleanStepConcepts : taskConceptNames(task, conceptStrategy, step);
    const taskText = [
      step.title,
      step.experimentTask,
      step.studentAction,
      task.taskTitle,
      task.intention,
      ...(task.steps || [])
    ].join(" ");
    const inferredSkills = inferThinkingSkillsFromConcepts(concepts, taskText, step.pedagogicalMove);
    const aiOps = step.aiTutorOperations?.length ? step.aiTutorOperations : aiTutorOperationsForTask(task, concepts);
    return normalizeStepRoadmapItem({
      ...step,
      sourceTaskIds: step.sourceTaskIds?.length ? step.sourceTaskIds : (task.id ? [task.id] : []),
      targetConcepts: concepts,
      studentAction: step.studentAction || (task.steps || []).join("；") || step.experimentTask,
      aiTutorOperations: aiOps,
      tutorAction: step.tutorAction || aiOps[0] || "",
      targetThinkingSkills: inferredSkills.length ? inferredSkills : step.targetThinkingSkills,
      allowedSceneUpdates: step.allowedSceneUpdates?.length ? step.allowedSceneUpdates : sceneUpdatesForTaskText(taskText),
      requiredMaterials: supplementStageRequiredMaterials(
        step.requiredMaterials?.length ? step.requiredMaterials : materialIdsForTask(task.id, conceptStrategy),
        taskText,
        conceptStrategy
      ),
      operationRouteSummary: step.operationRouteSummary || `由${task.taskTitle || step.title}分化为可执行的 AI 导师引导行为。`
    }, index);
  });
}

function roadmapToTeacherText(roadmap) {
  return normaliseRoadmap(roadmap).map((step) => {
    const operations = step.aiTutorOperations?.length
      ? step.aiTutorOperations.map((item, index) => `  ${index + 1}. ${item}`).join("\n")
      : `  1. ${step.tutorAction}`;
    const lines = [
      `动作：${step.pedagogicalMove}`,
      `来源任务：${step.sourceTaskIds.join("、") || "未指定"}`,
      `训练概念：${step.targetConcepts.join("、") || "未指定"}`,
      `当前实验任务：${step.experimentTask}`,
      `学生具体操作：${step.studentAction || step.experimentTask}`,
      `AI导师行为：${step.tutorAction}`,
      `AI导师操作序列：\n${operations}`,
      `期望学生思维行为：${step.expectedStudentThinkingBehavior || step.studentCognitiveState}`
    ];

    if (step.conflictSource) {
      lines.push(`冲突来源：${step.conflictSource}`);
    }

    lines.push(
      `推进条件：${step.advanceCondition}`,
      `训练技能：${step.targetThinkingSkills.join("、") || "未指定"}`,
      `可用实验辅助：${supportNames(step.allowedSceneUpdates)}`
    );

    return lines.join("\n");
  }).join("\n\n");
}

function buildDiagram(roadmap) {
  return normaliseRoadmap(roadmap).map((step, index) => ({
    index,
    title: step.title,
    stageName: step.title,
    pedagogicalMove: step.pedagogicalMove,
    sourceTaskIds: step.sourceTaskIds,
    targetConcepts: step.targetConcepts,
    experimentTask: step.experimentTask,
    studentAction: step.studentAction,
    tutorAction: step.tutorAction,
    aiTutorOperations: step.aiTutorOperations,
    expectedStudentThinkingBehavior: step.expectedStudentThinkingBehavior || step.studentCognitiveState,
    conflictSource: step.conflictSource || "",
    advanceCondition: step.advanceCondition,
    skillText: step.targetThinkingSkills.join("、"),
    supportText: supportNames(step.allowedSceneUpdates),
    operationRouteSummary: step.operationRouteSummary
  }));
}

function safeJsonParse(text, fallback) {
  try {
    const cleaned = String(text)
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    return JSON.parse(cleaned);
  } catch {
    return fallback;
  }
}

function roadmapSignature(roadmap = []) {
  return normaliseRoadmap(roadmap)
    .map((s) => [s.title, s.pedagogicalMove, s.experimentTask, s.tutorAction, s.expectedStudentThinkingBehavior, s.advanceCondition].join("|"))
    .join("||");
}

function isWeakOrTemplateRoadmap(roadmap, fallbackRoadmap) {
  const route = normaliseRoadmap(roadmap);
  const fallback = normaliseRoadmap(fallbackRoadmap);
  if (!route.length) return true;

  const allText = route.map((s) => [
    s.title,
    s.pedagogicalMove,
    s.experimentTask,
    s.tutorAction,
    s.expectedStudentThinkingBehavior,
    s.advanceCondition,
    (s.targetThinkingSkills || []).join("、"),
    s.conflictSource || ""
  ].join(" ")).join(" ");

  const sameAsFallback =
    route.length === fallback.length &&
    roadmapSignature(route) === roadmapSignature(fallback);

  const actions = route.map((s) => s.pedagogicalMove);
  const genericActions = ["观察", "提出解释", "表达想法", "提出预测", "收集证据", "修正解释", "迁移"];
  const genericCount = genericActions.filter((x) => actions.some((a) => a.includes(x))).length;
  const tooLinearInquiry = route.length >= 5 && genericCount >= 5;

  const lacksStudentModel =
    !/学生可能认为|学生原有想法|初始想法|误解|像在镜面|镜子里真的有|看得见就是真实|原解释/.test(allText);

  const lacksConflict =
    !/冲突|矛盾|不一致|挑战|不能解释|原解释不足|证据.*不支持|预测.*不同/.test(allText);

  const lacksEvidenceComparison =
    !/比较|证据|测量|物距|像距|对称|验证物体|结果/.test(allText);

  const tooProcedureLike =
    route.every((s) => /学生|观察|移动|预测|验证|根据|用图|收集|修正/.test(s.experimentTask || "")) &&
    !/原有想法|模型不足|证据挑战|认知冲突|误解/.test(allText);

  return sameAsFallback || tooLinearInquiry || lacksStudentModel || lacksConflict || lacksEvidenceComparison || tooProcedureLike;
}

function getRecentTutorQuestions(dialogueHistory = []) {
  return dialogueHistory
    .filter((item) => item.role === "tutor" || item.role === "assistant" || item.role === "AI导师")
    .map((item) => item.content || "")
    .slice(-6);
}

function inferSupportiveSceneUpdate({ currentStage, labState = {}, studentMessage = "" }) {
  const text = studentMessage || "";
  const allowed = collectAllowedSceneUpdatesForStage(currentStage || {});
  const update = {};

  if (allowed.includes("predictionMode") && !labState.predictionMode) {
    update.predictionMode = true;
    update.promptOverlay = "先预测：如果继续移动真实物体，镜中像会怎样变化？";
  }

  if (allowed.includes("showSymmetryLine") && /同步|一起|跟着|对称|位置|变化/.test(text) && !labState.showSymmetryLine) {
    update.showSymmetryLine = true;
  }

  if (allowed.includes("showDistance") && /距离|测量|物距|像距|相等|一样|证明|验证/.test(text) && !labState.showDistance) {
    update.showDistance = true;
  }

  if (allowed.includes("showProbeObject") && /另一个|第二个|重合|放在|验证物体/.test(text) && !labState.showProbeObject) {
    update.showProbeObject = true;
  }

  if (allowed.includes("showRay") && !labState.showRay && (textNeedsRaySupport(text) || stageNeedsRaySupport(currentStage, text))) {
    update.showRay = true;
  }

  return update;
}

function normaliseSceneUpdate(sceneUpdate, allowedSceneUpdates = []) {
  if (!sceneUpdate || typeof sceneUpdate !== "object") return {};
  const clean = {};
  const allowedKeys = new Set(allowedSceneUpdates);
  const booleanKeys = ["showDistance", "measurementMode", "showRuler", "showRay", "showSymmetryLine", "showProbeObject", "predictionMode"];

  for (const key of booleanKeys) {
    if (allowedKeys.has(key) && typeof sceneUpdate[key] === "boolean") {
      clean[key] = sceneUpdate[key];
    }
  }

  if (allowedKeys.has("promptOverlay") && typeof sceneUpdate.promptOverlay === "string") {
    clean.promptOverlay = sceneUpdate.promptOverlay.slice(0, 120);
  }

  return clean;
}


const SCENE_SUPPORT_META = {
  predictionMode: {
    label: "预测提示",
    kind: "thinking_prompt",
    stateKey: "predictionMode",
    defaultPrompt: "先预测：如果继续进行这一步，现象可能会怎样变化？"
  },
  promptOverlay: {
    label: "屏幕提示语",
    kind: "thinking_prompt",
    stateKey: "promptOverlay"
  },
  showSymmetryLine: {
    label: "对称辅助线",
    kind: "visual_support",
    stateKey: "showSymmetryLine"
  },
  showDistance: {
    label: "距离测量",
    kind: "visual_support",
    stateKey: "showDistance"
  },
  measurementMode: {
    label: "A/B 双端点手动测距",
    kind: "evidence_operation",
    stateKey: "measurementMode"
  },
  showRuler: {
    label: "A/B 双端点手动测距工具",
    kind: "material_support",
    stateKey: "showRuler"
  },
  showProbeObject: {
    label: "验证物体",
    kind: "material_support",
    stateKey: "showProbeObject"
  },
  showRay: {
    label: "光路提示",
    kind: "visual_support",
    stateKey: "showRay"
  }
};

function sceneSupportMeta(key = "") {
  return SCENE_SUPPORT_META[key] || { label: key, kind: "visual_support", stateKey: key };
}


function sceneSupportText(stage = {}, extraText = "") {
  return compactText(
    stage?.title,
    stage?.stageName,
    stage?.experimentTask,
    stage?.studentAction,
    stage?.tutorAction,
    stage?.thinkingGoal,
    stage?.advanceCondition,
    stage?.expectedStudentThinkingBehavior,
    stage?.targetConcepts,
    stage?.targetThinkingSkills,
    stage?.requiredMaterials,
    stage?.operationRouteSummary,
    ...(Array.isArray(stage?.completionEvidence) ? stage.completionEvidence : []),
    extraText
  );
}

function textNeedsRaySupport(text = "") {
  return /光路|光线|反射光|入射光|反射|进入眼睛|人眼|观察者|视线|反向延长线|虚像位置|像在镜后|为什么能看到|成像原因|成像机制/.test(String(text || ""));
}

function stageNeedsRaySupport(stage = {}, extraText = "") {
  const text = sceneSupportText(stage, extraText);
  return textNeedsRaySupport(text) || /mechanism|ray|reflection/i.test(String(stage?.dialogueMove || stage?.pedagogicalMove || ""));
}

function collectAllowedSceneUpdatesForStage(stage = {}) {
  const explicit = Array.isArray(stage?.allowedSceneUpdates)
    ? stage.allowedSceneUpdates.filter((key) => ALLOWED_SCENE_UPDATES.includes(key))
    : [];
  const inferred = sceneUpdatesForTaskText(compactText(
    stage?.title,
    stage?.stageName,
    stage?.experimentTask,
    stage?.studentAction,
    stage?.tutorAction,
    stage?.thinkingGoal,
    stage?.advanceCondition,
    stage?.expectedStudentThinkingBehavior,
    stage?.targetConcepts,
    stage?.requiredMaterials,
    stage?.operationRouteSummary
  ));
  return [...new Set([...explicit, ...inferred])];
}

function visualSupportPlanForStage({ stage = {}, labState = {}, tutorState = {} } = {}) {
  const allowedSceneUpdates = collectAllowedSceneUpdatesForStage(stage);
  const supports = allowedSceneUpdates.map((key) => {
    const meta = sceneSupportMeta(key);
    const shown = key === "promptOverlay"
      ? Boolean(labState.promptOverlay)
      : Boolean(labState[meta.stateKey || key]);
    return {
      key,
      label: meta.label,
      kind: meta.kind,
      isCurrentlyShown: shown,
      whyAvailable: "来自当前路线阶段的 allowedSceneUpdates 或阶段文本中的可视化需求。"
    };
  });
  const hidden = supports.filter((item) => !item.isCurrentlyShown);
  return {
    allowedSceneUpdates,
    currentSceneFlags: tutorState.controller?.sceneFlags || tutorState.lab?.sceneFlags || {},
    availableSupports: supports,
    hiddenSupports: hidden,
    instructionForModel: "如果你的回复需要学生借助某个尚未显示的辅助支持，必须在 sceneUpdate 中打开它；不要在界面未显示时假装学生已经看到了该支持。"
  };
}

function stageEntrySceneUpdate({ stage = {}, labState = {}, studentMessage = "" } = {}) {
  // Generic route-driven stage entry support: if a newly entered stage has exactly one
  // hidden visual support, show it so the tutor can refer to it without a separate
  // hard-coded experiment rule. Multi-support stages are left to the model's judgement.
  // 光路提示是机制解释类可视化：只要当前阶段显式允许 showRay，且阶段文本或学生输入已经进入
  // 光的反射 / 反向延长线 / 虚像成因解释，就应打开光路层；否则模型容易让学生“看光路”但前端没显示。
  const allowed = collectAllowedSceneUpdatesForStage(stage).filter((key) => key !== "promptOverlay");
  const hidden = allowed.filter((key) => !labState[sceneSupportMeta(key).stateKey || key]);
  const update = {};
  if (allowed.includes("showRay") && !labState.showRay && stageNeedsRaySupport(stage, studentMessage)) {
    update.showRay = true;
  }
  if (hidden.length === 1) {
    const key = hidden[0];
    if (["showDistance", "measurementMode", "showRuler", "showRay", "showSymmetryLine", "showProbeObject", "predictionMode"].includes(key)) {
      update[key] = true;
    }
    if (key === "predictionMode" && collectAllowedSceneUpdatesForStage(stage).includes("promptOverlay")) {
      update.promptOverlay = sceneSupportMeta("predictionMode").defaultPrompt;
    }
  }
  return update;
}

function sceneUpdateFromReplyReferences(reply = "", stage = {}, labState = {}) {
  // This is not a teaching rule. It only synchronizes the UI when the model explicitly
  // mentions an available visual support that is still hidden. It uses semantic aliases,
  // not only exact labels, so “反射光/反向延长线/进入眼睛” can open showRay even if the
  // model did not literally say “光路提示”.
  const allowed = collectAllowedSceneUpdatesForStage(stage);
  const text = String(reply || "");
  const update = {};
  for (const key of allowed) {
    if (key === "promptOverlay") continue;
    const meta = sceneSupportMeta(key);
    const label = meta.label || key;
    const alreadyShown = Boolean(labState[meta.stateKey || key]);
    if (!alreadyShown && label && text.includes(label)) {
      update[key] = true;
    }
  }
  if (allowed.includes("showRay") && !labState.showRay && textNeedsRaySupport(text)) {
    update.showRay = true;
  }
  return update;
}


function stageConclusionKeywords(index) {
  const groups = [
    ["问题", "为什么", "哪里", "看得见", "碰不到", "不能触碰", "镜中像", "位置", "奇怪"],
    ["预测", "证据", "观察", "移动", "跟着", "同步", "变化", "向前", "向后", "模型", "关系"],
    ["修正", "原来", "不是", "距离", "物距", "像距", "相等", "一样", "对称", "镜面对称", "大小相等", "规律", "证明"],
    ["解释", "因为", "所以", "光", "反射", "眼睛", "反向延长线", "虚像", "镜后", "迁移", "换一个"]
  ];
  return groups[Math.max(0, Math.min(index, groups.length - 1))];
}

function studentOnlyDialogueText(dialogueHistory = [], studentMessage = "") {
  const studentHistory = (dialogueHistory || [])
    .filter((item) => {
      const role = String(item.role || "").toLowerCase();
      return !/(tutor|assistant|ai导师|导师|system)/i.test(role);
    })
    .map((item) => item.content || "");
  return [...studentHistory, studentMessage].join(" ");
}

function isExperimentStartIntent(text = "") {
  return /愿意|可以|好的?|好呀|开始|开始实验|试试|试一下|验证|检验|做实验|继续|下一步|下一阶段|下面|接下来|然后呢|怎么做|怎么办|做什么|来吧|行|没问题/.test(String(text || ""));
}

function hasPositionJudgement(text = "") {
  return /镜后|镜子后|后面|镜面上|镜子里|表面|镜中|像的位置|位置|对称|等距|相等|像距|物距/.test(String(text || ""));
}

function hasReasonOrEvidence(text = "") {
  return /因为|所以|理由|原因|证据|观察|看到|看见|发现|位置|后面|镜后|对称|等距|相等|像距|物距|测量|比较|白纸|移动|变化|验证|检验|实验|支持|说明/.test(String(text || ""));
}

function stageCanAcceptStartIntent(stage = {}) {
  const stageText = [
    stage.title,
    stage.stageName,
    stage.pedagogicalMove,
    stage.experimentTask,
    stage.tutorAction,
    stage.expectedStudentThinkingBehavior,
    stage.advanceCondition,
    stage.conflictSource
  ].map((x) => String(x || "")).join(" ");

  return /预测|验证|检验|实验|操作|证据|观察|测量|比较|移动|白纸|距离/.test(stageText);
}

function stageIsReasonElicitation(stage = {}) {
  const stageText = [
    stage.title,
    stage.stageName,
    stage.pedagogicalMove,
    stage.experimentTask,
    stage.tutorAction,
    stage.expectedStudentThinkingBehavior,
    stage.advanceCondition,
    stage.conflictSource
  ].map((x) => String(x || "")).join(" ");

  return /理由|解释|判断|看法|想法|初始|外显|直觉|位置/.test(stageText);
}

function inferStageCompletion({ currentStageIndex, currentStage = {}, studentMessage = "", dialogueHistory = [] }) {
  // 只用学生话语做本地判断，避免把 AI 导师自己的“理由/证据”等词误算成学生已完成。
  const text = studentOnlyDialogueText(dialogueHistory, studentMessage);
  const keywords = stageConclusionKeywords(currentStageIndex);
  const matched = keywords.filter((k) => text.includes(k));

  const hasConclusion = /所以|因此|我觉得|我认为|我的结论|结论是|说明|规律|因为|可以证明|应该是|不是|是/.test(text);
  const hasJudgement = hasPositionJudgement(text);
  const hasEvidence = hasReasonOrEvidence(text);
  const startIntent = isExperimentStartIntent(studentMessage);
  const acceptsStart = stageCanAcceptStartIntent(currentStage);
  const reasonStage = stageIsReasonElicitation(currentStage);

  // 学生说“愿意/开始实验/继续”等，且当前步骤本来就要进入验证或操作时，应允许推进。
  const startIntentAdvance = startIntent && acceptsStart;

  // 学生已经说出“像在镜后/位置/对称”等判断，并用“观察、位置、对称、证据”等说明依据，
  // 就不要继续追问“理由是什么”，应进入操作验证或下一步。
  const judgementWithEvidenceAdvance = reasonStage && hasJudgement && hasEvidence;

  const enoughEvidence = hasEvidence || matched.length >= 2;
  const conclusionReached = (hasConclusion || hasJudgement) && enoughEvidence;

  return {
    matchedEvidence: matched,
    conclusionReached,
    enoughEvidence,
    forceAdvance: startIntentAdvance || judgementWithEvidenceAdvance,
    startIntentAdvance,
    judgementWithEvidenceAdvance
  };
}

function replyAfterLocalAdvance({ localCompletionCheck = {}, nextStage = {}, studentMessage = "" }) {
  const nextTask = String(nextStage.experimentTask || nextStage.tutorAction || "");
  const base = localCompletionCheck.startIntentAdvance
    ? "好，那我们进入实验验证。"
    : "很好，你已经用自己的观察和位置关系说明了判断。";

  if (/拖动|移动|物体|蜡烛/.test(nextTask)) {
    return `${base}现在请拖动蜡烛靠近或远离平面镜，观察镜中的像是否仍然保持对应变化。`;
  }
  if (/白纸/.test(nextTask)) {
    return `${base}现在请把白纸放到你认为像所在的位置，看看能不能接到像。`;
  }
  if (/测量|距离|物距|像距|比较/.test(nextTask)) {
    return `${base}现在请打开距离比较，观察蜡烛到镜面的距离和像到镜面的距离是否相等。`;
  }
  return studentFacingPromptFromStage({
    stage: nextStage,
    prefix: base,
    fallback: "现在我们继续下一步实验。"
  });
}

function fallbackTutorReply({ studentMessage, roadmap, currentStageIndex, labState }) {
  const currentStage = roadmap[currentStageIndex] || roadmap[0];
  const sceneUpdate = inferSupportiveSceneUpdate({ currentStage, labState, studentMessage });

  if (studentMessage === "__OPENING__") {
    return {
      reply: enforceOneQuestion(currentStage.starterPrompt || "你先观察一下镜子里的像，它看起来在哪里？"),
      dialogueMove: currentStage.dialogueMove,
      thinkingGoal: currentStage.thinkingGoal,
      stageProgress: {
        currentStageIndex,
        shouldAdvance: false,
        nextStageIndex: currentStageIndex,
        evidence: "实验刚开始，先进入当前探究阶段。"
      },
      sceneUpdate: {},
      pedagogicalReason: "开场阶段先建立观察情境。"
    };
  }

  return {
    reply: enforceOneQuestion(currentStage.starterPrompt || "你能再说说你的观察吗？"),
    dialogueMove: currentStage.dialogueMove,
    thinkingGoal: currentStage.thinkingGoal,
    stageProgress: {
      currentStageIndex,
      shouldAdvance: false,
      nextStageIndex: currentStageIndex,
      evidence: "fallback mode, no stage judgement from model."
    },
    sceneUpdate,
    pedagogicalReason: "fallback response based on roadmap."
  };
}

function saveLog(sessionId, event) {
  const logs = sessionLogs.get(sessionId) || [];
  logs.push({ ...event, time: new Date().toISOString() });
  sessionLogs.set(sessionId, logs.slice(-500));
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    build: BUILD_TAG,
    service: "teacher-friendly-inquiry-roadmap-backend",
    model: client ? MODEL : "fallback-rule-based",
    baseURL: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"
  });
});


function defaultConceptStrategy(experimentType = "plane_mirror", learningGoal = "") {
  return {
    experimentTitle: MIRROR_SCHEMA.title,
    coreConcept: "物理原理：光的反射定律。\n核心规律：物体与虚像关于镜面形成空间镜像对称关系：像在镜后，像与物等大，物距等于像距，物像连线垂直镜面。",
    conceptReasoning: "科学方法：等效替代法\n易错点1：虚像不能被白纸承接\n易错点2：远离变小是视角错觉",
    materials: ["平面镜", "蜡烛/可移动物体", "白纸", "刻度尺"],
    keyOperations: [
      "蜡烛乙与像重合",
      "像位放置白纸",
      "直视白纸验像",
      "记录像物等大",
      "改变物距观察",
      "测量像的高度"
    ],
    observableEvidence: [
      "白纸上无像",
      "像与蜡烛B重合",
      "实际高度不变",
      "物像关于镜面对称"
    ],
    externalizationMechanism: "概念 → 器材 → 任务 → 步骤 → 证据",
    externalizationTasks: [
      {
        taskTitle: "探究像的虚实",
        steps: [
          "移动蜡烛乙与蜡烛甲的像重合，确定像位。",
          "移去蜡烛乙，在相同位置放置白纸。",
          "绕到玻璃板后直视白纸，观察是否成像。"
        ],
        intention: "通过白纸无法承接，让虚像概念外显。"
      },
      {
        taskTitle: "验证像与物大小",
        steps: [
          "记录初始状态下像与物等大。",
          "向后拖动蜡烛甲，记录视觉变小。",
          "用刻度尺测量像高，对比初始数据。"
        ],
        intention: "用客观测量对比，打破近大远小迷思。"
      }
    ],
    teacherReviewFocus: "概念、器材、任务、步骤、证据是否一眼清楚？"
  };
}

function compactText(value = "", max = 42) {
  // 保留 AI 生成内容的完整短句，不再用省略号截断。
  return String(value || "").replace(/\s+/g, " ").trim();
}

function cleanModelChinese(value = "") {
  return String(value || "")
    .replace(/\bobey\b/gi, "遵循")
    .replace(/\bfollow\b/gi, "遵循")
    .replace(/\bimage\b/gi, "像")
    .replace(/\bvirtual image\b/gi, "虚像")
    .replace(/蜡烛\s*A/g, "蜡烛甲")
    .replace(/蜡烛\s*B/g, "蜡烛乙")
    .replace(/\bA\b/g, "甲")
    .replace(/\bB\b/g, "乙")
    .replace(/[A-Za-z]+/g, "")
    .replace(/\s+([，。；：])/g, "$1")
    .replace(/ {2,}/g, " ")
    .trim();
}

function compactMultiline(value = "", maxLines = 3, maxChars = 34) {
  const raw = Array.isArray(value) ? value.join("\n") : String(value || "");
  const lines = raw
    .split(/[\n；;]/)
    .map((item) => compactText(item, maxChars))
    .filter(Boolean)
    .slice(0, maxLines);
  return lines.join("\n");
}

function compactList(value, fb = [], maxItems = 4, maxChars = 16) {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\n；;、,，]/)
      : fb;
  return list
    .map((item) => compactText(item, maxChars))
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeExternalizationTasks(tasks = [], fallbackTasks = []) {
  const raw = Array.isArray(tasks) && tasks.length ? tasks : fallbackTasks;
  const clean = raw
    .map((task) => ({
      id: String(task.id || task.taskId || ""),
      taskTitle: cleanModelChinese(compactText(task.taskTitle || task.title || "", 24)),
      steps: compactList(task.steps || task.keySteps || [], [], 4, 42).map(cleanModelChinese),
      intention: cleanModelChinese(compactText(task.intention || task.teachingIntention || task.purpose || "", 80)),
      conceptIds: Array.isArray(task.conceptIds || task.dependsOnConceptIds)
        ? (task.conceptIds || task.dependsOnConceptIds).map(String).filter(Boolean)
        : [],
      purpose: cleanModelChinese(compactText(task.purpose || task.intention || "", 90)),
      expectedOutput: cleanModelChinese(compactText(task.expectedOutput || task.expectedConclusion || task.completionConclusion || "", 90)),
      impactOnNext: cleanModelChinese(compactText(task.impactOnNext || task.downstreamUse || task.nextTaskImpact || "", 110)),
      evidenceToCollect: compactList(task.evidenceToCollect || task.evidence || [], [], 5, 42).map(cleanModelChinese),
      requiredMaterialFunctions: compactList(task.requiredMaterialFunctions || task.materialFunctions || [], [], 6, 36).map(cleanModelChinese),
      requiredMaterials: compactList(task.requiredMaterials || [], [], 8, 28).map(cleanModelChinese)
    }))
    .filter((task) => task.taskTitle || task.steps.length || task.intention)
    .slice(0, 5);
  return clean.length ? clean : fallbackTasks;
}

function normalizeCoreConcepts(value = []) {
  const raw = Array.isArray(value) ? value : [];
  return raw.map((concept, index) => ({
    id: String(concept.id || `concept_${index + 1}`),
    name: cleanModelChinese(compactText(concept.name || concept.title || "", 36)),
    definition: cleanModelChinese(compactText(concept.definition || concept.explanation || "", 120)),
    studentShouldMaster: cleanModelChinese(compactText(concept.studentShouldMaster || concept.masteryGoal || concept.learningTarget || "", 120)),
    variables: compactList(concept.variables || [], [], 8, 28).map(cleanModelChinese),
    relations: compactList(concept.relations || concept.keyRelations || [], [], 8, 44).map(cleanModelChinese),
    observableIndicators: compactList(concept.observableIndicators || concept.observables || [], [], 8, 44).map(cleanModelChinese),
    textbookObservableIndicators: compactList(concept.textbookObservableIndicators || concept.observableIndicators || concept.observables || [], [], 8, 44).map(cleanModelChinese),
    platformSupportedIndicators: compactList(concept.platformSupportedIndicators || [], [], 8, 48).map(cleanModelChinese),
    platformUnsupportedIndicators: compactList(concept.platformUnsupportedIndicators || [], [], 8, 48).map(cleanModelChinese),
    commonMisconceptions: compactList(concept.commonMisconceptions || concept.misconceptions || [], [], 6, 44).map(cleanModelChinese)
  })).filter((concept) => concept.name || concept.definition);
}

function readableMaterialName(material = {}, index = 0) {
  const rawName = cleanModelChinese(compactText(material.name || material.title || "", 30));
  const joined = [
    rawName,
    material.role,
    material.purpose,
    material.affordance,
    material.cognitiveFunction
  ].filter(Boolean).join(" ");
  const inferred = inferMaterialNameFromFunction(joined);
  if (!rawName || /^material[_\-\s]*\d+$/i.test(rawName) || /[｜|]/.test(rawName)) {
    return inferred || `器材${index + 1}`;
  }
  return rawName.replace(/^\s*\d+[\.\、\)]?\s*/, "");
}

function inferMaterialKind(material = {}) {
  const text = [
    material.id,
    material.name,
    material.type,
    material.role,
    material.purpose,
    material.affordance,
    material.cognitiveFunction,
    Array.isArray(material.interactions) ? material.interactions.join(" ") : material.interactions
  ].filter(Boolean).join(" ");
  if (/平面镜|镜面|镜子|mirror/i.test(text)) return "mirror";
  if (/白纸|纸屏|光屏|paper|screen|承接|接像|接收/.test(text)) return "receiving_screen";
  if (/刻度尺|直尺|尺|ruler|scale|测量|物距|像距/i.test(text)) return "measuring_tool";
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|alt.?object/i.test(text)) return "movable_object_variant";
  if (/验证蜡烛|蜡烛乙|替代蜡烛|找像位|probe.?candle/i.test(text)) return "probe_object";
  if (/对称|辅助线|垂直|对应|symmetry/i.test(text)) return "overlay_symmetry";
  if (/光路|反射光|视线|ray/i.test(text)) return "overlay_ray";
  if (/蜡烛\/可移动物体|蜡烛|真实物体|镜前物体|object|candle/i.test(text)) return "movable_object";
  return "generic_material";
}

function physicalBehaviorForMaterial(material = {}, experimentType = "plane_mirror") {
  const kind = inferMaterialKind(material);
  const base = {
    kind,
    mobility: "fixed",
    draggable: false,
    blocksLineOfSight: false,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: false,
    canActAsObject: false,
    canDisplayOverlay: false,
    phenomenonRules: []
  };

  if (kind === "mirror") {
    return {
      ...base,
      mobility: "fixed",
      canGenerateImage: true,
      phenomenonRules: [
        "平面镜只形成视觉上的虚像。",
        "像位于镜后，与物体关于镜面对称。",
        "平面镜中的虚像不能被白纸、光屏或任何普通接收面承接为真实亮像。"
      ]
    };
  }
  if (kind === "movable_object" || kind === "movable_object_variant" || kind === "probe_object") {
    return {
      ...base,
      mobility: "movable",
      draggable: true,
      blocksLineOfSight: true,
      canActAsObject: true,
      phenomenonRules: [
        "作为镜前真实物体时会在平面镜中形成对应虚像。",
        "拖动后对应虚像位置按镜面对称关系同步变化。"
      ]
    };
  }
  if (kind === "receiving_screen") {
    return {
      ...base,
      mobility: "movable",
      draggable: true,
      blocksLineOfSight: true,
      canReceiveRealImage: false,
      phenomenonRules: experimentType === "plane_mirror"
        ? [
            "白纸可以遮挡观察视线或挡住镜中像所在的视觉区域。",
            "平面镜成像为虚像，白纸上不会形成可承接的清晰真实像。"
          ]
        : [
            "接收面是否能成像必须由该实验的真实光学成像规则决定，不能默认能接到像。"
          ]
    };
  }
  if (kind === "measuring_tool") {
    return {
      ...base,
      mobility: "movable",
      draggable: true,
      canMeasureDistance: true,
      blocksLineOfSight: false,
      measurementOnly: true,
      phenomenonRules: [
        "A/B 距离尺只用于 A-B 距离读数和距离比较。",
        "A/B 距离尺不能承接、遮挡或生成像。",
        "A/B 距离尺不参与接像失败反馈。"
      ]
    };
  }
  if (kind === "overlay_symmetry" || kind === "overlay_ray") {
    return {
      ...base,
      mobility: "overlay",
      canDisplayOverlay: true,
      phenomenonRules: [
        "辅助线和光路提示只显示关系，不改变实验物理现象。"
      ]
    };
  }
  return base;
}

function experimentPhysicsSpecForStrategy(strategy = {}, experimentType = "plane_mirror") {
  if (strategy.experimentPhysicsSpec && typeof strategy.experimentPhysicsSpec === "object") {
    return strategy.experimentPhysicsSpec;
  }
  if (experimentType === "plane_mirror") {
    return {
      experimentType,
      authoritativeBasis: "初中物理平面镜成像规律",
      coreLaws: [
        "平面镜成像由光的反射形成，观察者看到的是镜后的虚像。",
        "像和物关于镜面对称，物距等于像距，像与物等大。",
        "虚像不能在白纸或光屏上承接成真实亮像；遮挡物只能挡住视线或遮住视觉区域。"
      ],
      invalidClaims: [
        "白纸接到了平面镜中的像",
        "光屏上形成了平面镜的真实像",
        "A/B 距离尺可以接像",
        "镜后真的存在一个物体"
      ],
      runtimeInvariant: "任何导师回复、器材行为和前端现象都必须服从 coreLaws；若生成内容与 coreLaws 冲突，后端必须修正。"
    };
  }
  return {
    experimentType,
    authoritativeBasis: "教材实验事实与真实物理规律",
    coreLaws: [],
    invalidClaims: [],
    runtimeInvariant: "所有器材、现象和导师话术必须先服从该实验的真实物理规则，再服务教学任务。"
  };
}

function normalizeMaterialRegistry(value = []) {
  const raw = Array.isArray(value) ? value : [];
  return raw.map((material, index) => {
    const normalized = {
      id: String(material.id || `material_${index + 1}`),
      name: readableMaterialName(material, index),
      role: cleanModelChinese(compactText(String(material.role || material.purpose || "").replace(/^\s*\d+[\.\、\)]?\s*/, ""), 80)),
      affordance: cleanModelChinese(compactText(String(material.affordance || material.cognitiveFunction || "").replace(/^\s*\d+[\.\、\)]?\s*/, ""), 90)),
      interactions: compactList(material.interactions || material.interaction || [], [], 6, 18).map(cleanModelChinese),
      appearsInTaskIds: compactList(material.appearsInTaskIds || material.taskIds || [], [], 8, 24).map(String),
      capturesConceptIds: compactList(material.capturesConceptIds || material.conceptIds || [], [], 8, 24).map(String),
      evidenceSupported: compactList(material.evidenceSupported || material.supportsEvidence || [], [], 6, 44).map(cleanModelChinese),
      visibleByDefault: material.visibleByDefault === true
    };
    return {
      ...normalized,
      physicalBehavior: {
        ...physicalBehaviorForMaterial(normalized),
        ...(material.physicalBehavior && typeof material.physicalBehavior === "object" ? material.physicalBehavior : {})
      }
    };
  }).filter((material) => material.name);
}

function normalizeTaskRelationshipGraph(value = {}) {
  const nodes = Array.isArray(value.nodes || value.taskNodes)
    ? (value.nodes || value.taskNodes)
    : [];
  const edges = Array.isArray(value.edges || value.taskEdges || value.dependencies)
    ? (value.edges || value.taskEdges || value.dependencies)
    : [];
  const modeOptions = Array.isArray(value.modeOptions || value.logicModes)
    ? (value.modeOptions || value.logicModes)
    : [];
  const selectedMode = value.selectedMode || value.developmentMode || {};
  const internalCycle = value.internalCycle || value.cognitiveCycle || {};
  const cyclePhases = Array.isArray(internalCycle.phases || internalCycle.steps)
    ? (internalCycle.phases || internalCycle.steps)
    : [];

  return {
    learningGoal: cleanModelChinese(compactText(value.learningGoal || value.coreGoal || "", 70)),
    selectedMode: {
      id: cleanModelChinese(compactText(selectedMode.id || selectedMode.modeId || "", 8)),
      name: cleanModelChinese(compactText(selectedMode.name || selectedMode.modeName || "", 28)),
      reason: cleanModelChinese(compactText(selectedMode.reason || selectedMode.rationale || "", 92)),
      pattern: cleanModelChinese(compactText(selectedMode.pattern || selectedMode.relationPattern || "", 70))
    },
    modeOptions: modeOptions.map((mode, index) => ({
      id: cleanModelChinese(compactText(mode.id || mode.modeId || String.fromCharCode(65 + index), 8)),
      name: cleanModelChinese(compactText(mode.name || mode.modeName || "", 28)),
      description: cleanModelChinese(compactText(mode.description || mode.pattern || "", 70)),
      bestFor: cleanModelChinese(compactText(mode.bestFor || mode.useWhen || "", 70))
    })).filter((mode) => mode.name || mode.description),
    internalCycle: {
      name: cleanModelChinese(compactText(internalCycle.name || "POE 探究循环", 32)),
      reason: cleanModelChinese(compactText(internalCycle.reason || internalCycle.rationale || "", 90)),
      phases: cyclePhases.map((phase, index) => ({
        id: cleanModelChinese(compactText(phase.id || phase.phaseId || ["P", "O", "E"][index] || `phase_${index + 1}`, 8)),
        name: cleanModelChinese(compactText(phase.name || phase.phaseName || "", 24)),
        purpose: cleanModelChinese(compactText(phase.purpose || phase.role || "", 70))
      })).filter((phase) => phase.name || phase.purpose)
    },
    nodes: nodes.map((node, index) => ({
      id: String(node.id || node.taskId || `task_${index + 1}`),
      title: cleanModelChinese(compactText(node.title || node.taskTitle || node.name || "", 30)),
      coreContent: cleanModelChinese(compactText(
        node.coreContent || node.summary || node.content || [node.purpose, node.expectedOutput || node.output || node.conclusion].filter(Boolean).join("；"),
        96
      )),
      learningPhase: cleanModelChinese(compactText(node.learningPhase || node.phase || node.fiveEPhase || "", 24)),
	      roleType: cleanModelChinese(compactText(node.roleType || node.taskRole || node.externalizationRole || "", 18)),
	      conceptFocus: cleanModelChinese(compactText(node.conceptFocus || node.focusConcept || node.externalizes || "", 32)),
	      conceptIds: compactList(node.conceptIds || node.dependsOnConceptIds || [], [], 8, 24).map(String),
	      purpose: cleanModelChinese(compactText(node.purpose || node.intention || node.role || "", 72)),
	      expectedOutput: cleanModelChinese(compactText(node.expectedOutput || node.output || node.conclusion || "", 72)),
	      precondition: cleanModelChinese(compactText(node.precondition || node.inputFromPrevious || "", 72)),
	      nextUse: cleanModelChinese(compactText(node.nextUse || node.usedByNext || node.downstreamUse || "", 72))
	    })).slice(0, 5).filter((node) => node.title || node.coreContent || node.purpose || node.expectedOutput),
	    edges: edges.map((edge) => ({
	      from: String(edge.from || edge.source || edge.previousTask || ""),
	      to: String(edge.to || edge.target || edge.nextTask || ""),
	      title: cleanModelChinese(compactText(edge.title || edge.visualLabel || edge.arrowLabel || edge.label || "", 28)),
	      coreContent: cleanModelChinese(compactText(edge.coreContent || edge.summary || edge.content || edge.influence || edge.effect || edge.relationship || "", 90)),
	      relationType: cleanModelChinese(compactText(edge.relationType || edge.type || "", 18)),
	      influence: cleanModelChinese(compactText(edge.influence || edge.effect || edge.relationship || "", 82)),
	      usesPreviousOutput: cleanModelChinese(compactText(edge.usesPreviousOutput || edge.dependsOnOutput || edge.carryover || "", 82)),
	      visualLabel: cleanModelChinese(compactText(edge.visualLabel || edge.arrowLabel || edge.label || edge.influence || "", 42)),
	      designConstraint: cleanModelChinese(compactText(edge.designConstraint || edge.nextTaskConstraint || "", 72))
	    })).filter((edge) => edge.from && edge.to)
	  };
	}

// 任务图校验只检查“任务是否是平台内可执行行为”，不再维护某个实验对象词表。
// 核心原则：对象/证据词来自 labAffordanceManifest 和大模型生成的 capabilitySpec，
// 而不是后端写死“光路/反向延长线/白纸”等词。这样同类新表达不会因为没被加入词表而误判。
const ABSTRACT_TASK_TITLE_PATTERN = /暴露|初始判断|共同观察|建立|建构|提炼|迁移|检验判断|反馈|修正|认知|概括|帮助显化|形成冲突|提出问题|聚焦现象|形成经验|评价理解/;
const CONCRETE_OPERATION_PATTERN = /移动|拖动|观察|比较|测量|尝试|记录|放置|标记|遮挡|接像|使用|调整|画出|说出|描述|验证|判断|检查|靠近|远离|打开|关闭|开启|显示|隐藏|查看|读取|读出|放到|放在|微调|检验/;
const COGNITIVE_ONLY_TITLE_PATTERN = /^(暴露|建立|建构|提炼|解释|总结|概括|反馈|修正|迁移|评价|形成|聚焦|提出)/;

function normalizeForOverlap(text = "") {
  return String(text || "")
    .replace(/[\s，。、“”‘’；;：:,.!?！？（）()《》<>\[\]【】]/g, "")
    .replace(/的/g, "")
    .trim();
}

function longestCommonSubstringLength(a = "", b = "") {
  const x = normalizeForOverlap(a);
  const y = normalizeForOverlap(b);
  if (!x || !y) return 0;
  const prev = new Array(y.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= x.length; i += 1) {
    let northwest = 0;
    for (let j = 1; j <= y.length; j += 1) {
      const old = prev[j];
      prev[j] = x[i - 1] === y[j - 1] ? northwest + 1 : 0;
      if (prev[j] > best) best = prev[j];
      northwest = old;
    }
  }
  return best;
}

function collectAffordanceEvidenceTerms(experimentType = "plane_mirror", capabilitySpec = null) {
  const spec = capabilitySpec || getVirtualLabCapabilitySpec(experimentType);
  const manifest = spec?.labAffordanceManifest || getLabAffordanceManifest(experimentType);
  const terms = [];
  const add = (value) => {
    if (Array.isArray(value)) return value.forEach(add);
    if (value === null || value === undefined) return;
    const text = String(value).trim();
    if (text.length >= 2) terms.push(text);
  };

  for (const object of manifest.manipulableObjects || []) {
    add([object.id, object.label, object.observableState, object.degreesOfFreedom, object.requiresSceneUpdate]);
  }
  for (const support of manifest.visualSupports || []) {
    add([support.id, support.label, support.sceneUpdate, support.exposes]);
  }
  add([manifest.readableStates, manifest.allowedSceneUpdates]);
  for (const action of spec.supportedStudentActions || []) {
    add([
      action.id,
      action.description,
      action.sourceAffordanceIds,
      action.keywords,
      action.observableChanges,
      action.allowedSceneUpdates,
      action.taskDesignHint
    ]);
  }
  return Array.from(new Set(terms.map(normalizeForOverlap).filter((term) => term.length >= 2)));
}

function textReferencesAffordanceEvidence(text = "", experimentType = "plane_mirror", capabilitySpec = null) {
  const source = normalizeForOverlap(text);
  if (!source) return false;
  const terms = collectAffordanceEvidenceTerms(experimentType, capabilitySpec);
  return terms.some((term) => {
    if (!term) return false;
    if (source.includes(term) || term.includes(source)) return true;
    // 对长短语使用泛化重叠判断，避免必须把“反向延长线”等每种新表达写进后端词表。
    const common = longestCommonSubstringLength(source, term);
    return common >= Math.min(4, Math.max(2, Math.floor(Math.min(source.length, term.length) * 0.55)));
  });
}

function taskNodeBehaviorText(node = {}) {
  return [
    node.title,
    node.taskTitle,
    node.coreContent,
    node.purpose,
    node.expectedOutput,
    node.precondition,
    node.nextUse
  ].filter(Boolean).join(" ");
}

function taskHasConcretePlatformBehavior(node = {}, experimentType = "plane_mirror", capabilitySpec = null) {
  const title = String(node.title || node.taskTitle || "").trim();
  const fullText = taskNodeBehaviorText(node);
  const hasOperation = CONCRETE_OPERATION_PATTERN.test(title) || CONCRETE_OPERATION_PATTERN.test(fullText);
  const hasAffordanceEvidence = textReferencesAffordanceEvidence(fullText, experimentType, capabilitySpec);
  return hasOperation && hasAffordanceEvidence;
}

function isAbstractTaskTitle(title = "", node = {}, experimentType = "plane_mirror", capabilitySpec = null) {
  const text = cleanModelChinese(String(title || "").trim());
  if (!text) return true;
  if (taskHasConcretePlatformBehavior({ ...node, title: text }, experimentType, capabilitySpec)) return false;
  return ABSTRACT_TASK_TITLE_PATTERN.test(text) || COGNITIVE_ONLY_TITLE_PATTERN.test(text);
}

function taskGraphValidationIssues(graph = {}, experimentType = "plane_mirror", capabilitySpec = null) {
  const normalizedGraph = normalizeTaskRelationshipGraph(graph);
  const issues = [];
  (normalizedGraph.nodes || []).forEach((node, index) => {
    const title = String(node.title || "").trim();
    if (!title) {
      issues.push(`任务${index + 1}缺少标题`);
      return;
    }

    const hasOperation = CONCRETE_OPERATION_PATTERN.test(title) || CONCRETE_OPERATION_PATTERN.test(taskNodeBehaviorText(node));
    const referencesAffordance = textReferencesAffordanceEvidence(taskNodeBehaviorText(node), experimentType, capabilitySpec);

    if (!hasOperation) {
      issues.push(`任务${index + 1}缺少学生可执行行为：${title}`);
    }
    if (!referencesAffordance) {
      issues.push(`任务${index + 1}没有绑定当前虚拟实验室 affordance 或可观察证据：${title}`);
    }
    if (isAbstractTaskTitle(title, node, experimentType, capabilitySpec)) {
      issues.push(`任务${index + 1}标题偏抽象：${title}`);
    }

    const capabilityIssues = taskMatchesVirtualLabCapabilities(node, experimentType, capabilitySpec);
    capabilityIssues.forEach((issue) => issues.push(`任务${index + 1}不符合平台能力：${title}。${issue}`));
  });
  return issues;
}

function taskGraphHasAbstractNodes(graph = {}, experimentType = "plane_mirror") {
  return taskGraphValidationIssues(graph, experimentType).length > 0;
}

function externalizationTaskValidationIssues(tasks = [], experimentType = "plane_mirror", capabilitySpec = null) {
  return normalizeExternalizationTasks(tasks, []).flatMap((task, index) => {
    const issues = taskMatchesVirtualLabCapabilities(task, experimentType, capabilitySpec);
    return issues.map((issue) => `任务${index + 1}不符合平台能力：${task.taskTitle || task.id}。${issue}`);
  });
}

function fallbackTasksFromRelationshipGraph(graph = {}) {
  const normalizedGraph = normalizeTaskRelationshipGraph(graph);
  const edges = Array.isArray(normalizedGraph.edges) ? normalizedGraph.edges : [];

  return (normalizedGraph.nodes || []).map((node, index) => {
    const outgoing = edges.filter((edge) => edge.from === node.id);
    const incoming = edges.filter((edge) => edge.to === node.id);
    const conceptIds = Array.isArray(node.conceptIds) ? node.conceptIds : [];
    const incomingText = incoming
      .map((edge) => edge.coreContent || edge.influence || edge.title || edge.visualLabel)
      .filter(Boolean)
      .join("；");
    const outgoingText = outgoing
      .map((edge) => {
        const target = normalizedGraph.nodes.find((item) => item.id === edge.to);
        const targetName = target?.title || edge.to;
        const relation = edge.coreContent || edge.influence || edge.title || edge.visualLabel;
        return relation ? `影响${targetName}：${relation}` : "";
      })
      .filter(Boolean)
      .join("；");
    const taskCore = node.coreContent || node.purpose || node.expectedOutput || "围绕核心概念形成可观察结论。";

    return {
      id: node.id || `task_${index + 1}`,
      taskTitle: node.title || `任务${index + 1}`,
      conceptIds,
      purpose: node.purpose || taskCore,
      intention: node.purpose || taskCore,
      steps: [
        "提出本任务中的判断或解释。",
        "完成一次观察、比较或记录。",
        "用一句话写出本任务得到的结论。"
      ],
      expectedOutput: node.expectedOutput || taskCore,
      evidenceToCollect: [
        "学生初始判断",
        "观察记录",
        "阶段结论"
      ],
      requiredMaterialFunctions: [
        "可观察对象",
        "可记录现象的工具"
      ],
      impactOnNext: outgoingText || incomingText || node.nextUse || "作为后续任务的前置依据。"
    };
  });
}

function fallbackDependenciesFromRelationshipGraph(graph = {}) {
  const normalizedGraph = normalizeTaskRelationshipGraph(graph);
  return (normalizedGraph.edges || []).map((edge) => ({
    from: edge.from,
    to: edge.to,
    dependsOnOutput: edge.coreContent || edge.influence || edge.title || edge.visualLabel || "前一任务的结论作为后一任务的依据。"
  }));
}

function conceptCoreTextFromConcepts(coreConcepts = []) {
  return normalizeCoreConcepts(coreConcepts)
    .map((concept, index) => {
      const relationText = concept.relations.length ? `；关键关系：${concept.relations.join("、")}` : "";
      return `${index + 1}. ${concept.name}：${concept.definition}${relationText}`;
    })
    .join("\n");
}

function conceptReasoningTextFromConcepts(coreConcepts = []) {
  const concepts = normalizeCoreConcepts(coreConcepts);
  const lines = [];
  const variables = [...new Set(concepts.flatMap((concept) => concept.variables || []))].slice(0, 6);
  const misconceptions = [...new Set(concepts.flatMap((concept) => concept.commonMisconceptions || []))].slice(0, 4);
  if (variables.length) lines.push(`变量关系：${variables.join("、")}`);
  if (misconceptions.length) lines.push(`易错想法：${misconceptions.join("、")}`);
  lines.push("设计原则：后续任务必须把概念转化为可观察证据。");
  return lines.join("\n");
}

function materialNamesFromRegistry(materialRegistry = []) {
  return normalizeMaterialRegistry(materialRegistry).map((material) => {
    const affordance = material.affordance ? `：${material.affordance}` : "";
    return `${material.name}${affordance}`;
  });
}

function inferMaterialNameFromFunction(materialFunction = "") {
  const text = String(materialFunction || "").replace(/^\s*\d+[\.\、\)]?\s*/, "");
  if (/镜|反射|界面/.test(text)) return "平面镜";
  if (/距离|测量|刻度|尺/.test(text)) return "A/B 距离尺";
  if (/承接|接收|光屏|屏幕|白纸/.test(text)) return "白纸";
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|轮廓|等大|放大|缩小/.test(text)) return "不同大小物体";
  if (/移动|参照物|物体|蜡烛|位置/.test(text)) return "可移动物体";
  if (/光路|光线|辅助线|路径/.test(text)) return "光路辅助线";
  if (/记录|解释|输入|表/.test(text)) return "记录表";
  return cleanModelChinese(compactText(text, 18)) || "实验辅助器材";
}

function inferMaterialInteractions(name = "", materialFunction = "") {
  const text = `${name} ${String(materialFunction || "").replace(/^\s*\d+[\.\、\)]?\s*/, "")}`;
  const interactions = [];
  if (/镜|固定/.test(text)) interactions.push("固定");
  if (/移动|拖动|物体|蜡烛|白纸|屏幕/.test(text)) interactions.push("拖动");
  if (/距离|测量|刻度|尺/.test(text)) interactions.push("测量");
  if (/辅助线|光路|光线|路径/.test(text)) interactions.push(/光路|光线|路径/.test(text) ? "显示光路" : "显示辅助线");
  if (/记录|解释|输入|表/.test(text)) interactions.push("输入解释");
  if (/比较|对比/.test(text)) interactions.push("比较");
  return [...new Set(interactions)].slice(0, 4);
}

function coreStudentMaterialRegistry(tasks = []) {
  const normalizedTasks = normalizeExternalizationTasks(tasks || []);
  const taskIds = normalizedTasks.map((task, index) => String(task.id || `task_${index + 1}`));
  const conceptIds = [...new Set(normalizedTasks.flatMap((task) => task.conceptIds || []))];
  const taskText = (task) => [
    task.taskTitle,
    task.title,
    task.intention,
    task.purpose,
    task.expectedOutput,
    ...(task.steps || [])
  ].filter(Boolean).join(" ");
  const taskIdsMatching = (pattern) => normalizedTasks
    .filter((task) => pattern.test(taskText(task)))
    .map((task, index) => String(task.id || `task_${index + 1}`));
  const paperTaskIds = taskIdsMatching(/白纸|光屏|纸屏|承接|接像|接住|不能触碰/);
  const rulerTaskIds = taskIdsMatching(/刻度尺|直尺|测量|距离|物距|像距|等距/);
  const sizeComparisonTaskIds = normalizedTasks
    .filter((task) => {
      return /不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大|放大|缩小/.test(taskText(task));
    })
    .map((task, index) => String(task.id || `task_${index + 1}`));
  return [
    {
      id: "material_1",
      name: "平面镜",
      role: "学生以镜面为基准观察镜中像的位置变化，显化光的反射、虚像和物像关于镜面对称。",
      affordance: "稳定提供成像界面，把抽象成像关系转化为可观察位置关系。",
      interactions: ["固定", "比较"],
      appearsInTaskIds: taskIds,
      capturesConceptIds: conceptIds,
      evidenceSupported: ["镜中像位置观察", "物像位置比较"],
      visibleByDefault: true
    },
    {
      id: "material_2",
      name: "蜡烛/可移动物体",
      role: "学生拖动物体并比较像的同步变化，显化物体与像的位置、大小和运动对应关系。",
      affordance: "作为可改变位置的成像对象，支持学生观察物像同步变化。",
      interactions: ["拖动", "比较"],
      appearsInTaskIds: taskIds,
      capturesConceptIds: conceptIds,
      evidenceSupported: ["物体位置变化", "像位置同步变化"],
      visibleByDefault: true
    },
    {
      id: "material_3",
      name: "白纸",
      role: "学生尝试把白纸放到认为像所在的位置，发现纸上不能接到真实亮像，显化平面镜成的是虚像。",
      affordance: "用于检验像能否被实际承接，把虚像概念转化为可操作证据。",
      interactions: ["拖动", "比较"],
      appearsInTaskIds: paperTaskIds,
      capturesConceptIds: conceptIds,
      evidenceSupported: ["不能在光屏上接到真实像"],
      visibleByDefault: false
    },
    {
      id: "material_4",
      name: "A/B 距离尺",
      role: "学生测量物体到镜面的距离和像到镜面的距离，显化物距等于像距。",
      affordance: "把位置关系转化为可比较的距离数据。",
      interactions: ["测量", "比较"],
      appearsInTaskIds: rulerTaskIds,
      capturesConceptIds: conceptIds,
      evidenceSupported: ["物距与像距测量记录"],
      visibleByDefault: false
    },
    {
      id: "material_5",
      name: "不同大小物体",
      role: "学生把不同大小的物体放到镜前，与镜中像进行轮廓和大小比较，显化像与物等大。",
      affordance: "用于改变物体大小这一变量，帮助学生检验像的大小是否随物体大小对应变化。",
      interactions: ["拖动", "比较"],
      appearsInTaskIds: sizeComparisonTaskIds.length ? sizeComparisonTaskIds : taskIds.filter((_, index) => index >= Math.max(taskIds.length - 1, 0)),
      capturesConceptIds: conceptIds,
      evidenceSupported: ["不同大小物体与镜中像的大小比较"],
      visibleByDefault: false
    }
  ];
}

function canonicalCoreMaterialName(material = {}) {
  const text = [
    material.name,
    material.role,
    material.purpose,
    material.affordance,
    material.cognitiveFunction
  ].filter(Boolean).join(" ");
  if (/尺|测量|距离|标尺/.test(text)) return "A/B 距离尺";
  if (/白纸|光屏|屏幕|承接|接收|探针/.test(text)) return "白纸";
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|轮廓|等大|放大|缩小/.test(text)) return "不同大小物体";
  if (/蜡烛|物体|参照物|模型|可移动|位置变化/.test(text)) return "蜡烛/可移动物体";
  if (/平面镜|镜板|镜面|玻璃|反射界面/.test(text)) return "平面镜";
  return "";
}

function simplifyCoreStudentMaterials(materialRegistry = [], tasks = []) {
  const defaults = coreStudentMaterialRegistry(tasks);
  const byName = new Map(defaults.map((material) => [material.name, material]));

  normalizeMaterialRegistry(materialRegistry || []).forEach((material) => {
    const canonicalName = canonicalCoreMaterialName(material);
    if (!canonicalName) return;
    const base = byName.get(canonicalName) || { name: canonicalName };
    byName.set(canonicalName, {
      ...base,
      ...material,
      name: canonicalName,
      role: material.role && material.role.length >= 16 ? material.role : base.role,
      affordance: material.affordance && material.affordance.length >= 16 ? material.affordance : base.affordance,
      interactions: material.interactions?.length ? material.interactions.slice(0, 3) : base.interactions,
      appearsInTaskIds: [...new Set([...(base.appearsInTaskIds || []), ...(material.appearsInTaskIds || [])])],
      capturesConceptIds: [...new Set([...(base.capturesConceptIds || []), ...(material.capturesConceptIds || [])])],
      evidenceSupported: [...new Set([...(base.evidenceSupported || []), ...(material.evidenceSupported || [])])].slice(0, 4)
    });
  });

  const taskText = normalizeExternalizationTasks(tasks || [])
    .map((task) => [
      task.taskTitle,
      task.title,
      task.intention,
      task.purpose,
      task.expectedOutput,
      ...(task.steps || [])
    ].filter(Boolean).join(" "))
    .join(" ");
  const keepSizeMaterial = /不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大|放大|缩小/.test(taskText);

  return defaults
    .filter((material) => keepSizeMaterial || material.name !== "不同大小物体")
    .map((material, index) => ({
      ...(byName.get(material.name) || material),
      id: `material_${index + 1}`,
      physicalBehavior: physicalBehaviorForMaterial({ ...(byName.get(material.name) || material), id: `material_${index + 1}` })
    }))
    .slice(0, 5);
}

function fallbackMaterialRegistryFromTasks(tasks = []) {
  return coreStudentMaterialRegistry(tasks);
}

function lastResortMaterialRegistry(tasks = []) {
  return coreStudentMaterialRegistry(tasks);
}

function mergeTaskRequiredMaterials(tasks = [], materialRegistry = [], updatedTasks = []) {
  const normalizedMaterials = normalizeMaterialRegistry(materialRegistry || []);
  const updatedTaskMap = new Map(
    (Array.isArray(updatedTasks) ? updatedTasks : [])
      .map((task) => [String(task.id || task.taskId || ""), task])
  );

  return normalizeExternalizationTasks(tasks || []).map((task, index) => {
    const id = String(task.id || `task_${index + 1}`);
    const update = updatedTaskMap.get(id) || {};
    const inferredMaterialIds = normalizedMaterials
      .filter((material) => (material.appearsInTaskIds || []).includes(id))
      .map((material) => material.id);
    const taskText = [
      task.taskTitle,
      task.title,
      task.intention,
      task.purpose,
      task.expectedOutput,
      ...(task.steps || [])
    ].filter(Boolean).join(" ");
    return {
      ...task,
      id,
      requiredMaterials: supplementStageRequiredMaterials(
        compactList(
          update.requiredMaterials || task.requiredMaterials || inferredMaterialIds,
          inferredMaterialIds,
          8,
          28
        ),
        taskText,
        { materialRegistry: normalizedMaterials }
      )
    };
  });
}

function normalizeConceptStrategy(strategy = {}, experimentType = "plane_mirror", learningGoal = "") {
  // 重要：概念外显机制必须优先使用 AI 生成内容。
  // 这里不再用 defaultConceptStrategy 补字段，避免模型生成不完整时混入默认平面镜内容。
  // 如果模型缺少关键字段，会在接口校验阶段直接返回错误，让前端提示重新生成。
  const externalizationTasks = normalizeExternalizationTasks(
    strategy.externalizationTasks || strategy.tasks,
    []
  );
  const taskSteps = externalizationTasks.flatMap((task) => task.steps || []);

  return {
    experimentTitle: cleanModelChinese(compactText(strategy.experimentTitle || strategy.title || "", 24)),
    coreConcept: cleanModelChinese(compactMultiline(strategy.coreConcept || "", 2, 110)),
    conceptReasoning: cleanModelChinese(compactMultiline(strategy.conceptReasoning || strategy.reasoning || "", 3, 48)),
    materials: compactList(strategy.materials, [], 6, 22).map(cleanModelChinese),
    keyOperations: taskSteps.length
      ? taskSteps
      : compactList(strategy.keyOperations || strategy.operations, [], 8, 48),
    observableEvidence: compactList(strategy.observableEvidence || strategy.observablePhenomena, [], 8, 32).map(cleanModelChinese),
    externalizationMechanism: cleanModelChinese(compactText(strategy.externalizationMechanism || strategy.externalizationStrategy || "", 60)),
    externalizationTasks,
    teacherReviewFocus: cleanModelChinese(compactText(strategy.teacherReviewFocus || "", 60)),
    coreConcepts: normalizeCoreConcepts(strategy.coreConcepts || []),
    conceptDependencies: Array.isArray(strategy.conceptDependencies) ? strategy.conceptDependencies : [],
    taskRelationshipGraph: normalizeTaskRelationshipGraph(strategy.taskRelationshipGraph || {}),
    taskRelationshipRationale: cleanModelChinese(compactText(strategy.taskRelationshipRationale || "", 160)),
    taskDependencies: Array.isArray(strategy.taskDependencies) ? strategy.taskDependencies : [],
    materialRegistry: normalizeMaterialRegistry(strategy.materialRegistry || []),
    experimentPhysicsSpec: experimentPhysicsSpecForStrategy(strategy, experimentType),
    virtualLabCapabilitySpec: strategy.virtualLabCapabilitySpec
      ? capabilitySpecForPrompt(experimentType, strategy.virtualLabCapabilitySpec, strategy.virtualLabCapabilitySpec.labAffordanceManifest)
      : capabilitySpecForPrompt(experimentType),
    platformCapabilitySummary: strategy.platformCapabilitySummary || capabilityValidationSummary(experimentType, strategy.virtualLabCapabilitySpec),
    pipelinePhase: strategy.pipelinePhase || "",
    phaseStatus: strategy.phaseStatus || {}
  };
}



app.post("/api/create-lab", async (_req, res) => {
  res.json({
    ok: true,
    source: "local-config",
    config: {
      ...MIRROR_SCHEMA,
      task: "观察平面镜中像的位置，并解释为什么镜中的像看得见却碰不到。",
      objectDistance: 240,
      objectHeight: 68,
      allowVerticalMove: true,
      showDistance: false,
      showRay: false,
      showProbeObject: false,
      showSymmetryLine: false,
      predictionMode: false,
      createdAt: new Date().toISOString()
    }
  });
});

app.post("/api/extract-core-concepts", async (req, res) => {
  const {
    experimentType = "plane_mirror",
    learningGoal = "帮助学生理解平面镜成像规律",
    studentLevel = "junior_high",
    labAffordanceManifest = null,
    refreshNonce = "",
    refreshCapabilitySpace = false
  } = req.body || {};

  if (!client) {
    return res.status(503).json({
      ok: false,
      error: "OPENAI_API_KEY is not configured. Core concepts must be generated by the model."
    });
  }

  const labManifest = getLabAffordanceManifest(experimentType, labAffordanceManifest);
  const virtualLabCapabilitySpec = await generateVirtualLabCapabilitySpecNode({
    experimentType,
    learningGoal,
    studentLevel,
    labAffordanceManifest: labManifest,
    refreshNonce,
    forceRefresh: refreshCapabilitySpace
  });

  const modelInput = {
    experimentType,
    learningGoal,
    studentLevel,
    experimentSchema: MIRROR_SCHEMA,
    labAffordanceManifest: labManifest,
    virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
    platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
    capabilityGenerationInstruction: "virtualLabCapabilitySpec.supportedStudentActions 是本轮由大模型根据 labAffordanceManifest 生成的能力空间，不是固定任务模板。",
    designPurpose: "第一步只做实验核心科学概念提取，不设计任务，不设计器材。",
    expectedUse: "输出会作为下一步实验任务设计的唯一概念依据。"
  };

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      temperature: 0.45,
      messages: [
        {
          role: "system",
          content: [
            "你是科学教育课程分析助手。",
            "任务：查阅并综合教科书层面的科学知识，提取该实验要求学生掌握的核心科学概念。",
            "本步只输出概念结构，不要设计实验任务，不要列器材。",
            "每个概念必须说明：概念名称、教科书式定义、学生应掌握什么、关键变量、变量关系、教科书可观察指标、平台支持的外显指标、平台暂不支持的指标、常见误解。",
            "概念之间要有依赖关系，例如：先理解反射，再理解虚像位置；先理解物距像距，再理解空间对称。",
            "必须读取 virtualLabCapabilitySpec：核心概念保持科学完整，但 platformSupportedIndicators 只能写当前虚拟实验室可操作或可视化辅助能外显的证据。",
            "如果某个教科书指标当前平台不支持，例如改变观察者位置、转动镜面等，只能写入 platformUnsupportedIndicators，不能当作后续任务依据。",
            "所有内容中文、短句、准确。不要使用 markdown。",
            'JSON 格式：{"experimentTitle":"...","coreConcepts":[{"id":"concept_1","name":"...","definition":"...","studentShouldMaster":"...","variables":["..."],"relations":["..."],"textbookObservableIndicators":["..."],"platformSupportedIndicators":["..."],"platformUnsupportedIndicators":["..."],"observableIndicators":["..."],"commonMisconceptions":["..."]}],"conceptDependencies":[{"from":"concept_1","to":"concept_2","reason":"..."}],"teacherReviewFocus":"..."}'
          ].join("\n")
        },
        { role: "user", content: JSON.stringify(modelInput) }
      ]
    });

    const raw = completion.choices?.[0]?.message?.content || "";
    console.log("\n===== EXTRACT CORE CONCEPTS RAW RESPONSE =====");
    console.log(raw);
    console.log("=============================================\n");

    const parsed = safeJsonParse(raw, null);
    const coreConcepts = normalizeCoreConcepts(parsed?.coreConcepts || []);

    if (!parsed || coreConcepts.length === 0) {
      return res.status(502).json({
        ok: false,
        error: "Model returned incomplete core concepts."
      });
    }

    const strategy = normalizeConceptStrategy({
      experimentTitle: parsed.experimentTitle || MIRROR_SCHEMA.title,
      coreConcept: conceptCoreTextFromConcepts(coreConcepts),
      conceptReasoning: conceptReasoningTextFromConcepts(coreConcepts),
      coreConcepts,
      conceptDependencies: Array.isArray(parsed.conceptDependencies) ? parsed.conceptDependencies : [],
      teacherReviewFocus: parsed.teacherReviewFocus || "请检查概念是否覆盖知识点、变量关系和常见误解。",
      virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
      platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
      materials: [],
      externalizationTasks: [],
      pipelinePhase: "concepts",
      phaseStatus: { concepts: true, relationships: false, tasks: false, materials: false }
    }, experimentType, learningGoal);

    res.json({ ok: true, source: "openai-chat-completions", strategy });
  } catch (error) {
    console.error("[extract-core-concepts error]", error);
    res.status(500).json({ ok: false, error: "Failed to extract core concepts.", detail: error.message });
  }
});

app.post("/api/design-task-relationships", async (req, res) => {
  const {
    experimentType = "plane_mirror",
    learningGoal = "帮助学生理解平面镜成像规律",
    studentLevel = "junior_high",
    conceptStrategy: rawConceptStrategy = null,
    labAffordanceManifest = null,
    refreshNonce = ""
  } = req.body || {};

  const previous = normalizeConceptStrategy(rawConceptStrategy || {}, experimentType, learningGoal);
  const coreConcepts = normalizeCoreConcepts(previous.coreConcepts || []);

  if (!coreConcepts.length) {
    return res.status(400).json({ ok: false, error: "请先提取实验核心科学概念，再生成任务关系图。" });
  }

  if (!client) {
    return res.status(503).json({
      ok: false,
      error: "OPENAI_API_KEY is not configured. Task relationships must be generated by the model."
    });
  }

  const labManifest = getLabAffordanceManifest(experimentType, labAffordanceManifest);
  const virtualLabCapabilitySpec = await generateVirtualLabCapabilitySpecNode({
    experimentType,
    learningGoal,
    studentLevel,
    conceptStrategy: previous,
    labAffordanceManifest: labManifest,
    refreshNonce,
    forceRefresh: !isModelGeneratedCapabilitySpec(previous.virtualLabCapabilitySpec)
  });

	  const modelInput = {
	    experimentType,
	    learningGoal,
	    studentLevel,
	    experimentSchema: MIRROR_SCHEMA,
      labAffordanceManifest: labManifest,
      virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
      platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
      capabilityGenerationInstruction: "supportedStudentActions 由大模型根据 labAffordanceManifest 动态生成；请基于能力空间组合任务，不要把它当成固定任务模板。",
	    coreConcepts,
	    conceptDependencies: previous.conceptDependencies || [],
	    referenceThinking: {
	      source: "BSCS 5E Instructional Model",
	      useInThisStep: [
	        "Engage：先暴露学生已有经验和初始想法。",
	        "Explore：给学生共同的具体经验，用观察或初步检验形成可讨论现象。",
	        "Explain：把探索经验指向关键概念和规律表达。",
	        "Elaborate：把已形成的解释迁移到相近新情境。",
	        "Evaluate：检查学生能否用证据说明和修正理解。"
	      ]
	    },
			    designPrinciple: [
			      "本步发生在详细任务设计之前。",
			      "这里只生成探究流程图的数据，不写详细操作步骤，不设计器材，不展开证据清单。",
			      "遵循顶层设计：先从最终核心目标倒推任务结构，再考虑任务之间如何互相约束，最后才进入操作细节。",
				      "任务节点是流程图核心，每个节点必须是学生要做的具体实验行为，不能是抽象认知标签。",
				      "每个任务 title 必须符合固定格式：学生动作 + 实验对象/观察对象 + 观察、比较或测量目标。",
				      "任务 title 必须用动作表达，动作空间由 virtualLabCapabilitySpec.supportedStudentActions 给出；这些 supportedStudentActions 是大模型根据 labAffordanceManifest 动态生成的能力空间，不是固定任务清单。",
				      "合格 title 必须同时包含动作词和对象词，并且能追溯到 labAffordanceManifest 中存在的对象、状态或可视化辅助。",
					      "禁止生成 virtualLabCapabilitySpec.unsupportedStudentActions 中的平台不支持行为；如果真实课堂中常用但平台不支持，应改为平台支持的可视化辅助或记录解释任务。",
				      "禁止把任务 title 写成：暴露初始判断、观察共同现象、建构解释、概括规律、形成认知冲突等抽象词。",
				      "每个节点除 title 和 coreContent 外，还要给 roleType 和 conceptFocus：roleType 只能是 显化、帮助显化、迁移应用、反馈修正；conceptFocus 必须写核心科学概念名称，优先从 coreConcepts 的 name/definition 中抽取，如 光的反射、虚像、像与物关于镜面对称、物距等于像距。",
				      "conceptFocus 禁止写成现象或判断标准，例如：看到镜中像、像的位置判断标准、记录观察结果、帮助比较等都不合格。",
				      "任务 title 必须严谨：只描述学生真实可执行的实验行为，不得把错误结论写进标题，不得把物理概念写错。",
				      "任务数量保持 3-4 个，最多 5 个。",
				      "边数量保持 3-7 条，最多 8 条。",
				      "任务关系不是只能顺序推进。允许一个任务同时影响多个后续任务，允许后段任务反馈修正前面任务的解释或证据标准。",
			      "每条边只保留 title 和 coreContent，用来表示任务间的推动、解释、迁移、总结或反馈关系。",
			      "所有给教师看的正文里不要出现 task_1、task_2、_1、_2 这类编号；如需指代，请写“任务一、任务二”。",
			      "taskRelationshipRationale 必须总结所有任务关系，例如：先通过某任务形成共同现象，再由某任务建立证据，最后用某任务迁移或反馈修正。",
			      "参考 BSCS 5E 的思想作为内在生成依据：暴露已有想法、共同探索经验、解释建构、迁移/评价，但不要把 5E 名词直接当流程图内容。",
			      "不要写长段落。节点 coreContent 不超过 45 个汉字，边 coreContent 不超过 45 个汉字。"
			    ]
			  };

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
	      temperature: 0.58,
	      messages: [
	        {
	          role: "system",
			          content: [
			            "你是科学探究流程图设计助手。",
			            "你的任务是在详细任务设计之前，生成一个 inquiry flow diagram 的结构化数据。",
			            "不要生成任务详情卡，不要生成模式选择卡，不要照抄示意图。",
			            "请按顶层设计思考：战略层=最终核心概念目标；战术层=3-5 个任务节点构成的关系图；操作层=暂时不生成。",
				            "流程图中的任务节点必须是具体学生行为。title 必须像真实任务名称，而不是认知过程名称。",
				            "title 必须同时包含学生动作和实验对象/观察对象，格式为：动作 + 对象 + 观察/比较/测量目标。",
				            "title 必须由你根据本轮 virtualLabCapabilitySpec.supportedStudentActions 自行生成，不要照抄固定示例；允许在平台真实 affordance 范围内改变任务顺序和认知切入点。",
				            "坏的 title 类型：要求学生移动观察者、改变现实观察位置、转动镜面或离开界面的任务。这类任务如果平台没有对应变量就不能生成。",
				            "坏的 title 示例：暴露判断、共同观察、建构解释、概括规律、形成冲突。不要这样写。",
				            "每个节点输出 title、coreContent、roleType、conceptFocus、conceptIds。roleType 只能是 显化、帮助显化、迁移应用、反馈修正。",
				            "conceptFocus 必须是该任务显化的核心科学概念名称，优先使用 coreConcepts 中已有概念名；不要写观察现象、判断标准、任务目的或学生行为。",
				            "合格 conceptFocus 示例：光的反射、虚像、像与物关于镜面对称、物距等于像距、像与物大小相等。",
				            "不合格 conceptFocus 示例：看到镜中像、像的位置判断标准、移动观察、记录结果、判断能否接住像。",
				            "如果任务直接让学生观察/测量/比较某个核心概念，roleType 写 显化；如果任务为后续显化提供观察基础或判断标准，写 帮助显化。",
				            "关系边也只输出 title 和 coreContent。title 是箭头标签，coreContent 是这条关系如何影响目标任务。",
				            "relationType 只能使用这些科学探究词：推动、解释、迁移、总结、反馈。不要使用递进、汇合、分叉、影响。",
				            "必须生成非线性关系的可能性：如果合理，可以让 task_1 同时指向 task_2 和 task_3，也可以让 task_4 反馈到 task_1 或 task_2。",
				            "边数量控制在 3-7 条，最多 8 条；只保留对顶层设计最关键的关系，不要把所有任务两两相连。",
				            "不要为了非线性而乱连。每条边都必须说明清楚：源任务的产出怎样成为目标任务的前提、冲突、评价标准或修正依据。",
				            "所有可见文字中不要出现 task_1、task_2、_1、_2；如果要指任务，请写任务一、任务二。",
				            "taskRelationshipRationale 要概括所有任务的整体关系，不要只写一句空泛原则。",
			            "必须体现 BSCS 5E 报告的思想，但只作为隐性设计逻辑：由已有想法到共同经验，再到解释建构和迁移评价。",
			            "不要写具体实验步骤，不要进入详细任务设计；但必须使用 virtualLabCapabilitySpec 判断任务是否能在当前平台执行。",
			            "所有内容中文、短句、准确。只返回 JSON，不要 markdown。",
			            'JSON 格式：{"taskRelationshipGraph":{"learningGoal":"...","nodes":[{"id":"task_1","title":"移动蜡烛观察镜中像的位置变化","coreContent":"观察物体移动时像的位置如何对应变化。","roleType":"显化","conceptFocus":"像与物关于镜面对称","conceptIds":["concept_1"]}],"edges":[{"from":"task_1","to":"task_2","title":"推动观察焦点","coreContent":"前一任务发现像会随物体变化，推动下一任务比较哪些量保持对应。","relationType":"推动"}]},"taskRelationshipRationale":"一句话说明该图如何从顶层目标倒推任务关系","teacherReviewFocus":"..."}'
			          ].join("\n")
			        },
        { role: "user", content: JSON.stringify(modelInput) }
      ]
    });

    const raw = completion.choices?.[0]?.message?.content || "";
    console.log("\n===== DESIGN TASK RELATIONSHIPS RAW RESPONSE =====");
    console.log(raw);
    console.log("=================================================\n");

    let parsed = safeJsonParse(raw, null);
    let taskRelationshipGraph = normalizeTaskRelationshipGraph(parsed?.taskRelationshipGraph || parsed || {});

    let graphIssues = taskGraphValidationIssues(taskRelationshipGraph, experimentType, virtualLabCapabilitySpec);
    if (parsed && taskRelationshipGraph.nodes.length && graphIssues.length) {
      const repairCompletion = await client.chat.completions.create({
        model: MODEL,
        temperature: 0.35,
        messages: [
          {
            role: "system",
            content: [
              "你需要修正一个不合格的科学探究任务关系图。",
              "原图的问题是：任务节点标题仍是抽象认知标签，而不是学生实际要做的实验任务。",
              "请保留原来的核心概念和任务关系思想，但把每个节点改写成具体学生行为任务。",
              "每个任务 title 必须同时包含学生动作和实验对象/观察对象。",
              "title 固定格式：学生动作 + 实验对象/观察对象 + 观察、比较或测量目标。",
              "任务 title 必须包含具体动作和实验对象，但必须来自 virtualLabCapabilitySpec.supportedStudentActions；例如移动物体、比较物距像距、打开光路提示、用白纸或验证物体作参照、记录解释。",
              "禁止生成 virtualLabCapabilitySpec.unsupportedStudentActions 中的平台不支持行为，尤其不能生成改变观察位置、转动镜面、现实中走动等任务。",
              "禁止使用这些抽象标题：暴露已有判断、建立共同观察、提炼位置规律、解释像的本质、迁移并检验判断。",
              "conceptFocus 必须改为核心科学概念名称，优先从 coreConcepts 中选择；禁止写成观察现象、任务目的或判断标准。",
              "合格 conceptFocus 示例：光的反射、虚像、像与物关于镜面对称、物距等于像距、像与物大小相等。",
              "不要使用下划线编号，不要在正文中写 task_1、task_2、_1、_2。",
              "taskRelationshipRationale 必须用一句话概括所有任务之间的总体关系。",
              "只返回 JSON，不要 markdown。",
              'JSON 格式：{"taskRelationshipGraph":{"learningGoal":"...","nodes":[{"id":"task_1","title":"...","coreContent":"...","roleType":"显化/帮助显化/迁移应用/反馈修正","conceptFocus":"...","conceptIds":["concept_1"]}],"edges":[{"from":"task_1","to":"task_2","title":"...","coreContent":"...","relationType":"推动/解释/迁移/总结/反馈"}]},"taskRelationshipRationale":"...","teacherReviewFocus":"..."}'
            ].join("\n")
          },
          {
            role: "user",
            content: JSON.stringify({
              coreConcepts,
              invalidGraph: taskRelationshipGraph,
              validationIssues: graphIssues,
              labAffordanceManifest: labManifest,
              virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
              platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
              invalidRationale: parsed.taskRelationshipRationale || "",
              instruction: "请把抽象任务节点改写为具体学生实验任务。"
            })
          }
        ]
      });
      const repairRaw = repairCompletion.choices?.[0]?.message?.content || "";
      console.log("\n===== REPAIR TASK RELATIONSHIPS RAW RESPONSE =====");
      console.log(repairRaw);
      console.log("=================================================\n");
      const repaired = safeJsonParse(repairRaw, null);
      if (repaired) {
        parsed = repaired;
        taskRelationshipGraph = normalizeTaskRelationshipGraph(repaired?.taskRelationshipGraph || repaired || {});
        graphIssues = taskGraphValidationIssues(taskRelationshipGraph, experimentType, virtualLabCapabilitySpec);
      }
    }

    if (!parsed || taskRelationshipGraph.nodes.length === 0) {
      return res.status(502).json({
        ok: false,
        error: "Model returned incomplete task relationship graph."
      });
    }

    graphIssues = taskGraphValidationIssues(taskRelationshipGraph, experimentType, virtualLabCapabilitySpec);
    if (graphIssues.length) {
      return res.status(502).json({
        ok: false,
        error: `模型返回的任务仍然偏抽象，请重新生成逻辑图。要求任务标题必须是学生具体实验行为。问题：${graphIssues.slice(0, 3).join("；")}`
      });
    }

    const strategy = normalizeConceptStrategy({
      ...previous,
      taskRelationshipGraph,
      taskRelationshipRationale: parsed.taskRelationshipRationale || "",
      externalizationTasks: [],
      keyOperations: [],
      observableEvidence: [],
      externalizationMechanism: "",
      taskDependencies: [],
      materials: [],
      materialRegistry: [],
      teacherReviewFocus: parsed.teacherReviewFocus || "请检查任务之间是否有明确前后依赖与证据承接，并确认所有任务都能在当前虚拟实验室执行。",
      virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
      platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
      pipelinePhase: "relationships",
      phaseStatus: { concepts: true, relationships: true, tasks: false, materials: false }
    }, experimentType, learningGoal);

    res.json({ ok: true, source: "openai-chat-completions", strategy });
  } catch (error) {
    console.error("[design-task-relationships error]", error);
    res.status(500).json({ ok: false, error: "Failed to design task relationships.", detail: error.message });
  }
});

app.post("/api/design-concept-tasks", async (req, res) => {
  const {
    experimentType = "plane_mirror",
    learningGoal = "帮助学生理解平面镜成像规律",
    studentLevel = "junior_high",
    conceptStrategy: rawConceptStrategy = null,
    labAffordanceManifest = null,
    refreshNonce = ""
  } = req.body || {};

  const previous = normalizeConceptStrategy(rawConceptStrategy || {}, experimentType, learningGoal);
  const coreConcepts = normalizeCoreConcepts(previous.coreConcepts || []);
  const taskRelationshipGraph = normalizeTaskRelationshipGraph(previous.taskRelationshipGraph || {});

  if (!coreConcepts.length) {
    return res.status(400).json({ ok: false, error: "请先提取实验核心科学概念，再设计实验任务。" });
  }

  if (!taskRelationshipGraph.nodes.length) {
    return res.status(400).json({ ok: false, error: "请先生成任务关系图，再进入详细任务设计。" });
  }

  if (!client) {
    return res.status(503).json({
      ok: false,
      error: "OPENAI_API_KEY is not configured. Concept tasks must be generated by the model."
    });
  }

  const labManifest = getLabAffordanceManifest(experimentType, labAffordanceManifest);
  const virtualLabCapabilitySpec = await generateVirtualLabCapabilitySpecNode({
    experimentType,
    learningGoal,
    studentLevel,
    conceptStrategy: previous,
    labAffordanceManifest: labManifest,
    refreshNonce,
    forceRefresh: !isModelGeneratedCapabilitySpec(previous.virtualLabCapabilitySpec)
  });

  const modelInput = {
    experimentType,
    learningGoal,
    studentLevel,
    experimentSchema: MIRROR_SCHEMA,
    labAffordanceManifest: labManifest,
    virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
    platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
    capabilityGenerationInstruction: "supportedStudentActions 由大模型根据 labAffordanceManifest 动态生成；详细任务可组合这些能力，但不得发明 manifest 中没有的前端对象或控件。",
    coreConcepts,
    conceptDependencies: previous.conceptDependencies || [],
    taskRelationshipGraph,
    taskRelationshipRationale: previous.taskRelationshipRationale || "",
	    designPrinciple: [
	      "本步只设计用于外显科学概念的实验任务，不最终设计器材。",
	      "你必须严格依据 taskRelationshipGraph 展开详细任务；不能新增无关任务，不能改变任务节点和边关系。",
	      "externalizationTasks 的 id 和 taskTitle 必须尽量沿用 taskRelationshipGraph.nodes。",
	      "taskTitle 必须是具体学生行为任务，并且要能追溯到本轮 virtualLabCapabilitySpec.supportedStudentActions；这些能力由大模型根据 labAffordanceManifest 生成，不是固定模板。",
	      "不要把任务标题写成抽象认知标签，例如：暴露判断、建构解释、概括规律。",
	      "任务标题和步骤必须物理严谨，不得把待验证的结论写死，不得暗示错误结论。",
	      "平面镜成像的严谨表述应围绕：像为虚像、像与物关于镜面对称、物距等于像距、像与物大小相等、物体移动时像按对称关系对应移动。",
	      "每个任务必须明确服务哪些核心概念。",
	      "每个任务在前端只展示标题和操作步骤；其他字段只用于后续生成器材与路线，不要写成长段说明。",
	      "每个任务必须简短说明意图、预期产出、会如何通过关系图中的边影响其他任务。",
	      "任务之间不一定是线性顺序：一个任务可以影响多个任务，后续任务也可以反馈修正前面任务的解释或评价标准。",
	      "任务之间必须形成依赖：源任务的观察/结论要成为目标任务的输入、冲突、评价标准或修正依据。",
	      "任务步骤必须是学生可以在当前虚拟实验室完成的具体动作。",
              "禁止把 virtualLabCapabilitySpec.unsupportedStudentActions 中的平台不支持行为写进任务标题或步骤。"
	    ]
	  };

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      temperature: 0.62,
      messages: [
        {
          role: "system",
          content: [
            "你是科学探究任务设计助手。",
	            "你必须基于已经确认的核心科学概念设计任务链。",
	            "输入中已经有 taskRelationshipGraph，它是教师在详细任务设计前确认的任务关系图。",
	            "你必须把关系图中的节点展开成详细任务步骤；不能跳过节点，也不能改变任务之间的依赖逻辑。",
	            "如果关系图存在推动、解释、迁移、总结或反馈关系，详细任务设计也必须保留这些关系。",
	            "每个任务的 impactOnNext 必须引用关系图边中的 title/coreContent、influence 或 usesPreviousOutput。",
            "不能重新发明概念；任务必须引用输入中的 concept id。",
            "每个任务都要显式说明：此任务用于显化哪个概念；学生完成后得到什么结论；这个结论会如何约束或影响后续任务。",
            "任务标题和步骤都必须是学生可执行的具体行为，优先组合本轮 virtualLabCapabilitySpec.supportedStudentActions 中的能力；不要照抄固定任务顺序。",
            "禁止生成 current virtual lab 不支持的行为，例如改变观察位置、转动镜面、现实中走动。",
            "任务标题不能直接替学生下结论，只能描述待完成的实验行为；结论放在 expectedOutput。",
            "平面镜任务不得写成“接到真实像”“证明像在镜面上”等错误表述；应通过观察和测量让学生得出虚像、对称、物距等于像距等结论。",
            "任务步骤只保留学生实际操作，每个任务 2-4 步，不要写长篇解释。",
            "steps 数组中的每一项不要自带序号，不要写 1.、2.、步骤一；前端会统一编号。",
            "步骤内容必须由你根据 taskRelationshipGraph 和本轮能力空间生成；可以换认知切入点、换证据组织方式，但不能发明平台没有的交互。",
            "任务设计要符合顶层原则：概念 -> 变量 -> 可观察证据 -> 学生结论 -> 后续依赖。",
            "暂时不要给出具体器材名称，只写需要的材料功能，例如：可移动参照物、距离测量工具、可尝试承接像的屏幕、光路可视化辅助。",
            "所有内容中文、短句、准确。只返回 JSON，不要 markdown。",
            'JSON 格式：{"externalizationTasks":[{"id":"task_1","taskTitle":"...","conceptIds":["concept_1"],"purpose":"...","intention":"...","steps":["将蜡烛向镜面移动一小段","观察镜中像是否同步移动"],"expectedOutput":"...","evidenceToCollect":["..."],"requiredMaterialFunctions":["..."],"impactOnNext":"..."}],"taskDependencies":[{"from":"task_1","to":"task_2","dependsOnOutput":"..."}],"teacherReviewFocus":"..."}'
          ].join("\n")
        },
        { role: "user", content: JSON.stringify(modelInput) }
      ]
    });

    const raw = completion.choices?.[0]?.message?.content || "";
    console.log("\n===== DESIGN CONCEPT TASKS RAW RESPONSE =====");
    console.log(raw);
    console.log("===========================================\n");

    const parsed = safeJsonParse(raw, null);
    const taskCandidates =
      parsed?.externalizationTasks ||
      parsed?.tasks ||
      parsed?.detailedTasks ||
      parsed?.conceptTasks ||
      parsed?.taskDesigns ||
      [];
    let externalizationTasks = normalizeExternalizationTasks(taskCandidates, []);
    const usedTaskFallback = !externalizationTasks.length;

    if (usedTaskFallback) {
      externalizationTasks = normalizeExternalizationTasks(
        fallbackTasksFromRelationshipGraph(taskRelationshipGraph),
        []
      );
    }

    if (externalizationTasks.length === 0) {
      return res.status(502).json({
        ok: false,
        error: "Model returned incomplete concept tasks."
      });
    }

    let taskCapabilityIssues = externalizationTaskValidationIssues(externalizationTasks, experimentType, virtualLabCapabilitySpec);
    if (parsed && externalizationTasks.length && taskCapabilityIssues.length) {
      const repairCompletion = await client.chat.completions.create({
        model: MODEL,
        temperature: 0.35,
        messages: [
          {
            role: "system",
            content: [
              "你需要修正一组不符合当前虚拟实验室能力的实验任务。",
              "不要改变任务关系图中的核心概念和依赖逻辑，但必须把任务标题、步骤、证据改写为平台可执行版本。",
              "必须读取 virtualLabCapabilitySpec.supportedStudentActions，只能使用其中支持的学生操作、观察和可视化辅助。",
              "禁止使用 virtualLabCapabilitySpec.unsupportedStudentActions 中的平台不支持行为，例如改变观察位置、转动镜面、现实中走动。",
              "如果原任务依赖平台不支持行为，请用平台支持的可视化辅助、记录解释或可操作证据替代。",
              "所有内容中文、短句、准确。只返回 JSON，不要 markdown。",
              'JSON 格式：{"externalizationTasks":[{"id":"task_1","taskTitle":"...","conceptIds":["concept_1"],"purpose":"...","intention":"...","steps":["..."],"expectedOutput":"...","evidenceToCollect":["..."],"requiredMaterialFunctions":["..."],"impactOnNext":"..."}],"taskDependencies":[{"from":"task_1","to":"task_2","dependsOnOutput":"..."}],"teacherReviewFocus":"..."}'
            ].join("\n")
          },
          {
            role: "user",
            content: JSON.stringify({
              coreConcepts,
              taskRelationshipGraph,
              invalidTasks: externalizationTasks,
              validationIssues: taskCapabilityIssues,
              labAffordanceManifest: labManifest,
              virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
              platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
              instruction: "请把所有任务修正为当前虚拟实验室真实支持的任务。"
            })
          }
        ]
      });
      const repairRaw = repairCompletion.choices?.[0]?.message?.content || "";
      console.log("\n===== REPAIR CONCEPT TASKS RAW RESPONSE =====");
      console.log(repairRaw);
      console.log("============================================\n");
      const repaired = safeJsonParse(repairRaw, null);
      const repairedTasks = normalizeExternalizationTasks(repaired?.externalizationTasks || repaired?.tasks || [], []);
      if (repairedTasks.length) {
        externalizationTasks = repairedTasks;
        taskCapabilityIssues = externalizationTaskValidationIssues(externalizationTasks, experimentType, virtualLabCapabilitySpec);
        if (repaired?.taskDependencies?.length) parsed.taskDependencies = repaired.taskDependencies;
        if (repaired?.teacherReviewFocus) parsed.teacherReviewFocus = repaired.teacherReviewFocus;
      }
    }

    taskCapabilityIssues = externalizationTaskValidationIssues(externalizationTasks, experimentType, virtualLabCapabilitySpec);
    if (taskCapabilityIssues.length) {
      return res.status(502).json({
        ok: false,
        error: `模型返回的详细任务仍然不符合当前虚拟实验室能力，请重新生成。问题：${taskCapabilityIssues.slice(0, 3).join("；")}`
      });
    }

    const taskDependencies = Array.isArray(parsed?.taskDependencies) && parsed.taskDependencies.length
      ? parsed.taskDependencies
      : fallbackDependenciesFromRelationshipGraph(taskRelationshipGraph);

    const strategy = normalizeConceptStrategy({
      ...previous,
      externalizationTasks,
      keyOperations: externalizationTasks.flatMap((task) => task.steps || []),
      observableEvidence: externalizationTasks.flatMap((task) => task.evidenceToCollect || []).filter(Boolean),
      externalizationMechanism: externalizationTasks.map((task) => `${task.taskTitle}：${task.intention}`).join("；"),
      taskDependencies,
      teacherReviewFocus: parsed?.teacherReviewFocus || (usedTaskFallback
        ? "模型未返回完整详细任务，系统已根据任务关系图生成可编辑任务草稿。"
        : "请检查任务是否逐步引用前一步结论，并确认任务都能在当前虚拟实验室执行。"),
      virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
      platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
      pipelinePhase: "tasks",
      phaseStatus: { concepts: true, relationships: true, tasks: true, materials: false }
    }, experimentType, learningGoal);

    res.json({ ok: true, source: "openai-chat-completions", strategy });
  } catch (error) {
    console.error("[design-concept-tasks error]", error);
    res.status(500).json({ ok: false, error: "Failed to design concept tasks.", detail: error.message });
  }
});

app.post("/api/generate-concept-materials", async (req, res) => {
  const {
    experimentType = "plane_mirror",
    learningGoal = "帮助学生理解平面镜成像规律",
    studentLevel = "junior_high",
    conceptStrategy: rawConceptStrategy = null,
    labAffordanceManifest = null,
    refreshNonce = ""
  } = req.body || {};

  const previous = normalizeConceptStrategy(rawConceptStrategy || {}, experimentType, learningGoal);
  const coreConcepts = normalizeCoreConcepts(previous.coreConcepts || []);
  const tasks = normalizeExternalizationTasks(previous.externalizationTasks || []);

  if (!coreConcepts.length || !tasks.length) {
    return res.status(400).json({ ok: false, error: "请先完成核心概念提取和实验任务设计，再生成器材。" });
  }

  if (!client) {
    return res.status(503).json({
      ok: false,
      error: "OPENAI_API_KEY is not configured. Materials must be generated by the model."
    });
  }

  const labManifest = getLabAffordanceManifest(experimentType, labAffordanceManifest);
  const virtualLabCapabilitySpec = await generateVirtualLabCapabilitySpecNode({
    experimentType,
    learningGoal,
    studentLevel,
    conceptStrategy: previous,
    labAffordanceManifest: labManifest,
    refreshNonce,
    forceRefresh: !isModelGeneratedCapabilitySpec(previous.virtualLabCapabilitySpec)
  });

  const modelInput = {
    experimentType,
    learningGoal,
    studentLevel,
    experimentSchema: MIRROR_SCHEMA,
    labAffordanceManifest: labManifest,
    virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
    platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
    capabilityGenerationInstruction: "器材生成应读取由大模型根据 affordance 生成的 supportedStudentActions；不得补充 manifest 中没有的交互能力。",
    coreConcepts,
    externalizationTasks: tasks,
    designPrinciple: [
      "本步只把任务需要的材料功能转化为具体器材。",
      "器材不是装饰，而是认知工具：必须说明它支持哪种观察、测量、比较或模型外显。",
      "器材必须同时是物理对象：必须说明它是否固定、是否可拖动、是否会遮挡视线、是否能承接真实像、是否能测量距离。",
      "任何实验现象必须符合教材和真实物理规律。不能为了教学方便生成错误现象。",
      "只输出学生会亲自使用的核心器材，3-4 件即可，最多 5 件。",
      "不要输出记录板、预测板、模型板、探针、参照物标尺、系统按钮、辅助面板等抽象支架。",
      "平面镜实验优先考虑：平面镜、蜡烛或可移动物体、白纸、刻度尺；需要比较大小时再加入不同大小物体。",
      "每个器材必须说明学生如何使用它来外显哪个核心科学概念。",
      "role 写该器材表现的科学概念，例如：表现虚像、平面镜成像的对称性。",
      "affordance 写具体操作，例如：显示物与像的对称关系和垂直距离关系。",
      "器材设计必须服务任务链，不允许加入与任务无关的器材。",
      "器材和交互能力必须匹配 virtualLabCapabilitySpec.supportedStudentActions，不得补充平台不支持的新交互。"
    ],
    experimentPhysicsSpec: experimentPhysicsSpecForStrategy(previous, experimentType)
  };

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      temperature: 0.58,
      messages: [
        {
          role: "system",
          content: [
            "你是虚拟科学实验器材设计助手。",
            "你必须基于核心概念和任务链设计具体器材。",
            "不要重新设计概念或任务；只能为任务匹配器材和交互能力。",
            "必须读取 virtualLabCapabilitySpec：只能为当前平台支持的任务匹配器材，不能新增观察者移动、镜面旋转等平台不支持交互。",
            "只保留学生实际会操作或观察的核心实验器材，3-4 件即可，最多 5 件。",
            "禁止输出抽象支架或重复器材，例如：记录板、预测板、模型板、镜后验证探针、镜后参照物标尺、任务卡片、系统面板。",
            "每个器材必须写清楚：名称、作用、交互方式、在哪些任务出现、支持哪些证据、抓取哪些概念。",
            "每个器材必须写清楚 physicalBehavior：mobility, draggable, blocksLineOfSight, canReceiveRealImage, canMeasureDistance, canGenerateImage, phenomenonRules。",
            "physicalBehavior 必须服从 experimentPhysicsSpec。平面镜实验中，白纸可以遮挡镜中像所在视觉区域，但不能承接或形成真实像；刻度尺只作为 A-B 距离读数工具，不能接像，也不应参与接像失败反馈；辅助线和光路提示不能改变物理现象。",
            "如果某个任务需要验证‘像能否被接住’，应使用白纸作为检验工具，但结论必须是白纸上不能形成清晰真实像。",
            "role 写“表现的概念”，例如：虚像、平面镜成像的对称性。",
            "affordance 写“操作”，例如：显示物与像的对称关系和垂直距离关系。",
            "materialRegistry 是完整器材注册表，不代表实验开始后全部出现；每个器材必须通过 appearsInTaskIds 和 updatedTasks.requiredMaterials 绑定到具体任务。",
            "除平面镜和镜前可移动物体外，白纸、刻度尺、不同大小物体等辅助器材 visibleByDefault 必须为 false，只能在对应任务阶段由 requiredMaterials 激活。",
            "交互方式只能使用这些中文短语中的若干项：固定、拖动、测量、显示辅助线、显示光路、输入解释、比较。",
            "所有内容中文、短句、准确。只返回 JSON，不要 markdown。",
            'JSON 格式：{"materialRegistry":[{"id":"material_1","name":"...","role":"...","affordance":"...","interactions":["拖动"],"appearsInTaskIds":["task_1"],"capturesConceptIds":["concept_1"],"evidenceSupported":["..."],"visibleByDefault":false,"physicalBehavior":{"mobility":"movable","draggable":true,"blocksLineOfSight":true,"canReceiveRealImage":false,"canMeasureDistance":false,"canGenerateImage":false,"phenomenonRules":["..."]}}],"updatedTasks":[{"id":"task_1","requiredMaterials":["material_1"]}],"teacherReviewFocus":"..."}'
          ].join("\n")
        },
        { role: "user", content: JSON.stringify(modelInput) }
      ]
    });

    const raw = completion.choices?.[0]?.message?.content || "";
    console.log("\n===== GENERATE CONCEPT MATERIALS RAW RESPONSE =====");
    console.log(raw);
    console.log("=================================================\n");

    const parsed = safeJsonParse(raw, null);
    const materialCandidates =
      parsed?.materialRegistry ||
      parsed?.materials ||
      parsed?.materialList ||
      parsed?.equipment ||
      parsed?.apparatus ||
      [];
    const normalizedMaterialCandidates = normalizeMaterialRegistry(materialCandidates);
    let usedMaterialFallback = !normalizedMaterialCandidates.length;
    let materialRegistry = simplifyCoreStudentMaterials(
      usedMaterialFallback ? fallbackMaterialRegistryFromTasks(tasks) : normalizedMaterialCandidates,
      tasks
    );

    if (materialRegistry.length === 0) {
      materialRegistry = simplifyCoreStudentMaterials(lastResortMaterialRegistry(tasks), tasks);
      usedMaterialFallback = true;
    }

    const mergedTasks = mergeTaskRequiredMaterials(
      tasks,
      materialRegistry,
      Array.isArray(parsed?.updatedTasks) ? parsed.updatedTasks : []
    );

    const strategy = normalizeConceptStrategy({
      ...previous,
      externalizationTasks: mergedTasks,
      materialRegistry,
      materials: materialNamesFromRegistry(materialRegistry),
      teacherReviewFocus: parsed?.teacherReviewFocus || (usedMaterialFallback
        ? "模型未返回完整器材表，系统已根据任务材料功能生成可编辑器材草稿。"
        : "请检查器材是否服务任务证据，而不是固定装饰。"),
      pipelinePhase: "materials",
      phaseStatus: { concepts: true, relationships: true, tasks: true, materials: true }
    }, experimentType, learningGoal);

    res.json({ ok: true, source: "openai-chat-completions", strategy });
  } catch (error) {
    console.error("[generate-concept-materials error]", error);
    res.status(500).json({ ok: false, error: "Failed to generate concept materials.", detail: error.message });
  }
});

app.post("/api/create-concept-strategy", async (req, res) => {
  const {
    experimentType = "plane_mirror",
    learningGoal = "帮助学生理解平面镜成像规律",
    studentLevel = "junior_high",
    teacherHint = "",
    refreshConceptStrategy = false,
    previousConceptStrategy = null,
    refreshNonce = "",
    labAffordanceManifest = null
  } = req.body || {};

  if (!client) {
    return res.status(503).json({
      ok: false,
      error: "OPENAI_API_KEY is not configured. Concept mechanism must be generated by the model, not by default content."
    });
  }

  const labManifest = getLabAffordanceManifest(experimentType, labAffordanceManifest);
  const virtualLabCapabilitySpec = await generateVirtualLabCapabilitySpecNode({
    experimentType,
    learningGoal,
    studentLevel,
    conceptStrategy: previousConceptStrategy,
    labAffordanceManifest: labManifest,
    refreshNonce,
    forceRefresh: refreshConceptStrategy || !isModelGeneratedCapabilitySpec(previousConceptStrategy?.virtualLabCapabilitySpec)
  });

  const modelInput = {
    experimentType,
    learningGoal,
    studentLevel,
    teacherHint,
    refreshConceptStrategy,
    refreshNonce,
    previousConceptStrategy: refreshConceptStrategy ? previousConceptStrategy : null,
    experimentSchema: MIRROR_SCHEMA,
    labAffordanceManifest: labManifest,
    virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
    platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec),
    capabilityGenerationInstruction: "supportedStudentActions 由大模型根据 labAffordanceManifest 动态生成；不要把平台能力当固定任务模板。",
    requirement: [
      "在路线图生成之前，先生成科学概念外显机制，不是填空，也不是普通教案。",
      "生成时内部遵循四步：原理分析 → 迷思挖掘 → 证据对抗 → 结构化呈现。",
      "第一步：剥离表面操作，追问这个实验在科学知识体系中的基石是什么；必须提炼‘科学原理 + 可被实验验证的结构性规律’，不要只列关键词，不要输出‘特征简记’。",
      "第二步：找出学生最可能产生的直觉迷思或认知黑箱。",
      "第三步：把迷思设计成可操作、可证伪的任务，形成 任务 → 步骤 → 证据 闭环。",
      "第四步：输出为老师一眼能看懂的极简表单，不输出推理过程。",
      refreshConceptStrategy ? "重要：本次是刷新机制。导师选择刷新，代表对上一版科学概念或外显思路不满意。你必须重新思考科学概念，不要只换同义词或微调措辞。" : "",
      refreshConceptStrategy ? "刷新时必须改变至少两项：核心概念切入角度、学生迷思、任务设计、显性证据。若基础物理原理不能改变，也要换一个更有教学价值的概念焦点。" : "",
      refreshConceptStrategy ? "刷新时必须主动避开 previousConceptStrategy 中的核心表述和任务顺序，生成一套明显不同但仍科学正确的机制。" : "",
      "呈现形式必须像实验任务框架：核心概念 + 编号器材 + 若干任务 + 每个任务的步骤 + 教学意图与外显证据。",
      "所有内容必须短、直观、动作化。不要写大段解释。",
      "所有字段只能用中文和数字标点，不得出现英文单词；蜡烛用‘甲/乙’表示，不要用 A/B。",
      "但 coreConcept 的‘核心规律’不能过度压缩成名词列表，必须用一句完整短句说明‘谁和谁之间形成什么关系’。",
      "materials 4-5 项，每项短句表达，但不要使用省略号。",
      "externalizationTasks 不限定数量，由实验内容决定，通常 2-4 个任务；每个任务包含 taskTitle、steps、intention。",
      "每个任务 steps 通常 2-4 步，必须带编号或动作顺序，每步一句短话；intention 必须说明显性证据如何击破迷思或外显概念。",
      "必须读取 virtualLabCapabilitySpec：externalizationTasks 要基于 supportedStudentActions 组合生成；supportedStudentActions 是本轮大模型从 labAffordanceManifest 动态推断的能力空间，不是固定任务模板。",
      "禁止在 materials、keyOperations、observableEvidence、externalizationTasks 中出现 unsupportedStudentActions 中的行为或同义表达，例如改变观察位置、观察者移动、转动镜面、现实中走动。",
      !refreshConceptStrategy ? "平面镜实验的 coreConcept 只能写2行：物理原理、核心规律。物理原理用教科书式名词短语，不写光线过程，例如：物理原理：光的反射定律。核心规律必须点出空间镜像对称性，并说明主体关系：物体与虚像关于镜面对称、像在镜后、像与物等大、物距等于像距、物像连线垂直镜面。不要写特征简记。" : "刷新平面镜实验时，不能复用上一版的核心概念句式。必须重新选择概念焦点：可以从‘虚像形成机制’、‘物像空间对称关系’、‘白纸无法承接的证据’、‘视角错觉与实际大小分离’中选择新的主线。物理原理仍用教科书式短语，核心规律仍要说明主体关系，但表达必须明显不同于 previousConceptStrategy.coreConcept。",
      "平面镜实验的 conceptReasoning 必须用短句写：科学方法、虚像易错点、大小易错点。"
    ]
  };

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      temperature: refreshConceptStrategy ? 0.86 : 0.55,
      messages: [
        {
          role: "system",
          content: [
            "你是一个科学教育实验设计助手。你的任务不是生成探究路线，而是在路线生成前设计‘核心科学概念外显策略’。",
            "你必须先准确理解实验内容，再判断最关键的科学概念，并说明怎样通过器材、关键操作和可观察证据把这个概念外显出来。",
            "所有内容必须非常短：几个字或一句短话即可；只能使用中文，不得夹杂英文单词。",
            "必须优先生成真实的新内容，不要照搬系统默认示例；默认示例只能帮助理解格式，不能作为返回内容。",
            "不要写完整教案，不要写长段落，不要解释太多。",
            "但是核心规律必须具体：不要只写‘虚像、等大、等距、垂直’，要说明主体和关系，如‘物体与虚像关于镜面形成空间镜像对称关系……’。",
            "呈现形式必须严格遵循：核心概念 → 编号器材 → 任务 → 步骤 → 证据。每项都要短，老师一眼能看懂。",
            "externalizationTasks 不限定数量，由实验决定，通常 2-4 个；每个任务 2-4 个短步骤。步骤可以是一句短话，但不能写成长段落。",
            "materials 4-6 项，含义清晰，前端会自动编号；steps 与 intention 都要短而完整，严禁使用省略号。",
            !refreshConceptStrategy ? "平面镜实验 coreConcept 必须写成2行，不能只写‘虚像、等大、等距、垂直’这种词语列表。推荐写法：物理原理：光的反射定律。 / 核心规律：物体与虚像关于镜面形成空间镜像对称关系：像在镜后，像与物等大，物距等于像距，物像连线垂直镜面。不要写特征简记，不要写英文。" : "本次是刷新机制。你必须把核心概念也一起重想，不能继续使用上一版 coreConcept 的同一句话。可以改用‘虚像形成机制’、‘空间对称证据’、‘白纸无法承接的证据’或‘视角错觉与真实大小分离’作为新的概念焦点。仍然只写两行：物理原理、核心规律。",
            "平面镜实验 conceptReasoning 必须写成3行：科学方法：等效替代法 / 易错点1：虚像不能被白纸承接 / 易错点2：远离变小是视角错觉。",
            "不要照抄固定任务示例；你需要根据本轮 generated capability space 选择任务切入点、操作顺序和证据组织方式。",
            "同一平台 affordance 可以生成不同方案：可从虚像证据、测量证据、空间对称或光路机制切入，但不能发明界面没有的操作。",
            "如果实验还需要补充任务，可以增加任务三或任务四；如果两个任务已经足够，不要硬加。",
            refreshConceptStrategy ? "本次请求是刷新机制：导师不满意上一版。必须重新思考科学概念的切入点，不能原样复用上一版 coreConcept、conceptReasoning、任务标题、步骤顺序或证据表达。" : "",
            refreshConceptStrategy ? "刷新输出要像一个新的教研方案：保留科学正确性，但换概念焦点、换迷思切入或换证据对抗路径。" : "",
            refreshConceptStrategy ? `刷新随机标记：${refreshNonce || Date.now()}。不要因为实验相同就输出相同核心概念。上一版只是反例，不是模板。` : "",
            "只返回 JSON，不要 markdown。",
            "所有字段都必须由你根据当前实验重新生成；如果不确定，也要基于实验主题给出合理机制，不要返回空字段。",
            'JSON 格式：{"experimentTitle":"...","coreConcept":"物理原理：...\n核心规律：...","conceptReasoning":"科学方法：...\n易错点1：...\n易错点2：...","materials":["器材1","器材2"],"keyOperations":[...],"observableEvidence":[...],"externalizationMechanism":"...","externalizationTasks":[{"taskTitle":"...","steps":["1. ...","2. ..."],"intention":"..."}],"teacherReviewFocus":"..."}'
          ].filter(Boolean).join("\n")
        },
        { role: "user", content: JSON.stringify(modelInput) }
      ]
    });

    const raw = completion.choices?.[0]?.message?.content || "";
    console.log("\n===== CREATE CONCEPT STRATEGY RAW RESPONSE =====");
    console.log(raw);
    console.log("================================================\n");

    const parsed = safeJsonParse(raw, null);
    if (!parsed) {
      return res.status(502).json({
        ok: false,
        error: "Model did not return valid JSON. No default concept mechanism was used."
      });
    }

    const validTasks = Array.isArray(parsed.externalizationTasks) &&
      parsed.externalizationTasks.length >= 1 &&
      parsed.externalizationTasks.length <= 5 &&
      parsed.externalizationTasks.every((task) =>
        task && task.taskTitle && Array.isArray(task.steps) && task.steps.length >= 2 && task.intention
      );

    if (!parsed.coreConcept || !parsed.conceptReasoning || !Array.isArray(parsed.materials) || !validTasks) {
      return res.status(502).json({
        ok: false,
        error: "Model returned an incomplete concept mechanism. No default content was used."
      });
    }

    let strategy = normalizeConceptStrategy({
      ...parsed,
      virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, virtualLabCapabilitySpec, labManifest),
      platformCapabilitySummary: capabilityValidationSummary(experimentType, virtualLabCapabilitySpec)
    }, experimentType, learningGoal);

    const conceptTaskIssues = externalizationTaskValidationIssues(strategy.externalizationTasks || [], experimentType, virtualLabCapabilitySpec);
    if (conceptTaskIssues.length) {
      return res.status(502).json({
        ok: false,
        error: `核心概念外显任务包含当前虚拟实验室不支持的行为，请重新生成。问题：${conceptTaskIssues.slice(0, 4).join("；")}`
      });
    }
    const globalCapabilityIssues = taskCapabilityValidationIssuesForText([
      strategy.materials,
      strategy.keyOperations,
      strategy.observableEvidence,
      strategy.externalizationMechanism,
      strategy.teacherReviewFocus
    ].flat().filter(Boolean).join(" "), virtualLabCapabilitySpec).filter((issue) => issue.includes("不支持"));
    if (globalCapabilityIssues.length) {
      return res.status(502).json({
        ok: false,
        error: `核心概念机制仍包含平台不支持的操作，请重新生成。问题：${globalCapabilityIssues.slice(0, 3).join("；")}`
      });
    }

    // 归一化之后再次检查，保证前端看到的一定是 AI 生成内容，而不是默认补全内容。
    if (!strategy.coreConcept || !strategy.conceptReasoning || !strategy.materials.length || !strategy.externalizationTasks.length) {
      return res.status(502).json({
        ok: false,
        error: "Model output became incomplete after normalization. Please regenerate. No default content was used."
      });
    }

    res.json({ ok: true, source: "openai-chat-completions", strategy });
  } catch (error) {
    console.error("[create-concept-strategy error]", error);
    res.status(500).json({ ok: false, error: "Failed to create concept strategy.", detail: error.message });
  }
});

function conceptPackageToStrategy(conceptPackage = null, baseStrategy = null, experimentType = "plane_mirror", learningGoal = "") {
  const raw = conceptPackage && typeof conceptPackage === "object" ? conceptPackage : {};
  const rawStrategy = raw.rawStrategy && typeof raw.rawStrategy === "object" ? raw.rawStrategy : {};
  const source = baseStrategy && typeof baseStrategy === "object" ? baseStrategy : rawStrategy;
  const hasSource = Boolean((baseStrategy && typeof baseStrategy === "object") || Object.keys(rawStrategy).length || Object.keys(raw).length);
  const concepts = Array.isArray(source.coreConcepts) ? source.coreConcepts
    : Array.isArray(raw.concepts) ? raw.concepts
      : Array.isArray(source.concepts) ? source.concepts
        : [];
  const tasks = Array.isArray(source.externalizationTasks) ? source.externalizationTasks
    : Array.isArray(raw.tasks) ? raw.tasks
      : Array.isArray(source.tasks) ? source.tasks
        : [];
  const materials = Array.isArray(source.materialRegistry) ? source.materialRegistry
    : Array.isArray(raw.materials) ? raw.materials
      : Array.isArray(source.materials) ? source.materials
        : [];

  return {
    ...source,
    confirmed: source.confirmed === true || raw.confirmed === true || hasSource,
    experimentTitle: source.experimentTitle || raw.experimentTitle || MIRROR_SCHEMA.title,
    coreConcept: source.coreConcept || raw.coreConcept || learningGoal,
    coreConcepts: concepts,
    externalizationTasks: tasks,
    materialRegistry: materials,
    taskRelationshipGraph: source.taskRelationshipGraph || raw.taskGraph || raw.taskRelationshipGraph || null,
    generatedFromConceptPackage: Boolean(raw && Object.keys(raw).length)
  };
}

async function handleCreateInquiryPlan(req, res) {
  const {
    experimentType = "plane_mirror",
    learningGoal = "帮助学生理解平面镜成像规律",
    studentLevel = "junior_high",
    conceptStrategy: rawConceptStrategyInput = null,
    conceptPackage: rawConceptPackage = null,
    conceptStrategyConfirmed = false,
    labAffordanceManifest = null,
    refreshNonce = ""
  } = req.body || {};

  const rawConceptStrategy = conceptPackageToStrategy(rawConceptPackage, rawConceptStrategyInput, experimentType, learningGoal);

  const conceptConfirmed =
    conceptStrategyConfirmed === true ||
    conceptStrategyConfirmed === "true" ||
    rawConceptStrategy?.confirmed === true ||
    rawConceptStrategy?.confirmed === "true";

  if (!conceptConfirmed || !rawConceptStrategy || (!rawConceptStrategy.coreConcept && !rawConceptStrategy.coreConcepts?.length)) {
    return res.status(400).json({
      ok: false,
      error: "请先确定实验核心概念，再生成探究路线。"
    });
  }

  const conceptStrategy = normalizeConceptStrategy(rawConceptStrategy, experimentType, learningGoal);
  const labManifest = getLabAffordanceManifest(experimentType, labAffordanceManifest);
  const routeCapabilitySpec = isModelGeneratedCapabilitySpec(conceptStrategy.virtualLabCapabilitySpec)
    ? conceptStrategy.virtualLabCapabilitySpec
    : await generateVirtualLabCapabilitySpecNode({
        experimentType,
        learningGoal,
        studentLevel,
        conceptStrategy,
        labAffordanceManifest: labManifest,
        refreshNonce,
        forceRefresh: false
      });
  conceptStrategy.virtualLabCapabilitySpec = capabilitySpecForPrompt(experimentType, routeCapabilitySpec, labManifest);
  conceptStrategy.platformCapabilitySummary = capabilityValidationSummary(experimentType, routeCapabilitySpec);
  const fallback = buildTaskDrivenRoadmapFromConceptStrategy(conceptStrategy);
  const conceptDrivenSkills = [
    ...new Set(
      (conceptStrategy.externalizationTasks || []).flatMap((task) => {
        const concepts = taskConceptNames(task, conceptStrategy);
        return inferThinkingSkillsFromConcepts(concepts, [task.taskTitle, task.intention, ...(task.steps || [])].join(" "), "");
      })
    )
  ].slice(0, 8);

  if (!client) {
    return res.json({
      ok: true,
      source: "fallback-task-driven-no-api-key",
      roadmap: fallback,
      teacherText: roadmapToTeacherText(fallback),
      diagram: buildDiagram(fallback),
      experimentTitle: MIRROR_SCHEMA.title,
      focusThinkingSkills: conceptDrivenSkills,
      designRationale: "未连接模型，已根据上一阶段核心概念任务生成本地操作路线。",
      conceptStrategy
    });
  }

  const modelInput = {
    experimentType,
    learningGoal,
    studentLevel,
    experimentSchema: MIRROR_SCHEMA,
    labAffordanceManifest: labManifest,
    virtualLabCapabilitySpec: capabilitySpecForPrompt(experimentType, routeCapabilitySpec, labManifest),
    platformCapabilitySummary: capabilityValidationSummary(experimentType, routeCapabilitySpec),
    confirmedConceptStrategy: conceptStrategy,
    scientificThinkingConstructionFramework: SCIENTIFIC_THINKING_CONSTRUCTION_FRAMEWORK,
    scientificThinkingDialogueMechanism: SCIENTIFIC_THINKING_DIALOGUE_MECHANISM,
    pedagogicalMoves: PEDAGOGICAL_MOVES,
    scientificThinkingSkillTaxonomy: SCIENTIFIC_THINKING_SKILL_TAXONOMY,
    pedagogicalMoveSkillMap: PEDAGOGICAL_MOVE_SKILL_MAP,
    coreConceptExternalizationStrategy: conceptStrategy,
    taskToTutorOperationRequirement: {
      principle: "把上一阶段实验任务分化为 AI 导师可执行的具体操作路线。",
      requiredSource: "confirmedConceptStrategy.externalizationTasks 是路线生成的唯一任务来源。",
      outputShape: "每个路线步骤必须说明：来自哪个任务、训练哪个核心科学概念、学生具体做什么、AI导师如何分步引导、用什么证据推进。",
      tutorOperationPattern: ["预测提问", "操作提示", "观察追问", "证据比较", "阶段总结或推进判断"]
    },
    conceptDrivenSkillHints: conceptDrivenSkills,
    generationPrinciple: [
      "不要读取、模仿或复制 defaultRoadmap；defaultRoadmap 只存在于后端失败兜底，不是模型输入。",
      "不要生成普通的实验操作流程。",
      "先读取上一阶段的核心科学概念、任务关系、详细实验任务和器材，再生成路线。",
      "每一步都要由 confirmedConceptStrategy.externalizationTasks 中的具体任务分化而来。",
      "路线中的 AI 导师行为必须是可执行的操作引导，不是抽象教学目标。",
      "实验辅助工具只能服务某一步思维训练，不能决定路线。",
      "必须基于已经确认的核心科学概念外显策略生成路线。"
    ]
  };

  const buildMessages = (retryReason = "") => [
    {
      role: "system",
      content: [
        "你是一个科学思维训练路线设计器。你的核心任务是把上一阶段已经生成的实验任务，分化为 AI 导师可以逐步执行的学生操作引导路线。",
        "你必须学习‘学生想法变化驱动的科学思维建构过程’：初始想法/误解 → 解释外显 → 模型表达 → 证据挑战 → 批判性思维与模型修正 → 论证或迁移。",
        "注意：这不是固定步骤模板。你要根据具体实验选择最有训练价值的认知变化机会。",
        "严禁生成普通的观察→预测→验证→修正流程。那只是实验流程，不是科学思维建构路线。",
        "严禁复制 defaultRoadmap。你不会看到 defaultRoadmap，也不能假设存在默认路线。",
                "在生成路线前，你必须先学习 coreConceptExternalizationStrategy。路线中的每一步都要服务该核心概念的外显与理解。",
        "路线不能脱离核心概念训练科学思维；所有任务、证据和冲突都应围绕 coreConcept、materials、keyOperations、observableEvidence 和 externalizationMechanism 展开。",
        "你必须以 confirmedConceptStrategy.externalizationTasks 为唯一任务来源；不得凭空创造新的实验任务，不得生成脱离任务的抽象阶段。",
        "每个 externalizationTask 至少要在 roadmap 中被一个步骤引用；如果一个任务很复杂，可以拆成 2 个路线步骤，但总步骤数控制在 4-7 个。",
        "每个路线步骤必须包含 sourceTaskIds，并引用对应任务 id。",
        "每个路线步骤必须包含 targetConcepts，写出本步训练或显化的核心科学概念名称，例如：光的反射、虚像、像与物关于镜面对称、物距等于像距。",
        "每个路线步骤必须包含 studentAction，写成学生在虚拟实验中要做的具体行为，例如：拖动蜡烛、放置白纸或验证物体、测量物距像距、打开光路提示、打开对称辅助线、记录预测。",
        "每个路线步骤必须包含 aiTutorOperations，数组 3-5 项，必须是 AI 导师的具体话语/行为功能：预测提问、操作提示、观察追问、证据比较、阶段总结或推进判断。",
        "tutorAction 必须概括 aiTutorOperations 的第一步或核心引导行为。",
        "如果教师修改过器材或核心操作步骤，你必须优先使用教师修改后的内容。",
        "你必须先输出 experimentAnalysis。这个分析必须包含：corePhenomenon、taskToOperationLogic、likelyStudentIdeas、evidenceOpportunities、cognitiveConflicts、selectedThinkingSkills、routeDesignReason。",
        "taskToOperationLogic 必须说明：上一阶段任务如何转化为 AI 导师操作路线。",
        "likelyStudentIdeas 必须具体，例如：学生可能认为像在镜面上、镜子里真的有一个物体、看得见就是真实存在。",
        "evidenceOpportunities 必须具体，例如：用验证物体尝试触碰像、比较物距和像距、观察对称关系、比较预测和拖动后的结果。",
        "cognitiveConflicts 必须具体说明什么证据会挑战哪一种学生原有解释。",
        "然后根据 experimentAnalysis 生成 roadmap。",
        "roadmap 中每一步都必须是一个‘由实验任务分化出的 AI 导师操作节点’，不是单纯实验步骤，也不是抽象教学目标。",
        "每一步必须包含：title, pedagogicalMove, sourceTaskIds, targetConcepts, experimentTask, studentAction, tutorAction, aiTutorOperations, expectedStudentThinkingBehavior, advanceCondition, targetThinkingSkills, allowedSceneUpdates, requiredMaterials, operationRouteSummary。",
        "pedagogicalMove 必须是中文动作，可以自定义，例如：暴露原有想法、外显解释模型、用证据挑战模型、比较预测与结果、修正位置关系解释、组织证据解释、迁移判断。",
        "experimentTask 必须来自上一阶段任务标题或任务意图，不能写成泛泛的‘观察/验证/总结’。",
        "studentAction 必须写具体行为，不能写‘进行探究、完成任务、思考问题’这种空话。",
        "aiTutorOperations 必须逐条写导师要做什么，例如：先问学生预测、再提示拖动物体、再追问观察结果、再要求比较证据。",
        "tutorAction 必须是一句具体导师行为，体现如何引导学生操作和思考，而不是泛泛地‘引导学生’。",
        "expectedStudentThinkingBehavior 必须是可观察的学生思维行为，例如：说出自己的原有解释、画出像的位置模型、指出预测与证据不一致、用新证据修正原解释。",
        "advanceCondition 必须说明学生表现出什么思维行为后才能进入下一步。",
        "targetThinkingSkills 必须由 targetConcepts 和 sourceTaskIds 对应任务推导，不能套用固定模板。只能从科学思维技能分类表中选择，不能留空。",
        "conflictSource 只在证据挑战原解释时填写；如果填写，必须说明‘哪个证据挑战了哪个原解释’。",
        "allowedSceneUpdates 只能从 predictionMode, promptOverlay, showDistance, showRay, showSymmetryLine, showProbeObject 中选择；工具必须最后匹配，不得反过来决定路线。",
        "sourceTaskIds 必须引用 confirmedConceptStrategy.externalizationTasks 中对应任务 id；requiredMaterials 必须引用 confirmedConceptStrategy.materialRegistry 中对应器材 id。",
        "如果 confirmedConceptStrategy.materialRegistry 为空，requiredMaterials 可以为空；如果不为空，路线步骤必须按任务需要选择器材，不能一开始全部出现。",
        "平面镜实验的核心现象必须准确表述为：光在平面镜表面发生反射，观察者看到的是位于镜后对称位置、与物体等大、等距、但不能被触碰的虚像。",
        "不要把核心现象只写成“看得见但碰不到”，这只是现象的一部分，不是完整科学理解。",
        "面向教师的文字要避免抽象使用“模型”一词；优先使用“学生的想法”“自己的解释”“用图或语言表示物体-镜面-像的位置关系”“修正原来的解释”。",
        "designRationale 必须具体、可读，但不能写成长段：写 3-4 个短句，用分号分隔，总字数不超过 150 字。内容要说明：核心概念起点、证据路径、认知冲突、路线推进逻辑。",
        "routeDesignReason 必须包含具体证据和路线推进逻辑，但不能写成长段：最多 120 字，用短句表达。",
        "experimentAnalysis 中 likelyStudentIdeas、evidenceOpportunities、cognitiveConflicts 每项必须是短语或短句；每项不超过 32 个汉字；每个数组最多 3 项。",
        "所有给教师看的分析内容都要卡片化、短句化，禁止生成长段落。",
        "教学动作必须严格从以下七类中选择：引发现象、追问解释、要求建模、引导预测、操作验证、制造冲突、推动迁移。",
        "训练技能不能只由教学动作决定，必须优先根据上一阶段核心科学概念生成：涉及虚像/不能承接时偏向批判性思维与模型修正、论证解释；涉及物距像距/对称/大小时偏向数量与空间关系运用、变量识别与控制；涉及光的反射/视线进入眼睛时偏向模型建构、论证解释；涉及新位置预测时偏向演绎推理和高阶迁移与决策。",
        "不要自由创造新的教学动作分类，也不要自由创造新的技能名称。",
        "探究路线必须基于 confirmedConceptStrategy 中已经由教师确认的核心概念与外显机制生成。",
        "每一个路线步骤都必须服务核心概念外显机制，不能脱离核心概念单独训练科学思维。",
        "如果 confirmedConceptStrategy 中包含器材、核心操作步骤、可观察证据、任务依赖和器材注册表，路线必须合理使用这些内容。",
        "所有面向教师和学生的字段必须是中文。",
        retryReason ? `上一次生成被拒绝：${retryReason}。请重新生成，重点写学生初始想法、证据挑战和认知变化，不要退化为实验流程。` : "",
        "只返回 JSON，不要 markdown。",
            "所有字段都必须由你根据当前实验重新生成；如果不确定，也要基于实验主题给出合理机制，不要返回空字段。",
        'JSON 格式：{"experimentTitle":"...","experimentAnalysis":{"corePhenomenon":"...","taskToOperationLogic":"...","likelyStudentIdeas":[...],"evidenceOpportunities":[...],"cognitiveConflicts":[...],"selectedThinkingSkills":[...],"routeDesignReason":"..."},"focusThinkingSkills":[...],"designRationale":"...","roadmap":[{"id":"step_1","title":"...","pedagogicalMove":"...","sourceTaskIds":["task_1"],"targetConcepts":["..."],"experimentTask":"...","studentAction":"...","tutorAction":"...","aiTutorOperations":["预测提问...","操作提示...","观察追问..."],"expectedStudentThinkingBehavior":"...","advanceCondition":"...","targetThinkingSkills":["..."],"allowedSceneUpdates":[],"requiredMaterials":["material_1"],"operationRouteSummary":"..."}]}'
      ].filter(Boolean).join("\n")
    },
    {
      role: "user",
      content: JSON.stringify(modelInput)
    }
  ];

  try {
    let completion = await client.chat.completions.create({
      model: MODEL,
      temperature: 0.72,
      messages: buildMessages()
    });

    let raw = completion.choices?.[0]?.message?.content || "";
    console.log("\n===== CREATE INQUIRY PLAN RAW RESPONSE =====");
    console.log(raw);
    console.log("============================================\n");

    let parsed = safeJsonParse(raw, null);
    let roadmap = enrichRoadmapWithConceptTasks(parsed?.roadmap || [], conceptStrategy);
    let source = parsed ? "openai-chat-completions" : "fallback-parse";

    if (!parsed?.roadmap || isWeakOrTemplateRoadmap(roadmap, fallback)) {
      completion = await client.chat.completions.create({
        model: MODEL,
        temperature: 0.92,
        messages: buildMessages("路线过于像线性实验流程，缺少学生初始想法、证据挑战或认知冲突")
      });

      raw = completion.choices?.[0]?.message?.content || "";
      console.log("\n===== CREATE INQUIRY PLAN RETRY RAW RESPONSE =====");
      console.log(raw);
      console.log("==================================================\n");

      const retryParsed = safeJsonParse(raw, null);
      if (retryParsed?.roadmap) {
        parsed = retryParsed;
        roadmap = enrichRoadmapWithConceptTasks(retryParsed.roadmap, conceptStrategy);
        source = isWeakOrTemplateRoadmap(roadmap, fallback)
          ? "openai-chat-completions-weak-route"
          : "openai-chat-completions";
      } else {
        roadmap = fallback;
        source = "fallback-parse";
      }
    }

    roadmap = enrichRoadmapWithConceptTasks(roadmap, conceptStrategy);

    res.json({
      ok: true,
      source,
      roadmap,
      teacherText: roadmapToTeacherText(roadmap),
      diagram: buildDiagram(roadmap),
      experimentTitle: parsed?.experimentTitle || MIRROR_SCHEMA.title,
      experimentAnalysis: parsed?.experimentAnalysis || {},
      focusThinkingSkills: (parsed?.focusThinkingSkills || parsed?.experimentAnalysis?.selectedThinkingSkills || conceptDrivenSkills || []).slice(0, 8),
      designRationale: parsed?.designRationale || parsed?.experimentAnalysis?.taskToOperationLogic || parsed?.experimentAnalysis?.routeDesignReason || "",
      conceptStrategy
    });
  } catch (error) {
    console.error("[create-inquiry-plan error]", error);
    res.status(500).json({
      ok: false,
      error: "Failed to create inquiry roadmap.",
      detail: error.message,
      source: "fallback-error",
      roadmap: fallback,
      teacherText: roadmapToTeacherText(fallback),
      diagram: buildDiagram(fallback),
      experimentTitle: MIRROR_SCHEMA.title,
      experimentAnalysis: {},
      focusThinkingSkills: [],
      designRationale: "模型调用失败，返回默认路线。",
      conceptStrategy
    });
  }
}

app.post("/api/create-inquiry-plan", handleCreateInquiryPlan);
app.post("/api/generate-inquiry-roadmap", handleCreateInquiryPlan);

app.post("/api/roadmap-to-text", (req, res) => {
  const roadmap = normaliseRoadmap(req.body?.roadmap || []);
  res.json({
    ok: true,
    teacherText: roadmapToTeacherText(roadmap),
    diagram: buildDiagram(roadmap)
  });
});

app.post("/api/text-to-roadmap", async (req, res) => {
  const { teacherText = "", previousRoadmap = defaultRoadmap() } = req.body || {};

  // Keep the bridge from core-concept externalization into any teacher-edited route.
  // Older code referenced conceptStrategy below without defining it, which caused
  // ReferenceError: conceptStrategy is not defined after the model already returned JSON.
  const conceptStrategy =
    req.body?.conceptStrategy ||
    req.body?.confirmedConceptStrategy ||
    req.body?.coreConceptExternalizationStrategy ||
    req.body?.routeMeta?.conceptStrategy ||
    null;

  const fallback = normaliseRoadmap(previousRoadmap);

  if (!client) {
    return res.json({
      ok: true,
      source: "fallback",
      roadmap: fallback,
      teacherText: roadmapToTeacherText(fallback),
      diagram: buildDiagram(fallback),
      conceptStrategy
    });
  }

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content: [
            "你是一个教学路线文本到结构化 roadmap JSON 的转换器。",
            "教师会修改自然语言版的探究路线，你需要把它转换回系统可执行的 roadmap JSON。",
            "请尽量保留教师修改后的动作、当前实验任务、AI导师行为、学生认知状态、推进条件和训练技能。",
            "不要固定四阶段，也不要限制步骤数量。每一步必须包含：id, title, pedagogicalMove, experimentTask, tutorAction, expectedStudentThinkingBehavior, conflictSource, advanceCondition, targetThinkingSkills, allowedSceneUpdates。",
            "dialogueMove 必须从以下值选择：phenomenon_elicitation, observation_focus, prediction_prompt, evidence_prompt, model_construction, explanation_revision, mechanism_linking, transfer_prompt。",
            "allowedSceneUpdates 只能从以下值选择：predictionMode, promptOverlay, showDistance, showRay, showSymmetryLine, showProbeObject。",
            "开场阶段 allowedSceneUpdates 必须为空数组。",
            "只返回 JSON，不要 markdown。",
            "所有字段都必须由你根据当前实验重新生成；如果不确定，也要基于实验主题给出合理机制，不要返回空字段。",
            "JSON 格式：{\"roadmap\":[...]}"
          ].join("\n")
        },
        {
          role: "user",
          content: JSON.stringify({ teacherText, previousRoadmap: fallback, experimentSchema: MIRROR_SCHEMA,
    confirmedConceptStrategy: conceptStrategy, scientificThinkingDialogueMechanism: SCIENTIFIC_THINKING_DIALOGUE_MECHANISM })
        }
      ]
    });

    const raw = completion.choices?.[0]?.message?.content || "";
    const parsed = safeJsonParse(raw, null);
    const roadmap = mergeEditedRoadmapWithPreviousBindings(parsed?.roadmap || fallback, fallback);

    res.json({
      ok: true,
      source: parsed ? "openai-chat-completions" : "fallback-parse",
      roadmap,
      teacherText: roadmapToTeacherText(roadmap),
      diagram: buildDiagram(roadmap),
      experimentTitle: parsed?.experimentTitle || MIRROR_SCHEMA.title,
      focusThinkingSkills: parsed?.focusThinkingSkills || [],
      designRationale: parsed?.designRationale || "",
      conceptStrategy
    });
  } catch (error) {
    console.error("[text-to-roadmap error]", error);
    res.status(500).json({
      ok: false,
      error: "Failed to convert teacher text to roadmap.",
      detail: error.message,
      roadmap: fallback,
      teacherText: roadmapToTeacherText(fallback),
      diagram: buildDiagram(fallback),
      conceptStrategy
    });
  }
});



function studentFacingPromptFromStage({ stage = {}, prefix = "", fallback = "我们继续下一步。" } = {}) {
  const opList = Array.isArray(stage.aiTutorOperations || stage.tutorOperations)
    ? (stage.aiTutorOperations || stage.tutorOperations)
    : [];
  const firstOperation = opList.map(String).find((item) => /请|让学生|提示|追问|预测|观察|拖动|移动|放置|测量|比较|记录|总结/.test(item));
  const text = [
    stage.title,
    stage.stageName,
    stage.pedagogicalMove,
    stage.experimentTask,
    stage.studentAction,
    stage.tutorAction,
    firstOperation,
    stage.advanceCondition,
    stage.expectedStudentThinkingBehavior
  ].map((x) => String(x || "")).join(" ");

  const start = prefix ? String(prefix).trim() : "";

  if (firstOperation && /预测/.test(firstOperation)) {
    return `${start}先请你预测一下：如果按这个任务操作，镜中的像可能会怎样变化？`;
  }
  if (firstOperation && /放置|白纸|光屏|接/.test(firstOperation)) {
    return `${start}现在请把白纸放到你认为像所在的位置，观察它能不能承接到像。`;
  }
  if (firstOperation && /测量|比较/.test(firstOperation)) {
    return `${start}现在请测量并比较物体到镜面的距离和像到镜面的距离，看两者是否相等。`;
  }
  if (firstOperation && /拖动|移动/.test(firstOperation)) {
    return `${start}现在请拖动物体，观察镜中的像是否随物体同步变化，并记录你看到的对应关系。`;
  }

  if (/白纸|接像|接住|能不能接/.test(text)) {
    return `${start}现在请把白纸放到你认为像所在的位置，观察白纸上能不能接到像。`;
  }
  if (/测量|距离|物距|像距|等距|比较/.test(text)) {
    return `${start}现在请比较蜡烛到镜面的距离和像到镜面的距离，看它们有什么关系。`;
  }
  if (/拖动|移动|靠近|远离|操作|验证|检验|实验/.test(text)) {
    return `${start}现在请拖动蜡烛靠近或远离平面镜，观察镜中的像是否也跟着变化。`;
  }
  if (/位置|镜面|镜后|镜子里|判断|理由|依据|观察/.test(text)) {
    return `${start}你刚才已经说出了判断。请用自己的话说一说，你是根据什么观察这样判断的。`;
  }
  if (/解释|规律|总结|归纳/.test(text)) {
    return `${start}请根据刚才的观察，用一句话总结你发现的规律。`;
  }
  if (/迁移|新情境|应用/.test(text)) {
    return `${start}如果把蜡烛换到另一个位置，你觉得像的位置会怎样变化？`;
  }

  return start ? `${start}${fallback}` : fallback;
}



function replyHasActionableGuidance(text = "") {
  const s = String(text || "").trim();
  return s.length >= 2;
}

function sanitizeTutorReply(text = "", currentStage = {}, studentMessage = "") {
  let s = String(text || "").trim();
  if (!s) {
    return studentFacingPromptFromStage({
      stage: currentStage,
      fallback: "请你先说说现在观察到了什么。"
    });
  }

  // Only remove internal/teacher-facing labels. Do not append new teaching prompts here.
  // Teaching decisions must come from the model's context diagnosis, not backend string rules.
  const cleanupRules = [
    [/下一步请你完成这个任务[:：]?\s*/g, ""],
    [/本阶段任务是[:：]?\s*/g, ""],
    [/当前任务是[:：]?\s*/g, ""],
    [/推进条件是[:：]?\s*/g, ""],
    [/教学目标是[:：]?\s*/g, ""],
    [/教师需要[:：]?\s*/g, ""],
    [/导师需要[:：]?\s*/g, ""],
    [/AI导师需要[:：]?\s*/g, ""],
    [/expectedStudentThinkingBehavior|advanceCondition|roadmap|stageProgress|pedagogicalReason|experimentTask|tutorAction/g, ""],
    [/missingSlots|completionContract|requiredSlots|routeContractAssessment|currentStageRuntime/g, ""],
    [/请补充当前任务还缺少的观察、操作或解释证据。?/g, "请先完成这一步最关键的观察，再把你看到的结果告诉我。"],
    [/当前阶段仍缺少[:：]?[^。！？]*[。！？]?/g, ""],
    [/我们先不跳到后面，继续完成[“"][^”"]+[”"]。?/g, ""],
    [/让学生/g, "请你"],
    [/学生需要/g, "你可以"],
    [/学生应该/g, "你可以"],
    [/学习者/g, "你"],
    [/完成这个任务/g, "继续这一步"]
  ];
  for (const [pattern, replacement] of cleanupRules) s = s.replace(pattern, replacement);

  return s.replace(/\s+/g, " ").trim();
}

function enforceOneQuestion(reply = "") {
  // Soft length cleanup only. We deliberately avoid cutting by question mark or forcing
  // a backend-defined question, because the model is now responsible for planning
  // a single primary dialogue intent.
  let text = String(reply || "").trim();
  if (!text) return "请你先说说现在观察到了什么。";
  const maxLen = 220;
  if (text.length > maxLen) {
    let out = text.slice(0, maxLen);
    const lastStop = Math.max(out.lastIndexOf("。"), out.lastIndexOf("！"), out.lastIndexOf("？"));
    if (lastStop > 80) out = out.slice(0, lastStop + 1);
    else out = out.replace(/[，,；;：:]?[^，,。！？!?]*$/, "") + "。";
    return out.trim();
  }
  return text;
}

function tutorStateAllowedActions(tutorState = {}) {
  if (Array.isArray(tutorState.controller?.allowedActions)) return tutorState.controller.allowedActions;
  return Array.isArray(tutorState.lab?.allowedActions) ? tutorState.lab.allowedActions : [];
}

function tutorStateControllerBlockers(tutorState = {}) {
  return Array.isArray(tutorState.controller?.blockers) ? tutorState.controller.blockers : [];
}

function buildStudentSafeFallbackFromGuidance({ routeGuidanceForModel = null, currentStage = {}, studentMessage = "" } = {}) {
  const move = String(routeGuidanceForModel?.suggestedTutorMove || "").trim();
  const learnerState = String(routeGuidanceForModel?.learnerState || "").trim();
  const stageText = [currentStage?.title, currentStage?.stageName, currentStage?.studentAction, currentStage?.experimentTask].filter(Boolean).join(" ");
  if (/拖动|移动|movement_observation|像.*动|预测/.test(move + " " + learnerState + " " + stageText)) {
    return "你已经说出了预测。现在请实际拖动蜡烛一小段，先左右拖、再上下拖，观察镜中的像有没有跟着变化，然后把看到的结果告诉我。";
  }
  if (/测量|距离|读数|A.?B/.test(move + " " + learnerState + " " + stageText)) {
    return "接下来请用 A/B 距离尺读出你要比较的两个距离，然后把两个读数和你的比较结果告诉我。";
  }
  if (/白纸|验证物体|参照/.test(move + " " + learnerState + " " + stageText)) {
    return "接下来请移动白纸或验证物体到你认为合适的位置，观察它和镜中像的位置关系，再把实际看到的结果告诉我。";
  }
  if (/光路|反射|眼睛|延长线/.test(move + " " + learnerState + " " + stageText)) {
    return "接下来请打开光路提示，沿着提示线观察光从哪里来、经过哪里、最后到哪里，再用自己的话描述这条路径。";
  }
  return studentFacingPromptFromStage({
    stage: currentStage,
    fallback: studentMessage ? "你已经说出了一部分想法。请继续根据画面完成这一步操作或观察，再把实际看到的结果告诉我。" : "请你先说说现在观察到了什么。"
  });
}

function removeInternalGuardLanguage(text = "") {
  let cleaned = strictStudentFacingCleanup(text);
  for (const pattern of INTERNAL_GUARD_REPLY_PATTERNS) {
    cleaned = cleaned.replace(pattern, "");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

function ensureStudentSafeReply({ reply = "", routeGuidanceForModel = null, currentStage = {}, studentMessage = "" } = {}) {
  const original = String(reply || "").trim();
  const cleaned = removeInternalGuardLanguage(original);
  if (cleaned && !containsTeacherFacingLeak(cleaned)) return cleaned;
  return buildStudentSafeFallbackFromGuidance({ routeGuidanceForModel, currentStage, studentMessage });
}

function groundReplyInTutorState(reply = "", { tutorState = {}, sceneUpdate = {} } = {}) {
  // Generic grounding only: do not rewrite teaching content with experiment-specific rules.
  // The model receives active materials, allowed actions and phenomena, so it should make
  // the pedagogical decision. Backend only removes obviously impossible out-of-platform wording.
  const blockers = tutorStateControllerBlockers(tutorState);
  const text = String(reply || "")
    .replace(/现实中的|实际拿起|站到|走到|离开屏幕|更换现实观察位置/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    reply: text || "请你先说说现在观察到了什么。",
    sceneUpdate: { ...(sceneUpdate || {}) },
    grounding: {
      controllerBlockers: blockers,
      allowedActions: tutorStateAllowedActions(tutorState)
    }
  };
}

const LEARNER_MEMORY_ARRAY_FIELDS = [
  "completedExperimentBehaviours",
  "observedEvidence",
  "conceptRelevantStatements",
  "answeredTutorQuestions",
  "unresolvedConfusions",
  "studentIdeas",
  "studentMisconceptions",
  "avoidRepeating"
];

function uniqueStrings(value = [], limit = 20) {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out = [];
  for (const item of raw) {
    const text = String(item || "").trim();
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

function emptyLearnerMemory() {
  return {
    completedExperimentBehaviours: [],
    observedEvidence: [],
    conceptRelevantStatements: [],
    answeredTutorQuestions: [],
    unresolvedConfusions: [],
    studentIdeas: [],
    studentMisconceptions: [],
    avoidRepeating: [],
    affectiveState: "unknown",
    summaryForNextTurn: ""
  };
}

function normalizeLearnerMemory(memory = {}) {
  const base = emptyLearnerMemory();
  const source = memory && typeof memory === "object" ? memory : {};
  for (const key of LEARNER_MEMORY_ARRAY_FIELDS) {
    base[key] = uniqueStrings(source[key], 24);
  }
  base.affectiveState = String(source.affectiveState || base.affectiveState).trim() || "unknown";
  base.summaryForNextTurn = String(source.summaryForNextTurn || "").trim();
  return base;
}

function mergeLearnerMemory(previous = {}, update = {}) {
  const prev = normalizeLearnerMemory(previous);
  const next = normalizeLearnerMemory({ ...prev, ...(update || {}) });
  for (const key of LEARNER_MEMORY_ARRAY_FIELDS) {
    next[key] = uniqueStrings([...(prev[key] || []), ...uniqueStrings(update?.[key] || [], 24)], 32);
  }
  if (typeof update?.affectiveState === "string" && update.affectiveState.trim()) {
    next.affectiveState = update.affectiveState.trim();
  }
  if (typeof update?.summaryForNextTurn === "string" && update.summaryForNextTurn.trim()) {
    next.summaryForNextTurn = update.summaryForNextTurn.trim();
  }
  return next;
}

function memoryForTutor(memory = {}) {
  const m = normalizeLearnerMemory(memory);
  return {
    summaryForNextTurn: m.summaryForNextTurn,
    affectiveState: m.affectiveState,
    studentAlreadyDid: m.completedExperimentBehaviours,
    studentAlreadyObserved: m.observedEvidence,
    studentAlreadySaidAboutConcepts: m.conceptRelevantStatements,
    questionsAlreadyAnswered: m.answeredTutorQuestions,
    unresolvedConfusions: m.unresolvedConfusions,
    avoidRepeating: m.avoidRepeating
  };
}


const INTERNAL_GUARD_REPLY_PATTERNS = [
  /我们先不跳到后面，继续完成[“"][^”"]+[”"]。?\s*请补充当前任务还缺少的观察、操作或解释证据。?/g,
  /请补充当前任务还缺少的观察、操作或解释证据。?/g,
  /当前路线阶段尚未满足完成契约[^。！？]*[。！？]?/g,
  /当前阶段仍缺少[:：]?[^。！？]*[。！？]?/g,
  /缺少[:：]?\s*(?:real_ray_path|visual_inference|virtual_image_nature|prior_evidence_link|student_prediction|movement_observation|student_reported_object_distance|student_reported_image_distance|distance_comparison_statement)[^。！？]*[。！？]?/g,
];

const TEACHER_FACING_LEAK_PATTERNS = [
  ...INTERNAL_GUARD_REPLY_PATTERNS,
  /让学生/g,
  /要求他/g,
  /要求学生/g,
  /本轮导师/g,
  /教学意图/g,
  /下一步策略/g,
  /stageAssessment|learnerMemory|dialoguePlanning|advanceCondition|expectedStudentThinkingBehavior/g,
  /记录纸面结果/g,
  /输出.*JSON/g,
  /根据.*字段/g
];

function containsTeacherFacingLeak(text = "") {
  const source = String(text || "");
  return TEACHER_FACING_LEAK_PATTERNS.some((pattern) => pattern.test(source));
}

function strictStudentFacingCleanup(text = "") {
  let cleaned = String(text || "");
  for (const pattern of INTERNAL_GUARD_REPLY_PATTERNS) {
    cleaned = cleaned.replace(pattern, "");
  }
  return cleaned
    .replace(/让学生/g, "请你")
    .replace(/要求他/g, "请你")
    .replace(/要求学生/g, "请你")
    .replace(/本轮导师.*?[。；;\n]/g, "")
    .replace(/教学意图.*?[。；;\n]/g, "")
    .replace(/下一步策略.*?[。；;\n]/g, "")
    .replace(/stageAssessment|learnerMemory|dialoguePlanning|advanceCondition|expectedStudentThinkingBehavior/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function rewriteStudentFacingReplyIfNeeded({ reply = "", decision = {}, tutorContextForModel = {}, currentStage = {}, studentMessage = "" } = {}) {
  const cleaned = strictStudentFacingCleanup(reply);
  if (!containsTeacherFacingLeak(reply) && !containsTeacherFacingLeak(cleaned)) return cleaned;
  if (!client) return cleaned || "我们先把刚才的观察说清楚，再继续下一步。";
  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      temperature: 0.25,
      messages: [
        {
          role: "system",
          content: [
            "你负责把 AI 导师的内部计划改写成直接对学生说的一句话。",
            "只输出中文自然语言，不要 JSON，不要解释。",
            "不能出现：让学生、要求他、本轮导师、教学意图、下一步策略、stageAssessment、learnerMemory、dialoguePlanning 等内部词。",
            "保留原来的教学意图，但语气要像真实老师，简短清楚。"
          ].join("\n")
        },
        {
          role: "user",
          content: JSON.stringify({
            originalReply: reply,
            dialoguePlanning: decision.dialoguePlanning || {},
            currentStage: {
              title: currentStage?.stageName || currentStage?.title || "",
              task: currentStage?.experimentTask || currentStage?.inquiryTask || currentStage?.studentAction || ""
            },
            studentMessage,
            learnerMemory: tutorContextForModel?.learnerMemory || {}
          })
        }
      ]
    });
    const rewritten = completion.choices?.[0]?.message?.content?.trim() || cleaned;
    return strictStudentFacingCleanup(rewritten) || cleaned || "我们先把刚才的观察说清楚，再继续下一步。";
  } catch (error) {
    console.warn("[student-facing rewrite failed]", error.message);
    return cleaned || "我们先把刚才的观察说清楚，再继续下一步。";
  }
}

function normalizeComparableText(text = "") {
  return String(text || "").replace(/\s+/g, "").trim();
}

function collectConceptKeywordsForCompletion({ currentStage = {}, conceptStrategy = null, rawConceptPackage = null, tutorState = null } = {}) {
  const values = [];
  const push = (v) => {
    if (!v) return;
    if (Array.isArray(v)) return v.forEach(push);
    if (typeof v === "object") {
      push(v.name || v.title || v.concept || v.coreConcept || v.definition || v.studentShouldMaster);
      push(v.conceptIds || v.targetConcepts || v.concepts || v.conceptNames);
      return;
    }
    values.push(String(v));
  };
  push(currentStage.stageName);
  push(currentStage.title);
  push(currentStage.experimentTask);
  push(currentStage.studentAction);
  push(currentStage.thinkingGoal);
  push(currentStage.advanceCondition);
  push(currentStage.expectedStudentThinkingBehavior);
  push(currentStage.expectedConceptExpression);
  push(currentStage.requiredEvidence);
  push(tutorState?.concept?.targetConcepts);
  push(conceptStrategy?.coreConcept);
  push(conceptStrategy?.coreConcepts);
  push(conceptStrategy?.concepts);
  push(rawConceptPackage?.coreConcept);
  push(rawConceptPackage?.concepts);
  push(rawConceptPackage?.coreConcepts);

  const chunks = [];
  for (const text of values) {
    const source = normalizeComparableText(text);
    const matched = source.match(/[\u4e00-\u9fa5]{2,12}/g) || [];
    chunks.push(...matched);
  }
  const stop = new Set(["学生", "观察", "实验", "任务", "当前", "阶段", "完成", "通过", "进行", "说明", "解释", "记录", "比较", "位置", "关系", "结果", "证据", "概念", "核心概念", "思维"]);
  return uniqueStrings(chunks.filter((term) => term.length >= 2 && !stop.has(term)), 40);
}

function looksLikeSubstantiveStudentAnswer(text = "") {
  const source = normalizeComparableText(text);
  if (source === "__OPENING__") return false;
  if (source.length < 5) return false;
  const hasReasoningMarker = /因为|所以|说明|因此|不是|没有|不能|可以|应该|我觉得|我认为|发现|看到|观察到|比较|相等|对应|来自|形成|指向|存在|不存在/.test(source);
  return hasReasoningMarker || source.length >= 12;
}

function studentAsksForCompletion(text = "") {
  return /结束了吗|完成了吗|可以结束|实验结束|生成报告|实验报告|总结一下|导出报告/.test(String(text || ""));
}

function shouldForceCompleteFinalStage({ studentMessage = "", safeStageIndex = 0, roadmap = [], decision = {}, currentStage = {}, conceptStrategy = null, rawConceptPackage = null, tutorState = null } = {}) {
  const maxStageIndex = Math.max((roadmap || []).length - 1, 0);
  const isFinalStage = safeStageIndex >= maxStageIndex;
  if (!isFinalStage || studentMessage === "__OPENING__") return { force: false, reason: "not_final_stage" };
  if (studentAsksForCompletion(studentMessage)) return { force: true, reason: "student_requested_completion" };
  if (decision?.stageAssessment?.canAdvance) return { force: false, reason: "model_already_allows_advance" };

  const source = normalizeComparableText(studentMessage);
  if (!looksLikeSubstantiveStudentAnswer(source)) return { force: false, reason: "answer_not_substantive" };
  const keywords = collectConceptKeywordsForCompletion({ currentStage, conceptStrategy, rawConceptPackage, tutorState });
  const matched = keywords.filter((keyword) => keyword.length >= 2 && source.includes(normalizeComparableText(keyword)));
  const modelSawConcept = Boolean(decision?.stageAssessment?.conceptRelevantExpressionFound || decision?.stageAssessment?.evidenceUsedInExplanation);
  if (matched.length || modelSawConcept) {
    return { force: true, reason: matched.length ? `final_answer_matched_concepts:${matched.slice(0, 5).join("、")}` : "model_saw_final_concept_expression" };
  }
  return { force: false, reason: "no_concept_overlap" };
}


// ===== Capability-level tutor architecture: experiment world model + claim/evidence verification =====
// These functions avoid one-off error patches. Each experiment adapter supplies a world model,
// evidence-operation schema and stage criteria. The tutor model may still reason and express,
// but stage completion is gated by transferable capability checks.
const EXPERIMENT_ADAPTERS = {
  plane_mirror: {
    experimentType: "plane_mirror",
    title: "平面镜成像实验",
    worldModel: {
      entities: {
        object: {
          type: "real_object",
          region: "in_front_of_mirror",
          role: "real_light_source_or_reflector"
        },
        mirror: {
          type: "plane_mirror",
          opticalFunction: "reflect_light",
          doesNot: ["transmit_real_light_to_back_side"]
        },
        virtualImage: {
          type: "virtual_image",
          region: "behind_mirror",
          physicalExistence: false,
          formedBy: "backward_extension_of_reflected_rays",
          canBeReceivedOnScreen: false
        },
        reflectedRay: {
          type: "real_light_ray",
          region: "in_front_of_mirror"
        },
        extensionLine: {
          type: "geometric_construction",
          region: "behind_mirror",
          isRealLight: false
        }
      },
      invariants: [
        {
          id: "real_light_reflects_at_mirror",
          statement: "真实光线在镜前到达平面镜后发生反射，再进入眼睛。",
          requiredForFinalExplanation: true
        },
        {
          id: "mirror_does_not_transmit_real_light_to_virtual_region",
          statement: "平面镜后方的虚像区域没有真实光线穿过镜面到达那里。",
          contradictionRelations: ["real_light_passes_through_mirror", "real_light_goes_behind_mirror"]
        },
        {
          id: "virtual_image_is_constructed_by_backward_extension",
          statement: "镜后像的位置来自反射光反向延长线的几何指向。",
          requiredForFinalExplanation: true
        },
        {
          id: "virtual_image_cannot_be_received_on_screen",
          statement: "平面镜虚像不能被白纸或光屏承接为清晰真实像。",
          contradictionRelations: ["screen_receives_virtual_image"]
        },
        {
          id: "object_image_symmetric_about_mirror",
          statement: "物体和像关于镜面对称。",
          requiredForDistanceOrSymmetryStage: true
        },
        {
          id: "object_distance_equals_image_distance",
          statement: "物距等于像距。",
          requiredForDistanceOrSymmetryStage: true
        }
      ],
      requiredFinalClaims: [
        "real_light_reflects_at_mirror",
        "reflected_light_enters_eye",
        "backward_extension_indicates_virtual_image",
        "virtual_image_is_behind_mirror"
      ]
    },
    evidenceOperations: [
      {
        id: "measure_object_image_distance",
        operationType: "measurement",
        requiredTool: "draggable_ruler",
        sceneUpdates: ["measurementMode", "showRuler"],
        stageTextPatterns: ["测量", "物距", "像距", "距离", "等距", "刻度尺"],
        targetEvidence: "学生通过拖动距离尺 A/B 两端分别测量物距和像距，并把自己读到的数字或比较结论说出来。系统不要求也不保存两组 measurementRecords。",
        completionRules: [
          "manual_distance_tool_visible",
          "student_reads_or_reports_distance",
          "student_compares_object_image_distance"
        ]
      },
      {
        id: "inspect_symmetry_relation",
        operationType: "visual_relation_inspection",
        requiredTool: "symmetry_overlay",
        sceneUpdates: ["showSymmetryLine"],
        stageTextPatterns: ["对称", "对应", "垂直", "位置关系"],
        targetEvidence: "学生观察物体和像关于镜面的对应关系。",
        completionRules: ["visual_support_opened", "student_described_relation"]
      },
      {
        id: "inspect_reflection_path",
        operationType: "mechanism_visualization",
        requiredTool: "ray_overlay",
        sceneUpdates: ["showRay"],
        stageTextPatterns: ["光路", "反射", "眼睛", "反向延长线", "虚像"],
        targetEvidence: "学生区分真实反射光路和反向延长线的几何构造。",
        completionRules: ["visual_support_opened", "student_explained_mechanism"]
      }
    ],
    reportTemplate: {
      requiredSections: ["learningGoal", "completedTasks", "observedEvidence", "studentConclusions", "coreConceptsLearned", "finalExplanation", "teacherFeedback"]
    }
  }
};

function getExperimentAdapter(experimentType = "plane_mirror") {
  return EXPERIMENT_ADAPTERS[experimentType] || {
    experimentType,
    title: "通用虚拟实验",
    worldModel: { entities: {}, invariants: [], requiredFinalClaims: [] },
    evidenceOperations: [],
    reportTemplate: { requiredSections: [] }
  };
}

function buildExperimentWorldModel({ experimentType = "plane_mirror", labState = {}, currentStage = {}, tutorState = {} } = {}) {
  const adapter = getExperimentAdapter(experimentType);
  return {
    experimentType: adapter.experimentType,
    title: adapter.title,
    worldModel: adapter.worldModel,
    currentObservableState: {
      objectDistance: labState.objectDistance,
      imageDistance: labState.imageDistance,
      distancesEqual: Number(labState.objectDistance) === Number(labState.imageDistance),
      objectX: labState.objectX,
      imageX: labState.imageX,
      mirrorX: labState.mirrorX,
      showRay: Boolean(labState.showRay),
      showSymmetryLine: Boolean(labState.showSymmetryLine),
      measurementMode: Boolean(labState.measurementMode),
      measurementStep: labState.measurementStep || "idle",
      measurementRecords: labState.measurementRecords || null,
      manualMeasurement: labState.manualMeasurement || null,
      ruler: labState.ruler || null
    },
    currentStage: {
      title: currentStage?.stageName || currentStage?.title || "",
      task: currentStage?.experimentTask || currentStage?.inquiryTask || currentStage?.studentAction || "",
      expectedThinking: currentStage?.expectedStudentThinkingBehavior || currentStage?.advanceCondition || ""
    },
    instructionForModel: "先用这个实验世界模型理解学生说法，再决定教学策略；不要把实验现象交给模型自由想象。"
  };
}

function relationPatternsForAdapter(adapter = getExperimentAdapter("plane_mirror")) {
  if (adapter.experimentType !== "plane_mirror") return [];
  return [
    {
      relation: "real_light_passes_through_mirror",
      subject: "real_light",
      object: "mirror",
      evidence: [/光.*(透过|穿过|通过).*镜/u, /(透过|穿过|通过).*镜.*光/u, /光.*到.*镜后/u],
      explanation: "真实光线不应被表述为穿过平面镜进入镜后区域。"
    },
    {
      relation: "real_light_goes_behind_mirror",
      subject: "real_light",
      object: "behind_mirror",
      evidence: [/真实光线.*镜后/u, /镜后.*真实光线/u, /光线.*镜后.*(会聚|形成|到达)/u],
      explanation: "镜后位置对应反向延长线，不是真实光线会聚区域。"
    },
    {
      relation: "screen_receives_virtual_image",
      subject: "paper_or_screen",
      object: "virtual_image",
      evidence: [/(白纸|光屏|纸).*接(住|到).*像/u, /(承接|接住).*平面镜.*像/u],
      explanation: "平面镜成的是虚像，不能在白纸或光屏上承接为真实像。"
    },
    {
      relation: "real_light_reflects_at_mirror",
      subject: "real_light",
      object: "mirror",
      evidence: [/反射/u, /镜面.*反射/u],
      positive: true
    },
    {
      relation: "reflected_light_enters_eye",
      subject: "reflected_light",
      object: "eye",
      evidence: [/进入.*(眼|眼睛)/u, /(眼|眼睛).*看到/u],
      positive: true
    },
    {
      relation: "backward_extension_indicates_virtual_image",
      subject: "backward_extension",
      object: "virtual_image_position",
      evidence: [/反向延长线/u, /延长线.*(镜后|像)/u],
      positive: true
    },
    {
      relation: "virtual_image_is_behind_mirror",
      subject: "virtual_image",
      object: "behind_mirror",
      evidence: [/像.*镜后/u, /镜后.*像/u, /虚像/u],
      positive: true
    },
    {
      relation: "object_distance_equals_image_distance",
      subject: "object_image_distance",
      object: "mirror",
      evidence: [/物距.*像距.*(相等|一样|相同)/u, /(像距|物距).*(相等|一样|相同)/u, /等距/u],
      positive: true
    },
    {
      relation: "object_image_symmetric_about_mirror",
      subject: "object_and_image",
      object: "mirror",
      evidence: [/对称/u, /关于镜面/u, /对应/u],
      positive: true
    }
  ];
}

function extractStudentClaims({ studentMessage = "", experimentType = "plane_mirror" } = {}) {
  const text = String(studentMessage || "").trim();
  if (!text || text === "__OPENING__") return { claims: [], extractionMode: "empty" };
  const adapter = getExperimentAdapter(experimentType);
  const claims = [];
  for (const pattern of relationPatternsForAdapter(adapter)) {
    const matched = (pattern.evidence || []).some((regex) => regex.test(text));
    if (matched) {
      claims.push({
        subject: pattern.subject,
        relation: pattern.relation,
        object: pattern.object,
        modality: pattern.positive ? "asserted" : "problematic_assertion",
        confidence: 0.74,
        rawText: text,
        explanation: pattern.explanation || ""
      });
    }
  }
  return {
    claims,
    extractionMode: "adapter_relation_patterns",
    note: "学生自然语言先转成科学主张，再与实验世界模型比对；不是直接关键词判分。"
  };
}

function checkPhysicsConsistency({ experimentWorldModel = {}, studentClaims = {} } = {}) {
  const invariants = experimentWorldModel?.worldModel?.invariants || [];
  const claims = studentClaims?.claims || [];
  const contradictions = [];
  const satisfiedClaims = [];
  for (const claim of claims) {
    const relatedInvariant = invariants.find((invariant) => (invariant.contradictionRelations || []).includes(claim.relation));
    if (relatedInvariant) {
      contradictions.push({
        invariantId: relatedInvariant.id,
        invariant: relatedInvariant.statement,
        claim,
        correctionTarget: claim.explanation || relatedInvariant.statement
      });
    }
    if (claim.modality === "asserted") satisfiedClaims.push(claim.relation);
  }
  const requiredFinalClaims = experimentWorldModel?.worldModel?.requiredFinalClaims || [];
  const missingRequiredFinalClaims = requiredFinalClaims.filter((relation) => !satisfiedClaims.includes(relation));
  return {
    ok: contradictions.length === 0,
    contradictions,
    satisfiedClaims: uniqueStrings(satisfiedClaims, 20),
    missingRequiredFinalClaims,
    instructionForModel: contradictions.length
      ? "学生主张与实验世界模型冲突时，应先帮助学生重述机制，不能直接推进或生成报告。"
      : "未发现与实验世界模型冲突的学生主张。"
  };
}

function stageTextForCapability(stage = {}) {
  return compactText(
    stage?.title,
    stage?.stageName,
    stage?.pedagogicalMove,
    stage?.experimentTask,
    stage?.inquiryTask,
    stage?.studentAction,
    stage?.tutorAction,
    stage?.advanceCondition,
    stage?.expectedStudentThinkingBehavior,
    stage?.allowedSceneUpdates,
    stage?.requiredMaterials,
    stage?.targetConcepts
  );
}

function relevantEvidenceOperations({ experimentType = "plane_mirror", currentStage = {}, tutorState = {} } = {}) {
  const adapter = getExperimentAdapter(experimentType);
  const text = stageTextForCapability(currentStage);
  return (adapter.evidenceOperations || []).filter((operation) => {
    const sceneMatch = (operation.sceneUpdates || []).some((key) => (currentStage.allowedSceneUpdates || []).includes(key));
    const textMatch = (operation.stageTextPatterns || []).some((kw) => text.includes(kw));
    const materialMatch = (tutorState?.materials?.currentActive || []).some((m) => {
      const mText = compactText(m.id, m.name, m.kind, m.role, m.affordance);
      return mText.includes(operation.requiredTool) || mText.includes("刻度尺") && operation.requiredTool === "draggable_ruler";
    });
    return sceneMatch || textMatch || materialMatch;
  });
}

function normalizeMeasurementRecords(records = {}) {
  if (!records || typeof records !== "object") return { trials: [] };
  if (Array.isArray(records.trials)) {
    return { trials: records.trials.filter((trial) => trial && typeof trial === "object") };
  }
  const trials = [];
  if (records.first) trials.push({ trialId: "first", ...(records.first || {}) });
  if (records.second) trials.push({ trialId: "second", ...(records.second || {}) });
  return { trials };
}

function trialHasObjectAndImageDistance(trial = {}) {
  return Number.isFinite(Number(trial.objectDistance)) && Number.isFinite(Number(trial.imageDistance));
}

function studentReportsManualDistanceEvidence(text = "") {
  const source = String(text || "");
  const hasDistanceTerm = /物距|像距|距离|A.?B|读数|刻度尺|尺|测量|等距/.test(source);
  const hasNumber = /\d+(?:\.\d+)?\s*(?:px|像素|厘米|cm|格)?/i.test(source);
  const hasEquality = /相等|一样|相同|差不多|接近|等距|都是|同样/.test(source);
  return Boolean(hasDistanceTerm && (hasNumber || hasEquality));
}

function manualMeasurementToolVisible(labState = {}) {
  return Boolean(
    labState.measurementMode === true ||
    labState.showRuler === true ||
    labState.showDistance === true ||
    labState.manualMeasurement?.toolVisible === true ||
    labState.ruler?.manualReadout === true ||
    Number.isFinite(Number(labState.ruler?.measuredLength))
  );
}

function assessMeasurementOperation({ labState = {}, operation = {}, studentMessage = "" } = {}) {
  const records = normalizeMeasurementRecords(labState.measurementRecords);
  const toolVisible = manualMeasurementToolVisible(labState);
  const measuredLength = Number(labState.ruler?.measuredLength ?? labState.manualMeasurement?.measuredLength);
  const hasToolReadout = Number.isFinite(measuredLength) && measuredLength > 0;
  const studentReported = studentReportsManualDistanceEvidence(studentMessage);

  // 现在的测量工具是“学生手动读数”模式：系统只提供可拖动 A/B 距离尺，
  // 不再保存第一组/第二组 measurementRecords，也不要求点击记录按钮。
  // 因此 operationEvidence 的职责只确认“工具是否可用”；是否真正比较出规律由大模型根据学生回答判断。
  const ok = toolVisible;
  const missing = [];
  if (!toolVisible) missing.push("需要先打开可拖动 A/B 距离尺");

  return {
    operationId: operation.id,
    operationType: operation.operationType,
    targetEvidence: operation.targetEvidence,
    ok,
    requiresOperation: true,
    completion: {
      mode: "manual_distance_readout_no_system_record",
      toolVisible,
      measuredLength: hasToolReadout ? Math.round(measuredLength) : null,
      studentReported,
      recordsIgnored: true,
      records
    },
    missing,
    studentFacingNextAction: ok
      ? (studentReported
          ? "你已经报告了测量读数或比较结论。现在可以用这些读数说明物距和像距的关系。"
          : "请用 A/B 距离尺分别测量物体到镜面、镜面到像的距离，然后把你读到的两个数字或比较结果告诉我。")
      : "请先打开当前阶段的可拖动 A/B 距离尺，再拖动两端完成测量。"
  };
}

function measurementNextActionMessage(step = "manual_readout") {
  return "请用 A/B 距离尺分别测量物体到镜面、镜面到像的距离。系统不会自动记录数据，你只需要把自己读到的数字或比较结果告诉 AI 导师。";
}


function shouldRequireAllEvidenceOperations(stageText = "", assessments = []) {
  const text = String(stageText || "");
  if (assessments.length <= 1) return true;
  // 默认把同一阶段中的“测量 / 对称线 / 验证物体 / 光路”视为可替代证据支架，
  // 只有路线文本明确要求“全部/同时/依次完成”时才要求全部满足。
  return /全部|都要|都需|同时|依次|分别完成|逐一|所有|每个|两项都|三项都/.test(text);
}

function assessEvidenceOperations({ experimentType = "plane_mirror", labState = {}, currentStage = {}, tutorState = {}, studentMessage = "" } = {}) {
  const operations = relevantEvidenceOperations({ experimentType, currentStage, tutorState });
  const assessments = operations.map((operation) => {
    if (operation.operationType === "measurement") return assessMeasurementOperation({ labState, operation, studentMessage });
    const supportShown = (operation.sceneUpdates || []).some((key) => labState[key] === true);
    return {
      operationId: operation.id,
      operationType: operation.operationType,
      targetEvidence: operation.targetEvidence,
      ok: supportShown,
      requiresOperation: true,
      completion: { supportShown },
      missing: supportShown ? [] : [`需要先打开或使用：${(operation.sceneUpdates || []).join("、")}`],
      studentFacingNextAction: supportShown ? "请用刚才看到的证据说明你的判断。" : `请先使用当前阶段提供的实验辅助：${(operation.sceneUpdates || []).join("、")}。`
    };
  });
  const stageText = stageTextForCapability(currentStage);
  const satisfiedOperations = assessments.filter((item) => item.ok);
  const requiresAll = shouldRequireAllEvidenceOperations(stageText, assessments);
  const ok = assessments.length === 0 || (requiresAll
    ? satisfiedOperations.length === assessments.length
    : satisfiedOperations.length > 0);
  const firstMissing = assessments.find((item) => !item.ok);
  return {
    requiresOperation: assessments.length > 0,
    evidenceCombinationMode: requiresAll ? "all_required" : "any_sufficient",
    ok,
    operations: assessments,
    satisfiedOperations,
    missing: ok ? [] : assessments.flatMap((item) => item.missing || []),
    nextAction: ok
      ? "当前阶段已经有可用的操作证据支架。请根据学生自己的观察、读数或解释判断是否推进。"
      : firstMissing?.studentFacingNextAction || "当前阶段不需要额外操作证据。",
    instructionForModel: "阶段推进要看学生是否形成可解释的证据链。若当前阶段列出多个实验辅助，除非路线明确写着必须全部完成，否则任一合适证据支架满足即可继续；不要因为未打开其他可替代辅助而卡住。手动测量模式下系统不保存 measurementRecords；如果距离尺已显示，并且学生报告了测量读数、数量比较或等距结论，可将其视为有效证据；不要要求系统记录数据；只依据学生口头报告的读数。"
  };
}


function stageSemanticEvidenceMatches({ studentMessage = "", currentStage = {}, evidenceOperationAssessment = {}, physicsConsistency = {}, stageAssessment = {} } = {}) {
  const text = String(studentMessage || "").trim();
  if (!text || text === "__OPENING__") return { ok: false, reason: "empty_or_opening" };
  if (physicsConsistency && physicsConsistency.ok === false) return { ok: false, reason: "physics_inconsistent" };
  const stageText = stageTextForCapability(currentStage);
  const merged = `${stageText} ${text}`;
  const hasGeneralEvidenceLanguage = /观察到|看到|发现|说明|所以|因此|比较|证据|结果|支持|不支持|相等|一样|对应|对称|虚像|反射|光路|眼睛|反向延长线|镜后/.test(text);
  const hasModelPositiveSignal = Boolean(
    stageAssessment?.requiredBehavioursCompleted ||
    stageAssessment?.conceptRelevantExpressionFound ||
    stageAssessment?.evidenceUsedInExplanation
  );
  const reportsMeasurement = studentReportsManualDistanceEvidence(text);
  const satisfiedMeasurement = (evidenceOperationAssessment?.satisfiedOperations || evidenceOperationAssessment?.operations || [])
    .some((op) => op?.operationType === "measurement" && op?.ok);
  if (/物距|像距|距离|等距|测量|刻度尺|A.?B/.test(stageText) && satisfiedMeasurement && reportsMeasurement) {
    return { ok: true, reason: "manual_measurement_student_reported" };
  }
  if (/对称|对应|位置关系/.test(merged) && /对称|对应|两边|关于镜面|相等|一样/.test(text)) {
    return { ok: true, reason: "symmetry_or_relation_expressed" };
  }
  if (/光路|反射|眼睛|反向延长线|虚像|镜后/.test(merged) && /反射|眼睛|反向延长线|虚像|镜后|看起来|不是实物/.test(text)) {
    return { ok: true, reason: "mechanism_explanation_expressed" };
  }
  if (evidenceOperationAssessment?.ok && looksLikeSubstantiveStudentAnswer(text) && (hasGeneralEvidenceLanguage || hasModelPositiveSignal)) {
    return { ok: true, reason: "operation_satisfied_and_substantive_answer" };
  }
  if (!evidenceOperationAssessment?.requiresOperation && looksLikeSubstantiveStudentAnswer(text) && (hasGeneralEvidenceLanguage || hasModelPositiveSignal)) {
    return { ok: true, reason: "substantive_non_operation_stage_answer" };
  }
  return { ok: false, reason: "semantic_evidence_not_enough" };
}

function shouldBridgeStageAdvance({ studentMessage = "", currentStage = {}, evidenceOperationAssessment = {}, physicsConsistency = {}, stageAssessment = {}, safeStageIndex = 0, roadmap = [] } = {}) {
  if (studentMessage === "__OPENING__") return { force: false, reason: "opening_turn" };
  if (stageAssessment?.canAdvance) return { force: false, reason: "model_already_allows_advance" };
  if (physicsConsistency && physicsConsistency.ok === false) return { force: false, reason: "physics_gate_blocked" };
  const maxStageIndex = Math.max((roadmap || []).length - 1, 0);
  if (safeStageIndex >= maxStageIndex) return { force: false, reason: "final_stage_has_own_completion_logic" };
  if (evidenceOperationAssessment?.requiresOperation && !evidenceOperationAssessment?.ok) {
    return { force: false, reason: "operation_evidence_not_satisfied" };
  }
  const semantic = stageSemanticEvidenceMatches({ studentMessage, currentStage, evidenceOperationAssessment, physicsConsistency, stageAssessment });
  return semantic.ok
    ? { force: true, reason: `semantic_bridge:${semantic.reason}` }
    : { force: false, reason: semantic.reason };
}

function buildStageCompletionCapabilityGate({ studentMessage = "", currentStage = {}, route = {}, physicsConsistency = {}, evidenceOperationAssessment = {} } = {}) {
  const blockers = [];
  if (studentMessage === "__OPENING__") blockers.push({ type: "opening_turn", message: "开场轮不能推进阶段。" });
  if (physicsConsistency && physicsConsistency.ok === false) {
    blockers.push({
      type: "physics_consistency",
      message: physicsConsistency.contradictions?.[0]?.correctionTarget || "学生解释与实验世界模型冲突。",
      policy: "correct_contradiction"
    });
  }
  if (evidenceOperationAssessment?.requiresOperation && !evidenceOperationAssessment.ok) {
    blockers.push({
      type: "operation_evidence",
      message: evidenceOperationAssessment.nextAction || "需要先完成实验操作证据链。",
      policy: "request_operation"
    });
  }
  return {
    ok: blockers.length === 0,
    blockers,
    completionRule: "manualMeasurement.toolVisible && physicsConsistency.ok && modelStageAssessment.canAdvance",
    currentStage: currentStage?.stageName || currentStage?.title || "",
    isFinalStage: Boolean(route?.isFinalStage)
  };
}

function capabilityResponseFromGate(gate = {}) {
  const blocker = (gate.blockers || [])[0];
  if (!blocker) return "";
  if (blocker.policy === "correct_contradiction") {
    return `你已经在尝试解释机制了，但这里有一个关系需要先修正：${blocker.message} 请把“真实光线怎样传播”和“像的位置怎样判断”分开再说一遍。`;
  }
  if (blocker.policy === "request_operation") return blocker.message;
  return blocker.message || "这一步还需要补充证据后再继续。";
}

function buildReportState({ report = null, sessionStatus = "in_progress", formats = ["html", "json"] } = {}) {
  const ready = Boolean(report) || sessionStatus === "completed";
  return {
    ready,
    generatedAt: ready ? new Date().toISOString() : null,
    formats,
    report: report || null
  };
}

function normalizeTutorHttpBodyReportState(body = {}) {
  const report = body?.experimentReport || body?.report || body?.reportState?.report || null;
  const sessionStatus = body?.sessionStatus || (report ? "completed" : "in_progress");
  const reportState = body?.reportState && typeof body.reportState === "object"
    ? { ...buildReportState({ report, sessionStatus }), ...body.reportState, report }
    : buildReportState({ report, sessionStatus });
  return {
    ...body,
    experimentReport: report,
    report,
    reportState,
    finalReportReady: Boolean(reportState.ready),
    exportReady: Boolean(reportState.ready),
    sessionStatus: reportState.ready ? "completed" : sessionStatus
  };
}

function emptyExperimentReport({ experimentTitle = "", roadmap = [], learnerMemory = {}, conceptStrategy = null } = {}) {
  const memory = normalizeLearnerMemory(learnerMemory);
  return {
    experimentTitle: experimentTitle || conceptStrategy?.experimentTitle || conceptStrategy?.title || "虚拟实验报告",
    learningGoal: conceptStrategy?.coreConcept || conceptStrategy?.summary || "完成虚拟实验探究，并用证据解释核心现象。",
    completedTasks: (roadmap || []).map((stage, index) => stage.stageName || stage.title || stage.experimentTask || `阶段${index + 1}`),
    observedEvidence: memory.observedEvidence,
    studentConclusions: memory.conceptRelevantStatements,
    coreConceptsLearned: uniqueStrings([
      ...(conceptStrategy?.coreConcepts || []).map((c) => c?.name || c?.title || c?.concept).filter(Boolean),
      ...(conceptStrategy?.concepts || []).map((c) => c?.name || c?.title || c?.concept).filter(Boolean)
    ], 10),
    finalExplanation: memory.summaryForNextTurn || "学生已经完成主要观察和解释。",
    remainingConfusions: memory.unresolvedConfusions,
    teacherFeedback: "本次实验已完成。建议学生继续用自己的话说明证据与结论之间的关系。"
  };
}

async function generateExperimentReportNode({ sessionId = "default", roadmap = [], conceptStrategy = null, rawConceptPackage = null, learnerMemory = {}, dialogueHistory = [], labState = {}, tutorState = {}, finalEvaluation = null, finalStudentMessage = "" } = {}) {
  const fallback = emptyExperimentReport({
    experimentTitle: conceptStrategy?.experimentTitle || rawConceptPackage?.experimentTitle || tutorState?.lab?.labState?.experiment || "虚拟实验报告",
    roadmap,
    learnerMemory,
    conceptStrategy
  });
  if (!client) return fallback;
  try {
    const completionPromise = client.chat.completions.create({
      model: MODEL,
      temperature: 0.25,
      messages: [
        {
          role: "system",
          content: [
            "你是虚拟科学实验的实验报告整理器。",
            "请根据学生的学习记忆、对话历史、路线和核心概念，生成结构化实验报告。",
            "报告必须基于学生已经做过/说过/观察到的内容；可以整理，但不要凭空添加学生没有完成的实验行为。",
            "只返回 JSON，不要 markdown。"
          ].join("\n")
        },
        {
          role: "user",
          content: JSON.stringify({
            requiredSchema: {
              experimentTitle: "string",
              learningGoal: "string",
              completedTasks: "array<string>",
              observedEvidence: "array<string>",
              studentConclusions: "array<string>",
              coreConceptsLearned: "array<string>",
              finalExplanation: "string",
              remainingConfusions: "array<string>",
              teacherFeedback: "string"
            },
            learnerMemory: normalizeLearnerMemory(learnerMemory),
            dialogueHistory: [
              ...(dialogueHistory || []).slice(-23),
              ...(finalStudentMessage ? [{ role: "student", content: finalStudentMessage }] : [])
            ],
            finalEvaluation,
            roadmap,
            conceptStrategy,
            conceptPackage: rawConceptPackage,
            labState
          })
        }
      ]
    });
    const completion = await withTimeout(completionPromise, REPORT_GENERATION_TIMEOUT_MS, null, "experiment-report-generation");
    if (!completion) return fallback;
    const parsed = safeJsonParse(completion.choices?.[0]?.message?.content || "", null);
    if (!parsed || typeof parsed !== "object") return fallback;
    return {
      experimentTitle: String(parsed.experimentTitle || fallback.experimentTitle),
      learningGoal: String(parsed.learningGoal || fallback.learningGoal),
      completedTasks: uniqueStrings(parsed.completedTasks || fallback.completedTasks, 20),
      observedEvidence: uniqueStrings(parsed.observedEvidence || fallback.observedEvidence, 20),
      studentConclusions: uniqueStrings(parsed.studentConclusions || fallback.studentConclusions, 20),
      coreConceptsLearned: uniqueStrings(parsed.coreConceptsLearned || fallback.coreConceptsLearned, 12),
      finalExplanation: String(parsed.finalExplanation || fallback.finalExplanation),
      remainingConfusions: uniqueStrings(parsed.remainingConfusions || fallback.remainingConfusions, 10),
      teacherFeedback: String(parsed.teacherFeedback || fallback.teacherFeedback)
    };
  } catch (error) {
    console.warn("[report generator failed]", error.message);
    return fallback;
  }
}


async function generateFinalEvaluationNode({
  sessionId = "default",
  roadmap = [],
  learnerMemory = {},
  dialogueHistory = [],
  conceptStrategy = null,
  rawConceptPackage = null,
  labState = {},
  tutorState = {},
  stageAssessment = {},
  physicsConsistency = {},
  finalStudentMessage = ""
} = {}) {
  const fallback = {
    status: "completed",
    canGenerateReport: true,
    evaluatedAt: new Date().toISOString(),
    dimensions: {
      conceptUnderstanding: {
        label: "核心概念理解",
        summary: "学生已经达到原 AI 导师判定的最终阶段完成条件。"
      },
      evidenceUse: {
        label: "证据使用",
        summary: "学生已经依据本轮实验中的操作、观察或测量形成解释。"
      },
      scientificExplanation: {
        label: "科学解释",
        summary: "学生已经完成最终解释，报告可以整理其证据链与结论。"
      }
    },
    strengths: [],
    improvementSuggestions: [],
    studentFacingFeedback: "你已经完成了最后的解释，并能把本次实验中的操作、观察和证据联系起来。",
    internalChecks: {
      physicsConsistency: {
        ok: physicsConsistency?.ok !== false,
        contradictions: Array.isArray(physicsConsistency?.contradictions) ? physicsConsistency.contradictions : [],
        checkedBy: "ai_tutor_world_model",
        studentFacing: false
      }
    },
    policy: "evaluation_runs_before_report_without_reopening_completed_stage"
  };
  if (!client) {
    saveFinalEvaluation(sessionId, fallback);
    return fallback;
  }
  try {
    const completion = await withTimeout(client.chat.completions.create({
      model: MODEL,
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content: [
            "你是虚拟科学实验的最终学习评价器。",
            "AI 导师已经依据原有阶段推进逻辑判定最后阶段完成；你的职责是先整理完整评价，再把评价交给报告生成器。",
            "不得重新打开已经完成的阶段，不得要求学生补充名为‘物理一致性’的内容。",
            "物理一致性是系统内部质量审计，只检查导师、实验现象和报告是否符合世界模型，不能作为学生评分项。",
            "只评价学生学习表现：概念理解、证据使用、科学解释、探究过程。",
            "必须生成 studentFacingFeedback：它是 AI 导师对学生最后回答和整个实验过程的自然收束性评价。",
            "studentFacingFeedback 要先具体回应学生最后一句话；若表述不够严谨，应先肯定其抓住的正确线索，再由导师补充准确科学解释，不能把补全责任重新交给学生。",
            "studentFacingFeedback 必须从实验过程出发，而不是只说‘已经完成’：先回应学生最后一句，再按‘做了什么操作—观察到什么现象或数据—这些证据支持什么结论’进行收束。",
            "studentFacingFeedback 要具体点出本次实验已经完成的关键操作、观察、测量、验证和结论；至少包含一个具体操作和一个具体实验现象或数据，不能只使用‘操作、观察和证据联系起来’这类抽象套话。",
            "studentFacingFeedback 不能要求学生回看、重做、补充或回答任何问题。",
            "studentFacingFeedback 不能出现问号，也不能出现‘在生成报告前’‘还差一步’‘请再说明’等新任务语言。",
            "不要在 studentFacingFeedback 中声称报告已经生成；系统会在报告真正生成后统一追加提示。",
            "只返回 JSON，不要 markdown。"
          ].join("\n")
        },
        {
          role: "user",
          content: JSON.stringify({
            requiredSchema: {
              status: "completed",
              canGenerateReport: true,
              dimensions: {
                conceptUnderstanding: { label: "核心概念理解", summary: "string" },
                evidenceUse: { label: "证据使用", summary: "string" },
                scientificExplanation: { label: "科学解释", summary: "string" },
                inquiryProcess: { label: "探究过程", summary: "string" }
              },
              strengths: ["string"],
              improvementSuggestions: ["string"],
              studentFacingFeedback: "string"
            },
            latestStudentMessage: finalStudentMessage,
            stageAssessment,
            internalPhysicsAudit: physicsConsistency,
            phenomenonFeedback: labState?.phenomenonFeedback || null,
            learnerMemory: normalizeLearnerMemory(learnerMemory),
            dialogueHistory: [
              ...(dialogueHistory || []).slice(-29),
              ...(finalStudentMessage ? [{ role: "student", content: finalStudentMessage }] : [])
            ],
            roadmap,
            conceptStrategy,
            conceptPackage: rawConceptPackage,
            labState,
            tutorStateSummary: {
              task: tutorState?.task,
              concept: tutorState?.concept,
              learner: tutorState?.learner
            }
          })
        }
      ]
    }), REPORT_GENERATION_TIMEOUT_MS, null, "final-evaluation");
    const parsed = completion ? safeJsonParse(completion.choices?.[0]?.message?.content || "", null) : null;
    const evaluation = {
      ...fallback,
      ...(parsed && typeof parsed === "object" ? parsed : {}),
      status: "completed",
      canGenerateReport: true,
      evaluatedAt: new Date().toISOString(),
      internalChecks: fallback.internalChecks,
      policy: fallback.policy
    };
    saveFinalEvaluation(sessionId, evaluation);
    return evaluation;
  } catch (error) {
    console.warn("[final evaluation failed]", error.message);
    saveFinalEvaluation(sessionId, fallback);
    return fallback;
  }
}

function routeAfterStageAssessment({ canAdvance = false, safeStageIndex = 0, roadmap = [], currentStatus = "in_progress" } = {}) {
  const maxStageIndex = Math.max((roadmap || []).length - 1, 0);
  const isFinalStage = safeStageIndex >= maxStageIndex;
  if (currentStatus === "completed") {
    return { nextNode: "END", sessionStatus: "completed", nextStageIndex: safeStageIndex, isFinalStage, shouldAdvance: false, shouldGenerateReport: false };
  }
  if (!canAdvance) {
    return { nextNode: "TutorResponder", sessionStatus: "in_progress", nextStageIndex: safeStageIndex, isFinalStage, shouldAdvance: false, shouldGenerateReport: false };
  }
  if (isFinalStage) {
    return { nextNode: "ReportGenerator", sessionStatus: "ready_to_complete", nextStageIndex: safeStageIndex, isFinalStage, shouldAdvance: false, shouldGenerateReport: true };
  }
  return { nextNode: "TutorResponder", sessionStatus: "in_progress", nextStageIndex: Math.min(safeStageIndex + 1, maxStageIndex), isFinalStage, shouldAdvance: true, shouldGenerateReport: false };
}

function normalizeTutorDecision(raw = {}, fallback = {}) {
  const learnerMemoryUpdate = raw.learnerMemoryUpdate && typeof raw.learnerMemoryUpdate === "object"
    ? raw.learnerMemoryUpdate
    : {};
  const stageAssessment = raw.stageAssessment && typeof raw.stageAssessment === "object"
    ? raw.stageAssessment
    : {};
  const dialoguePlanning = raw.dialoguePlanning && typeof raw.dialoguePlanning === "object"
    ? raw.dialoguePlanning
    : {};

  return {
    reply: typeof raw.reply === "string" && raw.reply.trim() ? raw.reply.trim() : fallback.reply,
    learnerMemoryUpdate,
    stageAssessment: {
      requiredBehavioursCompleted: Boolean(stageAssessment.requiredBehavioursCompleted),
      conceptRelevantExpressionFound: Boolean(stageAssessment.conceptRelevantExpressionFound),
      evidenceUsedInExplanation: Boolean(stageAssessment.evidenceUsedInExplanation),
      canAdvance: Boolean(stageAssessment.canAdvance),
      missingReason: String(stageAssessment.missingReason || "").trim(),
      reasoning: String(stageAssessment.reasoning || stageAssessment.reason || "").trim()
    },
    dialoguePlanning: {
      primaryDialogueIntent: String(dialoguePlanning.primaryDialogueIntent || raw.primaryDialogueIntent || "scaffold_response").trim(),
      whyThisIntent: String(dialoguePlanning.whyThisIntent || "").trim(),
      avoidRepeating: uniqueStrings(dialoguePlanning.avoidRepeating || [], 10),
      nextTutorGoal: String(dialoguePlanning.nextTutorGoal || "").trim()
    },
    sceneUpdate: raw.sceneUpdate && typeof raw.sceneUpdate === "object" ? raw.sceneUpdate : {},
    pedagogicalReason: String(raw.pedagogicalReason || dialoguePlanning.whyThisIntent || "").trim()
  };
}


function slotLabelMapFromContract(contract = {}) {
  const map = new Map();
  for (const slot of Array.isArray(contract.requiredSlots) ? contract.requiredSlots : []) {
    if (typeof slot === "string") map.set(slot, slot);
    else if (slot && typeof slot === "object") map.set(String(slot.id || slot.label || ""), String(slot.label || slot.id || ""));
  }
  return map;
}

function guidanceForMissingSlot(slotId = "") {
  const map = {
    student_prediction: {
      learnerState: "学生还没有明确说出自己的预测。",
      tutorGoal: "先让学生在操作前表达自己的判断。",
      suggestedTutorMove: "请用自然语言邀请学生说出：如果移动蜡烛，他认为镜中的像会怎样变化。",
      suggestedSceneUpdate: { predictionMode: true }
    },
    movement_observation: {
      learnerState: "学生已经表达了预测或想法，但还没有完成实际拖动物体后的观察报告。",
      tutorGoal: "引导学生通过真实操作核对自己的预测。",
      suggestedTutorMove: "请承认学生已经提出预测，然后让学生实际左右拖动、上下拖动蜡烛，观察镜中像是否跟着变化，并报告看到的现象。",
      suggestedSceneUpdate: { predictionMode: true }
    },
    image_location_description: {
      learnerState: "学生还没有清楚描述镜中像看起来在哪里。",
      tutorGoal: "引导学生先把直观看到的位置说清楚。",
      suggestedTutorMove: "请让学生观察镜子里的像，并用自己的话描述它看起来在镜面的哪一侧、哪个位置。"
    },
    image_not_touchable_question: {
      learnerState: "学生还没有意识到‘看得见但不能直接触碰’这一现象差异。",
      tutorGoal: "引导学生提出值得解释的问题，而不是直接给出虚像结论。",
      suggestedTutorMove: "请让学生比较镜中像和真实物体：哪些地方像真实物体，哪些地方又不像。"
    },
    student_reported_object_distance: {
      learnerState: "学生还没有报告物体到镜面的距离读数。",
      tutorGoal: "引导学生自己使用 A/B 距离尺读取物距。",
      suggestedTutorMove: "请让学生拖动 A、B 两端对齐物体和镜面之间的位置，读取 A-B 距离后告诉你。不要说系统会自动记录。",
      suggestedSceneUpdate: { measurementMode: true, showRuler: true }
    },
    student_reported_image_distance: {
      learnerState: "学生还没有报告像到镜面的距离读数。",
      tutorGoal: "引导学生自己使用 A/B 距离尺读取像距。",
      suggestedTutorMove: "请让学生把 A/B 距离尺移到镜面和镜中像对应位置之间，读取第二个距离并告诉你。不要直接给出现成数值。",
      suggestedSceneUpdate: { measurementMode: true, showRuler: true }
    },
    distance_comparison_statement: {
      learnerState: "学生已经可能有读数，但还没有把两侧距离进行比较。",
      tutorGoal: "引导学生把读数关系转化为证据表达。",
      suggestedTutorMove: "请让学生比较刚才两个读数是接近、相等还是不同，并说明这个比较支持或挑战了什么想法。"
    },
    two_sides_of_mirror: {
      learnerState: "学生还没有说清楚物体和像分别位于镜面的哪一侧。",
      tutorGoal: "引导学生整理空间位置关系。",
      suggestedTutorMove: "请让学生看着画面描述真实物体和镜中像分别在镜面的哪一边。",
      suggestedSceneUpdate: { showSymmetryLine: true }
    },
    symmetry_relation: {
      learnerState: "学生还没有用自己的话概括物体和像相对于镜面的对应关系。",
      tutorGoal: "引导学生从观察中整理位置对应，而不是直接告诉结论。",
      suggestedTutorMove: "请让学生观察辅助线和拖动前后的变化，用自己的话说出两边位置有什么保持稳定的关系。",
      suggestedSceneUpdate: { showSymmetryLine: true }
    },
    probe_or_paper_used: {
      learnerState: "学生还没有使用白纸或验证物体进行位置检验。",
      tutorGoal: "引导学生通过参照物核对自己看到的位置。",
      suggestedTutorMove: "请让学生把白纸或验证物体拖到自己认为合适的位置附近，观察画面变化，再报告实际看到的结果。不要提前说白纸接不住像。",
      suggestedSceneUpdate: { showProbeObject: true }
    },
    position_consistent_with_previous_evidence: {
      learnerState: "学生还没有把白纸/验证物体观察与前面的距离或位置证据联系起来。",
      tutorGoal: "引导学生把多个证据放在一起比较。",
      suggestedTutorMove: "请让学生说明这次白纸或验证物体的观察结果，和前面的读数、位置辅助线观察是否一致。"
    },
    real_ray_path: {
      learnerState: "学生还没有描述真实光路。",
      tutorGoal: "引导学生按路径描述光从哪里来、经过哪里、到哪里去。",
      suggestedTutorMove: "请打开或使用光路提示，让学生沿着提示线描述光从蜡烛到镜面再进入眼睛的过程。",
      suggestedSceneUpdate: { showRay: true }
    },
    visual_inference: {
      learnerState: "学生还没有解释为什么人会觉得像来自镜后。",
      tutorGoal: "引导学生把反射光方向与视觉判断联系起来。",
      suggestedTutorMove: "请让学生观察光路方向，并思考眼睛会沿着什么方向判断光好像从哪里来。不要直接替学生说出反向延长线结论。",
      suggestedSceneUpdate: { showRay: true }
    },
    virtual_image_nature: {
      learnerState: "学生还没有区分镜后位置和真实物体。",
      tutorGoal: "引导学生用证据判断镜后是否真的有物体。",
      suggestedTutorMove: "请让学生结合白纸/验证物体或光路观察，说说镜后那个位置是真有物体，还是只是看起来在那里。"
    },
    prior_evidence_link: {
      learnerState: "学生还没有把最终解释与前面收集的证据链联系起来。",
      tutorGoal: "引导学生用前面的观察、读数或位置检验支持自己的解释。",
      suggestedTutorMove: "请让学生回顾前面的观察、读数或白纸检验，说明这些证据如何支持他的解释。"
    }
  };
  return map[slotId] || {
    learnerState: "学生当前阶段还有关键观察、操作或解释没有完成。",
    tutorGoal: "根据路线目标设计下一步自然引导。",
    suggestedTutorMove: "请承认学生已经完成的部分，再用一句清楚的话引导他完成当前阶段最关键的下一步。"
  };
}

function mergeSceneUpdateHints(hints = []) {
  return hints.reduce((acc, hint) => ({ ...acc, ...(hint?.suggestedSceneUpdate || {}) }), {});
}

function buildRouteGuidanceForModel({ routeContractAssessment = null, currentStageRuntime = null, studentMessage = "", labState = {}, currentStage = null } = {}) {
  const contract = currentStageRuntime?.completionContract || null;
  const missingSlots = Array.isArray(routeContractAssessment?.missingSlots) ? routeContractAssessment.missingSlots : [];
  const satisfiedSlots = Array.isArray(routeContractAssessment?.satisfiedSlots) ? routeContractAssessment.satisfiedSlots : [];
  const labelMap = slotLabelMapFromContract(contract || {});
  const missingGuidance = missingSlots.map((slotId) => ({
    slotId,
    label: labelMap.get(slotId) || slotId,
    ...guidanceForMissingSlot(slotId)
  }));
  const primary = missingGuidance[0] || null;
  const complete = routeContractAssessment ? routeContractAssessment.complete === true : null;
  return {
    purpose: "internal_model_guidance_only",
    visibilityRule: "只供大模型理解学生状态和规划下一步，不得逐字输出给学生。",
    currentStageTitle: currentStageRuntime?.title || currentStage?.stageName || currentStage?.title || "当前阶段",
    contractType: contract?.contractType || null,
    complete,
    canAdvanceSuggestion: complete === true,
    satisfiedSlots,
    missingSlots,
    missingSlotLabels: missingSlots.map((slotId) => labelMap.get(slotId) || slotId),
    learnerState: primary?.learnerState || (complete ? "学生已经满足当前阶段的主要完成条件。" : "当前阶段暂未形成明确完成判断。"),
    tutorGoal: primary?.tutorGoal || (complete ? "可以进行阶段小结或准备进入下一阶段。" : "继续围绕当前阶段目标进行自然引导。"),
    suggestedTutorMove: primary?.suggestedTutorMove || (complete ? "请简短确认学生已经完成当前阶段，并自然连接到下一步。" : "请承认学生已有表达，再引导他完成当前阶段最关键的下一步。"),
    suggestedSceneUpdate: mergeSceneUpdateHints(missingGuidance),
    doNotSayToStudent: [
      "不要说 missingSlots、completionContract、requiredSlots、routeContractAssessment 等内部字段。",
      "不要说‘缺少证据’、‘请补充当前任务还缺少的观察、操作或解释证据’这类系统门控话术。",
      "不要把阶段判断、推进条件或 slot 名称直接告诉学生。",
      "不要替学生直接说出标准结论；要把内部判断转化成可操作的下一步观察或表达引导。"
    ],
    studentMessage,
    labStateSummary: {
      predictionMode: Boolean(labState.predictionMode),
      showSymmetryLine: Boolean(labState.showSymmetryLine),
      measurementMode: Boolean(labState.measurementMode || labState.showRuler || labState.showDistance),
      showProbeObject: Boolean(labState.showProbeObject),
      showRay: Boolean(labState.showRay)
    }
  };
}

async function runLegacyTutorLogicImplementation(reqBody = {}) {
  const req = { body: reqBody || {} };
  const {
    sessionId = "default",
    studentMessage = "",
    labState = {},
    dialogueHistory = [],
    roadmap: rawRoadmap = [],
    currentStageIndex = 0,
    conceptStrategy: rawConceptStrategy = null,
    confirmedConceptStrategy: rawConfirmedConceptStrategy = null,
    conceptPackage: rawConceptPackage = null,
    executableRoadmap = [],
    currentStageRuntime = null,
    dialoguePolicy = null,
    measurementToolContract = null,
    routeConstrainedDialogue = false,
    sessionStatus: requestedSessionStatus = null,
    teacherIntervention = null,
    routeVersion = 1
  } = req.body || {};

  if (!studentMessage.trim()) {
    return { statusCode: 400, body: { ok: false, error: "studentMessage is required." } };
  }

  const storedSessionStatus = sessionStatuses.get(sessionId) || "in_progress";
  const currentSessionStatus = requestedSessionStatus || storedSessionStatus;
  if (currentSessionStatus === "completed" && studentMessage !== "__OPENING__") {
    const report = sessionReports.get(sessionId) || null;
    return { statusCode: 200, body: {
      ok: true,
      source: "session-completed",
      reply: report ? "本次实验已经完成。你可以查看下面的实验报告，也可以重新开始一次实验。" : "本次实验已经完成。",
      sessionStatus: "completed",
      finalReportReady: Boolean(report),
      exportReady: Boolean(report),
      experimentReport: report,
      report,
      reportState: buildReportState({ report, sessionStatus: "completed" }),
      currentStageIndex,
      stageProgress: {
        currentStageIndex,
        currentStageCompleted: true,
        conclusionReached: true,
        shouldAdvance: false,
        nextStageIndex: currentStageIndex,
        evidence: "实验会话已经结束。"
      },
      sceneUpdate: {},
      roadmap: normaliseRoadmap(rawRoadmap)
    } };
  }

  let roadmap = normaliseRoadmap(rawRoadmap);
  const conceptStrategySource = rawConceptStrategy || rawConfirmedConceptStrategy || conceptPackageToStrategy(rawConceptPackage, null);
  const conceptStrategy = conceptStrategySource
    ? normalizeConceptStrategy(conceptStrategySource)
    : null;
  if (conceptStrategy) {
    roadmap = enrichRoadmapWithConceptTasks(roadmap, conceptStrategy);
  }
  const maxStageIndex = Math.max(roadmap.length - 1, 0);
  const safeStageIndex = studentMessage === "__OPENING__" ? 0 : Math.max(0, Math.min(Number(currentStageIndex) || 0, maxStageIndex));
  const currentStage = roadmap[safeStageIndex];
  const isFinalStageNow = safeStageIndex >= maxStageIndex;
  const recentTutorQuestions = getRecentTutorQuestions(dialogueHistory);
  const supportiveSceneUpdate = studentMessage === "__OPENING__" ? {} : inferSupportiveSceneUpdate({ currentStage, labState, studentMessage });
  const previousLearnerMemory = normalizeLearnerMemory(sessionLearnerMemories.get(sessionId) || {});
  const tutorState = buildTutorState(
    {
      ...(req.body || {}),
      roadmap,
      currentStageIndex: safeStageIndex,
      conceptStrategy,
      confirmedConceptStrategy: conceptStrategy,
      learnerMemory: previousLearnerMemory,
      sessionStatus: currentSessionStatus
    },
    sessionLogs.get(sessionId) || []
  );

  console.log("\n===== TUTOR STATE V3 LANGGRAPH READY =====");
  console.log(JSON.stringify({
    session: tutorState.session,
    route: tutorState.route,
    controller: {
      graphNode: tutorState.controller?.graphNode,
      nextPolicy: tutorState.controller?.nextPolicy,
      activeMaterialIds: tutorState.controller?.activeMaterialIds,
      allowedActions: tutorState.controller?.allowedActions,
      blockers: tutorState.controller?.blockers
    },
    task: {
      taskId: tutorState.task.taskId,
      taskNumber: tutorState.task.taskNumber,
      title: tutorState.task.title,
      targetConcepts: tutorState.concept.targetConcepts
    },
    materialRequiredIds: tutorState.materials?.currentRequiredIds,
    materialActiveIds: tutorState.materials?.currentActiveIds,
    allowedActions: tutorState.controller?.allowedActions || tutorState.lab.allowedActions,
    activeMaterialIds: tutorState.lab.activeMaterialIds,
    integrity: tutorState.integrity,
    failedAttempts: tutorState.learner.failedAttempts
  }, null, 2));
  console.log("==========================\n");

  const visualSupportPlan = visualSupportPlanForStage({ currentStage, stage: currentStage, labState, tutorState });
  const experimentTypeForTutor = labState?.experiment || MIRROR_SCHEMA.experimentType;
  const experimentWorldModel = buildExperimentWorldModel({
    experimentType: experimentTypeForTutor,
    labState,
    currentStage,
    tutorState
  });
  const studentClaims = extractStudentClaims({
    studentMessage,
    experimentType: experimentTypeForTutor
  });
  const physicsConsistency = checkPhysicsConsistency({
    experimentWorldModel,
    studentClaims
  });
  const evidenceOperationAssessment = assessEvidenceOperations({
    experimentType: experimentTypeForTutor,
    labState,
    currentStage,
    tutorState,
    studentMessage
  });
  const capabilityStageGatePreview = buildStageCompletionCapabilityGate({
    studentMessage,
    currentStage,
    route: { isFinalStage: safeStageIndex >= Math.max(roadmap.length - 1, 0) },
    physicsConsistency,
    evidenceOperationAssessment
  });

  if (!client) {
    const fallback = fallbackTutorReply({ studentMessage, roadmap, currentStageIndex: safeStageIndex, labState });
    return { statusCode: 200, body: {
      ok: true,
      source: "fallback",
      roadmap,
      currentStageIndex: safeStageIndex,
      sessionStatus: currentSessionStatus,
      finalReportReady: false,
      exportReady: false,
      experimentReport: null,
      report: null,
      reportState: buildReportState({ report: null, sessionStatus: currentSessionStatus }),
      debug: { tutorState, experimentWorldModel, studentClaims, physicsConsistency, evidenceOperationAssessment, capabilityStageGatePreview },
      ...fallback
    } };
  }

  let preModelRouteContractAssessment = null;
  if (currentStageRuntime?.completionContract?.requiredSlots?.length && currentStageRuntime.completionContract.minimumPolicy !== "legacy_allowed") {
    preModelRouteContractAssessment = assessCompletionContract({
      contract: currentStageRuntime.completionContract,
      state: {
        request: { studentMessage, message: studentMessage, dialogueHistory },
        learner: { studentMessage, dialogueHistory, memory: previousLearnerMemory },
        lab: { labState },
        route: { currentStageRuntime }
      },
      body: { learnerMemory: previousLearnerMemory },
      includeTutorReply: false
    });
  }
  const routeGuidanceForModel = buildRouteGuidanceForModel({
    routeContractAssessment: isFinalStageNow ? null : preModelRouteContractAssessment,
    currentStageRuntime,
    studentMessage,
    labState,
    currentStage
  });
  if (isFinalStageNow) {
    routeGuidanceForModel.finalStagePolicy = {
      mode: "student_facing_closing_assessment",
      instruction: "最终阶段只判断当前解释是否已形成核心因果线索。先前已完成阶段的操作和证据由会话历史汇总，不要求学生重新口头复述。若学生最后回答不够严谨但已抓住正确方向，导师可以在收束评价中补全准确表述并完成实验。"
    };
  }

  const tutorContextForModel = {
    role: "context_orchestrator_output",
    designPrinciple: "后端只提供上下文、学生记忆、实验状态和路线约束；教学判断由 AI 导师基于上下文完成。",
    learnerMemory: memoryForTutor(previousLearnerMemory),
    tutorState,
    currentStage,
    currentStageIndex: safeStageIndex,
    routeConstrainedDialogue: Boolean(routeConstrainedDialogue || currentStageRuntime),
    executableRoadmap,
    currentStageRuntime,
    routeGuidanceForModel,
    dialoguePolicy,
    measurementToolContract,
    stageRequirements: {
      requiredExperimentBehaviours: currentStage.requiredExperimentBehaviours || currentStage.experimentTask || currentStage.studentAction || currentStage.action || "",
      expectedConceptExpression: currentStage.expectedConceptExpression || currentStage.expectedStudentThinkingBehavior || currentStage.advanceCondition || "",
      requiredEvidence: currentStage.requiredEvidence || currentStage.expectedEvidence || currentStage.evidence || []
    },
    route: {
      roadmap,
      currentStageIndex: safeStageIndex,
      isFinalStage: safeStageIndex >= Math.max(roadmap.length - 1, 0),
      sessionStatus: currentSessionStatus,
      currentStageTitle: currentStage?.stageName || currentStage?.title || tutorState.route.currentStageName
    },
    experimentContext: {
      conceptPackage: rawConceptPackage || null,
      confirmedConceptStrategy: conceptStrategy,
      activeMaterials: tutorState.materials?.currentActive || [],
      allowedActions: tutorState.controller?.allowedActions || tutorState.lab.allowedActions || [],
      visualSupportPlan,
      experimentWorldModel,
      studentClaims,
      physicsConsistency,
      evidenceOperationAssessment,
      capabilityStageGatePreview,
      currentStageRuntime,
      dialoguePolicy,
      measurementToolContract,
      phenomena: tutorState.phenomena,
      labState
    },
    conversationContext: {
      dialogueHistory: dialogueHistory.slice(-16),
      recentTutorQuestions,
      studentMessage
    },
    supportiveSceneUpdate,
    visualSupportPlan,
    teacherIntervention: teacherIntervention && teacherIntervention.status === "active"
      ? {
          instruction: teacherIntervention.instruction,
          scope: teacherIntervention.scope,
          holdStage: teacherIntervention.holdStage === true
        }
      : null,
    routeVersion
  };

  const payload = {
    tutorContextForModel,
    outputContract: {
      learnerMemoryUpdate: {
        completedExperimentBehaviours: "array<string>: 学生已经完成的实验行为或观察行为，用当前实验自己的语言概括，不要套固定模板",
        observedEvidence: "array<string>: 学生已经观察或记录到的证据",
        conceptRelevantStatements: "array<string>: 学生已经说出的、与当前核心概念相关的表达",
        answeredTutorQuestions: "array<string>: 学生已经回答过的问题或意图，下一轮应避免重复",
        unresolvedConfusions: "array<string>: 学生仍然不清楚或表达困惑的点",
        studentIdeas: "array<string>: 学生当前可能持有的想法、解释或模型",
        studentMisconceptions: "array<string>: 若存在，记录学生表现出的误解；没有则为空",
        avoidRepeating: "array<string>: 接下来不要再重复询问或重复要求的内容",
        affectiveState: "engaged|confused|frustrated|passive|unknown",
        summaryForNextTurn: "string: 给下一轮导师看的极简记忆摘要"
      },
      stageAssessment: {
        requiredBehavioursCompleted: "boolean: 学生是否完成当前阶段要求的实验行为/观察行为，由你根据 currentStage、EvidenceOperationAssessment 和上下文判断",
        conceptRelevantExpressionFound: "boolean: 学生是否说出了与当前阶段核心概念相关的信息",
        evidenceUsedInExplanation: "boolean: 学生是否把实验现象/证据用于解释，而不只是空泛表态",
        physicsConsistent: "boolean: 学生科学主张是否与 experimentWorldModel.invariants 一致；若 physicsConsistency.ok=false 则必须 false",
        operationEvidenceSatisfied: "boolean: 如果 evidenceOperationAssessment.requiresOperation=true，是否已经完成对应操作证据链",
        canAdvance: "boolean: 只有当前三项足够支持阶段目标，且 currentStageRuntime.completionContract 的必需证据槽位已经满足，且 physicsConsistency.ok=true，且 evidenceOperationAssessment.ok=true 时才 true；__OPENING__ 必须 false",
        missingReason: "string: 如果不能推进，还缺什么，优先说明缺少的操作证据或待修正的科学主张",
        reasoning: "string: 简短说明判断依据，不要暴露给学生"
      },
      dialoguePlanning: {
        primaryDialogueIntent: "acknowledge|elicit_observation|guide_experiment_action|elicit_prediction|compare_evidence|scaffold_explanation|summarize_learning|recover_confusion|advance_stage",
        whyThisIntent: "string",
        avoidRepeating: "array<string>",
        nextTutorGoal: "string"
      },
      reply: "string: 直接展示给学生的一轮回复。自然、简短、只围绕一个主要意图；不要硬凑问题或操作。",
      sceneUpdate: "object: 如需打开当前阶段允许的辅助显示才填写，否则 {}",
      pedagogicalReason: "string: 给调试用的简短理由"
    },
    sessionRoutingContract: {
      note: "如果当前是最后阶段且 stageAssessment.canAdvance 为 true，后端会进入 ReportGenerator 并结束实验；你不需要自己生成实验报告。"
    }
  };

  console.log("\n===== AI TUTOR REQUEST =====");
  console.log("studentMessage:", studentMessage);
  console.log("currentStageIndex:", safeStageIndex);
  console.log("currentStage:", currentStage?.stageName || currentStage?.title || tutorState.route.currentStageName);
  console.log("supportiveSceneUpdate:", supportiveSceneUpdate);
  console.log("history length:", dialogueHistory.length);
  console.log("============================\n");

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      temperature: 0.45,
      messages: [
        {
          role: "system",
          content: [
            "你是一个可泛化的 AI 科学思维导师，不是某一个实验的规则脚本。",
            "后端会提供 tutorContextForModel，其中包含当前实验路线、核心概念、器材能力、实验现象、学生历史和学生学习记忆。",
            "你的核心任务不是套模板，而是先理解学生当前状态，再决定下一句怎样引导。",
            "你必须读取 experimentContext.experimentWorldModel：它描述当前实验的实体、物理不变量和证据结构。不要凭常识编造实验中不存在的现象。",
            "你必须读取 experimentContext.studentClaims、physicsConsistency 和 evidenceOperationAssessment：学生自然语言先被转成科学主张，再与实验世界模型和操作证据链比较。",
            "如果 physicsConsistency.ok=false，不能判定阶段完成；请围绕冲突主张帮助学生重述科学机制，而不是直接给标准答案。",
            "如果 evidenceOperationAssessment.requiresOperation=true 且 ok=false，请先确认测量工具或可视化支架是否已经显示。若 evidenceCombinationMode=any_sufficient，当前阶段的多个辅助是可替代证据来源，不要因为其他辅助没打开就卡住。手动测量模式不保存 measurementRecords，也系统不会自动记录数据；不要要求学生补系统记录。若距离尺已显示且学生报告了物距/像距读数或等距比较结论，可以把学生报告作为证据继续推进。",
            "不要把任何特定实验行为写成固定套路；具体要观察、操作、比较、解释什么，必须从 currentStage、tutorState.task、tutorState.concept、activeMaterials、allowedActions、phenomena 和 learnerMemory 中推断。",
            "如果 tutorContextForModel.currentStageRuntime 存在，你必须把它视为前两个模块生成的本轮路线约束：只围绕 taskGoal、expectedStudentActions、evidenceSlots、conceptSlots 和 allowedTutorMoves 引导学生。",
            "你不能触发 currentStageRuntime.forbiddenTutorMoves；不能跳到路线图未授权阶段；不能请求 currentStageRuntime.allowedSceneUpdates 之外的实验辅助。",
            "completionContract 只用于帮助理解当前阶段，不得覆盖你基于完整上下文作出的阶段判断。最终阶段不得因为先前阶段的证据没有被学生再次口头复述而要求学生回看或重做。",
            "当处于最终阶段、学生已经说出核心因果线索且前序操作与证据已在会话历史中完成时，你可以在 summarize_learning 中肯定其观察并补全严格科学表述，同时把 stageAssessment.canAdvance 设为 true；不要再发起新的实验任务。",
            "如果 tutorContextForModel.routeGuidanceForModel 存在，你必须把它当作内部教学引导：它说明学生已经满足哪些证据槽、还缺什么、下一步最好怎样引导。",
            "routeGuidanceForModel 只能帮助你规划 dialoguePlanning 和自然 reply，绝不能逐字输出；不要向学生说 missingSlots、completionContract、requiredSlots、缺少证据、补充当前任务还缺少的观察操作或解释证据。",
            "当 routeGuidanceForModel.canAdvanceSuggestion=false 时，你的 reply 应承认学生已完成的部分，并用学生能听懂的一句话引导他完成 suggestedTutorMove 指向的下一步操作、观察或解释。",
            "如果 tutorContextForModel.teacherIntervention 存在，只把它作为本轮回复和支架方式的教师约束；除非 holdStage=true，否则不得因此改变 stageAssessment.canAdvance。不要向学生暴露教师介入对象或内部字段。",
            "你必须先更新学生学习记忆：学生已经做过什么、观察到什么、说过哪些核心概念相关表达、哪些问题已经回答过、是否困惑或烦躁。",
            "你必须根据当前阶段要求判断是否推进：只有当学生完成该阶段要求的实验行为/观察行为，并说出了与本阶段核心概念相关的信息，且能把证据用于解释时，stageAssessment.canAdvance 才能为 true。",
            "如果学生已经回答过某个问题或表达过某个证据，不要再要求他重复；应承认已有内容，然后基于缺失点自然推进。",
            "如果学生表达困惑、反感或指出你重复，先根据上下文承认并整理他已经完成的内容，再决定是否需要简化任务；不要机械道歉，也不要脱离他的回复继续原问题。",
            "每轮 reply 只能围绕一个主要教学意图。它可以是确认、观察引导、实验操作引导、预测、证据比较、解释支架、总结、困惑恢复或阶段推进，但不要在同一轮同时堆叠多个动作。",
            "不要强行为了显得有引导而追加问题。如果当前最合适的是总结或承认学生已经完成，就可以只总结。",
            "不要直接告诉标准答案，除非学生已经完成证据链且当前意图是总结学习。",
            "只能引用虚拟平台中 activeMaterials、allowedActions 和 visualSupportPlan 支持的内容；如果需要学生依据某个尚未显示的辅助可视化来观察或解释，必须通过 sceneUpdate 打开它，而不是假装界面已经显示。",
            "必须尊重 phenomena 和材料物理属性；不能描述实验状态中不存在或不可能出现的现象。",
            "reply 必须是直接给学生看的中文自然语言，不要出现 roadmap、stageAssessment、advanceCondition、expectedStudentThinkingBehavior、learnerMemory 等内部术语。",
            "只返回 JSON，不要 markdown，不要解释 JSON 外的内容。",
            "JSON 必须包含：learnerMemoryUpdate、stageAssessment、dialoguePlanning、reply、sceneUpdate、pedagogicalReason。"
          ].join("\n")
        },
        { role: "user", content: JSON.stringify(payload) }
      ]
    });

    const raw = completion.choices?.[0]?.message?.content || "";
    console.log("\n===== AI RAW RESPONSE =====");
    console.log(raw);
    console.log("===========================\n");

    const parsed = safeJsonParse(raw, null);
    const fallback = fallbackTutorReply({ studentMessage, roadmap, currentStageIndex: safeStageIndex, labState });
    const decision = normalizeTutorDecision(parsed || {}, fallback);

    // Model-centred stage progression: no backend keyword rules decide completion.
    // The model must judge current stage requirements from currentStage + tutorState + learnerMemory.
    const stageAssessment = decision.stageAssessment;
    const finalCompletionDecision = shouldForceCompleteFinalStage({
      studentMessage,
      safeStageIndex,
      roadmap,
      decision,
      currentStage,
      conceptStrategy,
      rawConceptPackage,
      tutorState
    });

    const capabilityStageGate = buildStageCompletionCapabilityGate({
      studentMessage,
      currentStage,
      route: { isFinalStage: safeStageIndex >= Math.max(roadmap.length - 1, 0) },
      physicsConsistency,
      evidenceOperationAssessment
    });

    const bridgeAdvanceDecision = shouldBridgeStageAdvance({
      studentMessage,
      currentStage,
      evidenceOperationAssessment,
      physicsConsistency,
      stageAssessment,
      safeStageIndex,
      roadmap
    });

    if (bridgeAdvanceDecision.force && capabilityStageGate.ok) {
      stageAssessment.requiredBehavioursCompleted = true;
      stageAssessment.conceptRelevantExpressionFound = true;
      stageAssessment.evidenceUsedInExplanation = true;
      stageAssessment.physicsConsistent = true;
      stageAssessment.operationEvidenceSatisfied = true;
      stageAssessment.canAdvance = true;
      stageAssessment.reasoning = `${stageAssessment.reasoning || ""}；能力层语义推进桥：${bridgeAdvanceDecision.reason}`.trim();
      decision.dialoguePlanning.primaryDialogueIntent = "advance_stage";
      decision.dialoguePlanning.nextTutorGoal = "学生已经给出足够证据或解释，可以进入下一阶段。";
    }

    if (finalCompletionDecision.force && capabilityStageGate.ok) {
      stageAssessment.requiredBehavioursCompleted = true;
      stageAssessment.conceptRelevantExpressionFound = true;
      stageAssessment.evidenceUsedInExplanation = true;
      stageAssessment.physicsConsistent = true;
      stageAssessment.operationEvidenceSatisfied = true;
      stageAssessment.canAdvance = true;
      stageAssessment.reasoning = `${stageAssessment.reasoning || ""}；后端最终阶段路由判断：${finalCompletionDecision.reason}`.trim();
    } else if (!capabilityStageGate.ok) {
      stageAssessment.canAdvance = false;
      stageAssessment.physicsConsistent = physicsConsistency.ok;
      stageAssessment.operationEvidenceSatisfied = evidenceOperationAssessment.ok;
      if (capabilityStageGate.blockers.some((b) => b.type === "operation_evidence")) {
        stageAssessment.requiredBehavioursCompleted = false;
      }
      stageAssessment.missingReason = capabilityStageGate.blockers.map((b) => b.message).join("；") || stageAssessment.missingReason;
      stageAssessment.reasoning = `${stageAssessment.reasoning || ""}；能力层阶段门控：${stageAssessment.missingReason}`.trim();
      if (finalCompletionDecision.force) {
        finalCompletionDecision.force = false;
        finalCompletionDecision.reason = `capability_gate_blocked:${stageAssessment.missingReason}`;
      }
      const gateReply = capabilityResponseFromGate(capabilityStageGate);
      if (gateReply && Boolean(decision.stageAssessment?.canAdvance)) {
        decision.reply = gateReply;
        decision.dialoguePlanning.primaryDialogueIntent = capabilityStageGate.blockers[0]?.policy || "guide_experiment_action";
        decision.dialoguePlanning.nextTutorGoal = capabilityStageGate.blockers[0]?.message || decision.dialoguePlanning.nextTutorGoal;
      }
    } else {
      stageAssessment.physicsConsistent = true;
      stageAssessment.operationEvidenceSatisfied = true;
    }

    let routeContractAssessment = null;
    if (currentStageRuntime?.completionContract?.requiredSlots?.length && currentStageRuntime.completionContract.minimumPolicy !== "legacy_allowed") {
      const candidateLearnerMemory = mergeLearnerMemory(previousLearnerMemory, decision.learnerMemoryUpdate || {});
      routeContractAssessment = assessCompletionContract({
        contract: currentStageRuntime.completionContract,
        state: {
          request: { studentMessage, message: studentMessage, dialogueHistory },
          learner: { studentMessage, dialogueHistory, memory: candidateLearnerMemory },
          lab: { labState },
          route: { currentStageRuntime }
        },
        body: { learnerMemory: candidateLearnerMemory },
        includeTutorReply: false
      });
      if (shouldRouteContractVeto({
        isFinalStage: isFinalStageNow,
        routeContractComplete: routeContractAssessment.complete,
        tutorCanAdvance: stageAssessment.canAdvance,
        finalCompletionForce: finalCompletionDecision.force
      })) {
        stageAssessment.canAdvance = false;
        stageAssessment.missingReason = "当前路线阶段还需要继续完成本步操作、观察或解释。";
        stageAssessment.reasoning = `${stageAssessment.reasoning || ""}；路线约束只作为内部判断：继续当前阶段。`.trim();
        finalCompletionDecision.force = false;
        finalCompletionDecision.reason = "route_contract_blocked_shadow";
        decision.dialoguePlanning.primaryDialogueIntent = "scaffold_explanation";
        decision.dialoguePlanning.nextTutorGoal = routeGuidanceForModel.suggestedTutorMove || "根据当前阶段缺失的操作、观察或解释继续自然引导学生。";
        decision.routeContractReplyOverrideSuppressed = true;
        // 只把完成契约作为 shadow/安全推进判断，不再覆盖大模型导师回复。
        // 这里绝不调用 replyForMissingSlot；任何 completionContract/missingSlots 都只能进入 debug 或 routeGuidanceForModel。
      }
    }

    const modelCanAdvance = studentMessage !== "__OPENING__" && capabilityStageGate.ok && (Boolean(stageAssessment.canAdvance) || finalCompletionDecision.force);
    const routeDecision = routeAfterStageAssessment({
      canAdvance: modelCanAdvance,
      safeStageIndex,
      roadmap,
      currentStatus: currentSessionStatus
    });
    const boundedNextStageIndex = routeDecision.nextStageIndex;
    const canAdvance = routeDecision.shouldAdvance;
    const stageForScene = canAdvance ? (roadmap[boundedNextStageIndex] || currentStage) : currentStage;
    const nextStageSceneUpdate = canAdvance
      ? {
          ...stageEntrySceneUpdate({ currentStage: stageForScene, stage: stageForScene, labState, studentMessage }),
          ...inferSupportiveSceneUpdate({ currentStage: stageForScene, labState, studentMessage })
        }
      : supportiveSceneUpdate;

    const normalisedStageProgress = {
      currentStageIndex: safeStageIndex,
      currentStageCompleted: Boolean(stageAssessment.requiredBehavioursCompleted && stageAssessment.conceptRelevantExpressionFound),
      conclusionReached: Boolean(stageAssessment.conceptRelevantExpressionFound && stageAssessment.evidenceUsedInExplanation),
      shouldAdvance: canAdvance,
      nextStageIndex: boundedNextStageIndex,
      isFinalStage: routeDecision.isFinalStage,
      sessionStatus: routeDecision.sessionStatus,
      experimentCompleted: routeDecision.nextNode === "ReportGenerator",
      reportGenerated: false,
      evidence: stageAssessment.reasoning || stageAssessment.missingReason || (canAdvance
        ? "模型判断学生已完成当前阶段要求，可以进入下一阶段。"
        : "模型判断学生仍需在当前阶段补充实验行为、证据或概念表达。")
    };

    const finalCompletionMemoryUpdate = finalCompletionDecision.force ? {
      completedExperimentBehaviours: [`完成最后阶段：${currentStage?.stageName || currentStage?.title || currentStage?.experimentTask || "最终解释"}`],
      conceptRelevantStatements: [studentMessage],
      studentIdeas: [studentMessage],
      answeredTutorQuestions: [currentStage?.stageName || currentStage?.title || "最后阶段综合解释"],
      summaryForNextTurn: `学生已经完成最后阶段综合解释：${studentMessage}`
    } : {};
    const updatedLearnerMemory = mergeLearnerMemory(previousLearnerMemory, {
      ...(decision.learnerMemoryUpdate || {}),
      ...finalCompletionMemoryUpdate,
      avoidRepeating: [
        ...(decision.learnerMemoryUpdate?.avoidRepeating || []),
        ...(decision.dialoguePlanning?.avoidRepeating || []),
        ...(finalCompletionDecision.force ? ["不要继续追问最后阶段，直接收束并生成实验报告"] : [])
      ]
    });
    sessionLearnerMemories.set(sessionId, updatedLearnerMemory);

    let cleanedReply = sanitizeTutorReply(decision.reply, stageForScene, studentMessage);
    cleanedReply = await rewriteStudentFacingReplyIfNeeded({
      reply: cleanedReply,
      decision,
      tutorContextForModel,
      currentStage: stageForScene,
      studentMessage
    });
    cleanedReply = ensureStudentSafeReply({
      reply: cleanedReply,
      routeGuidanceForModel,
      currentStage: stageForScene,
      studentMessage
    });

    let experimentReport = null;
    let finalEvaluation = null;
    let sessionStatusForResponse = routeDecision.sessionStatus;
    if (routeDecision.shouldGenerateReport) {
      // Important invariant: the original tutor's final-stage decision remains authoritative.
      // Final evaluation runs before report generation, but it never reopens or cancels a stage
      // that the stable tutor has already completed.
      finalEvaluation = await generateFinalEvaluationNode({
        sessionId,
        roadmap,
        conceptStrategy,
        rawConceptPackage,
        learnerMemory: updatedLearnerMemory,
        dialogueHistory,
        labState,
        tutorState,
        stageAssessment,
        physicsConsistency,
        finalStudentMessage: studentMessage
      });
      experimentReport = await generateExperimentReportNode({
        sessionId,
        roadmap,
        conceptStrategy,
        rawConceptPackage,
        learnerMemory: updatedLearnerMemory,
        dialogueHistory,
        labState,
        tutorState,
        finalEvaluation,
        finalStudentMessage: studentMessage
      });
      experimentReport = {
        ...(experimentReport || {}),
        finalEvaluation
      };
      sessionStatusForResponse = "completed";
      sessionStatuses.set(sessionId, "completed");
      sessionReports.set(sessionId, experimentReport);
      normalisedStageProgress.sessionStatus = "completed";
      normalisedStageProgress.experimentCompleted = true;
      normalisedStageProgress.reportGenerated = true;
      cleanedReply = composeStudentFacingClosure({
        evaluation: finalEvaluation,
        report: experimentReport,
        studentMessage,
        dialogueHistory,
        sessionLogs: sessionLogs.get(sessionId) || []
      });
    } else {
      sessionStatuses.set(sessionId, sessionStatusForResponse);
    }

    const replyReferencedSceneUpdate = sceneUpdateFromReplyReferences(cleanedReply, stageForScene, labState);
    const replyForGrounding = routeDecision.shouldGenerateReport ? cleanedReply : enforceOneQuestion(cleanedReply);
    const groundedReply = groundReplyInTutorState(replyForGrounding, {
      tutorState: {
        ...tutorState,
        learner: {
          ...(tutorState.learner || {}),
          memory: updatedLearnerMemory
        }
      },
      sceneUpdate: { ...nextStageSceneUpdate, ...replyReferencedSceneUpdate, ...(decision.sceneUpdate || {}) }
    });
    const finalStudentReply = ensureStudentSafeReply({
      reply: groundedReply.reply,
      routeGuidanceForModel,
      currentStage: stageForScene,
      studentMessage
    });

    console.log("\n===== AI FINAL REPLY TO FRONTEND =====");
    console.log(finalStudentReply);
    console.log("=====================================\n");

    const sceneUpdateBeforeNormalise = {
      ...groundedReply.sceneUpdate,
      ...(collectAllowedSceneUpdatesForStage(stageForScene).includes("showRay") && !labState.showRay && (stageNeedsRaySupport(stageForScene, finalStudentReply) || textNeedsRaySupport(finalStudentReply)) ? { showRay: true } : {})
    };

    const result = {
      reply: finalStudentReply,
      dialogueMove: decision.dialoguePlanning.primaryDialogueIntent || currentStage.dialogueMove,
      thinkingGoal: decision.dialoguePlanning.nextTutorGoal || currentStage.thinkingGoal || "",
      stageProgress: normalisedStageProgress,
      sceneUpdate: normaliseSceneUpdate(sceneUpdateBeforeNormalise, collectAllowedSceneUpdatesForStage(stageForScene).length ? collectAllowedSceneUpdatesForStage(stageForScene) : (currentStage.allowedSceneUpdates || [])),
      pedagogicalReason: decision.pedagogicalReason || decision.dialoguePlanning.whyThisIntent || "",
      learnerMemory: updatedLearnerMemory,
      stageAssessment: decision.stageAssessment,
      dialoguePlanning: decision.dialoguePlanning,
      sessionStatus: sessionStatusForResponse,
      finalReportReady: Boolean(experimentReport),
      exportReady: Boolean(experimentReport),
      experimentReport,
      report: experimentReport,
      reportState: buildReportState({ report: experimentReport, sessionStatus: sessionStatusForResponse }),
      finalEvaluation
    };

    saveLog(sessionId, {
      role: "student",
      content: studentMessage,
      labState,
      currentStageIndex: safeStageIndex,
      currentStageName: currentStage?.stageName || currentStage?.title || tutorState.route.currentStageName,
      tutorStateSnapshot: {
        controller: tutorState.controller,
        task: tutorState.task,
        concept: tutorState.concept,
        allowedActions: tutorState.controller?.allowedActions || tutorState.lab.allowedActions,
        activeMaterialIds: tutorState.lab.activeMaterialIds,
        materials: tutorState.materials,
        integrity: tutorState.integrity,
        learnerMemory: updatedLearnerMemory,
        sessionStatus: sessionStatusForResponse,
        experimentReport
      }
    });
    saveLog(sessionId, {
      role: "tutor",
      content: result.reply,
      dialogueMove: result.dialogueMove,
      thinkingGoal: result.thinkingGoal,
      stageProgress: result.stageProgress,
      sceneUpdate: result.sceneUpdate,
      pedagogicalReason: result.pedagogicalReason,
      tutorStateSnapshot: {
        controller: tutorState.controller,
        task: tutorState.task,
        concept: tutorState.concept,
        allowedActions: tutorState.controller?.allowedActions || tutorState.lab.allowedActions,
        activeMaterialIds: tutorState.lab.activeMaterialIds,
        materials: tutorState.materials,
        integrity: tutorState.integrity,
        learnerMemory: updatedLearnerMemory,
        sessionStatus: sessionStatusForResponse,
        experimentReport
      }
    });

    return { statusCode: 200, body: {
      ok: true,
      source: parsed ? "openai-chat-completions" : "fallback-parse",
      roadmap,
      currentStageIndex: normalisedStageProgress.nextStageIndex,
      sessionStatus: sessionStatusForResponse,
      finalReportReady: Boolean(experimentReport),
      exportReady: Boolean(experimentReport),
      experimentReport,
      report: experimentReport,
      reportState: buildReportState({ report: experimentReport, sessionStatus: sessionStatusForResponse }),
      debug: {
        model: MODEL,
        baseURL: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
        currentStage,
        supportiveSceneUpdate,
        recentTutorQuestions,
        receivedHistoryLength: dialogueHistory.length,
        tutorState,
        visualSupportPlan,
        learnerMemory: updatedLearnerMemory,
        experimentWorldModel,
        studentClaims,
        physicsConsistency,
        evidenceOperationAssessment,
        capabilityStageGate,
        finalCompletionDecision,
        routeConstrainedDialogue: {
          executableRoadmap,
          currentStageRuntime,
          dialoguePolicy,
          measurementToolContract,
          preModelRouteContractAssessment,
          routeContractAssessment,
          routeGuidanceForModel,
          replyOverrideEnabled: ENABLE_ROUTE_CONTRACT_REPLY_OVERRIDE,
          replyOverrideSuppressed: decision.routeContractReplyOverrideSuppressed === true,
          guidanceMode: "internal_model_guidance_only"
        },
        bridgeAdvanceDecision,
        modelDecision: { stageAssessment: decision.stageAssessment, dialoguePlanning: decision.dialoguePlanning }
      },
      ...result
    } };
  } catch (error) {
    console.error("[tutor error]", error);
    const fallback = fallbackTutorReply({ studentMessage, roadmap, currentStageIndex: safeStageIndex, labState });
    return { statusCode: 500, body: { ok: false, error: "Failed to call AI tutor.", detail: error.message, fallback } };
  }

}


setLegacyTutorLogic(runLegacyTutorLogicImplementation);

function normalizeTutorGraphHttpOutput(output = {}) {
  const statusCode = Number(output?.statusCode || output?.status || 200);
  const body = output && Object.prototype.hasOwnProperty.call(output, "body")
    ? output.body
    : output;
  return {
    statusCode: Number.isFinite(statusCode) ? statusCode : 200,
    body: normalizeTutorHttpBodyReportState(body || {})
  };
}

app.post("/api/tutor", async (req, res) => {
  const incoming = req.body || {};
  const sessionId = incoming.sessionId || "default";
  const routeState = resolveSessionRoute(sessionId, incoming.roadmap || [], incoming.currentStageIndex || 0, {
    reset: incoming.studentMessage === "__OPENING__"
  });
  const teacherIntervention = getActiveTeacherIntervention(sessionId);
  const request = {
    ...incoming,
    roadmap: routeState.revisions.length ? routeState.activeRoadmap : (incoming.roadmap || routeState.activeRoadmap),
    routeVersion: routeState.routeVersion,
    teacherIntervention
  };

  const finalizeBody = (body = {}) => {
    let nextBody = { ...body };
    // Only an explicit teacher hold may pause a stage. With no intervention, the original
    // stageProgress object is returned untouched.
    if (teacherIntervention?.holdStage === true && nextBody.stageProgress?.shouldAdvance === true) {
      nextBody = {
        ...nextBody,
        stageProgress: {
          ...nextBody.stageProgress,
          shouldAdvance: false,
          nextStageIndex: incoming.currentStageIndex || 0,
          evidence: `${nextBody.stageProgress.evidence || ""}；教师本轮明确要求暂时停留当前阶段。`
        }
      };
    }
    const committedIndex = nextBody.stageProgress?.shouldAdvance
      ? nextBody.stageProgress.nextStageIndex
      : (incoming.currentStageIndex || 0);
    const updatedRoute = updateSessionRoutePosition(sessionId, committedIndex) || routeState;
    if (teacherIntervention && incoming.studentMessage !== "__OPENING__") consumeTeacherIntervention(sessionId);
    return {
      ...nextBody,
      roadmap: updatedRoute.activeRoadmap,
      routeVersion: updatedRoute.routeVersion,
      teacherIntervention: getActiveTeacherIntervention(sessionId),
      finalEvaluation: nextBody.finalEvaluation || getFinalEvaluation(sessionId)
    };
  };

  try {
    const graphResult = await invokeTutorGraph({ request, trace: {} });
    const { statusCode, body } = normalizeTutorGraphHttpOutput(graphResult?.output || {});
    return res.status(statusCode).json(finalizeBody(body));
  } catch (error) {
    console.error("[tutor graph error]", error);
    try {
      const legacyOutput = await runLegacyTutorLogicImplementation(request);
      const { statusCode, body } = normalizeTutorGraphHttpOutput(legacyOutput);
      return res.status(statusCode).json(finalizeBody({
        ...body,
        debug: {
          ...(body?.debug || {}),
          langGraphFallback: true,
          langGraphError: error.message
        }
      }));
    } catch (legacyError) {
      console.error("[tutor graph fallback error]", legacyError);
      return res.status(500).json({
        ok: false,
        error: "Failed to call AI tutor through LangGraph.",
        detail: legacyError.message || error.message
      });
    }
  }
});

app.post("/api/sessions/:sessionId/interventions", (req, res) => {
  try {
    const intervention = startTeacherIntervention(req.params.sessionId, req.body || {});
    return res.json({ ok: true, teacherIntervention: intervention, ...getSessionControlSnapshot(req.params.sessionId) });
  } catch (error) {
    return res.status(400).json({ ok: false, error: error.message });
  }
});

app.delete("/api/sessions/:sessionId/interventions/current", (req, res) => {
  const intervention = clearTeacherIntervention(req.params.sessionId);
  return res.json({ ok: true, teacherIntervention: intervention, ...getSessionControlSnapshot(req.params.sessionId) });
});

app.post("/api/sessions/:sessionId/route-revisions", (req, res) => {
  try {
    const result = applyRouteRevision(req.params.sessionId, req.body || {});
    return res.json({ ok: true, ...result });
  } catch (error) {
    return res.status(400).json({ ok: false, error: error.message });
  }
});

app.get("/api/sessions/:sessionId/control", (req, res) => {
  return res.json({ ok: true, ...getSessionControlSnapshot(req.params.sessionId) });
});

app.delete("/api/sessions/:sessionId/control", (req, res) => {
  resetSessionControl(req.params.sessionId);
  return res.json({ ok: true, sessionId: req.params.sessionId });
});

app.post("/api/log", (req, res) => {
  const { sessionId = "default", event = {} } = req.body || {};
  saveLog(sessionId, event);
  res.json({ ok: true });
});

app.get("/api/logs/:sessionId", (req, res) => {
  const sessionId = req.params.sessionId;
  res.json({
    ok: true,
    sessionId,
    sessionStatus: sessionStatuses.get(sessionId) || "in_progress",
    experimentReport: sessionReports.get(sessionId) || null,
    report: sessionReports.get(sessionId) || null,
    reportState: buildReportState({ report: sessionReports.get(sessionId) || null, sessionStatus: sessionStatuses.get(sessionId) || "in_progress" }),
    logs: sessionLogs.get(sessionId) || []
  });
});

app.post("/api/tutor-graph-test", async (req, res) => {
  try {
    const graphResult = await invokeTutorGraph({
      request: {
        ...(req.body || {}),
        __graphTestOnly: true
      },
      trace: {}
    });

    res.json(graphResult.output);
  } catch (error) {
    console.error("[tutor-graph-test] failed:", error);
    res.status(500).json({
      ok: false,
      error: error.message || "Tutor graph test failed"
    });
  }
});

registerConceptRevisionApi(app, {
  rootDir: path.resolve(process.cwd(), "data", "concept-packages")
});

app.use("/api", (req, res) => {
  res.status(404).json({
    ok: false,
    error: `未找到接口：${req.method} ${req.originalUrl}`,
    detail: "请确认前端调用的 API 路径与 server.js 中的路由一致。"
  });
});



app.listen(PORT, () => {
  console.log(`Teacher-friendly inquiry roadmap backend running at http://localhost:${PORT}`);
  console.log(client ? `Using model: ${MODEL}, baseURL: ${process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"}` : "OPENAI_API_KEY missing; using fallback rule-based tutor.");
});
