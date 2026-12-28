import type { GameEngine } from "../sim/engine";
import { ITEM_METAS, escapeHtml, settlementName } from "./format";
import type { ModalHost } from "./modal";

export interface InventoryOptions {
  engine: GameEngine;
  modalHost: ModalHost;
  onToast: (text: string, tone?: "info" | "good" | "warn" | "bad" | "god") => void;
  onChanged?: () => void;
}

export function openInventory(opts: InventoryOptions): void {
  const { engine, modalHost } = opts;

  const card = document.createElement("div");
  card.className = "inventory-card";
  card.innerHTML = `
    <div class="panel-head">
      <h2>行囊</h2>
      <span class="head-sub">旅人的家当</span>
      <span class="spacer"></span>
      <button class="modal-close" data-role="close" title="关闭（Esc）">✕</button>
    </div>
    <div class="panel-body" data-role="body"></div>
  `;
  const body = card.querySelector<HTMLElement>('[data-role="body"]')!;
  card.querySelector('[data-role="close"]')?.addEventListener("click", () => modalHost.close("inventory"));

  const render = (): void => {
    const p = engine.state.player;
    const inv = p.inventory;
    const totalItems = ITEM_METAS.reduce((sum, m) => sum + (inv[m.key] ?? 0), 0);
    const seeds = engine.state.plots.filter((pl) => pl.owner === "player" && !pl.planted).length;
    body.innerHTML = `
      <div class="inventory-top">
        <span>体力 <b>${Math.round(p.stamina)}/${p.maxStamina}</b></span>
        <span>所在：<b>${escapeHtml(settlementName(engine.currentSettlementForUi()))}</b></span>
        <span>自家空田：<b>${seeds}</b> 块</span>
        <span style="margin-left:auto">物品总数 <b>${totalItems}</b></span>
      </div>
      <div class="inv-grid">
        ${ITEM_METAS.map((m) => {
          const count = inv[m.key] ?? 0;
          return `
            <div class="inv-item ${count <= 0 ? "zero" : ""}" title="${escapeHtml(m.desc)}">
              <span class="inv-icon">${m.icon}</span>
              <div>
                <div class="inv-name">${escapeHtml(m.name)}</div>
                <div class="inv-desc">${escapeHtml(m.desc)}</div>
              </div>
              <span class="inv-count">×${count}</span>
            </div>`;
        }).join("")}
      </div>
      <div class="inv-actions">
        <button class="btn primary" data-role="soup" ${(inv.soup ?? 0) <= 0 ? "disabled" : ""}>${(inv.soup ?? 0) > 0 ? "喝一碗蔬菜汤（恢复体力与饱食）" : "没有蔬菜汤"}</button>
        <span class="field-hint" style="margin:0">汤可以在自家或借用的炉灶用 2 根胡萝卜熬制；面包、胡萝卜、草药也能当礼物送给村民。</span>
      </div>
      <div class="field-hint" style="margin-top:8px">${escapeHtml(engine.state.projects[0]?.name ?? "新居工程")}：${engine.state.projects[0]?.active && engine.state.projects[0].stage >= engine.state.projects[0].totalStages ? "已完工，河畔村北侧的新家可以自由进出了。" : "尚在施工，去工地按 E 搭把手能加快进度。"}</div>
    `;
    body.querySelector<HTMLButtonElement>('[data-role="soup"]')?.addEventListener("click", () => {
      const res = engine.drinkSoup();
      if (res.text) opts.onToast(res.text, res.tone ?? "info");
      opts.onChanged?.();
      modalHost.refresh();
    });
  };

  render();
  modalHost.open("inventory", card, {
    dismissible: true,
    refresh: () => {
      if (modalHost.isOpen("inventory")) render();
    },
  });
}