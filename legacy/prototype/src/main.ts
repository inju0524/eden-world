import "./style.css";

const root = document.querySelector<HTMLDivElement>("#root")!;
root.innerHTML = `<header class="topbar"><div class="brand"><span class="brand-icon">✳</span><div><div class="brand-title">伊甸世界</div><div class="brand-sub">EDEN WORLD · FIRST LIGHT</div></div></div><div class="location">✦　河畔村　·　中央平原</div><div class="live"><span class="live-dot"></span>世界正在呼吸</div><div class="top-time" id="clock">春 12日 · 08:30</div></header><main class="viewport"><div class="gameframe" id="frame"><canvas id="world" width="960" height="600"></canvas><div class="hudtop"><div class="pill"><span class="season">❀　春之月</span><span style="color:#637361">/</span><span class="daynum" id="dayLabel">DAY 12</span></div><div class="hudright"><button class="pill weatherpill" id="weather">☀　晴朗　⌄</button></div></div><div class="quest"><div class="quest-tag">✧　今日小事</div><div class="quest-title" id="quest">去河边看看新架的木桥</div><div class="quest-desc" id="questdesc">河水涨了些，木匠托马斯正在桥边忙活。<br>靠近居民，按 <b>E</b> 与他们打个招呼。</div></div><div class="minimap"><i class="player-blip"></i></div><div class="map-label">河畔村　·　中央平原</div><div class="scene-toast" id="toast"></div><div class="modal-wrap" id="modal"><section class="modal"><div class="modal-kicker">✧　伊甸居民 · 自由交谈</div><h2 id="npcName">艾琳</h2><div class="modal-hint"></div><div class="messages" id="messages"></div><form class="inputrow" id="chatform"><input id="chatinput" maxlength="160" placeholder="聊聊天气、工作，或一起去做些什么…" autocomplete="off"><button class="send">说 话</button></form><button class="close" id="close">离开对话</button></section></div><div class="corner">W A S D 移动　·　E 互动　·　G 神谕　·　点击天气预报</div></div></main><footer class="bottombar"><div class="portrait">🧑🏻‍🌾</div><div class="char-meta"><div class="char-name">异乡来客</div><div class="char-level">FIRST LIGHT · 首个大版本</div></div><div class="vline"></div><div class="stat"><div class="stat-label"><span>体力</span><span>78 / 100</span></div><div class="statbar"><div class="statfill"></div></div></div><div class="stat"><div class="stat-label"><span>神明眷顾</span><span id="favorLabel">初识</span></div><div class="statbar"><div class="statfill" id="favorFill" style="width:22%;background:#789986"></div></div></div><div class="hotkeys"><div class="keycell"><span class="keylabel">背包</span>I</div><div class="keycell"><span class="keylabel">地图</span>M</div><div class="keycell"><span class="keylabel">任务</span>J</div><div class="keycell"><span class="keylabel">系统</span>Q</div><div class="keycell"><span class="keylabel">神谕</span>G</div></div><div class="action-help"><b>E</b> 交谈</div></footer>`;

const canvas = document.querySelector<HTMLCanvasElement>("#world")!;
const c = canvas.getContext("2d")!;
c.imageSmoothingEnabled = false;
const W = 960,
  H = 600,
  T = 32;
type NPC = {
  name: string;
  x: number;
  y: number;
  color: string;
  hair: string;
  kind: string;
  activity: string;
  friendly: number;
  house?: number;
  sprite: string;
  targetX?: number;
  targetY?: number;
  facing?: string;
  memory?: string;
  nextRoamAt?: number;
  routeIndex?: number;
  path?: [number, number][];
  pathIndex?: number;
  pathGoalX?: number;
  pathGoalY?: number;
};
const saved = JSON.parse(localStorage.getItem("eden-save") || "{}");
const player = { x: saved.x ?? 466, y: saved.y ?? 365, dir: "down", step: 0 };
let clockMinutes = saved.minutes ?? 510,
  day = saved.day ?? 12,
  rain = saved.rain ?? false,
  room = -1,
  talking: NPC | null = null,
  oracleOpen = false,
  toastTimer = 0;
const roomPlayer = { x: 480, y: 451, dir: "up", step: 0 };
let worldTick = 0;
const npcs: NPC[] = [
  {
    name: "艾琳",
    x: 341,
    y: 334,
    color: "#b87a70",
    hair: "#564235",
    kind: "农夫",
    activity: "正照看她的菜园",
    friendly: 0,
    house: 0,
    sprite: "farmer",
  },
  {
    name: "托马斯",
    x: 672,
    y: 382,
    color: "#7e9c85",
    hair: "#493927",
    kind: "木匠",
    activity: "检查河边的新木桥",
    friendly: 0,
    house: 1,
    sprite: "blacksmith",
  },
  {
    name: "玛格达",
    x: 567,
    y: 244,
    color: "#899bc0",
    hair: "#604139",
    kind: "面包师",
    activity: "刚烤好今天的黑麦面包",
    friendly: 0,
    house: 2,
    sprite: "innkeeper",
  },
  {
    name: "奥利",
    x: 722,
    y: 285,
    color: "#c69d62",
    hair: "#50382a",
    kind: "采药人",
    activity: "在路边晒采来的草药",
    friendly: 0,
    house: 3,
    sprite: "priestess",
  },
  {
    name: "老村长",
    x: 412,
    y: 248,
    color: "#a19a77",
    hair: "#c4bca4",
    kind: "村长",
    activity: "正在查看村里的事务",
    friendly: 0,
    house: 0,
    sprite: "elder",
  },
];
(saved.npcs ?? []).forEach((state: Partial<NPC>) => {
  const n = npcs.find((p) => p.name === state.name);
  if (n) Object.assign(n, state);
});
let talklines: { who: string; text: string }[] = [];
const houses = [
  { x: 201, y: 427, w: 62, name: "河畔人家", art: "house_small_red" },
  { x: 615, y: 380, w: 64, name: "月桂面包房", art: "shop_bakery" },
  { x: 817, y: 427, w: 62, name: "草药小屋", art: "shop_potions" },
  { x: 661, y: 123, w: 97, name: "暖炉旅店", art: "inn" },
  { x: 331, y: 589, w: 62, name: "旅人的家", art: "house_small_green" },
];
const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
const dist = (a: { x: number; y: number }, x: number, y: number) =>
  Math.hypot(a.x - x, a.y - y);
