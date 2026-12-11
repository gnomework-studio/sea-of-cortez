import { ELEMENT_MAP, ELEMENTS, MILESTONES } from '../data/elements';
import { BASE_ELEMENT_IDS, RECIPES } from '../data/recipes';
import type { ActiveHint, CombineResult, ElementDef, MilestoneDef, RecipeTuple } from '../types';

/** Order-independent canonical key for a pair of element IDs. */
export function recipeKey(a: string, b: string): string {
  return a < b ? `${a}+${b}` : `${b}+${a}`;
}

/** Build a fast lookup map from canonical recipe key -> result element ID. */
export function buildRecipeIndex(recipes: readonly RecipeTuple[] = RECIPES): Map<string, string> {
  const index = new Map<string, string>();
  for (const [a, b, result] of recipes) {
    const key = recipeKey(a, b);
    if (!index.has(key)) {
      index.set(key, result);
    }
  }
  return index;
}

const DEFAULT_RECIPE_INDEX = buildRecipeIndex(RECIPES);

/**
 * Pure combine function: checks whether `idA` + `idB` yields a valid discovery
 * and classifies whether it is newly discovered or already known.
 */
export function combineElements(
  idA: string,
  idB: string,
  discovered: ReadonlySet<string> | readonly string[],
  recipeIndex: ReadonlyMap<string, string> = DEFAULT_RECIPE_INDEX,
  elementMap: ReadonlyMap<string, ElementDef> = ELEMENT_MAP,
): CombineResult {
  const resultId = recipeIndex.get(recipeKey(idA, idB));
  if (!resultId) {
    return { status: 'no_recipe', ingredients: [idA, idB] };
  }
  const element = elementMap.get(resultId);
  if (!element) {
    return { status: 'no_recipe', ingredients: [idA, idB] };
  }
  const discSet = discovered instanceof Set ? discovered : new Set(discovered);
  if (discSet.has(resultId)) {
    return {
      status: 'already_discovered',
      resultId,
      element,
      ingredients: [idA, idB],
    };
  }
  return {
    status: 'discovered_new',
    resultId,
    element,
    ingredients: [idA, idB],
  };
}

/**
 * Finds one craftable hint whose ingredients are both discovered and whose result
 * is not yet discovered. Prefers earlier recipes in the table for smooth progression.
 */
export function findAvailableHint(
  discovered: ReadonlySet<string> | readonly string[],
  recipes: readonly RecipeTuple[] = RECIPES,
  rng: () => number = Math.random,
): ActiveHint | null {
  const discSet = discovered instanceof Set ? discovered : new Set(discovered);
  const candidates: ActiveHint[] = [];
  for (const [a, b, result] of recipes) {
    if (discSet.has(a) && discSet.has(b) && !discSet.has(result)) {
      candidates.push({ a, b, result });
    }
  }
  if (candidates.length === 0) return null;
  const poolSize = Math.min(8, candidates.length);
  const idx = Math.min(poolSize - 1, Math.floor(rng() * poolSize));
  return candidates[idx];
}

/** Returns the current Baja Explorer rank title for a given discovery count. */
export function getExplorerRank(
  discoveredCount: number,
  milestones: readonly MilestoneDef[] = MILESTONES,
): string {
  let rank = 'Tidepool Beginner';
  for (const m of milestones) {
    if (discoveredCount >= m.count) rank = m.rank;
  }
  return rank;
}

/** Returns the first milestone reached at `discoveredCount` that has not yet been celebrated. */
export function findNewlyReachedMilestone(
  discoveredCount: number,
  celebrated: readonly number[],
  milestones: readonly MilestoneDef[] = MILESTONES,
): MilestoneDef | null {
  return milestones.find((m) => discoveredCount >= m.count && !celebrated.includes(m.count)) ?? null;
}

export interface RecipeGraphAudit {
  totalElements: number;
  reachableCount: number;
  unreachableIds: string[];
  invalidRecipes: RecipeTuple[];
  conflictingPairs: Array<{ key: string; first: string; second: string }>;
}

/** Validates that every element is reachable from BASE_ELEMENT_IDS with no broken or conflicting recipes. */
export function validateRecipeGraph(
  elements: readonly ElementDef[] = ELEMENTS,
  recipes: readonly RecipeTuple[] = RECIPES,
  baseIds: readonly string[] = BASE_ELEMENT_IDS,
): RecipeGraphAudit {
  const elemIds = new Set(elements.map((e) => e.id));
  const invalidRecipes: RecipeTuple[] = [];
  const pairToResult = new Map<string, string>();
  const conflictingPairs: Array<{ key: string; first: string; second: string }> = [];

  for (const rec of recipes) {
    const [a, b, r] = rec;
    if (!elemIds.has(a) || !elemIds.has(b) || !elemIds.has(r)) {
      invalidRecipes.push(rec);
      continue;
    }
    const key = recipeKey(a, b);
    const existing = pairToResult.get(key);
    if (existing && existing !== r) {
      conflictingPairs.push({ key, first: existing, second: r });
    } else {
      pairToResult.set(key, r);
    }
  }

  const reachable = new Set<string>(baseIds.filter((id) => elemIds.has(id)));
  let changed = true;
  while (changed) {
    changed = false;
    for (const [a, b, r] of recipes) {
      if (reachable.has(a) && reachable.has(b) && !reachable.has(r)) {
        reachable.add(r);
        changed = true;
      }
    }
  }

  const unreachableIds = elements.map((e) => e.id).filter((id) => !reachable.has(id));
  return {
    totalElements: elements.length,
    reachableCount: reachable.size,
    unreachableIds,
    invalidRecipes,
    conflictingPairs,
  };
}
