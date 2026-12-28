import { DISASTER_DEFS, ROLE_LABELS } from "../data/content";
import type { AiSettings } from "../ai/openai";
import { talkToNpc, type NpcHistoryMessage } from "../ai/npcDialogue";
import type { DialogueOutcome, GameEngine } from "../sim/engine";
import type { DisasterType } from "../sim/types";
import { escapeHtml, settlementName } from "./format";
import type { ModalHost } from "./modal";

export interface DialogueControllerOptions {
  engine: GameEngine;
  modalHost: ModalHost;
  getSettings: () => AiSettings;
  onToast: (text: string, tone?: "info" | "good" | "warn" | "bad" | "god") => void;
  onOutcome?: (outcome: DialogueOutcome) => void;
}

const TRAIT_LABELS: Record<string, string> = {
  cautious: "谨慎",
  calm: "沉稳",
  kind: "热心",
  skeptical: "多疑",
  diligent: "勤快",
};

const WARN_CHIP_TEXT: Record<DisasterType, string> = {
  flood: "我看上游连雨、河边的水痕都高了，小心洪水！最好提前把低处的东西搬高。",
  storm: "天边闷雷、鸟群乱飞，小心暴风！屋顶和棚子都加固一下吧。",
  fire: "风里有烟味、林子干得厉害，小心山火！别在屋外留火种。",
  drought: "井水发浑、地都裂了，小心干旱！趁早多蓄点水。",
  beasts: "林里兽群乱窜，小心魔兽袭击！夜里把门关紧、让守卫多巡两遍。",
};

export class DialogueController {
  private engine: GameEngine;
  private modalHost: ModalHost;
  private getSettings: () => AiSettings;
  private onToast: DialogueControllerOptions["onToast"];
  private onOutcome?: (outcome: DialogueOutcome) => void;

  private targetId: string | null = null;
  private busy = false;
  private abort: AbortController | null = null;
  private histories = new Map<string, NpcHistoryMessage[]>();
  private warnedFallbackFor: string | null = null;

  private card: HTMLElement | null = null;
  private messagesEl: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private sendBtn: HTMLButtonElement | null = null;
  private statsEl: HTMLElement | null = null;
  private subEl: HTMLElement | null = null;
  private quickEl: HTMLElement | null = null;
  private sourceEl: HTMLElement | null = null;

  constructor(opts: DialogueControllerOptions) {
    this.engine = opts.engine;
    this.modalHost = opts.modalHost;
    this.getSettings = opts.getSettings;
    this.onToast = opts.onToast;
    this.onOutcome = opts.onOutcome;
  }

  isActive(): boolean {
    return this.targetId !== null && this.modalHost.isOpen("dialogue");
  }

