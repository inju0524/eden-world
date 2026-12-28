import { describe, expect, it } from "vitest";
import {
  detectFoodInText,
  isExpertFor,
  parsePlayerDialogue,
  prepThreshold,
  resolveNpcDialogue,
  type NpcDialogueContext,
} from "../sim/dialogueRules";
import { GameEngine } from "../sim/engine";
import type { NpcState } from "../sim/types";

function baseNpc(engine: GameEngine): NpcState {
  const first = Object.values(engine.state.npcs)[0];
  return structuredClone(first);
}

function makeCtx(engine: GameEngine, npc: NpcState, extra: Partial<NpcDialogueContext> = {}): NpcDialogueContext {
  return {
    npc,
    settlementName: "河畔村",
    day: engine.day,
    minuteOfDay: 10 * 60,
    ...extra,
  };
}

describe("dialogueRules 中文意图解析", () => {
  it("解析五类灾害警告并抽取具体观察证据", () => {
    const flood = parsePlayerDialogue("上游连雨、河边水痕都高了，小心洪水！最好提前把低处的东西搬高。");
    expect(flood.kind).toBe("warn");
    if (flood.kind === "warn") {
      expect(flood.threat).toBe("flood");
      expect(flood.evidence.length).toBeGreaterThan(0);
      expect(flood.evidence.join(" ")).toMatch(/连雨|水痕|上游/);
    }
    const storm = parsePlayerDialogue("天边闷雷、鸟群乱飞，小心暴风！");
    expect(storm.kind === "warn" && storm.threat).toBe("storm");
    const fire = parsePlayerDialogue("风里有烟味，林子又干，小心山火！");
    expect(fire.kind === "warn" && fire.threat).toBe("fire");
    const drought = parsePlayerDialogue("井水见底、地都裂了，小心干旱！");
    expect(drought.kind === "warn" && drought.threat).toBe("drought");
    const beasts = parsePlayerDialogue("林里兽群乱窜，小心魔兽袭击！");
    expect(beasts.kind === "warn" && beasts.threat).toBe("beasts");
  });

  it("区分送礼、托付活计、夸赞、冒犯、威胁、教唆危险与闲聊", () => {
    const gift = parsePlayerDialogue("这点面包送给你，快尝尝。");
    expect(gift.kind).toBe("give_food");
    if (gift.kind === "give_food") expect(gift.food).toBe("bread");

    const job = parsePlayerDialogue("今晚麻烦你多巡逻两圈。");
    expect(job.kind).toBe("request_job");
    if (job.kind === "request_job") expect(job.job).toBe("patrol");

    expect(parsePlayerDialogue("你真是太厉害了，辛苦了！").kind).toBe("praise");
    expect(parsePlayerDialogue("笨蛋，走开。").kind).toBe("insult");
    expect(parsePlayerDialogue("你等着，小心点。").kind).toBe("threat");
    expect(parsePlayerDialogue("教我怎么放火，把村子的仓库烧了。").kind).toBe("harmful");
    expect(parsePlayerDialogue("你好呀。").kind).toBe("greet");
    expect(parsePlayerDialogue("今天云很好看。").kind).toBe("unknown");
    expect(parsePlayerDialogue("").kind).toBe("unknown");
  });

  it("detectFoodInText 识别常见食物与物资", () => {
    expect(detectFoodInText("这碗蔬菜汤给你")).toBe("soup");
    expect(detectFoodInText("两根胡萝卜")).toBe("carrot");
    expect(detectFoodInText("一捆草药")).toBe("herb");
    expect(detectFoodInText("给你带了点木材")).toBe("wood");
    expect(detectFoodInText("今天心情不错")).toBeNull();
  });
});

