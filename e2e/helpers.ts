import { expect, type Page } from "@playwright/test";

export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

export async function gotoFresh(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#start-screen")).toBeVisible({ timeout: 45000 });
  await expect(page.locator("#boot-veil")).toHaveCount(0);
}

export async function startNewGame(page: Page): Promise<void> {
  await gotoFresh(page);
  await page.locator('#start-screen button[data-action="new"]').click();
  await expect(page.locator("#hud")).toBeVisible();
  const guideOk = page.locator('#modal-layer [data-role="ok"]');
  await expect(guideOk).toBeVisible();
  await guideOk.click();
  await expect(page.locator(".guide-card")).toHaveCount(0);
  await page.waitForFunction(() => Boolean((window as unknown as { __eden?: { isStarted?: () => boolean } }).__eden?.isStarted?.()));
}

/** 将玩家挪到最近的一名户外河畔村居民身旁，便于稳定触发 E 交互。 */
export async function teleportNearOutdoorNpc(page: Page): Promise<{ id: string; name: string }> {
  return page.evaluate(() => {
    const ed = (window as unknown as { __eden: { engine: any } }).__eden;
    const e = ed.engine;
    const all = Object.values(e.state.npcs) as any[];
    const locals = all.filter((n) => n.settlementId === "hebancun" && !n.insideBuildingId);
    const n = locals[0] ?? all.find((x) => x.settlementId === "hebancun") ?? all[0];
    e.state.player.x = n.x + 24;
    e.state.player.y = n.y + 4;
    return { id: n.id, name: n.name };
  });
}

export async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.locator(".settings-card")).toBeVisible();
}