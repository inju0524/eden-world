import { describe, expect, it } from "vitest";
import { GridNav } from "../core/nav";
import { NPC_PROFILES } from "../data/content";
import { getStaticWorld } from "../sim/worldgen";
import { TILE } from "../sim/types";

describe("静态世界生成", () => {
  const world = getStaticWorld();
  const nav = new GridNav(world);

  it("建筑、NPC 与任务点数量符合设计", () => {
    expect(world.buildings.length).toBe(35);
    expect(NPC_PROFILES.length).toBe(37);
    expect(world.fields.length).toBeGreaterThanOrEqual(6);
    expect(world.bridges.length).toBe(3);
    expect(world.pois.length).toBe(5);
    expect(world.routes["r_suiqiao_shuang"]).toBeTruthy();
  });

  it("出生点与所有门口都可站立", () => {
    expect(nav.canStandPx(world.spawn.x, world.spawn.y)).toBe(true);
    for (const b of world.buildings) {
      const out = world.outsideDoorPx(b);
      expect(nav.canStandPx(out.x, out.y), `${b.id} 门外被挡`).toBe(true);
      const door = world.doorCenterPx(b);
      expect(nav.canStandPx(door.x, door.y), `${b.id} 门槛被挡`).toBe(true);
    }
  });

  it("玩家能从出生点进入所有已建成房屋的室内点", () => {
    for (const b of world.buildings) {
      if (b.isProject) continue;
      const target = world.localToPx(b, b.indoorSpot);
      const path = nav.findPathTile(world.spawn, target);
      const last = path[path.length - 1] ?? world.spawn;
      expect(Math.hypot(last.x - target.x, last.y - target.y), `${b.id} 室内不可达`).toBeLessThan(TILE);
      expect(nav.canStandPx(target.x, target.y), `${b.id} 室内点不可站立`).toBe(true);
    }
  });

  it("所有 NPC 的住处、工作点与广场之间可达", () => {
    for (const p of NPC_PROFILES) {
      const spots = world.npcSpots[p.id];
      expect(spots, `${p.id} spots 缺失`).toBeTruthy();
      for (const key of ["homeDoor", "homeInside", "workSpot", "socialSpot", "evacSpot"] as const) {
        const pt = spots[key];
        expect(nav.canStandPx(pt.x, pt.y), `${p.id} ${key} 被挡`).toBe(true);
      }
      const home = world.buildingById[p.homeBuildingId];
      const homePath = nav.findPathTile(spots.homeDoor, spots.homeInside);
      expect(homePath.length, `${p.id} 进不了家 ${home.id}`).toBeGreaterThan(0);
      const workPath = nav.findPathTile(spots.homeDoor, spots.workSpot);
      const last = workPath[workPath.length - 1] ?? spots.homeDoor;
      expect(Math.hypot(last.x - spots.workSpot.x, last.y - spots.workSpot.y), `${p.id} 到不了工作点`).toBeLessThan(TILE * 1.5);
    }
  });

  it("三座桥与三国首府之间有路可走", () => {
    const centers = ["hebancun", "suiqiao", "shuangshi", "tiezhen", "wanglin", "luming"].map((id) => {
      const s = world.buildings.find((b) => b.settlementId === id)!;
      return world.outsideDoorPx(s);
    });
    for (let i = 1; i < centers.length; i++) {
      const path = nav.findPathTile(centers[0], centers[i]);
      expect(path.length, `到 ${i} 不可达`).toBeGreaterThan(10);
    }
  });

  it("探索点与鱼点可达", () => {
    for (const poi of world.pois) {
      // 探索点本体 3×2 已实心，寻路目标是南侧交互站位
      const approach = { x: poi.x * TILE + TILE / 2, y: (poi.y + 1) * TILE + TILE / 2 };
      const path = nav.findPathTile(world.spawn, approach);
      const last = path[path.length - 1] ?? world.spawn;
      expect(Math.hypot(last.x - approach.x, last.y - approach.y), `${poi.name} 不可达`).toBeLessThan(TILE);
      const prop = world.props.find((p) => p.kind === "poi" && p.refId === poi.id);
      expect(prop, `${poi.name} 缺少 POI 道具`).toBeTruthy();
      expect(Math.hypot(prop!.x - approach.x, prop!.y - approach.y), `${poi.name} 交互距离不足`).toBeLessThan(58);
    }
  });

  it("路牌、长椅、路灯、告示牌、水井、谷仓与探索点都有实心碰撞", () => {
    const counts = { bench: 0, lamp: 0, sign: 0, notice: 0, well: 0, poi: 0, barn: 0 };
    for (const p of world.props) {
      if (!(p.kind in counts)) continue;
      counts[p.kind as keyof typeof counts]++;
      expect(p.footprint, `${p.kind}@${p.tx},${p.ty} 缺少 footprint`).toBeTruthy();
      const fp = p.footprint!;
      expect(p.sortY, `${p.kind}@${p.tx},${p.ty} 排序线应取占地底边`).toBe((fp.y + fp.h) * TILE + 1);
      for (let ty = fp.y; ty < fp.y + fp.h; ty++) {
        for (let tx = fp.x; tx < fp.x + fp.w; tx++) {
          expect(world.isBlockedTile(tx, ty), `${p.kind}@${tx},${ty} 应不可穿越`).toBe(true);
        }
      }
    }
    expect(counts.bench).toBe(18);
    expect(counts.lamp).toBe(36);
    expect(counts.sign).toBe(12);
    expect(counts.notice).toBe(6);
    expect(counts.well).toBe(6);
    expect(counts.poi).toBe(world.pois.length);
    expect(counts.barn).toBe(1);
    const barn = world.props.find((p) => p.kind === "barn")!;
    expect(barn.footprint).toEqual({ x: 70, y: 154, w: 5, h: 5 });
  });

  it("灌木与大石阻挡，花草、芦苇、睡莲保持可穿", () => {
    for (const p of world.props) {
      if (p.kind === "rock" || p.kind === "bush") {
        expect(world.isBlockedTile(p.tx, p.ty), `${p.kind}@${p.tx},${p.ty} 应阻挡`).toBe(true);
      } else if (p.kind === "flower" || p.kind === "reeds" || p.kind === "lily") {
        // 装饰植被自身不产生碰撞占地（睡莲在不可走的水面上，不算道具阻挡）
        expect(p.footprint, `${p.kind}@${p.tx},${p.ty} 不应有碰撞占地`).toBeUndefined();
      }
    }
  });

  it("区域之间具有足够的荒野隔离距离", () => {
    const dist = (a: string, b: string) => {
      const sa = world.buildings.find((x) => x.settlementId === a)!;
      const sb = world.buildings.find((x) => x.settlementId === b)!;
      return Math.hypot(sa.x - sb.x, sa.y - sb.y);
    };
    // 河畔村到霜市、河畔村到望林寨、穗桥到望林寨，直线距离都超过 80 格
    expect(dist("hebancun", "shuangshi")).toBeGreaterThan(80);
    expect(dist("hebancun", "wanglin")).toBeGreaterThan(80);
    expect(dist("suiqiao", "wanglin")).toBeGreaterThan(100);
    expect(dist("shuangshi", "luming")).toBeGreaterThan(110);
  });
});