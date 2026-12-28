import { PROVIDENCE_DEFS, type ProvidenceType } from "../data/content";
import type { AiSettings } from "../ai/openai";
import { isAiReady } from "../ai/openai";
import { planGodReply, type GodHistoryMessage, type GodPlanResult } from "../ai/godPlanner";
import type { GameEngine } from "../sim/engine";
import { alertInfo, escapeHtml, hourLabel } from "./format";
import type { ModalHost } from "./modal";

export interface GodPanelOptions {
  engine: GameEngine;
  modalHost: ModalHost;
  getSettings: () => AiSettings;
  onToast: (text: string, tone?: "info" | "good" | "warn" | "bad" | "god") => void;
  onApplied?: (res: GodPlanResult) => void;
}

type TranscriptLine =
  | { kind: "user"; text: string }
  | { kind: "god"; text: string }
  | { kind: "sys"; text: string; cls?: string };

const QUICK_REQUESTS: { label: string; text: string }[] = [
  { label: "为河畔村求个照应", text: "河畔村最近不太平，能否在暗处帮他们一把？" },
  { label: "平衡三国实力", text: "三国的实力有些失衡了，能否悄悄牵制一下？" },
  { label: "恳求直接消灾", text: "能直接让灾难消失吗？" },
  { label: "帮一位努力的村民", text: "我想帮一位正在努力生活的村民，能给他一点灵光吗？" },
];

const GREETING: TranscriptLine = {
  kind: "god",
  text: "旅人，吾在风与草木的缝隙里听见了你的声音。吾不能替谁走路，也不能让谁听命——只能在无人察觉处，拨动一线看似巧合的天机。说吧，你想求什么？",
};

export class GodPanelController {
  private engine: GameEngine;
  private modalHost: ModalHost;
  private getSettings: () => AiSettings;
  private onToast: GodPanelOptions["onToast"];
  private onApplied?: (res: GodPlanResult) => void;

  private transcript: TranscriptLine[] = [GREETING];
  private busy = false;
  private abort: AbortController | null = null;

  private card: HTMLElement | null = null;
  private messagesEl: HTMLElement | null = null;
  private logEl: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private sendBtn: HTMLButtonElement | null = null;
  private badgeEl: HTMLElement | null = null;
  private stats: Record<string, HTMLElement | null> = {};
  private typingEl: HTMLElement | null = null;

  constructor(opts: GodPanelOptions) {
    this.engine = opts.engine;
    this.modalHost = opts.modalHost;
    this.getSettings = opts.getSettings;
    this.onToast = opts.onToast;
    this.onApplied = opts.onApplied;
  }

  isActive(): boolean {
    return this.modalHost.isOpen("god");
  }

