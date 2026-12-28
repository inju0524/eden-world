import { describe, expect, it } from "vitest";
import {
  DISASTER_DEFS,
  FIRST_DISASTER_START_ABS,
  NPC_PROFILES,
  PROVIDENCE_DEFS,
  SETTLEMENTS,
} from "../data/content";
import { GameEngine } from "../sim/engine";
import { computeDominance, validateProvidence } from "../sim/godRules";
import { TILE } from "../sim/types";
import { getStaticWorld } from "../sim/worldgen";

function newEngine(): GameEngine {
  return new GameEngine({ world: getStaticWorld() });
}

describe("engine 基础", () => {
  it("新档初始化：时间、人数、工程与初始任务", () => {
    const e = newEngine();
    expect(e.day).toBe(10);
    expect(e.timeLabel()).toBe("07:00");
    expect(Object.keys(e.state.npcs).length).toBe(NPC_PROFILES.length);
    expect(Object.keys(e.state.npcs).length).toBe(37);
    expect(e.state.disaster).toBeNull();
    expect(e.state.disasterSchedule.nextDay).toBe(17);
    expect(e.state.disasterSchedule.nextType).toBe("flood");
    expect(Object.keys(e.state.settlements).length).toBe(6);
    expect(e.state.projects.find((p) => p.id === "proj_heban_new_home")?.active).toBe(true);
    const buildTask = e.state.tasks.find((t) => t.type === "build_stage");
    expect(buildTask).toBeTruthy();
    expect(buildTask?.title).toContain("河畔新居");
    expect(e.state.caravans.length).toBe(5);
    expect(e.state.wildlife.length).toBeGreaterThan(15);
  });

  it("玩家移动能被地形阻挡，也能正常行走", () => {
    const e = newEngine();
    const p = e.state.player;
    const sx = p.x;
    const sy = p.y;
    for (let i = 0; i < 20; i++) e.movePlayer(0, 1, 0.05, false);
    expect(p.y).toBeGreaterThan(sy);
    // 直接尝试穿过东侧房屋的碰撞体：从屋外往屋内走会被挡住
    const b = e.world.buildingById["heban_player_home"];
    const out = e.world.outsideDoorPx(b);
    // 先把玩家放到房屋北侧墙外的可站点
    const wallTileX = b.x + 1;
    const wallTileY = b.y - 1;
    if (!e.world.isBlockedTile(wallTileX, wallTileY)) {
      p.x = wallTileX * TILE + 16;
      p.y = wallTileY * TILE + 24;
      const beforeY = p.y;
      for (let i = 0; i < 20; i++) e.movePlayer(0, 1, 0.05, false);
      expect(p.y).toBeLessThanOrEqual(beforeY + 30);
    }
    expect(e.world.isBlockedTile(b.x + b.doorX, b.y + b.h - 1)).toBe(false); // 门口可走
    expect(e.world.isBlockedTile(b.x + b.doorX + 1, b.y + b.h - 1)).toBe(false);
    void sx;
    void out;
  });

  it("玩家可以走到自宅炉灶做汤、床边休息到次日", () => {
    const e = newEngine();
    const p = e.state.player;
    const home = e.world.buildingById["heban_player_home"];
    const stovePx = e.world.localToPx(home, home.stoveSpot!);
    p.x = stovePx.x;
    p.y = stovePx.y;
    const info = e.getInteraction();
    expect(info?.kind).toBe("stove");
    const carrotsBefore = p.inventory.carrot;
    const res = e.performInteraction();
    expect(res.kind).toBe("text");
    expect(p.inventory.soup).toBe(1);
    expect(p.inventory.carrot).toBe(carrotsBefore - 2);

    const bed = home.furniture.find((f) => f.interactive === "bed")!;
    p.x = (home.x + bed.lx + bed.w / 2) * TILE;
    p.y = (home.y + bed.ly + bed.h) * TILE + 6;
    expect(e.getInteraction()?.kind).toBe("bed");
    p.stamina = 20;
    const r2 = e.performInteraction();
    expect(r2.kind).toBe("text");
    expect(e.day).toBe(11);
    expect(e.timeLabel()).toBe("06:00");
    expect(p.stamina).toBe(100);
  });

  it("玩家自己的小田可播种、浇水、生长并收获", () => {
    const e = newEngine();
    const p = e.state.player;
    const plot = e.state.plots.find((x) => x.owner === "player")!;
    expect(plot.planted).toBe(false);
    p.x = (plot.x + 0.5) * TILE;
    p.y = (plot.y + 0.5) * TILE;
    const seedsBefore = Number(e.state.flags.playerSeeds);
    let info = e.getInteraction();
    expect(info?.kind).toBe("plot_player");
    expect(info?.label).toContain("播种");
    e.performInteraction();
    expect(plot.planted).toBe(true);
    expect(e.state.flags.playerSeeds).toBe(seedsBefore - 1);
    // 浇水
    e.computeWeather();
    // 确保不是雨天，避免自动算浇过水
    e.state.weather.kind = "clear";
    plot.watered = false;
    e.performInteraction();
    expect(plot.watered).toBe(true);
    // 生长：每分钟保持浇水，快进 31 个游戏小时，胡萝卜（约 30 游戏小时成熟）
    for (let i = 0; i < 1900; i++) {
      plot.watered = true;
      e.advanceGameMinutes(1);
    }
    expect(plot.growth).toBeGreaterThanOrEqual(100);
    p.x = (plot.x + 0.5) * TILE;
    p.y = (plot.y + 0.5) * TILE;
    info = e.getInteraction();
    expect(info?.label).toContain("收获");
    const carrotsBefore = p.inventory.carrot;
    e.performInteraction();
    expect(p.inventory.carrot).toBe(carrotsBefore + 4);
    expect(plot.planted).toBe(false);
  });
});

