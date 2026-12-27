import { useState, useEffect, useLayoutEffect, useRef, memo, lazy, Suspense, type ComponentProps } from 'react'
import { useLocalStorage } from '@/hooks/use-local-storage'
import { usePWAState } from '@/hooks/use-pwa-state'
import { usePWAInstall } from '@/hooks/use-pwa-install'
import { useShoppingList } from '@/hooks/use-shopping-list'
import { useShoppingVoice } from '@/hooks/use-shopping-voice'
import type { SavedRecipe } from '@/lib/types'
import { BulkAddDialog } from '@/components/BulkAddDialog'
import { GrocerySection } from '@/components/GrocerySection'
import { StatsCard } from '@/components/StatsCard'
import { SmartSuggestions } from '@/components/SmartSuggestions'
import { AppHeader } from '@/components/AppHeader'
import { ItemInputBar } from '@/components/ItemInputBar'

// Lazy-loaded dialogs — excluded from the initial JS bundle
const UnifiedScanDialog = lazy(() => import('@/components/UnifiedScanDialog').then(m => ({ default: m.UnifiedScanDialog })))
const RecipeDialog = lazy(() => import('@/components/RecipeDialog').then(m => ({ default: m.RecipeDialog })))
const FavoritesDialog = lazy(() => import('@/components/FavoritesDialog').then(m => ({ default: m.FavoritesDialog })))
const LearningTipDialog = lazy(() => import('@/components/LearningTipDialog').then(m => ({ default: m.LearningTipDialog })))
const BrandTrainingDialog = lazy(() => import('@/components/BrandTrainingDialog').then(m => ({ default: m.BrandTrainingDialog })))
const StatsView = lazy(() => import('@/components/StatsView').then(m => ({ default: m.StatsView })))
const GoogleSheetsSettings = lazy(() => import('@/components/GoogleSheetsSettings').then(m => ({ default: m.GoogleSheetsSettings })))
const DiagnosticsPanel = lazy(() => import('@/components/DiagnosticsPanel').then(m => ({ default: m.DiagnosticsPanel })))
const InstallBanner = lazy(() => import('@/components/InstallBanner').then(m => ({ default: m.InstallBanner })))
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Lightbulb, Camera, CheckCircle } from '@phosphor-icons/react'
import { toast, Toaster } from 'sonner'
import { motion, AnimatePresence, Reorder, useDragControls, useReducedMotion } from 'framer-motion'

const SectionItem = memo(function SectionItem(props: ComponentProps<typeof GrocerySection>) {
  const controls = useDragControls()
  return (
    <Reorder.Item value={props.section} className="list-none" dragListener={false} dragControls={controls}>
      <GrocerySection {...props} dragControls={controls} />
    </Reorder.Item>
  )
})