const rnd = (x: number, y: number) => {
  let v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
const river = (x: number) =>
  202 + Math.round((22 * Math.cos((x - 390) / 125)) / 3) * 3;
const RIVER_BANK_EDGE = 39;
const RIVER_WALK_CLEARANCE = 47;
const RIVER_PLANT_CLEARANCE = 64;
const RIVER_TREE_CLEARANCE = 78;
const trails: [number, number, number, number][] = [
  [470, -50, 470, 404],
  [470, 141, 661, 141],
  [470, 404, 201, 446],
  [470, 404, 615, 400],
  [615, 400, 817, 446],
  [470, 404, 459, 938],
  [460, 609, 331, 609],
];
const townProps: [string, number, number, number, number, number][] = [
  ["props/notice_board", 410, 376, 0.9, 54, 12],
  ["props/signpost", 535, 365, 0.9, 20, 12],
  ["props/bench", 538, 278, 0.95, 52, 10],
  ["props/woodpile", 690, 454, 0.95, 44, 12],
  ["buildings/well", 380, 482, 0.72, 32, 12],
];
function nearTrail(x: number, y: number, padding = 25) {
  return trails.some(([x1, y1, x2, y2]) => {
    const dx = x2 - x1,
      dy = y2 - y1,
      t = Math.max(
        0,
        Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)),
      );
    return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) < padding;
  });
}
const buildingSizes: Record<string, [number, number]> = {
  house_small_red: [104, 124],
  house_small_green: [104, 124],
  shop_bakery: [104, 124],
  shop_potions: [104, 124],
  inn: [188, 204],
};
const worldTrees: [number, number, number][] = [];
for (let gx = -64; gx <= 1728; gx += 64) {
  for (let gy = -192; gy <= 896; gy += 64) {
    const k = rnd(gx, gy);
    const x = gx + k * 45;
    const y = gy + rnd(gy, gx) * 47;
    if (
      (x < 130 ||
        x > 870 ||
        y > 714 ||
        y < 105 ||
        (y > 539 && x > 550) ||
        (y > 539 && x < 235)) &&
      k > 0.21 &&
      Math.abs(y - river(x)) >= RIVER_TREE_CLEARANCE &&
      Math.abs(x - 470) >= 58 &&
      !nearTrail(x, y, 46) &&
      !(x > 250 && x < 420 && y > 276 && y < 370) &&
      !houses.some(
        (h) => Math.abs(x - h.x) < h.w + 32 && Math.abs(y - h.y) < 104,
      )
    )
      worldTrees.push([x, y, Math.floor(k * 100)]);
  }
}
function passable(x: number, y: number) {
  const clearOfBuildings = houses.every((h) => {
    const [sourceW, sourceH] = buildingSizes[h.art];
    const halfW = (sourceW * h.w) / 100;
    const height = (sourceH * h.w) / 50;
    const inFrontWall =
      Math.abs(x - h.x) < halfW - 5 && y > h.y - 32 && y < h.y + 5;
    const atDoor =
      Math.abs(x - h.x) < 18 && y > h.y - 30 && y < h.y + 8;
    return y < h.y - height - 8 || !inFrontWall || atDoor;
  });
  const clearOfTrees = worldTrees.every(
    ([treeX, treeY]) =>
      Math.abs(x - treeX) > 13 ||
      y < treeY - 13 ||
      y > treeY + 5,
  );
  const clearOfProps = townProps.every(
    ([, propX, propY, , width]) =>
      Math.abs(x - propX) > width / 2 + 7 || y < propY - 18 || y > propY + 5,
  );
  return (
    x >= 0 &&
    x <= 1640 &&
    y >= -150 &&
    y <= 830 &&
    (Math.abs(y - river(x)) >= RIVER_WALK_CLEARANCE ||
      Math.abs(x - 470) < 24) &&
    clearOfBuildings &&
    clearOfTrees &&
    clearOfProps
  );
}
function indoor(x: number, y: number) {
  const insideFloor = x > 140 && x < 820 && y > 160 && y < 508;
  const inDoorway = x > 426 && x < 534 && y >= 508 && y < 523;
  return (
    (insideFloor || inDoorway) &&
    ![
      [168, 333, 274, 456],
      [176, 215, 264, 322],
      [404, 268, 505, 337],
      [365, 313, 410, 366],
      [500, 313, 545, 366],
      [680, 72, 770, 164],
      [724, 298, 782, 378],
      [646, 214, 716, 258],
      [278, 414, 336, 458],
      [596, 388, 627, 423],
    ].some(([l, t, r, b]) => x > l && x < r && y > t && y < b)
  );
}
const routes = [
  [
    [355, 350],
    [296, 359],
    [385, 367],
  ],
  [
    [485, 285],
    [520, 399],
    [435, 415],
  ],
  [
    [620, 402],
    [548, 426],
    [672, 456],
  ],
  [
    [790, 451],
    [717, 405],
    [735, 326],
  ],
  [
    [426, 344],
    [430, 438],
    [497, 474],
  ],
];
const schedules: [number, number][][] = [
  [[240, 445], [355, 350], [296, 359], [240, 445]], // farmer
  [[683, 410], [485, 285], [520, 399], [683, 410]], // carpenter
  [[661, 142], [548, 426], [550, 452], [661, 142]], // baker
  [[817, 445], [790, 451], [717, 405], [817, 445]], // herbalist
  [[240, 445], [426, 344], [430, 438], [240, 445]], // elder
];
const activityBySlot = [
  ["回家休息", "照料胡萝卜", "整理菜地", "回家休息"],
  ["在作坊整理木料", "检查木桥", "修整桥桩", "在作坊休息"],
  ["在旅店歇息", "烤制麦饼", "给邻居送面包", "打烊休息"],
  ["回草药屋休息", "在村外采药", "晾晒草药", "回草药屋休息"],
  ["回家休息", "查看村务", "沿村道巡视", "回家休息"],
];
function planNpc(n: NPC, goal: [number, number]) {
  if (n.pathGoalX === goal[0] && n.pathGoalY === goal[1]) return;
  n.path = findPath([n.x, n.y], goal);
  n.pathIndex = 0;
  n.pathGoalX = goal[0];
  n.pathGoalY = goal[1];
}
const flood = {
  time: -1,
  ready: false,
  request: false,
  loss: 0,
  report: "",
  next: day + 2,
  ...saved.flood,
};
type Faction = {
  name: string;
  color: string;
  influence: number;
  seat: string;
  stance: string;
};
const factions: Faction[] = [
  {
    name: "河畔联盟",
    color: "#78a77c",
    influence: saved.factions?.[0]?.influence ?? 52,
    seat: "中央平原",
    stance: "重视农田与河堤",
  },
  {
    name: "北境商会",
    color: "#c59b63",
    influence: saved.factions?.[1]?.influence ?? 47,
    seat: "北岸旅店",
    stance: "重视贸易与粮价",
  },
  {
    name: "山林守望",
    color: "#8b9bb7",
    influence: saved.factions?.[2]?.influence ?? 44,
    seat: "东侧林地",
    stance: "重视森林与野兽边界",
  },
];
let godFavor: number = saved.godFavor ?? 22;
let godOmen = Boolean(saved.godOmen);
const wildlife = [
  { x: 116, y: 330, kind: "鹿", phase: 0.2, dx: 1 },
  { x: 1042, y: 332, kind: "魔兔", phase: 1.8, dx: -1 },
  { x: 920, y: 682, kind: "野猪", phase: 3.1, dx: 1 },
];
let growth: number = saved.growth ?? 85,
  harvest: number = saved.harvest ?? 0,
  meals: number = saved.meals ?? 0,
  done: boolean = saved.done ?? false,
  dewBoost: number = saved.dewBoost ?? 0;
const keys = new Set<string>();
if (!passable(player.x, player.y)) Object.assign(player, { x: 470, y: 385 });
for (const [i, n] of npcs.entries())
  if (!saved.version || !passable(n.x, n.y)) {
    [n.x, n.y] = routes[i][0];
    n.targetX = n.targetY = undefined;
    n.activity = ["照料菜地", "查看桥桩", "烤制麦饼", "晾晒草药", "巡视村道"][
      i
    ];
  }
