import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import userEvent from '@testing-library/user-event'

vi.mock('@/hooks/use-google-sheets-sync', () => ({
  useGoogleSheetsSync: () => ({
    config: null,
    setConfig: vi.fn(),
    syncState: { status: 'disconnected', pendingWrites: 0 },
    isConnected: false,
    isSignedIn: false,
    userEmail: 'me@example.com',
    connect: vi.fn(),
    disconnect: vi.fn(),
    syncNow: vi.fn(),
    createDeletionTombstone: vi.fn(),
    deleteItemsPermanently: vi.fn(),
    restoreItems: vi.fn(),
    lastSyncTime: null,
    error: null,
  }),
}))

vi.mock('@/hooks/use-pwa-state', () => ({
  usePWAState: () => ({
    isOnline: true,
    serviceWorkerReady: true,
    pwaStatusLabel: 'Ready offline',
  }),
}))

vi.mock('@/hooks/use-pwa-install', () => ({
  usePWAInstall: () => ({
    canInstall: false,
    isStandalone: false,
    isIOS: false,
    isDismissed: false,
    triggerInstall: vi.fn(),
    dismiss: vi.fn(),
  }),
}))

let speak: (text: string) => void
vi.mock('@/hooks/use-voice-input', () => ({
  useVoiceInput: ({ onResult }: { onResult: typeof speak }) => {
    speak = onResult
    return { isListening: false, isSupported: true, toggleListening: vi.fn() }
  },
}))

const { renderRow, loadScanner } = vi.hoisted(() => ({
  renderRow: vi.fn(),
  loadScanner: vi.fn(),
}))
vi.mock('@/components/GroceryItemComponent', async importOriginal => {
  const { GroceryItemComponent: Row } = await importOriginal<typeof import('@/components/GroceryItemComponent')>()
  return {
    GroceryItemComponent: (props: ComponentProps<typeof Row>) => {
      renderRow()
      return <Row {...props} />
    },
  }
})
vi.mock('@/components/UnifiedScanDialog', () => {
  loadScanner()
  return { UnifiedScanDialog: () => <div>Camera started</div> }
})

import App from '@/App'

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false,
    addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {},
  }))
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    disconnect() {}
    unobserve() {}
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('App checked-state rendering', () => {
  it('shows a toggled item as checked in the list, not just in the progress bar', async () => {
    const user = userEvent.setup()

    window.localStorage.setItem('grocery-items', JSON.stringify([
      {
        id: 'item-1',
        name: 'Apples',
        checked: false,
        addedAt: 1,
        updatedAt: 1,
        updatedBy: 'me@example.com',
        category: 'produce',
        quantity: 1,
      },
      {
        id: 'item-2',
        name: 'Bananas',
        checked: false,
        addedAt: 2,
        updatedAt: 2,
        updatedBy: 'me@example.com',
        category: 'produce',
        quantity: 1,
      },
    ]))
    window.localStorage.setItem('item-relationships', JSON.stringify([]))
    window.localStorage.setItem('shopping-trips', JSON.stringify([]))
    window.localStorage.setItem('section-custom-names', JSON.stringify({}))
    window.localStorage.setItem('section-order', JSON.stringify([]))
    window.localStorage.setItem('collapsed-sections', JSON.stringify({}))
    window.localStorage.setItem('recipe-favorites', JSON.stringify([]))
    window.localStorage.setItem('learned-brands', JSON.stringify([]))
    window.localStorage.setItem('item-category-hints', JSON.stringify({}))
    window.localStorage.setItem('show-learning-tip', JSON.stringify(false))
    window.localStorage.setItem('show-suggestions', JSON.stringify(false))
    window.localStorage.setItem('show-confidence-indicators', JSON.stringify(true))

    render(<App />)

    const increase = await screen.findByRole('button', { name: 'Increase quantity of Apples' })
    await user.dblClick(increase)
    expect(await screen.findByRole('checkbox', { name: 'Apples, quantity 3' })).not.toBeChecked()
    await user.dblClick(screen.getByRole('button', { name: 'Decrease quantity of Apples' }))
    const checkbox = await screen.findByRole('checkbox', { name: 'Apples' })
    await user.click(checkbox)

    await waitFor(() => {
      expect(screen.getByText('50% complete')).toBeInTheDocument()
    })

    await waitFor(() => {
      expect(screen.getByText('Apples')).toHaveClass('line-through')
    })
  })
})

