import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { SmartSuggestions } from '@/components/SmartSuggestions'

it('matches both directions using the same names as the trip history', () => {
  const items = ['Hummus', 'Apples', 'Swiss'].map(name => ({
    id: name, name, checked: false, addedAt: 1,
  }))
  const relationships = [
    ['hummus', 'pita'], ['apple', 'hummus'], ['bread', 'swiss'], ['apple', 'bread'],
  ].map(([item1, item2]) => ({ item1, item2, strength: 0.5, lastUpdated: 1 }))

  render(<SmartSuggestions items={items} relationships={relationships} shopping={false}
    onAddItem={vi.fn()} onDismiss={vi.fn()} />)

  const buttons = screen.getAllByRole('button', { name: /^Add / })
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual(['Add Bread', 'Add Pita'])
})
