import Phaser from "phaser";
import { SETTLEMENT_MAP, SETTLEMENTS } from "../data/content";
import type { GameEngine, InteractionInfo, SimEvent } from "../sim/engine";
import { caravanPosition } from "../sim/engine";
import {
  MAP_H,
  MAP_W,
  TILE,
  type BuildingDef,
  type DisasterPhase,
  type DisasterType,
  type Direction,
  type NpcState,
  type SettlementId,
  type WildlifeState,
} from "../sim/types";
import { TILE_ID, type StaticProp } from "../sim/worldgen";
import { charKey } from "./assets";
import {
  buildingAnchor,
  ensureBuildingTexture,
  ensureInteriorTexture,
  type BuildingVariant,
  type InteriorVariant,
} from "./buildingArt";
import { clampZoom, ZOOM_DEFAULT } from "../save/settings";
import { makeTex } from "./textures";

export interface SceneHooks {
  onSimEvent?: (ev: SimEvent) => void;
  onSceneReady?: () => void;
}

const VIEW_W = MAP_W * TILE;
const VIEW_H = MAP_H * TILE;

interface NpcView {
  id: string;
  shadow: Phaser.GameObjects.Image;
  sprite: Phaser.GameObjects.Sprite;
  label: Phaser.GameObjects.Text;
  lastX: number;
  lastY: number;
  curAnim: string;
}

interface WildlifeView {
  sprite: Phaser.GameObjects.Image;
  shadow: Phaser.GameObjects.Image;
  mark?: Phaser.GameObjects.Text;
  lastX: number;
  lastY: number;
}

interface CaravanView {
  img: Phaser.GameObjects.Image;
  shadow: Phaser.GameObjects.Image;
  lastX: number;
  lastY: number;
}

interface BuildingView {
  def: BuildingDef;
  /** 外壳层（兼容旧字段名 roof）。 */
  roof: Phaser.GameObjects.Image;
  /** 室内箱庭层（兼容旧字段名 frame）。 */
  frame?: Phaser.GameObjects.Image;
  shell: Phaser.GameObjects.Image;
  interior?: Phaser.GameObjects.Image;
  furniture: (Phaser.GameObjects.Image | Phaser.GameObjects.Sprite)[];
  label: Phaser.GameObjects.Text;
  anchor: { x: number; y: number };
  depth: number;
  variantKey: string;
  interiorKey: string;
  built: boolean;
  projectStage?: number;
  /** 0 = 完整屋壳；1 = 室内箱庭完全露出。开顶模式下恒为 1。 */
  open: number;
}

interface PropView {
  prop: StaticProp;
  img: Phaser.GameObjects.Image;
  chunkKey: string;
  isTree: boolean;
}

interface LightView {
  img: Phaser.GameObjects.Image;
  base: number;
  phase: number;
}

interface FloodBlob {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

export class GameScene extends Phaser.Scene {
  private engine!: GameEngine;
  public hooks: SceneHooks = {};
  /** UI 面板打开时阻止玩家走动（时间仍可继续）。 */
  public uiBlocked = false;
  /** 暂停模拟与移动。 */
  public timePaused = false;
  public timeScale = 1;
  /** 建筑外观模式：shell = 伪 3D 立体屋壳（进屋切换），open = 永久开顶箱庭。 */
  private buildingMode: "shell" | "open" = "shell";
  private zoomTargetValue = ZOOM_DEFAULT;
  private zoomCurrentValue = ZOOM_DEFAULT;

  private map!: Phaser.Tilemaps.Tilemap;
  private layer!: Phaser.Tilemaps.TilemapLayer;
  private logicalTiles = new Uint8Array(MAP_W * MAP_H);
  private waveStep = 0;
  private nextWaveAt = 0;
  private pendingWorldSync = false;

  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: { W: Phaser.Input.Keyboard.Key; A: Phaser.Input.Keyboard.Key; S: Phaser.Input.Keyboard.Key; D: Phaser.Input.Keyboard.Key; SHIFT: Phaser.Input.Keyboard.Key };

  private playerShadow!: Phaser.GameObjects.Image;
  private playerSprite!: Phaser.GameObjects.Sprite;
  private playerCurAnim = "";
  private npcViews = new Map<string, NpcView>();
  private wildlifeViews = new Map<string, WildlifeView>();
  private caravanViews = new Map<string, CaravanView>();

  private propViews: PropView[] = [];
  private propChunks = new Map<string, PropView[]>();
  private lastChunkRange = "";

  private buildingViews: BuildingView[] = [];
  private buildingLabels: Phaser.GameObjects.Text[] = [];

  private plotImgs = new Map<string, Phaser.GameObjects.Image>();
  private plotVisualKeys = new Map<string, string>();
  private cropUpdateTimer = 0;
  private buildingCheckTimer = 0;

  private bridgeOverlays: Phaser.GameObjects.Image[] = [];
  private marker!: Phaser.GameObjects.Image;

  // 光照与天气
  private nightOverlay!: Phaser.GameObjects.Rectangle;
  private weatherOverlay!: Phaser.GameObjects.Rectangle;
  private flashRect!: Phaser.GameObjects.Rectangle;
  private lightningGfx!: Phaser.GameObjects.Graphics;
  private lightViews: LightView[] = [];
  private rainEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private snowEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private leafEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private dustEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private emberEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private weatherOverlayAlpha = 0;
  private weatherOverlayColor = 0xffffff;
  private lightningTimer = 1.5;

  // 灾难表现
  private floodGfx!: Phaser.GameObjects.Graphics;
  private floodBlobs: FloodBlob[] = [];
  private floodLevel = 0;
  private floodTarget = 0;
  private disasterType: DisasterType | null = null;
  private disasterPhase: DisasterPhase | null = null;
  private disasterSettlement: SettlementId | null = null;
  private disasterId: string | null = null;
  private damageSites: { x: number; y: number }[] = [];
  private flamePool: Phaser.GameObjects.Image[] = [];
  private smokePool: Phaser.GameObjects.Particles.ParticleEmitter[] = [];
  private fireActive = false;
  private smokeActive = false;
  private swaying = false;

  constructor() {
    super("Game");
  }

  create(): void {
    this.engine = this.registry.get("engine") as GameEngine;
    this.hooks = (this.registry.get("hooks") as SceneHooks) ?? {};
    this.cameras.main.setBackgroundColor("#25341f");
    this.cameras.main.setBounds(0, 0, VIEW_W, VIEW_H);
    const viewSettings = this.registry.get("viewSettings") as { zoom?: number; buildingMode?: "shell" | "open" } | undefined;
    this.buildingMode = viewSettings?.buildingMode === "open" ? "open" : "shell";
    this.zoomTargetValue = clampZoom(viewSettings?.zoom ?? ZOOM_DEFAULT);
    this.zoomCurrentValue = this.zoomTargetValue;
    this.cameras.main.setZoom(this.zoomCurrentValue);
    this.cameras.main.roundPixels = true;
    ensureSceneExtraTextures(this);

    this.createMap();
    this.createOverlays();
    this.createPlayer();
    this.createAmbientEmitters();
    this.createDisasterPools();
    this.createInputs();
    this.syncWorldFromEngine(true);
    this.cameras.main.startFollow(this.playerSprite, true, 0.14, 0.14);
    this.cameras.main.centerOn(this.engine.state.player.x, this.engine.state.player.y);
    this.scale.on("resize", this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off("resize", this.onResize, this);
    });
    this.hooks.onSceneReady?.();
  }

  // ───────────────────────── 镜头缩放与建筑模式（设置入口）─────────────────────────

  /** 应用来自设置的镜头缩放与建筑外观（可随时调用）。 */
  applyViewSettings(opts: { zoom?: number; buildingMode?: "shell" | "open" }, immediate = false): void {
    if (opts.zoom !== undefined) this.setZoomTarget(opts.zoom, immediate);
    if (opts.buildingMode !== undefined) this.setBuildingMode(opts.buildingMode);
  }

  setZoomTarget(zoom: number, immediate = false): void {
    const next = clampZoom(zoom);
    this.zoomTargetValue = next;
    if (immediate) {
      this.zoomCurrentValue = next;
      this.cameras.main?.setZoom(next);
    }
  }

  getZoomTarget(): number {
    return this.zoomTargetValue;
  }

  getBuildingMode(): "shell" | "open" {
    return this.buildingMode;
  }

  setBuildingMode(mode: "shell" | "open"): void {
    if (this.buildingMode === mode) return;
    this.buildingMode = mode;
    this.rebuildBuildings();
    this.rebuildLights();
    this.lastChunkRange = "";
    this.updatePropCulling(performance.now());
  }

  /** 世界内文字按缩放反向补偿：1.0× 时缩小到约 14px 避免名字挤成一团，3.0× 时保持清晰可读。 */
  private worldTextScale(): number {
    return Phaser.Math.Clamp(1.55 / Math.max(0.5, this.zoomCurrentValue), 0.85, 1.55);
  }

  // ───────────────────────── 初始化 ─────────────────────────

