import { expect, it } from 'vitest';
import { openRayDatabase } from '@/storage/connection';
import { createRepository } from '@/storage/database';
import { createPopulatedState } from './helpers/sites';

it('reads v7 without rewriting it and preserves images across a partial update', async () => {
  const saved = createPopulatedState();
  saved.revision = 22;
  saved.data.sites[0].icon = { source: 'resource', resourceId: 'icon' };
  const name = crypto.randomUUID();
  const db = await openRayDatabase(name);
  await db.put('state', saved, 'current');
  await db.put('resources', new Blob(['original']), 'icon');
  let repository = createRepository(name);
  try {
    expect(await repository.read()).toEqual(saved);
    expect(await db.get('state', 'current')).toEqual(saved);
    await repository.update((state) => {
      state.settings.theme = 'dark';
    });
    await repository.close();
    repository = createRepository(name);
    const { state, resources } = await repository.snapshot();
    expect(state).toEqual({
      ...saved,
      settings: { ...saved.settings, theme: 'dark' },
      revision: 23,
    });
    expect(await resources.get('icon')?.text()).toBe('original');
  } finally {
    await repository.close();
    db.close();
  }
});

it.each([2, 3, 4, 5, 6, 8])(
  'refuses a v%i database without resetting records or pruning resources',
  async (schemaVersion) => {
    const name = crypto.randomUUID();
    const db = await openRayDatabase(name);
    const saved = { ...createPopulatedState(), schemaVersion };
    await db.put('state', saved, 'current');
    await db.put('resources', new Blob(['original']), 'image');
    const repository = createRepository(name);
    try {
      await expect(repository.read()).rejects.toThrow('errors.unsupportedLocalData');
      await expect(repository.restore(createPopulatedState(), new Map())).rejects.toThrow(
        'errors.unsupportedLocalData',
      );
      expect(await db.get('state', 'current')).toEqual(saved);
      expect(await (await db.get('resources', 'image'))?.text()).toBe('original');
    } finally {
      await repository.close();
      db.close();
    }
  },
);