function App() {
  const shouldReduceMotion = useReducedMotion()
  const list = useShoppingList()
  const { items, relationships, trips, learnedBrands, layout, googleSheetsSync,
    addEntries, addItem, clearCompleted, clearAll, progress, unresolvedItems,
    showClearConfirm, setShowClearConfirm, suggestionsDismissed, setSuggestionsDismissed } = list
  const { sections, visibleSections, isOrganizeMode, filteredSection, setFilteredSection } = layout
  const { syncState } = googleSheetsSync
  const [favorites, setFavorites] = useLocalStorage<SavedRecipe[]>('recipe-favorites', [])
  const [isScanOpen, setIsScanOpen] = useState(false)
  const [isBulkTextOpen, setIsBulkTextOpen] = useState(false)
  // Mount the recipe editor on first use. Keep a dismissed draft until it
  // is submitted, as the user may return to paste additional ingredients.
  const [isRecipeOpen, setIsRecipeOpen] = useState<boolean>()
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false)
  const [isBrandTrainingOpen, setIsBrandTrainingOpen] = useState(false)
  const [showLearningTip, setShowLearningTip] = useState(false)
  const [showStats, setShowStats] = useState(false)
  const [isSyncOpen, setIsSyncOpen] = useState(false)
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false)
  const pwaInstall = usePWAInstall()
  const [showSuggestions, setShowSuggestions] = useLocalStorage<boolean>('show-suggestions', true)
  const [showConfidenceIndicators, setShowConfidenceIndicators] = useLocalStorage<boolean>('show-confidence-indicators', true)
  const [showLearningProgressNearSearch, setShowLearningProgressNearSearch] = useState(false)
  const [isSearchSectionVisible, setIsSearchSectionVisible] = useState(true)
  const searchSectionRef = useRef<HTMLDivElement | null>(null)
  const headerRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLDivElement | null>(null)
  const { isOnline, serviceWorkerReady, pwaStatusLabel } = usePWAState()

  const { isListening, isSupported, toggleListening } = useShoppingVoice(
    list,
    () => setShowStats(true),
    () => setIsFavoritesOpen(true)
  )

  useEffect(() => {
    // A "Get pairing code" return mints a code and drops the user back on the list.
    // The code only renders inside the settings sheet, so open it for them:
    // otherwise the ten-minute clock runs on a code nobody saw.
    if (googleSheetsSync.pairingCode) setIsSyncOpen(true)
  }, [googleSheetsSync.pairingCode])

  const hasLearningData = trips.length >= 1
  const shopping = unresolvedItems < items.length
  const hasSufficientDataForSuggestions = relationships.length >= 3 && items.length > 0
  const tripComplete = items.length > 0 && unresolvedItems === 0

  useEffect(() => {
    const target = searchSectionRef.current
    if (!target) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsSearchSectionVisible(entry.isIntersecting)
      },
      { threshold: 0.1 }
    )

    observer.observe(target)

    return () => {
      observer.disconnect()
    }
  }, [showStats])

  useEffect(() => {
    if (showLearningProgressNearSearch && !isSearchSectionVisible) {
      setShowLearningProgressNearSearch(false)
    }
  }, [showLearningProgressNearSearch, isSearchSectionVisible])

  // The composer pins directly below the header, and the header grows (progress
  // bar, wrap, safe-area inset), so the offset has to be measured rather than
  // hard-coded. Same measurement feeds scroll-padding so focus/anchor scrolling
  // never parks a row behind the pinned bars.
  // useLayoutEffect, not useEffect: on a scroll-restored reload the composer
  // would otherwise paint one frame at top: 0, on top of the header.
  useLayoutEffect(() => {
    const header = headerRef.current
    if (!header || typeof ResizeObserver === 'undefined') return

    const root = document.documentElement
    const pinComposer = window.matchMedia('(min-height: 501px)')
    const syncPinnedOffsets = () => {
      const headerHeight = header.offsetHeight
      const composerHeight = pinComposer.matches ? (composerRef.current?.offsetHeight ?? 0) : 0
      root.style.setProperty('--app-header-height', `${headerHeight}px`)
      root.style.setProperty('--app-sticky-stack-height', `${headerHeight + composerHeight}px`)
    }

    syncPinnedOffsets()
    const observer = new ResizeObserver(syncPinnedOffsets)
    observer.observe(header)
    if (composerRef.current) observer.observe(composerRef.current)

    window.addEventListener('resize', syncPinnedOffsets)

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncPinnedOffsets)
      root.style.removeProperty('--app-header-height')
      root.style.removeProperty('--app-sticky-stack-height')
    }
  }, [showStats])

  const handleRecipeItems = (
    ingredients: Array<{ name: string; quantity: number; unit?: string }>,
    saveOptions?: { save: boolean; name: string; url?: string; servings: number }
  ) => {
    addEntries(ingredients)

    if (saveOptions?.save) {
      const newFavorite: SavedRecipe = {
        id: `fav-${Date.now()}-${Math.random()}`,
        name: saveOptions.name,
        servings: saveOptions.servings,
        url: saveOptions.url,
        ingredients: ingredients,
        createdAt: Date.now(),
        useCount: 0
      }
      setFavorites(currentFavorites => [...(currentFavorites ?? []), newFavorite])
      toast.success(`Saved "${saveOptions.name}" to favorites!`)
    }
  }

  const handleSelectFavorite = (recipe: SavedRecipe) => {
    addEntries(recipe.ingredients)

    setFavorites(currentFavorites =>
      (currentFavorites ?? []).map(fav =>
        fav.id === recipe.id
          ? { ...fav, useCount: fav.useCount + 1, lastUsed: Date.now() }
          : fav
      )
    )
  }

  const handleDeleteFavorite = (id: string) => {
    setFavorites(currentFavorites =>
      (currentFavorites ?? []).filter(fav => fav.id !== id)
    )
  }

  const shellTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.42, ease: [0.16, 1, 0.3, 1] as const }

  const feedbackTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const }

  return showStats ? (
    <div className="min-h-dvh bg-background">
      <Toaster position="bottom-center" theme="system" />
      <Suspense fallback={<div className="flex items-center justify-center py-20 text-muted-foreground text-sm">Loading…</div>}>
        <StatsView onBack={() => setShowStats(false)} />
      </Suspense>
    </div>
  ) : (
    <>
      {/* pb-safe clears the iPhone home indicator below the last row; env() is 0
          on desktop, so the previous spacing is untouched there. */}
      <main className="mx-auto max-w-3xl bg-background pb-safe px-safe">
      <a href="#shopping-list" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:z-50 focus:bg-background focus:p-3">Skip to shopping list</a>
      <Toaster position="bottom-center" theme="system" />
      
      {pwaInstall.canInstall && (
        <Suspense fallback={null}>
          <InstallBanner {...pwaInstall} />
        </Suspense>
      )}

      {/*
        The pin lives here, not in AppHeader: a sticky box can only travel inside
        its containing block, and the animation wrapper used to be exactly as
        tall as the header, so it had zero travel. This div is a direct child of
        the page-height column, and the blur animation keeps running one level
        down where a `filter` can no longer break positioning.
      */}
      <div ref={headerRef} className="sticky top-0 z-30">
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: -10, filter: 'blur(10px)' }}
          animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={shellTransition}
        >
          <AppHeader
            isOnline={isOnline}
            serviceWorkerReady={serviceWorkerReady}
            pwaStatusLabel={pwaStatusLabel}
            onSettingsClick={() => setIsDiagnosticsOpen(true)}
            pwaInstall={pwaInstall}
            totalItems={items.length}
            unresolvedItems={unresolvedItems}
            progress={progress}
            canToggleLearningProgress={trips.length > 0}
            learningProgressVisible={showLearningProgressNearSearch}
            onToggleLearningProgress={() => {
              if (!isSearchSectionVisible) {
                window.scrollTo({ top: 0 })
                setIsSearchSectionVisible(true)
              }
              setShowLearningProgressNearSearch(current => !current)
            }}
            onSyncClick={() => setIsSyncOpen(true)}
            pendingWrites={syncState.pendingWrites}
            needsReconnect={googleSheetsSync.needsReconnect || googleSheetsSync.relayNeedsAuth}
            googleSheetsSyncStatus={syncState?.status}
            googleSheetsLastSync={syncState?.lastSyncAt}
          />
        </motion.div>
      </div>

      {/* The marker scrolls with the list even when the composer is pinned. */}
      <div ref={searchSectionRef} aria-hidden="true" className="h-px w-full" />

      {/*
        A sticky box can only travel inside its containing block, so the composer
        has to sit directly in this page-height column. Keep it within reach on long lists.
      */}
      <div
        ref={composerRef}
        className="[@media(min-height:501px)]:sticky z-20 bg-background/95 backdrop-blur-sm px-3 sm:px-5 py-2"
        style={{ top: 'var(--app-header-height, 0px)' }}
      >
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 12, filter: 'blur(12px)' }}
          animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={shellTransition}
        >
          <ItemInputBar
            onAddItem={addItem}
            isListening={isListening}
            isSupported={isSupported}
            onVoiceToggle={toggleListening}
            onRecipeClick={() => setIsRecipeOpen(true)}
            onScanClick={() => setIsScanOpen(true)}
            onBulkAddClick={() => setIsBulkTextOpen(true)}
            onClearCompleted={clearCompleted}
            onReorganize={layout.reorganizeList}
            hasManualOrder={layout.hasManualOrder}
            hasLearnedOrder={layout.hasLearnedOrder}
            onClearAll={clearAll}
            onToggleOrganizeMode={layout.toggleOrganizeMode}
            hasCheckedItems={shopping}
            hasItems={items.length > 0}
            isOrganizeMode={isOrganizeMode}
          />
        </motion.div>
      </div>

      {/*
        Learning progress and the active-filter banner belong to the list
        flow, so they stay out of the pinned composer.
      */}
      <div className="w-full mx-auto px-4 sm:px-5 space-y-1 coarse:space-y-0.5">
        <AnimatePresence initial={false}>
          {showLearningProgressNearSearch && isSearchSectionVisible && (
            <motion.div
              key="floating-learning-progress"
              initial={shouldReduceMotion ? false : { opacity: 0, y: -8, filter: 'blur(8px)' }}
              animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={shouldReduceMotion ? undefined : { opacity: 0, y: -6, filter: 'blur(6px)' }}
              transition={feedbackTransition}
              className="pt-1"
            >
              <StatsCard tripCount={trips.length} />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {filteredSection && (
            <motion.div
              key="filtered-section-banner"
              initial={shouldReduceMotion ? false : { opacity: 0, y: -8, filter: 'blur(8px)' }}
              animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={shouldReduceMotion ? undefined : { opacity: 0, y: -8, filter: 'blur(8px)' }}
              transition={feedbackTransition}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent bg-accent/10 px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <Badge variant="secondary" className="bg-accent text-accent-foreground">
                  Filtered View
                </Badge>
                <span className="text-sm font-medium text-muted-foreground">
                  Showing {visibleSections.length} of {sections.length} sections
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setFilteredSection(null)}
                className="text-xs"
              >
                Clear Filter
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div id="shopping-list" tabIndex={-1} className="px-3 sm:px-5 pb-4 focus-visible:outline-2 focus-visible:outline-ring">
        <AnimatePresence mode="wait" initial={false}>
          {items.length === 0 ? (
            <motion.div
              key="empty-state"
              initial={shouldReduceMotion ? false : { opacity: 0, y: 18, scale: 0.985, filter: 'blur(12px)' }}
              animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
              exit={shouldReduceMotion ? undefined : { opacity: 0, y: -12, scale: 0.985, filter: 'blur(8px)' }}
              transition={shellTransition}
              className="text-center py-[clamp(1.25rem,6vh,4.5rem)] space-y-3"
            >
              <img src="/market-basket.svg" alt="" width="220" height="148"
                className="mx-auto mb-5 h-auto w-44 sm:w-52 [@media(max-height:500px)]:hidden" />
              <h2 className="text-2xl tracking-tight font-bold text-brand-ink">Start your shopping list</h2>
              <p className="mx-auto max-w-xs text-[15px] leading-relaxed text-muted-foreground">
                Check off items as you pick them up so Breadcrumb can learn your route.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <Button onClick={() => setIsScanOpen(true)} className="h-11">
                  <Camera aria-hidden="true" /> Scan a list
                </Button>
                <Button variant="ghost" onClick={() => setShowLearningTip(true)} className="h-11">
                  <Lightbulb weight="duotone" className="size-5 text-citrus" aria-hidden="true" /> How it works
                </Button>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="list-state"
              initial={shouldReduceMotion ? false : { opacity: 0, y: 14, filter: 'blur(10px)' }}
              animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={shouldReduceMotion ? undefined : { opacity: 0, y: -10, filter: 'blur(8px)' }}
              transition={shellTransition}
              className="space-y-2"
            >
              {tripComplete && !isOrganizeMode && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/25 bg-linear-to-r from-secondary to-card p-3">
                  <div className="flex-1 min-w-40">
                    <h2 className="flex items-center gap-2 font-bold"><CheckCircle weight="fill" className="text-primary" aria-hidden="true" /> All picked up</h2>
                    <p className="text-sm text-muted-foreground">
                      {items.filter(item => item.checkedAt).length >= 2
                        ? 'Save your pickup order and clear the list.'
                        : 'Clear the list. Route learning needs at least two pickups.'}
                    </p>
                  </div>
                  <Button className="h-11" onClick={clearCompleted}>Finish trip</Button>
                </div>
              )}
              {!isOrganizeMode && !tripComplete && hasSufficientDataForSuggestions && showSuggestions && !suggestionsDismissed && (
                <SmartSuggestions
                  key={shopping ? 'shopping' : 'planning'}
                  items={items}
                  relationships={relationships}
                  onAddItem={addItem}
                  onDismiss={() => setSuggestionsDismissed(true)}
                  shopping={shopping}
                />
              )}
              
              <Reorder.Group
                axis="y"
                values={visibleSections}
                onReorder={layout.reorderSections}
                className="space-y-2"
              >
                {visibleSections.map((section, index) => (
                  <SectionItem
                    key={section.id}
                    section={section}
                    position={index}
                    sectionCount={visibleSections.length}
                    onMove={layout.moveSection}
                    onToggle={list.toggleItem}
                    onDelete={list.deleteItem}
                    onEdit={list.editItem}
                    onAdjustQuantity={list.adjustQuantity}
                    onCategoryChange={list.changeCategory}
                    onRenameSection={layout.renameSection}
                    showConfidence={hasLearningData && (showConfidenceIndicators ?? true)}
                    isCollapsed={layout.collapsedSections?.[section.id] ?? false}
                    onToggleCollapse={layout.toggleCollapse}
                    isOrganizeMode={isOrganizeMode}
                    learnedBrands={learnedBrands}
                  />
                ))}
              </Reorder.Group>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      </main>

      <Suspense fallback={null}>
        {isScanOpen && (
          <UnifiedScanDialog
            open
            onClose={() => setIsScanOpen(false)}
            onProductScanned={addItem}
            onItemsExtracted={addEntries}
          />
        )}

        {isRecipeOpen !== undefined && (
          <RecipeDialog
            open={isRecipeOpen}
            onClose={() => setIsRecipeOpen(false)}
            onRecipeParsed={handleRecipeItems}
          />
        )}

        {isFavoritesOpen && (
          <FavoritesDialog
            open
            onClose={() => setIsFavoritesOpen(false)}
            favorites={favorites ?? []}
            onSelectFavorite={handleSelectFavorite}
            onDeleteFavorite={handleDeleteFavorite}
          />
        )}

        {isBrandTrainingOpen && (
          <BrandTrainingDialog
            open
            onClose={() => setIsBrandTrainingOpen(false)}
            learnedBrands={learnedBrands}
            onAddBrand={list.addBrand}
            onDeleteBrand={list.deleteBrand}
            onUpdateBrand={list.updateBrand}
          />
        )}

        {showLearningTip && (
          <LearningTipDialog
            open
            onClose={() => setShowLearningTip(false)}
          />
        )}

        {isDiagnosticsOpen && (
          <DiagnosticsPanel
            open
            onClose={() => setIsDiagnosticsOpen(false)}
            showSuggestions={showSuggestions ?? true}
            onToggleSuggestions={value => {
              setSuggestionsDismissed(false)
              setShowSuggestions(value)
            }}
            showConfidenceIndicators={showConfidenceIndicators ?? true}
            onToggleConfidenceIndicators={setShowConfidenceIndicators}
            hasLearningData={trips.length > 0 || relationships.length > 0 || learnedBrands.length > 0}
            onClearLearningData={list.clearLearningData}
            favoriteCount={(favorites ?? []).length}
            onOpenFavorites={() => setIsFavoritesOpen(true)}
            learnedBrandCount={learnedBrands.length}
            onOpenBrandTraining={() => setIsBrandTrainingOpen(true)}
            onOpenStats={() => setShowStats(true)}
            onOpenLearningTip={() => setShowLearningTip(true)}
            onOpenSync={() => setIsSyncOpen(true)}
          />
        )}

        {isSyncOpen && (
          <GoogleSheetsSettings
            onClose={() => setIsSyncOpen(false)}
            isOnline={isOnline}
            sheetId={googleSheetsSync.config?.sheetId ?? ''}
            setSheetId={(id) => googleSheetsSync.setConfig({ sheetId: id })}
            syncState={googleSheetsSync.syncState}
            onConnect={googleSheetsSync.connect}
            onReconnect={googleSheetsSync.reconnect}
            needsReconnect={googleSheetsSync.needsReconnect}
            sessionActive={googleSheetsSync.isSignedIn}
            relayActive={googleSheetsSync.usingRelay}
            relayNeedsAuth={googleSheetsSync.relayNeedsAuth}
            onRelayLogin={googleSheetsSync.relayLogin}
            isPaired={googleSheetsSync.isPaired}
            pairingCode={googleSheetsSync.pairingCode}
            pairingExpiresAt={googleSheetsSync.pairingExpiresAt}
            pairingError={googleSheetsSync.pairingError}
            onStartPairing={googleSheetsSync.startPairing}
            onSubmitPairingCode={googleSheetsSync.submitPairingCode}
            onDismissPairingCode={googleSheetsSync.dismissPairingCode}
            onUnpair={googleSheetsSync.unpair}
            onDisconnect={googleSheetsSync.disconnect}
            onSyncNow={googleSheetsSync.syncNow}
            userEmail={googleSheetsSync.userEmail}
            lastSyncTime={googleSheetsSync.lastSyncTime}
          />
        )}
      </Suspense>

      <BulkAddDialog open={isBulkTextOpen} onOpenChange={setIsBulkTextOpen} onAdd={addEntries} />

      <AlertDialog open={showClearConfirm} onOpenChange={setShowClearConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear entire list?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove all items, including anything you still need? This action skips trip recording.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={list.confirmClear}>Clear all items</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export default App
