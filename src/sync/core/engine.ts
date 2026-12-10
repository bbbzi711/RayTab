import { AppError, serializeError, type StoredError } from '@/lib/errors';
import { z } from '@/lib/zod';
import {
  encodeBackup,
  createBackup,
  parseBackup,
  restoreBackup,
  type BackupDocument,
  decodeResources,
} from '@/features/backup/backup';
import { repository } from '@/storage/repository';
import {
  siteSchema,
  siteIconSchema,
  siteIconBackgroundSchema,
  spaceSettingsSchema,
  spaceResourceIds,
} from '@/storage/model';
import { upgradeSettings, upgradeV4Site } from '@/storage/upgrade-local';
import { conflictResourceId } from './conflict-assets';
import type { ContainerRecovery } from '@/storage/merge-containers';
import {
  applyConflictValue,
  mergeSettings,
  mergeSpaceData,
  reconcileMergeConflicts,
  createSyncConflict,
  syncConflictSchema,
  type SyncConflict,
} from './merge';
import { createWebDavProvider, resolveWebDavFileUrl } from '../providers/webdav';
import { automaticSyncInterval, nextAutomaticSyncAt } from '../schedule';
import { SyncProviderError, syncConnectionSchema, type SyncConnection } from '../providers/types';

const storedSyncConfigSchema = z.object({
  connection: syncConnectionSchema,
  automatic: z.boolean(),
});
const legacyGitConfigSchema = z.object({
  connection: z.object({ type: z.enum(['github', 'gitee']) }),
});
const migrationMarker = { needsWebDavMigration: true } as const;
const storedSyncSetupSchema = z
  .union([storedSyncConfigSchema, z.object({ needsWebDavMigration: z.literal(true) })])
  .optional();
export type SyncConfig = z.infer<typeof storedSyncConfigSchema>;
export type SyncStatus = {
  schemaVersion: 1;
  recovery?: ContainerRecovery;
  lastSuccess?: string;
  lastError?: StoredError | string;
  conflicts: SyncConflict[];
  retryCount?: number;
  nextRetryAt?: string;
};
const CONFIG_KEY = 'raytab-sync-config';
const BASELINE_KEY = 'raytab-sync-baseline';
const STATUS_KEY = 'raytab-sync-status';
const SYNC_LOCK = 'raytab-sync';
const storedErrorSchema = z.object({
  code: z.string(),
  values: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  detail: z.string().optional(),
});
const legacyConflictSchema = syncConflictSchema.omit({ key: true });
const statusFields = {
  recovery: z
    .object({
      groupId: z.string().min(1),
      sites: z.number().int().nonnegative(),
      folders: z.number().int().nonnegative(),
      createdGroup: z.boolean(),
    })
    .optional(),
  lastSuccess: z.string().optional(),
  lastError: z.union([storedErrorSchema, z.string()]).optional(),
  retryCount: z.number().int().nonnegative().optional(),
  nextRetryAt: z.string().optional(),
};
const syncStatusSchema = z.object({
  schemaVersion: z.literal(1),
  ...statusFields,
  conflicts: z.array(syncConflictSchema),
});
const recoveryCopyId = syncConflictSchema
  .pick({ applied: true, key: true, id: true, field: true })
  .required();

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

async function readStoredSyncConfig(
  ownsLock = false,
): Promise<ReturnType<typeof storedSyncSetupSchema.safeParse>> {
  const raw: unknown = (await browser.storage.local.get(CONFIG_KEY))[CONFIG_KEY];
  const setup = storedSyncSetupSchema.safeParse(raw);
  if (setup.success || !legacyGitConfigSchema.safeParse(raw).success) return setup;
  // Re-read under the writer lock so a late migration cannot erase a new WebDAV connection.
  if (!ownsLock) return withSyncLock(() => readStoredSyncConfig(true), { wait: true });
  const rawStatus: unknown = (await browser.storage.local.get(STATUS_KEY))[STATUS_KEY];
  // Unresolved choices can refer to images held only in this target's baseline.
  // Keep unrecognized metadata recoverable as well, while still retiring its credentials.
  const pending = z
    .object({ schemaVersion: z.literal(1).optional(), conflicts: z.array(z.unknown()) })
    .optional()
    .safeParse(rawStatus);
  await browser.storage.local.set({
    [CONFIG_KEY]: migrationMarker,
    ...(pending.success &&
      (pending.data?.conflicts.length
        ? { [STATUS_KEY]: pending.data }
        : { [BASELINE_KEY]: null, [STATUS_KEY]: { schemaVersion: 1, conflicts: [] } })),
  });
  return { success: true, data: migrationMarker };
}

