import { describe, expect, it, vi } from 'vitest';
import {
  combineElements,
  findAvailableHint,
  findNewlyReachedMilestone,
  getExplorerRank,
  recipeKey,
  validateRecipeGraph,
} from '../src/core/CombineEngine';
import {
  APP_ID_MARKER,
  isValidNavigationResponse,
  PwaManager,
} from '../src/core/PwaManager';
import { createFreshSave, migrateSave, SAVE_STORAGE_KEY, SaveManager } from '../src/core/SaveManager';
import { ELEMENT_MAP, ELEMENTS } from '../src/data/elements';
import { BASE_ELEMENT_IDS, RECIPES } from '../src/data/recipes';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('CombineEngine & RECIPES data integrity', () => {
  it('validates that all 180 Sea of Cortez elements are reachable from the 4 starters with zero conflicts', () => {
    expect(ELEMENTS.length).toBe(180);
    expect(BASE_ELEMENT_IDS).toEqual(['water', 'sun', 'sand', 'air']);
    expect(RECIPES.length).toBeGreaterThanOrEqual(300);

    const audit = validateRecipeGraph();
    expect(audit.invalidRecipes).toEqual([]);
    expect(audit.conflictingPairs).toEqual([]);
    expect(audit.unreachableIds).toEqual([]);
    expect(audit.reachableCount).toBe(180);
  });

  it('combines elements order-independently and distinguishes new vs already-discovered vs no-recipe', () => {
    expect(recipeKey('water', 'sun')).toBe(recipeKey('sun', 'water'));

    const starters = new Set(BASE_ELEMENT_IDS);

    // Order A + B -> new discovery
    const forward = combineElements('water', 'sun', starters);
    expect(forward.status).toBe('discovered_new');
    if (forward.status === 'discovered_new') {
      expect(forward.resultId).toBe('sea_mist');
      expect(forward.element.name).toBe('Sea Mist');
      expect(forward.element.fact.length).toBeGreaterThan(20);
    }

    // Order B + A -> same discovery
    const reversed = combineElements('sun', 'water', starters);
    expect(reversed.status).toBe('discovered_new');
    if (reversed.status === 'discovered_new') {
      expect(reversed.resultId).toBe('sea_mist');
    }

    // Self-combine recipe (water + water -> ocean)
    const ocean = combineElements('water', 'water', starters);
    expect(ocean.status).toBe('discovered_new');
    if (ocean.status === 'discovered_new') {
      expect(ocean.resultId).toBe('ocean');
    }

    // Already discovered
    const withMist = new Set([...BASE_ELEMENT_IDS, 'sea_mist']);
    const known = combineElements('water', 'sun', withMist);
    expect(known.status).toBe('already_discovered');
    if (known.status === 'already_discovered') {
      expect(known.resultId).toBe('sea_mist');
    }

    // Non-matching pair -> gentle no_recipe
    const none = combineElements('vaquita', 'cardon', starters);
    expect(none.status).toBe('no_recipe');
  });

  it('finds craftable undiscovered hints and returns null once all 180 are discovered', () => {
    const hint = findAvailableHint(BASE_ELEMENT_IDS, RECIPES, () => 0);
    expect(hint).not.toBeNull();
    if (hint) {
      expect(BASE_ELEMENT_IDS).toContain(hint.a);
      expect(BASE_ELEMENT_IDS).toContain(hint.b);
      expect(BASE_ELEMENT_IDS).not.toContain(hint.result);
      expect(ELEMENT_MAP.has(hint.result)).toBe(true);
    }

    const allIds = ELEMENTS.map((e) => e.id);
    expect(findAvailableHint(allIds, RECIPES)).toBeNull();
  });

  it('tracks Explorer ranks and milestone celebrations at 25, 50, 100, and 180', () => {
    expect(getExplorerRank(4)).toBe('Tidepool Beginner');
    expect(getExplorerRank(25)).toBe('Tidepool Scout');
    expect(getExplorerRank(50)).toBe('Reef Snorkeler');
    expect(getExplorerRank(100)).toBe('Sea of Cortez Diver');
    expect(getExplorerRank(180)).toBe('Master of the Sea of Cortez');

    expect(findNewlyReachedMilestone(24, [])).toBeNull();
    expect(findNewlyReachedMilestone(25, [])?.count).toBe(25);
    expect(findNewlyReachedMilestone(25, [25])).toBeNull();
    expect(findNewlyReachedMilestone(50, [25])?.count).toBe(50);
  });
});

