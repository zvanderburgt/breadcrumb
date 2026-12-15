import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { DiagnosticsPanel } from '@/components/DiagnosticsPanel'

it('keeps sync accessible and groups preferences, scanning, backups and diagnostics', async () => {
  const user = userEvent.setup()
  const onOpenSync = vi.fn()
  const onToggleSuggestions = vi.fn()
  render(
    <DiagnosticsPanel
      open
      onClose={vi.fn()}
      showSuggestions
      onToggleSuggestions={onToggleSuggestions}
      showConfidenceIndicators
      onToggleConfidenceIndicators={vi.fn()}
      hasLearningData
      onClearLearningData={vi.fn()}
      favoriteCount={2}
      onOpenFavorites={vi.fn()}
      learnedBrandCount={0}
      onOpenBrandTraining={vi.fn()}
      onOpenStats={vi.fn()}
      onOpenLearningTip={vi.fn()}
      onOpenSync={onOpenSync}
    />
  )
  expect(screen.queryByText('Clear All Caches')).toBeNull()
  const shopping = screen.getByRole('button', { name: /Shopping preferences/ })
  await user.click(shopping)
  await user.click(screen.getByRole('switch', { name: /Smart Suggestions/ }))
  expect(onToggleSuggestions).toHaveBeenCalledWith(false)
  await user.click(screen.getByRole('button', { name: /Scanning/ }))
  expect(shopping).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByText('Text recognition provider')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Data management/ }))
  expect(screen.getByText('Export Backup')).toBeVisible()
  expect(screen.getByText('Clear Learning Data')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Advanced/ }))
  expect(screen.getByText('Export Diagnostics')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Google Sheets Sync' }))
  expect(onOpenSync).toHaveBeenCalledOnce()
})