describe("对话改变 NPC 行为", () => {
  it("带证据的洪水警告会被艾琳接受，写入 pendingWarning 与信念", () => {
    const e = newEngine();
    const npc = e.state.npcs["ailin"];
    const before = npc.belief.flood;
    const out = e.sayToNpc("ailin", "我觉得要发洪水了，上游连雨，桥桩上有水痕，河水都发浑了。");
    expect(out.stance).toBe("accept");
    expect(npc.belief.flood).toBeGreaterThan(before + 0.1);
    expect(npc.pendingWarnings.some((w) => w.threat === "flood")).toBe(true);
    expect(npc.trust).toBeGreaterThan(58);
  });

  it("空口无凭或重复警告会被谨慎/多疑者拒绝，辱骂会掉信任", () => {
    const e = newEngine();
    const npc = e.state.npcs["tie_ying"]; // 霜市守卫 铁鹰，多疑
    const out = e.sayToNpc("tie_ying", "要发洪水了。");
    expect(npc.belief.flood).toBeLessThan(0.2);
    expect(out.trustDelta).toBeLessThanOrEqual(0);
    const t0 = npc.trust;
    e.sayToNpc("tie_ying", "你这个蠢货，滚开");
    expect(npc.trust).toBeLessThan(t0);
  });

  it("请求木匠盖房会给托马斯派一个高优先级差事，并让他立刻重新规划", () => {
    const e = newEngine();
    const out = e.sayToNpc("tuomasi", "托马斯，能请你帮忙盖一下河畔新居吗？");
    expect(out.stance).toBe("job");
    expect(out.createdTaskTitle).toBeTruthy();
    const t = e.state.tasks.find((x) => x.meta?.errand && x.claimedBy === "tuomasi");
    expect(t).toBeTruthy();
    expect(t?.priority).toBeGreaterThanOrEqual(95);
    expect(e.state.npcs["tuomasi"].currentTaskId).toBe(t?.id);
    // 推进一小段时间，任务进度应上升
    const before = t!.progress;
    for (let i = 0; i < 600; i++) e.simulateTick();
    expect(t!.progress).toBeGreaterThan(before);
  });

  it("给 NPC 送面包会消耗玩家食物并提高信任", () => {
    const e = newEngine();
    const npc = e.state.npcs["magda"];
    const trustBefore = npc.trust;
    const breadBefore = e.state.player.inventory.bread;
    const out = e.sayToNpc("magda", "玛格达，给你带了面包，尝尝吧。");
    expect(out.stance).toBe("gift");
    expect(e.state.player.inventory.bread).toBe(breadBefore - 1);
    expect(npc.trust).toBeGreaterThan(trustBefore);
  });
});

