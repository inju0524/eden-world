import { DISASTER_DEFS, FACTIONS, SETTLEMENT_MAP } from "../data/content";
import type { GameEngine } from "../sim/engine";
import type { SettlementId, Task } from "../sim/types";
import { disasterPhaseTitle, escapeHtml, factionShort, hourLabel, roleLabel, settlementName } from "./format";
import type { ModalHost } from "./modal";

export interface JournalOptions {
  engine: GameEngine;
  modalHost: ModalHost;
  settlementId?: SettlementId;
  initialTab?: "tasks" | "residents" | "chronicle";
}

type JournalTab = "tasks" | "residents" | "chronicle";

export function openJournal(opts: JournalOptions): void {
  const { engine, modalHost } = opts;
  let tab: JournalTab = opts.initialTab ?? "tasks";
  let currentSid: SettlementId = opts.settlementId ?? engine.currentSettlementForUi();

  const card = document.createElement("div");
  card.className = "journal-card";
  card.innerHTML = `
    <div class="panel-head">
      <h2>手记</h2>
      <span class="head-sub" data-role="sub"></span>
      <span class="spacer"></span>
      <button class="modal-close" data-role="close" title="关闭（Esc）">✕</button>
    </div>
    <div class="panel-body">
      <div class="tabs" data-role="tabs">
        <button class="tab" data-tab="tasks">任务板</button>
        <button class="tab" data-tab="residents">居民</button>
        <button class="tab" data-tab="chronicle">世界纪事</button>
      </div>
      <div data-role="body"></div>
    </div>
  `;
  const subEl = card.querySelector<HTMLElement>('[data-role="sub"]')!;
  const bodyEl = card.querySelector<HTMLElement>('[data-role="body"]')!;
  const tabsEl = card.querySelector<HTMLElement>('[data-role="tabs"]')!;

  const renderTabs = (): void => {
    tabsEl.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
  };

  const render = (): void => {
    renderTabs();
    const sid = currentSid;
    const base = SETTLEMENT_MAP[sid];
    const f = FACTIONS[base.factionId];
    subEl.textContent = `${base.name} · ${f.name}${opts.settlementId && engine.currentSettlementForUi() !== sid ? " · 告示牌" : ""}`;
    if (tab === "tasks") {
      bodyEl.innerHTML = renderTasksTab(engine, sid);
    } else if (tab === "residents") {
      bodyEl.innerHTML = renderResidentsTab(engine, sid);
    } else {
      bodyEl.innerHTML = renderChronicleTab(engine);
    }
  };

  tabsEl.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".tab");
    if (!btn?.dataset.tab) return;
    tab = btn.dataset.tab as JournalTab;
    render();
  });
  card.querySelector('[data-role="close"]')?.addEventListener("click", () => modalHost.close("journal"));

  render();
  modalHost.open("journal", card, {
    dismissible: true,
    onClose: () => {
      /* 无需清理 */
    },
    refresh: () => {
      if (modalHost.isOpen("journal")) render();
    },
  });
}

