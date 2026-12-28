import { FACTIONS, FACTION_ORDER, SETTLEMENTS, SETTLEMENT_MAP } from "../data/content";
import { caravanPosition, type GameEngine } from "../sim/engine";
import { computeDominance } from "../sim/godRules";
import type { FactionId, FactionState, SettlementId } from "../sim/types";
import { MAP_H, MAP_W } from "../sim/types";
import { escapeHtml, factionColor, factionName, factionShort, settlementName } from "./format";
import { MINIMAP_COLORS } from "./hud";
import type { ModalHost } from "./modal";

export interface MapPanelOptions {
  engine: GameEngine;
  modalHost: ModalHost;
}

const SCALE = 2; // 每格 2 像素 → 640×416
const METRIC_LABELS: [keyof FactionState["metrics"], string][] = [
  ["food", "粮"],
  ["treasury", "财"],
  ["materials", "材"],
  ["infrastructure", "基"],
  ["morale", "势"],
  ["military", "军"],
  ["diplomacy", "交"],
];

let baseCanvas: HTMLCanvasElement | null = null;
let baseForTiles: Uint8Array | null = null;

function getBase(engine: GameEngine): HTMLCanvasElement {
  if (baseCanvas && baseForTiles === engine.world.tiles) return baseCanvas;
  const c = document.createElement("canvas");
  c.width = MAP_W * SCALE;
  c.height = MAP_H * SCALE;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  const tiles = engine.world.tiles;
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const id = tiles[y * MAP_W + x] ?? 0;
      ctx.fillStyle = MINIMAP_COLORS[id] ?? "#6f9c55";
      ctx.fillRect(x * SCALE, y * SCALE, SCALE, SCALE);
    }
  }
  // 建筑群色块
  for (const b of engine.world.buildings) {
    ctx.fillStyle = b.isProject ? "#f0d48a" : "#5b3a24";
    ctx.fillRect(b.x * SCALE, b.y * SCALE, Math.max(3, b.w * SCALE), Math.max(3, b.h * SCALE));
  }
  baseCanvas = c;
  baseForTiles = tiles;
  return c;
}

