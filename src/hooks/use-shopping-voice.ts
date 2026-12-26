import { toast } from 'sonner'
import type { GroceryItem } from '@/lib/types'
import { normalizeItemKey } from '@/lib/utils'
import type { useShoppingList } from './use-shopping-list'
import { useVoiceCommands } from './use-voice-commands'
import { useVoiceInput } from './use-voice-input'

// A purchased row and a new request can have the same name. Match exact
// names first, then prefer the row the command can actually change.
function findVoiceItem(items: GroceryItem[], name: string, checked: boolean) {
  const query = normalizeItemKey(name)
  const matches = items.filter(item => {
    const key = normalizeItemKey(item.name)
    return key.includes(query) || query.includes(key)
  })
  const exact = matches.filter(item => normalizeItemKey(item.name) === query)
  const candidates = exact.length ? exact : matches
  return candidates.find(item => item.checked === checked) ?? candidates[0]
}

export function useShoppingVoice(
  list: ReturnType<typeof useShoppingList>,
  showStats: () => void,
  showFavorites: () => void
) {
  const { layout } = list
  const { handleTranscript } = useVoiceCommands({
    onCommand(command) {
      if ('itemName' in command) {
        const item = findVoiceItem(list.items, command.itemName, command.type === 'uncheck_item')
        if (!item) {
          toast.error(`Item "${command.itemName}" not found`)
          return
        }
        switch (command.type) {
          case 'check_item':
            if (item.checked) toast.info(`${item.name} is already checked`)
            else list.toggleItem(item.id)
            return
          case 'uncheck_item':
            if (!item.checked) toast.info(`${item.name} is not checked`)
            else list.toggleItem(item.id)
            return
          case 'increase_quantity': return list.adjustQuantity(item.id, command.amount)
          case 'decrease_quantity': return list.adjustQuantity(item.id, -command.amount)
          case 'set_quantity': return list.setQuantity(item.id, command.amount)
        }
      }

      switch (command.type) {
        case 'add_item': list.addItem(command.text); break
        case 'clear_completed': list.clearCompleted(); break
        case 'clear_all': list.clearAll(); break
        case 'show_all': layout.setFilteredSection(null); break
        case 'reorganize': layout.reorganizeList(); break
        case 'show_stats': showStats(); break
        case 'show_favorites': showFavorites(); break
        case 'show_section': {
          const query = normalizeItemKey(command.section)
          const section = layout.sections.find(candidate => {
            const name = normalizeItemKey(candidate.customName || candidate.name)
            return name.includes(query) || query.includes(name)
          })
          if (section) layout.setFilteredSection(section.id)
          else toast.error(`Section "${command.section}" not found`)
          break
        }
      }
    },
  })

  return useVoiceInput({
    continuous: true,
    onResult: text => {
      if (text.trim()) handleTranscript(text.trim())
    },
    onError: error => toast.error(error),
  })
}
