/** Orchestrate sync runs and local mutations. Authentication and timers live in their own hooks. */
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useLocalStorage } from './use-local-storage';
import type { GoogleSheetsConfig, SyncState, GroceryItem } from '@/lib/types';
import { applyDeletions, dedupeDeletions, mergeItems, sameItem } from '@/lib/sync-model';
import { createSheetsApi, SheetsError } from '@/lib/sheets-api';
import { createSyncEngine } from '@/lib/sync-engine';
import { RELAY_BASE_URL } from '@/lib/sync-relay';
import { useSheetsAuth } from './use-sheets-auth';
import { useSheetsPolling, MIN_SYNC_INTERVAL_MS } from './use-sheets-polling';
import {
  addPendingDeletions, readPendingDeletions, removePendingDeletions, writePendingDeletions,
  readDirtyFlag, writeDirtyFlag,
} from '@/lib/sync-storage';
import { getDeviceId } from '@/lib/device-id';
import { markItemRevived } from '@/lib/item-mutations';
import { toast } from 'sonner';

export * from '@/lib/sync-storage';

const CONFIG_KEY = 'google-sheets-config';
const LOCAL_CHANGE_DEBOUNCE_MS = 1000;

interface UseGoogleSheetsSyncOptions {
  localItems: GroceryItem[];
  onItemsChange: (items: GroceryItem[] | ((prev: GroceryItem[] | undefined) => GroceryItem[])) => void;
  userEmail?: string;
  autoSync?: boolean;
  /** Maximum interval between successful, unchanged polls in milliseconds. */
  syncInterval?: number;
}

interface UseGoogleSheetsSyncReturn {
  config: GoogleSheetsConfig | null;
  setConfig: (config: Partial<GoogleSheetsConfig>) => void;
  syncState: SyncState;
  isConnected: boolean;
  isSignedIn: boolean;
  /** True when the deployment serves /api/sheets-relay: no Google session needed. */
  usingRelay: boolean;
  /** The relay wants the shared password before it will sync. */
  relayNeedsAuth: boolean;
  /** Trade the relay password for a token, then sync. */
  relayLogin: (password: string) => Promise<{ ok: boolean; error?: string }>;
  /** This device holds a paired refresh token, so it needs no Google session. */
  isPaired: boolean;
  /** Code to type on the other device, after "Get pairing code". */
  pairingCode: string | null;
  pairingExpiresAt: number | null;
  pairingError: string | null;
  /** Start the code flow that hands a refresh token to another device. */
  startPairing: () => void;
  /** Redeem a pairing code typed on this device. */
  submitPairingCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  dismissPairingCode: () => void;
  /** Forget the paired session on this device. */
  unpair: () => void;
  needsReconnect: boolean;
  userEmail: string | null;
  connect: () => Promise<void>;
  reconnect: () => Promise<boolean>;
  disconnect: () => void;
  syncNow: () => Promise<void>;
  createDeletionTombstone: (itemId: string) => void;
  deleteItemsPermanently: (itemIds: string[]) => void;
  restoreItems: (items: GroceryItem[]) => void;
  lastSyncTime: number | null;
  error: string | null;
}

function signatureOf(item: GroceryItem): string {
  return [
    item.name,
    item.quantity ?? '',
    item.category ?? '',
    item.checked ? '1' : '0',
    item.checkedAt ?? '',
    item.updatedAt ?? '',
    item.revivedAt ?? '',
  ].join('|');
}

function signatureMap(items: GroceryItem[]): Map<string, string> {
  return new Map(items.filter((item) => !item.isTombstone).map((item) => [item.id, signatureOf(item)]));
}

