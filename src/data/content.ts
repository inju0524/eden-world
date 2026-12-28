import type {
  BuildingDef,
  CaravanState,
  DisasterType,
  FactionId,
  Inventory,
  NpcSprite,
  PoiDef,
  Role,
  SettlementId,
  StockKey,
  Vec2,
  WildlifeState,
} from "../sim/types";
import type { DisasterPhase } from "../sim/types";

export const FACTION_ORDER: FactionId[] = ["league", "guild", "watch"];

export interface FactionBase {
  id: FactionId;
  name: string;
  shortName: string;
  color: string;
  light: string;
  seat: SettlementId;
  role: string;
  blurb: string;
  metrics: Record<string, number>;
}

export const FACTIONS: Record<FactionId, FactionBase> = {
  league: {
    id: "league",
    name: "河畔联盟",
    shortName: "联盟",
    color: "#6fa26a",
    light: "#b5d39c",
    seat: "suiqiao",
    role: "粮与桥",
    blurb: "守着银脉河与中央平原的村镇联盟。粮仓充盈、人手众多，但低地怕洪水，铁器与木材要靠贸易。",
    metrics: { food: 78, treasury: 50, materials: 42, infrastructure: 62, morale: 66, military: 46, diplomacy: 54 },
  },
  guild: {
    id: "guild",
    name: "北境商会",
    shortName: "商会",
    color: "#c7a15c",
    light: "#ead3a1",
    seat: "shuangshi",
    role: "铁与路",
    blurb: "盘踞灰脊北麓的商埠与矿哨。铁器、工具、仓储和商队都握在商会手里，但耕地稀少，粮食仰仗进口。",
    metrics: { food: 42, treasury: 78, materials: 72, infrastructure: 58, morale: 55, military: 52, diplomacy: 60 },
  },
  watch: {
    id: "watch",
    name: "山林守望",
    shortName: "守望",
    color: "#5e9c98",
    light: "#a9d6cf",
    seat: "wanglin",
    role: "林与口",
    blurb: "雾杉林与灰脊东麓的守望者。木材、草药、猎手与山口都在他们手中，人少地薄，需要粮食和铁器。",
    metrics: { food: 40, treasury: 44, materials: 78, infrastructure: 54, morale: 62, military: 64, diplomacy: 46 },
  },
};

export const POWER_WEIGHTS: Record<keyof FactionBase["metrics"], number> = {
  food: 0.2,
  treasury: 0.15,
  materials: 0.15,
  infrastructure: 0.15,
  morale: 0.15,
  military: 0.1,
  diplomacy: 0.1,
};

export interface SettlementBase {
  id: SettlementId;
  name: string;
  factionId: FactionId;
  cx: number;
  cy: number;
  regionName: string;
  blurb: string;
  accent: string;
}

export const SETTLEMENTS: SettlementBase[] = [
  {
    id: "hebancun",
    name: "河畔村",
    factionId: "league",
    cx: 82,
    cy: 144,
    regionName: "中央平原 · 银脉河西岸",
    blurb: "玩家的落脚点。菜地、池塘、面包房和议事屋围着晒得暖烘烘的小广场，木桥与水位变化是全村最挂心的事。",
    accent: "#9ec47d",
  },
  {
    id: "suiqiao",
    name: "穗桥镇",
    factionId: "league",
    cx: 54,
    cy: 100,
    regionName: "中央平原 · 河湾",
    blurb: "河畔联盟的首府，守着粮仓与三座渡桥的调度。桥头铁铺、渡口酒馆和议事厅从早忙到晚。",
    accent: "#d1b36c",
  },
  {
    id: "shuangshi",
    name: "霜市",
    factionId: "guild",
    cx: 222,
    cy: 34,
    regionName: "灰脊北麓 · 霜风口",
    blurb: "北境商会的商埠。石板路上满是车辙、仓栈与矿灯，粮价和铁价都写在这里的行情板上。",
    accent: "#d6ae63",
  },
  {
    id: "tiezhen",
    name: "铁砧哨",
    factionId: "guild",
    cx: 278,
    cy: 64,
    regionName: "灰脊北麓 · 矿哨",
    blurb: "嵌在山口旁的矿哨与铁坊，日夜有炉火。粮食和木炭都要靠霜市和望林寨运来。",
    accent: "#b78a55",
  },
  {
    id: "wanglin",
    name: "望林寨",
    factionId: "watch",
    cx: 226,
    cy: 158,
    regionName: "雾杉林 · 灰脊东麓",
    blurb: "山林守望的寨子。木屋、药圃、兽栏和长屋藏在雾杉林边，猎手与采药人比谁都先察觉林子的异动。",
    accent: "#7bb5a4",
  },
  {
    id: "luming",
    name: "鹿鸣驿",
    factionId: "watch",
    cx: 280,
    cy: 164,
    regionName: "雾杉林 · 东口驿道",
    blurb: "东岭隘口下的驿站，替守望传递兽情和商队消息，也是来往旅客歇脚的地方。",
    accent: "#84a6b5",
  },
];

export const SETTLEMENT_MAP: Record<SettlementId, SettlementBase> = Object.fromEntries(
  SETTLEMENTS.map((s) => [s.id, s]),
) as Record<SettlementId, SettlementBase>;

/** 建筑槽位 → 世界左上角坐标（不直接用于碰撞，worldgen 会统一校验）。 */
export function slotToXY(cx: number, cy: number, row: "N" | "S", col: "L0" | "L1" | "R0" | "R1", h: number): Vec2 {
  const x = col === "L0" ? cx - 30 : col === "L1" ? cx - 20 : col === "R0" ? cx + 2 : cx + 13;
  const y = row === "N" ? cy - 6 - h : cy + 8 - h;
  return { x, y };
}

export type PaletteKey = "league" | "guild" | "watch" | "player";

export const ROOF_PALETTES: Record<PaletteKey, BuildingDef["roofPalette"]> = {
  league: { roof: "#a95641", roofDark: "#773b32", wall: "#e3cfaa", wallDark: "#b79c76", trim: "#5b3b2c", accent: "#6e9c67" },
  guild: { roof: "#51657e", roofDark: "#37465c", wall: "#d8cbb6", wallDark: "#a69984", trim: "#3d3c43", accent: "#d2a652" },
  watch: { roof: "#3d7169", roofDark: "#2b4f4c", wall: "#d6c9a4", wallDark: "#a69672", trim: "#4b3a2c", accent: "#cf9a52" },
  player: { roof: "#8c6743", roofDark: "#62462f", wall: "#ead7b5", wallDark: "#bda27c", trim: "#50372a", accent: "#d7a35d" },
};

export interface BuildingSpec {
  id: string;
  name: string;
  kind: string;
  settlementId: SettlementId;
  factionId: FactionId;
  row: "N" | "S";
  col: "L0" | "L1" | "R0" | "R1";
  w: number;
  h: number;
  residents: string[];
  palette?: PaletteKey;
  floor?: BuildingDef["floor"];
  customX?: number;
  customY?: number;
  isProject?: boolean;
  totalStages?: number;
}

