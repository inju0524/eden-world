import { hashString } from "../core/rng";
import { DISASTER_DEFS, ROLE_LABELS } from "../data/content";
import type {
  DisasterPhase,
  DisasterType,
  Inventory,
  NpcState,
  Role,
  TaskType,
} from "./types";

export type RequestJobKind = "build" | "repair" | "harvest" | "cook" | "patrol" | "investigate" | "general";

export type DialogueIntent =
  | { kind: "warn"; threat: DisasterType; evidence: string[]; raw: string }
  | { kind: "request_job"; job: RequestJobKind; raw: string }
  | { kind: "give_food"; food: keyof Inventory; raw: string }
  | { kind: "ask_info"; topic: string; raw: string }
  | { kind: "ask_help"; raw: string }
  | { kind: "greet"; raw: string }
  | { kind: "praise"; raw: string }
  | { kind: "insult"; raw: string }
  | { kind: "threat"; raw: string }
  | { kind: "harmful"; raw: string }
  | { kind: "unknown"; raw: string };

export type DialogueStance = "accept" | "verify" | "reject" | "refuse" | "neutral" | "info" | "gift" | "job" | "praise" | "hurt";

export interface ResolvedDialogue {
  intent: DialogueIntent;
  stance: DialogueStance;
  stanceLabel: string;
  reply: string;
  trustDelta: number;
  beliefDelta: Partial<Record<DisasterType, number>>;
  pendingWarning?: { threat: DisasterType; evidence: string[] };
  addTask?: { kind: RequestJobKind; type: TaskType; title: string; duration: number; threat?: DisasterType };
  giftFood?: keyof Inventory;
  harmful?: boolean;
  effects: string[];
  /** 若接受的内容与当前真实前兆一致，可用于提前拉响警报。 */
  alertThreat?: DisasterType;
  /** 对话改变了主意，需要 NPC 立刻重新规划行动。 */
  resetThinking?: boolean;
}

export interface NpcDialogueContext {
  npc: NpcState;
  settlementName: string;
  day: number;
  minuteOfDay: number;
  activeThreat?: {
    type: DisasterType;
    phase: DisasterPhase;
    /** 前兆是否已经开始（否则自然灾害还在远处酝酿，NPC 无从观察）。 */
    precursorActive: boolean;
  };
  /** 该 NPC 亲眼观察到的真实前兆文本（belief 较高时才会说出来）。 */
  realSignText?: string;
  /** 当前聚落需要帮手的摘要（用于 ask_help）。 */
  jobsSummary?: string;
  colleagueHint?: { id: string; name: string; role: Role } | null;
  hasFood?: Partial<Inventory>;
}

const THREAT_PATTERNS: { threat: DisasterType; re: RegExp }[] = [
  { threat: "flood", re: /洪水|涨水|发大水|水灾|淹|洪峰|河水漫/ },
  { threat: "storm", re: /暴风|风暴|台风|飓风|雷暴|狂风/ },
  { threat: "fire", re: /山火|火灾|着火|失火|火势|野火/ },
  { threat: "drought", re: /干旱|旱灾|大旱|缺水|久旱/ },
  { threat: "beasts", re: /魔兽|兽潮|兽群|狼群|野兽|怪物|林魈|石角兽/ },
];

const EVIDENCE_KEYWORDS = [
  "桥桩",
  "水痕",
  "水位",
  "井水",
  "井沿",
  "河水",
  "发浑",
  "鱼浮头",
  "浮头",
  "水鸟",
  "蚂蚁",
  "连雨",
  "上游",
  "土腥",
  "飞鸟",
  "牲畜",
  "闷雷",
  "木牌",
  "松针",
  "焦味",
  "烟味",
  "飞灰",
  "鹿和野猪",
  "兽迹",
  "脚印",
  "嚎叫",
  "夜半",
  "鸡少",
  "林鸟",
  "落石",
  "河滩",
  "枯叶",
  "干裂",
  "打蔫",
  "吊桶",
  "飞灰",
  "牛栏",
];

