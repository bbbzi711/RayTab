import { AppError } from '@/lib/errors';
import {
  byOrder,
  containerItems,
  normalizeUrl,
  emptyGroup,
  defaultSiteIcon,
  defaultSiteIconBackground,
  siteSchema,
  type GroupIconName,
  type RayState,
  type Site,
  type SpaceData,
  type SpaceSettings,
} from './model';
import type { BookmarkCandidate } from '@/features/data/bookmarks';
export type SiteInput = Pick<Site, 'title' | 'url' | 'icon' | 'iconBackground'>;
type Destination = { groupId: string; folderId: string | null };
type UndoDeletion = Pick<Site, 'order' | 'createdAt'> & { deletionId: string };
export type Command =
  | { type: 'set-home-mode'; mode: RayState['local']['homeMode'] }
  | { type: 'select-group'; groupId: string }
  | { type: 'move-group'; id: string; beforeId?: string }
  | { type: 'select-folder'; groupId: string; folderId: string | null }
  | {
      type: 'save-group';
      id: string;
      name: string;
      icon?: GroupIconName;
      expected?: number;
    }
  | {
      type: 'delete-group';
      id: string;
      destinationGroupId: string;
    }
  | { type: 'remove-group'; id: string; siteIds: string[]; folderIds: string[] }
  | {
      type: 'save-folder';
      restore?: UndoDeletion & { siteIds: string[] };
      id: string;
      groupId: string;
      name: string;
      expected?: number;
    }
  | {
      type: 'create-folder-from-sites';
      folderId: string;
      name: string;
      targetSiteId: string;
      draggedSiteId: string;
    }
  | {
      type: 'delete-folder';
      id: string;
      expected?: number;
      deletionId?: string;
      siteIds?: string[];
    }
  | ({
      type: 'save-site';
      restore?: UndoDeletion;
      id: string;
      site: SiteInput;
      expected?: number;
    } & Destination)
  | { type: 'delete-site'; id: string; expected?: number; deletionId?: string }
  | { type: 'delete-sites'; ids: string[] }
  | ({ type: 'move-sites'; ids: string[] } & Destination)
  | ({ type: 'move-site'; id: string; beforeId?: string } & Destination)
  | {
      type: 'move-folder';
      id: string;
      groupId: string;
      beforeId?: string;
    }
  | { type: 'settings'; patch: Partial<SpaceSettings> }
  | {
      type: 'hydrate-icons';
      updates: Map<
        string,
        { origin: string; resourceId: string; iconBackground?: Site['iconBackground'] }
      >;
    }
  | { type: 'import-bookmarks'; groupId: string; items: BookmarkCandidate[] };

function nextOrder(items: { order: number }[]) {
  return items.reduce((next, item) => Math.max(next, item.order + 1), 0);
}
function changed(current = 0) {
  return { updatedAt: Math.max(Date.now(), current + 1), changeId: crypto.randomUUID() };
}
function reorder(
  items: { id: string; order: number; updatedAt: number }[],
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
    Object.assign(item, changed(item.updatedAt));
  });
}
function ensureExpected(item: { updatedAt: number } | undefined, expected?: number) {
  if (expected !== undefined && (!item || item.updatedAt !== expected))
    throw new AppError('messages.thisItemChangedInAnotherPageCloseTheEditorAndTryAgain');
}
function destination(space: SpaceData, target: Destination) {
  if (target.groupId === emptyGroup.id || !space.groups.some((item) => item.id === target.groupId))
    throw new AppError('messages.theDestinationGroupDoesNotExist');
  if (
    target.folderId !== null &&
    !space.folders.some((item) => item.id === target.folderId && item.groupId === target.groupId)
  )
    throw new AppError('messages.theDestinationFolderDoesNotExist');
}
const at = (item: Site, target: Destination) =>
  item.groupId === target.groupId && item.folderId === target.folderId;

function checkBefore(space: SpaceData, target: Destination, beforeId?: string) {
  if (beforeId && !containerItems(space, target).some((item) => item.id === beforeId))
    throw new AppError('messages.theSortTargetIsNotInTheDestination');
}

