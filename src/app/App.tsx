import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { RayTabMark } from '@/components/ui/raytab-mark';
import { AppError, errorMessage, storedErrorMessage } from '@/lib/errors';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { NavigationMenuItems, type NavigationAction } from '@/features/navigation/NavigationMenu';
import { useShallow } from 'zustand/react/shallow';
import { Focus, FolderPlus, LayoutGrid, Plus, RefreshCw, Settings } from 'lucide-react';
import { Background } from '@/features/appearance/Background';
import { nextFeaturedPhoto } from '@/features/appearance/wallpapers';
import { NavigationPage, type NavigationHandle } from '@/features/navigation/NavigationPage';
import { MoveDialog, NameDialog } from '@/features/navigation/NavigationDialogs';
import { SearchBar } from '@/features/search/SearchBar';
import { listGroupTabs, type GroupTab } from '@/storage/group-privacy';
import type { Group, GroupIconName, RayState } from '@/storage/model';
import { selectEffectiveSettings, startRayTabStore, useRayTabStore } from '@/storage/store';
import { Clock } from '@/widgets/clock/Clock';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { cn } from '@/lib/utils';
import i18n from '@/locales';
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip';
import type { SettingsHandle, SettingsTab } from '@/features/settings/SettingsPanel';

const SettingsPanel = lazy(() => import('@/features/settings/SettingsPanel'));

function deletionDestinations(state: RayState, group: GroupTab) {
  return listGroupTabs(state).filter(
    (candidate) => candidate.spaceId === 'normal' && candidate.id !== group.id,
  );
}