function save() {
  localStorage.setItem(
    "eden-save",
    JSON.stringify({
      version: 2,
      x: player.x,
      y: player.y,
      minutes: clockMinutes,
      day,
      npcs,
      flood,
      factions,
      godFavor,
      godOmen,
      growth,
      harvest,
      meals,
      done,
      dewBoost,
      room,
      roomPlayer,
    }),
  );
}
if (houses[saved.room]) {
  room = saved.room;
  Object.assign(roomPlayer, saved.roomPlayer);
  if (!indoor(roomPlayer.x, roomPlayer.y))
    Object.assign(roomPlayer, { x: 680, y: 410, dir: "down", step: 0 });
}
function storm() {
  if (flood.time >= 0) return toast("水势正在变化，等河水退去后再观察吧。");
  Object.assign(flood, { time: 0, next: day + 3, loss: 0, report: "" });
  toast("托马斯：桥桩的水痕高了两寸，快备沙袋！");
  save();
}
function findPath(from: [number, number], to: [number, number]): [number, number][] {
  const step = 24;
  const grid = (x: number, y: number): [number, number] => [
    Math.max(0, Math.min(68, Math.round(x / step))),
    Math.max(0, Math.min(39, Math.round((y + 144) / step))),
  ];
  const point = (gx: number, gy: number): [number, number] => [gx * step, gy * step - 144];
  const [sx, sy] = grid(...from), [tx, ty] = grid(...to);
  const start = `${sx},${sy}`, end = `${tx},${ty}`;
  const queue: [number, number][] = [[sx, sy]];
  const came = new Map<string, string>();
  const seen = new Set([start]);
  for (let head = 0; head < queue.length && !seen.has(end); head++) {
    const [x, y] = queue[head];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, key = `${nx},${ny}`;
      if (nx < 0 || nx > 68 || ny < 0 || ny > 39 || seen.has(key)) continue;
      const [px, py] = point(nx, ny);
      if (!passable(px, py)) continue;
      seen.add(key); came.set(key, `${x},${y}`); queue.push([nx, ny]);
    }
  }
  if (!seen.has(end)) return [to];
  const path: [number, number][] = [];
  let key = end;
  while (key !== start) {
    const [x, y] = key.split(",").map(Number);
    path.push(point(x, y));
    key = came.get(key)!;
  }
  path.reverse();
  path.push(to);
  return path;
}
function simulate(dt: number) {
  clockMinutes += dt * 2.4;
  if (clockMinutes >= 1440) {
    clockMinutes -= 1440;
    day++;
  }
  if (day >= flood.next && clockMinutes >= 480 && flood.time < 0) storm();
  const prev = flood.time;
  if (prev >= 0) {
    flood.time += dt;
    if (prev < 28 && flood.time >= 28) {
      flood.loss = flood.ready ? 2 : 8;
      flood.report = `${flood.ready ? "沙袋守住了大半菜地" : "河水冲破了田埂"}，损失 ${flood.loss} / 18 株。`;
      toast(flood.report);
      save();
    }
    if (flood.time >= 48) {
      Object.assign(flood, { time: -1, ready: false, request: false });
      toast("河水退了，艾琳返回菜地补种。");
      save();
    }
  }
  rain = flood.time >= 0 && flood.time < 36;
  const danger = flood.time >= 20 && flood.time < 43;
  dewBoost = Math.max(0, dewBoost - dt);
  for (const animal of wildlife) {
    const stride = danger ? 28 : 10;
    animal.x += animal.dx * dt * stride;
    animal.y += Math.sin(worldTick * 0.7 + animal.phase) * dt * 4;
    if (animal.x < 72 || animal.x > 1080) animal.dx *= -1;
    if (danger) animal.y = Math.max(590, animal.y);
  }
  for (const [i, n] of npcs.entries()) {
    const slot = clockMinutes < 360 || clockMinutes >= 1260 ? 0 :
      clockMinutes < 720 ? 1 : clockMinutes < 1020 ? 2 : 3;
    let goal: [number, number] = schedules[i][slot];
    n.activity = activityBySlot[i][slot];
    if (danger) {
      goal = [360 + i * 115, 474 + (i % 2) * 32];
      n.activity = "赶往南侧高地避水";
    } else if (
      i === 1 &&
      (flood.request ||
        (godOmen && rain && flood.time > (done ? 6 : 9)) ||
        (rain && flood.time > (done ? 11 : 18))) &&
      !flood.ready
    ) {
      goal = [392, 284];
      n.activity = "运沙袋加固田埂";
    } else if (rain) {
      goal = [362 + i * 54, 441];
      n.activity = "将物资搬上高地";
    } else if (i === 0 && flood.loss) {
      goal = [350, 345];
      n.activity = "补种受损的菜地";
    }
    planNpc(n, goal);
    let [x, y] = goal;
    if (n.path?.length && n.pathIndex! < n.path.length) {
      [x, y] = n.path[n.pathIndex!];
      if (dist(n, x, y) < 7 && n.pathIndex! < n.path.length - 1) {
        n.pathIndex!++;
        [x, y] = n.path[n.pathIndex!];
      }
    }
    const atGoal = dist(n, ...goal) < 5;
    if (atGoal) {
      n.targetX = undefined;
      n.targetY = undefined;
      if (i === 1 && x === 392) {
        flood.ready = true;
        toast("托马斯已在菜地北侧垒好沙袋。");
        save();
      }
      if (i === 0 && !danger && !rain && flood.time < 0) {
        if (flood.loss) {
          if (growth >= 120) harvest += 18 - flood.loss;
          flood.loss = 0;
          growth = 0;
          flood.report += " 已补种。";
          save();
        } else
          growth = Math.min(
            120,
            growth + dt * (dewBoost > 0 ? 2.5 : 2),
          );
      }
      continue;
    }
    n.targetX = goal[0];
    n.targetY = goal[1];
    const dx = x - n.x, dy = y - n.y;
    const step = Math.min(1, (dt * (danger ? 92 : 54)) / Math.hypot(dx, dy));
    n.facing =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? "right"
          : "left"
        : dy > 0
          ? "down"
          : "up";
    if (passable(n.x + dx * step, n.y)) n.x += dx * step;
    if (passable(n.x, n.y + dy * step)) n.y += dy * step;
  }
}
function toast(s: string) {
  const el = document.querySelector<HTMLElement>("#toast")!;
  el.textContent = s;
  el.classList.add("show");
  toastTimer = 2.8;
}
const imageCache = new Map<string, HTMLImageElement>();
function art(path: string) {
  let img = imageCache.get(path);
  if (!img) {
    img = new Image();
    img.src = `/assets/eden/${path}.png`;
    imageCache.set(path, img);
  }
  return img;
}
function rect(x: number, y: number, w: number, h: number, col: string) {
  c.fillStyle = col;
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}
function poly(points: number[][], col: string) {
  c.fillStyle = col;
  c.beginPath();
  c.moveTo(points[0][0], points[0][1]);
  for (const p of points.slice(1)) c.lineTo(p[0], p[1]);
  c.closePath();
  c.fill();
}
function ellipse(x: number, y: number, rx: number, ry: number, col: string) {
  c.fillStyle = col;
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fill();
}
function worldPos(x: number, y: number) {
  return [x - player.x + 480, y - player.y + 300];
}
function worldPoly(points: number[][], color: string) {
  poly(
    points.map(([x, y]) => worldPos(x, y)),
    color,
  );
}
function tree(x: number, y: number, k = 0) {
  const [a, b] = worldPos(x, y);
  if (a < -96 || a > 1056 || b < -150 || b > 700) return;
  const kind =
    k % 9 === 0
      ? "tree_apple"
      : k % 13 === 0
        ? "tree_round_blossom"
        : k % 3 === 0
          ? "tree_pine"
          : "tree_oak";
  const img = art(`nature/${kind}`);
  if (img.complete && img.naturalWidth)
    c.drawImage(
      img,
      Math.round(a - img.width / 2),
      Math.round(b - img.height + 2),
    );
}
function stone(x: number, y: number) {
  const [a, b] = worldPos(x, y);
  ellipse(a, b + 5, 14, 5, "#526651");
  poly(
    [
      [a - 13, b + 2],
      [a - 9, b - 6],
      [a + 4, b - 8],
      [a + 12, b - 2],
      [a + 10, b + 3],
    ],
    "#838c73",
  );
  poly(
    [
      [a - 9, b - 5],
      [a + 4, b - 8],
      [a + 10, b - 2],
      [a - 1, b],
    ],
    "#a1a087",
  );
}
function beast(x: number, y: number, kind: string, phase: number) {
  const [a, b] = worldPos(x, y);
  if (a < -50 || a > W + 50 || b < -40 || b > H + 30) return;
  const bob = Math.sin(worldTick * 4 + phase) * 1.5;
  ellipse(a, b + 6, kind === "野猪" ? 13 : 10, 4, "#263d2b66");
  if (kind === "鹿") {
    rect(a - 9, b - 12 + bob, 18, 11, "#9a6948");
    rect(a + 5, b - 20 + bob, 7, 10, "#9a6948");
    rect(a + 8, b - 23 + bob, 2, 5, "#d8b381");
    rect(a + 11, b - 24 + bob, 2, 5, "#d8b381");
    rect(a - 6, b - 1 + bob, 2, 8, "#6f4a37");
    rect(a + 5, b - 1 + bob, 2, 8, "#6f4a37");
    rect(a + 10, b - 17 + bob, 2, 2, "#2d241d");
  } else if (kind === "魔兔") {
    ellipse(a, b - 7 + bob, 10, 9, "#8a91b7");
    rect(a - 6, b - 24 + bob, 4, 12, "#a6acd0");
    rect(a + 2, b - 24 + bob, 4, 12, "#a6acd0");
    rect(a - 5, b - 10 + bob, 2, 2, "#f7d7e1");
    rect(a + 4, b - 10 + bob, 2, 2, "#f7d7e1");
  } else {
    ellipse(a, b - 5 + bob, 14, 9, "#754b3f");
    rect(a - 10, b - 14 + bob, 5, 6, "#754b3f");
    rect(a + 5, b - 14 + bob, 5, 6, "#754b3f");
    rect(a - 5, b - 7 + bob, 2, 2, "#f1cb9b");
    rect(a + 5, b - 7 + bob, 2, 2, "#f1cb9b");
  }
}
function cottage(
  x: number,
  y: number,
  scale = 1,
  _roof = "#874d42",
  label = "",
  kind = "house_small_red",
  alpha = 1,
) {
  const [a, b] = worldPos(x, y);
  const img = art(`buildings/${kind}`);
  if (img.complete && img.naturalWidth) {
    const w = img.naturalWidth * scale,
      h = img.naturalHeight * scale;
    c.save();
    c.globalAlpha = alpha;
    c.drawImage(img, Math.round(a - w / 2), Math.round(b - h), w, h);
    c.restore();
    if (label) {
      c.fillStyle = "#fff0ce";
      c.font = "9px serif";
      c.textAlign = "center";
      c.fillText(label, a, b + 14);
      c.textAlign = "left";
    }
  }
}
function shade(h: string, n: number) {
  let v = parseInt(h.slice(1), 16),
    r = Math.max(0, Math.min(255, (v >> 16) + n)),
    g = Math.max(0, Math.min(255, ((v >> 8) & 255) + n)),
    b = Math.max(0, Math.min(255, (v & 255) + n));
  return `rgb(${r},${g},${b})`;
}
function person(
  x: number,
  y: number,
  _color = "#829875",
  _hair = "#594337",
  isPlayer = false,
  dir = "down",
  step = 0,
) {
  const [a, b] = room >= 0 ? [x, y] : worldPos(x, y);
  if (a < -40 || a > 1000 || b < -50 || b > 640) return;
  const actor = isPlayer
    ? null
    : npcs.reduce<NPC | null>(
        (best, n) =>
          Math.hypot(n.x - x, n.y - y) <
          Math.hypot((best?.x ?? 9999) - x, (best?.y ?? 9999) - y)
            ? n
            : best,
        null,
      );
  const kind = isPlayer ? "hero" : (actor?.sprite ?? "villager"),
    faces = ["up", "down", "left", "right"];
  const facing = faces.includes(dir) ? dir : "down",
    walking = isPlayer ? keys.size > 0 : actor?.targetX !== undefined;
  const img = art(
    `characters/${kind}/${kind}_${walking ? "walk" : "idle"}_${facing}`,
  );
  if (img.complete && img.naturalWidth) {
    const frames = Math.max(1, Math.floor(img.naturalWidth / 48)),
      speed = walking ? 6 : 14;
    const f =
      Math.floor((performance.now() / (speed * 18) + step) / 1) % frames;
    c.drawImage(
      img,
      f * 48,
      0,
      48,
      64,
      Math.round(a - 18),
      Math.round(b - 45),
      36,
      48,
    );
    return;
  }
  // Keep the scene readable while the sprite sheet loads.
  ellipse(a, b + 8, 8, 3, "#263d2b88");
  rect(a - 6, b - 13, 12, 16, _color);
  rect(a - 5, b - 23, 10, 11, _hair);
  rect(a - 4, b - 20, 2, 2, "#40372b");
  rect(a + 2, b - 20, 2, 2, "#40372b");
}
function drawRoom() {
  rect(0, 0, W, H, "#27372c");
  rect(116, 48, 728, 500, "#543b2d");
  rect(126, 58, 708, 472, "#a8794e");
  rect(140, 154, 680, 355, "#d3b27e");
  const floor = art("tilesets/ground_tileset");
  for (let y = 154; y < 510; y += 32)
    for (let x = 140; x < 820; x += 32) {
      if (floor.complete && floor.naturalWidth)
        c.drawImage(floor, 0, 5 * 32, 32, 32, x, y, 32, 32);
      else {
        rect(x, y, 32, 32, "#c2a47a");
        rect(x, y + 31, 32, 1, "#9b805b");
      }
    }
  rect(126, 58, 708, 96, "#765039");
  for (let y = 72; y < 151; y += 13) {
    rect(132, y, 696, 2, "#543a2c");
    for (let x = 142 + (y % 2) * 12; x < 828; x += 48)
      rect(x, y + 2, 2, 11, "#9a6a47");
  }
  rect(126, 151, 708, 8, "#553a2d");
  rect(126, 159, 12, 350, "#694a35");
  rect(822, 159, 12, 350, "#694a35");
  rect(126, 509, 300, 18, "#694a35");
  rect(534, 509, 300, 18, "#694a35");
  rect(426, 505, 108, 26, "#513628");
  rect(435, 509, 90, 17, "#bd8151");
  rect(0, 0, W, 20, "#453b2d");
  rect(0, 0, 24, H, "#453b2d");
  rect(936, 0, 24, H, "#453b2d");
  rect(0, 579, W, 21, "#382b26");
  rect(418, 530, 124, 12, "#7c5d40");
  rect(430, 532, 100, 5, "#c79757");
  const place = (
    name: string,
    x: number,
    y: number,
    w?: number,
    h?: number,
  ) => {
    const img = art(`interior/${name}`);
    if (img.complete && img.naturalWidth) {
      const dw = w ?? img.width,
        dh = h ?? img.height;
      c.drawImage(img, Math.round(x), Math.round(y), dw, dh);
    }
  };
  const rug = (x: number, y: number, w: number, h: number, color: string) => {
    rect(x, y, w, h, "#51382d");
    rect(x + 5, y + 5, w - 10, h - 10, color);
    rect(x + 10, y + h / 2 - 2, w - 20, 4, "#f0c88a66");
  };
  if (room === 0 || room === 4) {
    rug(365, 247, 198, 132, room === 4 ? "#6d8664" : "#a86952");
    place("bed_double", 168, 337, 100, 106);
    place("bookshelf", 176, 211, 80, 100);
    place("table_round", 420, 267, 82, 67);
    place("chair_down", 370, 305, 32, 48);
    place("chair_down", 503, 305, 32, 48);
    place("chair_down", 444, 222, 32, 48);
    rect(280, 416, 54, 40, "#533622");
    rect(285, 420, 44, 31, "#996136");
    rect(285, 433, 44, 3, "#d09a51");
    rect(303, 428, 8, 6, "#ead17d");
  } else if (room === 1) {
    rug(330, 230, 300, 116, "#b37a45");
    rect(250, 190, 250, 20, "#60402d");
    rect(258, 172, 64, 22, "#a16c3c");
    rect(334, 172, 64, 22, "#c38a4a");
    rect(410, 172, 64, 22, "#d3a45a");
    place("table_long", 330, 365, 180, 72);
    place("chair_down", 350, 420, 32, 48);
    place("chair_down", 462, 420, 32, 48);
    rect(600, 184, 115, 18, "#6d4730");
    rect(610, 202, 20, 38, "#b97744");
    rect(650, 202, 20, 38, "#c8894d");
    rect(690, 202, 20, 38, "#9e643e");
  } else if (room === 2) {
    rug(360, 240, 210, 150, "#725f79");
    place("table_round", 418, 274, 82, 67);
    place("chair_down", 370, 311, 32, 48);
    place("chair_down", 503, 311, 32, 48);
    rect(200, 180, 180, 14, "#5c4435");
    for (let x = 210; x < 365; x += 28) {
      rect(x, 194, 18, 24, "#7d9a62");
      rect(x + 4, 186, 10, 10, "#d8b16d");
    }
    place("bookshelf", 690, 195, 80, 100);
    rect(250, 414, 76, 14, "#5f4233");
    rect(258, 428, 18, 26, "#889d72");
    rect(286, 428, 18, 26, "#9b7c63");
  } else {
    rug(358, 238, 218, 145, "#62745a");
    place("bed_single_blue", 170, 354, 82, 98);
    place("bookshelf", 690, 190, 80, 100);
    rect(270, 198, 184, 13, "#5c4435");
    for (const [x, y] of [[286, 176], [324, 178], [362, 174], [400, 179]] as [number, number][]) {
      rect(x, y, 16, 22, "#7f9c6a");
      rect(x + 3, y - 7, 10, 9, "#9bb77b");
    }
    place("table_round", 423, 281, 82, 67);
    place("chair_down", 375, 321, 32, 48);
    rect(596, 408, 70, 12, "#5b4130");
    rect(610, 420, 14, 30, "#9c6d45");
    rect(638, 420, 14, 30, "#9c6d45");
  }
  const fireplace = art("interior/fireplace_anim");
  if ((room === 0 || room === 4) && fireplace.complete && fireplace.naturalWidth)
    c.drawImage(
      fireplace,
      (Math.floor(worldTick * 7) % 6) * 76,
      0,
      76,
      84,
      690,
      72,
      76,
      84,
    );
  const stove = art("interior/stove_anim");
  if ((room === 0 || room === 1) && stove.complete && stove.naturalWidth)
    c.drawImage(
      stove,
      (Math.floor(worldTick * 7) % 7) * 32,
      0,
      32,
      64,
      736,
      300,
      32,
      64,
    );
  rect(643, 219, 70, 9, "#503626");
  rect(647, 207, 62, 12, "#95623d");
  rect(654, 196, 18, 14, "#718d4a");
  rect(681, 201, 20, 9, "#b79b61");
  // Framed windows and the warm hearth make the compact cabin feel inhabited.
  for (const x of [300, 478]) {
    rect(x, 83, 86, 9, "#51382a");
    rect(x + 6, 92, 74, 48, "#4e6257");
    rect(x + 10, 96, 66, 40, "#a8c5aa");
    rect(x + 40, 96, 4, 40, "#624938");
    rect(x + 10, 113, 66, 4, "#624938");
  }
  rect(140, 470, 680, 5, "#b28a57");
}
function scene() {
  canvas.style.objectFit = room >= 0 ? "contain" : "cover";
  if (room >= 0) {
    rect(0, 0, W, H, "#302321");
    drawRoom();
    person(
      roomPlayer.x,
      roomPlayer.y,
      "",
      "",
      true,
      roomPlayer.dir,
      roomPlayer.step,
    );
    return;
  }
  const ground = art("tilesets/ground_tileset");
  rect(0, 0, W, H, "#548d40");
  const left = Math.floor((player.x - 480) / 32) * 32,
    top = Math.floor((player.y - 300) / 32) * 32;
  for (let x = left; x < left + 992; x += 32)
    for (let y = top; y < top + 632; y += 32) {
      const [a, b] = worldPos(x, y),
        seed = rnd(x, y);
      if (ground.naturalWidth)
        c.drawImage(
          ground,
          seed < 0.12 ? 64 : seed < 0.55 ? 32 : 0,
          0,
          32,
          32,
          Math.round(a),
          Math.round(b),
          32,
          32,
        );
    }
  const box = (x: number, y: number, w: number, h: number, col: string) => {
    const [a, b] = worldPos(x, y);
    rect(a, b, w, h, col);
  };
  function trail(x: number, y: number, X: number, Y: number) {
    const len = Math.hypot(X - x, Y - y);
    for (let i = 0; i < len; i += 4) {
      const a = Math.round((x + ((X - x) * i) / len) / 4) * 4,
        b = Math.round((y + ((Y - y) * i) / len) / 4) * 4;
      box(a - 17, b - 15, 34, 32, "#d7b87b");
      box(
        a - 15 + rnd(i, len) * 26,
        b - 11 + rnd(len, i) * 22,
        4,
        2,
        "#bb965e",
      );
    }
  }
  for (const [x, y, X, Y] of trails) trail(x, y, X, Y);
  const t = flood.time,
    rise = Math.max(0, Math.min(1, (t - 12) / 16, (45 - t) / 9));
  for (let x = left; x < left + 992; x += 4) {
    const y = river(x);
    box(x, y - RIVER_BANK_EDGE, 4, RIVER_BANK_EDGE * 2, "#8eb35e");
    box(x, y - 36, 4, 72, "#775f42");
    box(x, y - 32, 4, 64, "#64c0be");
    box(x, y - 27, 4, 54, "#439eb4");
    box(x, y - 19, 4, 39, "#3685a4");
    if (x % 32 === 0) box(x, y - 28, 16, 2, "#c8f5da");
  }
  for (let i = 0; i < 100; i++) {
    const x = left + ((i * 91 + worldTick * 18) % 992);
    box(x, river(x) + rnd(i, 22) * 48 - 24, 6 + rnd(i, 1) * 11, 2, "#a5e8e4aa");
  }
  for (let i = 0; i < 13; i++) {
    const y = 168 + i * 8;
    box(440, y, 60, 8, "#643e2a");
    box(442, y, 56, 6, i % 2 ? "#dca460" : "#c4884e");
    box(444, y, 51, 1, "#ffcb83");
  }
  for (const x of [439, 495]) {
    box(x, 164, 6, 104, "#73422a");
    box(x, 164, 2, 104, "#e5ad68");
    for (let y = 163; y < 270; y += 32) {
      box(x - 2, y, 10, 12, "#552f21");
      box(x - 1, y, 8, 5, "#eab978");
    }
  }
  box(274, 292, 126, 69, "#74452f");
  const fence = art("props/fence_h");
  if (fence.naturalWidth)
    for (const y of [260, 354])
      for (let x = 258; x <= 386; x += 32) {
        const [a, b] = worldPos(x, y);
        c.drawImage(fence, Math.round(a), Math.round(b), 32, 32);
      }
  const crop = art(`farming/crops/carrot_stage${Math.floor(growth / 40)}`);
  for (let i = 0; i < 18; i++) {
    const [x, y] = worldPos(276 + (i % 6) * 21, 291 + Math.floor(i / 6) * 22);
    rect(x, y + 3, 19, 18, i < flood.loss ? "#483834" : "#9f653c");
    if (i >= flood.loss && crop.naturalWidth)
      c.drawImage(crop, x - 3, y - 5, 25, 25);
  }
  if (rise)
    for (let x = 230; x < 435; x += 4) {
      const y = river(x) + 27,
        h =
          rise *
          (112 - Math.abs(x - 340) * 0.6 + Math.sin(x + worldTick * 4) * 4) *
          (flood.ready ? 0.65 : 1);
      box(x, y, 4, h, "#539faec9");
      box(x, y + h, 4, 2, "#adede4");
    }
  if (flood.ready)
    for (let i = 0; i < 9; i++) {
      box(270 + i * 16, 278, 16, 10, "#694631");
      box(271 + i * 16, 278, 14, 7, "#e4be84");
    }
  const reeds = art("nature/reeds");
  if (reeds.naturalWidth)
    for (const x of [270, 340, 570, 645, 735, 865, 930]) {
      const [a, b] = worldPos(x, river(x) + 42);
      if (a > -40 && a < W + 40) c.drawImage(reeds, Math.round(a), Math.round(b));
    }
  for (let x = Math.floor(left / 64) * 64; x < left + 1024; x += 64)
    for (let y = Math.floor(top / 64) * 64; y < top + 696; y += 64) {
      const k = rnd(x, y),
        X = x + k * 45,
        Y = y + rnd(y, x) * 47;
      if (worldTrees.some(([tx, ty]) => tx === X && ty === Y))
        tree(X, Y, Math.floor(k * 100));
      else if (
        k < 0.34 &&
        Math.abs(Y - river(X)) > RIVER_PLANT_CLEARANCE &&
        !(Math.abs(X - 470) < 54 && Y > 128 && Y < 272) &&
        !nearTrail(X, Y, 38) &&
        !(X > 250 && X < 420 && Y > 276 && Y < 370) &&
        !houses.some((h) => {
          const [sourceW, sourceH] = buildingSizes[h.art];
          return (
            Math.abs(X - h.x) < (sourceW * h.w) / 100 + 22 &&
            Y > h.y - (sourceH * h.w) / 50 - 20 &&
            Y < h.y + 20
          );
        })
      ) {
        const img = art(`nature/${k < 0.06 ? "bush_green" : "flowers_mixed"}`),
          [a, b] = worldPos(X, Y);
        if (img.naturalWidth) c.drawImage(img, Math.round(a), Math.round(b));
      }
    }
  for (const animal of wildlife) beast(animal.x, animal.y, animal.kind, animal.phase);
  for (const [asset, x, y, scale] of townProps) {
    const img = art(asset);
    const [a, b] = worldPos(x, y);
    if (img.naturalWidth && a > -80 && a < W + 80 && b > -100 && b < H + 50)
      c.drawImage(
        img,
        Math.round(a - (img.width * scale) / 2),
        Math.round(b - img.height * scale),
        img.width * scale,
        img.height * scale,
      );
  }
  for (const h of houses) {
    const [sourceW, sourceH] = buildingSizes[h.art];
    const halfW = (sourceW * h.w) / 100;
    const top = h.y - (sourceH * h.w) / 50;
    const actors = [player, ...npcs];
    const isBehind = actors.some(
      (actor) =>
        actor.x > h.x - halfW - 18 &&
        actor.x < h.x + halfW + 18 &&
        actor.y > top - 24 &&
        actor.y < h.y - 8,
    );
    cottage(h.x, h.y, h.w / 50, "", "", h.art, isBehind ? 0.48 : 1);
  }
  for (const n of npcs) {
    person(n.x, n.y, n.color, n.hair, false, n.facing, 0);
    const [x, y] = worldPos(n.x, n.y);
    label(x, y - 45, (rain ? "! " : "") + n.name);
  }
  person(player.x, player.y, "", "", true, player.dir, player.step);
  const night = Math.max(
    0,
    Math.min(1, (Math.abs(clockMinutes - 720) - 315) / 115),
  );
  rect(0, 0, W, H, `rgba(23,28,79,${night * 0.46})`);
  if (night)
    for (const h of houses) {
      const [x, y] = worldPos(h.x, h.y);
      const g = c.createRadialGradient(x, y, 0, x, y, 79);
      g.addColorStop(0, `rgba(255,195,96,${night * 0.52})`);
      g.addColorStop(1, "#ffb43800");
      c.fillStyle = g;
      c.fillRect(x - 80, y - 80, 160, 160);
    }
  if (rain) {
    rect(0, 0, W, H, "#26345344");
    for (let i = 0; i < 220; i++)
      rect(
        (i * 131 + worldTick * 65) % 960,
        (i * 79 + worldTick * 370) % 600,
        2,
        10,
        "#cfedff80",
      );
  }
  label(480, 246, "▼", "#ffe181");
}
function label(x: number, y: number, text: string, color = "#fff8dc") {
  c.font = "bold 14px sans-serif";
  c.textAlign = "center";
  c.lineWidth = 3;
  c.strokeStyle = "#253026";
  c.strokeText(text, x, y);
  c.fillStyle = color;
  c.fillText(text, x, y);
}
const modal = $("#modal"),
  input = $("#chatinput") as HTMLInputElement;
