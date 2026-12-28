import Phaser from "phaser";
import { TILE_ID } from "../sim/worldgen";

type Ctx = CanvasRenderingContext2D;

function px(ctx: Ctx, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function hash01(x: number, y: number, seed = 1): number {
  let n = (x * 374761393 + y * 668265263 + seed * 69069) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

export function makeTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: Ctx, w: number, h: number) => void): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.imageSmoothingEnabled = false;
  draw(ctx, w, h);
  tex.refresh();
}

function speckle(ctx: Ctx, ox: number, oy: number, base: string, colors: string[], count: number, seed: number): void {
  px(ctx, ox, oy, 32, 32, base);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(hash01(i, 1, seed) * 32);
    const y = Math.floor(hash01(i, 2, seed) * 32);
    const c = colors[Math.floor(hash01(i, 3, seed) * colors.length)];
    const s = hash01(i, 4, seed) > 0.72 ? 2 : 1;
    px(ctx, ox + x, oy + y, s, s, c);
  }
}

function grassBlades(ctx: Ctx, ox: number, oy: number, color: string, seed: number, count = 7): void {
  for (let i = 0; i < count; i++) {
    const x = Math.floor(hash01(i, 11, seed) * 28) + 1;
    const y = Math.floor(hash01(i, 12, seed) * 25) + 4;
    px(ctx, ox + x, oy + y, 1, 3, color);
    px(ctx, ox + x + 1, oy + y + 1, 1, 2, color);
  }
}

