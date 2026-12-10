import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useImperativeHandle,
  type ReactNode,
  type Ref,
} from 'react';
import { ChevronDown, Cloud, LayoutGrid, Palette, SlidersHorizontal, X } from 'lucide-react';
import { ToggleGroup } from 'radix-ui';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { RayTabMark } from '@/components/ui/raytab-mark';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { selectEffectiveSettings, useRayTabStore } from '@/storage/store';
import { errorMessage } from '@/lib/errors';
import type { SpaceSettings } from '@/storage/model';
import { SearchEngineSettings, type SaveSettings } from './SettingsForms';
import {
  RangeSetting,
  SettingsSection,
  SettingsSelect,
  ThemeSetting,
  Toggle,
  type DraftReporter,
} from './SettingsControls';
import { WallpaperSettings } from './WallpaperSettings';
import './settings.css';

const SyncSettings = lazy(() =>
  import('./SyncSettings').then((module) => ({ default: module.SyncSettings })),
);

const settingsPartition = 'normal';
export const settingsTabs = ['appearance', 'layout', 'general', 'data'] as const;
export type SettingsTab = (typeof settingsTabs)[number];

const tabIcons = {
  appearance: Palette,
  layout: LayoutGrid,
  general: SlidersHorizontal,
  data: Cloud,
};

const radiusPresets = [
  ['square', 12],
  ['rounded', 24],
  ['circle', 50],
] as const;

export type SettingsHandle = { canClose: () => Promise<boolean> };