export function openMapPanel(opts: MapPanelOptions): void {
  const { engine, modalHost } = opts;
  let selectedSid: SettlementId | null = engine.currentSettlementForUi();
  let hoverSid: SettlementId | null = null;

  const card = document.createElement("div");
  card.className = "map-card";
  card.innerHTML = `
    <div class="panel-head">
      <h2>大陆舆图</h2>
      <span class="head-sub">三国六聚落 · 山河相隔 · 商路与制衡</span>
      <span class="spacer"></span>
      <button class="modal-close" data-role="close" title="关闭（Esc）">✕</button>
    </div>
    <div class="panel-body" style="display:flex;flex-direction:column;min-height:0">
      <div class="map-layout">
        <div>
          <div class="map-canvas-wrap">
            <canvas id="map-canvas" width="${MAP_W * SCALE}" height="${MAP_H * SCALE}"></canvas>
          </div>
          <div class="map-legend">
            ${SETTLEMENTS.map((s) => {
              const f = FACTIONS[s.factionId];
              return `<span><i class="legend-dot" style="background:${f.color}"></i>${escapeHtml(s.name)}（${escapeHtml(f.shortName)}）</span>`;
            }).join("")}
            <span><i class="legend-dot" style="background:#fffbe8;border:1px solid #2b2216"></i>你的位置</span>
            <span><i class="legend-dot" style="background:#ffd76e"></i>商队</span>
            <span data-role="hover" style="margin-left:auto;color:#4a3320;font-weight:600"></span>
          </div>
          <div class="field-hint" style="margin-top:6px">商队沿官道往返三国；森林、银脉河与灰脊山脉把各聚落隔开，赶路要备足体力。悬停或点击右侧聚落可在地图上高亮。</div>
        </div>
        <div class="map-side" data-role="side"></div>
      </div>
    </div>
  `;
  const closeBtn = card.querySelector('[data-role="close"]')!;
  closeBtn.addEventListener("click", () => modalHost.close("map"));
  const canvas = card.querySelector<HTMLCanvasElement>("#map-canvas")!;
  const ctx = canvas.getContext("2d")!;
  const side = card.querySelector<HTMLElement>('[data-role="side"]')!;
  const hoverEl = card.querySelector<HTMLElement>('[data-role="hover"]')!;

  const hitSettlement = (clientX: number, clientY: number): SettlementId | null => {
    const rect = canvas.getBoundingClientRect();
    const tx = ((clientX - rect.left) / rect.width) * MAP_W;
    const ty = ((clientY - rect.top) / rect.height) * MAP_H;
    let best: SettlementId | null = null;
    let bestDist = 13;
    for (const s of SETTLEMENTS) {
      const d = Math.hypot(s.cx - tx, s.cy - ty);
      if (d < bestDist) {
        bestDist = d;
        best = s.id;
      }
    }
    return best;
  };
  canvas.addEventListener("mousemove", (e) => {
    hoverSid = hitSettlement(e.clientX, e.clientY);
    hoverEl.textContent = hoverSid ? `指向：${settlementName(hoverSid)}（${factionName(SETTLEMENT_MAP[hoverSid].factionId)}）` : "";
  });
  canvas.addEventListener("mouseleave", () => {
    hoverSid = null;
    hoverEl.textContent = "";
  });
  canvas.addEventListener("click", (e) => {
    const hit = hitSettlement(e.clientX, e.clientY);
    if (hit) {
      selectedSid = hit;
      draw();
    }
  });

  const draw = (): void => {
    const base = getBase(engine);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(base, 0, 0);
    const st = engine.state;
    const time = performance.now();

    // 势力光晕
    for (const s of SETTLEMENTS) {
      const f = FACTIONS[s.factionId];
      const x = s.cx * SCALE;
      const y = s.cy * SCALE;
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = f.color;
      ctx.beginPath();
      ctx.arc(x, y, 36, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 商队
    for (const c of st.caravans) {
      const route = engine.world.routes[c.routeId];
      if (!route) continue;
      const prog = c.direction === 1 ? c.progress : 1 - c.progress;
      const pos = caravanPosition(route, prog);
      const x = (pos.x / 32) * SCALE;
      const y = (pos.y / 32) * SCALE;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(60,40,16,0.75)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = "#ffd76e";
      ctx.fill();
    }

    // 聚落图标与名称
    for (const s of SETTLEMENTS) {
      const f = FACTIONS[s.factionId];
      const x = s.cx * SCALE;
      const y = s.cy * SCALE;
      const isSel = s.id === selectedSid || s.id === hoverSid;
      if (isSel) {
        const r = 12 + Math.sin(time * 4) * 2;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.strokeStyle = "#fff3c4";
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(22,20,14,0.85)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = f.color;
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = "#fff6dd";
      ctx.stroke();

      // 名称牌
      const label = s.name;
      ctx.font = "600 12px 'Noto Serif SC', 'Songti SC', serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const w = ctx.measureText(label).width + 10;
      const ly = y - 17;
      ctx.fillStyle = "rgba(33,24,14,0.82)";
      roundRect(ctx, x - w / 2, ly - 9, w, 17, 5);
      ctx.fill();
      ctx.fillStyle = isSel ? "#ffe6a8" : "#f7edd8";
      ctx.fillText(label, x, ly + 0.5);
    }

    // 活跃灾害（前兆阶段不剧透）
    const d = st.disaster;
    if (d && d.phase !== "done" && d.phase !== "precursor") {
      const sc = SETTLEMENT_MAP[d.targetSettlementId];
      const x = sc.cx * SCALE;
      const y = sc.cy * SCALE;
      const pulse = 14 + Math.sin(time * 5) * 4;
      ctx.beginPath();
      ctx.arc(x, y, pulse, 0, Math.PI * 2);
      ctx.strokeStyle = d.phase === "recovery" ? "#a6e07e" : d.phase === "warning" ? "#ffd36b" : "#ff7a52";
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = "700 14px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("!", x, y - 26);
    }

    // 玩家
    const px = (st.player.x / 32) * SCALE;
    const py = (st.player.y / 32) * SCALE;
    const pulse = 5 + Math.sin(time * 6) * 2.2;
    ctx.beginPath();
    ctx.arc(px, py, pulse + 3, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 250, 220, 0.35)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px, py, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = "#fffbe8";
    ctx.fill();
    ctx.strokeStyle = "#2b2216";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.font = "700 11px 'Noto Sans SC', sans-serif";
    ctx.fillStyle = "#fffbe8";
    ctx.strokeStyle = "rgba(30,22,12,0.9)";
    ctx.lineWidth = 3;
    ctx.strokeText("你", px, py - 11);
    ctx.fillText("你", px, py - 11);
  };

  const renderSide = (): void => {
    const st = engine.state;
    const dom = computeDominance(st);
    const shareMap = new Map<FactionId, number>(dom.list.map((x) => [x.id, x.share]));
    const factionCards = FACTION_ORDER.map((id) => {
      const f = FACTIONS[id];
      const fs = st.factions[id];
      const share = Math.round((shareMap.get(id) ?? 0) * 100);
      const metrics = METRIC_LABELS.map(([k, label]) => {
        const v = Math.round(fs.metrics[k]);
        return `<div class="metric"><span class="m-name">${label}</span><span class="m-bar"><div style="width:${Math.max(2, Math.min(100, v))}%;background:${f.color}"></div></span><span class="m-val">${v}</span></div>`;
      }).join("");
      return `
        <div class="faction-card">
          <div class="faction-head"><span class="faction-color" style="background:${f.color}"></span>${escapeHtml(f.name)}<span class="faction-share">${share}% 国力</span></div>
          <div class="faction-role">${escapeHtml(f.role)} · ${escapeHtml(f.blurb)}</div>
          <div class="metric-grid">${metrics}</div>
        </div>`;
    }).join("");

    const pairs: [FactionId, FactionId][] = [
      ["league", "guild"],
      ["guild", "watch"],
      ["league", "watch"],
    ];
    const relationRows = pairs
      .map(([a, b]) => {
        const key = [a, b].sort().join("|");
        const rel = st.relations[key];
        if (!rel) return "";
        return `<div class="relation-row"><span><b>${escapeHtml(factionShort(a))}</b> ↔ <b>${escapeHtml(factionShort(b))}</b></span><span>信任 ${Math.round(rel.trust)} · 贸易 ${Math.round(rel.trade)} · 摩擦 ${Math.round(rel.tension)}</span></div>`;
      })
      .join("");
    const treatyRows = st.treaties.length
      ? st.treaties
          .slice(-6)
          .reverse()
          .map((t) => `<div class="treaty-row">${escapeHtml(t.note)}${t.untilDay ? `（至第 ${t.untilDay} 日）` : ""}</div>`)
          .join("")
      : `<div class="empty-note" style="padding:8px">目前没有成文盟约；三国靠贸易与互相提防维持着脆弱的平衡。</div>`;

    const settlementRows = SETTLEMENTS.map((s) => {
      const f = FACTIONS[s.factionId];
      const sst = st.settlements[s.id];
      const d = st.disaster;
      const mark = d && d.phase !== "done" && d.phase !== "precursor" && d.targetSettlementId === s.id ? " · ⚠" : "";
      return `<div class="settlement-row" data-sid="${s.id}" style="${s.id === selectedSid ? "border-color:#8a6238;background:rgba(255,248,230,0.95)" : ""}">
        <span><b style="color:${f.color}">●</b> <b>${escapeHtml(s.name)}</b> <span style="color:#8a7353">· ${escapeHtml(f.shortName)} · ${escapeHtml(s.regionName)}${mark}</span></span>
        <span>繁荣 ${Math.round(sst.prosperity)}</span>
      </div>`;
    }).join("");

    const domDiff = dom.topRatio > 0 && dom.bottomRatio > 0 ? dom.topRatio / dom.bottomRatio : 1;
    const balanceNote =
      domDiff >= 1.45
        ? `<span style="color:#8a4a25">${escapeHtml(factionShort(dom.top.id))}明显领先（${Math.round(dom.top.share * 100)}%），另两国正在提防与靠拢。</span>`
        : "三国国力大致均衡，谁也吞不下谁。";

    side.innerHTML = `
      <div class="journal-summary" style="margin-bottom:0">${balanceNote}</div>
      ${factionCards}
      <div class="map-section-title">外交与制衡</div>
      <div style="display:flex;flex-direction:column;gap:5px">${relationRows}</div>
      ${treatyRows}
      <div class="map-section-title">六聚落</div>
      <div style="display:flex;flex-direction:column;gap:5px">${settlementRows}</div>
      <div class="field-hint" style="margin-top:2px">国家强盛会引来邻国戒心与制衡；饥荒、灾后困顿则会让国力暂时下滑。神明只能在暗处助推平衡，不能偏袒某一国把别国按死。</div>
    `;
    side.querySelectorAll<HTMLElement>(".settlement-row").forEach((row) => {
      row.addEventListener("click", () => {
        const sid = row.dataset.sid as SettlementId | undefined;
        if (sid) {
          selectedSid = sid;
          draw();
        }
      });
    });
  };

  renderSide();
  draw();
  let timer = 0;
  let lastSideTick = Math.floor(performance.now() / 900);
  modalHost.open("map", card, {
    dismissible: true,
    onClose: () => {
      if (timer) window.clearInterval(timer);
      timer = 0;
    },
    refresh: (): void => {
      renderSide();
    },
  });
  timer = window.setInterval(() => {
    if (!modalHost.isOpen("map")) return;
    draw();
    const tick = Math.floor(performance.now() / 900);
    if (tick !== lastSideTick) {
      lastSideTick = tick;
      renderSide();
    }
  }, 180);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function factionColorOf(id: FactionId): string {
  return factionColor(id);
}