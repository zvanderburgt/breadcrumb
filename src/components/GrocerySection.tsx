import { useLayoutEffect, useRef, useState, memo } from 'react'
import { Section, StoreCategory, LearnedBrand } from '@/lib/types'
import { GroceryItemComponent } from './GroceryItemComponent'
import { RenameSectionDialog } from './RenameSectionDialog'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Button } from '@/components/ui/button'
import { Check, Lightbulb, Sparkle, Pencil, ArrowUp, ArrowDown, DotsSixVertical, CaretDown, Carrot, Cow, Fish, Egg, Snowflake, Bread, BowlFood, Jar, Wine, Popcorn, Package, Flask, Broom, SprayBottle, Basket } from '@phosphor-icons/react'
import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'framer-motion'

interface GrocerySectionProps {
  section: Section
  onToggle: (id: string) => void
  onDelete: (id: string) => void
  onEdit: (id: string, name: string) => void
  onAdjustQuantity: (id: string, delta: -1 | 1) => void
  onCategoryChange: (id: string, category?: StoreCategory) => void
  onRenameSection?: (sectionId: string, newName: string) => void
  showConfidence?: boolean
  isCollapsed?: boolean
  onToggleCollapse?: (sectionId: string) => void
  dragControls?: ReturnType<typeof useDragControls>
  isOrganizeMode?: boolean
  onMove?: (index: number, delta: -1 | 1) => void
  position?: number
  sectionCount?: number
  learnedBrands?: LearnedBrand[]
}

function SectionCategoryIcon({ sectionId, label }: { sectionId: string; label: string }) {
  const className = 'h-4.5 w-4.5 text-primary'

  switch (sectionId) {
    case 'produce':
      return <Carrot className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'meat':
      return <Cow className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'seafood':
      return <Fish className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'dairy':
      return <Egg className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'frozen':
      return <Snowflake className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'bakery':
      return <Bread className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'deli':
      return <BowlFood className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'pantry':
      return <Jar className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'beverages':
      return <Wine className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'snacks':
      return <Popcorn className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'canned':
      return <Package className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'condiments':
      return <Flask className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'household':
      return <Broom className={className} weight="duotone" aria-label={`${label} icon`} />
    case 'personal-care':
      return <SprayBottle className={className} weight="duotone" aria-label={`${label} icon`} />
    default:
      return <Basket className={className} weight="duotone" aria-label={`${label} icon`} />
  }
}

