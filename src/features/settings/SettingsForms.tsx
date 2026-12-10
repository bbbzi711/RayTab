import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { searchEngineSchema, type SpaceSettings } from '@/storage/model';
import { getSearchEngineIcon } from '@/features/navigation/brandIcons';
import { useRayTabStore } from '@/storage/store';
import { errorMessage } from '@/lib/errors';
import { prepareImage } from '@/lib/images';
import {
  FormError,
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
  useEffect(() => () => reset({ url: '' }), [reset]);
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
  const { isSubmitting, errors } = form.formState;
  const [applying, setApplying] = useState(false);
  const busy = isSubmitting || applying;
  useDraftStatus('local-wallpaper', false, busy, report);
  const { reset } = form;
  useEffect(() => () => reset(), [reset]);

  const applyFile = async (picked: File) => {
    setApplying(true);
    form.clearErrors();
    try {
      const { id, blob } = await prepareImage(picked, 'wallpaper');
      await save(
        { background: 'custom', wallpaperId: id, onlineWallpaperUrl: undefined },
        new Map([[id, blob]]),
      );
      form.reset();
    } catch (reason) {
      form.setError('root', { message: errorMessage(reason) });
    } finally {
      setApplying(false);
    }
  };

  return (
    <form
      className="settings-form grid min-w-0 gap-2.5 text-sm"
      noValidate
      onSubmit={form.handleSubmit(async ({ file }) => {
        await applyFile(file[0]);
      })}
    >
      <SettingsFilePicker
        label={t('settings.localWallpaper')}
        format="PNG · JPG · WebP"
        file={file}
        accept="image/png,image/jpeg,image/webp"
        registration={form.register('file', {
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
            const picked = event.target.files?.[0];
            if (picked) void applyFile(picked);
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
  const [editingId, setEditingId] = useState<string>();
  const [editorOpen, setEditorOpen] = useState(false);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const [confirm, confirmation] = useConfirm();
  const schema = useMemo(
    () =>
      searchEngineSchema.omit({ id: true }).extend({
        name: z.string().trim().min(1, 'settings.required').max(80, 'settings.engineNameLength'),
      }),
    [],
  );
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', url: '' },
  });
  const removal = useForm<{ id: string }>({
    resolver: zodResolver(z.object({ id: z.string().min(1) })),
    defaultValues: { id: '' },
  });
  const { isDirty, isSubmitting, errors } = form.formState;
  const busy = isSubmitting || removal.formState.isSubmitting;
  useDraftStatus('search-engine', isDirty, busy, report);
  const { reset, setFocus } = form;
  useEffect(() => {
    if (editorOpen) setFocus('name');
  }, [editorOpen, editingId, setFocus]);
  useEffect(() => () => reset({ name: '', url: '' }), [reset]);

  const openEditorFor = async (id?: string, show = true) => {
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
    const engine = settings.searchEngines.find((item) => item.id === id);
    setEditingId(id);
    setEditorOpen(show);
    form.reset({ name: engine?.name ?? '', url: engine?.url ?? '' });
  };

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
              onClick={() => void openEditorFor(engine.id, true)}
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
              onClick={() => {
                if (busy) return;
                removal.setValue('id', engine.id);
                void removal.handleSubmit(async ({ id }) => {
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
                        editingId === id && isDirty
                          ? t('settings.deleteEngineDraftDescription')
                          : '',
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
                      setEditingId(undefined);
                      setEditorOpen(false);
                      form.reset({ name: '', url: '' });
                    }
                    removal.reset({ id: '' });
                  } catch (reason) {
                    toast.error(errorMessage(reason));
                  }
                })();
              }}
            >
              <Trash2 className="ui-icon-action" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>

      {!editorOpen ? (
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            disabled={busy || settings.searchEngines.length >= 20}
            onClick={() => void openEditorFor(undefined, true)}
          >
            <Plus className="ui-icon-action" aria-hidden="true" />
            {t('settings.addSearchEngine')}
          </Button>
        </div>
      ) : (
        <div className="grid min-w-0 gap-3 border-t border-border pt-3">
          <h4
            ref={editorHeading}
            tabIndex={-1}
            className="text-xs font-semibold text-muted-foreground"
          >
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
                setEditingId(undefined);
                setEditorOpen(false);
                form.reset({ name: '', url: '' });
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
                onClick={() => void openEditorFor(undefined, false)}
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

export function PasswordForm({
  mode,
  report,
}: {
  mode: 'change' | 'remove';
  report: DraftReporter;
}) {
  const { t } = useTranslation();
  const change = useRayTabStore((store) => store.changePrivatePassword);
  const remove = useRayTabStore((store) => store.removePrivatePassword);
  const locked = useRayTabStore((store) => store.state?.privateSecurity.locked);
  const [confirm, confirmation] = useConfirm();
  const schema = useMemo(
    () =>
      z
        .object({
          password: z.string().min(6, 'settings.passwordLength'),
          next: z.string(),
          confirm: z.string(),
        })
        .superRefine((value, ctx) => {
          if (mode === 'change' && value.next.length < 6)
            ctx.addIssue({ code: 'custom', path: ['next'], message: 'settings.passwordLength' });
          if (mode === 'change' && value.next !== value.confirm)
            ctx.addIssue({
              code: 'custom',
              path: ['confirm'],
              message: 'settings.passwordMismatch',
            });
        }),
    [mode],
  );
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { password: '', next: '', confirm: '' },
  });
  const { isDirty, isSubmitting, errors } = form.formState;
  useDraftStatus(`password-${mode}`, isDirty, isSubmitting, report);
  const { reset } = form;
  useEffect(() => {
    if (locked) reset({ password: '', next: '', confirm: '' });
    return () => reset({ password: '', next: '', confirm: '' });
  }, [locked, reset]);
  return (
    <form
      className="settings-form grid min-w-0 gap-3.5 text-sm"
      noValidate
      onSubmit={form.handleSubmit(async (values) => {
        if (
          mode === 'remove' &&
          !(await confirm({
            title: t('settings.removeProtectionTitle'),
            description: t('settings.removeProtectionHelp'),
            confirmText: t('settings.removeProtection'),
            cancelText: t('settings.cancel'),
            variant: 'destructive',
          }))
        )
          return;
        try {
          if (mode === 'change') await change(values.password, values.next);
          else await remove(values.password);
          form.reset({ password: '', next: '', confirm: '' });
          toast.success(t('settings.saved'));
        } catch (reason) {
          form.setError('root', { message: errorMessage(reason) });
        }
      })}
    >
      <strong>{t(`settings.passwordActions.${mode}`)}</strong>
      <label>
        {t('settings.currentPassword')}
        <Input
          type="password"
          autoComplete="current-password"
          {...form.register('password')}
          aria-invalid={Boolean(errors.password)}
          disabled={isSubmitting || locked}
        />
      </label>
      <FormError error={errors.password} />
      {mode === 'change' && (
        <>
          <label>
            {t('settings.newPassword')}
            <Input
              type="password"
              autoComplete="new-password"
              {...form.register('next')}
              aria-invalid={Boolean(errors.next)}
              disabled={isSubmitting || locked}
            />
          </label>
          <FormError error={errors.next} />
          <label>
            {t('settings.repeatPassword')}
            <Input
              type="password"
              autoComplete="new-password"
              {...form.register('confirm')}
              aria-invalid={Boolean(errors.confirm)}
              disabled={isSubmitting || locked}
            />
          </label>
          <FormError error={errors.confirm} />
        </>
      )}
      <FormError error={errors.root} />
      <Button
        type="submit"
        variant={mode === 'remove' ? 'destructive' : 'outline'}
        size="sm"
        disabled={isSubmitting || locked}
      >
        {t(isSubmitting ? 'settings.saving' : `settings.passwordActions.${mode}`)}
      </Button>
      {confirmation}
    </form>
  );
}
