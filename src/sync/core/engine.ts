import { AppError, serializeError, type StoredError } from '@/lib/errors';
import { z } from '@/lib/zod';
import {
  encodeBackup,
  createBackup,
  parseBackup,
  restoreBackup,
  type BackupDocument,
  decodeResources,
} from '@/features/data/backup';
import { repository } from '@/storage/repository';
import { spaceResourceIds } from '@/storage/model';
import { syncStatusSchema, type SyncStatus } from './status';
export type { SyncStatus } from './status';
import { conflictResourceId } from './conflict-assets';
import type { ContainerRecovery } from '@/storage/merge-containers';
import {
  applyConflictValue,
  mergeSettings,
  mergeSpaceData,
  syncConflictSchema,
  type SyncConflict,
} from './merge';
import { createWebDavProvider, resolveWebDavFileUrl } from '../providers/webdav';
import { nextAutomaticSyncAt } from '../schedule';
import { SyncProviderError, syncConnectionSchema, type SyncConnection } from '../providers/types';

const storedSyncConfigSchema = z.object({
  connection: syncConnectionSchema,
  automatic: z.boolean(),
});
export type SyncConfig = z.infer<typeof storedSyncConfigSchema>;
const CONFIG_KEY = 'raytab-sync-config';
const BASELINE_KEY = 'raytab-sync-baseline';
const STATUS_KEY = 'raytab-sync-status';
const SYNC_LOCK = 'raytab-sync';
export class SyncBusyError extends AppError {
  constructor() {
    super('messages.anotherPageIsSyncingTryAgainShortly');
    this.name = 'SyncBusyError';
  }
}

export class InvalidSyncConfigError extends AppError {
  constructor() {
    super('errors.invalidInput');
    this.name = 'InvalidSyncConfigError';
  }
}

export async function loadSyncConfig(): Promise<SyncConfig | undefined> {
  const raw = (await browser.storage.local.get(CONFIG_KEY))[CONFIG_KEY];
  const config = storedSyncConfigSchema.nullish().safeParse(raw);
  if (!config.success) throw new InvalidSyncConfigError();
  return config.data ?? undefined;
}

// Recheck all pending choices under the lock in case another tab added a copy.
async function confirmDiscardedCopies(expected: string[] = []) {
  const { conflicts } = await loadSyncStatus();
  const confirmed = new Set(expected);
  if (conflicts.length !== confirmed.size || conflicts.some((item) => !confirmed.has(item.key)))
    throw new AppError('errors.sync.conflictChanged');
}

export async function saveSyncConfig(
  config: SyncConfig,
  { discardCopyKeys }: { discardCopyKeys?: string[] } = {},
) {
  return withSyncLock(async () => {
    const persisted = storedSyncConfigSchema.parse(config);
    const nextTarget = syncTarget(persisted.connection);
    let previousTarget: string | undefined;
    try {
      const previous = await loadSyncConfig();
      if (previous) previousTarget = syncTarget(previous.connection);
    } catch (reason) {
      // An invalid saved address must remain replaceable with a valid connection.
      if (
        !(reason instanceof InvalidSyncConfigError) &&
        !(reason instanceof SyncProviderError && reason.code === 'invalid')
      )
        throw reason;
    }
    const changedTarget = previousTarget !== nextTarget;
    if (changedTarget) await confirmDiscardedCopies(discardCopyKeys);
    const status: SyncStatus = changedTarget
      ? { schemaVersion: 1, conflicts: [] }
      : await loadSyncStatus();
    clearSyncFailure(status);
    await browser.storage.local.set({
      [CONFIG_KEY]: persisted,
      [STATUS_KEY]: status,
      ...(changedTarget && { [BASELINE_KEY]: null }),
    });
  });
}

export function syncTarget(connection: SyncConnection) {
  return JSON.stringify([
    connection.type,
    resolveWebDavFileUrl(connection.url),
    connection.username,
  ]);
}

export async function clearSyncConfig({ discardCopyKeys }: { discardCopyKeys?: string[] } = {}) {
  return withSyncLock(async () => {
    await confirmDiscardedCopies(discardCopyKeys);
    await browser.storage.local.remove([CONFIG_KEY, BASELINE_KEY, STATUS_KEY]);
  });
}
export async function loadSyncStatus(): Promise<SyncStatus> {
  const raw = (await browser.storage.local.get(STATUS_KEY))[STATUS_KEY];
  return raw === undefined ? { schemaVersion: 1, conflicts: [] } : syncStatusSchema.parse(raw);
}

async function loadBaseline() {
  const raw = (await browser.storage.local.get(BASELINE_KEY))[BASELINE_KEY];
  if (raw == null) return undefined;
  const saved = z
    .object({
      document: z.unknown(),
      version: z.string().nullable(),
      verified: z
        .object({ target: z.string(), revision: z.number().int().nonnegative().optional() })
        .optional(),
    })
    .parse(raw);
  return { ...saved, document: parseBackup(saved.document) };
}

