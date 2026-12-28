import { describe, expect, it } from "vitest";
import { GameEngine } from "../sim/engine";
import { validateSaveState } from "../save/db";

describe("存档校验", () => {
  it("新游戏导出的状态能通过 validateSaveState", () => {
    const engine = new GameEngine();
    const state = engine.exportState();
    const res = validateSaveState({ slot: "auto", state, savedAt: Date.now(), label: "第 10 日", version: state.version });
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
  });

  it("经过 JSON 往返后仍能通过校验（导出/导入场景）", () => {
    const engine = new GameEngine();
    const text = JSON.stringify({ state: engine.exportState(), savedAt: Date.now(), version: 2 });
    const res = validateSaveState(text);
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
  });

  it("推进游戏与触发一次事件后的状态也能通过校验", () => {
    const engine = new GameEngine();
    engine.update(1 / 30, 1, false);
    engine.update(1 / 30, 1, false);
    engine.sayToNpc(Object.values(engine.state.npcs)[0].id, "你好呀。");
    engine.respondAsGodOffline("给河畔村一个征兆吧，借一阵风。");
    const state = engine.exportState();
    const res = validateSaveState({ state, savedAt: Date.now(), version: state.version });
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
  });

  it("缺失关键字段的存档会被拒绝并给出中文原因", () => {
    const engine = new GameEngine();
    const state = engine.exportState() as unknown as Record<string, unknown>;
    delete state.settlements;
    const res = validateSaveState({ state });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/存档结构不合法|存档缺少聚落/);
  });
});