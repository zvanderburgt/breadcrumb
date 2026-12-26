import { normalizeItemKey } from './utils'

type CountedItem = { name: string; quantity: number }

// Preserve first appearance and spelling. OCR rows may already have been
// reviewed, so combine copies and leave the original rows untouched.
export function consolidateItems(items: CountedItem[]): CountedItem[] {
  const byName = new Map<string, CountedItem>()
  for (const item of items) {
    const key = normalizeItemKey(item.name)
    if (!key) continue
    const existing = byName.get(key)
    if (existing) existing.quantity += item.quantity
    else byName.set(key, { ...item })
  }
  return [...byName.values()]
}

function parseBulkLine(line: string): CountedItem {
  const text = line.trim().replace(/^(?:[-*+•]\s+|\d+[.)]\s+)/, '').trim()
  const prefix = text.match(/^(\d+)\s*x\s+(.+)$/i)
  if (prefix) return { name: prefix[2].trim(), quantity: Number(prefix[1]) }
  const suffix = text.match(/^(.+?)\s+x\s*(\d+)$/i)
  if (suffix) return { name: suffix[1].trim(), quantity: Number(suffix[2]) }
  const count = text.match(/^(\d+)\s+(?:(?:box(?:es)?|bags?|cans?|bottles?|jars?|packages?|packs?|containers?|items?)\s+(?:of\s+)?)?(.+)$/i)
  return count ? { name: count[2].trim(), quantity: Number(count[1]) } : { name: text, quantity: 1 }
}

export function parseBulkItems(text: string): CountedItem[] {
  return consolidateItems(text.split('\n').map(parseBulkLine))
}
