import { openDB, type IDBPDatabase } from "idb";
import { z } from "zod";
import { MAP_H, MAP_W, STATE_VERSION, type GameState } from "../sim/types";

export const DB_NAME = "eden-world-v2";
export const STORE_NAME = "saves";
export const SAVE_SLOTS = ["auto", "manual1", "manual2", "manual3"] as const;
export type SaveSlot = (typeof SAVE_SLOTS)[number];

export interface SaveRecord {
  slot: SaveSlot;
  state: GameState;
  savedAt: number;
  label: string;
  version: number;
}

export interface SaveSlotInfo {
  slot: SaveSlot;
  label: string;
  savedAt: number;
  day: number;
  exists: boolean;
}

// 只用 Zod 校验核心结构，不重建/不裁剪对象字段；校验通过后仍使用原始对象。
const NpcLite = z.object({
  id: z.string(),
  name: z.string(),
  settlementId: z.string(),
  x: z.number(),
  y: z.number(),
  trust: z.number(),
  belief: z.record(z.string(), z.number()),
});
const FactionLite = z.object({
  id: z.string(),
  name: z.string(),
  metrics: z.object({
    food: z.number(),
    treasury: z.number(),
    materials: z.number(),
    infrastructure: z.number(),
    morale: z.number(),
    military: z.number(),
    diplomacy: z.number(),
  }),
});
const StateSchema = z.object({
  version: z.number(),
  seed: z.number(),
  totalMinutes: z.number(),
  tickCount: z.number(),
  weather: z.object({ kind: z.string(), intensity: z.number(), untilAbs: z.number() }),
  player: z.object({
    x: z.number(),
    y: z.number(),
    dir: z.string(),
    stamina: z.number(),
    maxStamina: z.number(),
    inventory: z.object({
      carrot: z.number(),
      bread: z.number(),
      soup: z.number(),
      herb: z.number(),
      fish: z.number(),
      wood: z.number(),
      stone: z.number(),
      iron: z.number(),
      medicine: z.number(),
    }),
  }),
  npcs: z.record(z.string(), NpcLite),
  buildings: z.record(z.string(), z.object({ id: z.string(), built: z.boolean(), condition: z.number(), damaged: z.boolean() })),
  plots: z.array(z.object({ id: z.string(), x: z.number(), y: z.number(), growth: z.number() })),
  settlements: z.record(z.string(), z.object({ id: z.string(), prosperity: z.number(), stock: z.record(z.string(), z.number()) })),
  tasks: z.array(z.object({ id: z.string(), type: z.string(), status: z.string() })),
  projects: z.array(z.object({ id: z.string(), stage: z.number(), active: z.boolean() })),
  bridges: z.array(z.object({ id: z.string(), damaged: z.boolean() })),
  disaster: z
    .object({
      id: z.string(),
      type: z.string(),
      phase: z.string(),
      targetSettlementId: z.string(),
      severity: z.number(),
    })
    .nullable(),
  disasterSchedule: z.object({ nextDay: z.number(), history: z.array(z.unknown()) }),
  factions: z.object({
    league: FactionLite,
    guild: FactionLite,
    watch: FactionLite,
  }),
  relations: z.record(z.string(), z.object({ trust: z.number(), trade: z.number(), tension: z.number() })),
  treaties: z.array(z.unknown()),
  caravans: z.array(z.object({ id: z.string(), routeId: z.string() })),
  wildlife: z.array(z.object({ id: z.string(), kind: z.string(), x: z.number(), y: z.number() })),
  god: z.object({ authority: z.number(), maxAuthority: z.number(), alertness: z.number(), interventions: z.array(z.unknown()) }),
  chronicle: z.array(z.unknown()),
  flags: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
});

const RecordSchema = z.object({
  state: StateSchema,
  savedAt: z.number(),
  label: z.string().optional(),
  version: z.number().optional(),
});

let dbPromise: Promise<IDBPDatabase> | null = null;
function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      },
    });
  }
  return dbPromise;
}