// A second tab may have created a new recoverable edit since the confirmation opened.
// Only inspect copy identities so a damaged legacy configuration can still be cleared.
async function confirmDiscardedCopies(expected: string[] = []) {
  const status = (await browser.storage.local.get(STATUS_KEY))[STATUS_KEY];
  const entries = z.object({ conflicts: z.array(z.unknown()) }).safeParse(status);
  const keys = entries.success
    ? entries.data.conflicts.flatMap((value) => {
        const copy = recoveryCopyId.safeParse(value);
        return copy.success && isCurrentConflict(copy.data) ? [copy.data.key] : [];
      })
    : [];
  const confirmed = new Set(expected);
  if (keys.length !== confirmed.size || keys.some((key) => !confirmed.has(key)))
    throw new AppError('errors.sync.conflictChanged');
}

export async function saveSyncConfig(
  config: SyncConfig,
  {
    discardLegacyConflicts = false,
    discardCopyKeys,
  }: { discardLegacyConflicts?: boolean; discardCopyKeys?: string[] } = {},
) {
  return withSyncLock(async () => {
    const persisted = storedSyncConfigSchema.parse(config);
    const nextTarget = syncTarget(persisted.connection);
    const previous = await readStoredSyncConfig(true);
    const replacingLegacy =
      previous.success && previous.data && 'needsWebDavMigration' in previous.data;
    if (discardLegacyConflicts && !replacingLegacy)
      throw new AppError('messages.dataChangedInAnotherPageTryAgain');
    if (replacingLegacy && !discardLegacyConflicts && (await readSyncStatus()).conflicts.length)
      throw new AppError('errors.sync.confirmDiscardLegacyConflicts');
    let previousTarget: string | undefined;
    try {
      if (previous.success && previous.data && 'connection' in previous.data)
        previousTarget = syncTarget(previous.data.connection);
    } catch (reason) {
      // An invalid saved address must remain replaceable with a valid connection.
      if (!(reason instanceof SyncProviderError && reason.code === 'invalid')) throw reason;
    }
    const changedTarget = previousTarget !== nextTarget;
    if (changedTarget) await confirmDiscardedCopies(discardCopyKeys);
    await browser.storage.local.set({
      [CONFIG_KEY]: persisted,
      ...(changedTarget && {
        [BASELINE_KEY]: null,
        [STATUS_KEY]: { schemaVersion: 1, conflicts: [] } satisfies SyncStatus,
      }),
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

async function readSyncSetup(ownsLock = false): Promise<{
  config?: SyncConfig;
  needsWebDavMigration: boolean;
}> {
  const config = await readStoredSyncConfig(ownsLock);
  if (!config.success) throw new InvalidSyncConfigError();
  if (!config.data) return { needsWebDavMigration: false };
  if ('needsWebDavMigration' in config.data) return migrationMarker;
  return { config: config.data, needsWebDavMigration: false };
}
export function loadSyncSetup() {
  return readSyncSetup();
}

export async function loadSyncConfig(): Promise<SyncConfig | undefined> {
  return (await loadSyncSetup()).config;
}
export async function setAutomaticSync(automatic: boolean) {
  return withSyncLock(async () => {
    const stored = await readStoredSyncConfig(true);
    if (!stored.success) throw new InvalidSyncConfigError();
    if (!stored.data || !('connection' in stored.data))
      throw new AppError('messages.saveASyncConnectionFirst');
    await browser.storage.local.set({ [CONFIG_KEY]: { ...stored.data, automatic } });
  });
}
export async function clearSyncConfig({ discardCopyKeys }: { discardCopyKeys?: string[] } = {}) {
  return withSyncLock(async () => {
    await confirmDiscardedCopies(discardCopyKeys);
    await browser.storage.local.remove([CONFIG_KEY, BASELINE_KEY, STATUS_KEY]);
  });
}
export async function loadSyncStatus(): Promise<SyncStatus> {
  await readStoredSyncConfig();
  return readSyncStatus();
}

async function readSyncStatus(): Promise<SyncStatus> {
  return upgradeSyncStatus((await browser.storage.local.get(STATUS_KEY))[STATUS_KEY]);
}

function upgradeSyncStatus(value: unknown): SyncStatus {
  if (value === undefined) return { schemaVersion: 1, conflicts: [] };
  const legacy =
    typeof value === 'object' && value !== null && 'schemaVersion' in value
      ? syncStatusSchema.parse(value)
      : z.object({ ...statusFields, conflicts: z.array(legacyConflictSchema) }).parse(value);
  return {
    ...legacy,
    schemaVersion: 1,
    conflicts: legacy.conflicts.filter(isCurrentConflict).map((conflict) => {
      if (conflict.id === 'settings' && conflict.field === '*') {
        const upgrade = (settings: unknown) => spaceSettingsSchema.parse(upgradeSettings(settings));
        return createSyncConflict({
          ...conflict,
          local: upgrade(conflict.local),
          remote: upgrade(conflict.remote),
        });
      }
      if (conflict.entity === 'site' && conflict.field === 'iconId') {
        const upgrade = (id: unknown) =>
          siteIconSchema.parse(id ? { source: 'resource', resourceId: id } : { source: 'auto' });
        return createSyncConflict({
          ...conflict,
          field: 'icon',
          local: upgrade(conflict.local),
          remote: upgrade(conflict.remote),
        });
      }
      if (conflict.entity === 'site' && conflict.field === 'color') {
        const upgrade = (color: unknown) =>
          siteIconBackgroundSchema.parse({ mode: 'color', color });
        return createSyncConflict({
          ...conflict,
          field: 'iconBackground',
          local: upgrade(conflict.local),
          remote: upgrade(conflict.remote),
        });
      }
      if (conflict.entity === 'site' && conflict.field === 'icon')
        return createSyncConflict({
          ...conflict,
          local: siteIconSchema.parse(conflict.local),
          remote: siteIconSchema.parse(conflict.remote),
        });
      if (conflict.entity === 'site' && conflict.field === '*') {
        const upgrade = (site: unknown) => {
          const current = siteSchema.safeParse(site);
          return current.success ? current.data : upgradeV4Site(site);
        };
        return createSyncConflict({
          ...conflict,
          local: upgrade(conflict.local),
          remote: upgrade(conflict.remote),
        });
      }
      return createSyncConflict(conflict);
    }),
  };
}

function isCurrentConflict(conflict: Pick<SyncConflict, 'id' | 'field'>) {
  return (
    conflict.id !== 'private-space' &&
    !['protected-group', 'protected-settings', 'hidden', 'manualIconFetchOnly'].includes(
      conflict.field,
    )
  );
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
  const document = parseBackup(saved.document);
  return document.payload ? { ...saved, document } : undefined;
}
function retainConflictResources(
  document: BackupDocument,
  conflicts: SyncConflict[],
  baseline?: BackupDocument,
) {
  const normal = document.payload;
  if (!normal) return;
  const ids = spaceResourceIds(normal.data, normal.settings);
  for (const conflict of conflicts) {
    // New copies own their assets locally. Legacy choices can still depend on the baseline.
    if (conflict.applied) continue;
    for (const value of [conflict.local, conflict.remote]) {
      const id = conflictResourceId(conflict, value);
      if (id) ids.add(id);
    }
  }
  const resources = new Map(
    [...(baseline?.payload?.resources ?? []), ...normal.resources].map((resource) => [
      resource.id,
      resource,
    ]),
  );
  normal.resources = [...ids].map((id) => {
    const resource = resources.get(id);
    if (!resource) throw new AppError('errors.backup.missingResource', { id });
    return resource;
  });
}

export function synchronize(mode: 'auto' | 'push' | 'pull' = 'auto', expectedTarget?: string) {
  return withSyncLock(async () => {
    const { config } = await readSyncSetup(true);
    if (!config) throw new AppError('messages.saveASyncConnectionFirst');
    if (expectedTarget && syncTarget(config.connection) !== expectedTarget)
      throw new AppError('messages.dataChangedInAnotherPageTryAgain');
    return synchronizeUnlocked(mode, config);
  });
}
export function synchronizeAutomatically() {
  return withSyncLock(async () => {
    const { config } = await readSyncSetup(true);
    if (!config?.automatic || nextAutomaticSyncAt(await readSyncStatus()) > Date.now()) return;
    return synchronizeUnlocked('auto', config, automaticSyncInterval);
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

async function synchronizeUnlocked(
  mode: 'auto' | 'push' | 'pull',
  config: SyncConfig,
  retryDelay?: number,
) {
  try {
    const provider = createWebDavProvider(config.connection);
    const snapshot = await repository.snapshot();
    const saved = await loadBaseline();
    const previousStatus = await readSyncStatus();
    const target = syncTarget(config.connection);
    const eligible = mode === 'auto' && previousStatus.conflicts.every((item) => item.applied);
    const verified = eligible && saved?.verified?.target === target ? saved.verified : undefined;
    let local;
    if (!verified || verified.revision !== snapshot.state.revision)
      local = await createBackup(snapshot.state, snapshot.resources);
    const unchanged = verified && saved && (!local || sameBackupContent(local, saved.document));
    const remoteFile = await provider.read(unchanged ? (saved.version ?? undefined) : undefined);
    if (remoteFile === 'not-modified') {
      if (!unchanged || !saved.version)
        throw new AppError('messages.theRemoteContentWasUpdatedByAnotherDevice');
      await assertLocalRevision(snapshot.state.revision);
      const conflicts = await saveSuccess(
        saved.document,
        saved.version,
        target,
        snapshot.state.revision,
        previousStatus.conflicts,
      );
      return { document: saved.document, conflicts };
    }
    if (!remoteFile && mode === 'pull')
      throw new AppError('messages.thereIsNoRemoteBackupToRestore');
    const remote = remoteFile && parseBackup(remoteFile.content);
    const revision = snapshot.state.revision;
    local ??= await createBackup(snapshot.state, snapshot.resources);
    if (eligible && remote?.payload && sameBackupContent(local, remote)) {
      await assertLocalRevision(revision);
      const conflicts = await saveSuccess(remote, remoteFile!.version, target, revision);
      return { document: remote, conflicts };
    }
    if (!remote || mode === 'push') {
      await assertLocalRevision(revision);
      const version = await provider.write(
        JSON.stringify(encodeBackup(local)),
        remoteFile?.version ?? null,
      );
      await assertLocalRevision(revision);
      const conflicts = await saveSuccess(local, version, target, revision);
      return { document: local, conflicts };
    }
    if (!remote.payload) throw new AppError('messages.noCompatibleBackupData');
    if (mode === 'pull') {
      const restored = restoreBackup(snapshot.state, remote, 'replace');
      const state = await repository.restore(restored.state, restored.resources, revision);
      const conflicts = await saveSuccess(remote, remoteFile!.version, target, state.revision);
      return { document: remote, conflicts };
    }
    const baseline = saved?.document;
    const merged = mergeSpaceData(baseline?.payload?.data, local.payload.data, remote.payload.data);
    const settings = mergeSettings(
      baseline?.payload?.settings,
      local.payload.settings,
      remote.payload.settings,
    );
    const incomingConflicts = [...merged.conflicts, ...settings.conflicts];
    const previousConflicts = previousStatus.conflicts;
    // A later collision on the same field must not replace an earlier recoverable edit.
    // Replaying a failed restore of the same local revision reuses the same copy.
    const localAssets = new Map(local.payload.resources.map((asset) => [asset.id, asset]));
    const newConflicts = incomingConflicts.map((item) => {
      const assetId = conflictResourceId(item, item.local);
      const asset = assetId ? localAssets.get(assetId) : undefined;
      if (assetId && !asset) throw new AppError('errors.backup.missingResource', { id: assetId });
      return {
        ...item,
        key: JSON.stringify([item.entity, item.id, item.field, snapshot.state.revision]),
        ...(asset && { assets: [asset] }),
      };
    });
    const reconciled = reconcileMergeConflicts(merged.data, [
      ...previousConflicts.filter((item) => !item.applied),
      ...newConflicts,
    ]);
    let conflicts = reconciled.conflicts;
    const recovery = merged.recovery ?? reconciled.recovery;
    const resources = new Map(
      [...remote.payload.resources, ...local.payload.resources].map((asset) => [asset.id, asset]),
    );
    const document = {
      createdAt: local.createdAt,
      payload: {
        data: reconciled.data,
        settings: settings.settings,
        resources: [...resources.values()],
      },
    };
    retainConflictResources(document, conflicts, baseline);
    const restored = restoreBackup(snapshot.state, document, 'replace');
    await assertLocalRevision(snapshot.state.revision);
    const version = await provider.write(
      JSON.stringify(encodeBackup(document)),
      remoteFile?.version ?? null,
    );
    // Both stores must survive an interrupted worker. Keep the losing values durably on
    // this device before replacing them in IndexedDB, even if saving the baseline later fails.
    const copies = conflicts.filter((item) => item.applied);
    if (copies.length) {
      await browser.storage.local.set({
        [STATUS_KEY]: {
          ...previousStatus,
          conflicts: mergeConflictHistory(previousConflicts, copies),
        },
      });
    }
    const state = await repository.restore(restored.state, restored.resources, revision);
    conflicts = await saveSuccess(document, version, target, state.revision, conflicts, recovery);
    return { document, conflicts, recovery };
  } catch (error) {
    const previous = await readSyncStatus();
    const retryCount = Math.min((previous.retryCount ?? 0) + 1, 8);
    const retryAt = Date.now() + (retryDelay ?? Math.min(2 ** retryCount, 60) * 60_000);
    await browser.storage.local.set({
      [STATUS_KEY]: {
        ...previous,
        lastError: serializeSyncFailure(error, config),
        retryCount,
        nextRetryAt: new Date(Math.max(nextAutomaticSyncAt(previous), retryAt)).toISOString(),
      } satisfies SyncStatus,
    });
    throw error;
  }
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

async function withSyncLock<T>(task: () => Promise<T>, { wait = false } = {}) {
  if (!globalThis.navigator?.locks)
    throw new AppError('messages.thisBrowserDoesNotSupportWebLocksSafeSyncIsUnavailable');
  return navigator.locks.request(SYNC_LOCK, { mode: 'exclusive', ifAvailable: !wait }, (lock) => {
    if (!lock) throw new SyncBusyError();
    return task();
  });
}

export function resolveSyncConflict(expected: SyncConflict, choice: 'local' | 'remote') {
  return withSyncLock(async () => {
    const status = await readSyncStatus();
    const expectedConflict = syncConflictSchema.parse(expected);
    const index = status.conflicts.findIndex((conflict) => conflict.key === expectedConflict.key);
    const conflict = status.conflicts[index];
    if (!conflict || JSON.stringify(conflict) !== JSON.stringify(expectedConflict))
      throw new AppError('errors.sync.conflictChanged');
    if (choice !== (conflict.applied ?? 'local')) {
      const snapshot = await repository.snapshot();
      const state = snapshot.state;
      applyConflictValue(state, conflict, conflict[choice]);
      const baseline = await loadBaseline();
      const resources = new Map([
        ...decodeResources(baseline?.document.payload?.resources ?? []),
        ...decodeResources(conflict.assets ?? []),
        ...snapshot.resources,
      ]);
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
  conflicts: SyncConflict[] = [],
  recovery?: ContainerRecovery,
) {
  const previous = await readSyncStatus();
  conflicts = mergeConflictHistory(
    previous.conflicts.filter((item) => item.applied),
    conflicts,
  );
  const retainedRecovery =
    recovery ??
    (document.payload?.data.groups.some((group) => group.id === previous.recovery?.groupId)
      ? previous.recovery
      : undefined);
  await browser.storage.local.set({
    [BASELINE_KEY]: { document: encodeBackup(document), version, verified: { target, revision } },
    [STATUS_KEY]: successfulStatus(conflicts, retainedRecovery),
  });
  return conflicts;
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
