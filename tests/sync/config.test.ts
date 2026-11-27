import { storageArea } from './browser-storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackup } from '../../src/features/backup/backup';
import { createInitialState } from '../../src/storage/model';
import { applyCommand } from '../../src/storage/operations';
import { repository } from '../../src/storage/repository';
import { createSyncConflict } from '../../src/sync/core/merge';
import {
  clearSyncConfig,
  loadSyncConfig,
  loadSyncStatus,
  loadSyncSetup,
  resolveSyncConflict,
  synchronizeAutomatically,
  saveSyncConfig,
} from '../../src/sync/core/engine';
import { createTestLockManager } from '../helpers/locks';
import type { SyncConfig } from '../../src/sync/core/engine';

describe('sync connection storage', () => {
  let local: Record<string, unknown>;
  let session: Record<string, unknown>;

  beforeEach(() => {
    local = {};
    session = {};
    vi.stubGlobal('navigator', { locks: createTestLockManager() });
    vi.stubGlobal('browser', {
      storage: { local: storageArea(local), session: storageArea(session) },
    });
  });

  it('restores the saved connection and keeps the private password in session storage', async () => {
    const connection = {
      type: 'webdav',
      url: 'https://dav.test/backup.json',
      username: 'user',
      password: 'password',
    } satisfies SyncConfig['connection'];
    await saveSyncConfig({
      connection,
      includePrivate: true,
      privatePassword: 'private-password',
      automatic: false,
    });

    expect(local['raytab-sync-config']).not.toHaveProperty('privatePassword');
    await expect(loadSyncConfig()).resolves.toEqual({
      connection,
      includePrivate: true,
      privatePassword: 'private-password',
      automatic: false,
    });
  });

  it.each(['github', 'gitee'])(
    'retires a stored %s connection without contacting its repository',
    async (type) => {
      local['raytab-sync-config'] = {
        connection: {
          type,
          owner: 'user',
          repo: 'sites',
          path: 'raytab.json',
          token: 'retired-token',
        },
        automatic: true,
        includePrivate: true,
      };
      const unrelated = { language: 'zh-CN' };
      local['unrelated'] = unrelated;
      local['raytab-sync-baseline'] = { document: 'old target', version: 'old-sha' };
      local['raytab-sync-status'] = { conflicts: [], lastSuccess: 'old target success' };
      session['raytab-sync-private-password'] = 'retired-session-password';
      const requestPage = vi.fn();
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);

      await synchronizeAutomatically({ requestUnlockedPage: requestPage });
      await expect(loadSyncSetup()).resolves.toEqual({ needsWebDavMigration: true });
      await expect(loadSyncConfig()).resolves.toBeUndefined();
      await expect(loadSyncStatus()).resolves.toEqual({ schemaVersion: 1, conflicts: [] });
      expect(JSON.stringify(local)).not.toContain('retired-token');
      expect(session['raytab-sync-private-password']).toBeUndefined();
      expect(local['unrelated']).toEqual(unrelated);
      expect(requestPage).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();

      const config: SyncConfig = {
        connection: {
          type: 'webdav',
          url: 'https://dav.test/backup.json',
          username: 'user',
          password: 'new',
        },
        automatic: true,
        includePrivate: false,
      };
      vi.spyOn(browser.storage.local, 'set').mockRejectedValueOnce(new Error('save failed'));
      await expect(saveSyncConfig(config)).rejects.toThrow('save failed');
      await expect(loadSyncSetup()).resolves.toMatchObject({ needsWebDavMigration: true });
      await saveSyncConfig(config);
      await expect(loadSyncSetup()).resolves.toMatchObject({ needsWebDavMigration: false, config });
      expect(JSON.stringify(local)).not.toContain('old-sha');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('preserves a newly saved WebDAV connection when a delayed reader encounters the old Git configuration', async () => {
    const key = 'raytab-sync-config';
    const old = {
      connection: { type: 'github', token: 'old-token' },
      automatic: true,
      includePrivate: false,
    };
    local[key] = old;
    let finishRead!: () => void;
    vi.spyOn(browser.storage.local, 'get').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = () => resolve({ [key]: old });
        }),
    );
    const reading = loadSyncSetup();
    const config: SyncConfig = {
      connection: {
        type: 'webdav',
        url: 'https://dav.test/new.json',
        username: 'user',
        password: 'new',
      },
      automatic: true,
      includePrivate: true,
      privatePassword: 'new-session-password',
    };
    try {
      await saveSyncConfig(config);
    } finally {
      finishRead();
    }
    await expect(reading).resolves.toEqual({ config, needsWebDavMigration: false });
    await expect(loadSyncConfig()).resolves.toEqual(config);
  });

  it('keeps cached conflict candidates available offline until resolved or explicitly discarded', async () => {
    const state = createInitialState();
    applyCommand(state, {
      type: 'save-site',
      spaceId: 'normal',
      id: 'example',
      groupId: state.local.activeGroup.normal,
      folderId: null,
      site: {
        title: 'Example',
        url: 'https://example.test',
        icon: { source: 'auto' },
        iconBackground: { mode: 'auto' },
      },
    });
    await repository.restore(state, new Map());
    const backup = await createBackup(state, new Map(), 'normal');
    const image = { id: 'saved-icon', type: 'image/png', data: btoa('image bytes') };
    backup.spaces.normal!.resources.push(image);
    const iconConflict = createSyncConflict({
      entity: 'site',
      id: 'example',
      field: 'icon',
      local: { source: 'auto' },
      remote: { source: 'resource', resourceId: image.id },
    });
    const encryptedConflict = createSyncConflict({
      entity: 'group',
      id: 'encrypted',
      field: 'protected-group',
      local: 1,
      remote: 'revision',
    });
    local['raytab-sync-config'] = {
      connection: { type: 'gitee', token: 'old-token' },
      automatic: true,
      includePrivate: true,
    };
    local['raytab-sync-baseline'] = { document: backup, version: 'old-sha' };
    local['raytab-sync-status'] = { conflicts: [iconConflict, encryptedConflict] };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const config: SyncConfig = {
      connection: { type: 'webdav', url: 'https://dav.test/', username: 'user', password: 'new' },
      automatic: true,
      includePrivate: false,
    };

    await synchronizeAutomatically();
    await expect(loadSyncStatus()).resolves.toMatchObject({
      conflicts: [iconConflict, encryptedConflict],
    });
    expect(JSON.stringify(local)).not.toContain('old-token');
    await expect(saveSyncConfig(config)).rejects.toThrow(
      'errors.sync.confirmDiscardLegacyConflicts',
    );
    await resolveSyncConflict(iconConflict, 'remote');
    expect((await repository.read()).spaces.normal.sites[0].icon).toEqual(iconConflict.remote);
    expect(await (await repository.resource(image.id))?.text()).toBe('image bytes');
    await expect(loadSyncStatus()).resolves.toMatchObject({ conflicts: [encryptedConflict] });

    await saveSyncConfig(config, { discardLegacyConflicts: true });
    await expect(loadSyncStatus()).resolves.toMatchObject({ conflicts: [] });
    expect(local['raytab-sync-baseline']).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('clears connection, baseline, status and session password', async () => {
    local['raytab-sync-config'] = { connection: { type: 'webdav' } };
    local['raytab-sync-baseline'] = { document: {} };
    local['raytab-sync-status'] = { conflicts: [], lastSuccess: 'today' };
    session['raytab-sync-private-password'] = 'private-password';

    await clearSyncConfig();

    await expect(loadSyncConfig()).resolves.toBeUndefined();
    await expect(loadSyncStatus()).resolves.toEqual({ schemaVersion: 1, conflicts: [] });
    expect(local).toEqual({});
    expect(session).toEqual({});
  });

  it('retains the baseline and pending conflicts when the same WebDAV account changes its address spelling or password', async () => {
    const initial = {
      type: 'webdav',
      url: 'https://dav.jianguoyun.com/dav/RayTab/raytab.json',
      username: 'user',
      password: 'old',
    } satisfies SyncConfig['connection'];
    await saveSyncConfig({ connection: initial, automatic: false, includePrivate: false });
    const baseline = {
      document: await createBackup(createInitialState(), new Map(), 'normal'),
      version: '"v1"',
    };
    const conflict = createSyncConflict({
      entity: 'site',
      id: 'saved',
      field: 'title',
      local: 'Local edit',
      remote: 'Cloud edit',
    });
    const status = { schemaVersion: 1, conflicts: [conflict], lastSuccess: '2026-11-20T10:00:00Z' };
    local['raytab-sync-baseline'] = baseline;
    local['raytab-sync-status'] = status;

    const equivalent = { ...initial, url: 'https://dav.jianguoyun.com/dav/' };
    for (const connection of [equivalent, { ...equivalent, password: 'rotated' }]) {
      await saveSyncConfig({ connection, automatic: true, includePrivate: false });
      await expect(loadSyncConfig()).resolves.toMatchObject({ connection });
      expect(local['raytab-sync-baseline']).toEqual(baseline);
      await expect(loadSyncStatus()).resolves.toMatchObject(status);
    }
  });

  it('allows replacing an invalid saved address without retaining its sync metadata', async () => {
    const config: SyncConfig = {
      connection: {
        type: 'webdav',
        url: 'https://dav.jianguoyun.com/tab',
        username: 'user',
        password: 'password',
      },
      automatic: false,
      includePrivate: false,
    };
    local['raytab-sync-config'] = config;
    local['raytab-sync-baseline'] = { document: 'old target', version: 'v1' };
    await saveSyncConfig({
      ...config,
      connection: {
        type: 'webdav',
        url: 'https://dav.jianguoyun.com/dav/',
        username: 'user',
        password: 'password',
      },
    });
    expect(local['raytab-sync-baseline']).toBeNull();
    await expect(loadSyncStatus()).resolves.toEqual({ schemaVersion: 1, conflicts: [] });
  });

  it.each([
    { type: 'webdav', url: 'https://dav.test/b.json', username: 'user', password: 'old' },
    { type: 'webdav', url: 'https://dav.test/a.json', username: 'another-user', password: 'old' },
  ] satisfies SyncConfig['connection'][])(
    'discards metadata when the WebDAV URL or account changes ($url $username)',
    async (connection) => {
      const initial = {
        type: 'webdav',
        url: 'https://dav.test/a.json',
        username: 'user',
        password: 'old',
      } satisfies SyncConfig['connection'];
      await saveSyncConfig({ connection: initial, automatic: false, includePrivate: false });
      local['raytab-sync-baseline'] = { document: 'old target', version: 'old-etag' };
      local['raytab-sync-status'] = {
        schemaVersion: 1,
        conflicts: [],
        lastSuccess: 'old target success',
        lastError: { code: 'errors.invalidInput' },
        retryCount: 4,
        nextRetryAt: '2999-01-01T00:00:00Z',
      };
      await saveSyncConfig({ connection, automatic: false, includePrivate: false });
      expect(local['raytab-sync-baseline']).toBeNull();
      await expect(loadSyncStatus()).resolves.toEqual({ schemaVersion: 1, conflicts: [] });
      await expect(loadSyncConfig()).resolves.toMatchObject({ connection });
    },
  );

  it('keeps the prior connection, baseline, status and session password when target saving fails', async () => {
    const config: SyncConfig = {
      connection: {
        type: 'webdav',
        url: 'https://dav.test/a.json',
        username: 'user',
        password: 'old',
      },
      automatic: false,
      includePrivate: true,
      privatePassword: 'old-private-password',
    };
    await saveSyncConfig(config);
    const baseline = { document: 'previous', version: 'previous-etag' };
    const status = { schemaVersion: 1, conflicts: [], lastSuccess: 'previous-success' };
    local['raytab-sync-baseline'] = baseline;
    local['raytab-sync-status'] = status;
    vi.spyOn(browser.storage.local, 'set').mockRejectedValueOnce(new Error('quota'));
    const replacement: SyncConfig = {
      ...config,
      connection: { ...config.connection, url: 'https://dav.test/b.json', password: 'new' },
      privatePassword: 'new-private-password',
    };
    await expect(saveSyncConfig(replacement)).rejects.toThrow('quota');
    await expect(loadSyncConfig()).resolves.toEqual(config);
    expect(local['raytab-sync-baseline']).toEqual(baseline);
    expect(local['raytab-sync-status']).toEqual(status);
    await saveSyncConfig(replacement);
    await expect(loadSyncConfig()).resolves.toEqual(replacement);
  });
});
