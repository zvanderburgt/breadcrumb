import { useState, useEffect, useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import type { GoogleSheetsConfig, SyncState } from '@/lib/types';
import { SheetsError, type SheetsApiOptions } from '@/lib/sheets-api';
import { probeRelay } from '@/lib/sync-relay';
import { getRelayToken, relayLogin as requestRelayLogin } from '@/lib/relay-auth';
import {
  clearPairedSession,
  claimPairingCode,
  getPairedAccessToken,
  getPairedSession,
  type PairedSession,
} from '@/lib/paired-auth';
import {
  exchangeDeviceCode,
  getDeviceSession,
  hasDeviceSession,
} from '@/lib/device-auth';
import {
  AuthRequiredError,
  getAccessToken,
  handleOAuthCodeRedirect,
  handleOAuthRedirect,
  initGoogleAuth,
  isInitialized as isGoogleAuthInitialized,
  isSignedIn as isGoogleSignedIn,
  redirectToDeviceSignIn,
  redirectToGoogleOAuthCode,
  signOut as signOutGoogle,
  trySilentSignIn,
  type DeviceSignInReturn,
  type PairingRedirectResult,
} from '@/lib/google-auth';
import { toast } from 'sonner';

/**
 * Read at call time, not module load: the value is baked in at build, but a
 * function keeps it stubbable in tests and stops the constant from being the
 * thing that decides whether the hook ever touches Google.
 */
function getGoogleClientId(): string {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
}

interface AuthOptions {
  config: GoogleSheetsConfig | null;
  setConfig: (config: Partial<GoogleSheetsConfig>) => void;
  setConfigState: (update: (prev?: GoogleSheetsConfig | null) => GoogleSheetsConfig) => void;
  setSyncState: Dispatch<SetStateAction<SyncState>>;
  setError: Dispatch<SetStateAction<string | null>>;
  syncNow: () => Promise<void>;
}

/** Own the Google, paired-device and relay session lifecycles. */
export function useSheetsAuth({ config, setConfig, setConfigState, setSyncState, setError, syncNow }: AuthOptions) {
  const [signedIn, setSignedInState] = useState(false);
  const [usingRelay, setUsingRelay] = useState(false);
  const [relayNeedsAuth, setRelayNeedsAuth] = useState(false);
  const [paired, setPairedState] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const isMountedRef = useRef(true);
  const configRef = useRef<GoogleSheetsConfig | null>(config ?? null);
  /** Non-null once the deployment has proved it serves the relay. */
  const relayRef = useRef<{ sheetId: string } | null>(null);
  const relayAuthRequiredRef = useRef(false);
  /** Read inside callbacks: a paired device never asks Google for a token. */
  const pairedRef = useRef(false);
  const authToastedRef = useRef(false);

  useEffect(() => {
    configRef.current = config ?? null;
  }, [config]);

  /**
   * Relay adoption.
   *
   * Some deployments cannot run a Google session in the page at all: inside an
   * iframe Google refuses to serve its consent screen, and an Android webview
   * hands the flow off to the system browser, so the token lands somewhere this
   * page can never read. When the server answers `/api/sheets-relay/health` it
   * owns the credential instead, and every device — panel, webview, phone —
   * syncs with no sign-in step. The sheet id comes from the server because the
   * relay only serves the one spreadsheet it was configured with.
   *
   * Nothing happens on a deployment without the relay: the probe fails and the
   * hook keeps its original Google-sign-in behaviour.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const info = await probeRelay();
      if (!info || cancelled || !isMountedRef.current) return;

      relayRef.current = { sheetId: info.sheetId };
      relayAuthRequiredRef.current = Boolean(info.authRequired);
      setUsingRelay(true);
      // With the gate on, "signed in" means "this device holds a relay token".
      const holdsToken = !info.authRequired || Boolean(getRelayToken());
      setRelayNeedsAuth(!holdsToken);
      setSignedInState(holdsToken);
      setNeedsReconnect(false);
      setError(null);
      authToastedRef.current = false;
      setConfigState((prev) => ({
        ...(prev ?? { sheetId: info.sheetId, sheetName: 'GroceryList', syncEnabled: true }),
        sheetId: info.sheetId,
        sheetName: info.sheetName || prev?.sheetName || 'GroceryList',
        syncEnabled: true,
      }));
      setSyncState((prev) =>
        prev.status === 'disconnected' ? { ...prev, status: 'connecting', lastError: undefined } : prev
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [setConfigState, setError, setSyncState]);

  const getToken = useCallback<SheetsApiOptions['getToken']>(async options => {
    if (usingRelay) return getRelayToken();
    if (pairedRef.current) {
      const { accessToken } = await getPairedAccessToken({ forceRefresh: options?.forceRefresh });
      return accessToken;
    }
    return getAccessToken(options);
  }, [usingRelay]);

  const canSync = useCallback(() => {
    if (!relayAuthRequiredRef.current || getRelayToken()) return true;
    setRelayNeedsAuth(true);
    return false;
  }, []);

  const onSyncSuccess = useCallback(() => {
    authToastedRef.current = false;
    setNeedsReconnect(false);
  }, []);

  /**
   * Ask Google for a token from whatever session the browser already has, with
   * no navigation and no throwing. Used on mount, when the app comes back
   * online, and from the "Reconnect" tap.
   *
   * Gated on a configured sheet: a user who never set up sync must never see a
   * Google account chooser.
   */
  const attemptSilentSignIn = useCallback(async (): Promise<boolean> => {
    // Relay mode has no session to renew: the server owns the credential.
    if (relayRef.current) {
      if (relayAuthRequiredRef.current && !getRelayToken()) return false;
      setSignedInState(true);
      setNeedsReconnect(false);
      setError(null);
      return true;
    }

    // A paired device is already authorised: the token comes from the pair.
    if (pairedRef.current) {
      setSignedInState(true);
      setNeedsReconnect(false);
      return true;
    }

    const clientId = getGoogleClientId();
    if (!clientId) return false;

    const currentConfig = configRef.current;
    if (!currentConfig?.sheetId || !currentConfig.syncEnabled) return false;

    // A saved device session refreshes through the server without GIS.
    if (!hasDeviceSession() && !isGoogleAuthInitialized()) {
      try {
        await initGoogleAuth(clientId);
      } catch {
        return false;
      }
    }

    const ok = await trySilentSignIn();
    if (!isMountedRef.current) return ok;

    if (ok) {
      setSignedInState(true);
      setNeedsReconnect(false);
      setError(null);
      authToastedRef.current = false;
      setSyncState((prev) =>
        prev.status === 'disconnected' ? { ...prev, status: 'connecting', lastError: undefined } : prev
      );
    }
    return ok;
  }, [setSyncState, setError]);

  /**
   * Turn a pairing return into a code the other device can type. Deliberately
   * silent on success beyond the code itself: the refresh token stays on the
   * server until it is redeemed, never in this response.
   */
  const completePairing = useCallback(
    async (result: PairingRedirectResult) => {
      setPairingError(null);
      const reportFailure = (message: string) => {
        setPairingError(message);
        toast.error('Could not create a pairing code', { description: message });
      };
      try {
        const response = await fetch('/api/oauth/pair', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            code: result.code,
            redirectUri: window.location.origin,
            sheetId: result.sheetId ?? configRef.current?.sheetId,
            sheetName: result.sheetName ?? configRef.current?.sheetName,
          }),
        });
        const body = (await response.json().catch(() => null)) as
          | { ok?: boolean; code?: string; expiresAt?: number; error?: string }
          | null;
        if (!isMountedRef.current) return;
        if (!response.ok || !body?.ok || typeof body.code !== 'string' || !body.code) {
          reportFailure(body?.error || 'Try again from Google Sheets Sync.');
          return;
        }
        setPairingCode(body.code);
        setPairingExpiresAt(typeof body.expiresAt === 'number' ? body.expiresAt : null);
      } catch {
        if (isMountedRef.current) reportFailure('Could not reach the sync server. Check your connection and try again.');
      }
    },
    []
  );

  /**
   * Consume a device sign-in return: exchange the authorization code for this
   * device's own refresh token, then start syncing with it. After this the app
   * renews itself on every launch; nobody sees Google's consent screen again
   * until the refresh token is actually revoked.
   */
  const completeDeviceSignIn = useCallback(
    async (result: DeviceSignInReturn) => {
      setError(null);
      setSyncState((prev) => ({ ...prev, status: 'connecting', lastError: undefined }));

      const exchange = await exchangeDeviceCode({
        code: result.code,
        codeVerifier: result.codeVerifier,
        redirectUri: window.location.origin,
        sheetId: result.sheetId ?? configRef.current?.sheetId,
        sheetName: result.sheetName ?? configRef.current?.sheetName,
      });
      if (!isMountedRef.current) return;

      if (!exchange.ok || !exchange.session) {
        const message = exchange.error || 'Google sign-in failed';
        setError(message);
        setNeedsReconnect(false);
        setSyncState((prev) => ({ ...prev, status: 'error', lastError: message }));
        toast.error(message);
        return;
      }

      setSignedInState(true);
      setNeedsReconnect(false);
      authToastedRef.current = false;
      if (exchange.session.sheetId) {
        const sheetId = exchange.session.sheetId;
        setConfigState((prev) => ({
          ...(prev ?? { sheetId, sheetName: 'GroceryList', syncEnabled: true }),
          sheetId,
          sheetName: exchange.session?.sheetName || prev?.sheetName || 'GroceryList',
          syncEnabled: true,
        }));
      }
      setSyncState((prev) => ({ ...prev, status: 'connecting', lastError: undefined }));
    },
    [setConfigState, setError, setSyncState]
  );

  // Bootstrap auth once and consume an OAuth redirect return.
  useEffect(() => {
    isMountedRef.current = true;

    // Exchange the single-use code before anything else asks Google for a token.
    const codeReturn = handleOAuthCodeRedirect();
    if (codeReturn?.mode === 'device') void completeDeviceSignIn(codeReturn);
    if (codeReturn?.mode === 'pair') void completePairing(codeReturn);
    if (codeReturn?.mode === 'error') toast.error(codeReturn.message);

    // A device that already holds a saved session needs no Google work at all:
    // it renews itself, and it must not flash "Connect" while that happens.
    const storedDevice = getDeviceSession();
    if (storedDevice) {
      setSignedInState(true);
      setNeedsReconnect(false);
      if (codeReturn?.mode !== 'device' && storedDevice.sheetId && storedDevice.sheetId !== configRef.current?.sheetId) {
        setConfigState((prev) => ({
          ...(prev ?? { sheetId: storedDevice.sheetId as string, sheetName: 'GroceryList', syncEnabled: true }),
          sheetId: storedDevice.sheetId as string,
          sheetName: storedDevice.sheetName || prev?.sheetName || 'GroceryList',
          syncEnabled: true,
        }));
      }
    }

    // A device that already holds a paired session needs no Google work at all.
    const storedPair = getPairedSession();
    if (storedPair) {
      pairedRef.current = true;
      setPairedState(true);
      setSignedInState(true);
      setNeedsReconnect(false);
      if (storedPair.sheetId) {
        const pairedSheetId = storedPair.sheetId;
        setConfigState((prev) => ({
          ...(prev ?? { sheetId: pairedSheetId, sheetName: 'GroceryList', syncEnabled: true }),
          sheetId: pairedSheetId,
          sheetName: storedPair.sheetName || prev?.sheetName || 'GroceryList',
          syncEnabled: true,
        }));
      }
    }

    // The OAuth response itself needs no GIS script, so consume it first: a
    // slow or blocked script must not strand a token that is already in the URL.
    const redirect = handleOAuthRedirect();
    if (redirect) {
      if (redirect.sheetId) {
        setConfigState((prev) => ({
          sheetId: redirect.sheetId as string,
          sheetName: redirect.sheetName || prev?.sheetName || 'GroceryList',
          syncEnabled: true,
          connectedAccountEmail: prev?.connectedAccountEmail,
          lastSyncAt: prev?.lastSyncAt,
        }));
      }
      setSignedInState(true);
      setNeedsReconnect(false);
    }

    void (async () => {
      const clientId = getGoogleClientId();
      if (!clientId) return;

      try {
        await initGoogleAuth(clientId);
      } catch (err) {
        // A token restored from storage still works without GIS; the
        // online/visibility retry below picks the script up when it can load.
        if (!isMountedRef.current) return;
        if (redirect || isGoogleSignedIn()) {
          setSignedInState(true);
          setNeedsReconnect(false);
        } else {
          setError(err instanceof Error ? err.message : 'Failed to initialize Google Sign-In');
        }
        return;
      }

      if (!isMountedRef.current) return;
      if (redirect || isGoogleSignedIn()) {
        setSignedInState(true);
        setNeedsReconnect(false);
      }
    })();

    return () => {
      isMountedRef.current = false;
    };
  }, [completeDeviceSignIn, completePairing, setConfigState, setError]);

  // With a sheet configured but no live session, ask Google for a token before
  // asking the user for anything. This is the recovery the app was missing:
  // `signedIn` used to be decided exactly once per load, from sessionStorage,
  // and every sync path is gated on it — so a cold start with empty
  // sessionStorage (reopened PWA, new tab) or an hourly expiry left the app
  // waiting for a consent screen nobody had been told to open.
  useEffect(() => {
    if (!config?.sheetId || !config.syncEnabled || signedIn) return;
    // Once a sync has actually been rejected, wait for the user's tap (or for
    // them to come back to the app) instead of immediately retrying: a token
    // that is issued but still refused would otherwise ping-pong between
    // "signed in" and "sync failed" as fast as the effects can run.
    if (needsReconnect || relayNeedsAuth) return;
    void attemptSilentSignIn();
  }, [config?.sheetId, config?.syncEnabled, signedIn, needsReconnect, relayNeedsAuth, attemptSilentSignIn]);

  // Same recovery when the network or the deferred GIS script comes back.
  useEffect(() => {
    if (signedIn) return;

    const retry = () => {
      if (document.visibilityState !== 'visible') return;
      void attemptSilentSignIn();
    };

    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [signedIn, attemptSilentSignIn]);

  const connect = useCallback(async (): Promise<void> => {
    // Relay mode: there is nothing to authorize, so "Connect" is just
    // "enable sync and go". No navigation, which is the whole point.
    if (relayRef.current) {
      setConfig({ syncEnabled: true });
      setSignedInState(true);
      setNeedsReconnect(false);
      setError(null);
      await syncNow();
      return;
    }

    if (!config?.sheetId) {
      setError('Please enter a Google Sheet ID first');
      toast.error('Please enter a Google Sheet ID first');
      throw new Error('No sheet ID');
    }
    if (!getGoogleClientId()) {
      setError('Google Sign-In not configured for this build');
      // Name the variable: this build-time setting is the only cause, and the
      // toast is the only place a user finds out.
      toast.error('Google Sign-In not configured (VITE_GOOGLE_CLIENT_ID missing)');
      throw new Error('No Client ID');
    }

    setSyncState((prev) => ({ ...prev, status: 'connecting', lastError: undefined }));
    setError(null);

    // Navigates away. Code + PKCE with offline access, not the implicit flow:
    // this is the one interaction that earns a refresh token, so it is the last
    // time this device has to ask.
    try {
      await redirectToDeviceSignIn(getGoogleClientId(), {
        sheetId: config.sheetId,
        sheetName: config.sheetName || 'GroceryList',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not start Google sign-in';
      setError(message);
      setSyncState((prev) => ({ ...prev, status: 'error', lastError: message }));
      toast.error(message);
    }
  }, [config?.sheetId, config?.sheetName, setConfig, syncNow, setError, setSyncState]);

  /**
   * Renew in place, from the user's tap. GIS will hand back a token for the
   * existing Google session without any consent UI when it is called from a
   * gesture — which is exactly the call that fails silently from a background
   * sync. The pending push (deletions + dirty flag) is still on disk, so a
   * success here finishes the sync that failed.
   */
  const reconnect = useCallback(async (): Promise<boolean> => {
    setError(null);
    setSyncState((prev) => ({ ...prev, status: 'connecting', lastError: undefined }));

    // Relay mode has no session to renew — retrying the sync is the whole fix.
    if (relayRef.current) {
      await syncNow();
      return true;
    }

    const ok = await attemptSilentSignIn();
    if (!isMountedRef.current) return ok;

    if (!ok) {
      const message = 'Google sign-in needs one tap — press Connect in Settings.';
      setNeedsReconnect(true);
      setError(message);
      setSyncState((prev) => ({ ...prev, status: 'error', lastError: message }));
      return false;
    }

    await syncNow();
    return true;
  }, [attemptSilentSignIn, syncNow, setError, setSyncState]);

  const disconnect = useCallback(() => {
    signOutGoogle();
    setSignedInState(false);
    setNeedsReconnect(false);
    authToastedRef.current = false;
    setSyncState({ status: 'disconnected', pendingWrites: 0 });
    setConfig({ syncEnabled: false });
    toast.success('Disconnected from Google Sheets');
  }, [setConfig, setSyncState]);

  /**
   * Password sign-in for the relay. On success the token is in localStorage, so
   * the next sync carries it and the panel stays signed in across reloads (each
   * top-level site gets its own storage partition, hence one sign-in per embed).
   */
  const relaySignIn = useCallback(
    async (password: string): Promise<{ ok: boolean; error?: string }> => {
      const result = await requestRelayLogin(password);
      if (!result.ok) return result;
      if (!isMountedRef.current) return result;
      setRelayNeedsAuth(false);
      setSignedInState(true);
      setNeedsReconnect(false);
      setError(null);
      await syncNow();
      return result;
    },
    [syncNow, setError]
  );

  /** Start the code flow that mints a refresh token for another device. */
  const startPairing = useCallback(() => {
    const clientId = getGoogleClientId();
    if (!clientId) {
      toast.error('Google Sign-In not configured (VITE_GOOGLE_CLIENT_ID missing)');
      return;
    }
    if (!configRef.current?.sheetId) {
      toast.error('Enter and save a Sheet ID first — the paired device inherits it');
      return;
    }
    setPairingError(null);
    try {
      redirectToGoogleOAuthCode(clientId, {
        sheetId: configRef.current.sheetId,
        sheetName: configRef.current.sheetName,
      });
    } catch (error) {
      setPairingError(error instanceof Error ? error.message : 'Could not start pairing');
    }
  }, []);

  /** Redeem a code typed on this device and start syncing with it. */
  const submitPairingCode = useCallback(
    async (code: string): Promise<{ ok: boolean; error?: string }> => {
      setPairingError(null);
      const result = await claimPairingCode(code, {
        sheetId: configRef.current?.sheetId,
        sheetName: configRef.current?.sheetName,
      });
      if (!result.ok || !result.session) {
        const message = result.error || 'Pairing failed';
        setPairingError(message);
        return { ok: false, error: message };
      }

      const session: PairedSession = result.session;
      pairedRef.current = true;
      setPairedState(true);
      setSignedInState(true);
      setNeedsReconnect(false);
      setError(null);
      setConfigState((prev) => ({
        ...(prev ?? { sheetId: session.sheetId ?? '', sheetName: 'GroceryList', syncEnabled: true }),
        sheetId: session.sheetId || prev?.sheetId || '',
        sheetName: session.sheetName || prev?.sheetName || 'GroceryList',
        syncEnabled: true,
      }));
      setSyncState((prev) => ({ ...prev, status: 'connecting', lastError: undefined }));
      return { ok: true };
    },
    [setConfigState, setError, setSyncState]
  );

  const dismissPairingCode = useCallback(() => {
    setPairingCode(null);
    setPairingExpiresAt(null);
  }, []);

  /** Forget the pairing on this device; the sheet and the list stay put. */
  const unpair = useCallback(() => {
    clearPairedSession();
    pairedRef.current = false;
    setPairedState(false);
    setSignedInState(false);
    setError(null);
    setPairingError(null);
    setSyncState((prev) => ({ ...prev, status: 'disconnected', lastError: undefined }));
    toast.success('Unpaired this device');
  }, [setError, setSyncState]);


  const handleAuthError = useCallback((err: unknown) => {
    if (!(err instanceof AuthRequiredError || (err instanceof SheetsError && err.kind === 'auth'))) return false;
    setSignedInState(false);
    let message: string;
    if (relayRef.current) {
      message = 'Sign in to sync';
      setRelayNeedsAuth(true);
      setNeedsReconnect(false);
    } else if (pairedRef.current) {
      message = 'This device needs to be paired again';
      clearPairedSession();
      pairedRef.current = false;
      setPairedState(false);
      setPairingError(message);
    } else {
      message = 'Google sign-in expired. Reconnect to resume syncing — nothing was lost.';
      setNeedsReconnect(true);
      if (!authToastedRef.current) {
        authToastedRef.current = true;
        toast.error('Google sign-in expired — your list is saved', {
          description: 'Reconnect to finish the sync. Nothing was lost.',
          action: { label: 'Reconnect', onClick: () => { void reconnect(); } },
        });
      }
    }
    setError(message);
    setSyncState(prev => ({ ...prev, status: 'error', lastError: message }));
    return true;
  }, [setError, setSyncState, reconnect]);

  return {
    getToken, canSync, onSyncSuccess, handleAuthError,
    session: {
      isSignedIn: signedIn,
      usingRelay,
      relayNeedsAuth,
      relayLogin: relaySignIn,
      isPaired: paired,
      pairingCode,
      pairingExpiresAt,
      pairingError,
      startPairing,
      submitPairingCode,
      dismissPairingCode,
      unpair,
      needsReconnect,
      connect,
      reconnect,
      disconnect,
    },
  };
}
