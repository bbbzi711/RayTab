import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { searchEngineSchema, type SearchEngine, type SpaceSettings } from '@/storage/model';
import { getSearchEngineIcon } from '@/features/navigation/brandIcons';
import { errorMessage } from '@/lib/errors';
import { prepareImage } from '@/lib/images';
import {
  FormError,
  useSettingsAction,
  SettingsFilePicker,
  useDraftStatus,
  type DraftReporter,
} from './SettingsControls';

export type SaveSettings = (
  patch: Partial<SpaceSettings>,
  assets?: Map<string, Blob>,
) => Promise<void>;

export const wallpaperFormSchema = z.object({
  url: z
    .string()
    .trim()
    .url('settings.invalidWallpaper')
    .refine((url) => {
      try {
        const parsed = new URL(url);
        return (
          ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
        );
      } catch {
        return false;
      }
    }, 'settings.invalidWallpaper'),
});

export function WallpaperForm({
  url,
  save,
  report,
}: {
  url?: string;
  save: SaveSettings;
  report: DraftReporter;
}) {
  const { t } = useTranslation();
  const form = useForm<z.infer<typeof wallpaperFormSchema>>({
    resolver: zodResolver(wallpaperFormSchema),
    defaultValues: { url: url ?? '' },
  });
  const { isDirty, isSubmitting, errors } = form.formState;
  useDraftStatus('wallpaper', isDirty, isSubmitting, report);
  const { reset } = form;
  useEffect(() => reset({ url: url ?? '' }, { keepDirtyValues: true }), [url, reset]);
  return (
    <form
      className="settings-form grid min-w-0 gap-2 text-sm"
      noValidate
      onSubmit={form.handleSubmit(async (values) => {
        try {
          await save({
            background: 'custom',
            onlineWallpaperUrl: values.url,
            wallpaperId: undefined,
          });
          form.reset(values);
        } catch (reason) {
          form.setError('root', { message: errorMessage(reason) });
        }
      })}
    >
      <div className="grid min-w-0 gap-1.5">
        <label htmlFor="online-wallpaper-url" className="text-xs font-medium text-muted-foreground">
          {t('settings.onlineWallpaper')}
        </label>
        <div className="flex min-w-0 items-center gap-2">
          <Input
            id="online-wallpaper-url"
            className="h-8 min-w-0 flex-1 text-xs"
            {...form.register('url')}
            placeholder="https://example.com/wallpaper.jpg"
            aria-invalid={Boolean(errors.url)}
            disabled={isSubmitting}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 px-3 text-xs"
            disabled={isSubmitting}
          >
            {t(isSubmitting ? 'settings.saving' : 'settings.useWallpaper')}
          </Button>
        </div>
      </div>
      <FormError error={errors.url} />
      <FormError error={errors.root} />
    </form>
  );
}

const wallpaperFileSchema = z.object({
  file: z.custom<FileList>(
    (value) => typeof FileList !== 'undefined' && value instanceof FileList && value.length === 1,
    'settings.chooseWallpaperFile',
  ),
});

export function LocalWallpaperForm({
  save,
  report,
}: {
  save: SaveSettings;
  report: DraftReporter;
}) {
  const { t } = useTranslation();
  const form = useForm<z.infer<typeof wallpaperFileSchema>>({
    resolver: zodResolver(wallpaperFileSchema),
  });
  const file = useWatch({ control: form.control, name: 'file' });
  const { isSubmitting: busy, errors } = form.formState;
  useDraftStatus('local-wallpaper', false, busy, report);

  const applyFile = form.handleSubmit(async ({ file }) => {
    form.clearErrors();
    try {
      const { id, blob } = await prepareImage(file[0], 'wallpaper');
      await save(
        { background: 'custom', wallpaperId: id, onlineWallpaperUrl: undefined },
        new Map([[id, blob]]),
      );
      form.reset();
    } catch (reason) {
      form.setError('root', { message: errorMessage(reason) });
    }
  });

  return (
    <form className="settings-form grid min-w-0 gap-2.5 text-sm" noValidate onSubmit={applyFile}>
      <SettingsFilePicker
        label={t('settings.localWallpaper')}
        format="PNG · JPG · WebP"
        file={file}
        accept="image/png,image/jpeg,image/webp"
        registration={form.register('file', {
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
            if (event.target.files?.length) void applyFile();
          },
        })}
        disabled={busy}
        invalid={Boolean(errors.file || errors.root)}
        actionLabel={busy ? t('settings.saving') : undefined}
      />
      <FormError error={errors.file && { message: t('settings.chooseWallpaperFile') }} />
      <FormError error={errors.root} />
    </form>
  );
}

const engineFormSchema = searchEngineSchema.omit({ id: true }).extend({
  name: z.string().trim().min(1, 'settings.required').max(80, 'settings.engineNameLength'),
});
const emptyEngine = { name: '', url: '' };