export async function saveSlot(slot: SaveSlot, state: GameState, label = ""): Promise<boolean> {
  try {
    const db = await getDb();
    const rec: SaveRecord = {
      slot,
      state,
      savedAt: Date.now(),
      label: label || `第 ${Math.floor(state.totalMinutes / 1440) + 1} 日`,
      version: STATE_VERSION,
    };
    await db.put(STORE_NAME, rec, slot);
    return true;
  } catch (err) {
    console.warn("[eden] 存档失败（IndexedDB 不可用？）", err);
    return false;
  }
}

export async function loadSlot(slot: SaveSlot): Promise<SaveRecord | null> {
  try {
    const db = await getDb();
    const raw = await db.get(STORE_NAME, slot);
    if (!raw) return null;
    const check = validateSaveState(raw);
    if (!check.ok) {
      // 自动档损坏时删除坏档，避免反复卡在错误状态；手动档保留原样。
      if (slot === "auto") await db.delete(STORE_NAME, slot);
      console.warn("[eden] 存档校验失败：", check.error);
      return null;
    }
    return { ...(raw as SaveRecord), state: raw.state as GameState, slot };
  } catch (err) {
    console.warn("[eden] 读档失败", err);
    return null;
  }
}

export async function deleteSlot(slot: SaveSlot): Promise<void> {
  try {
    const db = await getDb();
    await db.delete(STORE_NAME, slot);
  } catch {
    // 忽略
  }
}

export async function listSlots(): Promise<SaveSlotInfo[]> {
  const out: SaveSlotInfo[] = [];
  try {
    const db = await getDb();
    for (const slot of SAVE_SLOTS) {
      const raw = await db.get(STORE_NAME, slot);
      if (raw && typeof raw === "object" && raw.state && typeof raw.state.totalMinutes === "number") {
        out.push({
          slot,
          label: typeof raw.label === "string" ? raw.label : "",
          savedAt: typeof raw.savedAt === "number" ? raw.savedAt : 0,
          day: Math.floor(raw.state.totalMinutes / 1440) + 1,
          exists: true,
        });
      } else {
        out.push({ slot, label: "", savedAt: 0, day: 0, exists: false });
      }
    }
  } catch {
    for (const slot of SAVE_SLOTS) out.push({ slot, label: "", savedAt: 0, day: 0, exists: false });
  }
  return out;
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

/** 校验导入的存档文本或对象；成功时返回游戏状态引用（不修改原始字段）。 */
export function validateSaveState(input: unknown): { ok: true; state: GameState } | { ok: false; error: string } {
  try {
    const raw = typeof input === "string" ? JSON.parse(input) : input;
    const parsed = RecordSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { ok: false, error: `存档结构不合法（${issue.path.join(".") || "根对象"}）：${issue.message}` };
    }
    const st = raw as { state: Record<string, unknown>; version?: unknown };
    const state = st.state as Record<string, unknown>;
    if (state.version !== STATE_VERSION) {
      return { ok: false, error: `存档版本不兼容：需要版本 ${STATE_VERSION}，读到 ${String(state.version)}` };
    }
    if (st.version !== undefined && st.version !== STATE_VERSION) {
      return { ok: false, error: `存档记录版本不兼容：需要版本 ${STATE_VERSION}` };
    }
    if (Object.keys(state.npcs as object).length < 30) return { ok: false, error: "存档中居民数量异常" };
    const settlements = state.settlements as Record<string, unknown>;
    for (const sid of ["hebancun", "suiqiao", "shuangshi", "tiezhen", "wanglin", "luming"]) {
      if (!settlements[sid]) return { ok: false, error: `存档缺少聚落 ${sid}` };
    }
    const player = state.player as { x: number; y: number };
    const maxX = MAP_W * 32;
    const maxY = MAP_H * 32;
    if (!Number.isFinite(player.x) || !Number.isFinite(player.y) || player.x < 0 || player.y < 0 || player.x > maxX || player.y > maxY) {
      return { ok: false, error: "存档中的玩家位置超出世界范围" };
    }
    return { ok: true, state: raw as { state: GameState }["state"] };
  } catch (err) {
    return { ok: false, error: `无法解析存档：${err instanceof Error ? err.message : String(err)}` };
  }
}