export function synchronize(mode: 'auto' | 'push' | 'pull' = 'auto', expectedTarget?: string) {
  return withSyncLock(async () => {
    const config = await loadSyncConfig();
    if (!config) throw new AppError('messages.saveASyncConnectionFirst');
    if (expectedTarget && syncTarget(config.connection) !== expectedTarget)
      throw new AppError('messages.dataChangedInAnotherPageTryAgain');
    return synchronizeUnlocked(mode, config);
  });
}
export function synchronizeAutomatically() {
  return withSyncLock(async () => {
    const config = await loadSyncConfig();
    if (!config?.automatic) return;
    const status = await loadSyncStatus();
    if (status.automaticPaused || nextAutomaticSyncAt(status) > Date.now()) return;
    return synchronizeUnlocked('auto', config);
  });
}

// The portable format groups children by parent. Use that same order on both
// sides and exclude the creation time, which changes even for identical data.
function sameBackupContent(left: BackupDocument, right: BackupDocument) {
  return (
    JSON.stringify(encodeBackup({ ...left, createdAt: right.createdAt })) ===
    JSON.stringify(encodeBackup(right))
  );
}

async function synchronizeUnlocked(mode: 'auto' | 'push' | 'pull', config: SyncConfig) {
  try {
    const provider = createWebDavProvider(config.connection);
    const snapshot = await repository.snapshot();
    const saved = mode === 'auto' ? await loadBaseline() : undefined;
    const previousStatus = await loadSyncStatus();
    const target = syncTarget(config.connection);
    const verified = saved?.verified?.target === target ? saved.verified : undefined;
    let local;
    if (!verified || verified.revision !== snapshot.state.revision)
      local = await createBackup(snapshot.state, snapshot.resources);
    const unchanged = verified && saved && (!local || sameBackupContent(local, saved.document));
    const remoteFile = await provider.read(unchanged ? (saved.version ?? undefined) : undefined);
    if (remoteFile === 'not-modified') {
      if (!unchanged || !saved.version)
        throw new AppError('messages.theRemoteContentWasUpdatedByAnotherDevice');
      await assertLocalRevision(snapshot.state.revision);
      return await saveSuccess(saved.document, saved.version, target, snapshot.state.revision);
    }
    if (!remoteFile && mode === 'pull')
      throw new AppError('messages.thereIsNoRemoteBackupToRestore');
    const remote = remoteFile && parseBackup(remoteFile.content);
    const revision = snapshot.state.revision;
    local ??= await createBackup(snapshot.state, snapshot.resources);
    if (mode === 'auto' && remote && sameBackupContent(local, remote)) {
      await assertLocalRevision(revision);
      return await saveSuccess(remote, remoteFile!.version, target, revision);
    }
    if (!remote || mode === 'push') {
      await assertLocalRevision(revision);
      const version = await provider.write(
        JSON.stringify(encodeBackup(local)),
        remoteFile?.version ?? null,
      );
      await assertLocalRevision(revision);
      return await saveSuccess(local, version, target, revision);
    }
    if (mode === 'pull') {
      const restored = restoreBackup(snapshot.state, remote, 'replace');
      const state = await repository.restore(restored.state, restored.resources, revision);
      return await saveSuccess(remote, remoteFile!.version, target, state.revision);
    }
    const baseline = saved?.document;
    const merged = mergeSpaceData(baseline?.payload.data, local.payload.data, remote.payload.data);
    const settings = mergeSettings(
      baseline?.payload.settings,
      local.payload.settings,
      remote.payload.settings,
    );
    const incomingConflicts = [...merged.conflicts, ...settings.conflicts];
    const previousConflicts = previousStatus.conflicts;
    // A later collision on the same field must not replace an earlier recoverable edit.
    // Replaying a failed restore of the same local revision reuses the same copy.
    const localAssets = new Map(local.payload.resources.map((asset) => [asset.id, asset]));
    const remoteAssets = new Map(remote.payload.resources.map((asset) => [asset.id, asset]));
    const conflicts = incomingConflicts.map((item) => {
      const fromRemote = item.applied === 'local';
      const assetId = conflictResourceId(item, fromRemote ? item.remote : item.local);
      const asset = assetId ? (fromRemote ? remoteAssets : localAssets).get(assetId) : undefined;
      if (assetId && !asset) throw new AppError('errors.backup.missingResource', { id: assetId });
      return {
        ...item,
        key: JSON.stringify([item.entity, item.id, item.field, snapshot.state.revision]),
        ...(asset && { assets: [asset] }),
      };
    });
    const recovery = merged.recovery;
    const resources = new Map([...remoteAssets, ...localAssets]);
    const ids = spaceResourceIds(merged.data, settings.settings);
    const document = {
      createdAt: local.createdAt,
      payload: {
        data: merged.data,
        settings: settings.settings,
        resources: [...ids].map((id) => {
          const asset = resources.get(id);
          if (!asset) throw new AppError('errors.backup.missingResource', { id });
          return asset;
        }),
      },
    };
    const restored = restoreBackup(snapshot.state, document, 'replace');
    await assertLocalRevision(snapshot.state.revision);
    // Preserve both local and remote edits before overwriting either store.
    if (conflicts.length) {
      await browser.storage.local.set({
        [STATUS_KEY]: {
          ...previousStatus,
          conflicts: mergeConflictHistory(previousConflicts, conflicts),
        },
      });
    }
    const version = sameBackupContent(document, remote)
      ? remoteFile!.version
      : await provider.write(JSON.stringify(encodeBackup(document)), remoteFile!.version);
    const state = await repository.restore(restored.state, restored.resources, revision);
    const result = await saveSuccess(document, version, target, state.revision, recovery);
    return { ...result, recovery };
  } catch (error) {
    const previous = await loadSyncStatus();
    const transient =
      (error instanceof SyncProviderError && error.code === 'network') ||
      (error instanceof AppError &&
        [
          'messages.theRemoteContentWasUpdatedByAnotherDevice',
          'messages.localDataChangedDuringSyncTryAgain',
        ].includes(error.translationKey));
    const status = { ...previous };
    clearSyncFailure(status);
    status.lastError = serializeSyncFailure(error, config);
    if (config.automatic) {
      if (transient) {
        status.retryCount = Math.min((previous.retryCount ?? 0) + 1, 6);
        const retryAt = Date.now() + Math.min(2 ** status.retryCount, 60) * 60_000;
        status.nextRetryAt = new Date(Math.max(nextAutomaticSyncAt(status), retryAt)).toISOString();
      } else status.automaticPaused = true;
    }
    await browser.storage.local.set({
      [STATUS_KEY]: status,
    });
    throw error;
  }
}