function drawTerrainTile(ctx: Ctx, id: number, ox: number, oy: number): void {
  const s = id + 7;
  switch (id) {
    case TILE_ID.GRASS:
      speckle(ctx, ox, oy, "#6fa84a", ["#7cb556", "#639a41", "#75ad4d", "#5c923b"], 46, s);
      grassBlades(ctx, ox, oy, "#568d39", s, 5);
      break;
    case TILE_ID.GRASS2:
      speckle(ctx, ox, oy, "#69a146", ["#76ae50", "#5f963e", "#7fb85a"], 42, s);
      grassBlades(ctx, ox, oy, "#4f8734", s, 6);
      break;
    case TILE_ID.GRASS3:
      speckle(ctx, ox, oy, "#649b43", ["#70a84b", "#5a903b", "#78b052"], 44, s);
      grassBlades(ctx, ox, oy, "#4a7f31", s, 5);
      break;
    case TILE_ID.FLOWERS: {
      speckle(ctx, ox, oy, "#6da74a", ["#78b154", "#629a41"], 30, s);
      grassBlades(ctx, ox, oy, "#558c38", s, 5);
      const cols = ["#f4e9a5", "#f2a5b8", "#f7f3e3", "#f0c95a", "#c7b3ef"];
      for (let i = 0; i < 4; i++) {
        const fx = ox + 3 + Math.floor(hash01(i, 31, s) * 25);
        const fy = oy + 4 + Math.floor(hash01(i, 32, s) * 23);
        px(ctx, fx, fy, 1, 3, "#3f7330");
        px(ctx, fx - 1, fy - 2, 3, 2, cols[(i + s) % cols.length]);
        px(ctx, fx, fy - 3, 1, 1, "#fff6c9");
      }
      break;
    }
    case TILE_ID.FOREST:
      speckle(ctx, ox, oy, "#4f7b3d", ["#446e35", "#5e8a45", "#3f6631", "#6b8f47"], 48, s);
      grassBlades(ctx, ox, oy, "#3b5f2e", s, 6);
      for (let i = 0; i < 3; i++) {
        const x = ox + 3 + Math.floor(hash01(i, 41, s) * 24);
        const y = oy + 4 + Math.floor(hash01(i, 42, s) * 22);
        px(ctx, x, y, 3, 2, i % 2 ? "#8a6a3c" : "#7a5a33");
      }
      break;
    case TILE_ID.DARK_GRASS:
      speckle(ctx, ox, oy, "#568740", ["#4c7b38", "#629447", "#447131"], 44, s);
      grassBlades(ctx, ox, oy, "#3f6b2f", s, 6);
      break;
    case TILE_ID.DRY:
      speckle(ctx, ox, oy, "#b1a05d", ["#bdaa66", "#a39352", "#c7b370"], 38, s);
      grassBlades(ctx, ox, oy, "#97884b", s, 5);
      break;
    case TILE_ID.DIRT:
      speckle(ctx, ox, oy, "#9d754d", ["#ad8459", "#8d6741", "#b48f63"], 40, s);
      break;
    case TILE_ID.ROAD:
      speckle(ctx, ox, oy, "#c3a16c", ["#d0ae78", "#b6925d", "#d9bb86", "#aa8652"], 40, s);
      px(ctx, ox, oy + 4, 32, 1, "#b18e5b");
      px(ctx, ox, oy + 26, 32, 1, "#b18e5b");
      for (let i = 0; i < 4; i++) px(ctx, ox + (i * 9 + 3), oy + 12 + ((i * 5) % 9), 3, 2, "#e0c391");
      break;
    case TILE_ID.PLAZA:
      speckle(ctx, ox, oy, "#c5b18a", ["#cfbc95", "#b8a37c"], 20, s);
      px(ctx, ox, oy, 32, 1, "#a28e6b");
      px(ctx, ox, oy, 1, 32, "#a28e6b");
      px(ctx, ox + 15, oy, 1, 32, "#b7a37d");
      px(ctx, ox, oy + 15, 32, 1, "#b7a37d");
      px(ctx, ox + 3, oy + 4, 9, 8, "#cdb992");
      px(ctx, ox + 18, oy + 18, 11, 10, "#bca880");
      break;
    case TILE_ID.COBBLE: {
      speckle(ctx, ox, oy, "#8f8c85", ["#9a978f", "#83807a"], 12, s);
      for (let gy = 0; gy < 4; gy++) {
        for (let gx = 0; gx < 4; gx++) {
          const rx = ox + gx * 8 + (gy % 2) * 3;
          const ry = oy + gy * 8 + 1;
          const shade = ["#a5a199", "#98948c", "#8e8a82"][Math.floor(hash01(gx, gy, s) * 3)];
          px(ctx, rx + 1, ry + 1, 5, 5, shade);
          px(ctx, rx + 1, ry + 1, 4, 1, "#b0aca4");
          px(ctx, rx + 1, ry + 5, 5, 1, "#77746e");
        }
      }
      break;
    }
    case TILE_ID.SAND:
      speckle(ctx, ox, oy, "#d8c88f", ["#e2d39c", "#cdbb80", "#e8dba8"], 46, s);
      for (let i = 0; i < 3; i++) {
        const wy = oy + 6 + i * 9;
        px(ctx, ox + 2 + i * 3, wy, 12, 1, "#c4b075");
        px(ctx, ox + 20 - i * 2, wy + 4, 8, 1, "#c4b075");
      }
      break;
    case TILE_ID.WATER0:
    case TILE_ID.WATER1:
    case TILE_ID.WATER2:
    case TILE_ID.WATER3: {
      const f = id - TILE_ID.WATER0;
      const base = ["#3c82b4", "#3a7fb0", "#3f86b8", "#3b80b2"][f];
      speckle(ctx, ox, oy, base, ["#4b93c4", "#3577a7", "#5aa2cf", "#2f6e9e"], 34, s + f);
      // 波纹随帧错位，形成流动感
      for (let i = 0; i < 4; i++) {
        const wy = oy + 4 + i * 8;
        const shift = ((f * 5 + i * 7) % 32);
        const wx = ox + shift;
        px(ctx, wx, wy, 9, 1, "#8ec8e6");
        if (wx + 12 < ox + 32) px(ctx, wx + 12, wy, 5, 1, "#6cb2d8");
        if (wx > ox + 8) px(ctx, ox + 2, wy + 3, 6, 1, "#3273a2");
      }
      px(ctx, ox, oy, 1, 32, "#3677a5");
      px(ctx, ox, oy, 32, 1, "#3677a5");
      break;
    }
    case TILE_ID.MARSH:
      speckle(ctx, ox, oy, "#5c7a55", ["#688760", "#4f6c4b", "#6f8a66", "#4a6a66"], 40, s);
      for (let i = 0; i < 4; i++) {
        const x = ox + 4 + i * 7;
        px(ctx, x, oy + 14 + (i % 2) * 5, 1, 9, "#3f5a3b");
        px(ctx, x + 2, oy + 18 + (i % 2) * 4, 1, 7, "#466343");
        px(ctx, x, oy + 12 + (i % 2) * 5, 2, 3, "#7b6a42");
      }
      px(ctx, ox + 16, oy + 24, 12, 4, "#4c7580");
      px(ctx, ox + 19, oy + 25, 6, 1, "#7ca7ae");
      break;
    case TILE_ID.ROCK:
      speckle(ctx, ox, oy, "#7c7e84", ["#878a90", "#707277", "#92949a"], 30, s);
      for (let i = 0; i < 3; i++) {
        const x = ox + 3 + i * 9;
        const y = oy + 6 + ((i * 7) % 14);
        px(ctx, x, y, 8, 7, "#8b8d93");
        px(ctx, x + 1, y + 1, 6, 2, "#9b9da2");
        px(ctx, x, y + 6, 8, 2, "#66686d");
      }
      break;
    case TILE_ID.ROCK_DARK:
      speckle(ctx, ox, oy, "#5e6067", ["#6a6c73", "#53555b", "#74767d"], 32, s);
      for (let i = 0; i < 3; i++) {
        const x = ox + 4 + i * 8;
        const y = oy + 5 + ((i * 9) % 15);
        px(ctx, x, y, 9, 9, "#64666d");
        px(ctx, x + 1, y + 1, 5, 2, "#7a7c83");
        px(ctx, x, y + 8, 9, 2, "#484a50");
      }
      break;
    case TILE_ID.MOUNTAIN:
      speckle(ctx, ox, oy, "#6c6e77", ["#777a83", "#5f616a", "#83858e"], 34, s);
      // 山体棱线 + 雪帽
      ctx.beginPath();
      ctx.moveTo(ox + 16, oy + 2);
      ctx.lineTo(ox + 30, oy + 26);
      ctx.lineTo(ox + 2, oy + 26);
      ctx.closePath();
      ctx.fillStyle = "#7b7e88";
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(ox + 16, oy + 2);
      ctx.lineTo(ox + 22, oy + 13);
      ctx.lineTo(ox + 10, oy + 13);
      ctx.closePath();
      ctx.fillStyle = "#e9eef4";
      ctx.fill();
      px(ctx, ox + 16, oy + 12, 2, 15, "#5d606a");
      px(ctx, ox + 8, oy + 26, 16, 3, "#4c4e57");
      break;
    case TILE_ID.PASS:
      speckle(ctx, ox, oy, "#9a917d", ["#a69d89", "#8b8270", "#b1a792"], 38, s);
      px(ctx, ox + 4, oy + 22, 10, 2, "#807765");
      px(ctx, ox + 18, oy + 8, 9, 2, "#807765");
      px(ctx, ox + 14, oy + 15, 5, 1, "#c0b7a0");
      break;
    case TILE_ID.SNOW:
      speckle(ctx, ox, oy, "#e7eef3", ["#f4f8fb", "#d7e2ea", "#cddbe6"], 40, s);
      px(ctx, ox + 3, oy + 8, 6, 1, "#c6d5e0");
      px(ctx, ox + 20, oy + 22, 8, 1, "#c6d5e0");
      break;
    case TILE_ID.WOOD: {
      px(ctx, ox, oy, 32, 32, "#9c6f42");
      for (let i = 0; i < 4; i++) {
        const y = oy + i * 8;
        px(ctx, ox, y, 32, 1, "#6f4b2c");
        px(ctx, ox, y + 1, 32, 2, i % 2 ? "#a87a4b" : "#966a3e");
        px(ctx, ox + (i % 2) * 14 + 4, y + 1, 1, 7, "#7a5333");
        px(ctx, ox + 10 + i * 6, y + 4, 4, 1, "#7d5836");
      }
      break;
    }
    case TILE_ID.TILE_FLOOR:
      for (let gy = 0; gy < 2; gy++) {
        for (let gx = 0; gx < 2; gx++) {
          px(ctx, ox + gx * 16, oy + gy * 16, 16, 16, (gx + gy) % 2 ? "#d5cfba" : "#c4bea9");
          px(ctx, ox + gx * 16, oy + gy * 16, 16, 1, "#e4dfcd");
          px(ctx, ox + gx * 16, oy + gy * 16 + 15, 16, 1, "#a9a38f");
          px(ctx, ox + gx * 16 + 15, oy + gy * 16, 1, 16, "#aaa490");
        }
      }
      break;
    case TILE_ID.STONE:
      speckle(ctx, ox, oy, "#8a8c90", ["#94969a", "#7f8185"], 16, s);
      px(ctx, ox, oy + 10, 32, 1, "#6f7175");
      px(ctx, ox, oy + 21, 32, 1, "#6f7175");
      px(ctx, ox + 9, oy, 1, 10, "#6f7175");
      px(ctx, ox + 21, oy + 11, 1, 10, "#6f7175");
      px(ctx, ox + 6, oy + 22, 1, 10, "#6f7175");
      px(ctx, ox + 25, oy + 22, 1, 10, "#6f7175");
      break;
    case TILE_ID.EARTH:
      speckle(ctx, ox, oy, "#947858", ["#9f8363", "#886d4e", "#a48a6a"], 44, s);
      px(ctx, ox + 6, oy + 22, 9, 2, "#7e6548");
      px(ctx, ox + 20, oy + 9, 6, 2, "#7e6548");
      break;
    case TILE_ID.BRIDGE: {
      px(ctx, ox, oy, 32, 32, "#a87844");
      for (let i = 0; i < 4; i++) {
        const y = oy + i * 8;
        px(ctx, ox, y, 32, 1, "#6e4a29");
        px(ctx, ox, y + 1, 32, 2, i % 2 ? "#b98a54" : "#a57642");
        px(ctx, ox + (i % 3) * 11 + 3, y + 3, 1, 5, "#704b2a");
      }
      px(ctx, ox, oy, 32, 2, "#8e6338");
      break;
    }
    case TILE_ID.MUD: {
      speckle(ctx, ox, oy, "#6f5c43", ["#7d6a4e", "#61503a", "#877458"], 36, s);
      ctx.beginPath();
      ctx.ellipse(ox + 10, oy + 19, 8, 4, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#6d8893";
      ctx.fill();
      px(ctx, ox + 5, oy + 17, 8, 1, "#95b0ba");
      ctx.beginPath();
      ctx.ellipse(ox + 24, oy + 8, 5, 3, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#6d8893";
      ctx.fill();
      break;
    }
    case TILE_ID.FARM:
      speckle(ctx, ox, oy, "#6e4c31", ["#775435", "#644329", "#805c3e"], 30, s);
      for (let i = 0; i < 4; i++) {
        const y = oy + 3 + i * 8;
        px(ctx, ox, y, 32, 2, "#5a3d27");
        px(ctx, ox, y + 2, 32, 1, "#86623f");
      }
      break;
    case TILE_ID.SCORCH:
      speckle(ctx, ox, oy, "#3c3530", ["#48403a", "#302a26", "#544a40"], 36, s);
      px(ctx, ox + 6, oy + 8, 3, 1, "#d8813a");
      px(ctx, ox + 20, oy + 19, 2, 1, "#e6a04a");
      px(ctx, ox + 12, oy + 25, 2, 1, "#a9582c");
      px(ctx, ox + 4, oy + 20, 7, 1, "#2a2522");
      break;
    case TILE_ID.CRACK:
      speckle(ctx, ox, oy, "#c3a766", ["#cdb273", "#b99c5b", "#d5bc7e"], 30, s);
      ctx.strokeStyle = "#7e6744";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ox + 5, oy + 4);
      ctx.lineTo(ox + 14, oy + 13);
      ctx.lineTo(ox + 10, oy + 22);
      ctx.lineTo(ox + 19, oy + 29);
      ctx.moveTo(ox + 14, oy + 13);
      ctx.lineTo(ox + 26, oy + 10);
      ctx.moveTo(ox + 10, oy + 22);
      ctx.lineTo(ox + 3, oy + 27);
      ctx.stroke();
      break;
    case TILE_ID.SNOW_GRASS:
      speckle(ctx, ox, oy, "#93a88c", ["#a4b89b", "#859a7f", "#e3ebea", "#d2dfe0"], 46, s);
      grassBlades(ctx, ox, oy, "#728a6e", s, 4);
      break;
    default:
      speckle(ctx, ox, oy, "#6fa84a", ["#7cb556", "#639a41"], 30, s);
  }
}

/** 生成 8×4 的 32px 地形图集，索引即 world.tiles 的数值。 */
export function buildTerrainAtlas(scene: Phaser.Scene): void {
  const key = "terrain-atlas";
  if (scene.textures.exists(key)) return;
  makeTex(scene, key, 256, 128, (ctx) => {
    for (let id = 0; id < 32; id++) {
      const ox = (id % 8) * 32;
      const oy = Math.floor(id / 8) * 32;
      drawTerrainTile(ctx, id, ox, oy);
    }
  });
}

// ───────────────────────── 程序化家具 / 道具 ─────────────────────────

function drawOven(ctx: Ctx): void {
  px(ctx, 4, 40, 56, 22, "#6d625c");
  px(ctx, 8, 14, 48, 34, "#8b6a58");
  // 砖块
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 5; j++) {
      px(ctx, 8 + j * 10 + (i % 2) * 4, 16 + i * 8, 8, 6, "#a07a65");
      px(ctx, 8 + j * 10 + (i % 2) * 4, 16 + i * 8, 8, 1, "#b48f79");
    }
  }
  ctx.beginPath();
  ctx.ellipse(32, 14, 24, 12, 0, Math.PI, 0);
  ctx.fillStyle = "#7a5c4d";
  ctx.fill();
  // 炉口
  px(ctx, 20, 34, 24, 16, "#2b211d");
  ctx.beginPath();
  ctx.ellipse(32, 34, 12, 8, 0, Math.PI, 0);
  ctx.fillStyle = "#2b211d";
  ctx.fill();
  px(ctx, 24, 40, 16, 8, "#e8812f");
  px(ctx, 28, 36, 8, 8, "#ffd166");
  px(ctx, 4, 58, 56, 4, "#4e4642");
}

