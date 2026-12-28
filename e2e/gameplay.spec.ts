import { expect, test, type Page } from "@playwright/test";
import { openSettings, startNewGame, teleportNearOutdoorNpc, trackErrors } from "./helpers";

test("村民对话：打字输入不误触移动，赞美改变信任，离线规则兜底", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);
  await teleportNearOutdoorNpc(page);
  await expect(page.locator("#hud-prompt")).toBeVisible({ timeout: 6000 });
  await expect(page.locator("#hud-prompt")).toContainText("交谈");

  const target = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const inter = e.getInteraction();
    const id = inter?.npcId as string | undefined;
    const n = id ? e.state.npcs[id] : null;
    return {
      id: id ?? null,
      name: n?.name ?? "",
      trust: n?.trust ?? 0,
      x: e.state.player.x,
      y: e.state.player.y,
    };
  });
  expect(target.id, "应有一名可交谈的居民在身旁").not.toBeNull();
  const before = { trust: target.trust, x: target.x, y: target.y };

  await page.keyboard.press("e");
  await expect(page.locator(".dialogue-card")).toBeVisible();
  await expect(page.locator(".dialogue-title")).toContainText(target.name);
  await expect(page.locator(".dialogue-card .msg.npc")).toHaveCount(1);

  const input = page.locator(".dialogue-input");
  await input.click();
  await page.keyboard.type("谢谢你，辛苦了！wasd", { delay: 35 });
  await expect(input).toHaveValue("谢谢你，辛苦了！wasd");
  await page.keyboard.press("Enter");

  await expect(page.locator(".dialogue-card .msg.user")).toContainText("谢谢你，辛苦了！wasd");
  await expect(page.locator(".dialogue-card .msg.npc")).toHaveCount(2, { timeout: 8000 });
  await expect(page.locator(".dialogue-card .msg-effect .effect-tag").first()).toBeVisible();
  await expect(page.locator('.dialogue-card [data-role="source"]')).toContainText("离线规则");

  const after = await page.evaluate((id) => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const n = e.state.npcs[id];
    return { trust: n.trust, x: e.state.player.x, y: e.state.player.y };
  }, target.id);
  expect(Math.round(after.x)).toBe(Math.round(before.x));
  expect(Math.round(after.y)).toBe(Math.round(before.y));
  expect(after.trust).toBeGreaterThan(before.trust);

  await page.screenshot({ path: "art/shots/04-dialogue.png" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".dialogue-card")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test("星界终端（离线规则）：白名单间接干预生效，直接出手被婉拒", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);
  await page.keyboard.press("g");
  await expect(page.locator(".god-panel")).toBeVisible();
  await expect(page.locator(".god-panel .god-msg.god")).toHaveCount(1);
  await expect(page.locator('.god-panel [data-role="badge"]')).toContainText("离线规则");

  const before = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    return { authority: e.state.god.authority, ops: e.state.god.interventions.length };
  });

  const input = page.locator(".god-panel .god-input");
  await input.fill("给河畔村一个征兆吧，借一阵风。");
  await page.keyboard.press("Enter");
  await expect(page.locator(".god-panel .god-msg.system .ok")).toContainText("天机已动", { timeout: 8000 });
  await expect(page.locator(".god-panel .god-msg.god")).toHaveCount(2);
  await expect(page.locator(".god-panel .omen-list")).toContainText("风候");

  const mid = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const ops = e.state.god.interventions as { action: string }[];
    return { authority: e.state.god.authority, appliedCount: ops.filter((o) => o.action !== "none").length, last: ops[ops.length - 1] };
  });
  expect(mid.appliedCount).toBe(before.ops + 1);
  expect(mid.last.action).toBe("weather_nudge");
  expect(mid.authority).toBeLessThan(before.authority);
  await page.screenshot({ path: "art/shots/05-god-panel.png" });

  // 直接干预请求：只回话，不消耗权柄、不产生有效干预
  await input.fill("直接让洪水消失吧。");
  await page.keyboard.press("Enter");
  await expect(page.locator(".god-panel .god-msg.system").last()).toContainText("此番仅回话，未拨动天机。", { timeout: 8000 });
  await expect(page.locator(".god-panel .god-msg.god")).toHaveCount(3);
  const after = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const ops = e.state.god.interventions as { action: string }[];
    return { authority: e.state.god.authority, appliedCount: ops.filter((o) => o.action !== "none").length };
  });
  expect(after.authority).toBe(mid.authority);
  expect(after.appliedCount).toBe(mid.appliedCount);

  await page.keyboard.press("Escape");
  await expect(page.locator(".god-panel")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(errors).toEqual([]);
});