export const BUILDING_SPECS: BuildingSpec[] = [
  // 河畔村
  { id: "heban_player_home", name: "旅人的小屋", kind: "player_home", settlementId: "hebancun", factionId: "league", row: "N", col: "L0", w: 8, h: 6, residents: [], palette: "player", floor: "wood" },
  { id: "heban_ailin", name: "艾琳农舍", kind: "home", settlementId: "hebancun", factionId: "league", row: "N", col: "L1", w: 8, h: 6, residents: ["ailin"], palette: "league", floor: "wood" },
  { id: "heban_inn", name: "暖炉旅店", kind: "inn", settlementId: "hebancun", factionId: "league", row: "N", col: "R0", w: 10, h: 8, residents: ["nuola"], palette: "league", floor: "wood" },
  { id: "heban_bakery", name: "麦香面包房", kind: "bakery", settlementId: "hebancun", factionId: "league", row: "N", col: "R1", w: 8, h: 6, residents: ["magda"], palette: "league", floor: "tile" },
  { id: "heban_workshop", name: "托马斯木工坊", kind: "workshop", settlementId: "hebancun", factionId: "league", row: "S", col: "L0", w: 8, h: 6, residents: ["tuomasi"], palette: "league", floor: "wood" },
  { id: "heban_herb", name: "草药小屋", kind: "herb_hut", settlementId: "hebancun", factionId: "league", row: "S", col: "L1", w: 8, h: 6, residents: ["aoli"], palette: "league", floor: "earth" },
  { id: "heban_fisher", name: "阿岚渔家", kind: "home", settlementId: "hebancun", factionId: "league", row: "S", col: "R0", w: 8, h: 6, residents: ["alan"], palette: "league", floor: "wood" },
  { id: "heban_hall", name: "河畔议事屋", kind: "hall", settlementId: "hebancun", factionId: "league", row: "S", col: "R1", w: 8, h: 7, residents: ["cunzhang", "xiaoman", "shidun"], palette: "league", floor: "stone" },
  { id: "heban_new_home", name: "河畔新居", kind: "home", settlementId: "hebancun", factionId: "league", row: "S", col: "L0", w: 8, h: 6, residents: [], palette: "league", floor: "wood", customX: 53, customY: 154, isProject: true, totalStages: 4 },

  // 穗桥镇
  { id: "suiqiao_hall", name: "穗桥议事厅", kind: "hall", settlementId: "suiqiao", factionId: "league", row: "N", col: "L0", w: 9, h: 7, residents: ["cen_shouyi"], palette: "league", floor: "stone" },
  { id: "suiqiao_farm", name: "谷雨农仓", kind: "home", settlementId: "suiqiao", factionId: "league", row: "N", col: "L1", w: 8, h: 6, residents: ["guyu"], palette: "league", floor: "wood" },
  { id: "suiqiao_inn", name: "渡口酒馆", kind: "inn", settlementId: "suiqiao", factionId: "league", row: "N", col: "R0", w: 10, h: 8, residents: ["maiqiu"], palette: "league", floor: "wood" },
  { id: "suiqiao_smith", name: "桥头铁铺", kind: "workshop", settlementId: "suiqiao", factionId: "league", row: "N", col: "R1", w: 8, h: 6, residents: ["tiesheng"], palette: "league", floor: "wood" },
  { id: "suiqiao_herb", name: "白芨药庐", kind: "herb_hut", settlementId: "suiqiao", factionId: "league", row: "S", col: "L0", w: 8, h: 6, residents: ["baiji"], palette: "league", floor: "earth" },
  { id: "suiqiao_guard", name: "桥卫哨所", kind: "outpost", settlementId: "suiqiao", factionId: "league", row: "S", col: "L1", w: 8, h: 6, residents: ["yanqiao"], palette: "league", floor: "stone" },
  { id: "suiqiao_weaver", name: "阿禾工坊", kind: "workshop", settlementId: "suiqiao", factionId: "league", row: "S", col: "R0", w: 8, h: 6, residents: ["ahe"], palette: "league", floor: "wood" },
  { id: "suiqiao_fisher", name: "柳渡船屋", kind: "home", settlementId: "suiqiao", factionId: "league", row: "S", col: "R1", w: 8, h: 6, residents: ["liudu"], palette: "league", floor: "wood" },

  // 霜市
  { id: "shuang_store", name: "霜市仓栈", kind: "storehouse", settlementId: "shuangshi", factionId: "guild", row: "N", col: "L0", w: 9, h: 6, residents: [], palette: "guild", floor: "stone" },
  { id: "shuang_atu", name: "阿土小屋", kind: "home", settlementId: "shuangshi", factionId: "guild", row: "N", col: "L1", w: 8, h: 6, residents: ["a_tu", "xiao_bei"], palette: "guild", floor: "wood" },
  { id: "shuang_guild", name: "商会总会馆", kind: "guild_hall", settlementId: "shuangshi", factionId: "guild", row: "N", col: "R0", w: 10, h: 8, residents: ["pei_wanchuan"], palette: "guild", floor: "stone" },
  { id: "shuang_outpost", name: "铁鹰卫所", kind: "outpost", settlementId: "shuangshi", factionId: "guild", row: "N", col: "R1", w: 8, h: 6, residents: ["tie_ying"], palette: "guild", floor: "stone" },
  { id: "shuang_baitan", name: "白檀药铺", kind: "herb_hut", settlementId: "shuangshi", factionId: "guild", row: "S", col: "L0", w: 8, h: 6, residents: ["bai_tan"], palette: "guild", floor: "earth" },
  { id: "shuang_inn", name: "霜风客栈", kind: "inn", settlementId: "shuangshi", factionId: "guild", row: "S", col: "R0", w: 10, h: 8, residents: ["su_he"], palette: "guild", floor: "wood" },
  { id: "shuang_workshop", name: "霜市工坊", kind: "workshop", settlementId: "shuangshi", factionId: "guild", row: "S", col: "R1", w: 8, h: 6, residents: ["shi_gan"], palette: "guild", floor: "stone" },

  // 铁砧哨
  { id: "tiezhen_camp", name: "铁砧矿哨", kind: "outpost", settlementId: "tiezhen", factionId: "guild", row: "N", col: "L0", w: 8, h: 6, residents: ["tie_shan", "a_yan", "lao_ge"], palette: "guild", floor: "stone" },
  { id: "tiezhen_forge", name: "铁砧矿坊", kind: "workshop", settlementId: "tiezhen", factionId: "guild", row: "S", col: "L0", w: 8, h: 6, residents: [], palette: "guild", floor: "stone" },

  // 望林寨
  { id: "wanglin_hall", name: "守望长屋", kind: "hall", settlementId: "wanglin", factionId: "watch", row: "N", col: "L0", w: 8, h: 7, residents: ["qing_lan"], palette: "watch", floor: "wood" },
  { id: "wanglin_workshop", name: "林匠屋", kind: "workshop", settlementId: "wanglin", factionId: "watch", row: "N", col: "L1", w: 8, h: 6, residents: ["a_shan"], palette: "watch", floor: "wood" },
  { id: "wanglin_herb", name: "木槿药屋", kind: "herb_hut", settlementId: "wanglin", factionId: "watch", row: "N", col: "R0", w: 8, h: 6, residents: ["mu_jin"], palette: "watch", floor: "earth" },
  { id: "wanglin_farm", name: "苔生林农舍", kind: "home", settlementId: "wanglin", factionId: "watch", row: "S", col: "L0", w: 8, h: 6, residents: ["tai_sheng", "a_li"], palette: "watch", floor: "wood" },
  { id: "wanglin_outpost", name: "巡林哨屋", kind: "outpost", settlementId: "wanglin", factionId: "watch", row: "S", col: "L1", w: 8, h: 6, residents: ["feng_xi"], palette: "watch", floor: "wood" },
  { id: "wanglin_inn", name: "鹿衣酒屋", kind: "inn", settlementId: "wanglin", factionId: "watch", row: "S", col: "R0", w: 10, h: 8, residents: ["lu_yi"], palette: "watch", floor: "wood" },

  // 鹿鸣驿
  { id: "luming_station", name: "鹿鸣驿馆", kind: "outpost", settlementId: "luming", factionId: "watch", row: "N", col: "L0", w: 8, h: 6, residents: ["song_ke"], palette: "watch", floor: "wood" },
  { id: "luming_home", name: "驿卒小屋", kind: "home", settlementId: "luming", factionId: "watch", row: "N", col: "L1", w: 8, h: 6, residents: ["a_jue"], palette: "watch", floor: "wood" },
  { id: "luming_shed", name: "驿马棚", kind: "workshop", settlementId: "luming", factionId: "watch", row: "S", col: "L0", w: 8, h: 6, residents: ["lu_jiao"], palette: "watch", floor: "wood" },
];

