import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeBackup, parseBackup } from '@/features/data/backup';
import { applyCommand } from '@/storage/operations';
import { createRepository } from '@/storage/database';
import {
  loadSyncConfig,
  loadSyncStatus,
  resolveSyncConflict,
  saveSyncConfig,
  synchronize,
  synchronizeAutomatically,
} from '@/sync/core/engine';
import { createPopulatedState } from './helpers/sites';
import { createTestLockManager } from './helpers/locks';

let repository: ReturnType<typeof createRepository>;
vi.mock('@/storage/repository', () => ({
  get repository() {
    return repository;
  },
}));

function storageArea() {
  const values: Record<string, unknown> = {};
  return {
    async get(key: string) {
      return structuredClone({ [key]: values[key] });
    },
    async set(entries: Record<string, unknown>) {
      Object.assign(values, structuredClone(entries));
    },
    async remove(key: string) {
      delete values[key];
    },
  };
}

const config = {
  connection: {
    type: 'webdav',
    url: 'https://dav.test/raytab.json',
    username: 'user',
    password: 'test',
  },
  automatic: false,
} as const;

beforeEach(async () => {
  repository = createRepository(crypto.randomUUID());
  vi.stubGlobal('navigator', { locks: createTestLockManager() });
  vi.stubGlobal('browser', { storage: { local: storageArea(), session: storageArea() } });
  await saveSyncConfig(config);
  await repository.restore(createPopulatedState(), new Map());
});
afterEach(() => repository.close());

function webDav() {
  let content = '';
  let version = 0;
  function replace(body: string) {
    content = body;
    version++;
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(url).toBe(config.connection.url);
    const headers = new Headers(init?.headers);
    const etag = '"' + version + '"';
    if (init?.method === 'PUT') {
      if (content ? headers.get('If-Match') !== etag : headers.get('If-None-Match') !== '*')
        return new Response(null, { status: 412 });
      replace(String(init.body));
      return new Response(null, { headers: { ETag: '"' + version + '"' } });
    }
    if (!content) return new Response(null, { status: 404 });
    if (headers.get('If-None-Match') === etag) return new Response(null, { status: 304 });
    return new Response(content, { headers: { ETag: etag } });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, read: () => parseBackup(content), replace };
}

it('pushes a new backup, validates its ETag, and pulls a remote edit into the repository', async () => {
  const server = webDav();
  await synchronize('push');
  const document = await server.read();
  expect(document.payload.data).toEqual((await repository.read()).data);
  await synchronize();
  expect(server.fetch.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual([
    'GET',
    'PUT',
    'GET',
  ]);
  expect(new Headers(server.fetch.mock.lastCall?.[1]?.headers).get('If-None-Match')).toBe('"1"');
  document.payload.data.sites[0].title = 'Remote docs';
  server.replace(JSON.stringify(encodeBackup(document)));
  await synchronize('pull');
  expect((await repository.read()).data).toEqual(document.payload.data);
  expect(server.fetch).toHaveBeenCalledTimes(4);
});

it('merges independent edits on both devices and keeps the losing value of a conflicting edit recoverable', async () => {
  const server = webDav();
  await synchronize();
  await repository.update((state) => {
    state.settings.theme = 'dark';
    state.settings.iconSpacing = 18;
  });
  const remote = await server.read();
  Object.assign(remote.payload.settings, { showClock: false, iconSpacing: 24 });
  server.replace(JSON.stringify(encodeBackup(remote)));
  await synchronize();
  const merged = (await repository.read()).settings;
  expect(merged).toMatchObject({ theme: 'dark', showClock: false, iconSpacing: 24 });
  expect((await server.read()).payload.settings).toEqual(merged);
  const { conflicts } = await loadSyncStatus();
  expect(conflicts).toMatchObject([
    { field: 'iconSpacing', local: 18, remote: 24, applied: 'remote' },
  ]);
  await resolveSyncConflict(conflicts[0], 'local');
  expect((await repository.read()).settings.iconSpacing).toBe(18);
  expect((await loadSyncStatus()).conflicts).toEqual([]);
});

it('rejects a push if another device replaces the file between the GET and PUT', async () => {
  const server = webDav();
  await synchronize();
  const stale = await server.read();
  const changed = structuredClone(stale);
  changed.payload.data.sites[0].title = 'Concurrent edit';
  server.replace(JSON.stringify(encodeBackup(changed)));
  server.fetch.mockResolvedValueOnce(
    new Response(JSON.stringify(encodeBackup(stale)), { headers: { ETag: '"1"' } }),
  );
  await repository.update((state) => {
    state.settings.iconSpacing = 30;
  });
  const before = await repository.read();
  await expect(synchronize('push')).rejects.toMatchObject({ code: 'conflict' });
  expect(new Headers(server.fetch.mock.lastCall?.[1]?.headers).get('If-Match')).toBe('"1"');
  expect((await server.read()).payload).toEqual(changed.payload);
  expect(await repository.read()).toEqual(before);
});

it('rejects insecure WebDAV addresses before replacing the working configuration', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const url of ['http://dav.test/file.json', 'https://user:pass@dav.test/']) {
    await expect(
      saveSyncConfig({ ...config, connection: { ...config.connection, url } }),
    ).rejects.toMatchObject({ code: 'invalid' });
  }
  expect(await loadSyncConfig()).toEqual(config);
  expect(fetch).not.toHaveBeenCalled();
});

