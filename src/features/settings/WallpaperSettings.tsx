import { Check, RefreshCw } from 'lucide-react';
import { ToggleGroup } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { SpaceSettings } from '@/storage/model';
import { gradientPresets, nextFeaturedPhoto } from '@/features/appearance/wallpapers';
import { LocalWallpaperForm, WallpaperForm, type SaveSettings } from './SettingsForms';
import type { DraftReporter } from './SettingsControls';

const backgroundSources = ['unsplash', 'bing', 'custom', 'gradient'] as const;

export function WallpaperSettings({
  settings,
  savedUrl,
  save,
  report,
  onUpdate,
  onPreview,
}: {
  settings: SpaceSettings;
  savedUrl?: string;
  save: SaveSettings;
  report: DraftReporter;
  onUpdate: (patch: Partial<SpaceSettings>) => void;
  onPreview: (patch: Partial<SpaceSettings>) => void;
}) {
  const { t } = useTranslation();
  const isColorMode = settings.background === 'gradient' || settings.background === 'color';
  const activeSource = settings.background === 'color' ? 'gradient' : settings.background;
  const sourceLabel =
    settings.background === 'custom'
      ? settings.wallpaperId
        ? t('settings.localWallpaper')
        : settings.onlineWallpaperUrl
          ? t('settings.wallpaperEditor.onlineImage')
          : t('settings.wallpaperEditor.defaultImage')
      : t('settings.backgrounds.' + settings.background);

  return (
    <div className="grid min-w-0 gap-3 py-2">
      <div className="settings-wallpaper-hero" aria-label={t('settings.wallpaperEditor.current')}>
        <div className="settings-wallpaper-hero-bar">
          <span className="settings-wallpaper-badge">{sourceLabel}</span>
          {settings.background === 'unsplash' && (
            <button
              type="button"
              className="settings-wallpaper-next"
              onClick={() =>
                onUpdate({ featuredPhotoUrl: nextFeaturedPhoto(settings.featuredPhotoUrl) })
              }
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              <span>{t('settings.nextPhoto')}</span>
            </button>
          )}
        </div>
      </div>

      <ToggleGroup.Root
        type="multiple"
        orientation="horizontal"
        className="settings-segmented grid-cols-4"
        aria-label={t('settings.wallpaperSource')}
        value={[activeSource]}
        onValueChange={(next) => {
          const selected = next.at(-1);
          if (selected) onUpdate({ background: selected as SpaceSettings['background'] });
        }}
      >
        {backgroundSources.map((source) => (
          <ToggleGroup.Item key={source} value={source} className="settings-segmented-item">
            {t('settings.backgrounds.' + source)}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>

      {isColorMode && (
        <div className="grid min-w-0 gap-3">
          <div className="gradient-options" role="group" aria-label={t('settings.gradient')}>
            {gradientPresets.map((gradient, index) => (
              <Button
                type="button"
                variant="choice"
                size="choice"
                key={gradient}
                style={{ backgroundImage: gradient }}
                aria-label={t('settings.gradientNamed', { number: index + 1 })}
                aria-pressed={settings.background === 'gradient' && settings.gradient === gradient}
                onClick={() => onUpdate({ background: 'gradient', gradient })}
              >
                {settings.background === 'gradient' && settings.gradient === gradient && (
                  <span className="rounded-full bg-black/60 p-1 text-white" aria-hidden="true">
                    <Check className="size-3" />
                  </span>
                )}
              </Button>
            ))}
          </div>
          <div className="setting-row setting-control-row border-t border-[var(--glass-card-border)] pt-2">
            <label htmlFor="settings-solid-color">{t('settings.fields.solidColor')}</label>
            <input
              id="settings-solid-color"
              className="settings-color-input"
              type="color"
              value={settings.solidColor}
              onChange={(event) =>
                onPreview({ background: 'color', solidColor: event.target.value })
              }
              onBlur={(event) => onUpdate({ background: 'color', solidColor: event.target.value })}
            />
          </div>
        </div>
      )}

      <div
        className="settings-panel-content grid min-w-0 gap-3.5 border-t border-[var(--glass-card-border)] pt-3"
        hidden={settings.background !== 'custom'}
      >
        <LocalWallpaperForm save={save} report={report} />
        <div className="border-t border-[var(--glass-card-border)] pt-3">
          <WallpaperForm url={savedUrl} save={save} report={report} />
        </div>
      </div>
    </div>
  );
}
