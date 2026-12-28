import { expect, test } from "@playwright/test";
import { openSettings, startNewGame, trackErrors } from "./helpers";

type Eden = {
  engine: any;
  getScene: () => any;
  getSettings: () => { zoom: number; buildingMode: string };
  setZoom: (z: number) => void;
};

test("镜头缩放：HUD 按钮、键盘、滚轮与 100%–300% 边界", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);
  const zoomValue = page.locator("#zoom-value");
  await expect(zoomValue).toHaveText("200%");
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __eden: Eden }).__eden.getScene().cameras.main.zoom)) as number).toBeCloseTo(2, 2);

  // HUD 缩小 / 放大 / 点百分比重置
  await page.locator("#zoom-out").click();
  await expect(zoomValue).toHaveText("175%");
  await page.waitForTimeout(320);
  await page.locator("#zoom-in").click();
  await page.locator("#zoom-in").click();
  await expect(zoomValue).toHaveText("225%");
  await zoomValue.click();
  await expect(zoomValue).toHaveText("200%");

  // 键盘 - / =
  await page.keyboard.press("-");
  await expect(zoomValue).toHaveText("175%");
  await page.keyboard.press("=");
  await expect(zoomValue).toHaveText("200%");

  // 滚轮在游戏画面内缩放
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -120);
  await expect(zoomValue).toHaveText("225%");
  await page.mouse.wheel(0, 120);
  await expect(zoomValue).toHaveText("200%");

  // 打开设置面板时滚轮/按键不缩放
  await openSettings(page);
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -120);
  await page.keyboard.press("-");
  await expect(zoomValue).toHaveText("200%");
  await page.keyboard.press("Escape");

  // 缩到最小 100%，按钮禁用，镜头缓动到位
  for (let i = 0; i < 4; i++) await page.locator("#zoom-out").click();
  await expect(zoomValue).toHaveText("100%");
  await expect(page.locator("#zoom-out")).toBeDisabled();
  await page.waitForTimeout(500);
  const camMin = await page.evaluate(() => (window as unknown as { __eden: Eden }).__eden.getScene().cameras.main.zoom);
  expect(camMin).toBeCloseTo(1, 2);
  await page.screenshot({ path: "art/shots/16-zoom-100.png" });

  // 放大到最大 300%
  for (let i = 0; i < 8; i++) await page.locator("#zoom-in").click();
  await expect(zoomValue).toHaveText("300%");
  await expect(page.locator("#zoom-in")).toBeDisabled();
  await page.waitForTimeout(500);
  const camMax = await page.evaluate(() => (window as unknown as { __eden: Eden }).__eden.getScene().cameras.main.zoom);
  expect(camMax).toBeCloseTo(3, 2);
  await page.screenshot({ path: "art/shots/17-zoom-300.png" });

  // 设置持久化到 localStorage
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem("eden-world-v2:settings") ?? "{}"));
  expect(persisted.zoom).toBe(3);
  expect(errors).toEqual([]);
});

