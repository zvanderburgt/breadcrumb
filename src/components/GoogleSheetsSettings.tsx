import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SyncBadge } from './SyncBadge'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { CaretDown, CaretUp, Mailbox, FloppyDisk, CloudArrowUp, CloudArrowDown, CloudX, WarningCircle, Spinner, Question, Link } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { SyncState } from '@/lib/types'

// Phones need 44px hit targets (iOS HIG / Material); `pointer-coarse` only lifts
// them on touch devices so desktop rows stay compact.
const TOUCH_TARGET = 'pointer-coarse:min-h-11'

// The standalone sheet's X is rendered inside ui/sheet.tsx as the only
// direct-child button, so widen its hit area from here rather than forking the
// shared primitive.
const SHEET_CLOSE_TOUCH =
  'pointer-coarse:[&>button]:min-h-11 pointer-coarse:[&>button]:min-w-11 pointer-coarse:[&>button]:grid pointer-coarse:[&>button]:place-items-center'

interface GoogleSheetsSettingsProps {
  sheetId: string
  setSheetId: (id: string) => void
  syncState: SyncState
  onConnect: () => void
  onReconnect: () => Promise<boolean>
  onDisconnect: () => void
  onSyncNow: () => void
  userEmail: string | null
  lastSyncTime: number | null
  /** A session was lost to an expiry, so the next action is "reconnect", not "connect". */
  needsReconnect?: boolean
  /** True while a Google token is live, even when no email is known. */
  sessionActive?: boolean
  /** The deployment serves /api/sheets-relay, so the credential lives server-side. */
  relayActive?: boolean
  /** The relay refuses sync until the shared password is entered on this device. */
  relayNeedsAuth?: boolean
  onRelayLogin?: (password: string) => Promise<{ ok: boolean; error?: string }>
  /** This device synced with a paired refresh token instead of a Google session. */
  isPaired?: boolean
  pairingCode?: string | null
  pairingExpiresAt?: number | null
  pairingError?: string | null
  onStartPairing?: () => void
  onSubmitPairingCode?: (code: string) => Promise<{ ok: boolean; error?: string }>
  onDismissPairingCode?: () => void
  onUnpair?: () => void
  onClose?: () => void
  isOnline?: boolean
}

function formatTime(ms: number | null): string {
  if (!ms) return 'Never'
  const date = new Date(ms)
  const now = new Date()
  const diff = now.getTime() - ms

  if (diff < 60000) return 'Just now'
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago'
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago'
  if (diff < 2592000000) return Math.floor(diff / 86400000) + 'd ago'

  return date.toLocaleDateString()
}