export default function App() {
  const { t } = useTranslation();
  const navigationRef = useRef<NavigationHandle>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsRef = useRef<SettingsHandle>(null);
  const settingsExitPending = useRef(false);
  const error = useRayTabStore((store) => store.error);
  const state = useRayTabStore((store) => store.state);
  const homeMode = useRayTabStore((store) => store.state?.local.homeMode);
  const settings = useRayTabStore(useShallow((store) => selectEffectiveSettings(store, 'normal')));
  const dispatch = useRayTabStore((store) => store.dispatch);
  const refresh = useRayTabStore((store) => store.refresh);
  useEffect(startRayTabStore, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [expandSearchEngines, setExpandSearchEngines] = useState(false);
  const [groupToMove, setGroupToMove] = useState<GroupTab | null>(null);
  const [groupNameTarget, setGroupNameTarget] = useState<{
    item?: Group;
    anchor?: HTMLElement;
  } | null>(null);
  const [confirmGroupDeletion, groupDeletionConfirmation] = useConfirm();
  const groupTabs = useMemo(
    () => (state ? listGroupTabs(state).filter((group) => group.spaceId === 'normal') : []),
    [state],
  );
  const displayedGroup =
    groupTabs.find((group) => group.id === state?.local.activeGroup.normal) ?? groupTabs[0];
  const navigationVisible = homeMode === 'navigation';
  const openSettings = (
    tab: SettingsTab = 'appearance',
    options?: { expandSearchEngines?: boolean },
  ) => {
    setSettingsTab(tab);
    setExpandSearchEngines(Boolean(options?.expandSearchEngines));
    setSettingsOpen(true);
  };
  const showHome = () => {
    setSettingsOpen(false);
    requestAnimationFrame(() => {
      settingsButtonRef.current?.focus();
    });
  };
  const leaveSettings = async (leave: () => void | Promise<void>) => {
    if (settingsExitPending.current) return false;
    settingsExitPending.current = true;
    try {
      if (settingsRef.current && !(await settingsRef.current.canClose())) return false;
      await leave();
      return true;
    } finally {
      settingsExitPending.current = false;
    }
  };
  const closeSettings = () => leaveSettings(showHome);
  useEffect(() => {
    void i18n.changeLanguage(settings?.language ?? 'zh-CN');
  }, [settings?.language]);
  const rootTheme = settings?.theme;
  useEffect(() => {
    // 确保首帧完成初始绘制后移除 preload，恢复后续正常的平滑交互动效
    const raf = requestAnimationFrame(() => {
      document.documentElement.classList.remove('preload');
    });
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    if (!rootTheme || !homeMode) return;
    document.documentElement.dataset.theme = rootTheme;
    document.documentElement.dataset.homeMode = homeMode;
  }, [homeMode, rootTheme]);
  if (!settings || !state)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4">
        <RayTabMark className="size-10" />
        <h1 className="text-xl font-semibold">RayTab</h1>
        <p>{error ? storedErrorMessage(error) : t('messages.openingYourSpace')}</p>
        {error && <Button onClick={() => void refresh()}>{t('messages.retry')}</Button>}
      </main>
    );

  const selectGroup = async (group: GroupTab) => {
    const current = useRayTabStore.getState().state;
    if (
      current?.local.activeSpace !== 'normal' ||
      current.local.activeGroup.normal !== group.id ||
      current.local.selectedFolder.normal[group.id]
    ) {
      await dispatch({ type: 'switch-space', spaceId: 'normal', groupId: group.id });
    }
  };

  const openGroup = (group?: GroupTab) =>
    leaveSettings(async () => {
      if (!group) return;
      try {
        await selectGroup(group);
      } catch (reason) {
        toast.error(errorMessage(reason));
      }
    });

  const deleteGroup = async (group: GroupTab) => {
    try {
      const latest = useRayTabStore.getState().state;
      const source = latest?.spaces.normal;
      if (!latest || !source?.groups.some((candidate) => candidate.id === group.id))
        throw new AppError('messages.theDestinationGroupDoesNotExist');
      const siteIds = source.sites
        .filter((site) => site.groupId === group.id)
        .map((site) => site.id);
      const folderIds = source.folders
        .filter((folder) => folder.groupId === group.id)
        .map((folder) => folder.id);
      const hasContents = siteIds.length + folderIds.length > 0;
      if (hasContents && deletionDestinations(latest, group).length) {
        setGroupToMove(group);
        return;
      }
      if (
        await confirmGroupDeletion({
          title: t('navigation.deleteNamedGroup', { name: group.name }),
          description: t(
            hasContents ? 'navigation.deleteGroupContentsHelp' : 'navigation.deleteEmptyGroupHelp',
          ),
          confirmText: t(hasContents ? 'navigation.deleteGroupContents' : 'messages.delete'),
          variant: 'destructive',
        })
      ) {
        await dispatch({
          type: 'remove-group',
          spaceId: 'normal',
          id: group.id,
          siteIds,
          folderIds,
        });
        toast.success(t('messages.deleted'));
      }
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  };

  const openAddGroup = (anchor?: HTMLElement) => setGroupNameTarget({ anchor });

  const openEditGroup = (tab: GroupTab) => {
    const group = useRayTabStore
      .getState()
      .state?.spaces.normal.groups.find((item) => item.id === tab.id);
    if (group) setGroupNameTarget({ item: group });
    else toast.error(t('messages.theDestinationGroupDoesNotExist'));
  };

  const reorderGroup = async (tab: GroupTab, beforeId?: string) => {
    try {
      await dispatch({ type: 'move-group', spaceId: 'normal', id: tab.id, beforeId });
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  };

  const handleGroupNameSave = async (name: string, icon?: GroupIconName) => {
    if (!groupNameTarget) return;
    const isNew = !groupNameTarget.item;
    const id = isNew ? crypto.randomUUID() : groupNameTarget.item!.id;
    const expected = isNew ? undefined : groupNameTarget.item!.updatedAt;
    await dispatch({ type: 'save-group', spaceId: 'normal', id, name, icon, expected });
    if (isNew && !settingsOpen) {
      await openGroup({
        id,
        name,
        order: 0,
        spaceId: 'normal',
        encrypted: false,
        hidden: false,
      });
    }
  };

  const homeModeLabel = t(
    navigationVisible ? 'messages.enterFocusMode' : 'messages.openNavigation',
  );
  const settingsLabel = t('messages.settings');
  const HomeModeIcon = navigationVisible ? Focus : LayoutGrid;
  const switchHomeMode = async () => {
    if (settingsOpen && !(await closeSettings())) return;
    try {
      await dispatch({ type: 'set-home-mode', mode: navigationVisible ? 'focus' : 'navigation' });
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  };
  const settingsActionLabel = settingsOpen ? t('messages.closeSettings') : settingsLabel;
  const utilityButtonClass =
    'home-utility-button size-10 rounded-full hover:no-underline focus-visible:ring-ring/50';
  const desktopCreationActions: NavigationAction[] = [
    {
      id: 'add-site',
      label: t('messages.addSite'),
      icon: Plus,
      run: () => navigationRef.current?.addSite(),
    },
    {
      id: 'add-folder',
      label: t('messages.newFolder'),
      icon: FolderPlus,
      run: () => navigationRef.current?.addFolder(),
    },
  ];
  const changeWallpaper = async () => {
    try {
      await dispatch({
        type: 'settings',
        spaceId: 'normal',
        patch: { featuredPhotoUrl: nextFeaturedPhoto(settings.featuredPhotoUrl) },
      });
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  };
  const desktopActions: NavigationAction[] = [
    ...(navigationVisible ? desktopCreationActions : []),
    ...(settings.background === 'unsplash'
      ? [
          {
            id: 'next-wallpaper',
            label: t('navigation.nextWallpaper'),
            icon: RefreshCw,
            separator: true,
            run: changeWallpaper,
          },
        ]
      : []),
    {
      id: 'mode',
      label: homeModeLabel,
      icon: HomeModeIcon,
      run: switchHomeMode,
    },
    {
      id: 'settings',
      label: settingsLabel,
      icon: Settings,
      separator: true,
      run: () => openSettings('appearance'),
    },
  ];
  return (
    <TooltipProvider delayDuration={200}>
      <main
        className="home-shell relative isolate min-h-dvh"
        data-navigation={navigationVisible}
        data-sidebar-mode={settings.sidebarMode}
        data-sidebar-position={settings.sidebarPosition}
        data-theme={settings.theme}
      >
        <Background settings={settings} spaceId="normal" />
        <header
          inert={settingsOpen}
          className="pointer-events-none fixed inset-x-0 top-0 z-40 flex h-16 items-center justify-end px-4 sm:px-5"
        >
          <div
            className={cn(
              'home-utility-capsule pointer-events-auto transition-opacity duration-200',
              settingsOpen && 'pointer-events-none opacity-0',
            )}
          >
            {!settings.showClock && (
              <Tooltip content={homeModeLabel} side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={utilityButtonClass}
                  aria-label={homeModeLabel}
                  onClick={switchHomeMode}
                >
                  <HomeModeIcon className="size-[22px]" aria-hidden="true" />
                </Button>
              </Tooltip>
            )}
            <Tooltip content={settingsActionLabel} side={settingsOpen ? 'left' : 'bottom'}>
              <Button
                ref={settingsButtonRef}
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  utilityButtonClass,
                  'home-settings-trigger aria-expanded:bg-[var(--hud-pill-active)] aria-expanded:text-[color:var(--hud-ink)]',
                )}
                aria-label={settingsActionLabel}
                aria-controls={settingsOpen ? 'raytab-settings' : undefined}
                aria-expanded={settingsOpen}
                onClick={settingsOpen ? closeSettings : () => openSettings('appearance')}
              >
                <Settings className="size-[22px] shrink-0" aria-hidden="true" />
              </Button>
            </Tooltip>
          </div>
        </header>

        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              className="relative text-white"
              inert={settingsOpen}
              onContextMenuCapture={(event) => {
                const target = event.target as HTMLElement;
                if (
                  target.closest(
                    'input, textarea, select, [contenteditable="true"], [data-desktop-control]',
                  ) ||
                  (target.closest('[role="dialog"]') && !target.closest('[data-navigation-object]'))
                )
                  event.stopPropagation();
              }}
            >
              {/* 主工作区 */}
              <div
                data-testid="desktop"
                className={cn(
                  'desktop-workspace relative w-full flex flex-col items-center transition-[padding] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]',
                  !navigationVisible
                    ? 'min-h-screen pt-[118px] px-4 pb-8'
                    : 'desktop-workspace--navigation',
                )}
              >
                <div className="desktop-content w-full mx-auto flex flex-col">
                  <div className="desktop-header flex shrink-0 flex-col">
                    {(settings.showClock ||
                      settings.showDate ||
                      settings.showLunar ||
                      settings.showGreeting) && (
                      <Clock
                        language={settings.language}
                        hour12={settings.hour12}
                        showClock={settings.showClock}
                        showDate={settings.showDate}
                        showLunar={settings.showLunar}
                        showGreeting={settings.showGreeting}
                        onToggleFocus={switchHomeMode}
                        focusLabel={homeModeLabel}
                        compact={navigationVisible}
                      />
                    )}
                    {settings.showSearch && (
                      <div className="desktop-search pointer-events-none relative z-20 w-full flex justify-center mt-[29px] [&>*]:pointer-events-auto">
                        <SearchBar
                          spaceId="normal"
                          onManageEngines={() =>
                            openSettings('general', { expandSearchEngines: true })
                          }
                        />
                      </div>
                    )}
                  </div>

                  {/* 导航卡片区域 */}
                  <div
                    className={cn(
                      'desktop-navigation relative z-10 mt-[clamp(12px,2.4vh,20px)] flex w-full flex-col transition-opacity',
                      !navigationVisible
                        ? 'invisible pointer-events-none max-h-0 overflow-hidden opacity-0'
                        : 'opacity-100',
                    )}
                    inert={!navigationVisible}
                  >
                    <NavigationPage
                      spaceId="normal"
                      groupId={displayedGroup?.id}
                      ref={navigationRef}
                      active={navigationVisible && !settingsOpen}
                      groupTabs={groupTabs}
                      showGrid={Boolean(displayedGroup)}
                      onSelectGroup={openGroup}
                      onImportBookmarks={() => openSettings('data')}
                      onAddGroup={openAddGroup}
                      onEditGroup={openEditGroup}
                      onReorderGroup={reorderGroup}
                      onDeleteGroup={deleteGroup}
                    />
                  </div>
                </div>
              </div>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <NavigationMenuItems actions={desktopActions} />
          </ContextMenuContent>
        </ContextMenu>
        <Dialog
          open={settingsOpen}
          onOpenChange={(open) => {
            if (open) openSettings();
            else void closeSettings();
          }}
        >
          <DialogContent
            variant="workspace"
            layout="custom"
            showCloseButton={false}
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              if (event.isComposing) event.preventDefault();
            }}
            id="raytab-settings"
            aria-label={settingsLabel}
          >
            <DialogTitle className="sr-only">{settingsLabel}</DialogTitle>
            <Suspense
              fallback={
                <p className="p-6 text-sm text-muted-foreground" role="status">
                  {t('settings.loading')}
                </p>
              }
            >
              <SettingsPanel
                initialTab={settingsTab}
                expandSearchEngines={expandSearchEngines}
                importGroupId={displayedGroup?.id}
                ref={settingsRef}
                onClose={closeSettings}
              />
            </Suspense>
          </DialogContent>
        </Dialog>
        {error && (
          <div className="load-error" role="alert">
            <span>{storedErrorMessage(error)}</span>
            <Button type="button" onClick={() => void refresh()}>
              {t('messages.retry')}
            </Button>
          </div>
        )}
        {groupDeletionConfirmation}
        {groupNameTarget && (
          <NameDialog
            anchor={groupNameTarget.anchor}
            title={groupNameTarget.item ? t('navigation.editGroup') : t('messages.newGroup')}
            initialIcon={groupNameTarget.item?.icon ?? 'auto'}
            initialName={groupNameTarget.item?.name}
            onSave={handleGroupNameSave}
            onClose={() => setGroupNameTarget(null)}
          />
        )}
        {groupToMove && state && (
          <MoveDialog
            title={t('navigation.deleteNamedGroup', { name: groupToMove.name })}
            description={t('messages.chooseAGroupToReceiveAllSitesAndFolders')}
            groups={deletionDestinations(state, groupToMove)}
            folders={[]}
            initialGroupId={state.local.activeGroup.normal}
            allowFolders={false}
            destructive
            confirmLabel={t('messages.deleteAndMoveContents')}
            onMove={async (destinationGroupId) => {
              const destination = groupTabs.find((group) => group.id === destinationGroupId);
              if (!destination) throw new AppError('messages.theDestinationGroupDoesNotExist');
              await dispatch({
                type: 'delete-group',
                destinationSpaceId: 'normal',
                spaceId: 'normal',
                id: groupToMove.id,
                destinationGroupId,
              });
              return true;
            }}
            onClose={() => setGroupToMove(null)}
          />
        )}
      </main>
      <Toaster theme={settings.theme} offset={{ bottom: 24 }} mobileOffset={{ bottom: 24 }} />
    </TooltipProvider>
  );
}