export default function SettingsPanel({
  ref,
  onClose,
  importGroupId,
  initialTab = 'appearance',
  expandSearchEngines = false,
}: {
  ref?: Ref<SettingsHandle>;
  onClose: () => void;
  importGroupId?: string;
  initialTab?: SettingsTab;
  expandSearchEngines?: boolean;
}) {
  const { t } = useTranslation();
  const settings = useRayTabStore(
    useShallow((store) => selectEffectiveSettings(store, settingsPartition)),
  )!;
  const savedSettings = useRayTabStore((store) => store.state?.normalSettings)!;
  const dispatch = useRayTabStore((store) => store.dispatch);
  const previewSettings = useRayTabStore((store) => store.previewSettings);
  const clearPreview = useRayTabStore((store) => store.clearSettingsPreview);
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [showSearchEngines, setShowSearchEngines] = useState(expandSearchEngines);
  const [visited, setVisited] = useState<Set<SettingsTab>>(() => new Set([initialTab]));
  const [drafts, setDrafts] = useState<Record<string, { dirty: boolean; busy: boolean }>>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [failedPatch, setFailedPatch] = useState<Partial<SpaceSettings>>({});
  const [hasSaved, setHasSaved] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [confirm, confirmation] = useConfirm();
  const content = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const currentTab = useRef<SettingsTab>(initialTab);
  const scrollPositions = useRef<Partial<Record<SettingsTab, number>>>({});
  const hasDraft = Object.values(drafts).some((draft) => draft.dirty);
  const busy = saving || Object.values(drafts).some((draft) => draft.busy);
  const canRetry = Object.keys(failedPatch).length > 0;
  const saveStatus = busy
    ? 'settings.saving'
    : failure || canRetry
      ? 'settings.unsaved'
      : hasDraft
        ? 'settings.pendingChanges'
        : undefined;

  useEffect(() => {
    tabRefs.current[initialTab]?.focus({ preventScroll: true });
  }, [initialTab]);

  const changeTab = useCallback((tab: SettingsTab) => {
    if (content.current) scrollPositions.current[currentTab.current] = content.current.scrollTop;
    currentTab.current = tab;
    setActiveTab(tab);
    setVisited((current) => new Set([...current, tab]));
  }, []);

  useLayoutEffect(() => {
    content.current?.scrollTo({ top: scrollPositions.current[activeTab] ?? 0 });
  }, [activeTab]);

  useEffect(
    () => () => {
      clearPreview(settingsPartition);
    },
    [clearPreview],
  );

  const report: DraftReporter = useCallback((id, dirty, busy) => {
    setDrafts((current) =>
      current[id]?.dirty === dirty && current[id]?.busy === busy
        ? current
        : { ...current, [id]: { dirty, busy } },
    );
  }, []);

  const persistSettings = useCallback(
    async (patch: Partial<SpaceSettings>, assets?: Map<string, Blob>, retryable = false) => {
      if (retryable || 'background' in patch) previewSettings(settingsPartition, patch);
      setSaving(true);
      const persist = () =>
        dispatch({ type: 'settings', spaceId: settingsPartition, patch }, assets);
      const operation = queue.current.then(persist, persist);
      queue.current = operation;
      try {
        await operation;
        clearPreview(settingsPartition, patch);
        setFailedPatch((current) =>
          Object.fromEntries(Object.entries(current).filter(([key]) => !(key in patch))),
        );
        setFailure(undefined);
        setHasSaved(true);
      } catch (reason) {
        setFailure(errorMessage(reason));
        setFailedPatch((current) =>
          retryable
            ? { ...current, ...patch }
            : Object.fromEntries(Object.entries(current).filter(([key]) => !(key in patch))),
        );
        throw reason;
      } finally {
        if (queue.current === operation) setSaving(false);
      }
    },
    [dispatch, previewSettings, clearPreview],
  );

  const save: SaveSettings = persistSettings;
  const update = (patch: Partial<SpaceSettings>) =>
    void persistSettings(patch, undefined, true).catch((reason: unknown) =>
      toast.error(errorMessage(reason)),
    );
  const preview = (patch: Partial<SpaceSettings>) => previewSettings(settingsPartition, patch);

  const canClose = async () => {
    if (busy) {
      toast.info(t('settings.waitForSave'));
      return false;
    }
    const unsavedPreview = useRayTabStore.getState().settingsPreview;
    if (hasDraft || unsavedPreview?.spaceId === settingsPartition) {
      if (
        !(await confirm({
          title: t('settings.discardTitle'),
          description: t('settings.discardDescription'),
          confirmText: t('settings.discard'),
          cancelText: t('settings.keepEditing'),
          variant: 'destructive',
        }))
      )
        return false;
    }
    clearPreview(settingsPartition);
    return true;
  };

  useImperativeHandle(ref, () => ({ canClose }));

  const numberRange = (
    key: 'maxCardsPerRow' | 'overlay',
    min: number,
    max: number,
    step: number,
    format?: (value: number) => string,
  ) => (
    <RangeSetting
      label={t('settings.fields.' + key)}
      value={settings[key]}
      min={min}
      max={max}
      step={step}
      format={format}
      onPreview={(value) => preview({ [key]: value })}
      onCommit={(value) => update({ [key]: value })}
    />
  );

  const toggle = (
    key:
      | 'showSiteTitle'
      | 'showSearch'
      | 'showClock'
      | 'showDate'
      | 'showLunar'
      | 'showGreeting'
      | 'hour12'
      | 'openInNewTab',
  ) => (
    <Toggle
      label={t('settings.fields.' + key)}
      checked={settings[key]}
      onChange={(value) => update({ [key]: value })}
    />
  );

  const iconSizePatch = (size: number) => {
    const cardSize = Math.max(80, Math.min(160, Math.round((size * 2) / 5) * 5));
    const iconSpacing = Math.round(Math.max(14, Math.min(34, size * 0.42)) / 2) * 2;
    return { cardSize, iconSizeRatio: Math.max(0.28, size / cardSize), iconSpacing };
  };
  const activeRadiusPreset =
    settings.iconRadius <= 16 ? 'square' : settings.iconRadius >= 40 ? 'circle' : 'rounded';

  const retry = () => {
    const pending = useRayTabStore.getState().settingsPreview;
    const patch = { ...failedPatch };
    if (pending?.spaceId === settingsPartition)
      for (const key of Object.keys(patch) as (keyof SpaceSettings)[])
        if (key in pending.patch) Object.assign(patch, { [key]: pending.patch[key] });
    void persistSettings(patch, undefined, true).catch((reason: unknown) =>
      toast.error(errorMessage(reason)),
    );
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const currentIndex = settingsTabs.indexOf(activeTab);
    let nextIndex = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % settingsTabs.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + settingsTabs.length) % settingsTabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = settingsTabs.length - 1;
    }
    if (nextIndex >= 0) {
      event.preventDefault();
      const nextTab = settingsTabs[nextIndex];
      changeTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  const panel = (tab: SettingsTab, children: ReactNode) =>
    visited.has(tab) && (
      <div
        key={tab}
        id={`settings-tabpanel-${tab}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
        className="settings-panel-content"
        hidden={activeTab !== tab}
        tabIndex={0}
      >
        {children}
      </div>
    );

  return (
    <div className="settings-panel-root relative flex min-h-0 min-w-0 flex-1">
      <aside className="settings-rail shrink-0">
        <span className="settings-brand-mark" aria-hidden="true">
          <RayTabMark className="size-4" />
        </span>
        <nav
          className="settings-tabs-nav"
          role="tablist"
          aria-label={t('settings.categories')}
          aria-orientation="vertical"
          onKeyDown={handleTabKeyDown}
        >
          {settingsTabs.map((tab) => {
            const Icon = tabIcons[tab];
            return (
              <button
                key={tab}
                ref={(el) => {
                  tabRefs.current[tab] = el;
                }}
                role="tab"
                type="button"
                id={`settings-tab-${tab}`}
                aria-selected={activeTab === tab}
                aria-controls={`settings-tabpanel-${tab}`}
                tabIndex={activeTab === tab ? 0 : -1}
                className="settings-nav-tab"
                onClick={() => changeTab(tab)}
              >
                <Icon className="size-[17px] shrink-0" aria-hidden="true" />
                <span className="truncate">{t('settings.tabs.' + tab)}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      <div className="settings-main flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="settings-header shrink-0">
          <div className="settings-heading">
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h1 className="text-[15px] font-semibold leading-5 tracking-tight">
                {t('settings.tabs.' + activeTab)}
              </h1>
              <div
                className={saveStatus ? 'settings-autosave' : 'sr-only'}
                role="status"
                aria-label={t('settings.saveStatus')}
              >
                {saveStatus ? t(saveStatus) : hasSaved && t('settings.saved')}
                {canRetry && (
                  <Button type="button" variant="ghost" size="xs" disabled={saving} onClick={retry}>
                    {t('settings.retry')}
                  </Button>
                )}
              </div>
            </div>
            <p className="text-[11.5px] leading-4 text-muted-foreground">
              {t('settings.tabDescriptions.' + activeTab)}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="settings-close"
            aria-label={t('settings.close')}
            onClick={onClose}
          >
            <X className="ui-icon-action" aria-hidden="true" />
          </Button>
        </header>

        <div className="settings-content flex-1" ref={content}>
          {failure && canRetry && (
            <p className="mb-3 wrap-anywhere text-xs leading-5 text-destructive" role="alert">
              {failure}
            </p>
          )}

          {panel(
            'appearance',
            <>
              <SettingsSection title={t('settings.theme')}>
                <ThemeSetting value={settings.theme} onChange={(theme) => update({ theme })} />
              </SettingsSection>
              <SettingsSection title={t('settings.sections.wallpaper')}>
                <WallpaperSettings
                  settings={settings}
                  savedUrl={savedSettings.onlineWallpaperUrl}
                  save={save}
                  report={report}
                  onUpdate={update}
                  onPreview={preview}
                />
                {numberRange('overlay', 0, 0.8, 0.05, (value) => Math.round(value * 100) + '%')}
              </SettingsSection>
            </>,
          )}

          {panel(
            'layout',
            <>
              <SettingsSection title={t('settings.sections.iconAppearance')}>
                <RangeSetting
                  label={t('settings.iconSize')}
                  value={Math.round(settings.cardSize * settings.iconSizeRatio)}
                  min={22}
                  max={104}
                  step={1}
                  format={(value) => value + 'px'}
                  onPreview={(value) => preview(iconSizePatch(value))}
                  onCommit={(value) => update(iconSizePatch(value))}
                />
                <div className="grid gap-2 py-2">
                  <span className="text-[13px] font-[450]">{t('settings.fields.iconRadius')}</span>
                  <ToggleGroup.Root
                    type="multiple"
                    orientation="horizontal"
                    className="settings-segmented grid-cols-3"
                    aria-label={t('settings.fields.iconRadius')}
                    value={[activeRadiusPreset]}
                    onValueChange={(next) => {
                      const selected = next.at(-1);
                      const match = radiusPresets.find(([key]) => key === selected);
                      if (match) update({ iconRadius: match[1] });
                    }}
                  >
                    {radiusPresets.map(([key]) => (
                      <ToggleGroup.Item key={key} value={key} className="settings-segmented-item">
                        {t('settings.iconRadiusPresets.' + key)}
                      </ToggleGroup.Item>
                    ))}
                  </ToggleGroup.Root>
                </div>
                {numberRange('maxCardsPerRow', 4, 12, 1)}
                {toggle('showSiteTitle')}
              </SettingsSection>

              <SettingsSection title={t('settings.sections.clock')}>
                <div className="grid gap-2 py-2">
                  <span className="text-[13px] font-[450]">{t('settings.sidebar')}</span>
                  <ToggleGroup.Root
                    type="multiple"
                    orientation="horizontal"
                    className="settings-segmented grid-cols-3"
                    aria-label={t('settings.sidebar')}
                    value={[settings.sidebarMode]}
                    onValueChange={(next) => {
                      const selected = next.at(-1);
                      if (selected)
                        update({ sidebarMode: selected as SpaceSettings['sidebarMode'] });
                    }}
                  >
                    {(['always', 'auto', 'hidden'] as const).map((mode) => (
                      <ToggleGroup.Item key={mode} value={mode} className="settings-segmented-item">
                        {t('settings.sidebarModes.' + mode)}
                      </ToggleGroup.Item>
                    ))}
                  </ToggleGroup.Root>
                </div>
                {settings.sidebarMode !== 'hidden' && (
                  <div className="grid gap-2 py-2">
                    <span className="text-[13px] font-[450]">{t('settings.sidebarPosition')}</span>
                    <ToggleGroup.Root
                      type="multiple"
                      orientation="horizontal"
                      className="settings-segmented grid-cols-3"
                      aria-label={t('settings.sidebarPosition')}
                      value={[settings.sidebarPosition]}
                      onValueChange={(next) => {
                        const selected = next.at(-1);
                        if (selected)
                          update({
                            sidebarPosition: selected as SpaceSettings['sidebarPosition'],
                          });
                      }}
                    >
                      {(['left', 'center', 'right'] as const).map((position) => (
                        <ToggleGroup.Item
                          key={position}
                          value={position}
                          className="settings-segmented-item"
                        >
                          {t('settings.sidebarPositions.' + position)}
                        </ToggleGroup.Item>
                      ))}
                    </ToggleGroup.Root>
                  </div>
                )}
                {toggle('showSearch')}
                {toggle('showClock')}
                {settings.showClock && (
                  <div className="settings-clock-sub">
                    {toggle('hour12')}
                    {toggle('showDate')}
                    {toggle('showLunar')}
                    {toggle('showGreeting')}
                  </div>
                )}
              </SettingsSection>
            </>,
          )}

          {panel(
            'general',
            <SettingsSection title={t('settings.sections.preferences')}>
              <SettingsSelect
                label={t('settings.fields.language')}
                value={settings.language}
                options={[
                  ['zh-CN', '简体中文'],
                  ['en', 'English'],
                ]}
                onChange={(value) => update({ language: value as SpaceSettings['language'] })}
              />
              {toggle('openInNewTab')}
              <div className="border-t border-[var(--glass-card-border)]">
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center justify-between gap-2 py-2 text-left text-[13px] font-[450] text-foreground transition-opacity hover:opacity-80"
                  aria-expanded={showSearchEngines}
                  aria-controls="settings-search-engines"
                  onClick={() => setShowSearchEngines((open) => !open)}
                >
                  <span>{t('settings.manageSearchEngines')}</span>
                  <ChevronDown
                    className={
                      showSearchEngines
                        ? 'size-4 shrink-0 rotate-180 text-muted-foreground transition-transform'
                        : 'size-4 shrink-0 text-muted-foreground transition-transform'
                    }
                    aria-hidden="true"
                  />
                </button>
                <div
                  id="settings-search-engines"
                  className="border-t border-[var(--glass-card-border)] pt-2 pb-1"
                  hidden={!showSearchEngines}
                >
                  <SearchEngineSettings settings={savedSettings} save={save} report={report} />
                </div>
              </div>
            </SettingsSection>,
          )}

          {panel(
            'data',
            <Suspense fallback={<p role="status">{t('settings.loading')}</p>}>
              <SyncSettings
                report={report}
                importGroupId={importGroupId}
                localBusy={['bookmark-import', 'backup-export', 'backup-restore'].some(
                  (id) => drafts[id]?.busy,
                )}
              />
            </Suspense>,
          )}
        </div>
      </div>
      {confirmation}
    </div>
  );
}
