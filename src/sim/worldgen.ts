import * as PF from "pathfinding";
import {
  BRIDGE_SPECS,
  BUILDING_SPECS,
  CROPS,
  FACTIONS,
  FIELD_SPECS,
  NPC_PROFILES,
  POI_DEFS,
  ROAD_POLYLINES,
  ROOF_PALETTES,
  ROUTE_DEFS,
  SETTLEMENTS,
  SETTLEMENT_MAP,
  WILDLIFE_SPAWNS,
  slotToXY,
  type BuildingSpec,
  type RouteDef,
  type WildlifeSpawn,
} from "../data/content";
import { hash2 } from "../core/rng";
import {
  MAP_H,
  MAP_W,
  TILE,
  type BridgeState,
  type BuildingDef,
  type FieldDef,
  type FactionId,
  type FurnitureDef,
  type NpcSpots,
  type PoiDef,
  type SettlementId,
  type Vec2,
} from "./types";

export const WORLD_SEED = 20261228;
const W = MAP_W;
const H = MAP_H;

/** 运行时绘制的地形图集索引（8 列 × 4 行 = 32 格，每格 32px）。 */
export const TILE_ID = {
  GRASS: 0,
  GRASS2: 1,
  GRASS3: 2,
  FLOWERS: 3,
  FOREST: 4,
  DARK_GRASS: 5,
  DRY: 6,
  DIRT: 7,
  ROAD: 8,
  PLAZA: 9,
  COBBLE: 10,
  SAND: 11,
  WATER0: 12,
  WATER1: 13,
  WATER2: 14,
  WATER3: 15,
  MARSH: 16,
  ROCK: 17,
  ROCK_DARK: 18,
  MOUNTAIN: 19,
  PASS: 20,
  SNOW: 21,
  WOOD: 22,
  TILE_FLOOR: 23,
  STONE: 24,
  EARTH: 25,
  BRIDGE: 26,
  MUD: 27,
  FARM: 28,
  SCORCH: 29,
  CRACK: 30,
  SNOW_GRASS: 31,
} as const;

export const WATER_TILE_IDS = [TILE_ID.WATER0, TILE_ID.WATER1, TILE_ID.WATER2, TILE_ID.WATER3];

const FLOOR_TILE: Record<BuildingDef["floor"], number> = {
  wood: TILE_ID.WOOD,
  tile: TILE_ID.TILE_FLOOR,
  stone: TILE_ID.STONE,
  earth: TILE_ID.EARTH,
};

export interface StaticProp {
  id: string;
  kind: "tree" | "bush" | "flower" | "rock" | "reeds" | "lily" | "well" | "notice" | "bench" | "lamp" | "sign" | "barn" | "poi";
  x: number; // 世界像素（底部中心）
  y: number;
  texture: string;
  sortY: number;
  tx: number;
  ty: number;
  label?: string;
  refId?: string;
  hidden?: boolean;
  flip?: boolean;
  /** 该道具在地图上实际阻挡的矩形格（调试/测试用）。 */
  footprint?: { x: number; y: number; w: number; h: number };
}

export interface WorldRoute {
  id: string;
  from: SettlementId;
  to: SettlementId;
  factionId: FactionId;
  points: Vec2[];
  lengthPx: number;
  note: string;
  def: RouteDef;
}

export interface PondSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  fishTile: Vec2;
}

const PONDS: { settlementId: SettlementId; pond: PondSpec }[] = [
  { settlementId: "hebancun", pond: { x: 93, y: 155, w: 5, h: 4, fishTile: { x: 95, y: 154 } } },
  { settlementId: "suiqiao", pond: { x: 14, y: 104, w: 3, h: 3, fishTile: { x: 15, y: 103 } } },
];

export class StaticWorld {
  readonly width = W;
  readonly height = H;
  readonly seed = WORLD_SEED;
  readonly tiles = new Uint8Array(W * H);
  readonly blocked = new Uint8Array(W * H);
  readonly road = new Uint8Array(W * H);
  readonly water = new Uint8Array(W * H);
  readonly bridgeMask = new Uint8Array(W * H);
  readonly reserved = new Uint8Array(W * H);
  readonly buildings: BuildingDef[] = [];
  readonly buildingById: Record<string, BuildingDef> = {};
  readonly fields: FieldDef[] = [];
  readonly fieldById: Record<string, FieldDef> = {};
  readonly bridges: BridgeState[] = [];
  readonly pois: PoiDef[] = POI_DEFS.map((p) => ({ ...p }));
  readonly ponds = PONDS;
  props: StaticProp[] = [];
  readonly buckets = new Map<string, StaticProp[]>();
  readonly treeAt = new Map<number, StaticProp>();
  readonly npcSpots: Record<string, NpcSpots> = {};
  readonly npcStart: Record<string, Vec2> = {};
  readonly routes: Record<string, WorldRoute> = {};
  readonly wildlifeSpawns: WildlifeSpawn[] = WILDLIFE_SPAWNS;
  spawn: Vec2 = { x: 79 * TILE + 16, y: 146 * TILE + 16 };

  idx(tx: number, ty: number): number {
    return ty * W + tx;
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < W && ty < H;
  }

  tileAt(tx: number, ty: number): number {
    if (!this.inBounds(tx, ty)) return TILE_ID.ROCK;
    return this.tiles[ty * W + tx];
  }

  setTile(tx: number, ty: number, id: number): void {
    if (!this.inBounds(tx, ty)) return;
    this.tiles[ty * W + tx] = id;
  }

  isWaterTile(tx: number, ty: number): boolean {
    const id = this.tileAt(tx, ty);
    return id >= TILE_ID.WATER0 && id <= TILE_ID.WATER3;
  }

  isBridgeTile(tx: number, ty: number): boolean {
    return this.inBounds(tx, ty) && this.bridgeMask[ty * W + tx] === 1;
  }

  /** 该格是否被静态阻挡（建筑、水、山、树、井等）。 */
  isBlockedTile(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return true;
    return this.blocked[ty * W + tx] === 1;
  }

  buildingAtTile(tx: number, ty: number): BuildingDef | undefined {
    for (const b of this.buildings) {
      if (tx >= b.x && tx < b.x + b.w && ty >= b.y && ty < b.y + b.h) return b;
    }
    return undefined;
  }

  buildingAtPx(x: number, y: number): BuildingDef | undefined {
    return this.buildingAtTile(Math.floor(x / TILE), Math.floor(y / TILE));
  }

  buildingByName(name: string): BuildingDef | undefined {
    return this.buildings.find((b) => b.name === name);
  }

  /** 门洞中心（门槛行中心）。 */
  doorCenterPx(b: BuildingDef): Vec2 {
    return { x: (b.x + b.doorX + 1) * TILE, y: (b.y + b.h - 1) * TILE + TILE / 2 };
  }

  /** 门外一格的中心，是 NPC 进出的导航点。 */
  outsideDoorPx(b: BuildingDef): Vec2 {
    return { x: (b.x + b.doorX + 1) * TILE, y: (b.y + b.h) * TILE + TILE / 2 };
  }

  localToPx(b: BuildingDef, local: Vec2): Vec2 {
    return { x: (b.x + local.x) * TILE + TILE / 2, y: (b.y + local.y) * TILE + TILE / 2 };
  }

  localToTile(b: BuildingDef, local: Vec2): [number, number] {
    return [b.x + local.x, b.y + local.y];
  }

  tileToPx(tx: number, ty: number): Vec2 {
    return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
  }

  pxToTile(x: number, y: number): [number, number] {
    return [Math.floor(x / TILE), Math.floor(y / TILE)];
  }

