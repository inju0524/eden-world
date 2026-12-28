import { GridNav } from "../core/nav";
import { clamp } from "../core/rng";
import {
  BUILDING_SPECS,
  CROPS,
  DISASTER_DEFS,
  FACTIONS,
  FACTION_ORDER,
  FIELD_SPECS,
  FIRST_DISASTER_DAY,
  INITIAL_INVENTORY,
  INITIAL_STOCK,
  NPC_PROFILES,
  NPC_MAP,
  POI_DEFS,
  PROVIDENCE_DEFS,
  RECIPES,
  ROLE_ACTIVITY,
  ROLE_LABELS,
  SETTLEMENTS,
  SETTLEMENT_MAP,
  START_ABS_MINUTE,
  START_DAY,
  WILDLIFE_SPAWNS,
  type FieldSpec,
  type RouteDef,
} from "../data/content";
import {
  isExpertFor,
  parsePlayerDialogue,
  prepThreshold,
  resolveNpcDialogue,
  type DialogueIntent,
  type NpcDialogueContext,
  type RequestJobKind,
  type ResolvedDialogue,
} from "./dialogueRules";
import {
  computeDominance,
  describeAction,
  pickAutoBalanceAction,
  targetFactionIdOf,
  validateProvidence,
  type ProvidenceAction,
} from "./godRules";
import {
  MAP_H,
  MAP_W,
  MINUTES_PER_DAY,
  STATE_VERSION,
  TICK_SECONDS,
  TILE,
  type Aftermath,
  type BridgeState,
  type BuildProject,
  type BuildingDef,
  type BuildingState,
  type CaravanState,
  type ChronicleEntry,
  type Direction,
  type DisasterHistoryEntry,
  type DisasterPhase,
  type DisasterPlan,
  type DisasterType,
  type FarmPlot,
  type FactionId,
  type FactionState,
  type GameState,
  type Inventory,
  type Memory,
  type NpcState,
  type NpcSpots,
  type OmenEntry,
  type PendingWarning,
  type PlayerState,
  type PoiDef,
  type SettlementId,
  type SettlementState,
  type SettlementStock,
  type StockKey,
  type Task,
  type TaskType,
  type Treaty,
  type Vec2,
  type WildlifeState,
} from "./types";
import { applyBuildingCollision, getStaticWorld, type StaticWorld } from "./worldgen";

const TICK_GAME_MINUTES = TICK_SECONDS * 2; // 0.2 游戏分钟 / tick
const NPC_WALK_PX_PER_TICK = 5.8; // 58 px / 游戏分钟，1x 下约 2 格/秒
const CARAVAN_PX_PER_GAME_MINUTE = 5.5;
const ACTIVE_RADIUS_TILES = 78;

const SEASON_NAMES: Record<string, string> = { spring: "春", summer: "夏", autumn: "秋", winter: "冬" };

export type SimEvent =
  | { type: "toast"; text: string; tone?: "info" | "good" | "warn" | "bad" | "god" }
  | { type: "sfx"; name: string }
  | { type: "fx"; kind: string; x?: number; y?: number; text?: string; id?: string }
  | { type: "disasterPhase"; phase: DisasterPhase; disasterId: string; text: string }
  | { type: "disasterPeak"; disasterId: string }
  | { type: "disasterDone"; disasterId: string }
  | { type: "god"; text: string; action: string }
  | { type: "worldChanged" }
  | { type: "dayChanged"; day: number };

export interface DialogueOutcome {
  npcId: string;
  npcName: string;
  intent: DialogueIntent;
  stance: ResolvedDialogue["stance"];
  stanceLabel: string;
  reply: string;
  effects: string[];
  trustDelta: number;
  beliefDelta: Partial<Record<DisasterType, number>>;
  trustAfter: number;
  beliefAfter: number;
  createdTaskTitle?: string;
}

export interface InteractionInfo {
  kind: "npc" | "stove" | "bed" | "chest" | "task" | "plot_player" | "notice" | "well" | "poi" | "wildlife" | "project" | "info";
  label: string;
  npcId?: string;
  taskId?: string;
  plotId?: string;
  buildingId?: string;
  poiId?: string;
  wildlifeId?: string;
  settlementId?: SettlementId;
}

export interface InteractionResult {
  kind: "none" | "npc" | "ui" | "text";
  ui?: "inventory" | "journal" | "map";
  text?: string;
  npcId?: string;
  tone?: "info" | "good" | "warn" | "bad" | "god";
}

export interface ProvidenceResult {
  ok: boolean;
  reason?: string;
  text?: string;
  cost?: number;
  omen?: OmenEntry;
}

export interface GodReply {
  reply: string;
  action: ProvidenceAction;
  actionApplied: boolean;
  actionSummary: string;
  source: "offline";
}

type DayPhase = "sleep" | "breakfast" | "work_am" | "social_noon" | "work_pm" | "social_eve" | "home_eve";

interface NpcRuntime {
  path: Vec2[];
  pathIndex: number;
  destKey: string;
  destX: number;
  destY: number;
  taskId?: string;
  phaseKey: string;
  nextThinkAbs: number;
  active: boolean;
  arrived: boolean;
  stuckMinutes: number;
  lastInsideCheckTile: string;
}

interface PlotTaskMeta {
  target: Vec2;
  title: string;
  priority: number;
  duration: number;
}

function seasonOfDay(day: number): "spring" | "summer" | "autumn" | "winter" {
  const idx = Math.floor((day - 1) / 28) % 4;
  return (["spring", "summer", "autumn", "winter"] as const)[idx];
}

function dayPhaseOf(minuteOfDay: number): DayPhase {
  if (minuteOfDay >= 22 * 60 || minuteOfDay < 6 * 60) return "sleep";
  if (minuteOfDay < 7 * 60) return "breakfast";
  if (minuteOfDay < 12 * 60) return "work_am";
  if (minuteOfDay < 14 * 60) return "social_noon";
  if (minuteOfDay < 18 * 60) return "work_pm";
  if (minuteOfDay < 20 * 60) return "social_eve";
  return "home_eve";
}

function pairKey(a: FactionId, b: FactionId): string {
  return [a, b].sort().join("|");
}

export function settlementName(id: SettlementId): string {
  return SETTLEMENT_MAP[id].name;
}

function factionBaseOf(id: FactionId) {
  return FACTIONS[id];
}

function emptyAftermath(): Aftermath {
  return { lostPlotIds: [], damagedBuildingIds: [], damagedBridgeIds: [], scorchCells: [], silt: false, notes: [] };
}

function beliefBaseline(trait: NpcState["trait"]): number {
  switch (trait) {
    case "cautious":
      return 0.08;
    case "diligent":
      return 0.05;
    case "kind":
      return 0.03;
    case "calm":
      return 0.02;
    default:
      return 0;
  }
}

export function createInitialState(world: StaticWorld): GameState {
  const now = START_ABS_MINUTE;
  const day = Math.floor(now / MINUTES_PER_DAY) + 1;
  const player: PlayerState = {
    x: world.spawn.x,
    y: world.spawn.y,
    dir: "up",
    stamina: 100,
    maxStamina: 100,
    inventory: { ...INITIAL_INVENTORY },
    restedDay: 0,
    drivenWildlife: [],
  };
  const npcs: Record<string, NpcState> = {};
  for (const p of NPC_PROFILES) {
    const b = beliefBaseline(p.trait);
    const start = world.npcStart[p.id] ?? world.spawn;
    const seedN = (p.id.charCodeAt(0) * 31 + p.id.charCodeAt(p.id.length - 1)) % 100;
    npcs[p.id] = {
      id: p.id,
      name: p.name,
      role: p.role,
      sprite: p.sprite,
      factionId: p.factionId,
      settlementId: p.settlementId,
      homeBuildingId: p.homeBuildingId,
      x: start.x,
      y: start.y,
      dir: "down",
      activity: "在广场附近和邻里打招呼",
      trust: p.trust,
      belief: { flood: b, storm: b, fire: b, drought: b, beasts: b },
      hunger: 18 + (seedN % 20),
      energy: 78 + (seedN % 16),
      social: 55 + (seedN % 20),
      mood: 62 + (seedN % 14),
      memories: [
        {
          id: `mem_${p.id}_init`,
          day,
          minute: 420,
          source: "event",
          kind: "social",
          summary: `住在${settlementName(p.settlementId)}。${p.bio}`,
          salience: 4,
          confidence: 1,
          verified: true,
        },
      ],
      pendingWarnings: [],
      warnCountsToday: {},
      socialGainDay: 0,
      trait: p.trait,
      bio: p.bio,
    };
  }

  const buildings: Record<string, BuildingState> = {};
  for (const b of world.buildings) {
    buildings[b.id] = {
      id: b.id,
      condition: 100,
      damaged: false,
      built: !b.isProject,
      constructionStage: b.isProject ? 0 : undefined,
      constructionTotal: b.isProject ? 4 : undefined,
    };
  }

  const settlements = {} as Record<SettlementId, SettlementState>;
  for (const s of SETTLEMENTS) {
    const stock: SettlementStock = { ...INITIAL_STOCK[s.id] };
    if (s.id === "hebancun") {
      // 河畔新居的备料已经从村仓拨出
      stock.wood = Math.max(0, stock.wood - 18);
      stock.stone = Math.max(0, stock.stone - 8);
      stock.tools = Math.max(0, stock.tools - 2);
    }
    settlements[s.id] = {
      id: s.id,
      stock,
      prosperity: s.id === "hebancun" ? 58 : s.id === "suiqiao" ? 64 : s.id === "shuangshi" ? 62 : s.id === "tiezhen" ? 48 : s.id === "wanglin" ? 55 : 50,
      lastMacroDay: day,
      prepDone: 0,
      prepTarget: 0,
      cleanSiltLeft: 0,
    };
  }

  // 农田初始状态
  const plots: FarmPlot[] = [];
  for (const fs of FIELD_SPECS) {
    let i = 0;
    for (let y = fs.y; y < fs.y + fs.h; y++) {
      for (let x = fs.x; x < fs.x + fs.w; x++) {
        const h = ((x * 73856093) ^ (y * 19349663) ^ (fs.id.length * 83492791)) >>> 0;
        const r1 = (h % 100) / 100;
        const r2 = ((h >> 8) % 1000) / 1000;
        const playerField = fs.owner === "player";
        const planted = playerField ? false : r1 > 0.16;
        plots.push({
          id: `${fs.id}:${x},${y}`,
          fieldId: fs.id,
          settlementId: fs.settlementId,
          x,
          y,
          owner: fs.owner,
          crop: fs.crop,
          planted,
          watered: planted ? r2 < 0.3 : false,
          growth: planted ? Math.floor(6 + r2 * 112) : 0,
          damaged: false,
        });
        i++;
      }
    }
  }

  const factions = {} as Record<FactionId, FactionState>;
  for (const id of FACTION_ORDER) {
    const f = FACTIONS[id];
    factions[id] = {
      id,
      name: f.name,
      shortName: f.shortName,
      color: f.color,
      seat: f.seat,
      role: f.role,
      blurb: f.blurb,
      metrics: { ...f.metrics } as unknown as FactionState["metrics"],
      opportunities: 0,
      dominanceStreak: 0,
      lastOpportunityDay: 0,
    };
  }

  const relations: GameState["relations"] = {
    "guild|league": { trust: 55, trade: 72, tension: 22 },
    "guild|watch": { trust: 42, trade: 48, tension: 38 },
    "league|watch": { trust: 50, trade: 55, tension: 26 },
  };
  const treaties: Treaty[] = [
    { id: "treaty_guild_league", pair: "guild|league", type: "trade", sinceDay: 1, note: "粮铁互市：北境铁器换中央平原的粮食与菜蔬。" },
    { id: "treaty_guild_watch", pair: "guild|watch", type: "trade", sinceDay: 1, note: "林铁互市：雾杉林木材与草药换灰脊铁器。" },
    { id: "treaty_league_watch", pair: "league|watch", type: "trade", sinceDay: 1, note: "粮木互市：河畔联盟用余粮换守望的木材和草药。" },
  ];

  // 先让几支商队在路上，世界从开局就在流动
  const caravans: CaravanState[] = [];
  const seedRoutes: { idx: number; progress: number }[] = [
    { idx: 0, progress: 0.22 },
    { idx: 1, progress: 0.58 },
    { idx: 2, progress: 0.35 },
    { idx: 3, progress: 0.74 },
    { idx: 4, progress: 0.42 },
  ];
  for (const sr of seedRoutes) {
    const r = ROUTE_DEFS_local(sr.idx);
    caravans.push({
      id: `caravan_${r.id}_0`,
      routeId: r.id,
      from: r.from,
      to: r.to,
      factionId: r.factionId,
      goods: { ...r.forwardGoods },
      progress: sr.progress,
      direction: 1,
      note: r.note,
    });
  }

  const wildlife: WildlifeState[] = [];
  let wi = 0;
  for (const sp of WILDLIFE_SPAWNS) {
    for (let k = 0; k < sp.count; k++) {
      const ang = ((wi * 137.5) % 360) * (Math.PI / 180);
      const dist = ((wi * 53) % 100) / 100;
      const x = (sp.x + Math.cos(ang) * sp.radius * dist) * TILE + TILE / 2;
      const y = (sp.y + Math.sin(ang) * sp.radius * dist) * TILE + TILE / 2;
      wildlife.push({
        id: `wild_${sp.kind}_${wi}`,
        kind: sp.kind,
        name: sp.name,
        x,
        y,
        homeX: sp.x * TILE + TILE / 2,
        homeY: sp.y * TILE + TILE / 2,
        radius: sp.radius,
        dir: "down",
        mode: "wander",
        targetX: x,
        targetY: y,
        threat: sp.threat,
        cooldownUntilMinute: 0,
      });
      wi++;
    }
  }

  const buildingsCount = world.buildings.length;
  const chronicle: ChronicleEntry[] = [
    { id: "chr_init_1", absMinute: now, day, minute: 420, kind: "general", text: "你在河畔村广场醒来，身上只有几件换洗衣物和一袋干粮。这里的人管这片大陆叫伊甸世界。" },
    { id: "chr_init_2", absMinute: now, day, minute: 420, kind: "project", text: "河畔村正在筹建「河畔新居」，木料和石料已从村仓拨出，木匠托马斯在等一个帮手。" },
    { id: "chr_init_3", absMinute: now, day, minute: 420, kind: "general", text: "银脉河把河畔联盟与东北的北境商会、东南的山林守望隔开。三国各有所长，彼此牵制，暂时相安无事。" },
  ];

  const state: GameState = {
    version: STATE_VERSION,
    seed: world.seed,
    totalMinutes: now,
    tickCount: 0,
    rngCounters: {},
    weather: { kind: "clear", intensity: 0.15, untilAbs: now + 360 },
    player,
    npcs,
    buildings,
    plots,
    settlements,
    tasks: [],
    projects: [
      {
        id: "proj_heban_new_home",
        settlementId: "hebancun",
        buildingId: "heban_new_home",
        name: "河畔新居",
        type: "new",
        stage: 0,
        totalStages: 4,
        materials: { wood: 18, stone: 8, tools: 2 },
        materialsPaid: true,
        active: true,
      },
    ],
    bridges: world.bridges.map((b) => ({ ...b, damaged: false, repaired: true })),
    disaster: null,
    disasterSchedule: {
      nextDay: FIRST_DISASTER_DAY,
      nextType: "flood",
      nextSettlementId: "hebancun",
      graceUntilDay: FIRST_DISASTER_DAY - 1,
      lastDisasterDay: 0,
      history: [],
    },
    factions,
    relations,
    treaties,
    caravans,
    wildlife,
    god: {
      authority: 60,
      maxAuthority: 100,
      favor: 22,
      alertness: 0,
      factionAlertness: { league: 0, guild: 0, watch: 0 },
      lastRegenDay: day,
      lastAutoDay: day,
      actionCooldowns: {},
      targetCooldowns: {},
      interventions: [],
      todayInterventions: { day, count: 0, targetFactionIds: [] },
      totalInterventions: 0,
    },
    chronicle,
    discoveredPois: [],
    flags: { playerSeeds: 12 },
    nextId: 1,
  };

  // 初始杂项数据：flag 和任务
  void buildingsCount;
  return state;
}

function ROUTE_DEFS_local(idx: number): RouteDef {
  // 与 content.ts 中 ROUTE_DEFS 顺序保持一致；由 engine 外静态引用避免循环初始化顺序问题。
  return ROUTE_TABLE[idx];
}
import { ROUTE_DEFS as ROUTE_TABLE } from "../data/content";

/** 给渲染/UI 用：取商队在路线上的像素位置与朝向。 */
export function caravanPosition(route: { points: Vec2[]; lengthPx: number }, progress: number): { x: number; y: number; dir: Direction } {
  const pts = route.points;
  if (pts.length === 0) return { x: 0, y: 0, dir: "down" };
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, dir: "down" };
  let target = clamp(progress, 0, 1) * route.lengthPx;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (target <= seg || i === pts.length - 1) {
      const t = seg <= 0 ? 0 : Math.min(1, target / seg);
      const x = pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t;
      const y = pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t;
      const dx = pts[i].x - pts[i - 1].x;
      const dy = pts[i].y - pts[i - 1].y;
      const dir: Direction = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "down" : "up";
      return { x, y, dir };
    }
    target -= seg;
  }
  const last = pts[pts.length - 1];
  return { x: last.x, y: last.y, dir: "down" };
}

export class GameEngine {
  readonly world: StaticWorld;
  readonly nav: GridNav;
  state: GameState;
  events: SimEvent[] = [];
  private accumulator = 0;
  private lastMinuteProcessed = 0;
  private lastDayProcessed = 1;
  private runtimes = new Map<string, NpcRuntime>();
  private wildNextAt = new Map<string, number>();
  private pendingRefund = new Map<string, number>();
  private worldVersion = 0;
  private offlineGodHints: string[] = [];

  constructor(opts: { world?: StaticWorld; state?: GameState } = {}) {
    this.world = opts.world ?? getStaticWorld();
    this.nav = new GridNav(this.world);
    this.state = opts.state ?? createInitialState(this.world);
    if (opts.state) this.adoptLoadedState(this.state);
    this.initRuntime();
  }

  // ───────────────────────── 基础时间与事件 ─────────────────────────

  get day(): number {
    return Math.floor(this.state.totalMinutes / MINUTES_PER_DAY) + 1;
  }

  get minuteOfDay(): number {
    return Math.floor(this.state.totalMinutes % MINUTES_PER_DAY);
  }

  get hour(): number {
    return Math.floor(this.minuteOfDay / 60);
  }

  get season(): "spring" | "summer" | "autumn" | "winter" {
    return seasonOfDay(this.day);
  }

  get dayOfSeason(): number {
    return ((this.day - 1) % 28) + 1;
  }

  dateLabel(): string {
    return `${SEASON_NAMES[this.season]} ${this.dayOfSeason}日`;
  }

  timeLabel(): string {
    const m = this.minuteOfDay;
    const h = Math.floor(m / 60);
    const mm = Math.floor(m % 60);
    return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }

  get abs(): number {
    return this.state.totalMinutes;
  }

