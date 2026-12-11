import { useRef, type ReactNode, type Ref, type CSSProperties } from 'react';
import { Controller } from 'react-hook-form';
import { RadioGroup } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Crop, Globe2, LoaderCircle, Sparkles, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useShallow } from 'zustand/react/shallow';
import { selectEffectiveSettings, useRayTabStore } from '@/storage/store';
import { siteIconBackgroundSchema } from '@/storage/model';
import { SiteIcon } from './SiteIcon';
import { draftIcon, type SiteEditorForm, type SiteForm } from './navigation-form-schemas';
import { type useSiteIconDraft, iconTextFromName } from './useSiteIconDraft';
import { useBlobPreview } from './site-draft';
const BACKGROUND_COLORS = [
  { color: '#ffffff', label: 'navigation.colors.white' },
  { color: '#262626', label: 'navigation.colors.black' },
  { color: '#1677ff', label: 'navigation.colors.blue' },
  { color: '#13c2c2', label: 'navigation.colors.cyan' },
  { color: '#52c41a', label: 'navigation.colors.green' },
  { color: '#fadb14', label: 'navigation.colors.yellow' },
  { color: '#fa8c16', label: 'navigation.colors.orange' },
  { color: '#f5222d', label: 'navigation.colors.red' },
  { color: '#eb2f96', label: 'navigation.colors.pink' },
  { color: '#64748b', label: 'navigation.colors.slate' },
  { color: '#8b5e3c', label: 'navigation.colors.brown' },
  { color: '#722ed1', label: 'navigation.colors.purple' },
];

const pickerColors = BACKGROUND_COLORS.slice(2)
  .map(({ color }) => color)
  .join(',');
function IconPalette({
  id,
  background,
  onChange,
  busy,
}: {
  id: string;
  background: SiteForm['iconBackground'];
  onChange: (value: SiteForm['iconBackground']) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="site-edit-palette" role="group" aria-labelledby={`${id}-color`}>
      <button
        type="button"
        className="site-edit-auto-color"
        aria-label={t('navigation.automaticBackground')}
        title={t('navigation.automaticBackground')}
        aria-pressed={background.mode === 'auto'}
        disabled={busy}
        onClick={() => onChange({ mode: 'auto' })}
      >
        <Sparkles className="ui-icon-compact" aria-hidden="true" />
      </button>
      {BACKGROUND_COLORS.map(({ color, label }) => (
        <button
          key={color}
          type="button"
          className="site-edit-color"
          style={{ '--icon-color': color } as CSSProperties}
          aria-label={t(label)}
          title={t(label)}
          aria-pressed={background.mode === 'color' && background.color === color}
          disabled={busy}
          onClick={() => onChange({ mode: 'color', color })}
        >
          {background.mode === 'color' && background.color === color && (
            <Check className="ui-icon-compact" aria-hidden="true" />
          )}
        </button>
      ))}
      <label
        className="site-edit-custom-color"
        title={t('navigation.customBackground')}
        data-state={
          background.mode === 'color' &&
          !BACKGROUND_COLORS.some((option) => option.color === background.color)
            ? 'checked'
            : 'unchecked'
        }
      >
        <input
          type="color"
          aria-label={t('navigation.customColor')}
          value={background.mode === 'color' ? background.color : BACKGROUND_COLORS[2].color}
          disabled={busy}
          onChange={(event) => onChange({ mode: 'color', color: event.target.value })}
        />
        <span
          className="site-edit-picker-preview"
          aria-hidden="true"
          style={
            {
              '--picker-colors': `conic-gradient(${pickerColors})`,
            } as CSSProperties
          }
        />
      </label>
    </div>
  );
}