  private createMap(): void {
    const w = this.engine.world;
    const data: number[][] = [];
    for (let y = 0; y < MAP_H; y++) {
      const row = new Array<number>(MAP_W);
      for (let x = 0; x < MAP_W; x++) {
        const idx = y * MAP_W + x;
        const id = w.tiles[idx];
        this.logicalTiles[idx] = id;
        row[x] = id;
      }
      data.push(row);
    }
    this.map = this.make.tilemap({ data, tileWidth: TILE, tileHeight: TILE });
    const tileset = this.map.addTilesetImage("terrain", "terrain-atlas", TILE, TILE, 0, 0);
    if (!tileset) throw new Error("无法创建地形图块集");
    const layer = this.map.createLayer(0, tileset, 0, 0);
    if (!layer) throw new Error("无法创建地形图层");
    this.layer = layer.setDepth(-100);
  }

  private createOverlays(): void {
    const { width, height } = this.scale;
    this.floodGfx = this.add.graphics().setDepth(5000);
    this.lightningGfx = this.add.graphics().setScrollFactor(0).setDepth(9600);
    this.nightOverlay = this.add
      .rectangle(0, 0, width, height, 0xffffff)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setBlendMode(Phaser.BlendModes.MULTIPLY)
      .setDepth(9000)
      .setAlpha(0);
    this.weatherOverlay = this.add.rectangle(0, 0, width, height, 0xffffff).setOrigin(0, 0).setScrollFactor(0).setDepth(9001).setAlpha(0);
    this.flashRect = this.add.rectangle(0, 0, width, height, 0xfff4d6).setOrigin(0, 0).setScrollFactor(0).setDepth(9500).setAlpha(0);
  }

  private onResize(gameSize: Phaser.Structs.Size): void {
    this.nightOverlay.setSize(gameSize.width, gameSize.height);
    this.weatherOverlay.setSize(gameSize.width, gameSize.height);
    this.flashRect.setSize(gameSize.width, gameSize.height);
  }

  private createPlayer(): void {
    const p = this.engine.state.player;
    this.playerShadow = this.add.image(p.x, p.y + 8, "proc/shadow").setDepth(p.y - 1);
    this.playerSprite = this.add.sprite(p.x, p.y + 10, charKey("hero", "idle", "down")).setOrigin(0.5, 0.86).setDepth(p.y + 1);
    this.playerCurAnim = "anim/hero/idle_down";
    this.playerSprite.play(this.playerCurAnim, true);
  }