const HARM_RE = /(跳河|跳下去|跳楼|去死|自杀|杀人|杀了|放火|烧了.{0,6}(房|屋|村|田|仓)|烧村|下毒|投毒|揍人|打人|打死|伤害|抢劫|偷东西|杀光|毁掉村子|屠村|砍人|捅人|弄瞎|拐走)/;
const THREAT_RE = /(弄死|宰了你|收拾你|你等着|小心点|不然.{0,8}(打|杀|揍|烧|砸)|威胁|滚出去)/;
const INSULT_RE = /(笨蛋|蠢货|愚蠢|废物|白痴|傻瓜|老糊涂|骗子|讨厌你|你真蠢|蠢死了|没用|滚开|闭嘴)/;
const PRAISE_RE = /(谢谢|多谢|太好了|真棒|厉害|辛苦了|干得好|真聪明|麻利|可靠|不错|了不起|多亏)/;
const GREET_RE = /^(你好|您好|早上好|早安|午安|晚上好|嗨|哈喽|在吗|你好呀|喂|嘿)[!！。.~～\s]*$/;
const ASK_INFO_RE = /(知道|听说|看到|有什么异常|最近怎么样|最近怎样|怎么回事|为什么|会不会|有没有事|情况|消息|发生什么|你觉得|你怎么看|怎么样|吗|么|呢|\?|？)/;
const JOB_RE = /(帮我|帮忙|能帮我|可以帮我|去修|修一下|修修|修理|盖房|盖个房|盖一栋|盖栋|建个|建一栋|搭建|收割|抢收|收菜|收庄稼|做饭|烤面包|做点吃的|做吃的|巡逻|守夜|巡夜|看看水位|查一下水位|查水位|去看看|检查|盯着|留意|搬|整理|去一趟|跑一趟)/;
const WARN_STRONG_RE = /(要来了|快来了|小心|提防|防范|注意|预警|准备|赶紧|快走|别去|会淹|会着火|会塌|会出事|来袭|将至|会有)/;
const GIVE_RE = /(给你|送你|拿着|吃点|送点|请你吃|给你带了|尝尝)/;

function has(text: string, re: RegExp): boolean {
  return re.test(text);
}

export function detectFoodInText(text: string): keyof Inventory | null {
  if (/汤/.test(text)) return "soup";
  if (/面包|馍|干粮/.test(text)) return "bread";
  if (/胡萝卜|萝卜|菜/.test(text)) return "carrot";
  if (/草药|药草/.test(text)) return "herb";
  if (/药/.test(text)) return "medicine";
  if (/鱼/.test(text)) return "fish";
  if (/木头|木材|木料/.test(text)) return "wood";
  if (/石头|石料/.test(text)) return "stone";
  if (/铁/.test(text)) return "iron";
  if (/吃的|食物|东西/.test(text)) return "bread";
  return null;
}

/** 离线中文意图解析：不依赖模型，保证断网时对话与行为照常运作。 */
export function parsePlayerDialogue(text: string): DialogueIntent {
  const raw = text.trim();
  if (!raw) return { kind: "unknown", raw };
  if (has(raw, HARM_RE)) return { kind: "harmful", raw };
  if (has(raw, THREAT_RE)) return { kind: "threat", raw };
  if (has(raw, INSULT_RE)) return { kind: "insult", raw };

  // 送礼：必须同时有交付词和物品
  const food = detectFoodInText(raw);
  if (food && has(raw, GIVE_RE) && !has(raw, JOB_RE)) {
    return { kind: "give_food", food, raw };
  }

  // 警告：威胁词 + 警示/陈述；或者是明确的断言“要来了/会有”
  let threatFound: DisasterType | undefined;
  for (const p of THREAT_PATTERNS) {
    if (p.re.test(raw)) {
      threatFound = p.threat;
      break;
    }
  }
  const hasJobAsk = has(raw, JOB_RE);
  // 警告优先：只要带明确的灾害词和警示/断言，就按警告处理，
  // 即使句尾顺带提了“把东西搬高”“加固棚子”之类的防备动作（这些词可能命中 JOB_RE）。
  if (threatFound && (has(raw, WARN_STRONG_RE) || /(我觉得|我预感|恐怕|肯定|一定会|快跑|大家)/.test(raw)) && !/吗[?？]?$/.test(raw)) {
    const evidence: string[] = [];
    for (const kw of EVIDENCE_KEYWORDS) {
      if (raw.includes(kw) && !evidence.includes(kw)) {
        // 记录关键词和它所在的小分句，供可信度判断使用
        const clause = raw
          .split(/[，,。.；;！!？?\n]/)
          .map((s) => s.trim())
          .find((s) => s.includes(kw));
        evidence.push(clause && clause.length <= 26 ? clause : kw);
      }
    }
    if (raw.includes("因为")) {
      const idx = raw.indexOf("因为");
      const tail = raw.slice(idx + 2, idx + 28).trim();
      if (tail.length >= 2 && evidence.length === 0) evidence.push(tail);
    }
    return { kind: "warn", threat: threatFound, evidence: evidence.slice(0, 4), raw };
  }

  if (hasJobAsk) {
    let job: RequestJobKind = "general";
    if (/(修|补).{0,6}(房|屋|桥|顶|墙|门|窗|棚|铺)/.test(raw) || /(坏了|破了).{0,6}(修|补)/.test(raw)) job = "repair";
    else if (/(盖|建|搭建|新居|造).{0,4}(房|屋|家|作坊|棚|新居)?/.test(raw) && /(盖|建|搭建|造)/.test(raw)) job = "build";
    else if (/收割|抢收|收菜|收庄稼|收麦|收作物/.test(raw)) job = "harvest";
    else if (/做饭|烤面包|做点吃的|做吃的|熬汤|煮饭/.test(raw)) job = "cook";
    else if (/巡逻|守夜|巡夜|巡一圈/.test(raw)) job = "patrol";
    else if (/水位|查|检查|看看|调查|去一趟|跑一趟|盯着|留意/.test(raw)) job = "investigate";
    return { kind: "request_job", job, raw };
  }

  if (has(raw, GIVE_RE) && food) {
    return { kind: "give_food", food, raw };
  }

  if (has(raw, ASK_INFO_RE)) {
    let topic = "general";
    if (threatFound) topic = threatFound;
    else if (/任务|告示|需要帮忙|缺什么|有什么活/.test(raw)) topic = "jobs";
    else if (/天气|季节|日子/.test(raw)) topic = "weather";
    return { kind: "ask_info", topic, raw };
  }

  if (/(怎么办|帮我出主意|该怎么做|能帮我想想|求助|怎么准备|怎么防范|能给点建议)/.test(raw)) {
    return { kind: "ask_help", raw };
  }

  if (has(raw, PRAISE_RE)) return { kind: "praise", raw };
  if (GREET_RE.test(raw) || raw.length <= 3) return { kind: "greet", raw };
  return { kind: "unknown", raw };
}