it('preserves saved recovery copies across a change of credentials and requires confirmation to discard them', async () => {
  const copy = {
    key: 'copy',
    entity: 'group',
    id: 'settings',
    field: 'theme',
    local: 'dark',
    remote: 'light',
    applied: 'remote',
  };
  await browser.storage.local.set({
    'raytab-sync-status': { schemaVersion: 1, conflicts: [copy] },
  });
  await saveSyncConfig({ ...config, connection: { ...config.connection, password: 'updated' } });
  expect((await loadSyncStatus()).conflicts).toEqual([copy]);
  const other = { ...config, connection: { ...config.connection, url: 'https://other.test/' } };
  await expect(saveSyncConfig(other)).rejects.toThrow('errors.sync.conflictChanged');
  await saveSyncConfig(other, { discardCopyKeys: ['copy'] });
  expect((await loadSyncStatus()).conflicts).toEqual([]);
});

it('propagates a deletion without reviving the site on the next pull', async () => {
  const server = webDav();
  await synchronize('push');
  await repository.update((state) => applyCommand(state, { type: 'delete-site', id: 'first' }));
  await synchronize();
  const remote = (await server.read()).payload.data;
  expect(remote.sites.map((site) => site.id)).toEqual(['second', 'third']);
  expect(remote.tombstones).toMatchObject([{ entity: 'site', id: 'first' }]);
  // A second device starts with the collection as it existed before the deletion.
  await repository.restore(createPopulatedState(), new Map());
  await synchronize('pull');
  expect((await repository.read()).data).toEqual(remote);
});

it('verifies a full read by SHA-256 when WebDAV omits ETags and refuses an unconditional overwrite', async () => {
  let content = '';
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    if (init?.method === 'PUT') {
      expect(content).toBe('');
      expect(new Headers(init.headers).get('If-None-Match')).toBe('*');
      content = String(init.body);
      return new Response(null);
    }
    expect(new Headers(init?.headers).has('If-None-Match')).toBe(false);
    return content ? new Response(content) : new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  await synchronize('push');
  await synchronize();
  const remote = parseBackup(content);
  remote.payload.settings.showClock = false;
  content = JSON.stringify(encodeBackup(remote));
  await synchronize('pull');
  expect((await repository.read()).settings.showClock).toBe(false);
  await expect(synchronize('push')).rejects.toMatchObject({ code: 'conflict' });
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});

it('keeps a second sync out of WebDAV while the first holds the local lock', async () => {
  const server = webDav();
  let finishRead!: (response: Response) => void;
  const pendingRead = new Promise<Response>((resolve) => {
    finishRead = resolve;
  });
  server.fetch.mockReturnValueOnce(pendingRead);
  const first = synchronize('push');
  try {
    await vi.waitFor(() => expect(server.fetch).toHaveBeenCalledTimes(1));
    await expect(synchronize()).rejects.toMatchObject({ name: 'SyncBusyError' });
    expect(server.fetch).toHaveBeenCalledTimes(1);
  } finally {
    finishRead(new Response(null, { status: 404 }));
    await first;
  }
});

it.each(['local', 'remote'] as const)(
  'preserves a concurrent %s edit and its icon when the other device deletes the site',
  async (side) => {
    const server = webDav();
    await synchronize();
    const remote = server.read();
    const data = remote.payload.data;
    const edit = (site: (typeof data.sites)[number]) => {
      site.title = 'Edited';
      site.icon = { source: 'resource', resourceId: 'image' };
      site.updatedAt = 20;
    };
    if (side === 'local') {
      await repository.update(
        (state) => edit(state.data.sites[0]),
        new Map([['image', new Blob(['icon'])]]),
      );
      data.sites.shift();
      data.tombstones.push({ entity: 'site', id: 'first', deletedAt: 50, changeId: 'deletion' });
    } else {
      await repository.update((state) => applyCommand(state, { type: 'delete-site', id: 'first' }));
      edit(data.sites[0]);
      remote.payload.resources.push({ id: 'image', type: 'image/png', data: btoa('icon') });
    }
    server.replace(JSON.stringify(encodeBackup(remote)));
    await synchronize();
    expect((await repository.read()).data.sites.some((site) => site.id === 'first')).toBe(false);
    expect(server.read().payload.resources).toEqual([]);
    await synchronize();
    const { conflicts } = await loadSyncStatus();
    expect(conflicts).toMatchObject([
      { field: 'deletion', [side]: { title: 'Edited' }, assets: [{ id: 'image' }] },
    ]);
    await resolveSyncConflict(conflicts[0], side);
    await synchronize();
    expect(server.read().payload.data.sites.find((site) => site.id === 'first')?.title).toBe(
      'Edited',
    );
    expect(server.read().payload.data.tombstones).toEqual([]);
    expect(await (await repository.resource('image'))?.text()).toBe('icon');
  },
);

