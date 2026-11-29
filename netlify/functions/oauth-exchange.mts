/**
 * Turn a device sign-in's authorization code into tokens.
 *
 * The device signs in once with authorization-code + PKCE (offline access, so
 * Google hands back a refresh token), then renews through `/api/oauth/token`
 * forever after. The exchange has to happen here because Google refuses a Web
 * client's exchange without the client secret — the same reason pairing lives
 * on the server. PKCE is verified against the `code_verifier` the device kept.
 *
 * Both tokens go back to the device: the refresh token is the device's own
 * secret, and this is the device the human actually signed in on. It is never
 * logged, and the response is `no-store`.
 *
 * Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.
 */

export const config = { path: '/api/oauth/exchange' };

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const MAX_EXCHANGES = 60;
const WINDOW_MS = 10 * 60 * 1000;

const calls = new Map<string, { count: number; resetAt: number }>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function readEnvVar(name: string): string {
  // Netlify injects env vars into process.env at runtime. Typed locally because
  // tsconfig includes only src/ and has no node types.
  const runtime = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return (runtime.process?.env?.[name] || '').trim();
}

function clientIp(request: Request): string {
  return (
    request.headers.get('x-nf-client-connection-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function withinBudget(ip: string, now: number): boolean {
  const entry = calls.get(ip);
  if (!entry || entry.resetAt <= now) {
    calls.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= MAX_EXCHANGES;
}

export async function exchangeAuthorizationCode(
  code: string,
  codeVerifier: string,
  redirectUri: string,
  clientId: string,
  clientSecret: string,
  fetchImpl: typeof fetch = fetch
): Promise<
  | { ok: true; accessToken: string; refreshToken: string; expiresIn: number }
  | { ok: false; error: string; status: number }
> {
  const form = new URLSearchParams({
    code,
    code_verifier: codeVerifier,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  try {
    const response = await fetchImpl(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const body = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!response.ok || !body.access_token) {
      return {
        ok: false,
        error: body.error_description || body.error || `Google refused the code (${response.status})`,
        status: 400,
      };
    }

    // No refresh_token is a real, diagnosable outcome: consent was not prompted
    // again, or offline access was not requested. Say so instead of dropping the
    // device back to an hourly token with no explanation.
    if (!body.refresh_token) {
      return {
        ok: false,
        error: 'Google did not return a refresh token — sign in again and keep the consent ticked',
        status: 400,
      };
    }

    return {
      ok: true,
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresIn: Number.isFinite(body.expires_in) ? Number(body.expires_in) : 3600,
    };
  } catch {
    return { ok: false, error: 'Could not reach Google', status: 502 };
  }
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);

  const clientId = readEnvVar('GOOGLE_CLIENT_ID');
  const clientSecret = readEnvVar('GOOGLE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    return json({ ok: false, error: 'Sign-in is not configured on this deployment' }, 503);
  }

  if (!withinBudget(clientIp(request), Date.now())) {
    return json({ ok: false, error: 'Too many sign-in attempts — wait a few minutes' }, 429);
  }

  let code = '';
  let codeVerifier = '';
  let redirectUri = '';
  try {
    const body = (await request.json()) as {
      code?: unknown;
      codeVerifier?: unknown;
      redirectUri?: unknown;
    };
    code = typeof body.code === 'string' ? body.code : '';
    codeVerifier = typeof body.codeVerifier === 'string' ? body.codeVerifier : '';
    redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri : '';
  } catch {
    return json({ ok: false, error: 'Malformed request' }, 400);
  }

  if (!code || !codeVerifier || !redirectUri) {
    return json({ ok: false, error: 'code, codeVerifier and redirectUri are required' }, 400);
  }

  const result = await exchangeAuthorizationCode(code, codeVerifier, redirectUri, clientId, clientSecret);
  if (!result.ok) return json({ ok: false, error: result.error }, result.status);
  return json({
    ok: true,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    expiresIn: result.expiresIn,
  });
}
