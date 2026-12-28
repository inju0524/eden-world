import { FACTIONS, FACTION_ORDER, POWER_WEIGHTS, PROVIDENCE_DEFS, type ProvidenceType } from "../data/content";
import type { FactionId, FactionState, GameState, SettlementId } from "./types";
import type { StaticWorld } from "./worldgen";

export interface ProvidenceAction {
  type: ProvidenceType;
  targetSettlementId?: SettlementId;
  targetNpcId?: string;
  targetFactionId?: FactionId;
  rationale?: string;
}

export interface ActionCheck {
  ok: boolean;
  reason?: string;
  cost: number;
  targetKey: string;
  targetFactionId?: FactionId;
  def: (typeof PROVIDENCE_DEFS)[ProvidenceType];
}

export interface PowerShare {
  id: FactionId;
  power: number;
  share: number;
}

export function computePower(m: FactionState["metrics"]): number {
  return (
    m.food * POWER_WEIGHTS.food +
    m.treasury * POWER_WEIGHTS.treasury +
    m.materials * POWER_WEIGHTS.materials +
    m.infrastructure * POWER_WEIGHTS.infrastructure +
    m.morale * POWER_WEIGHTS.morale +
    m.military * POWER_WEIGHTS.military +
    m.diplomacy * POWER_WEIGHTS.diplomacy
  );
}

export function computeDominance(state: GameState): { list: PowerShare[]; top: PowerShare; bottom: PowerShare; topRatio: number; bottomRatio: number } {
  const list = FACTION_ORDER.map((id) => {
    const power = computePower(state.factions[id].metrics);
    return { id, power, share: 0 };
  });
  const total = list.reduce((s, x) => s + x.power, 0) || 1;
  for (const x of list) x.share = x.power / total;
  const sorted = [...list].sort((a, b) => b.power - a.power);
  return { list, top: sorted[0], bottom: sorted[sorted.length - 1], topRatio: sorted[0].share, bottomRatio: sorted[sorted.length - 1].share };
}

/** 警觉度对外只展示低/中/高，不把“天机显露”做成失败条。 */
export function alertnessLabel(a: number): { label: string; tone: "low" | "mid" | "high" } {
  if (a < 35) return { label: "低", tone: "low" };
  if (a < 70) return { label: "中", tone: "mid" };
  return { label: "高", tone: "high" };
}

export function targetKeyOf(action: ProvidenceAction): string {
  const def = PROVIDENCE_DEFS[action.type];
  if (!def || def.type === "none") return "";
  if (def.targetType === "settlement") return `settlement:${action.targetSettlementId ?? ""}`;
  if (def.targetType === "npc") return `npc:${action.targetNpcId ?? ""}`;
  if (def.targetType === "faction") return `faction:${action.targetFactionId ?? ""}`;
  return "";
}

export function costOf(state: GameState, action: ProvidenceAction): number {
  const def = PROVIDENCE_DEFS[action.type];
  if (!def || def.type === "none") return 0;
  let cost = def.cost;
  if (state.god.alertness >= 70) cost = Math.ceil(cost * 1.5);
  else if (state.god.alertness >= 45) cost = Math.ceil(cost * 1.25);
  const tf = targetFactionIdOf(state, action);
  const faction = tf ? state.factions[tf] : undefined;
  if (faction && state.god.factionAlertness[faction.id] >= 55) cost = Math.ceil(cost * 1.2);
  return cost;
}

function factionOfSettlement(id: SettlementId): FactionId {
  const map: Record<SettlementId, FactionId> = {
    hebancun: "league",
    suiqiao: "league",
    shuangshi: "guild",
    tiezhen: "guild",
    wanglin: "watch",
    luming: "watch",
  };
  return map[id];
}