export function SearchEngineSettings({
  settings,
  save,
  report,
}: {
  settings: SpaceSettings;
  save: SaveSettings;
  report: DraftReporter;
}) {
  const { t } = useTranslation();
  const [editor, setEditor] = useState<{ id?: string }>();
  const editingId = editor?.id;
  const [confirm, confirmation] = useConfirm();
  const form = useForm<z.infer<typeof engineFormSchema>>({
    resolver: zodResolver(engineFormSchema),
    defaultValues: emptyEngine,
  });
  const removal = useSettingsAction<'delete'>();
  const { isDirty, isSubmitting, errors } = form.formState;
  const busy = isSubmitting || Boolean(removal.pending);
  useDraftStatus('search-engine', isDirty, busy, report);
  const { setFocus } = form;
  useEffect(() => {
    if (editor) setFocus('name');
  }, [editor, setFocus]);

  function closeEditor() {
    setEditor(undefined);
    form.reset(emptyEngine);
  }

  const openEditorFor = async (next?: { id?: string }) => {
    if (busy) return;
    if (
      isDirty &&
      !(await confirm({
        title: t('settings.discardTitle'),
        description: t('settings.discardDescription'),
        confirmText: t('settings.discard'),
        cancelText: t('settings.keepEditing'),
        variant: 'destructive',
      }))
    )
      return;
    if (!next) return closeEditor();
    const engine = settings.searchEngines.find((item) => item.id === next.id);
    setEditor(next);
    form.reset({ name: engine?.name ?? '', url: engine?.url ?? '' });
  };

  async function removeEngine(engine: SearchEngine) {
    const { id } = engine;
    const engines = settings.searchEngines.filter((item) => item.id !== id);
    if (!engines.length) return;
    if (
      !(await confirm({
        title: t('settings.deleteEngineTitle', { name: engine.name }),
        description: [
          t('settings.deleteEngineDescription'),
          settings.searchEngine === id
            ? t('settings.deleteActiveEngineDescription', {
                name: engines[0].name,
              })
            : '',
          editingId === id && isDirty ? t('settings.deleteEngineDraftDescription') : '',
        ]
          .filter(Boolean)
          .join(' '),
        confirmText: t('messages.delete'),
        cancelText: t('settings.cancel'),
        variant: 'destructive',
      }))
    )
      return;
    try {
      await save({
        searchEngines: engines,
        ...(settings.searchEngine === id ? { searchEngine: engines[0].id } : {}),
      });
      if (editingId === id) {
        closeEditor();
      }
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  }

  return (
    <div className="grid min-w-0 gap-3 pt-1">
      <ul className="search-engine-list divide-y divide-border">
        {settings.searchEngines.map((engine) => (
          <li className="search-engine-row" key={engine.id}>
            <div className="search-engine-info">
              {getSearchEngineIcon(engine.id, engine.name)}
              <span className="search-engine-copy">
                <span className="search-engine-name" title={engine.name}>
                  {engine.name}
                </span>
                <span className="search-engine-address" title={engine.url}>
                  {new URL(engine.url).hostname}
                </span>
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              aria-label={t('settings.editNamed', { name: engine.name })}
              title={t('settings.editNamed', { name: engine.name })}
              onClick={() => void openEditorFor({ id: engine.id })}
            >
              <Pencil className="ui-icon-action" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={busy || settings.searchEngines.length === 1}
              aria-label={t('settings.deleteNamed', { name: engine.name })}
              title={t('settings.deleteNamed', { name: engine.name })}
              onClick={() => void removal.run('delete', () => removeEngine(engine))}
            >
              <Trash2 className="ui-icon-action" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>

      {!editor ? (
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            disabled={busy || settings.searchEngines.length >= 20}
            onClick={() => void openEditorFor({})}
          >
            <Plus className="ui-icon-action" aria-hidden="true" />
            {t('settings.addSearchEngine')}
          </Button>
        </div>
      ) : (
        <div className="grid min-w-0 gap-3 border-t border-border pt-3">
          <h4 tabIndex={-1} className="text-xs font-semibold text-muted-foreground">
            {t(editingId ? 'settings.editSearchEngine' : 'settings.addSearchEngine')}
          </h4>
          <form
            aria-label={t('settings.editSearchEngine')}
            className="settings-form grid min-w-0 gap-3 text-sm"
            noValidate
            onSubmit={form.handleSubmit(async (values) => {
              try {
                const engine = { ...values, id: editingId ?? crypto.randomUUID() };
                await save({
                  searchEngines: editingId
                    ? settings.searchEngines.map((item) => (item.id === editingId ? engine : item))
                    : [...settings.searchEngines, engine],
                });
                closeEditor();
              } catch (reason) {
                form.setError('root', { message: errorMessage(reason) });
              }
            })}
          >
            <label>
              {t('settings.engineName')}
              <Input
                {...form.register('name')}
                maxLength={80}
                aria-invalid={Boolean(errors.name)}
                disabled={busy}
              />
            </label>
            <FormError error={errors.name} />
            <div className="grid min-w-0 gap-1.5">
              <label>
                {t('settings.engineUrl')}
                <Input
                  {...form.register('url')}
                  placeholder="https://example.com/search?q=%s"
                  aria-describedby="settings-engine-url-help"
                  aria-invalid={Boolean(errors.url)}
                  disabled={busy}
                />
              </label>
              <FormError error={errors.url} />
              <p id="settings-engine-url-help" className="text-xs leading-5 text-muted-foreground">
                {t('settings.engineHelp')}
              </p>
            </div>
            <FormError error={errors.root} />
            <div className="settings-form-actions">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void openEditorFor()}
              >
                {t('settings.cancel')}
              </Button>
              <Button
                type="submit"
                variant="default"
                size="sm"
                disabled={busy || (!editingId && settings.searchEngines.length >= 20)}
              >
                {t(editingId ? 'settings.save' : 'settings.add')}
              </Button>
            </div>
          </form>
        </div>
      )}
      {confirmation}
    </div>
  );
}
