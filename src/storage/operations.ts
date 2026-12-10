import { AppError } from '@/lib/errors';
import {
  normalizeUrl,
  defaultSiteIcon,
  defaultSiteIconBackground,
  siteSchema,
  type GroupIconName,
  type RayState,
  type Site,
  type SpaceData,
  type SpaceId,
  type SpaceSettings,
} from './model';
import type { BookmarkCandidate } from '@/features/import/bookmarks';
import {
  ensureSpaceGroup,
  isPlaceholderGroup,
  isUserGroup,
  listGroupTabs,
  transferGroup,
} from './group-privacy';

export type SiteInput = Pick<Site, 'title' | 'url' | 'icon' | 'iconBackground'>;
type TransferDestination = { destinationSpaceId?: SpaceId };
type Destination = { groupId: string; folderId: string | null };
type UndoDeletion = Pick<Site, 'order' | 'createdAt'> & { deletionId: string };
export type Command =
  | { type: 'switch-space'; spaceId: SpaceId; groupId?: string }
  | { type: 'set-home-mode'; mode: RayState['local']['homeMode'] }
  | { type: 'complete-onboarding' }
  | { type: 'select-group'; spaceId: SpaceId; groupId: string }
  | { type: 'set-group-hidden'; spaceId: SpaceId; groupId: string; hidden: boolean }
  | { type: 'set-group-encrypted'; spaceId: SpaceId; groupId: string; encrypted: boolean }
  | { type: 'move-group'; spaceId: SpaceId; id: string; beforeId?: string }
  | { type: 'select-folder'; spaceId: SpaceId; groupId: string; folderId: string | null }
  | {
      type: 'save-group';
      spaceId: SpaceId;
      id: string;
      name: string;
      icon?: GroupIconName;
      expected?: number;
    }
  | ({
      type: 'delete-group';
      spaceId: SpaceId;
      id: string;
      destinationGroupId: string;
    } & TransferDestination)
  | { type: 'remove-group'; spaceId: SpaceId; id: string; siteIds: string[]; folderIds: string[] }
  | {
      type: 'save-folder';
      restore?: UndoDeletion & { siteIds: string[] };
      spaceId: SpaceId;
      id: string;
      groupId: string;
      name: string;
      expected?: number;
    }
  | {
      type: 'create-folder-from-sites';
      spaceId: SpaceId;
      folderId: string;
      name: string;
      targetSiteId: string;
      draggedSiteId: string;
    }
  | {
      type: 'delete-folder';
      spaceId: SpaceId;
      id: string;
      expected?: number;
      deletionId?: string;
      siteIds?: string[];
    }
  | ({
      type: 'save-site';
      restore?: UndoDeletion;
      spaceId: SpaceId;
      id: string;
      site: SiteInput;
      expected?: number;
    } & Destination)
  | { type: 'delete-site'; spaceId: SpaceId; id: string; expected?: number; deletionId?: string }
  | { type: 'delete-sites'; spaceId: SpaceId; ids: string[] }
  | ({ type: 'move-sites'; spaceId: SpaceId; ids: string[] } & Destination & TransferDestination)
  | ({ type: 'move-site'; spaceId: SpaceId; id: string; beforeId?: string } & Destination &
      TransferDestination)
  | ({
      type: 'move-folder';
      spaceId: SpaceId;
      id: string;
      groupId: string;
      beforeId?: string;
    } & TransferDestination)
  | { type: 'settings'; spaceId: SpaceId; patch: Partial<SpaceSettings> }
  | { type: 'reset-private-setting'; keys: (keyof SpaceSettings)[] }
  | { type: 'import-bookmarks'; spaceId: SpaceId; groupId: string; items: BookmarkCandidate[] };

const byOrder = (a: { order: number; id: string }, b: { order: number; id: string }) =>
  a.order - b.order || a.id.localeCompare(b.id);