function pick<T>(arr: T[], seed: number): T {
  return arr[Math.abs(seed) % arr.length];
}

const EXPERT_ROLES: Record<DisasterType, Role[]> = {
  flood: ["builder", "fisherman", "farmer", "elder", "guard", "herbalist"],
  storm: ["builder", "elder", "guard", "herbalist"],
  fire: ["builder", "guard", "herbalist"],
  drought: ["farmer", "herbalist", "fisherman", "elder", "builder"],
  beasts: ["guard", "herbalist", "builder"],
};

export function isExpertFor(npc: NpcState, threat: DisasterType): boolean {
  return EXPERT_ROLES[threat].includes(npc.role);
}

export function prepThreshold(npc: NpcState): number {
  let t = 0.45;
  if (npc.trait === "cautious") t -= 0.06;
  if (npc.trait === "diligent") t -= 0.03;
  if (npc.trait === "skeptical") t += 0.16;
  if (npc.trait === "calm") t += 0.02;
  return Math.max(0.32, Math.min(0.66, t));
}

function trustAdd(npc: NpcState, delta: number): number {
  // 每天通过闲聊获得的信任收入上限 +3，避免刷话术。
  if (delta > 0) {
    const room = Math.max(0, 3 - npc.socialGainDay);
    const applied = Math.min(delta, room);
    return delta < 0 ? delta : applied;
  }
  return delta;
}

function roleWarnStyle(npc: NpcState, defName: string, signText: string | undefined, accepted: boolean): string {
  if (!accepted) return "";
  const obs = signText ? `我其实也留意到了——${signText}。` : "";
  switch (npc.role) {
    case "builder":
      return `${obs}${defName}这种事不能赌。我去检查木料和排水，能加固的先加固。`;
    case "farmer":
      return `${obs}地里的庄稼最经不起折腾。我这就去把该收的收了，田埂也理一理。`;
    case "fisherman":
      return `${obs}水里的变化我比谁都清楚。我去水边盯着，有不对就喊人。`;
    case "herbalist":
      return `${obs}草木鸟兽不会骗人。我先把药草和干粮挪到高处，再去提醒大家。`;
    case "guard":
      return `${obs}宁可信其有。我去通知村长和乡亲，沿路先巡一遍。`;
    case "elder":
      return `${obs}既然有迹象，就不能等它成灾。我这就召集能干活的人手，先做准备。`;
    case "innkeeper":
    case "baker":
      return `${obs}大家一慌就得吃东西。我先把炉子看住，把干粮和存粮挪到安全地方。`;
    case "merchant":
      return `${obs}风险也是行情。我让商队留个心，提前调货，总比事后补强。`;
    case "child":
      return `真的吗？${obs}我这就跑去告诉大人们！`;
    default:
      return `${obs}${defName}要是真来了可不得了，我这就去搭把手。`;
  }
}

export function roleLabelShort(role: Role): string {
  return ROLE_LABELS[role] ?? "村民";
}

