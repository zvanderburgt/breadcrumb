import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { BrandLearningSystem } from '@/lib/brand-learning'
import { isStoreCategory } from '@/lib/category-mapper'
import { prepareItemForMutation } from '@/lib/item-mutations'
import { GroceryLearningAlgorithm } from '@/lib/learning-algorithm'
import { mergeAdditions, prepareAdditions } from '@/lib/list-additions'
import type { GroceryItem, ItemRelationship, LearnedBrand, SavedRecipe, ShoppingTrip, StoreCategory } from '@/lib/types'
import { normalizeItemKey, parseItemWithQuantity, sanitizeInput, toTitleCase } from '@/lib/utils'
import { useGoogleSheetsSync } from './use-google-sheets-sync'
import { useLocalStorage } from './use-local-storage'
import { useSections } from './use-sections'

const EMPTY_ITEMS: GroceryItem[] = []
const EMPTY_BRANDS: LearnedBrand[] = []
const EMPTY_TRIPS: ShoppingTrip[] = []
const EMPTY_RELATIONSHIPS: ItemRelationship[] = []

export function useShoppingList() {
  const [rawItems, setItems] = useLocalStorage<GroceryItem[]>('grocery-items', [])
  const [rawRelationships, setRelationships] = useLocalStorage<ItemRelationship[]>('item-relationships', [])
  const [rawTrips, setTrips] = useLocalStorage<ShoppingTrip[]>('shopping-trips', [])
  const [rawBrands, setLearnedBrands] = useLocalStorage<LearnedBrand[]>('learned-brands', [])
  const [hints, setHints] = useLocalStorage<Record<string, StoreCategory>>('item-category-hints', {})
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false)

  // Sync needs the raw list to handle legacy tombstones. Only live rows
  // participate in the shopping UI and in trip learning.
  const googleSheetsSync = useGoogleSheetsSync({
    localItems: rawItems ?? EMPTY_ITEMS,
    onItemsChange: setItems,
    autoSync: true,
    syncInterval: 60000,
  })
  const { createDeletionTombstone, deleteItemsPermanently, restoreItems } = googleSheetsSync
  const userId = googleSheetsSync.userEmail || 'local'
  const items = useMemo(() => (rawItems ?? []).filter(item => !item.isTombstone), [rawItems])
  const relationships = rawRelationships ?? EMPTY_RELATIONSHIPS
  const trips = rawTrips ?? EMPTY_TRIPS
  const learnedBrands = rawBrands ?? EMPTY_BRANDS
  const completed = useMemo(() => items.filter(item => item.checked), [items])
  const algorithm = useMemo(() => new GroceryLearningAlgorithm(relationships, trips), [relationships, trips])
  const brandLearning = useMemo(() => new BrandLearningSystem(learnedBrands), [learnedBrands])
  const organized = useMemo(() =>
    algorithm.organizeList(items, learnedBrands, hints), [algorithm, items, learnedBrands, hints])
  const layout = useSections(organized, trips.length >= 2)
  const { setFilteredSection, collapseIfLastUnchecked, revealAfterMove } = layout

  const saveCompletedTrip = useCallback(() => {
    if (!algorithm.recordCheckoff(completed)) return false
    const data = algorithm.exportData()
    setRelationships(data.relationships)
    setTrips(data.trips)

    // Only a newly recorded trip counts as evidence. Sync, changing a
    // quantity or reordering sections must never increase brand confidence.
    for (const section of organized) {
      if (section.id !== 'other' && isStoreCategory(section.id)) {
        brandLearning.learnFromPattern(section.items.filter(item => item.checked && item.checkedAt), section.id)
      }
    }
    setLearnedBrands(brandLearning.exportData())
    return true
  }, [algorithm, completed, organized, brandLearning, setLearnedBrands, setRelationships, setTrips])

  // Evaluate stale completed lists on load and on list changes. Changing
  // learning preferences alone (especially clearing history) must not save.
  const lastEvaluated = useRef<GroceryItem[] | null>(null)
  useEffect(() => {
    if (items === lastEvaluated.current) return
    lastEvaluated.current = items
    if (!items.length) setSuggestionsDismissed(false)
    if (completed.length < 2 || completed.length !== items.length) return
    const lastCheck = completed.reduce((last, item) => Math.max(last, item.checkedAt ?? 0), 0)
    if (Date.now() - lastCheck > 300000) saveCompletedTrip()
  }, [items, completed, saveCompletedTrip])

  const addEntries = useCallback((entries: SavedRecipe['ingredients']) => {
    const additions = prepareAdditions(entries, userId, hints)
    if (!additions.length) return false
    setItems(current => mergeAdditions(current ?? [], additions, userId))
    setFilteredSection(null)
    return true
  }, [userId, hints, setItems, setFilteredSection])

  const addItem = useCallback((name: string) =>
    addEntries([parseItemWithQuantity(sanitizeInput(name))]), [addEntries])

  const updateItem = useCallback((id: string, change: (item: GroceryItem) => Partial<GroceryItem>) => {
    setItems(current => (current ?? []).map(item =>
      item.id === id ? prepareItemForMutation(item, userId, change(item)) : item
    ))
  }, [setItems, userId])

  const toggleItem = useCallback((id: string) => {
    collapseIfLastUnchecked(id)
    updateItem(id, item => ({ checked: !item.checked }))
  }, [collapseIfLastUnchecked, updateItem])

  const deleteItem = useCallback((id: string) => {
    const deleted = items.find(item => item.id === id)
    if (!deleted) return
    createDeletionTombstone(id)
    toast(`Removed ${deleted.name}`, {
      action: { label: 'Undo', onClick: () => restoreItems([deleted]) },
    })
  }, [items, createDeletionTombstone, restoreItems])

  const editItem = useCallback((id: string, name: string) => {
    const cleaned = sanitizeInput(name)
    if (cleaned) updateItem(id, () => ({ name: toTitleCase(cleaned) }))
  }, [updateItem])

  const adjustQuantity = useCallback((id: string, delta: number) => {
    updateItem(id, item => ({ quantity: Math.max(1, (item.quantity ?? 1) + delta) }))
  }, [updateItem])

  const setQuantity = useCallback((id: string, quantity: number) => {
    updateItem(id, () => ({ quantity }))
  }, [updateItem])

  const changeCategory = useCallback((id: string, category?: StoreCategory) => {
    const item = items.find(item => item.id === id)
    if (!item) return
    updateItem(id, () => ({ category }))
    revealAfterMove(item.id)
    const key = normalizeItemKey(item.name)
    setHints(current => {
      const next = { ...current }
      if (category) next[key] = category
      else delete next[key]
      return next
    })
    if (category && category !== item.category) {
      brandLearning.learnManualCorrection(item.name, category)
      setLearnedBrands(brandLearning.exportData())
    }
  }, [items, updateItem, revealAfterMove, setHints, brandLearning, setLearnedBrands])

  const clearCompleted = () => {
    if (!completed.length) {
      toast.error('No completed items to clear')
      return
    }
    const recorded = saveCompletedTrip()
    deleteItemsPermanently(completed.map(item => item.id))
    const message = `Cleared ${completed.length} ${completed.length === 1 ? 'item' : 'items'}`
    toast(recorded ? `Trip saved · ${message}` : message, {
      action: { label: 'Restore items', onClick: () => restoreItems(completed) },
    })
    setSuggestionsDismissed(false)
    setFilteredSection(null)
  }

  const clearAll = () => {
    if (items.length) setShowClearConfirm(true)
  }

  const confirmClear = () => {
    deleteItemsPermanently(items.map(item => item.id))
    setShowClearConfirm(false)
    toast(`Cleared ${items.length} items`, {
      action: { label: 'Undo', onClick: () => restoreItems(items) },
    })
  }

  const clearLearningData = () => {
    setRelationships([])
    setTrips([])
    setLearnedBrands([])
    toast.success('Learning data cleared')
  }

  const addBrand = (brand: string, category: StoreCategory) => {
    brandLearning.addManualBrand(brand, category)
    setLearnedBrands(brandLearning.exportData())
  }

  const updateBrand = (brand: string, category: StoreCategory) => {
    brandLearning.updateBrandCategory(brand, category)
    setLearnedBrands(brandLearning.exportData())
  }

  const deleteBrand = (brand: string) => {
    const removed = brandLearning.deleteBrand(brand)
    if (removed) setLearnedBrands(brandLearning.exportData())
    return removed
  }

  return {
    items, relationships, trips, learnedBrands, layout, googleSheetsSync,
    unresolvedItems: items.length - completed.length,
    progress: items.length ? Math.round(completed.length / items.length * 100) : 0,
    suggestionsDismissed, setSuggestionsDismissed, showClearConfirm, setShowClearConfirm,
    addItem, addEntries, toggleItem, deleteItem, editItem, adjustQuantity, setQuantity, changeCategory,
    clearAll, confirmClear, clearCompleted, clearLearningData, addBrand, updateBrand, deleteBrand,
  }
}
