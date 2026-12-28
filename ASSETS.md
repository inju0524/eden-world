# Game asset credits · 素材与许可说明

## 像素素材包（`public/assets/eden/`）

- **来源**：**Starter Village v3.0 — Art by TheTogi**，[itch.io asset pack](https://thetogi.itch.io/starter-village-top-down-rpg-pack)
- **使用范围**：仅保留与本作匹配的子集（目录名 `eden` 为项目内部命名），按素材包免费个人/商用游戏许可使用，未包含原始压缩包与无关文件；许可全文见 [public/assets/eden/LICENSE.txt](public/assets/eden/LICENSE.txt)。
- **内容**：
  - `characters/`：11 类 4 方向动画角色（`hero`、`villager`、`farmer`、`blacksmith`、`innkeeper`、`merchant`、`guard`、`fisherman`、`priestess`、`elder`、`child`），每方向含 `idle` 与 `walk`，单帧 48×64。
  - `buildings/`：大/小房屋、谷仓、旅店、面包房、药铺、水井、风车动画帧等。
  - `tilesets/`：32×32 地表图块集与 4 帧水面动画。
  - `farming/crops/`：胡萝卜与小麦 4 个生长阶段。
  - `interior/`：床、书架、椅子、壁炉/炉灶动画、长桌/圆桌。
  - `nature/`：橡树、松树、苹果树、花树、灌木、花、芦苇、睡莲、岩石等。
  - `props/`：长椅、栅栏、告示牌、路标、木柴堆。
- **署名**：像素角色与场景素材作者 TheTogi（Starter Village 素材包）；具体条款以 `public/assets/eden/LICENSE.txt` 为准。

## 项目原创与程序生成内容

- **模拟核心与界面**：`src/sim/`、`src/ai/`、`src/save/`、`src/ui/`、`src/main.ts`、`src/style.css` 为项目原创代码。
- **程序生成贴图**（`src/render/textures.ts`、`buildingArt.ts`、`assets.ts`）：阴影、粒子、雨幕、水面高光、洪水覆盖层、火焰/烟尘/余烬、闪电、魔兽/野生动物、部分建筑剖面与室内家具、物件高亮等均由 Phaser Graphics 运行时绘制，不依赖额外图片文件。
- **程序合成音效**（`src/ui/audio.ts`）：点击、开关面板、发送、烹饪、进食、休息、工作、防备、驱离、完工、警钟、灾害、恢复、前兆、错误等音效由 WebAudio 实时合成，无外部音频素材。
- **字体**（通过 npm `@fontsource` 引入，随 `node_modules` 分发）：
  - `@fontsource/noto-serif-sc`（400/600/700）——中文衬线字体，SIL Open Font License 1.1。
  - `@fontsource/dm-mono`（400）——数字/时间等宽字体，SIL Open Font License 1.1。

## 旧版基线

v1 单村原型已整体备份至 `legacy/prototype/`（含旧 `index.html`、`src/main.ts`、`src/style.css` 与 `EDEN_WORLD_PLAN.v1.md`）；v2 正式计划见 `docs/EDEN_WORLD_PLAN.md`。