  /** 返回静态道具所在格，以及它是否已经因通路清理被隐藏。 */
  propsInBuckets(bx0: number, by0: number, bx1: number, by1: number): StaticProp[] {
    const out: StaticProp[] = [];
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const list = this.buckets.get(`${bx},${by}`);
        if (list) out.push(...list);
      }
    }
    return out;
  }

  propsInTileRect(tx0: number, ty0: number, tx1: number, ty1: number): StaticProp[] {
    const B = 8;
    return this.propsInBuckets(Math.floor(tx0 / B), Math.floor(ty0 / B), Math.floor(tx1 / B), Math.floor(ty1 / B)).filter(
      (p) => p.tx >= tx0 && p.tx <= tx1 && p.ty >= ty0 && p.ty <= ty1,
    );
  }

  route(id: string): WorldRoute | undefined {
    return this.routes[id];
  }
}

/** 银脉河中心线（格坐标，随 y 弯曲）。 */
export function riverCenterX(y: number): number {
  return 138 + 26 * Math.sin((y - 40) / 42) - 0.12 * (y - 104);
}

export function isBorderMountain(x: number, y: number): boolean {
  return x <= 3 || x >= 316 || y <= 3 || y >= 205;
}

function ridgeTop(x: number): number {
  return 100 + 6 * Math.sin(x / 19) + 2 * Math.sin(x / 7.3);
}

function ridgeThickness(x: number): number {
  return 20 + 4 * Math.sin(x / 13);
}

export function isPassColumn(x: number): boolean {
  return Math.abs(x - 230) <= 4 || Math.abs(x - 282) <= 4;
}

export function isRidgeTile(x: number, y: number): boolean {
  if (x < 186 || x > 314) return false;
  if (isPassColumn(x)) return false;
  const top = ridgeTop(x);
  const bottom = top + ridgeThickness(x);
  return y >= top && y <= bottom;
}

function inRidgeBand(x: number, y: number): boolean {
  if (x < 186 || x > 314) return false;
  const top = ridgeTop(x);
  const bottom = top + ridgeThickness(x) + 1;
  return y >= top - 1 && y <= bottom;
}

export function inDenseForestZone(x: number, y: number): boolean {
  if (x > 186 && y > 126) return true;
  if (x > 150 && y > 128 && y < 198 && x <= 186) return true;
  return false;
}

export function inWetlandZone(x: number, y: number): boolean {
  return x < 78 && y > 168;
}

function inForestGroundZone(x: number, y: number): boolean {
  if (inWetlandZone(x, y)) return false;
  if (inDenseForestZone(x, y)) return true;
  if (x > 186 && y > 80 && y <= 126) return true;
  return false;
}

function isDoorLocal(b: BuildingDef, lx: number, ly: number): boolean {
  return ly === b.h - 1 && (lx === b.doorX || lx === b.doorX + 1);
}

/** 参与墙体/家具碰撞的局部格。 */
export function buildingCollisionCells(b: BuildingDef): { lx: number; ly: number }[] {
  const cells: { lx: number; ly: number }[] = [];
  for (let ly = 0; ly < b.h; ly++) {
    for (let lx = 0; lx < b.w; lx++) {
      const wall = lx === 0 || ly === 0 || lx === b.w - 1 || ly === b.h - 1;
      if (wall && !isDoorLocal(b, lx, ly)) cells.push({ lx, ly });
    }
  }
  for (const f of b.furniture) {
    if (!f.collide) continue;
    for (let dy = 0; dy < f.h; dy++) {
      for (let dx = 0; dx < f.w; dx++) cells.push({ lx: f.lx + dx, ly: f.ly + dy });
    }
  }
  return cells;
}

/** 把建筑（已建成）的墙体与家具写入 staticWorld.blocked。 */
export function applyBuildingCollision(world: StaticWorld, b: BuildingDef, blocked = true): void {
  for (const c of buildingCollisionCells(b)) {
    const tx = b.x + c.lx;
    const ty = b.y + c.ly;
    if (!world.inBounds(tx, ty)) continue;
    world.blocked[ty * W + tx] = blocked ? 1 : 0;
  }
}

interface LayoutPlan {
  furniture: Omit<FurnitureDef, "id">[];
  stoveSpot?: Vec2;
  sleepSpot: Vec2;
  indoorSpot: Vec2;
}

