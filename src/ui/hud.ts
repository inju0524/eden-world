import { FACTIONS, SETTLEMENT_MAP, SETTLEMENTS, DISASTER_DEFS } from "../data/content";
import { MAP_H, MAP_W } from "../sim/types";
import { TILE_ID } from "../sim/worldgen";
import { caravanPosition, type GameEngine } from "../sim/engine";
import {
  ALERT_LABELS,
  ITEM_METAS,
  SEASON_LABELS,
  WEATHER_GLYPHS,
  WEATHER_LABELS,
  disasterPhaseDesc,
  disasterPhaseTitle,
  escapeHtml,
  factionShort,
  hourLabel,
  settlementName,
} from "./format";
import { getUsableInteraction } from "./interactions";

export interface HudUpdateOptions {
  godBadge: string;
  godBadgeTitle: string;
  godOnline: boolean;
  paused: boolean;
  uiBlocked: boolean;
  started: boolean;
  zoom: number;
}

export const MINIMAP_COLORS: Record<number, string> = {
  [TILE_ID.GRASS]: "#6f9c55",
  [TILE_ID.GRASS2]: "#689450",
  [TILE_ID.GRASS3]: "#76a35a",
  [TILE_ID.FLOWERS]: "#8aa85f",
  [TILE_ID.FOREST]: "#44703f",
  [TILE_ID.DARK_GRASS]: "#547d49",
  [TILE_ID.DRY]: "#b3a35f",
  [TILE_ID.DIRT]: "#a58a5c",
  [TILE_ID.ROAD]: "#c2a878",
  [TILE_ID.PLAZA]: "#b7a27f",
  [TILE_ID.COBBLE]: "#9d978c",
  [TILE_ID.SAND]: "#d6c28e",
  [TILE_ID.WATER0]: "#4f83a6",
  [TILE_ID.WATER1]: "#4a7da0",
  [TILE_ID.WATER2]: "#5489ad",
  [TILE_ID.WATER3]: "#4d81a4",
  [TILE_ID.MARSH]: "#5b7f66",
  [TILE_ID.ROCK]: "#8d8a82",
  [TILE_ID.ROCK_DARK]: "#73716b",
  [TILE_ID.MOUNTAIN]: "#a3a3a8",
  [TILE_ID.PASS]: "#b0aa9d",
  [TILE_ID.SNOW]: "#e3e8ec",
  [TILE_ID.WOOD]: "#b58a58",
  [TILE_ID.TILE_FLOOR]: "#b9a58d",
  [TILE_ID.STONE]: "#96918a",
  [TILE_ID.EARTH]: "#9c7e57",
  [TILE_ID.BRIDGE]: "#8a6740",
  [TILE_ID.MUD]: "#7d6b52",
  [TILE_ID.FARM]: "#8f6b43",
  [TILE_ID.SCORCH]: "#3f332c",
  [TILE_ID.CRACK]: "#b59c6b",
  [TILE_ID.SNOW_GRASS]: "#cdd8d2",
};

export class Hud {
  private root = el("hud");
  private seasonEl = el("hud-season");
  private dayEl = el("hud-day");
  private timeEl = el("hud-time");
  private weatherEl = el("hud-weather");
  private settlementEl = el("hud-settlement");
  private factionEl = el("hud-faction");
  private saveEl = el("hud-save-status");

  private disasterEl = el("hud-disaster");
  private disasterTitle = el("disaster-title");
  private disasterTimer = el("disaster-timer");
  private disasterDesc = el("disaster-desc");
  private disasterProgress = el("disaster-progress");
  private disasterMeta = el("disaster-meta");

  private authorityFill = el("hud-authority-fill");
  private authorityText = el("hud-authority-text");
  private favorText = el("hud-favor-text");
  private godBadge = el("hud-god-badge");

  private minimap = el("minimap") as HTMLCanvasElement;
  private minimapCtx: CanvasRenderingContext2D;
  private minimapBase: HTMLCanvasElement | null = null;
  private minimapSettlement = el("minimap-settlement");
  private minimapFrame = 0;

  private staminaFill = el("hud-stamina-fill");
  private staminaText = el("hud-stamina-text");
  private quickItems = el("hud-quick-items");