export const GrocerySection = memo(function GrocerySection({ 
  section, 
  onToggle, 
  onDelete, 
  onEdit,
  onAdjustQuantity,
  onCategoryChange,
  onRenameSection,
  showConfidence = true,
  isCollapsed = false,
  onToggleCollapse,
  dragControls,
  isOrganizeMode = false,
  onMove,
  position = 0,
  sectionCount = 1,
  learnedBrands,
}: GrocerySectionProps) {
  const shouldReduceMotion = useReducedMotion()
  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false)
  
  const toggleRef = useRef<HTMLButtonElement>(null)
  const itemsRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (isCollapsed && itemsRef.current?.contains(document.activeElement)) {
      toggleRef.current?.focus({ preventScroll: true })
    }
  }, [isCollapsed])

  const totalCount = section.items.length
  const uncheckedCount = section.items.filter(item => !item.checked).length
  
  const displayName = section.customName || section.name

  const handleRename = (newName: string) => {
    if (onRenameSection) {
      onRenameSection(section.id, newName)
    }
  }

  const cardTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.24, ease: [0.16, 1, 0.3, 1] as const }
  
  if (isOrganizeMode) {
    return (
      <>
        <div className="flex items-center rounded-lg border bg-card px-1 py-2 select-none">
          <div
            className="grid size-11 shrink-0 cursor-grab touch-none place-items-center text-muted-foreground active:cursor-grabbing"
            aria-label="Drag to reorder"
            onPointerDown={event => dragControls?.start(event)}
          >
            <DotsSixVertical className="size-5" weight="bold" />
          </div>
          <h2 className="min-w-0 flex-1 wrap-anywhere text-sm font-bold">{displayName}</h2>
          {onRenameSection && (
            <Button variant="ghost" size="icon" className="size-11" onClick={() => setIsRenameDialogOpen(true)}
              aria-label={`Rename section ${displayName}`} title="Rename section">
              <Pencil aria-hidden="true" />
            </Button>
          )}
          {onMove && ([-1, 1] as const).map(delta => {
            const disabled = position + delta < 0 || position + delta >= sectionCount
            const label = `Move ${displayName} ${delta < 0 ? 'up' : 'down'}`
            return (
              <Button key={delta} variant="ghost" size="icon"
                className="size-11 aria-disabled:opacity-30"
                aria-label={label} title={label} aria-disabled={disabled}
                onClick={() => !disabled && onMove(position, delta)}>
                {delta < 0 ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
              </Button>
            )
          })}
        </div>
        <RenameSectionDialog
          open={isRenameDialogOpen}
          onClose={() => setIsRenameDialogOpen(false)}
          currentName={displayName}
          onRename={handleRename}
        />
      </>
    )
  }

  return (
    <motion.div layout transition={cardTransition}>
      <Card className={`gap-1 py-2 border-border/60 ${section.isLearned ? 'bg-accent/5 border-accent/20' : 'bg-card/50'} group overflow-hidden`}>
        <CardHeader className={isCollapsed ? '' : 'pb-1'}>
          <div className="flex items-center gap-2 min-w-0">
            <Button
              variant="ghost"
              size="icon"
              ref={toggleRef}
              className="size-11 -my-2 -mr-1 -ml-2 shrink-0 hover:bg-muted/50"
              onClick={() => onToggleCollapse?.(section.id)}
              title={isCollapsed ? 'Expand section' : 'Collapse section'}
              aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} section ${displayName}`}
              aria-expanded={!isCollapsed}
            >
              <motion.div
                animate={{ rotate: isCollapsed ? -90 : 0 }}
                transition={cardTransition}
              >
                <CaretDown className="h-4 w-4 text-muted-foreground" weight="bold" />
              </motion.div>
            </Button>

            <motion.div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 ring-1 ring-primary/15"
              animate={shouldReduceMotion ? undefined : {
                scale: isCollapsed ? 0.96 : 1,
              }}
              transition={cardTransition}
            >
              <SectionCategoryIcon sectionId={section.id} label={displayName} />
            </motion.div>

            <h2 className="flex-1 min-w-0 text-sm font-bold uppercase tracking-wide text-foreground wrap-anywhere">
              {displayName}
            </h2>

            {section.isLearned && (
              <Badge variant="secondary" className="shrink-0 gap-1 text-xs bg-accent/10 text-accent-foreground border-accent/30 px-1.5 py-0">
                <Sparkle weight="fill" className="h-2.5 w-2.5" />
                Smart
              </Badge>
            )}

            {showConfidence && section.confidence > 0.6 && !section.isLearned && (
              <Lightbulb weight="fill" className="h-3.5 w-3.5 text-accent shrink-0" aria-label={`Confidence: ${Math.round(section.confidence * 100)}%`} />
            )}

            <Badge
              variant="secondary"
              className="shrink-0 gap-1 px-1.5 text-xs font-medium tabular-nums"
              title={
                uncheckedCount === 0
                  ? 'All items picked up'
                  : `${uncheckedCount} of ${totalCount} still to pick up`
              }
            >
              {/* "3 items", not "0/3": the header already owns progress
                  ("N items left / % complete"), so a fraction here read as a
                  second, contradicting progress. The check mark keeps the one
                  thing the fraction did communicate - that this section is done. */}
              {totalCount > 0 && uncheckedCount === 0 && (
                <Check className="h-3 w-3" weight="bold" aria-hidden="true" />
              )}
              {totalCount} {totalCount === 1 ? 'item' : 'items'}
            </Badge>
          </div>
          {!isCollapsed && <Separator className="mt-1" />}
        </CardHeader>
        <AnimatePresence initial={false}>
          {!isCollapsed && (
            <motion.div
              ref={itemsRef}
              initial={shouldReduceMotion ? false : { height: 0, opacity: 0, filter: 'blur(6px)' }}
              animate={shouldReduceMotion ? undefined : { height: 'auto', opacity: 1, filter: 'blur(0px)' }}
              exit={shouldReduceMotion ? undefined : { height: 0, opacity: 0, filter: 'blur(4px)' }}
              transition={cardTransition}
              style={{ overflow: 'hidden' }}
            >
              <CardContent className="space-y-1 pt-0 pb-1">
                <AnimatePresence mode="popLayout">
                  {section.items.map(item => (
                    <GroceryItemComponent
                      key={item.id}
                      item={item}
                      showCategoryAction={section.id === 'other'}
                      onToggle={onToggle}
                      onDelete={onDelete}
                      onEdit={onEdit}
                      onAdjustQuantity={onAdjustQuantity}
                      onCategoryChange={onCategoryChange}
                      learnedBrands={learnedBrands}
                    />
                  ))}
                </AnimatePresence>
              </CardContent>
            </motion.div>
          )}
        </AnimatePresence>
      </Card>
    </motion.div>
  )
})
