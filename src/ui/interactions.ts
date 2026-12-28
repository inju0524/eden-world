import type { GameEngine, InteractionInfo } from "../sim/engine";

/**
 * 过滤掉隔着墙壁/屋顶与屋里休息者交谈的交互：
 * 引擎的 getInteraction 只看距离，渲染层与 HUD 需要更严格的“看得见才可交互”。
 */
export function getUsableInteraction(engine: GameEngine): InteractionInfo | null {
  const info = engine.getInteraction();
  if (!info) return null;
  if (info.kind === "npc" && info.npcId) {
    const npc = engine.state.npcs[info.npcId];
    if (!npc) return null;
    if (npc.insideBuildingId && npc.insideBuildingId !== engine.currentBuildingId()) return null;
    if (npc.talkingUntilMinute && npc.talkingUntilMinute > engine.abs) {
      // 仍在交谈冷却中也可再次搭话
    }
  }
  return info;
}

/** 生成世界交互提示文案（不含按键图标）。 */
export function interactionPrompt(info: InteractionInfo): string {
  if (info.kind === "wildlife") return info.label;
  return info.label;
}