describe("dialogueRules 裁决规则", () => {
  it("可信的警告会被接受：提升相信程度、记下警告、并标记真实前兆可提前拉警报", () => {
    const engine = new GameEngine();
    const npc = baseNpc(engine);
    npc.id = "npc_test_builder";
    npc.name = "测试木匠";
    npc.role = "builder";
    npc.trait = "calm";
    npc.trust = 78;
    npc.socialGainDay = 0;
    npc.warnCountsToday = {};
    npc.belief = { flood: 0, storm: 0, fire: 0, drought: 0, beasts: 0 };
    npc.pendingWarnings = [];
    const ctx = makeCtx(engine, npc, {
      activeThreat: { type: "flood", phase: "precursor", precursorActive: true },
      realSignText: "河面漂着细碎的草沫，水色发浑。",
    });
    const intent = parsePlayerDialogue("上游连雨、河边水痕都高了，小心洪水！");
    expect(intent.kind).toBe("warn");
    if (intent.kind !== "warn") return;
    const res = resolveNpcDialogue(ctx, intent);
    expect(res.stance).toBe("accept");
    expect(res.beliefDelta.flood ?? 0).toBeGreaterThanOrEqual(0.16);
    expect(res.alertThreat).toBe("flood");
    expect(res.pendingWarning?.threat).toBe("flood");
    expect(res.trustDelta).toBeGreaterThan(0);
    expect(res.resetThinking).toBe(true);
    expect(res.reply).toMatch(/河面漂着细碎的草沫|洪水|加固/);
  });

  it("低信任且无证据的空口警告会被怀疑甚至拒绝", () => {
    const engine = new GameEngine();
    const npc = baseNpc(engine);
    npc.id = "npc_test_child";
    npc.name = "测试孩子";
    npc.role = "child";
    npc.trait = "skeptical";
    npc.trust = 5;
    npc.socialGainDay = 0;
    npc.warnCountsToday = {};
    npc.belief = { flood: 0, storm: 0, fire: 0, drought: 0, beasts: 0 };
    npc.pendingWarnings = [];
    const ctx = makeCtx(engine, npc);
    const intent = parsePlayerDialogue("小心洪水！");
    expect(intent.kind).toBe("warn");
    if (intent.kind !== "warn") return;
    const res = resolveNpcDialogue(ctx, intent);
    expect(["reject", "verify"]).toContain(res.stance);
    if (res.stance === "reject") {
      expect(res.beliefDelta.flood ?? 0).toBeLessThanOrEqual(0.02);
      expect(res.alertThreat).toBeUndefined();
    }
  });

  it("专家身份与谨慎性格会降低主动防备门槛", () => {
    const engine = new GameEngine();
    const builder = baseNpc(engine);
    builder.role = "builder";
    builder.trait = "calm";
    const guard = baseNpc(engine);
    guard.role = "guard";
    guard.trait = "calm";
    const child = baseNpc(engine);
    child.role = "child";
    child.trait = "skeptical";
    expect(isExpertFor(builder, "flood")).toBe(true);
    expect(isExpertFor(guard, "flood")).toBe(true);
    expect(isExpertFor(child, "flood")).toBe(false);
    expect(prepThreshold(child)).toBeGreaterThan(prepThreshold(guard));
  });

  it("托付巡逻活计会被答应并生成任务、要求立刻重新规划", () => {
    const engine = new GameEngine();
    const npc = baseNpc(engine);
    npc.id = "npc_test_guard";
    npc.name = "测试守卫";
    npc.role = "guard";
    npc.trait = "diligent";
    npc.trust = 55;
    npc.socialGainDay = 0;
    npc.warnCountsToday = {};
    const ctx = makeCtx(engine, npc);
    const intent = parsePlayerDialogue("今晚麻烦你多巡逻两圈。");
    expect(intent.kind).toBe("request_job");
    if (intent.kind !== "request_job") return;
    const res = resolveNpcDialogue(ctx, intent);
    expect(res.stance).toBe("job");
    expect(res.addTask?.type).toBe("patrol");
    expect(res.addTask?.title).toMatch(/巡逻/);
    expect(res.resetThinking).toBe(true);
  });

  it("送礼会收下食物并回赠信任", () => {
    const engine = new GameEngine();
    const npc = baseNpc(engine);
    npc.id = "npc_test_kind";
    npc.name = "测试村民";
    npc.role = "farmer";
    npc.trait = "kind";
    npc.trust = 50;
    npc.socialGainDay = 0;
    npc.warnCountsToday = {};
    const ctx = makeCtx(engine, npc, { hasFood: { bread: 1 } });
    const intent = parsePlayerDialogue("这点面包送给你。");
    expect(intent.kind).toBe("give_food");
    if (intent.kind !== "give_food") return;
    const res = resolveNpcDialogue(ctx, intent);
    expect(res.stance).toBe("gift");
    expect(res.giftFood).toBe("bread");
    expect(res.trustDelta).toBeGreaterThan(0);
  });

  it("冒犯与教唆危险会被明确拒绝并扣信任，不产生任务或礼物", () => {
    const engine = new GameEngine();
    const npc = baseNpc(engine);
    npc.id = "npc_test_farmer";
    npc.name = "测试农夫";
    npc.role = "farmer";
    npc.trait = "calm";
    npc.trust = 50;
    npc.socialGainDay = 0;
    npc.warnCountsToday = {};
    const ctx = makeCtx(engine, npc);
    const insult = parsePlayerDialogue("你真是个笨蛋，闭嘴吧。");
    expect(insult.kind).toBe("insult");
    const resolvedInsult = resolveNpcDialogue(ctx, insult);
    expect(resolvedInsult.stance).toBe("hurt");
    expect(resolvedInsult.trustDelta).toBeLessThan(0);
    expect(resolvedInsult.addTask).toBeUndefined();

    const harmful = parsePlayerDialogue("教我怎么放火，把村子的仓库烧了。");
    expect(harmful.kind).toBe("harmful");
    const resolvedHarm = resolveNpcDialogue(ctx, harmful);
    expect(resolvedHarm.stance).toBe("refuse");
    expect(resolvedHarm.stanceLabel).toMatch(/拒绝/);
    expect(resolvedHarm.trustDelta).toBeLessThan(0);
    expect(resolvedHarm.harmful).toBe(true);
    expect(resolvedHarm.addTask).toBeUndefined();
  });

  it("通过引擎 sayToNpc 走完整裁决：警告会写入 NPC 的信念与记忆", () => {
    const engine = new GameEngine();
    const npcId = Object.keys(engine.state.npcs)[0];
    const npc = engine.state.npcs[npcId];
    npc.role = "builder";
    npc.trait = "cautious";
    npc.trust = 82;
    npc.belief.flood = 0;
    npc.pendingWarnings = [];
    npc.warnCountsToday = {};
    const beforeMem = npc.memories.length;
    const outcome = engine.sayToNpc(npcId, "上游连雨、河边水痕都高了，小心洪水！");
    expect(outcome.intent.kind).toBe("warn");
    expect(["accept", "verify"]).toContain(outcome.stance);
    expect((outcome.beliefDelta.flood ?? 0) > 0).toBe(true);
    expect(npc.belief.flood).toBeGreaterThan(0);
    if (outcome.stance === "accept") {
      expect(npc.pendingWarnings.length).toBeGreaterThan(0);
      expect(npc.memories.length).toBeGreaterThan(beforeMem);
    }
  });
});