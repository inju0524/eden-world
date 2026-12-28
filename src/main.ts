import "@fontsource/noto-serif-sc/400.css";
import "@fontsource/noto-serif-sc/600.css";
import "@fontsource/noto-serif-sc/700.css";
import "@fontsource/dm-mono/400.css";
import "./style.css";
import Phaser from "phaser";
import { GameEngine, type SimEvent } from "./sim/engine";
import { DISASTER_DEFS, SETTLEMENT_MAP } from "./data/content";
import type { GameState } from "./sim/types";
import { GameScene, type SceneHooks } from "./render/GameScene";
import { BootScene } from "./render/assets";
import { isAiReady } from "./ai/openai";
import { clampZoom, loadSettings, saveSettings, ZOOM_STEP, type GameSettings } from "./save/settings";
import { listSlots, loadSlot, saveSlot, type SaveSlot } from "./save/db";
import { SoundManager } from "./ui/audio";
import { Hud } from "./ui/hud";
import { ModalHost } from "./ui/modal";
import { DialogueController } from "./ui/dialogue";
import { GodPanelController } from "./ui/godPanel";
import { openJournal } from "./ui/journal";
import { openMapPanel } from "./ui/mapPanel";
import { openInventory } from "./ui/inventory";
import { openSettingsPanel } from "./ui/settings";
import { openGuide } from "./ui/guide";
import { renderStartScreen, hideStartScreen, showStartScreen } from "./ui/startScreen";
import { disasterPhaseTitle, settlementName } from "./ui/format";
import { getUsableInteraction } from "./ui/interactions";

const GUIDE_SEEN_KEY = "eden-world-v2:guide-seen";

const engine = new GameEngine();
let gameSettings: GameSettings = loadSettings();
const sound = new SoundManager();
sound.volume = gameSettings.volume;
sound.muted = gameSettings.muted;

const hud = new Hud((action) => handleHudAction(action));
const modalHost = new ModalHost();
let dialogue!: DialogueController;
let godPanel!: GodPanelController;

let scene: GameScene | null = null;
let phaserGame: Phaser.Game | null = null;
let started = false;
let userPaused = false;
let autoSaveEnabled = true;
let saveInFlight = false;
let saveQueued = false;
let saveDebounceTimer = 0;

function recreateControllers(): void {
  dialogue = new DialogueController({
    engine,
    modalHost,
    getSettings: () => gameSettings.ai,
    onToast: (text, tone) => hud.toast(text, tone),
    onOutcome: () => {
      modalHost.refresh();
      refreshHud();
      scheduleAutoSave(1200);
    },
  });
  godPanel = new GodPanelController({
    engine,
    modalHost,
    getSettings: () => gameSettings.ai,
    onToast: (text, tone) => hud.toast(text, tone),
    onApplied: () => {
      modalHost.refresh();
      refreshHud();
      scheduleAutoSave(800);
    },
  });
}
recreateControllers();

modalHost.onChange = () => {
  applySceneState();
  refreshHud();
};

// ───────────────────────── 场景状态 / HUD ─────────────────────────

function applySceneState(): void {
  if (!scene) return;
  const blocked = !started || modalHost.hasAny();
  scene.uiBlocked = blocked;
  scene.timePaused = blocked || userPaused;
}

function refreshHud(): void {
  if (!started) return;
  const ai = gameSettings.ai;
  const online = isAiReady(ai);
  hud.update(engine, {
    godBadge: "",
    godBadgeTitle: online ? `已启用 AI 增强：${ai.model}` : "未配置 AI 或已关闭：使用离线规则引擎（按 Esc 在设置中接入）",
    godOnline: online,
    paused: userPaused,
    uiBlocked: modalHost.hasAny(),
    started,
    zoom: gameSettings.zoom,
  });
}

// ───────────────────────── 自动存档 ─────────────────────────