describe('SaveManager & v1 -> v2 Save Migration', () => {
  it('migrates legacy v1 saves cleanly to v2 without losing discoveries, recipes, board, or hints', () => {
    const legacyV1 = {
      // Legacy v1 single-file save had no explicit version field
      discovered: ['water', 'sun', 'sand', 'air', 'ocean', 'sea_mist', 'vaquita'],
      foundRecipes: {
        ocean: ['water', 'water'],
        sea_mist: ['water', 'sun'],
      },
      board: [
        { uid: 101, id: 'ocean', x: 120, y: 180 },
        { uid: 102, id: 'vaquita', x: 260, y: 210 },
      ],
      milestonesCelebrated: [25],
      unreadJournal: 3,
      hintReadyAt: 1734000000000,
      activeHint: { a: 'sand', b: 'sand', result: 'rock' },
      soundOn: false,
      traySort: 'az',
    };

    const migrated = migrateSave(legacyV1);
    expect(migrated.version).toBe(2);
    expect(migrated.discovered).toEqual([
      'water',
      'sun',
      'sand',
      'air',
      'ocean',
      'sea_mist',
      'vaquita',
    ]);
    expect(migrated.foundRecipes.ocean).toEqual(['water', 'water']);
    expect(migrated.foundRecipes.sea_mist).toEqual(['water', 'sun']);
    expect(migrated.board).toHaveLength(2);
    expect(migrated.milestonesCelebrated).toEqual([25]);
    expect(migrated.unreadJournal).toBe(3);
    expect(migrated.hintReadyAt).toBe(1734000000000);
    expect(migrated.activeHint).toEqual({ a: 'sand', b: 'sand', result: 'rock' });
    expect(migrated.soundOn).toBe(false);
    expect(migrated.traySort).toBe('az');
    expect(migrated.storagePersistRequested).toBe(false);
  });

  it('sanitizes corrupt, partial, or duplicate saves while guaranteeing the 4 base starters', () => {
    const messy = {
      version: 1,
      discovered: ['ocean', 'ocean', 'deleted_element_id', 42, null],
      foundRecipes: {
        ocean: ['water', 'water'],
        ghost: ['water', 'nope'],
        badShape: 'not-an-array',
      },
      board: [
        { uid: 1, id: 'ocean', x: Number.NaN, y: 50 },
        { uid: 2, id: 'nonexistent', x: 10, y: 10 },
      ],
      milestonesCelebrated: [50, 25, 25, -5, 'bad'],
      unreadJournal: -10,
      hintReadyAt: -999,
      // Active hint points to 'ocean', which is already discovered -> must be cleared
      activeHint: { a: 'water', b: 'water', result: 'ocean' },
      traySort: 'invalid_sort',
    };

    const cleaned = migrateSave(messy);
    expect(cleaned.version).toBe(2);
    expect(cleaned.discovered).toEqual(['water', 'sun', 'sand', 'air', 'ocean']);
    expect(cleaned.foundRecipes).toEqual({ ocean: ['water', 'water'] });
    expect(cleaned.board).toEqual([{ uid: 1, id: 'ocean', x: 24, y: 50 }]);
    expect(cleaned.milestonesCelebrated).toEqual([25, 50]);
    expect(cleaned.unreadJournal).toBe(0);
    expect(cleaned.hintReadyAt).toBe(0);
    expect(cleaned.activeHint).toBeNull();
    expect(cleaned.traySort).toBe('newest');

    // Completely null or corrupt input falls back cleanly to a fresh save
    expect(migrateSave(null).discovered).toEqual(BASE_ELEMENT_IDS);
    expect(migrateSave('corrupt').version).toBe(2);
  });

  it('persists, reloads, migrates corrupt JSON safely, and clears via SaveManager', () => {
    const storage = new MemoryStorage();
    const sm = new SaveManager(storage);

    expect(sm.hasSave()).toBe(false);
    const fresh = createFreshSave();
    fresh.discovered.push('beach');
    fresh.foundRecipes.beach = ['water', 'sand'];
    sm.save(fresh);

    expect(sm.hasSave()).toBe(true);
    const loaded = sm.load();
    expect(loaded.version).toBe(2);
    expect(loaded.discovered).toContain('beach');
    expect(loaded.foundRecipes.beach).toEqual(['water', 'sand']);

    // Corrupt JSON in storage does not throw
    storage.setItem(SAVE_STORAGE_KEY, '{broken json');
    expect(sm.load().discovered).toEqual(BASE_ELEMENT_IDS);

    sm.clear();
    expect(sm.hasSave()).toBe(false);
  });
});