  open(): void {
    this.card = null;
    this.messagesEl = null;
    this.logEl = null;
    this.inputEl = null;
    this.sendBtn = null;
    this.badgeEl = null;
    this.stats = {};
    this.typingEl = null;
    this.busy = false;
    this.abort = null;

    const card = document.createElement("div");
    card.className = "god-panel";
    card.innerHTML = `
      <div class="panel-head">
        <h2>星界终端</h2>
        <span class="head-sub">无名之神 · 只可间接拨动天机</span>
        <span class="spacer"></span>
        <span class="badge offline" data-role="badge"></span>
        <button class="modal-close" data-role="close" title="关闭（Esc）">✕</button>
      </div>
      <div class="god-body">
        <div class="god-main">
          <div class="god-stats">
            <div class="stat"><div class="stat-label"><span>神权</span><b data-role="auth-val"></b></div><div class="bar"><div class="bar-fill" data-role="auth-fill"></div></div></div>
            <div class="stat"><div class="stat-label"><span>眷顾</span><b data-role="favor-val"></b></div><div class="bar"><div class="bar-fill favor" data-role="favor-fill"></div></div></div>
            <div class="stat"><div class="stat-label"><span>天机显露</span><b data-role="alert-val"></b></div><div class="bar"><div class="bar-fill alert low" data-role="alert-fill"></div></div></div>
            <div class="stat"><div class="stat-label"><span>今日干预</span><b data-role="today-val"></b></div><div class="bar"><div class="bar-fill small" data-role="today-fill"></div></div></div>
          </div>
          <div class="god-messages" data-role="messages"></div>
          <div class="god-input-area">
            <div class="god-quick-row" data-role="quick"></div>
            <div class="god-input-row">
              <input class="god-input" data-role="input" maxlength="240" autocomplete="off" placeholder="向无名之神低声祈愿…（Enter 发送）" />
              <button class="btn god-btn" data-role="send">祈求</button>
            </div>
            <div class="god-hint">神明只能在白名单内做极轻的间接安排；越界请求会被温和拒绝。天机显露过高时请歇一歇。</div>
          </div>
        </div>
        <div class="god-side">
          <div class="god-side-body">
            <div class="side-note">
              <p><strong>祈求方式</strong>：说清对象与心愿即可，例如“河畔村最近不安稳”“商会太强了”。神明会自己判断是否出手、以何种巧合出手。</p>
              <p><strong>白名单</strong>：${this.buildWhitelistHtml()}</p>
              <p><strong>禁忌</strong>：直接出手、现身、赐物、降灾、消灾、复活、控制任何人——都会被拒绝回复，世界不会改变。</p>
              <p><strong>显露风险</strong>：每次干预都会增加“天机显露”；被凡人察觉太多会招来疑心，各国也会更加提防。显露过高时，神明必须暂时收手。</p>
              <p><strong>离线规则</strong>：未配置 AI 或网络不可用时，本终端由离线规则引擎驱动，玩法完全一致；AI 只负责更自然的神谕与意图理解，所有行动仍须通过白名单校验。</p>
            </div>
            <div class="side-note" style="margin-top:12px">
              <p><strong>最近神迹</strong>（世界只见巧合，不知是谁的手笔）</p>
              <div class="omen-list" data-role="log"></div>
            </div>
          </div>
        </div>
      </div>
    `;
    this.card = card;
    this.messagesEl = card.querySelector<HTMLElement>('[data-role="messages"]')!;
    this.logEl = card.querySelector<HTMLElement>('[data-role="log"]')!;
    this.inputEl = card.querySelector<HTMLInputElement>('[data-role="input"]')!;
    this.sendBtn = card.querySelector<HTMLButtonElement>('[data-role="send"]')!;
    this.badgeEl = card.querySelector<HTMLElement>('[data-role="badge"]')!;
    for (const key of ["auth-val", "auth-fill", "favor-val", "favor-fill", "alert-val", "alert-fill", "today-val", "today-fill"]) {
      this.stats[key] = card.querySelector<HTMLElement>(`[data-role="${key}"]`);
    }

    card.querySelector('[data-role="close"]')?.addEventListener("click", () => this.modalHost.close("god"));
    this.sendBtn.addEventListener("click", () => void this.send());
    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return; // 放行给全局 Esc：输入框获得焦点时也能关闭面板
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        void this.send();
      }
    });
    const quick = card.querySelector<HTMLElement>('[data-role="quick"]');
    if (quick) {
      for (const q of QUICK_REQUESTS) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip god-chip";
        chip.textContent = q.label;
        chip.title = q.text;
        chip.addEventListener("click", () => {
          if (!this.inputEl || this.busy) return;
          this.inputEl.value = q.text;
          this.inputEl.focus();
        });
        quick.appendChild(chip);
      }
    }

    this.modalHost.open("god", card, {
      dismissible: true,
      onClose: () => this.cleanup(),
      refresh: () => this.refresh(),
    });

    if (this.transcript.length === 1) {
      this.transcript.push({ kind: "sys", text: "直接说出你的祈愿即可。神明只可间接拨动天机，所有越界请求都会被拒绝。" });
    }
    this.renderAll();
    this.inputEl.focus();
  }

  private buildWhitelistHtml(): string {
    const rows: string[] = [];
    for (const [type, def] of Object.entries(PROVIDENCE_DEFS)) {
      if (type === "none") continue;
      rows.push(
        `<span style="color:#e4cc96">${escapeHtml(def.name)}</span>（${def.cost} 神权 / 冷却 ${def.cooldownDays} 日 / 显露 +${Math.round(def.trace * 100) / 100}）`,
      );
    }
    return rows.join("、");
  }

  private historyForAi(): GodHistoryMessage[] {
    return this.transcript
      .filter((l): l is { kind: "user" | "god"; text: string } => l.kind === "user" || l.kind === "god")
      .slice(-8)
      .map((l) => ({ role: l.kind === "user" ? "user" : "assistant", content: l.text }));
  }

  private renderAll(): void {
    this.renderMessages();
    this.refreshStats();
    this.renderLog();
    this.refreshBadge();
  }

  private renderBadge(): void {
    if (!this.badgeEl) return;
    const settings = this.getSettings();
    const online = isAiReady(settings);
    this.badgeEl.textContent = online ? `AI 已连接 · ${settings.model}` : "离线规则";
    this.badgeEl.className = `badge ${online ? "online" : "offline"}`;
  }

  private refreshBadge(): void {
    this.renderBadge();
  }

  private renderMessages(): void {
    if (!this.messagesEl) return;
    this.messagesEl.innerHTML = "";
    for (const line of this.transcript) {
      const div = document.createElement("div");
      if (line.kind === "user") {
        div.className = "god-msg user";
        div.textContent = line.text;
      } else if (line.kind === "god") {
        div.className = "god-msg god";
        div.textContent = line.text;
      } else {
        div.className = "god-msg system";
        div.innerHTML = line.cls ? `<span class="${line.cls}">${escapeHtml(line.text)}</span>` : escapeHtml(line.text);
      }
      this.messagesEl.appendChild(div);
    }
    if (this.typingEl && this.busy) {
      this.messagesEl.appendChild(this.typingEl);
    }
    this.scrollBottom();
  }

  private refreshStats(): void {
    const god = this.engine.state.god;
    const authPct = Math.max(0, Math.min(100, (god.authority / Math.max(1, god.maxAuthority)) * 100));
    const favorPct = Math.max(0, Math.min(100, god.favor));
    const alert = alertInfo(god.alertness);
    const today = god.todayInterventions.day === this.engine.day ? god.todayInterventions.count : 0;
    setText(this.stats["auth-val"], `${Math.floor(god.authority)}/${god.maxAuthority}`);
    setWidth(this.stats["auth-fill"], authPct);
    setText(this.stats["favor-val"], `${Math.floor(god.favor)}`);
    setWidth(this.stats["favor-fill"], favorPct);
    setText(this.stats["alert-val"], `${alert.label} ${Math.floor(god.alertness)}`);
    const alertFill = this.stats["alert-fill"];
    if (alertFill) {
      alertFill.className = `bar-fill alert ${alert.cls}`;
      alertFill.style.width = `${Math.max(2, Math.min(100, god.alertness))}%`;
    }
    setText(this.stats["today-val"], `${today}/3`);
    setWidth(this.stats["today-fill"], (today / 3) * 100);
  }

  private renderLog(): void {
    if (!this.logEl) return;
    const list = [...this.engine.state.god.interventions].slice(-12).reverse();
    if (list.length === 0) {
      this.logEl.innerHTML = `<div class="omen-empty">还没有拨动过天机。<br/>第一次干预会被世界当成一次巧合。</div>`;
      return;
    }
    this.logEl.innerHTML = list
      .map((o) => {
        const name = PROVIDENCE_DEFS[o.action as ProvidenceType]?.name ?? o.action;
        return `
          <div class="omen-item">
            <div class="omen-head"><span>${escapeHtml(name)}</span><span>第 ${o.day} 日 ${escapeHtml(hourLabel(o.minute))}</span></div>
            <p>${escapeHtml(o.effect || o.text)}</p>
          </div>`;
      })
      .join("");
  }

  private scrollBottom(): void {
    if (!this.messagesEl) return;
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  refresh(): void {
    if (!this.isActive()) return;
    this.refreshStats();
    this.renderLog();
    this.refreshBadge();
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    if (this.inputEl) this.inputEl.disabled = busy;
    if (this.sendBtn) {
      this.sendBtn.disabled = busy;
      this.sendBtn.textContent = busy ? "…" : "祈求";
    }
    if (busy && this.messagesEl && !this.typingEl) {
      const div = document.createElement("div");
      div.className = "god-typing";
      div.textContent = "神明正在权衡";
      this.typingEl = div;
      this.messagesEl.appendChild(div);
    }
    if (!busy && this.typingEl) {
      this.typingEl.remove();
      this.typingEl = null;
    }
    this.scrollBottom();
  }

  private async send(textArg?: string): Promise<void> {
    if (this.busy) return;
    const text = (textArg ?? this.inputEl?.value ?? "").trim();
    if (!text) return;
    if (this.inputEl) this.inputEl.value = "";
    const controller = new AbortController();
    this.abort = controller;

    this.transcript.push({ kind: "user", text });
    this.setBusy(true);
    this.renderMessages();

    try {
      const history = this.historyForAi();
      const res = await planGodReply(this.getSettings(), this.engine, text, history, { signal: controller.signal });
      if (this.abort !== controller) return;

      this.transcript.push({ kind: "god", text: res.reply });

      if (res.applied === null) {
        this.transcript.push({ kind: "sys", text: "此番仅回话，未拨动天机。" });
      } else if (res.applied.ok) {
        let msg = `天机已动：${res.actionSummary}`;
        if (res.source !== "offline" && res.applied.text) msg += ` —— ${res.applied.text}`;
        this.transcript.push({ kind: "sys", text: msg, cls: "ok" });
      } else {
        this.transcript.push({ kind: "sys", text: `天机未动：${res.applied.reason ?? "条件不满足"}`, cls: "fail" });
      }
      if (res.fallbackReason) {
        this.transcript.push({ kind: "sys", text: `已按离线规则处理：${res.fallbackReason}`, cls: "warn" });
      }
      this.setBusy(false);
      this.renderAll();
      if (res.applied?.ok) {
        this.onApplied?.(res);
      }
    } catch (err) {
      if (this.abort !== controller) return;
      this.transcript.push({ kind: "sys", text: `祈愿未能送达：${err instanceof Error ? err.message : "未知错误"}`, cls: "fail" });
      this.setBusy(false);
      this.renderMessages();
      this.onToast("星界终端没有回应，请稍后再试。", "bad");
    } finally {
      if (this.abort === controller) this.abort = null;
      if (this.isActive()) this.inputEl?.focus();
    }
  }

  private cleanup(): void {
    this.abort?.abort();
    this.abort = null;
    this.busy = false;
    this.card = null;
    this.messagesEl = null;
    this.logEl = null;
    this.inputEl = null;
    this.sendBtn = null;
    this.badgeEl = null;
    this.stats = {};
    this.typingEl = null;
  }
}

function setText(el: HTMLElement | null | undefined, text: string): void {
  if (el) el.textContent = text;
}

function setWidth(el: HTMLElement | null | undefined, pct: number): void {
  if (el) el.style.width = `${pct.toFixed(1)}%`;
}