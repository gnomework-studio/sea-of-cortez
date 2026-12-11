import { SVG_ICONS } from '../assets/svgIcons';
import { AudioEngine } from '../audio/AudioEngine';
import {
  combineElements,
  findAvailableHint,
  findNewlyReachedMilestone,
  getExplorerRank,
} from '../core/CombineEngine';
import {
  getBuildCacheHash,
  getBuildVersion,
  PwaManager,
  type SwCacheInfo,
} from '../core/PwaManager';
import { createFreshSave, SaveManager } from '../core/SaveManager';
import { CATEGORIES, ELEMENT_MAP, ELEMENTS, MILESTONES } from '../data/elements';
import { BASE_ELEMENT_IDS } from '../data/recipes';
import type {
  ActiveHint,
  BoardTile,
  ElementDef,
  FilterCategoryId,
  SaveData,
  TraySort,
} from '../types';
import { ConfettiCanvas } from './ConfettiCanvas';

const TOTAL_COUNT = ELEMENTS.length;
const HINT_COOLDOWN_MS = 3 * 60 * 1000;
const HOLD_RESET_MS = 3000;
const CAT_LABELS: Record<string, string> = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));

function renderIconHTML(elem: ElementDef): string {
  if (elem.icon.startsWith('svg:')) {
    const key = elem.icon.slice(4);
    const body = SVG_ICONS[key] ?? '';
    return `<span class="elem-icon"><svg viewBox="0 0 64 64" aria-hidden="true">${body}</svg></span>`;
  }
  return `<span class="elem-icon" aria-hidden="true">${elem.icon || '🌊'}</span>`;
}

export class GameApp {
  private root: HTMLElement;
  private saveManager: SaveManager;
  private pwaManager: PwaManager;
  private audio = new AudioEngine();
  private confetti!: ConfettiCanvas;

  private state: SaveData;
  private isFreshLaunch: boolean;
  private nextUid = Date.now();
  private activeCategory: FilterCategoryId = 'all';
  private searchQuery = '';
  private journalCategory: FilterCategoryId = 'all';
  private journalShowAll = false;
  private storagePersisted: boolean | null = null;
  private swCacheInfo: SwCacheInfo = {
    buildVersion: getBuildVersion(),
    buildCacheHash: getBuildCacheHash(),
    activeSwHash: null,
    cacheVerified: false,
  };

  private boardDom = new Map<number, HTMLElement>();
  private highlightedTargetEl: HTMLElement | null = null;
  private quietToastTimer: number | null = null;
  private discoveryCardTimer: number | null = null;
  private hintIntervalId: number | null = null;

  // DOM refs
  private tidepoolEl!: HTMLElement;
  private trayEl!: HTMLElement;
  private trayGridEl!: HTMLElement;
  private trayCountEl!: HTMLElement;
  private trayTipLabelEl!: HTMLElement;
  private catTabsEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private searchClearEl!: HTMLButtonElement;
  private emptyGuideEl!: HTMLElement;
  private returnZoneEl!: HTMLElement;
  private progressLabelEl!: HTMLElement;
  private progressFillEl!: HTMLElement;
  private milestoneNextEl!: HTMLElement;
  private btnHintEl!: HTMLButtonElement;
  private hintBtnLabelEl!: HTMLElement;
  private hintBannerEl!: HTMLElement;
  private hintTextEl!: HTMLElement;
  private quietToastEl!: HTMLElement;
  private discoveryCardEl!: HTMLElement;
  private discoveryArtEl!: HTMLElement;
  private discoveryKickerEl!: HTMLElement;
  private discoveryNameEl!: HTMLElement;
  private discoveryFactEl!: HTMLElement;
  private journalUnreadEl!: HTMLElement;
  private journalModalEl!: HTMLElement;
  private journalGridEl!: HTMLElement;
  private journalCatTabsEl!: HTMLElement;
  private journalRankEl!: HTMLElement;
  private milestonePillsEl!: HTMLElement;
  private settingsModalEl!: HTMLElement;
  private milestoneModalEl!: HTMLElement;
  private installRowEl!: HTMLElement;
  private storageStatusEl!: HTMLElement;
  private settingsVersionEl!: HTMLElement;

  constructor(root: HTMLElement, saveManager = new SaveManager(), pwaManager?: PwaManager) {
    this.root = root;
    this.saveManager = saveManager;
    this.isFreshLaunch = !this.saveManager.hasSave();
    this.state = this.saveManager.load();
    this.audio.enabled = this.state.soundOn;

    this.pwaManager =
      pwaManager ??
      new PwaManager({
        onInstallAvailabilityChange: () => this.syncSettingsUI(),
        onOfflineReady: () => {
          void this.refreshSwCacheInfo();
          this.showQuietToast('📴 Ready to play 100% offline!');
        },
        onUpdateReady: () => {
          void this.refreshSwCacheInfo();
          this.showQuietToast('✨ New version ready — reload to update!');
        },
        onPersistentStorageResult: (persisted) => {
          this.storagePersisted = persisted;
          this.syncSettingsUI();
        },
      });
  }

