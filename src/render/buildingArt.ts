import Phaser from "phaser";
import type { BuildingDef } from "../sim/types";
import { makeTex } from "./textures";

/**
 * 建筑美术：伪 3D 立体屋壳 + 独立室内箱庭（E 方案）
 * 以及常驻开顶箱庭（G 方案）。
 *
 * 坐标约定（与存档/碰撞无关，只影响贴图）：
 * - 建筑占地：fx0..fx0+fw，fy0..fy0+fh；底边 fb = fy0 + fh
 * - 贴图锚点：底部中心，锚点比占地底边低 PAD_BOTTOM 像素
 * - 外壳（shell）必须完整覆盖整个占地矩形，室外不渲染任何室内地板
 * - 室内箱庭（interior）与外壳共用同一套画布与锚点，可原地切换
 */

export type BuildingVariant = "full" | "damaged" | `s${number}`;
export type InteriorVariant = "box" | "open";

export const BUILDING_CANVAS_PAD_X = 18;
export const BUILDING_CANVAS_PAD_TOP = 34;
export const BUILDING_CANVAS_PAD_BOTTOM = 14;

const TILE = 32;

// ───────────────────────── 颜色与几何工具 ─────────────────────────

function hexToRgb(hex: string): [number, number, number] {
  if (hex.startsWith("rgb")) {
    const m = hex.match(/\d+/g) ?? ["0", "0", "0"];
    return [Number(m[0]) || 0, Number(m[1]) || 0, Number(m[2]) || 0];
  }
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 调整颜色明暗：amt > 0 变亮，amt < 0 变暗（-1..1）。 */
export function shade(hex: string, amt: number): string {
  const [r, g, b] = hexToRgb(hex);
  const t = amt >= 0 ? 255 : 0;
  const k = Math.abs(amt);
  const rr = Math.round(r + (t - r) * k);
  const gg = Math.round(g + (t - g) * k);
  const bb = Math.round(b + (t - b) * k);
  return `rgb(${rr},${gg},${bb})`;
}

function alpha(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

function px(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function poly(ctx: CanvasRenderingContext2D, points: [number, number][], fill: string): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Geo {
  fx0: number;
  fy0: number;
  fx1: number;
  fb: number;
  fw: number;
  fh: number;
  cx: number;
  doorCx: number;
  tall: boolean;
  wallH: number;
  frontTop: number;
}

function geoOf(b: BuildingDef): Geo {
  const fx0 = BUILDING_CANVAS_PAD_X;
  const fy0 = BUILDING_CANVAS_PAD_TOP;
  const fw = b.w * TILE;
  const fh = b.h * TILE;
  const tall = b.kind === "inn" || b.kind === "hall" || b.kind === "guild_hall";
  const wallH = tall ? Math.min(78, Math.round(fh * 0.36)) : Math.min(64, Math.round(fh * 0.34));
  return {
    fx0,
    fy0,
    fx1: fx0 + fw,
    fb: fy0 + fh,
    fw,
    fh,
    cx: fx0 + fw / 2,
    doorCx: fx0 + (b.doorX + 1) * TILE,
    tall,
    wallH,
    frontTop: fy0 + fh - wallH,
  };
}

export function buildingTextureKey(b: BuildingDef, variant: BuildingVariant): string {
  return `bld/${b.id}/${variant}`;
}

export function interiorTextureKey(b: BuildingDef, variant: InteriorVariant): string {
  return `bld_int/${b.id}/${variant}`;
}

export function buildingAnchor(b: BuildingDef): { x: number; y: number } {
  return { x: (b.x + b.w / 2) * TILE, y: (b.y + b.h) * TILE + BUILDING_CANVAS_PAD_BOTTOM };
}

export function buildingCanvasSize(b: BuildingDef): { cw: number; ch: number } {
  return {
    cw: b.w * TILE + BUILDING_CANVAS_PAD_X * 2,
    ch: b.h * TILE + BUILDING_CANVAS_PAD_TOP + BUILDING_CANVAS_PAD_BOTTOM,
  };
}

// ───────────────────────── 入口：生成贴图 ─────────────────────────

export function ensureBuildingTexture(scene: Phaser.Scene, b: BuildingDef, variant: BuildingVariant): string {
  const key = buildingTextureKey(b, variant);
  if (scene.textures.exists(key)) return key;
  const { cw, ch } = buildingCanvasSize(b);
  makeTex(scene, key, cw, ch, (ctx) => {
    ctx.clearRect(0, 0, cw, ch);
    if (variant === "full") drawShell(ctx, cw, ch, b, false);
    else if (variant === "damaged") drawShell(ctx, cw, ch, b, true);
    else drawConstruction(ctx, cw, ch, b, Number(variant.slice(1)) || 0);
  });
  return key;
}

export function ensureInteriorTexture(scene: Phaser.Scene, b: BuildingDef, variant: InteriorVariant): string {
  const key = interiorTextureKey(b, variant);
  if (scene.textures.exists(key)) return key;
  const { cw, ch } = buildingCanvasSize(b);
  makeTex(scene, key, cw, ch, (ctx) => {
    ctx.clearRect(0, 0, cw, ch);
    drawInterior(ctx, cw, ch, b, variant);
  });
  return key;
}

// ───────────────────────── 伪 3D 外壳 ─────────────────────────

function drawShell(ctx: CanvasRenderingContext2D, cw: number, ch: number, b: BuildingDef, damaged: boolean): void {
  const g = geoOf(b);
  const pal = b.roofPalette;
  const { fx0, fy0, fx1, fb, fw, fh, frontTop, wallH, doorCx } = g;

  // 基础色（受损时整体压暗并偏灰）
  const wall = damaged ? shade(pal.wall, -0.12) : pal.wall;
  const wallDark = damaged ? shade(pal.wallDark, -0.12) : pal.wallDark;
  const roof = damaged ? shade(pal.roof, -0.16) : pal.roof;
  const roofDark = damaged ? shade(pal.roofDark, -0.12) : pal.roofDark;
  const trim = pal.trim;
  const timberStyle = b.factionStyle === "league" || b.factionStyle === "watch" || b.roofPalette.roof === "#8c6743";

  // 地面落影（外墙外沿，不遮占地）
  ctx.fillStyle = "rgba(18,14,9,0.22)";
  ctx.fillRect(fx0 - 10, fb - 1, fw + 20, 8);
  ctx.fillStyle = "rgba(18,14,9,0.13)";
  ctx.fillRect(fx0 - 14, fb + 6, fw + 28, 4);

  // ── 正面墙体（整块铺满占地宽度，与屋顶重叠，保证无空隙）──
  px(ctx, wall, fx0, frontTop, fw, wallH);
  // 左右墙厚侧边：左亮右暗，制造盒子厚度
  px(ctx, shade(wall, 0.08), fx0, frontTop, 6, wallH);
  px(ctx, shade(wall, -0.17), fx1 - 6, frontTop, 6, wallH);
  px(ctx, shade(wall, -0.34), fx0, frontTop, 1, wallH);
  px(ctx, shade(wall, -0.34), fx1 - 1, frontTop, 1, wallH);
  // 灰泥轻微斑驳
  for (let i = 0; i < 14; i++) {
    const px0 = fx0 + 8 + hash(i + b.x * 3.1) * (fw - 16);
    const py0 = frontTop + 10 + hash(i + 91 + b.y * 2.3) * (wallH - 22);
    px(ctx, alpha(wallDark, 0.14), px0, py0, 4 + Math.floor(hash(i + 3) * 8), 2);
  }
  // 檐下阴影
  px(ctx, "rgba(25,17,10,0.30)", fx0, frontTop, fw, 7);
  px(ctx, "rgba(25,17,10,0.14)", fx0, frontTop + 7, fw, 4);

  // 石基
  const baseH = 10;
  const baseY = fb - baseH;
  px(ctx, damaged ? "#77736a" : "#8f8778", fx0, baseY, fw, baseH);
  px(ctx, damaged ? "#908b81" : "#a9a191", fx0, baseY, fw, 2);
  px(ctx, "rgba(58,52,44,0.55)", fx0, baseY + 2, fw, 1);
  for (let i = 0; i < Math.ceil(fw / 18); i++) {
    const bx = fx0 + 1 + i * 18;
    if (bx + 16 > fx1) break;
    px(ctx, i % 2 ? "#9a9385" : "#867f71", bx, baseY + 3, 16, 3);
    const off = i % 2 ? 8 : 0;
    px(ctx, i % 2 ? "#8a8375" : "#978f80", bx + off, baseY + 6, 15, 3);
  }
  px(ctx, "rgba(54,48,40,0.7)", fx0, fb - 2, fw, 2);
  px(ctx, "rgba(30,24,18,0.35)", fx0, fb - 4, fw, 1);

  // ── 木构架 / 石柱（阵营风格）──
  if (timberStyle) {
    px(ctx, trim, fx0 + 5, frontTop + 10, 4, wallH - 10 - baseH);
    px(ctx, trim, fx1 - 9, frontTop + 10, 4, wallH - 10 - baseH);
    px(ctx, shade(trim, 0.18), fx0 + 5, frontTop + 10, 1, wallH - 10 - baseH);
    // 横梁
    px(ctx, trim, fx0 + 5, frontTop + 13, fw - 10, 3);
    px(ctx, shade(trim, 0.22), fx0 + 5, frontTop + 13, fw - 10, 1);
    px(ctx, trim, fx0 + 5, baseY - 4, fw - 10, 3);
    // 斜撑
    for (let i = 0; i < 3; i++) {
      px(ctx, trim, fx0 + 9 + i * 2, frontTop + 16 + i * 2, 5 - i, 2);
      px(ctx, trim, fx1 - 14 - i * 2, frontTop + 16 + i * 2, 5 - i, 2);
    }
  } else {
    // 商会：石砌墙垛 + 水平线脚
    px(ctx, wallDark, fx0 + 5, frontTop + 10, 6, wallH - 10 - baseH);
    px(ctx, wallDark, fx1 - 11, frontTop + 10, 6, wallH - 10 - baseH);
    px(ctx, shade(wallDark, 0.22), fx0 + 5, frontTop + 10, 2, wallH - 10 - baseH);
    px(ctx, shade(wallDark, 0.22), fx1 - 11, frontTop + 10, 2, wallH - 10 - baseH);
    px(ctx, shade(wall, -0.22), fx0 + 5, frontTop + 13, fw - 10, 2);
    px(ctx, shade(wall, -0.12), fx0 + 5, baseY - 4, fw - 10, 2);
    // 石块勾缝
    for (let row = 0; row < 2; row++) {
      const y = frontTop + 18 + row * 12;
      if (y > baseY - 8) break;
      px(ctx, alpha(wallDark, 0.35), fx0 + 12, y, fw - 24, 1);
      for (let x = fx0 + 22; x < fx1 - 14; x += 26) {
        px(ctx, alpha(wallDark, 0.3), x, y - 6, 1, 6);
      }
    }
  }

  // ── 门 ──
  const doorW = 46;
  const doorH = Math.min(46, wallH - 18);
  const doorX = Math.round(doorCx - doorW / 2);
  const doorBottom = fb - 3;
  const doorY = doorBottom - doorH;
  const doorWood = b.factionStyle === "guild" ? "#4e3c33" : b.factionStyle === "watch" ? "#5a3d27" : "#6c4629";
  // 门前石阶
  px(ctx, "rgba(40,34,26,0.35)", doorX - 8, doorBottom, doorW + 16, 4);
  px(ctx, "#b5ac9b", doorX - 6, doorBottom - 2, doorW + 12, 3);
  px(ctx, "#cfc5b1", doorX - 5, doorBottom - 2, doorW + 10, 1);
  // 门框
  px(ctx, shade(trim, -0.15), doorX - 4, doorY - 4, doorW + 8, doorH + 6);
  px(ctx, shade(trim, 0.22), doorX - 3, doorY - 3, doorW + 6, 2);
  px(ctx, shade(trim, 0.12), doorX - 2, doorY - 1, 2, doorH + 1);
  px(ctx, shade(trim, 0.12), doorX + doorW, doorY - 1, 2, doorH + 1);
  // 门板
  px(ctx, doorWood, doorX, doorY, doorW, doorH);
  px(ctx, shade(doorWood, 0.16), doorX, doorY, doorW, 3);
  const half = Math.floor(doorW / 2);
  px(ctx, shade(doorWood, -0.35), doorX + half - 1, doorY, 2, doorH);
  // 门芯凹板
  const panelH = Math.max(8, Math.floor((doorH - 12) / 2));
  for (const side of [0, 1]) {
    const sx = doorX + (side === 0 ? 4 : half + 3);
    const sw = half - 7;
    px(ctx, shade(doorWood, -0.18), sx, doorY + 5, sw, panelH);
    px(ctx, shade(doorWood, 0.14), sx + 1, doorY + 6, sw - 2, 1);
    px(ctx, shade(doorWood, 0.14), sx + 1, doorY + 6, 1, panelH - 2);
    px(ctx, shade(doorWood, -0.18), sx, doorY + 9 + panelH, sw, panelH);
    px(ctx, shade(doorWood, 0.14), sx + 1, doorY + 10 + panelH, sw - 2, 1);
  }
  // 门把手
  px(ctx, "#e2b85b", doorX + half + 4, doorY + Math.floor(doorH * 0.54), 3, 3);
  px(ctx, "#f8dc8f", doorX + half + 4, doorY + Math.floor(doorH * 0.54), 1, 1);
  px(ctx, "#e2b85b", doorX + half - 7, doorY + Math.floor(doorH * 0.54), 2, 3);
  // 门楣
  px(ctx, shade(trim, 0.1), doorX - 6, doorY - 8, doorW + 12, 4);
  px(ctx, shade(trim, -0.25), doorX - 6, doorY - 4, doorW + 12, 2);

  // ── 窗 ──
  const winW = 18;
  const winH = 18;
  const winY = Math.min(frontTop + 24, doorY + 6);
  const winGap = 22;
  const winXs = [doorX - winGap - winW, doorX + doorW + winGap];
  if (winXs[0] < fx0 + 11) winXs[0] = fx0 + 11;
  if (winXs[1] + winW > fx1 - 11) winXs[1] = fx1 - 11 - winW;
  const lit = b.kind === "inn" || b.kind === "bakery" || b.kind === "hall" || b.kind === "guild_hall" || b.kind === "tavern";
  for (const wx of winXs) {
    drawWindow(ctx, wx, winY, winW, winH, trim, lit);
    // 窗台
    px(ctx, shade(trim, 0.16), wx - 4, winY + winH + 2, winW + 8, 3);
    px(ctx, shade(trim, -0.25), wx - 4, winY + winH + 5, winW + 8, 1);
    if (b.kind === "player_home" || b.kind === "home" || b.kind === "inn" || b.kind === "herb_hut") {
      drawFlowerBox(ctx, wx - 2, winY + winH + 6, winW + 4, b.kind === "herb_hut");
    }
  }

  // ── 屋顶（大坡面 + 屋脊，完整罩住占地）──
  const eaveY = frontTop + 3;
  const backY = fy0 + 1;
  const ridgeY = Math.round(backY + (eaveY - backY) * 0.4);
  const fl: [number, number] = [fx0 - 10, eaveY];
  const fr: [number, number] = [fx1 + 10, eaveY];
  const bl: [number, number] = [fx0 - 4, backY];
  const br: [number, number] = [fx1 + 4, backY];
  const rl: [number, number] = [fx0 + fw * 0.25, ridgeY];
  const rr: [number, number] = [fx0 + fw * 0.75, ridgeY];

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(bl[0], bl[1]);
  ctx.lineTo(br[0], br[1]);
  ctx.lineTo(fr[0], fr[1]);
  ctx.lineTo(fl[0], fl[1]);
  ctx.closePath();
  ctx.clip();

  // 底色与瓦片行
  px(ctx, roof, fx0 - 14, backY - 2, fw + 28, eaveY - backY + 8);
  let row = 0;
  for (let y = backY; y < eaveY + 8; y += 8, row++) {
    const edge = y + 7;
    px(ctx, alpha(roofDark, 0.55), fx0 - 14, edge, fw + 28, 1);
    px(ctx, alpha("#fff0d8", 0.1), fx0 - 14, y + 1, fw + 28, 1);
    const offset = row % 2 ? 6 : 0;
    for (let x = fx0 - 14 + offset; x < fx1 + 18; x += 12) {
      px(ctx, alpha(roofDark, 0.42), x, y, 1, 7);
      // 单瓦亮面
      const hv = hash(x * 0.37 + row * 1.9 + b.x);
      if (hv > 0.62) {
        px(ctx, alpha("#ffe6c4", 0.08), x + 2, y + 2, 7, 3);
      }
    }
  }
  // 背面坡压暗
  poly(ctx, [bl, br, rr, rl], "rgba(18,12,8,0.22)");
  // 左侧受光 / 右侧背光
  poly(
    ctx,
    [
      rl,
      [rl[0] + (rr[0] - rl[0]) * 0.34, ridgeY],
      [fl[0] + (fr[0] - fl[0]) * 0.34, eaveY],
      fl,
    ],
    "rgba(255,236,200,0.11)",
  );
  poly(
    ctx,
    [
      [rl[0] + (rr[0] - rl[0]) * 0.7, ridgeY],
      rr,
      fr,
      [fl[0] + (fr[0] - fl[0]) * 0.7, eaveY],
    ],
    "rgba(18,12,8,0.17)",
  );

  // 瓦面补充：瓦垄（竖向轻微起伏）
  for (let x = fx0 - 8; x < fx1 + 14; x += 24) {
    px(ctx, alpha("#fff1dc", 0.05), x, backY, 2, eaveY - backY);
    px(ctx, alpha(roofDark, 0.16), x + 2, backY, 2, eaveY - backY);
  }

  // 屋脊瓦
  px(ctx, shade(roof, 0.26), rl[0] - 4, ridgeY - 4, rr[0] - rl[0] + 8, 4);
  px(ctx, shade(roof, 0.4), rl[0] - 2, ridgeY - 4, rr[0] - rl[0] + 4, 1);
  px(ctx, roofDark, rl[0] - 4, ridgeY, rr[0] - rl[0] + 8, 3);
  px(ctx, "rgba(16,10,6,0.45)", rl[0] - 4, ridgeY + 3, rr[0] - rl[0] + 8, 1);
  for (let x = rl[0] - 2; x < rr[0]; x += 9) {
    px(ctx, shade(roof, 0.34), x, ridgeY - 6, 4, 2);
  }
  // 脊端
  px(ctx, shade(roof, 0.32), rl[0] - 7, ridgeY - 7, 6, 6);
  px(ctx, shade(roof, 0.32), rr[0] + 1, ridgeY - 7, 6, 6);
  px(ctx, roofDark, rl[0] - 7, ridgeY - 1, 6, 2);
  px(ctx, roofDark, rr[0] + 1, ridgeY - 1, 6, 2);

  // 苔藓 / 旧痕
  const mossCount = damaged ? 4 : 2;
  for (let i = 0; i < mossCount; i++) {
    const mx = fx0 + fw * (0.16 + hash(i + b.x * 1.7) * 0.68);
    const my = ridgeY + 18 + hash(i + b.y * 2.1) * (eaveY - ridgeY - 30);
    px(ctx, "rgba(84,118,68,0.62)", mx, my, 10, 4);
    px(ctx, "rgba(64,96,52,0.55)", mx + 7, my + 3, 6, 3);
  }

  if (damaged) {
    // 破洞与焦黑
    for (let i = 0; i < 3; i++) {
      const hx = fx0 + fw * (0.22 + i * 0.24 + hash(i + b.x) * 0.08);
      const hy = ridgeY + 22 + (i % 2) * 18;
      px(ctx, "#2a1d16", hx, hy, 16, 6);
      px(ctx, "#3a281d", hx + 3, hy - 2, 10, 8);
      px(ctx, "#523524", hx + 6, hy + 4, 9, 2);
    }
  }
  ctx.restore();

  // 檐口木封边
  px(ctx, shade(trim, -0.12), fx0 - 10, eaveY, fw + 20, 5);
  px(ctx, shade(trim, 0.3), fx0 - 10, eaveY, fw + 20, 1);
  px(ctx, "rgba(14,9,6,0.52)", fx0 - 10, eaveY + 5, fw + 20, 1);
  // 檐口滴水小齿
  for (let x = fx0 - 8; x < fx1 + 8; x += 14) {
    px(ctx, shade(trim, -0.25), x, eaveY + 3, 6, 3);
  }

  // 烟囱（只在屋顶后段，不遮住门面）
  drawChimney(ctx, Math.round(fx0 + fw * 0.72), ridgeY - 8, trim, damaged);

  // 高建筑的老虎窗
  if (g.tall) drawDormer(ctx, Math.round(g.cx), ridgeY + Math.round((eaveY - ridgeY) * 0.34), wall, roof, roofDark, trim);

  // 排水管（右墙角）
  px(ctx, shade(trim, -0.3), fx1 - 8, eaveY + 5, 2, wallH - 16);
  px(ctx, shade(trim, 0.1), fx1 - 9, eaveY + 5, 1, wallH - 16);

  // ── 建筑类型装饰 ──
  drawFacadeDressing(ctx, b, g, { doorX, doorY, doorW, doorH, doorBottom, winXs, winY, winW, winH, baseY, trim, wall, wallDark, lit, damaged });

  if (damaged) drawDamage(ctx, g);
}

function drawWindow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, trim: string, lit: boolean): void {
  px(ctx, shade(trim, -0.2), x - 2, y - 2, w + 4, h + 4);
  px(ctx, shade(trim, 0.22), x - 1, y - 1, w + 2, 1);
  if (lit) {
    px(ctx, "#e9b85c", x, y, w, h);
    px(ctx, "#ffd77f", x + 1, y + 1, w - 2, h - 2);
    px(ctx, "#ffe9a8", x + 2, y + 2, Math.max(2, Math.floor(w / 2) - 3), Math.max(2, Math.floor(h / 2) - 2));
  } else {
    px(ctx, "#3d4b55", x, y, w, h);
    px(ctx, "#5f7b8c", x + 1, y + 1, w - 2, h - 2);
    px(ctx, "#9cc0d0", x + 2, y + 2, Math.max(2, Math.floor(w / 2) - 3), 2);
    px(ctx, "#7ea4b7", x + w - 7, y + h - 5, 4, 2);
  }
  px(ctx, shade(trim, 0.05), x + Math.floor(w / 2) - 1, y, 2, h);
  px(ctx, shade(trim, 0.05), x, y + Math.floor(h / 2) - 1, w, 2);
}

function drawFlowerBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, herbs: boolean): void {
  px(ctx, "#5e3c24", x, y, w, 6);
  px(ctx, "#8b5e38", x + 1, y + 1, w - 2, 2);
  px(ctx, "#442a19", x, y + 5, w, 1);
  const n = Math.max(3, Math.floor(w / 6));
  const cols = herbs ? ["#6f9b5b", "#8bb06c", "#7fa55f"] : ["#d9573f", "#f0cb69", "#e78468", "#f4e4b8"];
  for (let i = 0; i < n; i++) {
    const fx = x + 2 + i * Math.floor((w - 4) / n);
    px(ctx, "#4c7a3f", fx, y - 3, 2, 3);
    px(ctx, cols[i % cols.length], fx, y - 4, 2, 2);
  }
}

function drawChimney(ctx: CanvasRenderingContext2D, cx: number, ridgeY: number, trim: string, damaged: boolean): void {
  const top = ridgeY - 14;
  const bodyH = 36;
  px(ctx, "rgba(20,14,9,0.3)", cx - 8, top + 4, 18, bodyH);
  px(ctx, damaged ? "#5d4b40" : "#6f4b3c", cx - 7, top, 14, bodyH);
  px(ctx, damaged ? "#7c6658" : "#8d6150", cx - 5, top + 1, 6, bodyH - 1);
  // 砖缝
  for (let i = 0; i < 5; i++) {
    const y = top + 5 + i * 6;
    px(ctx, "rgba(60,36,28,0.42)", cx - 7, y, 14, 1);
    px(ctx, "rgba(60,36,28,0.32)", cx - 2 + (i % 2 ? 5 : 0), y - 5, 1, 5);
  }
  // 烟囱帽
  px(ctx, "#4e332a", cx - 10, top - 4, 20, 5);
  px(ctx, shade(trim, 0.35), cx - 10, top - 4, 20, 1);
  px(ctx, "rgba(14,10,8,0.6)", cx - 8, top, 16, 2);
  // 烟熏
  px(ctx, "rgba(30,24,20,0.28)", cx - 4, top + 2, 8, 6);
  if (damaged) {
    px(ctx, "#2d201a", cx + 2, top + 10, 5, 5);
    px(ctx, "#4a3328", cx - 1, top + 20, 4, 4);
  }
}

function drawDormer(ctx: CanvasRenderingContext2D, cx: number, y: number, wall: string, roof: string, roofDark: string, trim: string): void {
  const w = 26;
  const h = 16;
  // 小墙
  px(ctx, wall, cx - w / 2 + 3, y, w - 6, h);
  px(ctx, shade(wall, -0.15), cx - w / 2 + 3, y + h - 3, w - 6, 3);
  // 小窗
  px(ctx, trim, cx - 6, y + 4, 12, 10);
  px(ctx, "#ffd77f", cx - 4, y + 6, 8, 6);
  px(ctx, "#ffe9a8", cx - 3, y + 7, 3, 2);
  px(ctx, trim, cx - 1, y + 4, 2, 10);
  // 小屋顶
  poly(ctx, [[cx - w / 2 - 2, y + 2], [cx, y - 11], [cx + w / 2 + 2, y + 2]], roof);
  poly(ctx, [[cx, y - 11], [cx + w / 2 + 2, y + 2], [cx + w / 6, y + 2]], alpha(roofDark, 0.55));
  px(ctx, shade(roof, 0.3), cx - 2, y - 11, 4, 14);
  px(ctx, shade(trim, -0.15), cx - w / 2 - 2, y + 2, w + 4, 3);
  px(ctx, shade(trim, 0.25), cx - w / 2 - 2, y + 2, w + 4, 1);
}

interface DoorGeom {
  doorX: number;
  doorY: number;
  doorW: number;
  doorH: number;
  doorBottom: number;
  winXs: number[];
  winY: number;
  winW: number;
  winH: number;
  baseY: number;
  trim: string;
  wall: string;
  wallDark: string;
  lit: boolean;
  damaged: boolean;
}

function drawFacadeDressing(ctx: CanvasRenderingContext2D, b: BuildingDef, g: Geo, d: DoorGeom): void {
  const { fx0, fx1, fb, frontTop, wallH, fw } = g;
  const { doorX, doorY, doorW, doorH, winXs, winY, winW, winH, baseY, trim, wall, wallDark } = d;

  switch (b.kind) {
    case "bakery": {
      // 红白遮阳篷（门上方）
      const ay = doorY - 15;
      const aw = doorW + 12;
      const ax = doorX - 6;
      for (let i = 0; i < Math.ceil(aw / 8); i++) {
        const c = i % 2 ? "#f1e6cc" : "#b8543d";
        px(ctx, c, ax + i * 8, ay, Math.min(8, ax + aw - (ax + i * 8)), 7);
        px(ctx, c, ax + i * 8 + (i % 2 ? 1 : -1), ay + 7, Math.min(8, ax + aw - (ax + i * 8)), 3);
      }
      px(ctx, "rgba(20,12,8,0.35)", ax, ay + 10, aw, 2);
      // 面包窗台
      px(ctx, "#caa66a", winXs[0] + 3, winY + winH - 5, winW - 6, 4);
      px(ctx, "#e6cf9a", winXs[0] + 5, winY + winH - 6, 5, 3);
      break;
    }
    case "inn": {
      drawSign(ctx, doorX - 30, frontTop + 22, trim, "mug");
      drawBarrel(ctx, fx0 + 11, fb - 15);
      break;
    }
    case "workshop": {
      drawSign(ctx, doorX + doorW + 6, frontTop + 22, trim, "tools");
      // 木料堆
      for (let i = 0; i < 4; i++) {
        px(ctx, i % 2 ? "#9a6c3f" : "#875b34", fx0 + 10 + i * 2, baseY - 5 - i * 3, 16, 3);
        px(ctx, "#d1a36a", fx0 + 10 + i * 2, baseY - 5 - i * 3, 14, 1);
      }
      break;
    }
    case "herb_hut": {
      // 屋檐下吊挂的药草束
      for (let i = 0; i < 3; i++) {
        const hx = fx0 + 14 + i * 8;
        px(ctx, "#dbc487", hx + 2, frontTop + 9, 1, 4);
        px(ctx, i % 2 ? "#6d9a5e" : "#8a8f54", hx, frontTop + 13, 6, 7);
        px(ctx, "#d6c078", hx + 2, frontTop + 12, 2, 2);
      }
      // 窗边爬藤
      for (let i = 0; i < 4; i++) {
        px(ctx, "#5f8c54", winXs[1] + winW + 2 + (i % 2), winY - 2 + i * 5, 2, 6);
        px(ctx, "#7cab68", winXs[1] + winW + 1 + (i % 2), winY + 1 + i * 5, 2, 3);
      }
      break;
    }
    case "hall": {
      drawBanner(ctx, doorX - 16, frontTop + 19, trim, b.roofPalette.accent);
      drawBanner(ctx, doorX + doorW + 6, frontTop + 19, trim, b.roofPalette.accent);
      drawCrest(ctx, Math.round(g.doorCx), doorY - 18, trim, b.roofPalette.accent);
      break;
    }
    case "guild_hall": {
      drawBanner(ctx, doorX - 16, frontTop + 19, trim, b.roofPalette.accent);
      drawBanner(ctx, doorX + doorW + 6, frontTop + 19, trim, b.roofPalette.accent);
      drawCrest(ctx, Math.round(g.doorCx), doorY - 18, trim, b.roofPalette.accent);
      break;
    }
    case "outpost": {
      drawShield(ctx, Math.round(g.doorCx), doorY - 20, trim, b.roofPalette.accent);
      // 墙垛
      for (let i = 0; i < 4; i++) {
        px(ctx, wallDark, fx0 + 10 + i * 11, frontTop + 9, 6, 5);
        px(ctx, shade(wallDark, 0.2), fx0 + 10 + i * 11, frontTop + 9, 6, 1);
      }
      break;
    }
    case "storehouse": {
      // 货箱与麻袋
      px(ctx, "#7a5634", fx0 + 12, baseY - 11, 14, 11);
      px(ctx, "#a07647", fx0 + 13, baseY - 10, 12, 4);
      px(ctx, "#5e4126", fx0 + 13, baseY - 5, 12, 1);
      px(ctx, "#cdbb92", fx0 + 28, baseY - 9, 11, 9);
      px(ctx, "#e1d0aa", fx0 + 29, baseY - 8, 7, 3);
      px(ctx, "#7a5634", fx1 - 26, baseY - 11, 14, 11);
      px(ctx, "#a07647", fx1 - 25, baseY - 10, 12, 4);
      drawSign(ctx, doorX - 27, frontTop + 22, trim, "crate");
      break;
    }
    case "player_home": {
      // 门牌与花盆
      px(ctx, "#efe1bd", doorX - 17, doorY + 8, 10, 7);
      px(ctx, "#6d4a2c", doorX - 17, doorY + 8, 10, 1);
      px(ctx, "#6d4a2c", doorX - 17, doorY + 14, 10, 1);
      px(ctx, "#9d6c44", doorX - 5, baseY - 7, 7, 7);
      px(ctx, "#5c8c4c", doorX - 6, baseY - 12, 9, 5);
      px(ctx, "#e18a6d", doorX - 4, baseY - 13, 2, 2);
      px(ctx, "#f0cc70", doorX, baseY - 12, 2, 2);
      break;
    }
    default: {
      // 普通民居：小灯笼挂件与墙角石
      px(ctx, "#5b3d27", fx1 - 25, frontTop + 16, 3, 2);
      px(ctx, "#f2c65c", fx1 - 26, frontTop + 18, 5, 6);
      px(ctx, "#ffe59b", fx1 - 25, frontTop + 19, 2, 3);
      break;
    }
  }

  // 所有建筑共用的墙脚小植物（非阻挡）
  if (b.kind !== "workshop" && b.kind !== "storehouse") {
    px(ctx, "#4f7c46", fx0 + 7, baseY - 4, 2, 4);
    px(ctx, "#7aa562", fx0 + 8, baseY - 5, 2, 3);
    px(ctx, "#4f7c46", fx1 - 10, baseY - 3, 2, 3);
  }

  // 墙高富余时，顶部加一条木匾 / 装饰线
  if (wallH > 58 && (b.kind === "hall" || b.kind === "guild_hall" || b.kind === "inn")) {
    px(ctx, alpha(trim, 0.35), fx0 + 12, frontTop + 12, fw - 24, 2);
  }
}

function drawSign(ctx: CanvasRenderingContext2D, x: number, y: number, trim: string, icon: "mug" | "tools" | "crate"): void {
  px(ctx, shade(trim, -0.15), x - 1, y - 1, 22, 16);
  px(ctx, "#d9c291", x, y, 20, 14);
  px(ctx, "#b89d6b", x, y + 13, 20, 1);
  px(ctx, shade(trim, 0.1), x + 1, y, 18, 1);
  if (icon === "mug") {
    px(ctx, "#7c4e2b", x + 6, y + 4, 6, 7);
    px(ctx, "#e3c987", x + 7, y + 3, 4, 2);
    px(ctx, "#7c4e2b", x + 12, y + 5, 2, 4);
  } else if (icon === "tools") {
    px(ctx, "#5b4a3a", x + 5, y + 3, 2, 9);
    px(ctx, "#7c7f86", x + 3, y + 2, 6, 2);
    px(ctx, "#5b4a3a", x + 13, y + 3, 2, 9);
    px(ctx, "#9a9da3", x + 11, y + 2, 5, 2);
  } else {
    px(ctx, "#7c5633", x + 5, y + 4, 10, 7);
    px(ctx, "#a57a49", x + 6, y + 5, 8, 2);
    px(ctx, "#5f4025", x + 9, y + 4, 2, 7);
  }
  // 挂杆
  px(ctx, shade(trim, 0.2), x + 2, y - 2, 16, 2);
}

function drawBarrel(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  px(ctx, "#5e3e24", x, y, 12, 12);
  px(ctx, "#8b5f37", x + 1, y + 1, 10, 10);
  px(ctx, "#3f4a50", x, y + 2, 12, 2);
  px(ctx, "#3f4a50", x, y + 8, 12, 2);
  px(ctx, "#b08350", x + 2, y + 4, 2, 3);
}

function drawBanner(ctx: CanvasRenderingContext2D, x: number, y: number, trim: string, accent: string): void {
  px(ctx, shade(trim, 0.15), x - 2, y, 14, 2);
  px(ctx, accent, x, y + 2, 10, 20);
  px(ctx, shade(accent, 0.22), x + 1, y + 2, 2, 20);
  px(ctx, shade(accent, -0.25), x + 8, y + 2, 2, 20);
  // 燕尾
  px(ctx, shade(accent, -0.25), x + 4, y + 22, 2, 3);
  px(ctx, "rgba(255,246,220,0.75)", x + 3, y + 8, 4, 5);
  px(ctx, "rgba(255,246,220,0.55)", x + 4, y + 6, 2, 9);
}

function drawCrest(ctx: CanvasRenderingContext2D, cx: number, cy: number, trim: string, accent: string): void {
  px(ctx, shade(trim, -0.1), cx - 9, cy - 7, 18, 14);
  px(ctx, accent, cx - 7, cy - 5, 14, 10);
  px(ctx, shade(accent, 0.25), cx - 6, cy - 4, 12, 2);
  px(ctx, "#f5ecd2", cx - 2, cy - 3, 4, 6);
  px(ctx, "#f5ecd2", cx - 4, cy - 1, 8, 2);
}

function drawShield(ctx: CanvasRenderingContext2D, cx: number, cy: number, trim: string, accent: string): void {
  px(ctx, shade(trim, -0.1), cx - 8, cy - 7, 16, 11);
  px(ctx, shade(trim, -0.1), cx - 6, cy + 4, 12, 2);
  px(ctx, shade(trim, -0.1), cx - 3, cy + 6, 6, 2);
  px(ctx, accent, cx - 6, cy - 5, 12, 9);
  px(ctx, shade(accent, 0.25), cx - 5, cy - 4, 10, 2);
  px(ctx, "#f5ecd2", cx - 1, cy - 3, 2, 6);
  px(ctx, "#f5ecd2", cx - 3, cy - 1, 6, 2);
}

function drawDamage(ctx: CanvasRenderingContext2D, g: Geo): void {
  const { fx0, fb, fw, frontTop, wallH, doorCx } = g;
  // 墙面裂缝
  let x = fx0 + fw * 0.2;
  let y = frontTop + 18;
  for (let i = 0; i < 7; i++) {
    px(ctx, "rgba(42,30,20,0.55)", x, y, 2, 4);
    x += i % 2 ? 2 : -2;
    y += 4;
  }
  x = doorCx + 34;
  y = frontTop + 24;
  for (let i = 0; i < 6; i++) {
    px(ctx, "rgba(42,30,20,0.45)", x, y, 1, 4);
    x += i % 2 ? -2 : 2;
    y += 4;
  }
  // 熏黑
  px(ctx, "rgba(36,28,22,0.2)", fx0 + 12, frontTop + 12, 40, 14);
  px(ctx, "rgba(36,28,22,0.2)", fx0 + fw - 55, frontTop + 10, 42, 12);
  // 封窗木板
  px(ctx, "#8a613b", fx0 + fw * 0.25 - 6, frontTop + 28, 26, 3);
  px(ctx, "#a77a4b", fx0 + fw * 0.25 - 5, frontTop + 28, 24, 1);
}

// ───────────────────────── 施工中（s0..s3）─────────────────────────

function drawConstruction(ctx: CanvasRenderingContext2D, cw: number, ch: number, b: BuildingDef, stage: number): void {
  const g = geoOf(b);
  const { fx0, fy0, fx1, fb, fw, fh, cx } = g;
  const pal = b.roofPalette;
  const st = Math.max(0, Math.min(3, stage));

  // 地基（中性石基，不画室内地板）
  px(ctx, "rgba(18,14,9,0.2)", fx0 - 4, fb - 2, fw + 12, 7);
  px(ctx, "#8a8376", fx0, fy0 + fh * 0.45, fw, fh * 0.55);
  px(ctx, "#a39b8b", fx0, fy0 + fh * 0.45, fw, 3);
  for (let y = fy0 + fh * 0.45 + 4; y < fb - 2; y += 8) {
    px(ctx, "rgba(60,54,45,0.3)", fx0, y, fw, 1);
    for (let x = fx0 + ((Math.floor((y - fy0) / 8) % 2) * 9); x < fx1; x += 18) {
      px(ctx, "rgba(60,54,45,0.26)", x, y, 1, 7);
    }
  }
  // 围挡木桩
  const railY = fy0 + fh * 0.45;
  for (let x = fx0 + 4; x <= fx1 - 4; x += 28) {
    px(ctx, "#7a5a36", x, railY - 10, 3, 14);
    px(ctx, "#a17c4d", x, railY - 10, 1, 14);
  }
  px(ctx, "#8d6a3e", fx0, railY - 6, fw, 2);
  px(ctx, "#6f5231", fx0, railY - 4, fw, 1);

  // 主墙体高度随阶段升高
  const baseY = fy0 + fh * 0.5;
  const heights = [0, 26, 50, 70];
  const wallH = Math.min(g.wallH, heights[st]);
  if (wallH > 0) {
    const wy = baseY + fh * 0.25 - wallH;
    px(ctx, pal.wallDark, fx0 + 6, wy, fw - 12, wallH);
    px(ctx, pal.wall, fx0 + 8, wy, fw - 16, Math.max(0, wallH - 4));
    px(ctx, "rgba(26,18,12,0.35)", fx0 + 6, wy, fw - 12, 4);
    // 木构架
    for (let x = fx0 + 12; x < fx1 - 8; x += 30) {
      px(ctx, pal.trim, x, wy, 3, wallH);
    }
    px(ctx, pal.trim, fx0 + 6, wy + Math.min(14, wallH - 2), fw - 12, 3);
    // 门洞
    if (st >= 2) {
      const dw = 44;
      px(ctx, "#4a3a2b", cx - dw / 2, baseY + fh * 0.25 - Math.min(44, wallH - 8), dw, Math.min(44, wallH - 8));
    }
  }
  if (st >= 3) {
    // 接近封顶：画出部分梯形屋顶
    const eaveY = baseY + fh * 0.25 - wallH + 4;
    const backY = fy0 + 4;
    const ridgeY = Math.round(backY + (eaveY - backY) * 0.4);
    poly(ctx, [[fx0 - 6, backY], [fx1 + 6, backY], [fx1 + 10, eaveY], [fx0 - 10, eaveY]], pal.roof);
    poly(ctx, [[fx0 + fw * 0.25, ridgeY], [fx0 + fw * 0.75, ridgeY], [fx1 + 10, eaveY], [fx0 - 10, eaveY]], alpha(pal.roof, 0.45));
    px(ctx, pal.roofDark, fx0 - 10, eaveY, fw + 20, 5);
    px(ctx, shade(pal.roof, 0.25), fx0 + fw * 0.25, ridgeY - 3, fw * 0.5, 3);
    // 未铺完的缺口
    px(ctx, "#6a4b31", fx1 - 70, ridgeY + 14, 30, 12);
    px(ctx, "#8c633e", fx1 - 68, ridgeY + 16, 26, 2);
  }
  // 脚手架
  for (const sx of [fx0 + 14, fx1 - 18]) {
    px(ctx, "#6e4e2f", sx, fy0 + fh * 0.2, 3, fh * 0.78);
    px(ctx, "#9d7849", sx, fy0 + fh * 0.2, 1, fh * 0.78);
    for (let y = fy0 + fh * 0.28; y < fb - 8; y += 34) {
      px(ctx, "#7f5d38", sx - 8, y, 19, 3);
      px(ctx, "#b08a58", sx - 8, y, 19, 1);
    }
  }
  // 建材堆与告示木牌
  px(ctx, "#8d6a40", fx0 + 6, fb - 16, 22, 5);
  px(ctx, "#6e4f2e", fx0 + 6, fb - 11, 4, 11);
  px(ctx, "#6e4f2e", fx0 + 24, fb - 11, 4, 11);
  px(ctx, "#7e5c3a", fx1 - 36, fb - 12, 14, 12);
  px(ctx, "#a37b4b", fx1 - 35, fb - 11, 12, 3);
  const signX = mx(fx0, fx1);
  px(ctx, "#e5d4a8", signX, fy0 + fh * 0.42, 28, 14);
  px(ctx, "#6b4a2c", signX, fy0 + fh * 0.42 - 9, 2, 10);
  px(ctx, "#8a633d", signX + 4, fy0 + fh * 0.42 + 4, 8, 2);
  px(ctx, "#8a633d", signX + 15, fy0 + fh * 0.42 + 7, 8, 2);
  void cw;
  void ch;
}

function mx(_a: number, b: number): number {
  return Math.round(b - 44);
}

// ───────────────────────── 室内箱庭（box / open）─────────────────────────

function drawInterior(ctx: CanvasRenderingContext2D, cw: number, ch: number, b: BuildingDef, variant: InteriorVariant): void {
  const g = geoOf(b);
  const pal = b.roofPalette;
  const open = variant === "open";
  const { fx0, fy0, fx1, fb, fw, fh } = g;
  const T = open ? 6 : 12; // 后墙/侧墙厚
  const S = open ? 6 : 12;
  const B = open ? 6 : 10; // 前墙厚
  const x0 = fx0 + S;
  const y0 = fy0 + T;
  const x1 = fx1 - S;
  const y1 = fb - B;

  if (open) drawEaveRing(ctx, b, g);

  // 外部落影 / 轮廓
  if (open) {
    px(ctx, "rgba(18,14,9,0.24)", fx0 - 8, fb + 4, fw + 22, 8);
  } else {
    px(ctx, "rgba(18,14,9,0.26)", fx0 + 3, fb - 1, fw + 2, 7);
    px(ctx, "rgba(18,14,9,0.14)", fx0 + 6, fb + 5, fw + 4, 4);
  }

  // 地板
  drawFloor(ctx, b, x0, y0, x1, y1);
  // 室内暖光（如果有炉灶/壁炉/烤炉）
  const fire = b.furniture.find((f) => f.kind === "stove" || f.kind === "fireplace" || f.kind === "oven");
  if (fire) {
    const gx = fx0 + (fire.lx + fire.w / 2) * TILE;
    const gy = fy0 + (fire.ly + fire.h / 2) * TILE;
    const grad = ctx.createRadialGradient(gx, gy, 4, gx, gy, 86);
    grad.addColorStop(0, "rgba(255,188,96,0.24)");
    grad.addColorStop(0.55, "rgba(255,170,80,0.08)");
    grad.addColorStop(1, "rgba(255,170,80,0)");
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.fillStyle = grad;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.restore();
  }

  // 墙脚内阴影
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, x1 - x0, y1 - y0);
  ctx.clip();
  px(ctx, "rgba(26,17,10,0.34)", x0, y0, x1 - x0, 6);
  px(ctx, "rgba(26,17,10,0.26)", x0, y0, 4, y1 - y0);
  px(ctx, "rgba(26,17,10,0.22)", x1 - 4, y0, 4, y1 - y0);
  px(ctx, "rgba(26,17,10,0.12)", x0, y0, x1 - x0, 11);
  px(ctx, "rgba(26,17,10,0.18)", x0, y1 - 5, x1 - x0, 5);
  ctx.restore();

  // 墙体
  const wallTop = shade(pal.wall, 0.06);
  const wallSide = shade(pal.wallDark, 0.08);
  const wallDark = shade(pal.wallDark, -0.12);
  const trim = pal.trim;
  // 后墙
  px(ctx, wallTop, fx0, fy0, fw, T);
  px(ctx, shade(pal.wall, 0.28), fx0, fy0, fw, 2);
  px(ctx, shade(pal.wallDark, 0.16), fx0, fy0 + T - 2, fw, 2);
  // 左 / 右墙
  px(ctx, wallSide, fx0, fy0, S, fh);
  px(ctx, shade(pal.wall, 0.2), fx0, fy0, 2, fh);
  px(ctx, wallDark, fx1 - S, fy0, S, fh);
  px(ctx, shade(pal.wallDark, 0), fx1 - 2, fy0, 2, fh);
  px(ctx, shade(pal.wallDark, -0.2), fx1 - S, fy0, 1, fh);
  // 外墙边线
  px(ctx, shade(trim, -0.1), fx0, fy0, fw, 1);
  px(ctx, shade(trim, -0.1), fx0, fy0, 1, fh);
  px(ctx, shade(trim, -0.1), fx1 - 1, fy0, 1, fh);

  // 内角立柱与踢脚线
  const post = shade(trim, 0.08);
  px(ctx, post, x0 - 2, y0 - 2, 3, 10);
  px(ctx, post, x1 - 1, y0 - 2, 3, 10);
  px(ctx, shade(trim, 0.2), x0 - 2, y0 - 2, 3, 1);
  px(ctx, shade(trim, 0.2), x1 - 1, y0 - 2, 3, 1);
  px(ctx, alpha(trim, 0.75), x0, y0, x1 - x0, 2);
  // 左右踢脚
  px(ctx, alpha(trim, 0.6), x0, y0, 2, y1 - y0);
  px(ctx, alpha(trim, 0.6), x1 - 2, y0, 2, y1 - y0);
  // 后墙装饰（小窗 / 挂画）
  if (!open) {
    drawWallArt(ctx, x0, y0, x1 - x0, T, trim);
  } else {
    px(ctx, alpha(trim, 0.5), x0 + 10, fy0 + 2, 12, 2);
    px(ctx, alpha(trim, 0.5), x1 - 22, fy0 + 2, 12, 2);
  }

  // 前墙（留出 2 格门洞）+ 门槛
  const dx0 = fx0 + b.doorX * TILE;
  const dx1 = dx0 + 2 * TILE;
  const fy = fb - B;
  const frontCol = shade(pal.wall, -0.04);
  const frontLight = shade(pal.wall, 0.18);
  for (const seg of [
    [fx0, dx0],
    [dx1, fx1],
  ] as [number, number][]) {
    const x = seg[0];
    const w = seg[1] - seg[0];
    if (w <= 0) continue;
    px(ctx, frontCol, x, fy, w, B);
    px(ctx, frontLight, x, fy, w, 2);
    px(ctx, "rgba(20,14,9,0.4)", x, fy + 2, w, 1);
    px(ctx, shade(pal.wallDark, -0.18), x, fb - 2, w, 2);
    if (!open && B >= 8) {
      // 前墙内侧木饰线
      for (let lx = x + 9; lx < seg[1] - 3; lx += 14) {
        px(ctx, alpha(trim, 0.28), lx, fy + 4, 1, B - 6);
      }
    }
  }
  // 门洞两侧门框
  px(ctx, shade(trim, 0.12), dx0 - 3, fy, 3, B);
  px(ctx, shade(trim, 0.12), dx1, fy, 3, B);
  px(ctx, shade(trim, 0.3), dx0 - 3, fy, 3, 1);
  px(ctx, shade(trim, 0.3), dx1, fy, 3, 1);
  // 门槛石
  px(ctx, "#a79d8a", dx0 + 2, fy + 1, dx1 - dx0 - 4, B - 1);
  px(ctx, "#c9bea9", dx0 + 3, fy + 1, dx1 - dx0 - 6, 2);
  px(ctx, "rgba(58,50,40,0.42)", dx0 + 2, fb - 2, dx1 - dx0 - 4, 1);
  px(ctx, shade(trim, -0.2), dx0, fy, 1, B);
  px(ctx, shade(trim, -0.2), dx1 - 1, fy, 1, B);

  // 角落小盆栽
  drawPotPlant(ctx, x0 + 4, y1 - 4);

  void cw;
  void ch;
}

