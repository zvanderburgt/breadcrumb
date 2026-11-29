/**
 * Google Identity Services auth for the Sheets integration.
 *
 * Changes from the previous implementation, all of them about not getting stuck
 * or leaking:
 *  - **Single-flight refresh.** Refresh used to keep one resolver slot in module
 *    state; when two calls raced (a sync's read and its write), the second
 *    overwrote the first and that promise never settled, leaving the sync locked
 *    in `syncing` forever. All callers now share one in-flight promise.
 *  - **No redirect from inside a data call.** `getAccessToken()` throws
 *    `AuthRequiredError` instead of navigating the page away mid-sync; only the
 *    explicit `connect()` action redirects, so a pending edit is never lost to a
 *    surprise navigation.
 *  - **`state` is generated, stored and verified.** It used to be written to
 *    storage and never read back, and the redirect path replaced it with sheet
 *    metadata, so the OAuth response was accepted from anyone.
 *  - **Token never logged.** The old code console.logged the GIS token response
 *    and the full page URL (which carries `access_token` in the fragment). It is
 *    persisted in localStorage (one-hour, spreadsheets-only) so a relaunch does
 *    not cost a fresh Google prompt — see `tokenStore()` for that trade.
 *
 * The pending OAuth record stays in sessionStorage, one per tab per attempt.
 *
 * The implicit flow stays the default for the device you are using: switching
 * everyone to code+PKCE would break existing connections for no visible gain.
 * The **code** flow exists for one job only — "Pair a device", which needs an
 * offline refresh token to hand to a device that cannot show Google's consent
 * screen (see `paired-auth.ts`). Two redirect entry points, two separate pending
 * records: a token return can never be mistaken for a pairing return.
 */

import {
  clearDeviceSession,
  getDeviceAccessToken,
  hasDeviceSession,
} from '@/lib/device-auth';

const SCOPES = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_STORAGE_KEY = 'google_sheets_access_token';
const TOKEN_EXPIRY_KEY = 'google_sheets_token_expiry';
const OAUTH_PENDING_KEY = 'google_sheets_oauth_pending';
/**
 * The device sign-in record lives in localStorage, not sessionStorage: the flow
 * leaves the app for accounts.google.com and comes back, and an installed app on
 * Android can return in a fresh browsing context where sessionStorage is gone —
 * which would strand the PKCE verifier and fail the exchange for no visible
 * reason. It is single-use, state-checked and expires in fifteen minutes.
 */
const DEVICE_PENDING_KEY = 'google_sheets_device_pending';
const DEVICE_PENDING_TTL_MS = 15 * 60 * 1000;

const TOKEN_SAFETY_WINDOW_MS = 60_000;

/**
 * How long a token request may go unanswered before the caller gets a
 * recoverable error. GIS answers in well under a second when it can renew from
 * the Google session; a blocked or dismissed request never answers at all.
 */
const TOKEN_REQUEST_TIMEOUT_MS = 15_000;

