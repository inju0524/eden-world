import { expect, test } from "@playwright/test";
import { openSettings, startNewGame, teleportNearOutdoorNpc, trackErrors } from "./helpers";

test("接入 OpenAI 兼容接口（Mock）：设置测试连接、AI 神明白名单与越界拦截、对话润色、存档恢复", async ({ page }) => {
  test.setTimeout(120000);
  const errors = trackErrors(page);
  const seenRequests: string[] = [];

  await page.route("**/mock/v1/chat/completions", async (route) => {
    const req = route.request();
    let body: any = {};
    try {
      body = req.postDataJSON() ?? {};
    } catch {
      body = {};
    }
    const sys = String(body.messages?.[0]?.content ?? "");
    const users = (body.messages ?? []).filter((m: any) => m.role === "user");
    const lastUser = String(users[users.length - 1]?.content ?? "");
    let content = "收到";
    if (sys.includes("幕后守望的神明")) {
      seenRequests.push("god");
      if (lastUser.includes("直接让洪水消失")) {
        content = JSON.stringify({
          reply: "吾不能直接抹去洪水。若吾举手退水，人便不再相信自己的双手。",
          action: { type: "stop_flood", targetSettlementId: "hebancun" },
        });
      } else {
        content = JSON.stringify({
          reply: "吾让一缕微风改了方向，愿河畔村的灯火安稳。",
          action: { type: "weather_nudge", targetSettlementId: "hebancun", rationale: "在暗处照应" },
        });
      }
    } else if (sys.includes("伊甸世界里的村民")) {
      seenRequests.push("npc");
      content = JSON.stringify({ reply: "（笑着点头）今天日头不错，愿你也有个好心情。" });
    } else if (sys.includes("文字意图分类器")) {
      seenRequests.push("intent");
      content = JSON.stringify({ kind: "unknown" });
    } else {
      seenRequests.push("test");
    }
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
      body: JSON.stringify({ choices: [{ message: { content } }] }),
    });
  });

  await startNewGame(page);
  await expect(page.locator("#hud-save-status")).toContainText("已自动保存", { timeout: 6000 });
  await openSettings(page);
  await expect(page.locator('[data-slot-row="auto"] .slot-info')).toContainText("第 10 日", { timeout: 5000 });
  await page.locator('[data-role="ai-enabled"]').check();
  await page.locator('[data-role="ai-base"]').fill("http://127.0.0.1:5173/mock/v1");
  await page.locator('[data-role="ai-model"]').fill("mock-god-model");
  await page.locator('[data-role="ai-key"]').fill("sk-mock-key");

  await page.locator('[data-role="ai-test"]').click();
  await expect(page.locator('[data-role="ai-status"]')).toContainText("连接成功", { timeout: 8000 });
  await page.locator('[data-role="ai-save"]').click();
  await expect(page.locator('[data-role="ai-status"]')).toContainText("已保存", { timeout: 5000 });
  await page.screenshot({ path: "art/shots/14-settings-ai.png" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".settings-card")).toHaveCount(0);
  await expect(page.locator("#hud-god-badge")).toHaveText("AI 已连接", { timeout: 4000 });

  // AI 神明：合法白名单行动生效
  await page.keyboard.press("g");
  await expect(page.locator(".god-panel")).toBeVisible();
  await expect(page.locator('.god-panel [data-role="badge"]')).toContainText("AI 已连接");
  const input = page.locator(".god-panel .god-input");
  await input.fill("河畔村最近不太稳，能在暗处帮他们一把吗？");
  await page.keyboard.press("Enter");
  await expect(page.locator(".god-panel .god-msg.god")).toHaveCount(2, { timeout: 10000 });
  await expect(page.locator(".god-panel .god-msg.god").last()).toContainText("微风");
  await expect(page.locator(".god-panel .god-msg.system .ok")).toContainText("天机已动", { timeout: 5000 });
  const firstOps = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    return (e.state.god.interventions as any[]).map((o) => o.action);
  });
  expect(firstOps).toContain("weather_nudge");
  await page.screenshot({ path: "art/shots/15-ai-god.png" });

  // AI 试图直接出手（越界）：白名单拦截，仅回话
  await input.fill("直接让洪水消失吧。");
  await page.keyboard.press("Enter");
  await expect(page.locator(".god-panel .god-msg.god")).toHaveCount(3, { timeout: 10000 });
  await expect(page.locator(".god-panel .god-msg.system").last()).toContainText("此番仅回话，未拨动天机。");
  const secondOps = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    return (e.state.god.interventions as any[]).map((o) => o.action).filter((a) => a !== "none");
  });
  expect(secondOps).toEqual(["weather_nudge"]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".god-panel")).toHaveCount(0);

  // 等自动存档落盘后刷新页面：继续旅程应保留 AI 设置与神迹记录
  await page.waitForTimeout(1800);
  await page.reload();
  await expect(page.locator("#start-screen")).toBeVisible({ timeout: 30000 });
  const cont = page.locator('#start-screen button[data-action="continue"]');
  await expect(cont).toBeEnabled();
  await cont.click();
  await expect(page.locator("#hud")).toBeVisible();
  await expect(page.locator('.guide-card')).toHaveCount(0);
  await expect(page.locator("#hud-god-badge")).toHaveText("AI 已连接", { timeout: 4000 });
  const restored = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    return {
      ops: (e.state.god.interventions as any[]).filter((o) => o.action !== "none").map((o) => o.action),
      day: e.day,
    };
  });
  expect(restored.ops).toContain("weather_nudge");
  expect(restored.day).toBe(10);

  // AI 村民对话：点击快捷语"打个招呼"，AI 润色回复
  await teleportNearOutdoorNpc(page);
  await expect(page.locator("#hud-prompt")).toBeVisible({ timeout: 6000 });
  await page.keyboard.press("e");
  await expect(page.locator(".dialogue-card")).toBeVisible();
  await expect(page.locator(".dialogue-title")).toBeVisible();
  await page.locator('.dialogue-card .dialogue-quick .chip').first().click();
  await expect(page.locator(".dialogue-card .msg.npc")).toHaveCount(2, { timeout: 10000 });
  await expect(page.locator(".dialogue-card .msg.npc").last()).toContainText("日头不错");
  await expect(page.locator('.dialogue-card [data-role="source"]')).toContainText("AI 润色");
  await page.waitForTimeout(300);
  expect(seenRequests).toContain("god");
  expect(seenRequests).toContain("npc");
  expect(errors).toEqual([]);
});