import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Section } from '@/lib/types'
import { expandSections, findSectionsWithNewItems } from '@/lib/section-visibility'
import { useLocalStorage } from './use-local-storage'

export function useSections(organized: Section[], hasLearnedOrder: boolean) {
  const [names, setNames] = useLocalStorage<Record<string, string>>('section-custom-names', {})
  const [order, setOrder] = useLocalStorage<string[]>('section-order', [])
  const [collapsedSections, setCollapsedSections] = useLocalStorage<Record<string, boolean>>('collapsed-sections', {})
  const [isOrganizeMode, setIsOrganizeMode] = useState(false)
  const [filteredSection, setFilteredSection] = useState<string | null>(null)

  // A legacy build stored a single section automatically. It cannot have
  // been reordered, so allow learning to keep determining the order.
  const hasManualOrder = (order?.length ?? 0) > 1
  const namedSections = useMemo(() => organized.map(section => ({
    ...section, customName: names?.[section.id]
  })), [organized, names])

  const sections = useMemo(() => {
    if (!hasManualOrder) return namedSections
    const ranks = new Map(order?.map((id, index) => [id, index]))
    return [...namedSections].sort((a, b) =>
      (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size)
    )
  }, [hasManualOrder, namedSections, order])

  const visibleSections = useMemo(() => {
    if (isOrganizeMode || !filteredSection) return sections
    return sections.filter(section => section.id === filteredSection)
  }, [sections, filteredSection, isOrganizeMode])

  useEffect(() => {
    if (sections.length === 0) setIsOrganizeMode(false)
    if (filteredSection && visibleSections.length === 0) setFilteredSection(null)
  }, [sections.length, visibleSections.length, filteredSection])

  // Keep the saved layout on mount, then reopen collapsed sections for new
  // requests, including the first addition after clearing an entire list.
  const previousIds = useRef<Set<string> | null>(null)
  useEffect(() => {
    const previous = previousIds.current
    previousIds.current = new Set(organized.flatMap(section => section.items.map(item => item.id)))
    if (!previous) return
    const added = findSectionsWithNewItems(organized, previous)
    if (added.length) {
      const ids = added.map(section => section.id)
      setCollapsedSections(current => expandSections(current, ids) ?? current ?? {})
    }
  }, [organized, setCollapsedSections])

  // A moved item should be revealed just like a new one. Let the next
  // organization determine its destination, including learned placement.
  const revealAfterMove = useCallback((id: string) => {
    previousIds.current?.delete(id)
    setFilteredSection(null)
  }, [])

  const collapseIfLastUnchecked = useCallback((itemId: string) => {
    const section = organized.find(s => s.items.some(item => item.id === itemId && !item.checked))
    if (section && section.items.every(item => item.checked || item.id === itemId)) {
      setCollapsedSections(current => ({ ...current, [section.id]: true }))
    }
  }, [organized, setCollapsedSections])

  const toggleCollapse = useCallback((id: string) => {
    setCollapsedSections(current => ({ ...current, [id]: !current?.[id] }))
  }, [setCollapsedSections])

  const renameSection = useCallback((id: string, name: string) => {
    setNames(current => ({ ...current, [id]: name }))
  }, [setNames])

  const reorderSections = useCallback((next: Section[]) => {
    setOrder(next.map(section => section.id))
  }, [setOrder])

  const moveSection = useCallback((index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= sections.length) return
    const next = [...sections]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    reorderSections(next)
    toast(`${moved.customName || moved.name} moved to position ${target + 1} of ${next.length}`)
  }, [sections, reorderSections])

  const reorganizeList = () => {
    setOrder([])
    toast.success(hasLearnedOrder ? 'Using learned order' : 'Using automatic order')
  }

  const toggleOrganizeMode = () => {
    setFilteredSection(null)
    setIsOrganizeMode(current => !current)
  }

  return {
    sections, visibleSections, filteredSection, setFilteredSection, isOrganizeMode,
    toggleOrganizeMode, collapsedSections, toggleCollapse, revealAfterMove, collapseIfLastUnchecked,
    renameSection, reorderSections, moveSection, reorganizeList, hasManualOrder, hasLearnedOrder,
  }
}