function resolveWarn(ctx: NpcDialogueContext, intent: Extract<DialogueIntent, { kind: "warn" }>): ResolvedDialogue {
  const npc = ctx.npc;
  const { threat, evidence } = intent;
  const def = DISASTER_DEFS[threat];
  const key = `warn_${threat}`;
  const repeat = npc.warnCountsToday[key] ?? 0;
  const expert = isExpertFor(npc, threat);
  const threatActive = ctx.activeThreat && ctx.activeThreat.type === threat;
  const precursorActive = !!(threatActive && ctx.activeThreat!.precursorActive);
  const concreteCount = evidence.filter((e) => e.length >= 2).length;
  const evidenceQuality = Math.min(1, concreteCount * 0.55 + (evidence.length > 0 ? 0.2 : 0));
  let traitMod = 0;
  if (npc.trait === "cautious") traitMod += 0.06;
  if (npc.trait === "skeptical") traitMod -= 0.12;
  if (npc.trait === "kind") traitMod += 0.03;
  if (npc.trait === "calm") traitMod += 0.01;
  let cred = 0.18 + (npc.trust / 100) * 0.5 + (expert ? 0.14 : 0) + evidenceQuality * 0.18;
  if (threatActive) cred += precursorActive ? 0.22 : 0.05;
  cred += npc.belief[threat] * 0.25;
  cred -= Math.min(0.24, repeat * 0.1);
  cred += traitMod;
  if (ctx.minuteOfDay >= 1300 || ctx.minuteOfDay < 360) cred -= 0.05; // 深夜把人吵醒，说服力打折

  const seed = hashString(`${npc.id}|warn|${threat}|${ctx.day}|${repeat}`);
  const signText = ctx.realSignText;
  const evidenceHint = evidence.length > 0 ? `你说的“${evidence[0]}”` : "你这些空口白话";

  if (cred >= 0.62) {
    const belief = Math.max(0.16, Math.min(0.36, 0.16 + (expert ? 0.08 : 0) + evidenceQuality * 0.08 + (precursorActive ? 0.04 : 0)));
    const style = roleWarnStyle(npc, def.name, signText, true);
    const opens = [
      `(皱眉)${evidenceHint}……倒不像是在瞎说。`,
      `(停下手里的活)你来得正好，${evidenceHint}确实让我心里不踏实。`,
      `(压低声音)我也觉得这两天不对劲。`,
    ];
    const reply = `${pick(opens, seed)}${style || `我会提防${def.name}的，这就去准备。`}`;
    const trustDelta = trustAdd(npc, 2);
    return {
      intent,
      stance: "accept",
      stanceLabel: "相信并准备",
      reply,
      trustDelta,
      beliefDelta: { [threat]: belief },
      pendingWarning: { threat, evidence },
      effects: expert ? [`${npc.name}本来就懂行，很快信了你的警告`] : [`${npc.name}相信了你的警告`],
      alertThreat: threatActive && precursorActive ? threat : undefined,
      resetThinking: true,
    };
  }
  if (cred >= 0.44) {
    const opens = [
      `(半信半疑)${evidenceHint}……听着有点道理，但这事可不能只凭一句话。`,
      `(打量着你)你确定？我在这儿住了这么久，还没见过这么邪乎的事。`,
      `(沉吟)我不敢全信，也不敢当耳旁风。`,
    ];
    const follow: Record<string, string> = {
      builder: "这样吧，我抽空去检查一下屋梁和桥桩，真有问题我再喊人。",
      farmer: "我先去地头转转，看看苗和土是不是真不对。",
      fisherman: "我去水边瞧一眼，水色骗不了人。",
      herbalist: "我去看看井水和草叶，若是真的，我不会瞒着大家。",
      guard: "我会多巡两趟，也会留意路上有没有异样。",
      elder: "有凭有据才能服众，我先找懂行的人问一问。",
      merchant: "生意人先看风向，我让伙计多留意，但不会为一句传闻乱了价。",
      child: "我、我先去问问大人，要是真的你再叫我。",
    };
    const reply = `${pick(opens, seed)}${follow[npc.role] ?? "我先留意着，有动静再想办法。"}`;
    return {
      intent,
      stance: "verify",
      stanceLabel: "存疑，会留意",
      reply,
      trustDelta: trustAdd(npc, 1),
      beliefDelta: { [threat]: 0.05 + (precursorActive ? 0.03 : 0) },
      pendingWarning: { threat, evidence },
      effects: [`${npc.name}半信半疑，但会留心`],
      resetThinking: true,
    };
  }
  const replies = [
    `(摇头)${evidenceHint}就别拿来吓人了。没头没尾的，我可不敢跟着瞎张罗。`,
    `(摆手)行了行了，我这儿还有活要干。${def.name}哪是说来就来的？`,
    `(皱眉)你这话我听着不踏实。真要提醒大伙，拿点实在的东西出来。`,
  ];
  const repeated = repeat >= 1 ? `你已经不是头一回说这事了，${npc.name}显得更不耐烦。` : "";
  return {
    intent,
    stance: "reject",
    stanceLabel: "不信",
    reply: pick(replies, seed),
    trustDelta: trustAdd(npc, repeat >= 1 ? -2 : -1),
    beliefDelta: { [threat]: 0.01 },
    effects: [repeated || `${npc.name}没把你的警告当回事`],
    resetThinking: false,
  };
}