function makeLayout(kind: string, w: number, h: number, doorX: number, chestInteractive: boolean): LayoutPlan {
  const furn: Omit<FurnitureDef, "id">[] = [];
  const addKind = (type: string, texture: string, lx: number, ly: number, fw: number, fh: number, collide: boolean, interactive?: FurnitureDef["interactive"]) => {
    furn.push({ kind: type, lx, ly, w: fw, h: fh, collide, texture, interactive });
  };

  let sleepSpot: Vec2 = { x: doorX, y: 2 };
  let indoorSpot: Vec2 = { x: doorX, y: Math.max(2, h - 3) };

  switch (kind) {
    case "home":
    case "player_home": {
      addKind("bed_double", "interior/bed_double", 1, 1, 2, 2, true, "bed");
      addKind("stove", "interior/stove_anim", 6, 1, 1, 2, true, "stove");
      addKind("table_long", "interior/table_long", 1, 4, 2, 1, true);
      addKind("chair", "interior/chair_down", 2, 3, 1, 1, true);
      addKind(chestInteractive ? "chest" : "cabinet", "proc/crate", 6, 4, 1, 1, true, chestInteractive ? "chest" : undefined);
      addKind("shelf", "proc/shelf", 6, 3, 1, 1, true);
      addKind("rug", "proc/rug", 3, 2, 2, 2, false);
      sleepSpot = { x: 3, y: 2 };
      indoorSpot = { x: 3, y: 3 };
      break;
    }
    case "bakery": {
      addKind("oven", "proc/oven", 1, 1, 2, 2, true, "stove");
      addKind("counter", "proc/counter", 5, 1, 2, 1, true);
      addKind("shelf", "proc/shelf", 6, 2, 1, 2, true);
      addKind("table_long", "interior/table_long", 1, 4, 2, 1, true);
      addKind("chair", "interior/chair_down", 2, 3, 1, 1, true);
      addKind("crate", "proc/crate", 6, 4, 1, 1, true);
      addKind("rug", "proc/rug", 3, 2, 2, 2, false);
      sleepSpot = { x: 4, y: 2 };
      indoorSpot = { x: 3, y: 3 };
      break;
    }
    case "workshop": {
      addKind("workbench", "proc/workbench", 1, 1, 2, 1, true);
      addKind("shelf", "proc/shelf", 6, 1, 1, 2, true);
      addKind("table_long", "interior/table_long", 1, 4, 2, 1, true);
      addKind("chair", "interior/chair_down", 2, 3, 1, 1, true);
      addKind("crate", "proc/crate", 6, 4, 1, 1, true);
      addKind("rug", "proc/rug", 3, 2, 2, 2, false);
      sleepSpot = { x: 4, y: 2 };
      indoorSpot = { x: 3, y: 3 };
      break;
    }
    case "herb_hut": {
      addKind("herbrack", "proc/herbrack", 1, 1, 2, 1, true);
      addKind("bed_single", "interior/bed_single_blue", 1, 2, 1, 2, true, "bed");
      addKind("stove", "interior/stove_anim", 6, 1, 1, 2, true, "stove");
      addKind("table_round", "interior/table_round", 1, 4, 2, 1, true);
      addKind("shelf", "proc/shelf", 6, 4, 1, 1, true);
      sleepSpot = { x: 3, y: 2 };
      indoorSpot = { x: 3, y: 3 };
      break;
    }
    case "inn": {
      addKind("stove", "interior/stove_anim", 1, 1, 1, 2, true, "stove");
      addKind("counter", "proc/counter", 6, 1, 2, 1, true);
      addKind("shelf", "proc/shelf", 8, 1, 1, 2, true);
      addKind("chair", "interior/chair_down", 6, 3, 1, 1, true);
      addKind("chair", "interior/chair_down", 7, 3, 1, 1, true);
      addKind("table_long", "interior/table_long", 6, 4, 2, 1, true);
      addKind("chair", "interior/chair_down", 1, 4, 1, 1, true);
      addKind("chair", "interior/chair_down", 2, 4, 1, 1, true);
      addKind("table_long", "interior/table_long", 1, 5, 2, 1, true);
      addKind("barrel", "proc/barrel", 8, 5, 1, 1, true);
      addKind("rug", "proc/rug", 4, 2, 2, 2, false);
      sleepSpot = { x: 4, y: 5 };
      indoorSpot = { x: 4, y: 3 };
      break;
    }
    case "hall": {
      addKind("desk", "proc/desk", 1, 1, 2, 1, true);
      addKind("bookshelf", "interior/bookshelf", 6, 1, 1, 2, true);
      if (w >= 9) addKind("shelf", "proc/shelf", 7, 1, 1, 2, true);
      addKind("chair", "interior/chair_down", 1, 3, 1, 1, true);
      addKind("chair", "interior/chair_down", 2, 3, 1, 1, true);
      addKind("table_long", "interior/table_long", 1, 4, 2, 1, true);
      addKind("fireplace", "proc/fireplace", 5, 4, 2, 1, true);
      addKind("rug", "proc/rug", 3, 2, 2, 2, false);
      sleepSpot = { x: 3, y: 2 };
      indoorSpot = { x: 3, y: 3 };
      break;
    }
    case "outpost": {
      addKind("weaponrack", "proc/weaponrack", 1, 1, 1, 2, true);
      addKind("table_long", "interior/table_long", 1, 4, 2, 1, true);
      addKind("chair", "interior/chair_down", 2, 3, 1, 1, true);
      addKind(chestInteractive ? "chest" : "crate", "proc/crate", 6, 1, 1, 1, true, chestInteractive ? "chest" : undefined);
      addKind("stove", "interior/stove_anim", 6, 3, 1, 2, true, "stove");
      addKind("rug", "proc/rug", 3, 2, 2, 2, false);
      sleepSpot = { x: 3, y: 2 };
      indoorSpot = { x: 3, y: 3 };
      break;
    }
    case "guild_hall": {
      addKind("crate", "proc/crate", 1, 1, 1, 1, true);
      addKind("crate", "proc/crate", 2, 1, 1, 1, true);
      addKind("desk", "proc/desk", 1, 3, 2, 1, true);
      addKind("chair", "interior/chair_down", 1, 4, 1, 1, true);
      addKind("chair", "interior/chair_down", 2, 4, 1, 1, true);
      addKind("table_long", "interior/table_long", 1, 5, 2, 1, true);
      addKind("counter", "proc/counter", 6, 1, 3, 1, true);
      addKind("shelf", "proc/shelf", 8, 3, 1, 2, true);
      addKind("chair", "interior/chair_down", 6, 3, 1, 1, true);
      addKind("chair", "interior/chair_down", 7, 3, 1, 1, true);
      addKind("table_long", "interior/table_long", 6, 4, 2, 1, true);
      addKind("barrel", "proc/barrel", 8, 6, 1, 1, true);
      addKind("rug", "proc/rug", 4, 2, 2, 2, false);
      sleepSpot = { x: 4, y: 2 };
      indoorSpot = { x: 4, y: 4 };
      break;
    }
    case "storehouse": {
      for (const [cx, cy] of [
        [1, 1],
        [2, 1],
        [1, 2],
        [2, 2],
        [6, 1],
        [7, 1],
        [6, 2],
        [7, 2],
        [1, 4],
        [2, 4],
        [6, 4],
        [7, 4],
      ]) {
        addKind("crate", "proc/crate", cx, cy, 1, 1, true);
      }
      sleepSpot = { x: 3, y: 2 };
      indoorSpot = { x: 3, y: 3 };
      break;
    }
    default: {
      addKind("bed_double", "interior/bed_double", 1, 1, 2, 2, true, "bed");
      sleepSpot = { x: doorX, y: 2 };
      indoorSpot = { x: doorX, y: Math.max(2, h - 3) };
    }
  }

  // 校验：碰撞家具不得进入走廊（门内两列）或超出室内范围。
  const wallSet = new Set<number>();
  for (const f of furn) {
    if (!f.collide) continue;
    if (f.lx < 1 || f.ly < 1 || f.lx + f.w > w - 1 || f.ly + f.h > h - 1) {
      throw new Error(`furniture ${f.texture} out of interior bounds for ${kind} ${w}x${h}`);
    }
    for (let dy = 0; dy < f.h; dy++) {
      for (let dx = 0; dx < f.w; dx++) {
        const k = (f.ly + dy) * 100 + (f.lx + dx);
        if (wallSet.has(k)) throw new Error(`furniture overlap in ${kind} ${w}x${h}`);
        wallSet.add(k);
      }
    }
  }
  for (let yy = 1; yy <= h - 2; yy++) {
    for (let xx = doorX; xx <= doorX + 1; xx++) {
      if (wallSet.has(yy * 100 + xx)) {
        throw new Error(`corridor blocked in ${kind} ${w}x${h} at local ${xx},${yy}`);
      }
    }
  }
  // 炉灶互动点：找到炉灶最靠下的格，在其四邻中选第一个可站立的室内格。
  const stove = furn.find((f) => f.interactive === "stove" || f.kind === "oven");
  let stoveSpot: Vec2 | undefined;
  if (stove) {
    const cells: { x: number; y: number }[] = [];
    for (let dy = 0; dy < stove.h; dy++) for (let dx = 0; dx < stove.w; dx++) cells.push({ x: stove.lx + dx, y: stove.ly + dy });
    cells.sort((a, b) => b.y - a.y || b.x - a.x);
    for (const c of cells) {
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const nx = c.x + dx;
        const ny = c.y + dy;
        if (nx < 1 || ny < 1 || nx > w - 2 || ny > h - 2) continue;
        if (wallSet.has(ny * 100 + nx)) continue;
        stoveSpot = { x: nx, y: ny };
        break;
      }
      if (stoveSpot) break;
    }
    if (!stoveSpot) throw new Error(`no stove spot for ${kind}`);
  }
  for (const [name, p] of [
    ["sleepSpot", sleepSpot],
    ["indoorSpot", indoorSpot],
  ] as const) {
    if (p.x < 1 || p.y < 1 || p.x > w - 2 || p.y > h - 2) throw new Error(`${name} out of bounds in ${kind}`);
    if (wallSet.has(p.y * 100 + p.x)) throw new Error(`${name} blocked in ${kind}`);
  }
  return { furniture: furn, stoveSpot, sleepSpot, indoorSpot };
}

function clampTile(tx: number, ty: number): [number, number] {
  return [Math.max(0, Math.min(W - 1, tx)), Math.max(0, Math.min(H - 1, ty))];
}

function buildPonds(world: StaticWorld): void {
  for (const { pond } of PONDS) {
    for (let ty = pond.y - 2; ty <= pond.y + pond.h + 1; ty++) {
      for (let tx = pond.x - 2; tx <= pond.x + pond.w + 1; tx++) {
        if (!world.inBounds(tx, ty)) continue;
        if (world.isBlockedTile(tx, ty) && world.tileAt(tx, ty) !== TILE_ID.ROCK && world.tileAt(tx, ty) !== TILE_ID.MOUNTAIN) continue;
        if (world.tileAt(tx, ty) === TILE_ID.ROCK || world.tileAt(tx, ty) === TILE_ID.MOUNTAIN) continue;
        const idx = world.idx(tx, ty);
        const inX = tx >= pond.x && tx < pond.x + pond.w;
        const inY = ty >= pond.y && ty < pond.y + pond.h;
        if (inX && inY) {
          const corner = (tx === pond.x || tx === pond.x + pond.w - 1) && (ty === pond.y || ty === pond.y + pond.h - 1);
          if (corner && pond.w >= 5) continue; // 5×4 的池塘修掉四角，更自然
          if (corner && pond.w === 3) continue; // 3×3 做成十字小水洼
          world.tiles[idx] = WATER_TILE_IDS[(tx * 5 + ty * 3) % 4];
          world.water[idx] = 1;
          world.blocked[idx] = 1;
          world.reserved[idx] = 1;
        } else if (
          tx >= pond.x - 1 &&
          tx <= pond.x + pond.w &&
          ty >= pond.y - 1 &&
          ty <= pond.y + pond.h &&
          world.tiles[idx] !== TILE_ID.ROAD &&
          world.tiles[idx] !== TILE_ID.PLAZA
        ) {
          world.tiles[idx] = TILE_ID.SAND;
          world.reserved[idx] = 1;
        }
      }
    }
    // 鱼点脚下保持可走。
    const [fx, fy] = clampTile(pond.fishTile.x, pond.fishTile.y);
    const fidx = world.idx(fx, fy);
    world.blocked[fidx] = 0;
    world.water[fidx] = 0;
    world.tiles[fidx] = TILE_ID.SAND;
    world.reserved[fidx] = 1;
  }
}

function segmentDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return Math.hypot(px - cx, py - cy);
}

function polylineDist(tx: number, ty: number, pts: Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    // 折线坐标是格编号，线心对齐该格中心（+0.5），这样 3 格宽道路会落在道路格上。
    const d = segmentDist(tx + 0.5, ty + 0.5, pts[i].x + 0.5, pts[i].y + 0.5, pts[i + 1].x + 0.5, pts[i + 1].y + 0.5);
    if (d < best) best = d;
  }
  return best;
}

function paintWorldRoad(world: StaticWorld, pts: Vec2[]): void {
  let minX = W;
  let maxX = 0;
  let minY = H;
  let maxY = 0;
  for (const p of pts) {
    minX = Math.min(minX, Math.floor(p.x));
    maxX = Math.max(maxX, Math.ceil(p.x));
    minY = Math.min(minY, Math.floor(p.y));
    maxY = Math.max(maxY, Math.ceil(p.y));
  }
  minX = Math.max(0, minX - 4);
  maxX = Math.min(W - 1, maxX + 4);
  minY = Math.max(0, minY - 4);
  maxY = Math.min(H - 1, maxY + 4);
  for (let ty = minY; ty <= maxY; ty++) {
    for (let tx = minX; tx <= maxX; tx++) {
      const d = polylineDist(tx, ty, pts);
      const idx = world.idx(tx, ty);
      if (d <= 1.3 && !isBorderMountain(tx, ty) && !inRidgeBand(tx, ty)) {
        if (world.water[idx]) continue; // 河道只在桥位跨越
        if (world.tiles[idx] === TILE_ID.BRIDGE) continue;
        world.tiles[idx] = TILE_ID.ROAD;
        world.road[idx] = 1;
        world.blocked[idx] = 0;
        world.reserved[idx] = 1;
      } else if (d <= 2.8 && !isBorderMountain(tx, ty) && !inRidgeBand(tx, ty)) {
        world.reserved[idx] = 1;
        if (
          world.tiles[idx] === TILE_ID.FOREST ||
          world.tiles[idx] === TILE_ID.DARK_GRASS ||
          world.tiles[idx] === TILE_ID.FLOWERS ||
          world.tiles[idx] === TILE_ID.DRY ||
          world.tiles[idx] === TILE_ID.MARSH
        ) {
          if (!world.water[idx]) world.tiles[idx] = TILE_ID.GRASS2;
        }
      }
    }
  }
}

function baseGroundTile(x: number, y: number): number {
  const n = hash2(x, y, WORLD_SEED + 11);
  if (inWetlandZone(x, y)) {
    return n < 0.58 ? TILE_ID.MARSH : n < 0.86 ? TILE_ID.DARK_GRASS : TILE_ID.GRASS3;
  }
  if (x > 186 && y < 100) {
    return n < 0.52 ? TILE_ID.DRY : n < 0.8 ? TILE_ID.GRASS2 : TILE_ID.DIRT;
  }
  if (inForestGroundZone(x, y)) {
    return n < 0.5 ? TILE_ID.FOREST : n < 0.86 ? TILE_ID.DARK_GRASS : TILE_ID.GRASS3;
  }
  if (n < 0.12) return TILE_ID.GRASS2;
  if (n < 0.2) return TILE_ID.GRASS3;
  if (n < 0.245) return TILE_ID.FLOWERS;
  return TILE_ID.GRASS;
}

function paintSettlementGround(world: StaticWorld, s: (typeof SETTLEMENTS)[number]): void {
  const { cx, cy } = s;
  const extraSouth = s.id === "hebancun" ? 22 : 18;
  // 清理预留区内的森林地被，使聚落周边显得开阔。
  for (let ty = cy - 18; ty <= cy + extraSouth; ty++) {
    for (let tx = cx - 35; tx <= cx + 26; tx++) {
      if (!world.inBounds(tx, ty)) continue;
      const idx = world.idx(tx, ty);
      if (isRidgeTile(tx, ty) || isBorderMountain(tx, ty)) continue;
      world.reserved[idx] = 1;
      if (world.road[idx] || world.water[idx] || world.bridgeMask[idx]) continue;
      const t = world.tiles[idx];
      if (
        t === TILE_ID.FOREST ||
        t === TILE_ID.DARK_GRASS ||
        t === TILE_ID.FLOWERS ||
        t === TILE_ID.MARSH ||
        t === TILE_ID.DRY ||
        t === TILE_ID.PASS
      ) {
        world.tiles[idx] = hash2(tx, ty, WORLD_SEED + 21) < 0.2 ? TILE_ID.FLOWERS : hash2(tx, ty, WORLD_SEED + 23) < 0.55 ? TILE_ID.GRASS2 : TILE_ID.GRASS;
      }
    }
  }
  const setRoadRect = (x0: number, y0: number, x1: number, y1: number, tile: number) => {
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!world.inBounds(tx, ty)) continue;
        const idx = world.idx(tx, ty);
        if (world.water[idx] || isBorderMountain(tx, ty) || isRidgeTile(tx, ty)) continue;
        world.tiles[idx] = tile;
        world.road[idx] = 1;
        world.blocked[idx] = 0;
        world.reserved[idx] = 1;
      }
    }
  };
  // 北街、南街
  setRoadRect(cx - 32, cy - 6, cx + 23, cy - 5, TILE_ID.ROAD);
  setRoadRect(cx - 32, cy + 8, cx + 23, cy + 9, TILE_ID.ROAD);
  // 纵向连接路
  setRoadRect(cx - 3, cy - 7, cx - 1, cy + 10, TILE_ID.ROAD);
  // 中央广场
  setRoadRect(cx - 10, cy - 4, cx + 1, cy + 7, TILE_ID.PLAZA);
  if (s.id === "hebancun") {
    // 新村道，服务在建的河畔新居
    setRoadRect(cx - 32, cy + 16, cx + 22, cy + 17, TILE_ID.ROAD); // 160..161 行
    setRoadRect(cx - 3, cy + 9, cx - 1, cy + 17, TILE_ID.ROAD);
  }
}

function addStaticProp(
  world: StaticWorld,
  prop: Omit<StaticProp, "id" | "sortY"> & { id?: string; sortY?: number },
): StaticProp {
  const p: StaticProp = {
    ...prop,
    id: prop.id ?? `prop_${prop.kind}_${prop.tx}_${prop.ty}_${world.props.length}`,
    sortY: prop.sortY ?? prop.y,
  };
  world.props.push(p);
  return p;
}

/**
 * 统一登记「带碰撞体积的道具」：
 * - 按占地矩形写入 blocked
 * - sortY 统一取占地底边 +1，与人物 depth = y+1 同一基准
 * - 可选跳过道路/桥面/水域格，避免把必经通路堵死
 */
