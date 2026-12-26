import { useState, memo } from 'react'
import { GroceryItem } from '@/lib/types'
import type { StoreCategory, LearnedBrand } from '@/lib/types'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Trash, PencilSimple, Minus, Plus, DotsThree, ArrowsClockwise } from '@phosphor-icons/react'
import { motion, useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { RenameItemDialog } from './RenameItemDialog'
import { STORE_CATEGORIES, categorizeItem, isStoreCategory } from '@/lib/category-mapper'

const categoryOptions = Object.entries(STORE_CATEGORIES)

interface GroceryItemProps {
  item: GroceryItem
  showCategoryAction?: boolean
  onToggle: (id: string) => void
  onDelete: (id: string) => void
  onEdit: (id: string, name: string) => void
  onAdjustQuantity: (id: string, delta: -1 | 1) => void
  onCategoryChange?: (id: string, category?: StoreCategory) => void
  learnedBrands?: LearnedBrand[]
}

export const GroceryItemComponent = memo(function GroceryItemComponent({ item, showCategoryAction, onToggle, onDelete, onEdit, onAdjustQuantity, onCategoryChange, learnedBrands }: GroceryItemProps) {
  const shouldReduceMotion = useReducedMotion()
  const [isRenameOpen, setIsRenameOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [isRecategorizeOpen, setIsRecategorizeOpen] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState('auto')
  const quantity = item.quantity ?? 1

  const itemTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const }

  const handleIncrement = () => {
    onAdjustQuantity(item.id, 1)
  }

  const handleDecrement = () => {
    if (quantity > 1) {
      onAdjustQuantity(item.id, -1)
    }
  }

  const openRecategorizeDialog = () => {
    setSelectedCategory(isStoreCategory(item.category) ? item.category : 'auto')
    setIsRecategorizeOpen(true)
  }

  const saveCategoryChange = () => {
    if (!onCategoryChange) return
    onCategoryChange(item.id, isStoreCategory(selectedCategory) ? selectedCategory : undefined)
    setIsRecategorizeOpen(false)
  }

  return (
    <>
      <motion.div
        layout
        initial={shouldReduceMotion ? false : { opacity: 0, y: -8, filter: 'blur(8px)' }}
        animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={shouldReduceMotion ? undefined : { opacity: 0, scale: 0.97, filter: 'blur(6px)' }}
        transition={itemTransition}
        className={cn(
          'flex flex-wrap items-stretch transition-colors hover:bg-muted/50',
          item.checked && 'text-muted-foreground'
        )}
      >
        {/*
          The <label> is the check target, not the 20px checkbox: one-handed
          shopping means a thumb should land anywhere on the row. Keeping the
          checkbox inside the label means the whole 48px-tall strip toggles
          while the checkbox stays the single focusable, screen-reader-visible
          control (no duplicate role="checkbox").
        */}
        <label
          htmlFor={`item-${item.id}`}
          className="flex flex-1 min-w-0 items-start gap-3 min-h-12 cursor-pointer select-none rounded-md pl-2 pr-1 py-3 max-[360px]:gap-2 max-[360px]:pl-1"
        >
          <Checkbox
            id={`item-${item.id}`}
            checked={item.checked}
            onCheckedChange={() => onToggle(item.id)}
            /* Explicit name so the visible "×N" chip (aria-hidden) and the
               quantity never collapse into "Apples3" for screen readers. */
            aria-label={quantity === 1 ? item.name : `${item.name}, quantity ${quantity}`}
            className="size-6 shrink-0 rounded-[8px] border-[1.5px] border-muted-foreground/80"
          />
          <span
            className={cn(
              'min-w-0 text-base font-medium max-[360px]:tracking-tight whitespace-normal wrap-anywhere leading-6',
              item.checked && 'line-through text-muted-foreground'
            )}
          >
            {item.name}
          </span>
        </label>

        <div className="flex items-center pr-0.5">
          <div role="group" aria-label={`Quantity for ${item.name}`}
            className={cn('flex items-center rounded-full', quantity > 1 && 'bg-secondary text-secondary-foreground')}>
            {quantity > 1 && (
              <Button
                variant="ghost"
                size="icon"
                className="size-9 rounded-full pointer-coarse:size-11"
                aria-label={`Decrease quantity of ${item.name}`}
                onClick={handleDecrement}
              >
                <Minus aria-hidden="true" />
              </Button>
            )}
            <span aria-live="polite" aria-atomic="true" className="text-sm font-semibold tabular-nums">
              <span className="sr-only">{item.name}, quantity {quantity}</span>
              {quantity !== 1 && <span aria-hidden="true">×{quantity}</span>}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-9 rounded-full text-primary pointer-coarse:size-11"
              aria-label={`Increase quantity of ${item.name}`}
              onClick={handleIncrement}
            >
              <Plus aria-hidden="true" weight="bold" />
            </Button>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 text-muted-foreground hover:text-foreground shrink-0"
                title="Item actions"
                aria-label={`Actions for ${item.name}`}
              >
                <DotsThree className="size-5" weight="bold" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onCategoryChange && (
                <DropdownMenuItem onSelect={openRecategorizeDialog}>
                  <ArrowsClockwise className="h-4 w-4" />
                  Recategorize
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setIsRenameOpen(true)}>
                <PencilSimple className="h-4 w-4" />
                Rename item
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setIsDeleteOpen(true)}>
                <Trash className="h-4 w-4" />
                Delete item
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {showCategoryAction && !item.checked && onCategoryChange && (
          <div className="basis-full pl-10 pb-1">
            <Button variant="link" className="h-11 px-1 text-sm" onClick={openRecategorizeDialog}
              aria-label={`Choose section for ${item.name}`}>
              Choose section
            </Button>
          </div>
        )}
      </motion.div>

      {isRenameOpen && (
        <RenameItemDialog
          open
          onClose={() => setIsRenameOpen(false)}
          currentName={item.name}
          onRename={(newName) => onEdit(item.id, newName)}
        />
      )}

      {isRecategorizeOpen && (
        <Dialog open onOpenChange={setIsRecategorizeOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Recategorize item</DialogTitle>
              <DialogDescription>
                Move {item.name} to a different section or keep it automatic.
              </DialogDescription>
            </DialogHeader>
            <Select value={selectedCategory} onValueChange={setSelectedCategory}>
              <SelectTrigger aria-label="Category" className="w-full data-[size=default]:h-11">
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">
                  <span className="inline-flex items-center gap-2">
                    <ArrowsClockwise className="size-4" aria-hidden="true" />
                    <span>Automatic ({STORE_CATEGORIES[categorizeItem(item.name, learnedBrands)].name})</span>
                  </span>
                </SelectItem>
                {categoryOptions.map(([value, info]) => (
                  <SelectItem key={value} value={value}>
                    <span className="inline-flex items-center gap-2">
                      <span>{info.name}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsRecategorizeOpen(false)}>
                Cancel
              </Button>
              <Button onClick={saveCategoryChange}>Save category</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {isDeleteOpen && (
        <AlertDialog open onOpenChange={setIsDeleteOpen}>
          <AlertDialogContent>
            <AlertDialogTitle>Delete item?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{item.name}"? This action cannot be undone.
            </AlertDialogDescription>
            <div className="flex gap-3 justify-end">
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  onDelete(item.id)
                  setIsDeleteOpen(false)
                }}
                className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
              >
                Delete
              </AlertDialogAction>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  )
})
