import { describe, expect, it } from 'vitest'
import { mergeAdditions, prepareAdditions } from '@/lib/list-additions'
import { extractRecipeFromText, extractRecipeSchema } from '@/lib/recipe-extractor'
import { GroceryLearningAlgorithm } from '@/lib/learning-algorithm'
import { itemToRow, rowToItem } from '@/lib/sync-model'

describe('List additions', () => {
  it('leaves purchased rows intact and consolidates only outstanding quantities', () => {
    const purchased = { id: 'old', name: 'Milk', quantity: 2, checked: true, checkedAt: 1, addedAt: 1 }
    const additions = prepareAdditions([{ name: 'milk', quantity: 1 }, { name: 'MILK', quantity: 2 }], 'local')
    const result = mergeAdditions([purchased], additions, 'local')
    expect(result).toHaveLength(2)
    expect(result[0]).toBe(purchased)
    expect(result[1]).toMatchObject({ name: 'Milk', quantity: 3, checked: false })
    expect(result[1].id).not.toBe(purchased.id)
    expect(mergeAdditions(result, additions, 'local')[1].quantity).toBe(6)
  })

  it('preserves measurements separately from package counts and across Sheets serialization', () => {
    const entries = extractRecipeFromText('2 cups flour\n1/2 tsp salt\n1 1/2 tbsp salt\n2 red onions\n3 eggs')
    const list = mergeAdditions([], prepareAdditions(entries, 'local'), 'local')
    expect(list.map(item => [item.name, item.quantity])).toEqual([
      ['Flour (2 cups)', 1], ['Salt (1/2 tsp)', 1], ['Salt (1 1/2 tbsp)', 1],
      ['Red Onions', 2], ['Eggs', 3],
    ])
    for (const item of list) {
      expect(rowToItem(itemToRow(item, 'local'))?.item).toMatchObject({ name: item.name, quantity: item.quantity })
    }
  })

  it('lets normal additions learn while manual corrections survive sync', () => {
    const entries = ['milk', 'rice', 'cheddar cheese'].map(name => ({ name, quantity: 1 }))
    const algorithm = new GroceryLearningAlgorithm()
    for (const start of [1000, 50000]) {
      const trip = prepareAdditions(entries, 'local').map((item, i) => ({
        ...item, checked: true, checkedAt: start + i * 10000,
      }))
      expect(algorithm.recordCheckoff(trip)).toBe(true)
    }

    const sectionForRice = (hints?: Record<string, 'pantry' | 'other'>) => {
      const items = prepareAdditions(entries, 'local', hints).map(item => rowToItem(itemToRow(item, 'local'))!.item)
      return algorithm.organizeList(items).find(section => section.items.some(item => item.name === 'Rice'))?.id
    }
    expect(sectionForRice()).toBe('dairy')
    expect(sectionForRice({ rice: 'pantry' })).toBe('pantry')
    expect(sectionForRice({ rice: 'other' })).toBe('other')
  })

  it('reads fractional amounts from structured recipe data', () => {
    const recipe = { '@type': 'Recipe', recipeIngredient: [{ name: 'sugar', amount: '1/3', unitText: 'cup' }] }
    const parsed = extractRecipeSchema(`<script type="application/ld+json">${JSON.stringify(recipe)}</script>`)
    expect(prepareAdditions(parsed!.ingredients, 'local')[0].name).toBe('Sugar (1/3 cup)')
  })
})
