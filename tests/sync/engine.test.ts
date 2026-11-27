import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBackup,
  encodeBackup,
  parseBackup,
  privateBackupPayload,
} from '../../src/features/backup/backup';
import { createInitialState } from '../../src/storage/model';
import { IDBFactory } from 'fake-indexeddb';
import { createPopulatedState } from '../helpers/sites';
import { storageArea } from './browser-storage';

import { createRepository } from '../../src/storage/database';
import { applyCommand } from '../../src/storage/operations';
import {
  clearSyncConfig,
  loadSyncConfig,
  loadSyncStatus,
  resolveSyncConflict,
  saveSyncConfig,
  SyncBusyError,
  synchronize,
  synchronizeAutomatically,
} from '../../src/sync/core/engine';
import { createTestLockManager } from '../helpers/locks';
import { createSyncConflict } from '../../src/sync/core/merge';
import { AppError } from '../../src/lib/errors';

let repository: ReturnType<typeof createRepository>;
vi.mock('../../src/storage/repository', () => ({
  get repository() {
    return repository;
  },
}));

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
const placeholderConflict = createSyncConflict({
  entity: 'site',
  id: 'placeholder',
  field: 'title',
  local: 'Local',
  remote: 'Remote',
});

describe('sync engine', () => {
  let local: Record<string, unknown>;
  let session: Record<string, unknown>;

  beforeEach(async () => {
    local = {};
    session = {};
    vi.stubGlobal('navigator', { locks: createTestLockManager() });
    vi.stubGlobal('browser', {
      storage: { local: storageArea(local), session: storageArea(session) },
    });
    vi.stubGlobal('indexedDB', new IDBFactory());
    repository = createRepository();
    await saveSyncConfig({
      connection: {
        type: 'webdav',
        url: 'https://dav.test/raytab.json',
        username: 'user',
        password: 'password',
      },
      includePrivate: false,
      automatic: true,
    });
  });

  afterEach(async () => {
    await repository.close();
  });

  function memoryWebDav() {
    let content = '';
    let version = 0;
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const headers = new Headers(init?.headers);
      if (init?.method === 'PUT') {
        if (content) expect(headers.get('If-Match')).toBe('"' + version + '"');
        else expect(headers.get('If-None-Match')).toBe('*');
        content = String(init.body);
        version++;
        return new Response(null, { headers: { ETag: '"' + version + '"' } });
      }
      if (!content) return new Response(null, { status: 404 });
      const etag = '"' + version + '"';
      if (headers.get('If-None-Match') === etag) return new Response(null, { status: 304 });
      return new Response(content, { headers: { ETag: etag } });
    });
    vi.stubGlobal('fetch', fetch);
    return {
      fetch,
      get content() {
        return content;
      },
      set content(value: string) {
        content = value;
        version++;
      },
      async editSpacing(value: number) {
        const remote = await parseBackup(content);
        remote.spaces.normal!.settings.iconSpacing = value;
        content = JSON.stringify(encodeBackup(remote));
        version++;
      },
    };
  }

  it('keeps successive local values of a setting independently across unchanged and forced syncs', async () => {
    const server = memoryWebDav();
    const setSpacing = (value: number) =>
      repository.update((state) => {
        state.normalSettings.iconSpacing = value;
      });
    await setSpacing(12);
    await synchronize();
    await setSpacing(18);
    await server.editSpacing(24);
    await synchronize();
    const [first] = (await loadSyncStatus()).conflicts;
    expect(first).toMatchObject({
      id: 'settings',
      field: 'iconSpacing',
      local: 18,
      remote: 24,
      applied: 'remote',
    });
    const requests = server.fetch.mock.calls.length;
    await synchronize();
    expect(server.fetch).toHaveBeenCalledTimes(requests + 1);
    expect(new Headers(server.fetch.mock.lastCall?.[1]?.headers).has('If-None-Match')).toBe(true);
    await setSpacing(30);
    await server.editSpacing(36);
    await synchronize();
    const copies = (await loadSyncStatus()).conflicts;
    expect(copies).toHaveLength(2);
    expect(copies[1].key).not.toEqual(first.key);
    expect((await repository.read()).normalSettings.iconSpacing).toBe(36);
    await synchronize('pull');
    await synchronize('push');
    expect((await loadSyncStatus()).conflicts).toEqual(copies);
    await resolveSyncConflict(first, 'local');
    expect((await repository.read()).normalSettings.iconSpacing).toBe(18);
    await expect(resolveSyncConflict(first, 'local')).rejects.toThrow(
      'errors.sync.conflictChanged',
    );
    await expect(clearSyncConfig({ discardCopyKeys: [first.key] })).rejects.toThrow(
      'errors.sync.conflictChanged',
    );
    await resolveSyncConflict(copies[1], 'remote');
    expect((await repository.read()).normalSettings.iconSpacing).toBe(18);
    expect((await loadSyncStatus()).conflicts).toEqual([]);
  });

  it('keeps the local edit when browser storage cannot save a recoverable copy', async () => {
    const server = memoryWebDav();
    await repository.update((state) => {
      state.normalSettings.iconSpacing = 12;
    });
    await synchronize();
    await repository.update((state) => {
      state.normalSettings.iconSpacing = 18;
    });
    await server.editSpacing(24);
    const storage = browser.storage.local;
    const set = storage.set.bind(storage);
    const write = vi.spyOn(storage, 'set').mockImplementation(async (items) => {
      const status = (items as { 'raytab-sync-status'?: { conflicts: unknown[] } })[
        'raytab-sync-status'
      ];
      if (status?.conflicts.length) throw new Error('quota');
      await set(items);
    });
    await expect(synchronize()).rejects.toThrow('quota');
    expect((await repository.read()).normalSettings.iconSpacing).toBe(18);
    write.mockRestore();
    await synchronize();
    expect((await repository.read()).normalSettings.iconSpacing).toBe(24);
    expect((await loadSyncStatus()).conflicts).toMatchObject([{ local: 18, remote: 24 }]);
  });

  it('waits 24 hours after success, catches up once and still allows an immediate manual check', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ETag: '"one"' } }))
      .mockImplementation(async (_url, init) => {
        expect(new Headers(init?.headers).get('If-None-Match')).toBe('"one"');
        return new Response(null, { status: 304 });
      });
    vi.stubGlobal('fetch', fetch);
    await synchronize();
    const status = await loadSyncStatus();
    expect(status.lastSuccess).toBeTruthy();
    await synchronizeAutomatically();
    expect(fetch).toHaveBeenCalledTimes(2);

    // This preference is local to this browser and does not change the backup.
    await repository.update((state) => applyCommand(state, { type: 'complete-onboarding' }));
    const revision = (await repository.read()).revision;
    const overdue = new Date(Date.now() - 3 * 86_400_000).toISOString();
    local['raytab-sync-status'] = { ...status, lastSuccess: overdue };
    await synchronizeAutomatically();
    await synchronizeAutomatically();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect((await loadSyncStatus()).lastSuccess).not.toBe(overdue);
    await synchronize();
    expect(fetch).toHaveBeenCalledTimes(4);
    expect((await repository.read()).revision).toBe(revision);
  });

  it.each(['"one"', null])(
    'does not upload an identical backup when the server returns its body with ETag %s',
    async (etag) => {
      const headers = new Headers();
      if (etag) headers.set('ETag', etag);
      let content: string | undefined;
      const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
        if (init?.method === 'PUT') {
          content = String(init.body);
          return new Response(null, { status: 201, headers });
        }
        return new Response(content ?? null, { status: content ? 200 : 404, headers });
      });
      vi.stubGlobal('fetch', fetch);
      await synchronize();
      const revision = (await repository.read()).revision;
      await synchronize();
      expect(fetch.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual([
        'GET',
        'PUT',
        'GET',
      ]);
      expect((await repository.read()).revision).toBe(revision);
    },
  );

  it('upgrades an old matching baseline without uploading the backup again', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ETag: '"one"' } }));
    vi.stubGlobal('fetch', fetch);
    await synchronize();
    const baseline = local['raytab-sync-baseline'] as Record<string, unknown>;
    delete baseline.verified;
    const original = String(fetch.mock.calls[1][1]?.body);
    fetch
      .mockImplementationOnce(async (_url, init) => {
        expect(new Headers(init?.headers).has('If-None-Match')).toBe(false);
        return new Response(original, { headers: { ETag: '"one"' } });
      })
      .mockImplementationOnce(async (_url, init) => {
        expect(new Headers(init?.headers).get('If-None-Match')).toBe('"one"');
        return new Response(null, { status: 304 });
      });
    const revision = (await repository.read()).revision;
    await synchronize();
    await synchronize();
    expect(fetch).toHaveBeenCalledTimes(4);
    expect((await repository.read()).revision).toBe(revision);
  });

  it('retains edits made while waiting for the unchanged remote response', async () => {
    const checking = deferred<void>();
    const done = deferred<void>();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ETag: '"one"' } }))
      .mockImplementationOnce(async (_url, init) => {
        expect(new Headers(init?.headers).get('If-None-Match')).toBe('"one"');
        checking.resolve();
        await done.promise;
        return new Response(null, { status: 304 });
      });
    vi.stubGlobal('fetch', fetch);
    await synchronize();
    const before = await loadSyncStatus();
    const checkingSync = synchronize();
    await checking.promise;
    try {
      await repository.update((state) => {
        state.normalSettings.showClock = false;
      });
    } finally {
      done.resolve();
    }
    await expect(checkingSync).rejects.toThrow('messages.localDataChangedDuringSyncTryAgain');
    expect((await repository.read()).normalSettings.showClock).toBe(false);
    expect((await loadSyncStatus()).lastSuccess).toBe(before.lastSuccess);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('shares the daily window between locked and unlocked sessions and still allows manual encrypted sync', async () => {
    const config = (await loadSyncConfig())!;
    await saveSyncConfig({ ...config, includePrivate: true, privatePassword: 'backup-passphrase' });
    await repository.protectPrivate('vault-passphrase');
    const server = memoryWebDav();
    try {
      await synchronizeAutomatically();
      expect((await parseBackup(server.content)).spaces.private).toBeUndefined();
      await repository.unlockPrivate('vault-passphrase');
      const requestUnlockedPage = vi.fn(async () => true);
      await synchronizeAutomatically({ requestUnlockedPage });
      await synchronizeAutomatically({ afterUnlock: true });
      expect(requestUnlockedPage).not.toHaveBeenCalled();
      expect(server.fetch).toHaveBeenCalledTimes(2);
      await synchronize();
      expect((await parseBackup(server.content)).spaces.private?.protected).toBe(true);
      const showClock = !(await repository.read()).normalSettings.showClock;
      await repository.update((state) => {
        state.privateSettingOverrides.showClock = showClock;
      });
      await repository.lockPrivate();
      const requestsBeforeLockCheck = server.fetch.mock.calls.length;
      local['raytab-sync-status'] = {
        ...(await loadSyncStatus()),
        lastSuccess: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      };
      await synchronizeAutomatically();
      expect(server.fetch).toHaveBeenCalledTimes(requestsBeforeLockCheck + 1);
      expect(new Headers(server.fetch.mock.lastCall?.[1]?.headers).get('If-None-Match')).toBe(
        '"2"',
      );
      await repository.unlockPrivate('vault-passphrase');
      await synchronize();
      expect(server.fetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(3);
      const privateData = await privateBackupPayload(
        await parseBackup(server.content),
        'backup-passphrase',
      );
      expect(privateData?.settings.showClock).toBe(showClock);
    } finally {
      await repository.removePrivatePassword('vault-passphrase');
    }
  });

  it('excludes background sync, configuration changes and conflict choices during manual sync', async () => {
    const remote = await createBackup(createInitialState(), new Map(), 'normal');
    const started = deferred<void>();
    const release = deferred<void>();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit = {}) => {
      if (init.method !== 'PUT') {
        started.resolve();
        await release.promise;
      }
      return new Response(JSON.stringify(remote), { status: 200, headers: { etag: 'v1' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const config = (await loadSyncConfig())!;
    const status = { schemaVersion: 1, conflicts: [], lastSuccess: 'previous-success' };
    local['raytab-sync-status'] = status;
    const running = synchronize();
    await started.promise;
    try {
      await expect(synchronizeAutomatically()).rejects.toBeInstanceOf(SyncBusyError);
      await expect(
        saveSyncConfig({ ...config, privatePassword: 'changed' }),
      ).rejects.toBeInstanceOf(SyncBusyError);
      await expect(clearSyncConfig()).rejects.toBeInstanceOf(SyncBusyError);
      await expect(resolveSyncConflict(placeholderConflict, 'local')).rejects.toBeInstanceOf(
        SyncBusyError,
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await expect(loadSyncConfig()).resolves.toEqual(config);
      expect(local['raytab-sync-status']).toEqual(status);
      expect(local['raytab-sync-baseline']).toBeUndefined();
    } finally {
      release.resolve();
      await running;
    }
  });

  it('excludes manual sync while an automatic sync is running', async () => {
    const started = deferred<void>();
    const release = deferred<void>();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit = {}) => {
        if (init.method !== 'PUT') {
          started.resolve();
          await release.promise;
          return new Response('', { status: 404 });
        }
        return new Response('', { status: 200, headers: { etag: 'v1' } });
      }),
    );
    const running = synchronizeAutomatically();
    await started.promise;
    try {
      await expect(synchronize('push')).rejects.toBeInstanceOf(SyncBusyError);
    } finally {
      release.resolve();
      await running;
    }
    await expect(loadSyncStatus()).resolves.toMatchObject({ conflicts: [], retryCount: 0 });
  });

  it('holds the configuration lock until both connection and session password are saved', async () => {
    const config = (await loadSyncConfig())!;
    const started = deferred<void>();
    const release = deferred<void>();
    vi.spyOn(browser.storage.session, 'set').mockImplementationOnce(async (entries) => {
      started.resolve();
      await release.promise;
      Object.assign(session, entries);
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const saving = saveSyncConfig({ ...config, automatic: false, privatePassword: 'new-password' });
    await started.promise;
    try {
      await expect(synchronizeAutomatically()).rejects.toBeInstanceOf(SyncBusyError);
      await expect(resolveSyncConflict(placeholderConflict, 'remote')).rejects.toBeInstanceOf(
        SyncBusyError,
      );
      await expect(clearSyncConfig()).rejects.toBeInstanceOf(SyncBusyError);
    } finally {
      release.resolve();
      await saving;
    }
    await expect(loadSyncConfig()).resolves.toMatchObject({
      automatic: false,
      privatePassword: 'new-password',
    });
    await expect(synchronizeAutomatically()).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(local['raytab-sync-config']).not.toHaveProperty('privatePassword');
  });

  it('excludes synchronization and configuration changes until a remote conflict choice is saved', async () => {
    await repository.restore(createPopulatedState(), new Map());
    const state = await repository.read();
    local['raytab-sync-status'] = {
      conflicts: [
        {
          entity: 'site',
          id: state.spaces.normal.sites[0].id,
          field: 'title',
          local: 'Local',
          remote: 'Remote',
        },
      ],
    };
    const started = deferred<void>();
    const release = deferred<void>();
    const restore = repository.restore.bind(repository);
    vi.spyOn(repository, 'restore').mockImplementationOnce(async (...args) => {
      started.resolve();
      await release.promise;
      return restore(...args);
    });
    const expected = (await loadSyncStatus()).conflicts[0];
    const resolving = resolveSyncConflict(expected, 'remote');
    await started.promise;
    try {
      await expect(synchronize()).rejects.toBeInstanceOf(SyncBusyError);
      await expect(saveSyncConfig((await loadSyncConfig())!)).rejects.toBeInstanceOf(SyncBusyError);
      await expect(resolveSyncConflict(expected, 'local')).rejects.toBeInstanceOf(SyncBusyError);
      expect((await loadSyncStatus()).conflicts).toHaveLength(1);
    } finally {
      release.resolve();
      await resolving;
    }
    expect((await repository.read()).spaces.normal.sites[0].title).toBe('Remote');
    expect((await loadSyncStatus()).conflicts).toHaveLength(0);
    await clearSyncConfig();
    await expect(loadSyncConfig()).resolves.toBeUndefined();
  });

  it('waits another day after an automatic failure and lets a manual sync recover immediately', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ETag: '"one"' } }));
    vi.stubGlobal('fetch', fetch);
    const started = Date.now();
    await expect(synchronizeAutomatically()).rejects.toThrow('errors.sync.forbidden');
    const failed = await loadSyncStatus();
    const retryAt = Date.parse(failed.nextRetryAt!);
    expect(retryAt).toBeGreaterThanOrEqual(started + 86_400_000);
    expect(retryAt).toBeLessThanOrEqual(Date.now() + 86_400_000);
    await synchronizeAutomatically();
    expect(fetch).toHaveBeenCalledTimes(1);
    await synchronize();
    expect(fetch).toHaveBeenCalledTimes(3);
    const recovered = await loadSyncStatus();
    expect(recovered.lastSuccess).toBeTruthy();
    expect(recovered.nextRetryAt).toBeUndefined();
  });

  it('fails explicitly without Web Locks and does not mutate saved data', async () => {
    const config = (await loadSyncConfig())!;
    const status = structuredClone(local['raytab-sync-status']);
    vi.stubGlobal('navigator', {});
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(synchronize()).rejects.toThrow(
      'messages.thisBrowserDoesNotSupportWebLocksSafeSyncIsUnavailable',
    );
    await expect(saveSyncConfig({ ...config, automatic: false })).rejects.toThrow(
      'messages.thisBrowserDoesNotSupportWebLocksSafeSyncIsUnavailable',
    );
    await expect(clearSyncConfig()).rejects.toThrow(
      'messages.thisBrowserDoesNotSupportWebLocksSafeSyncIsUnavailable',
    );
    await expect(resolveSyncConflict(placeholderConflict, 'local')).rejects.toThrow(
      'messages.thisBrowserDoesNotSupportWebLocksSafeSyncIsUnavailable',
    );
    await expect(loadSyncConfig()).resolves.toEqual(config);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(local['raytab-sync-status']).toEqual(status);
  });

  it('releases the lock after an invalid conflict choice without removing conflicts', async () => {
    const conflicts = [
      { entity: 'group', id: 'private-space', field: '*', local: 'Local', remote: 'Remote' },
    ];
    local['raytab-sync-status'] = { conflicts };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const expected = (await loadSyncStatus()).conflicts[0];
    for (const choice of ['remote', 'local'] as const) {
      await expect(resolveSyncConflict(expected, choice)).rejects.toThrow(
        'errors.sync.conflictChanged',
      );
      expect((await loadSyncStatus()).conflicts).toEqual([expected]);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    await clearSyncConfig();
    expect((await loadSyncStatus()).conflicts).toHaveLength(0);
  });

  it('creates a missing remote file and records a successful baseline', async () => {
    let written: string | undefined;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit = {}) => {
      if (init.method === 'PUT') {
        expect(new Headers(init.headers).get('If-None-Match')).toBe('*');
        written = String(init.body);
        return new Response('', { status: 200, headers: { etag: 'v1' } });
      }
      return new Response(written ?? '', { status: written ? 200 : 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await synchronize('auto');

    expect(JSON.parse(written!)).toMatchObject({
      format: 'raytab-backup',
      version: 4,
      coverage: 'normal',
      groups: [expect.objectContaining({ protection: 'none', sites: expect.any(Array) })],
    });
    expect(local['raytab-sync-baseline']).toMatchObject({
      version: 'v1',
      document: JSON.parse(written!),
    });
    await expect(loadSyncStatus()).resolves.toMatchObject({ conflicts: [], retryCount: 0 });
  });

  it('merges a new destination without treating records absent there as deletions from the old target', async () => {
    await repository.restore(createPopulatedState(), new Map());
    memoryWebDav();
    await synchronize();
    const before = await repository.read();
    const localOnlyId = before.spaces.normal.sites[0].id;
    const newTarget = memoryWebDav();
    newTarget.content = JSON.stringify(
      await createBackup(createInitialState(), new Map(), 'normal'),
    );
    const config = (await loadSyncConfig())!;
    await saveSyncConfig({
      ...config,
      connection: {
        type: 'webdav',
        url: 'https://new-dav.test/other.json',
        username: 'user',
        password: 'password',
      },
    });
    await synchronize();
    expect((await repository.read()).spaces.normal.sites).toContainEqual(
      expect.objectContaining({ id: localOnlyId }),
    );
    expect((await parseBackup(newTarget.content)).spaces.normal!.data.sites).toContainEqual(
      expect.objectContaining({ id: localOnlyId }),
    );
    expect((await loadSyncStatus()).conflicts).toEqual([]);
    expect(newTarget.fetch.mock.calls.at(-1)?.[0]).toBe('https://new-dav.test/other.json');
  });

  it('preserves concurrent additions to a deleted group through sync and keeps the recovery notice', async () => {
    await repository.update((state) =>
      applyCommand(state, {
        type: 'save-group',
        spaceId: 'normal',
        id: 'destination',
        name: 'Destination',
      }),
    );
    const original = await repository.read();
    const deletedGroupId = original.spaces.normal.groups[0].id;
    const server = memoryWebDav();
    await synchronize();
    await repository.update((state) =>
      applyCommand(state, {
        type: 'delete-group',
        spaceId: 'normal',
        id: deletedGroupId,
        destinationGroupId: 'destination',
      }),
    );
    applyCommand(original, {
      type: 'save-site',
      spaceId: 'normal',
      id: 'remote-addition',
      groupId: deletedGroupId,
      folderId: null,
      site: {
        title: 'Remote addition',
        url: 'https://remote.example',
        icon: { source: 'auto' },
        iconBackground: { mode: 'auto' },
      },
    });
    server.content = JSON.stringify(await createBackup(original, new Map(), 'normal'));
    await synchronize();
    const state = await repository.read();
    const recovery = (await loadSyncStatus()).recovery;
    expect(recovery).toMatchObject({ sites: 1, folders: 0 });
    expect(state.spaces.normal.sites).toHaveLength(original.spaces.normal.sites.length);
    expect(state.spaces.normal.sites).toContainEqual(
      expect.objectContaining({ id: 'remote-addition', groupId: recovery!.groupId }),
    );
    expect((await parseBackup(server.content)).spaces.normal!.data.sites).toContainEqual(
      expect.objectContaining({ id: 'remote-addition' }),
    );
    await synchronize();
    expect((await loadSyncStatus()).recovery).toEqual(recovery);
    expect((await repository.read()).spaces.normal).toEqual(state.spaces.normal);
  });

  it('delegates an overdue encrypted sync to an unlocked page while automatic sync is enabled', async () => {
    const config = (await loadSyncConfig())!;
    await saveSyncConfig({ ...config, includePrivate: true, privatePassword: 'sync-password' });
    await repository.protectPrivate('vault-password');
    const page = createRepository();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      await page.unlockPrivate('vault-password');
      expect((await page.read()).privateSecurity.locked).toBe(false);
      expect((await repository.read()).privateSecurity.locked).toBe(true);
      const requestUnlockedPage = vi.fn(async () => true);
      const writes = vi.spyOn(browser.storage.local, 'set');
      await synchronizeAutomatically({ requestUnlockedPage });
      expect(requestUnlockedPage).toHaveBeenCalledOnce();
      expect(writes).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      await saveSyncConfig({
        ...config,
        automatic: false,
        includePrivate: true,
        privatePassword: 'sync-password',
      });
      await synchronizeAutomatically({ requestUnlockedPage });
      expect(requestUnlockedPage).toHaveBeenCalledOnce();
      expect(fetchMock).not.toHaveBeenCalled();
      expect((await loadSyncStatus()).lastError).toBeUndefined();
    } finally {
      await page.removePrivatePassword('vault-password');
      await page.close();
    }
  });

  it('pulls a remote snapshot into the local repository', async () => {
    const remoteState = createPopulatedState();
    remoteState.spaces.normal.sites[0].title = 'Remote title';
    remoteState.spaces.normal.sites[0].updatedAt++;
    const remote = await createBackup(remoteState, new Map(), 'normal');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify(remote), { status: 200, headers: { etag: 'remote-v1' } }),
        ),
    );

    await synchronize('pull');

    expect((await repository.read()).spaces.normal.sites[0].title).toBe('Remote title');
    expect(local['raytab-sync-baseline']).toMatchObject({ version: 'remote-v1' });
  });

  it.each(['push', 'pull', 'auto'] as const)(
    'keeps local and remote private spaces untouched during normal-only %s',
    async (mode) => {
      await repository.update((state) => {
        state.privateSettingOverrides.showClock = false;
      });
      const before = await repository.read();
      await repository.protectPrivate('local-vault-password');
      const remoteState = createPopulatedState();
      remoteState.privateSecurity = { protected: true, locked: false };
      const remoteGroup = remoteState.spaces.private.groups[0];
      remoteGroup.hidden = true;
      remoteState.spaces.private.sites.push({
        ...remoteState.spaces.normal.sites[0],
        id: 'remote-private-site',
        groupId: remoteGroup.id,
        url: 'https://remote-private.example/',
      });
      const remote = await createBackup(remoteState, new Map(), 'all', 'remote-password');
      let content = JSON.stringify(encodeBackup(remote));
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: RequestInit = {}) => {
          if (init.method === 'PUT') content = String(init.body);
          return new Response(content, { status: 200, headers: { etag: 'v1' } });
        }),
      );
      try {
        await synchronize(mode);
        expect((await repository.read()).privateSecurity.locked).toBe(true);
        expect((await parseBackup(content)).spaces.private).toEqual(remote.spaces.private);
        expect(content).not.toContain('https://remote-private.example/');
        const unlocked = await repository.unlockPrivate('local-vault-password');
        expect(unlocked.spaces.private).toEqual(before.spaces.private);
        expect(unlocked.privateSettingOverrides).toEqual(before.privateSettingOverrides);
      } finally {
        await repository.removePrivatePassword('local-vault-password');
      }
    },
  );

  it.each(['pull', 'auto'] as const)(
    'preserves edits made while a %s request is in flight',
    async (mode) => {
      await repository.restore(createPopulatedState(), new Map());
      const remote = await createBackup(createInitialState(), new Map(), 'normal');
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: RequestInit = {}) => {
          if (init.method !== 'PUT')
            await repository.update((state) => {
              state.spaces.normal.sites[0].title = 'New local edit';
            });
          return new Response(JSON.stringify(remote), { status: 200, headers: { etag: 'v1' } });
        }),
      );
      await expect(synchronize(mode)).rejects.toThrow(
        /(messages\.localDataChangedDuringSyncTryAgain|messages\.localDataChangedDuringThisOperationTryAgain)/,
      );
      expect((await repository.read()).spaces.normal.sites[0].title).toBe('New local edit');
      expect(local['raytab-sync-baseline']).toBeUndefined();
    },
  );

  it('keeps a local edit made during upload and leaves the baseline unchanged', async () => {
    await repository.restore(createPopulatedState(), new Map());
    const remote = await createBackup(createInitialState(), new Map(), 'normal');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit = {}) => {
        if (init.method === 'PUT')
          await repository.update((state) => {
            state.spaces.normal.sites[0].title = 'Edited during upload';
          });
        return new Response(JSON.stringify(remote), { status: 200, headers: { etag: 'v1' } });
      }),
    );
    await expect(synchronize('auto')).rejects.toThrow(
      /(messages\.localDataChangedDuringSyncTryAgain|messages\.localDataChangedDuringThisOperationTryAgain)/,
    );
    expect((await repository.read()).spaces.normal.sites[0].title).toBe('Edited during upload');
    expect(local['raytab-sync-baseline']).toBeUndefined();
  });

  it('records retry state after a network failure without advancing the baseline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await expect(synchronize('auto')).rejects.toThrow(
      'messages.theConnectionFailedCheckTheAddressAndNetwork',
    );

    await expect(loadSyncStatus()).resolves.toMatchObject({ retryCount: 1 });
    expect((await loadSyncStatus()).nextRetryAt).toBeTruthy();
    expect(local['raytab-sync-baseline']).toBeUndefined();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('', { status: 404 }))
        .mockResolvedValueOnce(new Response('', { status: 200, headers: { etag: 'recovered' } })),
    );
    await synchronize();
    await expect(loadSyncStatus()).resolves.toMatchObject({ retryCount: 0 });
    expect(local['raytab-sync-baseline']).toMatchObject({ version: 'recovered' });
  });

  it('reports an existing invalid connection without sending requests or changing saved data', async () => {
    const config = (await loadSyncConfig())!;
    local['raytab-sync-config'] = {
      ...config,
      connection: { ...config.connection, url: 'https://dav.jianguoyun.com/tab' },
    };
    const before = await repository.read();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(synchronize()).rejects.toMatchObject({
      code: 'invalid',
      translationKey: 'errors.sync.webdavUrlRequired',
    });
    expect((await loadSyncStatus()).lastError).toEqual({
      code: 'errors.sync.webdavUrlRequired',
      values: {},
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(local['raytab-sync-baseline']).toBeUndefined();
    expect(await repository.read()).toEqual(before);
  });

  it.each([401, 403])(
    'persists HTTP %s and the failed request stage without advancing saved data',
    async (status) => {
      const before = await repository.read();
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('private-server-diagnostic', { status })),
      );
      await expect(synchronize()).rejects.toMatchObject({ code: 'auth' });
      expect((await loadSyncStatus()).lastError).toEqual({
        code: status === 401 ? 'errors.sync.unauthorized' : 'errors.sync.forbidden',
        values: { status, method: 'GET' },
      });
      expect(local['raytab-sync-baseline']).toBeUndefined();
      expect(await repository.read()).toEqual(before);
      expect(JSON.stringify(local['raytab-sync-status'])).not.toContain(
        'private-server-diagnostic',
      );
    },
  );

  it.each([
    new Error('password=password private=fixture-private-token'),
    new Error('errors.password.password'),
    'password=password',
  ])('persists unknown failures without their diagnostic text: %s', async (failure) => {
    vi.spyOn(repository, 'snapshot').mockRejectedValueOnce(failure);
    await expect(synchronize()).rejects.toBe(failure);
    expect((await loadSyncStatus()).lastError).toEqual({
      code: 'messages.anErrorOccurredTryAgain',
    });
    expect(JSON.stringify(local['raytab-sync-status'])).not.toContain('password');
    expect(local['raytab-sync-baseline']).toBeUndefined();
  });

  it('retains semantic failure parameters while redacting configured secrets', async () => {
    await saveSyncConfig({
      ...(await loadSyncConfig())!,
      privatePassword: 'fixture-private-token',
    });
    vi.spyOn(repository, 'snapshot').mockRejectedValueOnce(
      new AppError('errors.backup.missingResource', {
        id: 'image-password-fixture-private-token',
        count: 2,
      }),
    );
    await expect(synchronize()).rejects.toThrow('errors.backup.missingResource');
    expect((await loadSyncStatus()).lastError).toEqual({
      code: 'errors.backup.missingResource',
      values: { id: 'image-[redacted]-[redacted]', count: 2 },
    });
    expect(JSON.stringify(local['raytab-sync-status'])).not.toContain('fixture-private-token');
  });

  it('merges independent offline edits and retains same-field conflicts', async () => {
    await repository.restore(createPopulatedState(), new Map());
    const server = memoryWebDav();
    await synchronize('auto');

    const localBefore = await repository.read();
    const first = localBefore.spaces.normal.sites[0];
    const second = localBefore.spaces.normal.sites[1];
    await repository.update((state) =>
      applyCommand(state, {
        type: 'save-site',
        spaceId: 'normal',
        id: first.id,
        groupId: first.groupId,
        folderId: null,
        expected: first.updatedAt,
        site: { ...first, title: 'Local edit' },
      }),
    );
    const remote = await parseBackup(server.content);
    remote.spaces.normal!.data.sites.find((site) => site.id === second.id)!.title = 'Remote edit';
    server.content = JSON.stringify(encodeBackup(remote));

    await synchronize('auto');

    const merged = await repository.read();
    expect(merged.spaces.normal.sites.find((site) => site.id === first.id)?.title).toBe(
      'Local edit',
    );
    expect(merged.spaces.normal.sites.find((site) => site.id === second.id)?.title).toBe(
      'Remote edit',
    );
    expect((await loadSyncStatus()).conflicts).toHaveLength(0);

    const currentFirst = merged.spaces.normal.sites.find((site) => site.id === first.id)!;
    await repository.update((state) =>
      applyCommand(state, {
        type: 'save-site',
        spaceId: 'normal',
        id: first.id,
        groupId: first.groupId,
        folderId: null,
        expected: currentFirst.updatedAt,
        site: { ...first, title: 'Second local edit' },
      }),
    );
    const conflictingRemote = await parseBackup(server.content);
    const remoteFirst = conflictingRemote.spaces.normal!.data.sites.find(
      (site: { id: string }) => site.id === first.id,
    )!;
    remoteFirst.title = 'Second remote edit';
    remoteFirst.updatedAt++;
    remoteFirst.changeId = 'remote-change';
    server.content = JSON.stringify(encodeBackup(conflictingRemote));

    await synchronize('auto');

    expect((await loadSyncStatus()).conflicts).toContainEqual(
      expect.objectContaining({ entity: 'site', id: first.id, field: 'title' }),
    );
    expect(
      (await repository.read()).spaces.normal.sites.find((site) => site.id === first.id)?.title,
    ).toBe('Second remote edit');
    const [copy] = (await loadSyncStatus()).conflicts;
    await resolveSyncConflict(copy, 'local');
    expect(
      (await repository.read()).spaces.normal.sites.find((site) => site.id === first.id)?.title,
    ).toBe('Second local edit');
  });

  it('publishes local deletions and does not revive them on a fresh pull', async () => {
    await repository.restore(createPopulatedState(), new Map());
    const server = memoryWebDav();
    await synchronize('auto');
    const deletedId = (await repository.read()).spaces.normal.sites[0].id;
    await repository.update((state) =>
      applyCommand(state, { type: 'delete-site', spaceId: 'normal', id: deletedId }),
    );

    await synchronize('auto');
    const remote = await parseBackup(server.content);
    expect(remote.spaces.normal!.data.sites).not.toContainEqual(
      expect.objectContaining({ id: deletedId }),
    );
    expect(remote.spaces.normal!.data.tombstones).toContainEqual(
      expect.objectContaining({ id: deletedId, entity: 'site' }),
    );

    await repository.restore(createInitialState(), new Map());
    await synchronize('pull');
    expect((await repository.read()).spaces.normal.sites).not.toContainEqual(
      expect.objectContaining({ id: deletedId }),
    );
  });

  it('keeps protected private data encrypted across a local password change', async () => {
    const initial = await repository.read();
    await repository.update((state) =>
      applyCommand(state, {
        type: 'save-site',
        spaceId: 'private',
        id: 'private-sync-site',
        groupId: initial.spaces.private.groups[0].id,
        folderId: null,
        site: {
          title: 'Private sync site',
          url: 'https://private-sync.example',
          icon: { source: 'auto' },
          iconBackground: { mode: 'color', color: '#123456' },
        },
      }),
    );
    await repository.protectPrivate('first-vault-password');
    await repository.unlockPrivate('first-vault-password');
    await saveSyncConfig({
      connection: {
        type: 'webdav',
        url: 'https://dav.test/raytab.json',
        username: 'user',
        password: 'password',
      },
      includePrivate: true,
      automatic: false,
    });
    vi.stubGlobal('fetch', vi.fn());
    await expect(synchronize('auto')).rejects.toThrow(
      'messages.enterASyncEncryptionPasswordBeforeSyncingTheProtectedPrivateSpace',
    );
    await expect(loadSyncStatus()).resolves.toMatchObject({
      lastError: {
        code: 'messages.enterASyncEncryptionPasswordBeforeSyncingTheProtectedPrivateSpace',
      },
      retryCount: 1,
    });

    const server = memoryWebDav();
    await saveSyncConfig({
      connection: {
        type: 'webdav',
        url: 'https://dav.test/raytab.json',
        username: 'user',
        password: 'password',
      },
      includePrivate: true,
      privatePassword: 'sync-encryption-password',
      automatic: false,
    });
    await synchronize('auto');
    expect(server.content).not.toContain('private-sync.example');

    await repository.changePrivatePassword('first-vault-password', 'second-vault-password');
    await repository.unlockPrivate('second-vault-password');
    await synchronize('auto');
    expect(server.content).not.toContain('private-sync.example');
    const privateData = await privateBackupPayload(
      await parseBackup(server.content),
      'sync-encryption-password',
    );
    expect(privateData?.data.sites).toContainEqual(
      expect.objectContaining({ id: 'private-sync-site', title: 'Private sync site' }),
    );
    await expect(loadSyncStatus()).resolves.toMatchObject({ conflicts: [], retryCount: 0 });
    await repository.removePrivatePassword('second-vault-password');
  });
});
