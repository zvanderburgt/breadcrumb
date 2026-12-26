import { describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'

import { UnifiedScanDialog } from '@/components/UnifiedScanDialog'

const scanner = vi.hoisted(() => ({
  start: vi.fn<(...args: [unknown, unknown, (text: string) => Promise<void>]) => Promise<void>>().mockResolvedValue(undefined),
  stop: vi.fn().mockResolvedValue(undefined),
  clear: vi.fn(),
}))

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    start = scanner.start
    stop = scanner.stop
    clear = scanner.clear
  },
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
}))

describe('UnifiedScanDialog', () => {
  const renderDialog = () => render(
    <UnifiedScanDialog
      open={true}
      onClose={vi.fn()}
      onProductScanned={vi.fn()}
      onItemsExtracted={vi.fn()}
    />,
  )

  it('keeps one camera session and sends scans to the latest callback', async () => {
    vi.clearAllMocks()
    const original = vi.fn()
    const latest = vi.fn()
    const props = { open: true, onClose: vi.fn(), onItemsExtracted: vi.fn() }
    const { rerender, unmount } = render(<UnifiedScanDialog {...props} onProductScanned={original} />)
    await screen.findByText('Live camera active')
    rerender(<UnifiedScanDialog {...props} onProductScanned={latest} />)
    await act(() => scanner.start.mock.calls[0][2]('049000050127'))
    expect(latest).toHaveBeenCalledWith('Coca-Cola Classic 12-pack')
    expect(original).not.toHaveBeenCalled()
    expect(scanner.start).toHaveBeenCalledOnce()
    unmount()
    await waitFor(() => expect(scanner.clear).toHaveBeenCalledOnce())
    expect(scanner.stop).toHaveBeenCalledOnce()
  })

  it('releases the camera when permission arrives after closing', async () => {
    vi.clearAllMocks()
    let grantPermission!: () => void
    scanner.start.mockReturnValueOnce(new Promise<void>(resolve => { grantPermission = resolve }))
    const { unmount } = renderDialog()
    await waitFor(() => expect(scanner.start).toHaveBeenCalledOnce())
    unmount()
    grantPermission()
    await waitFor(() => expect(scanner.clear).toHaveBeenCalledOnce())
    expect(scanner.stop).toHaveBeenCalledOnce()
  })

  it('keeps the scan step free of the tips section', () => {
    renderDialog()

    expect(screen.getByRole('button', { name: 'Capture Photo for OCR' })).toBeInTheDocument()
    expect(screen.queryByText('Tips:')).not.toBeInTheDocument()
    expect(screen.queryByText('Barcodes are scanned automatically from the live camera feed')).not.toBeInTheDocument()
  })

  it('uses a full-screen layout on mobile while letting the camera preview fill the remaining space', () => {
    renderDialog()

    const dialog = screen.getByRole('dialog')
    const scanner = document.getElementById('unified-scan-reader')
    const scannerWrapper = scanner?.parentElement

    expect(dialog.className).toContain('inset-0')
    expect(dialog.className).toContain('h-dvh')
    expect(dialog.className).toContain('flex')
    expect(scanner).not.toBeNull()
    expect(scanner?.className).toContain('[&_video]:object-cover')
    expect(scanner?.className).toContain('[&>div]:h-full')
    expect(scannerWrapper?.className).toContain('flex-1')
    expect(scannerWrapper?.className).toContain('sm:min-h-[280px]')
  })
})