function drawEaveRing(ctx: CanvasRenderingContext2D, b: BuildingDef, g: Geo): void {
  const pal = b.roofPalette;
  const { fx0, fy0, fx1, fb, fw, fh } = g;
  const R = 8;
  const rx = fx0 - R;
  const ry = fy0 - R;
  const rw = fw + R * 2;
  const rh = fh + R * 2;
  // 外沿阴影
  px(ctx, "rgba(16,12,8,0.3)", rx - 2, ry - 2, rw + 6, rh + 8);
  // 屋檐环（赤陶瓦色）
  const eave = shade(pal.roof, -0.08);
  px(ctx, eave, rx, ry, rw, rh);
  // 四角切圆角，读起来像围屋一圈的屋檐
  px(ctx, "rgba(0,0,0,0)", rx, ry, 3, 3);
  ctx.clearRect(rx, ry, 3, 3);
  ctx.clearRect(rx + rw - 3, ry, 3, 3);
  ctx.clearRect(rx, ry + rh - 3, 3, 3);
  ctx.clearRect(rx + rw - 3, ry + rh - 3, 3, 3);
  // 高光与暗边
  px(ctx, shade(pal.roof, 0.24), rx + 3, ry, rw - 6, 2);
  px(ctx, shade(pal.roof, -0.26), rx, ry + rh - 3, rw, 3);
  px(ctx, shade(pal.roof, -0.22), rx, ry + 3, 2, rh - 6);
  px(ctx, shade(pal.roof, -0.3), rx + rw - 2, ry + 3, 2, rh - 6);
  // 瓦片刻痕
  for (let x = rx + 6; x < rx + rw - 6; x += 10) {
    px(ctx, shade(pal.roof, -0.3), x, ry + 2, 1, 3);
    px(ctx, shade(pal.roof, 0.16), x + 4, ry + 1, 4, 1);
    px(ctx, shade(pal.roof, -0.3), x, ry + rh - 5, 1, 3);
  }
  for (let y = ry + 6; y < ry + rh - 6; y += 10) {
    px(ctx, shade(pal.roof, -0.3), rx + 2, y, 3, 1);
    px(ctx, shade(pal.roof, -0.3), rx + rw - 5, y, 3, 1);
  }
  // 内圈暗槽（屋檐压在房间上的投影）
  px(ctx, "rgba(18,12,8,0.42)", fx0 - 1, fy0 - 1, fw + 2, 3);
  px(ctx, "rgba(18,12,8,0.34)", fx0 - 1, fy0 - 1, 3, fh + 2);
  px(ctx, "rgba(18,12,8,0.34)", fx1 - 2, fy0 - 1, 3, fh + 2);
}

