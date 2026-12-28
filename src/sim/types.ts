/**
 * 模拟层共享类型。
 * 约定：这里定义的类型尽量保持纯 JSON 可序列化（除显式标注 runtime 的字段），
 * 这样存档、测试快照和无头模拟可以直接复用同一套状态。
 */

export const TILE = 32;
export const MAP_W = 320;
export const MAP_H = 208;
export const TICK_SECONDS = 0.1;
export const MINUTES_PER_REAL_SECOND = 2; // 1x：12 分钟现实时间 = 1 游戏日
export const MINUTES_PER_DAY = 1440;
export const STATE_VERSION = 2;

export type FactionId = "league" | "guild" | "watch";
export type SettlementId = "hebancun" | "suiqiao" | "shuangshi" | "tiezhen" | "wanglin" | "luming";
export type SeasonId = "spring" | "summer" | "autumn" | "winter";
export type Direction = "up" | "down" | "left" | "right";
export type WeatherKind = "clear" | "cloudy" | "rain" | "storm" | "fog" | "drought" | "beasts";

export type Role =
  | "farmer"
  | "builder"
  | "baker"
  | "innkeeper"
  | "herbalist"
  | "elder"
  | "fisherman"
  | "guard"
  | "child"
  | "merchant"
  | "villager";

export type NpcSprite =
  | "hero"
  | "farmer"
  | "blacksmith"
  | "innkeeper"
  | "priestess"
  | "elder"
  | "fisherman"
  | "guard"
  | "child"
  | "merchant"
  | "villager";

export type DisasterType = "flood" | "storm" | "fire" | "drought" | "beasts";
export type DisasterPhase = "precursor" | "warning" | "impact" | "recede" | "recovery" | "done";

export type TaskType =
  | "farm_plant"
  | "farm_water"
  | "farm_harvest"
  | "cook"
  | "gather_herbs"
  | "fish"
  | "patrol"
  | "investigate"
  | "build_stage"
  | "repair_building"
  | "prep_sandbag"
  | "prep_ditch"
  | "prep_supplies"
  | "prep_harvest"
  | "prep_roof"
  | "prep_firebreak"
  | "prep_move_herbs"
  | "prep_watch"
  | "prep_irrigation"
  | "prep_ration"
  | "prep_grain_deal"
  | "prep_fence"
  | "prep_patrol"
  | "recover_silt"
  | "recover_bridge"
  | "recover_replant"
  | "help_repair"
  | "help_harvest"
  | "help_patrol"
  | "help_build";

export interface Vec2 {
  x: number;
  y: number;
}

