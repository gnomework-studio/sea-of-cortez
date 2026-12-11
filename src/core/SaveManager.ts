import { ELEMENT_MAP } from '../data/elements';
import { BASE_ELEMENT_IDS } from '../data/recipes';
import type { ActiveHint, BoardTile, SaveData, TraySort } from '../types';

export const SAVE_STORAGE_KEY = 'sea_of_cortez_save_v1';

const VALID_SORTS: readonly TraySort[] = ['newest', 'az', 'cat'];

export function createFreshSave(): SaveData {
  return {
    version: 2,
    discovered: [...BASE_ELEMENT_IDS],
    foundRecipes: {},
    board: [],
    milestonesCelebrated: [],
    unreadJournal: 0,
    hintReadyAt: 0,
    activeHint: null,
    soundOn: true,
    traySort: 'newest',
    storagePersistRequested: false,
    updatedAt: Date.now(),
  };
}

/**
 * Gracefully migrates any v1 (single-file) or partial/corrupt save snapshot into
 * the v2 schema without losing valid discoveries, recipes, board tiles, or cooldowns.
 */
export function migrateSave(raw: unknown): SaveData {
  const base = createFreshSave();
  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const obj = raw as Record<string, unknown>;

  // Discovered IDs: always include the 4 base starters, preserve valid user order, deduplicate
  const discoveredSet = new Set<string>(BASE_ELEMENT_IDS);
  if (Array.isArray(obj.discovered)) {
    for (const item of obj.discovered) {
      if (typeof item === 'string' && ELEMENT_MAP.has(item)) {
        discoveredSet.add(item);
      }
    }
  }

  // Found recipes: keep only valid [a, b] string tuples for known elements
  const foundRecipes: Record<string, [string, string]> = {};
  if (obj.foundRecipes && typeof obj.foundRecipes === 'object' && !Array.isArray(obj.foundRecipes)) {
    for (const [resultId, pair] of Object.entries(obj.foundRecipes as Record<string, unknown>)) {
      if (
        ELEMENT_MAP.has(resultId) &&
        Array.isArray(pair) &&
        pair.length === 2 &&
        typeof pair[0] === 'string' &&
        typeof pair[1] === 'string' &&
        ELEMENT_MAP.has(pair[0]) &&
        ELEMENT_MAP.has(pair[1])
      ) {
        foundRecipes[resultId] = [pair[0], pair[1]];
      }
    }
  }

  // Board tiles: sanitize coordinates and element IDs
  const board: BoardTile[] = [];
  if (Array.isArray(obj.board)) {
    let fallbackUid = 1;
    for (const entry of obj.board) {
      if (!entry || typeof entry !== 'object') continue;
      const t = entry as Record<string, unknown>;
      if (typeof t.id !== 'string' || !ELEMENT_MAP.has(t.id)) continue;
      const x = typeof t.x === 'number' && Number.isFinite(t.x) ? t.x : 24;
      const y = typeof t.y === 'number' && Number.isFinite(t.y) ? t.y : 24;
      const uid = typeof t.uid === 'number' && Number.isFinite(t.uid) ? t.uid : fallbackUid++;
      board.push({ uid, id: t.id, x, y });
    }
  }

  // Milestones celebrated
  const milestonesCelebrated = Array.isArray(obj.milestonesCelebrated)
    ? Array.from(
        new Set(
          obj.milestonesCelebrated.filter(
            (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0,
          ),
        ),
      ).sort((a, b) => a - b)
    : [];

  // Active hint: keep only if valid and still undiscovered
  let activeHint: ActiveHint | null = null;
  if (obj.activeHint && typeof obj.activeHint === 'object') {
    const h = obj.activeHint as Record<string, unknown>;
    if (
      typeof h.a === 'string' &&
      typeof h.b === 'string' &&
      typeof h.result === 'string' &&
      ELEMENT_MAP.has(h.a) &&
      ELEMENT_MAP.has(h.b) &&
      ELEMENT_MAP.has(h.result) &&
      !discoveredSet.has(h.result)
    ) {
      activeHint = { a: h.a, b: h.b, result: h.result };
    }
  }

  const traySort: TraySort =
    typeof obj.traySort === 'string' && VALID_SORTS.includes(obj.traySort as TraySort)
      ? (obj.traySort as TraySort)
      : 'newest';

  return {
    version: 2,
    discovered: Array.from(discoveredSet),
    foundRecipes,
    board,
    milestonesCelebrated,
    unreadJournal:
      typeof obj.unreadJournal === 'number' && Number.isFinite(obj.unreadJournal)
        ? Math.max(0, Math.floor(obj.unreadJournal))
        : 0,
    hintReadyAt:
      typeof obj.hintReadyAt === 'number' && Number.isFinite(obj.hintReadyAt)
        ? Math.max(0, obj.hintReadyAt)
        : 0,
    activeHint,
    soundOn: typeof obj.soundOn === 'boolean' ? obj.soundOn : true,
    traySort,
    storagePersistRequested: Boolean(obj.storagePersistRequested),
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
  };
}

export class SaveManager {
  private storage: Storage | undefined;

  constructor(storage?: Storage) {
    this.storage = storage ?? globalThis.localStorage;
  }

  hasSave(): boolean {
    try {
      return Boolean(this.storage?.getItem(SAVE_STORAGE_KEY));
    } catch {
      return false;
    }
  }

  load(): SaveData {
    try {
      const raw = this.storage?.getItem(SAVE_STORAGE_KEY);
      if (!raw) return createFreshSave();
      return migrateSave(JSON.parse(raw));
    } catch {
      return createFreshSave();
    }
  }

  save(data: SaveData): void {
    try {
      const payload: SaveData = { ...data, version: 2, updatedAt: Date.now() };
      this.storage?.setItem(SAVE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Gracefully ignore storage quota / private mode restrictions
    }
  }

  clear(): void {
    try {
      this.storage?.removeItem(SAVE_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}