function addFootprintProp(
  world: StaticWorld,
  prop: Omit<StaticProp, "id" | "sortY" | "footprint"> & { id?: string; sortY?: number },
  fx: number,
  fy: number,
  fw: number,
  fh: number,
  opts: { skipPassable?: boolean } = {},
): StaticProp {
  const p = addStaticProp(world, {
    ...prop,
    sortY: (fy + fh) * TILE + 1,
    footprint: { x: fx, y: fy, w: fw, h: fh },
  });
  for (let ty = fy; ty < fy + fh; ty++) {
    for (let tx = fx; tx < fx + fw; tx++) {
      if (!world.inBounds(tx, ty)) continue;
      const idx = world.idx(tx, ty);
      if (opts.skipPassable && (world.road[idx] || world.bridgeMask[idx] || world.water[idx])) continue;
      world.blocked[idx] = 1;
    }
  }
  return p;
}

function buildWorld(seed: number): StaticWorld {
  const world = new StaticWorld();

  // 1) 基础地貌
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      world.tiles[idx] = baseGroundTile(x, y);
      if (isBorderMountain(x, y)) {
        const t = hash2(x, y, seed + 1);
        world.tiles[idx] = y >= 205 ? TILE_ID.ROCK_DARK : t < 0.4 ? TILE_ID.ROCK : t < 0.75 ? TILE_ID.MOUNTAIN : TILE_ID.ROCK_DARK;
        world.blocked[idx] = 1;
        world.reserved[idx] = 1;
      } else if (isRidgeTile(x, y)) {
        const top = ridgeTop(x);
        const bottom = top + ridgeThickness(x);
        const t = hash2(x, y, seed + 2);
        world.tiles[idx] = y < top + 2 ? TILE_ID.MOUNTAIN : y > bottom - 2 ? TILE_ID.ROCK_DARK : t < 0.5 ? TILE_ID.ROCK : t < 0.82 ? TILE_ID.ROCK_DARK : TILE_ID.MOUNTAIN;
        world.blocked[idx] = 1;
        world.reserved[idx] = 1;
      } else if (x >= 186 && x <= 314 && isPassColumn(x) && inRidgeBand(x, y)) {
        world.tiles[idx] = TILE_ID.PASS;
        world.reserved[idx] = 1;
      }
    }
  }

  // 2) 银脉河与河岸
  for (let y = 0; y < H; y++) {
    const c = riverCenterX(y);
    for (let x = Math.max(0, Math.floor(c - 7)); x <= Math.min(W - 1, Math.ceil(c + 7)); x++) {
      const d = Math.abs(x + 0.5 - c);
      const idx = y * W + x;
      if (d <= 3.55) {
        world.tiles[idx] = WATER_TILE_IDS[Math.floor(hash2(x, y, seed + 3) * 4) % 4];
        world.water[idx] = 1;
        world.blocked[idx] = 1;
        world.reserved[idx] = 1;
      } else if (d <= 5.4) {
        world.tiles[idx] = TILE_ID.SAND;
        world.water[idx] = 0;
        world.blocked[idx] = 0;
        world.reserved[idx] = 1;
      }
    }
  }

  // 3) 水塘
  buildPonds(world);

  // 4) 聚落地面与街道
  for (const s of SETTLEMENTS) paintSettlementGround(world, s);

  // 5) 区域道路
  for (const id of Object.keys(ROAD_POLYLINES)) paintWorldRoad(world, ROAD_POLYLINES[id]);

  // 6) 桥梁
  for (const b of BRIDGE_SPECS) {
    for (let ty = b.y; ty < b.y + b.h; ty++) {
      for (let tx = b.x; tx < b.x + b.w; tx++) {
        if (!world.inBounds(tx, ty)) continue;
        const idx = world.idx(tx, ty);
        world.tiles[idx] = TILE_ID.BRIDGE;
        world.bridgeMask[idx] = 1;
        world.road[idx] = 1;
        world.water[idx] = 0;
        world.blocked[idx] = 0;
        world.reserved[idx] = 1;
      }
    }
    world.bridges.push({ ...b, damaged: false, repaired: true });
  }

  // 7) 建筑与室内布局
  for (const spec of BUILDING_SPECS) {
    const s = SETTLEMENT_MAP[spec.settlementId];
    const xy = spec.customX !== undefined ? { x: spec.customX, y: spec.customY ?? 0 } : slotToXY(s.cx, s.cy, spec.row, spec.col, spec.h);
    if (spec.w < 8) throw new Error(`building ${spec.id} too narrow: ${spec.w}`);
    const doorX = Math.floor(spec.w / 2) - 1;
    const paletteKey = spec.palette ?? (spec.factionId as "league" | "guild" | "watch");
    const floor = spec.floor ?? "wood";
    const layout = makeLayout(spec.kind, spec.w, spec.h, doorX, spec.kind === "player_home" || spec.kind === "outpost");
    const furniture: FurnitureDef[] = layout.furniture.map((f, i) => ({
      ...f,
      id: `${spec.id}_f${i}`,
    }));
    const built = !spec.isProject;
    const def: BuildingDef = {
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      settlementId: spec.settlementId,
      factionId: spec.factionId,
      x: xy.x,
      y: xy.y,
      w: spec.w,
      h: spec.h,
      doorX,
      residents: [...spec.residents],
      floor,
      furniture,
      stoveSpot: layout.stoveSpot,
      sleepSpot: layout.sleepSpot,
      indoorSpot: layout.indoorSpot,
      roofPalette: { ...ROOF_PALETTES[paletteKey] },
      isProject: spec.isProject,
      factionStyle: spec.factionId,
    };
    // 越界与重叠检查
    if (xy.x < 6 || xy.y < 6 || xy.x + spec.w > W - 6 || xy.y + spec.h > H - 6) throw new Error(`building out of bounds: ${spec.id}`);
    for (const other of world.buildings) {
      const overlap = xy.x < other.x + other.w && xy.x + spec.w > other.x && xy.y < other.y + other.h && xy.y + spec.h > other.y;
      if (overlap) throw new Error(`building overlap: ${spec.id} vs ${other.id}`);
    }
    for (let ly = 0; ly < spec.h; ly++) {
      for (let lx = 0; lx < spec.w; lx++) {
        const tx = xy.x + lx;
        const ty = xy.y + ly;
        const idx = world.idx(tx, ty);
        if (world.water[idx]) throw new Error(`building ${spec.id} overlaps water at ${tx},${ty}`);
        if (world.road[idx]) throw new Error(`building ${spec.id} overlaps road at ${tx},${ty}`);
        // 建筑地基使用中性石板：室内地板只存在于独立箱庭图层，不再铺在室外地表。
        world.tiles[idx] = TILE_ID.COBBLE;
        world.reserved[idx] = 1;
        world.blocked[idx] = 0;
      }
    }
    // 建筑外围一格也清为预留区
    for (let ty = xy.y - 1; ty <= xy.y + spec.h; ty++) {
      for (let tx = xy.x - 1; tx <= xy.x + spec.w; tx++) {
        if (world.inBounds(tx, ty) && !world.road[world.idx(tx, ty)] && !world.water[world.idx(tx, ty)]) world.reserved[world.idx(tx, ty)] = 1;
      }
    }
    world.buildings.push(def);
    world.buildingById[def.id] = def;
    if (built) applyBuildingCollision(world, def, true);
  }

  // 8) 农田
  for (const fs of FIELD_SPECS) {
    for (let y = fs.y - 1; y <= fs.y + fs.h; y++) {
      for (let x = fs.x - 1; x <= fs.x + fs.w; x++) {
        if (world.inBounds(x, y) && !world.road[world.idx(x, y)]) world.reserved[world.idx(x, y)] = 1;
      }
    }
    for (let y = fs.y; y < fs.y + fs.h; y++) {
      for (let x = fs.x; x < fs.x + fs.w; x++) {
        const idx = world.idx(x, y);
        if (world.isBlockedTile(x, y)) throw new Error(`field ${fs.id} blocked at ${x},${y}`);
        if (world.water[idx] || world.road[idx]) throw new Error(`field ${fs.id} overlaps road/water at ${x},${y}`);
        if (world.buildingAtTile(x, y)) throw new Error(`field ${fs.id} overlaps building at ${x},${y}`);
        for (const other of world.fields) {
          if (x >= other.x && x < other.x + other.w && y >= other.y && y < other.y + other.h) throw new Error(`field ${fs.id} overlaps ${other.id}`);
        }
      }
    }
    const def: FieldDef = { ...fs };
    world.fields.push(def);
    world.fieldById[def.id] = def;
  }

  // 9) 聚落固定设施与装饰
  for (const s of SETTLEMENTS) {
    const { cx, cy } = s;
    const faction = FACTIONS[s.factionId];
    // 水井 2×2
    const wellX = cx - 8;
    const wellY = cy + 1;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = world.idx(wellX + dx, wellY + dy);
        if (world.tiles[idx] !== TILE_ID.PLAZA) throw new Error(`well not on plaza in ${s.id}`);
      }
    }
    addFootprintProp(
      world,
      {
        kind: "well",
        tx: wellX,
        ty: wellY,
        x: (wellX + 1) * TILE,
        y: (wellY + 2) * TILE + 2,
        texture: "props/well",
        label: `${s.name}·古井`,
      },
      wellX,
      wellY,
      2,
      2,
    );
    // 告示牌 2×1
    const nbX = cx - 6;
    const nbY = cy - 2;
    for (let dx = 0; dx < 2; dx++) {
      const idx = world.idx(nbX + dx, nbY);
      if (world.tiles[idx] !== TILE_ID.PLAZA) throw new Error(`notice board not on plaza in ${s.id}`);
    }
    addFootprintProp(
      world,
      {
        kind: "notice",
        tx: nbX,
        ty: nbY,
        x: (nbX + 1) * TILE,
        y: (nbY + 1) * TILE + 8,
        texture: "props/notice_board",
        label: `${s.name}告示牌`,
        refId: s.id,
      },
      nbX,
      nbY,
      2,
      1,
    );
    // 长椅 2×1：整张椅子都应有阻挡，不能再穿过去
    for (const [bx, by, flip] of [
      [cx - 9, cy - 4, false],
      [cx - 10, cy + 5, false],
      [cx + 1, cy - 4, true],
    ] as const) {
      addFootprintProp(
        world,
        {
          kind: "bench",
          tx: bx,
          ty: by,
          x: (bx + 1) * TILE,
          y: (by + 1) * TILE - 2,
          texture: "props/bench",
          flip,
        },
        bx,
        by,
        2,
        1,
      );
    }
    // 路灯 1×1（灯柱底座）
    for (const [lx, ly] of [
      [cx - 10, cy - 5],
      [cx + 1, cy - 5],
      [cx - 10, cy + 7],
      [cx + 1, cy + 7],
      [cx - 4, cy - 5],
      [cx - 4, cy + 10],
    ] as const) {
      addFootprintProp(
        world,
        {
          kind: "lamp",
          tx: lx,
          ty: ly,
          x: lx * TILE + TILE / 2,
          y: ly * TILE + TILE - 2,
          texture: "proc/lamp",
          label: faction.name,
        },
        lx,
        ly,
        1,
        1,
      );
    }
    // 路牌 1×1（木桩底座）
    addFootprintProp(
      world,
      {
        kind: "sign",
        tx: cx - 5,
        ty: cy - 7,
        x: (cx - 5) * TILE + TILE / 2,
        y: (cy - 7) * TILE + TILE,
        texture: "props/signpost",
        label: s.name,
      },
      cx - 5,
      cy - 7,
      1,
      1,
    );
    addFootprintProp(
      world,
      {
        kind: "sign",
        tx: cx - 5,
        ty: cy + 10,
        x: (cx - 5) * TILE + TILE / 2,
        y: (cy + 10) * TILE + TILE,
        texture: "props/signpost",
        label: s.name,
        flip: true,
      },
      cx - 5,
      cy + 10,
      1,
      1,
    );
  }
  // 河畔村谷仓 5×5 整栋阻挡（此前顶排 1 行可走进屋架内部）
  {
    const bx = 70;
    const by = 154;
    for (let ty = by; ty <= by + 4; ty++) {
      for (let tx = bx; tx <= bx + 4; tx++) {
        const idx = world.idx(tx, ty);
        if (world.buildingAtTile(tx, ty)) throw new Error("barn overlaps reserved feature");
        if (world.road[idx] || world.water[idx]) continue;
        world.reserved[idx] = 1;
        world.blocked[idx] = 1;
      }
    }
    for (let ty = by - 2; ty <= by + 5; ty++) for (let tx = bx - 2; tx <= bx + 7; tx++) if (world.inBounds(tx, ty)) world.reserved[world.idx(tx, ty)] = 1;
    addStaticProp(world, {
      kind: "barn",
      tx: bx + 2,
      ty: by + 3,
      x: (bx + 2.5) * TILE,
      y: (by + 5) * TILE - 6,
      texture: "buildings/barn",
      label: "河畔谷仓",
      sortY: (by + 5) * TILE + 1,
      footprint: { x: bx, y: by, w: 5, h: 5 },
    });
  }

  // 10) 探索点（3×2 实心；保留南侧一格作为交互站位）
  for (const poi of world.pois) {
    // 清出半径 4 的空地
    for (let ty = poi.y - 4; ty <= poi.y + 4; ty++) {
      for (let tx = poi.x - 4; tx <= poi.x + 4; tx++) {
        if (!world.inBounds(tx, ty)) continue;
        if (tx >= poi.x - 2 && tx <= poi.x + 2 && ty >= poi.y - 2 && ty <= poi.y + 2) world.reserved[world.idx(tx, ty)] = 1;
      }
    }
    const idx = world.idx(poi.x, poi.y);
    if (world.blocked[idx]) {
      // 若恰好落在不可走地形，挪到最近可走格。
      let found = false;
      for (let r = 1; r <= 6 && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r && !found; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const nx = poi.x + dx;
            const ny = poi.y + dy;
            if (world.inBounds(nx, ny) && !world.isBlockedTile(nx, ny) && !world.water[world.idx(nx, ny)]) {
              poi.x = nx;
              poi.y = ny;
              found = true;
            }
          }
        }
      }
    }
    addFootprintProp(
      world,
      {
        kind: "poi",
        tx: poi.x,
        ty: poi.y,
        x: poi.x * TILE + TILE / 2,
        y: (poi.y + 1) * TILE - 4,
        texture: `proc/poi_${poi.id}`,
        label: poi.name,
        refId: poi.id,
      },
      poi.x - 1,
      poi.y - 1,
      3,
      2,
      { skipPassable: true },
    );
    // 确保南侧交互站位不被道路/水面占据（若被占据就退到再南一格）
  }

  // 11) 野外植被、树、石、花
  scatterNature(world);

  // 12) 打通探索点、鱼点、农田到主路的可达性（只清理树木）
  carveWildAccess(world);

  // 13) 商队路线像素折线
  for (const def of ROUTE_DEFS) {
    const points: Vec2[] = [];
    for (const rid of def.roadIds) {
      const tiles = ROAD_POLYLINES[rid];
      if (!tiles) throw new Error(`missing road polyline ${rid}`);
      for (const p of tiles) {
        const px = { x: p.x * TILE + TILE / 2, y: p.y * TILE + TILE / 2 };
        const last = points[points.length - 1];
        if (!last || Math.hypot(last.x - px.x, last.y - px.y) > 1) points.push(px);
      }
    }
    let lengthPx = 0;
    for (let i = 1; i < points.length; i++) lengthPx += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    world.routes[def.id] = { id: def.id, from: def.from, to: def.to, factionId: def.factionId, points, lengthPx, note: def.note, def };
  }

  // 14) NPC 活动点
  computeNpcSpots(world);

  // 15) 玩家出生点
  const [sx, sy] = clampTile(79, 146);
  world.spawn = world.tileToPx(sx, sy);
  if (world.isBlockedTile(sx, sy)) throw new Error("player spawn blocked");

  return world;
}

