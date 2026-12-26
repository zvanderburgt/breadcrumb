/**
 * Google Sheets sync engine.
 *
 * Read both tabs together, merge by field clock, record deletions before
 * blanking any rows, then write only changed rows and append new items.
 * An interrupted sync can safely re-read the sheet and start over.
 *
 * Deletions live in an append-only `Deletions` tab instead of tombstone rows in
 * the item range. That is what makes a bulk clear as durable as a single delete:
 * previously "Clear completed" just dropped the ids locally, and the next sync
 * from the other phone pushed the items straight back.
 */

import type { GroceryItem } from './types';
import type { SheetsApi, ValuesUpdate } from './sheets-api';
import {
  DELETION_HEADER,
  ITEM_HEADER,
  type DeletionRecord,
  type LocatedItem,
  applyDeletions,
  dedupeDeletions,
  deletionToRow,
  deletionsFromLegacyTombstones,
  itemToRow,
  mergeItems,
  parseDeletionRows,
  rowsToLocatedItems,
} from './sync-model';

export const DEFAULT_DELETIONS_SHEET = 'Deletions';

export interface SyncEngineConfig {
  sheetId: string;
  sheetName: string;
}

export interface SyncEngineDeps {
  api: SheetsApi;
  /** Read at call time so a reconnect picks up new ids. */
  getConfig: () => SyncEngineConfig;
  deviceId: string;
  getUserEmail: () => string;
  now?: () => number;
  deletionsSheetName?: string;
}

export interface SheetStructure {
  itemsTab: boolean;
  deletionsTab: boolean;
}

export interface SyncResult {
  /** Merged live items, ready to become local state. */
  items: GroceryItem[];
  /** Deletion ledger after this sync (deduped, newest record per id). */
  deletions: Map<string, DeletionRecord>;
  conflicts: number;
  writtenRows: number;
  appendedRows: number;
  clearedRows: number;
  appendedDeletions: number;
}

export interface PlannedWrites {
  updates: Array<{ range: string; values: unknown[][] }>;
  appends: unknown[][];
  clearedRows: number;
  writtenRows: number;
}