function changed(current = 0) {
  return { updatedAt: Math.max(Date.now(), current + 1), changeId: crypto.randomUUID() };
}
function reorder(
  items: { id: string; order: number; updatedAt?: number }[],
  movingId: string,
  beforeId?: string,
) {
  const ordered = [...items].sort(byOrder);
  const moving = ordered.find((item) => item.id === movingId);
  if (!moving) throw new AppError('messages.theItemToMoveDoesNotExist');
  if (beforeId === movingId) return;
  const rest = ordered.filter((item) => item.id !== movingId);
  const index = beforeId ? rest.findIndex((item) => item.id === beforeId) : -1;
  if (beforeId && index < 0) throw new AppError('messages.theSortTargetIsNotInTheDestination');
  rest.splice(index < 0 ? rest.length : index, 0, moving);
  rest.forEach((item, order) => {
    if (item.order === order) return;
    item.order = order;
    if (item.updatedAt !== undefined) Object.assign(item, changed(item.updatedAt));
  });
}
function ensureExpected(item: { updatedAt: number } | undefined, expected?: number) {
  if (expected !== undefined && (!item || item.updatedAt !== expected))
    throw new AppError('messages.thisItemChangedInAnotherPageCloseTheEditorAndTryAgain');
}
function destination(space: SpaceData, target: Destination) {
  if (
    isPlaceholderGroup(target.groupId) ||
    !space.groups.some((item) => item.id === target.groupId)
  )
    throw new AppError('messages.theDestinationGroupDoesNotExist');
  if (
    target.folderId !== null &&
    !space.folders.some((item) => item.id === target.folderId && item.groupId === target.groupId)
  )
    throw new AppError('messages.theDestinationFolderDoesNotExist');
}
const at = (item: Site, target: Destination) =>
  item.groupId === target.groupId && item.folderId === target.folderId;

function containerItems(space: SpaceData, target: Destination) {
  return [
    ...space.sites.filter((item) => at(item, target)),
    ...(target.folderId === null
      ? space.folders.filter((item) => item.groupId === target.groupId)
      : []),
  ];
}
function checkBefore(space: SpaceData, target: Destination, beforeId?: string) {
  if (beforeId && !containerItems(space, target).some((item) => item.id === beforeId))
    throw new AppError('messages.theSortTargetIsNotInTheDestination');
}

// The two compatibility partitions share stable IDs. The source deletion lets an
// offline peer retire its old copy on the next sync.
function transferNavigationRecord(
  source: SpaceData,
  target: SpaceData,
  ...record: ['site', Site] | ['folder', SpaceData['folders'][number]]
) {
  const [entity, item] = record;
  if (
    target.sites.some((entry) => entry.id === item.id) ||
    target.folders.some((entry) => entry.id === item.id)
  )
    throw new AppError('navigation.encryptedGroupConflict');
  if (entity === 'site') {
    source.sites = source.sites.filter((site) => site.id !== item.id);
    target.sites.push(item);
  } else {
    source.folders = source.folders.filter((folder) => folder.id !== item.id);
    target.folders.push(item);
  }
  source.tombstones = source.tombstones.filter(
    (entry) => entry.entity !== entity || entry.id !== item.id,
  );
  source.tombstones.push({
    entity,
    id: item.id,
    deletedAt: item.updatedAt,
    changeId: item.changeId,
  });
  target.tombstones = target.tombstones.filter(
    (entry) => entry.entity !== entity || entry.id !== item.id,
  );
}

