import { describe, expect, it } from 'vitest';
import {
  createInitialState,
  rayStateSchema,
  siteSchema,
  type RayState,
} from '../../src/storage/model';
import { applyCommand } from '../../src/storage/operations';
import {
  applyConflictValue,
  createSyncConflict,
  mergeSettings,
  mergeSpaceData,
  reconcileMergeConflicts,
} from '../../src/sync/core/merge';

function addSite(state: RayState, id: string, groupId: string, folderId: string | null = null) {
  applyCommand(state, {
    type: 'save-site',
    spaceId: 'normal',
    id,
    groupId,
    folderId,
    site: {
      title: id,
      url: `https://${id}.example/`,
      icon: { source: 'auto' },
      iconBackground: { mode: 'auto' },
    },
  });
}

function stateWithSites() {
  const state = createInitialState();
  const groupId = state.local.activeGroup.normal;
  addSite(state, 'first', groupId);
  addSite(state, 'second', groupId);
  return state;
}

function concurrentGroupAdditions() {
  const initial = stateWithSites();
  const groupId = initial.local.activeGroup.normal;
  applyCommand(initial, { type: 'save-group', spaceId: 'normal', id: 'target', name: 'Target' });
  const local = structuredClone(initial);
  const remote = structuredClone(initial);
  applyCommand(local, {
    type: 'delete-group',
    spaceId: 'normal',
    id: groupId,
    destinationGroupId: 'target',
  });
  addSite(remote, 'remote-root', groupId);
  applyCommand(remote, {
    type: 'save-folder',
    spaceId: 'normal',
    id: 'remote-folder',
    groupId,
    name: 'Remote folder',
  });
  addSite(remote, 'remote-child', groupId, 'remote-folder');
  return {
    initial,
    local,
    remote,
    merged: mergeSpaceData(initial.spaces.normal, local.spaces.normal, remote.spaces.normal),
  };
}

