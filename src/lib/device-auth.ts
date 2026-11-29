/**
 * A device's own Google session.
 *
 * The implicit flow hands out one-hour access tokens and nothing else, so every
 * launch after the hour needs a human — GIS can sometimes renew from the
 * browser's Google session, but an installed app on Android opens as a fresh
 * browsing context where that popup never answers, and the user is asked to
 * sign in again and again.
 *
 * This holds the other half of the answer: the device signs in *once* through
 * the authorization-code flow, keeps the refresh token Google returns (offline
 * access, requested with `prompt=consent`), and from then on renews with one
 * same-origin fetch to `/api/oauth/token`. Google refuses to refresh a Web
 * client's token without the client secret, so the exchange lives on the
 * server; the refresh token itself never leaves this device except to be
 * redeemed there.
 *
 * Distinct from `paired-auth`: a paired device was authorised *by another*
 * device with a typed code. This is the device the human actually signed in on.
 */
export const DEVICE_ACCESS_KEY = 'breadcrumb-device-access';
export const DEVICE_SESSION_KEY = 'breadcrumb-device-session';

/** Refresh a little early so a token cannot expire mid-request. */
const EXPIRY_SKEW_MS = 120_000;

export interface DeviceSession {
  refreshToken: string;
  sheetId?: string;
  sheetName?: string;
  signedInAt: number;
}

interface CachedAccess {
  accessToken: string;
  expiresAt: number;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the session still works for this page's lifetime.
  }
}

export function getDeviceSession(): DeviceSession | null {
  const session = readJson<Partial<DeviceSession>>(DEVICE_SESSION_KEY);
  if (!session || typeof session.refreshToken !== 'string' || !session.refreshToken) return null;
  return {
    refreshToken: session.refreshToken,
    sheetId: typeof session.sheetId === 'string' ? session.sheetId : undefined,
    sheetName: typeof session.sheetName === 'string' ? session.sheetName : undefined,
    signedInAt: typeof session.signedInAt === 'number' ? session.signedInAt : 0,
  };
}

export function hasDeviceSession(): boolean {
  return getDeviceSession() !== null;
}

export function setDeviceSession(
  session: Omit<DeviceSession, 'signedInAt'> & { signedInAt?: number }
): DeviceSession {
  const stored: DeviceSession = {
    refreshToken: session.refreshToken,
    sheetId: session.sheetId,
    sheetName: session.sheetName,
    signedInAt: session.signedInAt ?? Date.now(),
  };
  writeJson(DEVICE_SESSION_KEY, stored);
  return stored;
}

export function clearDeviceSession(): void {
  try {
    window.localStorage.removeItem(DEVICE_SESSION_KEY);
    window.localStorage.removeItem(DEVICE_ACCESS_KEY);
  } catch {
    // ignore
  }
}

function cacheAccess(accessToken: string, expiresAt: number): void {
  writeJson(DEVICE_ACCESS_KEY, { accessToken, expiresAt } satisfies CachedAccess);
}

function cachedAccess(now: number): CachedAccess | null {
  const cached = readJson<CachedAccess>(DEVICE_ACCESS_KEY);
  if (!cached || typeof cached.accessToken !== 'string' || typeof cached.expiresAt !== 'number') {
    return null;
  }
  if (cached.expiresAt - EXPIRY_SKEW_MS <= now) return null;
  return cached;
}

export interface AccessTokenResult {
  accessToken: string;
  expiresAt: number;
}

/**
 * Trade the stored refresh token for an access token, reusing the cached one
 * while it is still good. Returns null when there is no device session at all,
 * and throws `DeviceRefreshRejected` when Google refuses the refresh — that one
 * needs a fresh sign-in, not a retry.
 */
export class DeviceRefreshRejected extends Error {
  constructor(message = 'Google sign-in has expired') {
    super(message);
    this.name = 'DeviceRefreshRejected';
  }
}

export async function getDeviceAccessToken(
  options: { forceRefresh?: boolean; now?: number; endpoint?: string } = {}
): Promise<AccessTokenResult | null> {
  const now = options.now ?? Date.now();
  const session = getDeviceSession();
  if (!session) return null;

  if (!options.forceRefresh) {
    const cached = cachedAccess(now);
    if (cached) return { accessToken: cached.accessToken, expiresAt: cached.expiresAt };
  }

  const endpoint = options.endpoint ?? '/api/oauth/token';
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
  } catch {
    throw new Error('Could not reach the sync server');
  }

  const body = (await response.json().catch(() => null)) as
    | { ok?: boolean; accessToken?: string; expiresIn?: number; error?: string }
    | null;

  if (response.status === 401) {
    // Expired, revoked, or the OAuth app went back to Testing (refresh tokens
    // last seven days there). Only a fresh sign-in fixes this, so stop
    // pretending we hold a session.
    clearDeviceSession();
    throw new DeviceRefreshRejected(body?.error || 'Google sign-in has expired');
  }

  if (!response.ok || !body?.ok || typeof body.accessToken !== 'string') {
    throw new Error(body?.error || `Token refresh failed (${response.status})`);
  }

  const expiresIn = typeof body.expiresIn === 'number' && body.expiresIn > 0 ? body.expiresIn : 3600;
  const expiresAt = now + expiresIn * 1000;
  cacheAccess(body.accessToken, expiresAt);
  return { accessToken: body.accessToken, expiresAt };
}

export interface ExchangeResult {
  ok: boolean;
  error?: string;
  session?: DeviceSession;
  accessToken?: string;
  expiresAt?: number;
}

/**
 * Redeem the authorization code from the consent redirect for a refresh token.
 *
 * The code exchange runs on the server (`/api/oauth/exchange`) because Google
 * requires the client secret for a Web client; the refresh token that comes back
 * is the device's own and is kept here. Never throws: the caller shows the error.
 */
export async function exchangeDeviceCode(options: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  sheetId?: string;
  sheetName?: string;
  endpoint?: string;
  now?: number;
}): Promise<ExchangeResult> {
  const now = options.now ?? Date.now();
  const endpoint = options.endpoint ?? '/api/oauth/exchange';

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: options.code,
        codeVerifier: options.codeVerifier,
        redirectUri: options.redirectUri,
      }),
    });
  } catch {
    return { ok: false, error: 'Could not reach the sync server — check your connection' };
  }

  const body = (await response.json().catch(() => null)) as
    | {
        ok?: boolean;
        accessToken?: string;
        refreshToken?: string;
        expiresIn?: number;
        error?: string;
      }
    | null;

  if (!response.ok || !body?.ok || typeof body.refreshToken !== 'string') {
    return { ok: false, error: body?.error || `Sign-in failed (${response.status})` };
  }

  const session = setDeviceSession({
    refreshToken: body.refreshToken,
    sheetId: options.sheetId,
    sheetName: options.sheetName,
    signedInAt: now,
  });

  const expiresIn = typeof body.expiresIn === 'number' && body.expiresIn > 0 ? body.expiresIn : 3600;
  const expiresAt = now + expiresIn * 1000;
  const accessToken = typeof body.accessToken === 'string' ? body.accessToken : undefined;
  if (accessToken) cacheAccess(accessToken, expiresAt);

  return { ok: true, session, accessToken, expiresAt };
}
