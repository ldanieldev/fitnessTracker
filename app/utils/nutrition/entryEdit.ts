import type { DiaryEntry, DiaryEntryPatch } from '~~/app/composables/useDiaryDay'
import { deriveEnergy } from '~~/shared/utils/nutritionDerive'

export interface EntryDraft {
  quantity: number
  unitLabel: string
  containerId: number
  notes: string
  description: string
  nutrients: Record<string, number | null>
}

function derivedEnergy(nutrients: Record<string, number | null | undefined>): number | null {
  return deriveEnergy({ protein: nutrients.protein, carbohydrate: nutrients.carbohydrate, fat: nutrients.fat })
}

/** Energy that already matches the macros starts blank, so it keeps following them as they are edited. */
export function quickAddNutrientDraft(entry: DiaryEntry, keys: readonly string[]): Record<string, number | null> {
  const draft = Object.fromEntries(keys.map((key) => [key, entry.nutrients[key] ?? null]))
  const derived = derivedEnergy(entry.nutrients)
  if (draft.energy != null && derived !== null && Math.abs(draft.energy - derived) < 0.5) draft.energy = null
  return draft
}

export function quickAddPreview(nutrients: Record<string, number | null>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, amount] of Object.entries(nutrients)) if (amount !== null) out[key] = amount
  if (out.energy === undefined) {
    const derived = derivedEnergy(nutrients)
    if (derived !== null) out.energy = derived
  }
  return out
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

export function timeOf(iso: string): string {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function draftFromEntry(entry: DiaryEntry, nutrientKeys: readonly string[] = []): EntryDraft {
  return {
    quantity: entry.quantity,
    unitLabel: entry.unitLabel,
    containerId: entry.containerId,
    notes: entry.notes ?? '',
    description: entry.description ?? '',
    nutrients: entry.entryType === 'quick_add' ? quickAddNutrientDraft(entry, nutrientKeys) : {}
  }
}

export function entryPatch(entry: DiaryEntry, draft: EntryDraft): DiaryEntryPatch {
  const patch: DiaryEntryPatch = {}
  if (draft.quantity !== entry.quantity) patch.quantity = draft.quantity
  if (entry.entryType === 'food' && draft.unitLabel !== entry.unitLabel) patch.unitLabel = draft.unitLabel
  if (draft.containerId !== entry.containerId) patch.containerId = draft.containerId
  const notes = draft.notes.trim() === '' ? null : draft.notes.trim()
  if (notes !== (entry.notes ?? null)) patch.notes = notes
  if (entry.entryType !== 'quick_add') return patch

  const description = draft.description.trim()
  if (description !== '' && description !== (entry.description ?? '')) patch.description = description
  const keys = Object.keys(draft.nutrients)
  const initial = quickAddNutrientDraft(entry, keys)
  const ratio = entry.quantity > 0 ? draft.quantity / entry.quantity : 1
  const changed = keys.some((key) => {
    const before = initial[key]
    return draft.nutrients[key] !== (before == null ? null : before * ratio)
  })
  if (changed) patch.nutrients = { ...draft.nutrients }
  return patch
}

export function scaledPreview(nutrients: Record<string, number>, oldQuantity: number, newQuantity: number) {
  const ratio = oldQuantity > 0 ? newQuantity / oldQuantity : 0
  return Object.fromEntries(Object.entries(nutrients).map(([key, amount]) => [key, amount * ratio]))
}
