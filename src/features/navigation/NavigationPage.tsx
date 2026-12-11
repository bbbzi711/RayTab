import { useState, useEffect, useMemo, useCallback, useImperativeHandle, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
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
import { Plus, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from '@/components/ui/dialog';
import { selectEffectiveSettings, useRayTabStore } from '@/storage/store';
import { byOrder, containerItems, type Group, type Site, type Folder } from '@/storage/model';
import { useNavigationActions } from './useNavigationActions';
import { GroupRail } from './GroupRail';
import { SiteIcon } from './SiteIcon';
import { cn } from '@/lib/utils';
import { SiteCard, FolderCard, FolderPreview, SiteTitle } from './NavigationCards';
import { SiteEditor } from './SiteEditor';
import { InlineName, NameDialog } from './NavigationDialogs';
import {
  parseDragId,
  navigationDropCommand,
  reorderDroppedGroup,
  type NavigationDrag,
} from './navigation-drop';
import {
  createNavigationCollision,
  resolveDropTarget,
  DroppableRootGrid,
  FolderModalDropTargets,
} from './NavigationDrag';

export type NavigationHandle = {
  addSite: () => void;
  addFolder: () => void;
};

export interface NavigationPageProps {
  groupId?: string;
  active: boolean;
  groupTabs: Group[];
  onSelectGroup: (group: Group) => void;
  onImportBookmarks: () => void;
  onReorderGroup: (group: Group, beforeId?: string) => void;
  onAddGroup: (anchor: HTMLElement) => void;
  onEditGroup: (group: Group) => void;
  onDeleteGroup: (group: Group) => void;
  ref?: Ref<NavigationHandle>;
}

type ActiveDrag = (NavigationDrag | { type: 'group'; id: string }) & { pointer: boolean };

export function NavigationPage({
  groupId,
  ref,
  active,
  groupTabs,
  onSelectGroup,
  onReorderGroup,
  onImportBookmarks,
  onAddGroup,
  onEditGroup,
  onDeleteGroup,
}: NavigationPageProps) {
  const space = useRayTabStore((store) => store.state?.data)!;
  const settings = useRayTabStore(useShallow(selectEffectiveSettings))!;
  const showGrid = groupTabs.length > 0;
  const activeGroupId = groupId ?? space.groups[0].id;
  const selectedFolderId = useRayTabStore(
    (store) => store.state?.local.selectedFolder?.[activeGroupId] ?? null,
  );
  const dispatch = useRayTabStore((store) => store.dispatch);
  const { t } = useTranslation();

  const activeGroup = space.groups.find((group) => group.id === activeGroupId) ?? space.groups[0];
  const folders = space.folders;
  const rootItems = useMemo(
    () => containerItems(space, { groupId: activeGroup.id, folderId: null }).sort(byOrder),
    [space, activeGroup.id],
  );
  const rootSortableIds = useMemo(
    () => rootItems.map((item) => `${'folderId' in item ? 'site' : 'folder'}:${item.id}`),
    [rootItems],
  );
  const folderSites = useMemo(() => {
    if (!selectedFolderId) return [];
    return space.sites
      .filter((s) => s.groupId === activeGroup.id && s.folderId === selectedFolderId)
      .sort(byOrder);
  }, [space.sites, activeGroup.id, selectedFolderId]);

  const folderSortableIds = useMemo(() => folderSites.map((s) => `site:${s.id}`), [folderSites]);

  const columns = Math.min(folderSites.length + 1, settings.maxCardsPerRow, 5);
  const folderDialogWidth = Math.max(
    360,
    Math.min(columns * settings.cardSize + (columns - 1) * settings.iconSpacing + 64, 760),
  );
  const selectedFolder = folders.find((folder) => folder.id === selectedFolderId);
  const [editor, setEditor] = useState<{ site?: Site }>();
  const openEditor = (site?: Site) => setEditor({ site });
  const [renamingId, setRenamingId] = useState<string>();
  const renamingFolder = Boolean(selectedFolderId && selectedFolderId === renamingId);
  const [nameTarget, setNameTarget] = useState<{ item?: Folder } | null>(null);
  const { run, siteActions, folderActions } = useNavigationActions(
    groupTabs,
    openEditor,
    (folder) => setNameTarget({ item: folder }),
  );
  useImperativeHandle(
    ref,
    () => ({
      addSite: () => {
        if (showGrid) openEditor();
      },
      addFolder: () => {
        if (showGrid) setNameTarget({});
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
    const drag = parseDragId(String(active.id));
    if (drag) setActiveDrag({ ...drag, pointer });
  }, []);

  const handleDragEnd = useCallback(
    async ({ active, over }: DragEndEvent) => {
      setActiveDrag(null);
      if (!over) return;

      const drag = parseDragId(String(active.id));
      if (!drag) return;
      if (drag.type === 'group') {
        const target = parseDragId(String(over.id));
        if (target?.type === 'group')
          reorderDroppedGroup(groupTabs, drag.id, target.id, onReorderGroup);
        return;
      }
      const drop = resolveDropTarget(String(over.id), over.data.current);

      if (!drop) return;
      const command = navigationDropCommand(
        space,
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
    [space, groupTabs, onReorderGroup, run, t],
  );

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

  const selectFolder = (folderId: string | null) =>
    run({ type: 'select-folder', groupId: activeGroup.id, folderId });

  const handleNameSave = async (name: string) => {
    if (!nameTarget) return;
    const id = nameTarget.item?.id ?? crypto.randomUUID();
    const expected = nameTarget.item?.updatedAt;
    await dispatch({ type: 'save-folder', id, groupId: activeGroup.id, name, expected });
  };

  const addSiteButton = (
    <button
      type="button"
      className="add-site-card cursor-pointer"
      aria-label={t('messages.addSite')}
      title={t('messages.addSite')}
      onClick={() => openEditor()}
    >
      <span className="add-site-icon">
        <Plus size={22} />
      </span>
      {settings.showSiteTitle && <SiteTitle title={t('messages.addSite')} />}
    </button>
  );
  return (
    <DndContext
      sensors={sensors}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always, frequency: 100 } }}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveDrag(null)}
    >
      <div className="flex min-h-0 w-full flex-1 flex-col items-center text-[color:var(--home-tabs-color)]">
        <GroupRail
          active={active}
          activeGroupId={activeGroup.id}
          dragging={!!activeDrag}
          groupTabs={groupTabs}
          onSelectGroup={onSelectGroup}
          onAddGroup={onAddGroup}
          onEditGroup={onEditGroup}
          onDeleteGroup={onDeleteGroup}
        />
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
                  !('folderId' in item) ? (
                    <FolderCard
                      key={item.id}
                      folder={item}
                      previewSites={space.sites.filter((s) => s.folderId === item.id).sort(byOrder)}
                      showTitle={settings.showSiteTitle}
                      onClick={() => void selectFolder(item.id)}
                      menuActions={() => folderActions(item)}
                    />
                  ) : (
                    <SiteCard
                      key={item.id}
                      site={item}
                      mergeTarget={
                        !selectedFolderId &&
                        !!activeDrag?.pointer &&
                        activeSite?.folderId === null &&
                        activeSite.id !== item.id
                      }
                      openInNewTab={settings.openInNewTab}
                      showTitle={settings.showSiteTitle}
                      menuActions={() => siteActions(item)}
                    />
                  ),
                )}
                {addSiteButton}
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
            if (!open) void selectFolder(null);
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
                '--home-cards-color': 'var(--preferences-text)',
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
                    menuActions={() => siteActions(site)}
                  />
                ))}
                {addSiteButton}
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

        {showGrid && editor && (
          <SiteEditor
            site={editor.site}
            groupId={activeGroupId}
            folderId={selectedFolderId}
            groups={groupTabs}
            folders={folders}
            onClose={() => setEditor(undefined)}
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
