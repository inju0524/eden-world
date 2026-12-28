import { DISASTER_DEFS, FACTIONS, SETTLEMENTS, SETTLEMENT_MAP } from "../data/content";
import { testConnection, type AiSettings } from "../ai/openai";
import { deleteSlot, listSlots, loadSlot, saveSlot, validateSaveState, type SaveSlot } from "../save/db";
import { clampZoom, type BuildingMode, type GameSettings } from "../save/settings";
import type { GameEngine } from "../sim/engine";
import type { DisasterType, GameState, SettlementId } from "../sim/types";
import { escapeHtml, formatSavedAt } from "./format";
import type { ModalHost } from "./modal";

export interface SettingsPanelOptions {
  engine: GameEngine;
  modalHost: ModalHost;
  getSettings: () => GameSettings;
  applySettings: (next: GameSettings, announce?: boolean) => void;
  onToast: (text: string, tone?: "info" | "good" | "warn" | "bad" | "god") => void;
  loadAndReload: (state: GameState, label?: string) => Promise<void>;
  resetNewGameAndReload: () => Promise<void>;
  onAfterDebug?: (closePanel: boolean) => void;
}

const SLOT_NAMES: Record<SaveSlot, string> = {
  auto: "自动存档",
  manual1: "手动档 一",
  manual2: "手动档 二",
  manual3: "手动档 三",
};

const BASE_URL_PRESETS = [
  { value: "https://api.openai.com/v1", label: "OpenAI" },
  { value: "https://api.deepseek.com/v1", label: "DeepSeek" },
  { value: "https://dashscope.aliyuncs.com/compatible-mode/v1", label: "通义千问（兼容模式）" },
  { value: "https://api.moonshot.cn/v1", label: "Moonshot / Kimi" },
  { value: "http://localhost:11434/v1", label: "本地 Ollama" },
];

