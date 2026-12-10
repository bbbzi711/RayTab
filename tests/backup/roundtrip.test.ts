import { expect, it } from 'vitest';
import { createBackup, encodeBackup, parseBackup, restoreBackup } from '@/features/backup/backup';
import { createInitialState } from '@/storage/model';
import { applyCommand } from '@/storage/operations';
import { createRepository } from '@/storage/database';
import { createPopulatedState } from '../helpers/sites';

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

it('upgrades v2 site colors and icon references while preserving the original URL and image', async () => {
  const { data: collection, settings: normalSettings } = createPopulatedState();
  const { icon, iconBackground, ...site } = collection.sites[0];
  const { iconRadius, ...settings } = normalSettings;
  const data = { ...collection, sites: [{ ...site, color: '#123456', iconId: 'legacy' }] };
  const normal = { data, settings, resources: [{ id: 'legacy', type: 'image/png', data: 'AP8=' }] };
  const file = {
    format: 'raytab-backup',
    version: 2,
    createdAt: '2024-01-01T00:00:00Z',
    spaces: { normal },
  };
  const restored = await restoreBackup(
    createInitialState(),
    await parseBackup(JSON.stringify(file)),
    'replace',
  );
  expect(restored.state.data.sites).toEqual([
    {
      ...site,
      icon: { source: 'resource', resourceId: 'legacy' },
      iconBackground: { mode: 'color', color: '#123456' },
    },
  ]);
  expect(restored.state.settings.iconRadius).toBe(24);
  expect(await restored.resources.get('legacy')?.bytes()).toEqual(new Uint8Array([0, 255]));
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

it.each([3, 4, 5])('imports only normal records from a mixed v%i backup', async (version) => {
  const source = createPopulatedState();
  const document = await createBackup(source, new Map());
  const ordinary = encodeBackup(document);
  const group = { ...source.data.groups[0], hidden: true, manualIconFetchOnly: true };
  const file =
    version === 3
      ? {
          ...ordinary,
          version,
          spaces: {
            normal: { ...document.payload, data: { ...source.data, groups: [group] } },
            private: { protected: true, envelope: { ciphertext: 'opaque' } },
          },
        }
      : {
          ...ordinary,
          version,
          coverage: 'all',
          groups: [
            { ...ordinary.groups[0], group },
            { protection: 'password', id: 'sealed' },
            { protection: 'none', legacyProfile: true, group: { id: 'private' } },
          ],
        };
  const restored = restoreBackup(createInitialState(), parseBackup(file), 'replace');
  expect(restored.state.data).toEqual(source.data);
  expect(restored.state.settings).toEqual(source.settings);
  expect(restored.resources.size).toBe(0);
});

it('ignores a private-only backup even in replace mode and rejects malformed normal records', async () => {
  const state = createPopulatedState();
  const ordinary = encodeBackup(await createBackup(state, new Map()));
  const retired = {
    ...ordinary,
    coverage: 'private',
    preferences: undefined,
    groups: [{ protection: 'password' }],
  };
  expect(restoreBackup(state, parseBackup(retired), 'replace').state).toEqual(state);
  const entry = ordinary.groups[0];
  const invalid = { ...entry, sites: [{ ...entry.sites[0], groupId: 'missing' }] };
  expect(() => parseBackup({ ...ordinary, groups: [invalid] })).toThrow();
});