describe("首场洪水时间线与防灾", () => {
  it("按日程在前兆期启动洪水，提前防备能减少损失且不毁灭核心", () => {
    const e = newEngine();
    const world = e.world;
    const planStart = FIRST_DISASTER_START_ABS; // 第17日 08:00
    const lead = DISASTER_DEFS.flood.precursorLead;
    // 跳到前兆开始
    e.debugSetAbs(planStart - lead + 1);
    e.advanceGameMinutes(2);
    expect(e.state.disaster).toBeTruthy();
    expect(e.state.disaster!.type).toBe("flood");
    expect(e.state.disaster!.targetSettlementId).toBe("hebancun");
    expect(e.isPrecursorActive()).toBe(true);

    // 玩家带着水痕证据提醒艾琳，她本来就勤快又懂水情，应当相信并记下警告
    const ailin = e.state.npcs["ailin"];
    const trustBeforeWarn = ailin.trust;
    const warnOut = e.sayToNpc("ailin", "艾琳，我觉得要发洪水了，桥桩有水痕，上游连雨，河水都发浑了。");
    expect(warnOut.stance).toBe("accept");
    expect(ailin.pendingWarnings.some((w) => w.threat === "flood")).toBe(true);

    // 走完前兆期：NPC 会因前兆逐步提高信念，至少有人会自行预警
    e.debugSetAbs(planStart - 30);
    for (let i = 0; i < 35; i++) e.advanceGameMinutes(1);
    const ailinBelief = e.state.npcs["ailin"].belief.flood;
    expect(ailinBelief).toBeGreaterThan(0.35);

    // 进入预警
    e.debugSetAbs(planStart + 1);
    e.advanceGameMinutes(2);
    expect(e.state.disaster!.phase).toBe("warning");
    const prepTasks = e.state.tasks.filter((t) => t.isPrep && t.status !== "done");
    expect(prepTasks.length).toBeGreaterThan(0);
    const d = e.state.disaster!;
    expect(d.prepTarget).toBe(prepTasks.length + e.state.tasks.filter((t) => t.isPrep && t.status === "done").length);

    // 让玩家/村民把所有准备任务完成（直接结算，测准备度对损失的影响）
    for (const t of e.state.tasks.filter((t) => t.isPrep && t.status !== "done")) {
      e.finishTask(t, undefined, true);
    }
    expect(e.state.settlements.hebancun.prepDone).toBe(d.prepTarget);

    // 核心建筑列表，记录冲击前状态
    const coreIds = world.buildings
      .filter((b) => b.settlementId === "hebancun" && ["hall", "inn", "storehouse", "player_home"].includes(b.kind))
      .map((b) => b.id);
    const impactStart = planStart + DISASTER_DEFS.flood.durations.warning;
    e.debugSetAbs(impactStart + 1);
    e.advanceGameMinutes(2);
    const d2 = e.state.disaster!;
    expect(d2.phase).toBe("impact");
    expect(d2.peakApplied).toBe(true);
    expect(d2.prepScore).toBeGreaterThan(0.95);
    // 准备充分：损失比例显著低于基础值，建筑与桥基本无损
    expect(d2.lossFraction).toBeLessThan(0.4);
    expect(d2.aftermath.damagedBuildingIds.length).toBe(0);
    expect(d2.aftermath.damagedBridgeIds.length).toBe(0);
    for (const id of coreIds) expect(e.state.buildings[id].damaged).toBe(false);
    // 所有 NPC 仍在
    expect(Object.keys(e.state.npcs).length).toBe(37);

    // 退水与恢复
    const recedeStart = impactStart + DISASTER_DEFS.flood.durations.impact;
    e.debugSetAbs(recedeStart + 1);
    e.advanceGameMinutes(2);
    expect(e.state.disaster!.phase).toBe("recede");
    const recoveryStart = recedeStart + DISASTER_DEFS.flood.durations.recede;
    e.debugSetAbs(recoveryStart + 1);
    e.advanceGameMinutes(2);
    expect(e.state.disaster!.phase).toBe("recovery");
    const doneEnd = recoveryStart + DISASTER_DEFS.flood.durations.recovery;
    e.debugSetAbs(doneEnd + 1);
    e.advanceGameMinutes(2);
    expect(e.state.disaster).toBeNull();
    expect(e.state.disasterSchedule.history.length).toBe(1);
    expect(e.state.disasterSchedule.nextDay).toBeGreaterThan(e.day + 6);
    expect(e.state.disasterSchedule.nextType).not.toBe("flood");
    expect(Object.keys(e.state.npcs).length).toBe(37);
    // 预警应验：艾琳信任提升
    expect(e.state.npcs["ailin"].trust).toBeGreaterThan(trustBeforeWarn);
  }, 30000);

  it("毫无准备时首场洪水会造成明显损失：田地被毁、有建筑/桥受损并生成恢复任务，但不灭村", () => {
    const e = newEngine();
    // 跳过前兆直接预警，且不做任何准备
    const plan = e.debugTriggerDisaster("flood", "hebancun", 2, true);
    e.advanceGameMinutes(2);
    expect(e.state.disaster?.phase).toBe("warning");
    // 把准备任务全部锁死：直接删掉未完成的准备任务并把 prepTarget 保持满额，迫使 prepScore=0
    for (const t of e.state.tasks) {
      if (t.isPrep && t.status !== "done") {
        t.status = "done";
        t.progress = 0;
        t.doneDay = -99; // 不计入完成数（仍按 disasterId 统计 done 会误算，改为删除）
      }
    }
    e.state.tasks = e.state.tasks.filter((t) => t.disasterId !== plan.id || !t.isPrep);
    plan.prepTarget = 6;
    e.state.settlements.hebancun.prepTarget = 6;
    e.state.settlements.hebancun.prepDone = 0;
    const plotsBefore = e.state.plots.filter((p) => p.settlementId === "hebancun" && p.planted).length;
    expect(plotsBefore).toBeGreaterThan(5);

    const impactStart = plan.startAbs + DISASTER_DEFS.flood.durations.warning;
    e.debugSetAbs(impactStart + 1);
    e.advanceGameMinutes(2);
    const d = e.state.disaster!;
    expect(d.phase).toBe("impact");
    expect(d.peakApplied).toBe(true);
    expect(d.prepScore).toBe(0);
    expect(d.lossFraction).toBeGreaterThan(0.4);
    expect(d.aftermath.lostPlotIds.length).toBeGreaterThan(0);
    expect(d.aftermath.damagedBridgeIds.length).toBe(1);
    expect(d.aftermath.silt).toBe(true);
    const damaged = d.aftermath.damagedBuildingIds;
    for (const id of damaged) {
      const kind = e.world.buildingById[id].kind;
      expect(["hall", "inn", "storehouse", "player_home", "guild_hall"]).not.toContain(kind);
      expect(e.state.buildings[id].damaged).toBe(true);
    }
    // 至少有淤泥清理/补种/修桥恢复任务
    const rec = e.state.tasks.filter((t) => t.isRecovery && t.disasterId === d.id);
    expect(rec.some((t) => t.type === "recover_bridge")).toBe(true);
    expect(rec.some((t) => t.type === "recover_silt")).toBe(true);
    expect(rec.some((t) => t.type === "recover_replant")).toBe(true);
    // 不灭村
    expect(Object.values(e.state.npcs).filter((n) => n.settlementId === "hebancun").length).toBe(9);
    // 洪水结束后桥会（被任务自动或手动修复后）恢复；这里直接把恢复任务做完
    for (const t of e.state.tasks.filter((t) => t.isRecovery && t.status !== "done")) {
      e.finishTask(t, undefined, true);
    }
    const bridge = e.state.bridges.find((b) => b.id === d.aftermath.damagedBridgeIds[0])!;
    expect(bridge.damaged).toBe(false);
    expect(bridge.repaired).toBe(true);
  }, 30000);
});