export function openSettingsPanel(opts: SettingsPanelOptions): void {
  const { engine, modalHost } = opts;
  const initial = opts.getSettings();
  const ai = initial.ai;

  const card = document.createElement("div");
  card.className = "settings-card";
  card.innerHTML = `
    <div class="panel-head">
      <h2>设置与存档</h2>
      <span class="head-sub">AI 接入 · 声音 · 画面与建筑 · 存档 · 调试验收</span>
      <span class="spacer"></span>
      <button class="modal-close" data-role="close" title="关闭（Esc）">✕</button>
    </div>
    <div class="panel-body">
      <div class="settings-section">
        <h3>AI 接入（可选）</h3>
        <p class="sec-desc">浏览器直接连接 OpenAI 兼容接口；密钥只保存在这台设备的浏览器 localStorage 里。留空或关闭时自动使用离线规则。AI 只负责让神谕/对话更自然并理解模糊意图，所有状态变化仍由规则裁决。</p>
        <div class="field-row wrap">
          <label class="switch-row"><input type="checkbox" data-role="ai-enabled" ${ai.enabled ? "checked" : ""}/> 启用 AI 增强</label>
        </div>
        <div class="field-row">
          <span class="field-label">Base URL</span>
          <input class="input" data-role="ai-base" list="eden-base-presets" placeholder="https://api.openai.com/v1" value="${escapeHtml(ai.baseUrl)}" autocomplete="off" />
        </div>
        <datalist id="eden-base-presets">
          ${BASE_URL_PRESETS.map((p) => `<option value="${escapeHtml(p.value)}">${escapeHtml(p.label)}</option>`).join("")}
        </datalist>
        <div class="field-row">
          <span class="field-label">模型名</span>
          <input class="input" data-role="ai-model" placeholder="例如 gpt-4o-mini / deepseek-chat / qwen-plus" value="${escapeHtml(ai.model)}" autocomplete="off" />
        </div>
        <div class="field-row">
          <span class="field-label">API Key</span>
          <input class="input" type="password" data-role="ai-key" placeholder="sk-…" value="${escapeHtml(ai.apiKey)}" autocomplete="off" />
        </div>
        <div class="field-row">
          <span class="field-label">温度</span>
          <div class="range-row">
            <input type="range" data-role="ai-temp" min="0" max="1.2" step="0.1" value="${ai.temperature}" />
            <span class="mono" data-role="ai-temp-val" style="width:28px;text-align:right">${ai.temperature.toFixed(1)}</span>
          </div>
        </div>
        <div class="field-hint">常见填法：DeepSeek 用 Base URL <code>https://api.deepseek.com/v1</code> + 模型 <code>deepseek-chat</code>；OpenAI 用 <code>https://api.openai.com/v1</code> + <code>gpt-4o-mini</code>；本地 Ollama 可填 <code>http://localhost:11434/v1</code> + 本地模型名（Key 可随便填 <code>ollama</code>）。你的密钥只存在本机，请求从浏览器直达模型服务商，不经过任何第三方服务器。</div>
        <div class="field-row wrap">
          <button class="btn" data-role="ai-test">测试连接</button>
          <button class="btn primary" data-role="ai-save">保存 AI 设置</button>
          <span class="field-hint" data-role="ai-status" style="margin:0"></span>
        </div>
      </div>

      <div class="settings-section">
        <h3>声音</h3>
        <div class="field-row">
          <span class="field-label">音量</span>
          <div class="range-row">
            <input type="range" data-role="volume" min="0" max="1" step="0.05" value="${initial.volume}" />
            <span class="mono" data-role="volume-val" style="width:36px;text-align:right">${Math.round(initial.volume * 100)}%</span>
          </div>
          <label class="switch-row"><input type="checkbox" data-role="muted" ${initial.muted ? "checked" : ""}/> 静音</label>
        </div>
        <div class="field-hint">音效由 WebAudio 实时合成（烹饪、脚步、工作、警钟、天机微动等），不依赖外部音频文件。</div>
      </div>

      <div class="settings-section">
        <h3>画面与建筑</h3>
        <p class="sec-desc">两种建筑外观可随时切换：<b>立体屋壳</b>用伪 3D 外墙与屋顶完整罩住室内，走进屋里时屋顶向上滑起露出箱庭；<b>开顶箱庭</b>像星露谷式的剖面房，室内家具始终可见。</p>
        <div class="field-row wrap">
          <label class="switch-row"><input type="radio" name="building-mode" data-role="bld-shell" value="shell" ${initial.buildingMode !== "open" ? "checked" : ""}/> 立体屋壳（进屋切换）</label>
          <label class="switch-row"><input type="radio" name="building-mode" data-role="bld-open" value="open" ${initial.buildingMode === "open" ? "checked" : ""}/> 开顶箱庭（始终可见）</label>
        </div>
        <div class="field-row">
          <span class="field-label">镜头缩放</span>
          <div class="range-row">
            <input type="range" data-role="zoom" min="1" max="3" step="0.25" value="${initial.zoom}" />
            <span class="mono" data-role="zoom-val" style="width:44px;text-align:right">${Math.round(initial.zoom * 100)}%</span>
          </div>
        </div>
        <div class="field-hint">100% 可看到更大范围，300% 更贴近人物；滚轮或键盘 <code>-</code> / <code>=</code> 也能随时缩放，点 HUD 百分比可回到 200%。</div>
      </div>

      <div class="settings-section">
        <h3>存档与导入导出</h3>
        <p class="sec-desc">新存档库使用独立命名空间 <span class="mono">eden-world-v2</span>，不会读取或删除旧原型存档。每 15 秒及关键事件自动保存到自动档；“读取”会把该档载入自动档并重新载入页面。</p>
        <div data-role="slots"><div class="field-hint">正在读取存档列表…</div></div>
        <div class="field-row wrap" style="margin-top:8px">
          <button class="btn" data-role="slots-save-now">手动保存自动档</button>
          <button class="btn" data-role="export">导出当前存档 JSON</button>
          <button class="btn" data-role="import-btn">导入存档文件</button>
          <input type="file" accept=".json,application/json" data-role="import-input" class="hidden" />
          <button class="btn danger" data-role="new-game">重开新游戏（清空自动档）</button>
        </div>
        <div class="field-status" data-role="save-status" style="display:none"></div>
      </div>

      <details class="debug-details">
        <summary>调试与验收工具（开发/验收用，正常游玩可忽略）</summary>
        <div class="settings-section" style="margin-bottom:0;background:rgba(255,250,238,0.45)">
          <div class="debug-grid">
            <div class="debug-row">
              <label>灾害类型
                <select data-role="dbg-type">
                  ${Object.entries(DISASTER_DEFS).map(([k, d]) => `<option value="${k}">${escapeHtml(d.name)}</option>`).join("")}
                </select>
              </label>
              <label>聚落
                <select data-role="dbg-sid">
                  ${SETTLEMENTS.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}（${escapeHtml(FACTIONS[s.factionId].shortName)}）</option>`).join("")}
                </select>
              </label>
            </div>
            <div class="debug-row">
              <label>强度
                <select data-role="dbg-sev">
                  <option value="1">1 轻微</option>
                  <option value="2" selected>2 中等</option>
                  <option value="3">3 严重</option>
                </select>
              </label>
              <label><input type="checkbox" data-role="dbg-skip" checked/> 跳过前兆（直接预警）</label>
              <button class="btn small danger" data-role="dbg-trigger">触发灾害</button>
            </div>
          </div>
          <div class="debug-row" style="margin-top:8px">
            <span style="font-size:11.5px;color:#5b4630">推进当前灾害阶段：</span>
            <button class="btn small" data-dbg-phase="warning">预警</button>
            <button class="btn small" data-dbg-phase="impact">冲击</button>
            <button class="btn small" data-dbg-phase="recede">退去</button>
            <button class="btn small" data-dbg-phase="recovery">恢复</button>
          </div>
          <div class="debug-row" style="margin-top:8px">
            <button class="btn small" data-role="dbg-jump">跳到首场灾害当日 07:00（第 17 日）</button>
            <button class="btn small" data-role="dbg-advance">推进 1 游戏小时</button>
            <button class="btn small" data-role="dbg-projects">完成当前工程</button>
            <button class="btn small" data-role="dbg-food">补充食材（+4 胡萝卜 +1 面包）</button>
          </div>
          <div class="field-hint" style="margin-top:8px">提示：触发后关闭面板即可观察灾害动画；预警/冲击阶段聚落里会出现防备任务与居民反应，洪水会漫过低地，山火有火点与烟。也可以直接走进任意房屋查看室内剖面。</div>
        </div>
      </details>
    </div>
  `;

  const q = <T extends HTMLElement>(role: string): T => card.querySelector<T>(`[data-role="${role}"]`)!;

  card.querySelector('[data-role="close"]')?.addEventListener("click", () => modalHost.close("settings"));

  // ── 声音（即时生效）──
  const volumeInput = q<HTMLInputElement>("volume");
  const volumeVal = q<HTMLElement>("volume-val");
  const mutedInput = q<HTMLInputElement>("muted");
  const applySound = (): void => {
    const cur = opts.getSettings();
    const next: GameSettings = { ...cur, volume: Number(volumeInput.value), muted: mutedInput.checked };
    volumeVal.textContent = `${Math.round(next.volume * 100)}%`;
    opts.applySettings(next, false);
  };
  volumeInput.addEventListener("input", applySound);
  mutedInput.addEventListener("change", applySound);

  // ── 画面与建筑（即时生效）──
  const zoomInput = q<HTMLInputElement>("zoom");
  const zoomVal = q<HTMLElement>("zoom-val");
  const bldShell = q<HTMLInputElement>("bld-shell");
  const bldOpen = q<HTMLInputElement>("bld-open");
  const applyView = (): void => {
    const cur = opts.getSettings();
    const buildingMode: BuildingMode = bldOpen.checked ? "open" : "shell";
    const zoom = clampZoom(Number(zoomInput.value));
    zoomVal.textContent = `${Math.round(zoom * 100)}%`;
    opts.applySettings({ ...cur, zoom, buildingMode }, false);
  };
  zoomInput.addEventListener("input", applyView);
  bldShell.addEventListener("change", applyView);
  bldOpen.addEventListener("change", applyView);

  // ── AI 设置 ──
  const aiEnabled = q<HTMLInputElement>("ai-enabled");
  const aiBase = q<HTMLInputElement>("ai-base");
  const aiModel = q<HTMLInputElement>("ai-model");
  const aiKey = q<HTMLInputElement>("ai-key");
  const aiTemp = q<HTMLInputElement>("ai-temp");
  const aiTempVal = q<HTMLElement>("ai-temp-val");
  const aiStatus = q<HTMLElement>("ai-status");
  aiTemp.addEventListener("input", () => {
    aiTempVal.textContent = Number(aiTemp.value).toFixed(1);
  });

  const collectAi = (forceEnabled?: boolean): AiSettings => {
    const cur = opts.getSettings().ai;
    return {
      enabled: forceEnabled ?? aiEnabled.checked,
      baseUrl: aiBase.value.trim(),
      model: aiModel.value.trim(),
      apiKey: aiKey.value.trim(),
      temperature: Math.min(1.5, Math.max(0, Number(aiTemp.value) || 0)),
      timeoutMs: cur.timeoutMs || 12000,
    };
  };
  const setAiStatus = (text: string, cls = ""): void => {
    aiStatus.textContent = text;
    aiStatus.className = `field-hint ${cls}`;
    if (cls === "ok") aiStatus.style.color = "#3d5d28";
    else if (cls === "err") aiStatus.style.color = "#8c3220";
    else aiStatus.style.color = "";
  };
  const validateCandidate = (cand: AiSettings): string | null => {
    if (!cand.baseUrl) return "请填写 Base URL。";
    if (!/^https?:\/\//i.test(cand.baseUrl)) return "Base URL 需以 http:// 或 https:// 开头。";
    if (!cand.model) return "请填写模型名。";
    if (!cand.apiKey) return "请填写 API Key（本地无鉴权服务可随便填一个）。";
    try {
      const u = new URL(cand.baseUrl);
      if (u.protocol === "https:" && window.location.protocol === "https:" && u.origin !== window.location.origin) {
        // 仅提醒可能性，真正是否被 CORS 拦截由测试连接验证
      }
    } catch {
      return "Base URL 格式无法解析。";
    }
    return null;
  };

  const testBtn = q<HTMLButtonElement>("ai-test");
  testBtn.addEventListener("click", async () => {
    const cand = collectAi(true);
    const err = validateCandidate(cand);
    if (err) {
      setAiStatus(err, "err");
      return;
    }
    testBtn.disabled = true;
    const old = testBtn.textContent;
    testBtn.textContent = "测试中…";
    setAiStatus("正在连接模型服务…");
    const res = await testConnection(cand);
    if (!modalHost.isOpen("settings")) return;
    testBtn.disabled = false;
    testBtn.textContent = old;
    setAiStatus(res.message, res.ok ? "ok" : "err");
  });

  q<HTMLButtonElement>("ai-save").addEventListener("click", () => {
    const cur = opts.getSettings();
    const cand = collectAi();
    if (cand.enabled) {
      const err = validateCandidate(cand);
      if (err) {
        setAiStatus(err, "err");
        return;
      }
    }
    opts.applySettings({ ...cur, ai: cand }, true);
    setAiStatus(cand.enabled ? "已保存：AI 已启用，下次对话与祈愿将优先使用。" : "已保存：AI 已关闭，将使用离线规则。", "ok");
  });

  // ── 存档 ──
  const slotsEl = q<HTMLElement>("slots");
  const saveStatusEl = q<HTMLElement>("save-status");
  let busy = false;
  const setSaveStatus = (text: string, cls = ""): void => {
    saveStatusEl.style.display = "block";
    saveStatusEl.textContent = text;
    saveStatusEl.className = `field-status ${cls}`;
  };

  const renderSlots = async (): Promise<void> => {
    const infos = await listSlots();
    if (!modalHost.isOpen("settings")) return;
    slotsEl.innerHTML = infos
      .map((s) => {
        const info = s.exists ? `第 ${s.day} 日 · ${formatSavedAt(s.savedAt)} · ${s.label || "无备注"}` : "（空）";
        const canSave = s.slot !== "auto";
        return `
          <div class="slot-row" data-slot-row="${s.slot}">
            <span class="slot-name">${SLOT_NAMES[s.slot]}</span>
            <span class="slot-info">${escapeHtml(info)}</span>
            ${canSave ? `<button class="btn small" data-slot-save="${s.slot}" ${busy ? "disabled" : ""}>存到此档</button>` : ""}
            <button class="btn small primary" data-slot-load="${s.slot}" ${s.exists && !busy ? "" : "disabled"}>读取</button>
            ${canSave ? `<button class="btn small ghost" style="color:#8c3220;border-color:rgba(140,50,32,0.35)" data-slot-del="${s.slot}" ${s.exists && !busy ? "" : "disabled"}>清空</button>` : ""}
          </div>`;
      })
      .join("");
  };
  void renderSlots();

  slotsEl.addEventListener("click", async (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!target) return;
    if (target.dataset.slotSave) {
      if (busy) return;
      const slot = target.dataset.slotSave as SaveSlot;
      busy = true;
      const ok = await saveSlot(slot, engine.exportState(), `第 ${engine.day} 日`);
      busy = false;
      setSaveStatus(ok ? `已保存到${SLOT_NAMES[slot]}（第 ${engine.day} 日）。` : "保存失败：浏览器存储不可用。", ok ? "ok" : "err");
      await renderSlots();
    } else if (target.dataset.slotLoad) {
      if (busy) return;
      const slot = target.dataset.slotLoad as SaveSlot;
      busy = true;
      target.disabled = true;
      const rec = await loadSlot(slot);
      if (!rec) {
        busy = false;
        setSaveStatus(`${SLOT_NAMES[slot]}读取失败：存档损坏或不存在。`, "err");
        await renderSlots();
        return;
      }
      setSaveStatus(`正在读取${SLOT_NAMES[slot]}并重新载入…`, "ok");
      await opts.loadAndReload(rec.state, rec.label || `第 ${Math.floor(rec.state.totalMinutes / 1440) + 1} 日`);
    } else if (target.dataset.slotDel) {
      if (busy) return;
      const slot = target.dataset.slotDel as SaveSlot;
      busy = true;
      await deleteSlot(slot);
      busy = false;
      setSaveStatus(`已清空${SLOT_NAMES[slot]}。`, "ok");
      await renderSlots();
    }
  });

  q<HTMLButtonElement>("slots-save-now").addEventListener("click", async () => {
    const ok = await saveSlot("auto", engine.exportState(), `第 ${engine.day} 日`);
    setSaveStatus(ok ? `已保存自动档（第 ${engine.day} 日）。` : "保存失败：浏览器存储不可用。", ok ? "ok" : "err");
    await renderSlots();
  });

  q<HTMLButtonElement>("export").addEventListener("click", () => {
    try {
      const state = engine.exportState();
      const payload = {
        slot: "export",
        state,
        savedAt: Date.now(),
        label: `第 ${engine.day} 日`,
        version: state.version,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
      a.href = url;
      a.download = `eden-world-day${engine.day}-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setSaveStatus("已导出当前存档 JSON 文件。", "ok");
      opts.onToast("存档已导出，可妥善保管或换设备导入。", "good");
    } catch (err) {
      setSaveStatus(`导出失败：${err instanceof Error ? err.message : String(err)}`, "err");
    }
  });

  const importInput = q<HTMLInputElement>("import-input");
  q<HTMLButtonElement>("import-btn").addEventListener("click", () => importInput.click());
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const res = validateSaveState(text);
      if (!res.ok) {
        setSaveStatus(`导入失败：${res.error}`, "err");
        return;
      }
      setSaveStatus("存档校验通过，正在导入并重新载入…", "ok");
      await opts.loadAndReload(res.state, "导入的存档");
      opts.onToast("存档导入成功。", "good");
    } catch (err) {
      setSaveStatus(`导入失败：${err instanceof Error ? err.message : String(err)}`, "err");
    }
  });

  const newGameBtn = q<HTMLButtonElement>("new-game");
  let confirmingNew = false;
  let confirmTimer = 0;
  newGameBtn.addEventListener("click", async () => {
    if (!confirmingNew) {
      confirmingNew = true;
      newGameBtn.textContent = "再点一次确认重开（会清空自动档）";
      confirmTimer = window.setTimeout(() => {
        confirmingNew = false;
        newGameBtn.textContent = "重开新游戏（清空自动档）";
      }, 4000);
      return;
    }
    if (confirmTimer) window.clearTimeout(confirmTimer);
    confirmingNew = false;
    setSaveStatus("正在重开新游戏…", "ok");
    await opts.resetNewGameAndReload();
  });

  // ── 调试 ──
  const closeForDebug = (closePanel: boolean): void => {
    if (closePanel) modalHost.close("settings");
    opts.onAfterDebug?.(closePanel);
  };
  q<HTMLButtonElement>("dbg-trigger").addEventListener("click", () => {
    const type = q<HTMLSelectElement>("dbg-type").value as DisasterType;
    const sid = q<HTMLSelectElement>("dbg-sid").value as SettlementId;
    const sev = Number(q<HTMLSelectElement>("dbg-sev").value) as 1 | 2 | 3;
    const skip = q<HTMLInputElement>("dbg-skip").checked;
    engine.debugTriggerDisaster(type, sid, sev, skip);
    const name = DISASTER_DEFS[type].name;
    const sname = SETTLEMENT_MAP[sid].name;
    opts.onToast(`已触发：${sname}的${name}（${skip ? "跳过前兆，即将预警" : "从前兆开始"}）。`, "warn");
    closeForDebug(true);
  });
  card.querySelectorAll<HTMLButtonElement>("button[data-dbg-phase]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const phase = btn.dataset.dbgPhase as "warning" | "impact" | "recede" | "recovery";
      if (!engine.state.disaster) {
        opts.onToast("当前没有活跃灾害，先触发一场，或跳到首场灾害当日等待预警。", "warn");
        return;
      }
      engine.debugSkipDisasterPhase(phase);
      opts.onToast(`已推进到「${phase === "warning" ? "预警" : phase === "impact" ? "冲击" : phase === "recede" ? "退去" : "恢复"}」阶段。`, "info");
      closeForDebug(true);
    });
  });
  q<HTMLButtonElement>("dbg-jump").addEventListener("click", () => {
    engine.debugForceDayForDisaster();
    opts.onToast("已跳到第 17 日 07:00：首场灾害一小时后拉响预警。", "info");
    closeForDebug(true);
  });
  q<HTMLButtonElement>("dbg-advance").addEventListener("click", () => {
    engine.advanceGameMinutes(60);
    opts.onToast("时间推进了 1 个游戏小时。", "info");
    opts.onAfterDebug?.(false);
    void renderSlots();
  });
  q<HTMLButtonElement>("dbg-projects").addEventListener("click", () => {
    engine.debugCompleteProjects();
    opts.onToast("调试：已直接完成当前工程。", "good");
    opts.onAfterDebug?.(false);
  });
  q<HTMLButtonElement>("dbg-food").addEventListener("click", () => {
    engine.debugGiveFood();
    opts.onToast("调试：已补充 4 根胡萝卜、1 个面包。", "good");
    opts.onAfterDebug?.(false);
  });

  // 点击“测试连接”等异步完成后若已关闭面板则不再操作 DOM 的保护已内建
  modalHost.open("settings", card, {
    dismissible: true,
    refresh: () => {
      void renderSlots();
    },
  });
  void renderSlots();
}