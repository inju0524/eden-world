import Phaser from "phaser";
import { buildTerrainAtlas, buildProceduralTextures } from "./textures";

export const CHARACTER_KINDS = [
  "hero",
  "farmer",
  "blacksmith",
  "innkeeper",
  "priestess",
  "elder",
  "fisherman",
  "guard",
  "child",
  "merchant",
  "villager",
] as const;

export const DIRS = ["up", "down", "left", "right"] as const;

const NATURE_IMAGES = [
  "tree_oak",
  "tree_oak_large",
  "tree_pine",
  "tree_pine_large",
  "tree_apple",
  "tree_round_blossom",
  "bush_green",
  "flowers_mixed",
  "rock_large",
  "rock_mossy",
  "lily_pad",
  "reeds",
];

const BUILDING_IMAGES = ["house_small_blue", "house_small_green", "house_small_red", "house_large_red", "shop_bakery", "shop_potions", "inn", "barn"];

const PROP_IMAGES = ["notice_board", "signpost", "bench", "fence_h", "fence_post", "woodpile"];

const INTERIOR_IMAGES = ["bed_double", "bed_single_blue", "bookshelf", "chair_down", "table_round", "table_long"];

const CROP_IMAGES = ["carrot_stage0", "carrot_stage1", "carrot_stage2", "carrot_stage3", "wheat_stage0", "wheat_stage1", "wheat_stage2", "wheat_stage3"];

export function charKey(kind: string, mode: "idle" | "walk", dir: string): string {
  return `char/${kind}/${mode}_${dir}`;
}

/** 启动场景：加载素材 → 生成程序贴图与动画 → 进入游戏场景。 */
export class BootScene extends Phaser.Scene {
  private loadingText?: Phaser.GameObjects.Text;
  private bar?: Phaser.GameObjects.Graphics;
  private progress = 0;

  constructor() {
    super("Boot");
  }

  preload(): void {
    const { width, height } = this.scale;
    this.cameras.main.setBackgroundColor("#1f2a24");
    this.loadingText = this.add
      .text(width / 2, height / 2 - 26, "正在唤醒伊甸世界…", {
        fontFamily: "'Noto Serif SC', 'Microsoft YaHei', serif",
        fontSize: "22px",
        color: "#f1e6c8",
      })
      .setOrigin(0.5);
    this.add
      .text(width / 2, height / 2 + 54, "加载村庄、角色与山川素材", {
        fontFamily: "'Microsoft YaHei', sans-serif",
        fontSize: "13px",
        color: "#a9b9a4",
      })
      .setOrigin(0.5);
    this.bar = this.add.graphics();
    const drawBar = () => {
      if (!this.bar) return;
      const w = 300;
      const x = width / 2 - w / 2;
      const y = height / 2 + 12;
      this.bar.clear();
      this.bar.fillStyle(0x0e1512, 0.7);
      this.bar.fillRoundedRect(x - 2, y - 2, w + 4, 16, 6);
      this.bar.fillStyle(0x7fb069, 1);
      this.bar.fillRoundedRect(x, y, Math.max(6, w * this.progress), 12, 4);
    };
    drawBar();
    this.load.on("progress", (v: number) => {
      this.progress = v;
      drawBar();
    });

    // 角色：待机 4 帧、行走 6 帧，每帧 48×64
    for (const kind of CHARACTER_KINDS) {
      for (const dir of DIRS) {
        this.load.spritesheet(charKey(kind, "idle", dir), `assets/eden/characters/${kind}/${kind}_idle_${dir}.png`, {
          frameWidth: 48,
          frameHeight: 64,
        });
        this.load.spritesheet(charKey(kind, "walk", dir), `assets/eden/characters/${kind}/${kind}_walk_${dir}.png`, {
          frameWidth: 48,
          frameHeight: 64,
        });
      }
    }

    for (const name of NATURE_IMAGES) this.load.image(`nature/${name}`, `assets/eden/nature/${name}.png`);
    for (const name of BUILDING_IMAGES) this.load.image(`buildings/${name}`, `assets/eden/buildings/${name}.png`);
    // worldgen 里水井使用的键是 props/well，对应素材 buildings/well.png
    this.load.image("props/well", "assets/eden/buildings/well.png");
    for (const name of PROP_IMAGES) this.load.image(`props/${name}`, `assets/eden/props/${name}.png`);
    for (const name of INTERIOR_IMAGES) this.load.image(`interior/${name}`, `assets/eden/interior/${name}.png`);
    // 动画家具按帧切分
    this.load.spritesheet("interior/stove_anim", "assets/eden/interior/stove_anim.png", { frameWidth: 32, frameHeight: 64 });
    this.load.spritesheet("interior/fireplace_anim", "assets/eden/interior/fireplace_anim.png", { frameWidth: 76, frameHeight: 84 });
    for (const name of CROP_IMAGES) this.load.image(`farming/crops/${name}`, `assets/eden/farming/crops/${name}.png`);

    this.load.on("loaderror", (file: Phaser.Loader.File) => {
      console.warn("[eden] 素材加载失败：", file.key, file.url);
    });
  }

  create(): void {
    buildTerrainAtlas(this);
    buildProceduralTextures(this);
    this.createAnimations();
    this.scene.start("Game");
  }

  private createAnimations(): void {
    for (const kind of CHARACTER_KINDS) {
      for (const dir of DIRS) {
        const idleKey = `anim/${kind}/idle_${dir}`;
        if (!this.anims.exists(idleKey)) {
          this.anims.create({
            key: idleKey,
            frames: this.anims.generateFrameNumbers(charKey(kind, "idle", dir), { start: 0, end: 3 }),
            frameRate: 5,
            repeat: -1,
          });
        }
        const walkKey = `anim/${kind}/walk_${dir}`;
        if (!this.anims.exists(walkKey)) {
          this.anims.create({
            key: walkKey,
            frames: this.anims.generateFrameNumbers(charKey(kind, "walk", dir), { start: 0, end: 5 }),
            frameRate: 10,
            repeat: -1,
          });
        }
      }
    }
    if (!this.anims.exists("anim/stove")) {
      this.anims.create({ key: "anim/stove", frames: this.anims.generateFrameNumbers("interior/stove_anim", { start: 0, end: 6 }), frameRate: 8, repeat: -1 });
    }
    if (!this.anims.exists("anim/fireplace")) {
      this.anims.create({ key: "anim/fireplace", frames: this.anims.generateFrameNumbers("interior/fireplace_anim", { start: 0, end: 5 }), frameRate: 8, repeat: -1 });
    }
  }
}