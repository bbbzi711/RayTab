import { expect, it } from 'vitest';
import { createInitialState, rayStateSchema } from '@/storage/model';
import { applyCommand } from '@/storage/operations';
import { createPopulatedState } from './helpers/sites';

it('creates and edits a site, rejects stale edits, and undoes only its matching deletion', () => {
  const state = createInitialState();
  const space = state.data;
  const save = {
    type: 'save-site',
    id: 'docs',
    groupId: state.local.activeGroup,
    folderId: null,
    site: {
      title: 'Docs',
      url: 'docs.test/Api?key=One#Intro',
      icon: { source: 'auto' },
      iconBackground: { mode: 'auto' },
    },
  } as const;
  applyCommand(state, save);
  const original = structuredClone(space.sites[0]);
  expect(original).toMatchObject({ id: 'docs', url: 'https://docs.test/Api?key=One#Intro' });
  const edit = { ...save, expected: original.updatedAt, site: { ...save.site, title: 'API' } };
  applyCommand(state, edit);
  expect(() => applyCommand(state, edit)).toThrow(
    'messages.thisItemChangedInAnotherPageCloseTheEditorAndTryAgain',
  );
  const edited = structuredClone(space.sites[0]);
  expect(edited).toMatchObject({ title: 'API', url: original.url, createdAt: original.createdAt });
  applyCommand(state, { type: 'delete-site', id: 'docs', deletionId: 'delete-docs' });
  expect(space.sites).toEqual([]);
  expect(space.tombstones).toMatchObject([{ entity: 'site', id: 'docs' }]);
  const restore = { order: edited.order, createdAt: edited.createdAt, deletionId: 'delete-docs' };
  expect(() =>
    applyCommand(state, { ...save, site: edited, restore: { ...restore, deletionId: 'stale' } }),
  ).toThrow();
  applyCommand(state, { ...save, site: edited, restore });
  expect(space.sites).toEqual([
    { ...edited, updatedAt: expect.any(Number), changeId: expect.any(String) },
  ]);
  expect(space.tombstones).toEqual([]);
});

it('reorders sites, merges them at the target position, then dissolves and restores the renamed folder', () => {
  const state = createPopulatedState();
  const { sites, folders } = state.data;
  const [first, second, third] = sites;
  const groupId = first.groupId;
  const ids = (folderId: string | null) =>
    sites
      .filter((site) => site.folderId === folderId)
      .sort((a, b) => a.order - b.order)
      .map((site) => site.id);
  applyCommand(state, {
    type: 'move-site',
    groupId,
    folderId: null,
    id: third.id,
    beforeId: first.id,
  });
  expect(ids(null)).toEqual([third.id, first.id, second.id]);
  const order = first.order;
  const merge = {
    type: 'create-folder-from-sites',
    targetSiteId: first.id,
    draggedSiteId: third.id,
    folderId: 'docs',
    name: 'Docs',
  } as const;
  const before = structuredClone(state);
  expect(() => applyCommand(state, { ...merge, draggedSiteId: first.id })).toThrow();
  expect(state).toEqual(before);
  applyCommand(state, merge);
  expect(folders).toMatchObject([{ id: 'docs', groupId, name: 'Docs', order }]);
  expect(state.local.selectedFolder[groupId]).toBe('docs');
  const siteIds = [first.id, third.id];
  expect(ids('docs')).toEqual(siteIds);
  const folder = { type: 'save-folder', id: 'docs', groupId, name: 'References' } as const;
  applyCommand(state, folder);
  expect(folders[0].name).toBe('References');
  const restore = { siteIds, order, createdAt: folders[0].createdAt, deletionId: 'dissolve' };
  applyCommand(state, {
    type: 'delete-folder',
    id: 'docs',
    siteIds,
    deletionId: restore.deletionId,
  });
  expect(state.data.folders).toEqual([]);
  expect(ids(null)).toEqual([...siteIds, second.id]);
  applyCommand(state, { ...folder, restore });
  expect(ids('docs')).toEqual(siteIds);
  expect(ids(null)).toEqual([second.id]);
  expect(state.data.folders).toMatchObject([
    { name: 'References', order: 0, createdAt: restore.createdAt },
  ]);
  expect(state.data.tombstones).toEqual([]);
  expect(rayStateSchema.safeParse(state).success).toBe(true);
});

it('renames and reorders groups and migrates folder children and root sites when deleting a group', () => {
  const state = createPopulatedState();
  const space = state.data;
  const home = state.local.activeGroup;
  const target = { type: 'save-group', id: 'target', name: 'Work' } as const;
  applyCommand(state, target);
  applyCommand(state, { ...target, name: 'Research' });
  applyCommand(state, { type: 'move-group', id: target.id, beforeId: home });
  expect([...space.groups].sort((a, b) => a.order - b.order).map((g) => g.name)).toEqual([
    'Research',
    '主页',
  ]);
  const [child] = space.sites;
  applyCommand(state, {
    type: 'save-folder',
    id: 'folder',
    groupId: home,
    name: 'Sources',
  });
  applyCommand(state, {
    type: 'move-site',
    id: child.id,
    groupId: home,
    folderId: 'folder',
  });
  const expected = space.sites.map(({ id, url, folderId }) => ({
    id,
    url,
    folderId,
    groupId: target.id,
  }));
  applyCommand(state, { type: 'delete-group', id: home, destinationGroupId: target.id });
  expect(space.groups.map((g) => g.id)).toEqual([target.id]);
  expect(state.local.activeGroup).toBe(target.id);
  expect(space.sites).toMatchObject(expected);
  expect(space.folders).toMatchObject([{ id: 'folder', groupId: target.id }]);
  expect(space.tombstones).toMatchObject([{ id: home, entity: 'group' }]);
});

it('appends imported sites in order and applies batched icons without clobbering concurrent edits', () => {
  const state = createPopulatedState();
  const groupId = state.local.activeGroup;
  const items = Array.from({ length: 1000 }, (_, i) => ({
    title: String(i),
    url: 'https://icons.test/' + i,
    folder: 'Docs',
    path: ['Docs'],
  }));
  applyCommand(state, { type: 'import-bookmarks', groupId, items });
  expect(state.data.folders).toMatchObject([{ name: 'Docs', order: 3 }]);
  const imported = state.data.sites.slice(3);
  expect(imported.map((site) => site.order)).toEqual(items.map((_, i) => i));
  const [first, second, third] = imported;
  first.icon = { source: 'resource', resourceId: 'manual' };
  second.url = 'https://changed.test/';
  third.iconBackground = { mode: 'color', color: '#123456' };
  const updates = new Map(
    imported.map((site) => [site.id, { origin: 'https://icons.test', resourceId: 'asset' }]),
  );
  applyCommand(state, { type: 'hydrate-icons', updates });
  expect(first.icon).toMatchObject({ resourceId: 'manual' });
  expect(second.icon).toEqual({ source: 'auto' });
  expect(third.icon).toMatchObject({ resourceId: 'asset' });
  expect(third.iconBackground).toEqual({ mode: 'color', color: '#123456' });
  expect(rayStateSchema.safeParse(state).success).toBe(true);
});
