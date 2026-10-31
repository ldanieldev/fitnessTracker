import type { PgTable } from 'drizzle-orm/pg-core'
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
  sleepSessions,
  stepDays,
  stepTargets,
  userProgramEnrollments,
  userTrackedNutrients,
  workoutEntries,
  workoutExerciseGoals,
  workoutSessions,
  workoutSets,
  workoutTemplateEntries,
  workoutTemplates
} from '~~/server/db/schema'
import type { AccountTableName } from '~~/server/utils/export/account'

export interface RestoreTable {
  name: AccountTableName
  table: PgTable
  ownerColumn?: 'userId' | 'createdByUserId'
  // Reference column -> table whose id map rewrites it.
  refs?: Record<string, string>
  // Optional references: an unmapped value becomes null rather than failing the job.
  optionalRefs?: Record<string, string>
  // Inserted null, then set in a second pass once the target table exists. An unmapped value stays null.
  deferredRefs?: Record<string, string>
  // Forced to null on every row.
  nullColumns?: string[]
}

export const RESTORE_SKIPPED_TABLES: AccountTableName[] = ['users', 'auth_providers']

export const RESTORE_TABLES: RestoreTable[] = [
  { name: 'day_notes', table: dayNotes, ownerColumn: 'userId' },
  { name: 'measurement_types', table: measurementTypes, ownerColumn: 'userId' },
  {
    name: 'measurement_type_prefs',
    table: measurementTypePrefs,
    ownerColumn: 'userId',
    refs: { typeId: 'measurement_types' }
  },
  { name: 'measurements', table: measurements, ownerColumn: 'userId', refs: { typeId: 'measurement_types' } },
  { name: 'measurement_goals', table: measurementGoals, ownerColumn: 'userId', refs: { typeId: 'measurement_types' } },
  { name: 'sleep_sessions', table: sleepSessions, ownerColumn: 'userId' },
  { name: 'step_days', table: stepDays, ownerColumn: 'userId' },
  { name: 'step_targets', table: stepTargets, ownerColumn: 'userId' },
  { name: 'meal_containers', table: mealContainers, ownerColumn: 'userId' },
  { name: 'goal_profiles', table: goalProfiles, ownerColumn: 'userId' },
  {
    name: 'goal_profile_targets',
    table: goalProfileTargets,
    refs: { profileId: 'goal_profiles', nutrientId: 'nutrients' }
  },
  {
    name: 'goal_target_history',
    table: goalTargetHistory,
    ownerColumn: 'userId',
    optionalRefs: { profileId: 'goal_profiles' }
  },
  {
    name: 'user_tracked_nutrients',
    table: userTrackedNutrients,
    ownerColumn: 'userId',
    refs: { nutrientId: 'nutrients' }
  },
  {
    name: 'foods',
    table: foods,
    ownerColumn: 'createdByUserId',
    optionalRefs: { sourceId: 'food_sources' },
    deferredRefs: { forkedFromFoodId: 'foods' }
  },
  { name: 'food_servings', table: foodServings, refs: { foodId: 'foods' } },
  {
    name: 'food_nutrients',
    table: foodNutrients,
    refs: { foodServingId: 'food_servings', nutrientId: 'nutrients' }
  },
  { name: 'food_favorites', table: foodFavorites, ownerColumn: 'userId', refs: { foodId: 'foods' } },
  { name: 'food_usage_stats', table: foodUsageStats, ownerColumn: 'userId', refs: { foodId: 'foods' } },
  { name: 'recipes', table: recipes, ownerColumn: 'userId' },
  {
    name: 'recipe_ingredients',
    table: recipeIngredients,
    refs: { recipeId: 'recipes', foodId: 'foods', foodServingId: 'food_servings' }
  },
  { name: 'saved_meals', table: savedMeals, ownerColumn: 'userId' },
  {
    name: 'saved_meal_items',
    table: savedMealItems,
    refs: { savedMealId: 'saved_meals', foodId: 'foods', foodServingId: 'food_servings' }
  },
  { name: 'diary_days', table: diaryDays, ownerColumn: 'userId', optionalRefs: { goalProfileId: 'goal_profiles' } },
  { name: 'diary_day_targets', table: diaryDayTargets, refs: { dayId: 'diary_days', nutrientId: 'nutrients' } },
  { name: 'diary_meal_times', table: diaryMealTimes, refs: { dayId: 'diary_days', containerId: 'meal_containers' } },
  {
    name: 'diary_entries',
    table: diaryEntries,
    refs: {
      dayId: 'diary_days',
      containerId: 'meal_containers',
      foodId: 'foods',
      foodServingId: 'food_servings',
      recipeId: 'recipes'
    },
    // The unique index is global and the key hashes the original user id, so a copy collides with the source account.
    nullColumns: ['importKey']
  },
  {
    name: 'diary_entry_nutrients',
    table: diaryEntryNutrients,
    refs: { entryId: 'diary_entries', nutrientId: 'nutrients' }
  },
  { name: 'exercise_categories', table: exerciseCategories, ownerColumn: 'userId' },
  {
    name: 'exercise_category_prefs',
    table: exerciseCategoryPrefs,
    ownerColumn: 'userId',
    refs: { categoryId: 'exercise_categories' }
  },
  { name: 'exercises', table: exercises, ownerColumn: 'createdByUserId', refs: { categoryId: 'exercise_categories' } },
  { name: 'exercise_muscles', table: exerciseMuscles, refs: { exerciseId: 'exercises', muscleId: 'muscles' } },
  { name: 'exercise_equipment', table: exerciseEquipment, refs: { exerciseId: 'exercises', equipmentId: 'equipment' } },
  {
    name: 'exercise_prefs',
    table: exercisePrefs,
    ownerColumn: 'userId',
    refs: { exerciseId: 'exercises' },
    optionalRefs: { categoryId: 'exercise_categories' }
  },
  { name: 'exercise_variation_groups', table: exerciseVariationGroups, ownerColumn: 'userId' },
  {
    name: 'exercise_variation_members',
    table: exerciseVariationMembers,
    ownerColumn: 'userId',
    refs: { groupId: 'exercise_variation_groups', exerciseId: 'exercises' }
  },
  {
    name: 'workout_exercise_goals',
    table: workoutExerciseGoals,
    ownerColumn: 'userId',
    refs: { exerciseId: 'exercises' }
  },
  { name: 'routines', table: routines, ownerColumn: 'userId', deferredRefs: { nextDayId: 'workout_templates' } },
  { name: 'workout_templates', table: workoutTemplates, ownerColumn: 'userId', refs: { routineId: 'routines' } },
  {
    name: 'workout_template_entries',
    table: workoutTemplateEntries,
    refs: { templateId: 'workout_templates', exerciseId: 'exercises' }
  },
  {
    name: 'routine_day_skips',
    table: routineDaySkips,
    ownerColumn: 'userId',
    optionalRefs: { routineId: 'routines', dayId: 'workout_templates' }
  },
  { name: 'programs', table: programs, ownerColumn: 'userId' },
  {
    name: 'program_phases',
    table: programPhases,
    refs: { programId: 'programs' },
    optionalRefs: { routineId: 'routines' }
  },
  {
    name: 'user_program_enrollments',
    table: userProgramEnrollments,
    ownerColumn: 'userId',
    refs: { programId: 'programs' },
    optionalRefs: { currentPhaseId: 'program_phases' }
  },
  {
    name: 'workout_sessions',
    table: workoutSessions,
    ownerColumn: 'userId',
    optionalRefs: {
      routineDayId: 'workout_templates',
      enrollmentId: 'user_program_enrollments',
      programPhaseId: 'program_phases'
    }
  },
  {
    name: 'workout_entries',
    table: workoutEntries,
    refs: { sessionId: 'workout_sessions', exerciseId: 'exercises' }
  },
  { name: 'workout_sets', table: workoutSets, refs: { entryId: 'workout_entries' } }
]
