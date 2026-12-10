import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppError, errorMessage } from '@/lib/errors';
import { NavigationMenuItems, type NavigationAction } from './NavigationMenu';
import { useShallow } from 'zustand/react/shallow';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  MeasuringStrategy,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import {
  Copy,
  Folder as FolderIcon,
  FolderMinus,
  House,
  Plus,
  Pencil,
  FolderInput,
  Trash2,
} from 'lucide-react';
import { repository } from '@/storage/repository';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from '@/components/ui/dialog';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from '@/components/ui/context-menu';
import { selectEffectiveSettings, useRayTabStore } from '@/storage/store';
import type { Command } from '@/storage/operations';
import type { GroupTab } from '@/storage/group-privacy';
import { type Site, type Folder, type SpaceId } from '@/storage/model';
import { groupIcons } from './group-icons';
import { SiteIcon } from './SiteIcon';
import { cn } from '@/lib/utils';
import { SiteCard, FolderCard, FolderPreview, SiteTitle } from './NavigationCards';
import { SiteEditor } from './SiteEditor';
import { InlineName, NameDialog } from './NavigationDialogs';
import { navigationDropCommand, reorderDroppedGroup, type NavigationDrag } from './navigation-drop';
import {
  createNavigationCollision,
  resolveDropTarget,
  DroppableRootGrid,
  DroppableGroupTab,
  FolderModalDropTargets,
} from './NavigationDrag';

export type NavigationHandle = {
  addSite: () => void;
  addFolder: () => void;
};

export interface NavigationPageProps {
  spaceId: 'normal' | 'private';
  groupId?: string;
  active: boolean;
  groupTabs: GroupTab[];
  showGrid: boolean;
  onSelectGroup: (group?: GroupTab) => void;
  onImportBookmarks: () => void;
  onReorderGroup: (group: GroupTab, beforeId?: string) => void;
  onAddGroup: (anchor: HTMLElement) => void;
  onEditGroup: (group: GroupTab) => void;
  onDeleteGroup: (group: GroupTab) => void;
  ref?: Ref<NavigationHandle>;
}

const byOrder = (a: { order: number; id: string }, b: { order: number; id: string }) =>
  a.order - b.order || a.id.localeCompare(b.id);
const groupTabClass = 'home-group-tab min-w-0 focus-visible:ring-current';

type ActiveDrag = (NavigationDrag | { type: 'group'; id: string }) & { pointer: boolean };

type RootItem = { kind: 'folder'; folder: Folder } | { kind: 'site'; site: Site };