/** 灌木与大石有实体碰撞；花草、芦苇、睡莲保持可穿。 */
function blockNatureFootprint(world: StaticWorld, p: StaticProp): StaticProp {
  if (p.kind === "bush" || p.kind === "rock") {
    const idx = world.idx(p.tx, p.ty);
    if (!world.road[idx] && !world.water[idx] && !world.reserved[idx] && !world.bridgeMask[idx]) {
      world.blocked[idx] = 1;
      p.footprint = { x: p.tx, y: p.ty, w: 1, h: 1 };
      p.sortY = (p.ty + 1) * TILE + 1;
    }
  }
  return p;
}

function scatterNature(world: StaticWorld): void {
  const seed = world.seed;
  for (let ty = 6; ty < H - 6; ty++) {
    for (let tx = 6; tx < W - 6; tx++) {
      const idx = world.idx(tx, ty);
      if (world.reserved[idx] || world.road[idx] || world.blocked[idx] || world.water[idx]) continue;
      const t = world.tiles[idx];
      if (t === TILE_ID.ROCK || t === TILE_ID.ROCK_DARK || t === TILE_ID.MOUNTAIN || t === TILE_ID.PASS) continue;
      // 紧贴道路、建筑、POI 的地方不长树
      let nearRoad = false;
      for (let dy = -1; dy <= 1 && !nearRoad; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (world.inBounds(nx, ny) && world.road[world.idx(nx, ny)]) {
            nearRoad = true;
            break;
          }
        }
      }
      if (nearRoad) continue;

      const wetland = inWetlandZone(tx, ty);
      const guild = tx > 186 && ty < 100;
      const dense = inDenseForestZone(tx, ty) && !wetland;
      const forestEdge = tx > 186 && ty > 80 && ty <= 126;
      let density = 0.018;
      if (wetland) density = 0.026;
      else if (guild) density = 0.028;
      else if (dense) density = 0.19;
      else if (forestEdge) density = 0.055;

      const h = hash2(tx, ty, seed + 31);
      const thin = hash2(tx, ty, seed + 37);
      if (h < density && thin < 0.74) {
        let tex: string;
        const kr = hash2(tx, ty, seed + 41);
        if (guild) {
          tex = kr < 0.5 ? "nature/tree_pine" : kr < 0.86 ? "nature/tree_pine_large" : "nature/tree_oak";
        } else if (dense || wetland) {
          tex = kr < 0.46 ? "nature/tree_pine" : kr < 0.7 ? "nature/tree_pine_large" : kr < 0.86 ? "nature/tree_oak" : "nature/tree_round_blossom";
        } else {
          tex = kr < 0.36 ? "nature/tree_oak" : kr < 0.58 ? "nature/tree_oak_large" : kr < 0.76 ? "nature/tree_apple" : "nature/tree_round_blossom";
        }
        const prop = addStaticProp(world, {
          kind: "tree",
          tx,
          ty,
          x: tx * TILE + TILE / 2 + (hash2(tx, ty, seed + 43) - 0.5) * 8,
          y: ty * TILE + TILE - 2 + (hash2(tx, ty, seed + 47) - 0.5) * 4,
          texture: tex,
          flip: hash2(tx, ty, seed + 53) < 0.5,
        });
        prop.sortY = ty * TILE + TILE + 6;
        world.blocked[idx] = 1;
        world.treeAt.set(idx, prop);
        continue;
      }

      // 非阻挡小植被
      const d = hash2(tx, ty, seed + 59);
      const smallChance = wetland ? 0.11 : dense ? 0.06 : guild ? 0.02 : 0.035;
      if (d < smallChance) {
        const k = hash2(tx, ty, seed + 61);
        if (wetland) {
          const tex = k < 0.55 ? "nature/reeds" : k < 0.8 ? "nature/bush_green" : "nature/flowers_mixed";
          blockNatureFootprint(
            world,
            addStaticProp(world, {
              kind: tex.includes("reeds") ? "reeds" : tex.includes("bush") ? "bush" : "flower",
              tx,
              ty,
              x: tx * TILE + TILE / 2 + (hash2(tx, ty, seed + 63) - 0.5) * 12,
              y: ty * TILE + TILE - 4,
              texture: tex,
              flip: hash2(tx, ty, seed + 67) < 0.5,
            }),
          );
        } else if (dense) {
          const tex = k < 0.55 ? "nature/bush_green" : k < 0.82 ? "nature/flowers_mixed" : "nature/rock_mossy";
          blockNatureFootprint(
            world,
            addStaticProp(world, {
              kind: tex.includes("bush") ? "bush" : tex.includes("flowers") ? "flower" : "rock",
              tx,
              ty,
              x: tx * TILE + TILE / 2 + (hash2(tx, ty, seed + 63) - 0.5) * 12,
              y: ty * TILE + TILE - 4,
              texture: tex,
              flip: hash2(tx, ty, seed + 67) < 0.5,
            }),
          );
        } else if (k < 0.48) {
          addStaticProp(world, {
            kind: "flower",
            tx,
            ty,
            x: tx * TILE + TILE / 2,
            y: ty * TILE + TILE - 4,
            texture: "nature/flowers_mixed",
            flip: k < 0.24,
          });
        } else if (k < 0.78) {
          blockNatureFootprint(
            world,
            addStaticProp(world, {
              kind: "bush",
              tx,
              ty,
              x: tx * TILE + TILE / 2,
              y: ty * TILE + TILE - 4,
              texture: "nature/bush_green",
              flip: k < 0.62,
            }),
          );
        } else {
          blockNatureFootprint(
            world,
            addStaticProp(world, {
              kind: "rock",
              tx,
              ty,
              x: tx * TILE + TILE / 2,
              y: ty * TILE + TILE - 4,
              texture: guild ? "nature/rock_large" : "nature/rock_mossy",
              flip: k < 0.9,
            }),
          );
        }
      }
    }
  }

  // 河岸芦苇
  for (let ty = 8; ty < H - 8; ty += 2) {
    for (let tx = 8; tx < W - 8; tx += 2) {
      const idx = world.idx(tx, ty);
      if (!world.water[idx] && !world.blocked[idx] && !world.reserved[idx] && world.tileAt(tx, ty) === TILE_ID.SAND) {
        if (hash2(tx, ty, seed + 71) < 0.34) {
          addStaticProp(world, {
            kind: "reeds",
            tx,
            ty,
            x: tx * TILE + TILE / 2,
            y: ty * TILE + TILE - 2,
            texture: "nature/reeds",
            flip: hash2(tx, ty, seed + 73) < 0.5,
          });
        }
      }
      // 水面睡莲（只装饰）
      if (world.water[idx] && hash2(tx, ty, seed + 79) < 0.035) {
        addStaticProp(world, {
          kind: "lily",
          tx,
          ty,
          x: tx * TILE + TILE / 2,
          y: ty * TILE + TILE / 2,
          texture: "nature/lily_pad",
          sortY: ty * TILE + 4,
        });
      }
    }
  }
}

