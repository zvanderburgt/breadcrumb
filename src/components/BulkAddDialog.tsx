import { useState } from 'react'
import { toast } from 'sonner'
import { parseBulkItems } from '@/lib/bulk-additions'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

interface BulkAddDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdd: (entries: Array<{ name: string; quantity: number }>) => boolean
}

export function BulkAddDialog({ open, onOpenChange, onAdd }: BulkAddDialogProps) {
  const [draft, setDraft] = useState('')

  const discard = () => {
    setDraft('')
    onOpenChange(false)
  }

  const submit = () => {
    const items = parseBulkItems(draft)
    if (!items.length) {
      toast.error('No items to add')
      return
    }
    if (!onAdd(items)) {
      toast.error('Enter an item with a positive quantity.')
      return
    }
    discard()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bulk Add Items</DialogTitle>
          <DialogDescription>
            Paste or type one item per line. Quantities like "2 milk", "milk x3", and "3 cans of beans" are supported.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <Label htmlFor="bulk-items">Grocery items</Label>
          <Textarea
            id="bulk-items"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="milk&#10;bread x2&#10;3 apples"
            className="min-h-52 font-medium"
          />
          <DialogFooter>
            <Button variant="outline" onClick={discard}>Cancel</Button>
            <Button onClick={submit}>Add Items</Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
