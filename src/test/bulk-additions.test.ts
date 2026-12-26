import { expect, it } from 'vitest'
import { consolidateItems, parseBulkItems } from '@/lib/bulk-additions'

it('combines counts across numbering, bullets and case while preserving first appearance', () => {
  const text = ['1. 3 cans of Beans', '• 2 x MILK', 'beans x 4', 'milk', '', '1 box of rice'].join('\n')
  expect(parseBulkItems(text)).toEqual([
    { name: 'Beans', quantity: 7 },
    { name: 'MILK', quantity: 3 },
    { name: 'rice', quantity: 1 },
  ])
})

it('does not alter the input rows when consolidating duplicates', () => {
  const rows = [{ name: 'Milk', quantity: 1 }, { name: 'milk', quantity: 2 }]
  expect(consolidateItems(rows)).toEqual([{ name: 'Milk', quantity: 3 }])
  expect(rows[0].quantity).toBe(1)
})
