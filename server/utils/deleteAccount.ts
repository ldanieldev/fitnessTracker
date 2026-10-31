import { eq, inArray, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import {
  dayNotes,
  diaryDays,
  diaryDayTargets,
  diaryEntries,
  diaryEntryNutrients,
  diaryMealTimes,
  exerciseCategories,
  exerciseCategoryPrefs,
  exerciseEquipment,
  exerciseMuscles,
  exercisePrefs,
  exercises,
  exerciseVariationGroups,
  exerciseVariationMembers,
  foodFavorites,
  foodNutrients,
  foods,
  foodServings,
  foodUsageStats,
  goalProfiles,
  goalProfileTargets,
  goalTargetHistory,
  mealContainers,
  measurementGoals,
  measurements,
  measurementTypePrefs,
  measurementTypes,
  programPhases,
  programs,
  recipeIngredients,
  recipes,
  routineDaySkips,
  routines,
  savedMealItems,
  savedMeals,
  searchOutbox,
  sleepSessions,
  stepDays,
  stepTargets,
  userProgramEnrollments,
  users,
  userTrackedNutrients,
  workoutEntries,
  workoutExerciseGoals,
  workoutExerciseRollups,
  workoutSessions,
  workoutSets,
  workoutTemplateEntries,
  workoutTemplates
} from '../db/schema'
import { db, type DbClient } from './db'

export const ACCOUNT_DATA_KEPT_TABLES = [
  'access_tokens',
  'auth_providers',
  'google_health_connections',
  'import_jobs',
  'users'
] as const

type Wipe = [name: string, table: PgTable, column: PgColumn, ownerIds?: (tx: DbClient, userId: number) => unknown]

function owned(table: PgTable, name: string, column: PgColumn): Wipe {
  return [name, table, column]
}

function through(
  name: string,
  table: PgTable,
  column: PgColumn,
  ownerIds: (tx: DbClient, id: number) => unknown
): Wipe {
  return [name, table, column, ownerIds]
}

const myDays = (tx: DbClient, id: number) =>
  tx.select({ id: diaryDays.id }).from(diaryDays).where(eq(diaryDays.userId, id))
const myDiaryEntries = (tx: DbClient, id: number) =>
  tx.select({ id: diaryEntries.id }).from(diaryEntries).where(inArray(diaryEntries.dayId, myDays(tx, id)))
const myRecipes = (tx: DbClient, id: number) =>
  tx.select({ id: recipes.id }).from(recipes).where(eq(recipes.userId, id))
const mySavedMeals = (tx: DbClient, id: number) =>
  tx.select({ id: savedMeals.id }).from(savedMeals).where(eq(savedMeals.userId, id))
const myFoods = (tx: DbClient, id: number) =>
  tx.select({ id: foods.id }).from(foods).where(eq(foods.createdByUserId, id))
const myServings = (tx: DbClient, id: number) =>
  tx.select({ id: foodServings.id }).from(foodServings).where(inArray(foodServings.foodId, myFoods(tx, id)))
const myProfiles = (tx: DbClient, id: number) =>
  tx.select({ id: goalProfiles.id }).from(goalProfiles).where(eq(goalProfiles.userId, id))
const mySessions = (tx: DbClient, id: number) =>
  tx.select({ id: workoutSessions.id }).from(workoutSessions).where(eq(workoutSessions.userId, id))
const myEntries = (tx: DbClient, id: number) =>
  tx.select({ id: workoutEntries.id }).from(workoutEntries).where(inArray(workoutEntries.sessionId, mySessions(tx, id)))
const myTemplates = (tx: DbClient, id: number) =>
  tx.select({ id: workoutTemplates.id }).from(workoutTemplates).where(eq(workoutTemplates.userId, id))
const myPrograms = (tx: DbClient, id: number) =>
  tx.select({ id: programs.id }).from(programs).where(eq(programs.userId, id))
const myExercises = (tx: DbClient, id: number) =>
  tx.select({ id: exercises.id }).from(exercises).where(eq(exercises.createdByUserId, id))

// Children go before parents: several references are RESTRICT or NO ACTION, so a parent delete must find none left.
const WIPES: Wipe[] = [
  through('diary_entry_nutrients', diaryEntryNutrients, diaryEntryNutrients.entryId, myDiaryEntries),
  through('diary_entries', diaryEntries, diaryEntries.dayId, myDays),
  through('diary_day_targets', diaryDayTargets, diaryDayTargets.dayId, myDays),
  through('diary_meal_times', diaryMealTimes, diaryMealTimes.dayId, myDays),
  owned(diaryDays, 'diary_days', diaryDays.userId),
  through('recipe_ingredients', recipeIngredients, recipeIngredients.recipeId, myRecipes),
  owned(recipes, 'recipes', recipes.userId),
  through('saved_meal_items', savedMealItems, savedMealItems.savedMealId, mySavedMeals),
  owned(savedMeals, 'saved_meals', savedMeals.userId),
  through('food_nutrients', foodNutrients, foodNutrients.foodServingId, myServings),
  through('food_servings', foodServings, foodServings.foodId, myFoods),
  owned(foodFavorites, 'food_favorites', foodFavorites.userId),
  owned(foodUsageStats, 'food_usage_stats', foodUsageStats.userId),
  owned(foods, 'foods', foods.createdByUserId),
  owned(mealContainers, 'meal_containers', mealContainers.userId),
  through('goal_profile_targets', goalProfileTargets, goalProfileTargets.profileId, myProfiles),
  owned(goalTargetHistory, 'goal_target_history', goalTargetHistory.userId),
  owned(goalProfiles, 'goal_profiles', goalProfiles.userId),
  owned(dayNotes, 'day_notes', dayNotes.userId),
  owned(measurementGoals, 'measurement_goals', measurementGoals.userId),
  owned(measurementTypePrefs, 'measurement_type_prefs', measurementTypePrefs.userId),
  owned(measurements, 'measurements', measurements.userId),
  owned(measurementTypes, 'measurement_types', measurementTypes.userId),
  owned(sleepSessions, 'sleep_sessions', sleepSessions.userId),
  owned(stepDays, 'step_days', stepDays.userId),
  owned(stepTargets, 'step_targets', stepTargets.userId),
  owned(userTrackedNutrients, 'user_tracked_nutrients', userTrackedNutrients.userId),
  through('workout_sets', workoutSets, workoutSets.entryId, myEntries),
  through('workout_entries', workoutEntries, workoutEntries.sessionId, mySessions),
  owned(workoutExerciseRollups, 'workout_exercise_rollups', workoutExerciseRollups.userId),
  owned(workoutSessions, 'workout_sessions', workoutSessions.userId),
  through('workout_template_entries', workoutTemplateEntries, workoutTemplateEntries.templateId, myTemplates),
  owned(routineDaySkips, 'routine_day_skips', routineDaySkips.userId),
  owned(workoutTemplates, 'workout_templates', workoutTemplates.userId),
  owned(routines, 'routines', routines.userId),
  owned(userProgramEnrollments, 'user_program_enrollments', userProgramEnrollments.userId),
  through('program_phases', programPhases, programPhases.programId, myPrograms),
  owned(programs, 'programs', programs.userId),
  owned(workoutExerciseGoals, 'workout_exercise_goals', workoutExerciseGoals.userId),
  owned(exercisePrefs, 'exercise_prefs', exercisePrefs.userId),
  owned(exerciseVariationMembers, 'exercise_variation_members', exerciseVariationMembers.userId),
  owned(exerciseVariationGroups, 'exercise_variation_groups', exerciseVariationGroups.userId),
  through('exercise_muscles', exerciseMuscles, exerciseMuscles.exerciseId, myExercises),
  through('exercise_equipment', exerciseEquipment, exerciseEquipment.exerciseId, myExercises),
  // exercises.category_id is ON DELETE restrict: own exercises go before own categories.
  owned(exercises, 'exercises', exercises.createdByUserId),
  owned(exerciseCategoryPrefs, 'exercise_category_prefs', exerciseCategoryPrefs.userId),
  owned(exerciseCategories, 'exercise_categories', exerciseCategories.userId)
]

export const ACCOUNT_WIPE_ORDER = WIPES.map(([name]) => name)

/** Deletes everything the user owns except `ACCOUNT_DATA_KEPT_TABLES`; the caller supplies the transaction. */
export async function deleteAccountData(tx: DbClient, userId: number): Promise<void> {
  // Deleting the user's own foods and exercises skips the outbox rows that drop them from search; queue them here.
  await tx.execute(sql`insert into ${searchOutbox} (entity, entity_id, op)
    select 'food', id, 'delete' from ${foods} where created_by_user_id = ${userId}
    union all
    select 'exercise', id, 'delete' from ${exercises} where created_by_user_id = ${userId}`)
  for (const [, table, column, ownerIds] of WIPES) {
    await tx.delete(table).where(ownerIds ? inArray(column, ownerIds(tx, userId) as never) : eq(column, userId))
  }
}

export async function deleteAccount(userId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await deleteAccountData(tx, userId)
    await tx.delete(users).where(eq(users.id, userId))
  })
}