describe('Shopping flow', () => {
  it('keeps the list still while typing and loads the camera only when requested', async () => {
    const user = userEvent.setup()
    localStorage.setItem('grocery-items', JSON.stringify([{ id: 'bread', name: 'Bread', checked: false, addedAt: 1 }]))
    render(<App />)
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Bread' })).toBeVisible())
    expect(renderRow).toHaveBeenCalled()
    renderRow.mockClear()
    await user.type(screen.getByRole('textbox', { name: 'Add grocery item' }), 'eggs')
    expect(renderRow).not.toHaveBeenCalled()
    expect(loadScanner).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Open tools' }))
    await user.click(screen.getByRole('button', { name: 'Scan with camera' }))
    expect(await screen.findByText('Camera started')).toBeVisible()
    expect(loadScanner).toHaveBeenCalledOnce()
  })

  it('uses the pending row for voice quantity changes and the checked row for uncheck', () => {
    localStorage.setItem('grocery-items', JSON.stringify([
      { id: 'old', name: 'Milk', checked: true, addedAt: 1 },
      { id: 'new', name: 'Milk', checked: false, addedAt: 2 },
    ]))
    render(<App />)
    act(() => speak('increase milk by 2'))
    expect(screen.getByRole('checkbox', { name: 'Milk, quantity 3' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Milk' })).toBeChecked()
    act(() => speak('uncheck milk'))
    expect(screen.getByRole('checkbox', { name: 'Milk' })).not.toBeChecked()
    act(() => speak('check milk'))
    expect(screen.getByRole('checkbox', { name: 'Milk' })).toBeChecked()
  })

  it('starts with entry, ignores empty Enter and keeps unfamiliar items without a modal', async () => {
    const user = userEvent.setup()
    render(<App />)
    const input = screen.getByRole('textbox', { name: 'Add grocery item' })
    await user.type(input, '{Enter}Birthday card for Sam{Enter}')
    const choose = await screen.findByRole('button', { name: /Choose section for Birthday Card/i })
    await waitFor(() => expect(choose).toBeVisible())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(input).toHaveFocus()
    expect(localStorage.getItem('section-order')).toBeNull()
  })

  it('moves focus to the completed section and makes a re-added item visible again', async () => {
    const user = userEvent.setup()
    localStorage.setItem('grocery-items', JSON.stringify([{ id: 'milk', name: 'Milk', checked: false, addedAt: 1 }]))
    render(<App />)
    const milk = await screen.findByRole('checkbox', { name: 'Milk' })
    milk.focus()
    await user.keyboard(' ')
    expect(await screen.findByRole('button', { name: 'Finish trip' })).toBeVisible()
    expect(screen.getByRole('progressbar', { name: 'Shopping progress' })).toHaveAttribute('aria-valuenow', '100')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Expand section Dairy & Eggs' })).toHaveFocus())
    await user.type(screen.getByRole('textbox', { name: 'Add grocery item' }), '2 milk{Enter}')
    expect(await screen.findByRole('checkbox', { name: 'Milk, quantity 2' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Milk' })).toBeChecked()
    expect(screen.queryByRole('button', { name: 'Finish trip' })).toBeNull()
  })

  it('uses the learned route until a deliberate move and restores it on reset', async () => {
    const user = userEvent.setup()
    const items = ['Milk', 'Apples', 'Bread'].map(name => ({ id: name, name, addedAt: 1, checked: false }))
    const trips = [1, 2].map(date => ({
      date, id: String(date), items: ['bread', 'apple', 'milk'].map((name, position) => ({ name, position, checkedAt: date + position })),
    }))
    localStorage.setItem('grocery-items', JSON.stringify(items))
    localStorage.setItem('shopping-trips', JSON.stringify(trips))
    localStorage.setItem('section-order', JSON.stringify(['dairy']))
    const { container } = render(<App />)
    const order = () => Array.from(container.querySelectorAll('li h2'), el => el.textContent)
    const action = async (name: string) => user.click(await screen.findByRole('button', { name }))
    const learned = ['Bakery', 'Produce', 'Dairy & Eggs']
    await waitFor(() => expect(order()).toEqual(learned))
    await action('Open tools')
    await action('Organize sections')
    await action('Move Produce up')
    await waitFor(() => expect(order()).toEqual(['Produce', 'Bakery', 'Dairy & Eggs']))
    expect(JSON.parse(localStorage.getItem('section-order')!)).toEqual(['produce', 'bakery', 'dairy'])
    await action('Done')
    await action('Open tools')
    await action('Use learned order')
    await waitFor(() => expect(order()).toEqual(learned))
    expect(localStorage.getItem('section-order')).toBe('[]')
  })

  it('keeps a bulk draft on Escape and clears it after adding', async () => {
    const user = userEvent.setup()
    render(<App />)
    const openBulk = async () => {
      await user.click(screen.getByRole('button', { name: 'Open tools' }))
      await user.click(screen.getByRole('button', { name: 'Bulk add text' }))
      return screen.findByRole('textbox', { name: 'Grocery items' })
    }
    await user.type(await openBulk(), 'milk{Enter}bread')
    await user.keyboard('{Escape}')
    expect(await openBulk()).toHaveValue('milk\nbread')
    await user.click(screen.getByRole('button', { name: 'Add Items' }))
    expect(await screen.findByRole('checkbox', { name: 'Bread' })).toBeInTheDocument()
    expect(await openBulk()).toHaveValue('')
  })

  it('collapses suggestions while shopping and keeps dismissal out of saved preferences', async () => {
    const user = userEvent.setup()
    localStorage.setItem('grocery-items', JSON.stringify(
      ['Milk', 'Bread'].map(name => ({ id: name, name, checked: false, addedAt: 1 }))
    ))
    localStorage.setItem('item-relationships', JSON.stringify(
      ['butter', 'coffee', 'cereal'].map(item2 => ({ item1: 'milk', item2, strength: 0.5, lastUpdated: 1 }))
    ))
    localStorage.setItem('show-suggestions', 'true')
    render(<App />)
    const toggle = () => screen.getByRole('button', { name: 'Suggestions (3)' })
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    await user.click(await screen.findByRole('checkbox', { name: 'Bread' }))
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle())
    expect(screen.getByRole('button', { name: 'Add Butter' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Dismiss suggestions for this trip' }))
    expect(screen.queryByRole('region', { name: 'Smart suggestions' })).toBeNull()
    expect(localStorage.getItem('show-suggestions')).toBe('true')
  })
})