export function validateProvidence(
  state: GameState,
  world: StaticWorld,
  action: ProvidenceAction,
  opts: { ignoreCooldown?: boolean; forAutoBalance?: boolean } = {},
): ActionCheck {
  const def = PROVIDENCE_DEFS[action.type];
  if (!def) {
    return {
      ok: false,
      reason: "这超出了神明可以间接施加影响的范围；神明不能凭空造物、直接出手或控制任何人。",
      cost: 0,
      targetKey: "",
      def: PROVIDENCE_DEFS.none,
    };
  }
  const cost = costOf(state, action);
  const targetKey = targetKeyOf(action);
  if (def.type === "none") {
    return { ok: true, cost: 0, targetKey: "", def };
  }
  // 目标校验
  if (def.targetType === "settlement") {
    if (!action.targetSettlementId || !state.settlements[action.targetSettlementId]) {
      return { ok: false, reason: "风候、群鸟、旧物与沃土都需要指向一个明确的聚落。", cost, targetKey, def };
    }
  } else if (def.targetType === "npc") {
    const npc = action.targetNpcId ? state.npcs[action.targetNpcId] : undefined;
    if (!npc) return { ok: false, reason: "托梦或灵感需要指向一位具体的居民。", cost, targetKey, def };
    if (action.type === "dream") {
      const asleep = npc.insideBuildingId && (Math.floor(state.totalMinutes) % 1440 >= 21 * 60 || Math.floor(state.totalMinutes) % 1440 < 6 * 60 || npc.activity.includes("睡"));
      if (!asleep) return { ok: false, reason: "托梦只能趁对方夜里安睡时进行，现在对方醒着。", cost, targetKey, def };
    }
    if (action.type === "inspiration" && (npc.role === "child" || npc.role === "elder" || npc.role === "merchant")) {
      return { ok: false, reason: "灵感只适合正在动手劳作的人，孩子、长老和商人眼下用不上。", cost, targetKey, def };
    }
  } else if (def.targetType === "faction") {
    if (!action.targetFactionId || !state.factions[action.targetFactionId]) {
      return { ok: false, reason: "巧合讯息需要指向一个明确的势力。", cost, targetKey, def };
    }
  }
  const now = state.totalMinutes;
  const god = state.god;
  if (god.authority < cost) {
    return { ok: false, reason: `权柄不足：这次需要 ${cost}，当前只剩 ${Math.floor(god.authority)}。`, cost, targetKey, def };
  }
  if (!opts.ignoreCooldown) {
    const cd = god.actionCooldowns[def.type] ?? 0;
    if (now < cd) {
      const hours = Math.ceil((cd - now) / 60);
      return { ok: false, reason: `「${def.name}」尚在冷却，还要等约 ${hours} 个游戏小时。`, cost, targetKey, def };
    }
    if (targetKey && (god.targetCooldowns[targetKey] ?? 0) > now) {
      return { ok: false, reason: "同一目标短时间内不宜再次触动，否则容易引人起疑。", cost, targetKey, def };
    }
  }
  const today = Math.floor(now / 1440) + 1;
  if (god.todayInterventions.day !== today) {
    // 跨日后的计数在应用时重置；校验阶段只按 0 计算
  } else {
    if (!opts.forAutoBalance && god.todayInterventions.count >= 3) {
      return { ok: false, reason: "今日的间接干预已经够多了（每日上限 3 次），再做只会留下一连串过于明显的巧合。", cost, targetKey, def };
    }
    const tf = targetFactionIdOf(state, action);
    if (tf && god.todayInterventions.targetFactionIds.filter((x) => x === tf).length >= 2) {
      return { ok: false, reason: "今日对同一势力的干预已达上限，免得天意显得太偏心。", cost, targetKey, def };
    }
  }
  return { ok: true, cost, targetKey, targetFactionId: targetFactionIdOf(state, action), def };
}

export function targetFactionIdOf(state: GameState, action: ProvidenceAction): FactionId | undefined {
  const def = PROVIDENCE_DEFS[action.type];
  if (!def) return undefined;
  if (def.targetType === "faction") return action.targetFactionId;
  if (def.targetType === "settlement" && action.targetSettlementId) return factionOfSettlement(action.targetSettlementId);
  if (def.targetType === "npc" && action.targetNpcId) return state.npcs[action.targetNpcId]?.factionId;
  return undefined;
}

export function alertnessAdjustedEffect(god: { alertness: number }, base: number): number {
  // 警觉越高，间接干预的效果越弱（但不为零）
  const factor = god.alertness >= 70 ? 0.7 : god.alertness >= 45 ? 0.85 : 1;
  return base * factor;
}

/** 每日自动制衡：只在失衡持续或差距明显时，朝最弱势力递一条“巧合讯息”。 */
export function pickAutoBalanceAction(state: GameState, world: StaticWorld): ProvidenceAction | null {
  const dom = computeDominance(state);
  const top = dom.top;
  const bottom = dom.bottom;
  const topFaction = state.factions[top.id];
  const over = dom.topRatio > 0.348 && topFaction.dominanceStreak >= 2;
  const under = dom.bottomRatio < 0.318 && dom.topRatio - dom.bottomRatio > 0.018;
  if (!over && !under) return null;
  const action: ProvidenceAction = {
    type: "coincidence_message",
    targetFactionId: bottom.id,
    rationale: over
      ? `${topFaction.name}已连续 ${topFaction.dominanceStreak} 日强势（占比 ${(dom.topRatio * 100).toFixed(0)}%），给相对落后的${state.factions[bottom.id].name}一条商机，让局势回到相互制衡。`
      : `${state.factions[bottom.id].name}明显落后（占比 ${(dom.bottomRatio * 100).toFixed(1)}%），借一条恰逢其时的消息帮它稳住脚跟，而不是直接赐予资源。`,
  };
  const check = validateProvidence(state, world, action, { forAutoBalance: true });
  if (!check.ok) return null;
  return action;
}

export function describeAction(action: ProvidenceAction): string {
  const def = PROVIDENCE_DEFS[action.type];
  if (def.type === "none") return "仅回话，不干预";
  if (action.targetSettlementId) return `${def.name} → ${settlementNameOf(action.targetSettlementId)}`;
  if (action.targetNpcId) return `${def.name} → 某人`;
  if (action.targetFactionId) return `${def.name} → ${FACTIONS[action.targetFactionId].name}`;
  return def.name;
}

function settlementNameOf(id: SettlementId): string {
  const names: Record<SettlementId, string> = {
    hebancun: "河畔村",
    suiqiao: "穗桥镇",
    shuangshi: "霜市",
    tiezhen: "铁砧哨",
    wanglin: "望林寨",
    luming: "鹿鸣驿",
  };
  return names[id];
}