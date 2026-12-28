import { expect, test, type Page } from "@playwright/test";
import { startNewGame, trackErrors } from "./helpers";

async function triggerViaSettings(page: Page, opts: { type?: string; sid?: string; sev?: string } = {}): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.locator(".settings-card")).toBeVisible();
  await page.locator(".debug-details summary").click();
  if (opts.type) await page.locator('[data-role="dbg-type"]').selectOption(opts.type);
  if (opts.sid) await page.locator('[data-role="dbg-sid"]').selectOption(opts.sid);
  if (opts.sev) await page.locator('[data-role="dbg-sev"]').selectOption(opts.sev);
  await page.locator('[data-role="dbg-trigger"]').click();
  await expect(page.locator(".settings-card")).toHaveCount(0);
}

async function skipPhaseViaSettings(page: Page, phase: "impact" | "recede" | "recovery"): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.locator(".settings-card")).toBeVisible();
  await page.locator(".debug-details summary").click();
  await page.locator(`button[data-dbg-phase="${phase}"]`).click();
  await expect(page.locator(".settings-card")).toHaveCount(0);
}

test("洪水全流程：设置面板触发 → 预警横幅 → 冲击动画/居民避险 → 退去 → 恢复", async ({ page }) => {
  test.setTimeout(120000);
  const errors = trackErrors(page);
  await startNewGame(page);

  await triggerViaSettings(page, { type: "flood", sid: "hebancun", sev: "2" });
  const banner = page.locator("#hud-disaster");
  await expect(banner).toBeVisible({ timeout: 8000 });
  await expect(banner).toHaveClass(/phase-warning/);
  await expect(banner).toContainText("洪水");
  await expect(banner).toContainText("河畔村");
  await expect(page.locator("#disaster-timer")).not.toHaveText("");
  await page.waitForTimeout(600);
  await page.screenshot({ path: "art/shots/10-flood-warning.png" });

  await skipPhaseViaSettings(page, "impact");
  await expect(banner).toHaveClass(/phase-impact/, { timeout: 8000 });
  await page.waitForTimeout(2600); // 洪水水位渐涨、画面泛波、居民撤向高处

  const impact = await page.evaluate(() => {
    const scene = (window as unknown as { __eden: { getScene: () => any; engine: any } }).__eden.getScene();
    const e = scene.engine;
    const s = e.state.settlements.hebancun;
    const npcs = Object.values(e.state.npcs).filter((n: any) => n.settlementId === "hebancun") as any[];
    return {
      floodTarget: scene.floodTarget,
      floodLevel: scene.floodLevel,
      evacCount: npcs.filter((n) => /避险|洪水|高处|叮嘱|囤|加固|抢收|巡逻|转移/.test(String(n.activity ?? ""))).length,
      total: npcs.length,
      phase: e.state.disaster?.phase,
      prepDone: s.prepDone,
    };
  });
  expect(impact.phase).toBe("impact");
  expect(impact.floodTarget).toBeGreaterThan(0.05);
  expect(impact.floodLevel).toBeGreaterThan(0.02);
  expect(impact.total).toBeGreaterThan(5);
  expect(impact.evacCount).toBeGreaterThan(0);
  await page.screenshot({ path: "art/shots/11-flood-impact.png" });

  await skipPhaseViaSettings(page, "recede");
  await expect(banner).toHaveClass(/phase-recede/, { timeout: 8000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: "art/shots/12-flood-recede.png" });

  await skipPhaseViaSettings(page, "recovery");
  await expect(banner).toHaveClass(/phase-recovery/, { timeout: 8000 });
  await page.waitForTimeout(500);

  // 收尾：把时间拨到恢复阶段结束点之后，让引擎在下一 tick 自然判定灾害结束
  await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const d = e.state.disaster;
    if (d) e.debugSetAbs(e.disasterPhaseEndAbs(d) + 0.5);
  });
  await expect(banner).toBeHidden({ timeout: 6000 });
  const done = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const built = Object.values(e.state.buildings).filter((b: any) => b.built).length;
    const npcs = Object.values(e.state.npcs) as any[];
    return {
      phase: e.state.disaster?.phase ?? null,
      built,
      npcCount: npcs.length,
      hebancunBuilt: e.world.buildings.filter((b: any) => b.settlementId === "hebancun" && e.state.buildings[b.id]?.built).length,
    };
  });
  expect(done.phase === "done" || done.phase === null || done.phase === undefined).toBe(true);
  expect(done.npcCount).toBeGreaterThanOrEqual(30);
  expect(done.hebancunBuilt).toBeGreaterThan(3);
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
});

test("山火：冲击阶段有活跃火点、烟尘与受损点位", async ({ page }) => {
  test.setTimeout(90000);
  const errors = trackErrors(page);
  await startNewGame(page);
  await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    e.debugTriggerDisaster("fire", "hebancun", 2, true);
  });
  const banner = page.locator("#hud-disaster");
  await expect(banner).toHaveClass(/phase-warning/, { timeout: 8000 });
  await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    e.debugSkipDisasterPhase("impact");
  });
  await expect(banner).toHaveClass(/phase-impact/, { timeout: 8000 });
  await page.waitForTimeout(1400);
  const state = await page.evaluate(() => {
    const scene = (window as unknown as { __eden: { getScene: () => any } }).__eden.getScene();
    return {
      fireActive: scene.fireActive,
      smokeActive: scene.smokeActive,
      damageSites: (scene.damageSites as any[]).length,
      phase: scene.engine.state.disaster?.phase,
    };
  });
  expect(state.phase).toBe("impact");
  expect(state.fireActive).toBe(true);
  expect(state.smokeActive).toBe(true);
  expect(state.damageSites).toBeGreaterThan(0);
  await page.screenshot({ path: "art/shots/13-fire-impact.png" });

  await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    e.debugSkipDisasterPhase("recovery");
  });
  await expect(banner).toHaveClass(/phase-recovery/, { timeout: 8000 });
  await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const d = e.state.disaster;
    if (d) e.debugSetAbs(e.disasterPhaseEndAbs(d) + 0.5);
  });
  await expect(banner).toBeHidden({ timeout: 6000 });
  expect(errors).toEqual([]);
});