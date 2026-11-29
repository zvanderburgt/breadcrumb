/**
 * "It makes me sign in every time I open it."
 *
 * A launch that has a live Google session in the browser can renew silently,
 * but that renewal is a GIS popup round-trip, and an installed app on Android
 * opens as a fresh browsing context where the popup cannot answer. What every
 * other launch had in common: no way to renew a token without a human.
 *
 * A device that has signed in once can hold its own refresh token, and
 * renewing then costs one same-origin fetch — no Google UI, no popup, no
 * gesture. These tests pin that: the launch path must renew from the saved
 * refresh token even when Google Identity Services never loads.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { getAccessToken, isSignedIn, signOut, trySilentSignIn } from '@/lib/google-auth';
import {
  DEVICE_ACCESS_KEY,
  DEVICE_SESSION_KEY,
  exchangeDeviceCode,
  getDeviceSession,
  setDeviceSession,
} from '@/lib/device-auth';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(typeof input === 'string' ? input : input.toString(), init)
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  // Module state (the in-memory token) outlives a test file, so clear it the way
  // a real sign-out would rather than trusting an empty localStorage alone.
  signOut();
  window.localStorage.clear();
  window.sessionStorage.clear();
  delete (window as unknown as { google?: unknown }).google;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('device session renewal', () => {
  it('renews on a cold launch from the saved refresh token, with no Google session', async () => {
    // Exactly the installed-app launch: storage survives, nothing else does.
    window.localStorage.setItem(
      DEVICE_SESSION_KEY,
      JSON.stringify({ refreshToken: 'refresh-1', signedInAt: Date.now() })
    );

    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/api/oauth/token')) {
        return jsonResponse({ ok: true, accessToken: 'fresh-access', expiresIn: 3600 });
      }
      return jsonResponse({ ok: false, error: `unexpected ${url}` }, 404);
    });

    await expect(getAccessToken()).resolves.toBe('fresh-access');
    expect(isSignedIn()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a silent sign-in success on launch so the app never asks for a tap', async () => {
    window.localStorage.setItem(
      DEVICE_SESSION_KEY,
      JSON.stringify({ refreshToken: 'refresh-1', signedInAt: Date.now() })
    );
    mockFetch(() => jsonResponse({ ok: true, accessToken: 'fresh-access', expiresIn: 3600 }));

    await expect(trySilentSignIn()).resolves.toBe(true);
  });

  it('drops the device session when Google refuses the refresh, so the app can ask once', async () => {
    window.localStorage.setItem(
      DEVICE_SESSION_KEY,
      JSON.stringify({ refreshToken: 'expired', signedInAt: Date.now() })
    );
    mockFetch(() => jsonResponse({ ok: false, error: 'Token has been expired or revoked' }, 401));

    await expect(trySilentSignIn()).resolves.toBe(false);
    expect(getDeviceSession()).toBeNull();
  });

  it('stores the refresh token when the sign-in code is exchanged', async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.endsWith('/api/oauth/exchange')) {
        const body = JSON.parse(String(init?.body)) as Record<string, string>;
        expect(body.code).toBe('auth-code');
        expect(body.codeVerifier).toBe('verifier-1');
        return jsonResponse({
          ok: true,
          accessToken: 'first-access',
          refreshToken: 'refresh-9',
          expiresIn: 3600,
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const result = await exchangeDeviceCode({
      code: 'auth-code',
      codeVerifier: 'verifier-1',
      redirectUri: 'https://app.example.com',
      sheetId: 'sheet-1',
      sheetName: 'GroceryList',
    });

    expect(result.ok).toBe(true);
    expect(getDeviceSession()?.refreshToken).toBe('refresh-9');
    expect(getDeviceSession()?.sheetId).toBe('sheet-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // And a later launch renews without Google: drop the cached access token,
    // which is all an hour of shelf life amounts to.
    window.localStorage.removeItem(DEVICE_ACCESS_KEY);
    mockFetch(() => jsonResponse({ ok: true, accessToken: 'second-access', expiresIn: 3600 }));
    await expect(getAccessToken()).resolves.toBe('second-access');
  });

  it('sets no session and reports the reason when the exchange fails', async () => {
    mockFetch(() => jsonResponse({ ok: false, error: 'redirect_uri_mismatch' }, 400));

    const result = await exchangeDeviceCode({
      code: 'auth-code',
      codeVerifier: 'verifier-1',
      redirectUri: 'https://app.example.com',
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/redirect_uri_mismatch/);
    expect(getDeviceSession()).toBeNull();
  });
});