function renderSummary(engine: GameEngine, sid: SettlementId): string {
  const st = engine.state;
  const s = st.settlements[sid];
  const base = SETTLEMENT_MAP[sid];
  const f = FACTIONS[base.factionId];
  const stock = s.stock;
  const parts: string[] = [];
  parts.push(`<span><b>${escapeHtml(base.name)}</b>（${escapeHtml(f.name)}）</span>`);
  parts.push(`<span>繁荣 <b>${Math.round(s.prosperity)}</b></span>`);
  parts.push(`<span>粮 <b>${Math.round(stock.grain)}</b> · 菜 <b>${Math.round(stock.vegetables)}</b> · 面包 <b>${Math.round(stock.bread)}</b> · 木 <b>${Math.round(stock.wood)}</b> · 铁 <b>${Math.round(stock.iron)}</b> · 草药 <b>${Math.round(stock.herbs)}</b></span>`);
  const d = st.disaster;
  if (d && d.phase !== "done" && d.targetSettlementId === sid) {
    const def = DISASTER_DEFS[d.type];
    const showType = d.phase !== "precursor" || engine.isPrecursorActive();
    const label = showType ? disasterPhaseTitle(d.type, d.phase) : "有些异动";
    parts.push(`<span style="color:#8a4a25"><b>${escapeHtml(label)}</b>：防备 ${s.prepDone}/${d.prepTarget || s.prepTarget || def.prepTasks.reduce((a, b) => a + b.count, 0)}</span>`);
  }
  if (sid === "hebancun") {
    const proj = st.projects[0];
    if (proj) {
      parts.push(
        proj.active && proj.stage < proj.totalStages
          ? `<span>新居工程：<b>${proj.stage}/${proj.totalStages}</b> 阶段</span>`
          : `<span>新居工程：<b>已完工</b></span>`,
      );
    }
  }
  return parts.join("");
}

function taskTypeTag(t: Task): string {
  if (t.isPrep) return `<span class="tag prep">防备</span>`;
  if (t.isRecovery) return `<span class="tag recovery">恢复</span>`;
  return "";
}

function renderTasksTab(engine: GameEngine, sid: SettlementId): string {
  const st = engine.state;
  const tasks = engine
    .settlementTasks(sid)
    .filter((t) => t.status !== "done")
    .sort((a, b) => {
      const pa = a.isPrep || a.isRecovery ? 1 : 0;
      const pb = b.isPrep || b.isRecovery ? 1 : 0;
      if (pa !== pb) return pb - pa;
      if (a.status !== b.status) return a.status === "open" ? -1 : 1;
      return b.priority - a.priority;
    });
  const summary = `<div class="journal-summary">${renderSummary(engine, sid)}</div>`;
  const project = sid === "hebancun" ? st.projects[0] : undefined;
  let projectHtml = "";
  if (project && !(project.active && project.stage >= project.totalStages)) {
    const pct = Math.round((project.stage / Math.max(1, project.totalStages)) * 100);
    projectHtml = `
      <div class="task-item prep">
        <div class="task-head">${escapeHtml(project.name)}<span class="tag prep">工程</span><span class="tag open">${project.active ? "施工中" : "待启动"}</span></div>
        <div class="task-meta"><span>阶段 ${project.stage}/${project.totalStages} · 去河畔村北侧工地按 E 搭把手</span><span>${pct}%</span></div>
        <div class="task-progress"><div style="width:${pct}%"></div></div>
      </div>`;
  }
  const items = tasks
    .map((t) => {
      const pct = Math.round(Math.min(100, (t.progress / Math.max(1, t.duration)) * 100));
      const worker = t.claimedBy ? st.npcs[t.claimedBy]?.name : undefined;
      const statusTag =
        t.status === "claimed" ? `<span class="tag claimed">进行中${worker ? ` · ${escapeHtml(worker)}` : ""}</span>` : `<span class="tag open">待认领</span>`;
      const dist = Math.round(Math.hypot(t.target.x - st.player.x, t.target.y - st.player.y) / 32);
      return `
        <div class="task-item ${t.isPrep ? "prep" : t.isRecovery ? "recovery" : ""}">
          <div class="task-head">${escapeHtml(t.title)}${taskTypeTag(t)}${statusTag}</div>
          <div class="task-meta"><span>${t.createdDay ? `第 ${t.createdDay} 日发布` : ""}${t.isRecovery ? " · 灾后重建" : ""} · 距你约 ${dist} 格</span><span>${pct}%</span></div>
          <div class="task-progress"><div style="width:${pct}%"></div></div>
        </div>`;
    })
    .join("");
  const tasksHtml = tasks.length
    ? items
    : `<div class="empty-note">${projectHtml ? "告示牌上没有别的待办；居民们正各自忙碌。" : "告示牌上暂时没有待办事项，居民们各忙各的。去和他们聊聊，也许会答应你托付的活计。"}</div>`;
  return `${summary}
    <div class="journal-section-title">${escapeHtml(settlementName(sid))}的告示牌 · ${tasks.length} 项待办</div>
    <div class="task-list" style="margin-bottom:12px">${projectHtml}${tasks.length ? items : projectHtml ? "" : tasksHtml}</div>
    ${!tasks.length && projectHtml ? tasksHtml : ""}
    <div class="field-hint">走到任务地点（工地、堤口、田边等）附近按 <span class="key">E</span> 即可直接搭把手，不需要先认领；进度条满后任务完成，聚落防备与恢复都会推进。防备做得越足，灾害损失越小。</div>`;
}