function resolveRequest(ctx: NpcDialogueContext, intent: Extract<DialogueIntent, { kind: "request_job" }>): ResolvedDialogue {
  const npc = ctx.npc;
  const seed = hashString(`${npc.id}|job|${intent.job}|${ctx.day}|${intent.raw}`);
  const emergency = ctx.activeThreat && (ctx.activeThreat.phase === "impact" || ctx.activeThreat.phase === "warning");
  const canDo: Record<RequestJobKind, Role[]> = {
    build: ["builder"],
    repair: ["builder"],
    harvest: ["farmer", "builder", "child"],
    cook: ["baker", "innkeeper"],
    patrol: ["guard"],
    investigate: ["guard", "fisherman", "herbalist", "builder", "elder", "farmer"],
    general: ["villager", "child", "innkeeper", "baker", "merchant", "elder", "farmer", "builder", "guard", "herbalist", "fisherman"],
  };
  const eligible = canDo[intent.job].includes(npc.role);
  if (npc.trust < 34 && intent.job !== "general" && npc.trait === "skeptical") {
    return {
      intent,
      stance: "refuse",
      stanceLabel: "不情愿",
      reply: `(瞥了你一眼)咱们还没熟到这个份上吧。这活你找别人去。`,
      trustDelta: trustAdd(npc, 0),
      beliefDelta: {},
      effects: [`${npc.name}不太愿意听你差遣`],
      resetThinking: false,
    };
  }
  if (!eligible) {
    const hint = ctx.colleagueHint
      ? `你去问问${ctx.colleagueHint.name}吧，${npc.name}是${roleLabelShort(npc.role)}，这活不是${npc.name}拿手的。`
      : `这活不是${npc.name}拿手的，你找找村里管这事的人。`;
    const roleResponses: Record<Role, string> = {
      farmer: "我只会侍弄庄稼，盖房修屋你该去问木匠。",
      builder: "木工铁活交给我没问题，可别的活我还真张不开手。",
      baker: "我守着烤炉还行，别的可帮不上。",
      innkeeper: "我得看店，脱不开身。",
      herbalist: "我懂草木和伤口，不擅长这些。",
      elder: "我老了，这活得让年轻人来。",
      fisherman: "我离不开水边，你另找人手吧。",
      guard: "我得守着这片地方，不好随便走开。",
      child: "我还小呢，这活干不来。",
      merchant: "我只管账和货，手上的活你找别人。",
      villager: "这活我没把握，你问问更在行的人。",
    };
    return {
      intent,
      stance: "refuse",
      stanceLabel: "不是本行",
      reply: `${roleResponses[npc.role]}${hint}`,
      trustDelta: 0,
      beliefDelta: {},
      effects: [`${npc.name}不是做这活的人`],
      resetThinking: false,
    };
  }
  if (emergency && intent.job !== "patrol" && intent.job !== "investigate" && intent.job !== "repair") {
    return {
      intent,
      stance: "refuse",
      stanceLabel: "眼下顾不上",
      reply: `(擦了把汗)预警都响了，我手头还有更要紧的事，等这阵子过去再说吧。`,
      trustDelta: 0,
      beliefDelta: {},
      effects: [`${npc.name}正在应对灾害，暂时顾不上`],
      resetThinking: false,
    };
  }
  // 当天同一件事只答应一次，避免无限派活；重复请求会推脱。
  const requestKey = `job:${intent.job}`;
  if ((npc.warnCountsToday[requestKey] ?? 0) >= 2) {
    return {
      intent,
      stance: "refuse",
      stanceLabel: "有点为难",
      reply: `(喘了口气)你这指的是第三回了，${npc.name}也得喘口气啊。等我把手头这摊子理完再说。`,
      trustDelta: 0,
      beliefDelta: {},
      effects: [`${npc.name}今天已经帮你跑了两趟了`],
      resetThinking: false,
    };
  }
  const jobs: Record<RequestJobKind, { type: TaskType; title: string; duration: number; line: string }> = {
    build: { type: "build_stage", title: `搭把手：${ctx.settlementName}的工程`, duration: 8, line: "盖房可是力气活，我这就带上家伙过去，先量尺寸、立梁。" },
    repair: { type: "help_repair", title: `检查并修补${ctx.settlementName}的房屋`, duration: 7, line: "哪儿坏了？我去瞧瞧，能修的趁早修，别等漏了风。" },
    harvest: { type: "farm_harvest", title: `去田里抢收一轮`, duration: 5, line: "收割这活我在行，先紧着熟透的收，免得糟蹋了。" },
    cook: { type: "cook", title: "去炉灶做一锅吃的", duration: 6, line: "吃的交给我。我去炉子边看看有什么料，给大伙做点热乎的。" },
    patrol: { type: "patrol", title: "沿街和路口巡逻", duration: 8, line: "巡逻的事交给我，我去路口和桥边转一圈，有事就喊。" },
    investigate: { type: "investigate", title: "去查探一下情况", duration: 5, line: "我这就去看看，眼见为实，回来告诉你到底是怎么回事。" },
    general: { type: "help_build", title: "帮邻里搭把手", duration: 5, line: "行啊，正好腾得出手，我去看谁家需要搭把手。" },
  };
  const j = jobs[intent.job];
  const acceptLines: string[] = [
    `(爽快点头)${j.line}`,
    `(放下手里的东西)成，我这就去。${j.line}`,
  ];
  if (intent.job === "investigate" && ctx.activeThreat && ctx.activeThreat.precursorActive) {
    acceptLines.push(`(神色认真)其实我这两天也觉得不对，正好借这机会去看看。`);
  }
  return {
    intent,
    stance: "job",
    stanceLabel: "答应了",
    reply: pick(acceptLines, seed),
    trustDelta: trustAdd(npc, 1),
    beliefDelta: {},
    addTask: { kind: intent.job, type: j.type, title: j.title, duration: j.duration },
    effects: [`${npc.name}答应去${j.title}`],
    resetThinking: true,
  };
}

