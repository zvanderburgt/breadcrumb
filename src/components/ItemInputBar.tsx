import { memo, useCallback, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Plus, Camera, Microphone, Sparkle, DotsThree, ArrowsClockwise, Trash, TextAlignLeft, DotsSixVertical, Check } from '@phosphor-icons/react'
import { toast } from 'sonner'

interface ItemInputBarProps {
  onAddItem: (name: string) => boolean
  isListening: boolean
  isSupported: boolean
  onVoiceToggle: () => void
  onRecipeClick: () => void
  onScanClick: () => void
  onBulkAddClick: () => void
  onClearCompleted: () => void
  onReorganize: () => void
  onClearAll: () => void
  onToggleOrganizeMode: () => void
  hasCheckedItems: boolean
  hasItems: boolean
  hasManualOrder?: boolean
  hasLearnedOrder?: boolean
  isOrganizeMode: boolean
}

/**
 * Input bar component with text input, add button, voice input button, and dropdown for more options.
 * Displayed below header, sticky positioning for mobile.
 */
export const ItemInputBar = memo(function ItemInputBar({
  onAddItem,
  isListening,
  isSupported,
  onVoiceToggle,
  onRecipeClick,
  onScanClick,
  onBulkAddClick,
  onClearCompleted,
  onReorganize,
  onClearAll,
  onToggleOrganizeMode,
  hasCheckedItems,
  hasItems,
  hasManualOrder,
  hasLearnedOrder,
  isOrganizeMode,
}: ItemInputBarProps) {
  const [newItemName, setNewItemName] = useState('')
  const [isToolsOpen, setIsToolsOpen] = useState(false)

  const submit = () => {
    if (newItemName.trim() && onAddItem(newItemName)) setNewItemName('')
  }

  const handleVoiceClick = useCallback(() => {
    if (!isSupported) {
      toast.info('Voice input is unavailable in this browser or installed app. Try opening in Chrome/Safari, or use your keyboard dictation.')
      return
    }
    onVoiceToggle()
  }, [isSupported, onVoiceToggle])

  const handleToolAction = useCallback((action: () => void) => {
    action()
    setIsToolsOpen(false)
  }, [])

  if (isOrganizeMode) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg bg-secondary pl-4 pr-1.5 py-1.5">
        <h2 className="text-base font-bold">Organize sections</h2>
        <Button className="h-11" onClick={onToggleOrganizeMode}>
          <Check aria-hidden="true" /> Done
        </Button>
      </div>
    )
  }

  return (
    <>
      <div className="item-composer flex items-center gap-1 rounded-lg border border-transparent p-1">
        <Input
          id="new-item-input"
          name="grocery-item"
          autoComplete="off"
          aria-label="Add grocery item"
          value={newItemName}
          onChange={e => setNewItemName(e.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) submit()
          }}
          enterKeyHint="done"
          placeholder={isListening ? 'Listening…' : 'Add an item…'}
          className="min-w-0 flex-1 h-11 border-transparent shadow-none bg-transparent dark:bg-transparent px-3 text-base font-medium focus-visible:ring-2 focus-visible:ring-ring"
          disabled={isListening}
        />
        <Button
          onClick={handleVoiceClick}
          size="icon"
          variant="ghost"
          className={
            isListening
              ? 'h-11 w-11 rounded-full bg-destructive text-destructive-foreground hover:bg-destructive/90 motion-safe:animate-pulse'
              : 'h-11 w-11 rounded-full text-primary hover:text-brand-ink'
          }
          title={isSupported ? (isListening ? 'Stop voice input' : 'Voice input') : 'Voice input is not supported on this browser'}
          aria-label={isListening ? 'Stop listening' : 'Start voice input'}
        >
          <Microphone className="size-5" aria-hidden="true" weight={isListening ? 'fill' : 'duotone'} />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-11 w-11 rounded-full text-muted-foreground hover:text-foreground"
          title="Open tools"
          aria-label="Open tools"
          disabled={isListening}
          onClick={() => setIsToolsOpen(true)}
        >
          <DotsThree className="size-5" />
        </Button>
        <Button
          onClick={submit}
          disabled={isListening || !newItemName.trim()}
          size="icon"
          className="size-11 rounded-[14px] bg-primary shadow-sm hover:bg-primary/90 disabled:opacity-60"
          title="Add item"
          aria-label="Add item"
        >
          <Plus className="size-5" weight="bold" />
        </Button>
      </div>

      <Sheet open={isToolsOpen} onOpenChange={setIsToolsOpen}>
        {/* pb keeps the last action row clear of the iPhone home indicator. */}
        <SheetContent side="bottom" className="mx-auto max-w-3xl rounded-t-xl pl-[calc(1rem+env(safe-area-inset-left))] pr-[calc(1rem+env(safe-area-inset-right))] pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <SheetHeader className="shrink-0 px-0 py-1 pr-12">
            <SheetTitle>Shopping tools</SheetTitle>
            <SheetDescription className="sr-only">Add groceries or manage the current list.</SheetDescription>
          </SheetHeader>

          <div className="shrink-0 space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Add items</p>
              <div className="grid gap-2">
                <Button variant="outline" className="justify-start h-11" onClick={() => handleToolAction(onRecipeClick)}>
                  <Sparkle className="mr-1 size-5 text-citrus" weight="duotone" aria-hidden="true" />
                  Add from recipe
                </Button>
                <Button variant="outline" className="justify-start h-11" onClick={() => handleToolAction(onScanClick)}>
                  <Camera className="mr-1 size-5 text-blue" weight="duotone" aria-hidden="true" />
                  Scan with camera
                </Button>
                <Button variant="outline" className="justify-start h-11" onClick={() => handleToolAction(onBulkAddClick)}>
                  <TextAlignLeft className="mr-1 size-5 text-plum" weight="duotone" aria-hidden="true" />
                  Bulk add text
                </Button>
              </div>
            </div>

            {hasItems && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">List actions</p>
                <div className="grid gap-2">
                  <Button variant="outline" className="justify-start h-11" onClick={() => handleToolAction(onToggleOrganizeMode)}>
                    <DotsSixVertical className="mr-1 size-5 text-primary" weight="duotone" aria-hidden="true" />
                    Organize sections
                  </Button>
                  <Button
                    variant="outline"
                    className="justify-start h-11"
                    onClick={() => handleToolAction(onClearCompleted)}
                    disabled={!hasCheckedItems}
                  >
                    <Plus className="mr-2 h-4 w-4 rotate-45" />
                    Clear completed
                  </Button>
                  {hasManualOrder && (
                    <Button variant="outline" className="justify-start h-11" onClick={() => handleToolAction(onReorganize)}>
                      <ArrowsClockwise className="mr-2 size-4" aria-hidden="true" />
                      {hasLearnedOrder ? 'Use learned order' : 'Use automatic order'}
                    </Button>
                  )}
                  <Button variant="outline" className="justify-start h-11 text-destructive hover:text-destructive" onClick={() => handleToolAction(onClearAll)}>
                    <Trash className="mr-2 h-4 w-4" />
                    Clear all items
                  </Button>
                </div>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
})
