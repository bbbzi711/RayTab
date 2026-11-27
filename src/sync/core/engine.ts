import { AppError, serializeError, type StoredError } from '@/lib/errors';
import { z } from '@/lib/zod';
import {
  backupSchema,
  encodeBackup,
  ordinaryRevisions,
  protectPayload,
  createBackup,
  parseBackup,
  restoreBackup,
  type BackupDocument,
  decodeResources,
  privateBackupPayload,
} from '@/features/backup/backup';
import { repository } from '@/storage/repository';
import {
  type RayState,
  siteSchema,
  siteIconSchema,
  siteIconBackgroundSchema,
  spaceSettingsSchema,
  spaceResourceIds,
} from '@/storage/model';
import { upgradeSettings, upgradeV4Site } from '@/storage/upgrade-local';
import { conflictResourceId } from './conflict-assets';
import type { ContainerRecovery } from '@/storage/merge-containers';
import { restoreProtectedCopy, sealProtectedCopy } from './protected-copies';
import {
  applyConflictValue,
  mergeSettings,
  mergeSpaceData,
  reconcileMergeConflicts,
  createSyncConflict,
  syncConflictSchema,
  type SyncConflict,
} from './merge';
import {
  assertUnchangedPlainCopies,
  digest,
  redactBaseline,
  difference,
  recordIds,
  redactionsSchema,
  type ProtectionSelection,
} from './privacy-boundary';
import { createWebDavProvider, resolveWebDavFileUrl } from '../providers/webdav';
import { automaticSyncInterval, nextAutomaticSyncAt } from '../schedule';
import { SyncProviderError, syncConnectionSchema, type SyncConnection } from '../providers/types';

const storedSyncConfigSchema = z.object({
  connection: syncConnectionSchema,
  includePrivate: z.boolean(),
  automatic: z.boolean(),
});
const legacyGitConfigSchema = z.object({
  connection: z.object({ type: z.enum(['github', 'gitee']) }),
});
const migrationMarker = { needsWebDavMigration: true } as const;
const storedSyncSetupSchema = z
  .union([storedSyncConfigSchema, z.object({ needsWebDavMigration: z.literal(true) })])
  .optional();
const syncPasswordSchema = z.string().optional();
export type SyncConfig = z.infer<typeof storedSyncConfigSchema> & { privatePassword?: string };
export type SyncStatus = {
  schemaVersion: 1;
  /** Older versions paused the entire schedule while groups were protected. */
  automaticPaused?: never;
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
const SECRET_KEY = 'raytab-sync-private-password';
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
const recoveryCopyId = syncConflictSchema.pick({ applied: true, key: true }).required();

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
  await browser.storage.session.remove(SECRET_KEY);
  await browser.storage.local.set({
    [CONFIG_KEY]: migrationMarker,
    ...(pending.success &&
      (pending.data?.conflicts.length
        ? { [STATUS_KEY]: pending.data }
        : { [BASELINE_KEY]: null, [STATUS_KEY]: { schemaVersion: 1, conflicts: [] } })),
  });
  return { success: true, data: migrationMarker };
}

async function readStoredSyncPassword(): Promise<unknown> {
  return (await browser.storage.session.get(SECRET_KEY))[SECRET_KEY];
}