export function applyCommand(state: RayState, command: Command) {
  if (command.type === 'set-home-mode') {
    state.local.homeMode = command.mode;
    return;
  }
  const space = state.data;
  const tombstone = (entity: 'group' | 'folder' | 'site', id: string, deletionId?: string) => {
    const { updatedAt, changeId } = changed();
    space.tombstones.push({ id, entity, deletedAt: updatedAt, changeId: deletionId ?? changeId });
  };
  if (command.type === 'select-group') {
    destination(space, { groupId: command.groupId, folderId: null });
    state.local.activeGroup = command.groupId;
    state.local.selectedFolder = {};
    return;
  }
  if (command.type === 'select-folder') {
    destination(space, command);
    state.local.selectedFolder[command.groupId] = command.folderId;
    return;
  }
  if (command.type === 'settings') {
    Object.assign(state.settings, command.patch);
    return;
  }
  if (command.type === 'move-group') {
    reorder(space.groups, command.id, command.beforeId);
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
        order: nextOrder(
          command.type === 'save-group'
            ? space.groups
            : containerItems(space, { groupId: command.groupId, folderId: null }),
        ),
        createdAt: Date.now(),
        ...changed(deletedAt),
      };
      if (command.type === 'save-group') {
        space.groups = space.groups.filter((group) => group.id !== emptyGroup.id);
        space.groups.push(record);
        if (state.local.activeGroup === emptyGroup.id) state.local.activeGroup = record.id;
      } else {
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
    if (!space.groups.length) space.groups.push({ ...emptyGroup });
    if (state.local.activeGroup === command.id) state.local.activeGroup = space.groups[0].id;
    delete state.local.selectedFolder[command.id];
    return;
  }
  if (command.type === 'delete-group') {
    if (space.groups.length === 1) throw new AppError('messages.keepAtLeastOneGroup');
    if (command.id === command.destinationGroupId)
      throw new AppError('messages.chooseAnotherGroupToReceiveTheContents');
    destination(space, { groupId: command.id, folderId: null });
    destination(space, { groupId: command.destinationGroupId, folderId: null });
    for (const item of containerItems(space, { groupId: command.id, folderId: null }).sort(byOrder))
      applyCommand(
        state,
        'folderId' in item
          ? {
              type: 'move-site',
              id: item.id,
              groupId: command.destinationGroupId,
              folderId: null,
            }
          : {
              type: 'move-folder',
              id: item.id,
              groupId: command.destinationGroupId,
            },
      );
    space.groups = space.groups.filter((item) => item.id !== command.id);
    tombstone('group', command.id);
    if (state.local.activeGroup === command.id)
      state.local.activeGroup = command.destinationGroupId;
    delete state.local.selectedFolder[command.id];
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
    state.local.selectedFolder[target.groupId] = folderId;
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
        id: site.id,
        groupId: folder.groupId,
        folderId: null,
        beforeId: folder.id,
      });
    space.folders = space.folders.filter((item) => item.id !== folder.id);
    if (state.local.selectedFolder[folder.groupId] === folder.id)
      state.local.selectedFolder[folder.groupId] = null;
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
        order: command.restore?.order ?? nextOrder(containerItems(space, command)),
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
    destination(space, command);
    if (ids.some((id) => !space.sites.some((item) => item.id === id)))
      throw new AppError('messages.theSiteDoesNotExist');
    for (const id of space.sites
      .filter((item) => ids.includes(item.id))
      .sort(byOrder)
      .map((item) => item.id))
      applyCommand(state, {
        type: 'move-site',
        id,
        groupId: command.groupId,
        folderId: command.folderId,
      });
    return;
  }
  if (command.type === 'move-site') {
    destination(space, command);
    const item = space.sites.find((entry) => entry.id === command.id);
    if (!item) throw new AppError('messages.theSiteDoesNotExist');
    if (command.beforeId === command.id && at(item, command)) return;
    checkBefore(space, command, command.beforeId);
    Object.assign(item, {
      groupId: command.groupId,
      folderId: command.folderId,
      ...changed(item.updatedAt),
    });
    reorder(containerItems(space, command), item.id, command.beforeId);
    return;
  }
  if (command.type === 'move-folder') {
    const item = space.folders.find((entry) => entry.id === command.id);
    if (!item) throw new AppError('messages.theFolderDoesNotExist');
    destination(space, { groupId: command.groupId, folderId: null });
    if (command.beforeId === command.id && item.groupId === command.groupId) return;
    checkBefore(space, { groupId: command.groupId, folderId: null }, command.beforeId);
    if (state.local.selectedFolder[item.groupId] === item.id && item.groupId !== command.groupId)
      state.local.selectedFolder[item.groupId] = null;
    Object.assign(item, { groupId: command.groupId, ...changed(item.updatedAt) });
    for (const site of space.sites.filter((entry) => entry.folderId === item.id)) {
      Object.assign(site, { groupId: command.groupId, ...changed(site.updatedAt) });
    }
    reorder(
      containerItems(space, { groupId: command.groupId, folderId: null }),
      item.id,
      command.beforeId,
    );
    return;
  }
  if (command.type === 'hydrate-icons') {
    for (const site of space.sites) {
      const update = command.updates.get(site.id);
      if (
        !update ||
        site.icon.source !== 'auto' ||
        site.icon.resourceId ||
        new URL(site.url).origin !== update.origin
      )
        continue;
      site.icon = { ...site.icon, resourceId: update.resourceId };
      if (site.iconBackground.mode === 'auto' && update.iconBackground)
        site.iconBackground = update.iconBackground;
      Object.assign(site, changed(site.updatedAt));
    }
    return;
  }
  const { groupId } = command;
  destination(space, { groupId, folderId: null });
  const folders = new Map<string, string>();
  const orders = new Map<string | null, number>();
  const track = (id: string | null, order: number) =>
    orders.set(id, Math.max(orders.get(id) ?? 0, order + 1));
  for (const folder of space.folders) {
    if (folder.groupId !== groupId) continue;
    if (!folders.has(folder.name)) folders.set(folder.name, folder.id);
    track(null, folder.order);
  }
  for (const site of space.sites) if (site.groupId === groupId) track(site.folderId, site.order);
  const append = (id: string | null) => {
    const order = orders.get(id) ?? 0;
    orders.set(id, order + 1);
    return order;
  };
  for (const candidate of command.items) {
    const name = candidate.folder?.trim().slice(0, 80);
    let folderId = (name && folders.get(name)) || null;
    if (name && !folderId) {
      folderId = crypto.randomUUID();
      folders.set(name, folderId);
      space.folders.push({
        id: folderId,
        groupId,
        name,
        order: append(null),
        createdAt: Date.now(),
        ...changed(),
      });
    }
    const url = normalizeUrl(candidate.url);
    space.sites.push({
      id: crypto.randomUUID(),
      groupId,
      folderId,
      title: candidate.title.trim().slice(0, 80) || new URL(url).hostname.slice(0, 80),
      url,
      icon: { ...defaultSiteIcon },
      iconBackground: { ...defaultSiteIconBackground },
      order: append(folderId),
      createdAt: Date.now(),
      ...changed(),
    });
  }
}
