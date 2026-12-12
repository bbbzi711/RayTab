import { expect, it } from 'vitest';
import { createBackup, encodeBackup, parseBackup, restoreBackup } from '@/features/data/backup';
import { createInitialState } from '@/storage/model';
import { applyCommand } from '@/storage/operations';
import { createRepository } from '@/storage/database';
import { createPopulatedState } from './helpers/sites';

it('round-trips normal navigation, preferences and referenced image bytes through a file and a reopened database', async () => {
  const source = createPopulatedState();
  const [site] = source.data.sites;
  const location = { groupId: site.groupId } as const;
  applyCommand(source, { type: 'save-folder', ...location, id: 'docs', name: 'Docs' });
  applyCommand(source, { type: 'move-site', ...location, id: site.id, folderId: 'docs' });
  source.settings.theme = 'dark';
  site.icon = { source: 'resource', resourceId: 'icon' };
  const bytes = new Uint8Array([0, 255, 17, 42]);
  const resources = new Map([['icon', new Blob([bytes], { type: 'image/png' })]]);
  const file = encodeBackup(await createBackup(source, resources));
  expect(file).toMatchObject({ format: 'raytab-backup', version: 4 });
  const parsed = await parseBackup(JSON.stringify(file));
  const name = crypto.randomUUID();
  let destination = createRepository(name);
  try {
    const restored = await restoreBackup(await destination.read(), parsed, 'replace');
    await destination.restore(restored.state, restored.resources);
    await destination.close();
    destination = createRepository(name);
    const snapshot = await destination.snapshot();
    expect(snapshot.state.data).toEqual(source.data);
    expect(snapshot.state.settings).toEqual(source.settings);
    expect(snapshot.state.settings.theme).toBe('dark');
    expect([...snapshot.resources.keys()]).toEqual(['icon']);
    expect(snapshot.resources.get('icon')?.type).toBe('image/png');
    expect(await snapshot.resources.get('icon')?.bytes()).toEqual(bytes);
  } finally {
    await destination.close();
  }
});

it('leaves the saved collection and its images intact when a replacement is missing an icon', async () => {
  const repository = createRepository(crypto.randomUUID());
  try {
    const saved = createPopulatedState();
    saved.data.sites[0].icon = { source: 'resource', resourceId: 'existing' };
    const bytes = new Blob(['original image'], { type: 'image/png' });
    await repository.restore(saved, new Map([['existing', bytes]]));
    const before = await repository.snapshot();
    const incoming = createPopulatedState();
    incoming.data.sites[0].title = 'Replacement';
    incoming.data.sites[0].icon = { source: 'resource', resourceId: 'missing' };
    await expect(repository.restore(incoming, new Map())).rejects.toThrow(
      'messages.anImageResourceIsMissingNoChangesWereSaved',
    );
    const after = await repository.snapshot();
    expect(after.state).toEqual(before.state);
    expect([...after.resources.keys()]).toEqual(['existing']);
    expect(await after.resources.get('existing')?.text()).toBe('original image');
  } finally {
    await repository.close();
  }
});

it('rejects other versions, extra sections, unsupported groups and broken references', async () => {
  const file = encodeBackup(await createBackup(createPopulatedState(), new Map()));
  const entry = file.groups[0];
  const site = entry.sites[0];
  for (const change of [
    { version: 2 },
    { version: 3 },
    { version: 5 },
    { coverage: 'all' },
    { groups: [{ ...entry, protection: 'password' }] },
    { groups: [{ ...entry, unknown: true }] },
    { preferences: undefined },
    { groups: [{ ...entry, sites: [{ ...site, groupId: 'missing' }] }] },
    { groups: [{ ...entry, sites: [{ ...site, iconBackground: { mode: 'transparent' } }] }] },
    { unrecognized: {} },
  ])
    expect(() => parseBackup({ ...file, ...change })).toThrow(
      'messages.theBackupFormatIsInvalidOrItsVersionIsUnsupported',
    );
});

it('round-trips an empty collection after removing the final group', async () => {
  const state = createInitialState();
  applyCommand(state, {
    type: 'remove-group',
    id: state.local.activeGroup,
    siteIds: [],
    folderIds: [],
  });
  const file = encodeBackup(await createBackup(state, new Map()));
  expect(file.groups).toEqual([]);
  expect(restoreBackup(createInitialState(), parseBackup(file), 'replace').state.data).toEqual(
    state.data,
  );
});

it('merges by edit and deletion time per record type without replacing device preferences or local images', async () => {
  const current = createPopulatedState();
  current.settings.theme = 'dark';
  current.settings.wallpaperId = 'local';
  current.data.sites[0].updatedAt = 30;
  current.data.tombstones.push({
    entity: 'site',
    id: 'fourth',
    deletedAt: 7,
    changeId: 'old-deletion',
  });
  const source = createPopulatedState();
  source.settings.wallpaperId = 'local';
  source.data.sites = [{ ...source.data.sites[0], id: 'fourth', updatedAt: 10 }];
  source.data.tombstones = [
    { entity: 'site', id: 'first', deletedAt: 20, changeId: 'old' },
    { entity: 'site', id: 'second', deletedAt: 1, changeId: 'tie' },
    { entity: 'folder', id: 'first', deletedAt: 40, changeId: 'new' },
  ];
  const incoming = await createBackup(source, new Map([['local', new Blob(['other'])]]));
  const merged = restoreBackup(current, incoming, 'merge');
  expect(merged.state.data.sites.map((site) => site.id)).toEqual(['first', 'third', 'fourth']);
  expect(merged.state.data.tombstones.map((item) => item.changeId)).toEqual(['tie', 'new']);
  expect(merged.state.settings).toEqual(current.settings);
  expect(merged.resources.has('local')).toBe(false);
  const replacement = restoreBackup(current, incoming, 'replace');
  expect(replacement.state.settings).toEqual(source.settings);
  expect(await replacement.resources.get('local')?.text()).toBe('other');
});