function renderResidentsTab(engine: GameEngine, sid: SettlementId): string {
  const st = engine.state;
  const npcs = Object.values(st.npcs)
    .filter((n) => n.settlementId === sid)
    .sort((a, b) => b.trust - a.trust);
  const d = st.disaster;
  const threat = d && d.phase !== "done" && d.targetSettlementId === sid ? d.type : undefined;
  const tasksByWorker = new Map<string, Task>();
  for (const t of st.tasks) {
    if (t.status === "claimed" && t.claimedBy) tasksByWorker.set(t.claimedBy, t);
  }
  const summary = `<div class="journal-summary">${renderSummary(engine, sid)}</div>`;
  const rows = npcs
    .map((n) => {
      const task = tasksByWorker.get(n.id);
      const dotCls = n.insideBuildingId ? "busy" : (threat && n.belief[threat] >= 0.55) || task ? "warn" : "";
      const badges: string[] = [`<span class="tiny-badge">信任 ${Math.round(n.trust)}</span>`];
      if (threat) {
        const def = DISASTER_DEFS[threat];
        const belief = Math.round(n.belief[threat] * 100);
        badges.push(`<span class="tiny-badge ${n.belief[threat] >= 0.55 ? "warn" : ""}" title="TA 对${def.name}的相信程度">信${def.name} ${belief}%</span>`);
      }
      if (n.pendingWarnings.length > 0) {
        badges.push(`<span class="tiny-badge warn" title="你之前的提醒被记在心里">记着${n.pendingWarnings.length}条提醒</span>`);
      }
      return `
        <div class="resident-item">
          <span class="resident-dot ${dotCls}"></span>
          <div class="resident-info">
            <b>${escapeHtml(n.name)}</b> <span>${escapeHtml(roleLabel(n.role))}</span>
            <span> · ${escapeHtml(task ? `正在${task.title}` : n.activity)}</span>
          </div>
          <div class="resident-badges">${badges.join("")}</div>
        </div>`;
    })
    .join("");
  return `${summary}
    <div class="journal-section-title">${escapeHtml(settlementName(sid))}的居民 · ${npcs.length} 人</div>
    <div class="resident-list">${rows || `<div class="empty-note">这里暂时没有常驻居民。</div>`}</div>
    <div class="field-hint" style="margin-top:10px">信任越高，村民越愿意听你的提醒或答应托付；对灾害的相信程度够高时，他们会主动做准备并带动邻里。绿点表示安闲，橙点表示正忙或心里不踏实。</div>`;
}

function renderChronicleTab(engine: GameEngine): string {
  const entries = [...engine.state.chronicle].slice(-80).reverse();
  const rows = entries
    .map((c) => {
      return `
        <div class="chronicle-item kind-${escapeHtml(c.kind)}">
          <span class="c-day">第${c.day}日 ${escapeHtml(hourLabel(c.minute))}</span>
          <span>${escapeHtml(c.text)}</span>
        </div>`;
    })
    .join("");
  return `
    <div class="journal-section-title">世界纪事 · 最近 ${entries.length} 条</div>
    <div class="chronicle-list">${rows || `<div class="empty-note">纪事簿还是空的。世界会记下每一次灾变、每一个工程、每一笔贸易与每一次天机微动。</div>`}</div>`;
}