function drawWallArt(ctx: CanvasRenderingContext2D, x0: number, y0: number, iw: number, T: number, trim: string): void {
  const artY = y0 + 3;
  const artH = Math.max(4, T - 7);
  // 左挂画
  const p1 = x0 + Math.round(iw * 0.16);
  px(ctx, shade(trim, -0.12), p1, artY, 16, artH);
  px(ctx, "#86a378", p1 + 1, artY + 1, 14, Math.max(2, artH - 2));
  px(ctx, "#e9c66e", p1 + 4, artY + 1, 3, Math.min(3, artH - 2));
  px(ctx, "#a8c495", p1 + 1, artY + Math.max(1, artH - 3), 14, 2);
  // 右小窗（夜里像透进月光）
  const p2 = x0 + Math.round(iw * 0.72);
  px(ctx, shade(trim, 0.06), p2, artY, 18, artH);
  px(ctx, "#8eb3c7", p2 + 1, artY + 1, 16, Math.max(2, artH - 2));
  px(ctx, "#c5e0eb", p2 + 2, artY + 1, 5, 1);
  px(ctx, shade(trim, 0.06), p2 + 8, artY + 1, 2, Math.max(2, artH - 2));
  // 中央小盾饰
  const p3 = x0 + Math.round(iw * 0.46);
  px(ctx, shade(trim, 0.18), p3, artY + 1, 8, Math.max(3, artH - 2));
  px(ctx, "#e6c270", p3 + 2, artY + 2, 4, Math.max(1, artH - 4));
}