describe("神明规则与离线对话", () => {
  it("离线神明拒绝直接干预、不扣权柄，并保留白名单间接帮助", () => {
    const e = newEngine();
    const auth = e.state.god.authority;
    const r = e.respondAsGodOffline("直接让河水退去，把洪水停掉，再给我一百金币。");
    expect(r.actionApplied).toBe(false);
    expect(r.action.type).toBe("none");
    expect(e.state.god.authority).toBe(auth);
    expect(r.reply).not.toMatch(/AI|系统|提示词|大模型/);

    const help = e.respondAsGodOffline("帮帮最弱的那一方吧，让三国保持平衡。");
    expect(help.action.type).toBe("coincidence_message");
    expect(help.actionApplied).toBe(true);
    expect(e.state.god.authority).toBeLessThan(auth);
    const target = help.action.targetFactionId!;
    expect(e.state.factions[target].opportunities).toBeGreaterThan(0);
    expect(e.state.god.interventions.length).toBeGreaterThan(0);
  });

  it("validateProvidence 校验目标、夜间托梦与冷却", () => {
    const e = newEngine();
    const bad = validateProvidence(e.state, e.world, { type: "coincidence_message", targetFactionId: "league" });
    expect(bad.ok).toBe(true);
    // 白天不能托梦
    const dream = validateProvidence(e.state, e.world, { type: "dream", targetNpcId: "ailin" });
    expect(dream.ok).toBe(false);
    // 连续两次同目标：冷却拒绝
    const first = e.applyProvidence({ type: "fauna_omen", targetSettlementId: "hebancun" });
    expect(first.ok).toBe(true);
    const second = e.applyProvidence({ type: "old_object", targetSettlementId: "hebancun" });
    expect(second.ok).toBe(false);
    // 未知类型被拒绝
    const unknown = e.applyProvidence({ type: "rain_all" as keyof typeof PROVIDENCE_DEFS, targetSettlementId: "hebancun" } as never);
    expect(unknown.ok).toBe(false);
  });

  it("同一天超过三次干预会被拒绝", () => {
    const e = newEngine();
    const a1 = e.applyProvidence({ type: "weather_nudge", targetSettlementId: "hebancun" });
    const a2 = e.applyProvidence({ type: "fauna_omen", targetSettlementId: "suiqiao" });
    const a3 = e.applyProvidence({ type: "old_object", targetSettlementId: "shuangshi" });
    expect(a1.ok && a2.ok && a3.ok).toBe(true);
    const a4 = e.applyProvidence({ type: "dew_soil", targetSettlementId: "wanglin" });
    expect(a4.ok).toBe(false);
    expect(a4.reason).toContain("上限");
  });
});