function drawCounter(ctx: Ctx): void {
  px(ctx, 2, 12, 60, 16, "#b07c49");
  px(ctx, 2, 12, 60, 3, "#d1a066");
  px(ctx, 2, 26, 60, 4, "#7a5332");
  px(ctx, 4, 30, 4, 4, "#6a4629");
  px(ctx, 56, 30, 4, 4, "#6a4629");
  for (let i = 0; i < 3; i++) {
    px(ctx, 10 + i * 16, 17, 10, 6, "#96663a");
    px(ctx, 10 + i * 16, 17, 10, 1, "#c08f5c");
  }
}

function drawShelf(ctx: Ctx): void {
  px(ctx, 4, 4, 24, 52, "#5c3f2a");
  px(ctx, 6, 6, 20, 48, "#7d5838");
  for (let i = 0; i < 3; i++) {
    const y = 8 + i * 16;
    px(ctx, 6, y + 11, 20, 2, "#4a3120");
    // 罐子/书
    px(ctx, 8, y + 2, 5, 9, "#b86f4c");
    px(ctx, 14, y + 4, 4, 7, "#6d9d8c");
    px(ctx, 19, y + 1, 5, 10, i % 2 ? "#d4b25f" : "#8d7bb0");
  }
}

function drawCrate(ctx: Ctx): void {
  px(ctx, 3, 12, 26, 18, "#8f6438");
  px(ctx, 3, 12, 26, 2, "#b48552");
  px(ctx, 3, 28, 26, 2, "#5c3d22");
  px(ctx, 5, 14, 2, 14, "#6d4a2a");
  px(ctx, 25, 14, 2, 14, "#6d4a2a");
  px(ctx, 3, 20, 26, 2, "#6d4a2a");
  px(ctx, 15, 16, 2, 10, "#c89a62");
}

