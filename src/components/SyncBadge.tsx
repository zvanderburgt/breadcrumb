import { CheckCircle, Clock, CloudSlash, SpinnerBall, WarningCircle } from '@phosphor-icons/react'
import { Badge } from '@/components/ui/badge'
import type { SyncState } from '@/lib/types'

export interface SyncBadgeProps {
  status: SyncState['status']
  pendingWrites?: number
  isOnline: boolean
  needsReconnect?: boolean
}

function presentation({ status, pendingWrites = 0, isOnline, needsReconnect }: SyncBadgeProps) {
  const warning = 'border-destructive/30 bg-destructive/10 text-destructive'
  if (!isOnline) return { label: 'Offline', icon: CloudSlash }
  if (needsReconnect) return { label: 'Reconnect', icon: WarningCircle, color: warning }
  switch (status) {
    case 'error':
    case 'conflict':
      return { label: status === 'error' ? 'Sync error' : 'Conflict', icon: WarningCircle, color: warning }
    case 'connecting':
    case 'syncing':
      return { label: 'Syncing…', icon: SpinnerBall }
    case 'disconnected':
      return { label: 'Local only', icon: CloudSlash }
    case 'synced':
      return pendingWrites
        ? { label: `${pendingWrites} pending`, icon: Clock, color: 'bg-accent text-accent-foreground' }
        : { label: 'Synced', icon: CheckCircle, color: 'border-primary/20 bg-primary/10 text-primary' }
  }
}

export function SyncBadge(props: SyncBadgeProps) {
  const { label, icon: Icon, color } = presentation(props)
  return (
    <Badge variant="outline" className={`gap-1.5 rounded-full px-2.5 max-[360px]:px-1.5 py-1 text-xs font-semibold ${color ?? 'text-muted-foreground'}`}>
      <Icon aria-hidden="true" className="size-3.5 max-[360px]:hidden" />
      {label}
    </Badge>
  )
}
