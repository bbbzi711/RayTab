import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Copy, Folder as FolderIcon, FolderMinus, Pencil, FolderInput, Trash2 } from 'lucide-react';
import { AppError, errorMessage } from '@/lib/errors';
import { repository } from '@/storage/repository';
import { useRayTabStore } from '@/storage/store';
import { byOrder, type Site, type Folder, type Group } from '@/storage/model';
import type { Command } from '@/storage/operations';
import type { NavigationAction } from './NavigationMenu';
import { iconForGroup } from './group-icons';

export function useNavigationActions(
  groupTabs: Group[],
  openEditor: (site: Site) => void,
  renameFolder: (folder: Folder) => void,
) {
  const { t } = useTranslation();
  const dispatch = useRayTabStore((store) => store.dispatch);
  const space = useRayTabStore((store) => store.state?.data)!;
  const run = useCallback(
    async (command: Command) => {
      try {
        await dispatch(command);
        return true;
      } catch (err) {
        toast.error(errorMessage(err));
        return false;
      }
    },
    [dispatch],
  );

  const move = async (command: Command) => {
    if (await run(command)) toast.success(t('navigation.moved'));
  };

  function moveMenu(item: Site | Folder): NavigationAction {
    const site = 'folderId' in item ? item : undefined;
    const children = groupTabs.flatMap((group) => {
      const target = (folder?: Folder): NavigationAction => {
        const folderId = folder?.id ?? null;
        const current = item.groupId === group.id && (!site || site.folderId === folderId);
        return {
          id: folder ? `folder:${folder.id}` : `group:${group.id}`,
          label: folder?.name ?? group.name,
          icon: folder ? FolderIcon : iconForGroup(group, groupTabs[0]),
          indent: Boolean(folder),
          checked: current,
          disabled: current,
          run: () =>
            move(
              site
                ? { type: 'move-sites', ids: [site.id], groupId: group.id, folderId }
                : { type: 'move-folder', id: item.id, groupId: group.id },
            ),
        };
      };
      const targets = [target()];
      if (site)
        targets.push(
          ...space.folders
            .filter((folder) => folder.groupId === group.id)
            .sort(byOrder)
            .map(target),
        );
      return targets;
    });
    return { id: 'move', label: t('messages.move'), icon: FolderInput, children };
  }
  const showUndo = (message: string, restore: () => Promise<void>) => {
    let pending: (() => Promise<void>) | undefined = restore;
    const release = () => {
      pending = undefined;
    };
    const toastId = toast.success(message, {
      duration: 5000,
      onDismiss: release,
      onAutoClose: release,
      action: {
        label: t('navigation.undo'),
        onClick: (event) => {
          if (!pending) return;
          event.preventDefault();
          const undo = pending;
          pending = undefined;
          void undo()
            .then(() => {
              toast.dismiss(toastId);
              toast.success(t('navigation.undone'));
            })
            .catch((reason) => {
              toast.error(errorMessage(reason));
              if (toast.getToasts().some((entry) => entry.id === toastId)) pending = undo;
            });
        },
      },
    });
  };
  const deleteSite = async (site: Site) => {
    const deletionId = crypto.randomUUID();
    try {
      const resourceId = site.icon.source !== 'text' && site.icon.resourceId;
      const assets = new Map<string, Blob>();
      if (resourceId) {
        const blob = await repository.resource(resourceId);
        if (!blob) throw new AppError('navigation.noImage');
        assets.set(resourceId, blob);
      }
      await dispatch({
        type: 'delete-site',
        id: site.id,
        expected: site.updatedAt,
        deletionId,
      });
      showUndo(t('navigation.siteDeleted', { name: site.title }), () =>
        dispatch(
          {
            type: 'save-site',
            id: site.id,
            groupId: site.groupId,
            folderId: site.folderId,
            site,
            restore: { deletionId, order: site.order, createdAt: site.createdAt },
          },
          assets,
        ),
      );
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  };
  const dissolveFolder = async (folder: Folder) => {
    const siteIds = space.sites
      .filter((site) => site.folderId === folder.id)
      .sort(byOrder)
      .map((site) => site.id);
    const deletionId = crypto.randomUUID();
    if (
      await run({
        type: 'delete-folder',
        id: folder.id,
        expected: folder.updatedAt,
        siteIds,
        deletionId,
      })
    ) {
      showUndo(t('navigation.folderDissolved', { name: folder.name }), () =>
        dispatch({
          type: 'save-folder',
          id: folder.id,
          groupId: folder.groupId,
          name: folder.name,
          restore: { deletionId, order: folder.order, createdAt: folder.createdAt, siteIds },
        }),
      );
    }
  };

  const siteActions = (site: Site): NavigationAction[] => {
    return [
      {
        id: 'edit',
        label: t('messages.editSite'),
        icon: Pencil,
        run: () => openEditor(site),
      },
      moveMenu(site),
      {
        id: 'copy-url',
        label: t('navigation.copyLink'),
        icon: Copy,
        run: async () => {
          try {
            await navigator.clipboard.writeText(site.url);
            toast.success(t('navigation.linkCopied'));
          } catch (reason) {
            toast.error(errorMessage(reason));
          }
        },
      },
      {
        id: 'delete',
        icon: Trash2,
        label: t('messages.delete'),
        destructive: true,
        separator: true,
        run: () => deleteSite(site),
      },
    ];
  };
  const folderActions = (folder: Folder): NavigationAction[] => {
    return [
      {
        id: 'rename',
        label: t('messages.rename'),
        icon: Pencil,
        run: () => renameFolder(folder),
      },
      moveMenu(folder),
      {
        id: 'dissolve',
        label: t('messages.dissolveFolder'),
        icon: FolderMinus,
        separator: true,
        destructive: true,
        run: () => dissolveFolder(folder),
      },
    ];
  };
  return { run, siteActions, folderActions };
}