const map = document.createElement("canvas");
map.width = 328;
map.height = 196;
$(".minimap").replaceChildren(map);
function drawMap() {
  const m = map.getContext("2d")!;
  m.fillStyle = "#56774c";
  m.fillRect(0, 0, 328, 196);
  m.fillStyle = "#85a65b";
  m.fillRect(25, 51, 150, 117);
  m.fillStyle = "#68b7ce";
  for (let i = 0; i < 328; i++) m.fillRect(i, 24 + river(i * 5) / 5, 1, 13);
  m.fillStyle = "#eed398";
  m.fillRect(89, 62, 10, 21);
  for (const h of houses) m.fillRect(h.x / 5 - 9, h.y / 5 + 15, 18, 15);
  m.fillStyle = "#fff";
  for (const n of npcs) m.fillRect(n.x / 5 - 3, n.y / 5 + 27, 6, 6);
  m.fillStyle = "#492d15";
  m.beginPath();
  m.arc(player.x / 5, 30 + player.y / 5, 10, 0, 7);
  m.fill();
  m.fillStyle = "#ffdc51";
  m.beginPath();
  m.arc(player.x / 5, 30 + player.y / 5, 7, 0, 7);
  m.fill();
}
function close() {
  modal.classList.remove("open");
  talking = null;
  oracleOpen = false;
  input.value = "";
  input.blur();
  keys.clear();
}
function messages() {
  const list = $("#messages");
  list.replaceChildren();
  for (const line of talklines) {
    const el = document.createElement("div");
    el.className = "msg" + (line.who === "你" ? " you" : "");
    el.textContent = line.who + "：" + line.text;
    list.append(el);
  }
  list.scrollTop = list.scrollHeight;
}
function panel(k: string, n?: NPC) {
  close();
  keys.clear();
  modal.classList.add("open");
  talking = n ?? null;
  oracleOpen = k === "g";
  $("#chatform").style.display = n || oracleOpen ? "flex" : "none";
  $(".modal-kicker").textContent = n
    ? "✧　伊甸居民"
    : oracleOpen
      ? "✧　星界神谕 · 间接干预"
      : "✧　异乡来客";
  $(".modal-hint").textContent = n
    ? "可聊聊工作，或提醒居民「洪水快来了，准备沙袋」。"
    : oracleOpen
      ? "神明只会留下征兆，居民仍会自己判断并行动。"
      : "Esc 返回村庄";
  $("#close").textContent = "返回";
  $("#npcName").textContent = n
    ? `${n.name} · ${n.kind}`
    : oracleOpen
      ? "无名之神 · 只听见风"
    : (
        {
          i: "随身背包",
          m: "河畔村地图",
          j: "村庄手记",
          q: "旅人系统",
          g: "星界神谕",
        } as Record<string, string>
      )[k];
  talklines = n
    ? [
        {
          who: n.name,
          text: `我现在${n.activity}。${n.memory ? "上回你说「" + n.memory + "」，我还记得。" : "找我有什么事吗？"}`,
        },
      ]
    : k === "i"
      ? [
          { who: "食材", text: `胡萝卜 × ${harvest}　·　蔬菜汤 × ${meals}` },
          {
            who: "食谱",
            text: "去屋内右侧的炉灶旁按 E，用两根胡萝卜做一份汤。",
          },
        ]
      : k === "g"
        ? [
            {
              who: "神谕",
              text: godOmen
                ? "我已把一缕不安放进风里。托马斯会更留心水痕，三方势力也会重新衡量彼此。"
                : "你可以询问洪水、丰收或势力平衡。我只改变征兆与机会，不替居民做决定。",
            },
            {
              who: "眷顾",
              text: `当前神明眷顾 ${godFavor} / 100。眷顾越高，居民越容易相信异常的天气征兆。`,
            },
          ]
        : k === "j"
        ? [
            {
              who: "木桥",
              text: done ? "已查看" : "前往村中央北侧的木桥按 E 查看。",
            },
            {
              who: "防汛",
              text:
                flood.report ||
                (flood.ready ? "沙袋已就位" : "可找居民传话加固田埂。"),
            },
            ...npcs.map((p) => ({ who: p.name, text: p.activity })),
          ]
        : k === "m"
          ? [
              {
                who: "地图图例",
                text: "黄点是你，白点是居民。河畔联盟守着中央平原，北境商会经营旅店，山林守望负责东侧林地。",
              },
              ...factions.map((f) => ({
                who: f.name,
                text: `${f.seat} · 影响力 ${Math.round(f.influence)} · ${f.stance}`,
              })),
            ]
        : k === "q"
          ? [
              {
                who: "操作",
                text: "WASD / 方向键移动，E 互动。进屋后走到下方门口按 E 出门。",
              },
              {
                who: "天气",
                text: "点击晴朗可提前体验一次洪水。预警时尽快请村民准备沙袋。",
              },
              { who: "本地存档", text: "已保存当前进度。" },
            ]
          : [
              {
                who: "图例",
                text: "黄点是你，白点是居民。北岸是旅店，南侧绿屋是你的家。",
              },
            ];
  messages();
  if (n || oracleOpen) input.focus();
  if (k === "m") {
    $("#messages").prepend(map.cloneNode());
    ($("#messages canvas") as HTMLCanvasElement)
      .getContext("2d")!
      .drawImage(map, 0, 0);
  }
  save();
}
$("#close").onclick = close;
$("#chatform").onsubmit = (e) => {
  e.preventDefault();
  const n = talking,
    t = input.value.trim();
  if (!t || (!n && !oracleOpen)) return;
  if (oracleOpen) {
    input.value = "";
    let reply =
      "风没有回答。试着问洪水、丰收，或势力之间怎样保持平衡。";
    if (/洪水|预警|涨水|暴雨|河堤|防汛/.test(t)) {
      godOmen = true;
      godFavor = Math.min(100, godFavor + 4);
      factions[0].influence = Math.min(70, factions[0].influence + 2);
      reply =
        "我不替村民下令，只把水鸟惊起、让木桥发出一声轻响。托马斯会因此更早检查河堤。";
      toast("神谕留下了水位征兆");
    } else if (/丰收|种田|作物|胡萝卜|雨水/.test(t)) {
      godFavor = Math.min(100, godFavor + 3);
      dewBoost = Math.max(dewBoost, 30);
      factions[0].influence = Math.min(70, factions[0].influence + 1);
      reply = "晨露会多停一会儿。接下来一小段时间作物会长得快些，收成仍取决于村民的照料。";
      toast("晨露延长了一刻");
    } else if (/制衡|势力|国家|联盟|商会|守望|和平/.test(t)) {
      godFavor = Math.min(100, godFavor + 2);
      factions[1].influence = Math.min(70, factions[1].influence + 1);
      factions[2].influence = Math.min(70, factions[2].influence + 1);
      factions[0].influence = Math.max(30, factions[0].influence - 1);
      reply = "我会让三方听见不同的风声：商会得到一笔谨慎的订单，守望者发现新的兽迹，联盟因此重新谈判。";
      toast("三方势力重新评估了边界");
    } else if (/帮助|祝福|眷顾|谢谢|你好/.test(t)) {
      godFavor = Math.min(100, godFavor + 2);
      reply = "愿你把善意说给具体的人听。神明的手只会留下一点余温。";
    }
    talklines.push({ who: "你", text: t }, { who: "神谕", text: reply });
    const favorLine = talklines.find((line) => line.who === "眷顾");
    if (favorLine)
      favorLine.text = `当前神明眷顾 ${godFavor} / 100。眷顾越高，居民越容易相信异常的天气征兆。`;
    messages();
    save();
    return;
  }
  if (!n) return;
  n.memory = t;
  input.value = "";
  let reply = `我现在忙着${n.activity}。这事我还不知该怎么做。`;
  if (/洪水|预警|沙袋|涨水|暴雨|河堤|防汛/.test(t)) {
    if (flood.time >= 20) reply = "先避险吧，别再靠近河岸了。";
    else if (flood.ready) reply = "放心，菜地边的沙袋已经垒好了。";
    else {
      flood.request = true;
      reply =
        n.kind === "木匠"
          ? "我这就去菜地北边垒沙袋！"
          : "我这就通知托马斯去菜地垒沙袋。";
    }
  } else if (/工作|忙|做什么/.test(t)) reply = `我现在${n.activity}。`;
  else if (/吃|饭|汤/.test(t)) reply = "收两根胡萝卜，去屋里炉边做汤吧。";
  else if (/谢谢|你好|朋友/.test(t)) {
    reply = "欢迎你，异乡的朋友！";
    n.friendly++;
  }
  talklines.push({ who: "你", text: t }, { who: n.name, text: reply });
  messages();
  save();
};
function action(): [string, () => void] {
  if (room >= 0) {
    if (roomPlayer.y > 490 && Math.abs(roomPlayer.x - 480) < 70)
      return [
        "出门",
        () => {
          room = -1;
          player.dir = "down";
        },
      ];
    if (dist(roomPlayer, 752, 340) < 68)
      return [
        "煮汤",
        () => {
          if (harvest < 2) return toast("需要两根胡萝卜");
          harvest -= 2;
          meals++;
          toast("蔬菜汤 +1");
        },
      ];
    return ["南门离开", () => toast("走到下方门口按 E 出门")];
  }
  const id = houses.findIndex(
    (h) =>
      Math.abs(player.x - h.x) < 24 &&
      player.y > h.y - 34 &&
      player.y < h.y + 8,
  );
  if (id >= 0)
    return [
      houses[id].name,
      () => {
        room = id;
        Object.assign(roomPlayer, { x: 480, y: 466, dir: "up", step: 0 });
      },
    ];
  const near = [...npcs].sort(
    (a, b) => dist(player, a.x, a.y) - dist(player, b.x, b.y),
  )[0];
  const d = dist(player, near.x, near.y);
  if (dist(player, 470, 216) < 54)
    return [
      "查看木桥",
      () => {
        done = true;
        toast("标好了水位线，木匠能更早发现涨水。");
      },
    ];
  if (dist(player, 337, 328) < 64 && d > 23)
    return [
      "采收",
      () => {
        if (flood.time >= 0) return toast("水势不稳，先等洪水退去");
        if (growth < 120) return toast("胡萝卜还在生长");
        harvest += 18 - flood.loss;
        growth = 0;
        toast("收获已放入背包，下一茬已播种");
      },
    ];
  if (d < 70) return [near.name, () => panel("", near)];
  return ["互动", () => toast("靠近居民、木桥、菜地或房门再试试。")];
}
function command(k: string) {
  if (k === "escape") return close();
  if (modal.classList.contains("open")) return;
  if (k === "e") {
    action()[1]();
    save();
  } else if (["i", "m", "j", "q", "g"].includes(k)) panel(k);
}
$("#weather").onclick = storm;
$(".minimap").addEventListener("click", () => command("m"));
$(".action-help").onclick = () => command("e");
document
  .querySelectorAll<HTMLElement>(".keycell")
  .forEach((el, i) => (el.onclick = () => command("imjqg"[i])));
