import { useCallback, useEffect, useRef, useState } from 'react';

const ACTIVE_POLL_MS = 15000;
const ERROR_DELAY_MS = 60000;
export const MIN_SYNC_INTERVAL_MS = 5000;

interface PollingOptions {
  enabled: boolean;
  maxInterval: number;
  syncNow: () => Promise<void>;
}

/** Keep one adaptive timer for pulls and coalesce early pushes and quota retries. */
export function useSheetsPolling({ enabled, maxInterval, syncNow }: PollingOptions) {
  const [nextPollAt, setNextPollAt] = useState(0);
  const pollDelay = useRef(0);
  const quotaRetries = useRef(0);
  const retry = useRef<number | undefined>(undefined);

  const defer = useCallback((delay: number) => {
    window.clearTimeout(retry.current);
    retry.current = window.setTimeout(() => void syncNow(), delay);
  }, [syncNow]);

  const onSuccess = useCallback((changed: boolean) => {
    window.clearTimeout(retry.current);
    quotaRetries.current = 0;
    const maxDelay = Math.max(MIN_SYNC_INTERVAL_MS, maxInterval);
    pollDelay.current = Math.min(maxDelay, changed ? ACTIVE_POLL_MS : pollDelay.current * 2);
    setNextPollAt(Date.now() + pollDelay.current);
  }, [maxInterval]);

  const onFailure = useCallback((quota: boolean) => {
    pollDelay.current = Math.max(ERROR_DELAY_MS, maxInterval);
    setNextPollAt(Date.now() + pollDelay.current);
    if (quota && quotaRetries.current < 3) {
      quotaRetries.current += 1;
      defer(2000 * 2 ** quotaRetries.current);
    }
  }, [defer, maxInterval]);

  const cancelDeferred = useCallback(() => {
    window.clearTimeout(retry.current);
    quotaRetries.current = 0;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const available = () => document.visibilityState === 'visible' && navigator.onLine !== false;
    const poll = () => {
      window.clearTimeout(timer);
      if (available()) void syncNow();
    };
    if (available() && nextPollAt) {
      timer = window.setTimeout(poll, Math.max(0, nextPollAt - Date.now()));
    }
    document.addEventListener('visibilitychange', poll);
    window.addEventListener('online', poll);
    window.addEventListener('offline', poll);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', poll);
      window.removeEventListener('online', poll);
      window.removeEventListener('offline', poll);
    };
  }, [enabled, nextPollAt, syncNow]);

  return { defer, onSuccess, onFailure, cancelDeferred };
}