function carveWildAccess(world: StaticWorld): void {
  const matrix: number[][] = new Array(H);
  for (let y = 0; y < H; y++) {
    const row = new Array<number>(W);
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const permanent = world.blocked[idx] === 1 && !world.treeAt.has(idx);
      row[x] = permanent ? 1 : 0;
    }
    matrix[y] = row;
  }
  const grid = new PF.Grid(matrix);
  const finder = new PF.AStarFinder({ allowDiagonal: false, heuristic: PF.Heuristic.manhattan });
  const [stx, sty] = clampTile(79, 146);
  const targets: [number, number][] = [];
  for (const poi of world.pois) {
    // POI 本体 3×2 已实心，寻路目标改为南侧交互站位
    const cands: [number, number][] = [
      [poi.x, poi.y + 1],
      [poi.x, poi.y + 2],
      [poi.x + 1, poi.y + 1],
      [poi.x - 1, poi.y + 1],
      [poi.x + 2, poi.y + 1],
      [poi.x - 2, poi.y + 1],
    ];
    for (const c of cands) {
      if (world.inBounds(c[0], c[1]) && matrix[c[1]][c[0]] === 0 && !world.road[world.idx(c[0], c[1])]) {
        targets.push(c);
        break;
      }
    }
  }
  for (const { pond } of PONDS) targets.push([pond.fishTile.x, pond.fishTile.y]);
  for (const f of world.fields) targets.push([f.x + Math.floor(f.w / 2), f.y + Math.floor(f.h / 2)]);
  try {
    for (const [tx, ty] of targets) {
      let t = clampTile(tx, ty);
      if (matrix[t[1]][t[0]] === 1) {
        // 目标格本身被永久阻挡时，不影响；跳过。
        continue;
      }
      const path = finder.findPath(stx, sty, t[0], t[1], grid);
      if (!path.length) continue;
      for (const [px, py] of path) {
        if (px === stx && py === sty) continue;
        const idx = py * W + px;
        const tree = world.treeAt.get(idx);
        if (tree) {
          tree.hidden = true;
          world.blocked[idx] = 0;
          world.treeAt.delete(idx);
        }
      }
      // 目标周围再清一圈树，避免被围住。
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = t[0] + dx;
          const ny = t[1] + dy;
          if (!world.inBounds(nx, ny)) continue;
          const idx = ny * W + nx;
          const tree = world.treeAt.get(idx);
          if (tree && dx !== 0 && dy !== 0) {
            // 只保留斜角树，保留通道感
          } else if (tree) {
            tree.hidden = true;
            world.blocked[idx] = 0;
            world.treeAt.delete(idx);
          }
        }
      }
    }
  } finally {
    // 重新构建空间分桶
    world.buckets.clear();
    world.props = world.props.filter((p) => !p.hidden);
    for (const p of world.props) {
      const key = `${Math.floor(p.tx / 8)},${Math.floor(p.ty / 8)}`;
      const list = world.buckets.get(key);
      if (list) list.push(p);
      else world.buckets.set(key, [p]);
    }
  }
}

