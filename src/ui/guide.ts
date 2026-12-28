import type { ModalHost } from "./modal";

export interface GuideOptions {
  modalHost: ModalHost;
  onClose?: () => void;
}

export function openGuide(opts: GuideOptions): void {
  const { modalHost } = opts;
  const card = document.createElement("div");
  card.className = "guide-card";
  card.innerHTML = `
    <div class="panel-head">
      <h2>旅人须知</h2>
      <span class="head-sub">初到伊甸世界 · 一分钟上手</span>
      <span class="spacer"></span>
      <button class="modal-close" data-role="close" title="关闭（Esc）">✕</button>
    </div>
    <div class="panel-body">
      <p style="margin:0 0 10px;font-size:12.5px;line-height:1.7;color:#5b4630">你从异世界跌落在这片大陆，成了河畔村的一名旅人。这里的居民会自己过日子、盖房、做饭、种地——也会听你说话，并因为你的话改变主意。你随身带着一台能向无名之神低声祈愿的“星界终端”。</p>
      <div class="guide-grid">
        <div class="guide-item">
          <h4>走动与进屋</h4>
          <p><span class="key">W</span><span class="key">A</span><span class="key">S</span><span class="key">D</span> 或方向键移动，<span class="key">Shift</span> 小跑耗体力。靠近门直接走进去，没有加载画面：立体屋壳模式下整栋房子罩住室内，进屋时屋顶向上滑起露出带厚墙的房间；设置里还能切到「开顶箱庭」让室内始终可见。鼠标滚轮或 <span class="key">-</span> / <span class="key">=</span> 可缩放镜头（100%–300%）。靠近人或物件按 <span class="key">E</span> 互动。</p>
        </div>
        <div class="guide-item">
          <h4>说话会改变行为</h4>
          <p>走到村民身边按 <span class="key">E</span> 打字聊天。提醒他们提防灾害、送食物、托付活计、夸赞或冒犯——每句话都会被记住，改变信任、对灾害的相信程度，甚至让他们立刻去准备、去告示牌认领任务。</p>
        </div>
        <div class="guide-item">
          <h4>灾害与前兆</h4>
          <p>洪水、暴风、山火、干旱、魔兽都会先有前兆。留心天气、草木和村民的闲话；把观察告诉更多人，相信的人够了，他们就会自发防备，把损失降到最低。灾害不会毁灭世界，但会弄坏房屋、冲毁桥和田；灾后一起清淤、修补、补种。</p>
        </div>
        <div class="guide-item">
          <h4>星界终端（按 G）</h4>
          <p>你可以向无名之神祈求帮助。但神明不能直接出手、现身、赐物、消灾，也不能控制任何人——只能在暗处做极轻的间接安排（托梦、异象、旧物回响、灵感、商路巧讯等），并且不能让凡人察觉真有人伸手。天机显露太高时，神明必须收手。</p>
        </div>
        <div class="guide-item">
          <h4>三国与远方</h4>
          <p>河畔联盟、北境商会、山林守望各据一方，六座聚落被森林、银脉河与灰脊山脉隔开，商队沿官道往返。强国会引来戒心与制衡，弱国会被扶持——神明也只能在暗处轻轻拨动天平。按 <span class="key">M</span> 看舆图。</p>
        </div>
        <div class="guide-item">
          <h4>手记与存档</h4>
          <p>按 <span class="key">J</span> 看当前聚落的任务板、居民状态和世界纪事；按 <span class="key">I</span> 看行囊；<span class="key">P</span> 暂停；<span class="key">Esc</span> 打开设置（AI 接入、音量、画面与建筑、存档/导出/导入、验收用调试工具）。游戏每 15 秒与关键事件时自动保存到本机。</p>
        </div>
      </div>
      <div class="guide-foot">
        <span class="note">AI 是可选的：不填密钥也能完整游玩，所有居民与神明的决定都由离线规则可靠驱动；接入 AI 只让说话更自然、理解更灵活，所有状态变化仍由规则校验。</span>
        <button class="btn primary" data-role="ok">开始探索</button>
      </div>
    </div>
  `;
  card.querySelector('[data-role="close"]')?.addEventListener("click", () => modalHost.close("guide"));
  card.querySelector('[data-role="ok"]')?.addEventListener("click", () => modalHost.close("guide"));
  modalHost.open("guide", card, {
    dismissible: false,
    onClose: () => opts.onClose?.(),
  });
}