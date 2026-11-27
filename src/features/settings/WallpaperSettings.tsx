import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { SpaceSettings } from '@/storage/model';
import { gradientPresets, nextFeaturedPhoto } from '@/features/appearance/wallpapers';
import { LocalWallpaperForm, WallpaperForm, type SaveSettings } from './SettingsForms';
import { SettingsSelect, type DraftReporter } from './SettingsControls';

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
  const sourceLabel =
    settings.background === 'custom'
      ? settings.wallpaperId
        ? t('settings.localWallpaper')
        : settings.onlineWallpaperUrl
          ? t('settings.wallpaperEditor.onlineImage')
          : t('settings.wallpaperEditor.defaultImage')
      : t('settings.wallpaperEditor.current');

  return (
    <div className="grid min-w-0 gap-3">
      <div className="setting-row">
        <span>{sourceLabel}</span>
        {/* Reuse the renderer's current image, including its local cache and live previews. */}
        <span className="settings-wallpaper-preview" aria-hidden="true" />
      </div>
      <SettingsSelect
        label={t('settings.wallpaperSource')}
        value={settings.background}
        options={['gradient', 'bing', 'unsplash', 'custom', 'color'].map(
          (value) => [value, t('settings.backgrounds.' + value)] as const,
        )}
        onChange={(value) => onUpdate({ background: value as SpaceSettings['background'] })}
      />
      {settings.background === 'gradient' && (
        <div className="gradient-options" role="group" aria-label={t('settings.gradient')}>
          {gradientPresets.map((gradient, index) => (
            <Button
              type="button"
              variant="choice"
              size="choice"
              key={gradient}
              style={{ backgroundImage: gradient }}
              aria-label={t('settings.gradientNamed', { number: index + 1 })}
              aria-pressed={settings.gradient === gradient}
              onClick={() => onUpdate({ gradient })}
            >
              {settings.gradient === gradient && (
                <span className="rounded-full bg-black/60 p-1 text-white" aria-hidden="true">
                  <Check className="size-3" />
                </span>
              )}
            </Button>
          ))}
        </div>
      )}
      {settings.background === 'unsplash' && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-end"
          onClick={() =>
            onUpdate({ featuredPhotoUrl: nextFeaturedPhoto(settings.featuredPhotoUrl) })
          }
        >
          {t('settings.nextPhoto')}
        </Button>
      )}
      {settings.background === 'color' && (
        <div className="setting-row setting-control-row">
          <label htmlFor="settings-solid-color">{t('settings.fields.solidColor')}</label>
          <input
            id="settings-solid-color"
            className="settings-color-input"
            type="color"
            value={settings.solidColor}
            onChange={(event) => onPreview({ solidColor: event.target.value })}
            onBlur={(event) => onUpdate({ solidColor: event.target.value })}
          />
        </div>
      )}
      <div
        className="settings-panel-content grid min-w-0 gap-4"
        hidden={settings.background !== 'custom'}
      >
        <LocalWallpaperForm save={save} report={report} />
        <WallpaperForm url={savedUrl} save={save} report={report} />
      </div>
    </div>
  );
}