function drawFloor(ctx: CanvasRenderingContext2D, b: BuildingDef, x0: number, y0: number, x1: number, y1: number): void {
  const w = x1 - x0;
  const h = y1 - y0;
  const seed = b.x * 17 + b.y * 31 + b.w * 7;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, w, h);
  ctx.clip();
  if (b.floor === "wood") {
    px(ctx, "#a87341", x0, y0, w, h);
    let row = 0;
    for (let y = y0; y < y1; y += 8, row++) {
      px(ctx, row % 2 ? "#b07a46" : "#a36f3d", x0, y, w, 8);
      px(ctx, "rgba(86,54,28,0.46)", x0, y + 7, w, 1);
      px(ctx, "rgba(255,224,176,0.1)", x0, y + 1, w, 1);
      const off = row % 2 ? 14 : 0;
      for (let x = x0 + off + 18; x < x1; x += 32) {
        px(ctx, "rgba(86,54,28,0.3)", x, y, 1, 7);
      }
    }
    // 木节
    for (let i = 0; i < 8; i++) {
      const nx = x0 + 10 + hash(i + seed) * Math.max(1, w - 20);
      const ny = y0 + 4 + Math.floor(hash(i + 11 + seed) * (h / 8)) * 8;
      px(ctx, "rgba(92,58,30,0.35)", nx, ny + 2, 4, 2);
    }
  } else if (b.floor === "tile") {
    for (let gy = 0, y = y0; y < y1; y += 16, gy++) {
      for (let gx = 0, x = x0; x < x1; x += 16, gx++) {
        px(ctx, (gx + gy) % 2 ? "#d9d0b8" : "#c9bea4", x, y, 16, 16);
        px(ctx, "#ebe3cf", x, y, 16, 1);
        px(ctx, "#9e927b", x, y + 15, 16, 1);
        px(ctx, "#b3a78f", x + 15, y, 1, 16);
        if ((gx * 3 + gy * 5) % 7 === 0) px(ctx, "#b7a98c", x + 3, y + 3, 4, 4);
      }
    }
  } else if (b.floor === "stone") {
    px(ctx, "#93928c", x0, y0, w, h);
    let row = 0;
    for (let y = y0; y < y1; y += 14, row++) {
      const off = row % 2 ? 10 : 0;
      for (let x = x0 - off; x < x1; x += 22) {
        const v = hash(x * 0.13 + y * 0.29 + seed);
        px(ctx, v > 0.6 ? "#9c9b94" : v > 0.3 ? "#8f8e88" : "#888780", x + 1, y, 21, 13);
        px(ctx, "rgba(226,224,212,0.25)", x + 1, y, 21, 1);
        px(ctx, "rgba(48,46,42,0.4)", x, y + 13, 22, 1);
        px(ctx, "rgba(48,46,42,0.32)", x, y, 1, 14);
        if (v > 0.82) px(ctx, "rgba(56,54,50,0.28)", x + 7, y + 5, 7, 2);
      }
    }
  } else {
    px(ctx, "#9b7b57", x0, y0, w, h);
    for (let i = 0; i < 90; i++) {
      const sx = x0 + hash(i + seed) * w;
      const sy = y0 + hash(i + 37 + seed) * h;
      px(ctx, i % 3 === 0 ? "#8e6f4d" : i % 3 === 1 ? "#a88862" : "#90714f", sx, sy, 2, 1);
    }
    for (let i = 0; i < 5; i++) {
      const sx = x0 + hash(i + 71 + seed) * Math.max(1, w - 30);
      const sy = y0 + hash(i + 97 + seed) * Math.max(1, h - 10);
      px(ctx, "rgba(92,72,50,0.32)", sx, sy, 18, 2);
    }
  }
  ctx.restore();
}

function drawPotPlant(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  px(ctx, "rgba(18,12,8,0.25)", x + 1, y + 7, 10, 2);
  px(ctx, "#9a5c3d", x, y, 9, 7);
  px(ctx, "#c07a52", x + 1, y + 1, 7, 2);
  px(ctx, "#7b4630", x, y + 6, 9, 1);
  px(ctx, "#4d7d45", x + 1, y - 4, 3, 5);
  px(ctx, "#6d9d5b", x + 4, y - 6, 4, 7);
  px(ctx, "#84b26c", x + 5, y - 7, 2, 3);
  px(ctx, "#e4a072", x + 5, y - 6, 2, 2);
}