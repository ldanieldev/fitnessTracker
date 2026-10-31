import type {
  CatalogueExerciseRow,
  Exercise,
  ExerciseCategory,
  ExerciseListFilters,
  ExercisePrefRow
} from '../types/workout'
import { resolveExercise } from './exerciseResolve'
import { matchesExercise, rankExercise } from './exerciseSearch'

function resolveCategoryFor(
  row: CatalogueExerciseRow,
  pref: ExercisePrefRow | null,
  categoriesById: Map<number, ExerciseCategory>
): { category: ExerciseCategory; pref: ExercisePrefRow | null } {
  const prefCategory = pref?.categoryId != null ? categoriesById.get(pref.categoryId) : undefined
  if (prefCategory) return { category: prefCategory, pref }

  const catalogueCategory = categoriesById.get(row.categoryId)
  if (!catalogueCategory) throw new Error(`Exercise ${row.id} has no visible category ${row.categoryId}`)
  // Pref points at a category the user can no longer see (soft-deleted) — fall back instead of 500ing the request.
  return { category: catalogueCategory, pref: pref ? { ...pref, categoryId: null } : null }
}

export function resolveExerciseRow(
  row: CatalogueExerciseRow,
  pref: ExercisePrefRow | null,
  categoriesById: Map<number, ExerciseCategory>
): Exercise {
  const { category, pref: effectivePref } = resolveCategoryFor(row, pref, categoriesById)
  return resolveExercise(row, effectivePref, category)
}

// 876 catalogue rows is small enough that filtering after resolution is honest and keeps one code path.
export function resolveAndFilter(
  rows: CatalogueExerciseRow[],
  prefs: Map<number, ExercisePrefRow>,
  categoriesById: Map<number, ExerciseCategory>,
  filters: ExerciseListFilters,
  groupNames: Map<number, string> = new Map()
): Exercise[] {
  const resolved = rows.map((row) => resolveExerciseRow(row, prefs.get(row.id) ?? null, categoriesById))

  const filtered = resolved.filter((ex) => {
    if (filters.q && !matchesExercise(ex.name, groupNames.get(ex.id), filters.q)) return false
    if (filters.categoryId !== undefined && ex.category.id !== filters.categoryId) return false
    if (filters.muscles?.length) {
      const hasMuscle = filters.muscles.some((m) => ex.primaryMuscles.includes(m) || ex.secondaryMuscles.includes(m))
      if (!hasMuscle) return false
    }
    if (filters.equipment?.length && !filters.equipment.some((e) => ex.equipment.includes(e))) return false
    if (filters.difficulty && ex.difficulty !== filters.difficulty) return false
    if (filters.favorites && !ex.favorite) return false
    if (!filters.includeHidden && ex.hidden) return false
    return true
  })

  const q = filters.q ?? ''
  const rankOf = (exercise: Exercise) => {
    const rank = rankExercise(exercise.name, q, exercise.favorite)
    const groupName = groupNames.get(exercise.id)
    return groupName ? Math.min(rank, rankExercise(groupName, q, exercise.favorite)) : rank
  }
  return filtered
    .map((exercise) => ({ exercise, rank: rankOf(exercise) }))
    .sort((a, b) => a.rank - b.rank || a.exercise.name.localeCompare(b.exercise.name))
    .map(({ exercise }) => exercise)
}