function parseSheetId(input: string): string | undefined {
  const value = input.trim()
  if (/^[\w-]+$/.test(value)) return value
  return value.match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]+)(?:[/?#]|$)/i)?.[1]
}

export function GoogleSheetsSettings({
  sheetId,
  setSheetId,
  syncState,
  onConnect,
  onReconnect,
  onDisconnect,
  onSyncNow,
  userEmail,
  lastSyncTime,
  needsReconnect = false,
  sessionActive = false,
  relayActive = false,
  relayNeedsAuth = false,
  onRelayLogin,
  isPaired = false,
  pairingCode = null,
  pairingExpiresAt = null,
  pairingError = null,
  onStartPairing,
  onSubmitPairingCode,
  onDismissPairingCode,
  onUnpair,
  onClose,
  isOnline = true,
}: GoogleSheetsSettingsProps) {
  const [showInstructions, setShowInstructions] = useState(false)
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const input = draft ?? sheetId
  const parsedId = parseSheetId(input)
  const hasChanges = !relayActive && parsedId !== sheetId && draft !== null
  const [relayPassword, setRelayPassword] = useState('')
  const [relayError, setRelayError] = useState<string | null>(null)
  const [isRelaySigningIn, setIsRelaySigningIn] = useState(false)

  const handleRelaySignIn = async () => {
    if (!relayPassword.trim() || !onRelayLogin) return
    setIsRelaySigningIn(true)
    setRelayError(null)
    const result = await onRelayLogin(relayPassword)
    if (!result.ok) {
      setRelayError(result.error ?? 'Sign-in failed')
    } else {
      setRelayPassword('')
    }
    setIsRelaySigningIn(false)
  }

  const [enteredPairingCode, setEnteredPairingCode] = useState('')
  const [isClaiming, setIsClaiming] = useState(false)
  const [claimError, setClaimError] = useState<string | null>(null)

  const handleClaimPairing = async () => {
    if (!enteredPairingCode.trim() || !onSubmitPairingCode) return
    setIsClaiming(true)
    setClaimError(null)
    const result = await onSubmitPairingCode(enteredPairingCode)
    if (!result.ok) setClaimError(result.error ?? 'Pairing failed')
    else setEnteredPairingCode('')
    setIsClaiming(false)
  }

  const handleSaveSheetId = () => {
    if (!parsedId || !hasChanges) return
    setSheetId(parsedId)
    setDraft(null)
    toast.success('Sheet ID saved')
  }

  const handleSyncNow = () => {
    if (syncState.status === 'syncing' || syncState.status === 'connecting') {
      return
    }
    onSyncNow()
  }

  const handleConnect = () => {
    if (!sheetId.trim()) {
      toast.error('Please enter a Sheet ID first')
      return
    }
    onConnect()
  }

  const handleDisconnect = () => {
    setShowDisconnectConfirm(false)
    onDisconnect()
  }

  const isConnected = sessionActive && !needsReconnect && !relayNeedsAuth && syncState.status !== 'disconnected'
  const isSyncing = syncState.status === 'syncing' || (isOnline && !relayNeedsAuth && syncState.status === 'connecting')

  const content = (
    <>
      <div className="space-y-4 sm:space-y-6">
        {/* Connection Status */}
        <div className="space-y-3">
          <h3 className="text-xs sm:text-sm font-semibold">Connection Status</h3>
          <div className="flex items-center gap-3 p-3 rounded-lg border bg-muted/30">
            <SyncBadge status={syncState.status} pendingWrites={syncState.pendingWrites}
              isOnline={isOnline} needsReconnect={needsReconnect || relayNeedsAuth} />
            <span className="text-xs text-muted-foreground">
              {isOnline ? `Last sync ${formatTime(lastSyncTime)}` : 'Changes stay on this device until you reconnect.'}
            </span>
          </div>
          {syncState.lastError && (
            <p role="alert" className="text-sm text-destructive wrap-anywhere">{syncState.lastError}</p>
          )}
          {/* Which credential, which spreadsheet, and what the last run moved.
              Two devices "synced" to different sheets look perfectly healthy
              without this line. */}
          <p className="text-xs text-muted-foreground font-mono leading-relaxed select-all">
            {relayActive ? 'relay' : isPaired ? 'paired' : 'google'}
            {' · '}
            {sheetId ? `sheet …${sheetId.slice(-6)}` : 'no sheet id set'}
            {syncState.lastRun
              ? ` · last run ${syncState.lastRun.pushed} pushed, ${syncState.lastRun.received} in sheet`
              : ''}
          </p>
        </div>

        <Separator />

        {/* Sync Controls */}
        <div className="space-y-3">
          <h3 className="text-xs sm:text-sm font-semibold">Sync Controls</h3>
          <div className="space-y-2">
            <Button
              className={`w-full justify-start gap-2 ${TOUCH_TARGET}`}
              onClick={handleSyncNow}
              disabled={!isOnline || hasChanges || isSyncing || !isConnected}
              variant={isConnected ? 'default' : 'outline'}
            >
              {isSyncing ? (
                <>
                  <Spinner size={14} className="animate-spin shrink-0" />
                  <span>Syncing…</span>
                </>
              ) : (
                <>
                  <CloudArrowDown size={14} className="shrink-0" />
                  <span>{syncState.status === 'error' ? 'Retry Sync' : 'Sync Now'}</span>
                </>
              )}
            </Button>
            {syncState.pendingWrites > 0 && (
              <div className="text-xs text-foreground bg-accent/10 border border-accent/20 rounded px-2 py-1">
                {syncState.pendingWrites} pending change{syncState.pendingWrites !== 1 ? 's' : ''} to sync
              </div>
            )}
          </div>
        </div>

        <Separator />

        {/* Google Account */}
        <div className="space-y-3">
          <h3 className="text-xs sm:text-sm font-semibold">Google Account</h3>
          <div className="flex items-center justify-between gap-3 p-3 rounded-lg border bg-muted/30">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <Mailbox size={18} className="shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">
                  {relayActive
                    ? 'Server relay'
                    : isPaired
                      ? 'Paired device — syncing with its own token'
                      : userEmail ??
                        (needsReconnect
                          ? 'Sign-in expired'
                          : sessionActive
                            ? 'Google account connected'
                            : 'Not connected')}
                </div>
                {relayActive ? (
                  <div className="text-xs text-muted-foreground">
                    This device uses the server’s Google connection.
                  </div>
                ) : (sessionActive || needsReconnect || isPaired) && (
                  <div className="text-xs text-muted-foreground">
                    {isPaired
                      ? 'No Google session needed on this device'
                      : needsReconnect
                        ? 'Reconnect to resume sync — your list is saved'
                        : 'Signed in'}
                  </div>
                )}
              </div>
            </div>
            {isConnected ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (isPaired) {
                    onUnpair?.()
                    return
                  }
                  setShowDisconnectConfirm(true)
                }}
                disabled={isSyncing}
                className={`shrink-0 ${TOUCH_TARGET}`}
              >
                {isPaired ? 'Unpair' : 'Disconnect'}
              </Button>
            ) : relayNeedsAuth || isPaired ? null : (
              <Button
                size="sm"
                onClick={() => {
                  if (!needsReconnect) {
                    handleConnect()
                    return
                  }
                  // Renew in place first: a tap is all GIS needs to hand back a
                  // token for the session that already exists. The full consent
                  // redirect is the fallback, not the first move.
                  void onReconnect().then((ok) => {
                    if (!ok) handleConnect()
                  })
                }}
                disabled={!isOnline || hasChanges || isSyncing || (!relayActive && !sheetId.trim())}
                className={`shrink-0 ${TOUCH_TARGET}`}
              >
                <CloudArrowUp size={14} className="mr-1.5 shrink-0" />
                <span className="truncate">{needsReconnect ? 'Reconnect' : 'Connect'}</span>
              </Button>
            )}
          </div>

          {relayActive && relayNeedsAuth && (
            <div className="space-y-2 p-3 rounded-lg border bg-muted/30">
              <p className="text-xs text-muted-foreground">
                Sync is password-protected. Enter the shared password to sync this device — it is
                remembered here, so this is a one-time step per device.
              </p>
              <div className="flex gap-2">
                <Input
                  type="password"
                  value={relayPassword}
                  onChange={(e) => setRelayPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleRelaySignIn()
                  }}
                  placeholder="Shared password"
                  aria-label="Sync password"
                  className="flex-1 min-w-0 pointer-coarse:min-h-11"
                  disabled={isRelaySigningIn}
                />
                <Button
                  size="sm"
                  onClick={() => void handleRelaySignIn()}
                  disabled={isRelaySigningIn || !relayPassword.trim() || !onRelayLogin}
                  className={`shrink-0 ${TOUCH_TARGET}`}
                >
                  {isRelaySigningIn ? 'Checking…' : 'Sign in'}
                </Button>
              </div>
              {relayError && <p className="text-xs text-destructive">{relayError}</p>}
            </div>
          )}
        </div>

        <Separator />

        {/* Sheet ID Input */}
        <div className="space-y-3">
          <h3 className="text-xs sm:text-sm font-semibold">Spreadsheet ID</h3>
          <div className="space-y-2">
            <div className="flex gap-2">
              <Input
                value={relayActive ? sheetId : input}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Paste a Sheets URL or ID"
                disabled={relayActive}
                aria-invalid={Boolean(input && !parsedId)}
                className="flex-1 min-w-0 pointer-coarse:min-h-11"
                aria-label="Google Sheet ID"
              />
              <Button
                size="sm"
                onClick={handleSaveSheetId}
                disabled={!hasChanges || !parsedId || isSyncing}
                className={`shrink-0 ${TOUCH_TARGET}`}
              >
                <FloppyDisk size={14} className="mr-1.5 shrink-0" />
                <span className="truncate">Save</span>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {relayActive ? (
                <>Set on the server (<code className="font-mono bg-muted px-1 rounded">SHEET_ID</code>) and enforced by the relay.</>
              ) : (
                <>{input && !parsedId
                  ? 'Enter a Google Sheets URL or spreadsheet ID.'
                  : hasChanges
                    ? 'Save to sync your list with this spreadsheet.'
                    : 'Paste a Google Sheets link or spreadsheet ID.'}</>
              )}
            </p>
          </div>
        </div>

        <Separator />


        {/* Device pairing */}
        <div className="space-y-3">
          <h3 className="text-xs sm:text-sm font-semibold">Device pairing</h3>
          {isPaired ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Paired. This device refreshes its own token — no Google sign-in here, and it keeps
                working inside the panel.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onUnpair?.()}
                disabled={!onUnpair}
                className={`w-full justify-start gap-2 ${TOUCH_TARGET}`}
              >
                <CloudX size={14} className="shrink-0" />
                <span>Unpair this device</span>
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                <strong>On your phone or computer</strong>, save the spreadsheet ID and tap
                {' '}<strong>Get pairing code</strong>. The code will appear here after Google sign-in.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onStartPairing?.()}
                disabled={!isOnline || hasChanges || !onStartPairing || !sheetId.trim()}
                className={`w-full justify-start gap-2 ${TOUCH_TARGET}`}
              >
                <CloudArrowUp size={14} className="shrink-0" />
                <span>Get pairing code</span>
              </Button>
              <p className="text-xs text-muted-foreground">
                <strong>On the other device</strong>, enter that code below and tap <strong>Pair</strong>.
                You can skip Google sign-in and the spreadsheet ID on that device.
              </p>
              <div className="flex gap-2">
                <Input
                  value={enteredPairingCode}
                  onChange={(e) => setEnteredPairingCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleClaimPairing()
                  }}
                  placeholder="ABCD-EFGH"
                  aria-label="Pairing code"
                  className="flex-1 min-w-0 pointer-coarse:min-h-11 font-mono uppercase tracking-wider"
                  disabled={isClaiming}
                />
                <Button
                  size="sm"
                  onClick={() => void handleClaimPairing()}
                  disabled={isClaiming || !enteredPairingCode.trim() || !onSubmitPairingCode}
                  className={`shrink-0 ${TOUCH_TARGET}`}
                >
                  {isClaiming ? 'Pairing…' : 'Pair'}
                </Button>
              </div>
              {(claimError || pairingError) && (
                <p role="alert" className="text-xs text-destructive">{claimError ?? pairingError}</p>
              )}
            </div>
          )}
        </div>

        <Separator />

        {/* Setup Instructions */}
        <div className="space-y-3">
          <h3 className="text-xs sm:text-sm font-semibold flex items-center gap-1.5">
            <Question size={14} className="shrink-0" />
            Setup Instructions
          </h3>
          <Button
            variant="ghost"
            size="sm"
            className={`w-full justify-start gap-2 px-3 py-2 bg-muted/30 hover:bg-muted/50 text-left text-xs sm:text-sm font-medium transition-colors ${TOUCH_TARGET}`}
            onClick={() => setShowInstructions(!showInstructions)}
            aria-expanded={showInstructions}
          >
            <span>Click to expand setup guide</span>
            {showInstructions ? <CaretUp size={14} className="shrink-0 text-muted-foreground" /> : <CaretDown size={14} className="shrink-0 text-muted-foreground" />}
          </Button>

          {showInstructions && (
            <div className="space-y-3 pt-1 text-xs sm:text-sm text-muted-foreground overflow-hidden transition-all duration-200 ease-in-out">
              <ol className="space-y-2 list-decimal list-inside">
                <li className="space-y-1">
                  <span className="font-medium text-foreground">Create a Google Sheet</span>
                  <p>Go to <a href="https://sheets.google.com" target="_blank" rel="noopener noreferrer" className="text-primary underline hover:no-underline flex items-center gap-1">
                    sheets.google.com <Link size={10} />
                  </a> and create a new blank spreadsheet.</p>
                </li>
                <li className="space-y-1">
                  <span className="font-medium text-foreground">Leave the sheet blank</span>
                  <p>Breadcrumb creates the grocery and deletion tabs with their headers.</p>
                </li>
                <li className="space-y-1">
                  <span className="font-medium text-foreground">Share with both Google accounts</span>
                  <p>Click <strong>Share</strong> → add both Google accounts (yours + partner's) with <strong>Editor</strong> access.</p>
                </li>
                <li className="space-y-1">
                  <span className="font-medium text-foreground">Save and connect</span>
                  <p>Paste the spreadsheet link above, select <strong>Save</strong>, then <strong>Connect</strong>.</p>
                </li>
              </ol>
              <div className="pt-2 border-t flex items-center gap-2 text-primary">
                <Question size={12} />
                <span className="text-xs">Both accounts need Editor access to sync changes.</span>
              </div>
            </div>
          )}
        </div>

        {syncState.status === 'conflict' && (
          <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-lg text-sm text-destructive">
            <WarningCircle size={14} className="mr-2 shrink-0" />
            <span>Sync conflict detected. Manual resolution required.</span>
          </div>
        )}
      </div>

      {/* Pairing code to type on the other device */}
      <AlertDialog open={Boolean(pairingCode)} onOpenChange={() => onDismissPairingCode?.()}>
        <AlertDialogContent className="z-[1000]">
          <AlertDialogHeader>
            <AlertDialogTitle>Pairing code</AlertDialogTitle>
            <AlertDialogDescription>
              On the other device, open Settings → Google Sheets Sync → Device pairing.
              Enter this code and tap Pair. The code works once and expires in ten minutes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-2 text-center">
            <code className="inline-block select-all rounded-lg bg-muted px-4 py-3 font-mono text-2xl tracking-[0.2em]">
              {pairingCode}
            </code>
            {pairingExpiresAt && (
              <p className="mt-2 text-xs text-muted-foreground">
                Expires {new Date(pairingExpiresAt).toLocaleTimeString()}
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogAction>Done</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Disconnect Confirmation */}
      <AlertDialog open={showDisconnectConfirm} onOpenChange={setShowDisconnectConfirm}>
        <AlertDialogContent className="z-[1000]">
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect from Google Sheets?</AlertDialogTitle>
            <AlertDialogDescription>
              This will sign you out and stop syncing. Your local list will not be affected. You can reconnect anytime.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setShowDisconnectConfirm(false)}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDisconnect} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Disconnect</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )

  if (onClose) {
    return (
      <Sheet open onOpenChange={(open) => { if (!open) onClose() }}>
        <SheetContent side="right" className={`w-full sm:w-96 overflow-y-auto p-6 sm:p-8 ${SHEET_CLOSE_TOUCH}`}>
          <SheetHeader className="p-0 mb-6 sm:mb-8 pointer-coarse:pr-10">
            <SheetTitle className="flex items-center gap-2 text-lg sm:text-xl">
              <CloudArrowUp size={20} className="shrink-0 text-primary" />
              <span className="truncate">Google Sheets Sync</span>
            </SheetTitle>
            <SheetDescription className="text-xs sm:text-sm">Sync your grocery list across devices via Google Sheets</SheetDescription>
          </SheetHeader>
          {content}
        </SheetContent>
      </Sheet>
    )
  }

  return content
}
