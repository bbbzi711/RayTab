import { createPopulatedState } from '../helpers/sites';
import { describe, expect, it } from 'vitest';
import { vectorArtwork, vectorImage } from '../helpers/images';
import {
  backupSummary,
  createBackup,
  encodeBackup,
  parseBackup,
  restoreBackup,
} from '../../src/features/backup/backup';
import { createInitialState } from '../../src/storage/model';
import { createRepository } from '../../src/storage/database';
import { applyCommand } from '../../src/storage/operations';

describe('versioned backup', () => {
  it('restores a password-wrapped legacy group as hidden and preserves its icon bytes', async () => {
    const state = createInitialState();
    state.spaces.private.sites.push({
      id: 'secret',
      groupId: state.spaces.private.groups[0].id,
      folderId: null,
      title: 'Secret',
      url: 'https://secret.example/',
      iconBackground: { mode: 'color', color: '#123456' },
      order: 0,
      createdAt: 1,
      updatedAt: 1,
      changeId: 'secret-change',
      icon: { source: 'resource', resourceId: 'secret-icon' },
    });
    const document = await createBackup(
      state,
      new Map([['secret-icon', vectorImage()]]),
      'all',
      'private-pass',
    );
    const file = JSON.stringify(encodeBackup(document));
    expect(file).not.toContain('secret.example');
    expect(file).not.toContain(Buffer.from(vectorArtwork).toString('base64'));
    expect(backupSummary(document)).toMatchObject({
      normal: { sites: state.spaces.normal.sites.length },
      private: { protected: true },
    });
    const empty = createInitialState();
    empty.spaces.private.sites = [];
    const parsed = await parseBackup(file);
    await expect(restoreBackup(empty, parsed, 'replace', 'wrong-pass')).rejects.toThrow(
      'messages.thePasswordIsIncorrectOrTheEncryptedDataIsDamaged',
    );
    const restored = await restoreBackup(empty, parsed, 'replace', 'private-pass');
    const groupId = state.spaces.private.groups[0].id;
    expect(restored.preserveGroupEncryption).toBe(false);
    expect(restored.state.spaces.normal.groups).toContainEqual(
      expect.objectContaining({ id: groupId, hidden: true }),
    );
    expect(restored.state.spaces.normal.sites).toContainEqual(
      expect.objectContaining({ id: 'secret', groupId, url: 'https://secret.example/' }),
    );
    expect(await restored.resources.get('secret-icon')?.text()).toBe(vectorArtwork);
    expect(restored.resources.get('secret-icon')?.type).toBe('image/svg+xml');
  });

  it('requires encryption when exporting a protected private space', async () => {
    const repo = createRepository(crypto.randomUUID());
    await repo.read();
    await repo.protectPrivate('vault-password');
    const locked = await repo.read();
    await expect(createBackup(locked, new Map(), 'all', 'backup-password')).rejects.toThrow(
      'messages.unlockThePrivateSpaceFirst',
    );
    const unlocked = await repo.unlockPrivate('vault-password');
    await expect(createBackup(unlocked, new Map(), 'all')).rejects.toThrow(
      'messages.enterTheBackupEncryptionPassword',
    );
    await repo.close();
  });

  it('snapshots only resources used by the selected space, including inherited wallpaper', async () => {
    const repo = createRepository(crypto.randomUUID());
    await repo.update(
      (state) => {
        state.spaces.normal.sites = createPopulatedState().spaces.normal.sites;
        state.normalSettings.wallpaperId = 'shared-wallpaper';
        state.spaces.normal.sites[0].icon = {
          source: 'auto',
          resourceId: 'normal-icon',
        };
      },
      new Map([
        ['shared-wallpaper', new Blob(['wallpaper'])],
        ['normal-icon', new Blob(['icon'])],
      ]),
    );
    const privateSnapshot = await repo.snapshot('private');
    expect([...privateSnapshot.resources.keys()]).toEqual(['shared-wallpaper']);
    const privateBackup = await createBackup(
      privateSnapshot.state,
      privateSnapshot.resources,
      'private',
    );
    expect(Object.keys(privateBackup.spaces)).toEqual(['private']);
    await repo.protectPrivate('vault-password');
    const normal = await repo.snapshot('normal');
    expect([...normal.resources.keys()].sort()).toEqual(['normal-icon', 'shared-wallpaper']);
    expect(
      Object.keys((await createBackup(normal.state, normal.resources, 'normal')).spaces),
    ).toEqual(['normal']);
    await expect(repo.snapshot('private')).rejects.toThrow(
      'messages.unlockThePrivateSpaceBeforeCreatingABackupThatIncludesIt',
    );
    await repo.close();
  });

  it('preserves local password protection when restoring a backup', async () => {
    const repo = createRepository(crypto.randomUUID());
    const incoming = await repo.read();
    incoming.privateSettingOverrides.showClock = false;
    await repo.protectPrivate('vault-password');
    await expect(repo.restore(incoming, new Map())).rejects.toThrow(
      'messages.unlockThePrivateSpaceFirst',
    );
    await repo.unlockPrivate('vault-password');
    await repo.restore(incoming, new Map());
    await repo.lockPrivate();
    expect((await repo.read()).privateSecurity).toEqual({ protected: true, locked: true });
    expect((await repo.unlockPrivate('vault-password')).privateSettingOverrides.showClock).toBe(
      false,
    );
    await repo.close();
  });

  it('rejects corrupt, future and wrong-password backups without mutating input', async () => {
    const state = createInitialState();
    const before = structuredClone(state);
    await expect(parseBackup('{oops')).rejects.toThrow('messages.theBackupFileIsNotValidJson');
    await expect(parseBackup({ format: 'raytab-backup', version: 99 })).rejects.toThrow(
      'messages.theBackupFormatIsInvalidOrItsVersionIsUnsupported',
    );
    const document = await createBackup(state, new Map(), 'private', 'private-pass');
    await expect(restoreBackup(state, document, 'replace', 'wrong-pass')).rejects.toThrow(
      'messages.thePasswordIsIncorrectOrTheEncryptedDataIsDamaged',
    );
    expect(state).toEqual(before);
  });

  it('restores folders, settings and all icon types with exactly their referenced image bytes', async () => {
    const source = createRepository(crypto.randomUUID());
    const name = crypto.randomUUID();
    let destination = createRepository(name);
    const sites = createPopulatedState().spaces.normal.sites;
    sites[0].icon = { source: 'auto', resourceId: 'cached' };
    sites[1].icon = { source: 'resource', resourceId: 'uploaded' };
    sites[2].icon = { source: 'text', text: 'Ray中' };
    const resources = new Map([
      ['cached', new Blob(['cached bytes'], { type: 'image/png' })],
      ['uploaded', new Blob(['uploaded bytes'], { type: 'image/webp' })],
    ]);
    try {
      await source.update((state) => {
        state.spaces.normal.sites = sites;
        applyCommand(state, {
          type: 'settings',
          spaceId: 'normal',
          patch: { theme: 'dark', showClock: false },
        });
        applyCommand(state, {
          type: 'save-folder',
          spaceId: 'normal',
          id: 'backup-folder',
          groupId: sites[0].groupId,
          name: 'Saved links',
        });
        applyCommand(state, {
          type: 'move-site',
          spaceId: 'normal',
          id: sites[0].id,
          groupId: sites[0].groupId,
          folderId: 'backup-folder',
        });
      }, resources);
      const snapshot = await source.snapshot();
      const backup = await createBackup(snapshot.state, snapshot.resources, 'all');
      const wire = JSON.stringify(encodeBackup(backup));
      const restored = await restoreBackup(
        await destination.read(),
        await parseBackup(wire),
        'replace',
      );
      await destination.restore(restored.state, restored.resources);
      await destination.close();
      destination = createRepository(name);
      const reopened = await destination.snapshot();
      expect(reopened.state.spaces).toEqual(snapshot.state.spaces);
      expect(reopened.state.normalSettings).toEqual(snapshot.state.normalSettings);
      expect([...restored.resources.keys()].sort()).toEqual(['cached', 'uploaded']);
      expect([...reopened.resources.keys()].sort()).toEqual(['cached', 'uploaded']);
      for (const [id, original] of resources) {
        expect(reopened.resources.get(id)?.type).toBe(original.type);
        expect(await reopened.resources.get(id)?.arrayBuffer()).toEqual(
          await original.arrayBuffer(),
        );
      }
    } finally {
      await source.close();
      await destination.close();
    }
  });

  it.each(['auto', 'resource'] as const)(
    'rolls back a restore when a referenced %s resource is missing',
    async (source) => {
      const repo = createRepository(crypto.randomUUID());
      const before = await repo.read();
      const invalid = structuredClone(before);
      invalid.spaces.normal.sites = createPopulatedState().spaces.normal.sites;
      invalid.spaces.normal.sites[0].icon = {
        source,
        resourceId: 'missing-icon',
      };

      await expect(repo.restore(invalid, new Map())).rejects.toThrow(
        'messages.anImageResourceIsMissingNoChangesWereSaved',
      );
      expect(await repo.read()).toEqual(before);
      await repo.close();
    },
  );

  it.each([
    { kind: 'ordinary', spaceId: 'normal', destinationId: 'normal' },
    { kind: 'encrypted', spaceId: 'private', destinationId: 'private' },
    { kind: 'legacy hidden', spaceId: 'private', destinationId: 'normal' },
  ] as const)(
    'preserves concurrent additions from a deleted $kind group through restore, reload and repeated merge',
    async ({ spaceId, destinationId, kind }) => {
      const initial = createInitialState();
      const groupId = initial.spaces[spaceId].groups[0].id;
      applyCommand(initial, { type: 'save-group', spaceId, id: 'target', name: 'Target' });
      const encrypted = kind === 'encrypted';
      if (encrypted) {
        initial.privateSecurity = { protected: true, locked: false };
        for (const group of initial.spaces.private.groups) group.hidden = false;
      }
      const local = structuredClone(initial);
      const incoming = structuredClone(initial);
      applyCommand(local, {
        type: 'delete-group',
        spaceId,
        id: groupId,
        destinationGroupId: 'target',
      });
      applyCommand(incoming, {
        type: 'save-folder',
        spaceId,
        id: 'incoming-folder',
        groupId,
        name: 'Incoming folder',
      });
      applyCommand(incoming, {
        type: 'save-site',
        spaceId,
        id: 'incoming-site',
        groupId,
        folderId: 'incoming-folder',
        site: {
          title: 'Incoming site',
          url: 'https://incoming.example/',
          icon: { source: 'resource', resourceId: 'incoming-icon' },
          iconBackground: { mode: 'auto' },
        },
      });
      const password = spaceId === 'private' ? 'backup-password' : undefined;
      const backup = await createBackup(
        incoming,
        new Map([['incoming-icon', new Blob(['saved image'], { type: 'image/webp' })]]),
        spaceId,
        password,
      );
      const parsed = await parseBackup(JSON.stringify(encodeBackup(backup)));
      const restored = await restoreBackup(local, parsed, 'merge', password);
      const recovery = restored.recoveries[destinationId]!;
      expect(recovery).toMatchObject({ sites: 1, folders: 1, createdGroup: true });
      const recovered = restored.state.spaces[destinationId];
      const expectedUrls = [
        ...(spaceId !== destinationId ? local.spaces.normal.sites : []),
        ...incoming.spaces[spaceId].sites,
      ]
        .map((site) => site.url)
        .sort();
      expect(recovered.sites.map((site) => site.url).sort()).toEqual(expectedUrls);
      expect(recovered.groups.some((group) => group.id === groupId)).toBe(false);
      expect(recovered.folders.find((folder) => folder.id === 'incoming-folder')?.groupId).toBe(
        recovery.groupId,
      );
      expect(recovered.sites.find((site) => site.id === 'incoming-site')).toMatchObject({
        groupId: recovery.groupId,
        folderId: 'incoming-folder',
      });
      expect(restored.preserveGroupEncryption).toBe(encrypted);

      const name = crypto.randomUUID();
      const destination = createRepository(name);
      try {
        await destination.restore(local, new Map(), encrypted ? { protectWith: password } : {});
        if (encrypted) await destination.unlockPrivate(password!);
        await destination.restore(restored.state, restored.resources, { range: restored.range });
      } finally {
        await destination.close();
      }
      const reopened = createRepository(name);
      try {
        const onDisk = await reopened.read();
        if (encrypted) {
          expect(onDisk.privateSecurity.locked).toBe(true);
          expect(await reopened.resource('incoming-icon')).toBeUndefined();
        }
        const saved = encrypted ? await reopened.unlockPrivate(password!) : onDisk;
        expect(saved.spaces[destinationId]).toEqual(recovered);
        expect(await (await reopened.resource('incoming-icon'))?.text()).toBe('saved image');
        const repeated = await restoreBackup(saved, parsed, 'merge', password);
        expect(repeated.state.spaces[destinationId]).toEqual(saved.spaces[destinationId]);
        expect(repeated.recoveries).toEqual({});
      } finally {
        await reopened.close();
      }

      const replaced = await restoreBackup(local, parsed, 'replace', password);
      if (spaceId === destinationId) {
        expect(replaced.state.spaces[destinationId]).toEqual(incoming.spaces[spaceId]);
      } else {
        expect(replaced.state.spaces.normal.sites).toEqual([
          ...local.spaces.normal.sites,
          ...incoming.spaces.private.sites,
        ]);
        expect(replaced.state.spaces.normal.groups).toContainEqual(
          expect.objectContaining({ id: groupId, hidden: true }),
        );
      }
      expect(replaced.recoveries).toEqual({});
    },
  );

  it('retains newly added websites at group root when merging a backup of a dissolved folder', async () => {
    const initial = createInitialState();
    const groupId = initial.local.activeGroup.normal;
    applyCommand(initial, {
      type: 'save-folder',
      spaceId: 'normal',
      id: 'folder',
      groupId,
      name: 'Folder',
    });
    const local = structuredClone(initial);
    const incoming = structuredClone(initial);
    applyCommand(local, { type: 'delete-folder', spaceId: 'normal', id: 'folder' });
    applyCommand(incoming, {
      type: 'save-site',
      spaceId: 'normal',
      id: 'incoming-site',
      groupId,
      folderId: 'folder',
      site: {
        title: 'Incoming site',
        url: 'https://incoming.example/',
        icon: { source: 'auto' },
        iconBackground: { mode: 'auto' },
      },
    });
    const backup = await createBackup(incoming, new Map(), 'normal');
    const restored = await restoreBackup(local, backup, 'merge');
    expect(restored.state.spaces.normal.folders).toEqual([]);
    expect(
      restored.state.spaces.normal.sites.find((site) => site.id === 'incoming-site'),
    ).toMatchObject({ groupId, folderId: null });
    expect(restored.recoveries).toEqual({});
  });
});
