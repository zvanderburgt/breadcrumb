import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useShoppingList } from '@/hooks/use-shopping-list'
import type { GroceryItem } from '@/lib/types'

vi.mock('@/hooks/use-google-sheets-sync', () => ({
  useGoogleSheetsSync: () => ({ deleteItemsPermanently: vi.fn() }),
}))

describe('Shopping list learning', () => {
  it('trains brands on a saved trip, skipping layout changes, unrelated edits and duplicate submissions', () => {
    const items: GroceryItem[] = [
      { id: 'a', name: 'Zoblax', category: 'dairy', addedAt: 1, checked: false },
      { id: 'b', name: 'Milk', addedAt: 2, checked: false },
      { id: 'c', name: 'Blimflo', category: 'dairy', addedAt: 3, checked: false },
    ]
    localStorage.setItem('grocery-items', JSON.stringify(items))
    const { result } = renderHook(useShoppingList)

    act(() => result.current.layout.renameSection('dairy', 'Fridge'))
    act(() => result.current.adjustQuantity('a', 1))
    act(() => result.current.toggleItem('a'))
    act(() => result.current.toggleItem('b'))
    expect(result.current.learnedBrands).toEqual([])
    act(() => result.current.clearCompleted())
    expect(result.current.learnedBrands).toMatchObject([{ brand: 'zoblax', occurrences: 1 }])

    // The mock leaves the purchased rows in place, as if restored via Undo.
    act(() => result.current.clearCompleted())
    expect(result.current.trips).toHaveLength(1)
    expect(result.current.learnedBrands[0].occurrences).toBe(1)
  })

  it('uses the learned route for automatic items and keeps explicit choices across reloading', () => {
    const names = ['milk', 'rice', 'cheddar cheese']
    const trips = [1, 2].map(date => ({
      date, id: String(date), items: names.map((name, position) => ({ name, position, checkedAt: date + position })),
    }))
    localStorage.setItem('shopping-trips', JSON.stringify(trips))
    localStorage.setItem('item-relationships', JSON.stringify([
      { item1: 'milk', item2: 'rice', strength: 1, lastUpdated: 2, coOccurrences: 3 },
    ]))
    const { result, unmount } = renderHook(useShoppingList)
    act(() => { result.current.addItem('Rice') })
    const rice = result.current.items[0]
    expect(result.current.layout.sections[0].id).toBe('dairy')
    act(() => result.current.changeCategory(rice.id, 'pantry'))
    unmount()

    const reloaded = renderHook(useShoppingList).result
    expect(reloaded.current.layout.sections[0].id).toBe('pantry')
    act(() => reloaded.current.changeCategory(rice.id, undefined))
    expect(reloaded.current.layout.sections[0].id).toBe('dairy')
  })

  it('keeps imported items with unknown categories visible and editable', () => {
    localStorage.setItem('grocery-items', JSON.stringify([
      { id: 'milk', name: 'Milk', addedAt: 1, checked: false, category: 'Dairy' },
    ]))
    const { result } = renderHook(useShoppingList)
    expect(result.current.layout.visibleSections[0].id).toBe('dairy')
    act(() => result.current.changeCategory('milk', 'beverages'))
    expect(result.current.layout.visibleSections[0].id).toBe('beverages')
  })
})