function drawBarrel(ctx: Ctx): void {
  px(ctx, 6, 6, 20, 28, "#8b5f36");
  px(ctx, 8, 4, 16, 2, "#a67648");
  px(ctx, 4, 12, 24, 2, "#4f4a46");
  px(ctx, 4, 25, 24, 2, "#4f4a46");
  px(ctx, 10, 8, 2, 24, "#a67648");
  px(ctx, 21, 8, 2, 24, "#6b4727");
  px(ctx, 6, 34, 20, 2, "#5b3d23");
}

function drawRug(ctx: Ctx): void {
  px(ctx, 4, 8, 56, 48, "#8a3f3a");
  px(ctx, 8, 12, 48, 40, "#b4564a");
  px(ctx, 14, 18, 36, 28, "#d9b36c");
  px(ctx, 19, 23, 26, 18, "#3f6c76");
  px(ctx, 26, 28, 12, 8, "#e8d095");
  for (let i = 0; i < 8; i++) {
    px(ctx, 4 + i * 7, 4, 3, 4, "#e8d095");
    px(ctx, 4 + i * 7, 56, 3, 4, "#e8d095");
  }
  px(ctx, 2, 10, 2, 44, "#6d302d");
  px(ctx, 60, 10, 2, 44, "#6d302d");
}

function drawWorkbench(ctx: Ctx): void {
  px(ctx, 2, 10, 60, 14, "#a87844");
  px(ctx, 2, 10, 60, 3, "#c99862");
  px(ctx, 4, 24, 5, 10, "#6f4a2a");
  px(ctx, 55, 24, 5, 10, "#6f4a2a");
  // 锯与锤
  px(ctx, 12, 6, 18, 5, "#b9bec4");
  px(ctx, 8, 5, 5, 6, "#7a5230");
  px(ctx, 38, 4, 4, 10, "#7a5230");
  px(ctx, 33, 3, 14, 5, "#8c9198");
  px(ctx, 46, 16, 10, 6, "#c9a26a");
}

function drawHerbRack(ctx: Ctx): void {
  px(ctx, 2, 10, 60, 4, "#6f4a2c");
  px(ctx, 6, 14, 3, 24, "#6f4a2c");
  px(ctx, 55, 14, 3, 24, "#6f4a2c");
  const cols = ["#6fa052", "#94b766", "#c9a85c", "#7b8f5a", "#a8c070"];
  for (let i = 0; i < 8; i++) {
    const x = 7 + i * 7;
    px(ctx, x, 8, 2, 1, "#4f3a26");
    px(ctx, x - 1, 9, 4, 8 + (i % 3) * 2, cols[i % cols.length]);
    px(ctx, x, 17 + (i % 3) * 2, 2, 5, "#52783f");
  }
}

function drawDesk(ctx: Ctx): void {
  px(ctx, 2, 10, 60, 12, "#94683f");
  px(ctx, 2, 10, 60, 2, "#b88a5c");
  px(ctx, 6, 22, 5, 12, "#6a482b");
  px(ctx, 53, 22, 5, 12, "#6a482b");
  px(ctx, 16, 6, 14, 6, "#e6dcc0");
  px(ctx, 19, 8, 8, 1, "#8b7a5f");
  px(ctx, 36, 4, 5, 8, "#3f5f7a");
  px(ctx, 41, 5, 8, 6, "#d8c9a4");
}

function drawFireplace(ctx: Ctx): void {
  px(ctx, 4, 6, 56, 34, "#7b7570");
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 6; j++) {
      px(ctx, 4 + j * 9 + (i % 2) * 3, 8 + i * 8, 8, 6, ["#8e8781", "#77716c", "#9a938c"][(i + j) % 3]);
    }
  }
  px(ctx, 10, 38, 44, 4, "#5b544f");
  px(ctx, 16, 22, 32, 18, "#2a211c");
  ctx.beginPath();
  ctx.ellipse(32, 22, 16, 8, 0, Math.PI, 0);
  ctx.fillStyle = "#2a211c";
  ctx.fill();
  px(ctx, 22, 30, 20, 10, "#d96d26");
  px(ctx, 26, 25, 12, 12, "#f4a63a");
  px(ctx, 29, 29, 6, 8, "#ffe28a");
  px(ctx, 12, 4, 40, 3, "#5f5853");
}

function drawWeaponRack(ctx: Ctx): void {
  px(ctx, 4, 2, 24, 54, "#5a3d28");
  px(ctx, 6, 4, 20, 48, "#7c5839");
  for (let i = 0; i < 3; i++) {
    const x = 9 + i * 6;
    px(ctx, x, 6, 2, 38, "#a9adb3");
    px(ctx, x - 1, 4, 4, 6, "#d0d4d8");
    px(ctx, x, 43, 2, 7, "#6a4629");
  }
  px(ctx, 16, 16, 10, 18, "#8a4a3a");
  px(ctx, 18, 20, 6, 2, "#d6b06a");
  px(ctx, 20, 18, 2, 14, "#d6b06a");
  px(ctx, 4, 52, 24, 3, "#4a3220");
}

