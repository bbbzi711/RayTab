import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { gradientPresets } from '@/features/appearance/wallpapers';
import { useRayTabStore } from '@/storage/store';
import type { SyncConflict } from '@/sync/core/merge';
import { SettingsSection } from './SettingsControls';

const fieldLabels: Record<string, string> = {
  title: 'messages.name',
  name: 'messages.name',
  url: 'messages.url',
  icon: 'navigation.iconSection',
  iconBackground: 'navigation.iconColor',
  location: 'navigation.location',
  order: 'settings.copyFields.order',
  cardSize: 'settings.copyFields.cardSize',
  iconSizeRatio: 'settings.copyFields.iconRatio',
  searchEngine: 'settings.search',
  searchEngines: 'settings.manageSearchEngines',
  sidebarMode: 'settings.sidebar',
  sidebarPosition: 'settings.sidebarPosition',
  background: 'settings.wallpaperSource',
  gradient: 'settings.gradient',
  wallpaperId: 'settings.localWallpaper',
  onlineWallpaperUrl: 'settings.onlineWallpaper',
  featuredPhotoUrl: 'settings.backgrounds.unsplash',
};

function fieldLabel(field: string, t: TFunction) {
  return t(fieldLabels[field] ?? 'settings.fields.' + field, { defaultValue: field });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function summarize(
  field: string,
  value: unknown,
  t: TFunction,
  names: Map<string, string>,
): string {
  if (value == null) return t('settings.copyValues.none');
  if (typeof value === 'boolean') return t('settings.copyValues.' + (value ? 'on' : 'off'));
  if (typeof value === 'number') {
    if (field === 'overlay' || field === 'iconSizeRatio') return Math.round(value * 100) + '%';
    if (field === 'iconRadius') return value + '%';
    if (field === 'iconSpacing' || field === 'cardSize') return value + ' px';
    if (field === 'order') return String(value + 1);
    return String(value);
  }
  if (typeof value === 'string') {
    if (field === 'theme') return t('settings.themes.' + value, { defaultValue: value });
    if (field === 'sidebarMode')
      return t('settings.sidebarModes.' + value, { defaultValue: value });
    if (field === 'sidebarPosition')
      return t('settings.sidebarPositions.' + value, { defaultValue: value });
    if (field === 'background') return t('settings.backgrounds.' + value, { defaultValue: value });
    if (field === 'language')
      return value === 'zh-CN' ? '简体中文' : value === 'en' ? 'English' : value;
    if (field === 'gradient') {
      const index = gradientPresets.findIndex((gradient) => gradient === value);
      if (index >= 0) return t('settings.gradientNamed', { number: index + 1 });
    }
    return value;
  }
  const attributes = asRecord(value);
  if (!attributes) return t('settings.copyValues.none');
  if (field === 'location') {
    const { groupId, folderId, order } = attributes;
    return [
      ...[groupId, folderId]
        .filter((id): id is string => typeof id === 'string')
        .map((id) => names.get(id) ?? id),
      typeof order === 'number' && t('settings.copyValues.position', { number: order + 1 }),
    ]
      .filter(Boolean)
      .join(' / ');
  }
  if (field === 'icon')
    return typeof attributes.text === 'string'
      ? attributes.text
      : t(
          attributes.source === 'resource'
            ? 'settings.copyValues.uploadedIcon'
            : 'navigation.websiteIcon',
        );
  if (field === 'iconBackground')
    return typeof attributes.color === 'string'
      ? attributes.color
      : t('navigation.automaticBackground');
  if (Array.isArray(attributes.searchEngines) && field === 'searchEngines') {
    return attributes.searchEngines
      .map((item) => {
        const engine = asRecord(item);
        if (!engine || typeof engine.name !== 'string') return '';
        return engine.id === attributes.searchEngine
          ? t('settings.copyValues.selectedEngine', { name: engine.name })
          : engine.name;
      })
      .filter(Boolean)
      .join(' · ');
  }
  return [attributes.name, attributes.title, attributes.url]
    .filter((item) => typeof item === 'string')
    .join(' · ');
}

export function SyncConflictList({
  conflicts,
  disabled,
  onResolve,
}: {
  conflicts: SyncConflict[];
  disabled: boolean;
  onResolve: (conflict: SyncConflict, choice: 'local' | 'remote') => void;
}) {
  const { t } = useTranslation();
  const normal = useRayTabStore((store) => store.state?.data);
  const names = useMemo(() => {
    const names = new Map<string, string>();
    for (const item of normal?.groups ?? []) names.set(item.id, item.name);
    for (const item of normal?.folders ?? []) names.set(item.id, item.name);
    for (const item of normal?.sites ?? []) names.set(item.id, item.title);
    return names;
  }, [normal]);
  const sections = [
    { title: 'settings.localCopies', items: conflicts.filter((item) => item.applied) },
    { title: 'settings.conflicts', items: conflicts.filter((item) => !item.applied) },
  ];
  return sections.map(
    ({ title, items }) =>
      items.length > 0 && (
        <SettingsSection key={title} title={t(title)}>
          <div className="sync-conflicts">
            {items.map((item) => {
              const copy = item.applied === 'remote';
              const field = fieldLabel(item.field, t);
              const name =
                item.id === 'settings'
                  ? t('settings.title')
                  : (names.get(item.id) ?? t('settings.copyFields.' + item.entity));
              const title =
                item.field === '*' || !field ? name : t('settings.copyTitle', { name, field });
              return (
                <div className="sync-conflict" role="group" aria-label={title} key={item.key}>
                  <strong className="wrap-anywhere">{title}</strong>
                  <CandidateValues item={item} names={names} />
                  <div className="settings-form-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="form-action"
                      disabled={disabled}
                      onClick={() => onResolve(item, 'local')}
                    >
                      {t(copy ? 'settings.restoreLocalVersion' : 'settings.keepLocal')}
                    </Button>
                    <Button
                      type="button"
                      variant={copy ? 'ghost' : 'outline'}
                      size="form-action"
                      disabled={disabled}
                      onClick={() => onResolve(item, 'remote')}
                    >
                      {t(copy ? 'settings.dismissCopy' : 'settings.useRemote')}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </SettingsSection>
      ),
  );
}

function CandidateValues({ item, names }: { item: SyncConflict; names: Map<string, string> }) {
  const { t } = useTranslation();
  const local = asRecord(item.local);
  const remote = asRecord(item.remote);
  // Old conflicts saved both complete settings objects. Show only the settings that differed.
  const changedFields =
    item.id === 'settings' && item.field === '*' && local && remote
      ? [...new Set([...Object.keys(local), ...Object.keys(remote)])].filter(
          (field) => JSON.stringify(local[field]) !== JSON.stringify(remote[field]),
        )
      : undefined;
  const describe = (value: unknown) =>
    changedFields
      ? changedFields
          .map((field) =>
            t('settings.copyTitle', {
              name: fieldLabel(field, t),
              field: summarize(field, asRecord(value)?.[field], t, names),
            }),
          )
          .join(' / ')
      : summarize(item.field, value, t, names);
  return (
    <div>
      <small>
        {t(item.applied ? 'settings.savedLocalValue' : 'settings.localValue', {
          value: describe(item.local),
        })}
      </small>
      <small>
        {t(item.applied ? 'settings.adoptedRemoteValue' : 'settings.remoteValue', {
          value: describe(item.remote),
        })}
      </small>
    </div>
  );
}
