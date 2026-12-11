export type CategoryId =
  | 'base'
  | 'sea'
  | 'flora'
  | 'invertebrate'
  | 'fish'
  | 'megafauna'
  | 'shore'
  | 'wonder';

export type FilterCategoryId = 'all' | CategoryId;

export interface CategoryDef {
  id: FilterCategoryId;
  label: string;
  icon: string;
}

export interface ElementDef {
  id: string;
  name: string;
  cat: CategoryId;
  icon: string;
  fact: string;
}

export type RecipeTuple = readonly [string, string, string];

export interface MilestoneDef {
  count: number;
  rank: string;
  msg: string;
}

export interface BoardTile {
  uid: number;
  id: string;
  x: number;
  y: number;
}

export interface ActiveHint {
  a: string;
  b: string;
  result: string;
}

export type TraySort = 'newest' | 'az' | 'cat';

/**
 * Legacy v1 save format (from the initial single-file release, before explicit versioning).
 */
export interface SaveDataV1 {
  version?: 1;
  discovered: string[];
  foundRecipes?: Record<string, [string, string]>;
  board?: BoardTile[];
  milestonesCelebrated?: number[];
  unreadJournal?: number;
  hintReadyAt?: number;
  activeHint?: ActiveHint | null;
  soundOn?: boolean;
  traySort?: TraySort;
}

/**
 * Current v2 save schema used by the Vite + TypeScript PWA.
 */
export interface SaveDataV2 {
  version: 2;
  discovered: string[];
  foundRecipes: Record<string, [string, string]>;
  board: BoardTile[];
  milestonesCelebrated: number[];
  unreadJournal: number;
  hintReadyAt: number;
  activeHint: ActiveHint | null;
  soundOn: boolean;
  traySort: TraySort;
  storagePersistRequested: boolean;
  updatedAt: number;
}

export type SaveData = SaveDataV2;

export type CombineResult =
  | {
      status: 'discovered_new';
      resultId: string;
      element: ElementDef;
      ingredients: [string, string];
    }
  | {
      status: 'already_discovered';
      resultId: string;
      element: ElementDef;
      ingredients: [string, string];
    }
  | {
      status: 'no_recipe';
      ingredients: [string, string];
    };
