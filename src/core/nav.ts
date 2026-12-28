import * as PF from "pathfinding";
import { MAP_H, MAP_W, TILE, type Vec2 } from "../sim/types";

export interface NavWorld {
  width: number;
  height: number;
  blocked: Uint8Array;
}

/**
 * 网格寻路封装。
 * 使用成熟的 pathfinding A*，外面加一层缓存与最近可走点回退，
 * 避免 36 名 NPC 每次换目标都重复搜索相同路线。
 */
export class GridNav {
  private matrix: number[][] = [];
  private grid!: PF.Grid;
  private finder: PF.AStarFinder;
  private cache = new Map<string, Vec2[]>();
  private version = 0;

  constructor(private world: NavWorld) {
    this.finder = new PF.AStarFinder({
      allowDiagonal: false,
      dontCrossCorners: true,
      heuristic: PF.Heuristic.manhattan,
    });
    this.rebuild();
  }

  rebuild(): void {
    this.version++;
    this.cache.clear();
    const w = this.world.width;
    const h = this.world.height;
    const matrix: number[][] = new Array(h);
    for (let y = 0; y < h; y++) {
      const row = new Array<number>(w);
      for (let x = 0; x < w; x++) row[x] = this.world.blocked[y * w + x] ? 1 : 0;
      matrix[y] = row;
    }
    this.matrix = matrix;
    this.grid = new PF.Grid(matrix);
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.world.width && ty < this.world.height;
  }

  isBlocked(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return true;
    return this.world.blocked[ty * this.world.width + tx] === 1;
  }

  setBlocked(tx: number, ty: number, blocked: boolean): void {
    if (!this.inBounds(tx, ty)) return;
    const v = blocked ? 1 : 0;
    if (this.world.blocked[ty * this.world.width + tx] === v) return;
    this.world.blocked[ty * this.world.width + tx] = v;
    this.rebuild();
  }

  /** 角色有碰撞半径，不能只检查脚底一格。 */
  canStandPx(x: number, y: number, radius = 7): boolean {
    const pts: [number, number][] = [
      [x - radius, y - radius],
      [x + radius, y - radius],
      [x - radius, y + radius],
      [x + radius, y + radius],
      [x, y],
    ];
    for (const [px, py] of pts) {
      const tx = Math.floor(px / TILE);
      const ty = Math.floor(py / TILE);
      if (this.isBlocked(tx, ty)) return false;
    }
    return true;
  }

  nearestWalkable(tx: number, ty: number, maxRadius = 9): [number, number] {
    if (!this.isBlocked(tx, ty)) return [tx, ty];
    for (let r = 1; r <= maxRadius; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = tx + dx;
          const ny = ty + dy;
          if (!this.isBlocked(nx, ny)) return [nx, ny];
        }
      }
    }
    return [tx, ty];
  }

  private key(sx: number, sy: number, ex: number, ey: number): string {
    return `${this.version}:${sx},${sy}>${ex},${ey}`;
  }

  findPathTile(from: Vec2, to: Vec2): Vec2[] {
    const sx0 = Math.max(0, Math.min(this.world.width - 1, Math.floor(from.x / TILE)));
    const sy0 = Math.max(0, Math.min(this.world.height - 1, Math.floor(from.y / TILE)));
    const ex0 = Math.max(0, Math.min(this.world.width - 1, Math.floor(to.x / TILE)));
    const ey0 = Math.max(0, Math.min(this.world.height - 1, Math.floor(to.y / TILE)));
    const [sx, sy] = this.nearestWalkable(sx0, sy0, 4);
    const [ex, ey] = this.nearestWalkable(ex0, ey0, 6);
    if (sx === ex && sy === ey) return [];
    const k = this.key(sx, sy, ex, ey);
    const cached = this.cache.get(k);
    if (cached) return cached.map((p) => ({ ...p }));
    let raw: number[][] = [];
    try {
      raw = this.finder.findPath(sx, sy, ex, ey, this.grid);
    } catch {
      raw = [];
    }
    // 如果终点被家具/墙体挡住，回退到最近可走格。
    if (raw.length === 0) {
      raw = this.finder.findPath(sx, sy, ex, ey, this.grid.clone());
    }
    if (raw.length === 0) return [];
    // 缓存上限，避免长时间游玩无限增长。
    if (this.cache.size > 500) {
      const first = this.cache.keys().next().value;
      if (first) this.cache.delete(first);
    }
    const pts = raw.map(([x, y]) => ({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 }));
    // 最后一点对齐到真实目标像素（仅当目标格可走时），让 NPC 能准确走到门内位置。
    if (!this.isBlocked(ex0, ey0)) {
      pts[pts.length - 1] = { x: to.x, y: to.y };
    }
    this.cache.set(k, pts);
    return pts.map((p) => ({ ...p }));
  }

  /** 用于测试或调试：返回纯格子路径。 */
  findTilePathOnly(tx1: number, ty1: number, tx2: number, ty2: number): [number, number][] {
    const path = this.finder.findPath(tx1, ty1, tx2, ty2, this.grid.clone());
    return path.map(([x, y]) => [x, y] as [number, number]);
  }
}

export function tileCenter(tx: number, ty: number): Vec2 {
  return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
}

export function pxToTile(x: number, y: number): [number, number] {
  return [Math.floor(x / TILE), Math.floor(y / TILE)];
}

export function distancePx(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function tileKey(tx: number, ty: number): number {
  return ty * MAP_W + tx;
}

export { MAP_W, MAP_H, TILE };