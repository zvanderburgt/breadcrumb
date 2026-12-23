import { memo } from 'react'
import { SyncBadge } from './SyncBadge'
import type { SyncState } from '@/lib/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { GearSix, DeviceMobile, Brain } from '@phosphor-icons/react'

interface AppHeaderProps {
  isOnline: boolean
  serviceWorkerReady: boolean
  pwaStatusLabel: string
  onSettingsClick: () => void
  pwaInstall: {
    canInstall: boolean
    isIOS: boolean
    triggerInstall: () => void
  }
  totalItems: number
  unresolvedItems: number
  progress: number
  canToggleLearningProgress: boolean
  learningProgressVisible: boolean
  onToggleLearningProgress: () => void
  // Google Sheets sync status
  googleSheetsSyncStatus?: SyncState['status']
  googleSheetsLastSync?: number
  onSyncClick?: () => void
  pendingWrites?: number
  needsReconnect?: boolean
}

/**
 * Header component with title, status indicators (online, PWA), and toolbar buttons.
 * Displayed sticky at top of app with responsive sizing.
 */
export const AppHeader = memo(function AppHeader({
  isOnline,
  serviceWorkerReady,
  pwaStatusLabel,
  onSettingsClick,
  pwaInstall,
  totalItems,
  unresolvedItems,
  progress,
  canToggleLearningProgress,
  learningProgressVisible,
  onToggleLearningProgress,
  googleSheetsSyncStatus,
  googleSheetsLastSync,
  onSyncClick,
  pendingWrites,
  needsReconnect,
}: AppHeaderProps) {
  const readinessLabel = !isOnline
    ? 'Offline mode'
    : serviceWorkerReady
      ? 'Ready in store'
      : 'Preparing tools'

  // "Preparing tools" is a neutral transitional state, not a warning: the warm
  // accent reads as an error next to the destructive Offline chip.
  const readinessClassName = !isOnline
    ? 'border-destructive/20 bg-destructive/10 text-destructive'
    : serviceWorkerReady
      ? 'border-primary/20 bg-primary/10 text-primary'
      : 'border-border bg-muted text-muted-foreground'

  const unresolvedLabel = unresolvedItems === 1 ? 'item left' : 'items left'

  return (
    <header className="bg-background pt-safe">
      <div className="px-3 sm:px-5 py-1.5">
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          <h1 className="mr-auto flex items-center gap-2 text-lg min-[360px]:text-xl sm:text-2xl font-bold tracking-tight text-brand-ink">
            <img src="/favicon.svg" alt="" width="30" height="30" className={canToggleLearningProgress ? 'max-[360px]:hidden' : undefined} />
            Breadcrumb
          </h1>
          {(!googleSheetsSyncStatus || isOnline) && (
            <Badge
              variant="outline"
              className={`gap-2 rounded-full px-2.5 py-1 text-xs font-semibold ${readinessClassName} ${googleSheetsSyncStatus ? 'max-sm:hidden' : ''}`}
              title={pwaStatusLabel}
            >
              <span aria-hidden="true" className="size-2 rounded-full bg-current" />
              {readinessLabel}
            </Badge>
          )}
          {googleSheetsSyncStatus && (
            <button
              type="button"
              onClick={onSyncClick ?? onSettingsClick}
              aria-haspopup="dialog"
              className="inline-flex min-h-11 items-center rounded-full hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              title={googleSheetsLastSync ? `Last sync: ${new Date(googleSheetsLastSync).toLocaleTimeString()}` : 'Google Sheets sync'}
            >
              <span className="sr-only">Google Sheets sync, </span>
              <SyncBadge status={googleSheetsSyncStatus} isOnline={isOnline} pendingWrites={pendingWrites} needsReconnect={needsReconnect} />
            </button>
          )}
          {canToggleLearningProgress && (
            <Button
              variant={learningProgressVisible ? 'secondary' : 'ghost'}
              size="icon"
              className="size-11 rounded-full text-plum"
              onClick={onToggleLearningProgress}
              title="Learning progress"
              aria-label={learningProgressVisible ? 'Hide learning progress card' : 'Show learning progress card'}
              aria-pressed={learningProgressVisible}
            >
              <Brain className="size-5" aria-hidden="true" weight={learningProgressVisible ? 'fill' : 'regular'} />
            </Button>
          )}
          {pwaInstall.canInstall && !pwaInstall.isIOS && (
            <Button variant="ghost" size="icon" className="size-11 max-sm:hidden"
              onClick={() => pwaInstall.triggerInstall()} aria-label="Install app" title="Install app">
              <DeviceMobile aria-hidden="true" />
            </Button>
          )}
          <Button variant="ghost" size="icon" className="size-11 -mr-2" onClick={onSettingsClick}
            title="Settings and utilities" aria-label="Settings and utilities">
            <GearSix className="size-5" aria-hidden="true" />
          </Button>
        </div>
        {totalItems > 0 && (
          <div className="flex items-center gap-3 pb-1 text-xs font-medium tabular-nums text-muted-foreground">
            <span className="shrink-0 font-bold text-foreground" aria-live="polite">{unresolvedItems} {unresolvedLabel}</span>
            <Progress value={progress} aria-label="Shopping progress" className="shopping-progress h-1.5 bg-primary/15" />
            <span className="shrink-0 font-semibold text-brand-ink">{progress}% complete</span>
          </div>
        )}
      </div>
    </header>
  )
})