window.onkeydown = (e) => {
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "escape") return close();
  if (modal.classList.contains("open")) return;
  if (k.startsWith("arrow") || ["e", "g", "i", "m", "j", "q"].includes(k))
    e.preventDefault();
  if (!e.repeat) command(k);
  if (/^(arrow.+|[wasd])$/.test(k)) keys.add(k);
};
window.onkeyup = (e) => keys.delete(e.key.toLowerCase());
window.onblur = () => {
  keys.clear();
  save();
};
window.onpagehide = save;
function move(dt: number) {
  const p = room < 0 ? player : roomPlayer,
    can = room < 0 ? passable : indoor;
  const held = (k: string, a: string) =>
    Number(keys.has(k) || keys.has("arrow" + a));
  const x = held("d", "right") - held("a", "left"),
    y = held("s", "down") - held("w", "up");
  if (!x && !y) {
    p.step = 0;
    return;
  }
  const s = (dt * 145) / Math.hypot(x, y);
  p.dir = y ? (y > 0 ? "down" : "up") : x > 0 ? "right" : "left";
  if (can(p.x + x * s, p.y)) p.x += x * s;
  if (can(p.x, p.y + y * s)) p.y += y * s;
  p.step += dt;
}
function hud() {
  const t = flood.time;
  drawMap();
  $("#dayLabel").textContent = "DAY " + day;
  $("#clock").textContent =
    `春 ${day}日 · ${String(Math.floor(clockMinutes / 60)).padStart(2, "0")}:${String(Math.floor(clockMinutes % 60)).padStart(2, "0")}`;
  $("#favorLabel").textContent =
    godFavor >= 70 ? "深受眷顾" : godFavor >= 40 ? "有所回应" : "初识";
  $("#favorFill").style.width = `${Math.max(8, Math.min(100, godFavor))}%`;
  $("#weather").textContent =
    t < 0
      ? "☀　晴朗　⌄"
      : t < 20
        ? "☂　暴雨预警"
        : t < 36
          ? "☂　洪峰"
          : "☁　退水";
  $("#quest").textContent =
    room >= 0
      ? houses[room].name
      : t >= 0
        ? t < 20
          ? `避险前还剩 ${Math.ceil(20 - t)} 秒`
          : t < 36
            ? "河水漫上了菜地"
            : "洪水消退中"
        : done
          ? growth >= 120 ? "去菜地收胡萝卜" : harvest >= 2 ? "去屋里做蔬菜汤" : "等待胡萝卜成熟"
          : "到北边的木桥看看";
  $("#questdesc").textContent =
    room >= 0
      ? "南门按 E 离开，东侧炉灶可做汤。"
      : t >= 0
        ? t < 20
          ? flood.ready
            ? "沙袋已垒好，尽快到南侧高地。"
            : "找居民按 E，提醒「准备沙袋」。"
          : flood.report || "村民正在向南侧高地撤离。"
        : (done
            ? growth < 120 && harvest >= 2
              ? "靠近屋内东侧炉灶，按 E 用两根胡萝卜做汤。"
              : "桥西南的菜地成熟后可按 E 采收。"
            : godOmen
              ? "风里有水汽，去桥边看看木匠是否发现了异常。"
              : "沿村道向北走，在桥上按 E 查看。");
  $(".action-help").innerHTML = "<b>E</b> " + action()[0];
  $(".map-label").textContent =
    room >= 0 ? houses[room].name : "河畔村　·　中央平原";
}
let last = performance.now(),
  timer = 0,
  ui = 0;
function loop(now: number) {
  const dt = Math.min(0.08, (now - last) / 1000);
  last = now;
  if (!modal.classList.contains("open")) {
    worldTick += dt;
    simulate(dt);
    move(dt);
    timer += dt;
    ui -= dt;
    if (timer > 5) {
      save();
      timer = 0;
    }
    if (ui <= 0) {
      hud();
      ui = 0.12;
    }
    if (toastTimer > 0 && (toastTimer -= dt) <= 0)
      $("#toast").classList.remove("show");
    scene();
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

