/**
 * Regression cover for the "sign in again every time" report.
 *
 * The old flow decided `signedIn` once per page load from sessionStorage and
 * then gated every sync on it, so an empty sessionStorage (reopened PWA, new
 * tab) or a lapsed hourly token left the app waiting for a consent screen
 * nobody had been told to open. When a sync did hit the expiry it dropped the
 * session silently - no toast, no retry - and the pending push sat in
 * localStorage until the user found Connect in Settings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';

const engine = vi.hoisted(() => ({
  sync: vi.fn(),
  ensureSheets: vi.fn(),
}));

vi.mock('@/lib/sync-engine', () => ({
  createSyncEngine: () => ({ sync: engine.sync, ensureSheets: engine.ensureSheets }),
}));

vi.mock('sonner', () => {
  const toast = Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  });
  return { toast };
});

vi.mock('@/lib/google-auth', () => {
  class AuthRequiredError extends Error {
    constructor(message = 'Google sign-in required') {
      super(message);
      this.name = 'AuthRequiredError';
    }
  }

  return {
    AuthRequiredError,
    initGoogleAuth: vi.fn(() => Promise.resolve()),
    isInitialized: vi.fn(() => true),
    isSignedIn: vi.fn(() => false),
    trySilentSignIn: vi.fn(() => Promise.resolve(false)),
    getAccessToken: vi.fn(() => Promise.resolve('token')),
    handleOAuthRedirect: vi.fn(() => null),
    handleDeviceSignInReturn: vi.fn(() => null),
    handleOAuthCodeRedirect: vi.fn(() => null),
    redirectToDeviceSignIn: vi.fn(() => Promise.resolve()),
    redirectToGoogleOAuth: vi.fn(),
    redirectToGoogleOAuthCode: vi.fn(),
    signOut: vi.fn(),
  };
});

import { toast } from 'sonner';
import { AuthRequiredError, trySilentSignIn } from '@/lib/google-auth';
import {
  readPendingDeletions,
  useGoogleSheetsSync,
  writePendingDeletions,
} from '@/hooks/use-google-sheets-sync';
import type { GroceryItem } from '@/lib/types';
import { SheetsError } from '@/lib/sheets-api';

const CONFIG_KEY = 'google-sheets-config';

const milk: GroceryItem = { id: 'milk', name: 'Milk', checked: false, addedAt: 100, updatedAt: 100 };

function configureSheet(): void {
  window.localStorage.setItem(
    CONFIG_KEY,
    JSON.stringify({ sheetId: 'sheet-1', sheetName: 'GroceryList', syncEnabled: true })
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  engine.sync.mockReset();
  engine.ensureSheets.mockReset();
  engine.sync.mockResolvedValue({ items: [], deletions: new Map() });
  engine.ensureSheets.mockResolvedValue({ itemsTab: true, deletionsTab: true });
  vi.mocked(trySilentSignIn).mockReset();
  vi.mocked(trySilentSignIn).mockResolvedValue(false);
  vi.mocked(toast.error).mockClear();
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client-123');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('google sheets auth recovery', () => {
  it('renews from the existing Google session on mount instead of waiting for a click', async () => {
    configureSheet();
    vi.mocked(trySilentSignIn).mockResolvedValue(true);

    const { result } = renderHook(() =>
      useGoogleSheetsSync({ localItems: [milk], onItemsChange: vi.fn(), userEmail: 'me@example.com' })
    );

    await waitFor(() => expect(result.current.isSignedIn).toBe(true));
    expect(trySilentSignIn).toHaveBeenCalled();
    expect(result.current.needsReconnect).toBe(false);
  });

  it('treats a 401 that survives the refresh as a reconnect, not a generic failure', async () => {
    configureSheet();
    vi.mocked(trySilentSignIn).mockResolvedValue(true);
    engine.sync.mockRejectedValueOnce(new SheetsError('Request had invalid authentication credentials', 'auth', 401));

    const { result } = renderHook(() =>
      useGoogleSheetsSync({ localItems: [milk], onItemsChange: vi.fn(), userEmail: 'me@example.com' })
    );

    await waitFor(() => expect(result.current.needsReconnect).toBe(true));
    expect(result.current.syncState.lastError).not.toMatch(/^Sync failed/);
    expect(toast.error).toHaveBeenCalled();
  });

  it('never asks Google for a token when no sheet is configured', async () => {
    const { result } = renderHook(() =>
      useGoogleSheetsSync({ localItems: [milk], onItemsChange: vi.fn(), userEmail: 'me@example.com' })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(trySilentSignIn).not.toHaveBeenCalled();
    expect(result.current.isSignedIn).toBe(false);
  });

  it('starts signed in on a later launch from the device’s saved refresh token', async () => {
    // The installed-app launch: no live Google session, nothing in memory — just
    // the refresh token from the one time the user signed in.
    configureSheet();
    window.localStorage.setItem(
      'breadcrumb-device-session',
      JSON.stringify({ refreshToken: 'refresh-1', sheetId: 'sheet-1', signedInAt: Date.now() })
    );

    const { result } = renderHook(() =>
      useGoogleSheetsSync({ localItems: [milk], onItemsChange: vi.fn(), userEmail: 'me@example.com' })
    );

    await waitFor(() => expect(result.current.isSignedIn).toBe(true));
    expect(result.current.needsReconnect).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('keeps the pending push and offers one reconnect tap when a sync loses the session', async () => {
    configureSheet();
    vi.mocked(trySilentSignIn).mockResolvedValue(true);
    engine.sync.mockRejectedValueOnce(new AuthRequiredError('Google sign-in expired'));

    const { result } = renderHook(() =>
      useGoogleSheetsSync({ localItems: [milk], onItemsChange: vi.fn(), userEmail: 'me@example.com' })
    );

    await waitFor(() => expect(engine.sync).toHaveBeenCalled());
    await waitFor(() => expect(result.current.needsReconnect).toBe(true));

    // The intent to push survives the failure, so nothing is lost while the
    // user gets a single tap back in.
    writePendingDeletions([{ id: 'milk', deletedAt: Date.now(), deviceId: 'device-1' }]);
    expect(readPendingDeletions()).toHaveLength(1);

    const toastOptions = vi.mocked(toast.error).mock.calls.at(-1)?.[1] as
      | { action?: { label?: string } }
      | undefined;
    expect(toastOptions?.action?.label).toBe('Reconnect');

    await act(async () => {
      const ok = await result.current.reconnect();
      expect(ok).toBe(true);
    });

    await waitFor(() => expect(result.current.needsReconnect).toBe(false));
    expect(readPendingDeletions()).toEqual([]);
  });

  it('reports a failed reconnect instead of dropping back to a silent dead end', async () => {
    configureSheet();
    vi.mocked(trySilentSignIn).mockResolvedValue(true);
    engine.sync.mockRejectedValueOnce(new AuthRequiredError('Google sign-in expired'));

    const { result } = renderHook(() =>
      useGoogleSheetsSync({ localItems: [milk], onItemsChange: vi.fn(), userEmail: 'me@example.com' })
    );

    await waitFor(() => expect(result.current.needsReconnect).toBe(true));

    vi.mocked(trySilentSignIn).mockResolvedValue(false);

    await act(async () => {
      const ok = await result.current.reconnect();
      expect(ok).toBe(false);
    });

    expect(result.current.needsReconnect).toBe(true);
    expect(result.current.syncState.status).toBe('error');
    expect(result.current.error).toMatch(/Connect in Settings/);
  });
});

it('removes a remotely deleted item while preserving a newer undo', async () => {
  configureSheet();
  vi.mocked(trySilentSignIn).mockResolvedValue(true);
  const change = vi.fn();
  engine.sync.mockResolvedValue({
    items: [],
    deletions: new Map([['milk', { id: 'milk', deletedAt: 200 }]]),
  });
  const { result } = renderHook(() =>
    useGoogleSheetsSync({ localItems: [milk], onItemsChange: change })
  );
  await waitFor(() => expect(result.current.syncState.status).toBe('synced'));
  const update = change.mock.calls[0][0];
  expect(update([milk])).toEqual([]);
  const restored = { ...milk, revivedAt: 300 };
  expect(update([restored])).toEqual([restored]);
});

it('keeps an edit pending when an earlier request finishes', async () => {
  configureSheet();
  vi.mocked(trySilentSignIn).mockResolvedValue(true);
  let finish!: () => void;
  engine.sync.mockReturnValueOnce(new Promise((resolve) => {
    finish = () => resolve({ items: [milk], deletions: new Map() });
  }));
  const change = vi.fn();
  const { result, rerender } = renderHook(
    (items) => useGoogleSheetsSync({ localItems: items, onItemsChange: change }),
    { initialProps: [milk] }
  );
  await waitFor(() => expect(engine.sync).toHaveBeenCalledOnce());
  const edited = { ...milk, name: 'Oat milk', updatedAt: 300 };
  rerender([edited]);
  await act(async () => finish());
  expect(change.mock.calls[0][0]([edited])[0].name).toBe('Oat milk');
  expect(result.current.syncState.pendingWrites).toBe(1);
  expect(window.localStorage.getItem('google-sheets-dirty')).toBe('true');
});

describe('adaptive polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    configureSheet();
    vi.mocked(trySilentSignIn).mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function advance(ms: number) {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }

  async function startPolling() {
    const hook = renderHook(() => {
      const [items, setItems] = useState<GroceryItem[]>([]);
      return useGoogleSheetsSync({
        localItems: items, onItemsChange: setItems, autoSync: true, syncInterval: 60000,
      });
    });
    await advance(0);
    expect(engine.sync).toHaveBeenCalledOnce();
    return hook;
  }

  it('slows down after quiet pulls and speeds up for remote changes without writes', async () => {
    const hook = await startPolling();
    await advance(14999);
    expect(engine.sync).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(engine.sync).toHaveBeenCalledTimes(2);
    await advance(29999);
    expect(engine.sync).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(engine.sync).toHaveBeenCalledTimes(3);
    await advance(59999);
    expect(engine.sync).toHaveBeenCalledTimes(3);
    engine.sync.mockResolvedValue({ items: [milk], deletions: new Map(), writtenRows: 0, appendedRows: 0 });
    await advance(1);
    expect(engine.sync).toHaveBeenCalledTimes(4);
    await advance(14999);
    expect(engine.sync).toHaveBeenCalledTimes(4);
    await advance(1);
    expect(engine.sync).toHaveBeenCalledTimes(5);
    hook.unmount();
    await advance(60000);
    expect(engine.sync).toHaveBeenCalledTimes(5);
  });

  it('cancels a coalesced push and the poll timer on disconnect', async () => {
    const hook = await startPolling();
    await act(async () => hook.result.current.syncNow());
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(2);
    act(() => hook.result.current.disconnect());
    expect(vi.getTimerCount()).toBe(0);
    await advance(60000);
    expect(engine.sync).toHaveBeenCalledOnce();
  });

  it('pauses while hidden or offline and resumes when visible and online', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    await startPolling();
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(90000);
    expect(engine.sync).toHaveBeenCalledOnce();
    network.mockReturnValue(false);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(90000);
    expect(engine.sync).toHaveBeenCalledOnce();
    network.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(engine.sync).toHaveBeenCalledTimes(2);
  });
});

it('leaves the list and local storage untouched on a quiet sync', async () => {
  configureSheet();
  vi.mocked(trySilentSignIn).mockResolvedValue(true);
  engine.sync.mockResolvedValue({ items: [{ ...milk, isTombstone: false }], deletions: new Map() });
  const change = vi.fn();
  const { result } = renderHook(() => useGoogleSheetsSync({ localItems: [milk], onItemsChange: change }));
  await waitFor(() => expect(result.current.syncState.status).toBe('synced'));
  expect(change).not.toHaveBeenCalled();
  expect(window.localStorage.getItem('google-sheets-pending-deletions')).toBeNull();
  expect(JSON.parse(window.localStorage.getItem(CONFIG_KEY)!)).not.toHaveProperty('lastSyncAt');
  expect(result.current.lastSyncTime).toBeTruthy();
});

it('ignores a response from the previous sheet after a switch', async () => {
  configureSheet();
  vi.mocked(trySilentSignIn).mockResolvedValue(true);
  let finish!: () => void;
  engine.sync.mockReturnValueOnce(new Promise((resolve) => {
    finish = () => resolve({ items: [milk], deletions: new Map() });
  }));
  const change = vi.fn();
  const { result } = renderHook(() => useGoogleSheetsSync({ localItems: [], onItemsChange: change }));
  await waitFor(() => expect(engine.sync).toHaveBeenCalledOnce());
  await act(async () => result.current.setConfig({ sheetId: 'sheet-2' }));
  await waitFor(() => expect(engine.sync).toHaveBeenCalledTimes(2));
  await act(async () => finish());
  expect(change).not.toHaveBeenCalled();
  expect(result.current.syncState.status).toBe('synced');
});