export class AuthRequiredError extends Error {
  constructor(message = 'Google sign-in required') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

/** `token` = implicit-flow return; `pair` = code-flow return for pairing. */
type OAuthMode = 'token' | 'pair';

interface PendingOAuth {
  state: string;
  sheetId?: string;
  sheetName?: string;
  mode?: OAuthMode;
}

export interface PairingRedirectResult {
  code: string;
  sheetId?: string;
  sheetName?: string;
}

export interface RedirectResult {
  token: string;
  sheetId?: string;
  sheetName?: string;
}

let tokenClient: unknown = null;
let accessToken: string | null = null;
let tokenExpiry = 0;
let clientId: string | null = null;
let tokenResolver: ((token: string) => void) | null = null;
let tokenRejecter: ((error: Error) => void) | null = null;
let refreshPromise: Promise<string> | null = null;

/**
 * Where the access token lives.
 *
 * It was sessionStorage, which is the safer default — nothing left on disk —
 * but it costs a sign-in on every launch: sessionStorage dies with the tab, and
 * on Android an installed app is a fresh browsing context each time it opens, so
 * "Reconnect" came back on every single launch. What is persisted is a one-hour,
 * spreadsheets-only access token, and the paired-session refresh token already
 * lives in localStorage; keeping this one there trades a marginal XSS surface
 * for not asking the user to sign in every time they open the app.
 *
 * localStorage first, sessionStorage as the fallback when it is blocked (Safari
 * private mode, storage disabled), in which case behaviour is what it was.
 */
const TOKEN_PROBE_KEY = 'breadcrumb-storage-probe';

function tokenStore(): Storage {
  try {
    const local = window.localStorage;
    local.setItem(TOKEN_PROBE_KEY, '1');
    local.removeItem(TOKEN_PROBE_KEY);
    return local;
  } catch {
    return window.sessionStorage;
  }
}

/** The pending OAuth record is per sign-in attempt, so it stays per tab. */
function pendingStore(): Storage {
  return window.sessionStorage;
}

function store(): Storage {
  try {
    return tokenStore();
  } catch {
    throw new Error('Browser storage unavailable');
  }
}

function saveToken(token: string, expiry: number): void {
  accessToken = token;
  tokenExpiry = expiry;
  try {
    store().setItem(TOKEN_STORAGE_KEY, token);
    store().setItem(TOKEN_EXPIRY_KEY, String(expiry));
  } catch {
    // Storage may be full or blocked; the in-memory token still works this session.
  }
}

function clearToken(): void {
  accessToken = null;
  tokenExpiry = 0;
  // Older builds kept the token in sessionStorage; clear that copy too so it
  // cannot outlive a sign-out after an upgrade.
  for (const storage of [tokenStore(), safeSessionStorage()]) {
    if (!storage) continue;
    try {
      storage.removeItem(TOKEN_STORAGE_KEY);
      storage.removeItem(TOKEN_EXPIRY_KEY);
    } catch {
      // ignore
    }
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function restoreToken(): void {
  try {
    const stored = store().getItem(TOKEN_STORAGE_KEY);
    const storedExpiry = store().getItem(TOKEN_EXPIRY_KEY);
    if (!stored || !storedExpiry) return;
    const expiry = parseInt(storedExpiry, 10);
    if (Number.isFinite(expiry) && Date.now() < expiry - TOKEN_SAFETY_WINDOW_MS) {
      accessToken = stored;
      tokenExpiry = expiry;
    }
  } catch {
    // ignore
  }
}

function generateState(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function initGoogleAuth(clientIdValue: string): Promise<void> {
  clientId = clientIdValue;
  restoreToken();

  // Idempotent: a retry after the script finally loads must not stack a second
  // token client (and a second GIS polling loop) on top of the first.
  if (tokenClient) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 10_000;

    const checkGis = () => {
      const gis = (window as { google?: { accounts?: { oauth2?: unknown } } }).google?.accounts?.oauth2 as
        | {
            initTokenClient: (config: unknown) => unknown;
            revoke: (token: string, callback: () => void) => void;
          }
        | undefined;

      if (gis) {
        tokenClient = gis.initTokenClient({
          client_id: clientIdValue,
          scope: SCOPES,
          callback: (response: { access_token?: string; expires_in?: number; error?: string }) => {
            if (response.access_token) {
              saveToken(response.access_token, Date.now() + (response.expires_in ?? 3600) * 1000);
              tokenResolver?.(response.access_token);
              tokenResolver = null;
              tokenRejecter = null;
              return;
            }
            tokenRejecter?.(new Error(response.error || 'Google did not return an access token'));
            tokenResolver = null;
            tokenRejecter = null;
          },
          error_callback: () => {
            tokenRejecter?.(new Error('Google token request failed'));
            tokenResolver = null;
            tokenRejecter = null;
          },
        });
        resolve();
        return;
      }

      if (Date.now() > deadline) {
        reject(new Error('Google Identity Services did not load'));
        return;
      }
      setTimeout(checkGis, 100);
    };

    checkGis();
  });
}

function requestTokenFromGis(options: { timeoutMs?: number } = {}): Promise<string> {
  if (!tokenClient) {
    return Promise.reject(new AuthRequiredError('Google sign-in is not initialized'));
  }

  const timeoutMs = options.timeoutMs ?? TOKEN_REQUEST_TIMEOUT_MS;

  return new Promise<string>((resolve, reject) => {
    // A token request that neither callback answers (popup dismissed, Safari
    // suspending the page, third-party storage blocked) used to leave this
    // promise pending forever, which kept the sync lock closed. Time it out and
    // hand the caller a recoverable AuthRequiredError instead.
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      tokenResolver = null;
      tokenRejecter = null;
      finish();
    };

    timer = setTimeout(() => {
      settle(() =>
        reject(new AuthRequiredError('Google sign-in did not respond. Reconnect to try again.'))
      );
    }, timeoutMs);

    tokenResolver = (token: string) => settle(() => resolve(token));
    tokenRejecter = (error: Error) => settle(() => reject(error));

    (tokenClient as { requestAccessToken: (options: { prompt: string }) => void }).requestAccessToken({
      prompt: '',
    });
  });
}

/** One refresh in flight at a time, shared by every caller that races it. */
function refreshToken(timeoutMs?: number): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = requestTokenFromGis({ timeoutMs }).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export function isSignedIn(): boolean {
  return !!accessToken && Date.now() < tokenExpiry - TOKEN_SAFETY_WINDOW_MS;
}

/** True while the token client exists, i.e. `initGoogleAuth` has succeeded. */
export function isInitialized(): boolean {
  return !!tokenClient;
}

/**
 * Ask Google for a token without navigating away and without throwing.
 *
 * This is the recovery the app was missing: on a cold start, or after the
 * hourly token lapse, `getAccessToken()` had no caller until something
 * explicitly tried to sync - and every sync path is gated on being signed in,
 * so nothing ever asked. Returning a boolean instead of throwing (or
 * redirecting) lets the caller decide between carrying on, showing one
 * "Reconnect" tap, or falling back to the full consent redirect.
 */
export async function trySilentSignIn(options: { timeoutMs?: number } = {}): Promise<boolean> {
  if (isSignedIn()) return true;

  // A device that has signed in once renews from its own refresh token. That
  // costs one same-origin fetch, needs no Google session, no popup and no
  // gesture — which is the whole reason a relaunch stopped asking for a sign-in.
  // Guarded synchronously so the GIS path below still starts in the same tick.
  if (hasDeviceSession() && (await refreshFromDeviceSession())) return true;

  if (!tokenClient) return false;

  try {
    await refreshToken(options.timeoutMs);
    return isSignedIn();
  } catch {
    return false;
  }
}

/**
 * Renew with the saved refresh token, if this device has one. Returns the token
 * on success and null otherwise; a refused refresh has already discarded the
 * session, so the caller falls through to asking the human.
 */
async function refreshFromDeviceSession(forceRefresh = false): Promise<string | null> {
  if (!hasDeviceSession()) return null;
  try {
    const result = await getDeviceAccessToken({ forceRefresh });
    if (!result) return null;
    saveToken(result.accessToken, result.expiresAt);
    return result.accessToken;
  } catch {
    return null;
  }
}

export async function getAccessToken(options: { forceRefresh?: boolean } = {}): Promise<string> {
  if (!options.forceRefresh && accessToken && Date.now() < tokenExpiry - TOKEN_SAFETY_WINDOW_MS) {
    return accessToken;
  }

  if (options.forceRefresh) {
    clearToken();
  }

  const deviceToken = hasDeviceSession()
    ? await refreshFromDeviceSession(options.forceRefresh)
    : null;
  if (deviceToken) return deviceToken;

  try {
    return await refreshToken();
  } catch (error) {
    throw new AuthRequiredError(
      error instanceof Error ? error.message : 'Google sign-in expired. Reconnect in Settings.'
    );
  }
}

export function signOut(): void {
  const token = accessToken;
  clearToken();
  clearDeviceSession();
  try {
    pendingStore().removeItem(OAUTH_PENDING_KEY);
    window.localStorage.removeItem(DEVICE_PENDING_KEY);
  } catch {
    // ignore
  }
  if (token) {
    const gis = (window as { google?: { accounts?: { oauth2?: { revoke?: (t: string, cb: () => void) => void } } } })
      .google?.accounts?.oauth2;
    gis?.revoke?.(token, () => {});
  }
}

export function readPendingOAuth(): PendingOAuth | null {
  try {
    const raw = pendingStore().getItem(OAUTH_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingOAuth;
    return parsed && typeof parsed.state === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPendingOAuth(): void {
  try {
    pendingStore().removeItem(OAUTH_PENDING_KEY);
  } catch {
    // ignore
  }
}

/**
 * Navigate to Google's consent screen. The sheet context travels in the stored
 * pending record (sessionStorage), not in `state`, so `state` stays a pure,
 * verifiable nonce.
 */
export function redirectToGoogleOAuth(clientIdValue: string, context: { sheetId?: string; sheetName?: string } = {}): void {
  if (!clientIdValue) throw new Error('Google Client ID not configured');

  const state = generateState();
  try {
    pendingStore().setItem(
      OAUTH_PENDING_KEY,
      JSON.stringify({ state, sheetId: context.sheetId, sheetName: context.sheetName } satisfies PendingOAuth)
    );
  } catch {
    throw new Error('Could not start Google sign-in (browser storage unavailable)');
  }

  const params = new URLSearchParams({
    client_id: clientIdValue,
    redirect_uri: window.location.origin,
    response_type: 'token',
    scope: SCOPES,
    state,
    include_granted_scopes: 'true',
    prompt: 'consent',
  });

  window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/**
 * Parse the OAuth response on return. Rejects (returns null) unless the `state`
 * matches the value this device generated, which is what stops a forged
 * fragment from injecting someone else's token.
 */
export function handleOAuthRedirect(): RedirectResult | null {
  const hash = window.location.hash;
  if (!hash || !hash.includes('access_token=') && !hash.includes('error=')) return null;

  const params = new URLSearchParams(hash.slice(1));
  const pending = readPendingOAuth();
  const returnedState = params.get('state');
  const returnedToken = params.get('access_token');

  // A pairing flow's pending record belongs to the code handler: bailing out
  // before the single-use clear keeps it available for the ?code= return.
  if (pending?.mode === 'pair') return null;

  // Consume the pending record either way - it is single-use.
  clearPendingOAuth();
  window.history.replaceState({}, document.title, window.location.pathname + window.location.search);

  if (params.get('error')) {
    return null;
  }
  if (!pending || !returnedState || returnedState !== pending.state) {
    // A mismatched state means this fragment did not come from a sign-in this
    // device started; ignore it rather than trusting the token.
    return null;
  }
  if (!returnedToken) return null;

  const expiresIn = parseInt(params.get('expires_in') || '3600', 10);
  saveToken(returnedToken, Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000);

  return {
    token: returnedToken,
    sheetId: pending.sheetId,
    sheetName: pending.sheetName,
  };
}

/**
 * Start the code flow used by "Pair a device". `access_type=offline` plus
 * `prompt=consent` is what makes Google return a refresh token at all — without
 * the explicit consent prompt a repeat authorisation returns none.
 */
export function redirectToGoogleOAuthCode(
  clientIdValue: string,
  context: { sheetId?: string; sheetName?: string } = {}
): void {
  if (!clientIdValue) throw new Error('Google Client ID not configured');

  const state = generateState();
  try {
    pendingStore().setItem(
      OAUTH_PENDING_KEY,
      JSON.stringify({
        state,
        sheetId: context.sheetId,
        sheetName: context.sheetName,
        mode: 'pair',
      } satisfies PendingOAuth)
    );
  } catch {
    throw new Error('Could not start pairing (browser storage unavailable)');
  }

  const params = new URLSearchParams({
    client_id: clientIdValue,
    redirect_uri: window.location.origin,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/**
 * Consume a pairing return: `?code=…&state=…` in the query string. Rejects
 * unless a pairing request on this device generated the state, so a code
 * dropped into someone's URL bar is ignored rather than exchanged.
 */
export function handleOAuthCodeRedirect(): PairingRedirectResult | null {
  let code = '';
  let returnedState = '';
  try {
    const params = new URLSearchParams(window.location.search);
    code = params.get('code') || '';
    returnedState = params.get('state') || '';
  } catch {
    return null;
  }
  if (!code) return null;

  const pending = readPendingOAuth();
  clearPendingOAuth();
  try {
    window.history.replaceState({}, document.title, window.location.pathname);
  } catch {
    // ignore: the URL cleanup is cosmetic
  }

  if (!pending || pending.mode !== 'pair') return null;
  if (!returnedState || returnedState !== pending.state) return null;

  return { code, sheetId: pending.sheetId, sheetName: pending.sheetName };
}

export function getConfiguredClientId(): string | null {
  return clientId;
}

/* ------------------------------------------------------------------------- *
 * Device sign-in: authorization code + PKCE, once, for a refresh token
 * ------------------------------------------------------------------------- */

interface DevicePending {
  state: string;
  codeVerifier: string;
  sheetId?: string;
  sheetName?: string;
  createdAt: number;
}

export interface DeviceSignInReturn {
  code: string;
  codeVerifier: string;
  sheetId?: string;
  sheetName?: string;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  // 48 random bytes → 64 base64url characters, inside RFC 7636's 43–128 range.
  const verifier = base64Url(randomBytes(48));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

function readDevicePending(): DevicePending | null {
  try {
    const raw = window.localStorage.getItem(DEVICE_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DevicePending;
    if (!parsed || typeof parsed.state !== 'string' || typeof parsed.codeVerifier !== 'string') {
      return null;
    }
    if (typeof parsed.createdAt === 'number' && Date.now() - parsed.createdAt > DEVICE_PENDING_TTL_MS) {
      window.localStorage.removeItem(DEVICE_PENDING_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Sign this device in for real: the authorization-code flow with offline access,
 * so Google returns a refresh token the app can renew with forever after. This
 * replaces the implicit flow on the device the user is holding — the implicit
 * flow hands out a one-hour token and nothing else, which is why the app kept
 * asking. The code is exchanged server-side (Google requires the client secret
 * for a Web client), and PKCE binds the code to this device.
 */
export async function redirectToDeviceSignIn(
  clientIdValue: string,
  context: { sheetId?: string; sheetName?: string } = {}
): Promise<void> {
  if (!clientIdValue) throw new Error('Google Client ID not configured');

  const { verifier, challenge } = await pkcePair();
  const state = generateState();
  const pending: DevicePending = {
    state,
    codeVerifier: verifier,
    sheetId: context.sheetId,
    sheetName: context.sheetName,
    createdAt: Date.now(),
  };
  try {
    window.localStorage.setItem(DEVICE_PENDING_KEY, JSON.stringify(pending));
  } catch {
    throw new Error('Could not start Google sign-in (browser storage unavailable)');
  }

  const params = new URLSearchParams({
    client_id: clientIdValue,
    redirect_uri: window.location.origin,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    include_granted_scopes: 'true',
    // Without an explicit consent prompt Google returns no refresh token on a
    // repeat authorisation, and the device is back to an hour of access.
    prompt: 'consent',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });

  window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/**
 * Consume the device sign-in return (`?code=…&state=…`). Returns null unless a
 * device sign-in started on this device generated the state, so a code dropped
 * into the URL bar is ignored rather than redeemed.
 */
export function handleDeviceSignInReturn(): DeviceSignInReturn | null {
  let code = '';
  let returnedState = '';
  try {
    const params = new URLSearchParams(window.location.search);
    code = params.get('code') || '';
    returnedState = params.get('state') || '';
    if (!code) return null;
  } catch {
    return null;
  }

  const pending = readDevicePending();
  try {
    window.localStorage.removeItem(DEVICE_PENDING_KEY);
  } catch {
    // ignore
  }
  try {
    window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
  } catch {
    // ignore: the URL cleanup is cosmetic
  }

  if (!pending || !returnedState || returnedState !== pending.state) return null;

  return {
    code,
    codeVerifier: pending.codeVerifier,
    sheetId: pending.sheetId,
    sheetName: pending.sheetName,
  };
}