  mount(): void {
    this.renderShell();
    this.cacheDom();
    this.confetti = new ConfettiCanvas(this.byId<HTMLCanvasElement>('confetti-canvas'));
    this.bindStaticEvents();
    this.updateProgressUI();
    this.updateHintButton();
    this.updateTrayTipCopy();
    this.renderTray();
    this.renderInitialBoard();

    if (this.state.activeHint && !this.isDiscovered(this.state.activeHint.result)) {
      this.showHintBanner(this.state.activeHint);
    }

    this.hintIntervalId = window.setInterval(() => this.updateHintButton(), 1000);
    window.addEventListener('resize', () => this.handleResize());

    // Register offline Service Worker & request persistent storage on first launch
    this.pwaManager.registerServiceWorker();
    void this.refreshSwCacheInfo();
    if (!this.state.storagePersistRequested) {
      this.state.storagePersistRequested = true;
      this.saveState();
      void this.pwaManager.requestPersistentStorage();
    } else if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      navigator.storage
        .persisted()
        .then((p) => {
          this.storagePersisted = p;
        })
        .catch(() => {});
    }
  }

  destroy(): void {
    if (this.hintIntervalId !== null) clearInterval(this.hintIntervalId);
  }

  private byId<T extends HTMLElement>(id: string): T {
    const el = this.root.querySelector<T>(`#${id}`);
    if (!el) throw new Error(`Missing required element #${id}`);
    return el;
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <div class="app">
        <header class="topbar">
          <div class="brand">
            <div class="brand-logo" aria-hidden="true">
              <svg viewBox="0 0 40 40" width="28" height="28">
                <circle cx="29" cy="11" r="6" fill="#ffd166"/>
                <path d="M4 25 Q13 18 22 25 Q30 31 37 24 L37 36 L4 36 Z" fill="#dff9fb" opacity="0.9"/>
                <path d="M19 33 C19 25 18 22 16 19 C12 18 8 15 6 11 C11 12 15 14 19 18 C23 14 27 12 32 11 C30 15 26 18 22 19 C20 22 19 25 19 33 Z" fill="#123c52"/>
              </svg>
            </div>
            <div>
              <h1 class="brand-title">Sea of Cortez</h1>
              <div class="brand-sub">Baja Ocean Discovery</div>
            </div>
          </div>

          <button id="progress-pill" class="progress-pill" type="button" aria-label="Open Field Journal and progress">
            <div class="progress-row">
              <span id="progress-label">4 / ${TOTAL_COUNT} discovered</span>
              <span id="milestone-next" class="progress-next">★ Next: 25</span>
            </div>
            <div class="progress-track">
              <div id="progress-fill" class="progress-fill"></div>
            </div>
          </button>

          <div class="actions">
            <button id="btn-hint" class="btn btn-hint ready-glow" type="button">
              <span aria-hidden="true">💡</span>
              <span id="hint-btn-label">Hint</span>
            </button>
            <button id="btn-journal" class="btn btn-journal" type="button" aria-label="Field Journal">
              <span aria-hidden="true">📖</span>
              <span class="btn-journal-label">Journal</span>
              <span id="journal-unread" class="badge-dot" style="display:none">0</span>
            </button>
            <button id="btn-clear" class="btn" type="button" aria-label="Clear Tidepool">
              <span aria-hidden="true">🧹</span>
              <span class="btn-clear-label">Clear</span>
            </button>
            <button id="btn-settings" class="btn btn-icon-only" type="button" aria-label="Settings">⚙️</button>
          </div>
        </header>

        <main class="workspace">
          <section id="tidepool" class="tidepool" aria-label="Discovery Tidepool">
            <div class="tidepool-bg" aria-hidden="true">
              <svg viewBox="0 0 900 650" preserveAspectRatio="xMidYMid slice">
                <path d="M-40 160 Q140 110 340 165 T720 155 T960 170" fill="none" stroke="#ffffff" stroke-width="5" opacity="0.5"/>
                <path d="M-20 340 Q180 290 380 345 T780 330 T980 355" fill="none" stroke="#ffffff" stroke-width="4" opacity="0.38"/>
                <path d="M-30 510 Q160 470 360 520 T760 500 T960 530" fill="none" stroke="#ffffff" stroke-width="5" opacity="0.4"/>
                <circle cx="150" cy="110" r="95" fill="#ffffff" opacity="0.18"/>
                <circle cx="710" cy="480" r="130" fill="#7ce3e8" opacity="0.22"/>
              </svg>
            </div>

            <div id="hint-banner" class="hint-banner" role="status" aria-live="polite">
              <div id="hint-text" class="hint-text"></div>
              <button id="btn-hint-place" class="btn btn-mini btn-primary-soft" type="button">Place Both</button>
              <button id="btn-hint-close" class="btn btn-mini" type="button" aria-label="Close hint">✕</button>
            </div>

            <div id="quiet-toast" class="quiet-toast" role="status" aria-live="polite"></div>

            <div id="empty-guide" class="empty-guide hidden">
              <div class="empty-card">
                <h2>Welcome to the Tidepool! 🌊</h2>
                <p>Drag one element onto another to discover Baja sea life! Tap items in your tray to add them here, and double-tap any tile to make a twin.</p>
                <button id="btn-drop-starters" class="btn btn-primary-soft" type="button">Drop the 4 Starter Elements</button>
              </div>
            </div>

            <div id="return-zone" class="return-zone" aria-hidden="true">
              <span>↩</span>
              <span>Drop to tidy away</span>
            </div>

            <div id="discovery-card" class="discovery-card" role="dialog" aria-live="polite">
              <div id="discovery-art" class="discovery-art"></div>
              <div class="discovery-body">
                <div id="discovery-kicker" class="discovery-kicker">✨ New Discovery!</div>
                <h3 id="discovery-name" class="discovery-name"></h3>
                <p id="discovery-fact" class="discovery-fact"></p>
              </div>
              <button id="btn-discovery-close" class="btn discovery-close" type="button" aria-label="Close discovery card">✕</button>
            </div>
          </section>

          <aside id="tray" class="tray" aria-label="Discovered Elements">
            <div class="tray-header">
              <div class="search-box">
                <span class="search-icon" aria-hidden="true">🔎</span>
                <input id="tray-search" class="search-input" type="text" placeholder="Find a discovery..." autocomplete="off" autocorrect="off" spellcheck="false">
                <button id="search-clear" class="search-clear" type="button" aria-label="Clear search">✕</button>
              </div>
              <div id="cat-tabs" class="cat-tabs" role="tablist"></div>
            </div>
            <div class="tray-tip">
              <span id="tray-tip-label">Tap to add · hold to drag</span>
              <span id="tray-count">4 items</span>
            </div>
            <div id="tray-grid-wrap" class="tray-grid-wrap">
              <div id="tray-grid" class="tray-grid"></div>
            </div>
          </aside>
        </main>
      </div>

      <!-- FIELD JOURNAL MODAL -->
      <div id="journal-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="journal-heading">
        <div class="modal-sheet">
          <div class="modal-head">
            <h2 id="journal-heading"><span>📖</span> Baja Field Journal</h2>
            <button id="btn-journal-close" class="btn" type="button">Done ✕</button>
          </div>
          <div class="modal-body">
            <div class="journal-stats">
              <div id="journal-rank" class="rank-badge">🧭 Tidepool Beginner</div>
              <div id="milestone-pills" class="milestone-pills"></div>
            </div>
            <div class="journal-controls">
              <div id="journal-cat-tabs" class="cat-tabs"></div>
              <div class="toggle-group">
                <button id="jfilter-found" class="toggle-pill active" type="button">Discovered</button>
                <button id="jfilter-all" class="toggle-pill" type="button">Show All (${TOTAL_COUNT})</button>
              </div>
            </div>
            <div id="journal-grid" class="journal-grid"></div>
          </div>
        </div>
      </div>

      <!-- SETTINGS MODAL -->
      <div id="settings-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
        <div class="modal-sheet narrow">
          <div class="modal-head">
            <h2 id="settings-heading"><span>⚙️</span> Explorer Settings</h2>
            <button id="btn-settings-close" class="btn" type="button">Done ✕</button>
          </div>
          <div class="modal-body">
            <div class="setting-row">
              <div>
                <div class="setting-label">Gentle Ocean Sounds</div>
                <div class="setting-sub">Local chimes and splashes (100% offline)</div>
              </div>
              <button id="btn-sound-toggle" class="toggle-pill active" type="button">Sound: ON</button>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">Sort Element Tray</div>
                <div class="setting-sub">Order your discoveries</div>
              </div>
              <div class="toggle-group">
                <button class="toggle-pill" data-sort="newest" type="button">Newest</button>
                <button class="toggle-pill" data-sort="az" type="button">A–Z</button>
                <button class="toggle-pill" data-sort="cat" type="button">Type</button>
              </div>
            </div>

            <div id="install-row" class="setting-row" style="display:none">
              <div>
                <div class="setting-label">Install Offline App</div>
                <div class="setting-sub">Add Sea of Cortez to your Home Screen</div>
              </div>
              <button id="btn-install-pwa" class="btn btn-mini btn-primary-soft" type="button">Install</button>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">Offline Save Storage</div>
                <div id="storage-status" class="setting-sub">Progress auto-saves on this device.</div>
              </div>
            </div>

            <div class="danger-zone">
              <button id="btn-reset-hold" class="reset-hold-btn" type="button">
                <div id="reset-hold-fill" class="reset-hold-fill"></div>
                <span id="reset-hold-label" class="reset-hold-label">Hold 3 Seconds to Reset Game</span>
              </button>
              <div id="reset-note" class="reset-note">Protected by long-press so progress is never lost by accident.</div>
            </div>
            <div id="settings-version" class="settings-version">Sea of Cortez · v${getBuildVersion()} · sw #${getBuildCacheHash()}</div>
          </div>
        </div>
      </div>

      <!-- MILESTONE CELEBRATION MODAL -->
      <div id="milestone-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="milestone-title">
        <div class="milestone-card">
          <div class="milestone-star" aria-hidden="true">🌟</div>
          <h2 id="milestone-title">25 Discoveries!</h2>
          <div id="milestone-rank-badge" class="milestone-rank">Tidepool Scout</div>
          <p id="milestone-message">Amazing work exploring the Sea of Cortez!</p>
          <button id="btn-milestone-ok" class="btn btn-primary-soft" type="button">Keep Exploring! 🌊</button>
        </div>
      </div>

      <canvas id="confetti-canvas"></canvas>
    `;
  }

  private cacheDom(): void {
    this.tidepoolEl = this.byId('tidepool');
    this.trayEl = this.byId('tray');
    this.trayGridEl = this.byId('tray-grid');
    this.trayCountEl = this.byId('tray-count');
    this.trayTipLabelEl = this.byId('tray-tip-label');
    this.catTabsEl = this.byId('cat-tabs');
    this.searchInputEl = this.byId<HTMLInputElement>('tray-search');
    this.searchClearEl = this.byId<HTMLButtonElement>('search-clear');
    this.emptyGuideEl = this.byId('empty-guide');
    this.returnZoneEl = this.byId('return-zone');
    this.progressLabelEl = this.byId('progress-label');
    this.progressFillEl = this.byId('progress-fill');
    this.milestoneNextEl = this.byId('milestone-next');
    this.btnHintEl = this.byId<HTMLButtonElement>('btn-hint');
    this.hintBtnLabelEl = this.byId('hint-btn-label');
    this.hintBannerEl = this.byId('hint-banner');
    this.hintTextEl = this.byId('hint-text');
    this.quietToastEl = this.byId('quiet-toast');
    this.discoveryCardEl = this.byId('discovery-card');
    this.discoveryArtEl = this.byId('discovery-art');
    this.discoveryKickerEl = this.byId('discovery-kicker');
    this.discoveryNameEl = this.byId('discovery-name');
    this.discoveryFactEl = this.byId('discovery-fact');
    this.journalUnreadEl = this.byId('journal-unread');
    this.journalModalEl = this.byId('journal-modal');
    this.journalGridEl = this.byId('journal-grid');
    this.journalCatTabsEl = this.byId('journal-cat-tabs');
    this.journalRankEl = this.byId('journal-rank');
    this.milestonePillsEl = this.byId('milestone-pills');
    this.settingsModalEl = this.byId('settings-modal');
    this.milestoneModalEl = this.byId('milestone-modal');
    this.installRowEl = this.byId('install-row');
    this.storageStatusEl = this.byId('storage-status');
    this.settingsVersionEl = this.byId('settings-version');
  }

  private isPortraitStacked(): boolean {
    return window.innerHeight > window.innerWidth && window.innerWidth <= 767;
  }

  private updateTrayTipCopy(): void {
    this.trayTipLabelEl.textContent = this.isPortraitStacked()
      ? 'Tap to add · hold to drag up'
      : 'Tap or drag left to Tidepool';
  }

  private handleResize(): void {
    this.updateTrayTipCopy();
    // Re-clamp existing board tiles safely inside resized portrait/landscape tidepool
    for (const tile of this.state.board) {
      const el = this.boardDom.get(tile.uid);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const clamped = this.clampToTidepool(tile.x, tile.y, r.width || 120, r.height || 52);
      tile.x = clamped.x;
      tile.y = clamped.y;
      el.style.transform = `translate3d(${tile.x}px, ${tile.y}px, 0)`;
    }
  }

  private saveState(): void {
    this.saveManager.save(this.state);
  }

  private isDiscovered(id: string): boolean {
    return this.state.discovered.includes(id);
  }

  private updateProgressUI(): void {
    const count = this.state.discovered.length;
    const pct = Math.max(2, Math.round((count / TOTAL_COUNT) * 100));
    this.progressLabelEl.textContent = `${count} / ${TOTAL_COUNT} discovered`;
    this.progressFillEl.style.width = `${pct}%`;

    const nextM = MILESTONES.find((m) => count < m.count);
    this.milestoneNextEl.textContent = nextM ? `★ Next: ${nextM.count}` : '🏆 Complete!';

    if (this.state.unreadJournal > 0) {
      this.journalUnreadEl.textContent =
        this.state.unreadJournal > 99 ? '99+' : String(this.state.unreadJournal);
      this.journalUnreadEl.style.display = 'grid';
    } else {
      this.journalUnreadEl.style.display = 'none';
    }
  }

  private renderCategoryTabs(
    container: HTMLElement,
    currentCat: FilterCategoryId,
    onSelect: (catId: FilterCategoryId) => void,
  ): void {
    container.innerHTML = '';
    for (const cat of CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-tab' + (cat.id === currentCat ? ' active' : '');
      btn.textContent = `${cat.icon} ${cat.label}`;
      btn.addEventListener('click', () => onSelect(cat.id));
      container.appendChild(btn);
    }
  }

  private getFilteredTrayItems(): ElementDef[] {
    let list = this.state.discovered
      .map((id) => ELEMENT_MAP.get(id))
      .filter((e): e is ElementDef => Boolean(e));

    if (this.activeCategory !== 'all') {
      list = list.filter((e) => e.cat === this.activeCategory);
    }
    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      list = list.filter((e) => e.name.toLowerCase().includes(q) || e.cat.includes(q));
    }

    if (this.state.traySort === 'newest') {
      list = [...list].reverse();
    } else if (this.state.traySort === 'az') {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    } else if (this.state.traySort === 'cat') {
      const order = Object.fromEntries(CATEGORIES.map((c, i) => [c.id, i]));
      list = [...list].sort(
        (a, b) => (order[a.cat] ?? 99) - (order[b.cat] ?? 99) || a.name.localeCompare(b.name),
      );
    }
    return list;
  }

  private renderTray(): void {
    this.renderCategoryTabs(this.catTabsEl, this.activeCategory, (catId) => {
      this.activeCategory = catId;
      this.renderTray();
    });

    const items = this.getFilteredTrayItems();
    this.trayCountEl.textContent = `${items.length} ${items.length === 1 ? 'item' : 'items'}`;
    this.trayGridEl.innerHTML = '';

    const hintIds = this.state.activeHint
      ? new Set([this.state.activeHint.a, this.state.activeHint.b])
      : null;

    for (const elem of items) {
      const card = document.createElement('div');
      card.className = 'tray-item' + (hintIds?.has(elem.id) ? ' hint-highlight' : '');
      card.dataset.id = elem.id;
      card.innerHTML = `
        <div class="tile-badge cat-bg-${elem.cat}">${renderIconHTML(elem)}</div>
        <div class="tile-name">${elem.name}</div>
      `;
      this.attachTrayPointerHandlers(card, elem.id);
      this.trayGridEl.appendChild(card);
    }
  }

  // ==================== TIDEPOOL BOARD ====================
  private updateEmptyGuide(): void {
    this.emptyGuideEl.classList.toggle('hidden', this.state.board.length > 0);
  }

  private clampToTidepool(x: number, y: number, w = 132, h = 54): { x: number; y: number } {
    const rect = this.tidepoolEl.getBoundingClientRect();
    const pad = 10;
    const maxX = Math.max(pad, rect.width - w - pad);
    const maxY = Math.max(pad, rect.height - h - pad);
    return {
      x: Math.max(pad, Math.min(maxX, x)),
      y: Math.max(pad + 4, Math.min(maxY, y)),
    };
  }

  private findOpenSpot(): { x: number; y: number } {
    const rect = this.tidepoolEl.getBoundingClientRect();
    const cx = rect.width * 0.48;
    const cy = rect.height * 0.48;
    for (let attempt = 0; attempt < 28; attempt++) {
      const angle = attempt * 1.15;
      const radius = 26 + attempt * 15;
      const rawX = cx + Math.cos(angle) * Math.min(radius, rect.width * 0.36) - 62;
      const rawY = cy + Math.sin(angle) * Math.min(radius, rect.height * 0.34) - 27;
      const pos = this.clampToTidepool(rawX, rawY);
      const overlaps = this.state.board.some((t) => Math.hypot(t.x - pos.x, t.y - pos.y) < 82);
      if (!overlaps) return pos;
    }
    return this.clampToTidepool(
      cx - 62 + (Math.random() - 0.5) * 100,
      cy - 27 + (Math.random() - 0.5) * 80,
    );
  }

  private spawnBoardTile(
    elemId: string,
    x: number | null,
    y: number | null,
    opts: { pop?: boolean; isNew?: boolean } = {},
  ): BoardTile | null {
    if (!ELEMENT_MAP.has(elemId)) return null;
    const pos =
      typeof x === 'number' && typeof y === 'number'
        ? this.clampToTidepool(x, y)
        : this.findOpenSpot();
    const tile: BoardTile = { uid: ++this.nextUid, id: elemId, x: pos.x, y: pos.y };
    this.state.board.push(tile);
    this.createBoardTileEl(tile, opts);
    this.updateEmptyGuide();
    this.saveState();
    return tile;
  }

  private createBoardTileEl(
    tile: BoardTile,
    opts: { pop?: boolean; isNew?: boolean } = {},
  ): HTMLElement {
    const elem = ELEMENT_MAP.get(tile.id)!;
    const el = document.createElement('div');
    el.className =
      'board-tile' + (opts.pop ? ' pop-in' : '') + (opts.isNew ? ' new-sparkle' : '');
    el.dataset.uid = String(tile.uid);
    el.style.transform = `translate3d(${tile.x}px, ${tile.y}px, 0)`;
    el.innerHTML = `
      <div class="tile-badge cat-bg-${elem.cat}">${renderIconHTML(elem)}</div>
      <div class="tile-name">${elem.name}</div>
    `;
    if (opts.isNew) {
      window.setTimeout(() => el.classList.remove('new-sparkle'), 2200);
    }
    this.attachBoardTileHandlers(el, tile);
    this.tidepoolEl.appendChild(el);
    this.boardDom.set(tile.uid, el);
    return el;
  }

  private removeBoardTile(uid: number): void {
    this.state.board = this.state.board.filter((t) => t.uid !== uid);
    const el = this.boardDom.get(uid);
    if (el) {
      el.remove();
      this.boardDom.delete(uid);
    }
    this.updateEmptyGuide();
    this.saveState();
  }

  private renderInitialBoard(): void {
    this.boardDom.forEach((el) => el.remove());
    this.boardDom.clear();
    if (this.isFreshLaunch && this.state.board.length === 0) {
      this.dropStarters(false);
      return;
    }
    for (const tile of this.state.board) {
      this.createBoardTileEl(tile, { pop: false });
    }
    this.updateEmptyGuide();
  }

  private dropStarters(playSound = true): void {
    const rect = this.tidepoolEl.getBoundingClientRect();
    const w = rect.width || 360;
    const h = rect.height || 300;
    const cx = w * 0.5;
    const cy = h * 0.48;
    const tileW = 124;
    const tileH = 54;
    const colGap = Math.min(28, Math.max(14, w * 0.05));
    const rowGap = Math.min(24, Math.max(14, h * 0.06));
    const leftX = cx - tileW - colGap / 2;
    const rightX = cx + colGap / 2;
    const topY = cy - tileH - rowGap / 2;
    const bottomY = cy + rowGap / 2;
    const positions: Array<[number, number]> = [
      [leftX, topY],
      [rightX, topY],
      [leftX, bottomY],
      [rightX, bottomY],
    ];
    BASE_ELEMENT_IDS.forEach((id, i) => {
      this.spawnBoardTile(id, positions[i][0], positions[i][1], { pop: true });
    });
    if (playSound) this.audio.play('plop');
  }

  private spawnRipple(x: number, y: number, isGold = false): void {
    const ring = document.createElement('div');
    ring.className = 'ripple-ring' + (isGold ? ' gold' : '');
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    this.tidepoolEl.appendChild(ring);
    window.setTimeout(() => ring.remove(), 700);
  }

  // ==================== COMBINE & FEEDBACK ====================
  private findMergeTarget(
    centerX: number,
    centerY: number,
    excludeUid: number | null = null,
  ): { tile: BoardTile; el: HTMLElement; cx: number; cy: number } | null {
    const poolRect = this.tidepoolEl.getBoundingClientRect();
    let best: { tile: BoardTile; el: HTMLElement; cx: number; cy: number } | null = null;
    let bestDist = Infinity;

    for (const tile of this.state.board) {
      if (tile.uid === excludeUid) continue;
      const el = this.boardDom.get(tile.uid);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const tx = r.left - poolRect.left + r.width / 2;
      const ty = r.top - poolRect.top + r.height / 2;
      const dist = Math.hypot(centerX - tx, centerY - ty);
      if (dist < 82 && dist < bestDist) {
        bestDist = dist;
        best = { tile, el, cx: tx, cy: ty };
      }
    }
    return best;
  }

  private setMergeHighlight(el: HTMLElement | null): void {
    if (this.highlightedTargetEl && this.highlightedTargetEl !== el) {
      this.highlightedTargetEl.classList.remove('merge-target');
    }
    this.highlightedTargetEl = el;
    if (el) el.classList.add('merge-target');
  }

  private showQuietToast(text: string): void {
    this.quietToastEl.textContent = text;
    this.quietToastEl.classList.add('show');
    if (this.quietToastTimer !== null) clearTimeout(this.quietToastTimer);
    this.quietToastTimer = window.setTimeout(() => {
      this.quietToastEl.classList.remove('show');
    }, 2100);
  }

  private showDiscoveryCard(elem: ElementDef, ingA: string, ingB: string): void {
    this.discoveryArtEl.className = `discovery-art cat-bg-${elem.cat}`;
    this.discoveryArtEl.innerHTML = renderIconHTML(elem);
    const aName = ELEMENT_MAP.get(ingA)?.name ?? ingA;
    const bName = ELEMENT_MAP.get(ingB)?.name ?? ingB;
    this.discoveryKickerEl.textContent = `✨ New Discovery! (${aName} + ${bName})`;
    this.discoveryNameEl.textContent = elem.name;
    this.discoveryFactEl.textContent = elem.fact;
    this.discoveryCardEl.classList.add('show');
    if (this.discoveryCardTimer !== null) clearTimeout(this.discoveryCardTimer);
    this.discoveryCardTimer = window.setTimeout(() => {
      this.discoveryCardEl.classList.remove('show');
    }, 9500);
  }

  private attemptMerge(
    sourceId: string,
    sourceUid: number | null,
    target: { tile: BoardTile; el: HTMLElement; cx: number; cy: number },
  ): boolean {
    const outcome = combineElements(sourceId, target.tile.id, this.state.discovered);
    if (outcome.status === 'no_recipe') {
      this.audio.play('nudge');
      target.el.classList.remove('shake-no');
      void target.el.offsetWidth;
      target.el.classList.add('shake-no');
      if (sourceUid !== null) {
        const srcEl = this.boardDom.get(sourceUid);
        if (srcEl) {
          srcEl.classList.remove('shake-no');
          void srcEl.offsetWidth;
          srcEl.classList.add('shake-no');
        }
      }
      return false;
    }

    const isNew = outcome.status === 'discovered_new';
    const mergeX = target.tile.x;
    const mergeY = target.tile.y;

    if (sourceUid !== null) this.removeBoardTile(sourceUid);
    this.removeBoardTile(target.tile.uid);

    this.spawnBoardTile(outcome.resultId, mergeX, mergeY, { pop: true, isNew });
    this.spawnRipple(target.cx, target.cy, isNew);

    if (isNew) {
      this.state.discovered.push(outcome.resultId);
      this.state.foundRecipes[outcome.resultId] = [sourceId, target.tile.id];
      this.state.unreadJournal += 1;

      if (this.state.activeHint?.result === outcome.resultId) {
        this.state.activeHint = null;
        this.hintBannerEl.classList.remove('show');
      }

      this.saveState();
      this.audio.play('discover');
      this.updateProgressUI();
      this.renderTray();
      this.showDiscoveryCard(outcome.element, sourceId, target.tile.id);
      this.checkMilestones();
    } else {
      if (!this.state.foundRecipes[outcome.resultId]) {
        this.state.foundRecipes[outcome.resultId] = [sourceId, target.tile.id];
        this.saveState();
      }
      this.audio.play('known');
      this.showQuietToast(`✨ ${outcome.element.name} (already in Journal)`);
    }
    return true;
  }

  // ==================== TOUCH-FIRST DRAG & DROP ====================
  private isOverReturnOrTray(clientX: number, clientY: number): boolean {
    const rz = this.returnZoneEl.getBoundingClientRect();
    const tr = this.trayEl.getBoundingClientRect();
    const inReturn =
      clientX >= rz.left - 12 &&
      clientX <= rz.right + 12 &&
      clientY >= rz.top - 12 &&
      clientY <= rz.bottom + 12;
    const inTray =
      clientX >= tr.left && clientX <= tr.right && clientY >= tr.top && clientY <= tr.bottom;
    return inReturn || inTray;
  }

  private attachBoardTileHandlers(el: HTMLElement, tile: BoardTile): void {
    let lastTapTime = 0;

    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);

      const poolRect = this.tidepoolEl.getBoundingClientRect();
      const tileRect = el.getBoundingClientRect();
      const offsetX = e.clientX - tileRect.left;
      const offsetY = e.clientY - tileRect.top;
      const startX = e.clientX;
      const startY = e.clientY;
      let moved = false;

      this.tidepoolEl.appendChild(el);
      el.classList.add('dragging');

      const onMove = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 6) {
          moved = true;
          this.returnZoneEl.classList.add('visible');
        }
        if (!moved) return;

        const newX = ev.clientX - poolRect.left - offsetX;
        const newY = ev.clientY - poolRect.top - offsetY;
        tile.x = newX;
        tile.y = newY;
        el.style.transform = `translate3d(${newX}px, ${newY}px, 0)`;

        const inReturn = this.isOverReturnOrTray(ev.clientX, ev.clientY);
        this.returnZoneEl.classList.toggle('active', inReturn);

        if (inReturn) {
          this.setMergeHighlight(null);
        } else {
          const target = this.findMergeTarget(
            newX + tileRect.width / 2,
            newY + tileRect.height / 2,
            tile.uid,
          );
          this.setMergeHighlight(target ? target.el : null);
        }
      };

      const onUp = (ev: PointerEvent) => {
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        el.classList.remove('dragging');
        this.returnZoneEl.classList.remove('visible', 'active');
        this.setMergeHighlight(null);

        if (!moved) {
          const now = Date.now();
          if (now - lastTapTime < 340) {
            lastTapTime = 0;
            const dup = this.spawnBoardTile(tile.id, tile.x + 26, tile.y + 22, { pop: true });
            if (dup) this.audio.play('plop');
          } else {
            lastTapTime = now;
          }
          return;
        }

        if (this.isOverReturnOrTray(ev.clientX, ev.clientY)) {
          this.removeBoardTile(tile.uid);
          this.audio.play('plop');
          return;
        }

        const target = this.findMergeTarget(
          tile.x + tileRect.width / 2,
          tile.y + tileRect.height / 2,
          tile.uid,
        );
        if (target && this.attemptMerge(tile.id, tile.uid, target)) {
          return;
        }

        const clamped = this.clampToTidepool(tile.x, tile.y, tileRect.width, tileRect.height);
        tile.x = clamped.x;
        tile.y = clamped.y;
        el.style.transform = `translate3d(${tile.x}px, ${tile.y}px, 0)`;
        this.saveState();
      };

      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    });
  }

  private attachTrayPointerHandlers(card: HTMLElement, elemId: string): void {
    card.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      let mode: 'pending' | 'drag' | 'scroll' = 'pending';
      let ghost: HTMLElement | null = null;
      let holdTimer: number | null = null;

      const startDrag = (clientX: number, clientY: number) => {
        if (mode === 'drag') return;
        mode = 'drag';
        if (holdTimer !== null) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
        try {
          card.setPointerCapture(pointerId);
        } catch {
          // Ignore if capture unsupported
        }
        const elem = ELEMENT_MAP.get(elemId)!;
        ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.innerHTML = `
          <div class="tile-badge cat-bg-${elem.cat}">${renderIconHTML(elem)}</div>
          <div class="tile-name">${elem.name}</div>
        `;
        document.body.appendChild(ghost);
        positionGhost(clientX, clientY);
      };

      const positionGhost = (clientX: number, clientY: number) => {
        if (!ghost) return;
        ghost.style.transform = `translate3d(${clientX - 58}px, ${clientY - 28}px, 0)`;
        const poolRect = this.tidepoolEl.getBoundingClientRect();
        if (
          clientX >= poolRect.left &&
          clientX <= poolRect.right &&
          clientY >= poolRect.top &&
          clientY <= poolRect.bottom
        ) {
          const target = this.findMergeTarget(clientX - poolRect.left, clientY - poolRect.top, null);
          this.setMergeHighlight(target ? target.el : null);
        } else {
          this.setMergeHighlight(null);
        }
      };

      // In Android portrait (bottom tray), a brief 170ms press lifts a tile to drag upward!
      if (e.pointerType === 'touch' && this.isPortraitStacked()) {
        holdTimer = window.setTimeout(() => {
          if (mode === 'pending') {
            startDrag(startX, startY);
          }
        }, 170);
      }

      const cleanup = () => {
        if (holdTimer !== null) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;

        if (mode === 'pending') {
          if (Math.hypot(dx, dy) < 9) return;
          if (ev.pointerType === 'touch') {
            if (this.isPortraitStacked() || Math.abs(dy) > Math.abs(dx) * 1.15) {
              mode = 'scroll';
              cleanup();
              return;
            }
          }
          startDrag(ev.clientX, ev.clientY);
        }

        if (mode === 'drag') {
          ev.preventDefault();
          positionGhost(ev.clientX, ev.clientY);
        }
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        this.setMergeHighlight(null);

        if (mode === 'pending') {
          this.spawnBoardTile(elemId, null, null, { pop: true });
          this.audio.play('plop');
          return;
        }

        if (mode === 'drag') {
          if (ghost) {
            ghost.remove();
            ghost = null;
          }
          const poolRect = this.tidepoolEl.getBoundingClientRect();
          const inPool =
            ev.clientX >= poolRect.left &&
            ev.clientX <= poolRect.right &&
            ev.clientY >= poolRect.top &&
            ev.clientY <= poolRect.bottom;
          if (!inPool) return;
          const dropX = ev.clientX - poolRect.left;
          const dropY = ev.clientY - poolRect.top;
          const target = this.findMergeTarget(dropX, dropY, null);
          if (target && this.attemptMerge(elemId, null, target)) {
            return;
          }
          this.spawnBoardTile(elemId, dropX - 58, dropY - 27, { pop: true });
          this.audio.play('plop');
        }
      };

      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  // ==================== HINTS ====================
  private showHintBanner(hint: ActiveHint): void {
    const eA = ELEMENT_MAP.get(hint.a);
    const eB = ELEMENT_MAP.get(hint.b);
    if (!eA || !eB) return;
    this.hintTextEl.innerHTML = `
      <span>💡 Try:</span>
      <span class="hint-chip">${renderIconHTML(eA)} ${eA.name}</span>
      <span>+</span>
      <span class="hint-chip">${renderIconHTML(eB)} ${eB.name}</span>
    `;
    this.hintBannerEl.classList.add('show');
    this.renderTray();
  }

  private updateHintButton(): void {
    if (this.state.discovered.length >= TOTAL_COUNT) {
      this.btnHintEl.classList.remove('ready-glow', 'recharging');
      this.hintBtnLabelEl.textContent = 'All Found!';
      return;
    }
    const remaining = this.state.hintReadyAt - Date.now();
    if (remaining > 0) {
      const secs = Math.ceil(remaining / 1000);
      const m = Math.floor(secs / 60);
      const s = String(secs % 60).padStart(2, '0');
      this.btnHintEl.classList.add('recharging');
      this.btnHintEl.classList.remove('ready-glow');
      this.hintBtnLabelEl.textContent = `${m}:${s}`;
    } else {
      this.btnHintEl.classList.remove('recharging');
      this.btnHintEl.classList.add('ready-glow');
      this.hintBtnLabelEl.textContent = 'Hint';
    }
  }

  // ==================== FIELD JOURNAL & MILESTONES ====================
  private renderJournal(): void {
    const count = this.state.discovered.length;
    this.journalRankEl.textContent = `🧭 ${getExplorerRank(count)} · ${count} / ${TOTAL_COUNT}`;

    this.milestonePillsEl.innerHTML = MILESTONES.map(
      (m) =>
        `<span class="m-pill ${count >= m.count ? 'reached' : ''}">${count >= m.count ? '★ ' : ''}${m.count}</span>`,
    ).join('');

    this.renderCategoryTabs(this.journalCatTabsEl, this.journalCategory, (catId) => {
      this.journalCategory = catId;
      this.renderJournal();
    });

    this.byId('jfilter-found').classList.toggle('active', !this.journalShowAll);
    this.byId('jfilter-all').classList.toggle('active', this.journalShowAll);

    const discSet = new Set(this.state.discovered);
    let list: ElementDef[] = this.journalShowAll
      ? [...ELEMENTS]
      : this.state.discovered
          .map((id) => ELEMENT_MAP.get(id))
          .filter((e): e is ElementDef => Boolean(e))
          .reverse();

    if (this.journalCategory !== 'all') {
      list = list.filter((e) => e.cat === this.journalCategory);
    }

    this.journalGridEl.innerHTML = '';
    for (const elem of list) {
      const found = discSet.has(elem.id);
      const card = document.createElement('article');
      card.className = 'journal-card' + (found ? '' : ' locked');

      if (found) {
        const pair = this.state.foundRecipes[elem.id];
        const recipeText = BASE_ELEMENT_IDS.includes(elem.id)
          ? 'Starter Element'
          : pair
            ? `${ELEMENT_MAP.get(pair[0])?.name ?? pair[0]} + ${ELEMENT_MAP.get(pair[1])?.name ?? pair[1]}`
            : 'Discovered';
        card.innerHTML = `
          <div class="journal-card-top">
            <div class="journal-art cat-bg-${elem.cat}">${renderIconHTML(elem)}</div>
            <div>
              <h3 class="journal-title">${elem.name}</h3>
              <span class="journal-cat">${CAT_LABELS[elem.cat] ?? elem.cat}</span>
            </div>
          </div>
          <p class="journal-fact">${elem.fact}</p>
          <div class="journal-foot">
            <span>${recipeText}</span>
            <button class="btn btn-mini" type="button" data-spawn="${elem.id}">+ Tidepool</button>
          </div>
        `;
      } else {
        card.innerHTML = `
          <div class="journal-card-top">
            <div class="journal-art cat-bg-${elem.cat}"><span class="elem-icon">❔</span></div>
            <div>
              <h3 class="journal-title">Undiscovered Wonder</h3>
              <span class="journal-cat">${CAT_LABELS[elem.cat] ?? elem.cat}</span>
            </div>
          </div>
          <p class="journal-fact">Keep combining Baja elements in the Tidepool to unlock this Field Journal entry!</p>
        `;
      }
      this.journalGridEl.appendChild(card);
    }

    this.journalGridEl.querySelectorAll<HTMLButtonElement>('[data-spawn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-spawn');
        if (!id) return;
        this.journalModalEl.classList.remove('open');
        this.spawnBoardTile(id, null, null, { pop: true });
        this.audio.play('plop');
      });
    });
  }

  private openJournal(): void {
    this.state.unreadJournal = 0;
    this.saveState();
    this.updateProgressUI();
    this.renderJournal();
    this.journalModalEl.classList.add('open');
  }

  private checkMilestones(): void {
    const hit = findNewlyReachedMilestone(
      this.state.discovered.length,
      this.state.milestonesCelebrated,
    );
    if (!hit) return;
    this.state.milestonesCelebrated.push(hit.count);
    this.saveState();

    this.byId('milestone-title').textContent = `${hit.count} Discoveries!`;
    this.byId('milestone-rank-badge').textContent = `🧭 ${hit.rank}`;
    this.byId('milestone-message').textContent = hit.msg;
    this.milestoneModalEl.classList.add('open');
    this.audio.play('milestone');
    this.confetti.launch();
  }

  private async refreshSwCacheInfo(): Promise<void> {
    this.swCacheInfo = await this.pwaManager.getSwCacheInfo();
    this.syncSettingsUI();
  }

  // ==================== SETTINGS & LONG-PRESS RESET ====================
  private syncSettingsUI(): void {
    const soundBtn = this.byId('btn-sound-toggle');
    soundBtn.textContent = this.state.soundOn ? 'Sound: ON' : 'Sound: OFF';
    soundBtn.classList.toggle('active', this.state.soundOn);

    this.root.querySelectorAll<HTMLButtonElement>('[data-sort]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-sort') === this.state.traySort);
    });

    this.installRowEl.style.display = this.pwaManager.canInstall() ? 'flex' : 'none';

    if (this.storagePersisted === true) {
      this.storageStatusEl.textContent =
        'Persistent offline storage is active — your Field Journal stays protected offline.';
    } else if (this.pwaManager.isStandalone()) {
      this.storageStatusEl.textContent =
        'Running as an installed Home Screen app with offline caching enabled.';
    } else {
      this.storageStatusEl.textContent =
        'Progress auto-saves locally. Add to Home Screen in Chrome for full offline play!';
    }

    const { buildVersion, buildCacheHash, activeSwHash, cacheVerified } = this.swCacheInfo;
    if (cacheVerified) {
      this.settingsVersionEl.textContent = `v${buildVersion} · sw #${buildCacheHash} · cached ✓`;
    } else if (activeSwHash && activeSwHash !== buildCacheHash) {
      this.settingsVersionEl.textContent = `v${buildVersion} · build #${buildCacheHash} · active sw #${activeSwHash}`;
    } else {
      this.settingsVersionEl.textContent = `v${buildVersion} · sw #${buildCacheHash}`;
    }
  }

  private bindStaticEvents(): void {
    this.btnHintEl.addEventListener('click', () => {
      if (this.state.discovered.length >= TOTAL_COUNT) {
        this.showQuietToast('🏆 You found all 180 Sea of Cortez wonders!');
        return;
      }
      if (this.state.activeHint && !this.isDiscovered(this.state.activeHint.result)) {
        this.showHintBanner(this.state.activeHint);
        this.audio.play('plop');
        return;
      }
      const remaining = this.state.hintReadyAt - Date.now();
      if (remaining > 0) {
        const secs = Math.ceil(remaining / 1000);
        const m = Math.floor(secs / 60);
        const s = String(secs % 60).padStart(2, '0');
        this.showQuietToast(`💡 Next hint ready in ${m}:${s}`);
        return;
      }
      const hint = findAvailableHint(this.state.discovered);
      if (!hint) {
        this.showQuietToast('🏆 No more hidden combos left!');
        return;
      }
      this.state.activeHint = hint;
      this.state.hintReadyAt = Date.now() + HINT_COOLDOWN_MS;
      this.saveState();
      this.showHintBanner(hint);
      this.updateHintButton();
      this.audio.play('plop');
    });

    this.byId('btn-hint-place').addEventListener('click', () => {
      if (!this.state.activeHint) return;
      const posA = this.findOpenSpot();
      this.spawnBoardTile(this.state.activeHint.a, posA.x, posA.y, { pop: true });
      const beside = this.clampToTidepool(posA.x + 148, posA.y);
      const besideBlocked = this.state.board.some(
        (t) => Math.hypot(t.x - beside.x, t.y - beside.y) < 88,
      );
      const posB = besideBlocked ? this.findOpenSpot() : beside;
      this.spawnBoardTile(this.state.activeHint.b, posB.x, posB.y, { pop: true });
      this.audio.play('plop');
    });

    this.byId('btn-hint-close').addEventListener('click', () => {
      this.hintBannerEl.classList.remove('show');
    });

    this.byId('btn-journal').addEventListener('click', () => this.openJournal());
    this.byId('progress-pill').addEventListener('click', () => this.openJournal());
    this.byId('btn-journal-close').addEventListener('click', () =>
      this.journalModalEl.classList.remove('open'),
    );
    this.journalModalEl.addEventListener('click', (e) => {
      if (e.target === this.journalModalEl) this.journalModalEl.classList.remove('open');
    });
    this.byId('jfilter-found').addEventListener('click', () => {
      this.journalShowAll = false;
      this.renderJournal();
    });
    this.byId('jfilter-all').addEventListener('click', () => {
      this.journalShowAll = true;
      this.renderJournal();
    });

    this.byId('btn-settings').addEventListener('click', () => {
      this.syncSettingsUI();
      void this.refreshSwCacheInfo();
      this.settingsModalEl.classList.add('open');
    });
    this.byId('btn-settings-close').addEventListener('click', () =>
      this.settingsModalEl.classList.remove('open'),
    );
    this.settingsModalEl.addEventListener('click', (e) => {
      if (e.target === this.settingsModalEl) this.settingsModalEl.classList.remove('open');
    });

    this.byId('btn-sound-toggle').addEventListener('click', () => {
      this.state.soundOn = !this.state.soundOn;
      this.audio.enabled = this.state.soundOn;
      this.saveState();
      this.syncSettingsUI();
      if (this.state.soundOn) this.audio.play('plop');
    });

    this.byId('btn-install-pwa').addEventListener('click', () => {
      void this.pwaManager.promptInstall();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sort = btn.getAttribute('data-sort') as TraySort | null;
        if (!sort) return;
        this.state.traySort = sort;
        this.saveState();
        this.syncSettingsUI();
        this.renderTray();
      });
    });

    this.byId('btn-milestone-ok').addEventListener('click', () =>
      this.milestoneModalEl.classList.remove('open'),
    );
    this.milestoneModalEl.addEventListener('click', (e) => {
      if (e.target === this.milestoneModalEl) this.milestoneModalEl.classList.remove('open');
    });

    this.byId('btn-clear').addEventListener('click', () => {
      if (this.state.board.length === 0) {
        this.dropStarters(true);
        return;
      }
      this.state.board = [];
      this.boardDom.forEach((el) => el.remove());
      this.boardDom.clear();
      this.updateEmptyGuide();
      this.saveState();
      this.audio.play('plop');
    });

    this.byId('btn-drop-starters').addEventListener('click', () => this.dropStarters(true));
    this.byId('btn-discovery-close').addEventListener('click', () =>
      this.discoveryCardEl.classList.remove('show'),
    );

    this.searchInputEl.addEventListener('input', () => {
      this.searchQuery = this.searchInputEl.value.trim();
      this.searchClearEl.classList.toggle('show', this.searchQuery.length > 0);
      this.renderTray();
    });

    this.searchClearEl.addEventListener('click', () => {
      this.searchInputEl.value = '';
      this.searchQuery = '';
      this.searchClearEl.classList.remove('show');
      this.renderTray();
    });

    // Accident-proof 3-second continuous long-press reset
    const resetBtn = this.byId<HTMLButtonElement>('btn-reset-hold');
    const resetFill = this.byId('reset-hold-fill');
    const resetLabel = this.byId('reset-hold-label');
    const resetNote = this.byId('reset-note');
    let holdStart = 0;
    let holdRaf = 0;

    const cancelHold = (showTip = false) => {
      if (holdRaf) cancelAnimationFrame(holdRaf);
      holdRaf = 0;
      holdStart = 0;
      resetFill.style.width = '0%';
      resetLabel.textContent = 'Hold 3 Seconds to Reset Game';
      resetLabel.style.color = '';
      if (showTip) {
        resetNote.textContent = 'Keep holding for 3 full seconds to reset.';
      }
    };

    const performReset = () => {
      cancelHold(false);
      this.saveManager.clear();
      this.state = createFreshSave();
      this.state.storagePersistRequested = true;
      this.audio.enabled = this.state.soundOn;
      this.activeCategory = 'all';
      this.searchQuery = '';
      this.searchInputEl.value = '';
      this.searchClearEl.classList.remove('show');
      this.hintBannerEl.classList.remove('show');
      this.discoveryCardEl.classList.remove('show');
      this.settingsModalEl.classList.remove('open');

      this.boardDom.forEach((el) => el.remove());
      this.boardDom.clear();
      this.dropStarters(true);
      this.updateProgressUI();
      this.updateHintButton();
      this.renderTray();
      this.saveState();
      this.showQuietToast('🌊 Fresh Tidepool! Ready to explore again.');
    };

    resetBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        resetBtn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      holdStart = performance.now();
      resetNote.textContent = 'Holding... release anytime to cancel.';

      const tick = (now: number) => {
        if (!holdStart) return;
        const elapsed = now - holdStart;
        const pct = Math.min(100, (elapsed / HOLD_RESET_MS) * 100);
        resetFill.style.width = `${pct}%`;
        const secsLeft = Math.ceil((HOLD_RESET_MS - elapsed) / 1000);
        resetLabel.textContent = `Hold to reset... ${Math.max(1, secsLeft)}`;
        if (pct > 45) resetLabel.style.color = '#ffffff';
        if (elapsed >= HOLD_RESET_MS) {
          performReset();
          return;
        }
        holdRaf = requestAnimationFrame(tick);
      };
      holdRaf = requestAnimationFrame(tick);
    });

    resetBtn.addEventListener('pointerup', () => {
      if (holdStart) cancelHold(true);
    });
    resetBtn.addEventListener('pointercancel', () => {
      if (holdStart) cancelHold(false);
    });
    resetBtn.addEventListener('pointerleave', () => {
      if (holdStart) cancelHold(true);
    });
  }
}