export function SiteIconFields({
  form,
  draft,
  busy,
  expanded,
  setExpanded,
  iconSection,
  id,
  children,
}: {
  form: SiteEditorForm;
  draft: ReturnType<typeof useSiteIconDraft>;
  busy: boolean;
  expanded: boolean;
  setExpanded: (open: boolean) => void;
  iconSection: Ref<HTMLDivElement>;
  id: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const settings = useRayTabStore(useShallow(selectEffectiveSettings))!;
  const imageInput = useRef<HTMLInputElement>(null);
  const { errors } = form.formState;
  const {
    selectedSource,
    selectedImageSource,
    selectedResourceId,
    selectedImage,
    fetching,
    openingCrop,
    selectIconSource,
    autoFetch,
    openCrop,
  } = draft;
  const values = form.watch();
  const previewUrl = useBlobPreview(selectedImage?.blob);
  const previewSite = {
    title: values.title.trim() || t('messages.addSite'),
    url: values.url,
    iconBackground: siteIconBackgroundSchema.parse(values.iconBackground),
    icon: draftIcon({
      ...values,
      textIcon: values.textIcon.trim() || iconTextFromName(values.title),
    }),
  };
  return (
    <>
      <div className="flex items-center gap-2">
        <aside
          className="site-edit-preview flex min-w-0 flex-1 items-center gap-2 [--home-title-shadow:none]"
          aria-label={t('navigation.iconPreview')}
        >
          <div
            className="site-edit-preview-stage"
            style={{ '--site-icon-radius': `${settings.iconRadius}%` } as CSSProperties}
            aria-busy={fetching}
          >
            {fetching && !selectedResourceId ? (
              <LoaderCircle className="site-edit-preview-empty spin" size={24} aria-hidden="true" />
            ) : selectedSource === 'resource' && !selectedResourceId ? (
              <Upload className="site-edit-preview-empty" size={28} aria-hidden="true" />
            ) : selectedSource === 'auto' && !selectedResourceId ? (
              <Globe2 className="site-edit-preview-empty" size={28} aria-hidden="true" />
            ) : (
              <SiteIcon site={previewSite} previewUrl={previewUrl} size="preview" />
            )}
          </div>
          <div className="grid min-w-0 gap-0.5 text-xs">
            {settings.showSiteTitle && values.title?.trim() && (
              <span className="truncate font-medium">{values.title.trim()}</span>
            )}
            <span role="status" className="text-muted-foreground">
              {t(
                fetching
                  ? 'navigation.fetchingIcon'
                  : selectedResourceId
                    ? 'navigation.iconReady'
                    : selectedSource === 'text'
                      ? 'navigation.textIcon'
                      : 'navigation.iconPreview',
              )}
            </span>
          </div>
        </aside>
        {selectedImageSource === 'auto' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-skip-icon-fetch
            aria-label={t('navigation.fetchIcon')}
            onClick={() => void autoFetch()}
            disabled={busy || fetching}
          >
            {fetching ? (
              <LoaderCircle className="spin" size={14} aria-hidden="true" />
            ) : (
              <Globe2 className="ui-icon-action" aria-hidden="true" />
            )}
            {t(
              fetching
                ? 'navigation.fetchingIcon'
                : selectedResourceId
                  ? 'navigation.refreshIcon'
                  : 'navigation.getIcon',
            )}
          </Button>
        )}
      </div>
      {errors.websiteResourceId && selectedImageSource === 'auto' && (
        <div>
          <p className="form-error" role="alert">
            {errors.websiteResourceId.message?.startsWith('navigation.')
              ? t(errors.websiteResourceId.message)
              : errors.websiteResourceId.message}
          </p>
          <div className="mt-1 flex flex-wrap gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy || fetching}
              onClick={() => void autoFetch()}
            >
              {t('messages.retry')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => selectIconSource('text')}
            >
              {t('navigation.useTextIcon')}
            </Button>
          </div>
        </div>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="justify-self-start"
        aria-controls={id + '-custom'}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {t('navigation.customizeIconLocation')}
        <ChevronDown className={expanded ? 'rotate-180' : undefined} aria-hidden="true" />
      </Button>
      <div id={id + '-custom'} hidden={!expanded}>
        <div
          ref={iconSection}
          className="site-edit-icons"
          role="group"
          aria-label={t('navigation.iconSection')}
        >
          {children}
          <div className="site-edit-icon-workspace">
            <RadioGroup.Root
              className="site-edit-icon-options"
              value={selectedSource}
              disabled={busy}
              aria-label={t('navigation.iconSource')}
              onValueChange={(source) => {
                if (source === 'auto' || source === 'text' || source === 'resource')
                  selectIconSource(source);
              }}
            >
              <RadioGroup.Item value="auto" className="site-edit-icon-choice">
                {t('navigation.websiteIcon')}
              </RadioGroup.Item>
              <RadioGroup.Item value="text" className="site-edit-icon-choice">
                {t('navigation.textIcon')}
              </RadioGroup.Item>
              <RadioGroup.Item value="resource" className="site-edit-icon-choice">
                {t('navigation.upload')}
              </RadioGroup.Item>
            </RadioGroup.Root>
            {selectedImageSource && (
              <div className="site-edit-icon-actions flex min-w-0 flex-wrap items-center gap-1.5">
                {selectedImageSource === 'resource' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => imageInput.current?.click()}
                  >
                    <Upload className="ui-icon-action" aria-hidden="true" />
                    {t(selectedResourceId ? 'navigation.replaceImage' : 'navigation.chooseImage')}
                  </Button>
                )}
                {selectedResourceId && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy || openingCrop}
                    onClick={() => void openCrop()}
                  >
                    {openingCrop ? (
                      <LoaderCircle className="spin" size={14} />
                    ) : (
                      <Crop className="ui-icon-action" aria-hidden="true" />
                    )}
                    {t('navigation.cropIcon')}
                  </Button>
                )}
                {selectedImage && selectedImage.blob !== selectedImage.original && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={draft.restoreOriginal}
                  >
                    {t('navigation.originalImage')}
                  </Button>
                )}
              </div>
            )}
            <input
              ref={imageInput}
              type="file"
              hidden
              disabled={busy}
              accept="image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon,image/svg+xml,.ico,.svg"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) draft.upload(file);
                event.target.value = '';
              }}
            />
            {selectedSource === 'text' && (
              <div className="site-edit-icon-actions site-edit-text-row">
                <Label htmlFor={`${id}-text`} className="text-xs">
                  {t('navigation.iconText')}
                </Label>
                <Input
                  id={`${id}-text`}
                  {...draft.textField}
                  aria-invalid={Boolean(errors.textIcon)}
                  aria-describedby={errors.textIcon ? `${id}-text-error` : undefined}
                  disabled={busy}
                />
                {errors.textIcon && (
                  <p id={`${id}-text-error`} className="form-error" role="alert">
                    {t(errors.textIcon.message!)}
                  </p>
                )}
              </div>
            )}
          </div>
          {errors.uploadResourceId && selectedSource === 'resource' && (
            <p className="form-error" role="alert">
              {errors.uploadResourceId.message === 'navigation.uploadRequired'
                ? t('navigation.uploadRequired')
                : errors.uploadResourceId.message}
            </p>
          )}
          <div className="site-edit-color-field">
            <span id={`${id}-color`} className="text-xs font-medium">
              {t('navigation.iconColor')}
            </span>
            <Controller
              control={form.control}
              name="iconBackground"
              render={({ field }) => (
                <IconPalette
                  id={id}
                  background={field.value}
                  onChange={draft.editBackground}
                  busy={busy}
                />
              )}
            />
            {errors.iconBackground && (
              <p className="form-error" role="alert">
                {t('navigation.invalidIcon')}
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