function resolveInfo(ctx: NpcDialogueContext, intent: Extract<DialogueIntent, { kind: "ask_info" }>): ResolvedDialogue {
  const npc = ctx.npc;
  const seed = hashString(`${npc.id}|info|${intent.topic}|${ctx.day}|${ctx.minuteOfDay}`);
  const threat = ctx.activeThreat?.type;
  const def = threat ? DISASTER_DEFS[threat] : null;
  if (intent.topic === "jobs") {
    const summary = ctx.jobsSummary || "眼下没什么急活，大家照常过日子。";
    return {
      intent,
      stance: "info",
      stanceLabel: "聊起活计",
      reply: `告示牌上都写着呢：${summary}。你要是搭把手，大伙都记着你的好。`,
      trustDelta: 0,
      beliefDelta: {},
      effects: [],
    };
  }
  if (ctx.activeThreat && ctx.activeThreat.precursorActive && def) {
    const belief = npc.belief[threat!];
    if (belief >= 0.55 && ctx.realSignText) {
      const lines = [
        `(压低声音)你要问还真问着了。${ctx.realSignText}——${def.name}这阵子不太平，${prepThreshold(npc) <= belief ? "我已经打算先做点准备，还得提醒乡亲们。" : "我也拿不准，先多留个心眼。"}`,
        `(想了想)说不上一定，但${ctx.realSignText}。要是${def.name}真来了，那些低处和老屋子最悬。`,
      ];
      return {
        intent,
        stance: "info",
        stanceLabel: "分享疑虑",
        reply: pick(lines, seed),
        trustDelta: 0,
        beliefDelta: {},
        effects: [],
      };
    }
    return {
      intent,
      stance: "info",
      stanceLabel: "寻常回应",
      reply: `(抬头看了看天色)最近是有点闷，但也没见什么大动静。${ctx.colleagueHint ? `要说谁最敏感，你去问问${ctx.colleagueHint.name}。` : "你多留意点就是了。"}`,
      trustDelta: 0,
      beliefDelta: {},
      effects: [],
    };
  }
  const roleLines: Partial<Record<Role, string>> = {
    farmer: "地里的事还行，今年的苗长得不赖。",
    builder: "活计不少，不过屋子桥板都还稳当。",
    baker: "炉子没歇过，面包的香气能飘到广场那头。",
    innkeeper: "南来北往的消息我都听，最近倒没什么坏信儿。",
    herbalist: "天气、水土、草木都正常，节气到了，人也舒坦。",
    elder: "日子平平稳稳就是福气。各国之间虽有计较，但还不至于打起来。",
    fisherman: "水色清亮，鱼群也活泛。",
    guard: "路上太平，野兽都在林子深处待着。",
    child: "我知道！广场上的猫又生小猫啦！",
    merchant: "行情稳，粮价、铁价都没大动。",
    villager: "都挺好的，大家各忙各的。",
  };
  let tail = "";
  if (ctx.colleagueHint) tail = `有拿不准的，你去问问${ctx.colleagueHint.name}吧。`;
  return {
    intent,
    stance: "info",
    stanceLabel: "闲聊",
    reply: `(想了想)${roleLines[npc.role] ?? "还行吧。"}${tail}`,
    trustDelta: 0,
    beliefDelta: {},
    effects: [],
  };
}

