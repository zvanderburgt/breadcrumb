/**
 * The consent redirect itself: it must ask for a code (not a token), ask for
 * offline access, and force the consent prompt — that combination is what makes
 * Google return a refresh token, and a refresh token is the difference between
 * "sign in once" and "sign in every launch". PKCE and the state check keep the
 * return from being forged or replayed.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { handleOAuthCodeRedirect, redirectToDeviceSignIn } from '@/lib/google-auth';

interface FakeLocationState {
  origin: string;
  hash: string;
  href: string;
  pathname: string;
  search: string;
}

let fakeLocation: FakeLocationState;

beforeEach(() => {
  window.localStorage.clear();
  fakeLocation = {
    origin: 'https://app.example.com',
    hash: '',
    href: 'https://app.example.com/',
    pathname: '/',
    search: '',
  };
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      get origin() {
        return fakeLocation.origin;
      },
      get hash() {
        return fakeLocation.hash;
      },
      set hash(value: string) {
        fakeLocation.hash = value;
      },
      get href() {
        return fakeLocation.href;
      },
      set href(value: string) {
        fakeLocation.href = value;
      },
      get pathname() {
        return fakeLocation.pathname;
      },
      get search() {
        return fakeLocation.search;
      },
    },
  });
  Object.defineProperty(window, 'history', {
    configurable: true,
    value: { replaceState: () => {} },
  });
});

afterEach(() => {
  window.localStorage.clear();
});

function paramsFromRedirect(href: string): URLSearchParams {
  return new URL(href).searchParams;
}

describe('device sign-in redirect', () => {
  it('asks for a code with offline access and a forced consent prompt', async () => {
    await redirectToDeviceSignIn('client-123', { sheetId: 'sheet-1', sheetName: 'GroceryList' });

    expect(fakeLocation.href.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')).toBe(true);
    const params = paramsFromRedirect(fakeLocation.href);
    expect(params.get('response_type')).toBe('code');
    expect(params.get('access_type')).toBe('offline');
    expect(params.get('prompt')).toBe('consent');
    expect(params.get('scope')).toContain('spreadsheets');
    expect(params.get('redirect_uri')).toBe('https://app.example.com');
    expect(params.get('client_id')).toBe('client-123');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get('state')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns the code, the verifier and the sheet that started the flow', async () => {
    await redirectToDeviceSignIn('client-123', { sheetId: 'sheet-1', sheetName: 'GroceryList' });
    const state = paramsFromRedirect(fakeLocation.href).get('state') as string;

    fakeLocation.search = `?code=the-code&state=${state}`;
    const result = handleOAuthCodeRedirect();

    if (result?.mode !== 'device') throw new Error('Expected a device sign-in');
    expect(result.code).toBe('the-code');
    expect(result.codeVerifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(result.sheetId).toBe('sheet-1');
    expect(result.sheetName).toBe('GroceryList');

    // Single use: the record is gone, so a replayed URL is ignored.
    expect(handleOAuthCodeRedirect()).toBeNull();
  });

  it('ignores a code that no sign-in on this device asked for', async () => {
    fakeLocation.search = '?code=planted&state=deadbeef';
    expect(handleOAuthCodeRedirect()).toBeNull();

    await redirectToDeviceSignIn('client-123');
    fakeLocation.search = '?code=planted&state=not-the-state-we-generated';
    expect(handleOAuthCodeRedirect()).toBeNull();
  });

  it('discards a pending record older than fifteen minutes', async () => {
    await redirectToDeviceSignIn('client-123');
    const state = paramsFromRedirect(fakeLocation.href).get('state') as string;

    const key = 'google_sheets_device_pending';
    const raw = JSON.parse(window.localStorage.getItem(key) as string) as { createdAt: number };
    window.localStorage.setItem(key, JSON.stringify({ ...raw, createdAt: Date.now() - 16 * 60 * 1000 }));

    fakeLocation.search = `?code=the-code&state=${state}`;
    expect(handleOAuthCodeRedirect()).toBeNull();
  });
});