function columnLetter(count: number): string {
  let n = count;
  let letters = '';
  while (n > 0) {
    const remainder = (n - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Sheet names may contain spaces or apostrophes, so always quote them. */
export function quoteSheetName(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

export const ITEM_LAST_COLUMN = columnLetter(ITEM_HEADER.length);
export const DELETION_LAST_COLUMN = columnLetter(DELETION_HEADER.length);

export function itemRowRange(sheetName: string, rowNumber: number): string {
  return `${quoteSheetName(sheetName)}!A${rowNumber}:${ITEM_LAST_COLUMN}${rowNumber}`;
}

export function itemTableRange(sheetName: string): string {
  return `${quoteSheetName(sheetName)}!A1:${ITEM_LAST_COLUMN}`;
}

export function deletionTableRange(deletionsSheet: string): string {
  return `${quoteSheetName(deletionsSheet)}!A1:${DELETION_LAST_COLUMN}`;
}

function rowsEqual(a: unknown[], b: unknown[]): boolean {
  const width = Math.max(a.length, b.length);
  for (let index = 0; index < width; index += 1) {
    if (String(a[index] ?? '') !== String(b[index] ?? '')) return false;
  }
  return true;
}

/**
 * Decide exactly which rows to write. Pure and exported so "no destructive
 * window" and "only write what changed" can be asserted directly.
 */
export function planItemWrites(
  targetItems: GroceryItem[],
  remoteRows: LocatedItem[],
  options: {
    sheetName: string;
    userEmail: string;
    now: number;
    /** Rows holding legacy tombstones or otherwise stale ids, to blank out. */
    staleRowNumbers?: number[];
  }
): PlannedWrites {
  const byId = new Map<string, LocatedItem>();
  for (const row of remoteRows) {
    if (!byId.has(row.item.id)) byId.set(row.item.id, row);
  }

  const targetIds = new Set(targetItems.map((item) => item.id));
  const updates: PlannedWrites['updates'] = [];
  const appends: unknown[][] = [];
  let clearedRows = 0;
  const blankRow = ITEM_HEADER.map(() => '');

  for (const item of targetItems) {
    const serialized = itemToRow(item, options.userEmail, options.now);
    const existing = byId.get(item.id);

    if (!existing) {
      appends.push(serialized);
      continue;
    }

    if (rowsEqual(serialized, existing.values)) continue;

    updates.push({ range: itemRowRange(options.sheetName, existing.rowNumber), values: [serialized] });
  }

  for (const row of remoteRows) {
    // Keep the first physical row for each id. mergeItems already combined
    // every surviving copy before we repair this row and blank duplicates.
    if (targetIds.has(row.item.id) && byId.get(row.item.id) === row) continue;
    updates.push({ range: itemRowRange(options.sheetName, row.rowNumber), values: [blankRow] });
    clearedRows += 1;
  }

  for (const rowNumber of options.staleRowNumbers ?? []) {
    updates.push({ range: itemRowRange(options.sheetName, rowNumber), values: [blankRow] });
    clearedRows += 1;
  }

  return { updates, appends, clearedRows, writtenRows: updates.length };
}

export interface SyncEngine {
  ensureSheets(): Promise<SheetStructure>;
  sync(localItems: GroceryItem[], pendingDeletions: DeletionRecord[]): Promise<SyncResult>;
}

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const now = deps.now ?? Date.now;
  const deletionsSheetName = deps.deletionsSheetName ?? DEFAULT_DELETIONS_SHEET;
  let initialized: SyncEngineConfig | undefined;

  function isInitialized({ sheetId, sheetName }: SyncEngineConfig) {
    return initialized?.sheetId === sheetId && initialized.sheetName === sheetName;
  }

  async function readTables(config: SyncEngineConfig) {
    const { sheetId, sheetName } = config;
    const setup = !isInitialized(config);
    if (setup) {
      const metadata = await deps.api.getSpreadsheet(sheetId, 'sheets(properties(title))');
      const titles = new Set(metadata.sheets?.map(sheet => sheet.properties?.title));
      const requests = [sheetName, deletionsSheetName]
        .filter(title => !titles.has(title))
        .map(title => ({ addSheet: { properties: { title } } }));
      if (requests.length) await deps.api.batchUpdate(sheetId, requests);
    }

    const ranges = [itemTableRange(sheetName), deletionTableRange(deletionsSheetName)];
    const tables = await deps.api.batchGetValues(sheetId, ranges);
    // Reuse this snapshot for the first merge. Only initialize empty headers
    // on setup. A subsequent missing header must stop the sync for repair.
    if (setup) {
      const updates: ValuesUpdate[] = [];
      [ITEM_HEADER, DELETION_HEADER].forEach((header, index) => {
        const table = tables[index];
        if (table[0]?.some(cell => cell !== '' && cell !== undefined)) return;
        table[0] = [...header];
        updates.push({ range: ranges[index] + '1', values: [table[0]] });
      });
      if (updates.length) await deps.api.batchUpdateValues(sheetId, updates, { valueInputOption: 'RAW' });
      initialized = { sheetId, sheetName };
    }
    return tables;
  }

  async function ensureSheets(): Promise<SheetStructure> {
    const config = deps.getConfig();
    if (!isInitialized(config)) await readTables(config);
    return { itemsTab: true, deletionsTab: true };
  }

  async function sync(localItems: GroceryItem[], pendingDeletions: DeletionRecord[]): Promise<SyncResult> {
    const { sheetId, sheetName } = deps.getConfig();
    const timestamp = now();
    const userEmail = deps.getUserEmail();

    const [[itemHeader, ...itemRows], [deletionHeader, ...deletionRows]] = await readTables({ sheetId, sheetName });

    // Validate the same snapshot we plan writes against, even after setup is cached.
    validateHeader(sheetName, itemHeader, ITEM_HEADER, 9);
    validateHeader(deletionsSheetName, deletionHeader, DELETION_HEADER);

    const located = rowsToLocatedItems(itemRows, { now: timestamp, firstRowNumber: 2 });

    // Tombstone rows from older builds are converted to deletion records and
    // blanked below, so the item range converges to "live items only" without a
    // migration step for the user.
    const legacyTombstones = deletionsFromLegacyTombstones(located.map((row) => row.item));
    const liveRemoteRows = located.filter((row) => !row.item.isTombstone);
    const staleRowNumbers = located.filter((row) => row.item.isTombstone).map((row) => row.rowNumber);

    const remoteDeletions = parseDeletionRows(deletionRows, { now: timestamp });
    const ledger = dedupeDeletions([...remoteDeletions, ...legacyTombstones, ...pendingDeletions]);

    const localLive = localItems.filter((item) => !item.isTombstone);
    const remoteLive = liveRemoteRows.map((row) => row.item);

    // Everything deleted anywhere is dropped unless it was explicitly revived
    // *after* that deletion (Undo sets revivedAt).
    const survivingLocal = applyDeletions(localLive, ledger).items;
    const survivingRemote = applyDeletions(remoteLive, ledger).items;

    const { merged, conflicts } = mergeItems(survivingLocal, survivingRemote, { now: timestamp });

    const plan = planItemWrites(merged, liveRemoteRows, {
      sheetName,
      userEmail,
      now: timestamp,
      staleRowNumbers,
    });

    // A legacy tombstone may be the only copy of a deletion. Record it
    // durably before removing that evidence, even across a failed request.
    const recorded = dedupeDeletions(remoteDeletions);
    const deletionsToAppend = [...dedupeDeletions([...pendingDeletions, ...legacyTombstones]).values()]
      .filter((record) => record.deletedAt > (recorded.get(record.id)?.deletedAt ?? -1))
      .map(deletionToRow);

    if (deletionsToAppend.length > 0) {
      await deps.api.appendValues(sheetId, deletionTableRange(deletionsSheetName), deletionsToAppend, {
        valueInputOption: 'RAW',
      });
    }

    if (plan.updates.length > 0) {
      await deps.api.batchUpdateValues(sheetId, plan.updates, { valueInputOption: 'RAW' });
    }
    if (plan.appends.length > 0) {
      await deps.api.appendValues(sheetId, itemTableRange(sheetName), plan.appends, {
        valueInputOption: 'RAW',
      });
    }

    return {
      items: merged,
      deletions: ledger,
      conflicts,
      writtenRows: plan.writtenRows,
      appendedRows: plan.appends.length,
      clearedRows: plan.clearedRows,
      appendedDeletions: deletionsToAppend.length,
    };
  }

  return { ensureSheets, sync };
}

function validateHeader(
  sheet: string,
  actual: unknown[] = [],
  expected: readonly string[],
  required = expected.length
): void {
  // Older grocery sheets end at updatedBy or isTombstone.
  const mismatch = expected.findIndex((name, index) =>
    index < Math.max(required, actual.length) && String(actual[index] ?? '').trim() !== name
  );
  if (mismatch >= 0) {
    const cell = String.fromCharCode(65 + mismatch) + '1';
    throw new Error(`Sync paused. Expected "${expected[mismatch]}" in ${sheet}!${cell}. Check the column order and retry.`);
  }
}