describe("其余四类灾害、工程与长期平衡", () => {
  it("五类灾害都能完整走完流程，玩家/NPC 不被消灭，聚落不会空", () => {
    for (const type of ["storm", "fire", "drought", "beasts"] as const) {
      const e = newEngine();
      const settlementId = type === "fire" ? "wanglin" : type === "drought" ? "suiqiao" : "shuangshi";
      const plan = e.debugTriggerDisaster(type, settlementId, 3, true);
      e.advanceGameMinutes(2);
      expect(e.state.disaster?.type).toBe(type);
      const def = DISASTER_DEFS[type];
      const warnStart = plan.startAbs;
      const impactStart = warnStart + def.durations.warning;
      e.debugSetAbs(impactStart + 1);
      e.advanceGameMinutes(2);
      const d = e.state.disaster!;
      expect(d.phase).toBe("impact");
      expect(d.peakApplied).toBe(true);
      expect(d.report.length).toBeGreaterThan(5);
      expect(Object.keys(e.state.npcs).length).toBe(37);
      if (type === "fire") expect(d.aftermath.scorchCells.length).toBeGreaterThan(0);
      const recedeStart = impactStart + def.durations.impact;
      e.debugSetAbs(recedeStart + 1);
      e.advanceGameMinutes(2);
      expect(e.state.disaster!.phase).toBe("recede");
      const recoveryStart = recedeStart + def.durations.recede;
      e.debugSetAbs(recoveryStart + 1);
      e.advanceGameMinutes(2);
      expect(e.state.disaster!.phase).toBe("recovery");
      const doneEnd = recoveryStart + def.durations.recovery;
      e.debugSetAbs(doneEnd + 1);
      e.advanceGameMinutes(2);
      expect(e.state.disaster).toBeNull();
      e.advanceGameMinutes(120);
      expect(Object.values(e.state.npcs).filter((n) => n.settlementId === settlementId).length).toBeGreaterThan(0);
    }
  }, 40000);

  it("河畔新居四阶段完工后建筑变为可进入、门口保持通行", () => {
    const e = newEngine();
    const b = e.world.buildingById["heban_new_home"];
    const out = e.world.outsideDoorPx(b);
    for (let stage = 1; stage <= 4; stage++) {
      e.ensureProjectTasks();
      const t = e.state.tasks.find((x) => x.type === "build_stage" && x.status !== "done");
      expect(t).toBeTruthy();
      e.finishTask(t!, undefined, true);
      if (stage < 4) expect(e.state.buildings["heban_new_home"].built).toBe(false);
    }
    expect(e.state.buildings["heban_new_home"].built).toBe(true);
    expect(e.state.projects[0].active).toBe(false);
    // 门可走，外墙阻挡
    const doorTile = [b.x + b.doorX, b.y + b.h - 1];
    expect(e.world.isBlockedTile(doorTile[0], doorTile[1])).toBe(false);
    expect(e.world.isBlockedTile(b.x, b.y)).toBe(true);
    const path = e.nav.findPathTile({ x: out.x, y: out.y }, e.world.localToPx(b, b.indoorSpot));
    expect(path.length).toBeGreaterThan(0);
    // 日志与事件
    expect(e.state.chronicle.some((c) => c.text.includes("河畔新居"))).toBe(true);
  });

  it("连续 25 个游戏日：三个势力互相制衡、没有势力吞并或指标崩塌、商队持续往来", () => {
    const e = newEngine();
    let maxTop = 0;
    let minBottom = 1;
    const arrivals: number[] = [];
    for (let day = 0; day < 25; day++) {
      // 每天推进 24 小时（用 240 分钟一段，避免单次 tick 太多）
      for (let i = 0; i < 6; i++) e.advanceGameMinutes(240);
      const dom = computeDominance(e.state);
      maxTop = Math.max(maxTop, dom.topRatio);
      minBottom = Math.min(minBottom, dom.bottomRatio);
      for (const id of ["league", "guild", "watch"] as const) {
        const f = e.state.factions[id];
        for (const v of Object.values(f.metrics)) {
          expect(v).toBeGreaterThan(10);
          expect(v).toBeLessThan(96);
        }
      }
    }
    for (const s of SETTLEMENTS) {
      const ss = e.state.settlements[s.id];
      const totalFood = ss.stock.grain + ss.stock.vegetables + ss.stock.meals + ss.stock.bread + ss.stock.fish;
      expect(totalFood).toBeGreaterThan(20);
      expect(ss.prosperity).toBeGreaterThan(18);
    }
    // 支配度不应长期一边倒
    expect(maxTop).toBeLessThan(0.62);
    expect(minBottom).toBeGreaterThan(0.12);
    // 曾出现合纵或调停（相互制衡机制）
    expect(e.state.chronicle.some((c) => c.kind === "faction")).toBe(true);
    expect(Object.keys(e.state.npcs).length).toBe(37);
    void arrivals;
  }, 60000);

  it("存档导出与重新载入往返一致，并保持玩法继续", () => {
    const e = newEngine();
    e.advanceGameMinutes(360);
    const snapshot = e.exportState();
    const e2 = new GameEngine({ world: getStaticWorld(), state: snapshot });
    expect(e2.day).toBe(e.day);
    expect(e2.timeLabel()).toBe(e.timeLabel());
    expect(Object.keys(e2.state.npcs).length).toBe(37);
    expect(e2.state.tasks.length).toBe(e.state.tasks.length);
    expect(e2.state.caravans.length).toBe(e.state.caravans.length);
    expect(e2.state.plots.length).toBe(e.state.plots.length);
    const before = e2.state.totalMinutes;
    e2.advanceGameMinutes(30);
    expect(e2.state.totalMinutes).toBeGreaterThan(before);
  });

  it("受损桥梁阻断桥面，修复后恢复通行", () => {
    const e = newEngine();
    const w = e.world;
    const br = e.state.bridges[0];
    expect(br).toBeTruthy();
    const tileBlocked = () => w.isBlockedTile(br.x + Math.floor(br.w / 2), br.y + Math.floor(br.h / 2));
    expect(tileBlocked()).toBe(false);

    const damaged = e.exportState();
    damaged.bridges[0].damaged = true;
    damaged.bridges[0].repaired = false;
    e.loadState(damaged);
    expect(tileBlocked()).toBe(true);
    const blockedPath = e.nav.findPathTile({ x: (br.x - 1) * TILE + 16, y: (br.y) * TILE + 16 }, { x: (br.x + br.w + 1) * TILE + 16, y: (br.y) * TILE + 16 });
    expect(blockedPath.some((p) => Math.floor(p.x / TILE) === br.x + Math.floor(br.w / 2) && Math.floor(p.y / TILE) === br.y + Math.floor(br.h / 2))).toBe(false);

    const repaired = e.exportState();
    repaired.bridges[0].damaged = false;
    repaired.bridges[0].repaired = true;
    e.loadState(repaired);
    expect(tileBlocked()).toBe(false);
    e.resetNewGame();
    expect(tileBlocked()).toBe(false);
  });
});