  private hintText = el("hud-hint-text");
  private promptEl = el("hud-prompt");
  private promptText = el("hud-prompt-text");
  private pauseBadge = el("hud-pause-badge");
  private zoomOutBtn = el("zoom-out") as HTMLButtonElement;
  private zoomInBtn = el("zoom-in") as HTMLButtonElement;
  private zoomValueEl = el("zoom-value") as HTMLButtonElement;

  private toastsEl = el("toasts");
  private announceEl = el("announce");
  private announceTimer = 0;

  private lastDisasterHtml = "";
  private lastHint = "";
  private lastPrompt = "";
  private lastQuickSig = "";
  private lastMinimapKey = "";

  constructor(private onAction: (action: string) => void) {
    this.minimapCtx = this.minimap.getContext("2d")!;
    // 右侧按钮跟随资源卡与小地图自然排布，避免小地图盖住按钮
    const topRight = document.getElementById("hud-top-right");
    const rightButtons = document.getElementById("hud-right-buttons");
    if (topRight && rightButtons) topRight.appendChild(rightButtons);
    this.root.querySelectorAll<HTMLButtonElement>(".hud-btn").forEach((btn) => {
      btn.addEventListener("click", () => this.onAction(btn.dataset.action ?? ""));
    });
    const minimapWrap = el("minimap-wrap");
    minimapWrap.addEventListener("click", () => this.onAction("map"));
    const zoomControl = el("zoom-control");
    zoomControl.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
      if (btn) this.onAction(btn.dataset.action ?? "");
    });
  }

  show(): void {
    this.root.classList.remove("hidden");
  }

  hide(): void {
    this.root.classList.add("hidden");
  }

  setSaveStatus(text: string): void {
    this.saveEl.textContent = text;
  }

  toast(text: string, tone: "info" | "good" | "warn" | "bad" | "god" = "info"): void {
    if (!text) return;
    const div = document.createElement("div");
    div.className = `toast tone-${tone}`;
    div.textContent = text;
    this.toastsEl.appendChild(div);
    while (this.toastsEl.children.length > 5) {
      this.toastsEl.firstElementChild?.remove();
    }
    window.setTimeout(() => {
      div.classList.add("leaving");
      window.setTimeout(() => div.remove(), 340);
    }, 4400);
  }

  announce(title: string, subtitle = "", durationMs = 4200): void {
    this.announceEl.innerHTML = `${escapeHtml(title)}${subtitle ? `<small>${escapeHtml(subtitle)}</small>` : ""}`;
    this.announceEl.classList.remove("hidden");
    if (this.announceTimer) window.clearTimeout(this.announceTimer);
    this.announceTimer = window.setTimeout(() => {
      this.announceEl.classList.add("hidden");
    }, durationMs);
  }

  update(engine: GameEngine, opts: HudUpdateOptions): void {
    if (!opts.started) return;
    const st = engine.state;

    // 日期时间
    const season = SEASON_LABELS[engine.season] ?? "春";
    this.seasonEl.textContent = season;
    this.seasonEl.className = `season-chip season-${engine.season}`;
    this.dayEl.textContent = `第 ${engine.day} 日`;
    this.timeEl.textContent = hourLabel(engine.minuteOfDay);
    const weatherLabel = WEATHER_LABELS[st.weather.kind] ?? st.weather.kind;
    if (this.weatherEl.textContent !== `${WEATHER_GLYPHS[st.weather.kind] ?? ""} ${weatherLabel}`) {
      this.weatherEl.textContent = `${WEATHER_GLYPHS[st.weather.kind] ?? ""} ${weatherLabel}`;
    }

    // 所在聚落
    const sid = engine.currentSettlementForUi();
    const sbase = SETTLEMENT_MAP[sid];
    const sname = sbase?.name ?? "荒野";
    if (this.settlementEl.textContent !== sname) this.settlementEl.textContent = sname;
    const sst = st.settlements[sid];
    const faction = sbase ? FACTIONS[sbase.factionId] : null;
    if (faction) {
      if (this.factionEl.textContent !== faction.shortName) this.factionEl.textContent = faction.shortName;
      const cls = `faction-tag faction-${faction.id}`;
      if (this.factionEl.className !== cls) this.factionEl.className = cls;
    }
    void sst;

    // 神力资源
    const god = st.god;
    const authPct = Math.max(0, Math.min(100, (god.authority / god.maxAuthority) * 100));
    this.authorityFill.style.width = `${authPct.toFixed(1)}%`;
    this.authorityText.textContent = `${Math.round(god.authority)}/${god.maxAuthority}`;
    this.favorText.textContent = `眷顾 ${Math.round(god.favor)}`;
    const badgeLabel = opts.godOnline ? "AI 已连接" : "离线规则";
    if (this.godBadge.textContent !== badgeLabel) this.godBadge.textContent = badgeLabel;
    const badgeCls = `badge ${opts.godOnline ? "online" : "offline"}`;
    if (this.godBadge.className !== badgeCls) this.godBadge.className = badgeCls;
    this.godBadge.title = opts.godBadgeTitle;

    // 体力与快捷物品
    const p = st.player;
    const stamPct = Math.max(0, Math.min(100, (p.stamina / p.maxStamina) * 100));
    this.staminaFill.style.width = `${stamPct.toFixed(1)}%`;
    this.staminaText.textContent = `${Math.round(p.stamina)}`;
    const quickParts = ITEM_METAS.filter((m) => m.quick).map((m) => `${m.icon}${p.inventory[m.key]}`);
    const quickSig = quickParts.join("|");
    if (quickSig !== this.lastQuickSig) {
      this.lastQuickSig = quickSig;
      this.quickItems.innerHTML = ITEM_METAS.filter((m) => m.quick)
        .map((m) => `<span class="quick-item" title="${escapeHtml(m.name)}">${m.icon} ${p.inventory[m.key]}</span>`)
        .join("");
    }

    // 灾害横幅
    this.updateDisasterBanner(engine, sid);

    // 小地图（约 4Hz）
    this.minimapFrame++;
    if (this.minimapFrame % 3 === 0) this.drawMinimap(engine, sid);

    // 交互提示
    const info = opts.uiBlocked || opts.paused ? null : getUsableInteraction(engine);
    const promptStr = info ? info.label : "";
    if (promptStr !== this.lastPrompt) {
      this.lastPrompt = promptStr;
      if (promptStr) {
        this.promptText.textContent = promptStr;
        this.promptEl.classList.remove("hidden");
      } else {
        this.promptEl.classList.add("hidden");
      }
    }

    // 暂停标记
    this.pauseBadge.classList.toggle("hidden", !(opts.paused && !opts.uiBlocked));

    // 镜头缩放百分比
    const zoomText = `${Math.round(opts.zoom * 100)}%`;
    if (this.zoomValueEl.textContent !== zoomText) this.zoomValueEl.textContent = zoomText;
    this.zoomOutBtn.disabled = opts.zoom <= 1.001;
    this.zoomInBtn.disabled = opts.zoom >= 2.999;

    // 左下提示
    const hint = this.computeHint(engine, sid, opts.uiBlocked);
    if (hint !== this.lastHint) {
      this.lastHint = hint;
      this.hintText.textContent = hint;
    }
  }

  private computeHint(engine: GameEngine, sid: string, uiBlocked: boolean): string {
    if (uiBlocked) return "面板打开时世界会放慢/暂停。按 Esc 关闭面板后再行动。";
    const info = engine.activeDisasterForUi();
    if (info) {
      const d = info.plan;
      if (d.phase === "precursor") {
        return `${settlementName(d.targetSettlementId)}最近有些反常的迹象：找村民聊聊，把你看到的告诉他们；按 J 看告示牌上的防备。`;
      }
      if (d.phase === "warning") {
        const def = DISASTER_DEFS[d.type];
        return `${def.name}预警！提醒还半信半疑的村民，到告示牌按 J 认领防备任务，或直接去工地 E 搭把手。`;
      }
      if (d.phase === "impact") {
        return `${DISASTER_DEFS[d.type].name}正在肆虐——先远离危险地带，保护自己；房屋会剖开显示，可进屋暂避。`;
      }
      if (d.phase === "recede") return "灾势渐退，别急着松劲：等水/火/风彻底退去后，帮着清淤与修补。";
      if (d.phase === "recovery") return "灾后恢复开始了：按 J 看恢复任务，走到任务点按 E 搭把手，让日子尽快回来。";
    }
    if (engine.day <= 11) {
      return "靠近村民按 E 打字聊天；按 G 打开星界终端向无名之神祈求间接帮助；按 J 看任务板。";
    }
    const proj = engine.state.projects[0];
    if (proj && proj.active && proj.stage < proj.totalStages && engine.day <= 16) {
      return "河畔新居还在施工：去工地按 E 添把力，或请木匠托马斯牵头，完工后你在这儿就有家。";
    }
    const tips = [
      "按 M 看大陆舆图：三国六聚落被森林、河流与山脉隔开，商队沿官道往返。",
      "和村民的每句话都会被记住，也会改变他们的决定：多聊、多提醒、多帮忙。",
      "家门口的小田能种胡萝卜；家里的炉灶能把胡萝卜熬成恢复体力的蔬菜汤。",
      "野外有野兽与魔兽：不必硬拼，靠近按 E 吓退即可；夜里别走太深。",
      "神明只能间接拨动天机：托梦、异象、旧物回响……但不能直接出手，也不能让凡人确认神迹。",
    ];
    void sid;
    return tips[engine.day % tips.length];
  }

  private updateDisasterBanner(engine: GameEngine, playerSid: string): void {
    const info = engine.activeDisasterForUi();
    let html = "";
    let cls = "";
    if (info) {
      const d = info.plan;
      const def = DISASTER_DEFS[d.type];
      const sname = settlementName(d.targetSettlementId);
      const prepPct = info.prepTotal > 0 ? Math.min(100, (info.prepDone / info.prepTotal) * 100) : 0;
      if (d.phase === "precursor") {
        if (!info.precursorActive) {
          html = "";
        } else {
          // 信息隔离：前兆阶段不直接暴露灾害类型，距离太远也看不到横幅
          const center = SETTLEMENT_MAP[d.targetSettlementId];
          const px = engine.state.player.x;
          const py = engine.state.player.y;
          const distTiles = Math.hypot(px - center.cx * 32, py - center.cy * 32) / 32;
          if (distTiles > 60) {
            html = "";
          } else {
            cls = "disaster-banner phase-precursor";
            html = `
              <div class="disaster-top"><span>${escapeHtml(sname)}一带有些异动</span><span id="disaster-timer">距天色明朗约 ${escapeHtml(info.phaseEndLabel)}</span></div>
              <div id="disaster-desc">风物、鸟兽与长辈的说法透着古怪，像要变天。向村民打听，或把你看到的告诉他们——相信的人多了，准备才会开始。</div>
              <div class="bar"><div class="bar-fill" style="width:${d.prepTarget > 0 ? prepPct : 0}%"></div></div>
              <div id="disaster-meta"><span>前兆 · 尚未酿成灾祸</span><span>${d.prepTarget > 0 ? `自发防备 ${info.prepDone}/${info.prepTotal}` : "多和村民聊聊"}</span></div>
            `;
          }
        }
      } else {
        cls = `disaster-banner phase-${d.phase}`;
        const title = `${disasterPhaseTitle(d.type, d.phase)} · ${sname}`;
        const timer = d.phase === "impact" ? "灾害持续中" : `距下一阶段 ${info.phaseEndLabel}`;
        const desc = disasterPhaseDesc(d.type, d.phase);
        html = `
          <div class="disaster-top"><span>${escapeHtml(title)}</span><span id="disaster-timer">${escapeHtml(timer)}</span></div>
          <div id="disaster-desc">${escapeHtml(desc)}</div>
          <div class="bar"><div class="bar-fill" style="width:${prepPct.toFixed(1)}%"></div></div>
          <div id="disaster-meta"><span>聚落：${escapeHtml(sname)}（${escapeHtml(factionShort(SETTLEMENT_MAP[d.targetSettlementId].factionId))}）</span><span>防备完成 ${info.prepDone}/${info.prepTotal}</span></div>
        `;
      }
    }
    if (playerSid && info && info.plan.phase !== "precursor" && info.plan.targetSettlementId !== playerSid) {
      // 在别处时横幅仍显示，但提示一下不是本地
    }
    if (html) {
      if (html !== this.lastDisasterHtml) {
        this.lastDisasterHtml = html;
        this.disasterEl.innerHTML = html;
      }
      if (this.disasterEl.className !== cls) this.disasterEl.className = cls;
      this.disasterEl.classList.remove("hidden");
    } else {
      if (this.lastDisasterHtml !== "") {
        this.lastDisasterHtml = "";
        this.disasterEl.innerHTML = "";
      }
      this.disasterEl.classList.add("hidden");
    }
  }

  private buildMinimapBase(engine: GameEngine): void {
    const c = document.createElement("canvas");
    c.width = MAP_W;
    c.height = MAP_H;
    const ctx = c.getContext("2d")!;
    const tiles = engine.world.tiles;
    const img = ctx.createImageData(MAP_W, MAP_H);
    for (let i = 0; i < MAP_W * MAP_H; i++) {
      const id = tiles[i] ?? 0;
      const hex = MINIMAP_COLORS[id] ?? "#6f9c55";
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = g;
      img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    // 建筑色块
    for (const b of engine.world.buildings) {
      ctx.fillStyle = b.isProject ? "#e0c27a" : "#7c5a3c";
      ctx.fillRect(b.x + 1, b.y + 1, Math.max(2, b.w - 2), Math.max(2, b.h - 2));
    }
    this.minimapBase = c;
  }

  private drawMinimap(engine: GameEngine, playerSid: string): void {
    if (!this.minimapBase) this.buildMinimapBase(engine);
    const base = this.minimapBase;
    if (!base) return;
    const ctx = this.minimapCtx;
    const W = this.minimap.width;
    const H = this.minimap.height;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(base, 0, 0, W, H);
    const sx = W / MAP_W;
    const sy = H / MAP_H;
    const st = engine.state;
    const time = performance.now();

    // 聚落与势力
    for (const s of SETTLEMENTS) {
      const f = FACTIONS[s.factionId];
      const x = s.cx * sx;
      const y = s.cy * sy;
      ctx.beginPath();
      ctx.arc(x, y, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = "#1c2418";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = f.color;
      ctx.fill();
      ctx.strokeStyle = "#fff6dd";
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // 商队
    for (const c of st.caravans) {
      const route = engine.world.routes[c.routeId];
      if (!route) continue;
      const prog = c.direction === 1 ? c.progress : 1 - c.progress;
      const pos = caravanPosition(route, prog);
      ctx.fillStyle = "#ffd76e";
      ctx.fillRect(Math.round((pos.x / 32) * sx) - 1, Math.round((pos.y / 32) * sy) - 1, 2, 2);
    }

    // 活跃灾害标记（前兆阶段不显示具体位置，避免剧透）
    const d = st.disaster;
    if (d && d.phase !== "done" && d.phase !== "precursor") {
      const sc = SETTLEMENT_MAP[d.targetSettlementId];
      const x = sc.cx * sx;
      const y = sc.cy * sy;
      const pulse = 4 + Math.sin(time * 5) * 2;
      ctx.beginPath();
      ctx.arc(x, y, pulse + 2, 0, Math.PI * 2);
      ctx.strokeStyle = d.phase === "recovery" ? "#9fd07c" : d.phase === "warning" ? "#ffd36b" : "#ff7d55";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = "bold 9px sans-serif";
      ctx.fillText("!", x - 2, y - 6);
    }

    // 玩家
    const px = (st.player.x / 32) * sx;
    const py = (st.player.y / 32) * sy;
    const blink = 0.55 + 0.45 * Math.sin(time * 6);
    ctx.beginPath();
    ctx.arc(px, py, 2.4 + blink * 1.2, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 250, 220, 0.35)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px, py, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = "#fffbe8";
    ctx.fill();
    ctx.strokeStyle = "#2b2216";
    ctx.lineWidth = 1;
    ctx.stroke();

    const label = settlementName(playerSid);
    const key = `${label}|${Math.round(px)}|${Math.round(py)}`;
    if (key !== this.lastMinimapKey) {
      this.lastMinimapKey = key;
      this.minimapSettlement.textContent = `${label} · 点击看舆图`;
    }
  }
}

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`缺少 #${id}`);
  return node;
}

export function alertLabel(alertness: number): { label: string; cls: "low" | "mid" | "high" } {
  for (const a of ALERT_LABELS) {
    if (alertness < a.max) return { label: a.label, cls: a.cls as "low" | "mid" | "high" };
  }
  return { label: "天机将显", cls: "high" };
}