describe('three-way sync merge', () => {
  it('keeps independent settings and only restores the chosen preference after a collision', () => {
    const state = createInitialState();
    const base = state.normalSettings;
    const local = { ...base, theme: 'dark' as const, showClock: false };
    const remote = { ...base, theme: 'light' as const, openInNewTab: false };
    const { settings, conflicts } = mergeSettings(base, local, remote);
    expect(settings).toMatchObject({ theme: 'light', showClock: false, openInNewTab: false });
    expect(conflicts).toEqual([
      expect.objectContaining({
        field: 'theme',
        applied: 'remote',
        local: 'dark',
        remote: 'light',
      }),
    ]);
    state.normalSettings = { ...settings, showClock: true };
    applyConflictValue(state, 'normal', conflicts[0], conflicts[0].local);
    expect(state.normalSettings).toMatchObject({
      theme: 'dark',
      showClock: true,
      openInNewTab: false,
    });
  });

  it('keeps the selected search engine and its configuration together when recovering settings', () => {
    const state = createInitialState();
    const base = state.normalSettings;
    const local = { ...base, searchEngine: 'baidu' };
    const remote = {
      ...base,
      searchEngine: 'bing',
      searchEngines: base.searchEngines.filter((engine) => engine.id !== 'baidu'),
    };
    const { settings, conflicts } = mergeSettings(base, local, remote);
    state.normalSettings = settings;
    expect(rayStateSchema.safeParse(state).success).toBe(true);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].field).toBe('searchEngines');
    applyConflictValue(state, 'normal', conflicts[0], conflicts[0].local);
    expect(state.normalSettings.searchEngine).toBe('baidu');
    expect(rayStateSchema.safeParse(state).success).toBe(true);
  });

  it('retains missing optional settings through JSON storage and respects private overrides', () => {
    const state = createInitialState();
    const { settings, conflicts } = mergeSettings(undefined, state.normalSettings, {
      ...state.normalSettings,
      wallpaperId: 'remote-wallpaper',
    });
    expect(settings.wallpaperId).toBe('remote-wallpaper');
    const conflict = JSON.parse(JSON.stringify(conflicts[0]));
    expect(conflict).toMatchObject({ field: 'wallpaperId', local: null });
    state.privateSettingOverrides = { wallpaperId: 'remote-wallpaper', showClock: false };
    applyConflictValue(state, 'private', conflict, conflict.local);
    expect(state.privateSettingOverrides.wallpaperId).toBeUndefined();
    expect(state.privateSettingOverrides.showClock).toBe(false);
  });

  it('combines independent edits and reports same-field conflicts', () => {
    const base = stateWithSites().spaces.normal;
    const local = structuredClone(base);
    const remote = structuredClone(base);
    local.sites[0].title = 'Local title';
    local.sites[0].updatedAt++;
    remote.sites[1].title = 'Remote title';
    remote.sites[1].updatedAt++;
    let merged = mergeSpaceData(base, local, remote);
    expect(merged.data.sites[0].title).toBe('Local title');
    expect(merged.data.sites[1].title).toBe('Remote title');
    expect(merged.conflicts).toHaveLength(0);
    remote.sites[0].title = 'Remote conflict';
    remote.sites[0].updatedAt++;
    merged = mergeSpaceData(base, local, remote);
    expect(merged.conflicts).toContainEqual(
      expect.objectContaining({
        entity: 'site',
        id: local.sites[0].id,
        field: 'title',
        applied: 'remote',
        local: 'Local title',
        remote: 'Remote conflict',
      }),
    );
    expect(merged.data.sites[0].title).toBe('Remote conflict');
  });

  it('propagates deletions instead of reviving removed records', () => {
    const initial = stateWithSites();
    const base = structuredClone(initial.spaces.normal);
    applyCommand(initial, { type: 'delete-site', spaceId: 'normal', id: base.sites[0].id });
    const merged = mergeSpaceData(base, initial.spaces.normal, structuredClone(base));
    expect(merged.data.sites.some((item) => item.id === base.sites[0].id)).toBe(false);
  });

  it('merges location atomically instead of mixing a group with an unrelated folder', () => {
    const initial = stateWithSites();
    const groupId = initial.local.activeGroup.normal;
    applyCommand(initial, { type: 'save-group', spaceId: 'normal', id: 'target', name: 'Target' });
    applyCommand(initial, {
      type: 'save-folder',
      spaceId: 'normal',
      id: 'folder',
      groupId,
      name: 'Folder',
    });
    const base = structuredClone(initial.spaces.normal);
    const local = structuredClone(initial);
    const remote = structuredClone(initial);
    const id = base.sites[0].id;
    applyCommand(local, {
      type: 'move-site',
      spaceId: 'normal',
      id,
      groupId: 'target',
      folderId: null,
    });
    applyCommand(remote, { type: 'move-site', spaceId: 'normal', id, groupId, folderId: 'folder' });
    const merged = mergeSpaceData(base, local.spaces.normal, remote.spaces.normal);
    expect(merged.data.sites.find((item) => item.id === id)).toMatchObject({
      groupId,
      folderId: 'folder',
      order: 0,
    });
    expect(merged.conflicts).toContainEqual(
      expect.objectContaining({
        id,
        field: 'location',
        applied: 'remote',
        local: { groupId: 'target', folderId: null, order: 0 },
        remote: { groupId, folderId: 'folder', order: 0 },
      }),
    );
    expect(
      merged.conflicts.some((item) =>
        ['groupId', 'folderId', 'order', 'changeId', 'updatedAt'].includes(item.field),
      ),
    ).toBe(false);
  });

  it('keeps concurrent websites and folders visible after their group is deleted elsewhere', () => {
    const { initial, remote, merged } = concurrentGroupAdditions();
    const recovery = merged.recovery!;
    expect(recovery).toMatchObject({ sites: 2, folders: 1, createdGroup: true });
    expect(merged.data.sites.map((site) => site.url).sort()).toEqual(
      remote.spaces.normal.sites.map((site) => site.url).sort(),
    );
    expect(
      merged.data.sites
        .filter((site) => initial.spaces.normal.sites.some((known) => known.id === site.id))
        .every((site) => site.groupId === 'target'),
    ).toBe(true);
    expect(merged.data.groups.at(-1)?.id).toBe(recovery.groupId);
    expect(merged.data.folders.find((folder) => folder.id === 'remote-folder')?.groupId).toBe(
      recovery.groupId,
    );
    expect(merged.data.sites.find((site) => site.id === 'remote-child')).toMatchObject({
      groupId: recovery.groupId,
      folderId: 'remote-folder',
    });
    expect(merged.data.sites.find((site) => site.id === 'remote-root')).toMatchObject({
      groupId: recovery.groupId,
      folderId: null,
    });
    expect(merged.conflicts).toEqual([]);
  });

  it('preserves websites when devices each delete the other remaining group', () => {
    const initial = stateWithSites();
    const groupId = initial.local.activeGroup.normal;
    applyCommand(initial, { type: 'save-group', spaceId: 'normal', id: 'target', name: 'Target' });
    const local = structuredClone(initial);
    const remote = structuredClone(initial);
    applyCommand(local, {
      type: 'delete-group',
      spaceId: 'normal',
      id: groupId,
      destinationGroupId: 'target',
    });
    applyCommand(remote, {
      type: 'delete-group',
      spaceId: 'normal',
      id: 'target',
      destinationGroupId: groupId,
    });
    const merged = mergeSpaceData(initial.spaces.normal, local.spaces.normal, remote.spaces.normal);
    expect(merged.data.groups).toHaveLength(1);
    expect(merged.recovery).toMatchObject({
      sites: initial.spaces.normal.sites.length,
      createdGroup: true,
    });
    expect(merged.data.sites.every((site) => site.groupId === merged.data.groups[0].id)).toBe(true);
    expect(merged.data.sites.map((site) => site.url)).toEqual(
      initial.spaces.normal.sites.map((site) => site.url),
    );
    const repeated = mergeSpaceData(merged.data, merged.data, merged.data);
    expect(repeated.data).toEqual(merged.data);
    expect(repeated.recovery).toBeUndefined();
  });

  it('reuses a renamed recovery group and appends newly recovered roots after saved contents', () => {
    const { local: initial, merged: previous } = concurrentGroupAdditions();
    initial.spaces.normal = previous.data;
    const recoveryId = previous.recovery!.groupId;
    applyCommand(initial, {
      type: 'save-group',
      spaceId: 'normal',
      id: recoveryId,
      name: 'Personal archive',
    });
    const local = structuredClone(initial);
    const remote = structuredClone(initial);
    applyCommand(local, {
      type: 'delete-group',
      spaceId: 'normal',
      id: 'target',
      destinationGroupId: recoveryId,
    });
    addSite(remote, 'another-addition', 'target');
    const merged = mergeSpaceData(initial.spaces.normal, local.spaces.normal, remote.spaces.normal);
    expect(merged.data.groups).toEqual([
      expect.objectContaining({ id: recoveryId, name: 'Personal archive' }),
    ]);
    expect(merged.recovery).toEqual({
      groupId: recoveryId,
      sites: 1,
      folders: 0,
      createdGroup: false,
    });
    const recovered = merged.data.sites.find((site) => site.id === 'another-addition')!;
    const otherRoots = [
      ...merged.data.folders,
      ...merged.data.sites.filter((site) => site.folderId === null && site.id !== recovered.id),
    ];
    expect(recovered.order).toBeGreaterThan(Math.max(...otherRoots.map((item) => item.order)));
  });

  it('recreates a dissolved recovery group once and clears its obsolete deletion marker', () => {
    const { local: initial, merged: previous } = concurrentGroupAdditions();
    initial.spaces.normal = previous.data;
    const recoveryId = previous.recovery!.groupId;
    const local = structuredClone(initial);
    const remote = structuredClone(initial);
    applyCommand(local, {
      type: 'delete-group',
      spaceId: 'normal',
      id: recoveryId,
      destinationGroupId: 'target',
    });
    addSite(remote, 'late-one', recoveryId);
    addSite(remote, 'late-two', recoveryId);
    const merged = mergeSpaceData(initial.spaces.normal, local.spaces.normal, remote.spaces.normal);
    expect(merged.recovery).toEqual({
      groupId: recoveryId,
      sites: 2,
      folders: 0,
      createdGroup: true,
    });
    expect(merged.data.sites).toHaveLength(initial.spaces.normal.sites.length + 2);
    expect(
      merged.data.sites
        .filter((site) => site.groupId === recoveryId)
        .map((site) => site.order)
        .sort(),
    ).toEqual([0, 1]);
    expect(merged.data.tombstones).not.toContainEqual(
      expect.objectContaining({ entity: 'group', id: recoveryId }),
    );
    const repeated = mergeSpaceData(merged.data, merged.data, merged.data);
    expect(repeated.data).toEqual(merged.data);
    expect(repeated.recovery).toBeUndefined();
  });

  it('keeps both new and previously saved location choices applicable after a group is deleted', () => {
    const initial = stateWithSites();
    const groupId = initial.local.activeGroup.normal;
    const id = initial.spaces.normal.sites[0].id;
    applyCommand(initial, { type: 'save-group', spaceId: 'normal', id: 'target', name: 'Target' });
    const local = structuredClone(initial);
    const remote = structuredClone(initial);
    applyCommand(local, {
      type: 'delete-group',
      spaceId: 'normal',
      id: groupId,
      destinationGroupId: 'target',
    });
    applyCommand(remote, { type: 'move-site', spaceId: 'normal', id, groupId, folderId: null });
    const merged = mergeSpaceData(initial.spaces.normal, local.spaces.normal, remote.spaces.normal);
    const savedConflict = createSyncConflict({
      entity: 'site',
      id,
      field: 'location',
      local: { groupId, folderId: null, order: 0 },
      remote: { groupId, folderId: null, order: 4 },
    });
    const previous = reconcileMergeConflicts(local.spaces.normal, [savedConflict]);
    for (const result of [merged, previous]) {
      const conflict = result.conflicts.find(
        (item) => item.id === id && item.field === 'location',
      )!;
      const current = result.data.sites.find((site) => site.id === id)!;
      expect(conflict[conflict.applied ?? 'local']).toEqual({
        groupId: current.groupId,
        folderId: current.folderId,
        order: current.order,
      });
      const destination = siteSchema
        .pick({ groupId: true, folderId: true, order: true })
        .parse(conflict.remote);
      const resolved = structuredClone(local);
      resolved.spaces.normal = result.data;
      applyCommand(resolved, {
        type: 'move-site',
        spaceId: 'normal',
        id,
        groupId: destination.groupId,
        folderId: destination.folderId,
      });
      expect(rayStateSchema.safeParse(resolved).success).toBe(true);
      expect(resolved.spaces.normal.sites.find((site) => site.id === id)?.groupId).toBe(
        result.recovery?.groupId,
      );
    }
    expect(savedConflict.local).toEqual({ groupId, folderId: null, order: 0 });
  });

  it('drops obsolete conflicts after the conflicting website has been explicitly deleted', () => {
    const state = stateWithSites();
    const id = state.spaces.normal.sites[0].id;
    const conflict = createSyncConflict({
      entity: 'site',
      id,
      field: 'title',
      local: 'Local',
      remote: 'Remote',
    });
    applyCommand(state, { type: 'delete-site', spaceId: 'normal', id });
    expect(reconcileMergeConflicts(state.spaces.normal, [conflict]).conflicts).toEqual([]);
  });

  it('keeps a whole-record remote choice usable when its original group has been deleted', () => {
    const initial = stateWithSites();
    const groupId = initial.local.activeGroup.normal;
    applyCommand(initial, { type: 'save-group', spaceId: 'normal', id: 'target', name: 'Target' });
    const local = structuredClone(initial);
    const remote = structuredClone(initial);
    applyCommand(local, {
      type: 'delete-group',
      spaceId: 'normal',
      id: groupId,
      destinationGroupId: 'target',
    });
    addSite(local, 'shared-site', 'target');
    addSite(remote, 'shared-site', groupId);
    remote.spaces.normal.sites.find((site) => site.id === 'shared-site')!.title = 'Remote content';
    const merged = mergeSpaceData(undefined, local.spaces.normal, remote.spaces.normal);
    const conflict = merged.conflicts.find(
      (item) => item.id === 'shared-site' && item.field === '*',
    )!;
    expect(conflict.remote).toEqual(merged.data.sites.find((site) => site.id === 'shared-site'));
    expect(conflict.remote).toMatchObject({
      title: 'Remote content',
      groupId: merged.recovery?.groupId,
    });
    expect(conflict.local).toMatchObject({ title: 'shared-site', groupId: 'target' });
    const restored = structuredClone(local);
    restored.spaces.normal = merged.data;
    const target = restored.spaces.normal.sites.find((item) => item.id === 'shared-site')!;
    target.url = 'https://later.example/';
    applyConflictValue(restored, 'normal', conflict, conflict.local);
    expect(rayStateSchema.safeParse(restored).success).toBe(true);
    expect(restored.spaces.normal.sites.find((item) => item.id === 'shared-site')).toMatchObject({
      title: 'shared-site',
      groupId: 'target',
      url: 'https://later.example/',
    });
  });
});
