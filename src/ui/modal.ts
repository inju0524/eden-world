export interface ModalEntry {
  name: string;
  backdrop: HTMLElement;
  card: HTMLElement;
  dismissible: boolean;
  onClose?: () => void;
  refresh?: () => void;
}

export interface ModalOpenOptions {
  backdropClass?: string;
  dismissible?: boolean;
  onClose?: () => void;
  refresh?: () => void;
}

/** 单层模态框管理器：同一时刻只保留一个主面板，避免焦点与层级混乱。 */
export class ModalHost {
  private layer: HTMLElement;
  private active: ModalEntry | null = null;
  public onChange: (() => void) | null = null;

  constructor(layerId = "modal-layer") {
    const el = document.getElementById(layerId);
    if (!el) throw new Error(`缺少 #${layerId}`);
    this.layer = el;
  }

  get topName(): string | null {
    return this.active?.name ?? null;
  }

  hasAny(): boolean {
    return !!this.active;
  }

  isOpen(name: string): boolean {
    return this.active?.name === name;
  }

  open(name: string, card: HTMLElement, opts: ModalOpenOptions = {}): ModalEntry {
    if (this.active) this.close(undefined, true);
    const backdrop = document.createElement("div");
    backdrop.className = `modal-backdrop${opts.backdropClass ? " " + opts.backdropClass : ""}`;
    backdrop.dataset.modal = name;
    card.classList.add("modal-card");
    backdrop.appendChild(card);
    const dismissible = opts.dismissible !== false;
    if (dismissible) {
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) this.close(name);
      });
    }
    const entry: ModalEntry = {
      name,
      backdrop,
      card,
      dismissible,
      onClose: opts.onClose,
      refresh: opts.refresh,
    };
    this.layer.appendChild(backdrop);
    this.active = entry;
    this.onChange?.();
    return entry;
  }

  close(name?: string, silent = false): void {
    const cur = this.active;
    if (!cur) return;
    if (name && cur.name !== name) return;
    this.active = null;
    cur.backdrop.remove();
    if (!silent) {
      try {
        cur.onClose?.();
      } catch (err) {
        console.warn("[eden] modal onClose error", err);
      }
    }
    this.onChange?.();
  }

  refresh(): void {
    if (!this.active?.refresh) return;
    try {
      this.active.refresh();
    } catch (err) {
      console.warn("[eden] modal refresh error", err);
    }
  }

  /** 更新当前模态的刷新函数（面板重建 DOM 后使用）。 */
  setActiveHandlers(handlers: { onClose?: () => void; refresh?: () => void }): void {
    if (!this.active) return;
    if (handlers.onClose) this.active.onClose = handlers.onClose;
    if (handlers.refresh) this.active.refresh = handlers.refresh;
  }
}