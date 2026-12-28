import { describe, expect, it } from "vitest";
import { GameEngine } from "../sim/engine";
import { computeDominance, describeAction, pickAutoBalanceAction, validateProvidence, type ProvidenceAction } from "../sim/godRules";
import { PROVIDENCE_DEFS } from "../data/content";

describe("godRules 白名单与制衡", () => {
  it("白名单内的间接安排可执行：扣权柄、加显露、留下神迹记录与编年史", () => {
    const engine = new GameEngine();
    const beforeAuthority = engine.state.god.authority;
    const beforeAlert = engine.state.god.alertness;
    const res = engine.applyProvidence({ type: "weather_nudge", targetSettlementId: "hebancun" });
    expect(res.ok).toBe(true);
    expect(res.text && res.text.length > 0).toBe(true);
    expect(engine.state.god.authority).toBeCloseTo(beforeAuthority - PROVIDENCE_DEFS.weather_nudge.cost, 5);
    expect(engine.state.god.alertness).toBeGreaterThan(beforeAlert);
    expect(engine.state.god.interventions.length).toBe(1);
    expect(engine.state.god.interventions[0].action).toBe("weather_nudge");
    expect(engine.state.god.todayInterventions.count).toBe(1);
  });

  it("拒绝白名单之外的直接出手请求，不改变世界状态", () => {
    const engine = new GameEngine();
    const before = JSON.stringify({ god: engine.state.god, weather: engine.state.weather, chronicle: engine.state.chronicle.length });
    const directStopFlood = { type: "stop_flood", targetSettlementId: "hebancun" } as unknown as ProvidenceAction;
    const check = validateProvidence(engine.state, engine.world, directStopFlood);
    expect(check.ok).toBe(false);
    expect(check.reason).toMatch(/超出|不能/);
    const res = engine.applyProvidence(directStopFlood);
    expect(res.ok).toBe(false);
    expect(res.reason).toBeTruthy();
    expect(engine.state.god.interventions.length).toBe(0);
    expect(JSON.stringify({ god: engine.state.god, weather: engine.state.weather, chronicle: engine.state.chronicle.length })).toBe(before);
  });

  it("缺少目标、目标不存在都会被拒绝", () => {
    const engine = new GameEngine();
    expect(engine.applyProvidence({ type: "weather_nudge" }).ok).toBe(false);
    expect(engine.applyProvidence({ type: "fauna_omen", targetSettlementId: "no_such_place" as never }).ok).toBe(false);
    expect(engine.applyProvidence({ type: "inspiration", targetNpcId: "nobody" }).ok).toBe(false);
    expect(engine.applyProvidence({ type: "coincidence_message" }).ok).toBe(false);
  });

  it("托梦只能用于夜里安睡的人；灵感不适用于孩子/长老/商人", () => {
    const engine = new GameEngine();
    const npcs = Object.values(engine.state.npcs);
    const awake = npcs.find((n) => !n.insideBuildingId)!;
    expect(engine.applyProvidence({ type: "dream", targetNpcId: awake.id }).ok).toBe(false);
    const child = npcs.find((n) => n.role === "child")!;
    expect(engine.applyProvidence({ type: "inspiration", targetNpcId: child.id }).ok).toBe(false);
  });

  it("权柄不足时拒绝执行", () => {
    const engine = new GameEngine();
    engine.state.god.authority = 3;
    const res = engine.applyProvidence({ type: "weather_nudge", targetSettlementId: "hebancun" });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/权柄不足/);
    expect(engine.state.god.interventions.length).toBe(0);
  });

  it("冷却与每日上限（3 次）会阻止过度干预", () => {
    const engine = new GameEngine();
    engine.state.god.authority = 100;
    expect(engine.applyProvidence({ type: "weather_nudge", targetSettlementId: "hebancun" }).ok).toBe(true);
    const again = engine.applyProvidence({ type: "weather_nudge", targetSettlementId: "suiqiao" });
    expect(again.ok).toBe(false);
    expect(again.reason).toMatch(/冷却/);

    expect(engine.applyProvidence({ type: "fauna_omen", targetSettlementId: "suiqiao" }).ok).toBe(true);
    expect(engine.applyProvidence({ type: "old_object", targetSettlementId: "wanglin" }).ok).toBe(true);
    const fourth = engine.applyProvidence({ type: "dew_soil", targetSettlementId: "shuangshi" });
    expect(fourth.ok).toBe(false);
    expect(fourth.reason).toMatch(/每日上限|上限/);
    expect(engine.state.god.interventions.length).toBe(3);
  });

  it("computeDominance 给出三国份额；强国不吞并他国", () => {
    const engine = new GameEngine();
    const dom = computeDominance(engine.state);
    expect(dom.list.length).toBe(3);
    const sum = dom.list.reduce((s, x) => s + x.share, 0);
    expect(sum).toBeCloseTo(1, 5);
    expect(dom.top.share).toBeGreaterThanOrEqual(dom.bottom.share);
    for (const x of dom.list) {
      expect(x.share).toBeGreaterThan(0.15);
      expect(x.share).toBeLessThan(0.6);
    }
  });

  it("失衡时自动制衡只给落后势力递巧合讯息，不偏袒强国、不动用直接干预", () => {
    const engine = new GameEngine();
    const st = engine.state;
    st.factions.guild.metrics = { food: 92, treasury: 96, materials: 95, infrastructure: 92, morale: 90, military: 96, diplomacy: 90 };
    st.factions.guild.dominanceStreak = 3;
    st.factions.league.metrics = { food: 55, treasury: 45, materials: 40, infrastructure: 50, morale: 55, military: 42, diplomacy: 48 };
    st.factions.watch.metrics = { food: 38, treasury: 40, materials: 60, infrastructure: 46, morale: 56, military: 50, diplomacy: 42 };
    const dom = computeDominance(st);
    expect(dom.top.id).toBe("guild");
    expect(dom.topRatio).toBeGreaterThan(0.45);
    const action = pickAutoBalanceAction(st, engine.world);
    expect(action).not.toBeNull();
    expect(action!.type).toBe("coincidence_message");
    expect(action!.targetFactionId).toBe(dom.bottom.id);
    expect(action!.targetFactionId).not.toBe("guild");
    // 自动制衡默认对每个目标一暗日一次，不会直接改资源数值
    const before = JSON.stringify(st.factions.watch.metrics);
    const check = validateProvidence(st, engine.world, action!, { forAutoBalance: true });
    expect(check.ok).toBe(true);
    const res = engine.applyProvidence(action!, { auto: true });
    expect(res.ok).toBe(true);
    expect(JSON.stringify(st.factions.watch.metrics)).toBe(before);
  });

  it("describeAction 输出可读的行动描述", () => {
    const engine = new GameEngine();
    const npc = Object.values(engine.state.npcs)[0];
    expect(describeAction({ type: "weather_nudge", targetSettlementId: "hebancun" })).toMatch(/河畔村/);
    expect(describeAction({ type: "inspiration", targetNpcId: npc.id })).toMatch(/灵感/);
    expect(describeAction({ type: "coincidence_message", targetFactionId: "league" })).toMatch(/河畔联盟/);
    expect(describeAction({ type: "none" })).toMatch(/仅回话/);
  });
});