export const ROLE_LABELS: Record<Role, string> = {
  farmer: "农夫",
  builder: "木匠/铁匠",
  baker: "面包师",
  innkeeper: "旅店掌柜",
  herbalist: "采药人/药师",
  elder: "长老/镇长",
  fisherman: "渔夫",
  guard: "守卫/猎手",
  child: "孩子",
  merchant: "商人",
  villager: "帮工",
};

export const ROLE_ACTIVITY: Record<Role, { work: string; social: string; home: string }> = {
  farmer: { work: "照看田地", social: "在广场和邻居闲聊", home: "在家整理农具" },
  builder: { work: "在作坊里敲敲打打", social: "在广场歇脚", home: "在家磨工具" },
  baker: { work: "守着炉子烤面包", social: "和邻里分享新出炉的点心", home: "在家收拾烤盘" },
  innkeeper: { work: "在柜台上张罗吃食", social: "听旅人讲路上的见闻", home: "在家清点存货" },
  herbalist: { work: "整理晒干的草药", social: "和邻居聊天气与草木", home: "在家翻晒药草" },
  elder: { work: "在议事屋处理村务", social: "在广场听大家说事", home: "在家歇息" },
  fisherman: { work: "在水边垂钓", social: "在广场歇脚", home: "在家补渔网" },
  guard: { work: "沿路巡逻", social: "在广场留意来往行人", home: "在家擦拭装备" },
  child: { work: "在广场附近玩耍", social: "听大人讲故事", home: "在家休息" },
  merchant: { work: "清点账目与货物", social: "在广场听行情", home: "在家算账" },
  villager: { work: "帮邻里搭把手", social: "在广场凑热闹", home: "在家歇息" },
};

export interface NpcProfile {
  id: string;
  name: string;
  role: Role;
  sprite: NpcSprite;
  factionId: FactionId;
  settlementId: SettlementId;
  homeBuildingId: string;
  trait: "cautious" | "calm" | "kind" | "skeptical" | "diligent";
  trust: number;
  bio: string;
}

