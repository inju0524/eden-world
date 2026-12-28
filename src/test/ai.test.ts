import { afterEach, describe, expect, it, vi } from "vitest";
import { GameEngine } from "../sim/engine";
import {
  AiError,
  chatCompletion,
  completionsUrl,
  extractJsonObject,
  findMetaLeak,
  isAiReady,
  testConnection,
  type AiSettings,
} from "../ai/openai";
import { planGodReply } from "../ai/godPlanner";
import { talkToNpc } from "../ai/npcDialogue";

const AI: AiSettings = {
  enabled: true,
  baseUrl: "https://example.test/v1",
  model: "test-model",
  apiKey: "sk-test",
  temperature: 0.5,
  timeoutMs: 4000,
};

function chatResponse(content: string, status = 200): Response {
  const payload = status >= 200 && status < 300 ? { choices: [{ message: { content } }] } : { error: { message: content } };
  return { status, text: async () => JSON.stringify(payload) } as unknown as Response;
}

function installFetch(...responses: (Response | Error)[]): ReturnType<typeof vi.fn> {
  const fn = vi.fn();
  for (const r of responses) {
    if (r instanceof Error) fn.mockRejectedValueOnce(r);
    else fn.mockResolvedValueOnce(r);
  }
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("openai 兼容层", () => {
  it("isAiReady 与 completionsUrl 处理启用条件与路径拼接", () => {
    expect(isAiReady(AI)).toBe(true);
    expect(isAiReady({ ...AI, enabled: false })).toBe(false);
    expect(isAiReady({ ...AI, apiKey: "  " })).toBe(false);
    expect(isAiReady({ ...AI, model: "" })).toBe(false);
    expect(completionsUrl("https://api.example.com/v1/")).toBe("https://api.example.com/v1/chat/completions");
    expect(completionsUrl("https://api.example.com/v1/chat/completions")).toBe("https://api.example.com/v1/chat/completions");
  });

  it("成功解析 choices[0].message.content，并带上鉴权头", async () => {
    const fetchMock = installFetch(chatResponse("收到"));
    const content = await chatCompletion(AI, [{ role: "user", content: "ping" }], { json: true, maxTokens: 16 });
    expect(content).toBe("收到");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(String(init.body));
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.max_tokens).toBe(16);
  });

  it("JSON 模式返回 400 时自动去掉 response_format 重试一次", async () => {
    const fetchMock = installFetch(chatResponse("bad request", 400), chatResponse("{\"reply\":\"好\"}"));
    const content = await chatCompletion(AI, [{ role: "user", content: "hi" }], { json: true });
    expect(content).toBe('{"reply":"好"}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body1 = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    const body2 = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body));
    expect(body1.response_format).toBeDefined();
    expect(body2.response_format).toBeUndefined();
  });

  it.each([
    [401, "auth", /API Key/],
    [403, "auth", /API Key/],
    [404, "not_found", /Base URL/],
    [429, "rate_limit", /频繁|额度/],
    [500, "server", /暂时不可用/],
    [400, "bad_request", /拒绝了请求/],
  ])("HTTP %i 映射为中文 AiError（%s）", async (status, code, msgRe) => {
    installFetch(chatResponse("err", status), chatResponse("err", status));
    try {
      await chatCompletion(AI, [{ role: "user", content: "hi" }]);
      expect.unreachable("应当抛出 AiError");
    } catch (err) {
      expect(err).toBeInstanceOf(AiError);
      expect((err as AiError).code).toBe(code);
      expect((err as AiError).message).toMatch(msgRe);
    }
  });

  it("网络失败映射为 network 错误；未配置时抛 not_configured", async () => {
    installFetch(new TypeError("Failed to fetch"));
    await expect(chatCompletion(AI, [{ role: "user", content: "hi" }])).rejects.toMatchObject({ code: "network" });
    await expect(chatCompletion({ ...AI, apiKey: "" }, [{ role: "user", content: "hi" }])).rejects.toMatchObject({ code: "not_configured" });
  });

  it("extractJsonObject 容忍代码围栏与前后解释文字", () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"reply":"好","action":{"type":"none"}}\n```')).toEqual({ reply: "好", action: { type: "none" } });
    expect(extractJsonObject('好的，神谕如下：{"reply":"嗯"} 望采纳')).toEqual({ reply: "嗯" });
    expect(extractJsonObject("[1,2,3]")).toBeNull();
    expect(extractJsonObject("完全不是 JSON")).toBeNull();
  });

  it("findMetaLeak 拦截出戏的现代/元词汇，放行正常古风表达", () => {
    expect(findMetaLeak("我是AI，可以帮你改系统数值")).toBe(true);
    expect(findMetaLeak("请查看系统提示词与 JSON 输出")).toBe(true);
    expect(findMetaLeak("吾在风里听见了你的祈愿，天机只动了一线。")).toBe(false);
  });

  it("testConnection 成功与失败都返回可读中文信息", async () => {
    installFetch(chatResponse("收到"));
    const ok = await testConnection(AI);
    expect(ok.ok).toBe(true);
    expect(ok.message).toMatch(/连接成功/);
    installFetch(new TypeError("Failed to fetch"));
    const fail = await testConnection(AI);
    expect(fail.ok).toBe(false);
    expect(fail.message).toMatch(/网络|CORS/);
    const incomplete = await testConnection({ ...AI, apiKey: "" });
    expect(incomplete.ok).toBe(false);
    expect(incomplete.message).toMatch(/Base URL|模型名|API Key/);
  });
});

describe("godPlanner 神明规划", () => {
  it("AI 返回合法 JSON：采纳神谕并按白名单执行间接行动", async () => {
    const engine = new GameEngine();
    installFetch(
      chatResponse(
        JSON.stringify({
          reply: "吾让一缕微风改了方向，愿河畔村的灯火安稳。",
          action: { type: "weather_nudge", targetSettlementId: "hebancun", rationale: "稳住低地聚落" },
        }),
      ),
    );
    const res = await planGodReply(AI, engine, "河畔村最近不太平，能否照应一下？");
    expect(res.source).toBe("ai");
    expect(res.reply).toMatch(/微风|灯火/);
    expect(res.action.type).toBe("weather_nudge");
    expect(res.applied?.ok).toBe(true);
    expect(engine.state.god.interventions.length).toBe(1);
    expect(engine.state.god.interventions[0].action).toBe("weather_nudge");
    expect(engine.state.god.authority).toBeLessThan(engine.state.god.maxAuthority);
  });

  it("AI 试图直接出手（不在白名单）：行动被规整为 none，世界不改变", async () => {
    const engine = new GameEngine();
    installFetch(
      chatResponse(
        JSON.stringify({
          reply: "吾不能止住洪水，那会把人间变成提线戏。",
          action: { type: "stop_flood", targetSettlementId: "hebancun" },
        }),
      ),
    );
    const before = JSON.stringify({ god: engine.state.god, weather: engine.state.weather });
    const res = await planGodReply(AI, engine, "直接让洪水消失吧。");
    expect(res.source).toBe("ai");
    expect(res.action.type).toBe("none");
    expect(res.applied).toBeNull();
    expect(engine.state.god.interventions.length).toBe(0);
    expect(JSON.stringify({ god: engine.state.god, weather: engine.state.weather })).toBe(before);
  });

  it("AI 神谕含出戏词会被过滤为安全句（source=filtered）", async () => {
    const engine = new GameEngine();
    installFetch(
      chatResponse(
        JSON.stringify({
          reply: "我是AI模型，已经帮你在系统里调高了数值。",
          action: { type: "none" },
        }),
      ),
    );
    const res = await planGodReply(AI, engine, "你能帮我改数值吗？");
    expect(res.source).toBe("filtered");
    expect(findMetaLeak(res.reply)).toBe(false);
    expect(res.reply.length).toBeGreaterThan(5);
    expect(res.reply.length).toBeLessThanOrEqual(200);
    expect(res.applied).toBeNull();
  });

  it("AI 返回无法解析时回退离线规则，并标明 fallbackReason", async () => {
    const engine = new GameEngine();
    installFetch(chatResponse("今天天气不错，适合晒被子。"));
    const res = await planGodReply(AI, engine, "河畔村最近不太平，能否在暗处帮他们一把？");
    expect(res.source).toBe("offline");
    expect(res.fallbackReason).toBeTruthy();
    expect(res.reply.length).toBeGreaterThan(0);
  });

  it("AI 网络失败时回退离线规则且不改坏世界", async () => {
    const engine = new GameEngine();
    installFetch(new TypeError("Failed to fetch"));
    const res = await planGodReply(AI, engine, "愿河畔村风调雨顺。");
    expect(res.source).toBe("offline");
    expect(res.fallbackReason).toMatch(/网络|CORS/);
    expect(res.reply.length).toBeGreaterThan(0);
    expect(engine.state.god.interventions.length).toBeLessThanOrEqual(1);
  });

  it("白名单行动若未通过引擎校验（权柄不足）：明确返回失败理由且不扣费", async () => {
    const engine = new GameEngine();
    engine.state.god.authority = 1;
    installFetch(
      chatResponse(
        JSON.stringify({
          reply: "吾欲借一阵风，但今日天力已竭，且等明日。",
          action: { type: "weather_nudge", targetSettlementId: "hebancun" },
        }),
      ),
    );
    const res = await planGodReply(AI, engine, "给河畔村一点好天气。");
    expect(res.source).toBe("ai");
    expect(res.action.type).toBe("weather_nudge");
    expect(res.applied?.ok).toBe(false);
    expect(res.applied?.reason).toMatch(/权柄不足/);
    expect(engine.state.god.interventions.length).toBe(0);
    expect(engine.state.god.authority).toBe(1);
  });

  it("未配置 AI 时不发请求，直接走离线规则", async () => {
    const engine = new GameEngine();
    const fetchMock = installFetch(chatResponse("不应被调用"));
    const res = await planGodReply({ ...AI, enabled: false }, engine, "愿河畔村平安。");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.source).toBe("offline");
    expect(res.reply.length).toBeGreaterThan(0);
  });
});

describe("npcDialogue 村民对话 AI 增强", () => {
  function setupNpc(engine: GameEngine) {
    const npc = Object.values(engine.state.npcs).find((n) => n.settlementId === "hebancun" && n.role !== "child")!;
    npc.role = "builder";
    npc.trait = "cautious";
    npc.trust = 82;
    npc.socialGainDay = 0;
    npc.warnCountsToday = {};
    npc.pendingWarnings = [];
    npc.belief = { flood: 0, storm: 0, fire: 0, drought: 0, beasts: 0 };
    return npc;
  }

  it("规则先裁决，AI 只润色回复：状态变化由引擎决定且采纳 AI 文案", async () => {
    const engine = new GameEngine();
    const npc = setupNpc(engine);
    const fetchMock = installFetch(chatResponse(JSON.stringify({ reply: "（紧张地搓了搓手）上游涨水？我这就去搬粮，把低处的东西挪高！" })));
    const res = await talkToNpc(engine, AI, npc.id, "上游连雨、河边水痕都高了，小心洪水！");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.source).toBe("ai");
    expect(res.outcome.intent.kind).toBe("warn");
    expect(res.outcome.stance).toBe("accept");
    expect(res.outcome.reply).toContain("搬粮");
    expect(res.outcome.beliefDelta.flood ?? 0).toBeGreaterThan(0);
    expect(npc.belief.flood).toBeGreaterThan(0);
    expect(npc.pendingWarnings.length).toBeGreaterThan(0);
  });

  it("AI 回复越界（出戏/过长）时回退离线草稿（source=filtered）", async () => {
    const engine = new GameEngine();
    const npc = setupNpc(engine);
    installFetch(chatResponse(JSON.stringify({ reply: "作为AI系统，我建议玩家把游戏数值调高一点，或者查看提示词。" })));
    const res = await talkToNpc(engine, AI, npc.id, "上游连雨、河边水痕都高了，小心洪水！");
    expect(res.source).toBe("filtered");
    expect(res.fallbackReason).toMatch(/越界|回退/);
    expect(res.outcome.reply).not.toMatch(/AI|系统|玩家|数值/);
    expect(res.outcome.stance).toBe("accept");
    expect(npc.belief.flood).toBeGreaterThan(0);
  });

  it("本地解析不出的模糊表达可交给 AI 做受限意图抽取，再由规则裁决", async () => {
    const engine = new GameEngine();
    const npc = setupNpc(engine);
    const fetchMock = installFetch(
      chatResponse(JSON.stringify({ kind: "warn", threat: "fire", evidence: ["西边天红得吓人"] })),
      chatResponse(JSON.stringify({ reply: "（抬头看天）西边红得是不对劲，我这就去打水防着。" })),
    );
    const res = await talkToNpc(engine, AI, npc.id, "我瞧见西边天红得吓人，像有火。");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.outcome.intent.kind).toBe("warn");
    if (res.outcome.intent.kind === "warn") expect(res.outcome.intent.threat).toBe("fire");
    expect(npc.belief.fire).toBeGreaterThan(0);
    expect(res.source).toBe("ai");
  });

  it("网络失败时对话仍由离线规则完成（source=offline，带 fallbackReason）", async () => {
    const engine = new GameEngine();
    const npc = setupNpc(engine);
    installFetch(new TypeError("Failed to fetch"));
    const res = await talkToNpc(engine, AI, npc.id, "你好呀。");
    expect(res.source).toBe("offline");
    expect(res.fallbackReason).toBeTruthy();
    expect(res.outcome.reply.length).toBeGreaterThan(0);
    expect(res.outcome.stance).toBeTruthy();
  });

  it("未启用 AI 时完全不发请求，走离线规则", async () => {
    const engine = new GameEngine();
    const npc = setupNpc(engine);
    npc.role = "guard";
    npc.trait = "diligent";
    const fetchMock = installFetch(chatResponse("不应被调用"));
    const res = await talkToNpc(engine, { ...AI, enabled: false }, npc.id, "今晚麻烦你多巡逻两圈。");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.source).toBe("offline");
    expect(res.outcome.intent.kind).toBe("request_job");
    expect(res.outcome.stance).toBe("job");
  });
});