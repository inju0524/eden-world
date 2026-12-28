import { describe, expect, it } from "vitest";
import { clampZoom, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "../save/settings";

describe("镜头缩放设置", () => {
  it("默认 2.0×，范围 1.0–3.0×，步进 0.25", () => {
    expect(ZOOM_DEFAULT).toBe(2);
    expect(ZOOM_MIN).toBe(1);
    expect(ZOOM_MAX).toBe(3);
    expect(ZOOM_STEP).toBe(0.25);
  });

  it("clampZoom 收敛越界值并吸附到 0.25 步进", () => {
    expect(clampZoom(0)).toBe(1);
    expect(clampZoom(-5)).toBe(1);
    expect(clampZoom(9)).toBe(3);
    expect(clampZoom(1.1)).toBe(1);
    expect(clampZoom(1.13)).toBe(1.25);
    expect(clampZoom(2.37)).toBe(2.25);
    expect(clampZoom(2.38)).toBe(2.5);
    expect(clampZoom(2.99)).toBe(3);
    expect(clampZoom(Number.NaN)).toBe(2);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(2);
  });
});