function drawLamp(ctx: Ctx): void {
  px(ctx, 8, 50, 4, 6, "#3f3a36");
  px(ctx, 4, 54, 12, 2, "#2f2b28");
  px(ctx, 9, 16, 2, 36, "#4b4540");
  px(ctx, 5, 8, 10, 3, "#3b3632");
  px(ctx, 4, 11, 12, 12, "#2f2b28");
  px(ctx, 6, 12, 8, 10, "#f3c56b");
  px(ctx, 8, 14, 4, 6, "#fff0b3");
  px(ctx, 9, 4, 2, 4, "#3b3632");
}

function drawPoiWatchtower(ctx: Ctx): void {
  px(ctx, 8, 20, 6, 58, "#6f4c2f");
  px(ctx, 50, 20, 6, 58, "#6f4c2f");
  px(ctx, 14, 30, 36, 6, "#8d623d");
  for (let i = 0; i < 5; i++) px(ctx, 14 + i * 8, 36, 2, 38, "#5c3e27");
  px(ctx, 6, 16, 52, 8, "#8d623d");
  px(ctx, 6, 16, 52, 2, "#b08657");
  // 顶部平台与旗
  px(ctx, 12, 8, 40, 10, "#7c5737");
  px(ctx, 16, 2, 6, 6, "#6d4a2d");
  px(ctx, 22, 0, 22, 9, "#3d7169");
  px(ctx, 26, 3, 12, 3, "#cf9a52");
  // 藤蔓
  px(ctx, 10, 42, 2, 20, "#5c8a4a");
  px(ctx, 15, 54, 2, 16, "#4d7a3d");
  px(ctx, 48, 38, 2, 24, "#5c8a4a");
  px(ctx, 8, 74, 52, 4, "#4b3524");
}

function drawPoiFerry(ctx: Ctx): void {
  // 木栈桥与旧船
  px(ctx, 2, 28, 56, 6, "#7a5737");
  for (let i = 0; i < 7; i++) px(ctx, 4 + i * 8, 34, 3, 10, "#5a3d27");
  ctx.beginPath();
  ctx.moveTo(26, 26);
  ctx.quadraticCurveTo(48, 34, 70, 24);
  ctx.lineTo(64, 14);
  ctx.lineTo(34, 16);
  ctx.closePath();
  ctx.fillStyle = "#8b6540";
  ctx.fill();
  px(ctx, 38, 18, 22, 4, "#a67d51");
  px(ctx, 44, 4, 2, 14, "#5d4029");
  px(ctx, 36, 6, 16, 9, "#d8c9a2");
  px(ctx, 40, 8, 10, 1, "#9c8c6c");
  px(ctx, 8, 20, 3, 10, "#5a3d27");
  px(ctx, 60, 36, 10, 3, "#6d8893");
  px(ctx, 10, 22, 10, 2, "#4d7a8a");
}

function drawPoiStoneCircle(ctx: Ctx): void {
  const stones = [
    [6, 18, 12, 34],
    [26, 10, 13, 42],
    [48, 16, 12, 36],
    [64, 26, 8, 24],
    [18, 30, 8, 22],
  ];
  for (const [x, y, w, h] of stones) {
    px(ctx, x, y, w, h, "#7d8087");
    px(ctx, x + 2, y + 2, w - 4, 4, "#92959c");
    px(ctx, x, y + h - 4, w, 4, "#5f6168");
    px(ctx, x + Math.floor(w / 2) - 1, y + 8, 2, h - 14, "#c8a86a");
    px(ctx, x + Math.floor(w / 2) - 3, y + 14, 6, 2, "#c8a86a");
  }
  px(ctx, 24, 18, 60, 4, "#8c8f96");
  px(ctx, 28, 44, 50, 4, "#6d7076");
}

function drawPoiOldPost(ctx: Ctx): void {
  px(ctx, 6, 16, 50, 36, "#8a8175");
  for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) px(ctx, 8 + j * 10 + (i % 2) * 3, 18 + i * 8, 8, 6, ["#958c80", "#7e756a", "#a1988c"][(i + j) % 3]);
  px(ctx, 16, 36, 14, 16, "#3f3934");
  px(ctx, 40, 24, 14, 12, "#5b4a3c");
  px(ctx, 42, 26, 10, 8, "#c9a05a");
  px(ctx, 28, 4, 4, 52, "#5a3d27");
  px(ctx, 32, 8, 22, 12, "#4c6a63");
  px(ctx, 36, 12, 10, 2, "#c8b37a");
  px(ctx, 4, 52, 54, 4, "#6c645b");
  px(ctx, 52, 44, 10, 4, "#6a462a");
}