  open(npcId: string): void {
    const npc = this.engine.state.npcs[npcId];
    if (!npc) return;
    if (npc.insideBuildingId && npc.insideBuildingId !== this.engine.currentBuildingId()) {
      this.onToast(`${npc.name}正在屋里歇着，不便打扰。`, "info");
      return;
    }
    this.card = null;
    this.messagesEl = null;
    this.inputEl = null;
    this.sendBtn = null;
    this.statsEl = null;
    this.subEl = null;
    this.quickEl = null;
    this.sourceEl = null;
    this.targetId = npcId;
    this.busy = false;
    this.abort = null;

    const role = ROLE_LABELS[npc.role] ?? npc.role;
    const sname = settlementName(npc.settlementId);
    const card = document.createElement("div");
    card.className = "dialogue-card";
    card.innerHTML = `
      <div class="dialogue-head">
        <div class="dialogue-avatar">${escapeHtml(npc.name.slice(0, 1))}</div>
        <div class="dialogue-title-wrap">
          <div class="dialogue-title">${escapeHtml(npc.name)}<small>${escapeHtml(role)} · ${escapeHtml(sname)}</small></div>
          <div class="dialogue-sub" data-role="sub"></div>
        </div>
        <div class="dialogue-stats" data-role="stats"></div>
        <button class="modal-close" data-role="close" title="关闭（Esc）">✕</button>
      </div>
      <div class="dialogue-messages" data-role="messages"></div>
      <div class="dialogue-quick" data-role="quick"></div>
      <div class="dialogue-foot">
        <input class="dialogue-input" data-role="input" maxlength="240" autocomplete="off" placeholder="对${escapeHtml(npc.name)}说点什么…（Enter 发送）" />
        <button class="btn primary" data-role="send">说</button>
      </div>
      <div class="dialogue-status-line"><span data-role="source">离线规则响应</span><span>Esc 关闭 · 你说的话会被 TA 记住并影响行为</span></div>
    `;
    this.card = card;
    this.messagesEl = card.querySelector<HTMLElement>('[data-role="messages"]')!;
    this.inputEl = card.querySelector<HTMLInputElement>('[data-role="input"]')!;
    this.sendBtn = card.querySelector<HTMLButtonElement>('[data-role="send"]')!;
    this.statsEl = card.querySelector<HTMLElement>('[data-role="stats"]')!;
    this.subEl = card.querySelector<HTMLElement>('[data-role="sub"]')!;
    this.quickEl = card.querySelector<HTMLElement>('[data-role="quick"]')!;
    this.sourceEl = card.querySelector<HTMLElement>('[data-role="source"]')!;

    card.querySelector('[data-role="close"]')?.addEventListener("click", () => this.modalHost.close("dialogue"));
    this.sendBtn.addEventListener("click", () => void this.send());
    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return; // 放行给全局 Esc：输入框获得焦点时也能关闭面板
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        void this.send();
      }
    });

    this.renderHeader();
    this.renderQuickChips();

    this.modalHost.open("dialogue", card, {
      backdropClass: "dialogue-backdrop",
      dismissible: true,
      onClose: () => this.cleanup(),
      refresh: () => this.refreshHeader(),
    });

    // 开场白
    const ctx = this.engine.buildNpcDialogueContext(npc);
    this.appendSystem(`你走近${npc.name}（${role}）。TA 此刻正在：${npc.activity}`);
    const greeting = this.composeGreeting(npcId);
    this.appendNpcBubble(greeting, "寒暄");
    this.setSourceLine(null);
    this.inputEl.focus();
  }

  private composeGreeting(npcId: string): string {
    const st = this.engine.state;
    const npc = st.npcs[npcId];
    if (!npc) return "……";
    const ctx = this.engine.buildNpcDialogueContext(npc);
    const d = st.disaster;
    if (d && d.phase !== "done" && d.targetSettlementId === npc.settlementId && ctx.activeThreat?.precursorActive) {
      if (npc.belief[d.type] >= 0.55 && ctx.realSignText) {
        return `${npc.name}压低声音，朝四周看了一眼：“你也觉出不对劲了吧？${ctx.realSignText}……我心里直打鼓。”`;
      }
      if (npc.belief[d.type] >= 0.35) {
        return `${npc.name}停下手里的活，皱了皱眉：“近来总觉得哪里怪怪的，说不上来。你也多留个心眼。”`;
      }
    }
    if (npc.trust >= 60) {
      return `${npc.name}笑着朝你点头：“旅人，来啦。我这儿正${npc.activity}呢，有话尽管说。”`;
    }
    if (this.engine.hour < 6 || this.engine.hour >= 22) {
      return `${npc.name}打了个哈欠：“夜深了，旅人。有事明天再说吧……不过你说，我听着。”`;
    }
    return `${npc.name}抬头应了一声：“${npc.activity}。有事吗，旅人？”`;
  }

  private renderHeader(): void {
    if (!this.card || !this.statsEl || !this.subEl) return;
    const npcId = this.targetId;
    if (!npcId) return;
    const npc = this.engine.state.npcs[npcId];
    if (!npc) return;
    const trait = TRAIT_LABELS[npc.trait] ?? npc.trait;
    this.subEl.textContent = `性格：${trait} · ${npc.bio}`;
    const st = this.engine.state;
    const chips: string[] = [];
    chips.push(`<span class="stat-chip" title="信任：越高越愿意听你说话、答应请求">信任 ${Math.round(npc.trust)}</span>`);
    const d = st.disaster;
    if (d && d.phase !== "done" && d.targetSettlementId === npc.settlementId) {
      const def = DISASTER_DEFS[d.type];
      const belief = Math.round(npc.belief[d.type] * 100);
      chips.push(`<span class="stat-chip" title="TA 对「${def.name}」的相信程度；够高时会主动防备">相信${def.name} ${belief}%</span>`);
    }
    if (npc.pendingWarnings.length > 0) {
      chips.push(`<span class="stat-chip" title="你之前提醒过、TA 还记在心里的话">记着 ${npc.pendingWarnings.length} 条提醒</span>`);
    }
    this.statsEl.innerHTML = chips.join("");
  }

  private renderQuickChips(): void {
    if (!this.quickEl || !this.targetId) return;
    const npcId = this.targetId;
    const npc = this.engine.state.npcs[npcId];
    if (!npc) return;
    const chips: { label: string; text: string }[] = [
      { label: "打个招呼", text: "你好呀。" },
      { label: "打听近况", text: "最近村里怎么样？有什么新鲜事吗？" },
      { label: "问能帮什么", text: "有什么我能搭把手的吗？" },
    ];
    const d = this.engine.state.disaster;
    const ctx = this.engine.buildNpcDialogueContext(npc);
    if (d && d.phase !== "done" && d.targetSettlementId === npc.settlementId && ctx.activeThreat?.precursorActive && (d.phase === "precursor" || d.phase === "warning")) {
      chips.push({ label: `提醒 TA 小心${DISASTER_DEFS[d.type].name}`, text: WARN_CHIP_TEXT[d.type] });
    }
    this.quickEl.innerHTML = "";
    for (const c of chips) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.textContent = c.label;
      btn.title = c.text;
      btn.addEventListener("click", () => void this.send(c.text));
      this.quickEl.appendChild(btn);
    }
  }

  private appendSystem(text: string): void {
    if (!this.messagesEl) return;
    const div = document.createElement("div");
    div.className = "msg system";
    div.textContent = text;
    this.messagesEl.appendChild(div);
    this.scrollToBottom();
  }

  private appendUser(text: string): void {
    if (!this.messagesEl) return;
    const div = document.createElement("div");
    div.className = "msg user";
    div.textContent = text;
    this.messagesEl.appendChild(div);
    this.scrollToBottom();
  }

  private appendNpcBubble(text: string, stanceLabel?: string): void {
    if (!this.messagesEl) return;
    const div = document.createElement("div");
    div.className = "msg npc";
    div.textContent = text;
    if (stanceLabel) div.title = stanceLabel;
    this.messagesEl.appendChild(div);
    this.scrollToBottom();
  }

  private appendTyping(label: string): HTMLElement | null {
    if (!this.messagesEl) return null;
    const div = document.createElement("div");
    div.className = "typing";
    div.textContent = label;
    this.messagesEl.appendChild(div);
    this.scrollToBottom();
    return div;
  }

  private appendEffects(outcome: DialogueOutcome): void {
    if (!this.messagesEl) return;
    const tags: { text: string; cls: string }[] = [];
    for (const e of outcome.effects ?? []) {
      let cls = "";
      if (/不信|怀疑|拒绝|降|生气|不悦|警惕/.test(e)) cls = "warn";
      if (/辱|威胁|伤害|厌恶|愤怒/.test(e)) cls = "bad";
      tags.push({ text: e, cls });
    }
    if (Math.abs(outcome.trustDelta) >= 1) {
      tags.push({
        text: `信任 ${outcome.trustDelta > 0 ? "+" : ""}${Math.round(outcome.trustDelta)}（现 ${Math.round(outcome.trustAfter)}）`,
        cls: outcome.trustDelta < 0 ? "warn" : "",
      });
    }
    for (const [threat, delta] of Object.entries(outcome.beliefDelta ?? {})) {
      if (!delta || Math.abs(delta) < 0.005) continue;
      const name = DISASTER_DEFS[threat as DisasterType]?.name ?? threat;
      const pct = Math.round(Math.abs(delta) * 100);
      tags.push({
        text: delta > 0 ? `更相信${name} +${pct}%` : `对${name}更怀疑 -${pct}%`,
        cls: delta > 0 ? "warn" : "",
      });
    }
    if (outcome.createdTaskTitle) {
      tags.push({ text: `答应去做：${outcome.createdTaskTitle}`, cls: "" });
    }
    if (tags.length === 0) return;
    const wrap = document.createElement("div");
    wrap.className = "msg-effect";
    for (const t of tags) {
      const span = document.createElement("span");
      span.className = `effect-tag ${t.cls}`;
      span.textContent = t.text;
      wrap.appendChild(span);
    }
    this.messagesEl.appendChild(wrap);
    this.scrollToBottom();
  }

  private setSourceLine(res: { source: "ai" | "offline" | "filtered"; fallbackReason?: string } | null): void {
    if (!this.sourceEl) return;
    const settings = this.getSettings();
    if (!res) {
      this.sourceEl.textContent = settings.enabled && settings.apiKey.trim()
        ? `AI 对话 · ${settings.model}`
        : "离线规则对话（在设置中接入 AI 可让语气更自然）";
      return;
    }
    if (res.source === "ai") {
      this.sourceEl.textContent = `AI 润色 · ${settings.model}`;
    } else if (res.source === "filtered") {
      this.sourceEl.textContent = "AI 回复越界，已回退离线草稿";
    } else if (res.fallbackReason) {
      this.sourceEl.textContent = "AI 暂不可用，已按离线规则回应";
    } else {
      this.sourceEl.textContent = "离线规则回应（决定权始终在规则手中）";
    }
  }

  private async send(textArg?: string): Promise<void> {
    const targetId = this.targetId;
    if (!targetId || this.busy) return;
    const input = this.inputEl;
    const text = (textArg ?? input?.value ?? "").trim();
    if (!text) return;
    if (!textArg && input) input.value = "";

    this.busy = true;
    this.setBusyUi(true);
    this.appendUser(text);
    const typing = this.appendTyping(`${this.engine.state.npcs[targetId]?.name ?? "对方"}正在斟酌`);
    const controller = new AbortController();
    this.abort = controller;

    try {
      const history = this.histories.get(targetId) ?? [];
      const res = await talkToNpc(this.engine, this.getSettings(), targetId, text, history, { signal: controller.signal });
      if (this.targetId !== targetId || this.abort !== controller) return;
      typing?.remove();
      const next = [...history, { role: "user" as const, content: text }, { role: "assistant" as const, content: res.outcome.reply }];
      this.histories.set(targetId, next.slice(-12));
      this.appendNpcBubble(res.outcome.reply, res.outcome.stanceLabel);
      this.appendEffects(res.outcome);
      this.setSourceLine(res);
      this.refreshHeader();
      this.renderQuickChips();
      this.onOutcome?.(res.outcome);
      if (res.source !== "ai" && res.fallbackReason && this.warnedFallbackFor !== targetId) {
        this.warnedFallbackFor = targetId;
        this.onToast(`AI 暂未响应（${res.fallbackReason}），已按离线规则继续。`, "warn");
      }
    } catch (err) {
      typing?.remove();
      if ((err as { name?: string })?.name === "AbortError") return;
      if (this.targetId !== targetId) return;
      this.appendSystem(`这段对话没能完成：${err instanceof Error ? err.message : "未知错误"}`);
      this.onToast("话没递出去，再试一次吧。", "bad");
    } finally {
      if (this.abort === controller) this.abort = null;
      if (this.targetId === targetId) {
        this.busy = false;
        this.setBusyUi(false);
        this.inputEl?.focus();
      }
    }
  }

  private setBusyUi(busy: boolean): void {
    if (this.inputEl) this.inputEl.disabled = busy;
    if (this.sendBtn) {
      this.sendBtn.disabled = busy;
      this.sendBtn.textContent = busy ? "…" : "说";
    }
    if (this.quickEl) {
      this.quickEl.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
        b.disabled = busy;
      });
    }
  }

  private scrollToBottom(): void {
    if (!this.messagesEl) return;
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  /** 外部状态变化时刷新在场信息。 */
  refreshHeader(): void {
    if (!this.isActive()) return;
    this.renderHeader();
  }

  /** 警钟 / 灾变打断对话。 */
  interrupt(): void {
    if (!this.isActive()) return;
    this.abort?.abort();
    this.modalHost.close("dialogue");
  }

  private cleanup(): void {
    this.abort?.abort();
    this.abort = null;
    this.busy = false;
    this.targetId = null;
    this.card = null;
    this.messagesEl = null;
    this.inputEl = null;
    this.sendBtn = null;
    this.statsEl = null;
    this.subEl = null;
    this.quickEl = null;
    this.sourceEl = null;
  }
}