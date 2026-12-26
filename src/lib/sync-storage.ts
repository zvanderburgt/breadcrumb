import type { DeletionRecord } from './sync-model';

const PENDING_DELETIONS_KEY = 'google-sheets-pending-deletions';
/** Legacy "ids only" format written by older builds; migrated on read. */
const LEGACY_PENDING_DELETES_KEY = 'google-sheets-pending-deletes';
const DIRTY_KEY = 'google-sheets-dirty';

export function readPendingDeletions(): DeletionRecord[] {
  try {
    const raw = window.localStorage.getItem(PENDING_DELETIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((entry): entry is DeletionRecord => !!entry && typeof entry === 'object' && typeof entry.id === 'string')
          .map((entry) => ({
            id: entry.id,
            deletedAt: Number.isFinite(entry.deletedAt) ? entry.deletedAt : Date.now(),
            deviceId: entry.deviceId,
          }));
      }
    }

    // Migration from the old ids-only format. Without a timestamp we cannot
    // distinguish a delete from a later revive, so treat them as deleted now.
    const legacy = window.localStorage.getItem(LEGACY_PENDING_DELETES_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        const migrated = parsed
          .filter((id): id is string => typeof id === 'string')
          .map((id) => ({ id, deletedAt: Date.now() }));
        writePendingDeletions(migrated);
        window.localStorage.removeItem(LEGACY_PENDING_DELETES_KEY);
        return migrated;
      }
    }
  } catch {
    // Malformed storage means "nothing pending", never a throw.
  }
  return [];
}

export function writePendingDeletions(records: DeletionRecord[]): void {
  try {
    window.localStorage.setItem(PENDING_DELETIONS_KEY, JSON.stringify(records));
  } catch {
    // Storage may be full; the sheet write still happens this session.
  }
}

export function addPendingDeletions(
  ids: string[],
  deviceId: string,
  now: number = Date.now()
): DeletionRecord[] {
  const byId = new Map(readPendingDeletions().map((record) => [record.id, record]));
  for (const id of ids) byId.set(id, { id, deletedAt: now, deviceId });
  const merged = [...byId.values()];
  writePendingDeletions(merged);
  return merged;
}

export function removePendingDeletions(ids: string[]): void {
  if (ids.length === 0) return;
  const remove = new Set(ids);
  writePendingDeletions(readPendingDeletions().filter((record) => !remove.has(record.id)));
}

export function readDirtyFlag(): boolean {
  try {
    return window.localStorage.getItem(DIRTY_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeDirtyFlag(dirty: boolean): void {
  try {
    if (readDirtyFlag() === dirty) return;
    if (dirty) window.localStorage.setItem(DIRTY_KEY, 'true');
    else window.localStorage.removeItem(DIRTY_KEY);
  } catch {
    // ignore
  }
}