export const NPC_PROFILES: NpcProfile[] = [
  { id: "ailin", name: "艾琳", role: "farmer", sprite: "farmer", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_ailin", trait: "diligent", trust: 58, bio: "手脚麻利的农夫，负责村西菜地，最信亲眼看见的迹象。" },
  { id: "tuomasi", name: "托马斯", role: "builder", sprite: "blacksmith", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_workshop", trait: "calm", trust: 52, bio: "木匠，修桥盖屋都找他。对水位、桥桩和木料最敏感。" },
  { id: "magda", name: "玛格达", role: "baker", sprite: "innkeeper", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_bakery", trait: "kind", trust: 60, bio: "面包师，天不亮就生炉子；镇上消息多半从她的柜台传开。" },
  { id: "aoli", name: "奥利", role: "herbalist", sprite: "priestess", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_herb", trait: "cautious", trust: 50, bio: "采药人，熟悉草木虫鸟，常把异常记在药簿边角。" },
  { id: "cunzhang", name: "老村长", role: "elder", sprite: "elder", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_hall", trait: "calm", trust: 55, bio: "河畔村的主心骨，记得每一次涨水，也习惯先问证据。" },
  { id: "alan", name: "阿岚", role: "fisherman", sprite: "fisherman", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_fisher", trait: "kind", trust: 54, bio: "在村东池塘打鱼，对水色和鱼群最熟悉。" },
  { id: "shidun", name: "石墩", role: "guard", sprite: "guard", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_hall", trait: "diligent", trust: 48, bio: "护桥的民兵，话不多，遇到警报最先上桥。" },
  { id: "nuola", name: "诺拉", role: "innkeeper", sprite: "merchant", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_inn", trait: "kind", trust: 62, bio: "暖炉旅店的老板娘，会存干粮、烧热汤，也爱听旅人讲故事。" },
  { id: "xiaoman", name: "小满", role: "child", sprite: "child", factionId: "league", settlementId: "hebancun", homeBuildingId: "heban_hall", trait: "kind", trust: 65, bio: "议事屋里的学徒，跑腿送信，眼睛尖，嘴也快。" },

  { id: "cen_shouyi", name: "岑守义", role: "elder", sprite: "elder", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_hall", trait: "calm", trust: 48, bio: "穗桥镇长，管着桥闸与粮仓，习惯从全局权衡。" },
  { id: "guyu", name: "谷雨", role: "farmer", sprite: "farmer", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_farm", trait: "diligent", trust: 50, bio: "农仓管事，熟悉每一块田的收成。" },
  { id: "maiqiu", name: "麦秋", role: "innkeeper", sprite: "innkeeper", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_inn", trait: "kind", trust: 55, bio: "渡口酒馆老板，商人、船夫和守卫都在这儿歇脚。" },
  { id: "tiesheng", name: "铁生", role: "builder", sprite: "blacksmith", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_smith", trait: "diligent", trust: 47, bio: "桥头铁匠，打铁也修桥；听见金属和木头的异响就会皱眉。" },
  { id: "baiji", name: "白芨", role: "herbalist", sprite: "priestess", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_herb", trait: "cautious", trust: 52, bio: "药庐主人，信脉象、水土与节气，不信空口白话。" },
  { id: "liudu", name: "柳渡", role: "fisherman", sprite: "fisherman", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_fisher", trait: "calm", trust: 50, bio: "渡口船夫，最清楚银脉河每天的水色。" },
  { id: "yanqiao", name: "严桥", role: "guard", sprite: "guard", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_guard", trait: "diligent", trust: 45, bio: "桥卫，守桥闸、查过往货车，按规矩办事。" },
  { id: "ahe", name: "阿禾", role: "villager", sprite: "villager", factionId: "league", settlementId: "suiqiao", homeBuildingId: "suiqiao_weaver", trait: "kind", trust: 58, bio: "织工兼集市摊主，和各村的人都能搭上话。" },

  { id: "pei_wanchuan", name: "裴万川", role: "merchant", sprite: "merchant", factionId: "guild", settlementId: "shuangshi", homeBuildingId: "shuang_guild", trait: "calm", trust: 40, bio: "商会会长，算盘打得比谁都快；相信利害，不相信巧合。" },
  { id: "su_he", name: "苏禾", role: "innkeeper", sprite: "innkeeper", factionId: "guild", settlementId: "shuangshi", homeBuildingId: "shuang_inn", trait: "kind", trust: 54, bio: "霜风客栈掌柜，也替商会记流水账。" },
  { id: "tie_ying", name: "铁鹰", role: "guard", sprite: "guard", factionId: "guild", settlementId: "shuangshi", homeBuildingId: "shuang_outpost", trait: "skeptical", trust: 38, bio: "商会护卫长，盯商路也盯陌生人。" },
  { id: "shi_gan", name: "石敢", role: "builder", sprite: "blacksmith", factionId: "guild", settlementId: "shuangshi", homeBuildingId: "shuang_workshop", trait: "diligent", trust: 46, bio: "铁匠兼镖师，手艺好，脾气直。" },
  { id: "bai_tan", name: "白檀", role: "herbalist", sprite: "priestess", factionId: "guild", settlementId: "shuangshi", homeBuildingId: "shuang_baitan", trait: "cautious", trust: 48, bio: "药商，走南闯北，能辨认各地草药与水土。" },
  { id: "a_tu", name: "阿土", role: "villager", sprite: "villager", factionId: "guild", settlementId: "shuangshi", homeBuildingId: "shuang_atu", trait: "kind", trust: 55, bio: "码头脚夫，谁家缺人手都愿意帮。" },
  { id: "xiao_bei", name: "小北", role: "child", sprite: "child", factionId: "guild", settlementId: "shuangshi", homeBuildingId: "shuang_atu", trait: "kind", trust: 62, bio: "探路的孩子，熟悉霜市每一条小巷。" },

  { id: "tie_shan", name: "铁山", role: "builder", sprite: "blacksmith", factionId: "guild", settlementId: "tiezhen", homeBuildingId: "tiezhen_camp", trait: "diligent", trust: 42, bio: "老矿长兼铁匠，一辈子和炉火、矿洞打交道。" },
  { id: "a_yan", name: "阿岩", role: "villager", sprite: "villager", factionId: "guild", settlementId: "tiezhen", homeBuildingId: "tiezhen_camp", trait: "calm", trust: 46, bio: "矿工，话少力气大。" },
  { id: "lao_ge", name: "老葛", role: "guard", sprite: "guard", factionId: "guild", settlementId: "tiezhen", homeBuildingId: "tiezhen_camp", trait: "cautious", trust: 40, bio: "守哨老兵，看重山口和兽迹。" },

  { id: "qing_lan", name: "青岚", role: "elder", sprite: "elder", factionId: "watch", settlementId: "wanglin", homeBuildingId: "wanglin_hall", trait: "calm", trust: 45, bio: "守望之长，管林场、山口与兽情，做事讲规矩。" },
  { id: "feng_xi", name: "风息", role: "guard", sprite: "guard", factionId: "watch", settlementId: "wanglin", homeBuildingId: "wanglin_outpost", trait: "diligent", trust: 44, bio: "巡林猎手，能从脚印和鸟叫里看出林子的动静。" },
  { id: "mu_jin", name: "木槿", role: "herbalist", sprite: "priestess", factionId: "watch", settlementId: "wanglin", homeBuildingId: "wanglin_herb", trait: "cautious", trust: 52, bio: "林中药师，熟悉雾杉林的草木与野兽。" },
  { id: "a_shan", name: "阿杉", role: "builder", sprite: "blacksmith", factionId: "watch", settlementId: "wanglin", homeBuildingId: "wanglin_workshop", trait: "calm", trust: 48, bio: "林匠，会盖木屋也会设兽栅。" },
  { id: "tai_sheng", name: "苔生", role: "farmer", sprite: "farmer", factionId: "watch", settlementId: "wanglin", homeBuildingId: "wanglin_farm", trait: "kind", trust: 55, bio: "林间农夫，在树影里种耐阴的作物。" },
  { id: "lu_yi", name: "鹿衣", role: "innkeeper", sprite: "innkeeper", factionId: "watch", settlementId: "wanglin", homeBuildingId: "wanglin_inn", trait: "kind", trust: 56, bio: "鹿衣酒屋的掌柜，常收留迷路的旅人和猎手。" },
  { id: "a_li", name: "阿栗", role: "child", sprite: "child", factionId: "watch", settlementId: "wanglin", homeBuildingId: "wanglin_farm", trait: "kind", trust: 64, bio: "喜欢跟着猎人认兽迹的小孩。" },

  { id: "song_ke", name: "松客", role: "merchant", sprite: "merchant", factionId: "watch", settlementId: "luming", homeBuildingId: "luming_station", trait: "calm", trust: 42, bio: "驿长，迎来送往，熟悉两条山口的通行情报。" },
  { id: "lu_jiao", name: "鹿角", role: "guard", sprite: "guard", factionId: "watch", settlementId: "luming", homeBuildingId: "luming_shed", trait: "skeptical", trust: 40, bio: "守驿卫士，对陌生面孔保持距离。" },
  { id: "a_jue", name: "阿蕨", role: "villager", sprite: "villager", factionId: "watch", settlementId: "luming", homeBuildingId: "luming_home", trait: "kind", trust: 50, bio: "驿卒，喂马、送信、跑腿样样都干。" },
];

export const NPC_MAP = Object.fromEntries(NPC_PROFILES.map((n) => [n.id, n]));

export const CROPS: Record<"carrot" | "wheat", { name: string; growMinutes: number; stages: number }> = {
  carrot: { name: "胡萝卜", growMinutes: 1800, stages: 4 },
  wheat: { name: "小麦", growMinutes: 2100, stages: 4 },
};

export const RECIPES: Record<string, { name: string; needs: Partial<Inventory>; gives: Partial<Inventory>; desc: string }> = {
  soup: {
    name: "蔬菜汤",
    needs: { carrot: 2 },
    gives: { soup: 1 },
    desc: "两根胡萝卜熬成一碗热汤，冷天和灾后都能暖身子。",
  },
};

export const POI_DEFS: PoiDef[] = [
  { id: "poi_watchtower", name: "废弃瞭望塔", x: 176, y: 150, desc: "塔身被藤蔓缠住，台阶上还能看到旧时守林人刻下的兽迹记号。", danger: "边境林海 · 低危险" },
  { id: "poi_ferry", name: "老渡口", x: 108, y: 178, desc: "白芦湿地边一座废弃渡口，木桩上留着历年水位的刻痕。", danger: "河滩湿地 · 中危险" },
  { id: "poi_stonecircle", name: "风蚀石阵", x: 180, y: 86, desc: "风把石柱吹出哨音，往来商旅常在这里歇脚，也有人说它能预示天气。", danger: "边地荒原 · 低危险" },
  { id: "poi_oldpost", name: "旧驿站", x: 258, y: 134, desc: "东岭山口下的残破驿站，门楣上还挂着褪色的守望旗。", danger: "灰脊山道 · 中危险" },
  { id: "poi_battlefield", name: "古战场", x: 196, y: 186, desc: "雾杉林深处的断矛与残甲早被青苔覆盖，林魈的足迹在石缝间出没。", danger: "古战场遗迹 · 高危险" },
];

export const ROAD_POLYLINES: Record<string, Vec2[]> = {
  road_heban_suiqiao: [
    { x: 80, y: 137 },
    { x: 80, y: 126 },
    { x: 72, y: 124 },
    { x: 52, y: 124 },
    { x: 52, y: 111 },
  ],
  road_suiqiao_shuang: [
    { x: 52, y: 93 },
    { x: 52, y: 84 },
    { x: 78, y: 78 },
    { x: 102, y: 72 },
    { x: 124, y: 64 },
    { x: 140, y: 54 },
    { x: 146, y: 46 },
    { x: 164, y: 46 },
    { x: 180, y: 42 },
    { x: 186, y: 36 },
    { x: 190, y: 32 },
    { x: 190, y: 29 },
    { x: 220, y: 29 },
  ],
  road_heban_wanglin: [
    { x: 80, y: 154 },
    { x: 80, y: 170 },
    { x: 110, y: 172 },
    { x: 150, y: 172 },
    { x: 170, y: 168 },
    { x: 182, y: 158 },
    { x: 194, y: 154 },
    { x: 196, y: 153 },
    { x: 224, y: 153 },
  ],
  road_suiqiao_wanglin: [
    { x: 76, y: 109 },
    { x: 96, y: 110 },
    { x: 120, y: 112 },
    { x: 144, y: 112 },
    { x: 174, y: 112 },
    { x: 190, y: 118 },
    { x: 202, y: 128 },
    { x: 214, y: 138 },
    { x: 224, y: 146 },
    { x: 224, y: 152 },
  ],
  road_shuang_wanglin: [
    { x: 220, y: 43 },
    { x: 220, y: 62 },
    { x: 224, y: 78 },
    { x: 230, y: 94 },
    { x: 230, y: 124 },
    { x: 230, y: 136 },
    { x: 224, y: 144 },
    { x: 224, y: 152 },
  ],
  road_shuang_tiezhen: [
    { x: 244, y: 29 },
    { x: 250, y: 34 },
    { x: 250, y: 42 },
    { x: 246, y: 50 },
    { x: 246, y: 59 },
    { x: 262, y: 59 },
    { x: 270, y: 59 },
    { x: 276, y: 60 },
  ],
  road_tiezhen_luming: [
    { x: 276, y: 73 },
    { x: 276, y: 88 },
    { x: 282, y: 98 },
    { x: 282, y: 126 },
    { x: 282, y: 140 },
    { x: 282, y: 148 },
    { x: 278, y: 157 },
    { x: 278, y: 160 },
  ],
  road_wanglin_luming: [
    { x: 248, y: 167 },
    { x: 250, y: 163 },
    { x: 250, y: 159 },
    { x: 270, y: 159 },
    { x: 278, y: 160 },
  ],
};

export interface BridgeSpec {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const BRIDGE_SPECS: BridgeSpec[] = [
  { id: "bridge_north", name: "北渡木桥", x: 143, y: 45, w: 13, h: 3 },
  { id: "bridge_mid", name: "中渡木桥", x: 157, y: 111, w: 13, h: 3 },
  { id: "bridge_south", name: "南渡木桥", x: 124, y: 171, w: 13, h: 3 },
];

export interface FieldSpec {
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

export const FIELD_SPECS: FieldSpec[] = [
  { id: "field_heban_npc", settlementId: "hebancun", x: 62, y: 156, w: 6, h: 3, owner: "npc", crop: "carrot", name: "村西菜地" },
  { id: "field_heban_player", settlementId: "hebancun", x: 86, y: 155, w: 4, h: 2, owner: "player", crop: "carrot", name: "旅人的小田" },
  { id: "field_suiqiao_npc", settlementId: "suiqiao", x: 26, y: 114, w: 6, h: 3, owner: "npc", crop: "wheat", name: "穗桥麦田" },
  { id: "field_shuang_npc", settlementId: "shuangshi", x: 194, y: 48, w: 4, h: 2, owner: "npc", crop: "wheat", name: "霜市梯田" },
  { id: "field_tiezhen_npc", settlementId: "tiezhen", x: 252, y: 78, w: 3, h: 2, owner: "npc", crop: "carrot", name: "矿哨菜圃" },
  { id: "field_wanglin_npc", settlementId: "wanglin", x: 198, y: 174, w: 4, h: 2, owner: "npc", crop: "carrot", name: "林间药圃" },
];

export interface RouteDef {
  id: string;
  from: SettlementId;
  to: SettlementId;
  factionId: FactionId;
  roadIds: string[];
  forwardGoods: Partial<Record<StockKey, number>>;
  backGoods: Partial<Record<StockKey, number>>;
  note: string;
}

export const ROUTE_DEFS: RouteDef[] = [
  {
    id: "r_heban_suiqiao",
    from: "hebancun",
    to: "suiqiao",
    factionId: "league",
    roadIds: ["road_heban_suiqiao"],
    forwardGoods: { vegetables: 5 },
    backGoods: { grain: 6, tools: 1 },
    note: "村集与穗桥粮仓之间的短途粮车",
  },
  {
    id: "r_suiqiao_shuang",
    from: "suiqiao",
    to: "shuangshi",
    factionId: "guild",
    roadIds: ["road_suiqiao_shuang"],
    forwardGoods: { grain: 9, vegetables: 5 },
    backGoods: { iron: 4, tools: 3, stone: 3 },
    note: "越过北渡木桥的粮铁商队",
  },
  {
    id: "r_suiqiao_wanglin",
    from: "suiqiao",
    to: "wanglin",
    factionId: "league",
    roadIds: ["road_suiqiao_wanglin"],
    forwardGoods: { grain: 8, seeds: 2 },
    backGoods: { wood: 6, herbs: 4 },
    note: "经中渡木桥进入雾杉林的粮木车队",
  },
  {
    id: "r_shuang_wanglin",
    from: "shuangshi",
    to: "wanglin",
    factionId: "guild",
    roadIds: ["road_shuang_wanglin"],
    forwardGoods: { iron: 4, tools: 3 },
    backGoods: { wood: 5, herbs: 4 },
    note: "翻越灰脊西口的铁木商队",
  },
  {
    id: "r_shuang_tiezhen",
    from: "shuangshi",
    to: "tiezhen",
    factionId: "guild",
    roadIds: ["road_shuang_tiezhen"],
    forwardGoods: { grain: 5, meals: 3 },
    backGoods: { iron: 4, stone: 3 },
    note: "给矿哨送粮的商队",
  },
  {
    id: "r_wanglin_luming",
    from: "wanglin",
    to: "luming",
    factionId: "watch",
    roadIds: ["road_wanglin_luming"],
    forwardGoods: { meals: 4, vegetables: 3 },
    backGoods: { herbs: 3, wood: 3 },
    note: "望林寨与鹿鸣驿之间的驿路",
  },
  {
    id: "r_tiezhen_luming",
    from: "tiezhen",
    to: "luming",
    factionId: "watch",
    roadIds: ["road_tiezhen_luming"],
    forwardGoods: { iron: 3 },
    backGoods: { meals: 4, herbs: 3 },
    note: "翻越灰脊东口的驿路",
  },
];

export interface WildlifeSpawn {
  kind: WildlifeState["kind"];
  name: string;
  zone: string;
  x: number;
  y: number;
  radius: number;
  count: number;
  threat: number;
}

export const WILDLIFE_SPAWNS: WildlifeSpawn[] = [
  { kind: "deer", name: "鹿", zone: "中央草场", x: 36, y: 72, radius: 9, count: 3, threat: 0 },
  { kind: "deer", name: "鹿", zone: "北岸林缘", x: 112, y: 126, radius: 8, count: 2, threat: 0 },
  { kind: "rabbit", name: "野兔", zone: "边境林海", x: 124, y: 152, radius: 8, count: 3, threat: 0 },
  { kind: "rabbit", name: "野兔", zone: "雾杉林缘", x: 262, y: 144, radius: 7, count: 2, threat: 0 },
  { kind: "boar", name: "野猪", zone: "边境林海", x: 152, y: 184, radius: 8, count: 2, threat: 1 },
  { kind: "boar", name: "野猪", zone: "灰脊山道", x: 252, y: 138, radius: 6, count: 2, threat: 1 },
  { kind: "wolf", name: "狼", zone: "边境林海", x: 174, y: 184, radius: 8, count: 2, threat: 2 },
  { kind: "wolf", name: "狼", zone: "雾杉林深处", x: 268, y: 186, radius: 8, count: 2, threat: 2 },
  { kind: "magic_rabbit", name: "魔兔", zone: "雾杉林", x: 214, y: 190, radius: 7, count: 2, threat: 1 },
  { kind: "stonehorn", name: "石角兽", zone: "灰脊山道", x: 266, y: 118, radius: 6, count: 2, threat: 2 },
  { kind: "linxiao", name: "林魈", zone: "古战场遗迹", x: 198, y: 188, radius: 7, count: 2, threat: 3 },
];

export type ProvidenceType =
  | "weather_nudge"
  | "fauna_omen"
  | "dream"
  | "old_object"
  | "inspiration"
  | "coincidence_message"
  | "dew_soil"
  | "none";

export interface ProvidenceDef {
  type: ProvidenceType;
  name: string;
  cost: number;
  cooldownDays: number;
  targetType: "settlement" | "npc" | "faction" | "none";
  trace: number;
  desc: string;
  notDoes: string;
}

export const PROVIDENCE_DEFS: Record<ProvidenceType, ProvidenceDef> = {
  weather_nudge: {
    type: "weather_nudge",
    name: "风候微调",
    cost: 16,
    cooldownDays: 2,
    targetType: "settlement",
    trace: 0.05,
    desc: "让小范围云气与风向提前或推迟一点，幅度受自然区间限制。",
    notDoes: "不能立刻制造或消除灾难，也不能凭空降雨救旱。",
  },
  fauna_omen: {
    type: "fauna_omen",
    name: "群鸟走兽",
    cost: 10,
    cooldownDays: 1,
    targetType: "settlement",
    trace: 0.1,
    desc: "惊起水鸟、让鱼跃出水面或使鹿群改道，成为懂行者能读到的前兆。",
    notDoes: "不能让野兽听命攻击某国，也不能直接驱散灾难。",
  },
  dream: {
    type: "dream",
    name: "托梦",
    cost: 12,
    cooldownDays: 2,
    targetType: "npc",
    trace: 0.08,
    desc: "给熟睡者一个模糊的象征梦，由本人按自己的经验理解。",
    notDoes: "不能下达命令、灌输完整计划，也不能暴露来源。",
  },
  old_object: {
    type: "old_object",
    name: "显眼旧物",
    cost: 8,
    cooldownDays: 1,
    targetType: "settlement",
    trace: 0.05,
    desc: "让松动的桥板作响、旧水尺露出来，只把已有隐患变得可感知。",
    notDoes: "不能凭空变出工具粮食，也不能瞬间修好物件。",
  },
  inspiration: {
    type: "inspiration",
    name: "灵感",
    cost: 12,
    cooldownDays: 2,
    targetType: "npc",
    trace: 0.06,
    desc: "让工匠亲自动手时想到更省料的做法，小幅提高一次工作的效率。",
    notDoes: "不能直接完成建造，也不能代替劳动。",
  },
  coincidence_message: {
    type: "coincidence_message",
    name: "巧合讯息",
    cost: 14,
    cooldownDays: 2,
    targetType: "faction",
    trace: 0.08,
    desc: "让商队提前抵达或带来一条真实存在的行情、订单或风声。",
    notDoes: "不能伪造货物，也不能直接让国家签条约或扣别国国力。",
  },
  dew_soil: {
    type: "dew_soil",
    name: "晨露沃土",
    cost: 10,
    cooldownDays: 2,
    targetType: "settlement",
    trace: 0.04,
    desc: "让小范围土壤湿度与作物抗性短暂变好，有上限和冷却。",
    notDoes: "不能让作物瞬间成熟，也不能无中生有变出丰收。",
  },
  none: {
    type: "none",
    name: "不出手",
    cost: 0,
    cooldownDays: 0,
    targetType: "none",
    trace: 0,
    desc: "只回话，不改变世界。",
    notDoes: "无。",
  },
};

export interface DisasterDef {
  type: DisasterType;
  name: string;
  color: string;
  blurb: string;
  durations: Record<"warning" | "impact" | "recede" | "recovery", number>; // 游戏分钟
  /** 预警阶段开始前，前兆提前多少游戏分钟出现。 */
  precursorLead: number;
  signs: { id: string; text: string; roles: Role[]; strength: number; kind: "water" | "sky" | "plant" | "beast" | "fire" | "earth" }[];
  prepTasks: { type: import("../sim/types").TaskType; title: string; count: number; duration: number; roles: Role[]; priority: number }[];
  evacText: string;
  prepText: string;
  peakText: string;
  recoverText: string;
  /** 各阶段结束时的绝对分钟相对 startAbs 的偏移（由 durations 推导，保留函数方便测试）。 */
}

export function disasterPhaseEndOffsets(def: DisasterDef): Record<Exclude<DisasterPhase, "done">, [number, number]> {
  const warnStart = 0;
  const impactStart = warnStart + def.durations.warning;
  const recedeStart = impactStart + def.durations.impact;
  const recoveryStart = recedeStart + def.durations.recede;
  const done = recoveryStart + def.durations.recovery;
  return {
    precursor: [-def.precursorLead, warnStart],
    warning: [warnStart, impactStart],
    impact: [impactStart, recedeStart],
    recede: [recedeStart, recoveryStart],
    recovery: [recoveryStart, done],
  };
}

export const DISASTER_DEFS: Record<DisasterType, DisasterDef> = {
  flood: {
    type: "flood",
    name: "洪水",
    color: "#5ba7c4",
    blurb: "银脉河上游连日降雨，水位一旦越过堤岸，低地菜田、桥面和仓栈都会受威胁。",
    durations: { warning: 360, impact: 300, recede: 720, recovery: 2880 },
    precursorLead: 2880,
    signs: [
      { id: "rain_upstream", text: "上游连雨，河水颜色发浑", roles: ["fisherman", "farmer", "builder", "elder"], strength: 0.22, kind: "water" },
      { id: "bridge_mark", text: "桥桩水痕比昨日高了两寸", roles: ["builder", "fisherman", "guard", "elder"], strength: 0.26, kind: "water" },
      { id: "fish_gasp", text: "鱼群浮头，水鸟往高处惊飞", roles: ["fisherman", "herbalist", "child", "farmer"], strength: 0.18, kind: "beast" },
      { id: "well_taste", text: "井水发涩，旧堤脚渗出细流", roles: ["herbalist", "elder", "builder"], strength: 0.2, kind: "earth" },
      { id: "sky_smell", text: "风里带着潮湿的土腥味，蚂蚁往高处搬", roles: ["herbalist", "farmer", "child"], strength: 0.14, kind: "sky" },
    ],
    prepTasks: [
      { type: "prep_sandbag", title: "在池塘与田埂边垒沙袋", count: 3, duration: 5, roles: ["builder", "farmer", "guard", "villager"], priority: 96 },
      { type: "prep_ditch", title: "清理排水沟与旧水闸", count: 1, duration: 5, roles: ["builder", "farmer", "villager"], priority: 92 },
      { type: "prep_supplies", title: "把粮种和干粮搬上高地", count: 1, duration: 4, roles: ["innkeeper", "baker", "elder", "villager", "child"], priority: 88 },
      { type: "prep_harvest", title: "提前抢收成熟的作物", count: 1, duration: 4, roles: ["farmer", "villager", "child"], priority: 84 },
    ],
    evacText: "洪水将至，居民们往村中高处避险",
    prepText: "居民正在垒沙袋、清沟和搬运物资",
    peakText: "洪峰漫过池塘与菜地，雨幕压低了天空",
    recoverText: "水退后，村民开始清淤、修桥和补种",
  },
  storm: {
    type: "storm",
    name: "暴风",
    color: "#8a8fc9",
    blurb: "闷雷从灰脊山后滚来，狂风会掀翻瓦片、吹倒熟果与棚架。",
    durations: { warning: 240, impact: 180, recede: 360, recovery: 1440 },
    precursorLead: 2160,
    signs: [
      { id: "birds_low", text: "飞鸟贴着地面飞，木牌在风里吱呀响", roles: ["guard", "herbalist", "child", "elder"], strength: 0.26, kind: "sky" },
      { id: "livestock", text: "牲畜躁动，往棚舍里挤", roles: ["farmer", "builder", "elder"], strength: 0.22, kind: "beast" },
      { id: "distant_thunder", text: "闷雷滚远，风里带着潮腥味", roles: ["builder", "fisherman", "herbalist"], strength: 0.2, kind: "sky" },
    ],
    prepTasks: [
      { type: "prep_roof", title: "加固屋顶和门窗", count: 3, duration: 4, roles: ["builder", "farmer", "guard", "villager"], priority: 95 },
      { type: "prep_supplies", title: "收好晾晒的粮食与工具", count: 1, duration: 4, roles: ["baker", "innkeeper", "elder", "child", "villager"], priority: 88 },
      { type: "prep_harvest", title: "抢收快熟的作物", count: 1, duration: 4, roles: ["farmer", "villager"], priority: 84 },
    ],
    evacText: "暴风将至，居民们压好门窗进屋躲避",
    prepText: "居民正在压屋顶、收晾晒物和加固棚架",
    peakText: "狂风卷着斜雨掠过屋檐，闪电照亮了山脊",
    recoverText: "风停后，木匠开始修屋顶、清理断枝",
  },
  fire: {
    type: "fire",
    name: "山火",
    color: "#e07a45",
    blurb: "干热风把火星带过雾杉林边缘，若不清理隔离带，火线会顺着枯枝逼近田地和木屋。",
    durations: { warning: 360, impact: 480, recede: 360, recovery: 2880 },
    precursorLead: 2880,
    signs: [
      { id: "dry_wind", text: "干热风卷着松针味，枯叶一捏就碎", roles: ["builder", "herbalist", "farmer"], strength: 0.22, kind: "fire" },
      { id: "smoke_smell", text: "风里有烟味，飞灰落在井沿上", roles: ["guard", "herbalist", "elder", "child"], strength: 0.28, kind: "fire" },
      { id: "beasts_down", text: "林中的鹿和野猪成群往山下跑", roles: ["guard", "fisherman", "farmer", "elder"], strength: 0.22, kind: "beast" },
    ],
    prepTasks: [
      { type: "prep_firebreak", title: "在雾杉林边缘砍出隔离带", count: 3, duration: 5, roles: ["builder", "guard", "farmer", "villager"], priority: 97 },
      { type: "prep_move_herbs", title: "把药草和水桶移出危险边", count: 1, duration: 4, roles: ["herbalist", "innkeeper", "child", "villager"], priority: 90 },
      { type: "prep_watch", title: "轮班守望烟号与火星", count: 1, duration: 4, roles: ["guard", "builder", "elder"], priority: 86 },
    ],
    evacText: "山火逼近，居民们往溪边和空地转移",
    prepText: "居民正在砍隔离带、移药草和轮守火情",
    peakText: "火线顺着干风漫过林缘，烟柱遮住了半边天",
    recoverText: "火线熄灭后，守望开始补植与清理焦土",
  },
  drought: {
    type: "drought",
    name: "干旱",
    color: "#d7a456",
    blurb: "久晴少雨会让井位下降、河滩露石，作物慢慢打蔫；它不像洪水那样猛烈，却会拖垮一季收成与粮价。",
    durations: { warning: 720, impact: 2880, recede: 720, recovery: 2880 },
    precursorLead: 4320,
    signs: [
      { id: "well_low", text: "井水一桶比一桶浅，吊桶碰到底了", roles: ["innkeeper", "herbalist", "elder", "child"], strength: 0.24, kind: "water" },
      { id: "river_rocks", text: "河滩露出石头，水面窄了一圈", roles: ["fisherman", "builder", "farmer"], strength: 0.24, kind: "water" },
      { id: "wilt", text: "作物叶片打蔫，尘土整天不散", roles: ["farmer", "herbalist", "elder"], strength: 0.24, kind: "plant" },
      { id: "birds_leave", text: "水鸟离开池塘，往北边去找水", roles: ["fisherman", "child", "guard"], strength: 0.16, kind: "beast" },
    ],
    prepTasks: [
      { type: "prep_irrigation", title: "挖引水沟，给菜地挑水", count: 2, duration: 5, roles: ["farmer", "builder", "villager"], priority: 93 },
      { type: "prep_ration", title: "收拢水桶，定下节水份例", count: 1, duration: 4, roles: ["elder", "innkeeper", "baker", "guard"], priority: 88 },
      { type: "prep_grain_deal", title: "和商队谈一笔提前购粮的买卖", count: 1, duration: 4, roles: ["merchant", "elder", "innkeeper", "villager"], priority: 84 },
    ],
    evacText: "旱情加重，居民们按份例取水并照看老弱",
    prepText: "居民正在挖沟引水、节水并联系购粮",
    peakText: "日头白晃晃地烤着，田地裂开细纹，河床露出卵石",
    recoverText: "水汽重新聚拢，村民开始修渠和补种耐旱作物",
  },
  beasts: {
    type: "beasts",
    name: "魔兽迁徙",
    color: "#a078b8",
    blurb: "林子深处栖息地被扰，狼群与魔兽沿着兽道往聚落边缘迁徙，会撞坏围栏、惊扰牲畜并啃食作物。",
    durations: { warning: 360, impact: 300, recede: 360, recovery: 1440 },
    precursorLead: 2160,
    signs: [
      { id: "tracks", text: "村外泥地上多了一串陌生兽迹", roles: ["guard", "herbalist", "child", "farmer"], strength: 0.26, kind: "beast" },
      { id: "howl", text: "夜半林子里传来拖长的嚎叫", roles: ["guard", "elder", "innkeeper", "child"], strength: 0.24, kind: "beast" },
      { id: "lost_livestock", text: "谁家的鸡少了一只，林鸟惊散", roles: ["farmer", "guard", "villager"], strength: 0.22, kind: "beast" },
    ],
    prepTasks: [
      { type: "prep_fence", title: "加固村口木栅与兽栏", count: 3, duration: 4, roles: ["builder", "guard", "farmer", "villager"], priority: 96 },
      { type: "prep_patrol", title: "带上火把沿兽道巡逻", count: 2, duration: 4, roles: ["guard", "builder", "elder"], priority: 90 },
      { type: "prep_supplies", title: "把牲畜和粮食赶进棚舍", count: 1, duration: 4, roles: ["farmer", "child", "innkeeper", "villager"], priority: 86 },
    ],
    evacText: "魔兽靠近，居民们把孩子和牲畜护进棚舍",
    prepText: "居民正在加固栅栏、沿兽道巡逻并收拢牲畜",
    peakText: "兽群沿着林缘穿过村外，火把和铜锣声此起彼伏",
    recoverText: "兽群退去，村民修补栅栏、清点作物并重新布防",
  },
};

export const INITIAL_INVENTORY: Inventory = {
  carrot: 3,
  bread: 1,
  soup: 0,
  herb: 1,
  fish: 1,
  wood: 2,
  stone: 0,
  iron: 0,
  medicine: 0,
};

export const INITIAL_STOCK: Record<SettlementId, Record<StockKey, number>> = {
  hebancun: { grain: 56, vegetables: 34, bread: 18, meals: 20, fish: 16, herbs: 14, medicine: 6, wood: 42, stone: 24, iron: 12, tools: 8, seeds: 22 },
  suiqiao: { grain: 96, vegetables: 48, bread: 26, meals: 34, fish: 24, herbs: 18, medicine: 10, wood: 56, stone: 38, iron: 20, tools: 14, seeds: 36 },
  shuangshi: { grain: 38, vegetables: 20, bread: 14, meals: 22, fish: 10, herbs: 14, medicine: 8, wood: 30, stone: 36, iron: 62, tools: 24, seeds: 8 },
  tiezhen: { grain: 20, vegetables: 8, bread: 8, meals: 12, fish: 4, herbs: 6, medicine: 4, wood: 18, stone: 26, iron: 52, tools: 16, seeds: 3 },
  wanglin: { grain: 34, vegetables: 22, bread: 10, meals: 16, fish: 8, herbs: 38, medicine: 14, wood: 66, stone: 22, iron: 10, tools: 12, seeds: 12 },
  luming: { grain: 14, vegetables: 8, bread: 6, meals: 10, fish: 2, herbs: 16, medicine: 6, wood: 26, stone: 10, iron: 4, tools: 5, seeds: 2 },
};

export const START_DAY = 10;
export const START_HOUR = 7;
export const FIRST_DISASTER_DAY = 17;

export const PLAYER_SPAWN_TILE = { x: 79, y: 146 }; // 河畔村广场，面朝北
export const START_ABS_MINUTE = (START_DAY - 1) * 1440 + START_HOUR * 60;
export const FIRST_DISASTER_START_ABS = (FIRST_DISASTER_DAY - 1) * 1440 + 8 * 60;

export const CARAVAN_SEED_STATE = (): Omit<CaravanState, "id" | "goods" | "progress" | "direction">[] => {
  return ROUTE_DEFS.slice(0, 5).map((r) => ({
    routeId: r.id,
    from: r.from,
    to: r.to,
    factionId: r.factionId,
    note: r.note,
  }));
};