function nearestFreeTile(world: StaticWorld, tx: number, ty: number, radius = 5): [number, number] {
  if (world.inBounds(tx, ty) && !world.isBlockedTile(tx, ty)) return [tx, ty];
  for (let r = 1; r <= radius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (world.inBounds(nx, ny) && !world.isBlockedTile(nx, ny)) return [nx, ny];
      }
    }
  }
  return [tx, ty];
}

function pxOfTileSafe(world: StaticWorld, tx: number, ty: number, radius = 5): Vec2 {
  const [nx, ny] = nearestFreeTile(world, tx, ty, radius);
  return world.tileToPx(nx, ny);
}

function computeNpcSpots(world: StaticWorld): void {
  // 每个聚落的 NPC 列表
  const bySettlement = new Map<SettlementId, typeof NPC_PROFILES>();
  for (const p of NPC_PROFILES) {
    const arr = bySettlement.get(p.settlementId) ?? [];
    arr.push(p);
    bySettlement.set(p.settlementId, arr);
  }
  const socialOffsets: [number, number][] = [
    [-5, 4],
    [-4, 4],
    [-2, 4],
    [-6, 3],
    [-3, 5],
    [-9, 4],
  ];
  for (const s of SETTLEMENTS) {
    const { cx, cy } = s;
    const list = bySettlement.get(s.id) ?? [];
    const settlementBuildings = world.buildings.filter((b) => b.settlementId === s.id);
    const hall = settlementBuildings.find((b) => b.kind === "hall");
    const workshop = settlementBuildings.find((b) => b.kind === "workshop");
    const guildHall = settlementBuildings.find((b) => b.kind === "guild_hall");
    const field = world.fields.find((f) => f.settlementId === s.id && f.owner === "npc");
    const pond = PONDS.find((p) => p.settlementId === s.id)?.pond;
    const patrolTiles: [number, number][] = [
      [cx - 16, cy - 6],
      [cx - 2, cy - 6],
      [cx + 12, cy - 6],
      [cx + 12, cy + 8],
      [cx - 2, cy + 8],
      [cx - 16, cy + 8],
    ];
    const patrol = patrolTiles.map(([x, y]) => pxOfTileSafe(world, x, y, 3));
    const herbSpot = pxOfTileSafe(world, cx + 23, cy - 1, 4);
    const evacBase: [number, number][] = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const home = world.buildingById[p.homeBuildingId];
      if (!home) throw new Error(`missing home building ${p.homeBuildingId} for npc ${p.id}`);
      const homeDoor = world.outsideDoorPx(home);
      const homeInside = world.localToPx(home, home.indoorSpot);
      const socialTile: [number, number] = [cx + socialOffsets[i % socialOffsets.length][0], cy + socialOffsets[i % socialOffsets.length][1]];
      const socialSpot = pxOfTileSafe(world, socialTile[0], socialTile[1], 3);
      const evacTile: [number, number] = [cx - 9 + ((i * 2) % 4), cy + 5 + (i % 2)];
      const evacSpot = pxOfTileSafe(world, evacTile[0], evacTile[1], 3);
      evacBase.push(evacTile);

      let workSpot: Vec2;
      let fishSpot: Vec2 | undefined;
      switch (p.role) {
        case "farmer":
          workSpot = field ? pxOfTileSafe(world, field.x + Math.floor(field.w / 2), field.y + Math.floor(field.h / 2), 2) : socialSpot;
          break;
        case "builder":
          workSpot = workshop ? world.localToPx(workshop, workshop.indoorSpot) : homeInside;
          break;
        case "baker":
        case "innkeeper":
          workSpot = homeInside;
          break;
        case "herbalist":
          workSpot = herbSpot;
          break;
        case "elder":
          workSpot = hall ? world.localToPx(hall, hall.indoorSpot) : socialSpot;
          break;
        case "fisherman":
          if (pond) {
            fishSpot = pxOfTileSafe(world, pond.fishTile.x, pond.fishTile.y, 2);
            workSpot = fishSpot;
          } else {
            workSpot = socialSpot;
          }
          break;
        case "guard":
          workSpot = patrol[0];
          break;
        case "merchant":
          workSpot = guildHall ? world.localToPx(guildHall, guildHall.indoorSpot) : homeInside;
          break;
        case "child":
        case "villager":
        default:
          workSpot = socialSpot;
          break;
      }

      const spots: NpcSpots = {
        homeDoor,
        homeInside,
        workSpot,
        socialSpot,
        evacSpot,
        fishSpot,
        patrol,
      };
      world.npcSpots[p.id] = spots;

      const startTile: [number, number] = [cx - 4 + (i % 8), cy + 3 + Math.floor(i / 8)];
      world.npcStart[p.id] = pxOfTileSafe(world, startTile[0], startTile[1], 3);
    }
  }
}

let cached: StaticWorld | null = null;

/** 单例入口：生成一次静态世界，所有系统共享只读地形与建筑定义。 */
export function getStaticWorld(): StaticWorld {
  if (!cached) cached = buildWorld(WORLD_SEED);
  return cached;
}

/** 仅供测试：生成一份独立世界实例。 */
export function createStaticWorld(): StaticWorld {
  return buildWorld(WORLD_SEED);
}

export function cropDef(crop: "carrot" | "wheat") {
  return CROPS[crop];
}