describe('PwaManager persistent storage', () => {
  it('calls navigator.storage.persist() on first launch and handles existing/missing APIs safely', async () => {
    const onResult = vi.fn();
    const pwa = new PwaManager({ onPersistentStorageResult: onResult });

    const persistMock = vi.fn().mockResolvedValue(true);
    const persistedMock = vi.fn().mockResolvedValue(false);

    const granted = await pwa.requestPersistentStorage({
      persist: persistMock,
      persisted: persistedMock,
    });
    expect(granted).toBe(true);
    expect(persistedMock).toHaveBeenCalledTimes(1);
    expect(persistMock).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledWith(true);

    // Already persisted -> returns true without re-prompting persist()
    const persistMock2 = vi.fn().mockResolvedValue(true);
    const already = await pwa.requestPersistentStorage({
      persist: persistMock2,
      persisted: vi.fn().mockResolvedValue(true),
    });
    expect(already).toBe(true);
    expect(persistMock2).not.toHaveBeenCalled();

    // Unavailable storage API -> resolves cleanly to false
    expect(await pwa.requestPersistentStorage(undefined)).toBe(false);
  });

  it('validates navigation refresh responses against non-ok, redirects, and missing app-id marker', () => {
    const validHtml = `<!doctype html><html><head>${APP_ID_MARKER}</head><body></body></html>`;
    const captivePortalHtml = '<!doctype html><html><head><title>Hotel Wi-Fi Login</title></head></html>';

    expect(isValidNavigationResponse({ ok: true, redirected: false }, validHtml)).toBe(true);
    expect(isValidNavigationResponse({ ok: false, redirected: false }, validHtml)).toBe(false);
    expect(isValidNavigationResponse({ ok: true, redirected: true }, validHtml)).toBe(false);
    expect(isValidNavigationResponse({ ok: true, redirected: false }, captivePortalHtml)).toBe(false);
    expect(isValidNavigationResponse(null, validHtml)).toBe(false);
  });

  it('reads active Service Worker cache hash from Cache Storage for Settings display', async () => {
    const pwa = new PwaManager();
    const info = await pwa.getSwCacheInfo({
      keys: vi.fn().mockResolvedValue(['other-cache', 'sea-of-cortez-abc123def456']),
    });
    expect(info.buildVersion).toBe('0.1.0');
    expect(info.activeSwHash).toBe('abc123def456');

    const noCacheInfo = await pwa.getSwCacheInfo(undefined);
    expect(noCacheInfo.activeSwHash).toBeNull();
    expect(noCacheInfo.cacheVerified).toBe(false);
  });
});