test("无缝进屋：走到门口直接进入，屋顶淡出成剖面，走出后恢复", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);
  const info = await page.evaluate(() => {
    const ed = (window as unknown as { __eden: { engine: any; getScene: () => any } }).__eden;
    const e = ed.engine;
    const w = e.world;
    const all = w.buildings as any[];
    const built = all.filter((b) => b.settlementId === "hebancun" && b.kind !== "project" && e.state.buildings[b.id]?.built);
    const home = built.find((b) => b.kind === "player_home") ?? built.sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const out = w.outsideDoorPx(home);
    e.state.player.x = out.x;
    e.state.player.y = out.y;
    return { id: home.id, name: home.name, out };
  });
  await page.waitForTimeout(900); // 等镜头跟上
  const outsideRoof = await page.evaluate((id) => {
    const scene = (window as unknown as { __eden: { getScene: () => any } }).__eden.getScene();
    const bv = scene.buildingViews.find((v: any) => v.def.id === id);
    return { roofAlpha: bv?.roof.alpha ?? -1, inside: scene.engine.currentBuildingId() ?? null };
  }, info.id);
  expect(outsideRoof.inside).toBeNull();
  expect(outsideRoof.roofAlpha).toBeGreaterThan(0.85);

  // 真正按住 W 穿过门洞走进屋内（不传送）
  await page.keyboard.down("w");
  await page.waitForTimeout(750);
  await page.keyboard.up("w");
  await page.waitForTimeout(900);
  const inside = await page.evaluate((id) => {
    const scene = (window as unknown as { __eden: { getScene: () => any } }).__eden.getScene();
    const bv = scene.buildingViews.find((v: any) => v.def.id === id);
    const e = scene.engine;
    return {
      inside: e.currentBuildingId() ?? null,
      roofAlpha: bv?.roof.alpha ?? 9,
      frameAlpha: bv?.frame?.alpha ?? 0,
      px: e.state.player.x,
      py: e.state.player.y,
    };
  }, info.id);
  expect(inside.inside, `应已走进「${info.name}」室内（玩家坐标 ${inside.px},${inside.py}）`).toBe(info.id);
  expect(inside.roofAlpha).toBeLessThan(0.2);
  expect(inside.frameAlpha).toBeGreaterThan(0.7);
  await page.screenshot({ path: "art/shots/06-interior.png" });

  // 站在屋内时，室外的 NPC 不应隔墙可交互
  const usableIndoor = await page.evaluate(() => {
    const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
    const inter = e.getInteraction();
    return inter ? { kind: inter.kind, npcId: inter.npcId ?? null } : null;
  });
  if (usableIndoor && usableIndoor.kind === "npc") {
    const npcOutside = await page.evaluate((npcId) => {
      const e = (window as unknown as { __eden: { engine: any } }).__eden.engine;
      const n = e.state.npcs[npcId];
      return !n || n.insideBuildingId !== e.currentBuildingId();
    }, usableIndoor.npcId);
    expect(npcOutside, "室内不应隔墙与屋外 NPC 交谈").toBe(false);
  }

  // 走出屋外，屋顶恢复
  await page.keyboard.down("s");
  await page.waitForTimeout(850);
  await page.keyboard.up("s");
  await page.waitForTimeout(1000);
  const back = await page.evaluate((id) => {
    const scene = (window as unknown as { __eden: { getScene: () => any } }).__eden.getScene();
    const bv = scene.buildingViews.find((v: any) => v.def.id === id);
    return { inside: scene.engine.currentBuildingId() ?? null, roofAlpha: bv?.roof.alpha ?? 0 };
  }, info.id);
  expect(back.inside).toBeNull();
  expect(back.roofAlpha).toBeGreaterThan(0.8);
  expect(errors).toEqual([]);
});

test("手记、地图、行囊、暂停面板可开关且内容完整", async ({ page }) => {
  const errors = trackErrors(page);
  await startNewGame(page);

  await page.keyboard.press("j");
  await expect(page.locator(".journal-card")).toBeVisible();
  await expect(page.locator(".journal-card")).toContainText("任务板");
  await page.locator('.journal-card .tab[data-tab="residents"]').click();
  await expect(page.locator(".journal-card .journal-section-title")).toContainText("居民");
  await page.locator('.journal-card .tab[data-tab="chronicle"]').click();
  await expect(page.locator(".journal-card .journal-section-title")).toContainText("世界纪事");
  await page.screenshot({ path: "art/shots/07-journal.png" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".journal-card")).toHaveCount(0);

  await page.keyboard.press("m");
  await expect(page.locator(".map-card")).toBeVisible();
  await expect(page.locator("#map-canvas")).toBeVisible();
  const side = page.locator('.map-card [data-role="side"]');
  await expect(side).toContainText("河畔联盟");
  await expect(side).toContainText("北境商会");
  await expect(side).toContainText("山林守望");
  await expect(side).toContainText("六聚落");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "art/shots/08-map.png" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".map-card")).toHaveCount(0);

  await page.keyboard.press("i");
  await expect(page.locator(".inventory-card")).toBeVisible();
  await expect(page.locator(".inventory-card")).toContainText("行囊");
  await expect(page.locator(".inventory-card .inv-item")).toHaveCount(9);
  await page.screenshot({ path: "art/shots/09-inventory.png" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".inventory-card")).toHaveCount(0);

  // 暂停：P 切换，暂停徽标显隐
  await page.keyboard.press("p");
  await expect(page.locator("#hud-pause-badge")).toBeVisible();
  await page.keyboard.press("p");
  await expect(page.locator("#hud-pause-badge")).toBeHidden();

  // Esc 打开设置，Esc 关闭
  await openSettings(page);
  await expect(page.locator(".settings-card")).toContainText("AI 接入");
  await expect(page.locator(".settings-card")).toContainText("存档与导入导出");
  await page.keyboard.press("Escape");
  await expect(page.locator(".settings-card")).toHaveCount(0);
  expect(errors).toEqual([]);
});