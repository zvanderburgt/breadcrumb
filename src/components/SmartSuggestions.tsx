import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CaretDown, Plus, X, Sparkle } from '@phosphor-icons/react'
import type { GroceryItem, ItemRelationship } from '@/lib/types'
import { normalizeItemName } from '@/lib/learning-algorithm'

interface SmartSuggestionsProps {
  items: GroceryItem[]
  relationships: ItemRelationship[]
  onAddItem: (name: string) => void
  onDismiss: () => void
  shopping: boolean
}

interface Suggestion {
  itemName: string
  strength: number
  reason: string
}

export function SmartSuggestions({ items, relationships, onAddItem, onDismiss, shopping }: SmartSuggestionsProps) {
  const [expanded, setExpanded] = useState(!shopping)
  const suggestions = useMemo(() => {
    if (items.length === 0 || relationships.length === 0) return []

    const currentItems = new Map<string, string[]>()
    for (const item of items) {
      if (item.isTombstone) continue
      const key = normalizeItemName(item.name)
      const matches = currentItems.get(key) ?? []
      matches.push(item.name)
      currentItems.set(key, matches)
    }

    const suggestionMap = new Map<string, { strength: number, relatedItems: Set<string> }>()
    for (const { item1, item2, strength } of relationships) {
      const first = currentItems.get(item1)
      const second = currentItems.get(item2)
      // A pair suggests something only when exactly one end is on the list.
      const matches = first ?? second
      if (!matches || (first && second)) continue

      const name = first ? item2 : item1
      const suggestion = suggestionMap.get(name) ?? { strength: 0, relatedItems: new Set<string>() }
      suggestion.strength += strength * matches.length
      for (const match of matches) suggestion.relatedItems.add(match)
      suggestionMap.set(name, suggestion)
    }

    const suggestionArray: Suggestion[] = Array.from(suggestionMap.entries())
      .sort(([, a], [, b]) => b.strength - a.strength)
      .slice(0, 5)
      .map(([itemName, data]) => ({
        itemName: capitalizeWords(itemName),
        strength: data.strength,
        reason: generateReason(data.relatedItems.size, Array.from(data.relatedItems))
      }))

    return suggestionArray
  }, [items, relationships])

  if (suggestions.length === 0) return null

  return (
    <section aria-label="Smart suggestions" className="rounded-lg border border-citrus/25 bg-linear-to-r from-citrus/10 to-card px-2">
      <div className="flex items-center">
        <Button variant="ghost" className="h-11 flex-1 justify-start px-2 text-citrus hover:bg-citrus/10 hover:text-citrus"
          aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          <Sparkle className="text-citrus" weight="fill" aria-hidden="true" />
          Suggestions ({suggestions.length})
          <CaretDown className={expanded ? 'rotate-180' : ''} aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="icon" className="size-11"
          aria-label="Dismiss suggestions for this trip" title="Dismiss for this trip" onClick={onDismiss}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {expanded && suggestions.map(suggestion => (
        <div key={suggestion.itemName} className="flex items-center justify-between gap-3 border-t border-citrus/15 py-1.5 pl-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold wrap-anywhere">{suggestion.itemName}</p>
            <p className="text-xs text-muted-foreground truncate">{suggestion.reason}</p>
          </div>
          <Button variant="outline" className="h-11" aria-label={`Add ${suggestion.itemName}`}
            onClick={() => onAddItem(suggestion.itemName)}>
            <Plus aria-hidden="true" /> Add
          </Button>
        </div>
      ))}
    </section>
  )
}

function capitalizeWords(str: string): string {
  return str
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

function generateReason(count: number, relatedItems: string[]): string {
  if (count === 1) {
    return `Often bought with ${relatedItems[0]}`
  } else if (count === 2) {
    return `Often bought with ${relatedItems[0]} and ${relatedItems[1]}`
  } else {
    return `Often bought with ${relatedItems[0]} and ${count - 1} other${count > 2 ? 's' : ''}`
  }
}