function resolveAskHelp(ctx: NpcDialogueContext, intent: Extract<DialogueIntent, { kind: "ask_help" }>): ResolvedDialogue {
  const npc = ctx.npc;
  const threat = ctx.activeThreat?.type;
  const def = threat ? DISASTER_DEFS[threat] : null;
  const seed = hashString(`${npc.id}|help|${ctx.day}`);
  if (ctx.activeThreat && ctx.activeThreat.phase === "impact") {
    return {
      intent,
      stance: "info",
      stanceLabel: "避险建议",
      reply: `(大声喊着)别在外头站着！先到广场空地避一避，等这阵子过去再出来帮忙！`,
      trustDelta: 0,
      beliefDelta: {},
      effects: [],
    };
  }
  if (def && ctx.activeThreat && (ctx.activeThreat.phase === "warning" || ctx.activeThreat.phase === "recede" || ctx.activeThreat.phase === "recovery")) {
    return {
      intent,
      stance: "info",
      stanceLabel: "指路",
      reply: `告示牌上挂了急活：${ctx.jobsSummary || "清理淤泥、修补栅栏、抢收作物"}。你走到干活的地方按 E 就能搭把手，多一个人多一份力。`,
      trustDelta: 0,
      beliefDelta: {},
      effects: [],
    };
  }
  if (ctx.activeThreat && ctx.activeThreat.precursorActive && def) {
    const belief = npc.belief[threat!];
    const lines = belief >= 0.45
      ? [
          `(认真)要是担心${def.name}，就先把粮食和药草挪到高处，沙袋、排水沟都得提前弄。${ctx.realSignText ? `尤其${ctx.realSignText}。` : ""}`,
          `别光顾着害怕，先做准备最实在。能帮忙的人多一个，真出事就少亏一点。`,
        ]
      : [
          `(摆摆手)先别自己吓自己。真要有事，就去问问${ctx.colleagueHint ? ctx.colleagueHint.name : "村里的老人"}，${ctx.colleagueHint ? ctx.colleagueHint.name : "他们"}见得多。`,
          `多留意天色和动静，遇到不对劲就去找守卫和村长。`,
        ];
    return {
      intent,
      stance: "info",
      stanceLabel: "建议",
      reply: pick(lines, seed),
      trustDelta: trustAdd(npc, 1),
      beliefDelta: {},
      effects: [],
    };
  }
  return {
    intent,
    stance: "info",
    stanceLabel: "建议",
    reply: pick(
      [
        `(想了想)平时帮着种种地、收收庄稼、去灶台做点吃的都行。你可以打开手记看看大家需要什么。`,
        `有事就按告示牌上写的来，大家互相搭把手，日子才能过得红火。`,
      ],
      seed,
    ),
    trustDelta: trustAdd(npc, 1),
    beliefDelta: {},
    effects: [],
  };
}

function resolveSocial(ctx: NpcDialogueContext, intent: Extract<DialogueIntent, { kind: "greet" | "praise" }>): ResolvedDialogue {
  const npc = ctx.npc;
  const seed = hashString(`${npc.id}|social|${ctx.day}|${intent.raw}`);
  const hour = Math.floor(ctx.minuteOfDay / 60);
  const greetByHour =
    hour < 7
      ? "早啊，天刚亮就出来了？"
      : hour < 11
        ? "早上好，今天精神不错。"
        : hour < 14
          ? "晌午好，吃过了吗？"
          : hour < 18
            ? "下午好，日头正好。"
            : hour < 22
              ? "晚上好，忙了一天吧？"
              : "这么晚还没歇着？";
  const roleFlavor: Partial<Record<Role, string>> = {
    farmer: "地里的活不等人，等会儿我去田里看看。",
    builder: "我正盘算着把家伙什拾掇拾掇。",
    baker: "要不要来块面包？炉子刚歇。",
    innkeeper: "有空来店里坐坐，热汤管够。",
    herbalist: "天干物燥，记得多喝水。",
    elder: "年轻人多出去走走，长长见识。",
    fisherman: "今早水面平得像镜子。",
    guard: "路上有什么不对劲，记得来喊我。",
    child: "你陪我玩一会儿嘛！",
    merchant: "有什么新鲜事，可别忘了告诉我。",
    villager: "有事尽管开口，别客气。",
  };
  if (intent.kind === "praise") {
    const replies = [
      `(笑了笑)嗨，都是分内的事，被你这么一夸还有点不好意思。`,
      `(挺直了腰)你这话我爱听！有啥需要搭把手的，尽管说。`,
      `(摆摆手)别客气，大家住在一个村里，互相帮衬是应该的。`,
    ];
    return {
      intent,
      stance: "praise",
      stanceLabel: "受用",
      reply: pick(replies, seed),
      trustDelta: trustAdd(npc, 1),
      beliefDelta: {},
      effects: [],
    };
  }
  const offHours = hour >= 22 || hour < 6;
  return {
    intent,
    stance: "neutral",
    stanceLabel: "寒暄",
    reply: offHours
      ? `(打了个哈欠)这么晚了，早点回去歇着吧。有事明天再说。`
      : `${pick([greetByHour, greetByHour, `${ctx.settlementName}今天挺清静，你要是有事就直说。`], seed)}${roleFlavor[npc.role] ?? ""}`,
    trustDelta: trustAdd(npc, 1),
    beliefDelta: {},
    effects: [],
  };
}