export function NavigationPage({
  spaceId,
  groupId,
  ref,
  active,
  groupTabs,
  showGrid,
  onSelectGroup,
  onReorderGroup,
  onImportBookmarks,
  onAddGroup,
  onEditGroup,
  onDeleteGroup,
}: NavigationPageProps) {
  const space = useRayTabStore((store) => store.state?.spaces[spaceId])!;
  const settings = useRayTabStore(useShallow((store) => selectEffectiveSettings(store, 'normal')))!;
  const selectedGroupId = useRayTabStore((store) => store.state?.local.activeGroup[spaceId]);
  const activeGroupId = groupId ?? selectedGroupId ?? space.groups[0].id;
  const selectedFolderId = useRayTabStore(
    (store) => store.state?.local.selectedFolder[spaceId]?.[activeGroupId] ?? null,
  );
  const dispatch = useRayTabStore((store) => store.dispatch);
  const { t } = useTranslation();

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

  const activeGroup = space.groups.find((group) => group.id === activeGroupId) ?? space.groups[0];
  const folders = useRayTabStore(
    useShallow((store) => [
      ...(store.state?.spaces.normal.folders ?? []),
      ...(store.state?.spaces.private.folders ?? []),
    ]),
  );
  const [renamingGroup, setRenamingGroup] = useState<string>();
  const groupStrip = useRef<HTMLDivElement>(null);
  const firstPublicGroup = groupTabs[0];
  const visibleTabs = groupTabs;

  useEffect(() => {
    if (active) {
      groupStrip.current
        ?.querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [active, activeGroup.id]);

  useLayoutEffect(() => {
    const strip = groupStrip.current;
    if (!strip) return;
    const update = () => {
      const horizontal =
        settings.sidebarPosition === 'center' || window.matchMedia('(max-width: 640px)').matches;
      const offset = horizontal ? strip.scrollLeft : strip.scrollTop;
      const remaining = horizontal
        ? strip.scrollWidth - strip.clientWidth
        : strip.scrollHeight - strip.clientHeight;
      strip.toggleAttribute('data-overflow-start', offset > 1);
      strip.toggleAttribute('data-overflow-end', remaining - offset > 1);
    };
    const selected = strip.querySelector<HTMLElement>('[aria-pressed="true"]')?.parentElement;
    const measure = () => {
      if (selected) {
        strip.style.setProperty('--tab-x', selected.offsetLeft + 'px');
        strip.style.setProperty('--tab-y', selected.offsetTop + 'px');
        strip.style.setProperty('--tab-width', selected.offsetWidth + 'px');
        strip.style.setProperty('--tab-height', selected.offsetHeight + 'px');
      }
      update();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    for (const tab of strip.children) observer.observe(tab);
    strip.addEventListener('scroll', update, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      strip.removeEventListener('scroll', update);
    };
  }, [activeGroup.id, visibleTabs, renamingGroup, settings.sidebarMode, settings.sidebarPosition]);

  const rootItems = useMemo<RootItem[]>(() => {
    const folders = space.folders
      .filter((f) => f.groupId === activeGroup.id)
      .map((f) => ({ kind: 'folder' as const, folder: f }));
    const sites = space.sites
      .filter((s) => s.groupId === activeGroup.id && s.folderId === null)
      .map((s) => ({ kind: 'site' as const, site: s }));
    return [...folders, ...sites].sort((a, b) =>
      byOrder(a.kind === 'folder' ? a.folder : a.site, b.kind === 'folder' ? b.folder : b.site),
    );
  }, [space.folders, space.sites, activeGroup.id]);

  const rootSortableIds = useMemo(
    () =>
      rootItems.map((item) =>
        item.kind === 'folder' ? `folder:${item.folder.id}` : `site:${item.site.id}`,
      ),
    [rootItems],
  );

  const folderSites = useMemo(() => {
    if (!selectedFolderId) return [];
    return space.sites
      .filter((s) => s.groupId === activeGroup.id && s.folderId === selectedFolderId)
      .sort(byOrder);
  }, [space.sites, activeGroup.id, selectedFolderId]);

  const folderSortableIds = useMemo(() => folderSites.map((s) => `site:${s.id}`), [folderSites]);

  const folderDialogWidth = useMemo(() => {
    const folderCols = Math.max(1, Math.min(folderSites.length + 1, settings.maxCardsPerRow, 5));
    const estimated = folderCols * settings.cardSize + (folderCols - 1) * settings.iconSpacing + 64;
    return Math.max(360, Math.min(estimated, 760));
  }, [folderSites.length, settings.cardSize, settings.maxCardsPerRow, settings.iconSpacing]);

  const selectedFolder = useMemo(
    () => (selectedFolderId ? space.folders.find((f) => f.id === selectedFolderId) || null : null),
    [space.folders, selectedFolderId],
  );

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSite, setEditingSite] = useState<Site | undefined>();
  const [editorDestination, setEditorDestination] = useState<
    { spaceId: SpaceId; groupId: string; folderId: string | null } | undefined
  >();
  const [renamingId, setRenamingId] = useState<string>();
  const renamingFolder = Boolean(selectedFolderId && selectedFolderId === renamingId);
  const [nameTarget, setNameTarget] = useState<{ type: 'folder'; item?: Folder } | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      addSite: () => {
        if (!showGrid) return;
        setEditingSite(undefined);
        setEditorDestination(undefined);
        setEditorOpen(true);
      },
      addFolder: () => {
        if (showGrid) setNameTarget({ type: 'folder' });
      },
    }),
    [showGrid],
  );

  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null);

  const activeSite = useMemo(
    () =>
      activeDrag?.type === 'site' ? space.sites.find((s) => s.id === activeDrag.id) : undefined,
    [activeDrag, space.sites],
  );
  const activeFolder = useMemo(
    () =>
      activeDrag?.type === 'folder' ? space.folders.find((f) => f.id === activeDrag.id) : undefined,
    [activeDrag, space.folders],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], end: ['Space'], cancel: ['Escape'] },
    }),
  );

  const collisionDetection = useMemo(
    () =>
      createNavigationCollision({
        activeDrag: activeDrag?.type === 'group' ? null : activeDrag,
        selectedFolderId,
        space,
      }),
    [activeDrag, selectedFolderId, space],
  );

  const handleDragStart = useCallback(({ active, activatorEvent }: DragStartEvent) => {
    const pointer = !(activatorEvent instanceof KeyboardEvent);
    const id = String(active.id);
    if (id.startsWith('site:')) {
      setActiveDrag({ pointer, type: 'site', id: id.replace('site:', '') });
    } else if (id.startsWith('folder:')) {
      setActiveDrag({ pointer, type: 'folder', id: id.replace('folder:', '') });
    } else if (id.startsWith('group-sort:')) {
      setActiveDrag({ pointer, type: 'group', id: id.replace('group-sort:', '') });
    }
  }, []);

  const handleDragEnd = useCallback(
    async ({ active, over }: DragEndEvent) => {
      setActiveDrag(null);
      if (!over) return;

      const activeId = String(active.id);
      if (activeId.startsWith('group-sort:')) {
        const overId = String(over.id);
        if (overId.startsWith('group-sort:'))
          reorderDroppedGroup(
            groupTabs,
            activeId.replace('group-sort:', ''),
            overId.replace('group-sort:', ''),
            onReorderGroup,
          );
        return;
      }
      const drag: NavigationDrag = activeId.startsWith('site:')
        ? { type: 'site', id: activeId.replace('site:', '') }
        : { type: 'folder', id: activeId.replace('folder:', '') };

      const drop = resolveDropTarget(
        String(over.id),
        over.data?.current as Record<string, unknown> | undefined,
      );

      if (!drop) return;
      const command = navigationDropCommand(
        space,
        spaceId,
        drag,
        drop,
        drop.type === 'site-center'
          ? { folderId: crypto.randomUUID(), name: t('messages.newFolder') }
          : undefined,
      );
      if (command && (await run(command)) && command.type === 'create-folder-from-sites') {
        setRenamingId(command.folderId);
      }
    },
    [space, spaceId, groupTabs, onReorderGroup, run, t],
  );

  const handleDragCancel = useCallback(() => {
    setActiveDrag(null);
  }, []);

  useEffect(() => {
    setRenamingId((id) => (id === selectedFolderId ? id : undefined));
  }, [selectedFolderId]);

  const iconPixels = settings.cardSize * settings.iconSizeRatio;
  const minTileWidth = settings.showSiteTitle ? 'var(--site-title-width)' : '44px';
  const gridStyle = {
    '--site-card-size': `max(var(--site-icon-size), ${minTileWidth})`,
    '--site-icon-size': `${iconPixels}px`,
    '--site-grid-gap': `${settings.iconSpacing}px`,
    '--site-icon-radius': `${settings.iconRadius}%`,
    maxWidth: `calc(var(--site-card-size) * ${settings.maxCardsPerRow} + var(--site-grid-gap) * ${settings.maxCardsPerRow - 1} + 16px)`,
    margin: '0 auto',
  } as React.CSSProperties;

  const handleNameSave = async (name: string) => {
    if (!nameTarget) return;
    const isNew = !nameTarget.item;
    const id = isNew ? crypto.randomUUID() : nameTarget.item!.id;
    const expected = isNew ? undefined : nameTarget.item!.updatedAt;
    await dispatch({ type: 'save-folder', spaceId, id, groupId: activeGroup.id, name, expected });
  };

  const openEditor = (
    site?: Site,
    destination?: { spaceId: SpaceId; groupId: string; folderId: string | null },
  ) => {
    setEditingSite(site);
    setEditorDestination(destination);
    setEditorOpen(true);
  };

  const moveSites = async (ids: string[], destination: GroupTab, folderId: string | null) => {
    if (
      await run({
        type: 'move-sites',
        spaceId,
        destinationSpaceId: destination.spaceId,
        ids,
        groupId: destination.id,
        folderId,
      })
    ) {
      toast.success(t('navigation.moved'));
    }
  };

  const quickMoveFolder = async (folder: Folder, destination: GroupTab) => {
    if (folder.groupId === destination.id) return;
    if (
      await run({
        type: 'move-folder',
        spaceId,
        destinationSpaceId: destination.spaceId,
        id: folder.id,
        groupId: destination.id,
      })
    ) {
      toast.success(t('navigation.moved'));
    }
  };

  const iconForGroup = (tab: GroupTab) =>
    tab.icon && tab.icon !== 'auto'
      ? groupIcons[tab.icon]
      : tab === firstPublicGroup
        ? House
        : groupIcons.auto;

  const moveTargets = (
    source: Pick<Site, 'groupId' | 'folderId'>,
    ids: string[],
  ): NavigationAction[] =>
    groupTabs.flatMap((group) => {
      const groupFolders = folders.filter((folder) => folder.groupId === group.id).sort(byOrder);
      const isHere = source.groupId === group.id && source.folderId === null;
      return [
        {
          id: `move-group-${group.id}`,
          label: group.name,
          icon: iconForGroup(group),
          checked: isHere,
          disabled: isHere,
          run: () => moveSites(ids, group, null),
        },
        ...groupFolders.map((folder) => {
          const isInFolder = source.groupId === group.id && source.folderId === folder.id;
          return {
            id: `move-folder-${folder.id}`,
            label: folder.name,
            icon: FolderIcon,
            indent: true,
            checked: isInFolder,
            disabled: isInFolder,
            run: () => moveSites(ids, group, folder.id),
          };
        }),
      ];
    });

  const showUndo = (message: string, restore: () => Promise<void>) => {
    let pending: (() => Promise<void>) | undefined = restore;
    let unsubscribe: (() => void) | undefined;
    const release = () => {
      pending = undefined;
      unsubscribe?.();
    };
    if (spaceId === 'private' && useRayTabStore.getState().state?.privateSecurity.locked) return;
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
              release();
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
    if (spaceId === 'private')
      unsubscribe = useRayTabStore.subscribe((store) => {
        if (store.state?.privateSecurity.locked) {
          release();
          toast.dismiss(toastId);
        }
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
        spaceId,
        id: site.id,
        expected: site.updatedAt,
        deletionId,
      });
      showUndo(t('navigation.siteDeleted', { name: site.title }), () =>
        dispatch(
          {
            type: 'save-site',
            spaceId,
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
        spaceId,
        id: folder.id,
        expected: folder.updatedAt,
        siteIds,
        deletionId,
      })
    ) {
      showUndo(t('navigation.folderDissolved', { name: folder.name }), () =>
        dispatch({
          type: 'save-folder',
          spaceId,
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
      {
        id: 'move',
        label: t('messages.move'),
        icon: FolderInput,
        children: moveTargets(site, [site.id]),
      },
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
    const moveTargets: NavigationAction[] = groupTabs.map((group) => {
      const isHere = folder.groupId === group.id;
      return {
        id: `move-folder-group-${group.id}`,
        label: group.name,
        icon: iconForGroup(group),
        checked: isHere,
        disabled: isHere,
        run: () => quickMoveFolder(folder, group),
      };
    });
    return [
      {
        id: 'rename',
        label: t('messages.rename'),
        icon: Pencil,
        run: () => setNameTarget({ type: 'folder', item: folder }),
      },
      {
        id: 'move',
        label: t('messages.move'),
        icon: FolderInput,
        children: moveTargets,
      },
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
  const groupActions = (tab: GroupTab): NavigationAction[] => {
    return [
      {
        id: 'edit',
        label: t('navigation.editGroup'),
        icon: Pencil,
        run: () => onEditGroup(tab),
      },
      {
        id: 'delete',
        label: t('messages.delete'),
        icon: Trash2,
        separator: true,
        destructive: true,
        run: () => onDeleteGroup(tab),
      },
    ];
  };

  const groupTooltipSide =
    settings.sidebarPosition === 'left'
      ? 'right'
      : settings.sidebarPosition === 'right'
        ? 'left'
        : 'bottom';

  const handleRailKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      !(event.target instanceof HTMLButtonElement) ||
      event.target.dataset.groupDragging
    )
      return;
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = buttons.indexOf(event.target);
    const horizontal =
      settings.sidebarPosition === 'center' || window.matchMedia('(max-width: 640px)').matches;
    let target: HTMLButtonElement | undefined;
    if (event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp')) target = buttons.at(index - 1);
    else if (event.key === (horizontal ? 'ArrowRight' : 'ArrowDown'))
      target = buttons[(index + 1) % buttons.length];
    else if (event.key === 'Home') target = buttons[0];
    else if (event.key === 'End')
      target = buttons.filter((button) => button.dataset.groupId).at(-1);
    if (!target) return;
    event.preventDefault();
    target.focus();
    const group = visibleTabs.find((tab) => tab.id === target.dataset.groupId);
    if (group) onSelectGroup(group);
  };

  const renderGroupTab = (tab: GroupTab) => {
    const group =
      renamingGroup === tab.id ? space.groups.find((item) => item.id === tab.id) : undefined;
    if (group)
      return (
        <InlineName
          key={tab.id}
          item={group}
          label={t('navigation.editGroup')}
          onSave={(name, expected) =>
            dispatch({ type: 'save-group', spaceId: tab.spaceId, id: tab.id, name, expected })
          }
          onClose={() => setRenamingGroup(undefined)}
        />
      );
    const GroupIcon =
      tab.icon && tab.icon !== 'auto'
        ? groupIcons[tab.icon]
        : tab === firstPublicGroup
          ? House
          : groupIcons.auto;
    return (
      <DroppableGroupTab key={tab.id} group={tab} className="min-w-0 shrink-0">
        {({ attributes, listeners, setActivatorNodeRef }) => (
          <ContextMenu>
            <Tooltip content={tab.name} side={groupTooltipSide}>
              <ContextMenuTrigger asChild>
                <Button
                  {...attributes}
                  {...listeners}
                  ref={setActivatorNodeRef}
                  tabIndex={tab.id === (showGrid ? activeGroup.id : visibleTabs[0]?.id) ? 0 : -1}
                  data-group-id={tab.id}
                  data-group-dragging={attributes['aria-pressed'] || undefined}
                  type="button"
                  variant="navigation"
                  size="rail"
                  aria-label={tab.name}
                  aria-pressed={tab.spaceId === spaceId && tab.id === activeGroup.id}
                  className={cn(groupTabClass, 'shrink-0')}
                  onDoubleClick={() => setRenamingGroup(tab.id)}
                  onClick={() => onSelectGroup(tab)}
                >
                  <GroupIcon className="home-group-tab-icon shrink-0" aria-hidden="true" />
                  <span className="home-group-name truncate">{tab.name}</span>
                </Button>
              </ContextMenuTrigger>
            </Tooltip>
            <ContextMenuContent>
              <NavigationMenuItems actions={groupActions(tab)} />
            </ContextMenuContent>
          </ContextMenu>
        )}
      </DroppableGroupTab>
    );
  };

  return (
    <DndContext
      sensors={sensors}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always, frequency: 100 } }}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div className="flex min-h-0 w-full flex-1 flex-col items-center text-[color:var(--home-tabs-color)]">
        <div className="home-group-rail" data-dragging={activeDrag ? 'true' : undefined}>
          <nav
            aria-label={t('messages.groupNavigation')}
            className="home-group-nav glass-capsule"
            onKeyDown={handleRailKeyDown}
          >
            <div ref={groupStrip} className="home-group-strip">
              <SortableContext
                items={visibleTabs.map((group) => `group-sort:${group.id}`)}
                strategy={rectSortingStrategy}
              >
                {visibleTabs.map(renderGroupTab)}
              </SortableContext>
            </div>
            <div className="home-group-divider" aria-hidden="true" />
            <Tooltip content={t('messages.addGroup')} side={groupTooltipSide}>
              <Button
                type="button"
                variant="navigation"
                size="rail-action"
                className="home-add-group home-rail-action shrink-0"
                tabIndex={visibleTabs.length ? -1 : 0}
                aria-label={t('messages.addGroup')}
                onClick={(event) => onAddGroup(event.currentTarget)}
              >
                <Plus className="home-group-tab-icon" aria-hidden="true" />
              </Button>
            </Tooltip>
          </nav>
        </div>

        <div
          data-testid="site-navigation"
          className={cn(
            'site-navigation min-h-0 w-full flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pt-2 pb-8',
            !showGrid && 'hidden',
          )}
        >
          <div key={activeGroup.id} className="group-stage-animated w-full min-h-[40vh]">
            <DroppableRootGrid
              groupId={activeGroup.id}
              style={gridStyle}
              className={cn(
                'site-grid w-full mb-2 min-h-[200px]',
                !rootItems.length && 'site-grid--empty',
              )}
            >
              <SortableContext items={rootSortableIds} strategy={rectSortingStrategy}>
                {rootItems.map((item) =>
                  item.kind === 'folder' ? (
                    <FolderCard
                      key={item.folder.id}
                      folder={item.folder}
                      previewSites={space.sites
                        .filter((s) => s.folderId === item.folder.id)
                        .sort(byOrder)}
                      showTitle={settings.showSiteTitle}
                      onClick={() => {
                        run({
                          type: 'select-folder',
                          spaceId,
                          groupId: activeGroup.id,
                          folderId: item.folder.id,
                        });
                      }}
                      menuActions={folderActions(item.folder)}
                    />
                  ) : (
                    <SiteCard
                      key={item.site.id}
                      site={item.site}
                      mergeTarget={
                        !selectedFolderId &&
                        !!activeDrag?.pointer &&
                        activeSite?.folderId === null &&
                        activeSite.id !== item.site.id
                      }
                      openInNewTab={settings.openInNewTab}
                      showTitle={settings.showSiteTitle}
                      menuActions={siteActions(item.site)}
                    />
                  ),
                )}
                <button
                  type="button"
                  className="add-site-card cursor-pointer"
                  aria-label={t('messages.addSite')}
                  title={t('messages.addSite')}
                  onClick={() => {
                    openEditor();
                  }}
                >
                  <span className="add-site-icon">
                    <Plus size={22} />
                  </span>
                  {settings.showSiteTitle && <SiteTitle title={t('messages.addSite')} />}
                </button>
              </SortableContext>
              {!rootItems.length && (
                <div className="col-span-full mt-2 flex flex-col items-center gap-2.5 text-center text-xs text-[color:var(--local-ink,var(--home-cards-color))]">
                  <p className="[text-shadow:var(--home-title-shadow,none)]">
                    {t('navigation.emptyGroupHint')}
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="glass-capsule h-8 rounded-full px-4 text-xs font-medium text-[color:var(--hud-ink)] hover:bg-[var(--hud-surface-hover)] hover:text-[color:var(--hud-ink)] hover:no-underline"
                    onClick={onImportBookmarks}
                  >
                    {t('settings.importBookmarks')}
                  </Button>
                </div>
              )}
            </DroppableRootGrid>
          </div>
        </div>

        <Dialog
          open={showGrid && Boolean(selectedFolderId)}
          onOpenChange={(open) => {
            if (!open) {
              run({
                type: 'select-folder',
                spaceId,
                groupId: activeGroup.id,
                folderId: null,
              });
            }
          }}
        >
          <DialogContent
            variant="center"
            closeLabel={t('messages.close')}
            className="folder-dialog w-full sm:max-w-none max-h-[min(80vh,800px)] overflow-y-auto flex flex-col gap-4 p-6 pb-8"
            style={
              {
                width: `min(${folderDialogWidth}px, calc(100vw - 2rem))`,
                maxWidth: `min(${folderDialogWidth}px, calc(100vw - 2rem))`,
                '--home-cards-color': 'var(--dialog-text)',
                '--home-title-shadow': 'none',
              } as React.CSSProperties
            }
            onEscapeKeyDown={(event) => {
              if (activeDrag || renamingFolder) {
                event.preventDefault();
                if (renamingFolder && !event.isComposing) setRenamingId(undefined);
              }
            }}
          >
            <DialogHeader className="border-b border-[var(--glass-card-border)] pb-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3 pr-12">
                <div className="min-w-0 flex-1 text-left">
                  {renamingFolder && selectedFolder ? (
                    <div className="flex items-center gap-1.5">
                      <DialogTitle className="sr-only">{selectedFolder.name}</DialogTitle>
                      <InlineName
                        key={selectedFolder.id}
                        item={selectedFolder}
                        label={t('messages.renameFolder')}
                        onSave={(name, expected) =>
                          dispatch({
                            type: 'save-folder',
                            spaceId,
                            groupId: activeGroup.id,
                            id: selectedFolder.id,
                            name,
                            expected,
                          })
                        }
                        onClose={() => setRenamingId(undefined)}
                      />
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <DialogTitle
                        className="truncate text-lg font-semibold tracking-tight cursor-pointer rounded-md hover:opacity-80"
                        title={t('messages.renameFolder')}
                        onClick={() => {
                          if (!selectedFolder) return;
                          setRenamingId(selectedFolder.id);
                        }}
                      >
                        {selectedFolder?.name}
                      </DialogTitle>
                      {selectedFolder && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="shrink-0 text-muted-foreground hover:text-foreground"
                          aria-label={t('messages.renameFolder')}
                          title={t('messages.renameFolder')}
                          onClick={() => {
                            setRenamingId(selectedFolder.id);
                          }}
                        >
                          <Pencil className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  )}
                  <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
                    {t('navigation.siteCount', { count: folderSites.length })}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            <div className="site-grid w-full" style={gridStyle}>
              <SortableContext items={folderSortableIds} strategy={rectSortingStrategy}>
                {folderSites.map((site) => (
                  <SiteCard
                    key={site.id}
                    site={site}
                    openInNewTab={settings.openInNewTab}
                    showTitle={settings.showSiteTitle}
                    menuActions={siteActions(site)}
                  />
                ))}
                <button
                  type="button"
                  className="add-site-card cursor-pointer"
                  aria-label={t('messages.addSite')}
                  title={t('messages.addSite')}
                  onClick={() => {
                    openEditor();
                  }}
                >
                  <span className="add-site-icon">
                    <Plus size={22} />
                  </span>
                  {settings.showSiteTitle && <SiteTitle title={t('messages.addSite')} />}
                </button>
              </SortableContext>
            </div>

            {activeDrag && (
              <FolderModalDropTargets activeGroupId={activeGroup.id} groups={groupTabs} />
            )}
          </DialogContent>
        </Dialog>

        {nameTarget && (
          <NameDialog
            title={nameTarget.item ? t('messages.renameFolder') : t('messages.newFolder')}
            initialName={nameTarget.item?.name}
            onSave={handleNameSave}
            onClose={() => setNameTarget(null)}
          />
        )}

        {showGrid && editorOpen && (
          <SiteEditor
            site={editingSite}
            spaceId={editorDestination?.spaceId ?? spaceId}
            groupId={editorDestination?.groupId ?? activeGroupId}
            folderId={editorDestination ? editorDestination.folderId : selectedFolderId}
            groups={groupTabs}
            folders={folders}
            onClose={() => {
              setEditorOpen(false);
              setEditorDestination(undefined);
            }}
          />
        )}

        {createPortal(
          <DragOverlay dropAnimation={null} zIndex={100}>
            {(activeSite || activeFolder) && (
              <div
                aria-hidden="true"
                className={cn(
                  'pointer-events-none flex h-full justify-center',
                  settings.showSiteTitle ? 'items-start pt-2' : 'items-center',
                )}
                style={
                  {
                    '--site-icon-size': `${iconPixels}px`,
                    '--site-icon-radius': `${settings.iconRadius}%`,
                  } as React.CSSProperties
                }
              >
                {activeSite && <SiteIcon site={activeSite} />}
                {activeFolder && (
                  <FolderPreview
                    sites={space.sites.filter((s) => s.folderId === activeFolder.id).sort(byOrder)}
                  />
                )}
              </div>
            )}
          </DragOverlay>,
          document.body,
        )}
      </div>
    </DndContext>
  );
}