  private createInputs(): void {
    if (!this.input.keyboard) return;
    this.cursors = this.input.keyboard.createCursorKeys();
    this.keys = {
      W: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W),
      A: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A),
      S: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S),
      D: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D),
      SHIFT: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT),
    };
    // 不拦截浏览器默认按键，否则面板输入框里打不出 W/A/S/D/空格
    this.input.keyboard.clearCaptures();
  }

  private makeEmitter(key: string, config: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, scrollFactor: number, depth: number): Phaser.GameObjects.Particles.ParticleEmitter {
    const cfg = { ...config, emitting: false };
    const em = this.add.particles(0, 0, key, cfg);
    em.setScrollFactor(scrollFactor);
    em.setDepth(depth);
    return em;
  }

  private setEmitter(em: Phaser.GameObjects.Particles.ParticleEmitter, active: boolean, frequency = 60, quantity = 1): void {
    const raw = em as unknown as { frequency: number; quantity: number; emitting: boolean };
    raw.frequency = frequency;
    raw.quantity = quantity;
    if (active) {
      if (!raw.emitting) em.start();
    } else if (raw.emitting) {
      em.stop();
    }
  }

  private createAmbientEmitters(): void {
    const { width } = this.scale;
    this.rainEmitter = this.makeEmitter(
      "proc/rain",
      {
        x: { min: -60, max: width + 120 },
        y: -30,
        lifespan: 950,
        speedX: { min: -230, max: -150 },
        speedY: { min: 620, max: 820 },
        quantity: 2,
        frequency: 22,
        scale: { min: 0.9, max: 1.25 },
        alpha: { min: 0.5, max: 0.9 },
      },
      0,
      8200,
    );
    this.snowEmitter = this.makeEmitter(
      "proc/snow",
      {
        x: { min: -20, max: width + 20 },
        y: -10,
        lifespan: 9000,
        speedX: { min: -28, max: 12 },
        speedY: { min: 52, max: 88 },
        quantity: 1,
        frequency: 95,
        scale: { min: 0.35, max: 0.75 },
        alpha: { start: 0.85, end: 0.25 },
      },
      0,
      8150,
    );
    this.leafEmitter = this.makeEmitter(
      "proc/leaf",
      {
        x: { min: -40, max: width + 40 },
        y: { min: -20, max: 40 },
        lifespan: 2600,
        speedX: { min: 150, max: 340 },
        speedY: { min: -30, max: 90 },
        quantity: 1,
        frequency: 90,
        rotate: { min: 0, max: 360 },
        scale: { min: 0.8, max: 1.4 },
        alpha: { start: 0.9, end: 0.5 },
      },
      0,
      8120,
    );
    this.dustEmitter = this.makeEmitter(
      "proc/smoke",
      {
        x: { min: -40, max: width + 40 },
        y: { min: 80, max: this.scale.height },
        lifespan: 3000,
        speedX: { min: 45, max: 120 },
        speedY: { min: -12, max: 8 },
        quantity: 1,
        frequency: 110,
        scale: { start: 0.12, end: 0.42 },
        alpha: { start: 0.3, end: 0 },
      },
      0,
      8100,
    );
    const fireRect = new Phaser.Geom.Rectangle(-520, -420, 1040, 540);
    this.emberEmitter = this.makeEmitter(
      "proc/ember",
      {
        lifespan: { min: 1300, max: 2800 },
        speedY: { min: -95, max: -30 },
        speedX: { min: -38, max: 38 },
        quantity: 2,
        frequency: 55,
        scale: { start: 1.0, end: 0.2 },
        alpha: { start: 0.95, end: 0 },
        emitZone: new Phaser.GameObjects.Particles.Zones.RandomZone(fireRect as unknown as Phaser.Types.GameObjects.Particles.RandomZoneSource),
      },
      1,
      6000,
    );
  }

  private createDisasterPools(): void {
    for (let i = 0; i < 10; i++) {
      const img = this.add.image(0, 0, "proc/flame_0").setOrigin(0.5, 1).setVisible(false);
      this.flamePool.push(img);
    }
    for (let i = 0; i < 6; i++) {
      const em = this.makeEmitter(
        "proc/smoke",
        {
          x: { min: -16, max: 16 },
          y: { min: -12, max: 6 },
          lifespan: { min: 1600, max: 2800 },
          speedX: { min: -18, max: 18 },
          speedY: { min: -62, max: -32 },
          quantity: 1,
          frequency: 200,
          scale: { start: 0.45, end: 1.5 },
          alpha: { start: 0.42, end: 0 },
        },
        1,
        6000,
      );
      this.smokePool.push(em);
    }
    this.marker = this.add.image(0, 0, "proc/arrow").setOrigin(0.5, 1).setDepth(70000).setVisible(false);
  }

  // ───────────────────────── 世界同步 ─────────────────────────

  private syncWorldFromEngine(initial = false): void {
    this.syncTerrain();
    this.rebuildProps();
    this.rebuildBuildings();
    this.rebuildBridgeOverlays();
    this.rebuildPlots();
    this.rebuildLights();
    this.refreshDisasterFx(initial, true);
    this.refreshDamageSites();
    this.lastChunkRange = "";
    this.updatePropCulling(performance.now());
    if (!initial) {
      this.cameras.main.shake(160, 0.002);
    }
  }

  private syncTerrain(): void {
    const w = this.engine.world;
    for (let ty = 0; ty < MAP_H; ty++) {
      for (let tx = 0; tx < MAP_W; tx++) {
        const idx = ty * MAP_W + tx;
        const next = w.tiles[idx];
        if (next !== this.logicalTiles[idx]) {
          this.logicalTiles[idx] = next;
          this.layer.putTileAt(next, tx, ty);
        }
      }
    }
  }

  private rebuildProps(): void {
    for (const pv of this.propViews) pv.img.destroy();
    this.propViews = [];
    this.propChunks.clear();
    const w = this.engine.world;
    for (const prop of w.props) {
      let key = prop.texture;
      if (!this.textures.exists(key)) {
        if (key.startsWith("proc/")) {
          // 未知程序贴图时兜底，避免整场景崩掉
          key = "proc/crate";
        } else {
          console.warn("[eden] 缺少贴图：", prop.texture);
          continue;
        }
      }
      const img = this.add.image(prop.x, prop.y, key).setOrigin(0.5, 1).setDepth(prop.sortY ?? prop.y);
      if (prop.flip) img.setFlipX(true);
      const chunkKey = `${Math.floor(prop.tx / 16)},${Math.floor(prop.ty / 16)}`;
      const pv: PropView = { prop, img, chunkKey, isTree: prop.kind === "tree" };
      this.propViews.push(pv);
      let arr = this.propChunks.get(chunkKey);
      if (!arr) {
        arr = [];
        this.propChunks.set(chunkKey, arr);
      }
      arr.push(pv);
    }
    if (!this.swaying) for (const pv of this.propViews) pv.img.setRotation(0);
  }

  private updatePropCulling(time: number): void {
    if (time < this.nextWaveAt - 100) return; // 与水面动画节流同频即可
    const view = this.cameras.main.worldView;
    const margin = 520;
    const minCX = Math.floor((view.x - margin) / (16 * TILE));
    const maxCX = Math.floor((view.right + margin) / (16 * TILE));
    const minCY = Math.floor((view.y - margin) / (16 * TILE));
    const maxCY = Math.floor((view.bottom + margin * 1.4) / (16 * TILE));
    const rangeKey = `${minCX},${maxCX},${minCY},${maxCY}`;
    if (rangeKey === this.lastChunkRange) return;
    this.lastChunkRange = rangeKey;
    for (const [key, arr] of this.propChunks) {
      const [cx, cy] = key.split(",").map(Number);
      const vis = cx >= minCX && cx <= maxCX && cy >= minCY && cy <= maxCY;
      for (const pv of arr) {
        pv.img.setVisible(vis && !pv.prop.hidden);
      }
    }
    // 隐藏的树在灾后可能恢复可见：对当前范围内的隐藏项额外检查一次
    for (let cy = minCY; cy <= maxCY; cy++) {
      for (let cx = minCX; cx <= maxCX; cx++) {
        const arr = this.propChunks.get(`${cx},${cy}`);
        if (!arr) continue;
        for (const pv of arr) {
          const should = !pv.prop.hidden;
          if (pv.img.visible !== should) pv.img.setVisible(should);
        }
      }
    }
  }

  private rebuildBuildings(): void {
    for (const bv of this.buildingViews) {
      bv.roof.destroy();
      bv.frame?.destroy();
      bv.label.destroy();
      for (const f of bv.furniture) f.destroy();
    }
    this.buildingViews = [];
    this.buildingLabels = [];
    const st = this.engine.state;
    const currentInside = this.engine.currentBuildingId();
    for (const b of this.engine.world.buildings) {
      const bs = st.buildings[b.id];
      const built = bs ? bs.built : true;
      const anchor = buildingAnchor(b);
      const topPx = b.y * TILE;
      const bottomPx = (b.y + b.h) * TILE;
      // 建筑的排序线就是占地底边：站在屋前的人永远画在屋子之上，站在屋后的人被屋壳挡住。
      const depth = bottomPx + 1;
      let variant: BuildingVariant;
      let projectStage: number | undefined;
      if (!built) {
        const total = bs?.constructionTotal ?? 4;
        projectStage = Math.max(0, Math.min(total - 1, bs?.constructionStage ?? 0));
        variant = `s${projectStage}` as BuildingVariant;
      } else {
        variant = bs?.damaged ? "damaged" : "full";
      }
      const key = ensureBuildingTexture(this, b, variant);
      // 外壳层
      const roof = this.add.image(anchor.x, anchor.y, key).setOrigin(0.5, 1).setDepth(depth);
      const furniture: (Phaser.GameObjects.Image | Phaser.GameObjects.Sprite)[] = [];
      let frame: Phaser.GameObjects.Image | undefined;
      let interiorKey = "";
      let open = 0;
      if (built) {
        const interiorVariant: InteriorVariant = this.buildingMode === "open" ? "open" : "box";
        interiorKey = ensureInteriorTexture(this, b, interiorVariant);
        // 室内箱庭压在地形之上、所有室内角色/家具之下；屋外站在北侧的人会被上墙挡住脚。
        frame = this.add.image(anchor.x, anchor.y, interiorKey).setOrigin(0.5, 1).setDepth(topPx + 4);
        open = this.buildingMode === "open" || currentInside === b.id ? 1 : 0;
        for (const f of b.furniture) {
          const obj = this.createFurnitureSprite(b, f);
          if (obj) furniture.push(obj);
        }
        for (const obj of furniture) {
          obj.setVisible(open > 0.01);
          obj.setAlpha((obj.getData("baseAlpha") as number | undefined) ?? 1);
          if (open < 0.01) obj.setAlpha(0);
        }
        if (this.buildingMode === "open") {
          roof.setVisible(false).setAlpha(0);
        } else if (open >= 0.99) {
          roof.setVisible(false).setAlpha(0).setY(anchor.y - 24);
        }
        frame.setVisible(open > 0.005).setAlpha(open);
      } else if (this.buildingMode === "open") {
        // 施工中无论哪种模式都只显示工地；室内尚未生成
        roof.setVisible(true).setAlpha(1);
      }
      const labelY = built ? topPx - 24 : topPx - 28;
      const label = this.add
        .text(anchor.x, labelY, built ? b.name : `${b.name}（施工中）`, {
          fontFamily: "'Noto Serif SC', 'Microsoft YaHei', serif",
          fontSize: "9px",
          color: "#fff6dd",
          backgroundColor: "rgba(24,26,20,0.72)",
          padding: { x: 4, y: 2 },
        })
        .setOrigin(0.5, 1)
        .setDepth(depth + 6)
        .setResolution(2)
        .setVisible(false);
      this.buildingLabels.push(label);
      this.buildingViews.push({
        def: b,
        roof,
        frame,
        shell: roof,
        interior: frame,
        furniture,
        label,
        anchor,
        depth,
        variantKey: key,
        interiorKey,
        built,
        projectStage,
        open,
      });
    }
  }

  private createFurnitureSprite(b: BuildingDef, f: BuildingDef["furniture"][number]): Phaser.GameObjects.Image | Phaser.GameObjects.Sprite | null {
    const cx = (b.x + f.lx) * TILE + f.w * 16;
    const bottom = (b.y + f.ly) * TILE + f.h * TILE - 2;
    let obj: Phaser.GameObjects.Image | Phaser.GameObjects.Sprite;
    const texKey = f.texture;
    if (f.kind === "stove" && this.textures.exists("interior/stove_anim")) {
      const sp = this.add.sprite(cx, bottom, "interior/stove_anim", 0).setOrigin(0.5, 1);
      sp.play("anim/stove");
      obj = sp;
    } else if (f.kind === "fireplace" && this.textures.exists("interior/fireplace_anim")) {
      const sp = this.add.sprite(cx, bottom + 2, "interior/fireplace_anim", 0).setOrigin(0.5, 1);
      sp.play("anim/fireplace");
      sp.setDisplaySize(Math.max(56, f.w * TILE - 4), 58);
      obj = sp;
    } else if (this.textures.exists(texKey)) {
      obj = this.add.image(cx, bottom, texKey).setOrigin(0.5, 1);
    } else if (this.textures.exists("proc/crate")) {
      obj = this.add.image(cx, bottom, "proc/crate").setOrigin(0.5, 1);
    } else {
      return null;
    }
    if (!(obj instanceof Phaser.GameObjects.Sprite)) {
      const naturalW = obj.width || 32;
      const naturalH = obj.height || 32;
      const scale = Math.min((f.w * TILE - 2) / naturalW, (f.h * TILE - 2) / naturalH);
      if (Number.isFinite(scale) && scale > 0.1) obj.setScale(Math.min(1.12, scale));
    }
    if (f.kind === "rug") {
      obj.setDepth((b.y + f.ly) * TILE + 2);
      obj.setAlpha(0.95);
      obj.setData("baseAlpha", 0.95);
    } else {
      obj.setDepth(bottom - 1);
      obj.setData("baseAlpha", 1);
    }
    return obj;
  }

  private rebuildBridgeOverlays(): void {
    for (const b of this.bridgeOverlays) b.destroy();
    this.bridgeOverlays = [];
    for (const br of this.engine.state.bridges) {
      if (!br.damaged) continue;
      const cx = (br.x + br.w / 2) * TILE;
      const cy = (br.y + br.h / 2) * TILE;
      const img = this.add.image(cx, cy, "proc/bridge_broken").setDisplaySize(br.w * TILE, br.h * TILE).setDepth((br.y + br.h) * TILE + 4).setAlpha(0.96);
      this.bridgeOverlays.push(img);
    }
  }

  private plotVisualKey(plot: GameEngine["state"]["plots"][number]): string | null {
    if (plot.damaged) return "proc/crop_damaged";
    if (!plot.planted) return null;
    const stage = plot.growth >= 100 ? 3 : plot.growth >= 65 ? 2 : plot.growth >= 30 ? 1 : 0;
    return `farming/crops/${plot.crop}_stage${stage}`;
  }

  private rebuildPlots(): void {
    for (const img of this.plotImgs.values()) img.destroy();
    this.plotImgs.clear();
    this.plotVisualKeys.clear();
    for (const plot of this.engine.state.plots) {
      const key = this.plotVisualKey(plot) ?? "farming/crops/carrot_stage0";
      const img = this.add
        .image((plot.x + 0.5) * TILE, (plot.y + 0.5) * TILE + 6, key)
        .setOrigin(0.5, 0.82)
        .setDepth((plot.y + 1) * TILE - 2);
      this.plotImgs.set(plot.id, img);
      this.plotVisualKeys.set(plot.id, key);
      this.updatePlotImage(plot, img);
    }
  }

  private updatePlotImage(plot: GameEngine["state"]["plots"][number], img: Phaser.GameObjects.Image): void {
    const key = this.plotVisualKey(plot);
    if (!key) {
      img.setVisible(false);
      return;
    }
    img.setVisible(true);
    const prev = this.plotVisualKeys.get(plot.id);
    if (prev !== key) {
      if (this.textures.exists(key)) img.setTexture(key);
      this.plotVisualKeys.set(plot.id, key);
    }
  }

  private refreshPlots(): void {
    for (const plot of this.engine.state.plots) {
      const img = this.plotImgs.get(plot.id);
      if (!img) continue;
      const key = this.plotVisualKey(plot) ?? "farming/crops/carrot_stage0";
      this.updatePlotImage(plot, img);
    }
  }

  private rebuildLights(): void {
    for (const l of this.lightViews) l.img.destroy();
    this.lightViews = [];
    for (const pv of this.propViews) {
      if (pv.prop.kind === "lamp" || pv.prop.kind === "poi") {
        const glow = this.add
          .image(pv.prop.x, pv.prop.y - (pv.prop.kind === "lamp" ? 42 : 26), "proc/glow")
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(9100)
          .setScale(pv.prop.kind === "lamp" ? 0.95 : 0.6)
          .setAlpha(0);
        this.lightViews.push({ img: glow, base: pv.prop.kind === "lamp" ? 0.72 : 0.5, phase: pv.prop.tx * 0.7 });
      }
    }
    for (const bv of this.buildingViews) {
      if (!bv.built) continue;
      const b = bv.def;
      const glow = this.add
        .image((b.x + b.w * 0.38) * TILE, (b.y + b.h * 0.62) * TILE, "proc/glow")
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(9100)
        .setScale(1.05)
        .setAlpha(0);
      this.lightViews.push({ img: glow, base: 0.42, phase: b.x * 0.3 });
    }
  }

  // ───────────────────────── 灾难表现 ─────────────────────────

  private computeFloodBlobs(sid: SettlementId, severity: number): { blobs: FloodBlob[]; depth: number } {
    const s = SETTLEMENT_MAP[sid];
    const blobs: FloodBlob[] = [];
    const w = this.engine.world;
    let maxY = (s.cy + 4) * TILE;
    const fields = w.fields.filter((f) => f.settlementId === sid);
    for (const f of fields) {
      const cx = (f.x + f.w / 2) * TILE;
      const cy = (f.y + f.h / 2) * TILE;
      const rx = (f.w * TILE) / 2 + 34;
      const ry = (f.h * TILE) / 2 + 26;
      blobs.push({ x: cx, y: cy, rx, ry });
      maxY = Math.max(maxY, cy + ry);
    }
    for (const pd of w.ponds) {
      if (pd.settlementId !== sid) continue;
      const cx = (pd.pond.x + pd.pond.w / 2) * TILE;
      const cy = (pd.pond.y + pd.pond.h / 2) * TILE;
      const rx = (pd.pond.w * TILE) / 2 + 28;
      const ry = (pd.pond.h * TILE) / 2 + 22;
      blobs.push({ x: cx, y: cy, rx, ry });
      maxY = Math.max(maxY, cy + ry);
    }
    // 聚落南缘的浅水带
    const streetY = (s.cy + 7) * TILE;
    const streetRx = (9 + severity) * TILE * 0.62;
    const streetRy = (3.4 + severity * 0.3) * TILE;
    blobs.push({ x: s.cx * TILE, y: streetY, rx: streetRx, ry: streetRy });
    maxY = Math.max(maxY, streetY + streetRy);
    if (blobs.length === 1) {
      blobs.push({ x: (s.cx + 8) * TILE, y: (s.cy + 6) * TILE, rx: 7 * TILE, ry: 4 * TILE });
      maxY = Math.max(maxY, (s.cy + 10) * TILE);
    }
    return { blobs, depth: Math.min(7000, maxY + 30) };
  }

  private refreshDisasterFx(initial = false, force = false): void {
    const d = this.engine.state.disaster;
    if (!d || d.phase === "done") {
      this.disasterType = null;
      this.disasterPhase = null;
      this.disasterSettlement = null;
      this.disasterId = null;
      this.floodTarget = 0;
      this.fireActive = false;
      this.smokeActive = false;
      this.setEmitter(this.emberEmitter, false);
      return;
    }
    const changed = initial || force || this.disasterId !== d.id || this.disasterSettlement !== d.targetSettlementId;
    const prevPhase = this.disasterPhase;
    this.disasterId = d.id;
    this.disasterType = d.type;
    this.disasterPhase = d.phase;
    this.disasterSettlement = d.targetSettlementId;
    if (changed) {
      this.floodLevel = 0;
      const { blobs, depth } = this.computeFloodBlobs(d.targetSettlementId, d.severity);
      this.floodBlobs = blobs;
      this.floodGfx.setDepth(depth);
      const s = SETTLEMENT_MAP[d.targetSettlementId];
      this.emberEmitter.setPosition(s.cx * TILE, s.cy * TILE);
      this.emberEmitter.setDepth((s.cy + 4) * TILE);
    }
    // 状态目标
    if (d.type === "flood") {
      if (d.phase === "impact") this.floodTarget = 1;
      else if (d.phase === "recede") this.floodTarget = 0.32;
      else if (d.phase === "recovery") this.floodTarget = 0;
      else this.floodTarget = 0;
    } else {
      this.floodTarget = 0;
    }
    this.fireActive = d.type === "fire" && (d.phase === "impact" || d.phase === "recede" || d.phase === "recovery");
    this.smokeActive = this.fireActive || (d.type === "storm" && (d.phase === "impact" || d.phase === "recede" || d.phase === "recovery"));
    if (d.type === "storm" && d.phase === "impact" && prevPhase !== "impact") {
      this.lightningTimer = 0.15;
    }
    this.setEmitter(this.emberEmitter, this.fireActive, d.phase === "recovery" ? 115 : 55, d.phase === "recovery" ? 1 : 2);
  }

  private refreshDamageSites(): void {
    const d = this.engine.state.disaster;
    this.damageSites = [];
    if (!d || d.phase === "done") {
      this.refreshDisasterFx(false, true);
      return;
    }
    const w = this.engine.world;
    const bIds = d.aftermath?.damagedBuildingIds ?? [];
    bIds.forEach((id, i) => {
      const b = w.buildingById[id];
      if (!b) return;
      this.damageSites.push({ x: (b.x + b.w / 2) * TILE + ((i % 3) - 1) * 28, y: (b.y + b.h * 0.45) * TILE });
    });
    const scorch = d.aftermath?.scorchCells ?? [];
    const step = Math.max(1, Math.floor(scorch.length / 4));
    for (let i = 0; i < scorch.length && this.damageSites.length < 10; i += step) {
      const c = scorch[i];
      this.damageSites.push({ x: (c.x + 0.5) * TILE, y: (c.y + 0.4) * TILE });
    }
    // 补齐：火灾时保证聚落中心附近有可见火点（受损房屋与过火林地可能都在镜头外）
    if (d.type === "fire" && (d.phase === "impact" || d.phase === "recede")) {
      const s = SETTLEMENT_MAP[d.targetSettlementId];
      const cx = s.cx * TILE;
      const cy = s.cy * TILE;
      const hasNear = this.damageSites.some((p) => Math.abs(p.x - cx) < 360 && Math.abs(p.y - cy) < 300);
      if (!hasNear) {
        // 放在列表最前面，确保进入火焰对象池（前 10 个）在镜头内可见
        this.damageSites.unshift(
          { x: cx + 4 * TILE, y: cy + 4 * TILE },
          { x: cx + 7 * TILE, y: cy + 1 * TILE },
          { x: cx + 8 * TILE, y: cy + 4 * TILE },
        );
        if (this.damageSites.length > 10) this.damageSites.length = 10;
      }
    }
  }

  private triggerImpactBurst(): void {
    this.flashRect.setFillStyle(0xfff2d0, 1).setAlpha(0.55);
    this.tweens.add({ targets: this.flashRect, alpha: 0, duration: 420, ease: "Quad.easeOut" });
    this.cameras.main.shake(320, 0.009);
    const d = this.engine.state.disaster;
    if (!d) return;
    const s = SETTLEMENT_MAP[d.targetSettlementId];
    const cx = s.cx * TILE;
    const cy = s.cy * TILE;
    if (d.type === "flood") {
      this.spawnRing(cx, cy + 6 * TILE, 0x9ad7f5, 8);
      this.spawnRing(cx, cy + 6 * TILE, 0xd9f3ff, 5, 260);
    } else if (d.type === "storm") {
      this.triggerLightning();
      this.spawnRing(cx, cy, 0xcdd8ef, 6);
    } else if (d.type === "fire") {
      this.spawnRing(cx + 4 * TILE, cy + 4 * TILE, 0xff9a4a, 7);
    } else if (d.type === "beasts") {
      this.spawnRing(cx + 10 * TILE, cy, 0xc9a074, 8);
    } else if (d.type === "drought") {
      this.spawnRing(cx, cy + 3 * TILE, 0xf0cf7a, 7);
    }
  }

  private spawnRing(x: number, y: number, color: number, grow: number, duration = 900): void {
    const g = this.add.graphics().setDepth(y + 5200);
    g.lineStyle(3, color, 0.85);
    g.strokeCircle(0, 0, 26);
    g.setPosition(x, y);
    g.setScale(0.3);
    this.tweens.add({ targets: g, scale: grow, alpha: 0, duration, ease: "Cubic.easeOut", onComplete: () => g.destroy() });
  }

  private triggerLightning(): void {
    const { width, height } = this.scale;
    const g = this.lightningGfx;
    g.clear();
    const startX = 120 + Math.random() * Math.max(160, width - 240);
    let x = startX;
    let y = 0;
    const pts: [number, number][] = [[x, y]];
    const endY = height * (0.45 + Math.random() * 0.28);
    while (y < endY) {
      y += 26 + Math.random() * 34;
      x += (Math.random() - 0.5) * 56;
      pts.push([x, y]);
    }
    const draw = (glow: boolean) => {
      g.lineStyle(glow ? 9 : 3.5, glow ? 0x9cc4ff : 0xfffbe6, glow ? 0.35 : 0.95);
      g.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? g.moveTo(px, py) : g.lineTo(px, py)));
      g.strokePath();
      // 分叉
      if (pts.length > 3) {
        const bx = pts[2][0];
        const by = pts[2][1];
        g.beginPath();
        g.moveTo(bx, by);
        g.lineTo(bx + 28, by + 34);
        g.lineTo(bx + 12, by + 58);
        g.lineTo(bx + 34, by + 82);
        g.strokePath();
      }
    };
    g.clear();
    draw(true);
    draw(false);
    this.flashRect.setFillStyle(0xe8f0ff, 1).setAlpha(0.42);
    this.tweens.add({ targets: this.flashRect, alpha: 0, duration: 260, ease: "Quad.easeOut" });
    this.time.delayedCall(110, () => g.clear());
    this.cameras.main.shake(140, 0.0045);
  }

  // ───────────────────────── 更新循环 ─────────────────────────

  update(time: number, delta: number): void {
    if (!this.engine) return;
    const dt = Math.min(0.05, delta / 1000);
    const eng = this.engine;

    // 镜头缩放缓动（约 160ms 到位）
    if (Math.abs(this.zoomTargetValue - this.zoomCurrentValue) > 0.0005) {
      const k = 1 - Math.exp(-dt * 20);
      this.zoomCurrentValue += (this.zoomTargetValue - this.zoomCurrentValue) * k;
      if (Math.abs(this.zoomTargetValue - this.zoomCurrentValue) < 0.002) this.zoomCurrentValue = this.zoomTargetValue;
      this.cameras.main.setZoom(this.zoomCurrentValue);
    }

    if (!this.timePaused) {
      if (!this.uiBlocked && !this.isTypingInDom()) this.handleMoveInput(dt);
      eng.update(dt, this.timeScale, false);
    }
    const events = eng.drainEvents();
    for (const ev of events) {
      this.handleSceneEvent(ev);
      this.hooks.onSimEvent?.(ev);
    }
    if (this.pendingWorldSync) {
      this.pendingWorldSync = false;
      this.syncWorldFromEngine();
    }

    this.animateWater(time);
    this.updatePropCulling(time);
    this.updateActors(dt, time);
    this.updateBuildings(dt, time);
    this.updateWildlife(time);
    this.updateCaravans(time);
    this.updateMarker(time);
    this.updateAmbient(dt, time);
    this.updateDamageFx(time);
    this.updateFlood(time);
    this.updateLighting(time);
    // 作物与工地阶段低频刷新
    this.cropUpdateTimer -= dt;
    if (this.cropUpdateTimer <= 0) {
      this.cropUpdateTimer = 1.2;
      this.refreshPlots();
    }
    this.buildingCheckTimer -= dt;
    if (this.buildingCheckTimer <= 0) {
      this.buildingCheckTimer = 0.5;
      this.checkProjectStages();
    }
  }

  private isTypingInDom(): boolean {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
  }

  private handleMoveInput(dt: number): void {
    if (!this.cursors || !this.keys) return;
    let dx = 0;
    let dy = 0;
    if (this.cursors.left.isDown || this.keys.A.isDown) dx -= 1;
    if (this.cursors.right.isDown || this.keys.D.isDown) dx += 1;
    if (this.cursors.up.isDown || this.keys.W.isDown) dy -= 1;
    if (this.cursors.down.isDown || this.keys.S.isDown) dy += 1;
    if (dx !== 0 || dy !== 0) {
      const sprint = !!(this.cursors.shift.isDown || this.keys.SHIFT.isDown);
      this.engine.movePlayer(dx, dy, dt, sprint);
    }
  }

  private handleSceneEvent(ev: SimEvent): void {
    switch (ev.type) {
      case "worldChanged":
        this.pendingWorldSync = true;
        break;
      case "disasterPhase":
        this.refreshDisasterFx(false, true);
        this.refreshDamageSites();
        if (ev.phase === "impact") this.triggerImpactBurst();
        break;
      case "disasterPeak":
        this.pendingWorldSync = true;
        this.triggerImpactBurst();
        this.refreshDisasterFx(false, true);
        break;
      case "disasterDone":
        this.pendingWorldSync = true;
        this.refreshDamageSites();
        this.refreshDisasterFx(false, true);
        break;
      case "fx":
        this.handleFxEvent(ev);
        break;
      default:
        break;
    }
  }

  private handleFxEvent(ev: Extract<SimEvent, { type: "fx" }>): void {
    if (ev.kind === "alarm" && typeof ev.x === "number" && typeof ev.y === "number") {
      this.spawnRing(ev.x, ev.y, 0xff8a4a, 5, 800);
      this.floatingText(ev.x, ev.y - 58, ev.text ?? "奔走相告", "#ffd27a");
    } else if (ev.kind === "omen") {
      const pos = this.resolveTargetPosition(ev.id);
      if (pos) {
        const glow = this.add.image(pos.x, pos.y, "proc/glow_god").setBlendMode(Phaser.BlendModes.ADD).setDepth(9200).setAlpha(0.95).setScale(0.5);
        this.tweens.add({ targets: glow, alpha: 0, scale: 1.9, duration: 2200, ease: "Quad.easeOut", onComplete: () => glow.destroy() });
        this.floatingText(pos.x, pos.y - 70, ev.text ? "天机微动" : "一丝巧合", "#ffe9a8");
      }
    } else if (ev.kind === "caravanArrived") {
      const s = SETTLEMENTS.find((x) => Math.hypot(x.cx * TILE - this.engine.state.player.x, x.cy * TILE - this.engine.state.player.y) < 520);
      if (s) this.spawnRing(s.cx * TILE, (s.cy + 4) * TILE, 0xe7cf8f, 3, 700);
    }
  }

  private resolveTargetPosition(id?: string): { x: number; y: number } | null {
    if (!id) return null;
    const st = this.engine.state;
    if (SETTLEMENT_MAP[id as SettlementId]) {
      const s = SETTLEMENT_MAP[id as SettlementId];
      return { x: s.cx * TILE, y: s.cy * TILE };
    }
    if (st.npcs[id]) return { x: st.npcs[id].x, y: st.npcs[id].y };
    if (st.factions[id as keyof typeof st.factions]) {
      const s = SETTLEMENT_MAP[st.factions[id as keyof typeof st.factions].seat];
      return { x: s.cx * TILE, y: s.cy * TILE };
    }
    return null;
  }

  private floatingText(x: number, y: number, text: string, color: string): void {
    const label = this.add
      .text(x, y, text, {
        fontFamily: "'Noto Serif SC', 'Microsoft YaHei', serif",
        fontSize: "11px",
        color,
        stroke: "#241b12",
        strokeThickness: 3,
      })
      .setOrigin(0.5)
      .setDepth(71000)
      .setScale(this.worldTextScale())
      .setResolution(2);
    this.tweens.add({ targets: label, y: y - 26, alpha: 0, duration: 1900, ease: "Quad.easeOut", onComplete: () => label.destroy() });
  }

  // ───────────────────────── 地形水面动画 ─────────────────────────

  private animateWater(time: number): void {
    if (time < this.nextWaveAt) return;
    this.nextWaveAt = time + 360;
    this.waveStep = (this.waveStep + 1) % 4;
    const view = this.cameras.main.worldView;
    const tx0 = Math.max(0, Math.floor(view.x / TILE) - 1);
    const ty0 = Math.max(0, Math.floor(view.y / TILE) - 1);
    const tx1 = Math.min(MAP_W - 1, Math.ceil(view.right / TILE) + 1);
    const ty1 = Math.min(MAP_H - 1, Math.ceil(view.bottom / TILE) + 1);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const idx = ty * MAP_W + tx;
        const id = this.logicalTiles[idx];
        if (id >= TILE_ID.WATER0 && id <= TILE_ID.WATER3) {
          const frame = TILE_ID.WATER0 + (((id - TILE_ID.WATER0) + this.waveStep) % 4);
          this.layer.putTileAt(frame, tx, ty);
        }
      }
    }
  }

  // ───────────────────────── 角色与生物 ─────────────────────────

  private updateActors(dt: number, time: number): void {
    const st = this.engine.state;
    const p = st.player;
    // 玩家
    this.playerShadow.setPosition(p.x, p.y + 8).setDepth(p.y - 1);
    this.playerSprite.setPosition(p.x, p.y + 10).setDepth(p.y + 1);
    const prevX = (this.playerSprite.getData("lx") as number) ?? p.x;
    const prevY = (this.playerSprite.getData("ly") as number) ?? p.y;
    const movingNow = Math.hypot(p.x - prevX, p.y - prevY) > 0.22;
    this.playerSprite.setData("lx", p.x);
    this.playerSprite.setData("ly", p.y);
    const animKey = `anim/hero/${movingNow ? "walk" : "idle"}_${p.dir}`;
    if (animKey !== this.playerCurAnim) {
      this.playerCurAnim = animKey;
      this.playerSprite.play(animKey, true);
    } else if (!this.playerSprite.anims.isPlaying) {
      this.playerSprite.play(animKey, true);
    }

    const playerInside = this.engine.currentBuildingId();
    const d = st.disaster;
    const panicSid = d && d.phase !== "done" && (d.phase === "warning" || d.phase === "impact") ? d.targetSettlementId : null;

    for (const npc of Object.values(st.npcs)) {
      let view = this.npcViews.get(npc.id);
      if (!view) view = this.createNpcView(npc);
      const hidden = !!npc.insideBuildingId && npc.insideBuildingId !== playerInside;
      const dx = npc.x - view.lastX;
      const dy = npc.y - view.lastY;
      const moving = Math.hypot(dx, dy) > 0.25;
      view.lastX = npc.x;
      view.lastY = npc.y;
      view.shadow.setPosition(npc.x, npc.y + 8).setDepth(npc.y - 1).setVisible(!hidden);
      view.sprite.setPosition(npc.x, npc.y + 10).setDepth(npc.y + 1).setVisible(!hidden);
      const animKey = `anim/${npc.sprite}/${moving ? "walk" : "idle"}_${npc.dir}`;
      if (animKey !== view.curAnim) {
        view.curAnim = animKey;
        view.sprite.play(animKey, true);
      } else if (!view.sprite.anims.isPlaying) {
        view.sprite.play(animKey, true);
      }
      // 名字/状态气泡
      const dist = Math.hypot(npc.x - p.x, npc.y - p.y);
      const talking = (npc.talkingUntilMinute ?? 0) > this.engine.abs;
      const panic = panicSid === npc.settlementId;
      const showLabel = !hidden && (talking || dist < 128 || (panic && dist < 420));
      view.label.setVisible(showLabel);
      if (showLabel) {
        const prefix = panic ? "！" : talking ? "…" : "";
        const text = talking || panic || dist < 128 ? `${prefix}${npc.name} · ${npc.activity}` : npc.name;
        view.label.setText(text);
        view.label.setPosition(npc.x, npc.y - 38);
        view.label.setScale(this.worldTextScale());
        view.label.setColor(panic ? "#ffd27a" : talking ? "#fff3c4" : "#f3eedf");
        view.label.setDepth(65000);
        if (talking) view.label.setAlpha(0.9 + 0.1 * Math.sin(time * 6));
        else view.label.setAlpha(1);
      }
    }
    // 清理已被移除（理论上没有）的 NPC
    for (const [id, view] of this.npcViews) {
      if (!st.npcs[id]) {
        view.sprite.destroy();
        view.shadow.destroy();
        view.label.destroy();
        this.npcViews.delete(id);
      }
    }
  }

  private createNpcView(npc: NpcState): NpcView {
    const shadow = this.add.image(npc.x, npc.y + 8, "proc/shadow").setDepth(npc.y - 1);
    const sprite = this.add.sprite(npc.x, npc.y + 10, charKey(npc.sprite, "idle", "down")).setOrigin(0.5, 0.86).setDepth(npc.y + 1);
    const label = this.add
      .text(npc.x, npc.y - 38, npc.name, {
        fontFamily: "'Noto Serif SC', 'Microsoft YaHei', serif",
        fontSize: "9px",
        color: "#f3eedf",
        backgroundColor: "rgba(20,24,18,0.74)",
        padding: { x: 4, y: 2 },
      })
      .setOrigin(0.5, 1)
      .setDepth(65000)
      .setResolution(2)
      .setVisible(false);
    const view: NpcView = {
      id: npc.id,
      shadow,
      sprite,
      label,
      lastX: npc.x,
      lastY: npc.y,
      curAnim: `anim/${npc.sprite}/idle_${npc.dir}`,
    };
    sprite.play(view.curAnim, true);
    this.npcViews.set(npc.id, view);
    return view;
  }

  private updateBuildings(dt: number, time: number): void {
    const p = this.engine.state.player;
    const playerInside = this.engine.currentBuildingId();
    const mode = this.buildingMode;
    const textScale = this.worldTextScale();
    const openRate = dt / 0.18; // 约 180ms 完成掀壳/落壳
    for (const bv of this.buildingViews) {
      const b = bv.def;
      const left = b.x * TILE;
      const right = (b.x + b.w) * TILE;
      const top = b.y * TILE;
      const bottom = (b.y + b.h) * TILE;
      const dist = Math.hypot(p.x - (left + right) / 2, p.y - (top + bottom) / 2);
      if (!bv.built) {
        const show = dist < 230;
        bv.label.setVisible(show);
        if (show) {
          bv.label.setPosition(bv.anchor.x, Math.max(20, top - 28));
          bv.label.setScale(textScale);
        }
        continue;
      }

      // 目标状态：开顶模式或玩家在屋内 -> 室内箱庭完全露出；否则完整屋壳。
      const targetOpen = mode === "open" || playerInside === b.id ? 1 : 0;
      if (bv.open < targetOpen) bv.open = Math.min(targetOpen, bv.open + openRate);
      else if (bv.open > targetOpen) bv.open = Math.max(targetOpen, bv.open - openRate);
      const open = bv.open;
      const eased = open * open * (3 - 2 * open);
      const reveal = Math.min(1, open / 0.35);

      if (mode === "open") {
        // 永久开顶箱庭：外壳完全不出现，房间与家具常驻
        bv.shell.setVisible(false);
        if (bv.interior) bv.interior.setVisible(true).setAlpha(1);
        for (const obj of bv.furniture) {
          obj.setVisible(true);
          obj.setAlpha((obj.getData("baseAlpha") as number | undefined) ?? 1);
        }
      } else {
        // 伪 3D 屋壳：室外始终不透明完整罩住室内；进屋时向上滑起并淡出
        const shellAlpha = 1 - Math.min(1, Math.max(0, (open - 0.45) / 0.55));
        bv.shell.setVisible(shellAlpha > 0.004);
        bv.shell.setAlpha(shellAlpha);
        bv.shell.setY(bv.anchor.y - 24 * eased);
        if (bv.interior) {
          bv.interior.setVisible(open > 0.004);
          bv.interior.setAlpha(reveal);
        }
        for (const obj of bv.furniture) {
          obj.setVisible(open > 0.015);
          obj.setAlpha(reveal * ((obj.getData("baseAlpha") as number | undefined) ?? 1));
        }
      }

      const showLabel = dist < (mode === "open" ? 170 : 140) && (mode === "open" || open < 0.55);
      bv.label.setVisible(showLabel);
      if (showLabel) {
        bv.label.setPosition(bv.anchor.x, Math.max(20, top - (mode === "open" ? 24 : 22)));
        bv.label.setScale(textScale);
        bv.label.setAlpha(playerInside === b.id ? 1 : 0.92);
      }
      void bottom;
      void time;
    }
  }

  private checkProjectStages(): void {
    const st = this.engine.state;
    let needRebuild = false;
    for (const bv of this.buildingViews) {
      if (bv.built) continue;
      const bs = st.buildings[bv.def.id];
      if (!bs) continue;
      if (bs.built) {
        needRebuild = true;
        break;
      }
      const total = bs.constructionTotal ?? 4;
      const stage = Math.min(total - 1, bs.constructionStage ?? 0);
      if (stage !== bv.projectStage) needRebuild = true;
    }
    if (needRebuild) this.pendingWorldSync = true;
  }

  private updateWildlife(time: number): void {
    const st = this.engine.state;
    const p = st.player;
    const seen = new Set<string>();
    for (const w of st.wildlife) {
      seen.add(w.id);
      let view = this.wildlifeViews.get(w.id);
      if (!view) view = this.createWildlifeView(w);
      const dx = w.x - view.lastX;
      view.lastX = w.x;
      view.lastY = w.y;
      view.shadow.setPosition(w.x, w.y + 9).setDepth(w.y - 1);
      const moving = Math.abs(dx) > 0.15;
      const hop = moving ? Math.abs(Math.sin(time * 8 + w.x * 0.05)) * (w.kind === "rabbit" || w.kind === "magic_rabbit" ? 5 : 1.5) : 0;
      view.sprite.setPosition(w.x, w.y + 6 - hop).setDepth(w.y + 1);
      view.sprite.setFlipX(w.dir === "left");
      if (w.kind === "magic_rabbit" || w.kind === "linxiao") {
        view.sprite.setAlpha(0.9 + 0.1 * Math.sin(time * 4 + w.x));
      }
      if (w.mode === "flee") view.shadow.setScale(1.2);
      else view.shadow.setScale(1);
      if (view.mark) {
        const dist = Math.hypot(w.x - p.x, w.y - p.y);
        const show = dist < 220 && (w.threat >= 2 || w.mode === "stalk" || w.mode === "migrate");
        view.mark.setVisible(show).setPosition(w.x, w.y - 26 + Math.sin(time * 6) * 2).setDepth(66000).setScale(this.worldTextScale());
      }
    }
    for (const [id, view] of this.wildlifeViews) {
      if (!seen.has(id)) {
        view.sprite.destroy();
        view.shadow.destroy();
        view.mark?.destroy();
        this.wildlifeViews.delete(id);
      }
    }
  }

  private createWildlifeView(w: WildlifeState): WildlifeView {
    const key = `proc/wild_${w.kind}`;
    const shadow = this.add.image(w.x, w.y + 9, "proc/shadow").setDepth(w.y - 1);
    const sprite = this.add.image(w.x, w.y + 6, this.textures.exists(key) ? key : "proc/wild_rabbit").setOrigin(0.5, 0.9).setDepth(w.y + 1);
    let mark: Phaser.GameObjects.Text | undefined;
    if (w.threat >= 2) {
      mark = this.add
        .text(w.x, w.y - 26, w.threat >= 3 ? "‼" : "!", {
          fontFamily: "'Microsoft YaHei', sans-serif",
          fontSize: "13px",
          fontStyle: "bold",
          color: w.threat >= 3 ? "#ff6b5a" : "#ffd166",
          stroke: "#2b1b12",
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setDepth(66000)
        .setResolution(2)
        .setVisible(false);
    }
    const view: WildlifeView = { sprite, shadow, mark, lastX: w.x, lastY: w.y };
    this.wildlifeViews.set(w.id, view);
    return view;
  }

  private updateCaravans(time: number): void {
    const st = this.engine.state;
    const seen = new Set<string>();
    for (const c of st.caravans) {
      seen.add(c.id);
      const route = this.engine.world.routes[c.routeId];
      if (!route) continue;
      const progress = c.direction === 1 ? c.progress : 1 - c.progress;
      const pos = caravanPosition(route, progress);
      let view = this.caravanViews.get(c.id);
      if (!view) {
        const shadow = this.add.image(pos.x, pos.y + 6, "proc/shadow").setScale(1.6);
        const img = this.add.image(pos.x, pos.y, "proc/caravan_cart").setOrigin(0.5, 0.9);
        view = { img, shadow, lastX: pos.x, lastY: pos.y };
        this.caravanViews.set(c.id, view);
      }
      const bob = Math.sin(time * 9 + pos.x * 0.05) * 1.2;
      view.shadow.setPosition(pos.x, pos.y + 8).setDepth(pos.y - 1);
      view.img.setPosition(pos.x, pos.y + bob).setDepth(pos.y + 1);
      const dir = c.direction === 1 ? pos.dir : pos.dir === "left" ? "right" : pos.dir === "right" ? "left" : pos.dir;
      view.img.setFlipX(dir === "left");
    }
    for (const [id, view] of this.caravanViews) {
      if (!seen.has(id)) {
        view.img.destroy();
        view.shadow.destroy();
        this.caravanViews.delete(id);
      }
    }
  }

  // ───────────────────────── 交互指示 ─────────────────────────

  private updateMarker(time: number): void {
    const info = this.engine.getInteraction();
    if (!info || this.uiBlocked) {
      this.marker.setVisible(false);
      return;
    }
    const pos = this.locateInteraction(info);
    if (!pos) {
      this.marker.setVisible(false);
      return;
    }
    this.marker.setVisible(true).setPosition(pos.x, pos.y - 4 + Math.sin(time * 5) * 3).setDepth(70000).setScale(this.worldTextScale());
  }

  private locateInteraction(info: InteractionInfo): { x: number; y: number } | null {
    const st = this.engine.state;
    const w = this.engine.world;
    if (info.kind === "npc" && info.npcId) {
      const npc = st.npcs[info.npcId];
      if (!npc) return null;
      const playerInside = this.engine.currentBuildingId();
      if (npc.insideBuildingId && npc.insideBuildingId !== playerInside) return null;
      return { x: npc.x, y: npc.y - 46 };
    }
    if (info.kind === "stove" || info.kind === "bed" || info.kind === "chest") {
      const b = (info.buildingId ? w.buildingById[info.buildingId] : undefined) ?? w.buildingById[this.engine.currentBuildingId() ?? ""];
      if (b) {
        const f = b.furniture.find((x) => x.interactive === info.kind);
        if (f) return { x: (b.x + f.lx + f.w / 2) * TILE, y: (b.y + f.ly) * TILE - 2 };
      }
      return null;
    }
    if (info.kind === "task" && info.taskId) {
      const t = st.tasks.find((x) => x.id === info.taskId);
      return t ? { x: t.target.x, y: t.target.y - 20 } : null;
    }
    if (info.kind === "plot_player" && info.plotId) {
      const plot = st.plots.find((x) => x.id === info.plotId);
      return plot ? { x: (plot.x + 0.5) * TILE, y: plot.y * TILE - 2 } : null;
    }
    if (info.kind === "project" && info.buildingId) {
      const b = w.buildingById[info.buildingId];
      if (!b) return null;
      const out = w.outsideDoorPx(b);
      return { x: out.x, y: out.y - 34 };
    }
    if (info.kind === "wildlife" && info.wildlifeId) {
      const wl = st.wildlife.find((x) => x.id === info.wildlifeId);
      return wl ? { x: wl.x, y: wl.y - 26 } : null;
    }
    if (info.kind === "notice" || info.kind === "well" || info.kind === "poi") {
      const prop = w.props.find((x) => !x.hidden && x.kind === info.kind && (info.kind === "poi" ? x.refId === info.poiId : true));
      if (!prop) return null;
      const h = prop.kind === "notice" ? 62 : prop.kind === "well" ? 70 : 66;
      return { x: prop.x, y: prop.y - h };
    }
    return null;
  }

  // ───────────────────────── 环境、灾难、光照 ─────────────────────────

  private updateAmbient(dt: number, time: number): void {
    const st = this.engine.state;
    const weather = st.weather.kind;
    const d = st.disaster && st.disaster.phase !== "done" ? st.disaster : null;
    const type = d?.type ?? null;
    const phase = d?.phase ?? null;

    // 雨/雪/叶/尘
    let rain = weather === "rain" ? 0.55 : weather === "storm" ? 0.95 : 0;
    if (type === "flood" || type === "storm") {
      if (phase === "precursor") rain = Math.max(rain, 0.16);
      else if (phase === "warning") rain = Math.max(rain, 0.58);
      else if (phase === "impact") rain = Math.max(rain, 1);
      else if (phase === "recede") rain = Math.max(rain, 0.42);
      else if (phase === "recovery") rain = Math.min(rain, 0.3);
    }
    if (type === "fire" || type === "drought") rain = Math.min(rain, 0.05);
    if (rain > 0.06) this.setEmitter(this.rainEmitter, true, rain > 0.85 ? 12 : rain > 0.55 ? 20 : 44, rain > 0.72 ? 2 : 1);
    else this.setEmitter(this.rainEmitter, false);
    const snow = rain <= 0.06 && this.engine.season === "winter" && weather !== "drought" && type !== "fire";
    this.setEmitter(this.snowEmitter, snow, 90, 1);

    const stormy = weather === "storm";
    const windy = stormy || (type === "storm" && (phase === "warning" || phase === "impact" || phase === "recede")) || (type === "flood" && phase === "impact");
    this.setEmitter(this.leafEmitter, windy || (type === "drought" && (phase === "warning" || phase === "impact")), stormy || phase === "impact" ? 38 : 85, 1);
    const dusty = weather === "drought" || (type === "drought" && (phase === "warning" || phase === "impact" || phase === "recede"));
    this.setEmitter(this.dustEmitter, dusty, phase === "impact" ? 65 : 115, 1);

    // 风候遮罩
    let targetColor = 0xffffff;
    let targetAlpha = 0;
    if (weather === "fog") {
      targetColor = 0xdfe8ea;
      targetAlpha = 0.22;
    } else if (weather === "rain") {
      targetColor = 0x5c6f8a;
      targetAlpha = 0.1;
    } else if (weather === "storm") {
      targetColor = 0x3e4d6e;
      targetAlpha = 0.26;
    } else if (weather === "drought") {
      targetColor = 0xf0b25a;
      targetAlpha = 0.12;
    } else if (weather === "beasts") {
      targetColor = 0xb0835c;
      targetAlpha = 0.08;
    }
    if (type === "flood" || type === "storm") {
      if (phase === "precursor") {
        targetColor = 0x8293a8;
        targetAlpha = Math.max(targetAlpha, 0.1);
      } else if (phase === "warning") {
        targetColor = 0x5f7190;
        targetAlpha = 0.2;
      } else if (phase === "impact") {
        targetColor = type === "flood" ? 0x384a68 : 0x2f3b58;
        targetAlpha = 0.32;
      } else if (phase === "recede") {
        targetColor = 0x8a9bb0;
        targetAlpha = 0.16;
      }
    } else if (type === "fire") {
      if (phase === "precursor" || phase === "warning") {
        targetColor = 0xe8a05a;
        targetAlpha = 0.1;
      } else if (phase === "impact" || phase === "recede") {
        targetColor = 0xd9632f;
        targetAlpha = 0.2 + 0.04 * Math.sin(time * 3);
      }
    } else if (type === "drought") {
      if (phase === "impact" || phase === "recede") {
        targetColor = 0xffc060;
        targetAlpha = 0.18;
      }
    } else if (type === "beasts") {
      if (phase === "warning" || phase === "impact") {
        targetColor = 0xa7684a;
        targetAlpha = 0.14;
      }
    }
    this.weatherOverlayAlpha += (targetAlpha - this.weatherOverlayAlpha) * Math.min(1, dt * 2);
    if (this.weatherOverlayColor !== targetColor) {
      // 平滑过渡颜色
      const from = Phaser.Display.Color.IntegerToColor(this.weatherOverlayColor);
      const to = Phaser.Display.Color.IntegerToColor(targetColor);
      const cur = Phaser.Display.Color.Interpolate.ColorWithColor(from, to, 100, Math.min(100, Math.floor(dt * 250)));
      this.weatherOverlayColor = Phaser.Display.Color.GetColor(cur.r, cur.g, cur.b);
    }
    this.weatherOverlay.setFillStyle(this.weatherOverlayColor, this.weatherOverlayAlpha);

    // 闪电
    const lightningActive = stormy || (type === "storm" && phase === "impact") || (type === "flood" && phase === "impact");
    if (lightningActive) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.triggerLightning();
        this.lightningTimer = 2.4 + Math.random() * 2.6;
      }
    } else {
      this.lightningTimer = Math.min(this.lightningTimer, 1.4);
    }

    // 树木摇摆
    const wantSway = windy || (weather === "rain" && type !== "fire");
    if (wantSway) {
      this.swaying = true;
      const amp = stormy || (type === "storm" && phase === "impact") ? 0.04 : 0.014;
      const view = this.cameras.main.worldView;
      for (const pv of this.propViews) {
        if (!pv.isTree) continue;
        if (!pv.img.visible) continue;
        if (pv.prop.x < view.x - 200 || pv.prop.x > view.right + 200 || pv.prop.y < view.y - 200 || pv.prop.y > view.bottom + 200) continue;
        pv.img.setRotation(Math.sin(time * 2.1 + pv.prop.x * 0.012 + pv.prop.y * 0.006) * amp);
      }
    } else if (this.swaying) {
      this.swaying = false;
      for (const pv of this.propViews) if (pv.isTree) pv.img.setRotation(0);
    }
  }

  private updateDamageFx(time: number): void {
    const n = this.damageSites.length;
    for (let i = 0; i < this.flamePool.length; i++) {
      const fl = this.flamePool[i];
      const site = this.damageSites[i];
      if (this.fireActive && site && i < n) {
        const frame = Math.floor(time * 8 + i * 1.7) % 4;
        fl.setTexture(`proc/flame_${frame}`);
        const scale = 1.25 + 0.18 * Math.sin(time * 6 + i) + (this.disasterPhase === "recovery" ? -0.25 : 0);
        fl.setVisible(true).setPosition(site.x, site.y + 24).setDepth(69000 + i).setScale(scale).setAlpha(0.94);
      } else if (fl.visible) {
        fl.setVisible(false);
      }
    }
    const wantSmoke = this.smokeActive && n > 0;
    for (let i = 0; i < this.smokePool.length; i++) {
      const em = this.smokePool[i];
      const site = this.damageSites[i];
      if (wantSmoke && site && i < n) {
        em.setPosition(site.x, site.y + 6);
        em.setDepth(68900 + i);
        this.setEmitter(em, true, this.disasterPhase === "recovery" ? 260 : 180, 1);
      } else {
        this.setEmitter(em, false);
      }
    }
  }

  private updateFlood(time: number): void {
    if (this.floodTarget > this.floodLevel) this.floodLevel = Math.min(this.floodTarget, this.floodLevel + 0.02);
    else if (this.floodTarget < this.floodLevel) this.floodLevel = Math.max(this.floodTarget, this.floodLevel - 0.008);
    const g = this.floodGfx;
    g.clear();
    if (this.floodLevel <= 0.012 || this.floodBlobs.length === 0) return;
    const lv = this.floodLevel;
    for (const b of this.floodBlobs) {
      const rx = b.rx * (0.82 + 0.18 * lv);
      const ry = b.ry * (0.82 + 0.18 * lv);
      g.fillStyle(0x3279aa, 0.42 * lv);
      g.fillEllipse(b.x, b.y, rx * 2, ry * 2);
      g.fillStyle(0x5aa4cc, 0.2 * lv);
      g.fillEllipse(b.x - rx * 0.18, b.y - ry * 0.22, rx * 1.25, ry * 0.9);
      // 涟漪圈
      g.lineStyle(2, 0xd6f0ff, 0.32 * lv);
      for (let r = 0; r < 2; r++) {
        const k = (time * 0.28 + r * 0.5 + b.x * 0.0007) % 1;
        g.strokeEllipse(b.x, b.y, rx * 2 * (0.35 + 0.55 * k), ry * 2 * (0.35 + 0.55 * k));
      }
      // 流动的浪花短线
      g.lineStyle(2, 0xd4f0ff, 0.42 * lv);
      for (let i = 0; i < 4; i++) {
        const yy = b.y - ry * 0.55 + i * ry * 0.38 + Math.sin(time * 2 + i) * 3;
        const span = rx * 0.8;
        const xx = b.x - span + ((time * 34 + i * 91 + b.x * 0.01) % (span * 2));
        g.beginPath();
        g.moveTo(xx, yy);
        g.lineTo(xx + 24, yy);
        g.strokePath();
      }
    }
  }

  private updateLighting(time: number): void {
    const hour = this.engine.hour + this.engine.minuteOfDay / 60;
    const light = lightingAt(hour);
    this.nightOverlay.setFillStyle(light.color, 1).setAlpha(light.alpha);
    for (const l of this.lightViews) {
      const flicker = 0.9 + 0.1 * Math.sin(time * 3.2 + l.phase);
      l.img.setAlpha(light.dark * l.base * flicker);
    }
  }

  /** 玩家当前位置是否处于可见 UI 下层；供外部读取内部状态。 */
  getDisasterOverlayLevel(): number {
    return this.floodLevel;
  }
}

