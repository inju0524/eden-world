import {
  DISASTER_DEFS,
  FACTIONS,
  FACTION_ORDER,
  ROLE_LABELS,
  SETTLEMENT_MAP,
  SETTLEMENTS,
  type DisasterDef,
} from "../data/content";
import type { DisasterPhase, DisasterType, FactionId, Role, SeasonId, SettlementId, WeatherKind } from "../sim/types";

export const SEASON_LABELS: Record<SeasonId, string> = {
  spring: "春",
  summer: "夏",
  autumn: "秋",
  winter: "冬",
};

export const WEATHER_LABELS: Record<WeatherKind, string> = {
  clear: "晴",
  cloudy: "多云",
  rain: "细雨",
  storm: "暴风雨",
  fog: "薄雾",
  drought: "干旱闷热",
  beasts: "兽群躁动",
};

export const WEATHER_GLYPHS: Record<WeatherKind, string> = {
  clear: "☀",
  cloudy: "☁",
  rain: "🌧",
  storm: "⛈",
  fog: "🌫",
  drought: "🔥",
  beasts: "🐾",
};

export const PHASE_LABELS: Record<DisasterPhase, string> = {
  precursor: "前兆",
  warning: "预警",
  impact: "冲击",
  recede: "退去",
  recovery: "恢复",
  done: "结束",
};

export const ALERT_LABELS = [
  { max: 25, label: "隐于风声", cls: "low" },
  { max: 50, label: "偶有涟漪", cls: "low" },
  { max: 72, label: "渐起疑心", cls: "mid" },
  { max: 101, label: "天机将显", cls: "high" },
];

export function alertInfo(alertness: number): { label: string; cls: "low" | "mid" | "high" } {
  for (const a of ALERT_LABELS) {
    if (alertness < a.max) return { label: a.label, cls: a.cls as "low" | "mid" | "high" };
  }
  return { label: "天机将显", cls: "high" };
}

export function settlementName(id: SettlementId | string | undefined): string {
  if (!id) return "荒野";
  return SETTLEMENT_MAP[id as SettlementId]?.name ?? id;
}

export function factionName(id: FactionId | string | undefined): string {
  if (!id) return "";
  return FACTIONS[id as FactionId]?.name ?? id;
}

export function factionShort(id: FactionId | string | undefined): string {
  if (!id) return "";
  return FACTIONS[id as FactionId]?.shortName ?? id;
}

export function roleLabel(role: Role | string): string {
  return (ROLE_LABELS as Record<string, string>)[role] ?? role;
}

export function disasterDef(type: DisasterType): (typeof DISASTER_DEFS)[DisasterType] {
  return DISASTER_DEFS[type];
}

export function disasterPhaseTitle(type: DisasterType, phase: DisasterPhase): string {
  const def = DISASTER_DEFS[type];
  if (phase === "warning") return `${def.name}预警`;
  if (phase === "impact") return `${def.name}来袭`;
  if (phase === "recede") return `${def.name}渐退`;
  if (phase === "recovery") return `${def.name}灾后`;
  if (phase === "precursor") return `${def.name}前兆`;
  return def.name;
}

export function disasterPhaseDesc(type: DisasterType, phase: DisasterPhase): string {
  const def: DisasterDef = DISASTER_DEFS[type];
  switch (phase) {
    case "warning":
      return `${def.prepText} 防备做得越足，损失越小。`;
    case "impact":
      return def.peakText;
    case "recede":
      return def.recoverText;
    case "recovery":
      return "清淤、修桥、补种、修屋——让大家一起把日子过回来。";
    case "precursor":
      return "风物、鸟兽与水色有些反常，老一辈的说法值得留心。";
    default:
      return def.blurb;
  }
}

export interface ItemMeta {
  key: keyof import("../sim/types").Inventory;
  name: string;
  icon: string;
  desc: string;
  quick: boolean;
}

export const ITEM_METAS: ItemMeta[] = [
  { key: "carrot", name: "胡萝卜", icon: "🥕", desc: "自家小田里能种；也能和面包一起熬汤、送人。", quick: true },
  { key: "bread", name: "面包", icon: "🍞", desc: "麦香面包房的手艺，送邻居很体面。", quick: true },
  { key: "soup", name: "蔬菜汤", icon: "🍲", desc: "家里炉灶用 2 胡萝卜熬成，喝下恢复体力与饱食。", quick: true },
  { key: "herb", name: "草药", icon: "🌿", desc: "河畔村奥莉与山林药屋常备，灾后很抢手。", quick: true },
  { key: "fish", name: "河鱼", icon: "🐟", desc: "河边池塘里摸到的鲜鱼。", quick: false },
  { key: "wood", name: "木材", icon: "🪵", desc: "修缮与盖房的材料，交给工地或送木匠都实在。", quick: false },
  { key: "stone", name: "石料", icon: "🪨", desc: "沉甸甸的石料，建筑与加固都用得上。", quick: false },
  { key: "iron", name: "铁器", icon: "🔩", desc: "北境商会的硬通货，短缺时最值钱。", quick: false },
  { key: "medicine", name: "药汤", icon: "💊", desc: "草药熬成的应急药，灾后照顾伤员用。", quick: false },
];

export function hourLabel(minuteOfDay: number): string {
  const h = Math.floor(minuteOfDay / 60);
  const m = Math.floor(minuteOfDay % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatSavedAt(ts: number): string {
  if (!ts) return "—";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function factionColor(id: FactionId): string {
  return FACTIONS[id]?.color ?? "#8a6238";
}

export const FACTION_IDS = [...FACTION_ORDER] as FactionId[];
export const ALL_SETTLEMENTS = SETTLEMENTS;