function clearSyncFailure(status: SyncStatus) {
  delete status.lastError;
  delete status.nextRetryAt;
  delete status.retryCount;
  delete status.automaticPaused;
}

function serializeSyncFailure(error: unknown, config?: SyncConfig): StoredError {
  // External diagnostics can include response bodies or credentials. Persist
  // only controlled business errors and validation keys, never arbitrary detail.
  if (!(error instanceof AppError) && !(error instanceof z.ZodError))
    return { code: 'messages.anErrorOccurredTryAgain' };
  const { code, values } = serializeError(error);
  const secrets = [config?.connection.password, config?.connection.username].filter(
    (value): value is string => Boolean(value),
  );
  const safeValues =
    values &&
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        typeof value === 'string'
          ? secrets.reduce((result, secret) => result.split(secret).join('[redacted]'), value)
          : value,
      ]),
    );
  return safeValues ? { code, values: safeValues } : { code };
}
async function assertLocalRevision(revision: number) {
  if ((await repository.read()).revision !== revision)
    throw new AppError('messages.localDataChangedDuringSyncTryAgain');
}

async function withSyncLock<T>(task: () => Promise<T>) {
  if (!globalThis.navigator?.locks)
    throw new AppError('messages.thisBrowserDoesNotSupportWebLocksSafeSyncIsUnavailable');
  return navigator.locks.request(SYNC_LOCK, { mode: 'exclusive', ifAvailable: true }, (lock) => {
    if (!lock) throw new SyncBusyError();
    return task();
  });
}

export function resolveSyncConflict(expected: SyncConflict, choice: 'local' | 'remote') {
  return withSyncLock(async () => {
    const status = await loadSyncStatus();
    const expectedConflict = syncConflictSchema.parse(expected);
    const index = status.conflicts.findIndex((conflict) => conflict.key === expectedConflict.key);
    const conflict = status.conflicts[index];
    if (!conflict || JSON.stringify(conflict) !== JSON.stringify(expectedConflict))
      throw new AppError('errors.sync.conflictChanged');
    if (choice !== conflict.applied) {
      const snapshot = await repository.snapshot();
      const state = snapshot.state;
      applyConflictValue(state, conflict, conflict[choice]);
      const resources = new Map([...decodeResources(conflict.assets ?? []), ...snapshot.resources]);
      await repository.restore(state, resources, snapshot.state.revision);
    }
    status.conflicts.splice(index, 1);
    await browser.storage.local.set({ [STATUS_KEY]: status });
  });
}

async function saveSuccess(
  document: BackupDocument,
  version: string | null,
  target: string,
  revision: number,
  recovery?: ContainerRecovery,
) {
  const previous = await loadSyncStatus();
  const { conflicts } = previous;
  const retainedRecovery =
    recovery ??
    (document.payload.data.groups.some((group) => group.id === previous.recovery?.groupId)
      ? previous.recovery
      : undefined);
  await browser.storage.local.set({
    [BASELINE_KEY]: { document: encodeBackup(document), version, verified: { target, revision } },
    [STATUS_KEY]: successfulStatus(conflicts, retainedRecovery),
  });
  return { document, conflicts };
}
function mergeConflictHistory(previous: SyncConflict[], incoming: SyncConflict[]) {
  const items = new Map(previous.map((item) => [item.key, item]));
  for (const item of incoming) items.set(item.key, item);
  return [...items.values()];
}

function successfulStatus(conflicts: SyncConflict[], recovery?: ContainerRecovery): SyncStatus {
  return {
    schemaVersion: 1,
    lastSuccess: new Date().toISOString(),
    conflicts,
    ...(recovery && { recovery }),
    retryCount: 0,
  };
}
