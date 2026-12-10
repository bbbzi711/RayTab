import { expect, it } from 'vitest';
import { createBackup, encodeBackup, parseBackup, restoreBackup } from '@/features/backup/backup';
import { createInitialState } from '@/storage/model';
import { applyCommand } from '@/storage/operations';
import { createRepository } from '@/storage/database';
import { createPopulatedState } from '../helpers/sites';

it('round-trips normal navigation, preferences and referenced image bytes through a file and a reopened database', async () => {
  const source = createPopulatedState();
  const [site] = source.spaces.normal.sites;
  const location = { spaceId: 'normal', groupId: site.groupId } as const;
  applyCommand(source, { type: 'save-folder', ...location, id: 'docs', name: 'Docs' });
  applyCommand(source, { type: 'move-site', ...location, id: site.id, folderId: 'docs' });
  source.normalSettings.theme = 'dark';
  site.icon = { source: 'resource', resourceId: 'icon' };
  const bytes = new Uint8Array([0, 255, 17, 42]);
  const resources = new Map([['icon', new Blob([bytes], { type: 'image/png' })]]);
  const file = encodeBackup(await createBackup(source, resources, 'normal'));
  expect(file).toMatchObject({ format: 'raytab-backup', version: 4 });
  const parsed = await parseBackup(JSON.stringify(file));
  const name = crypto.randomUUID();
  let destination = createRepository(name);
  try {
    const restored = await restoreBackup(await destination.read(), parsed, 'replace');
    await destination.restore(restored.state, restored.resources, { range: restored.range });
    await destination.close();
    destination = createRepository(name);
    const snapshot = await destination.snapshot('normal');
    expect(snapshot.state.spaces.normal).toEqual(source.spaces.normal);
    expect(snapshot.state.normalSettings).toEqual(source.normalSettings);
    expect(snapshot.state.normalSettings.theme).toBe('dark');
    expect([...snapshot.resources.keys()]).toEqual(['icon']);
    expect(snapshot.resources.get('icon')?.type).toBe('image/png');
    expect(await snapshot.resources.get('icon')?.bytes()).toEqual(bytes);
  } finally {
    await destination.close();
  }
});

it('upgrades v2 site colors and icon references while preserving the original URL and image', async () => {
  const { spaces, normalSettings } = createPopulatedState();
  const { icon, iconBackground, ...site } = spaces.normal.sites[0];
  const { iconRadius, ...settings } = normalSettings;
  const data = { ...spaces.normal, sites: [{ ...site, color: '#123456', iconId: 'legacy' }] };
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
  expect(restored.state.spaces.normal.sites).toEqual([
    {
      ...site,
      icon: { source: 'resource', resourceId: 'legacy' },
      iconBackground: { mode: 'color', color: '#123456' },
    },
  ]);
  expect(restored.state.normalSettings.iconRadius).toBe(24);
  expect(await restored.resources.get('legacy')?.bytes()).toEqual(new Uint8Array([0, 255]));
});

it('leaves the saved collection and its images intact when a replacement is missing an icon', async () => {
  const repository = createRepository(crypto.randomUUID());
  try {
    const saved = createPopulatedState();
    saved.spaces.normal.sites[0].icon = { source: 'resource', resourceId: 'existing' };
    const bytes = new Blob(['original image'], { type: 'image/png' });
    await repository.restore(saved, new Map([['existing', bytes]]));
    const before = await repository.snapshot('normal');
    const incoming = createPopulatedState();
    incoming.spaces.normal.sites[0].title = 'Replacement';
    incoming.spaces.normal.sites[0].icon = { source: 'resource', resourceId: 'missing' };
    await expect(repository.restore(incoming, new Map(), { range: 'normal' })).rejects.toThrow(
      'messages.anImageResourceIsMissingNoChangesWereSaved',
    );
    const after = await repository.snapshot('normal');
    expect(after.state).toEqual(before.state);
    expect([...after.resources.keys()]).toEqual(['existing']);
    expect(await after.resources.get('existing')?.text()).toBe('original image');
  } finally {
    await repository.close();
  }
});
