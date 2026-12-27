import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GoogleSheetsSettings } from '@/components/GoogleSheetsSettings'
import { SyncBadge } from '@/components/SyncBadge'

function settings() {
  return {
    sheetId: 'original',
    setSheetId: vi.fn(),
    syncState: { status: 'synced' as const, pendingWrites: 0 },
    sessionActive: true,
    onConnect: vi.fn(),
    onReconnect: vi.fn(),
    onDisconnect: vi.fn(),
    onSyncNow: vi.fn(),
    userEmail: null,
    lastSyncTime: null,
  }
}

describe('Google Sheets controls', () => {
  it('keeps drafts local and saves just the ID from a Sheets link', () => {
    const props = settings()
    render(<GoogleSheetsSettings {...props} />)
    const input = screen.getByLabelText('Google Sheet ID')
    const save = screen.getByRole('button', { name: 'Save' })
    fireEvent.change(input, { target: { value: 'https://example.com/spreadsheets/d/abc' } })
    expect(save).toBeDisabled()
    fireEvent.change(input, { target: { value: ' https://docs.google.com/spreadsheets/d/abc-1_xyz/edit#gid=1 ' } })
    expect(props.setSheetId).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Sync Now' })).toBeDisabled()
    fireEvent.click(save)
    expect(props.setSheetId).toHaveBeenCalledExactlyOnceWith('abc-1_xyz')
  })

  it('starts pairing separately from connecting the current device', () => {
    const props = settings()
    const startPairing = vi.fn()
    render(<GoogleSheetsSettings {...props} sessionActive={false} onStartPairing={startPairing} />)
    fireEvent.click(screen.getByRole('button', { name: 'Get pairing code' }))
    expect(startPairing).toHaveBeenCalledOnce()
    expect(props.onConnect).not.toHaveBeenCalled()
  })

  it('keeps retry and close accessible during errors', () => {
    const props = settings()
    const close = vi.fn()
    render(<GoogleSheetsSettings {...props} onClose={close}
      syncState={{ status: 'error', lastError: 'Service unavailable', pendingWrites: 2 }} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Service unavailable')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry Sync' }))
    expect(props.onSyncNow).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(close).toHaveBeenCalledOnce()
  })

  it('leaves password recovery available after relay sign-in expires', () => {
    render(<GoogleSheetsSettings {...settings()} relayActive relayNeedsAuth sessionActive={false}
      syncState={{ status: 'error', lastError: 'Sign in to sync', pendingWrites: 1 }} />)
    expect(screen.getByLabelText('Sync password')).toBeEnabled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('distinguishes pending, offline, reconnect and local-only states', () => {
    const { rerender } = render(<SyncBadge status="synced" isOnline pendingWrites={2} />)
    expect(screen.getByText('2 pending')).toBeInTheDocument()
    rerender(<SyncBadge status="synced" isOnline={false} />)
    expect(screen.getByText('Offline')).toBeInTheDocument()
    rerender(<SyncBadge status="error" isOnline needsReconnect />)
    expect(screen.getByText('Reconnect')).toBeInTheDocument()
    rerender(<SyncBadge status="disconnected" isOnline />)
    expect(screen.getByText('Local only')).toBeInTheDocument()
  })
})
