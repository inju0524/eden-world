import { z } from "zod";
import { DEFAULT_AI_SETTINGS, type AiSettings } from "../ai/openai";

export type BuildingMode = "shell" | "open";

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 3;
export const ZOOM_STEP = 0.25;
export const ZOOM_DEFAULT = 2;

/** 把任意输入收敛到 1.00×–3.00×、0.25 步进的镜头缩放。 */
export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return ZOOM_DEFAULT;
  const snapped = Math.round(value / ZOOM_STEP) * ZOOM_STEP;
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, snapped)) * 100) / 100;
}

export interface GameSettings {
  volume: number; // 0..1
  muted: boolean;
  ai: AiSettings;
  zoom: number; // 1..3，默认 2
  buildingMode: BuildingMode;
}

export const SETTINGS_STORAGE_KEY = "eden-world-v2:settings";

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  volume: 0.6,
  muted: false,
  ai: { ...DEFAULT_AI_SETTINGS },
  zoom: ZOOM_DEFAULT,
  buildingMode: "shell",
};

const AiSettingsSchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string(),
  model: z.string(),
  apiKey: z.string(),
  temperature: z.number(),
  timeoutMs: z.number(),
});

const GameSettingsSchema = z.object({
  volume: z.number(),
  muted: z.boolean(),
  ai: AiSettingsSchema,
  zoom: z.number().optional(),
  buildingMode: z.string().optional(),
});

/** 从 localStorage 读取设置；旧存档键 eden-save 不读不删。 */
export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GAME_SETTINGS, ai: { ...DEFAULT_AI_SETTINGS } };
    const parsed = GameSettingsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return { ...DEFAULT_GAME_SETTINGS, ai: { ...DEFAULT_AI_SETTINGS } };
    const s = parsed.data;
    return {
      volume: Math.min(1, Math.max(0, s.volume)),
      muted: s.muted,
      ai: {
        enabled: s.ai.enabled,
        baseUrl: s.ai.baseUrl || DEFAULT_AI_SETTINGS.baseUrl,
        model: s.ai.model,
        apiKey: s.ai.apiKey,
        temperature: Math.min(1.5, Math.max(0, s.ai.temperature)),
        timeoutMs: Math.min(30000, Math.max(3000, s.ai.timeoutMs || DEFAULT_AI_SETTINGS.timeoutMs)),
      },
      zoom: clampZoom(s.zoom ?? ZOOM_DEFAULT),
      buildingMode: s.buildingMode === "open" ? "open" : "shell",
    };
  } catch {
    return { ...DEFAULT_GAME_SETTINGS, ai: { ...DEFAULT_AI_SETTINGS } };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 存储不可用（隐私模式等）时静默忽略，游戏仍可离线游玩
  }
}