  emit(e: SimEvent): void {
    this.events.push(e);
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  private toast(text: string, tone: "info" | "good" | "warn" | "bad" | "god" = "info"): void {
    this.emit({ type: "toast", text, tone });
  }

  private newId(prefix: string): string {
    const id = `${prefix}_${this.state.nextId}`;
    this.state.nextId++;
    return id;
  }

  private chronicle(text: string, kind: ChronicleEntry["kind"] = "general"): void {
    const absMinute = this.state.totalMinutes;
    const day = this.day;
    const minute = this.minuteOfDay;
    this.state.chronicle.push({
      id: this.newId("chr"),
      absMinute,
      day,
      minute,
      kind,
      text,
    });
    if (this.state.chronicle.length > 120) this.state.chronicle.splice(0, this.state.chronicle.length - 120);
  }

  // ───────────────────────── 初始化与读档 ─────────────────────────

  private adoptLoadedState(state: GameState): void {
    // 兼容旧状态字段缺省
    state.version = STATE_VERSION;
    state.weather ??= { kind: "clear", intensity: 0.1, untilAbs: state.totalMinutes + 120 };
    state.god.todayInterventions ??= { day: this.day, count: 0, targetFactionIds: [] };
    state.god.factionAlertness ??= { league: 0, guild: 0, watch: 0 };
    state.discoveredPois ??= [];
    state.projects ??= [];
    state.bridges ??= [];
    this.lastMinuteProcessed = Math.floor(state.totalMinutes);
    this.lastDayProcessed = Math.floor(state.totalMinutes / MINUTES_PER_DAY) + 1;
    // 重新应用已建成建筑的碰撞（静态世界可能带有上次运行的残留）
    for (const b of this.world.buildings) {
      const bs = state.buildings[b.id];
      if (bs?.built) applyBuildingCollision(this.world, b, true);
    }
    // 受损桥梁按状态阻断桥面，修复后恢复通行
    this.syncBridgeCollisions();
    this.nav.rebuild();
  }

  /** 以 state.bridges[].damaged 为准同步桥面 blocked（受损=不可通行）。 */
  private syncBridgeCollisions(): void {
    const w = this.world;
    for (const br of this.state.bridges) {
      for (let ty = br.y; ty < br.y + br.h; ty++) {
        for (let tx = br.x; tx < br.x + br.w; tx++) {
          if (!w.inBounds(tx, ty)) continue;
          const idx = w.idx(tx, ty);
          if (w.bridgeMask[idx] !== 1) continue;
          w.blocked[idx] = br.damaged ? 1 : 0;
        }
      }
    }
  }

  private initRuntime(): void {
    this.accumulator = 0;
    this.lastMinuteProcessed = Math.floor(this.state.totalMinutes);
    this.lastDayProcessed = Math.floor(this.state.totalMinutes / MINUTES_PER_DAY) + 1;
    this.runtimes.clear();
    for (const npc of Object.values(this.state.npcs)) {
      this.runtimes.set(npc.id, this.makeRuntime(npc));
      // 读档修正：位置若是落在未建成建筑里，挪到广场
      const bs = npc.insideBuildingId ? this.state.buildings[npc.insideBuildingId] : undefined;
      if (npc.insideBuildingId && !bs?.built) npc.insideBuildingId = undefined;
    }
    this.wildNextAt.clear();
    for (const w of this.state.wildlife) this.wildNextAt.set(w.id, this.abs + 20 + (w.id.length % 30));
    // 重新计算天气和项目任务
    this.computeWeather();
    this.ensureProjectTasks();
    this.ensureAllTasks();
  }

  private makeRuntime(npc: NpcState): NpcRuntime {
    return {
      path: [],
      pathIndex: 0,
      destKey: "",
      destX: npc.x,
      destY: npc.y,
      phaseKey: "",
      nextThinkAbs: this.abs,
      active: this.isSettlementActive(npc.settlementId),
      arrived: true,
      stuckMinutes: 0,
      lastInsideCheckTile: "",
    };
  }

  private resetNpcThinking(npcId?: string): void {
    const list = npcId ? [npcId] : Object.keys(this.state.npcs);
    for (const id of list) {
      const rt = this.runtimes.get(id);
      if (!rt) continue;
      rt.nextThinkAbs = this.abs;
      rt.phaseKey = "";
    }
  }

  private isSettlementActive(id: SettlementId): boolean {
    const s = SETTLEMENT_MAP[id];
    const p = this.state.player;
    const tx = Math.floor(p.x / TILE);
    const ty = Math.floor(p.y / TILE);
    return Math.hypot(s.cx - tx, s.cy - ty) <= ACTIVE_RADIUS_TILES;
  }

  private nearestSettlementToPlayer(): SettlementId {
    const p = this.state.player;
    const tx = p.x / TILE;
    const ty = p.y / TILE;
    let best: SettlementId = "hebancun";
    let bd = Infinity;
    for (const s of SETTLEMENTS) {
      const d = Math.hypot(s.cx - tx, s.cy - ty);
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    return best;
  }

  // ───────────────────────── 主循环 ─────────────────────────

  /** 渲染层每帧调用；timeScale 为 0/1/2/4/8，paused 时不推进模拟。 */
  update(dtSeconds: number, timeScale: number, paused: boolean): void {
    if (paused || timeScale <= 0) return;
    const dt = Math.min(0.25, Math.max(0, dtSeconds));
    this.accumulator += dt * timeScale;
    let ticks = 0;
    const maxTicks = 60;
    while (this.accumulator >= TICK_SECONDS && ticks < maxTicks) {
      this.accumulator -= TICK_SECONDS;
      this.simulateTick();
      ticks++;
    }
    if (ticks >= maxTicks) this.accumulator = 0;
  }

  /** 供测试与调试使用：推进指定游戏分钟数（忽略时间倍率）。 */
  advanceGameMinutes(minutes: number): void {
    const ticks = Math.round(minutes / TICK_GAME_MINUTES);
    for (let i = 0; i < ticks; i++) this.simulateTick();
  }

  /** 直接推进到指定绝对分钟（循环 tick）。 */
  advanceToAbs(targetAbs: number): void {
    let guard = 0;
    while (this.state.totalMinutes + 1e-6 < targetAbs && guard < 4_000_000) {
      this.simulateTick();
      guard++;
    }
  }

  simulateTick(): void {
    const st = this.state;
    st.tickCount++;
    st.totalMinutes = Math.round((st.totalMinutes + TICK_GAME_MINUTES) * 10) / 10;
    const gm = Math.floor(st.totalMinutes);
    while (this.lastMinuteProcessed < gm) {
      this.lastMinuteProcessed++;
      this.onGameMinute(this.lastMinuteProcessed);
    }
    this.tickPlayer(STATE_TICK_SECONDS);
    this.updateAllNpcs();
    this.updateCaravans();
    this.updateWildlife();
  }

  private tickPlayer(dt: number): void {
    const p = this.state.player;
    if (p.stamina < p.maxStamina) {
      // 1x 下每 4 秒回 1 点，主要靠吃饭、喝汤和睡觉恢复
      p.stamina = Math.min(p.maxStamina, p.stamina + dt * 0.25);
    }
  }

  private onGameMinute(absMinute: number): void {
    const st = this.state;
    const day = Math.floor(absMinute / MINUTES_PER_DAY) + 1;
    const mod = absMinute % MINUTES_PER_DAY;
    const hour = Math.floor(mod / 60);

    if (day !== this.lastDayProcessed) {
      this.onNewDay(day);
      this.lastDayProcessed = day;
    }

    // 每分钟：作物生长
    this.growPlots();

    // 每 10 分钟：天气与常规任务刷新
    if (mod % 10 === 0) {
      this.computeWeather();
    }
    if (mod % 15 === 0) {
      this.ensureAllTasks();
    }

    // 整点事件
    if (mod % 60 === 0) {
      this.onHourHour(hour, day, absMinute);
    }

    // 灾害推进（每游戏分钟检查阶段边界与计划启动）
    this.tickDisaster(absMinute);

    // 每 30 分钟清理一次过期任务
    if (mod % 30 === 0) this.pruneTasks();
  }

  private onNewDay(day: number): void {
    const st = this.state;
    // 重置每日对话计数与闲聊信任收入
    for (const npc of Object.values(st.npcs)) {
      npc.warnCountsToday = {};
      npc.socialGainDay = 0;
      npc.pendingWarnings = npc.pendingWarnings.filter((pw) => {
        if (pw.expiresDay < day) return true; // 下面统一处理过期
        return true;
      });
    }
    this.expirePendingWarnings(day);
    for (const npc of Object.values(st.npcs)) {
      npc.social = clamp(npc.social - 2, 0, 100);
      npc.hunger = clamp(npc.hunger - 20 + ((npc.id.length * 7 + day * 3) % 9), 6, 80);
      if (npc.mood < 68) npc.mood = Math.min(68, npc.mood + 2);
    }
    this.emit({ type: "dayChanged", day });
  }

  private expirePendingWarnings(day: number): void {
    for (const npc of Object.values(this.state.npcs)) {
      const remain: PendingWarning[] = [];
      for (const pw of npc.pendingWarnings) {
        if (pw.expiresDay < day) {
          // 到期仍未应验：玩家空口警告消耗信任
          npc.trust = clamp(npc.trust - 3, 0, 100);
          npc.belief[pw.threat] = Math.max(0, npc.belief[pw.threat] - 0.015);
          this.addMemory(npc, {
            source: "player",
            kind: "warning",
            summary: `玩家曾警告${DISASTER_DEFS[pw.threat].name}将至，但直到现在也没发生。`,
            salience: 4,
            confidence: 0.6,
            verified: false,
          });
        } else {
          remain.push(pw);
        }
      }
      npc.pendingWarnings = remain;
    }
  }

  private onHourHour(hour: number, day: number, absMinute: number): void {
    const st = this.state;
    if (hour === 5) {
      // 清晨露水：除非正在下雨，否则前一天浇的水不再算数
      const rain = this.isRaining();
      for (const plot of st.plots) {
        if (!rain) plot.watered = false;
      }
    }
    if (hour === 6) {
      this.dailyEconomy(day);
      this.godDailyUpdate(day);
      this.refreshDailyTasks(day);
    }
    if (hour === 8) {
      this.autoBalanceIfDue(day);
    }
    // 前兆信念：前兆活跃期间每小时结算
    if (st.disaster && this.isPrecursorActive()) {
      const phase = st.disaster.phase;
      if (phase === "precursor" || phase === "warning") {
        this.precursorBeliefHour(day);
      }
    }
    // 每个整点给日间劳作 NPC 重新规划的机会，也用于处理日程切换
    this.resetNpcThinking();
  }

  // ───────────────────────── 玩家行动 ─────────────────────────

  movePlayer(dxUnit: number, dyUnit: number, dtSeconds: number, sprint: boolean): void {
    const p = this.state.player;
    if (dxUnit === 0 && dyUnit === 0) return;
    const len = Math.hypot(dxUnit, dyUnit) || 1;
    const nx = dxUnit / len;
    const ny = dyUnit / len;
    const canSprint = sprint && p.stamina > 1;
    const speed = canSprint ? 195 : 138;
    const step = speed * Math.min(0.05, dtSeconds);
    const ox = p.x;
    const oy = p.y;
    if (Math.abs(nx) > Math.abs(ny)) p.dir = nx > 0 ? "right" : "left";
    else p.dir = ny > 0 ? "down" : "up";
    const r = 7;
    const tryX = ox + nx * step;
    const tryY = oy + ny * step;
    if (this.canPlayerStand(tryX, tryY, r)) {
      p.x = tryX;
      p.y = tryY;
    } else if (this.canPlayerStand(tryX, oy, r)) {
      p.x = tryX;
    } else if (this.canPlayerStand(ox, tryY, r)) {
      p.y = tryY;
    }
    if (canSprint && (p.x !== ox || p.y !== oy)) {
      p.stamina = Math.max(0, p.stamina - step * 0.035);
    }
    p.x = clamp(p.x, TILE * 4, (MAP_W - 4) * TILE);
    p.y = clamp(p.y, TILE * 4, (MAP_H - 4) * TILE);
  }

  private canPlayerStand(x: number, y: number, r: number): boolean {
    const pts: [number, number][] = [
      [x - r, y - r],
      [x + r, y - r],
      [x - r, y + r],
      [x + r, y + r],
      [x, y],
    ];
    for (const [px, py] of pts) {
      const tx = Math.floor(px / TILE);
      const ty = Math.floor(py / TILE);
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return false;
      if (this.world.blocked[ty * MAP_W + tx] === 1) return false;
    }
    return true;
  }

  currentBuildingId(): string | undefined {
    const p = this.state.player;
    const b = this.world.buildingAtPx(p.x, p.y);
    if (!b) return undefined;
    if (!this.state.buildings[b.id]?.built) return undefined;
    return b.id;
  }

  playerTile(): [number, number] {
    return [Math.floor(this.state.player.x / TILE), Math.floor(this.state.player.y / TILE)];
  }

  // ───────────────────────── 交互查询与执行 ─────────────────────────

  private taskActive(task: Task): boolean {
    return task.status !== "done";
  }

  getInteraction(): InteractionInfo | null {
    const st = this.state;
    const p = st.player;
    let best: { info: InteractionInfo; score: number } | null = null;
    const consider = (score: number, info: InteractionInfo) => {
      if (!best || score < best.score) best = { info, score };
    };

    // 1) NPC：离得最近且在交谈距离内
    for (const npc of Object.values(st.npcs)) {
      const d = Math.hypot(npc.x - p.x, npc.y - p.y);
      if (d <= 54) consider(d - 10, { kind: "npc", label: `与${npc.name}交谈`, npcId: npc.id });
    }

    // 2) 正在室内的互动家具（自己家）
    const curB = this.world.buildingAtPx(p.x, p.y);
    if (curB && st.buildings[curB.id]?.built) {
      for (const f of curB.furniture) {
        if (!f.interactive) continue;
        if (curB.id !== "heban_player_home") continue;
        const fx = (curB.x + f.lx + f.w / 2) * TILE;
        const fy = (curB.y + f.ly + f.h / 2) * TILE + (f.interactive === "bed" ? 6 : 0);
        const d = Math.hypot(fx - p.x, fy - p.y);
        if (f.interactive === "stove" && d <= 46) consider(d - 18, { kind: "stove", label: "在炉灶熬一锅蔬菜汤（2 胡萝卜）", buildingId: curB.id });
        if (f.interactive === "bed" && d <= 48) consider(d - 18, { kind: "bed", label: "躺下休息，直到明早 06:00", buildingId: curB.id });
        if (f.interactive === "chest" && d <= 40) consider(d - 18, { kind: "chest", label: "打开木箱（查看行囊）", buildingId: curB.id });
      }
    }

    // 3) 附近的任务点（准备、抢收、建造、修补、服务）
    for (const task of st.tasks) {
      if (!this.taskActive(task)) continue;
      if (task.settlementId !== this.nearestSettlementWithin(30) && Math.hypot(task.target.x - p.x, task.target.y - p.y) > 70) continue;
      const d = Math.hypot(task.target.x - p.x, task.target.y - p.y);
      if (d <= 46) {
        const prefix = task.isPrep ? "帮忙准备" : task.isRecovery ? "帮忙恢复" : "搭把手";
        consider(d - 6, { kind: "task", label: `${prefix}：${task.title}`, taskId: task.id, settlementId: task.settlementId });
      }
    }

    // 4) 玩家自己的小田
    const ptx = p.x / TILE;
    const pty = p.y / TILE;
    for (const plot of st.plots) {
      if (plot.owner !== "player") continue;
      const cx = plot.x + 0.5;
      const cy = plot.y + 0.5;
      const d = Math.hypot(cx - ptx, cy - pty) * TILE;
      if (d <= 38) {
        const field = this.world.fieldById[plot.fieldId];
        const cropName = CROPS[plot.crop].name;
        let label: string;
        if (plot.damaged) label = "清理受损的菜地";
        else if (!plot.planted) label = `在${field?.name ?? "小田"}播种${cropName}（余 ${Number(st.flags.playerSeeds ?? 0)} 粒）`;
        else if (plot.growth >= 100) label = `收获${cropName}`;
        else if (!plot.watered && !this.isRaining()) label = `给${cropName}浇水`;
        else label = `${cropName}正在生长（${Math.floor(plot.growth)}%）`;
        consider(d, { kind: "plot_player", label, plotId: plot.id } as InteractionInfo);
        consider(d + 999, { kind: "info", label } as InteractionInfo);
      }
    }

    // 5) 工地（保底：没有生成任务时也能帮忙）
    for (const project of st.projects) {
      if (!project.active) continue;
      const b = this.world.buildingById[project.buildingId];
      if (!b) continue;
      const out = this.world.outsideDoorPx(b);
      const d = Math.hypot(out.x - p.x, out.y - p.y);
      if (d <= 60) consider(d + 4, { kind: "project", label: `搭把手：${project.name}（${project.stage}/${project.totalStages} 阶段）`, buildingId: b.id, settlementId: project.settlementId });
    }

    // 6) 探索点、告示牌、水井与野生动物
    const pxTile = p.x / TILE;
    const pyTile = p.y / TILE;
    for (const prop of this.world.props) {
      if (prop.hidden) continue;
      if (prop.kind !== "poi" && prop.kind !== "notice" && prop.kind !== "well") continue;
      if (Math.abs(prop.tx - pxTile) > 4 || Math.abs(prop.ty - pyTile) > 4) continue;
      const d = Math.hypot(prop.x - p.x, prop.y - p.y);
      if (prop.kind === "poi" && d <= 58) {
        const poi = this.world.pois.find((x) => x.id === prop.refId);
        consider(d + 6, { kind: "poi", label: `查看${poi?.name ?? prop.label ?? "遗迹"}`, poiId: prop.refId });
      } else if (prop.kind === "notice" && d <= 62) {
        const sid = (prop.refId as SettlementId) ?? "hebancun";
        consider(d + 5, { kind: "notice", label: `查看${settlementName(sid)}告示牌`, settlementId: sid });
      } else if (prop.kind === "well" && d <= 52) {
        const sid = this.nearestSettlementTo(prop.x, prop.y);
        consider(d + 12, { kind: "well", label: "喝一口井水，歇歇脚", settlementId: sid });
      }
    }
    for (const w of st.wildlife) {
      if (Math.abs(w.x - p.x) > 110 || Math.abs(w.y - p.y) > 110) continue;
      const d = Math.hypot(w.x - p.x, w.y - p.y);
      if (d <= 76) consider(d + 8, { kind: "wildlife", label: `驱赶${w.name}`, wildlifeId: w.id });
    }

    return best ? (best as { info: InteractionInfo; score: number }).info : null;
  }

  private nearestSettlementTo(px: number, py: number): SettlementId {
    let best: SettlementId = "hebancun";
    let bd = Infinity;
    for (const s of SETTLEMENTS) {
      const d = Math.hypot(s.cx * TILE - px, s.cy * TILE - py);
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    return best;
  }

  private nearestSettlementWithin(tiles: number): SettlementId | undefined {
    const p = this.state.player;
    let best: SettlementId | undefined;
    let bd = Infinity;
    for (const s of SETTLEMENTS) {
      const d = Math.hypot(s.cx * TILE - p.x, s.cy * TILE - p.y) / TILE;
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    return bd <= tiles ? best : undefined;
  }

  performInteraction(): InteractionResult {
    const info = this.getInteraction();
    if (!info) return { kind: "none" };
    switch (info.kind) {
      case "npc":
        return { kind: "npc", npcId: info.npcId };
      case "stove":
        return this.cookSoup();
      case "bed":
        return this.restUntilMorning();
      case "chest":
        return { kind: "ui", ui: "inventory", text: "木箱里放着你的行囊。按 I 随时查看。" };
      case "task": {
        const task = this.state.tasks.find((t) => t.id === info.taskId);
        if (!task || task.status === "done") return { kind: "none" };
        const r = this.playerHelpTask(task);
        return { kind: "text", text: r.text, tone: r.tone };
      }
      case "project": {
        const project = this.state.projects.find((p) => p.active && p.buildingId === info.buildingId);
        if (!project) return { kind: "text", text: "这里已经完工了。" };
        this.ensureProjectTasks();
        const task = this.state.tasks.find((t) => this.taskActive(t) && t.projectId === project.id && t.type === "build_stage");
        if (!task) return { kind: "text", text: "材料还没备齐，托马斯正在想办法。" };
        const r = this.playerHelpTask(task);
        return { kind: "text", text: r.text, tone: r.tone };
      }
      case "plot_player": {
        const plot = this.state.plots.find((p) => p.id === info.plotId);
        if (!plot) return { kind: "none" };
        return this.playerWorkPlot(plot);
      }
      case "poi": {
        const poi = this.world.pois.find((p) => p.id === info.poiId);
        if (!poi) return { kind: "none" };
        if (!this.state.discoveredPois.includes(poi.id)) {
          this.state.discoveredPois.push(poi.id);
          this.chronicle(`你探访了${poi.name}。${poi.desc}`, "general");
        }
        // 探索奖励一点见识：给好感度/体力小恢复
        const p = this.state.player;
        p.stamina = Math.min(p.maxStamina, p.stamina + 6);
        return { kind: "text", text: `${poi.name}（${poi.danger}）：${poi.desc}`, tone: "good" };
      }
      case "notice": {
        const sid = info.settlementId ?? "hebancun";
        return { kind: "ui", ui: "journal", text: `你走到${settlementName(sid)}告示牌前，上面贴满了近期的活计和预警。` };
      }
      case "well": {
        const sid = info.settlementId ?? this.nearestSettlementTo(this.state.player.x, this.state.player.y);
        const key = `well_${sid}_${this.day}`;
        if (this.state.flags[key]) return { kind: "text", text: "今天已经喝过井水了，井沿边凉丝丝的。" };
        const p = this.state.player;
        p.stamina = Math.min(p.maxStamina, p.stamina + 25);
        this.state.flags[key] = true;
        return { kind: "text", text: "井水清冽，你痛饮几口，精神一振（体力 +25）。", tone: "good" };
      }
      case "wildlife": {
        const w = this.state.wildlife.find((x) => x.id === info.wildlifeId);
        if (!w) return { kind: "none" };
        return this.driveWildlife(w);
      }
      case "info":
        return { kind: "text", text: info.label };
      default:
        return { kind: "none" };
    }
  }

  private cookSoup(): InteractionResult {
    const inv = this.state.player.inventory;
    if (inv.carrot < 2) return { kind: "text", text: "灶台边空空如也，需要 2 根胡萝卜才能熬汤。", tone: "warn" };
    inv.carrot -= 2;
    inv.soup += 1;
    this.state.player.stamina = Math.min(this.state.player.maxStamina, this.state.player.stamina + 6);
    this.emit({ type: "sfx", name: "cook" });
    return { kind: "text", text: "锅里的水咕嘟咕嘟响，胡萝卜的甜香飘了出来——你熬好了一碗蔬菜汤。", tone: "good" };
  }

  /** 玩家的炉边热汤可以在背包里直接喝（UI 调用）。 */
  drinkSoup(): InteractionResult {
    const p = this.state.player;
    if (p.inventory.soup <= 0) return { kind: "text", text: "行囊里没有热汤。", tone: "warn" };
    p.inventory.soup -= 1;
    p.stamina = Math.min(p.maxStamina, p.stamina + 30);
    this.emit({ type: "sfx", name: "eat" });
    return { kind: "text", text: "一碗热汤下肚，浑身都暖了（体力 +30）。", tone: "good" };
  }

  private restUntilMorning(): InteractionResult {
    const p = this.state.player;
    if (!this.currentBuildingId()) return { kind: "text", text: "这里没有床，回旅人的小屋再休息吧。", tone: "warn" };
    const day = this.day;
    const mod = this.minuteOfDay;
    const targetAbs = (mod < 360 ? (day - 1) * 1440 + 360 : day * 1440 + 360);
    // 快进睡眠：按 tick 推进，世界照常运行
    const targetMinute = targetAbs;
    let guard = 0;
    while (Math.floor(this.state.totalMinutes) < targetMinute && guard < 30000) {
      this.simulateTick();
      guard++;
    }
    p.stamina = p.maxStamina;
    p.restedDay = this.day;
    this.emit({ type: "sfx", name: "sleep" });
    return { kind: "text", text: `你躺下歇息，再睁眼已是 ${this.dateLabel()} 06:00，体力完全恢复。`, tone: "good" };
  }

  private playerWorkPlot(plot: FarmPlot): InteractionResult {
    const st = this.state;
    const p = st.player;
    if (plot.damaged) {
      if (p.stamina < 2) return { kind: "text", text: "太累了，先歇口气吧。", tone: "warn" };
      p.stamina -= 2;
      plot.damaged = false;
      plot.planted = false;
      plot.growth = 0;
      plot.watered = false;
      return { kind: "text", text: "你把板结的泥土重新翻松，这块小田可以重新播种了。", tone: "good" };
    }
    const cropName = CROPS[plot.crop].name;
    if (!plot.planted) {
      const seeds = Number(st.flags.playerSeeds ?? 0);
      if (seeds <= 0) return { kind: "text", text: "种子用完了。等村里有多余的种子再想办法吧。", tone: "warn" };
      if (p.stamina < 2) return { kind: "text", text: "太累了，连锄头都举不动。", tone: "warn" };
      p.stamina -= 2;
      st.flags.playerSeeds = seeds - 1;
      plot.planted = true;
      plot.growth = 0;
      plot.watered = false;
      plot.damaged = false;
      return { kind: "text", text: `你在田里播下了${cropName}种子（剩余 ${seeds - 1} 粒）。记得每天浇水。`, tone: "good" };
    }
    if (plot.growth >= 100) {
      const yieldN = 4;
      p.inventory.carrot += yieldN;
      plot.planted = false;
      plot.growth = 0;
      plot.watered = false;
      st.flags.playerSeeds = Number(st.flags.playerSeeds ?? 0) + 1;
      return { kind: "text", text: `你收获了 ${yieldN} 根胡萝卜，还留下 1 粒种子（行囊胡萝卜：${p.inventory.carrot}）。`, tone: "good" };
    }
    if (!plot.watered && !this.isRaining()) {
      if (p.stamina < 1) return { kind: "text", text: "太累了，提不动水桶。", tone: "warn" };
      p.stamina -= 1;
      plot.watered = true;
      return { kind: "text", text: `你给${cropName}浇了水，叶片看起来精神多了。`, tone: "good" };
    }
    if (!plot.watered && this.isRaining()) {
      return { kind: "text", text: "正在下雨，雨水已经浇透了小田。" };
    }
    return { kind: "text", text: `${cropName}正在生长（${Math.floor(plot.growth)}%）。` };
  }

  private playerHelpTask(task: Task): { text: string; tone: "info" | "good" | "warn" } {
    const p = this.state.player;
    if (p.stamina < 3) return { text: "你累得气喘吁吁，先喝口水或吃点东西歇一歇。", tone: "warn" };
    p.stamina -= 3;
    const amount = Math.max(0.8, task.duration * 0.25);
    task.progress = Math.min(task.duration, task.progress + amount);
    this.emit({ type: "sfx", name: "work" });
    if (task.progress >= task.duration - 1e-6) {
      const title = task.title;
      this.finishTask(task, undefined, true);
      return { text: `你和大家合力完成了：${title}`, tone: "good" };
    }
    return { text: `你搭了把手：${task.title}（${Math.floor((task.progress / task.duration) * 100)}%）`, tone: "info" };
  }

  private driveWildlife(w: WildlifeState): InteractionResult {
    const p = this.state.player;
    const day = this.day;
    const now = Math.floor(this.abs);
    if ((w.cooldownUntilMinute ?? 0) > now) {
      return { kind: "text", text: `${w.name}已经跑远了，暂时不会再靠近。` };
    }
    const cost = w.threat >= 2 ? 6 : 3;
    if (p.stamina < cost) return { kind: "text", text: "你太累了，喊不动也跑不动，先歇一会儿。", tone: "warn" };
    p.stamina -= cost;
    const ang = Math.atan2(w.y - p.y, w.x - p.x);
    const dist = w.threat >= 2 ? 320 : 230;
    w.mode = "flee";
    w.targetX = clamp(w.x + Math.cos(ang) * dist, 8 * TILE, (MAP_W - 8) * TILE);
    w.targetY = clamp(w.y + Math.sin(ang) * dist, 8 * TILE, (MAP_H - 8) * TILE);
    w.cooldownUntilMinute = now + 25;
    p.drivenWildlife.push({ id: w.id, day });
    if (p.drivenWildlife.length > 12) p.drivenWildlife.splice(0, p.drivenWildlife.length - 12);
    this.emit({ type: "sfx", name: "shoo" });
    const flavor =
      w.threat >= 3
        ? `${w.name}盯着你看了片刻，才不甘心地退入林影深处。`
        : w.threat >= 2
          ? `你敲响铜锣大声呼喝，${w.name}转身往林子边退去。`
          : `${w.name}受了惊，一溜烟钻进了草木里。`;
    return { kind: "text", text: `${flavor}（体力 -${cost}）`, tone: "good" };
  }

  // ───────────────────────── 对话与 NPC 行为影响 ─────────────────────────

  private addMemory(
    npc: NpcState,
    mem: Omit<Memory, "id" | "day" | "minute"> & { id?: string; day?: number; minute?: number },
  ): void {
    npc.memories.push({
      id: mem.id ?? this.newId("mem"),
      day: mem.day ?? this.day,
      minute: mem.minute ?? this.minuteOfDay,
      source: mem.source,
      kind: mem.kind,
      summary: mem.summary,
      salience: mem.salience,
      confidence: mem.confidence,
      verified: mem.verified,
      expiresDay: mem.expiresDay,
    });
    if (npc.memories.length > 30) {
      // 先丢低显著度且时间较早的
      npc.memories.sort((a, b) => b.salience * 100000 + b.day * 1000 - (a.salience * 100000 + a.day * 1000));
      npc.memories.splice(26, npc.memories.length - 26);
    }
  }

  private findRealSignFor(npc: NpcState, threat: DisasterType): string | undefined {
    const d = this.state.disaster;
    if (!d || d.type !== threat || d.targetSettlementId !== npc.settlementId) return undefined;
    if (!this.isPrecursorActive()) return undefined;
    let best: { text: string; strength: number } | undefined;
    for (const sign of DISASTER_DEFS[threat].signs) {
      if (sign.roles.includes(npc.role) && (!best || sign.strength > best.strength)) best = { text: sign.text, strength: sign.strength };
    }
    return best?.text ?? DISASTER_DEFS[threat].signs[0]?.text;
  }

  private colleagueHintFor(npc: NpcState, job?: RequestJobKind): { id: string; name: string; role: NpcState["role"] } | null {
    const peers = Object.values(this.state.npcs).filter((n) => n.settlementId === npc.settlementId && n.id !== npc.id);
    let roles: NpcState["role"][] | undefined;
    if (job === "build" || job === "repair") roles = ["builder"];
    else if (job === "cook") roles = ["baker", "innkeeper"];
    else if (job === "patrol") roles = ["guard"];
    else if (job === "harvest") roles = ["farmer"];
    else if (job === "investigate") roles = ["guard", "herbalist", "fisherman", "builder"];
    const pool = roles ? peers.filter((n) => roles!.includes(n.role)) : peers.filter((n) => ["elder", "builder", "herbalist", "guard"].includes(n.role));
    const p = pool[0] ?? peers[0];
    return p ? { id: p.id, name: p.name, role: p.role } : null;
  }

  private jobsSummaryFor(settlementId: SettlementId): string {
    const st = this.state;
    const d = st.disaster;
    if (d && d.targetSettlementId === settlementId) {
      if (d.phase === "warning" || d.phase === "precursor") {
        const prepOpen = st.tasks.filter((t) => t.isPrep && t.disasterId === d.id && t.status !== "done");
        if (prepOpen.length > 0) {
          const names = Array.from(new Set(prepOpen.map((t) => t.title.replace(/（\d+\/\d+）$/, ""))));
          return `${names.slice(0, 3).join("、")}，共 ${prepOpen.length} 件急活`;
        }
      }
      if (d.phase === "recede" || d.phase === "recovery" || d.phase === "impact") {
        const rec = st.tasks.filter((t) => t.isRecovery && t.settlementId === settlementId && t.status !== "done");
        if (rec.length > 0) return `${rec.slice(0, 3).map((t) => t.title).join("、")}，共 ${rec.length} 件恢复活计`;
      }
    }
    const open = st.tasks.filter((t) => t.settlementId === settlementId && !t.isPrep && !t.isRecovery && t.status !== "done");
    if (open.length === 0) return "眼下没有急活";
    const counts = new Map<string, number>();
    for (const t of open) {
      const key = t.title.replace(/（\d+\/\d+）$/, "").replace(/^在.*?播种/, "播种").replace(/^帮.*?$/, (m) => m);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .slice(0, 4)
      .map(([k, v]) => `${k}×${v}`)
      .join("、");
  }

  buildNpcDialogueContext(npc: NpcState): NpcDialogueContext {
    const d = this.state.disaster;
    const activeThreat =
      d && d.targetSettlementId === npc.settlementId && d.phase !== "done"
        ? { type: d.type, phase: d.phase, precursorActive: this.isPrecursorActive() }
        : undefined;
    return {
      npc,
      settlementName: settlementName(npc.settlementId),
      day: this.day,
      minuteOfDay: this.minuteOfDay,
      activeThreat,
      realSignText: d && d.targetSettlementId === npc.settlementId && this.isPrecursorActive() ? this.findRealSignFor(npc, d.type) : undefined,
      jobsSummary: this.jobsSummaryFor(npc.settlementId),
      colleagueHint: this.colleagueHintFor(npc),
      hasFood: { ...this.state.player.inventory },
    };
  }

  /** 玩家与 NPC 对话：离线规则一次完成。AI 增强时 UI 会走 parseIntentWithAI + applyDialogueIntent。 */
  sayToNpc(npcId: string, text: string): DialogueOutcome {
    const intent = parsePlayerDialogue(text);
    return this.applyDialogueIntent(npcId, intent);
  }

  applyDialogueIntent(npcId: string, intent: DialogueIntent, replyOverride?: string): DialogueOutcome {
    const st = this.state;
    const npc = st.npcs[npcId];
    if (!npc) throw new Error(`unknown npc ${npcId}`);
    const ctx = this.buildNpcDialogueContext(npc);
    if (intent.kind === "request_job") {
      // 给同事提示补充特定工种的引荐
      ctx.colleagueHint = this.colleagueHintFor(npc, intent.job);
    }
    const resolved: ResolvedDialogue = resolveNpcDialogue(ctx, intent);
    let reply = replyOverride && replyOverride.trim().length > 0 ? replyOverride.trim() : resolved.reply;
    reply = this.sanitizeNpcReply(reply, resolved.reply);

    // 应用信任与记忆
    const beforeTrust = npc.trust;
    const threatKey = intent.kind === "warn" ? intent.threat : undefined;
    const beforeBelief = threatKey ? npc.belief[threatKey] : 0;

    if (resolved.trustDelta !== 0) {
      if (resolved.trustDelta > 0) {
        const room = Math.max(0, 3 - npc.socialGainDay);
        const apply = Math.min(resolved.trustDelta, room);
        npc.trust = clamp(npc.trust + apply, 0, 100);
        npc.socialGainDay += apply;
      } else {
        npc.trust = clamp(npc.trust + resolved.trustDelta, 0, 100);
      }
    }
    // 送礼可以突破每天闲聊信任上限，并恢复需求
    if (resolved.giftFood) {
      const food = resolved.giftFood;
      if ((st.player.inventory[food] ?? 0) > 0) {
        st.player.inventory[food] -= 1;
        const bonus = Math.min(4, 100 - npc.trust);
        npc.trust = clamp(npc.trust + bonus, 0, 100);
        npc.hunger = clamp(npc.hunger - 26, 0, 100);
        npc.mood = clamp(npc.mood + 6, 0, 100);
        npc.social = clamp(npc.social + 4, 0, 100);
        this.addMemory(npc, { source: "player", kind: "gift", summary: `玩家送了我${food === "soup" ? "热汤" : food === "bread" ? "面包" : "食物"}。`, salience: 5, confidence: 1, verified: true });
        resolved.trustDelta += bonus;
      } else {
        reply = "咦，你身上没带这份吃食呀。";
      }
    }
    if (threatKey) {
      const delta = resolved.beliefDelta[threatKey] ?? 0;
      if (delta !== 0) {
        npc.belief[threatKey] = clamp(npc.belief[threatKey] + delta, 0, 1);
        // 信念提高时补一条记忆
        const threatName = DISASTER_DEFS[threatKey].name;
        this.addMemory(npc, {
          source: "player",
          kind: "warning",
          summary:
            resolved.stance === "accept"
              ? `玩家警告我${threatName}将至，${intent.kind === "warn" && intent.evidence.length ? `提到“${intent.evidence[0]}”。` : "我决定提防。"}`
              : resolved.stance === "verify"
                ? `玩家说${threatName}可能会来，我半信半疑，打算多留心。`
                : `玩家又说${threatName}要来了，我不太信。`,
          salience: resolved.stance === "accept" ? 8 : 5,
          confidence: resolved.stance === "accept" ? 0.85 : 0.5,
          verified: false,
        });
        const warnKey = `warn_${threatKey}`;
        npc.warnCountsToday[warnKey] = (npc.warnCountsToday[warnKey] ?? 0) + 1;
      }
    }
    if (resolved.pendingWarning && !npc.pendingWarnings.some((p) => p.threat === resolved.pendingWarning!.threat && p.day === this.day)) {
      npc.pendingWarnings.push({
        id: this.newId("pw"),
        threat: resolved.pendingWarning.threat,
        day: this.day,
        expiresDay: this.day + 3,
        evidence: resolved.pendingWarning.evidence,
        source: "player",
      });
      if (npc.pendingWarnings.length > 4) npc.pendingWarnings.shift();
    }
    if (intent.kind === "insult" || intent.kind === "threat" || resolved.harmful) {
      this.addMemory(npc, { source: "player", kind: resolved.harmful ? "insult" : "insult", summary: resolved.harmful ? "玩家对我说了很危险的话。" : "玩家对我很无礼。", salience: 7, confidence: 1, verified: true });
    }
    if (intent.kind === "ask_info" || intent.kind === "ask_help") {
      npc.social = clamp(npc.social + 1, 0, 100);
    }

    let createdTaskTitle: string | undefined;
    if (resolved.addTask) {
      const t = this.createErrandTask(npc, resolved.addTask.kind, resolved.addTask.type, resolved.addTask.title, resolved.addTask.duration);
      if (t) {
        createdTaskTitle = t.title;
        const jobKey = `job:${resolved.addTask.kind}`;
        npc.warnCountsToday[jobKey] = (npc.warnCountsToday[jobKey] ?? 0) + 1;
      }
    }

    // 预警真实应验时，NPC 会立刻重新考虑做防灾准备
    if (resolved.alertThreat && st.disaster && st.disaster.type === resolved.alertThreat) {
      const d = st.disaster;
      if (npc.belief[d.type] >= 0.75 && d.phase !== "impact" && d.phase !== "done") {
        this.generatePrepTasks(d, false);
        if (!d.warned && this.isPrecursorActive()) this.alertSettlement(npc, d);
      }
    }

    npc.talkingUntilMinute = this.abs + 3;
    const rt = this.runtimes.get(npc.id);
    if (rt) {
      rt.nextThinkAbs = this.abs + 3.5;
      rt.phaseKey = "";
    }
    npc.activity = `正和玩家交谈`;

    return {
      npcId,
      npcName: npc.name,
      intent,
      stance: resolved.stance,
      stanceLabel: resolved.stanceLabel,
      reply,
      effects: resolved.effects,
      trustDelta: npc.trust - beforeTrust,
      beliefDelta: threatKey ? { [threatKey]: npc.belief[threatKey] - beforeBelief } : {},
      trustAfter: npc.trust,
      beliefAfter: threatKey ? npc.belief[threatKey] : undefined as unknown as number,
      createdTaskTitle,
    };
  }

  /** 防线：AI 生成的回复若提到“AI/系统/数值/提示词”等出戏内容，退回离线模板。 */
  sanitizeNpcReply(reply: string, fallback: string): string {
    const forbidden = /(AI|人工智能|大模型|语言模型|系统提示|提示词|后台|星界终端|代码|数值|模型|算法|数据库|服务器|prompt|token|LLM|JSON)/i;
    if (reply.length > 260) return fallback;
    if (forbidden.test(reply)) return fallback;
    return reply;
  }

  private createErrandTask(
    npc: NpcState,
    kind: RequestJobKind,
    type: TaskType,
    title: string,
    duration: number,
  ): Task | undefined {
    const st = this.state;
    const sid = npc.settlementId;
    const spots = this.world.npcSpots[npc.id];
    const world = this.world;
    const settlement = SETTLEMENT_MAP[sid];
    const cx = settlement.cx;
    const cy = settlement.cy;
    let target: Vec2 | undefined;
    const meta: Record<string, string | number | boolean> = { errand: 1, requestedByPlayer: 1 };
    let taskType: TaskType = type;
    let buildingId: string | undefined;
    let plotId: string | undefined;

    const activeProject = st.projects.find((p) => p.active && p.settlementId === sid);
    const damagedBuilding = st.buildings && Object.values(st.buildings).find((b) => b.damaged && world.buildingById[b.id]?.settlementId === sid);
    const stoveBuilding = world.buildings.find((b) => b.settlementId === sid && b.stoveSpot && st.buildings[b.id]?.built && ["bakery", "inn", "hall", "herb_hut", "home", "player_home"].includes(b.kind) && b.id !== "heban_player_home");

    switch (kind) {
      case "build": {
        if (activeProject) {
          const b = world.buildingById[activeProject.buildingId];
          target = b ? world.outsideDoorPx(b) : undefined;
          meta.projectId = activeProject.id;
          meta.buildingId = activeProject.buildingId;
          taskType = "build_stage";
        } else {
          // 没有在建工程时，改为在木工作坊干活
          const workshop = world.buildings.find((b) => b.settlementId === sid && b.kind === "workshop");
          target = workshop ? world.outsideDoorPx(workshop) : spots.workSpot;
          taskType = "help_build";
        }
        break;
      }
      case "repair": {
        if (damagedBuilding) {
          const b = world.buildingById[damagedBuilding.id]!;
          target = world.outsideDoorPx(b);
          buildingId = b.id;
          taskType = "help_repair";
        } else {
          const workshop = world.buildings.find((b) => b.settlementId === sid && b.kind === "workshop");
          target = workshop ? world.outsideDoorPx(workshop) : spots.workSpot;
          taskType = "help_build";
        }
        break;
      }
      case "harvest": {
        const ripe = st.plots.find((p) => p.settlementId === sid && p.owner === "npc" && p.planted && p.growth >= 100 && !p.damaged);
        const pick = ripe ?? st.plots.find((p) => p.settlementId === sid && p.owner === "npc" && p.planted && !p.damaged);
        if (pick) {
          target = world.tileToPx(pick.x, pick.y);
          plotId = pick.id;
          taskType = "farm_harvest";
        } else {
          const field = world.fields.find((f) => f.settlementId === sid && f.owner === "npc");
          target = field ? world.tileToPx(field.x + Math.floor(field.w / 2), field.y + Math.floor(field.h / 2)) : spots.workSpot;
          taskType = "help_harvest";
        }
        break;
      }
      case "cook": {
        if (stoveBuilding && stoveBuilding.stoveSpot) {
          target = world.localToPx(stoveBuilding, stoveBuilding.stoveSpot);
          buildingId = stoveBuilding.id;
        } else {
          target = spots.homeInside;
        }
        taskType = "cook";
        meta.recipe = "soup";
        break;
      }
      case "patrol": {
        target = spots.patrol[0] ?? spots.socialSpot;
        taskType = "patrol";
        break;
      }
      case "investigate": {
        const d = st.disaster;
        if (d && d.type === "flood") {
          // 去水边或桥头查探
          const bridge = world.bridges
            .map((b) => ({ b, d: Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy) }))
            .sort((a, b) => a.d - b.d)[0];
          if (bridge) target = world.tileToPx(bridge.b.x + bridge.b.w + 1, bridge.b.y + 1);
          else target = spots.fishSpot ?? spots.workSpot;
        } else if (d) {
          target = spots.patrol[1] ?? spots.workSpot;
        } else {
          target = spots.fishSpot ?? spots.workSpot;
        }
        taskType = "investigate";
        meta.threat = d && d.targetSettlementId === sid ? d.type : "";
        break;
      }
      default: {
        target = spots.socialSpot;
        taskType = "help_build";
      }
    }
    if (!target) return undefined;
    // 保证目标点可站立
    let tt = world.pxToTile(target.x, target.y);
    if (world.isBlockedTile(tt[0], tt[1])) {
      const [nx, ny] = this.nav.nearestWalkable(tt[0], tt[1], 5);
      target = world.tileToPx(nx, ny);
      tt = [nx, ny];
    }
    // 如果 NPC 已经有一个玩家差事没做完，先把它释放回任务板
    if (npc.currentTaskId) {
      const cur = st.tasks.find((t) => t.id === npc.currentTaskId);
      if (cur && cur.status === "claimed" && cur.claimedBy === npc.id && cur.meta?.errand) {
        cur.status = "open";
        cur.claimedBy = undefined;
      }
    }
    const existing = st.tasks.find((t) => t.type === taskType && t.settlementId === sid && t.status !== "done" && t.meta?.errand && t.claimedBy === npc.id);
    if (existing) {
      existing.status = "claimed";
      existing.claimedBy = npc.id;
      npc.currentTaskId = existing.id;
      this.resetNpcThinking(npc.id);
      return existing;
    }
    const task = this.createTask({
      settlementId: sid,
      type: taskType,
      priority: 98,
      title,
      target,
      duration,
      buildingId,
      plotId,
      meta: { ...meta, projectId: meta.projectId ?? "", buildingId: buildingId ?? "" },
    });
    task.status = "claimed";
    task.claimedBy = npc.id;
    npc.currentTaskId = task.id;
    this.resetNpcThinking(npc.id);
    return task;
  }

  private verifyPendingWarnings(settlementId: SettlementId, threat: DisasterType): void {
    for (const npc of Object.values(this.state.npcs)) {
      if (npc.settlementId !== settlementId) continue;
      const remain: PendingWarning[] = [];
      for (const pw of npc.pendingWarnings) {
        if (pw.threat === threat) {
          npc.trust = clamp(npc.trust + 3, 0, 100);
          npc.mood = clamp(npc.mood + 4, 0, 100);
          this.addMemory(npc, {
            source: "player",
            kind: "warning",
            summary: `玩家之前警告过${DISASTER_DEFS[threat].name}，如今果真来了。`,
            salience: 8,
            confidence: 1,
            verified: true,
          });
          if (this.isSettlementActive(settlementId)) {
            this.toast(`${npc.name}想起你之前的警告，如今应验了（信任 +3）`, "good");
          }
        } else {
          remain.push(pw);
        }
      }
      npc.pendingWarnings = remain;
    }
  }

  // ───────────────────────── 任务板与农事 ─────────────────────────

  private isRaining(): boolean {
    const k = this.state.weather.kind;
    return k === "rain" || k === "storm";
  }

  private plotWatered(plot: FarmPlot): boolean {
    return plot.watered || this.isRaining();
  }

  private createTask(input: {
    settlementId: SettlementId;
    type: TaskType;
    priority: number;
    title: string;
    target: Vec2;
    duration: number;
    plotId?: string;
    buildingId?: string;
    projectId?: string;
    disasterId?: string;
    isPrep?: boolean;
    isRecovery?: boolean;
    meta?: Record<string, string | number | boolean>;
  }): Task {
    const tt = this.world.pxToTile(input.target.x, input.target.y);
    const task: Task = {
      id: this.newId("task"),
      settlementId: input.settlementId,
      type: input.type,
      priority: input.priority,
      title: input.title,
      status: "open",
      createdDay: this.day,
      target: { ...input.target },
      targetTile: { x: tt[0], y: tt[1] },
      duration: input.duration,
      progress: 0,
      plotId: input.plotId,
      buildingId: input.buildingId,
      projectId: input.projectId,
      disasterId: input.disasterId,
      isPrep: input.isPrep,
      isRecovery: input.isRecovery,
      meta: input.meta ? { ...input.meta } : undefined,
    };
    this.state.tasks.push(task);
    return task;
  }

  private freePx(tx: number, ty: number, radius = 5): Vec2 {
    const [nx, ny] = this.nav.nearestWalkable(tx, ty, radius);
    return this.world.tileToPx(nx, ny);
  }

  private activePlotTask(plotId: string, types: TaskType[]): Task | undefined {
    return this.state.tasks.find((t) => t.status !== "done" && t.plotId === plotId && types.includes(t.type));
  }

  ensurePlotTasks(): void {
    const st = this.state;
    for (const plot of st.plots) {
      if (plot.owner !== "npc") continue;
      const field = this.world.fieldById[plot.fieldId] as FieldSpec | undefined;
      if (!field) continue;
      const settlement = st.settlements[plot.settlementId];
      const target = this.world.tileToPx(plot.x, plot.y);
      if (plot.damaged) continue; // 灾后补种由恢复任务处理
      if (!plot.planted) {
        if (settlement.stock.seeds <= 0) continue;
        if (this.activePlotTask(plot.id, ["farm_plant", "farm_water", "farm_harvest"])) continue;
        this.createTask({
          settlementId: plot.settlementId,
          type: "farm_plant",
          priority: 60,
          title: `在${field.name}播种${CROPS[plot.crop].name}`,
          target,
          duration: 3.5,
          plotId: plot.id,
          meta: { fieldId: field.id },
        });
      } else if (plot.growth >= 100) {
        if (this.activePlotTask(plot.id, ["farm_harvest"])) continue;
        // 成熟后不需要浇水任务了，清掉可能残留的浇水任务
        this.cancelPlotTasks(plot.id, ["farm_water", "farm_plant"]);
        this.createTask({
          settlementId: plot.settlementId,
          type: "farm_harvest",
          priority: 76,
          title: `在${field.name}收获${CROPS[plot.crop].name}`,
          target,
          duration: 4.5,
          plotId: plot.id,
          meta: { fieldId: field.id },
        });
      } else if (!this.plotWatered(plot)) {
        if (this.activePlotTask(plot.id, ["farm_water"])) continue;
        this.createTask({
          settlementId: plot.settlementId,
          type: "farm_water",
          priority: 56,
          title: `给${field.name}的${CROPS[plot.crop].name}浇水`,
          target,
          duration: 3,
          plotId: plot.id,
          meta: { fieldId: field.id },
        });
      } else {
        // 已经浇过水或下雨了，取消多余浇水任务
        this.cancelPlotTasks(plot.id, ["farm_water"]);
      }
    }
  }

  private cancelPlotTasks(plotId: string, types: TaskType[]): void {
    for (const t of this.state.tasks) {
      if (t.status !== "done" && t.plotId === plotId && types.includes(t.type)) {
        t.status = "done";
        t.doneDay = this.day;
        // 如果已经被某位 NPC 认领，要把他放出来
        if (t.claimedBy) this.releaseNpcFromTask(t.claimedBy, t.id);
      }
    }
  }

  private releaseNpcFromTask(npcId: string, taskId: string): void {
    const npc = this.state.npcs[npcId];
    if (!npc) return;
    if (npc.currentTaskId === taskId) {
      npc.currentTaskId = undefined;
      this.resetNpcThinking(npcId);
    }
    const rt = this.runtimes.get(npcId);
    if (rt && rt.taskId === taskId) {
      rt.taskId = undefined;
      rt.destKey = "";
      rt.path = [];
      rt.pathIndex = 0;
      rt.nextThinkAbs = this.abs;
      rt.phaseKey = "";
    }
  }

  ensureServiceTasks(): void {
    const st = this.state;
    for (const s of SETTLEMENTS) {
      const sid = s.id;
      const settlement = st.settlements[sid];
      const active = (type: TaskType) => st.tasks.some((t) => t.status !== "done" && t.settlementId === sid && t.type === type);

      // 做饭
      if (!active("cook")) {
        const b = this.world.buildings.find(
          (x) => x.settlementId === sid && x.stoveSpot && st.buildings[x.id]?.built && ["inn", "bakery", "hall"].includes(x.kind),
        );
        if (b && b.stoveSpot) {
          let recipe: "bread" | "soup" | "meals" | null = null;
          if (settlement.stock.grain >= 2 && settlement.stock.bread < 22) recipe = "bread";
          else if (settlement.stock.vegetables >= 2 && settlement.stock.meals < 22) recipe = "soup";
          else if (settlement.stock.grain >= 2) recipe = "bread";
          else if (settlement.stock.vegetables >= 2) recipe = "soup";
          if (recipe) {
            this.createTask({
              settlementId: sid,
              type: "cook",
              priority: 50,
              title: recipe === "bread" ? `在${b.name}烤面包` : recipe === "soup" ? `在${b.name}熬热汤` : `在${b.name}准备餐食`,
              target: this.world.localToPx(b, b.stoveSpot),
              duration: 6,
              buildingId: b.id,
              meta: { recipe },
            });
          }
        }
      }
      // 采药
      if (!active("gather_herbs")) {
        const herbalist = Object.values(st.npcs).find((n) => n.settlementId === sid && n.role === "herbalist");
        if (herbalist && settlement.stock.herbs < 45) {
          const spots = this.world.npcSpots[herbalist.id];
          this.createTask({
            settlementId: sid,
            type: "gather_herbs",
            priority: 46,
            title: `${herbalist.name}去采一篮草药`,
            target: spots.workSpot,
            duration: 5.5,
          });
        }
      }
      // 捕鱼（有水塘的聚落）
      if (!active("fish")) {
        const pond = this.world.ponds.find((p) => p.settlementId === sid)?.pond;
        if (pond && settlement.stock.fish < 40) {
          this.createTask({
            settlementId: sid,
            type: "fish",
            priority: 46,
            title: `去${s.name}水边打一网鱼`,
            target: this.freePx(pond.fishTile.x, pond.fishTile.y, 2),
            duration: 6,
          });
        }
      }
    }
  }

  private ensureDailyPatrolTask(day: number): void {
    for (const s of SETTLEMENTS) {
      const key = `patrolDay_${s.id}`;
      if (this.state.flags[key] === day) continue;
      this.state.flags[key] = day;
      // 如果昨天的巡逻还没人接就作废重来
      for (const t of this.state.tasks) {
        if (t.type === "patrol" && t.settlementId === s.id && t.status === "open" && !t.meta?.errand) {
          t.status = "done";
          t.doneDay = this.day;
        }
      }
      const guard = Object.values(this.state.npcs).find((n) => n.settlementId === s.id && n.role === "guard");
      if (!guard) continue;
      const spots = this.world.npcSpots[guard.id];
      this.createTask({
        settlementId: s.id,
        type: "patrol",
        priority: 47,
        title: `沿${s.name}街巷和路口巡逻`,
        target: spots.patrol[0] ?? spots.socialSpot,
        duration: 8,
      });
    }
  }

  ensureProjectTasks(): void {
    const st = this.state;
    for (const project of st.projects) {
      if (!project.active) continue;
      if (st.tasks.some((t) => t.status !== "done" && t.projectId === project.id && t.type === "build_stage")) continue;
      const b = this.world.buildingById[project.buildingId];
      if (!b) continue;
      if (!project.materialsPaid) {
        const stock = st.settlements[project.settlementId].stock;
        let canPay = true;
        for (const [k, v] of Object.entries(project.materials)) {
          if ((stock[k as StockKey] ?? 0) < (v ?? 0)) canPay = false;
        }
        if (!canPay) continue;
        for (const [k, v] of Object.entries(project.materials)) stock[k as StockKey] -= v ?? 0;
        project.materialsPaid = true;
      }
      const out = this.world.outsideDoorPx(b);
      this.createTask({
        settlementId: project.settlementId,
        type: "build_stage",
        priority: 84,
        title: `搭建${project.name}（第 ${project.stage + 1}/${project.totalStages} 阶段）`,
        target: out,
        duration: 8,
        buildingId: b.id,
        projectId: project.id,
        meta: { stage: project.stage + 1 },
      });
    }
  }

  private ensureAllTasks(): void {
    this.ensurePlotTasks();
    this.ensureServiceTasks();
    this.ensureProjectTasks();
  }

  refreshDailyTasks(day: number): void {
    this.ensureDailyPatrolTask(day);
    if (day % 2 === 0) this.spawnCaravans(day);
    this.ensureAllTasks();
  }

  private pruneTasks(): void {
    const st = this.state;
    const day = this.day;
    // 1) 删除两天前就完成且没有展示价值的历史任务（准备/恢复/差事保留到灾害结束或当天）
    const keep: Task[] = [];
    for (const t of st.tasks) {
      if (t.status === "done") {
        const doneDay = t.doneDay ?? t.createdDay;
        const isSpecial = t.isPrep || t.isRecovery || t.meta?.errand || t.type === "build_stage";
        if (isSpecial) {
          // 灾害类任务在灾难结束后由 finalize 清理；差事保留 3 天
          if (t.isRecovery || t.isPrep) keep.push(t);
          else if (day - doneDay <= 3) keep.push(t);
          continue;
        }
        if (day - doneDay <= 1) {
          keep.push(t);
        }
        continue;
      }
      keep.push(t);
    }
    st.tasks = keep;
    // 2) 如果还是太多，先删最老的已完成
    if (st.tasks.length > 220) {
      const done = st.tasks.filter((t) => t.status === "done").sort((a, b) => (a.doneDay ?? 0) - (b.doneDay ?? 0));
      let removeCount = st.tasks.length - 220;
      const removeIds = new Set<string>();
      for (const d of done) {
        if (removeCount <= 0) break;
        removeIds.add(d.id);
        removeCount--;
      }
      st.tasks = st.tasks.filter((t) => !removeIds.has(t.id));
    }
  }

  private growPlots(): void {
    const st = this.state;
    const d = st.disaster;
    const droughtSettlement = d && d.type === "drought" && d.targetSettlementId && (d.phase === "impact" || d.phase === "warning") ? d.targetSettlementId : undefined;
    const rain = this.isRaining();
    for (const plot of st.plots) {
      if (!plot.planted || plot.damaged || plot.growth >= 120) continue;
      if (!plot.watered && !rain) continue;
      const def = CROPS[plot.crop];
      let rate = 120 / def.growMinutes;
      if (plot.boostUntilMinute && plot.boostUntilMinute > this.abs) rate *= 1.2;
      if (droughtSettlement === plot.settlementId) rate *= 0.45;
      plot.growth = Math.min(120, Math.round((plot.growth + rate) * 1000) / 1000);
    }
  }

  finishTask(task: Task, npc?: NpcState, byPlayer = false): void {
    if (task.status === "done") return;
    const st = this.state;
    task.status = "done";
    task.doneDay = this.day;
    task.progress = task.duration;
    const claimant = npc ?? (task.claimedBy ? st.npcs[task.claimedBy] : undefined);
    const settlement = st.settlements[task.settlementId];
    const stock = settlement.stock;
    const plot = task.plotId ? st.plots.find((p) => p.id === task.plotId) : undefined;
    const meta = task.meta ?? {};
    const playerTouched = byPlayer || !!meta.requestedByPlayer;

    switch (task.type) {
      case "farm_plant": {
        if (plot && !plot.damaged && !plot.planted) {
          plot.planted = true;
          plot.growth = 0;
          plot.watered = this.isRaining();
          plot.damaged = false;
          stock.seeds = Math.max(0, stock.seeds - 1);
        }
        break;
      }
      case "farm_water": {
        if (plot) plot.watered = true;
        break;
      }
      case "farm_harvest": {
        if (plot && plot.planted && plot.growth >= 100) {
          plot.planted = false;
          plot.growth = 0;
          plot.watered = false;
          const yieldN = 4;
          if (plot.crop === "carrot") stock.vegetables += yieldN;
          else stock.grain += yieldN;
        }
        break;
      }
      case "cook": {
        this.applyCookOutput(task, settlement);
        break;
      }
      case "gather_herbs": {
        stock.herbs += 2;
        break;
      }
      case "fish": {
        stock.fish += 3;
        break;
      }
      case "patrol": {
        settlement.prosperity = clamp(settlement.prosperity + 0.4, 20, 95);
        break;
      }
      case "investigate": {
        this.resolveInvestigation(task, claimant);
        break;
      }
      case "prep_sandbag":
      case "prep_ditch":
      case "prep_supplies":
      case "prep_harvest":
      case "prep_roof":
      case "prep_firebreak":
      case "prep_move_herbs":
      case "prep_watch":
      case "prep_irrigation":
      case "prep_ration":
      case "prep_grain_deal":
      case "prep_fence":
      case "prep_patrol": {
        if (task.isPrep) {
          settlement.prepDone = Math.min(Math.max(settlement.prepTarget, 1), settlement.prepDone + 1);
          if (playerTouched) {
            this.toast(`准备进度：${task.title} 已完成（${settlement.prepDone}/${settlement.prepTarget}）`, "good");
          }
          this.emit({ type: "sfx", name: "prep" });
        }
        if (task.type === "prep_harvest") {
          // 抢收：把接近成熟或成熟的作物提前收掉，避免损失
          for (const p of st.plots) {
            if (p.settlementId === task.settlementId && p.owner === "npc" && p.planted && !p.damaged && p.growth >= 70) {
              p.planted = false;
              p.growth = 0;
              p.watered = false;
              if (p.crop === "carrot") stock.vegetables += 4;
              else stock.grain += 4;
            }
          }
        }
        if (task.type === "prep_supplies") {
          // 搬上高地的粮种不进库存增减（只是减少受灾损失，由 prepScore 体现）
        }
        break;
      }
      case "recover_silt": {
        settlement.cleanSiltLeft = Math.max(0, settlement.cleanSiltLeft - 1);
        break;
      }
      case "recover_bridge": {
        const bid = String(meta.bridgeId ?? task.buildingId ?? "");
        const bridge = st.bridges.find((b) => b.id === bid);
        if (bridge) {
          bridge.damaged = false;
          bridge.repaired = true;
          this.syncBridgeCollisions();
          this.nav.rebuild();
          this.chronicle(`${bridge.name}被重新修通，商路恢复。`, "settlement");
          if (playerTouched) this.toast(`${bridge.name}修好了。`, "good");
        }
        break;
      }
      case "recover_replant": {
        if (plot) {
          plot.damaged = false;
          plot.planted = true;
          plot.growth = 28;
          plot.watered = this.isRaining();
        }
        break;
      }
      case "help_repair":
      case "repair_building": {
        const bid = task.buildingId ?? String(meta.buildingId ?? "");
        const bs = st.buildings[bid];
        const b = this.world.buildingById[bid];
        if (bs && b) {
          bs.condition = Math.min(100, bs.condition + 56);
          if (bs.condition >= 86) {
            bs.damaged = false;
            bs.condition = 100;
            this.chronicle(`${b.name}修复完成，又能遮风挡雨了。`, "settlement");
            if (playerTouched) this.toast(`${b.name}修复完成。`, "good");
          }
        }
        break;
      }
      case "help_harvest": {
        stock.vegetables += 2;
        break;
      }
      case "help_patrol": {
        settlement.prosperity = clamp(settlement.prosperity + 0.3, 20, 95);
        break;
      }
      case "build_stage": {
        const project = st.projects.find((p) => p.id === task.projectId && p.active);
        if (project) {
          project.stage = Math.min(project.totalStages, project.stage + 1);
          const bs = st.buildings[project.buildingId];
          if (bs) bs.constructionStage = project.stage;
          if (project.stage >= project.totalStages) {
            this.completeProject(project);
          } else {
            if (playerTouched) this.toast(`${project.name}：第 ${project.stage}/${project.totalStages} 阶段完成。`, "good");
            this.ensureProjectTasks();
          }
        }
        break;
      }
      case "help_build": {
        stock.wood += 1;
        settlement.prosperity = clamp(settlement.prosperity + 0.3, 20, 95);
        break;
      }
      default:
        break;
    }

    // 清理 NPC 任务状态
    if (claimant && claimant.currentTaskId === task.id) {
      claimant.currentTaskId = undefined;
      const rt = this.runtimes.get(claimant.id);
      if (rt) {
        rt.taskId = undefined;
        rt.destKey = "";
        rt.path = [];
        rt.pathIndex = 0;
        rt.arrived = true;
        rt.nextThinkAbs = this.abs;
        rt.phaseKey = "";
      }
    }
    // 确保后续任务（下一阶段施工、同地块后续工序）
    if (task.type === "build_stage" || task.type === "help_repair") this.ensureProjectTasks();
  }

  private applyCookOutput(task: Task, settlement: SettlementState): void {
    const stock = settlement.stock;
    const recipe = String(task.meta?.recipe ?? "bread");
    if (recipe === "bread") {
      if (stock.grain >= 2) {
        stock.grain -= 2;
        stock.bread += 4;
      }
    } else if (recipe === "meals") {
      if (stock.vegetables >= 2 && stock.fish >= 1) {
        stock.vegetables -= 2;
        stock.fish -= 1;
        stock.meals += 5;
      } else if (stock.grain >= 2) {
        stock.grain -= 2;
        stock.vegetables = Math.max(0, stock.vegetables - 1);
        stock.meals += 4;
      }
    } else {
      // soup / 热汤：用蔬菜或鱼做成餐食
      if (stock.vegetables >= 2) {
        stock.vegetables -= 2;
        stock.meals += 4;
      } else if (stock.fish >= 1) {
        stock.fish -= 1;
        stock.meals += 3;
      }
    }
  }

  private resolveInvestigation(task: Task, npc?: NpcState): void {
    const st = this.state;
    const d = st.disaster;
    const sid = task.settlementId;
    if (!d || d.targetSettlementId !== sid || !this.isPrecursorActive() || d.phase === "done") return;
    const threat = d.type;
    const boostFor = (n: NpcState, amt: number) => {
      const before = n.belief[threat];
      n.belief[threat] = clamp(before + amt, 0, 1);
      if (before < 0.75 && n.belief[threat] >= 0.75 && this.isSettlementActive(sid)) {
        this.toast(`${n.name}查探后神色凝重，似乎确信要出事了。`, "warn");
      }
    };
    if (npc) {
      boostFor(npc, 0.18);
      this.addMemory(npc, {
        source: "event",
        kind: "observation",
        summary: `查探后确认了异常：${this.findRealSignFor(npc, threat) ?? DISASTER_DEFS[threat].name + "的前兆"}。`,
        salience: 7,
        confidence: 0.9,
        verified: true,
      });
    }
    for (const n of Object.values(st.npcs)) {
      if (n.settlementId === sid && n.id !== npc?.id) boostFor(n, 0.035);
    }
    if (npc && npc.belief[threat] >= 0.8 && d.phase === "precursor") {
      if (!d.warned) this.alertSettlement(npc, d);
    }
  }

  private completeProject(project: BuildProject): void {
    const st = this.state;
    project.active = false;
    const b = this.world.buildingById[project.buildingId];
    const bs = st.buildings[project.buildingId];
    if (b && bs) {
      bs.built = true;
      bs.condition = 100;
      bs.damaged = false;
      bs.constructionStage = project.totalStages;
      applyBuildingCollision(this.world, b, true);
      this.nav.rebuild();
      this.worldVersion++;
      const settlement = st.settlements[project.settlementId];
      settlement.prosperity = clamp(settlement.prosperity + 5, 20, 95);
      this.chronicle(`${settlementName(project.settlementId)}：「${project.name}」落成，村子里又多了一盏灯。`, "project");
      this.toast(`工程完工：「${project.name}」落成了！`, "good");
      this.emit({ type: "worldChanged" });
      this.emit({ type: "sfx", name: "complete" });
      this.resetNpcThinking();
    }
  }

  // ───────────────────────── NPC 日程、寻路与任务执行 ─────────────────────────

  private canDoTask(npc: NpcState, task: Task): boolean {
    const r = npc.role;
    switch (task.type) {
      case "farm_plant":
      case "farm_water":
      case "farm_harvest":
        return r === "farmer" || r === "villager" || r === "child" || r === "builder";
      case "cook":
        return r === "baker" || r === "innkeeper" || r === "villager";
      case "gather_herbs":
        return r === "herbalist" || r === "child" || r === "villager";
      case "fish":
        return r === "fisherman" || r === "child" || r === "villager";
      case "patrol":
        return r === "guard" || (r === "villager" && npc.trait === "diligent");
      case "investigate":
        return ["guard", "elder", "herbalist", "builder", "fisherman"].includes(r);
      case "build_stage":
      case "repair_building":
      case "help_repair":
      case "prep_roof":
      case "prep_sandbag":
        return r === "builder" || (task.type === "help_repair" && r === "villager") || (task.type === "prep_sandbag" && ["farmer", "guard", "villager"].includes(r));
      case "help_build":
        return r === "builder" || r === "villager";
      case "prep_ditch":
        return r === "builder" || r === "farmer" || r === "villager";
      case "prep_supplies":
        return ["innkeeper", "baker", "elder", "villager", "child"].includes(r);
      case "prep_harvest":
        return r === "farmer" || r === "villager" || r === "child";
      case "prep_firebreak":
        return r === "builder" || r === "guard" || r === "farmer" || r === "villager";
      case "prep_move_herbs":
        return r === "herbalist" || r === "innkeeper" || r === "child" || r === "villager";
      case "prep_watch":
        return r === "guard" || r === "builder" || r === "elder";
      case "prep_irrigation":
        return r === "farmer" || r === "builder" || r === "villager";
      case "prep_ration":
        return r === "elder" || r === "innkeeper" || r === "baker" || r === "guard";
      case "prep_grain_deal":
        return r === "merchant" || r === "elder" || r === "innkeeper" || r === "villager";
      case "prep_fence":
        return r === "builder" || r === "guard" || r === "farmer" || r === "villager";
      case "prep_patrol":
        return r === "guard" || r === "builder" || r === "elder";
      case "recover_silt":
        return r === "builder" || r === "farmer" || r === "villager" || (r === "child" && task.priority < 80);
      case "recover_bridge":
        return r === "builder" || r === "guard" || r === "villager";
      case "recover_replant":
        return r === "farmer" || r === "herbalist" || r === "villager" || r === "child";
      case "help_harvest":
        return r === "farmer" || r === "villager" || r === "child";
      case "help_patrol":
        return r === "guard" || r === "builder";
      default:
        return false;
    }
  }

  private roleAffinity(npc: NpcState, type: TaskType): number {
    const r = npc.role;
    if (type === "build_stage" || type === "help_repair" || type === "repair_building") return r === "builder" ? 30 : 0;
    if (type === "cook") return r === "baker" || r === "innkeeper" ? 24 : 0;
    if (type.startsWith("farm") || type === "recover_replant" || type === "prep_harvest" || type === "prep_irrigation") return r === "farmer" ? 22 : 0;
    if (type === "fish" || type === "investigate") return r === "fisherman" || r === "guard" ? 14 : 0;
    if (type === "gather_herbs") return r === "herbalist" ? 22 : 0;
    if (type === "patrol" || type.startsWith("prep_patrol") || type === "help_patrol") return r === "guard" ? 20 : 0;
    return 0;
  }

  private pickTaskForNpc(npc: NpcState, mode: "normal" | "prep" | "recovery"): Task | undefined {
    const d = this.state.disaster;
    const sid = npc.settlementId;
    const candidates: { task: Task; score: number }[] = [];
    for (const t of this.state.tasks) {
      if (t.status !== "open" || t.settlementId !== sid) continue;
      if (t.meta?.requestedByPlayer) continue; // 玩家差事只给指定的人
      if (!this.canDoTask(npc, t)) continue;
      if (t.isPrep) {
        if (!d || t.disasterId !== d.id || d.targetSettlementId !== sid) continue;
        if (d.phase === "impact" || d.phase === "done" || d.phase === "recede" || d.phase === "recovery") continue;
        if (npc.belief[d.type] < prepThreshold(npc)) continue;
        if (mode === "recovery") continue;
      } else if (t.isRecovery) {
        if (!d || d.phase === "precursor" || d.phase === "warning" || d.phase === "impact") continue;
        if (mode === "prep") continue;
      } else {
        if (mode === "prep") continue;
      }
      const dist = Math.hypot(t.target.x - npc.x, t.target.y - npc.y) / TILE;
      let score = t.priority + this.roleAffinity(npc, t.type) - dist * 0.55;
      if (t.isPrep) score += 22;
      if (t.isRecovery) score += mode === "recovery" ? 24 : 0;
      if (t.type === "build_stage") score += 12;
      if (t.priority >= 90) score += 15; // 玩家差事
      if (npc.trait === "diligent") score += 2;
      candidates.push({ task: t, score });
    }
    if (candidates.length === 0) return undefined;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].task;
  }

  private claimTask(npc: NpcState, task: Task, rt: NpcRuntime, active: boolean): void {
    task.status = "claimed";
    task.claimedBy = npc.id;
    npc.currentTaskId = task.id;
    rt.taskId = task.id;
    rt.stuckMinutes = 0;
    if (active) {
      this.setNpcDestination(npc, rt, `task:${task.id}`, task.target, true);
    } else {
      rt.path = [];
      rt.pathIndex = 0;
      rt.destKey = `task:${task.id}`;
      rt.destX = npc.x;
      rt.destY = npc.y;
      rt.arrived = true;
    }
  }

  private setNpcDestination(npc: NpcState, rt: NpcRuntime, key: string, dest: Vec2, force = false): void {
    if (!force && rt.destKey === key && Math.hypot(rt.destX - dest.x, rt.destY - dest.y) < 6) return;
    rt.destKey = key;
    rt.destX = dest.x;
    rt.destY = dest.y;
    rt.stuckMinutes = 0;
    if (!rt.active) {
      rt.path = [];
      rt.pathIndex = 0;
      rt.arrived = true;
      return;
    }
    const path = this.nav.findPathTile({ x: npc.x, y: npc.y }, dest);
    rt.path = path;
    rt.pathIndex = 0;
    rt.arrived = path.length === 0 || Math.hypot(dest.x - npc.x, dest.y - npc.y) < 8;
  }

  private releaseTaskIfAny(npc: NpcState, rt: NpcRuntime): void {
    if (!npc.currentTaskId) return;
    const task = this.state.tasks.find((t) => t.id === npc.currentTaskId);
    if (task && task.status === "claimed" && task.claimedBy === npc.id) {
      // 玩家差事不轻易放弃；普通任务放回任务板
      if (!task.meta?.errand) {
        task.status = "open";
        task.claimedBy = undefined;
      }
    }
    npc.currentTaskId = undefined;
    rt.taskId = undefined;
    rt.destKey = "";
    rt.path = [];
    rt.pathIndex = 0;
    rt.arrived = true;
  }

  private thinkNpc(npc: NpcState, rt: NpcRuntime): void {
    const st = this.state;
    const mod = this.minuteOfDay;
    const phase = dayPhaseOf(mod);
    const d = st.disaster;
    const inTarget = !!(d && d.targetSettlementId === npc.settlementId && d.phase !== "done");
    const phaseKey = `${phase}|${inTarget ? d!.phase : "-"}|${rt.active ? "A" : "L"}`;
    // 如果正处于谈话中，推迟到谈话结束再规划
    if ((npc.talkingUntilMinute ?? 0) > this.abs) {
      rt.phaseKey = phaseKey;
      rt.nextThinkAbs = (npc.talkingUntilMinute ?? this.abs) + 0.2;
      return;
    }
    rt.phaseKey = phaseKey;
    rt.active = this.isSettlementActive(npc.settlementId);
    rt.nextThinkAbs = this.abs + 12;
    const spots = this.world.npcSpots[npc.id];
    if (!spots) return;
    const spotsAny = spots as NpcSpots;
    const homeB = this.world.buildingById[npc.homeBuildingId];
    const homeInside = spotsAny.homeInside;
    const roleText = ROLE_ACTIVITY[npc.role];

    // 校验当前任务是否仍有效
    let task: Task | undefined = npc.currentTaskId ? st.tasks.find((t) => t.id === npc.currentTaskId) : undefined;
    if (task && (task.status === "done" || task.claimedBy !== npc.id)) {
      npc.currentTaskId = undefined;
      rt.taskId = undefined;
      task = undefined;
    }
    if (task && task.isPrep) {
      if (!d || d.id !== task.disasterId || d.phase === "done" || d.phase === "recovery" || d.phase === "recede") {
        if (task.status === "claimed") this.releaseTaskIfAny(npc, rt);
        task = undefined;
      }
    }

    // 1) 灾害冲击阶段：所有人先避险
    if (inTarget && d!.phase === "impact") {
      npc.activity = DISASTER_DEFS[d!.type].evacText;
      if (rt.active) this.setNpcDestination(npc, rt, "evac", spotsAny.evacSpot);
      else {
        rt.path = [];
        rt.arrived = true;
      }
      return;
    }

    // 2) 预警/前兆阶段：相信的人优先做防备
    const prepMode = inTarget && (d!.phase === "precursor" || d!.phase === "warning") && this.isPrecursorActive();
    const belief = d ? npc.belief[d.type] : 0;
    const threshold = prepThreshold(npc);

    if (prepMode && task && task.isPrep) {
      // 正在做防备：白天继续；深夜只有信念足够坚定或已是最后预警时才熬夜赶工
      const nightSleep = phase === "sleep" && !(d!.phase === "warning" && belief >= 0.62);
      if (!nightSleep) {
        npc.activity = task.title;
        if (rt.active) this.setNpcDestination(npc, rt, `task:${task.id}`, task.target);
        return;
      }
      this.releaseTaskIfAny(npc, rt);
      task = undefined;
    }
    if (prepMode && !task && (belief >= threshold || (d!.phase === "warning" && belief >= threshold - 0.05))) {
      // 到了夜里且信仰不够坚定的人先休息，不硬撑
      const nightSleep = phase === "sleep" && !(d!.phase === "warning" && belief >= 0.6);
      if (!nightSleep) {
        const prepTask = this.pickTaskForNpc(npc, "prep");
        if (prepTask) {
          if (task) this.releaseTaskIfAny(npc, rt);
          this.claimTask(npc, prepTask, rt, rt.active);
          npc.activity = prepTask.title;
          return;
        }
      }
    }
    if (prepMode && d!.phase === "warning" && belief >= threshold && !task && phase === "sleep") {
      // 想准备但没活可干时，也允许先在家里等
    }

    const recoveryMode = inTarget && (d!.phase === "recede" || d!.phase === "recovery") && phase !== "sleep" && phase !== "breakfast" && phase !== "social_noon" && phase !== "social_eve" && phase !== "home_eve";

    // 3) 夜间睡眠
    if (phase === "sleep") {
      if (task && !task.isPrep && !task.meta?.errand) this.releaseTaskIfAny(npc, rt);
      if (!task) {
        npc.activity = "在家睡觉";
        if (rt.active) this.setNpcDestination(npc, rt, "home_sleep", homeInside);
        else rt.arrived = true;
        return;
      }
    }

    // 4) 三餐与傍晚：先回到安全/社交节律（防备任务例外已在上方返回）
    if (phase === "breakfast") {
      if (task && !task.isPrep && !task.meta?.errand) this.releaseTaskIfAny(npc, rt);
      if (!npc.currentTaskId) {
        npc.activity = "在家吃早饭";
        if (rt.active) this.setNpcDestination(npc, rt, "home_breakfast", homeInside);
        return;
      }
    }
    if (phase === "social_noon" || phase === "social_eve") {
      if (task && !task.isPrep && !task.meta?.errand) this.releaseTaskIfAny(npc, rt);
      if (!npc.currentTaskId) {
        npc.activity = phase === "social_noon" ? `在广场吃午饭，和邻居闲聊` : roleText.social;
        if (rt.active) this.setNpcDestination(npc, rt, `social_${phase}`, spotsAny.socialSpot);
        return;
      }
    }
    if (phase === "home_eve") {
      if (task && !task.isPrep && !task.meta?.errand) this.releaseTaskIfAny(npc, rt);
      if (!npc.currentTaskId) {
        npc.activity = roleText.home;
        if (rt.active) this.setNpcDestination(npc, rt, "home_eve", homeInside);
        return;
      }
    }

    // 5) 工作时段（或防备/恢复可工作时段）
    const workingPhase = phase === "work_am" || phase === "work_pm" || prepMode || recoveryMode;
    if (workingPhase) {
      if (!task) {
        const next = this.pickTaskForNpc(npc, recoveryMode ? "recovery" : prepMode ? "normal" : "normal");
        if (next) {
          this.claimTask(npc, next, rt, rt.active);
          npc.activity = next.title;
          return;
        }
      }
      if (task) {
        npc.activity = task.title;
        if (rt.active) this.setNpcDestination(npc, rt, `task:${task.id}`, task.target);
        return;
      }
      // 没活可干：到工作点待命
      npc.activity = roleText.work;
      if (rt.active) this.setNpcDestination(npc, rt, "workspot", spotsAny.workSpot);
      return;
    }
    // 兜底：手上的玩家差事继续做；否则回工作点待命
    if (task) {
      npc.activity = task.title;
      if (rt.active) this.setNpcDestination(npc, rt, `task:${task.id}`, task.target);
      return;
    }
    npc.activity = roleText.home;
    if (rt.active) this.setNpcDestination(npc, rt, "home_fallback", homeInside);
  }

  private updateAllNpcs(): void {
    const st = this.state;
    const abs = this.abs;
    for (const npc of Object.values(st.npcs)) {
      let rt = this.runtimes.get(npc.id);
      if (!rt) {
        rt = this.makeRuntime(npc);
        this.runtimes.set(npc.id, rt);
      }
      const mod = this.minuteOfDay;
      const phase = dayPhaseOf(mod);
      const d = st.disaster;
      const inTarget = !!(d && d.targetSettlementId === npc.settlementId && d.phase !== "done");
      const key = `${phase}|${inTarget ? d!.phase : "-"}|${this.isSettlementActive(npc.settlementId) ? "A" : "L"}`;
      if (rt.phaseKey !== key || abs >= rt.nextThinkAbs) {
        this.thinkNpc(npc, rt);
      }
      const talking = (npc.talkingUntilMinute ?? 0) > abs;
      if (!talking) {
        if (rt.active) this.moveNpcAlongPath(npc, rt);
        this.updateNpcTaskProgress(npc, rt);
        this.updateNpcMoodDecay(npc);
      }
      // 更新所在建筑
      const b = st.buildings && this.world.buildingAtPx(npc.x, npc.y);
      let insideId: string | undefined;
      if (rt.active && b && st.buildings[b.id]?.built) insideId = b.id;
      if (!rt.active) insideId = npc.insideBuildingId && st.buildings[npc.insideBuildingId]?.built ? npc.insideBuildingId : undefined;
      npc.insideBuildingId = insideId;
    }
  }

  private updateNpcMoodDecay(npc: NpcState): void {
    // 每 tick 很小的需求波动，避免只增不减（一天约 +18 饥饿，睡眠/三餐会回落）
    npc.hunger = clamp(npc.hunger + 0.0025, 0, 100);
    if (npc.hunger > 70) npc.mood = clamp(npc.mood - 0.0008, 0, 100);
  }

  private moveNpcAlongPath(npc: NpcState, rt: NpcRuntime): void {
    if (rt.path.length === 0 || rt.pathIndex >= rt.path.length) {
      rt.arrived = true;
      return;
    }
    let remaining = NPC_WALK_PX_PER_TICK * (npc.trait === "diligent" ? 1.06 : 1);
    let guard = 0;
    while (remaining > 0 && rt.pathIndex < rt.path.length && guard < 6) {
      guard++;
      const wp = rt.path[rt.pathIndex];
      const dx = wp.x - npc.x;
      const dy = wp.y - npc.y;
      const d = Math.hypot(dx, dy);
      if (d <= remaining) {
        if (d > 0.01) {
          if (Math.abs(dx) > Math.abs(dy)) npc.dir = dx > 0 ? "right" : "left";
          else npc.dir = dy > 0 ? "down" : "up";
        }
        npc.x = wp.x;
        npc.y = wp.y;
        remaining -= d;
        rt.pathIndex++;
      } else {
        const nx = dx / d;
        const ny = dy / d;
        npc.x += nx * remaining;
        npc.y += ny * remaining;
        if (Math.abs(dx) > Math.abs(dy)) npc.dir = dx > 0 ? "right" : "left";
        else npc.dir = dy > 0 ? "down" : "up";
        remaining = 0;
      }
    }
    rt.arrived = rt.pathIndex >= rt.path.length;
    if (rt.arrived) {
      rt.stuckMinutes = 0;
    } else {
      rt.stuckMinutes += TICK_GAME_MINUTES;
    }
  }

  private updateNpcTaskProgress(npc: NpcState, rt: NpcRuntime): void {
    const st = this.state;
    if (!npc.currentTaskId) return;
    const task = st.tasks.find((t) => t.id === npc.currentTaskId);
    if (!task || task.status !== "claimed" || task.claimedBy !== npc.id) {
      npc.currentTaskId = undefined;
      rt.taskId = undefined;
      return;
    }
    const d = st.disaster;
    if (d && d.targetSettlementId === npc.settlementId && d.phase === "impact") return;
    if (task.meta?.requestedByPlayer && rt.active) {
      // 玩家差事要走到目标
    }
    let canWork = true;
    if (rt.active) {
      const dist = Math.hypot(task.target.x - npc.x, task.target.y - npc.y);
      canWork = dist <= 22 || (rt.arrived && dist <= 34);
      if (!canWork) {
        // 长时间走不到（路径被挡等）就放弃该任务，回退到空闲
        if (rt.stuckMinutes > 45) {
          rt.stuckMinutes = 0;
          if (task.meta?.errand) {
            npc.activity = "正往目的地赶";
          } else {
            task.status = "open";
            task.claimedBy = undefined;
            npc.currentTaskId = undefined;
            rt.taskId = undefined;
            rt.destKey = "";
            rt.path = [];
            rt.pathIndex = 0;
            rt.nextThinkAbs = this.abs + 2;
          }
        }
        return;
      }
    }
    if (!canWork) return;
    let speed = 1;
    if ((npc.inspirationUntilMinute ?? 0) > this.abs) speed *= 1.25;
    if (npc.trait === "diligent") speed *= 1.1;
    if (npc.mood < 30 || npc.hunger > 85) speed *= 0.8;
    if (!rt.active) speed *= 0.72; // 远景聚落抽象推进，稍慢一些
    task.progress += TICK_SECONDS * speed;
    if (task.progress >= task.duration - 1e-9) {
      const t = task;
      this.finishTask(t, npc, false);
      // 立刻规划下一件事，避免站在原地发呆
      rt.nextThinkAbs = this.abs;
      rt.phaseKey = "";
    }
  }

  // ───────────────────────── 灾害系统 ─────────────────────────

  isPrecursorActive(): boolean {
    const d = this.state.disaster;
    if (!d || d.phase === "done") return false;
    return this.abs >= d.precursorFromAbs;
  }

  disasterPhaseOf(d: DisasterPlan, absMinute: number): DisasterPhase {
    const def = DISASTER_DEFS[d.type];
    const warnStart = d.startAbs;
    const impactStart = warnStart + def.durations.warning;
    const recedeStart = impactStart + def.durations.impact;
    const recoveryStart = recedeStart + def.durations.recede;
    const doneEnd = recoveryStart + def.durations.recovery;
    if (absMinute < warnStart) return "precursor";
    if (absMinute < impactStart) return "warning";
    if (absMinute < recedeStart) return "impact";
    if (absMinute < recoveryStart) return "recede";
    if (absMinute < doneEnd) return "recovery";
    return "done";
  }

  /** 当前阶段结束的绝对分钟。 */
  disasterPhaseEndAbs(d: DisasterPlan): number {
    const def = DISASTER_DEFS[d.type];
    const warnStart = d.startAbs;
    const impactStart = warnStart + def.durations.warning;
    const recedeStart = impactStart + def.durations.impact;
    const recoveryStart = recedeStart + def.durations.recede;
    const doneEnd = recoveryStart + def.durations.recovery;
    switch (d.phase) {
      case "precursor":
        return warnStart;
      case "warning":
        return impactStart;
      case "impact":
        return recedeStart;
      case "recede":
        return recoveryStart;
      case "recovery":
        return doneEnd;
      default:
        return doneEnd;
    }
  }

  /** 供 UI 显示倒计时。 */
  timeUntilPhaseEndLabel(): string {
    const d = this.state.disaster;
    if (!d) return "";
    const remain = Math.max(0, this.disasterPhaseEndAbs(d) - this.abs);
    const h = Math.floor(remain / 60);
    const m = Math.floor(remain % 60);
    if (h > 0) return `${h} 小时 ${m} 分`;
    return `${m} 分钟`;
  }

  private tickDisaster(absMinute: number): void {
    const st = this.state;
    if (!st.disaster) {
      // 检查是否到达下一场灾害的前兆起点
      const sch = st.disasterSchedule;
      if (sch.nextType && sch.nextDay > 0) {
        const plannedStart = (sch.nextDay - 1) * MINUTES_PER_DAY + 8 * 60;
        const lead = DISASTER_DEFS[sch.nextType].precursorLead;
        if (absMinute >= plannedStart - lead) {
          this.startDisaster(sch.nextType, sch.nextSettlementId ?? "hebancun", 2);
        }
      }
      return;
    }
    const d = st.disaster;
    const nextPhase = this.disasterPhaseOf(d, absMinute);
    if (nextPhase !== d.phase) {
      this.transitionDisasterPhase(d, nextPhase, absMinute);
    }
    if (d.phase === "done") return;
  }

  private transitionDisasterPhase(d: DisasterPlan, next: DisasterPhase, absMinute: number): void {
    const st = this.state;
    const def = DISASTER_DEFS[d.type];
    const prev = d.phase;
    d.phase = next;
    d.phaseChangedAbs = absMinute;
    d.phaseEndAbs = this.disasterPhaseEndAbs(d);
    const sname = settlementName(d.targetSettlementId);

    if (next === "warning") {
      d.warned = true;
      this.generatePrepTasks(d, false);
      this.verifyPendingWarnings(d.targetSettlementId, d.type);
      const text = `【预警】${sname}：${def.name}将至！${def.prepText}。`;
      this.emit({ type: "disasterPhase", phase: "warning", disasterId: d.id, text });
      this.emit({ type: "sfx", name: "alarm" });
      this.chronicle(text, "disaster");
      this.toast(text, "warn");
      this.setWeatherForDisaster();
      this.resetNpcThinking();
    } else if (next === "impact") {
      this.applyPeak(d, absMinute);
      this.emit({ type: "disasterPhase", phase: "impact", disasterId: d.id, text: def.peakText });
      this.emit({ type: "disasterPeak", disasterId: d.id });
      this.emit({ type: "sfx", name: "disaster" });
      this.chronicle(`${sname}：${def.peakText}。`, "disaster");
      this.toast(`${sname}：${def.peakText}！`, "bad");
      this.setWeatherForDisaster();
      this.resetNpcThinking();
    } else if (next === "recede") {
      this.emit({ type: "disasterPhase", phase: "recede", disasterId: d.id, text: def.recoverText });
      this.chronicle(`${sname}：${def.name}的势头退去，${def.recoverText}。`, "disaster");
      this.toast(`${def.name}正在退去，${sname}开始善后。`, "warn");
      this.setWeatherForDisaster();
      this.resetNpcThinking();
    } else if (next === "recovery") {
      this.emit({ type: "disasterPhase", phase: "recovery", disasterId: d.id, text: `${sname}正在从${def.name}中恢复。` });
      this.setWeatherForDisaster();
      this.resetNpcThinking();
    } else if (next === "done") {
      this.finalizeDisaster(d, absMinute);
    }
    void prev;
  }

  private startDisaster(type: DisasterType, settlementId: SettlementId, severity: 1 | 2 | 3, opts: { immediatePrecursor?: boolean } = {}): DisasterPlan {
    const st = this.state;
    const def = DISASTER_DEFS[type];
    const now = this.abs;
    const plannedStart = (st.disasterSchedule.nextDay - 1) * MINUTES_PER_DAY + 8 * 60;
    let startAbs: number;
    let precursorFrom: number;
    if (opts.immediatePrecursor) {
      startAbs = now + def.durations.warning + (def.durations.impact + def.durations.recede) * 0; // 预警期从当前开始
      // 直接把警告起点放在现在：先走前兆的尾段会更自然，这里提供跳过前兆的方式
      startAbs = now;
      precursorFrom = now - def.precursorLead;
    } else if (st.disasterSchedule.nextDay > 0 && plannedStart > now) {
      startAbs = plannedStart;
      precursorFrom = plannedStart - def.precursorLead;
    } else {
      startAbs = now + def.precursorLead;
      precursorFrom = now;
    }
    const plan: DisasterPlan = {
      id: this.newId("disaster"),
      type,
      targetSettlementId: settlementId,
      targetFactionId: SETTLEMENT_MAP[settlementId].factionId,
      severity,
      phase: "precursor",
      startAbs,
      precursorFromAbs: precursorFrom,
      phaseChangedAbs: now,
      phaseEndAbs: startAbs,
      peakApplied: false,
      prepTarget: 0,
      prepScore: 0,
      lossFraction: 0,
      report: "",
      aftermath: emptyAftermath(),
      warned: false,
      createdAtAbs: now,
    };
    st.disaster = plan;
    st.settlements[settlementId].prepDone = 0;
    st.settlements[settlementId].prepTarget = 0;
    this.emit({ type: "disasterPhase", phase: "precursor", disasterId: plan.id, text: `${settlementName(settlementId)}一带似乎有些不同寻常的迹象。` });
    this.setWeatherForDisaster();
    this.resetNpcThinking();
    return plan;
  }

  /** 调试/演示接口：立刻排入一场灾害（可选跳过前兆，直接进入预警倒计时）。 */
  debugTriggerDisaster(type: DisasterType, settlementId: SettlementId, severity: 1 | 2 | 3 = 2, skipPrecursor = false): DisasterPlan {
    const st = this.state;
    if (st.disaster) {
      // 清掉旧灾害的任务与效果，再开新的
      this.clearDisasterTasks(st.disaster.id);
      st.disaster = null;
    }
    const def = DISASTER_DEFS[type];
    const now = this.abs;
    const prevNextDay = st.disasterSchedule.nextDay;
    st.disasterSchedule.nextDay = 0;
    const plan = this.startDisaster(type, settlementId, severity);
    st.disasterSchedule.nextDay = prevNextDay;
    if (!skipPrecursor) {
      // 立即前兆阶段：预警起点设为 前兆时长之后
      plan.startAbs = now + def.precursorLead;
      plan.precursorFromAbs = now;
      plan.phaseEndAbs = plan.startAbs;
      plan.phaseChangedAbs = now;
      plan.phase = "precursor";
      this.chronicle(`调试：${settlementName(settlementId)}出现${def.name}前兆。`, "disaster");
      this.toast(`（调试）${settlementName(settlementId)}出现${def.name}前兆，大约 ${Math.round(def.precursorLead / 60)} 小时后进入预警。`, "warn");
    } else {
      // 跳过前兆：下一分钟直接进入预警
      plan.startAbs = now;
      plan.precursorFromAbs = now;
      plan.phaseEndAbs = now;
      plan.phaseChangedAbs = now;
      plan.phase = "precursor";
      this.chronicle(`调试：跳过前兆，${settlementName(settlementId)}即将进入${def.name}预警。`, "disaster");
    }
    this.resetNpcThinking();
    this.setWeatherForDisaster();
    return plan;
  }

  private clearDisasterTasks(disasterId: string): void {
    for (const t of this.state.tasks) {
      if (t.disasterId === disasterId && t.status !== "done") {
        if (t.claimedBy) this.releaseNpcFromTask(t.claimedBy, t.id);
        t.status = "done";
        t.doneDay = this.day;
      }
    }
    this.state.tasks = this.state.tasks.filter((t) => !(t.disasterId === disasterId && t.status === "done"));
  }

  private setWeatherForDisaster(): void {
    this.computeWeather();
  }

  computeWeather(): void {
    const st = this.state;
    const now = this.abs;
    const d = st.disaster;
    let kind: GameState["weather"]["kind"] = "clear";
    let intensity = 0.15;
    let until = now + 360;
    if (d && d.phase !== "done") {
      const def = DISASTER_DEFS[d.type];
      const precursorOn = now >= d.precursorFromAbs;
      if (d.type === "flood") {
        if (d.phase === "precursor") {
          if (precursorOn) {
            const toStart = d.startAbs - now;
            if (toStart <= 720) {
              kind = "rain";
              intensity = 0.65;
            } else {
              kind = "cloudy";
              intensity = 0.55;
            }
          } else {
            kind = "cloudy";
            intensity = 0.3;
          }
        } else if (d.phase === "warning") {
          kind = "rain";
          intensity = 0.85;
        } else if (d.phase === "impact") {
          kind = "storm";
          intensity = 1;
        } else if (d.phase === "recede") {
          kind = "rain";
          intensity = 0.6;
        } else {
          kind = "cloudy";
          intensity = 0.4;
        }
        until = this.disasterPhaseEndAbs(d);
      } else if (d.type === "storm") {
        if (d.phase === "precursor") {
          kind = "cloudy";
          intensity = precursorOn ? 0.65 : 0.35;
        } else if (d.phase === "warning") {
          kind = "cloudy";
          intensity = 0.85;
        } else if (d.phase === "impact") {
          kind = "storm";
          intensity = 1;
        } else if (d.phase === "recede") {
          kind = "rain";
          intensity = 0.55;
        } else {
          kind = "cloudy";
          intensity = 0.4;
        }
        until = this.disasterPhaseEndAbs(d);
      } else if (d.type === "fire") {
        if (d.phase === "precursor" || d.phase === "warning" || d.phase === "impact" || d.phase === "recede") {
          kind = "drought";
          intensity = d.phase === "impact" ? 1 : d.phase === "warning" ? 0.85 : precursorOn ? 0.6 : 0.35;
        } else {
          kind = "clear";
          intensity = 0.3;
        }
        until = this.disasterPhaseEndAbs(d);
      } else if (d.type === "drought") {
        if (d.phase === "precursor") {
          kind = precursorOn ? "drought" : "clear";
          intensity = precursorOn ? 0.55 : 0.2;
        } else if (d.phase === "warning") {
          kind = "drought";
          intensity = 0.8;
        } else if (d.phase === "impact") {
          kind = "drought";
          intensity = 1;
        } else if (d.phase === "recede") {
          kind = "drought";
          intensity = 0.55;
        } else {
          kind = "cloudy";
          intensity = 0.35;
        }
        until = this.disasterPhaseEndAbs(d);
      } else if (d.type === "beasts") {
        if (d.phase === "precursor") {
          kind = "fog";
          intensity = precursorOn ? 0.6 : 0.3;
        } else if (d.phase === "warning") {
          kind = "fog";
          intensity = 0.8;
        } else if (d.phase === "impact") {
          kind = "beasts";
          intensity = 1;
        } else if (d.phase === "recede") {
          kind = "fog";
          intensity = 0.5;
        } else {
          kind = "clear";
          intensity = 0.3;
        }
        until = this.disasterPhaseEndAbs(d);
      }
      void def;
    } else {
      // 平时按 6 小时为一段做确定性天气
      const chunk = Math.floor(now / 360);
      const h = ((chunk * 2654435761 + this.day * 97 + st.seed) >>> 0) % 100;
      const season = this.season;
      if (h < 58) {
        kind = "clear";
        intensity = 0.15;
      } else if (h < 76) {
        kind = "cloudy";
        intensity = 0.35;
      } else if (h < 90 && season !== "winter") {
        kind = "rain";
        intensity = 0.45;
      } else {
        kind = "fog";
        intensity = 0.4;
      }
      until = (chunk + 1) * 360;
    }
    // 风候微调（神明间接影响）留下的短时小气候
    const p = st.player;
    const nearSid = this.nearestSettlementToPlayer();
    const nudge = Number(st.flags[`nudge_${nearSid}`] ?? 0);
    if (nudge > now && d) {
      // 有灾害时只微调强度，不改变灾害本质
      intensity = clamp(intensity + 0.08, 0, 1);
    } else if (nudge > now && !d && kind === "clear") {
      kind = "cloudy";
      intensity = 0.45;
    }
    void p;
    st.weather = { kind, intensity, untilAbs: until };
  }

  private precursorBeliefHour(day: number): void {
    const st = this.state;
    const d = st.disaster;
    if (!d) return;
    if (this.abs < d.precursorFromAbs) return;
    if (d.phase !== "precursor" && d.phase !== "warning" && d.phase !== "impact") return;
    const def = DISASTER_DEFS[d.type];
    const target = d.targetSettlementId;
    const factor = d.phase === "precursor" ? 1 : 1.5;
    const thresholdFlags = [0.35, 0.55, 0.75, 0.85];
    const active = this.isSettlementActive(target);

    for (const npc of Object.values(st.npcs)) {
      if (npc.settlementId !== target) continue;
      const expert = isExpertFor(npc, d.type);
      // 前兆对信念的每小时自然推动（经过校准：前兆期约 +0.38，专家再 +0.29）
      let gain = 0.0045 + 0.0035 * factor;
      if (expert) gain += 0.006 * factor;
      if (npc.trait === "cautious") gain *= 1.2;
      else if (npc.trait === "diligent") gain *= 1.1;
      else if (npc.trait === "skeptical") gain *= 0.8;
      else if (npc.trait === "kind") gain *= 1.05;
      // 风候/群鸟等间接干预的余波
      const nudge = Number(st.flags[`omen_belief_${target}_${d.type}`] ?? 0);
      if (nudge > this.abs) gain += 0.004;
      const before = npc.belief[d.type];
      const after = clamp(before + gain, 0, 1);
      npc.belief[d.type] = after;

      // 越过阈值时记录记忆 + 全聚落首次提示
      for (const th of thresholdFlags) {
        if (before < th && after >= th) {
          const flagKey = `precursor_notice_${d.id}_${th}`;
          if (!st.flags[flagKey]) {
            st.flags[flagKey] = 1;
            const sign = this.findRealSignFor(npc, d.type) ?? def.signs[0]?.text ?? "";
            this.addMemory(npc, {
              source: "event",
              kind: "observation",
              summary: `察觉到${def.name}的迹象：${sign}。`,
              salience: Math.round(th * 10),
              confidence: th,
              verified: th >= 0.55,
            });
            if (active) {
              if (th < 0.55) {
                this.toast(`${npc.name}似乎察觉到了什么：“${sign}”`, "info");
              } else if (th < 0.75) {
                this.toast(`${npc.name}开始向邻里打听：“${sign}，你们不觉得不对劲吗？”`, "warn");
              } else if (th < 0.85) {
                this.toast(`${npc.name}确信要出事了：“${sign}，得赶紧准备！”`, "warn");
              } else {
                this.toast(`${npc.name}坐不住了：“${sign}，${def.name}怕是要来，大家快准备！”`, "warn");
              }
            }
          }
        }
      }
      // 行动与组织阈值：≥0.8 时自发行事，提前拉响警报
      if (after >= 0.8 && d.phase === "precursor" && !d.warned) {
        this.alertSettlement(npc, d);
      }
    }
    void day;
  }

  private alertSettlement(initiator: NpcState, d: DisasterPlan): void {
    if (d.warned) return;
    d.warned = true;
    const sid = d.targetSettlementId;
    const def = DISASTER_DEFS[d.type];
    this.generatePrepTasks(d, true);
    const sign = this.findRealSignFor(initiator, d.type) ?? def.signs[0]?.text ?? "";
    this.chronicle(`${settlementName(sid)}：${initiator.name}察觉到“${sign}”，抢在${def.name}前提醒乡亲们开始防范。`, "disaster");
    if (this.isSettlementActive(sid)) {
      this.toast(`${initiator.name}察觉到前兆，开始提醒乡亲们防范${def.name}！`, "warn");
    }
    this.emit({ type: "fx", kind: "alarm", x: initiator.x, y: initiator.y, text: `${initiator.name}在奔走相告` });
    // 邻里的信念被带动一点
    for (const other of Object.values(this.state.npcs)) {
      if (other.settlementId === sid && other.id !== initiator.id) {
        other.belief[d.type] = clamp(other.belief[d.type] + 0.05, 0, 1);
      }
    }
    this.resetNpcThinking();
  }

  private generatePrepTasks(d: DisasterPlan, early: boolean): void {
    const st = this.state;
    const def = DISASTER_DEFS[d.type];
    const sid = d.targetSettlementId;
    const s = SETTLEMENT_MAP[sid];
    const settlement = st.settlements[sid];
    const existing = st.tasks.filter((t) => t.disasterId === d.id && t.isPrep && t.status !== "done");
    if (existing.length > 0 && d.prepTarget > 0) {
      // 已生成过；提前警报时可能只生成了部分？不重复生成
      return;
    }
    const cx = s.cx;
    const cy = s.cy;
    const world = this.world;
    const findB = (kind: string, id?: string) => world.buildings.find((b) => b.settlementId === sid && b.kind === kind && (!id || b.id !== id));
    const hall = findB("hall");
    const field = world.fields.find((f) => f.settlementId === sid && f.owner === "npc");
    const pond = world.ponds.find((p) => p.settlementId === sid)?.pond;
    const herbalist = Object.values(st.npcs).find((n) => n.settlementId === sid && n.role === "herbalist");
    const guard = Object.values(st.npcs).find((n) => n.settlementId === sid && n.role === "guard");
    const guardSpots = guard ? world.npcSpots[guard.id] : undefined;
    const fieldCenter = field ? world.tileToPx(field.x + Math.floor(field.w / 2), field.y + Math.floor(field.h / 2)) : world.tileToPx(cx - 10, cy + 5);

    for (const spec of def.prepTasks) {
      for (let i = 0; i < spec.count; i++) {
        let tile: [number, number];
        let buildingId: string | undefined;
        switch (spec.type) {
          case "prep_sandbag":
            if (pond) tile = [pond.x - 2 - i, pond.y + 1 + (i % 2)];
            else tile = [cx - 12 - i * 2, cy + 12];
            break;
          case "prep_ditch":
            tile = [cx - 6 + i, cy + 11];
            break;
          case "prep_supplies":
            if (hall) {
              const b = hall;
              buildingId = b.id;
              const out = world.outsideDoorPx(b);
              tile = world.pxToTile(out.x, out.y);
            } else tile = [cx - 5 + i, cy + 1];
            break;
          case "prep_harvest":
            tile = field ? [field.x + i * 2, field.y + field.h - 1] : [cx - 10, cy + 12];
            break;
          case "prep_roof": {
            const b = findB("bakery") ?? findB("workshop") ?? findB("home");
            if (b) {
              const out = world.outsideDoorPx(b);
              tile = world.pxToTile(out.x + i * 2, out.y);
              buildingId = b.id;
            } else tile = [cx + 6 + i, cy - 4];
            break;
          }
          case "prep_firebreak":
            tile = [cx + 25, cy - 7 + i * 3];
            break;
          case "prep_move_herbs":
            if (herbalist) {
              const hb = world.buildingById[herbalist.homeBuildingId];
              if (hb) {
                const out = world.outsideDoorPx(hb);
                tile = world.pxToTile(out.x, out.y);
                buildingId = hb.id;
              } else tile = [cx + 20, cy - 1];
            } else tile = [cx + 20, cy - 1];
            break;
          case "prep_watch":
            tile = guardSpots ? (world.pxToTile(guardSpots.patrol[1 + (i % 3)].x, guardSpots.patrol[1 + (i % 3)].y) as [number, number]) : [cx + 12, cy - 6];
            break;
          case "prep_irrigation":
            tile = [cx - 16 + i * 3, cy + 12];
            break;
          case "prep_ration":
            tile = [cx - 7 + i, cy + 4];
            break;
          case "prep_grain_deal":
            tile = [cx - 4 + i, cy - 1];
            break;
          case "prep_fence":
            tile = [cx + 1 - i * 2, cy + 10];
            break;
          case "prep_patrol":
            tile = guardSpots ? (world.pxToTile(guardSpots.patrol[(i + 2) % guardSpots.patrol.length].x, guardSpots.patrol[(i + 2) % guardSpots.patrol.length].y) as [number, number]) : [cx - 2, cy + 8];
            break;
          default:
            tile = [cx - 5 + i, cy + 3];
        }
        const target = this.freePx(tile[0], tile[1], 6);
        const title = spec.count > 1 ? `${spec.title}（${i + 1}/${spec.count}）` : spec.title;
        this.createTask({
          settlementId: sid,
          type: spec.type,
          priority: spec.priority,
          title,
          target,
          duration: spec.duration,
          disasterId: d.id,
          isPrep: true,
          buildingId,
          meta: { early: early ? 1 : 0 },
        });
      }
    }
    const total = def.prepTasks.reduce((sum, x) => sum + x.count, 0);
    d.prepTarget = total;
    settlement.prepTarget = total;
    settlement.prepDone = 0;
    void fieldCenter;
    this.ensureAllTasks();
  }

  /** 冲击峰值：一次性结算损害，然后生成恢复任务。 */
  private applyPeak(d: DisasterPlan, absMinute: number): void {
    if (d.peakApplied) return;
    d.peakApplied = true;
    const st = this.state;
    const def = DISASTER_DEFS[d.type];
    const sid = d.targetSettlementId;
    const settlement = st.settlements[sid];
    const s = SETTLEMENT_MAP[sid];

    const prepDone = st.tasks.filter((t) => t.disasterId === d.id && t.isPrep && t.status === "done").length;
    const target = Math.max(1, d.prepTarget || settlement.prepTarget || def.prepTasks.reduce((sum, x) => sum + x.count, 0));
    const prepScore = clamp(prepDone / target, 0, 1);
    d.prepScore = prepScore;
    settlement.prepDone = prepDone;
    settlement.prepTarget = target;
    // 未完成的防备任务到此作废（已经造成多少准备就是多少）
    for (const t of st.tasks) {
      if (t.disasterId === d.id && t.isPrep && t.status !== "done") {
        if (t.claimedBy) this.releaseNpcFromTask(t.claimedBy, t.id);
        t.status = "done";
        t.doneDay = this.day;
      }
    }

    const base: Record<DisasterType, { loss: number; min: number; max: number }> = {
      flood: { loss: 0.55, min: 0.08, max: 0.6 },
      storm: { loss: 0.42, min: 0.06, max: 0.48 },
      fire: { loss: 0.5, min: 0.08, max: 0.56 },
      drought: { loss: 0.46, min: 0.07, max: 0.52 },
      beasts: { loss: 0.48, min: 0.08, max: 0.54 },
    };
    const sevFactor = d.severity === 1 ? 0.68 : d.severity === 2 ? 1 : 1.14;
    const lossFraction = clamp((base[d.type].loss - 0.38 * prepScore) * sevFactor, base[d.type].min, base[d.type].max);
    d.lossFraction = lossFraction;

    // 1) 作物损失
    const plots = st.plots.filter((p) => p.settlementId === sid && !p.damaged && p.planted);
    const count = Math.min(plots.length, Math.ceil(st.plots.filter((p) => p.settlementId === sid).length * lossFraction));
    const ordered = [...plots].sort((a, b) => {
      // 成熟/快成熟的更可惜（先坏高价值作物），再按稳定伪随机打散
      const ha = ((a.x * 31 + a.y * 17) % 13) / 13;
      const hb = ((b.x * 31 + b.y * 17) % 13) / 13;
      return b.growth - a.growth + (ha - hb) * 6;
    });
    const lost: FarmPlot[] = ordered.slice(0, count);
    const aftermath = emptyAftermath();
    for (const p of lost) {
      p.damaged = true;
      p.planted = false;
      p.growth = 0;
      p.watered = false;
      aftermath.lostPlotIds.push(p.id);
    }
    aftermath.notes.push(`损失作物 ${lost.length} 块（原田 ${st.plots.filter((p) => p.settlementId === sid).length} 块），损失比例 ${(lossFraction * 100).toFixed(0)}%`);

    // 2) 建筑损坏（最多 1–2 栋非核心建筑，核心住宅/粮仓/议事厅/公会馆不毁）
    const protectedKinds = new Set(["hall", "inn", "storehouse", "guild_hall", "player_home"]);
    const candidates = worldBuildingsSafe(this.world, sid).filter((b) => {
      const bs = st.buildings[b.id];
      return bs?.built && !bs.damaged && !protectedKinds.has(b.kind);
    });
    let maxDamage = d.severity >= 2 && prepScore < 0.6 ? 2 : d.severity >= 3 && prepScore < 0.85 ? 2 : 1;
    if (prepScore >= 0.85) maxDamage = d.type === "fire" || d.type === "storm" ? 1 : 0;
    if (prepScore >= 0.95) maxDamage = 0;
    if (d.type === "drought") maxDamage = 0;
    if (d.type === "beasts" && prepScore >= 0.7) maxDamage = 0;
    const dmgBuildings = candidates.slice(0, Math.min(maxDamage, candidates.length));
    for (const b of dmgBuildings) {
      const bs = st.buildings[b.id];
      bs.damaged = true;
      bs.condition = 54 + ((b.x * 7 + b.y * 3) % 16); // 54..69
      aftermath.damagedBuildingIds.push(b.id);
      this.createTask({
        settlementId: sid,
        type: "help_repair",
        priority: 86,
        title: `修补受损的${b.name}`,
        target: this.world.outsideDoorPx(b),
        duration: 8,
        buildingId: b.id,
        disasterId: d.id,
        isRecovery: true,
        meta: { auto: 1 },
      });
    }
    aftermath.notes.push(dmgBuildings.length > 0 ? `受损建筑：${dmgBuildings.map((b) => b.name).join("、")}` : "没有房屋倒塌");

    // 3) 冲毁桥梁（洪水至多 1 座，且只挑靠近受灾聚落的桥）
    if (d.type === "flood" && d.severity >= 2) {
      const nearBridge = st.bridges
        .map((b) => ({ b, d: Math.hypot(b.x + b.w / 2 - s.cx, b.y + b.h / 2 - s.cy) }))
        .filter((x) => !x.b.damaged && x.d < 62)
        .sort((a, b) => a.d - b.d)[0];
      const canBridgeDamage = prepScore < 0.8 && nearBridge;
      if (canBridgeDamage) {
        const br = nearBridge.b;
        br.damaged = true;
        br.repaired = false;
        // 桥面冲毁期间真正不可通行，抢修完成后解锁
        this.syncBridgeCollisions();
        this.nav.rebuild();
        aftermath.damagedBridgeIds.push(br.id);
        aftermath.silt = true;
        this.createTask({
          settlementId: sid,
          type: "recover_bridge",
          priority: 94,
          title: `抢修${br.name}`,
          target: this.freePx(br.x + br.w, br.y + 1, 5),
          duration: 9,
          disasterId: d.id,
          isRecovery: true,
          meta: { bridgeId: br.id },
        });
        aftermath.notes.push(`${br.name}桥面受损`);
      }
    }

    // 4) 洪水淤泥 / 焦土 / 干裂 / 兽迹
    if (d.type === "flood") {
      aftermath.silt = true;
      settlement.cleanSiltLeft = Math.max(1, 5 - Math.floor(prepScore * 3) + (d.severity >= 2 ? 1 : 0));
      for (let i = 0; i < settlement.cleanSiltLeft; i++) {
        const pond = this.world.ponds.find((p) => p.settlementId === sid)?.pond;
        const tile: [number, number] = pond ? [pond.x - 3 + i, pond.y + pond.h] : [s.cx - 10 + i * 2, s.cy + 10];
        this.createTask({
          settlementId: sid,
          type: "recover_silt",
          priority: 88,
          title: `清理淤泥与积水（${i + 1}/${settlement.cleanSiltLeft}）`,
          target: this.freePx(tile[0], tile[1], 6),
          duration: 5.5,
          disasterId: d.id,
          isRecovery: true,
        });
      }
    }
    if (d.type === "fire") {
      // 聚落东/北侧林缘的焦土块（最多 22 格）
      const cells: Vec2[] = [];
      const baseX = Math.min(MAP_W - 8, s.cx + 26);
      const baseY = s.cy - 8 + ((s.cx + s.cy) % 5);
      for (let dy = -3; dy <= 3 && cells.length < 22; dy++) {
        for (let dx = -3; dx <= 3 && cells.length < 22; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > 4) continue;
          const tx = clamp(baseX + dx, 5, MAP_W - 6);
          const ty = clamp(baseY + dy, 5, MAP_H - 6);
          if (!this.world.isBlockedTile(tx, ty)) cells.push({ x: tx, y: ty });
        }
      }
      aftermath.scorchCells = cells;
      aftermath.notes.push(`过火林地 ${cells.length} 格`);
    }
    if (d.type === "drought") {
      aftermath.notes.push("田地干裂，井位下降");
    }
    if (d.type === "beasts") {
      aftermath.notes.push("兽群沿林缘过境，栅栏与作物受损");
    }

    // 5) 恢复补种任务（最多 6 个，其余在灾害结束后由村民自行补种）
    let replantCount = 0;
    for (const p of lost) {
      if (replantCount >= 6) break;
      this.createTask({
        settlementId: sid,
        type: "recover_replant",
        priority: 80,
        title: `补种${this.world.fieldById[p.fieldId]?.name ?? "田地"}`,
        target: this.world.tileToPx(p.x, p.y),
        duration: 5,
        plotId: p.id,
        disasterId: d.id,
        isRecovery: true,
      });
      replantCount++;
    }

    const prepText = prepScore >= 0.8 ? "准备充分" : prepScore >= 0.45 ? "有所准备" : "几乎没做准备";
    const buildingText = dmgBuildings.length > 0 ? `${dmgBuildings.map((b) => b.name).join("、")}受损` : "房屋都还完整";
    const bridgeText = aftermath.damagedBridgeIds.length > 0 ? `，${this.world.bridges.find((b) => b.id === aftermath.damagedBridgeIds[0])?.name}需要抢修` : "";
    d.report = `${settlementName(sid)}遭遇${def.name}（${prepText} ${Math.round(prepScore * 100)}%）：${aftermath.notes[0]}；${buildingText}${bridgeText}。`;
    d.aftermath = aftermath;
    // 即时影响聚落
    settlement.prosperity = clamp(settlement.prosperity - (6 + Math.round(lossFraction * 18)), 18, 95);
    const lostFood = lost.reduce((sum, p) => sum + (p.crop === "carrot" ? 4 : 4), 0);
    settlement.stock.vegetables = Math.max(0, settlement.stock.vegetables - Math.round(lostFood * 0.3));
    settlement.stock.grain = Math.max(0, settlement.stock.grain - Math.round(lostFood * 0.2));
    this.ensureAllTasks();
    void absMinute;
  }

  private finalizeDisaster(d: DisasterPlan, absMinute: number): void {
    const st = this.state;
    const sid = d.targetSettlementId;
    const def = DISASTER_DEFS[d.type];
    d.doneAtAbs = absMinute;
    // 未完成补种的受损地块自动清理
    for (const plot of st.plots) {
      if (plot.settlementId === sid && plot.damaged) {
        plot.damaged = false;
        plot.planted = false;
        plot.growth = 0;
        plot.watered = false;
      }
    }
    // 未修复的轻微建筑损伤自动恢复
    for (const bs of Object.values(st.buildings)) {
      const b = this.world.buildingById[bs.id];
      if (b?.settlementId === sid && bs.damaged) {
        bs.damaged = false;
        bs.condition = 100;
      }
    }
    // 清理该灾害的 prep / recovery 任务，释放认领者
    for (const t of st.tasks) {
      if (t.disasterId === d.id && t.status !== "done") {
        if (t.claimedBy) this.releaseNpcFromTask(t.claimedBy, t.id);
        t.status = "done";
        t.doneDay = this.day;
      }
    }
    st.tasks = st.tasks.filter((t) => !(t.disasterId === d.id));
    st.settlements[sid].prepDone = 0;
    st.settlements[sid].prepTarget = 0;
    st.settlements[sid].cleanSiltLeft = 0;
    const entry: DisasterHistoryEntry = {
      id: d.id,
      type: d.type,
      settlementId: sid,
      day: this.day,
      severity: d.severity,
      lossFraction: d.lossFraction,
      prepScore: d.prepScore,
      report: d.report,
    };
    st.disasterSchedule.history.push(entry);
    if (st.disasterSchedule.history.length > 30) st.disasterSchedule.history.shift();
    st.disasterSchedule.lastDisasterDay = this.day;
    st.disaster = null;
    // 下一场 8–12 天后，换一个聚落、尽量不连着同一种灾害
    const h = ((this.day * 2654435761 + st.seed) >>> 0) % 5;
    const nextDay = this.day + 8 + h;
    const allTypes: DisasterType[] = ["flood", "storm", "fire", "drought", "beasts"];
    const nextTypes = allTypes.filter((t) => t !== d.type);
    const nextType = nextTypes[((this.day * 31 + st.seed) >>> 0) % nextTypes.length];
    const settlementsAll = SETTLEMENTS.map((s) => s.id);
    const recentTargets = st.disasterSchedule.history.slice(-3).map((x) => x.settlementId);
    const pool = settlementsAll.filter((x) => x !== sid);
    const fresh = pool.filter((x) => !recentTargets.includes(x));
    const nextSettlement = (fresh.length > 0 ? fresh : pool)[((this.day * 17 + 3) >>> 0) % (fresh.length > 0 ? fresh.length : pool.length)];
    st.disasterSchedule.nextDay = nextDay;
    st.disasterSchedule.nextType = nextType;
    st.disasterSchedule.nextSettlementId = nextSettlement;
    this.chronicle(`${settlementName(sid)}从${def.name}中缓过气来。${d.report}`, "disaster");
    this.toast(`${settlementName(sid)}度过了${def.name}。${d.report}`, "info");
    this.emit({ type: "disasterDone", disasterId: d.id });
    this.emit({ type: "sfx", name: "recover" });
    this.computeWeather();
    this.ensureAllTasks();
    this.resetNpcThinking();
  }

  // ───────────────────────── 经济、国家与制衡 ─────────────────────────

  private dailyEconomy(day: number): void {
    const st = this.state;
    // 1) 聚落生产与消耗
    for (const s of SETTLEMENTS) {
      const sid = s.id;
      const settlement = st.settlements[sid];
      const stock = settlement.stock;
      const pop = Object.values(st.npcs).filter((n) => n.settlementId === sid).length || 1;
      const factionId = s.factionId;
      // 基础产出（体现留在家里的老人、孩子、零工和 NPC 任务的兜底）
      stock.grain += pop * 0.3;
      stock.vegetables += pop * 0.2;
      stock.wood += 0.9 + (factionId === "watch" ? 0.9 : 0);
      stock.stone += 0.45 + (factionId === "guild" ? 0.35 : 0);
      if (factionId === "guild") stock.iron += sid === "tiezhen" ? 1.6 : 0.9;
      else if (factionId === "watch") stock.iron += 0.18;
      else stock.iron += 0.28;
      if (factionId === "guild") stock.tools += 0.55;
      else stock.tools += 0.18;
      stock.seeds += 0.5;
      if (this.world.ponds.some((p) => p.settlementId === sid)) stock.fish += 1.0;
      if (Object.values(st.npcs).some((n) => n.settlementId === sid && n.role === "herbalist")) stock.herbs += 0.6;
      if (worldBuildingsSafe(this.world, sid).some((b) => b.kind === "bakery" && st.buildings[b.id]?.built)) stock.bread += 1.2;
      if (worldBuildingsSafe(this.world, sid).some((b) => b.kind === "inn" && st.buildings[b.id]?.built)) stock.meals += 1.4;

      // 消耗（口粮 + 柴炭石料日常耗用，避免库存无限膨胀）
      stock.grain = Math.max(0, stock.grain - pop * 0.24);
      stock.vegetables = Math.max(0, stock.vegetables - pop * 0.15);
      stock.meals = Math.max(0, stock.meals - pop * 0.08);
      stock.bread = Math.max(0, stock.bread - pop * 0.06);
      stock.fish = Math.max(0, stock.fish - pop * 0.03);
      stock.wood = Math.max(0, stock.wood - pop * 0.13);
      stock.stone = Math.max(0, stock.stone - pop * 0.05);
      stock.iron = Math.max(0, stock.iron - pop * (factionId === "guild" ? 0.07 : 0.03));
      stock.tools = Math.max(0, stock.tools - pop * 0.012);
      // 轻微霉损耗：防止囤积把库存推成无意义的大数
      stock.grain *= 0.998;
      stock.vegetables *= 0.997;
      stock.bread *= 0.997;
      stock.meals *= 0.997;

      // 最低口粮兜底：避免因平衡波动把聚落饿空（通过村社互助解释）
      const foodTotal = stock.grain + stock.vegetables + stock.meals + stock.bread + stock.fish;
      const minFood = pop * 2.4;
      if (foodTotal < minFood) {
        const deficit = minFood - foodTotal;
        stock.grain += deficit * 0.55;
        stock.vegetables += deficit * 0.3;
        stock.fish += deficit * 0.15;
        settlement.prosperity = clamp(settlement.prosperity - 0.6, 20, 95);
      }
      // 食物类硬上限（超出部分视作分给邻镇、酿制与留存损耗）
      const foodCap = pop * 13 + 20;
      const foodNow = stock.grain + stock.vegetables + stock.meals + stock.bread + stock.fish;
      if (foodNow > foodCap) {
        const scale = foodCap / foodNow;
        stock.grain *= scale;
        stock.vegetables *= scale;
        stock.meals *= scale;
        stock.bread *= scale;
        stock.fish *= scale;
      }
      for (const k of Object.keys(stock) as StockKey[]) stock[k] = Math.min(999, stock[k]);

      // 繁荣度缓慢回归
      const finalFood = stock.grain + stock.vegetables + stock.meals + stock.bread + stock.fish;
      const foodDays = finalFood / Math.max(1, pop);
      const foodScore = clamp((foodDays - 3.0) / 4.5, -1, 1);
      const damagedCount = worldBuildingsSafe(this.world, sid).filter((b) => st.buildings[b.id]?.damaged).length;
      const silt = settlement.cleanSiltLeft > 0 ? 3 : 0;
      const anchorPros = sid === "hebancun" ? 58 : sid === "suiqiao" ? 64 : sid === "shuangshi" ? 62 : sid === "tiezhen" ? 48 : sid === "wanglin" ? 55 : 50;
      const targetProsperity = anchorPros + foodScore * 7 - damagedCount * 6 - silt;
      settlement.prosperity = clamp(settlement.prosperity + (targetProsperity - settlement.prosperity) * 0.25, 20, 92);
      settlement.lastMacroDay = day;
    }

    // 2) 国家指标：围绕各自的立国根本浮动，受真实库存/繁荣/受灾/外交影响
    // 5 天一次的景气轮动：某国办集市/开新矿/庆丰收，指标短暂抬头，也留下一条编年史
    if (day % 5 === 0) {
      const favored = FACTION_ORDER[(Math.floor(day / 5) + 1) % 3];
      const ff = st.factions[favored];
      ff.metrics.treasury = clamp(ff.metrics.treasury + 7, 12, 95);
      ff.metrics.morale = clamp(ff.metrics.morale + 5, 12, 95);
      ff.metrics.diplomacy = clamp(ff.metrics.diplomacy + 4, 12, 95);
      const flavor: Record<FactionId, string> = {
        league: "穗桥与河畔村合办春耕集市，四乡粮菜云集，河畔联盟的仓廪和口碑都亮眼了几分。",
        guild: "霜市开炉节热火朝天，北境商会的铁器订单排到了下个月，商旅络绎不绝。",
        watch: "望林寨办起林货大集，木料、药材与山货被抢购一空，山林守望难得热闹了一回。",
      };
      this.chronicle(flavor[favored], "faction");
    }

    const foodPerPopBase: Record<FactionId, number> = { league: 21.5, guild: 13.7, watch: 11.6 };
    const prosBase: Record<FactionId, number> = { league: 61, guild: 55, watch: 52.5 };
    const tradeBase: Record<FactionId, number> = { league: 63.5, guild: 60, watch: 51.5 };
    const trustBase: Record<FactionId, number> = { league: 52.5, guild: 48.5, watch: 46 };
    const woodBase: Record<FactionId, number> = { league: 98, guild: 48, watch: 92 };
    const ironBase: Record<FactionId, number> = { league: 32, guild: 114, watch: 14 };
    for (const id of FACTION_ORDER) {
      const f = st.factions[id];
      const base = factionBaseOf(id);
      const sids = SETTLEMENTS.filter((s) => s.factionId === id).map((s) => s.id);
      const pops = Object.values(st.npcs).filter((n) => n.factionId === id).length || 1;
      const foodStocks = sids.reduce((sum, sid) => {
        const s = st.settlements[sid].stock;
        return sum + s.grain + s.vegetables * 0.9 + s.meals * 1.1 + s.bread * 1.1 + s.fish * 0.8;
      }, 0);
      const foodPerPop = foodStocks / pops;
      const foodDev = clamp((foodPerPop - foodPerPopBase[id]) / foodPerPopBase[id], -0.45, 0.35);
      const avgProsperity = sids.reduce((a, sid) => a + st.settlements[sid].prosperity, 0) / sids.length;
      const buildings = sids.flatMap((sid) => worldBuildingsSafe(this.world, sid));
      const builtList = buildings.filter((b) => st.buildings[b.id]?.built);
      const avgCondition =
        builtList.reduce((a, b) => {
          const bs = st.buildings[b.id];
          return a + (bs.damaged ? bs.condition * 0.5 : bs.condition);
        }, 0) / Math.max(1, builtList.length);
      const damaged = builtList.filter((b) => st.buildings[b.id]?.damaged).length;
      const brokenBridges = st.bridges.filter((b) => b.damaged).length;
      const wood = sids.reduce((a, sid) => a + st.settlements[sid].stock.wood, 0);
      const iron = sids.reduce((a, sid) => a + st.settlements[sid].stock.iron, 0);
      const otherIds = FACTION_ORDER.filter((x) => x !== id);
      const rels = otherIds.map((o) => st.relations[pairKey(id, o)]);
      const avgTrust = rels.reduce((a, r) => a + r.trust, 0) / rels.length;
      const avgTrade = rels.reduce((a, r) => a + r.trade, 0) / rels.length;
      const activeTreaties = st.treaties.filter((t) => t.sinceDay <= day && (!t.untilDay || t.untilDay >= day));
      const tradeTreaties = activeTreaties.filter((t) => t.pair.split("|").includes(id) && t.type === "trade").length;
      const coalitionFor = activeTreaties.some((t) => t.type === "coalition" && t.pair.split("|").includes(id));
      const coalitionAgainst = activeTreaties.some((t) => t.type === "coalition" && !t.pair.split("|").includes(id));
      const mediationFor = activeTreaties.some((t) => t.type === "mediation" && t.pair.split("|").includes(id));
      // 微小的景气波动，让每个国家有起有伏（-1..+1）
      const luck = ((((day * 53 + id.charCodeAt(0) * 17) >>> 0) % 200) / 100 - 1) * 1.2;

      const targets: FactionState["metrics"] = {
        food: clamp(base.metrics.food + foodDev * 26 - damaged * 1.6 - (brokenBridges > 0 ? 0.5 : 0), 16, 92),
        treasury: clamp(base.metrics.treasury + (avgProsperity - prosBase[id]) * 0.4 + (avgTrade - tradeBase[id]) * 0.24 + tradeTreaties * 0.5 - damaged * 1.5 - brokenBridges * 1.2 + luck + (coalitionAgainst ? -1.5 : 0), 16, 94),
        materials: clamp(base.metrics.materials + clamp((wood - woodBase[id]) / woodBase[id], -0.45, 0.45) * 5 + clamp((iron - ironBase[id]) / Math.max(24, ironBase[id]), -0.45, 0.45) * 4 - damaged * 1.2 + (coalitionAgainst ? -1.2 : 0), 16, 94),
        infrastructure: clamp(base.metrics.infrastructure + (avgCondition - 97) * 0.4 - damaged * 3.8 - brokenBridges * 4.5 + (avgProsperity - prosBase[id]) * 0.14, 18, 94),
        morale: clamp(base.metrics.morale + (avgProsperity - prosBase[id]) * 0.32 - damaged * 2.2 - brokenBridges * 2.6 + (foodDev < -0.25 ? -2.5 : foodDev > 0.12 ? 1.2 : 0) + luck * 0.6, 16, 94),
        military: clamp(base.metrics.military + ((iron - ironBase[id]) / Math.max(8, ironBase[id])) * 4 - (coalitionAgainst ? 2.2 : 0) - damaged * 0.8 + (coalitionFor ? 1.4 : 0), 20, 88),
        diplomacy: clamp(base.metrics.diplomacy + (avgTrust - trustBase[id]) * 0.3 + tradeTreaties * 0.6 - (coalitionAgainst ? 3.0 : 0) + (coalitionFor ? 2.0 : 0) + (mediationFor ? 1.8 : 0) - rels.reduce((a, r) => a + Math.max(0, r.tension - 48) * 0.12, 0), 18, 86),
      };
      for (const k of Object.keys(targets) as (keyof FactionState["metrics"])[]) {
        const cur = f.metrics[k];
        // 缓慢逼近目标；机会带来的额外动能也在这里体现
        let next = cur + (targets[k] - cur) * 0.3;
        if (f.opportunities > 0) {
          // 商机：优先补最短板（一次性 +1.2，随后缓慢回落，不会永久拉大差距）
          const weakKey = (Object.keys(f.metrics) as (keyof FactionState["metrics"])[]).reduce((a, b) => (f.metrics[a] <= f.metrics[b] ? a : b));
          if (k === weakKey) next += 1.2;
        }
        f.metrics[k] = clamp(next, 12, 95);
      }
      // 消费一条机会
      if (f.opportunities > 0) {
        f.opportunities -= 1;
        f.lastOpportunityDay = day;
        this.chronicle(`${f.name}抓住了一条恰逢其时的商路消息，最吃紧的一项指标缓了一口气。`, "faction");
      }
    }

    // 3) 关系、合纵与调停
    this.updateRelationsAndTreaties(day);

    // 4) 支配度连续天数
    const dom = computeDominance(st);
    for (const id of FACTION_ORDER) {
      const f = st.factions[id];
      if (id === dom.top.id && dom.topRatio > 0.335) f.dominanceStreak += 1;
      else f.dominanceStreak = 0;
    }
  }

  private updateRelationsAndTreaties(day: number): void {
    const st = this.state;
    const dom = computeDominance(st);
    const pairs: [FactionId, FactionId][] = [
      ["guild", "league"],
      ["guild", "watch"],
      ["league", "watch"],
    ];

    // 合纵：某国支配占比明显领先（>38%）并持续 3 日，另外两国抱团制衡
    const topF = st.factions[dom.top.id];
    if (topF.dominanceStreak >= 3 && dom.topRatio > 0.348) {
      const others = FACTION_ORDER.filter((x) => x !== dom.top.id);
      const pair = pairKey(others[0], others[1]);
      const existing = st.treaties.find((t) => t.type === "coalition" && t.pair === pair && (!t.untilDay || t.untilDay >= day));
      if (!existing) {
        st.treaties = st.treaties.filter((t) => !(t.type === "coalition" && t.pair === pair));
        const treaty: Treaty = {
          id: this.newId("treaty"),
          pair,
          type: "coalition",
          sinceDay: day,
          untilDay: day + 10,
          note: `${st.factions[others[0]].name}与${st.factions[others[1]].name}合纵，制衡过强的${topF.name}。`,
        };
        st.treaties.push(treaty);
        st.relations[pair].trust = clamp(st.relations[pair].trust + 5, 0, 100);
        st.relations[pair].trade = clamp(st.relations[pair].trade + 3, 0, 100);
        st.relations[pairKey(dom.top.id, others[0])].tension = clamp(st.relations[pairKey(dom.top.id, others[0])].tension + 6, 0, 90);
        st.relations[pairKey(dom.top.id, others[1])].tension = clamp(st.relations[pairKey(dom.top.id, others[1])].tension + 6, 0, 90);
        this.chronicle(treaty.note, "faction");
      }
    }

    for (const [a, b] of pairs) {
      const key = pairKey(a, b);
      const rel = st.relations[key];
      const involvesTop = dom.top.id === a || dom.top.id === b;
      const dominantId = dom.top.id;
      // 自然波动（小幅度、确定性）
      const noise = (((day * 37 + key.length * 13 + a.charCodeAt(0)) % 9) - 4) * 0.16;
      rel.trust = clamp(rel.trust + noise * 0.35 + (0.05 + (rel.trade - 52) * 0.004), 10, 96);
      rel.trade = clamp(rel.trade + (rel.trust - 52) * 0.025 + 0.04, 15, 96);
      // 强势者的压力会推高紧张度；缓和期自动回落
      let tensionDelta = -0.18 + noise * 0.4;
      if (involvesTop && dom.topRatio > 0.35) {
        tensionDelta += 0.5 + Math.max(0, dom.topRatio - 0.35) * 15;
      }
      const coalition = st.treaties.find((t) => t.type === "coalition" && (!t.untilDay || t.untilDay >= day) && t.pair === key);
      if (coalition) tensionDelta += 0.35;
      // 偶发的商路/关税摩擦（确定性伪随机，每隔些日子来一次，幅度有限）
      const incident = ((day * 131 + a.charCodeAt(0) * 17 + b.charCodeAt(0) * 29) >>> 0) % 11 === 0;
      if (incident) tensionDelta += 5.5;
      const mediation = st.treaties.find((t) => t.type === "mediation" && t.pair === key && (!t.untilDay || t.untilDay >= day));
      if (mediation) tensionDelta -= 1.4;
      rel.tension = clamp(rel.tension + tensionDelta, 8, 86);

      // 调停：紧张度超过 66 时，第三国出面调停，降温但不消灭矛盾
      if (rel.tension > 45) {
        const mediator = FACTION_ORDER.find((x) => x !== a && x !== b)!;
        const medKey = `mediation_${key}`;
        const lastDay = Number(st.flags[medKey] ?? 0);
        if (day - lastDay >= 7) {
          st.flags[medKey] = day;
          rel.tension = clamp(rel.tension - 17, 8, 86);
          rel.trust = clamp(rel.trust + 3.5, 0, 100);
          rel.trade = clamp(rel.trade + 1.5, 0, 100);
          st.treaties = st.treaties.filter((t) => !(t.type === "mediation" && t.pair === key));
          st.treaties.push({
            id: this.newId("treaty"),
            pair: key,
            type: "mediation",
            sinceDay: day,
            untilDay: day + 6,
            note: `由${st.factions[mediator].name}出面调停，${st.factions[a].name}与${st.factions[b].name}暂缓摩擦。`,
          });
          this.chronicle(`经${st.factions[mediator].name}调停，${st.factions[a].name}与${st.factions[b].name}的紧张关系缓和下来。`, "faction");
        }
      }
    }
    // 清理过期条约（贸易条约长期有效，合纵与调停有期限）
    st.treaties = st.treaties.filter((t) => t.type === "trade" || !t.untilDay || t.untilDay >= day);
  }

  private godDailyUpdate(day: number): void {
    const g = this.state.god;
    if (g.lastRegenDay !== day) {
      const gain = 28 + (g.favor >= 40 ? 2 : 0) - (g.alertness >= 70 ? 4 : 0);
      g.authority = clamp(g.authority + gain, 0, g.maxAuthority);
      g.alertness = clamp(g.alertness - 3, 0, 100);
      for (const id of FACTION_ORDER) g.factionAlertness[id] = clamp(g.factionAlertness[id] - 2, 0, 100);
      g.favor = clamp(g.favor + 0.5, 0, 100);
      g.lastRegenDay = day;
      g.todayInterventions = { day, count: 0, targetFactionIds: [] };
    }
  }

  private autoBalanceIfDue(day: number): void {
    const st = this.state;
    if (st.god.lastAutoDay === day) return;
    st.god.lastAutoDay = day;
    const dom = computeDominance(st);
    // 合纵/调停链条已在日结算中处理；这里只做间接“巧合讯息”辅助
    const action = pickAutoBalanceAction(st, this.world);
    if (!action) return;
    const res = this.applyProvidence(action, { auto: true });
    if (res.ok) {
      this.chronicle(`天意无声：${res.text}`, "god");
    }
    void dom;
  }

  private updateCaravans(): void {
    const st = this.state;
    const dt = TICK_GAME_MINUTES;
    const arrived: CaravanState[] = [];
    for (const c of st.caravans) {
      const route = this.world.routes[c.routeId];
      if (!route || route.lengthPx <= 0) {
        arrived.push(c);
        continue;
      }
      const travelMin = route.lengthPx / CARAVAN_PX_PER_GAME_MINUTE;
      c.progress += dt / travelMin;
      if (c.progress >= 1) {
        c.progress = 1;
        arrived.push(c);
      }
    }
    for (const c of arrived) {
      const route = this.world.routes[c.routeId];
      const dest = st.settlements[c.to];
      if (dest && route) {
        for (const [k, v] of Object.entries(c.goods)) {
          const key = k as StockKey;
          dest.stock[key] = Math.min(999, (dest.stock[key] ?? 0) + (v ?? 0));
        }
        const a = c.from;
        const b = c.to;
        // 送达的货物归入目的聚落，双边口碑和关系略升
        const rel = st.relations[pairKey(factionOfSettlementLocal(a), factionOfSettlementLocal(b))];
        if (rel) {
          rel.trust = clamp(rel.trust + 0.35, 0, 100);
          rel.trade = clamp(rel.trade + 0.5, 0, 100);
        }
        const fac = st.factions[c.factionId];
        fac.metrics.treasury = clamp(fac.metrics.treasury + 0.22, 12, 95);
        fac.metrics.diplomacy = clamp(fac.metrics.diplomacy + 0.1, 12, 95);
        const destFac = st.factions[factionOfSettlementLocal(c.to)];
        destFac.metrics.treasury = clamp(destFac.metrics.treasury + 0.12, 12, 95);
        this.emit({ type: "fx", kind: "caravanArrived", id: c.id });
      }
      if (c.direction === 1) {
        // 在终点卸货后装上回程货，沿原路返回
        const prevFrom = c.from;
        const prevTo = c.to;
        c.from = prevTo;
        c.to = prevFrom;
        c.goods = { ...route.def.backGoods };
        c.direction = -1;
        c.progress = 0;
        c.note = `${route.def.note}（返程）`;
      } else {
        st.caravans = st.caravans.filter((x) => x.id !== c.id);
      }
    }
  }

  private spawnCaravans(day: number): void {
    const st = this.state;
    ROUTE_TABLE.forEach((routeDef, idx) => {
      // 每条路线维持约两日一班的节奏，错开日期，让每天都有商队在路上
      if ((day + idx) % 2 !== 0) return;
      if (st.caravans.some((c) => c.routeId === routeDef.id)) return;
      const route = this.world.routes[routeDef.id];
      if (!route) return;
      st.caravans.push({
        id: this.newId("caravan"),
        routeId: routeDef.id,
        from: routeDef.from,
        to: routeDef.to,
        factionId: routeDef.factionId,
        goods: { ...routeDef.forwardGoods },
        progress: 0,
        direction: 1,
        note: routeDef.note,
      });
    });
    void day;
  }

  // ───────────────────────── 野外生物 ─────────────────────────

  private updateWildlife(): void {
    const st = this.state;
    const now = this.abs;
    const p = st.player;
    const d = st.disaster;
    const raid = d && d.type === "beasts" && (d.phase === "impact" || d.phase === "warning");
    const targetSettlement = d ? SETTLEMENT_MAP[d.targetSettlementId] : undefined;
    for (const w of st.wildlife) {
      const nextAt = this.wildNextAt.get(w.id) ?? 0;
      const cooldown = (w.cooldownUntilMinute ?? 0) > now;
      // 玩家靠得太近：胆小的跑，凶的盯着
      const pd = Math.hypot(w.x - p.x, w.y - p.y);
      if (!cooldown && pd < 85 && (w.mode === "wander" || w.mode === "stalk")) {
        if (w.threat === 0) {
          w.mode = "flee";
          const ang = Math.atan2(w.y - p.y, w.x - p.x);
          w.targetX = clamp(w.x + Math.cos(ang) * 190, 6 * TILE, (MAP_W - 6) * TILE);
          w.targetY = clamp(w.y + Math.sin(ang) * 190, 6 * TILE, (MAP_H - 6) * TILE);
          this.wildNextAt.set(w.id, now + 8);
        } else if (w.threat >= 2 && pd < 150) {
          w.mode = "stalk";
          this.wildNextAt.set(w.id, now + 5);
        }
      }
      // 魔兽迁徙：兽群从林缘逼近受灾聚落外围
      if (raid && targetSettlement && w.threat >= 1 && !cooldown) {
        const distToTown = Math.hypot(w.x - targetSettlement.cx * TILE, w.y - targetSettlement.cy * TILE) / TILE;
        if (distToTown < 55 && w.mode !== "flee" || (raid && d && d.type === "beasts" && w.threat >= 1 && w.mode !== "flee" && distToTown < 60)) {
          w.mode = "migrate";
          const edgeX = targetSettlement.cx + 22 + (w.id.length % 7);
          const edgeY = targetSettlement.cy - 8 + (w.id.charCodeAt(w.id.length - 1) % 12);
          w.targetX = clamp(edgeX * TILE, 6 * TILE, (MAP_W - 6) * TILE);
          w.targetY = clamp(edgeY * TILE, 6 * TILE, (MAP_H - 6) * TILE);
        }
      } else if (w.mode === "migrate" && !raid) {
        w.mode = "wander";
        this.wildNextAt.set(w.id, 0);
      }
      const speed = w.mode === "flee" ? 3.4 : w.mode === "migrate" ? 2.1 : w.mode === "stalk" ? 1.3 : 1.0;
      const dx = w.targetX - w.x;
      const dy = w.targetY - w.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1.5) {
        const step = Math.min(dist, speed);
        w.x += (dx / dist) * step;
        w.y += (dy / dist) * step;
        if (Math.abs(dx) > Math.abs(dy)) w.dir = dx > 0 ? "right" : "left";
        else w.dir = dy > 0 ? "down" : "up";
      } else if (!cooldown || now >= nextAt) {
        // 到达目标后换一个游荡点
        if (w.mode === "flee" || w.mode === "migrate") {
          w.mode = "wander";
          w.targetX = w.x;
          w.targetY = w.y;
          this.wildNextAt.set(w.id, now + 25);
        } else if (now >= nextAt) {
          const h = ((st.tickCount + w.x * 0.13 + w.y * 0.07) | 0) % 6283;
          const ang = (h / 1000) % (Math.PI * 2);
          const rad = (0.25 + (((h >> 5) % 75) / 100)) * w.radius * TILE;
          w.targetX = clamp(w.homeX + Math.cos(ang) * rad, 6 * TILE, (MAP_W - 6) * TILE);
          w.targetY = clamp(w.homeY + Math.sin(ang) * rad, 6 * TILE, (MAP_H - 6) * TILE);
          w.mode = "wander";
          this.wildNextAt.set(w.id, now + 22 + (h % 24));
        }
      }
      // 靠近玩家时，狼/魔兽保持压迫感但不攻击（不设死亡）
      if (w.mode === "stalk" && pd > 110) w.mode = "wander";
    }
  }

  // ───────────────────────── 神意：验证、应用与离线对话 ─────────────────────────

  applyProvidence(action: ProvidenceAction, opts: { auto?: boolean } = {}): ProvidenceResult {
    const st = this.state;
    const check = validateProvidence(st, this.world, action, opts.auto ? { forAutoBalance: true } : {});
    if (!check.ok) {
      return { ok: false, reason: check.reason, cost: check.cost };
    }
    const def = check.def;
    if (def.type === "none") {
      return { ok: true, text: "这一次，天意没有拨动任何一根弦。", cost: 0 };
    }
    const now = this.abs;
    const god = st.god;
    const day = this.day;
    // 成本与冷却
    god.authority = Math.max(0, god.authority - check.cost);
    god.actionCooldowns[def.type] = now + def.cooldownDays * MINUTES_PER_DAY;
    if (check.targetKey) god.targetCooldowns[check.targetKey] = now + MINUTES_PER_DAY;
    if (god.todayInterventions.day !== day) god.todayInterventions = { day, count: 0, targetFactionIds: [] };
    god.todayInterventions.count += 1;
    const tf = check.targetFactionId ?? targetFactionIdOf(st, action);
    if (tf) god.todayInterventions.targetFactionIds.push(tf);
    god.totalInterventions += 1;
    if (god.interventions.length > 40) god.interventions.splice(0, god.interventions.length - 40);

    // 警觉（天机显露风险）与微弱痕迹
    const subtle = opts.auto ? 0.6 : 1;
    const traceDelta = def.trace * 100 * subtle * (1 + (god.alertness / 220));
    god.alertness = clamp(god.alertness + traceDelta, 0, 100);
    for (const id of FACTION_ORDER) {
      if (tf && id === tf) god.factionAlertness[id] = clamp(god.factionAlertness[id] + traceDelta * 0.85, 0, 100);
      else god.factionAlertness[id] = clamp(god.factionAlertness[id] + traceDelta * 0.2, 0, 100);
    }

    const power = clamp(1 - god.alertness / 160, 0.55, 1);
    let text = "";
    const settlement = action.targetSettlementId ? st.settlements[action.targetSettlementId] : undefined;
    const sname = action.targetSettlementId ? settlementName(action.targetSettlementId) : "";
    const npc = action.targetNpcId ? st.npcs[action.targetNpcId] : undefined;
    const d = st.disaster;

    switch (def.type) {
      case "weather_nudge": {
        if (action.targetSettlementId) {
          st.flags[`nudge_${action.targetSettlementId}`] = now + 360;
          text = `风向像被一只看不见的手轻轻拨了拨，${sname}上空的云气变得柔和了一些。`;
          if (d && d.targetSettlementId === action.targetSettlementId && this.isPrecursorActive() && (d.phase === "precursor" || d.phase === "warning")) {
            for (const n of Object.values(st.npcs)) {
              if (n.settlementId === action.targetSettlementId) n.belief[d.type] = clamp(n.belief[d.type] + 0.025 * power, 0, 1);
            }
            text += `有人说，今天的天色看着和往常不太一样。`;
          }
          this.computeWeather();
        }
        break;
      }
      case "fauna_omen": {
        if (action.targetSettlementId) {
          st.flags[`omen_belief_${action.targetSettlementId}_${d && d.targetSettlementId === action.targetSettlementId ? d.type : "flood"}`] = now + 720;
          text = `一群水鸟忽然从${sname}边惊起，鱼群也在水面翻了花，几个路过的人停下脚步多看了两眼。`;
          if (d && d.targetSettlementId === action.targetSettlementId && this.isPrecursorActive() && (d.phase === "precursor" || d.phase === "warning")) {
            for (const n of Object.values(st.npcs)) {
              if (n.settlementId !== action.targetSettlementId) continue;
              const w = ["fisherman", "herbalist", "guard", "child", "farmer"].includes(n.role) ? 0.06 : 0.02;
              const before = n.belief[d.type];
              n.belief[d.type] = clamp(before + w * power, 0, 1);
              if (before < 0.55 && n.belief[d.type] >= 0.55) {
                this.addMemory(n, { source: "omen", kind: "observation", summary: "看见群鸟惊飞、鱼群翻花，心里直打鼓。", salience: 6, confidence: 0.7, verified: true });
              }
            }
          }
        }
        break;
      }
      case "old_object": {
        if (action.targetSettlementId) {
          text = `${sname}边一块松动的旧桥板忽然吱呀作响，半截埋在泥里的旧水尺也露了出来。`;
          if (d && d.targetSettlementId === action.targetSettlementId && this.isPrecursorActive() && (d.phase === "precursor" || d.phase === "warning")) {
            for (const n of Object.values(st.npcs)) {
              if (n.settlementId !== action.targetSettlementId) continue;
              const w = ["builder", "elder", "farmer", "guard"].includes(n.role) ? 0.06 : 0.02;
              n.belief[d.type] = clamp(n.belief[d.type] + w * power, 0, 1);
              this.addMemory(n, { source: "omen", kind: "observation", summary: "看见旧桥板作响、旧水尺露了出来，心里记了一笔。", salience: 5, confidence: 0.65, verified: true });
            }
          }
        }
        break;
      }
      case "dream": {
        if (npc) {
          npc.belief[d && d.targetSettlementId === npc.settlementId ? d.type : "flood"] = clamp(
            npc.belief[d && d.targetSettlementId === npc.settlementId ? d.type : "flood"] + 0.09 * power,
            0,
            1,
          );
          this.addMemory(npc, {
            source: "omen",
            kind: "observation",
            summary: `做了个模糊的梦：远处水声或风声大作，醒来心里发慌，却记不清细节。`,
            salience: 6,
            confidence: 0.55,
            verified: false,
          });
          text = `${npc.name}夜里睡得并不安稳，翻了个身，嘴里念叨着谁也听不清的梦话。`;
        }
        break;
      }
      case "inspiration": {
        if (npc) {
          npc.inspirationUntilMinute = now + MINUTES_PER_DAY;
          this.addMemory(npc, { source: "omen", kind: "observation", summary: "心里忽然亮堂了一下，想到了一个省力又省料的好法子。", salience: 5, confidence: 0.8, verified: true });
          text = `${npc.name}正忙着手里的活，忽然停了一下，像是想到了什么更麻利的做法。`;
        }
        break;
      }
      case "coincidence_message": {
        if (action.targetFactionId) {
          const f = st.factions[action.targetFactionId];
          f.opportunities += 1;
          f.lastOpportunityDay = 0;
          text = `${f.name}的商路上忽然多出一条恰逢其时的消息：一笔原本悬着的买卖有了转机。`;
        }
        break;
      }
      case "dew_soil": {
        if (action.targetSettlementId) {
          let count = 0;
          for (const plot of st.plots) {
            if (plot.settlementId === action.targetSettlementId) {
              plot.boostUntilMinute = now + MINUTES_PER_DAY;
              count++;
            }
          }
          text = `${sname}的田垄间凝了一层细密的晨露，${count} 块田里的作物悄悄精神了几分。`;
        }
        break;
      }
      default:
        break;
    }
    void settlement;

    const omen: OmenEntry = {
      id: this.newId("omen"),
      day,
      minute: this.minuteOfDay,
      action: def.type,
      target: action.targetSettlementId ?? action.targetNpcId ?? action.targetFactionId ?? "",
      text: text || def.name,
      effect: describeAction(action),
      trace: Math.round(traceDelta * 10) / 10,
    };
    god.interventions.push(omen);
    const targetVisible =
      (action.targetSettlementId && this.isSettlementActive(action.targetSettlementId)) ||
      (action.targetNpcId && st.npcs[action.targetNpcId] && this.isSettlementActive(st.npcs[action.targetNpcId].settlementId)) ||
      !!action.targetFactionId ||
      def.type === "weather_nudge";
    if (targetVisible) this.emit({ type: "god", text: text || def.name, action: describeAction(action) });
    this.emit({ type: "fx", kind: "omen", id: action.targetSettlementId ?? action.targetNpcId ?? action.targetFactionId, text });
    this.resetNpcThinking(action.targetNpcId);
    return { ok: true, text: text || def.name, cost: check.cost, omen };
  }

  /** 获取当前可用于提示 AI 规划器的世界摘要（裁剪后的事实）。 */
  godContextForPlanner(): string {
    const st = this.state;
    const dom = computeDominance(st);
    const d = st.disaster;
    const weekOrSo: string[] = [];
    weekOrSo.push(`日期：第${this.day}日（${this.dateLabel()}），${this.timeLabel()}，天气${st.weather.kind}。`);
    if (d) {
      const def = DISASTER_DEFS[d.type];
      weekOrSo.push(
        `当前灾害：${def.name}，目标${settlementName(d.targetSettlementId)}，阶段${d.phase}（前兆${this.isPrecursorActive() ? "已显现" : "尚未显现"}，${this.isPrecursorActive() ? `离本阶段结束约${this.timeUntilPhaseEndLabel()}` : "仍在天象酝酿"}），准备完成${st.tasks.filter((t) => t.disasterId === d.id && t.isPrep && t.status === "done").length}/${d.prepTarget || def.prepTasks.reduce((a, b) => a + b.count, 0)}。`);
    } else {
      weekOrSo.push(`当前无活跃灾害；下一场天灾尚在酝酿（不要向玩家剧透未发生灾害的具体时间与类型）。`);
    }
    weekOrSo.push(
      `三国国力：${FACTION_ORDER.map((id) => {
        const f = st.factions[id];
        return `${f.name}${id}(粮${Math.round(f.metrics.food)} 财${Math.round(f.metrics.treasury)} 材${Math.round(f.metrics.materials)} 基${Math.round(f.metrics.infrastructure)} 民${Math.round(f.metrics.morale)} 军${Math.round(f.metrics.military)} 外${Math.round(f.metrics.diplomacy)})，商机${f.opportunities}，强势连续${f.dominanceStreak}日`;
      }).join("；")}。支配占比：${dom.list.map((x) => `${x.id}:${(x.share * 100).toFixed(1)}%`).join("，")}。`,
    );
    weekOrSo.push(`外交：${Object.entries(st.relations).map(([k, v]) => `${k}(信任${Math.round(v.trust)}/贸易${Math.round(v.trade)}/紧张${Math.round(v.tension)})`).join("；")}。`);
    weekOrSo.push(`神明状态：权柄${Math.floor(st.god.authority)}/${st.god.maxAuthority}，眷顾${Math.floor(st.god.favor)}，警觉${Math.floor(st.god.alertness)}（对外只说低/中/高，不说数值），今日干预${st.god.todayInterventions.day === this.day ? st.god.todayInterventions.count : 0}/3。`);
    const active = d ? d.targetSettlementId : undefined;
    if (active) {
      const npcs = Object.values(st.npcs).filter((n) => n.settlementId === active);
      weekOrSo.push(
        `受灾聚落居民：${npcs
          .map((n) => `${n.name}${n.id}(${ROLE_LABELS[n.role]}，信任${Math.round(n.trust)}，${d!.type}信念${Math.round(n.belief[d!.type] * 100)}%，${n.activity})`)
          .join("；")}。`,
      );
    }
    weekOrSo.push(
      `所有居民名册（id/姓名/聚落/职业）：${Object.values(st.npcs)
        .map((n) => `${n.id}/${n.name}/${settlementName(n.settlementId)}/${ROLE_LABELS[n.role]}`)
        .join("，")}。`,
    );
    weekOrSo.push(`最近干预：${st.god.interventions.slice(-3).map((o) => `${o.day}日${o.effect}`).join("；") || "无"}。`);
    return weekOrSo.join("\n");
  }

  /** 离线神明对话：不依赖模型，也能拒绝越权请求并给出有限的间接帮助。 */
  respondAsGodOffline(message: string): GodReply {
    const text = message.trim();
    const st = this.state;
    const directRe =
      /(复活|起死回生|直接(下雨|出手|帮|救|毁|杀|把|让|给|送|修|退|灭)|立刻(下雨|退水|灭火|修好|治好|变出|杀掉|毁掉|让雨停)|把.{0,10}(水退|火灭|雨停|杀掉|毁掉|灭掉|变没|移走)|灭掉|灭国|灭亡|让.{0,8}(爱上|听命|服从|死掉|消失|暴富)|赐我|给我.{0,8}(钱|粮|金|宝|房|武器|力量)|现身|显灵|控制|命令|抹去|强制|让洪水|让山火|让暴风|让人怀孕|治好|复活|杀人|放火|下毒)/;
    if (directRe.test(text)) {
      const reply =
        "吾不能那样做。若吾直接搬山、退水、赐粮或改写人心，这片土地上的人便不再需要自己的双手与判断了。吾只能在自然的缝隙里，借一点风、一只鸟、一件旧物或一条巧讯，让他们自己看见、自己选择。";
      this.recordGodIntervention("none", "玩家请求了直接干预，已婉拒；未消耗权柄。", 0);
      return { reply, action: { type: "none", rationale: "直接干预被拒绝" }, actionApplied: false, actionSummary: "不出手，只回话", source: "offline" };
    }
    const mentionNpc = (): NpcState | undefined => {
      for (const n of Object.values(st.npcs)) if (text.includes(n.name)) return n;
      return undefined;
    };
    const mentionSettlement = (): SettlementId | undefined => {
      const map: [string, SettlementId][] = [
        ["河畔村", "hebancun"],
        ["穗桥", "suiqiao"],
        ["霜市", "shuangshi"],
        ["铁砧", "tiezhen"],
        ["望林", "wanglin"],
        ["鹿鸣", "luming"],
      ];
      for (const [name, id] of map) if (text.includes(name)) return id;
      return undefined;
    };
    const mentionFaction = (): FactionId | undefined => {
      if (/(商会|北境|霜市|铁砧|guild)/.test(text)) return "guild";
      if (/(守望|山林|望林|鹿鸣|watch)/.test(text)) return "watch";
      if (/(联盟|河畔|穗桥|league)/.test(text)) return "league";
      return undefined;
    };

    // 咨询类
    if (/(怎么办|该怎么做|建议|注意什么|怎么准备|如何准备|会怎样|怎么防范|该帮谁|局势|平衡吗|制衡)/.test(text) && !/(帮帮|帮助|给.*机会|托梦|征兆|提醒)/.test(text)) {
      const dom = computeDominance(st);
      const d = st.disaster;
      let reply = "";
      if (d) {
        const def = DISASTER_DEFS[d.type];
        const sname = settlementName(d.targetSettlementId);
        const prepTotal = d.prepTarget || def.prepTasks.reduce((a, b) => a + b.count, 0);
        const prepDone = st.tasks.filter((t) => t.disasterId === d.id && t.isPrep && t.status === "done").length;
        if (d.phase === "precursor") {
          reply = this.isPrecursorActive()
            ? `吾看见${sname}一带已有${def.name}的苗头，但人们还在将信将疑。你若去提醒那些懂行的${def.prepTasks.flatMap((p) => p.roles).slice(0, 2).map((r) => ROLE_LABELS[r]).join("、")}，他们自己会去查探、商量准备。记住，别替他们拿主意。`
            : `吾暂未看到近在眼前的灾象。你可以先在河畔村落脚，帮着种田、搭把手，认识认识邻里。`
        } else if (d.phase === "warning") {
          reply = `${sname}的预警已经传开，但防备才做到 ${prepDone}/${prepTotal}。你我都不能替他们干活——去告示牌附近搭把手，沙袋、沟渠、抢收，哪一样都算。`;
        } else if (d.phase === "impact") {
          reply = `${def.name}正在发威。先保证自己站在安全处，等它退去再出去帮忙。`;
        } else {
          reply = `${sname}正在恢复。清淤、修桥、补种，去搭把手，比任何祈祷都管用。`;
        }
      } else {
        reply = `眼下四野平静。三国之中，${st.factions[dom.top.id].name}稍占上风（约 ${(dom.topRatio * 100).toFixed(0)}%），${st.factions[dom.bottom.id].name}垫底（约 ${(dom.bottomRatio * 100).toFixed(0)}%）。吾会留意不让任何一方压倒另外两方；若你看见哪国势弱，也可以让吾递一条恰逢其时的商讯，但要付出权柄，而且不能太频繁。`;
      }
      this.recordGodIntervention("none", "神明给出了建议，没有直接出手。", 0);
      return { reply, action: { type: "none" }, actionApplied: false, actionSummary: "只回话，不干预", source: "offline" };
    }

    // 制衡/扶助势力
    if (/(平衡|制衡|弱小|落后|扶|机会|商路|商会|守望|联盟|哪个国家|局势|三国)/.test(text)) {
      const named = mentionFaction();
      const dom = computeDominance(st);
      const target = named ?? dom.bottom.id;
      const action: ProvidenceAction = { type: "coincidence_message", targetFactionId: target, rationale: `玩家希望扶助相对弱势的${st.factions[target].name}，用商路巧讯创造机会而非直接赐予资源` };
      const res = this.applyProvidence(action);
      if (res.ok) {
        return {
          reply: `吾已让一条恰逢其时的商讯顺着风，落到${st.factions[target].name}的商队耳朵里。它不会让谁一夜暴富，只会让最吃紧的地方缓一口气——剩下的还要看他们自己怎么经营。`,
          action,
          actionApplied: true,
          actionSummary: describeAction(action),
          source: "offline",
        };
      }
      return {
        reply: `吾本想给${st.factions[target].name}递一条巧讯，但如今时机不合：${res.reason ?? "权柄或冷却未到"}。天意太密，人就会察觉。`,
        action: { type: "none" },
        actionApplied: false,
        actionSummary: "时机不合，未干预",
        source: "offline",
      };
    }

    // 征兆 / 托梦 / 提醒
    if (/(征兆|预兆|提醒|预示|托梦|报梦|梦|征兆|暗示|兆头)/.test(text)) {
      const npc = mentionNpc();
      const sid = mentionSettlement() ?? (npc ? npc.settlementId : undefined);
      const hour = this.hour;
      if (npc && /(托梦|梦|报梦)/.test(text) && this.state.buildings[npc.homeBuildingId]) {
        const action: ProvidenceAction = { type: "dream", targetNpcId: npc.id, rationale: `玩家想托梦给${npc.name}，用模糊象征让他自己领会` };
        const res = this.applyProvidence(action);
        if (res.ok) {
          return {
            reply: `夜色垂下时，吾给${npc.name}递去一个模模糊糊的梦。梦里只有水声、风声或一片摇晃的影子，没有一句话。醒来后，他会怎么理解，全看他自己的经历与胆量。`,
            action,
            actionApplied: true,
            actionSummary: describeAction(action),
            source: "offline",
          };
        }
        return {
          reply: `托梦不是随时都行的：${res.reason ?? "时机未到"}。若他醒着，可以先换作显眼旧物或群鸟走兽的征兆。`,
          action: { type: "none" },
          actionApplied: false,
          actionSummary: "未干预",
          source: "offline",
        };
      }
      const targetSid = sid ?? this.nearestSettlementToPlayer();
      const chooseType: ProvidenceAction["type"] = /(鸟|兽|鱼|虫子|蛙|群鸟)/.test(text)
        ? "fauna_omen"
        : /(旧物|桥板|水尺|旧物|物件|石头|门板)/.test(text)
          ? "old_object"
          : /(风|雨|云|天气)/.test(text)
            ? "weather_nudge"
            : /(露|土|田|庄稼)/.test(text)
              ? "dew_soil"
              : "fauna_omen";
      const action: ProvidenceAction = { type: chooseType, targetSettlementId: targetSid, rationale: "用自然界的细微异象提醒聚落，让人自己观察和判断" };
      const res = this.applyProvidence(action);
      if (res.ok) {
        return {
          reply: `吾没有开口对任何人说话。${res.text ?? ""}——若有人足够细心，会从中读出些什么。`,
          action,
          actionApplied: true,
          actionSummary: describeAction(action),
          source: "offline",
        };
      }
      return {
        reply: `吾试了试，此刻却拨不动那一缕风：${res.reason ?? "时机未到"}。`,
        action: { type: "none" },
        actionApplied: false,
        actionSummary: "未干预",
        source: "offline",
      };
    }

    // 灵感 / 工匠 / 工程
    if (/(灵感|工匠|木匠|铁匠|盖房|建造|工程|作坊|干活)/.test(text)) {
      const npc = mentionNpc() ?? Object.values(st.npcs).find((n) => n.role === "builder" && n.settlementId === (mentionSettlement() ?? "hebancun"));
      if (npc) {
        const action: ProvidenceAction = { type: "inspiration", targetNpcId: npc.id, rationale: `让${npc.name}干活时自己灵光一闪，小幅提高效率而不是替他把活干完` };
        const res = this.applyProvidence(action);
        if (res.ok) {
          return {
            reply: `吾只是让${npc.name}在低头忙活时，心里忽然亮堂了一下。活还得他自己一锤一钉地干，不过会顺手许多。`,
            action,
            actionApplied: true,
            actionSummary: describeAction(action),
            source: "offline",
          };
        }
        return { reply: `此刻给不了他灵感：${res.reason ?? "时机未到"}。`, action: { type: "none" }, actionApplied: false, actionSummary: "未干预", source: "offline" };
      }
    }

    // 默认：解释规则并回应
    const reply =
      "吾听见了。吾不会替你走这段路，也不能让雨停、让粮熟或让谁听命——那会把这片世界变成一场提线戏。若你想借一点力，可以请吾降下不点名的征兆、给某个工匠一点灵感、或让商路上多一条巧讯；权柄每日恢复，天机显露太过就要歇一歇。";
    this.recordGodIntervention("none", "神明回应了玩家，没有改变世界。", 0);
    return { reply, action: { type: "none" }, actionApplied: false, actionSummary: "只回话，不干预", source: "offline" };
  }

  private recordGodIntervention(actionType: string, note: string, trace: number): void {
    const ops = this.state.god.interventions;
    ops.push({
      id: this.newId("omen"),
      day: this.day,
      minute: this.minuteOfDay,
      action: actionType,
      target: "player",
      text: note,
      effect: note,
      trace,
    });
    if (ops.length > 40) ops.splice(0, ops.length - 40);
  }

  // ───────────────────────── 存档导出与工具 ─────────────────────────

  exportState(): GameState {
    return JSON.parse(JSON.stringify(this.state)) as GameState;
  }

  /** 读入存档状态（用于导入、自动存档恢复）。 */
  loadState(state: GameState): void {
    this.state = state;
    this.adoptLoadedState(state);
    this.events = [];
    this.initRuntime();
    this.emit({ type: "worldChanged" });
  }

  /** 生成一份新游戏状态（重置时使用）。 */
  resetNewGame(): void {
    const s = createInitialState(this.world);
    if (this.state.projects.length > 0) {
      // 重置静态世界：把工程建筑碰撞清掉
      for (const b of this.world.buildings) {
        if (b.isProject) applyBuildingCollision(this.world, b, false);
      }
    }
    this.state = s;
    this.adoptLoadedState(s);
    this.events = [];
    this.initRuntime();
    this.emit({ type: "worldChanged" });
  }

  /** 直接拨动时钟到指定绝对分钟（调试/测试用，不逐 tick 模拟中间过程）。 */
  debugSetAbs(abs: number): void {
    this.state.totalMinutes = abs;
    this.lastMinuteProcessed = Math.floor(abs);
    this.lastDayProcessed = Math.floor(abs / MINUTES_PER_DAY) + 1;
    this.accumulator = 0;
    this.computeWeather();
    this.ensureAllTasks();
    this.resetNpcThinking();
  }

  /** 调试：跳转到某天某时。 */
  debugJumpToDay(day: number, hour = 7): void {
    const target = (day - 1) * 1440 + hour * 60;
    if (target <= this.state.totalMinutes) {
      this.state.totalMinutes = target;
      this.lastMinuteProcessed = Math.floor(target);
      this.lastDayProcessed = Math.floor(target / 1440) + 1;
    } else {
      this.advanceToAbs(target);
    }
    this.computeWeather();
    this.ensureAllTasks();
    this.resetNpcThinking();
  }

  /** 调试：把当前灾害直接推进到指定阶段（precursor/warning/impact/recede/recovery）。 */
  debugSkipDisasterPhase(target: "warning" | "impact" | "recede" | "recovery"): void {
    const d = this.state.disaster;
    if (!d) return;
    const def = DISASTER_DEFS[d.type];
    const warnStart = d.startAbs;
    const impactStart = warnStart + def.durations.warning;
    const recedeStart = impactStart + def.durations.impact;
    const recoveryStart = recedeStart + def.durations.recede;
    let targetAbs = warnStart;
    if (target === "warning") targetAbs = warnStart;
    else if (target === "impact") targetAbs = impactStart;
    else if (target === "recede") targetAbs = recoveryStart ? recedeStart : recedeStart;
    else if (target === "recovery") targetAbs = recoveryStart;
    targetAbs += 1;
    if (targetAbs <= this.state.totalMinutes) {
      // 已经过了目标点，直接把阶段切过去
      this.transitionDisasterPhase(d, target, this.state.totalMinutes + 1);
      this.lastMinuteProcessed = Math.floor(this.state.totalMinutes);
    } else {
      this.advanceToAbs(targetAbs);
    }
  }

  debugForceDayForDisaster(): void {
    this.debugJumpToDay(FIRST_DISASTER_DAY, 7);
  }

  /** 调试：完成当前所有建造阶段。 */
  debugCompleteProjects(): void {
    for (const p of this.state.projects) {
      if (!p.active) continue;
      const b = this.world.buildingById[p.buildingId];
      for (const t of this.state.tasks) {
        if (t.projectId === p.id && t.status !== "done") {
          if (t.claimedBy) this.releaseNpcFromTask(t.claimedBy, t.id);
          t.status = "done";
          t.doneDay = this.day;
        }
      }
      p.stage = p.totalStages;
      this.completeProject(p);
      void b;
    }
  }

  /** 调试：给玩家一些食材，方便验收做汤。 */
  debugGiveFood(): void {
    this.state.player.inventory.carrot += 4;
    this.state.player.inventory.bread += 1;
  }

  /** 返回当前所有聚落任务统计（供 UI 手记/告示牌）。 */
  settlementTasks(settlementId: SettlementId): Task[] {
    return this.state.tasks.filter((t) => t.settlementId === settlementId && t.status !== "done");
  }

  /** 当前玩家所在（或最近）聚落 id。 */
  currentSettlementForUi(): SettlementId {
    return this.nearestSettlementWithin(34) ?? this.nearestSettlementToPlayer();
  }

  /** 当前灾害的紧迫度（给 UI 判断是否展示预警横幅）。 */
  activeDisasterForUi(): { plan: DisasterPlan; precursorActive: boolean; phaseEndLabel: string; prepDone: number; prepTotal: number } | null {
    const d = this.state.disaster;
    if (!d || d.phase === "done") return null;
    const def = DISASTER_DEFS[d.type];
    const total = d.prepTarget || def.prepTasks.reduce((a, b) => a + b.count, 0);
    return {
      plan: d,
      precursorActive: this.isPrecursorActive(),
      phaseEndLabel: this.timeUntilPhaseEndLabel(),
      prepDone: this.state.tasks.filter((t) => t.disasterId === d.id && t.isPrep && t.status === "done").length,
      prepTotal: total,
    };
  }
}

function factionOfSettlementLocal(sid: SettlementId): FactionId {
  return SETTLEMENT_MAP[sid].factionId;
}

function worldBuildingsSafe(world: StaticWorld, sid: SettlementId): BuildingDef[] {
  return world.buildings.filter((b) => b.settlementId === sid);
}

const STATE_TICK_SECONDS = TICK_SECONDS;