it('keeps independently saved copies of one URL in different folders', async () => {
  const server = webDav();
  await synchronize();
  const remote = server.read();
  const data = remote.payload.data;
  const groupId = data.groups[0].id;
  const site = { ...data.sites[0], url: 'https://both.example.test/' };
  await repository.update((state) => {
    applyCommand(state, { type: 'save-folder', groupId, name: 'Work', id: 'work' });
    state.data.sites.push({ ...site, id: 'copy-a', folderId: 'work' });
  });
  data.folders.push({
    id: 'home',
    name: 'Home',
    groupId,
    createdAt: 2,
    updatedAt: 2,
    order: 4,
    changeId: 'new',
  });
  data.sites.push({ ...site, id: 'copy-b', folderId: 'home' });
  server.replace(JSON.stringify(encodeBackup(remote)));
  await synchronize();
  expect(
    server
      .read()
      .payload.data.sites.filter((item) => item.url === site.url)
      .map((item) => item.folderId)
      .sort(),
  ).toEqual(['home', 'work']);
});

it('does not rewrite a remote-only change without a usable ETag', async () => {
  const server = webDav();
  await synchronize();
  const remote = server.read();
  remote.payload.settings.showClock = false;
  server.fetch.mockResolvedValueOnce(new Response(JSON.stringify(encodeBackup(remote))));
  await synchronize();
  expect((await repository.read()).settings.showClock).toBe(false);
  expect(server.fetch).toHaveBeenCalledTimes(3);
});

it('rejects unsupported remote data for all operations without changing either copy', async () => {
  const server = webDav();
  await synchronize();
  const file = encodeBackup(server.read());
  file.groups[0].sites[0].title = 'From old file';
  server.replace(
    JSON.stringify({
      ...file,
      coverage: 'all',
      groups: [...file.groups, { protection: 'password' }],
    }),
  );
  const before = await repository.read();
  for (const mode of ['auto', 'push', 'pull'] as const)
    await expect(synchronize(mode)).rejects.toThrow(
      'messages.theBackupFormatIsInvalidOrItsVersionIsUnsupported',
    );
  expect(await repository.read()).toEqual(before);
  expect(server.fetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});

it('retries temporary failures only when enabled and pauses on authorization errors until reconfigured', async () => {
  const server = webDav();
  const fail = (status: number) =>
    server.fetch.mockResolvedValueOnce(new Response(null, { status }));
  fail(503);
  await expect(synchronize()).rejects.toMatchObject({ code: 'network' });
  expect((await loadSyncStatus()).nextRetryAt).toBeUndefined();
  await saveSyncConfig({ ...config, automatic: true });
  fail(429);
  await expect(synchronizeAutomatically()).rejects.toMatchObject({ code: 'network' });
  expect((await loadSyncStatus()).retryCount).toBe(1);
  await synchronizeAutomatically();
  expect(server.fetch).toHaveBeenCalledTimes(2);
  fail(401);
  await expect(synchronize()).rejects.toMatchObject({ code: 'auth' });
  const status = await loadSyncStatus();
  expect(status.automaticPaused).toBe(true);
  expect(status.nextRetryAt).toBeUndefined();
  await synchronizeAutomatically();
  expect(server.fetch).toHaveBeenCalledTimes(3);
  await saveSyncConfig({
    connection: { ...config.connection, password: 'updated' },
    automatic: true,
  });
  await synchronizeAutomatically();
  expect((await loadSyncStatus()).lastSuccess).toBeTruthy();
});

it('replaces an unsupported connection on explicit save without sending credentials', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await browser.storage.local.set({
    'raytab-sync-config': { connection: { type: 'other', token: 'old' } },
  });
  await expect(loadSyncConfig()).rejects.toThrow('errors.invalidInput');
  await saveSyncConfig(config);
  expect((await browser.storage.local.get('raytab-sync-config'))['raytab-sync-config']).toEqual(
    config,
  );
  expect(fetch).not.toHaveBeenCalled();
});
