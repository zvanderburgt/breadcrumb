import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { DiagnosticsPanel } from '@/components/DiagnosticsPanel'
import { getVisionApiKey } from '@/lib/ocr-vision'
import { getOcrProvider } from '@/lib/ocr-provider'

function renderSettings() {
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
  return { user, onOpenSync, onToggleSuggestions }
}

it('keeps sync accessible and groups preferences, scanning, backups and diagnostics', async () => {
  const { user, onOpenSync, onToggleSuggestions } = renderSettings()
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

it('isolates Codex and Claude keys and resets the draft on provider changes', async () => {
  const { user } = renderSettings()
  await user.click(screen.getByRole('button', { name: /Scanning/ }))
  const codex = screen.getByRole('button', { name: 'Codex' })
  await user.click(codex)
  await user.type(screen.getByLabelText('OpenAI API key'), 'first')
  await user.click(screen.getByRole('button', { name: 'Save Key' }))
  expect(getVisionApiKey('codex')).toBe('first')
  await user.type(screen.getByLabelText('OpenAI API key'), 'unsaved')
  await user.click(screen.getByRole('button', { name: 'Claude' }))
  expect(getOcrProvider()).toBe('claude')
  expect(screen.getByLabelText('Anthropic API key')).toHaveValue('')
  expect(screen.getByRole('button', { name: 'Save Key' })).toBeDisabled()
  expect(getVisionApiKey('claude')).toBeNull()
  await user.click(codex)
  await user.click(screen.getByRole('button', { name: 'Clear' }))
  expect(getVisionApiKey('codex')).toBeNull()
})