export function useGoogleSheetsSync({
  localItems,
  onItemsChange,
  userEmail: providedUserEmail,
  autoSync = false,
  syncInterval = 30000,
}: UseGoogleSheetsSyncOptions): UseGoogleSheetsSyncReturn {
  const [config, setConfigState] = useLocalStorage<GoogleSheetsConfig | null>(CONFIG_KEY, null);
  const [syncState, setSyncState] = useState<SyncState>({ status: 'disconnected', pendingWrites: 0 });
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [deviceId] = useState(getDeviceId);
  const userEmailRef = useRef(providedUserEmail || deviceId);
  const itemsRef = useRef(localItems);
  const configRef = useRef(config);
  const syncRef = useRef<() => Promise<void>>(async () => {});
  // Sign-in and timer callbacks must always run the latest sync without
  // re-subscribing when a list or callback changes.
  const syncNow = useCallback(() => syncRef.current(), []);
  const syncPromiseRef = useRef<Promise<void> | null>(null);
  const lastSyncedRef = useRef<Map<string, string>>(new Map());
  const lastSyncAtRef = useRef(0);
  const errorToastedRef = useRef(false);

  useEffect(() => {
    itemsRef.current = localItems;
  }, [localItems]);

  useEffect(() => {
    configRef.current = config ?? null;
  }, [config]);

  useEffect(() => {
    userEmailRef.current = providedUserEmail || deviceId;
    if (providedUserEmail) setUserEmail(providedUserEmail);
  }, [providedUserEmail, deviceId]);

  const setConfig = useCallback(
    (partial: Partial<GoogleSheetsConfig>) => {
      if (partial.sheetId && partial.sheetId !== configRef.current?.sheetId) {
        lastSyncedRef.current.clear();
        lastSyncAtRef.current = 0;
        setSyncState({ status: 'disconnected', pendingWrites: 0 });
        setError(null);
      }
      setConfigState((prev) =>
        prev
          ? { ...prev, ...partial }
          : {
              sheetId: partial.sheetId || '',
              sheetName: partial.sheetName || 'GroceryList',
              syncEnabled: partial.syncEnabled ?? true,
              ...partial,
            }
      );
    },
    [setConfigState]
  );

  const { session, getToken, canSync, onSyncSuccess, handleAuthError } = useSheetsAuth({
    config: config ?? null, setConfig, setConfigState, setSyncState, setError, syncNow,
  });
  const enabled = Boolean(config?.sheetId && config.syncEnabled && session.isSignedIn);
  const { defer, onSuccess, onFailure, cancelDeferred } = useSheetsPolling({
    enabled: autoSync && enabled, maxInterval: syncInterval, syncNow,
  });

  const engine = useMemo(() => createSyncEngine({
    api: createSheetsApi({ getToken, baseUrl: session.usingRelay ? RELAY_BASE_URL : undefined }),
    getConfig: () => ({
      sheetId: config?.sheetId ?? '',
      sheetName: config?.sheetName || 'GroceryList',
    }),
    deviceId,
    getUserEmail: () => userEmailRef.current,
  }), [config?.sheetId, config?.sheetName, deviceId, getToken, session.usingRelay]);

  // An old request must not acknowledge deletions or publish results into
  // another sheet after disconnect, a settings change or relay adoption.
  const generation = useRef(0);
  useEffect(() => {
    return () => {
      cancelDeferred();
      generation.current += 1;
      syncPromiseRef.current = null;
      lastSyncAtRef.current = 0;
      lastSyncedRef.current.clear();
    };
  }, [engine, config?.syncEnabled, cancelDeferred]);

  /**
   * How many local items differ from what the sheet last confirmed. This is both
   * the "should we push?" test and the number the UI reports - it used to report
   * the list length, which said "12 pending" for a perfectly synced list.
   */
  const countPendingWrites = useCallback((): number => {
    const current = signatureMap(itemsRef.current);
    const pending = new Set(readPendingDeletions().map((record) => record.id));
    for (const [id, signature] of current) {
      if (lastSyncedRef.current.get(id) !== signature) pending.add(id);
    }
    for (const id of lastSyncedRef.current.keys()) {
      if (!current.has(id)) pending.add(id);
    }
    return pending.size;
  }, []);

  const runSync = useCallback(async (): Promise<void> => {
    const currentConfig = configRef.current;
    if (!currentConfig?.sheetId || !currentConfig.syncEnabled || !canSync()) return;

    // Offline: keep the intent, drop the request. A visibility/online listener
    // picks it up again; hammering a dead network just produced error toasts.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const pendingWrites = countPendingWrites();
      writeDirtyFlag(pendingWrites > 0);
      setSyncState((prev) => ({ ...prev, pendingWrites }));
      return;
    }

    if (syncPromiseRef.current) return syncPromiseRef.current;

    const sinceLast = Date.now() - lastSyncAtRef.current;
    if (lastSyncAtRef.current > 0 && sinceLast < MIN_SYNC_INTERVAL_MS) {
      defer(MIN_SYNC_INTERVAL_MS - sinceLast);
      return;
    }

    const startedIn = generation.current;
    const deletionsSnapshot = readPendingDeletions();

    const run = (async () => {
      setSyncState((prev) => ({ ...prev, status: 'syncing', pendingWrites: countPendingWrites() }));
      setError(null);

      try {
        const result = await engine.sync(
          itemsRef.current.filter((item) => !item.isTombstone),
          deletionsSnapshot
        );
        if (startedIn !== generation.current) return;

        // A second delete during this request still needs to be sent. Only
        // acknowledge records covered by the snapshot, never by ID alone.
        const sent = dedupeDeletions(deletionsSnapshot);
        const pending = readPendingDeletions();
        const remaining = pending.filter(record => record.deletedAt > (sent.get(record.id)?.deletedAt ?? -1));
        if (remaining.length !== pending.length) writePendingDeletions(remaining);

        // A quiet poll must not invalidate every list row or write to storage.
        // During a request the user may have edited, deleted or restored items.
        // Reconcile such changes against React's latest state in a functional update.
        const current = itemsRef.current;
        if (remaining.length || current.length !== result.items.length ||
            result.items.some((item, index) => !sameItem(current[index], item))) {
          const ledger = remaining.length
            ? dedupeDeletions([...result.deletions.values(), ...remaining])
            : result.deletions;
          const remote = applyDeletions(result.items, ledger).items;
          onItemsChange(latest => {
            const local = applyDeletions(latest ?? [], ledger).items;
            return mergeItems(local, remote).merged;
          });
        }

        // Compare the merged snapshot to the last confirmation. A remote edit
        // or deletion can change the list without causing a single sheet write.
        const confirmed = signatureMap(result.items);
        const previous = lastSyncedRef.current;
        const changed = !lastSyncAtRef.current || confirmed.size !== previous.size ||
          result.writtenRows > 0 || result.appendedRows > 0 || result.appendedDeletions > 0 ||
          result.items.some((item) => previous.get(item.id) !== confirmed.get(item.id));
        lastSyncedRef.current = confirmed;
        lastSyncAtRef.current = Date.now();
        onSuccess(changed);
        errorToastedRef.current = false;
        onSyncSuccess();

        // The local-change effect reconciles the count against the committed
        // list, including edits that happened during the request.
        setSyncState({
          status: 'synced',
          lastSyncAt: lastSyncAtRef.current,
          pendingWrites: remaining.length,
          lastRun: {
            pushed: result.writtenRows + result.appendedRows,
            received: result.items.length,
          },
        });
      } catch (err) {
        if (startedIn !== generation.current) return;
        onFailure(err instanceof SheetsError && err.kind === 'quota');
        if (handleAuthError(err)) return;
        const message = err instanceof Error ? err.message : 'Sync failed';
        setError(message);
        setSyncState((prev) => ({
          ...prev,
          status: 'error',
          lastError: message,
          pendingWrites: countPendingWrites(),
        }));

        if (!errorToastedRef.current) {
          errorToastedRef.current = true;
          toast.error(`Sync failed: ${message}`);
        }
      } finally {
        if (startedIn === generation.current) syncPromiseRef.current = null;
      }
    })();

    syncPromiseRef.current = run;
    return run;
  }, [canSync, countPendingWrites, defer, engine, handleAuthError, onFailure, onItemsChange, onSuccess, onSyncSuccess]);

  useEffect(() => {
    syncRef.current = runSync;
  }, [runSync]);

  // First sync after connecting or switching sheets.
  useEffect(() => {
    if (!enabled || syncPromiseRef.current) return;

    // Baseline for "already pushed": everything on screen, unless a previous run
    // left unsynced changes behind (in which case everything counts as pending).
    if (!readDirtyFlag() && lastSyncedRef.current.size === 0) {
      lastSyncedRef.current = signatureMap(itemsRef.current);
    }

    setSyncState((prev) => ({ ...prev, status: 'connecting' }));
    void syncNow();
  }, [enabled, engine, syncNow]);

  // Local edits -> debounced push. Comparing signatures against the last
  // confirmed state is what keeps a sync's own result from looking like a new
  // local edit, which would loop forever.
  useEffect(() => {
    if (!enabled) return;

    const pendingWrites = countPendingWrites();
    setSyncState((prev) => prev.pendingWrites === pendingWrites ? prev : { ...prev, pendingWrites });
    if (pendingWrites === 0) {
      writeDirtyFlag(false);
      return;
    }

    writeDirtyFlag(true);

    const timer = window.setTimeout(() => void syncNow(), LOCAL_CHANGE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [localItems, syncState.lastSyncAt, enabled, countPendingWrites, syncNow]);

  const { disconnect: closeSession } = session;
  const disconnect = useCallback(() => {
    setUserEmail(null);
    writeDirtyFlag(false);
    closeSession();
  }, [closeSession]);

  // "Clear list" / "Clear completed": the same durable path as a single delete
  // now that deletions are recorded in their own tab, so the other device
  // cannot push the cleared items back.
  const deleteItemsPermanently = useCallback(
    (itemIds: string[]) => {
      if (itemIds.length === 0) return;
      addPendingDeletions(itemIds, deviceId);
      const remove = new Set(itemIds);
      onItemsChange((prev) => (prev ?? []).filter((item) => !remove.has(item.id)));
      void syncNow();
    },
    [deviceId, onItemsChange, syncNow]
  );

  const createDeletionTombstone = useCallback(
    (itemId: string) => deleteItemsPermanently([itemId]),
    [deleteItemsPermanently]
  );

  const restoreItems = useCallback(
    (items: GroceryItem[]) => {
      if (items.length === 0) return;
      const now = Date.now();
      removePendingDeletions(items.map((item) => item.id));

      // `revivedAt` outranks the deletion record; without it the next merge
      // would (correctly) keep the deletion and the undo would silently vanish.
      const restored = items.map((item) => markItemRevived(item, userEmailRef.current, now));

      onItemsChange((prev) => {
        const byId = new Map(restored.map((item) => [item.id, item]));
        const existing = new Set((prev ?? []).map((item) => item.id));
        return [
          ...(prev ?? []).map((item) => byId.get(item.id) ?? item),
          ...restored.filter((item) => !existing.has(item.id)),
        ];
      });

      void syncNow();
    },
    [onItemsChange, syncNow]
  );

  return {
    config: config ?? null,
    setConfig,
    syncState,
    isConnected: syncState.status === 'synced' || syncState.status === 'syncing',
    ...session,
    userEmail,
    disconnect,
    syncNow,
    createDeletionTombstone,
    deleteItemsPermanently,
    restoreItems,
    lastSyncTime: syncState.lastSyncAt || null,
    error,
  };
}