test("建筑双模式：立体屋壳完整罩住室内，设置切换开顶箱庭即时生效", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);
  const info = await page.evaluate(() => {
    const ed = (window as unknown as { __eden: Eden }).__eden;
    const e = ed.engine;
    const w = e.world;
    const built = (w.buildings as any[]).filter((b) => b.settlementId === "hebancun" && e.state.buildings[b.id]?.built && !b.isProject);
    const home = built.find((b) => b.kind === "inn") ?? built.sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const out = w.outsideDoorPx(home);
    e.state.player.x = out.x;
    e.state.player.y = out.y + 18;
    return { id: home.id, name: home.name, out, bottom: (home.y + home.h) * 32, top: home.y * 32 };
  });
  await page.waitForTimeout(900);

  const shellState = await page.evaluate((id) => {
    const scene = (window as unknown as { __eden: Eden }).__eden.getScene();
    const bv = scene.buildingViews.find((v: any) => v.def.id === id);
    return {
      mode: scene.getBuildingMode(),
      shellVisible: bv.shell.visible,
      shellAlpha: bv.shell.alpha,
      interiorVisible: bv.interior?.visible ?? null,
      interiorAlpha: bv.interior?.alpha ?? null,
      furnitureVisible: bv.furniture.some((f: any) => f.visible),
      depth: bv.depth,
      playerDepth: scene.playerSprite.depth,
      playerY: scene.engine.state.player.y,
    };
  }, info.id);
  expect(shellState.mode).toBe("shell");
  expect(shellState.shellVisible).toBe(true);
  expect(shellState.shellAlpha).toBeGreaterThan(0.9);
  expect(shellState.interiorVisible === false || (shellState.interiorAlpha ?? 0) < 0.05).toBe(true);
  expect(shellState.furnitureVisible).toBe(false);
  // 排序线 = 占地底边 +1：站在屋前（y 更靠下）的玩家排在屋壳之上
  expect(shellState.depth).toBe(info.bottom + 1);
  expect(shellState.playerY).toBeGreaterThan(info.bottom);
  expect(shellState.playerDepth).toBeGreaterThan(shellState.depth);
  await page.screenshot({ path: "art/shots/18-shell-outside.png" });

  // 切到开顶箱庭：本帧不重建位置，立即应隐藏外壳并常显室内箱庭
  await openSettings(page);
  await expect(page.locator(".settings-card")).toContainText("画面与建筑");
  await page.locator('[data-role="bld-open"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: "art/shots/20-settings-view.png" });
  await page.locator('[data-role="bld-open"]').check();
  const openSettingsState = await page.evaluate((id) => {
    const scene = (window as unknown as { __eden: Eden }).__eden.getScene();
    const bv = scene.buildingViews.find((v: any) => v.def.id === id);
    return {
      mode: scene.getBuildingMode(),
      shellVisible: bv.shell.visible,
      interiorVisible: bv.interior?.visible ?? null,
      interiorAlpha: bv.interior?.alpha ?? null,
      furnitureAllVisible: bv.furniture.every((f: any) => f.visible),
      persisted: (window as unknown as { __eden: Eden }).__eden.getSettings().buildingMode,
    };
  }, info.id);
  expect(openSettingsState.mode).toBe("open");
  expect(openSettingsState.shellVisible).toBe(false);
  expect(openSettingsState.interiorVisible).toBe(true);
  expect(openSettingsState.interiorAlpha).toBe(1);
  expect(openSettingsState.furnitureAllVisible).toBe(true);
  expect(openSettingsState.persisted).toBe("open");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(450);
  await page.screenshot({ path: "art/shots/19-open-mode.png" });

  // 再切回立体屋壳
  await openSettings(page);
  await page.locator('[data-role="bld-shell"]').check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(450);
  const backState = await page.evaluate((id) => {
    const scene = (window as unknown as { __eden: Eden }).__eden.getScene();
    const bv = scene.buildingViews.find((v: any) => v.def.id === id);
    return { mode: scene.getBuildingMode(), shellVisible: bv.shell.visible, shellAlpha: bv.shell.alpha, interiorVisible: bv.interior?.visible ?? null };
  }, info.id);
  expect(backState.mode).toBe("shell");
  expect(backState.shellVisible).toBe(true);
  expect(backState.shellAlpha).toBeGreaterThan(0.9);
  expect(backState.interiorVisible === false || backState.interiorVisible === undefined).toBe(true);
  expect(errors).toEqual([]);
});

test("碰撞实测：路牌、长椅、路灯、告示牌与探索点都无法被玩家穿过", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);
  const result = await page.evaluate(() => {
    const ed = (window as unknown as { __eden: Eden }).__eden;
    const e = ed.engine;
    const w = e.world;
    const TILE = 32;
    const kinds = ["sign", "bench", "lamp", "notice", "poi"];
    const failures: string[] = [];
    let tested = 0;
    for (const kind of kinds) {
      const props = (w.props as any[]).filter((p) => p.kind === kind);
      for (const p of props) {
        const fp = p.footprint;
        if (!fp) {
          failures.push(`${kind}@${p.tx},${p.ty} 无 footprint`);
          continue;
        }
        const bx = fp.x + Math.floor(fp.w / 2);
        const by = fp.y + Math.floor(fp.h / 2);
        // 找一块紧邻碰撞体、本身可站的格子作为起点
        const starts: [number, number, number, number][] = [
          [bx - 1, by, 1, 0],
          [bx + 1, by, -1, 0],
          [bx, by - 1, 0, 1],
          [bx, by + 1, 0, -1],
        ];
        const start = starts.find(([sx, sy]) => !w.isBlockedTile(sx, sy));
        if (!start) continue;
        e.state.player.x = (start[0] + 0.5) * TILE;
        e.state.player.y = (start[1] + 0.5) * TILE;
        e.state.player.insideBuildingId = null;
        for (let i = 0; i < 40; i++) e.movePlayer(start[2], start[3], 0.05, false);
        const tx = Math.floor(e.state.player.x / TILE);
        const ty = Math.floor(e.state.player.y / TILE);
        tested++;
        if (tx >= fp.x && tx < fp.x + fp.w && ty >= fp.y && ty < fp.y + fp.h) {
          failures.push(`${kind}@${p.tx},${p.ty} 被从 ${start[0]},${start[1]} 穿过，停在 ${tx},${ty}`);
        }
      }
    }
    e.resetNewGame();
    return { tested, failures };
  });
  expect(result.tested).toBeGreaterThan(60);
  expect(result.failures).toEqual([]);
  expect(errors).toEqual([]);
});