function lightingAt(hour: number): { color: number; alpha: number; dark: number } {
  const keys = [
    { h: 0, c: [72, 90, 156], a: 0.86, d: 1 },
    { h: 4.5, c: [72, 90, 156], a: 0.84, d: 1 },
    { h: 6, c: [255, 188, 132], a: 0.4, d: 0.5 },
    { h: 7.5, c: [255, 250, 240], a: 0.02, d: 0.04 },
    { h: 16.5, c: [255, 255, 255], a: 0, d: 0 },
    { h: 18, c: [255, 178, 112], a: 0.38, d: 0.5 },
    { h: 19.5, c: [104, 92, 150], a: 0.7, d: 0.82 },
    { h: 21, c: [64, 80, 146], a: 0.85, d: 1 },
    { h: 24, c: [72, 90, 156], a: 0.86, d: 1 },
  ];
  let a = keys[0];
  let b = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (hour >= keys[i].h && hour <= keys[i + 1].h) {
      a = keys[i];
      b = keys[i + 1];
      break;
    }
  }
  const t = b.h === a.h ? 0 : (hour - a.h) / (b.h - a.h);
  const r = Math.round(a.c[0] + (b.c[0] - a.c[0]) * t);
  const g = Math.round(a.c[1] + (b.c[1] - a.c[1]) * t);
  const bl = Math.round(a.c[2] + (b.c[2] - a.c[2]) * t);
  return {
    color: Phaser.Display.Color.GetColor(r, g, bl),
    alpha: a.a + (b.a - a.a) * t,
    dark: a.d + (b.d - a.d) * t,
  };
}

/** 让场景在首次加载时也拥有作物受损贴图（由 textures.ts 生成）。 */
export function ensureSceneExtraTextures(scene: Phaser.Scene): void {
  makeTex(scene, "proc/crop_damaged", 32, 32, (ctx) => {
    ctx.clearRect(0, 0, 32, 32);
    ctx.fillStyle = "#6d4b2c";
    ctx.fillRect(8, 22, 16, 3);
    const stems: [number, number][] = [
      [10, 22],
      [16, 24],
      [22, 22],
      [13, 26],
      [20, 27],
    ];
    for (const [x, y] of stems) {
      ctx.fillStyle = "#8b6a42";
      ctx.fillRect(x, y - 8, 2, 9);
      ctx.fillStyle = "#a58a55";
      ctx.fillRect(x - 2, y - 9, 5, 3);
      ctx.fillRect(x + 1, y - 4, 4, 2);
    }
  });
}