export interface RectDef {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Inventory {
  carrot: number;
  bread: number;
  soup: number;
  herb: number;
  fish: number;
  wood: number;
  stone: number;
  iron: number;
  medicine: number;
}

export interface PlayerState {
  x: number;
  y: number;
  dir: Direction;
  stamina: number;
  maxStamina: number;
  inventory: Inventory;
  restedDay: number;
  drivenWildlife: { id: string; day: number }[];
}

export interface Memory {
  id: string;
  day: number;
  minute: number;
  source: "player" | "event" | "npc" | "omen";
  kind: "warning" | "request" | "gift" | "social" | "insult" | "observation" | "disaster";
  summary: string;
  salience: number; // 1..10
  confidence: number; // 0..1
  verified?: boolean;
  expiresDay?: number;
}

export interface PendingWarning {
  id: string;
  threat: DisasterType;
  day: number;
  expiresDay: number;
  evidence: string[];
  source: "player" | "omen";
}

export interface NpcState {
  id: string;
  name: string;
  role: Role;
  sprite: NpcSprite;
  factionId: FactionId;
  settlementId: SettlementId;
  homeBuildingId: string;
  x: number;
  y: number;
  dir: Direction;
  activity: string;
  /** 对玩家的信任 0..100，影响言语是否被采信。 */
  trust: number;
  /** 各灾害信念 0..1。 */
  belief: Record<DisasterType, number>;
  hunger: number; // 0 饱 .. 100 饿
  energy: number; // 0 累 .. 100 精神
  social: number; // 0 孤独 .. 100 满足
  mood: number;
  memories: Memory[];
  pendingWarnings: PendingWarning[];
  warnCountsToday: Record<string, number>;
  socialGainDay: number;
  currentTaskId?: string;
  /** 是否在室内（用于渲染隐藏/显示与存档重算）。 */
  insideBuildingId?: string;
  /** 当前被玩家交谈而短暂停步（runtime 语义，但可安全存档）。 */
  talkingUntilMinute?: number;
  inspirationUntilMinute?: number;
  trait: "cautious" | "calm" | "kind" | "skeptical" | "diligent";
  bio: string;
}

export interface FurnitureDef {
  id: string;
  kind: string;
  lx: number; // 相对建筑左上角格坐标
  ly: number;
  w: number;
  h: number;
  collide: boolean;
  texture: string;
  anim?: string;
  interactive?: "stove" | "bed" | "chest";
}

export interface BuildingDef {
  id: string;
  name: string;
  kind: string;
  settlementId: SettlementId;
  factionId: FactionId;
  x: number;
  y: number;
  w: number;
  h: number;
  doorX: number; // 门的左格（局部 x），两个格宽
  residents: string[];
  floor: "wood" | "tile" | "stone" | "earth";
  furniture: FurnitureDef[];
  /** 建筑完成后可用的功能点（局部坐标，世界格）。 */
  stoveSpot?: Vec2;
  bedSpot?: Vec2;
  sleepSpot?: Vec2;
  indoorSpot: Vec2;
  roofPalette: { roof: string; roofDark: string; wall: string; wallDark: string; trim: string; accent: string };
  isProject?: boolean;
  factionStyle: FactionId;
}

export interface BuildingState {
  id: string;
  condition: number; // 0..100
  damaged: boolean;
  built: boolean; // 初始为 true；project 开始时 false
  constructionStage?: number; // 0..totalStages，仅 project
  constructionTotal?: number;
}

export interface FieldDef {
  id: string;
  settlementId: SettlementId;
  x: number;
  y: number;
  w: number;
  h: number;
  owner: "npc" | "player";
  crop: "carrot" | "wheat";
  name: string;
}

export interface FarmPlot {
  id: string;
  fieldId: string;
  settlementId: SettlementId;
  x: number;
  y: number;
  owner: "npc" | "player";
  crop: "carrot" | "wheat";
  planted: boolean;
  watered: boolean;
  growth: number; // 0..120
  damaged: boolean; // 灾损/荒废，需要补种
  boostUntilMinute?: number;
}

export type StockKey =
  | "grain"
  | "vegetables"
  | "bread"
  | "meals"
  | "fish"
  | "herbs"
  | "medicine"
  | "wood"
  | "stone"
  | "iron"
  | "tools"
  | "seeds";

export type SettlementStock = Record<StockKey, number>;

export interface SettlementState {
  id: SettlementId;
  stock: SettlementStock;
  prosperity: number;
  lastMacroDay: number;
  prepDone: number;
  prepTarget: number;
  cleanSiltLeft: number;
}

export interface Task {
  id: string;
  settlementId: SettlementId;
  type: TaskType;
  priority: number;
  title: string;
  status: "open" | "claimed" | "done";
  claimedBy?: string;
  createdDay: number;
  target: Vec2; // 世界像素
  targetTile: Vec2;
  requiredRole?: Role;
  duration: number; // 模拟秒（现实秒，1x）
  progress: number;
  plotId?: string;
  buildingId?: string;
  projectId?: string;
  disasterId?: string;
  isPrep?: boolean;
  isRecovery?: boolean;
  doneDay?: number;
  meta?: Record<string, string | number | boolean>;
}

export interface BuildProject {
  id: string;
  settlementId: SettlementId;
  buildingId: string;
  name: string;
  type: "new" | "repair";
  stage: number;
  totalStages: number;
  materials: Partial<SettlementStock>;
  materialsPaid: boolean;
  active: boolean;
}

export interface BridgeState {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  damaged: boolean;
  repaired: boolean;
}

export interface DisasterSignal {
  id: string;
  text: string;
  roles: Role[];
  strength: number; // 该信号对信念的贡献上限
  kind: "water" | "sky" | "plant" | "beast" | "fire" | "earth";
}

export interface Aftermath {
  lostPlotIds: string[];
  damagedBuildingIds: string[];
  damagedBridgeIds: string[];
  scorchCells: Vec2[];
  silt: boolean;
  notes: string[];
}

export type DisasterPlan = {
  id: string;
  type: DisasterType;
  targetSettlementId: SettlementId;
  targetFactionId: FactionId;
  severity: 1 | 2 | 3;
  phase: DisasterPhase;
  /** 计划中的主日 08:00（预警阶段开始）的绝对分钟数。 */
  startAbs: number;
  /** 前兆从这一分钟开始显现（startAbs - 前兆提前量）；此前计划已排好但无人能察觉。 */
  precursorFromAbs: number;
  phaseChangedAbs: number;
  phaseEndAbs: number;
  peakApplied: boolean;
  prepTarget: number;
  prepScore: number;
  lossFraction: number;
  report: string;
  aftermath: Aftermath;
  /** 玩家或 NPC 是否提前拉响警报。 */
  warned: boolean;
  createdAtAbs: number;
  doneAtAbs?: number;
};

export interface DisasterHistoryEntry {
  id: string;
  type: DisasterType;
  settlementId: SettlementId;
  day: number;
  severity: number;
  lossFraction: number;
  prepScore: number;
  report: string;
}

export interface DisasterSchedule {
  nextDay: number;
  nextType?: DisasterType;
  nextSettlementId?: SettlementId;
  graceUntilDay: number;
  lastDisasterDay: number;
  history: DisasterHistoryEntry[];
}

export interface FactionMetrics {
  food: number;
  treasury: number;
  materials: number;
  infrastructure: number;
  morale: number;
  military: number;
  diplomacy: number;
}

export interface FactionState {
  id: FactionId;
  name: string;
  shortName: string;
  color: string;
  seat: SettlementId;
  role: string;
  blurb: string;
  metrics: FactionMetrics;
  opportunities: number;
  dominanceStreak: number;
  lastOpportunityDay: number;
}

export interface RelationState {
  trust: number; // 0..100
  trade: number; // 0..100
  tension: number; // 0..100
}

export interface Treaty {
  id: string;
  pair: string; // "guild|league"
  type: "trade" | "coalition" | "mediation";
  sinceDay: number;
  untilDay?: number;
  note: string;
}

export interface CaravanState {
  id: string;
  routeId: string;
  from: SettlementId;
  to: SettlementId;
  factionId: FactionId;
  goods: Partial<Record<StockKey, number>>;
  progress: number; // 0..1
  direction: 1 | -1;
  note: string;
}

export interface WildlifeState {
  id: string;
  kind: "deer" | "rabbit" | "boar" | "wolf" | "magic_rabbit" | "stonehorn" | "linxiao";
  name: string;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  radius: number;
  dir: Direction;
  mode: "wander" | "flee" | "stalk" | "migrate";
  targetX: number;
  targetY: number;
  threat: number; // 0 温和 .. 3 危险
  cooldownUntilMinute?: number;
}

export interface OmenEntry {
  id: string;
  day: number;
  minute: number;
  action: string;
  target: string;
  text: string;
  effect: string;
  trace: number;
}

export interface GodState {
  authority: number;
  maxAuthority: number;
  favor: number;
  alertness: number; // 0..100 全局天机显露风险
  factionAlertness: Record<FactionId, number>;
  lastRegenDay: number;
  lastAutoDay: number;
  actionCooldowns: Record<string, number>; // key -> 可再次使用的绝对分钟
  targetCooldowns: Record<string, number>;
  interventions: OmenEntry[];
  todayInterventions: { day: number; count: number; targetFactionIds: FactionId[] };
  totalInterventions: number;
}

export interface ChronicleEntry {
  id: string;
  absMinute: number;
  day: number;
  minute: number;
  kind: "disaster" | "faction" | "settlement" | "god" | "project" | "trade" | "general";
  text: string;
}

export interface GameState {
  version: number;
  seed: number;
  totalMinutes: number;
  tickCount: number;
  rngCounters: Record<string, number>;
  weather: { kind: WeatherKind; intensity: number; untilAbs: number };
  player: PlayerState;
  npcs: Record<string, NpcState>;
  buildings: Record<string, BuildingState>;
  plots: FarmPlot[];
  settlements: Record<SettlementId, SettlementState>;
  tasks: Task[];
  projects: BuildProject[];
  bridges: BridgeState[];
  disaster: DisasterPlan | null;
  disasterSchedule: DisasterSchedule;
  factions: Record<FactionId, FactionState>;
  relations: Record<string, RelationState>;
  treaties: Treaty[];
  caravans: CaravanState[];
  wildlife: WildlifeState[];
  god: GodState;
  chronicle: ChronicleEntry[];
  discoveredPois: string[];
  flags: Record<string, boolean | number | string>;
  nextId: number;
}

/** 静态世界里的辅助点，供 NPC 日常与交互查询。 */
export interface NpcSpots {
  homeDoor: Vec2;
  homeInside: Vec2;
  workSpot: Vec2;
  socialSpot: Vec2;
  evacSpot: Vec2;
  fishSpot?: Vec2;
  patrol: Vec2[];
}

export interface PoiDef {
  id: string;
  name: string;
  x: number;
  y: number;
  desc: string;
  danger: string;
}

export interface DungeonWhisper {
  id: string;
  text: string;
}