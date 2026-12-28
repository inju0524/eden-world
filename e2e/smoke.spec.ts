import { expect, test } from "@playwright/test";
import { gotoFresh, startNewGame, trackErrors } from "./helpers";

test("启动、开始界面、引导与 HUD 基础冒烟", async ({ page }) => {
  const errors = trackErrors(page);
  await gotoFresh(page);
  await page.screenshot({ path: "art/shots/01-start.png" });
  await expect(page.locator(".start-logo")).toHaveText("伊甸世界");
  await expect(page.locator('#start-screen button[data-action="new"]')).toBeVisible();
  await expect(page.locator("#boot-veil")).toHaveCount(0);

  await page.locator('#start-screen button[data-action="new"]').click();
  await expect(page.locator("#hud")).toBeVisible();
  await expect(page.locator(".guide-card")).toBeVisible();
  await page.screenshot({ path: "art/shots/02-guide.png" });
  await page.locator('#modal-layer [data-role="ok"]').click();
  await expect(page.locator(".guide-card")).toHaveCount(0);
  await expect(page.locator("#game-root canvas")).toBeVisible();
  await page.waitForTimeout(900);

  await expect(page.locator("#hud-day")).toHaveText("第 10 日");
  await expect(page.locator("#hud-settlement")).toHaveText("河畔村");
  await expect(page.locator("#hud-god-badge")).toHaveText("离线规则");

  // 右侧 HUD：小地图与按钮不能互相压住，且都在视口内
  const boxes = await page.evaluate(() => {
    const rect = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const buttons = Array.from(document.querySelectorAll("#hud-right-buttons .hud-btn")).map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    });
    return { minimap: rect("#minimap-wrap"), card: rect("#hud-top-right .resource-card"), buttons, vw: innerWidth, vh: innerHeight };
  });
  expect(boxes.minimap).not.toBeNull();
  expect(boxes.buttons.length).toBe(5);
  const mm = boxes.minimap!;
  expect(mm.width).toBeGreaterThan(120);
  expect(mm.height).toBeGreaterThan(80);
  for (const b of boxes.buttons) {
    expect(b.width).toBeGreaterThan(60);
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.right).toBeLessThanOrEqual(boxes.vw);
    expect(b.bottom).toBeLessThanOrEqual(boxes.vh);
    const overlap = !(b.right <= mm.left || b.left >= mm.right || b.bottom <= mm.top || b.top >= mm.bottom);
    expect(overlap, "按钮与小地图重叠").toBe(false);
  }

  // 小地图标签不被裁切
  const labelBottom = await page.evaluate(() => {
    const wrap = document.querySelector("#minimap-wrap")!.getBoundingClientRect();
    const label = document.querySelector(".minimap-label")!.getBoundingClientRect();
    return { labelBottom: label.bottom, wrapBottom: wrap.bottom, labelVisible: label.height > 0 };
  });
  expect(labelBottom.labelVisible).toBe(true);
  expect(labelBottom.labelBottom).toBeLessThanOrEqual(labelBottom.wrapBottom + 1);

  await page.screenshot({ path: "art/shots/03-game.png" });
  expect(errors).toEqual([]);
});

test("开始新游戏后自动存档写入，刷新可继续旅程", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);
  // 等会话初始自动存档落盘（beginSession 里 200ms 防抖）
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.locator("#start-screen")).toBeVisible({ timeout: 30000 });
  const cont = page.locator('#start-screen button[data-action="continue"]');
  await expect(cont).toBeEnabled();
  await expect(cont).toContainText("继续旅程");
  await cont.click();
  await expect(page.locator("#hud")).toBeVisible();
  await expect(page.locator(".guide-card")).toHaveCount(0); // 继续旅程不再弹引导
  await expect(page.locator("#hud-day")).toHaveText("第 10 日");
  expect(errors).toEqual([]);
});