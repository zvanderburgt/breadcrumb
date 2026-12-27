import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '@/App'
import pair, { config as pairRoute } from '../../netlify/functions/oauth-pair.mts'
import claim, { config as claimRoute } from '../../netlify/functions/oauth-claim.mts'

// Keep the real Netlify handlers and their shared store across simulated devices.
vi.mock('@netlify/blobs', () => {
  const records = new Map<string, unknown>()
  return {
    getStore: (name: string) => ({
      setJSON: (key: string, value: unknown) => records.set(`${name}/${key}`, value),
      get: (key: string) => records.get(`${name}/${key}`),
      delete: (key: string) => records.delete(`${name}/${key}`),
    }),
  }
})

beforeEach(() => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '')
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

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function mockPairingServices() {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client')
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret')
  // No existing Google session for automatic sign-in.
  const initTokenClient = ({ error_callback }: { error_callback: () => void }) => ({
    requestAccessToken: error_callback,
  })
  vi.stubGlobal('google', { accounts: { oauth2: { initTokenClient } } })
  const request = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === pairRoute.path) return pair(new Request(new URL(url, location.origin), options))
    if (url === claimRoute.path) return claim(new Request(new URL(url, location.origin), options))
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(options?.body as string)
      if (form.get('code') === 'google-consent') return Response.json({ refresh_token: 'test-refresh' })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', request)
  return request
}

it.each(['same', 'new'])('pairs a second device when Google returns to the %s tab', async (tab) => {
  const request = mockPairingServices()
  const phone = render(<App />)
  fireEvent.click(screen.getByRole('button', { name: /Google Sheets sync,/ }))
  fireEvent.change(await screen.findByLabelText('Google Sheet ID'), { target: { value: 'family-list' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  // Intercept only the outbound navigation. On return, real replaceState must
  // clear location.search so a sign-in handler cannot silently swallow the code.
  const originalLocation = window.location
  const outbound = { origin: originalLocation.origin, href: '' }
  vi.stubGlobal('location', outbound)
  fireEvent.click(screen.getByRole('button', { name: 'Get pairing code' }))
  vi.stubGlobal('location', originalLocation)
  const consent = new URL(outbound.href)
  expect(consent.hostname).toBe('accounts.google.com')
  const state = consent.searchParams.get('state')
  expect(state).toBeTruthy()
  phone.unmount()

  if (tab === 'new') sessionStorage.clear()
  const callback = `/?code=google-consent&state=${state}`
  window.history.replaceState({}, '', callback)
  const returned = render(<App />)
  const dialog = await screen.findByRole('alertdialog', { name: 'Pairing code' })
  const code = within(dialog).getByText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  expect(code).toBeVisible()
  const displayedCode = code.textContent
  expect(location.search).toBe('')
  returned.unmount()

  // Reopening the callback must not request another pairing code.
  window.history.replaceState({}, '', callback)
  const replay = render(<App />)
  expect(request.mock.calls.filter(([url]) => url === pairRoute.path)).toHaveLength(1)
  expect(request).not.toHaveBeenCalledWith('/api/oauth/exchange', expect.anything())
  replay.unmount()

  localStorage.clear()
  sessionStorage.clear()
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: /Google Sheets sync,/ }))
  const input = await screen.findByLabelText('Pairing code')
  expect(screen.getByLabelText('Google Sheet ID')).toHaveValue('')
  fireEvent.change(input, { target: { value: displayedCode } })
  fireEvent.click(screen.getByRole('button', { name: 'Pair' }))
  expect(await screen.findByRole('button', { name: 'Unpair this device' })).toBeVisible()
  expect(screen.getByLabelText('Google Sheet ID')).toHaveValue('family-list')
})

it('shows the pairing code on return from Google even with a different sign-in pending', async () => {
  const device = { state: 'other', codeVerifier: 'verifier', createdAt: Date.now() }
  localStorage.setItem('google_sheets_device_pending', JSON.stringify(device))
  localStorage.setItem('google_sheets_pair_pending', JSON.stringify({
    state: 'pair-state', sheetId: 'sheet-1', sheetName: 'Groceries', createdAt: Date.now(),
  }))
  // Use real history so removing the query also changes what the next handler sees.
  window.history.replaceState({}, '', '/?code=google-code&state=pair-state')
  const request = vi.fn(async (url: string, _options?: RequestInit) =>
    url === '/api/oauth/pair'
      ? Response.json({ ok: true, code: 'ABCD-EFGH', expiresAt: Date.now() + 600000 })
      : new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', request)

  render(<App />)

  const dialog = await screen.findByRole('alertdialog', { name: 'Pairing code' })
  expect(dialog).toHaveTextContent('ABCD-EFGH')
  expect(dialog).not.toHaveTextContent('google-code')
  expect(window.location.search).toBe('')
  expect(localStorage.getItem('google_sheets_device_pending')).toBe(JSON.stringify(device))
  const exchanges = request.mock.calls.filter(([url]) => url.startsWith('/api/oauth/'))
  expect(exchanges).toHaveLength(1)
  expect(exchanges[0][0]).toBe('/api/oauth/pair')
  expect(JSON.parse(exchanges[0][1]?.body as string)).toEqual({
    code: 'google-code', sheetId: 'sheet-1', sheetName: 'Groceries', redirectUri: window.location.origin,
  })
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
})

it('shows the reason if the server cannot issue a code after consent', async () => {
  sessionStorage.setItem('google_sheets_oauth_pending', JSON.stringify({
    mode: 'pair', state: 'previous-version', sheetId: 'sheet-1',
  }))
  window.history.replaceState({}, '', '/?code=google-code&state=previous-version')
  vi.stubGlobal('fetch', async () =>
    Response.json({ ok: false, error: 'Pairing storage is unavailable' }, { status: 503 }))

  render(<App />)

  expect(await screen.findByText('Pairing storage is unavailable')).toBeVisible()
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

it('lets the other device enter the code without a spreadsheet ID or Google sign-in', async () => {
  const request = vi.fn(async (url: string, _options?: RequestInit) =>
    url === '/api/oauth/claim'
      ? Response.json({ ok: true, sheetId: 'sheet-1', refreshToken: 'refresh' })
      : new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', request)
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: /Google Sheets sync,/ }))
  const input = await screen.findByLabelText('Pairing code')
  expect(screen.getByRole('button', { name: 'Get pairing code' })).toBeDisabled()
  fireEvent.change(input, { target: { value: 'ABCD-EFGH' } })
  fireEvent.click(screen.getByRole('button', { name: 'Pair' }))

  expect(await screen.findByRole('button', { name: 'Unpair this device' })).toBeVisible()
  expect(screen.getByLabelText('Google Sheet ID')).toHaveValue('sheet-1')
  expect(request).toHaveBeenCalledWith('/api/oauth/claim', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ code: 'ABCD-EFGH' }),
  }))
})
