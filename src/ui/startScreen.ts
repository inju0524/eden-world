import type { SaveSlot, SaveSlotInfo } from "../save/db";
import { escapeHtml, formatSavedAt } from "./format";

export interface StartScreenOptions {
  slots: SaveSlotInfo[];
  onContinue: () => void;
  onNewGame: () => void;
  onLoadSlot: (slot: SaveSlot) => void;
  onOpenSettings: () => void;
}

const SLOT_LABELS: Record<string, string> = {
  auto: "自动存档",
  manual1: "手动档 一",
  manual2: "手动档 二",
  manual3: "手动档 三",
};

export function renderStartScreen(opts: StartScreenOptions): void {
  const root = document.getElementById("start-screen");
  if (!root) return;
  const auto = opts.slots.find((s) => s.slot === "auto");
  const autoExists = !!auto?.exists;
  const manual = opts.slots.filter((s) => s.slot !== "auto" && s.exists);
  const slotRow = (s: SaveSlotInfo): string => {
    const name = SLOT_LABELS[s.slot] ?? s.slot;
    const info = s.exists ? `第 ${s.day} 日 · ${formatSavedAt(s.savedAt)}${s.label ? ` · ${s.label}` : ""}` : "空";
    return `<button class="start-slot-btn" data-slot="${s.slot}" ${s.exists ? "" : "disabled"}>
        <span><b>${name}</b></span><span>${escapeHtml(info)}</span>
      </button>`;
  };

  root.innerHTML = `
    <div class="start-layout">
      <div class="start-main">
        <div class="start-kicker">Eden World · 2D Pixel Life Sim RPG</div>
        <h1 class="start-logo">伊甸世界</h1>
        <p class="start-tagline">你从异世界跌落到这片被森林、河流与山脉隔开的大陆。三国的六座聚落各自过着日子，村民们会自己盖房、做饭、种地，也会听你说话、因你的话改变主意；天灾会来，但不会把世界压垮——而幕后的神明，只能悄悄拨动一线天机。</p>
        <div class="start-buttons">
          <button class="btn ${autoExists ? "primary" : ""}" data-action="continue" ${autoExists ? "" : "disabled"}>${autoExists ? `继续旅程 · 第 ${auto?.day ?? 1} 日` : "继续旅程（暂无存档）"}</button>
          <button class="btn ${autoExists ? "" : "primary"}" data-action="new">${autoExists ? "开始新的旅程（覆盖自动存档）" : "开始新的旅程"}</button>
          <button class="btn dark" data-action="settings">AI 接入与设置</button>
        </div>
        <div class="start-slot-list">
          <div class="start-kicker" style="margin-top:4px">读取存档</div>
          ${[auto, ...opts.slots.filter((s) => s.slot !== "auto")].filter((s): s is SaveSlotInfo => !!s).map(slotRow).join("")}
        </div>
      </div>
      <div class="start-side">
        <h3>旅人，欢迎来到伊甸</h3>
        <ul>
          <li><b>无缝世界</b>：2D 俯视角像素世界，进出房屋不用加载——直接走进去，屋顶淡出成剖面。</li>
          <li><b>会听话的村民</b>：打字和村民说话，提醒、赠礼、托付都会被记住，并真的改变他们的行动。</li>
          <li><b>会来的天灾</b>：洪水、暴风、山火、干旱、魔兽——有前兆，可提前防备，有完整动画与破坏反馈，但绝不灭国清村。</li>
          <li><b>克制的神明</b>：通过星界终端向无名之神祈愿；祂只能做间接的巧合安排，还要小心不被凡人察觉。</li>
          <li><b>三国制衡</b>：河畔联盟、北境商会、山林守望互相牵制，商队沿官道穿行荒野。</li>
        </ul>
        <div class="start-credits">
          像素角色与场景素材来自开源 Eden 素材包（见 ASSETS.md / LICENSE.txt）。<br/>
          AI 为可选增强：未配置密钥或断网时自动使用离线规则，玩法完整。<br/>
          进度保存在本机浏览器 IndexedDB；旧版原型存档不会被读取或删除。
        </div>
      </div>
    </div>
  `;
  root.classList.remove("hidden");
  root.querySelectorAll<HTMLButtonElement>("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.action;
      if (action === "continue") opts.onContinue();
      else if (action === "new") opts.onNewGame();
      else if (action === "settings") opts.onOpenSettings();
    });
  });
  root.querySelectorAll<HTMLButtonElement>("button[data-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slot = btn.dataset.slot as SaveSlot | undefined;
      if (slot && slot !== "auto") opts.onLoadSlot(slot);
    });
  });
}

export function hideStartScreen(): void {
  document.getElementById("start-screen")?.classList.add("hidden");
}

export function showStartScreen(): void {
  document.getElementById("start-screen")?.classList.remove("hidden");
}