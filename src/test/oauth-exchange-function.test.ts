/**
 * The server half of "sign in once": a device's authorization code is exchanged
 * here, because Google refuses a Web client's exchange without the client secret.
 *
 * What matters at this seam: the request Google actually receives (grant type,
 * PKCE verifier, redirect URI), that a missing refresh token is reported as a
 * failure rather than silently downgrading the device to hourly tokens, and that
 * a refusal comes back with a message the app can show.
 */
import { describe, it, expect, vi } from 'vitest';

import { exchangeAuthorizationCode } from '../../netlify/functions/oauth-exchange.mts';

function mockFetch(response: Response): ReturnType<typeof vi.fn> {
  return vi.fn(async () => response);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('oauth exchange function', () => {
  it('sends the PKCE verifier, redirect URI and code to Google', async () => {
    const fetchImpl = mockFetch(
      jsonResponse({ access_token: 'at', refresh_token: 'rt', expires_in: 3599 })
    );

    const result = await exchangeAuthorizationCode(
      'the-code',
      'the-verifier',
      'https://breadcrumbapp.netlify.app',
      'client-123',
      'secret-abc',
      fetchImpl as unknown as typeof fetch
    );

    expect(result).toEqual({ ok: true, accessToken: 'at', refreshToken: 'rt', expiresIn: 3599 });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const form = new URLSearchParams(String(init.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('the-code');
    expect(form.get('code_verifier')).toBe('the-verifier');
    expect(form.get('redirect_uri')).toBe('https://breadcrumbapp.netlify.app');
    expect(form.get('client_secret')).toBe('secret-abc');
  });

  it('reports a missing refresh token instead of pretending the sign-in worked', async () => {
    const fetchImpl = mockFetch(jsonResponse({ access_token: 'at', expires_in: 3599 }));

    const result = await exchangeAuthorizationCode(
      'the-code',
      'the-verifier',
      'https://app.example.com',
      'client-123',
      'secret-abc',
      fetchImpl as unknown as typeof fetch
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/refresh token/i);
  });

  it('passes Google’s refusal through, so the app can say what went wrong', async () => {
    const fetchImpl = mockFetch(
      jsonResponse({ error: 'invalid_grant', error_description: 'Bad Request' }, 400)
    );

    const result = await exchangeAuthorizationCode(
      'stale-code',
      'the-verifier',
      'https://app.example.com',
      'client-123',
      'secret-abc',
      fetchImpl as unknown as typeof fetch
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('Bad Request');
  });

  it('reports an unreachable Google as a server error, not a bad code', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down');
    });

    const result = await exchangeAuthorizationCode(
      'the-code',
      'the-verifier',
      'https://app.example.com',
      'client-123',
      'secret-abc',
      fetchImpl as unknown as typeof fetch
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(502);
  });
});