function requestAutoSave(): void {
  if (!started || !autoSaveEnabled) return;
  if (saveInFlight) {
    saveQueued = true;
    return;
  }
  saveInFlight = true;
  const snapshot = engine.exportState();
  const label = `第 ${engine.day} 日`;
  void saveSlot("auto", snapshot, label).then((ok) => {
    saveInFlight = false;
    if (ok) {
      const d = new Date();
      hud.setSaveStatus(`已自动保存 · ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
      if (modalHost.isOpen("settings")) modalHost.refresh();
    } else {
      hud.setSaveStatus("自动保存失败（浏览器存储不可用）");
    }
    if (saveQueued) {
      saveQueued = false;
      window.setTimeout(() => requestAutoSave(), 250);
    }
  });
}

function scheduleAutoSave(delayMs = 1500): void {
  if (!started || !autoSaveEnabled) return;
  if (saveDebounceTimer) window.clearTimeout(saveDebounceTimer);
  saveDebounceTimer = window.setTimeout(() => {
    saveDebounceTimer = 0;
    requestAutoSave();
  }, delayMs);
}

async function loadAndReload(state: GameState, label?: string): Promise<void> {
  autoSaveEnabled = false;
  const ok = await saveSlot("auto", state, label ?? "");
  if (!ok) {
    autoSaveEnabled = true;
    hud.toast("写入自动档失败，存档未载入。", "bad");
    return;
  }
  window.location.reload();
}

async function resetNewGameAndReload(): Promise<void> {
  autoSaveEnabled = false;
  engine.resetNewGame();
  const ok = await saveSlot("auto", engine.exportState(), "新旅程");
  if (!ok) {
    autoSaveEnabled = true;
    hud.toast("重开失败：浏览器存储不可用。", "bad");
    return;
  }
  window.location.reload();
}

// ───────────────────────── 模拟事件 ─────────────────────────

function handleSimEvent(ev: SimEvent): void {
  switch (ev.type) {
    case "sfx":
      sound.play(ev.name);
      break;
    case "toast":
      hud.toast(ev.text, ev.tone ?? "info");
      break;
    case "god":
      hud.toast(`天机微动：${ev.text}`, "god");
      sound.play("omen");
      break;
    case "fx":
      break;
    case "disasterPhase": {
      const d = engine.state.disaster;
      const def = d ? DISASTER_DEFS[d.type] : null;
      const sname = d ? settlementName(d.targetSettlementId) : "";
      if (def && d) {
        if (ev.phase === "warning") {
          hud.announce(`${disasterPhaseTitle(d.type, "warning")}`, `${sname} · ${def.prepText}`, 4600);
        } else if (ev.phase === "impact") {
          hud.announce(`${disasterPhaseTitle(d.type, "impact")}！`, ev.text, 4200);
        } else if (ev.phase === "recede") {
          hud.announce(disasterPhaseTitle(d.type, "recede"), `${sname}开始善后`, 3400);
          sound.play("recover");
        } else if (ev.phase === "recovery") {
          hud.announce("灾后恢复", ev.text, 3200);
          sound.play("prep");
        }
      }
      if ((ev.phase === "warning" || ev.phase === "impact") && dialogue.isActive()) {
        dialogue.interrupt();
        hud.toast("警钟大作，谈话被打断了！", "warn");
      }
      modalHost.refresh();
      scheduleAutoSave(400);
      break;
    }
    case "disasterPeak":
      scheduleAutoSave(800);
      break;
    case "disasterDone":
      modalHost.refresh();
      scheduleAutoSave(400);
      break;
    case "dayChanged":
      scheduleAutoSave(400);
      break;
    case "worldChanged":
      modalHost.refresh();
      scheduleAutoSave(600);
      break;
    default:
      break;
  }
}

const hooks: SceneHooks = {
  onSceneReady: () => {
    window.setTimeout(handleSceneReady, 0);
  },
  onSimEvent: (ev) => handleSimEvent(ev),
};

// ───────────────────────── 启动界面与会话 ─────────────────────────

function handleSceneReady(): void {
  if (!phaserGame) return;
  scene = phaserGame.scene.getScene("Game") as GameScene;
  scene.applyViewSettings({ zoom: gameSettings.zoom, buildingMode: gameSettings.buildingMode }, true);
  applySceneState();
  refreshHud();
  const veil = document.getElementById("boot-veil");
  if (veil) {
    veil.classList.add("fade-out");
    window.setTimeout(() => {
      veil.remove();
      void refreshStartSlots();
    }, 430);
  } else {
    void refreshStartSlots();
  }
}

async function refreshStartSlots(): Promise<void> {
  const slots = await listSlots();
  renderStartScreen({
    slots,
    onContinue: () => void startContinue(),
    onNewGame: () => void startNew(),
    onLoadSlot: (slot) => void startFromSlot(slot),
    onOpenSettings: () => openSettingsPanelNow(),
  });
  showStartScreen();
}

async function startContinue(): Promise<void> {
  sound.unlock();
  const rec = await loadSlot("auto");
  if (!rec) {
    hud.toast("自动存档不可用（可能已损坏），请开始新的旅程。", "warn");
    await refreshStartSlots();
    return;
  }
  await beginSession("continue", rec.state);
}

async function startFromSlot(slot: SaveSlot): Promise<void> {
  sound.unlock();
  const rec = await loadSlot(slot);
  if (!rec) {
    hud.toast("这个存档读取失败或已损坏。", "warn");
    await refreshStartSlots();
    return;
  }
  await beginSession("loaded", rec.state);
}

async function startNew(): Promise<void> {
  sound.unlock();
  await beginSession("new");
}

async function beginSession(mode: "new" | "continue" | "loaded", state?: GameState): Promise<void> {
  if (modalHost.hasAny()) modalHost.close();
  autoSaveEnabled = true;
  userPaused = false;
  if (mode === "new") {
    engine.resetNewGame();
  } else if (state) {
    engine.loadState(state);
  }
  recreateControllers();
  started = true;
  hideStartScreen();
  hud.show();
  applySceneState();
  refreshHud();
  hud.setSaveStatus(mode === "new" ? "新旅程已开始" : "已载入存档");
  hud.toast(mode === "new" ? "你在河畔村醒来，异世界的生活开始了。" : "旅途继续。", "good");
  scheduleAutoSave(200);
  const guideSeen = (() => {
    try {
      return localStorage.getItem(GUIDE_SEEN_KEY) === "1";
    } catch {
      return false;
    }
  })();
  if (mode === "new" && !guideSeen) {
    openGuideNow();
  }
}

function openGuideNow(): void {
  openGuide({
    modalHost,
    onClose: () => {
      try {
        localStorage.setItem(GUIDE_SEEN_KEY, "1");
      } catch {
        // 忽略
      }
      applySceneState();
      refreshHud();
    },
  });
}

// ───────────────────────── 面板打开与交互 ─────────────────────────

function openSettingsPanelNow(): void {
  sound.unlock();
  if (modalHost.hasAny()) modalHost.close();
  openSettingsPanel({
    engine,
    modalHost,
    getSettings: () => gameSettings,
    applySettings: (next, announce) => {
      gameSettings = next;
      saveSettings(gameSettings);
      sound.volume = gameSettings.volume;
      sound.muted = gameSettings.muted;
      scene?.applyViewSettings({ zoom: gameSettings.zoom, buildingMode: gameSettings.buildingMode });
      if (announce) hud.toast("设置已保存。", "good");
      refreshHud();
    },
    onToast: (text, tone) => hud.toast(text, tone),
    loadAndReload,
    resetNewGameAndReload,
    onAfterDebug: () => {
      modalHost.refresh();
      refreshHud();
    },
  });
}

function openGodPanelNow(): void {
  godPanel.open();
}

function openInventoryPanel(): void {
  openInventory({
    engine,
    modalHost,
    onToast: (text, tone) => hud.toast(text, tone),
    onChanged: () => {
      refreshHud();
      scheduleAutoSave(800);
    },
  });
}

function togglePanel(name: "god" | "journal" | "map" | "inventory"): void {
  sound.unlock();
  if (modalHost.isOpen(name)) {
    modalHost.close();
    sound.play("close");
    return;
  }
  if (modalHost.hasAny()) modalHost.close();
  if (name === "god") {
    sound.play("open");
    openGodPanelNow();
  } else if (name === "journal") {
    sound.play("open");
    openJournal({ engine, modalHost });
  } else if (name === "map") {
    sound.play("open");
    openMapPanel({ engine, modalHost });
  } else if (name === "inventory") {
    sound.play("open");
    openInventoryPanel();
  }
}

function setGameZoom(nextRaw: number): void {
  const zoom = clampZoom(nextRaw);
  if (zoom === gameSettings.zoom) return;
  gameSettings = { ...gameSettings, zoom };
  saveSettings(gameSettings);
  scene?.setZoomTarget(zoom);
  refreshHud();
}

function handleHudAction(action: string): void {
  if (!started) return;
  sound.unlock();
  sound.play("click");
  if (action === "zoom-in" || action === "zoom-out" || action === "zoom-reset") {
    if (action === "zoom-reset") setGameZoom(2);
    else setGameZoom(gameSettings.zoom + (action === "zoom-in" ? ZOOM_STEP : -ZOOM_STEP));
    return;
  }
  if (action === "settings") {
    if (modalHost.isOpen("settings")) {
      modalHost.close();
      sound.play("close");
    } else {
      openSettingsPanelNow();
    }
    return;
  }
  if (action === "god" || action === "journal" || action === "map" || action === "inventory") {
    togglePanel(action);
  }
}

function doInteract(): void {
  if (!started || modalHost.hasAny() || userPaused) return;
  sound.unlock();
  const info = getUsableInteraction(engine);
  if (!info) return;
  const res = engine.performInteraction();
  if (res.kind === "npc" && res.npcId) {
    sound.play("open");
    dialogue.open(res.npcId);
    return;
  }
  if (res.kind === "ui") {
    if (res.ui === "inventory") openInventoryPanel();
    else if (res.ui === "journal") openJournal({ engine, modalHost, settlementId: info.kind === "notice" ? info.settlementId : undefined });
    else if (res.ui === "map") openMapPanel({ engine, modalHost });
    return;
  }
  if (res.text) {
    hud.toast(res.text, res.tone ?? "info");
    if (res.tone === "good") sound.play("complete");
    else if (res.tone === "warn" || res.tone === "bad") sound.play("prep");
    else sound.play("work");
  }
  refreshHud();
  scheduleAutoSave(1200);
}

// ───────────────────────── 全局输入 ─────────────────────────

window.addEventListener("pointerdown", () => sound.unlock(), { passive: true });

// 滚轮缩放：仅在游戏画面区域内、未打开面板/暂停/开始时生效；Ctrl+滚轮留给浏览器缩放
window.addEventListener(
  "wheel",
  (e) => {
    if (!started || modalHost.hasAny() || userPaused) return;
    if (e.ctrlKey || e.metaKey || e.deltaY === 0) return;
    const root = document.getElementById("game-root");
    const target = e.target;
    if (!root || !(target instanceof Node) || !root.contains(target)) return;
    e.preventDefault();
    setGameZoom(gameSettings.zoom + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
  },
  { passive: false },
);

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName ?? "";
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!target?.isContentEditable;
  if (e.key === "Escape") {
    if (modalHost.hasAny()) {
      e.preventDefault();
      modalHost.close();
      sound.play("close");
      return;
    }
    if (started) {
      e.preventDefault();
      openSettingsPanelNow();
    }
    return;
  }
  if (!started) return;
  if (typing) return;
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === "-" || k === "_" || k === "=" || k === "+" || k === "[" || k === "]") {
    if (modalHost.hasAny() || userPaused) return;
    e.preventDefault();
    const dir = k === "-" || k === "_" || k === "[" ? -1 : 1;
    setGameZoom(gameSettings.zoom + dir * ZOOM_STEP);
    return;
  }
  if (k === "e") {
    e.preventDefault();
    doInteract();
  } else if (k === "g") {
    e.preventDefault();
    togglePanel("god");
  } else if (k === "j") {
    e.preventDefault();
    togglePanel("journal");
  } else if (k === "m") {
    e.preventDefault();
    togglePanel("map");
  } else if (k === "i") {
    e.preventDefault();
    togglePanel("inventory");
  } else if (k === "p") {
    e.preventDefault();
    if (!modalHost.hasAny()) {
      userPaused = !userPaused;
      applySceneState();
      sound.play("click");
      hud.toast(userPaused ? "世界已暂停（按 P 继续）" : "继续旅程。", "info");
    }
  }
});

window.addEventListener("visibilitychange", () => {
  if (document.hidden) requestAutoSave();
});
window.addEventListener("beforeunload", () => {
  requestAutoSave();
});

// ───────────────────────── Phaser 启动 ─────────────────────────

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: "game-root",
  backgroundColor: "#1f2a24",
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: window.innerWidth,
    height: window.innerHeight,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  render: {
    pixelArt: true,
    antialias: false,
    roundPixels: true,
    powerPreference: "high-performance",
  },
  scene: [BootScene, GameScene],
  callbacks: {
    preBoot: (game) => {
      game.registry.set("engine", engine);
      game.registry.set("hooks", hooks);
      game.registry.set("viewSettings", { zoom: gameSettings.zoom, buildingMode: gameSettings.buildingMode });
    },
  },
};

phaserGame = new Phaser.Game(config);

// 开发环境调试句柄：仅供本地自动化验收与排障（生产构建不会挂载）
if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) {
  (window as unknown as { __eden?: unknown }).__eden = {
    engine,
    getScene: () => scene,
    isStarted: () => started,
    getSettings: () => gameSettings,
    setZoom: (z: number) => setGameZoom(z),
  };
}

window.setInterval(refreshHud, 100);
window.setInterval(() => {
  if (started && !document.hidden && !modalHost.hasAny() && !userPaused) requestAutoSave();
}, 15000);

void SETTLEMENT_MAP;