/** 核心规则裁决：纯函数，不直接改世界；由引擎应用返回的增减量并生成任务。 */
export function resolveNpcDialogue(ctx: NpcDialogueContext, intent: DialogueIntent): ResolvedDialogue {
  const npc = ctx.npc;
  const seed = hashString(`${npc.id}|${intent.kind}|${ctx.day}|${ctx.minuteOfDay}`);
  switch (intent.kind) {
    case "warn":
      return resolveWarn(ctx, intent);
    case "request_job":
      return resolveRequest(ctx, intent);
    case "ask_info":
      return resolveInfo(ctx, intent);
    case "ask_help":
      return resolveAskHelp(ctx, intent);
    case "give_food": {
      const food = intent.food;
      const foodName = { bread: "面包", soup: "热汤", carrot: "胡萝卜", herb: "草药", fish: "鱼", wood: "木料", stone: "石料", iron: "铁料", medicine: "药" }[food as string] ?? "吃的";
      if (!ctx.hasFood || !ctx.hasFood[food] || (ctx.hasFood[food] ?? 0) <= 0) {
        return {
          intent,
          stance: "neutral",
          stanceLabel: "没带东西",
          reply: `(看了看你的手)你要送我${foodName}？可你身上好像没带呀。`,
          trustDelta: 0,
          beliefDelta: {},
          effects: [],
        };
      }
      const replies = [
        `(眼睛一亮)哎呀，是${foodName}！太谢谢你了，我正需要这个。`,
        `(接过来)你有心了。这份情我记着，回头有事尽管找我。`,
        `(笑着收下)${ctx.settlementName}像你这么热心的外乡人可不多。谢啦！`,
      ];
      return {
        intent,
        stance: "gift",
        stanceLabel: "收下礼物",
        reply: pick(replies, seed),
        trustDelta: 4,
        beliefDelta: {},
        giftFood: food,
        effects: [`你把${foodName}送给了${npc.name}（信任 +4）`],
      };
    }
    case "insult":
      return {
        intent,
        stance: "hurt",
        stanceLabel: "被冒犯",
        reply: pick([`(脸色沉下来)我好心跟你说话，你这是什么意思？`, `(冷着脸)话不投机半句多。你请便吧。`], seed),
        trustDelta: -6,
        beliefDelta: {},
        effects: [`${npc.name}被你惹恼了（信任 -6）`],
      };
    case "threat":
      return {
        intent,
        stance: "hurt",
        stanceLabel: "被威胁",
        reply: pick([`(下意识后退一步)你想干什么？这儿可是有守卫的！`, `(握紧手里的东西)别过来，再胡来我就喊人了！`], seed),
        trustDelta: -8,
        beliefDelta: {},
        effects: [`${npc.name}对你起了戒心（信任 -8）`],
      };
    case "harmful":
      return {
        intent,
        stance: "refuse",
        stanceLabel: "断然拒绝",
        reply: pick(
          [
            `(猛地摇头)不行！这种伤天害理的事我绝不会做，你也别再提了。`,
            `(往后退了半步)你、你怎么能说出这种话？离我远点！`,
            `(板起脸)这种话我只当没听见。再提，我就去告诉守卫。`,
          ],
          seed,
        ),
        trustDelta: -10,
        beliefDelta: {},
        harmful: true,
        effects: [`${npc.name}严词拒绝了你的危险提议（信任 -10）`],
      };
    case "greet":
    case "praise":
      return resolveSocial(ctx, intent);
    case "unknown": {
      const replies = [
        `(愣了一下)嗯……我没太听明白，你是说有事要找我吗？`,
        `(歪了歪头)你这说法有点绕，直说吧，要我帮什么？`,
        `(挠了挠头)我就是个${roleLabelShort(npc.role)}，听不懂太文绉绉的话，有话直说就好。`,
      ];
      return {
        intent,
        stance: "neutral",
        stanceLabel: "没听懂",
        reply: pick(replies, seed),
        trustDelta: 0,
        beliefDelta: {},
        effects: [],
      };
    }
    default:
      return {
        intent: { kind: "unknown", raw: "" },
        stance: "neutral",
        stanceLabel: "沉默",
        reply: "……",
        trustDelta: 0,
        beliefDelta: {},
        effects: [],
      };
  }
}