export function applyCommand(state: RayState, command: Command) {
  if (command.type === 'complete-onboarding') {
    state.local.onboardingComplete = true;
    return;
  }
  if (command.type === 'switch-space') {
    if (command.spaceId === 'private' && state.privateSecurity.locked)
      throw new AppError('messages.unlockThePrivateSpaceFirst');
    if (command.groupId !== undefined)
      applyCommand(state, {
        type: 'select-group',
        spaceId: command.spaceId,
        groupId: command.groupId,
      });
    state.local.activeSpace = command.spaceId;
    return;
  }
  if (command.type === 'set-home-mode') {
    state.local.homeMode = command.mode;
    return;
  }
  if (command.type === 'reset-private-setting') {
    if (state.privateSecurity.locked) throw new AppError('messages.unlockThePrivateSpaceFirst');
    for (const key of command.keys) delete state.privateSettingOverrides[key];
    if (command.keys.includes('searchEngines')) delete state.privateSettingOverrides.searchEngine;
    return;
  }
  const space = state.spaces[command.spaceId];
  const targetSpaceId =
    ('destinationSpaceId' in command && command.destinationSpaceId) || command.spaceId;
  if (
    state.privateSecurity.locked &&
    (command.spaceId === 'private' || targetSpaceId === 'private')
  )
    throw new AppError('messages.unlockThePrivateSpaceFirst');
  const targetSpace = state.spaces[targetSpaceId];
  if (command.type === 'set-group-hidden') {
    const group = space.groups.find((item) => item.id === command.groupId);
    if (!group) throw new AppError('messages.theDestinationGroupDoesNotExist');
    Object.assign(group, { hidden: command.hidden, ...changed(group.updatedAt) });
    return;
  }
  if (command.type === 'set-group-encrypted') {
    if (!state.privateSecurity.protected || state.privateSecurity.locked)
      throw new AppError('messages.unlockThePrivateSpaceFirst');
    const destinationId = command.encrypted ? 'private' : 'normal';
    if (command.spaceId !== destinationId) transferGroup(state, command, destinationId);
    return;
  }
  const tombstone = (entity: 'group' | 'folder' | 'site', id: string, deletionId?: string) => {
    const { updatedAt, changeId } = changed();
    space.tombstones.push({ id, entity, deletedAt: updatedAt, changeId: deletionId ?? changeId });
  };
  if (command.type === 'select-group') {
    destination(space, { groupId: command.groupId, folderId: null });
    state.local.activeGroup[command.spaceId] = command.groupId;
    state.local.selectedFolder[command.spaceId] = {};
    return;
  }
  if (command.type === 'select-folder') {
    destination(space, command);
    state.local.selectedFolder[command.spaceId][command.groupId] = command.folderId;
    return;
  }
  if (command.type === 'settings') {
    Object.assign(
      command.spaceId === 'normal' ? state.normalSettings : state.privateSettingOverrides,
      command.patch,
    );
    return;
  }
  if (command.type === 'move-group') {
    const ordinaryGroups = state.spaces.normal.groups.filter((item) =>
      isUserGroup(state, 'normal', item),
    );
    const protectedGroups = state.privateSecurity.locked
      ? (state.encryptedGroupIndex?.labels ?? [])
      : state.spaces.private.groups.filter((item) => isUserGroup(state, 'private', item));
    reorder([...ordinaryGroups, ...protectedGroups], command.id, command.beforeId);
    return;
  }
  let deletedAt: number | undefined;
  // Consume only the deletion that produced this undo action.
  if ((command.type === 'save-site' || command.type === 'save-folder') && command.restore) {
    const entity = command.type === 'save-site' ? 'site' : 'folder';
    const deleted = space.tombstones.find(
      (entry) =>
        entry.entity === entity &&
        entry.id === command.id &&
        entry.changeId === command.restore!.deletionId,
    );
    const records = entity === 'site' ? space.sites : space.folders;
    if (!deleted || records.some((item) => item.id === command.id))
      throw new AppError('messages.thisItemChangedInAnotherPageCloseTheEditorAndTryAgain');
    deletedAt = deleted.deletedAt;
    space.tombstones = space.tombstones.filter((entry) => entry !== deleted);
  }
  if (command.type === 'save-group' || command.type === 'save-folder') {
    const list = command.type === 'save-group' ? space.groups : space.folders;
    const item = list.find((entry) => entry.id === command.id);
    ensureExpected(item, command.expected);
    const name = command.name.trim();
    if (!name) throw new AppError('messages.enterAName');
    if (command.type === 'save-folder') {
      destination(space, { groupId: command.groupId, folderId: null });
      if (item && 'groupId' in item && item.groupId !== command.groupId)
        throw new AppError('messages.thisFolderMovedToAnotherGroupReopenItToContinue');
    }
    const icon = command.type === 'save-group' && command.icon ? { icon: command.icon } : {};
    if (item) Object.assign(item, { name, ...icon, ...changed(item.updatedAt) });
    else {
      const record = {
        id: command.id,
        name,
        ...icon,
        order:
          Math.max(
            -1,
            ...(command.type === 'save-group'
              ? listGroupTabs(state)
              : containerItems(space, { groupId: command.groupId, folderId: null })
            ).map((item) => item.order),
          ) + 1,
        createdAt: Date.now(),
        ...changed(deletedAt),
      };
      if (command.type === 'save-group') space.groups.push(record);
      else {
        const folder = { ...record, groupId: command.groupId };
        space.folders.push(folder);
        if (command.restore) {
          const { siteIds, createdAt, order } = command.restore;
          folder.createdAt = createdAt;
          const members = new Set(siteIds);
          const root = { groupId: folder.groupId, folderId: null };
          const remaining = containerItems(space, root)
            .filter((item) => item.id !== folder.id)
            .sort(byOrder);
          const before =
            remaining.find((item) => members.has(item.id)) ??
            remaining.find((item) => item.order >= order);
          reorder([...remaining, folder], folder.id, before?.id);
          applyCommand(state, {
            type: 'move-sites',
            spaceId: command.spaceId,
            ...root,
            folderId: folder.id,
            ids: space.sites
              .filter((site) => members.has(site.id) && at(site, root))
              .map((site) => site.id),
          });
        }
      }
    }
    return;
  }
  if (command.type === 'remove-group') {
    destination(space, { groupId: command.id, folderId: null });
    const sites = space.sites.filter((site) => site.groupId === command.id);
    const folders = space.folders.filter((folder) => folder.groupId === command.id);
    const expectedSites = new Set(command.siteIds);
    const expectedFolders = new Set(command.folderIds);
    if (
      sites.length !== expectedSites.size ||
      folders.length !== expectedFolders.size ||
      sites.some((site) => !expectedSites.has(site.id)) ||
      folders.some((folder) => !expectedFolders.has(folder.id))
    )
      throw new AppError('navigation.groupContentsChanged');
    for (const site of sites) tombstone('site', site.id);
    for (const folder of folders) tombstone('folder', folder.id);
    space.sites = space.sites.filter((site) => site.groupId !== command.id);
    space.folders = space.folders.filter((folder) => folder.groupId !== command.id);
    space.groups = space.groups.filter((group) => group.id !== command.id);
    tombstone('group', command.id);
    const fallback = ensureSpaceGroup(state, command.spaceId);
    if (state.local.activeGroup[command.spaceId] === command.id)
      state.local.activeGroup[command.spaceId] = fallback.id;
    if (
      command.spaceId === 'private' &&
      state.local.activeSpace === 'private' &&
      !isUserGroup(state, 'private', fallback)
    )
      state.local.activeSpace = 'normal';
    delete state.local.selectedFolder[command.spaceId][command.id];
    return;
  }
  if (command.type === 'delete-group') {
    if (space === targetSpace && space.groups.length === 1)
      throw new AppError('messages.keepAtLeastOneGroup');
    if (command.id === command.destinationGroupId)
      throw new AppError('messages.chooseAnotherGroupToReceiveTheContents');
    destination(space, { groupId: command.id, folderId: null });
    destination(targetSpace, { groupId: command.destinationGroupId, folderId: null });
    for (const item of containerItems(space, { groupId: command.id, folderId: null }).sort(byOrder))
      applyCommand(
        state,
        'folderId' in item
          ? {
              type: 'move-site',
              spaceId: command.spaceId,
              id: item.id,
              destinationSpaceId: targetSpaceId,
              groupId: command.destinationGroupId,
              folderId: null,
            }
          : {
              type: 'move-folder',
              spaceId: command.spaceId,
              id: item.id,
              destinationSpaceId: targetSpaceId,
              groupId: command.destinationGroupId,
            },
      );
    space.groups = space.groups.filter((item) => item.id !== command.id);
    tombstone('group', command.id);
    if (state.local.activeGroup[command.spaceId] === command.id) {
      state.local.activeGroup[command.spaceId] =
        space === targetSpace
          ? command.destinationGroupId
          : ensureSpaceGroup(state, command.spaceId).id;
      if (state.local.activeSpace === command.spaceId) {
        state.local.activeSpace = targetSpaceId;
        state.local.activeGroup[targetSpaceId] = command.destinationGroupId;
      }
    }
    delete state.local.selectedFolder[command.spaceId][command.id];
    return;
  }
  if (command.type === 'create-folder-from-sites') {
    const { folderId, targetSiteId, draggedSiteId } = command;
    const target = space.sites.find((site) => site.id === targetSiteId);
    const dragged = space.sites.find((site) => site.id === draggedSiteId);
    if (!target || !dragged) throw new AppError('messages.theSiteDoesNotExist');
    if (
      target === dragged ||
      target.groupId !== dragged.groupId ||
      target.folderId !== null ||
      dragged.folderId !== null ||
      [...space.folders, ...space.sites].some((item) => item.id === folderId)
    )
      throw new AppError('navigation.mergeSitesChanged');
    const name = command.name.trim();
    if (!name) throw new AppError('messages.enterAName');
    destination(space, target);
    space.folders.push({
      id: folderId,
      name,
      groupId: target.groupId,
      order: target.order,
      createdAt: Date.now(),
      ...changed(),
    });
    [target, dragged].forEach((site, order) =>
      Object.assign(site, { folderId, order, ...changed(site.updatedAt) }),
    );
    state.local.selectedFolder[command.spaceId][target.groupId] = folderId;
    return;
  }
  if (command.type === 'delete-folder') {
    const folder = space.folders.find((item) => item.id === command.id);
    if (!folder) throw new AppError('messages.theFolderDoesNotExist');
    ensureExpected(folder, command.expected);
    const children = space.sites.filter((item) => item.folderId === folder.id).sort(byOrder);
    if (
      command.siteIds &&
      (children.length !== command.siteIds.length ||
        children.some((site, index) => site.id !== command.siteIds![index]))
    )
      throw new AppError('messages.thisItemChangedInAnotherPageCloseTheEditorAndTryAgain');
    for (const site of children)
      applyCommand(state, {
        type: 'move-site',
        spaceId: command.spaceId,
        id: site.id,
        groupId: folder.groupId,
        folderId: null,
        beforeId: folder.id,
      });
    space.folders = space.folders.filter((item) => item.id !== folder.id);
    if (state.local.selectedFolder[command.spaceId][folder.groupId] === folder.id)
      state.local.selectedFolder[command.spaceId][folder.groupId] = null;
    tombstone('folder', folder.id, command.deletionId);
    return;
  }
  if (command.type === 'save-site') {
    destination(space, command);
    const item = space.sites.find((entry) => entry.id === command.id);
    ensureExpected(item, command.expected);
    const title = command.site.title.trim();
    if (!title) throw new AppError('messages.enterAName');
    const value = {
      ...siteSchema.pick({ title: true, url: true, icon: true, iconBackground: true }).parse({
        ...command.site,
        title,
        url: normalizeUrl(command.site.url),
      }),
      groupId: command.groupId,
      folderId: command.folderId,
    };
    if (item) {
      const moved = !at(item, command);
      Object.assign(item, value, changed(item.updatedAt));
      if (moved) reorder(containerItems(space, command), item.id);
    } else
      space.sites.push({
        id: command.id,
        ...value,
        order:
          command.restore?.order ??
          Math.max(-1, ...containerItems(space, command).map((entry) => entry.order)) + 1,
        createdAt: command.restore?.createdAt ?? Date.now(),
        ...changed(deletedAt),
      });
    return;
  }
  if (command.type === 'delete-site' || command.type === 'delete-sites') {
    if (command.type === 'delete-site')
      ensureExpected(
        space.sites.find((item) => item.id === command.id),
        command.expected,
      );
    const ids = new Set(command.type === 'delete-site' ? [command.id] : command.ids);
    if ([...ids].some((id) => !space.sites.some((item) => item.id === id)))
      throw new AppError('messages.theSiteDoesNotExist');
    space.sites = space.sites.filter((item) => !ids.has(item.id));
    ids.forEach((id) =>
      tombstone('site', id, command.type === 'delete-site' ? command.deletionId : undefined),
    );
    return;
  }
  if (command.type === 'move-sites') {
    const ids = [...new Set(command.ids)];
    destination(targetSpace, command);
    if (ids.some((id) => !space.sites.some((item) => item.id === id)))
      throw new AppError('messages.theSiteDoesNotExist');
    for (const id of space.sites
      .filter((item) => ids.includes(item.id))
      .sort(byOrder)
      .map((item) => item.id))
      applyCommand(state, {
        type: 'move-site',
        spaceId: command.spaceId,
        id,
        destinationSpaceId: targetSpaceId,
        groupId: command.groupId,
        folderId: command.folderId,
      });
    return;
  }
  if (command.type === 'move-site') {
    destination(targetSpace, command);
    const item = space.sites.find((entry) => entry.id === command.id);
    if (!item) throw new AppError('messages.theSiteDoesNotExist');
    if (command.beforeId === command.id && at(item, command)) return;
    checkBefore(targetSpace, command, command.beforeId);
    Object.assign(item, {
      groupId: command.groupId,
      folderId: command.folderId,
      ...changed(item.updatedAt),
    });
    if (space !== targetSpace) transferNavigationRecord(space, targetSpace, 'site', item);
    reorder(containerItems(targetSpace, command), item.id, command.beforeId);
    return;
  }
  if (command.type === 'move-folder') {
    const item = space.folders.find((entry) => entry.id === command.id);
    if (!item) throw new AppError('messages.theFolderDoesNotExist');
    destination(targetSpace, { groupId: command.groupId, folderId: null });
    if (command.beforeId === command.id && item.groupId === command.groupId) return;
    checkBefore(targetSpace, { groupId: command.groupId, folderId: null }, command.beforeId);
    if (
      state.local.selectedFolder[command.spaceId][item.groupId] === item.id &&
      item.groupId !== command.groupId
    )
      state.local.selectedFolder[command.spaceId][item.groupId] = null;
    Object.assign(item, { groupId: command.groupId, ...changed(item.updatedAt) });
    if (space !== targetSpace) transferNavigationRecord(space, targetSpace, 'folder', item);
    for (const site of space.sites.filter((entry) => entry.folderId === item.id)) {
      Object.assign(site, { groupId: command.groupId, ...changed(site.updatedAt) });
      if (space !== targetSpace) transferNavigationRecord(space, targetSpace, 'site', site);
    }
    reorder(
      containerItems(targetSpace, { groupId: command.groupId, folderId: null }),
      item.id,
      command.beforeId,
    );
    return;
  }
  destination(space, { groupId: command.groupId, folderId: null });
  for (const candidate of command.items) {
    let folderId: string | null = null;
    const folderName = candidate.folder?.trim().slice(0, 80);
    if (folderName) {
      let folder = space.folders.find(
        (item) => item.groupId === command.groupId && item.name === folderName,
      );
      if (!folder) {
        folder = {
          id: crypto.randomUUID(),
          groupId: command.groupId,
          name: folderName,
          order:
            Math.max(
              -1,
              ...containerItems(space, { groupId: command.groupId, folderId: null }).map(
                (item) => item.order,
              ),
            ) + 1,
          createdAt: Date.now(),
          ...changed(),
        };
        space.folders.push(folder);
      }
      folderId = folder.id;
    }
    applyCommand(state, {
      type: 'save-site',
      spaceId: command.spaceId,
      id: crypto.randomUUID(),
      groupId: command.groupId,
      folderId,
      site: {
        title: candidate.title.slice(0, 80),
        url: candidate.url,
        icon: { ...defaultSiteIcon },
        iconBackground: { ...defaultSiteIconBackground },
      },
    });
  }
}
