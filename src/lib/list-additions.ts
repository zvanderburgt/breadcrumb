import type { GroceryItem, SavedRecipe, StoreCategory } from './types'
import { createNewItemWithSync, prepareItemForMutation } from './item-mutations'
import { normalizeItemKey, sanitizeInput, toTitleCase } from './utils'
import { isStoreCategory } from './category-mapper'

type Addition = SavedRecipe['ingredients'][number]

function formatAmount(value: number) {
  const whole = Math.floor(value)
  for (const denominator of [2, 3, 4, 6, 8, 12, 16]) {
    const numerator = Math.round((value - whole) * denominator)
    if (numerator && Math.abs(whole + numerator / denominator - value) < 1e-8) {
      return `${whole ? whole + ' ' : ''}${numerator}/${denominator}`
    }
  }
  return String(value)
}

// The existing Sheets format has a shopping count and a name. Keep measured
// amounts in the name so they survive sync and never merge with plain counts.
export function prepareAdditions(
  entries: Addition[],
  userId: string,
  categoryHints?: Record<string, StoreCategory>,
): GroceryItem[] {
  const additions: GroceryItem[] = []
  for (const entry of entries) {
    const name = sanitizeInput(entry.name)
    if (!name || !Number.isFinite(entry.quantity) || entry.quantity <= 0) continue
    const unit = sanitizeInput(entry.unit ?? '')
    const measured = unit !== '' || !Number.isInteger(entry.quantity)
    const label = unit === 'cup' && entry.quantity > 1 ? 'cups' : unit
    const amount = [formatAmount(entry.quantity), label].filter(Boolean).join(' ')
    // A saved category locks this row on every device. Only persist explicit
    // corrections so automatically classified items can follow learned routes.
    const category = categoryHints?.[normalizeItemKey(name)]
    additions.push(createNewItemWithSync({
      name: toTitleCase(name) + (measured ? ` (${amount})` : ''),
      quantity: measured ? 1 : entry.quantity,
      checked: false,
      category: isStoreCategory(category) ? category : undefined,
    }, userId))
  }
  return additions
}

export function mergeAdditions(current: GroceryItem[], additions: GroceryItem[], userId: string) {
  const next = [...current]
  const pending = new Map<string, number>()
  current.forEach((item, index) => {
    if (!item.checked && !item.isTombstone) pending.set(normalizeItemKey(item.name), index)
  })
  for (const item of additions) {
    const key = normalizeItemKey(item.name)
    const index = pending.get(key)
    if (index === undefined) {
      pending.set(key, next.length)
      next.push(item)
    } else {
      next[index] = prepareItemForMutation(next[index], userId, {
        quantity: (next[index].quantity ?? 1) + (item.quantity ?? 1),
      })
    }
  }
  return next
}