function drawPoiBattlefield(ctx: Ctx): void {
  // 断矛、残甲与青苔
  const spears: [number, number, number][] = [
    [10, 22, 30],
    [22, 30, 22],
    [36, 12, 38],
    [52, 26, 26],
    [62, 18, 30],
  ];
  spears.forEach(([x, y, len], i) => {
    px(ctx, x, y, 2, len, "#7a6248");
    px(ctx, x - 3, y, 2, 8, "#8f9298");
    px(ctx, x - 5, y + 2, 4, 3, "#a9adb3");
    px(ctx, x + 2, y + len - 4, 3, 3, "#5f8a4a");
    if (i % 2 === 0) px(ctx, x + 6, y + 12, 4, 4, "#4f8a54");
  });
  ctx.beginPath();
  ctx.ellipse(46, 44, 16, 8, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#7d7f85";
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(46, 42, 11, 5, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#62646a";
  ctx.fill();
  px(ctx, 42, 40, 8, 2, "#5c8a4a");
  px(ctx, 12, 46, 22, 3, "#6a4d33");
  px(ctx, 18, 42, 3, 10, "#6a4d33");
  px(ctx, 2, 48, 72, 4, "#4e583f");
}

function drawWildBase(ctx: Ctx, kind: string): void {
  // 36×36，朝右绘制，渲染时按方向翻转
  switch (kind) {
    case "deer": {
      // 身体
      px(ctx, 12, 14, 16, 10, "#a87444");
      px(ctx, 14, 12, 12, 3, "#bd8955");
      px(ctx, 25, 8, 7, 7, "#b07c4a");
      px(ctx, 29, 11, 4, 3, "#d5ad7c");
      px(ctx, 26, 5, 2, 4, "#7a5230");
      px(ctx, 29, 4, 2, 5, "#8a6038");
      px(ctx, 27, 3, 1, 2, "#c09a66");
      px(ctx, 30, 3, 1, 3, "#c09a66");
      px(ctx, 22, 12, 1, 1, "#2b211c");
      px(ctx, 22, 9, 2, 5, "#e7d7bb");
      // 腿
      px(ctx, 13, 24, 3, 8, "#8f6038");
      px(ctx, 18, 24, 3, 8, "#9a6a40");
      px(ctx, 24, 24, 3, 8, "#8f6038");
      px(ctx, 27, 24, 3, 8, "#9a6a40");
      // 尾
      px(ctx, 9, 15, 3, 4, "#eadcc4");
      px(ctx, 8, 13, 2, 3, "#c9b28c");
      break;
    }
    case "rabbit": {
      px(ctx, 10, 22, 14, 9, "#c7a67b");
      px(ctx, 12, 20, 10, 3, "#d8ba90");
      px(ctx, 20, 15, 8, 8, "#cfae83");
      px(ctx, 20, 6, 3, 10, "#c9a67a");
      px(ctx, 24, 7, 3, 9, "#c9a67a");
      px(ctx, 21, 8, 1, 6, "#e8c9c0");
      px(ctx, 25, 9, 1, 5, "#e8c9c0");
      px(ctx, 25, 18, 1, 1, "#2b211c");
      px(ctx, 8, 26, 4, 3, "#f1e6d2");
      px(ctx, 13, 29, 3, 3, "#b08c64");
      px(ctx, 22, 29, 3, 3, "#b08c64");
      break;
    }
    case "boar": {
      px(ctx, 8, 15, 20, 13, "#5b4636");
      px(ctx, 10, 13, 16, 4, "#6d5643");
      px(ctx, 24, 13, 9, 10, "#66503e");
      px(ctx, 31, 18, 3, 4, "#8a6a5a");
      px(ctx, 28, 17, 2, 2, "#f0e4c8");
      px(ctx, 33, 20, 3, 2, "#f0e4c8");
      px(ctx, 25, 15, 1, 1, "#1f1712");
      px(ctx, 23, 12, 2, 4, "#4a382b");
      // 鬃毛
      for (let i = 0; i < 5; i++) px(ctx, 10 + i * 3, 10 + (i % 2), 2, 4, "#3d2e23");
      px(ctx, 10, 27, 4, 6, "#3f3025");
      px(ctx, 16, 27, 4, 6, "#4a392b");
      px(ctx, 23, 27, 4, 6, "#3f3025");
      px(ctx, 27, 27, 3, 6, "#4a392b");
      break;
    }
    case "wolf": {
      px(ctx, 8, 16, 18, 10, "#6d737c");
      px(ctx, 10, 14, 14, 4, "#858b94");
      px(ctx, 22, 10, 9, 9, "#747a84");
      px(ctx, 23, 5, 3, 6, "#5d636c");
      px(ctx, 27, 5, 3, 6, "#5d636c");
      px(ctx, 30, 15, 4, 3, "#555b63");
      px(ctx, 32, 16, 2, 1, "#e6e9ec");
      px(ctx, 26, 12, 2, 1, "#e0524a");
      px(ctx, 23, 9, 7, 2, "#a9afb8");
      px(ctx, 8, 17, 4, 4, "#5a6069");
      px(ctx, 10, 26, 3, 7, "#565c64");
      px(ctx, 15, 26, 3, 7, "#5e646d");
      px(ctx, 21, 26, 3, 7, "#565c64");
      px(ctx, 25, 26, 3, 7, "#5e646d");
      px(ctx, 6, 19, 3, 2, "#c8cdd4");
      break;
    }
    case "magic_rabbit": {
      ctx.beginPath();
      ctx.ellipse(18, 22, 12, 8, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(180,230,255,0.25)";
      ctx.fill();
      px(ctx, 10, 21, 14, 9, "#e7eefc");
      px(ctx, 12, 19, 10, 3, "#f7fbff");
      px(ctx, 20, 14, 8, 8, "#edf4ff");
      px(ctx, 19, 4, 3, 11, "#b6e3ff");
      px(ctx, 24, 5, 3, 10, "#f3b8e0");
      px(ctx, 20, 6, 1, 7, "#8fd4ff");
      px(ctx, 25, 7, 1, 6, "#f7d0ee");
      px(ctx, 25, 17, 2, 2, "#3a6fd8");
      px(ctx, 8, 26, 4, 3, "#d3e2ff");
      px(ctx, 13, 29, 3, 3, "#bcd4f2");
      px(ctx, 22, 29, 3, 3, "#bcd4f2");
      // 星点
      px(ctx, 5, 12, 2, 2, "#fff1a8");
      px(ctx, 31, 9, 2, 2, "#fff1a8");
      px(ctx, 28, 3, 1, 1, "#c7f0ff");
      break;
    }
    case "stonehorn": {
      px(ctx, 7, 14, 21, 15, "#7d8175");
      px(ctx, 10, 11, 15, 5, "#8f9486");
      px(ctx, 23, 14, 10, 10, "#888c80");
      // 岩背
      for (let i = 0; i < 4; i++) {
        px(ctx, 9 + i * 4, 8 + (i % 2) * 2, 4, 5, "#6a6f64");
        px(ctx, 10 + i * 4, 8 + (i % 2) * 2, 2, 2, "#9aa08f");
      }
      // 巨角
      px(ctx, 28, 16, 6, 4, "#d8c9a0");
      px(ctx, 31, 11, 3, 7, "#cbb98c");
      px(ctx, 29, 9, 3, 3, "#e8dab4");
      px(ctx, 24, 17, 2, 2, "#e6b54a");
      px(ctx, 32, 20, 2, 2, "#f3e6c8");
      px(ctx, 9, 29, 5, 5, "#5d6157");
      px(ctx, 17, 29, 5, 5, "#676b60");
      px(ctx, 24, 29, 4, 5, "#5d6157");
      break;
    }
    case "linxiao":
    default: {
      // 林魈：幽绿林灵，枝角与长尾
      ctx.beginPath();
      ctx.ellipse(18, 22, 14, 10, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(90,200,150,0.16)";
      ctx.fill();
      px(ctx, 10, 17, 14, 13, "#22362f");
      px(ctx, 12, 15, 10, 4, "#2f4a3f");
      px(ctx, 20, 11, 9, 9, "#274036");
      px(ctx, 24, 14, 6, 4, "#345247");
      // 枝角
      px(ctx, 20, 5, 2, 8, "#6a5c42");
      px(ctx, 17, 4, 4, 2, "#7c6c4e");
      px(ctx, 15, 2, 2, 5, "#7c6c4e");
      px(ctx, 26, 4, 2, 8, "#6a5c42");
      px(ctx, 27, 3, 4, 2, "#7c6c4e");
      px(ctx, 30, 1, 2, 4, "#7c6c4e");
      // 眼与亮点
      px(ctx, 24, 15, 2, 2, "#8df2b0");
      px(ctx, 28, 15, 1, 1, "#8df2b0");
      px(ctx, 23, 18, 2, 1, "#c9f5cc");
      // 爪与尾
      px(ctx, 11, 29, 3, 4, "#1c2c27");
      px(ctx, 16, 29, 3, 4, "#1c2c27");
      px(ctx, 21, 29, 3, 4, "#1c2c27");
      px(ctx, 5, 20, 6, 3, "#2c4a3e");
      px(ctx, 2, 16, 4, 5, "#3a6150");
      px(ctx, 3, 14, 2, 3, "#7de0a4");
      px(ctx, 8, 12, 2, 2, "#8df2b0");
      px(ctx, 32, 22, 2, 2, "#8df2b0");
      break;
    }
  }
}

function drawCaravanCart(ctx: Ctx): void {
  // 小马/驴
  px(ctx, 2, 12, 10, 6, "#8b6b48");
  px(ctx, 9, 7, 4, 6, "#96754f");
  px(ctx, 10, 5, 2, 3, "#6a4e32");
  px(ctx, 12, 9, 1, 1, "#221a14");
  px(ctx, 3, 18, 2, 6, "#6f5438");
  px(ctx, 8, 18, 2, 6, "#6f5438");
  // 车辕
  px(ctx, 12, 16, 8, 2, "#6a4a2c");
  // 车厢
  px(ctx, 19, 9, 18, 11, "#8a5d38");
  px(ctx, 19, 8, 18, 4, "#d9c79c");
  px(ctx, 21, 6, 14, 3, "#e8dab6");
  px(ctx, 21, 12, 14, 2, "#a8794c");
  ctx.beginPath();
  ctx.arc(24, 22, 4, 0, Math.PI * 2);
  ctx.fillStyle = "#4d3524";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(24, 22, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = "#b08b5f";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(34, 22, 4, 0, Math.PI * 2);
  ctx.fillStyle = "#4d3524";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(34, 22, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = "#b08b5f";
  ctx.fill();
}

export function buildProceduralTextures(scene: Phaser.Scene): void {
  // 简单道具与家具
  makeTex(scene, "proc/oven", 64, 64, drawOven);
  makeTex(scene, "proc/counter", 64, 34, drawCounter);
  makeTex(scene, "proc/shelf", 32, 56, drawShelf);
  makeTex(scene, "proc/crate", 32, 32, drawCrate);
  makeTex(scene, "proc/barrel", 32, 36, drawBarrel);
  makeTex(scene, "proc/rug", 64, 64, drawRug);
  makeTex(scene, "proc/workbench", 64, 34, drawWorkbench);
  makeTex(scene, "proc/herbrack", 64, 40, drawHerbRack);
  makeTex(scene, "proc/desk", 64, 34, drawDesk);
  makeTex(scene, "proc/fireplace", 64, 44, drawFireplace);
  makeTex(scene, "proc/weaponrack", 32, 56, drawWeaponRack);
  makeTex(scene, "proc/lamp", 20, 56, drawLamp);

  // 探索点
  makeTex(scene, "proc/poi_poi_watchtower", 64, 82, drawPoiWatchtower);
  makeTex(scene, "proc/poi_poi_ferry", 76, 46, drawPoiFerry);
  makeTex(scene, "proc/poi_poi_stonecircle", 76, 50, drawPoiStoneCircle);
  makeTex(scene, "proc/poi_poi_oldpost", 64, 58, drawPoiOldPost);
  makeTex(scene, "proc/poi_poi_battlefield", 76, 54, drawPoiBattlefield);

  // 野生动物
  for (const kind of ["deer", "rabbit", "boar", "wolf", "magic_rabbit", "stonehorn", "linxiao"]) {
    makeTex(scene, `proc/wild_${kind}`, 36, 36, (ctx) => drawWildBase(ctx, kind));
  }

  // 商队
  makeTex(scene, "proc/caravan_cart", 44, 28, (ctx) => drawCaravanCart(ctx));

  // 阴影、光晕
  makeTex(scene, "proc/shadow", 28, 12, (ctx) => {
    const g = ctx.createRadialGradient(14, 6, 1, 14, 6, 13);
    g.addColorStop(0, "rgba(20,16,12,0.42)");
    g.addColorStop(0.7, "rgba(20,16,12,0.22)");
    g.addColorStop(1, "rgba(20,16,12,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 28, 12);
  });
  makeTex(scene, "proc/glow", 128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    g.addColorStop(0, "rgba(255,214,140,0.85)");
    g.addColorStop(0.35, "rgba(255,190,96,0.38)");
    g.addColorStop(0.7, "rgba(255,170,70,0.12)");
    g.addColorStop(1, "rgba(255,160,60,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
  makeTex(scene, "proc/glow_god", 160, 160, (ctx) => {
    const g = ctx.createRadialGradient(80, 80, 4, 80, 80, 80);
    g.addColorStop(0, "rgba(255,245,200,0.9)");
    g.addColorStop(0.4, "rgba(255,225,140,0.35)");
    g.addColorStop(1, "rgba(255,210,110,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 160, 160);
  });

  // 粒子
  makeTex(scene, "proc/rain", 3, 18, (ctx) => {
    px(ctx, 1, 0, 1, 12, "rgba(200,228,255,0.78)");
    px(ctx, 0, 12, 1, 6, "rgba(200,228,255,0.35)");
  });
  makeTex(scene, "proc/snow", 4, 4, (ctx) => px(ctx, 0, 0, 4, 4, "#ffffff"));
  makeTex(scene, "proc/ember", 4, 4, (ctx) => {
    px(ctx, 0, 0, 4, 4, "#e9772e");
    px(ctx, 1, 1, 2, 2, "#ffd166");
  });
  makeTex(scene, "proc/leaf", 7, 5, (ctx) => {
    px(ctx, 0, 2, 7, 2, "#b7a24c");
    px(ctx, 2, 1, 3, 3, "#8a9a3f");
    px(ctx, 5, 1, 2, 2, "#d0b45a");
  });
  makeTex(scene, "proc/smoke", 24, 24, (ctx) => {
    const g = ctx.createRadialGradient(12, 12, 1, 12, 12, 12);
    g.addColorStop(0, "rgba(60,56,52,0.55)");
    g.addColorStop(0.6, "rgba(80,74,68,0.25)");
    g.addColorStop(1, "rgba(90,84,78,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 24, 24);
  });
  makeTex(scene, "proc/spark", 8, 8, (ctx) => {
    px(ctx, 3, 0, 2, 8, "#fff3b8");
    px(ctx, 0, 3, 8, 2, "#ffe28a");
    px(ctx, 2, 2, 4, 4, "#ffffff");
  });
  makeTex(scene, "proc/ripple", 64, 20, (ctx) => {
    ctx.strokeStyle = "rgba(225,244,255,0.55)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(32, 10, 28, 7, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(225,244,255,0.28)";
    ctx.beginPath();
    ctx.ellipse(32, 10, 18, 4, 0, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 火焰 4 帧
  for (let f = 0; f < 4; f++) {
    makeTex(scene, `proc/flame_${f}`, 24, 36, (ctx) => {
      const sway = [0, 2, -1, 1][f];
      const tip = [2, 0, 3, 1][f];
      ctx.beginPath();
      ctx.moveTo(12 + sway, tip);
      ctx.quadraticCurveTo(22 + sway, 16, 18, 28);
      ctx.quadraticCurveTo(16, 35, 12, 35);
      ctx.quadraticCurveTo(6, 35, 5, 26);
      ctx.quadraticCurveTo(4 + sway, 15, 12 + sway, tip);
      ctx.fillStyle = "#e2601f";
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(12 + sway * 0.5, 10);
      ctx.quadraticCurveTo(18, 20, 15, 30);
      ctx.quadraticCurveTo(12, 34, 9, 30);
      ctx.quadraticCurveTo(7, 21, 12 + sway * 0.5, 10);
      ctx.fillStyle = "#f7a72f";
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(12, 27, 4, 6, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#ffe58a";
      ctx.fill();
    });
  }

  // 洪水泥浪贴图（用于 TileSprite 叠加）
  makeTex(scene, "proc/flood_water", 64, 64, (ctx) => {
    ctx.clearRect(0, 0, 64, 64);
    ctx.fillStyle = "rgba(58,118,158,0.46)";
    ctx.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 4; i++) {
      const y = 8 + i * 16;
      ctx.strokeStyle = i % 2 ? "rgba(174,220,240,0.42)" : "rgba(120,180,214,0.36)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= 64; x += 4) {
        const yy = y + Math.sin(((x + i * 13) / 64) * Math.PI * 2) * 3;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    px(ctx, 10, 22, 10, 2, "rgba(230,247,255,0.55)");
    px(ctx, 40, 46, 12, 2, "rgba(230,247,255,0.55)");
  });

  // 焦土与裂地贴片
  makeTex(scene, "proc/scorch_patch", 64, 40, (ctx) => {
    ctx.fillStyle = "rgba(38,32,28,0.72)";
    ctx.beginPath();
    ctx.ellipse(32, 20, 30, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(82,60,42,0.55)";
    ctx.beginPath();
    ctx.ellipse(26, 18, 14, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    px(ctx, 18, 16, 3, 2, "#d17a34");
    px(ctx, 40, 24, 2, 2, "#e6a04a");
    px(ctx, 30, 26, 2, 1, "#9d5228");
  });

  // 废弃桥面（断口）
  makeTex(scene, "proc/bridge_broken", 128, 96, (ctx) => {
    ctx.clearRect(0, 0, 128, 96);
    ctx.fillStyle = "rgba(52,110,150,0.72)";
    ctx.fillRect(0, 20, 128, 56);
    ctx.fillStyle = "rgba(150,205,232,0.4)";
    for (let i = 0; i < 5; i++) px(ctx, i * 26 + 4, 32 + (i % 3) * 12, 16, 2, "rgba(180,222,242,0.5)");
    // 断桥残桩
    for (let i = 0; i < 4; i++) {
      px(ctx, 4 + i * 5, 24, 4, 20 + (i % 2) * 6, "#7c5635");
      px(ctx, 108 + i * 5, 44 + (i % 2) * 8, 4, 22, "#7c5635");
    }
    px(ctx, 24, 26, 18, 5, "#8a6039");
    px(ctx, 86, 58, 18, 5, "#8a6039");
    px(ctx, 30, 22, 4, 12, "#6d4a2c");
    px(ctx, 94, 60, 4, 12, "#6d4a2c");
  });

  // 交互提示箭头
  makeTex(scene, "proc/arrow", 18, 20, (ctx) => {
    ctx.fillStyle = "#fff3c4";
    ctx.beginPath();
    ctx.moveTo(9, 19);
    ctx.lineTo(1, 6);
    ctx.lineTo(6, 6);
    ctx.lineTo(6, 1);
    ctx.lineTo(12, 1);
    ctx.lineTo(12, 6);
    ctx.lineTo(17, 6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#5a4126";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });

  // 星芒
  makeTex(scene, "proc/star", 12, 12, (ctx) => {
    px(ctx, 5, 0, 2, 12, "#fff3b8");
    px(ctx, 0, 5, 12, 2, "#fff3b8");
    px(ctx, 3, 3, 6, 6, "#ffffff");
  });

  // 木质围栏（灾后 / 牧场装饰备用）
  makeTex(scene, "proc/scaffold", 64, 64, (ctx) => {
    ctx.clearRect(0, 0, 64, 64);
    px(ctx, 4, 6, 4, 56, "#8a6238");
    px(ctx, 56, 6, 4, 56, "#8a6238");
    px(ctx, 4, 16, 56, 4, "#a67a48");
    px(ctx, 4, 36, 56, 4, "#a67a48");
    px(ctx, 30, 6, 4, 56, "#7a5632");
    px(ctx, 4, 16, 56, 2, "#c09360");
  });
}