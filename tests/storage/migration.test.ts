import { expect, it } from 'vitest';
import { openRayDatabase } from '@/storage/connection';
import { createRepository } from '@/storage/database';
import { applyCommand } from '@/storage/operations';
import { createPopulatedState } from '../helpers/sites';

it.each([5, 6])(
  'migrates a v%i database once, preserving the normal catalog and resource bytes',
  async (version) => {
    const state = createPopulatedState();
    const groupId = state.local.activeGroup;
    applyCommand(state, { type: 'save-folder', id: 'docs', name: 'Docs', groupId });
    applyCommand(state, { type: 'move-site', id: 'first', groupId, folderId: 'docs' });
    state.local.selectedFolder[groupId] = 'docs';
    state.data.sites[0].icon = { source: 'resource', resourceId: 'icon' };
    Object.assign(state.settings, { theme: 'dark', wallpaperId: 'wallpaper' });
    const group = { ...state.data.groups[0], hidden: true, manualIconFetchOnly: true };
    const legacy =
      version === 5
        ? {
            spaces: {
              normal: { ...state.data, groups: [group] },
              private: { groups: [{ id: 'retired' }] },
            },
            normalSettings: state.settings,
            encryptedGroupIndex: { labels: [{ id: 'retired' }] },
            privateSecurity: { protected: true, locked: true },
            privateSettingOverrides: { theme: 'light' },
            local: {
              activeSpace: 'private',
              activeGroup: { normal: groupId, private: 'retired' },
              selectedFolder: { normal: state.local.selectedFolder, private: {} },
              onboardingComplete: true,
            },
          }
        : {
            groups: [
              { storage: 'plain', group, folders: state.data.folders, sites: state.data.sites },
              { storage: 'plain', legacyPrivate: true, group: { id: 'legacy-private' } },
              { storage: 'vault', group: { id: 'retired' } },
            ],
            tombstones: [],
            settings: state.settings,
            passwordProtected: true,
            local: {
              groupId: 'retired',
              legacyPrivateSelection: true,
              folders: [{ groupId, folderId: 'docs' }],
            },
          };
    const name = crypto.randomUUID();
    const db = await openRayDatabase(name);
    await db.put('state', { ...legacy, schemaVersion: version, revision: 22 }, 'current');
    await db.put('resources', new Blob(['icon bytes']), 'icon');
    await db.put('resources', new Blob(['wallpaper bytes']), 'wallpaper');
    const repository = createRepository(name);
    try {
      const migrated = await repository.read();
      expect(migrated).toEqual({ ...state, revision: 23 });
      expect(await db.get('state', 'current')).toEqual(migrated);
      expect(await repository.read()).toEqual(migrated);
      const { resources } = await repository.snapshot();
      expect(await resources.get('icon')?.text()).toBe('icon bytes');
      expect(await resources.get('wallpaper')?.text()).toBe('wallpaper bytes');
    } finally {
      await repository.close();
      db.close();
    }
  },
);