// A second tab may have created a new recoverable edit since the confirmation opened.
// Only inspect copy identities so a damaged legacy configuration can still be cleared.
async function confirmDiscardedCopies(expected: string[] = []) {
  const status = (await browser.storage.local.get(STATUS_KEY))[STATUS_KEY];
  const entries = z.object({ conflicts: z.array(z.unknown()) }).safeParse(status);
  const keys = entries.success
    ? entries.data.conflicts.flatMap((value) => {
        const copy = recoveryCopyId.safeParse(value);
        return copy.success ? [copy.data.key] : [];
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
    const previousPassword = await readStoredSyncPassword();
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
    const { privatePassword } = config;
    // A full-range check also certifies that the session password opens the backup.
    const saved =
      !changedTarget && privatePassword !== previousPassword ? await loadBaseline() : undefined;
    const baseline = changedTarget
      ? (await browser.storage.local.get(BASELINE_KEY))[BASELINE_KEY]
      : undefined;
    if (privatePassword) await browser.storage.session.set({ [SECRET_KEY]: privatePassword });
    else await browser.storage.session.remove(SECRET_KEY);
    try {
      await browser.storage.local.set({
        [CONFIG_KEY]: persisted,
        ...(saved?.verified?.range === 'all' && {
          [BASELINE_KEY]: encodeBaseline({ ...saved, verified: undefined }),
        }),
        ...(changedTarget && {
          ...(baseline === undefined ? {} : { [BASELINE_KEY]: null }),
          [STATUS_KEY]: { schemaVersion: 1, conflicts: [] } satisfies SyncStatus,
        }),
      });
    } catch (reason) {
      try {
        if (previousPassword !== undefined)
          await browser.storage.session.set({ [SECRET_KEY]: previousPassword });
        else await browser.storage.session.remove(SECRET_KEY);
      } catch (rollbackReason) {
        throw new AggregateError(
          [reason, rollbackReason],
          'errors.sync.connectionSaveRollbackFailed',
        );
      }
      throw reason;
    }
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
  const privatePassword = syncPasswordSchema.safeParse(await readStoredSyncPassword());
  if (!privatePassword.success) throw new InvalidSyncConfigError();
  return {
    config: { ...config.data, privatePassword: privatePassword.data },
    needsWebDavMigration: false,
  };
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
    await browser.storage.session.remove(SECRET_KEY);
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
    conflicts: legacy.conflicts.map((conflict) => {
      if (protectedConflict(conflict)) return createSyncConflict(conflict);
      if (conflict.id === 'private-space')
        return createSyncConflict({ ...conflict, local: 'local', remote: 'remote' });
      if (conflict.id === 'settings' && conflict.field === '*') {
        const upgrade = (settings: unknown) =>
          spaceSettingsSchema.parse(upgradeSettings(settings, true));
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

async function loadBaseline() {
  const raw = (await browser.storage.local.get(BASELINE_KEY))[BASELINE_KEY];
  if (raw == null) return undefined;
  const { document, schemaVersion, privateAncestor, ...metadata } = z
    .object({
      schemaVersion: z.literal(1).optional(),
      document: z.unknown(),
      version: z.string().nullable(),
      redactions: redactionsSchema.optional(),
      verified: z
        .object({
          target: z.string(),
          range: z.enum(['normal', 'all']),
          revision: z.number().int().nonnegative().optional(),
        })
        .optional(),
      privateAncestor: backupSchema.shape.spaces.shape.private,
    })
    .parse(raw);
  const decoded = await parseBackup(document);
  // Older clients also cached encrypted sections they merely forwarded. Without
  // proof of a common ancestor, a missing local record cannot imply deletion.
  if (!schemaVersion) delete decoded.spaces.private;
  else if (privateAncestor) decoded.spaces.private = privateAncestor;
  return { ...metadata, document: decoded };
}

type SyncBaseline = NonNullable<Awaited<ReturnType<typeof loadBaseline>>>;

function encodeBaseline({ document, verified, ...metadata }: SyncBaseline) {
  if (!document.spaces.normal && !document.spaces.private) return null;
  // The two ancestors can come from different revisions and can overlap after
  // a protection change. Keep them separate from the portable file format.
  const hasNormal = Boolean(document.spaces.normal);
  return {
    schemaVersion: 1,
    ...metadata,
    ...(verified && { verified }),
    document: encodeBackup(hasNormal ? normalOnly(document) : document),
    ...(hasNormal && document.spaces.private && { privateAncestor: document.spaces.private }),
  };
}

async function upgradeSyncMetadata() {
  const values: Record<string, unknown> = {};
  const baseline = (await browser.storage.local.get(BASELINE_KEY))[BASELINE_KEY];
  if (typeof baseline === 'object' && baseline !== null && 'document' in baseline) {
    const normalized = await loadBaseline();
    if (normalized) {
      const encoded = encodeBaseline(normalized);
      if (JSON.stringify(encoded) !== JSON.stringify(baseline)) values[BASELINE_KEY] = encoded;
    }
  }
  const status = (await browser.storage.local.get(STATUS_KEY))[STATUS_KEY];
  if (status !== undefined) {
    const normalized = upgradeSyncStatus(status);
    if (JSON.stringify(normalized) !== JSON.stringify(status)) values[STATUS_KEY] = normalized;
  }
  if (Object.keys(values).length) await browser.storage.local.set(values);
}

function retainConflictResources(
  document: BackupDocument,
  conflicts: SyncConflict[],
  baseline?: BackupDocument,
) {
  const normal = document.spaces.normal;
  if (!normal) return;
  const ids = spaceResourceIds(normal.data, normal.settings);
  for (const conflict of conflicts) {
    // New copies own their assets locally. Legacy choices can still depend on the baseline.
    if (conflict.applied || protectedConflict(conflict)) continue;
    for (const value of [conflict.local, conflict.remote]) {
      const id = conflictResourceId(conflict, value);
      if (id) ids.add(id);
    }
  }
  const resources = new Map(
    [...(baseline?.spaces.normal?.resources ?? []), ...normal.resources].map((resource) => [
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

export async function withGroupProtectionSyncGuard<T>(
  selection: ProtectionSelection | ProtectionSelection[],
  protect: () => Promise<T>,
): Promise<T> {
  if (typeof browser === 'undefined' || !browser.storage?.local) return protect();
  return withSyncLock(async () => {
    await readStoredSyncConfig(true);
    const state = await repository.read();
    const original = await redactSyncCache(selection, state);
    // If the page exits during protection, the retained fingerprints are enough
    // to recognize common ancestors without writing private plaintext back.
    try {
      return await protect();
    } catch (reason) {
      if (original && (await repository.read()).revision === state.revision)
        await browser.storage.local.set({
          [BASELINE_KEY]: encodeBaseline(original),
        });
      throw reason;
    }
  });
}

async function redactSyncCache(
  selection: ProtectionSelection | ProtectionSelection[],
  state: RayState,
) {
  const baseline = await loadBaseline();
  const status = await readSyncStatus();
  const original = baseline && structuredClone(baseline);
  const removed = await redactBaseline(
    selection,
    state.spaces.normal,
    status.conflicts,
    baseline?.document.spaces.normal?.data,
  );
  if (!baseline) return undefined;
  const legacy = baseline.document.spaces.private;
  const removedLegacy =
    legacy && !legacy.protected
      ? await redactBaseline(selection, state.spaces.normal, status.conflicts, legacy.payload.data)
      : [];
  if (!removed.length && !removedLegacy.length) return undefined;
  // A legacy unencrypted section can still contain ordinary groups waiting
  // for migration. Its copies and resources also leave the cache on protection.
  if (removedLegacy.length) delete baseline.document.spaces.private;
  retainConflictResources(baseline.document, status.conflicts);
  await browser.storage.local.set({
    [BASELINE_KEY]: encodeBaseline({
      ...baseline,
      verified: undefined,
      redactions: [...(baseline.redactions ?? []), ...removed],
    }),
  });
  return original;
}
async function redactRestoredProtection(
  current: RayState,
  result: Awaited<ReturnType<typeof restoreBackup>>,
) {
  if (!result.preserveGroupEncryption) return;
  const next = result.state.spaces.private;
  const ordinary = recordIds(current.spaces.normal);
  const selection: ProtectionSelection[] = next.groups
    .filter((item) => ordinary.groups.has(item.id))
    .map((item) => ({ groupId: item.id }));
  selection.push(
    ...next.folders
      .filter((item) => ordinary.children.has(item.id))
      .map((item) => ({ folderId: item.id })),
  );
  const sites = next.sites.filter((item) => ordinary.children.has(item.id)).map((item) => item.id);
  if (sites.length) selection.push({ siteIds: sites });
  if (selection.length) await redactSyncCache(selection, current);
}

export async function synchronize(
  mode: 'auto' | 'push' | 'pull' = 'auto',
  expected?: { target: string; includePrivate: boolean },
) {
  return withSyncLock(async () => {
    const { config } = await readSyncSetup(true);
    if (
      expected &&
      (!config ||
        syncTarget(config.connection) !== expected.target ||
        config.includePrivate !== expected.includePrivate)
    )
      throw new AppError('messages.dataChangedInAnotherPageTryAgain');
    if (!config) throw new AppError('messages.saveASyncConnectionFirst');
    await upgradeSyncMetadata();
    return synchronizeUnlocked(mode, undefined, config);
  });
}

export async function synchronizeAutomatically({
  afterUnlock = false,
  requestUnlockedPage,
}: { afterUnlock?: boolean; requestUnlockedPage?: () => Promise<boolean> } = {}) {
  // An unlocked page owns its vault session and needs to take this lock itself.
  if (requestUnlockedPage) {
    const config = await loadSyncConfig();
    if (
      config?.automatic &&
      config.includePrivate &&
      config.privatePassword &&
      nextAutomaticSyncAt(await readSyncStatus()) <= Date.now() &&
      (await requestUnlockedPage())
    )
      return;
  }
  return withSyncLock(async () => {
    const { config } = await readSyncSetup(true);
    if (!config?.automatic) return;
    const status = await readSyncStatus();
    if (nextAutomaticSyncAt(status) > Date.now()) return;
    const includePrivate = Boolean(
      config.includePrivate &&
      config.privatePassword &&
      !(await repository.read()).privateSecurity.locked,
    );
    if (afterUnlock && !includePrivate) return;
    await upgradeSyncMetadata();
    return synchronizeUnlocked(
      'auto',
      undefined,
      { ...config, includePrivate },
      automaticSyncInterval,
    );
  });
}

type Decision = { conflict: SyncConflict; choice: 'local' | 'remote' };
type ProtectedChoice = 'local' | 'remote' | 'save-copy' | undefined;
const protectedConflict = (conflict: Pick<SyncConflict, 'field'>) =>
  conflict.field === 'protected-group' || conflict.field === 'protected-settings';

// The portable format groups children by parent. Use that same order on both
// sides and exclude the creation time, which changes even for identical data.
function sameBackupContent(left: BackupDocument, right: BackupDocument) {
  return (
    JSON.stringify(encodeBackup({ ...left, createdAt: right.createdAt })) ===
    JSON.stringify(encodeBackup(right))
  );
}

async function sameLocalContent(local: BackupDocument, saved: BackupDocument, password?: string) {
  if (!saved.spaces.normal || !sameBackupContent(normalOnly(local), normalOnly(saved)))
    return false;
  const part = local.spaces.private;
  if (!part) return true;
  const ancestor = saved.spaces.private;
  if (!ancestor || part.protected !== ancestor.protected) return false;
  if (!part.protected || !ancestor.protected) return sameBackupContent(local, saved);
  if (part.archiveOnly !== ancestor.archiveOnly) return false;
  const [left, right] = await Promise.all([
    privateBackupPayload(local, password),
    privateBackupPayload(saved, password),
  ]);
  if (
    !left ||
    !right ||
    JSON.stringify([left.data, left.settings, left.resources]) !==
      JSON.stringify([right.data, right.settings, right.resources])
  )
    return false;
  // Merge retains valid signed releases from either device. New local proofs
  // and obsolete remote proofs must still go through that merge.
  const previous = new Map(right.ordinaryRevisions?.map(({ id, digest }) => [id, digest]));
  if (left.ordinaryRevisions?.some((proof) => previous.get(proof.id) !== proof.digest))
    return false;
  if (!previous.size) return true;
  const published = part.archiveOnly
    ? (left.ordinaryRevisions ?? [])
    : await ordinaryRevisions(local.spaces.normal);
  const current = new Map(published.map(({ id, digest }) => [id, digest]));
  return [...previous].every(([id, digest]) => current.get(id) === digest);
}

async function synchronizeUnlocked(
  mode: 'auto' | 'push' | 'pull',
  decision?: Decision,
  config?: SyncConfig,
  retryDelay?: number,
) {
  try {
    config ??= (await readSyncSetup(true)).config;
    if (!config) throw new AppError('messages.saveASyncConnectionFirst');
    if (decision && !config.includePrivate) throw new AppError('errors.sync.conflictChanged');
    const provider = createWebDavProvider(config.connection);
    const range = config.includePrivate ? 'all' : 'normal';
    const snapshot = await repository.snapshot(range);
    if (
      config.includePrivate &&
      snapshot.state.privateSecurity.protected &&
      !config.privatePassword
    )
      throw new AppError(
        'messages.enterASyncEncryptionPasswordBeforeSyncingTheProtectedPrivateSpace',
      );
    const saved = await loadBaseline();
    const baseline = saved?.document;
    const previousStatus = await readSyncStatus();
    const target = syncTarget(config.connection);
    const verified = saved?.verified;
    const eligible =
      mode === 'auto' &&
      !decision &&
      previousStatus.conflicts.every((item) => item.applied === 'remote') &&
      saved !== undefined &&
      !saved.redactions?.length;
    const canValidate =
      eligible &&
      verified?.target === target &&
      (verified.range === range || verified.range === 'all') &&
      (range !== 'all' ||
        Boolean(config.privatePassword) === saved.document.spaces.private?.protected);
    let local: BackupDocument | undefined;
    const { privatePassword } = config;
    const buildLocal = () =>
      createBackup(snapshot.state, snapshot.resources, range, privatePassword);
    if (canValidate && verified.revision !== snapshot.state.revision) local = await buildLocal();
    const unchanged =
      canValidate && (!local || (await sameLocalContent(local, saved.document, privatePassword)));
    const ifNoneMatch = unchanged ? (saved.version ?? undefined) : undefined;
    const remoteFile = await provider.read(ifNoneMatch);
    if (!remoteFile && mode === 'pull')
      throw new AppError('messages.thereIsNoRemoteBackupToRestore');
    const remote =
      remoteFile && remoteFile !== 'not-modified'
        ? await parseBackup(remoteFile.content)
        : undefined;
    if (
      remoteFile === 'not-modified' ||
      (unchanged && verified.range === 'all' && remote && sameBackupContent(remote, saved.document))
    ) {
      if (!unchanged || (remoteFile === 'not-modified' && !ifNoneMatch))
        throw new AppError('messages.theRemoteContentWasUpdatedByAnotherDevice');
      await assertLocalRevision(snapshot.state.revision);
      const version = remoteFile === 'not-modified' ? saved.version : (remoteFile?.version ?? null);
      // A normal-only check cannot certify private edits at a newer revision.
      const revision = range === verified.range ? snapshot.state.revision : verified.revision;
      await browser.storage.local.set({
        ...((version !== saved.version || verified.revision !== revision) && {
          [BASELINE_KEY]: encodeBaseline({
            ...saved,
            version,
            verified: { ...verified, revision },
          }),
        }),
        [STATUS_KEY]: successfulStatus(previousStatus.conflicts, previousStatus.recovery),
      });
      return {
        document: remote ?? (range === 'all' ? saved.document : normalOnly(saved.document)),
        conflicts: previousStatus.conflicts,
      };
    }
    local ??= await buildLocal();
    if (remote && mode === 'auto') {
      const secured = (doc: BackupDocument) =>
        doc.spaces.private?.protected ? (doc.spaces.private.groups ?? []) : [];

      const ids = (entries: ReturnType<typeof secured>) => ({
        groups: new Set(entries.map((entry) => entry.id)),
        children: new Set(entries.flatMap((entry) => [...entry.siteIds, ...entry.folderIds])),
      });
      const localIndex = ids(secured(local));
      for (const group of snapshot.state.encryptedGroupIndex?.labels ?? [])
        localIndex.groups.add(group.id);
      for (const id of [
        ...(snapshot.state.encryptedGroupIndex?.siteIds ?? []),
        ...(snapshot.state.encryptedGroupIndex?.folderIds ?? []),
      ])
        localIndex.children.add(id);
      // Removing protection is an authenticated full-range operation. Its
      // originating side explicitly removes the group from the sealed section.
      const opened = (doc: BackupDocument) => {
        return config?.includePrivate && doc.spaces.private && baseline
          ? difference(ids(secured(baseline)), ids(secured(doc)))
          : recordIds();
      };
      await assertUnchangedPlainCopies(
        remote.spaces.normal?.data,
        localIndex,
        baseline?.spaces.normal?.data,
        saved?.redactions,
        opened(remote),
      );
      await assertUnchangedPlainCopies(
        local.spaces.normal?.data,
        ids(secured(remote)),
        baseline?.spaces.normal?.data,
        saved?.redactions,
        opened(local),
      );
      // A normal check leaves the received private section untouched. After
      // validating the boundary, identical ordinary copies need no upload or
      // restore. This also establishes validation for an older baseline.
      if (
        eligible &&
        range === 'normal' &&
        remote.spaces.normal &&
        sameBackupContent(local, normalOnly(remote))
      ) {
        encodeBackup(remote); // Also validate the boundary of any forwarded protected groups.
        await assertLocalRevision(snapshot.state.revision);
        const conflicts = await saveSuccess(
          remote,
          remoteFile!.version,
          range,
          target,
          snapshot.state.revision,
        );
        return { document: remote, conflicts };
      }
    }
    if (mode === 'push' || !remote) {
      const document = structuredClone(local);
      if (!config.includePrivate && remote?.spaces.private)
        document.spaces.private = remote.spaces.private;
      await assertLocalRevision(snapshot.state.revision);
      const version = await provider.write(
        JSON.stringify(encodeBackup(document)),
        remoteFile?.version ?? null,
      );
      await assertLocalRevision(snapshot.state.revision);
      const conflicts = await saveSuccess(
        document,
        version,
        range,
        target,
        snapshot.state.revision,
      );
      return { document, conflicts };
    }
    if (!config.includePrivate && !remote.spaces.normal)
      throw new AppError('messages.theRemoteBackupDoesNotContainThePersonalSpace');
    if (mode === 'pull') {
      const restored = await restoreBackup(
        snapshot.state,
        config.includePrivate ? remote : normalOnly(remote),
        'replace',
        config.privatePassword,
      );
      await redactRestoredProtection(snapshot.state, restored);
      await repository.restore(restored.state, restored.resources, {
        expectedRevision: snapshot.state.revision,
        range: restored.range,
        ...(restored.preserveGroupEncryption ? { protectWith: config.privatePassword } : {}),
      });
      const conflicts = await saveSuccess(
        remote,
        remoteFile?.version ?? null,
        restored.range,
        target,
      );
      return { document: remote, conflicts };
    }
    const previousConflicts = previousStatus.conflicts;
    const ordinaryConflicts = previousConflicts.filter(
      (item) => !item.applied && item.id !== 'private-space' && !protectedConflict(item),
    );
    const pending = new Map<string, SyncConflict>();
    const remoteRevision = remoteFile?.version ?? (await digest(remoteFile!.content));
    const canSealCopy =
      privatePassword &&
      [local.spaces.private, remote.spaces.private].some(
        (part) => part?.protected && !part.archiveOnly,
      );
    const choose = (id: string, field: string): ProtectedChoice => {
      const item = createSyncConflict({
        entity: 'group',
        id,
        field,
        local: snapshot.state.revision,
        remote: remoteRevision,
      });
      const previous = previousConflicts.find(
        (entry) =>
          entry.key === item.key && entry.local === item.local && entry.remote === item.remote,
      );
      // Older unresolved choices only have version identifiers. Honor a still-valid
      // selection; newly observed conflicts can safely save the actual local fields.
      if (!previous && canSealCopy) return 'save-copy';
      const choice =
        previous && (decision?.conflict.key === previous.key ? decision.choice : previous.choice);
      pending.set(item.key, choice ? { ...item, choice } : item);
      return choice;
    };
    const {
      document,
      conflicts: incomingConflicts,
      recovery: mergedRecovery,
      releasedBySync,
    } = await mergeDocuments(baseline, local, remote, config.privatePassword, choose);
    const outstanding = [...pending.values()];
    if (
      decision &&
      !outstanding.some(
        (item) => item.key === decision.conflict.key && item.choice === decision.choice,
      )
    )
      throw new AppError('errors.sync.conflictChanged');
    if (outstanding.some((item) => !item.choice)) {
      const conflicts = [
        ...previousConflicts.filter((item) => item.applied),
        ...ordinaryConflicts,
        ...outstanding,
      ];
      await browser.storage.local.set({
        [STATUS_KEY]: { ...previousStatus, conflicts } satisfies SyncStatus,
      });
      if (!decision) throw new AppError('errors.sync.protectedGroupConflict');
      return { document, conflicts };
    }
    // A later collision on the same field must not replace an earlier recoverable edit.
    // Replaying a failed restore of the same local revision reuses the same copy.
    const localAssets = new Map(local.spaces.normal?.resources.map((asset) => [asset.id, asset]));
    const newConflicts = incomingConflicts.map((item) => {
      if (!item.applied) return item;
      const assetId = conflictResourceId(item, item.local);
      const asset = assetId ? localAssets.get(assetId) : undefined;
      if (assetId && !asset) throw new AppError('errors.backup.missingResource', { id: assetId });
      return {
        ...item,
        key: JSON.stringify([item.entity, item.id, item.field, snapshot.state.revision]),
        ...(asset && { assets: [asset] }),
      };
    });
    let conflicts = [
      ...ordinaryConflicts,
      ...newConflicts.filter((item) => !protectedConflict(item)),
    ];
    let recovery = mergedRecovery;
    if (document.spaces.normal) {
      const reconciled = reconcileMergeConflicts(document.spaces.normal.data, conflicts);
      document.spaces.normal.data = reconciled.data;
      conflicts = reconciled.conflicts;
      recovery ??= reconciled.recovery;
    }
    conflicts.push(...newConflicts.filter(protectedConflict));
    retainConflictResources(document, conflicts, baseline);
    const restored = await restoreBackup(
      snapshot.state,
      config.includePrivate ? document : normalOnly(document),
      'replace',
      config.privatePassword,
      releasedBySync,
    );
    await redactRestoredProtection(snapshot.state, restored);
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
    await repository.restore(restored.state, restored.resources, {
      expectedRevision: snapshot.state.revision,
      range: restored.range,
      ...(restored.preserveGroupEncryption ? { protectWith: config.privatePassword } : {}),
    });
    conflicts = await saveSuccess(
      document,
      version,
      restored.range,
      target,
      undefined,
      conflicts,
      recovery,
    );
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
  const secrets = config
    ? [config.privatePassword, config.connection.password].filter((value): value is string =>
        Boolean(value),
      )
    : [];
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

function normalOnly(document: BackupDocument): BackupDocument {
  return { ...document, spaces: { normal: document.spaces.normal } };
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

export async function resolveSyncConflict(expected: SyncConflict, choice: 'local' | 'remote') {
  return withSyncLock(async () => {
    const saved = await readStoredSyncConfig(true);
    if (saved.success && saved.data && 'needsWebDavMigration' in saved.data) {
      if (protectedConflict(expected) || expected.id === 'private-space')
        throw new AppError('errors.sync.conflictChanged');
    } else await upgradeSyncMetadata();
    return resolveSyncConflictUnlocked(expected, choice);
  });
}

async function resolveSyncConflictUnlocked(expected: SyncConflict, choice: 'local' | 'remote') {
  const status = await readSyncStatus();
  const expectedConflict = syncConflictSchema.parse(expected);
  const index = status.conflicts.findIndex((conflict) => conflict.key === expectedConflict.key);
  const conflict = status.conflicts[index];
  if (!conflict || JSON.stringify(conflict) !== JSON.stringify(expectedConflict))
    throw new AppError('errors.sync.conflictChanged');
  if (protectedConflict(conflict)) {
    if (conflict.applied === 'remote') {
      if (choice === 'local') {
        const { config } = await readSyncSetup(true);
        await restoreProtectedCopy(conflict, config?.privatePassword);
      }
      status.conflicts.splice(index, 1);
      await browser.storage.local.set({ [STATUS_KEY]: status });
    } else await synchronizeUnlocked('auto', { conflict, choice });
    return;
  }
  // Whole-space legacy conflicts have no group candidates to select. The UI
  // explicitly re-runs a merge to calculate the current group conflicts.
  if (conflict.id === 'private-space') throw new AppError('errors.sync.conflictChanged');
  if (choice !== (conflict.applied ?? 'local')) {
    const snapshot = await repository.snapshot('normal');
    const state = snapshot.state;
    applyConflictValue(state, 'normal', conflict, conflict[choice]);
    const baseline = await loadBaseline();
    const resources = new Map([
      ...decodeResources(baseline?.document.spaces.normal?.resources ?? []),
      ...decodeResources(conflict.assets ?? []),
      ...snapshot.resources,
    ]);
    await repository.restore(state, resources, {
      expectedRevision: snapshot.state.revision,
      range: 'normal',
    });
  }
  status.conflicts.splice(index, 1);
  await browser.storage.local.set({ [STATUS_KEY]: status });
}

async function mergeDocuments(
  base: BackupDocument | undefined,
  local: BackupDocument,
  remote: BackupDocument,
  password: string | undefined,
  choose: (id: string, field: string) => ProtectedChoice,
) {
  const document = structuredClone(local);
  const releasedBySync = new Set<string>();
  const conflicts: SyncConflict[] = [];
  let recovery: ContainerRecovery | undefined;
  if (local.spaces.normal && remote.spaces.normal) {
    const normal = structuredClone(local.spaces.normal);
    const merged = mergeSpaceData(
      base?.spaces.normal?.data,
      local.spaces.normal.data,
      remote.spaces.normal.data,
    );
    normal.data = merged.data;
    recovery = merged.recovery;
    normal.resources = mergeResources(
      local.spaces.normal.resources,
      remote.spaces.normal.resources,
    );
    const preferences = mergeSettings(
      base?.spaces.normal?.settings,
      local.spaces.normal.settings,
      remote.spaces.normal.settings,
    );
    normal.settings = preferences.settings;
    conflicts.push(...merged.conflicts, ...preferences.conflicts);
    document.spaces.normal = normal;
  } else if (remote.spaces.normal) document.spaces.normal = remote.spaces.normal;
  if (remote.spaces.private && !local.spaces.private)
    document.spaces.private = remote.spaces.private;
  else if (remote.spaces.private && local.spaces.private) {
    const [left, right, ancestor] = await Promise.all([
      privateBackupPayload(local, password),
      privateBackupPayload(remote, password),
      base ? privateBackupPayload(base, password) : undefined,
    ]);
    if (!left || !right)
      throw new AppError('messages.theBackupFormatIsInvalidOrItsVersionIsUnsupported');
    if (ancestor) {
      // A release of protection must not silently discard a newer edit that
      // the other device made while the item was still protected.
      const previous = recordIds(ancestor.data);
      await assertUnchangedPlainCopies(
        right.data,
        difference(previous, recordIds(left.data)),
        ancestor.data,
      );
      await assertUnchangedPlainCopies(
        left.data,
        difference(previous, recordIds(right.data)),
        ancestor.data,
      );
    }
    const signed = [...(left.ordinaryRevisions ?? []), ...(right.ordinaryRevisions ?? [])];
    const published = await ordinaryRevisions(document.spaces.normal);
    const revisions = published.filter((item) =>
      signed.some((proof) => proof.id === item.id && proof.digest === item.digest),
    );
    if (ancestor && base?.spaces.private?.protected && !base.spaces.private.archiveOnly) {
      const before = recordIds(ancestor.data);
      for (const proof of revisions)
        if (
          before.groups.has(proof.id) &&
          (!left.data.groups.some((r) => r.id === proof.id) ||
            !right.data.groups.some((r) => r.id === proof.id))
        )
          releasedBySync.add(proof.id);
    }
    const groupOf = new Map(
      [...right.data.sites, ...right.data.folders, ...left.data.sites, ...left.data.folders].map(
        (item) => [item.id, item.groupId],
      ),
    );
    const groupIdOf = (conflict: SyncConflict) =>
      conflict.entity === 'group' ? conflict.id : groupOf.get(conflict.id)!;
    const privateChanges: SyncConflict[] = [];
    const merged = mergeSpaceData(ancestor?.data, left.data, right.data, (conflict) => {
      const choice = choose(groupIdOf(conflict), 'protected-group');
      if (choice !== 'save-copy') return choice;
      privateChanges.push({ ...conflict, applied: 'remote' });
      return 'remote';
    });
    if (privateChanges.length) {
      const reconciled = reconcileMergeConflicts(merged.data, privateChanges);
      merged.data = reconciled.data;
      const groupCopies = new Map<string, SyncConflict[]>();
      for (const change of reconciled.conflicts) {
        const id = groupIdOf(change);
        const copies = groupCopies.get(id);
        if (copies) copies.push(change);
        else groupCopies.set(id, [change]);
      }
      for (const [id, changes] of groupCopies)
        conflicts.push(
          await sealProtectedCopy(
            { id, field: 'protected-group', changes },
            left.resources,
            password!,
          ),
        );
    }
    const preferences = mergeSettings(ancestor?.settings, left.settings, right.settings);
    let settings = preferences.settings;
    if (preferences.conflicts.length) {
      const choice = choose('preferences', 'protected-settings');
      if (choice === 'save-copy')
        conflicts.push(
          await sealProtectedCopy(
            { id: 'preferences', field: 'protected-settings', changes: preferences.conflicts },
            left.resources,
            password!,
          ),
        );
      else if (choice !== 'remote')
        settings = mergeSettings(ancestor?.settings, right.settings, left.settings).settings;
    }
    const ids = spaceResourceIds(merged.data, settings);
    const resources = mergeResources(left.resources, right.resources).filter((item) =>
      ids.has(item.id),
    );
    const payload = { data: merged.data, settings, resources };
    document.spaces.private =
      local.spaces.private.protected || remote.spaces.private.protected
        ? await protectPayload(
            payload,
            password ?? '',
            (releasedBySync.size > 0 &&
              merged.data.groups.every(
                (g) => g.id === 'private-group-home' || g.id === 'raytab-empty-private',
              ) &&
              !merged.data.sites.length &&
              !merged.data.folders.length) ||
              ![local.spaces.private, remote.spaces.private].some(
                (part) => part?.protected && !part.archiveOnly,
              ),
            revisions,
          )
        : { protected: false, payload };
  }
  document.createdAt = new Date().toISOString();
  return { document: backupSchema.parse(document), conflicts, recovery, releasedBySync };
}
function mergeResources<T extends { id: string }>(local: T[], remote: T[]) {
  return [...new Map([...remote, ...local].map((item) => [item.id, item])).values()];
}
async function saveSuccess(
  document: BackupDocument,
  version: string | null,
  range: 'normal' | 'private' | 'all',
  target: string,
  revision?: number,
  conflicts: SyncConflict[] = [],
  recovery?: ContainerRecovery,
) {
  const previousStatus = await readSyncStatus();
  const previousRecovery = previousStatus.recovery;
  const previous = range === 'all' ? undefined : await loadBaseline();
  const common: BackupDocument = {
    ...document,
    spaces: {
      normal: document.spaces.normal ?? previous?.document.spaces.normal,
      private: range === 'normal' ? previous?.document.spaces.private : document.spaces.private,
    },
  };
  conflicts = mergeConflictHistory(
    previousStatus.conflicts.filter(
      (item) => item.applied || (range === 'normal' && protectedConflict(item)),
    ),
    conflicts,
  );
  const retainedRecovery =
    recovery ??
    (document.spaces.normal?.data.groups.some((group) => group.id === previousRecovery?.groupId)
      ? previousRecovery
      : undefined);
  const verified =
    range !== 'private' && document.spaces.normal && conflicts.every((item) => item.applied)
      ? {
          target,
          range,
          ...(revision !== undefined && { revision }),
        }
      : undefined;
  await browser.storage.local.set({
    [BASELINE_KEY]: encodeBaseline({
      document: common,
      version,
      verified,
      ...(!document.spaces.normal && previous?.redactions && { redactions: previous.redactions }),
    }),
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
