import { useEffect, useMemo, useRef, useState, type BaseSyntheticEvent } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { Check, ExternalLink, Globe2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RayTabMark } from '@/components/ui/raytab-mark';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { SiteIcon } from '@/features/navigation/SiteIcon';
import { destinationSchema } from '@/features/navigation/navigation-form-schemas';
import {
  defaultSiteIcon,
  defaultSiteIconBackground,
  normalizeUrl,
  siteSchema,
  type Site,
} from '@/storage/model';
import { startRayTabStore, useRayTabStore } from '@/storage/store';
import { listGroupTabs } from '@/storage/group-privacy';
import { AppError, errorMessage, storedErrorMessage } from '@/lib/errors';
import { prepareImage } from '@/lib/images';
import i18n from '@/locales';

const schema = z.object({
  title: siteSchema.shape.title,
  url: z
    .string()
    .transform((value, ctx) => {
      try {
        return normalizeUrl(value);
      } catch {
        ctx.addIssue({ code: 'custom', message: 'errors.invalidInput' });
        return z.NEVER;
      }
    })
    .pipe(siteSchema.shape.url),
  location: z.string().min(1),
});
type Fields = z.infer<typeof schema>;
type IconDraft = {
  url: string;
  icon: Site['icon'];
  background: Site['iconBackground'];
  resource?: { id: string; blob: Blob };
};

async function fetchDraft(
  url: string,
  lookupUrl: string,
  signal?: AbortSignal,
): Promise<IconDraft | undefined> {
  const { resolveWebsiteIcon } = await import('@/features/navigation/site-metadata');
  signal?.throwIfAborted();
  const { icon } = await resolveWebsiteIcon(lookupUrl, signal);
  if (!icon || signal?.aborted) return;
  const resource = await prepareImage(icon, 'icon');
  return {
    url,
    icon: { source: 'auto', resourceId: resource.id },
    background: defaultSiteIconBackground,
    resource,
  };
}

export default function Popup() {
  const { t } = useTranslation();
  const error = useRayTabStore((store) => store.error);
  const state = useRayTabStore((store) => store.state);
  const settings = state?.normalSettings;
  const groups = useMemo(
    () => (state ? listGroupTabs(state).filter((group) => group.spaceId === 'normal') : []),
    [state],
  );
  const savedGroupId = state?.local.activeGroup.normal;
  const activeGroupId = groups.find((group) => group.id === savedGroupId)?.id ?? groups[0]?.id;
  const dispatch = useRayTabStore((store) => store.dispatch);
  const refresh = useRayTabStore((store) => store.refresh);
  useEffect(startRayTabStore, []);
  const [saved, setSaved] = useState(false);
  const [page, setPage] = useState({ title: '', url: '', incognito: false });
  const [fetchingIcon, setFetchingIcon] = useState(false);
  const [iconFailure, setIconFailure] = useState<{ url: string; detail?: string }>();
  const active = useRef(true);
  const submitting = useRef(false);
  const siteId = useRef<string | undefined>(undefined);
  const iconDraft = useRef<IconDraft | undefined>(undefined);
  const prefetch = useRef<{ url: string; task: Promise<IconDraft | undefined> } | undefined>(
    undefined,
  );
  const [preview, setPreview] = useState<{ url: string; image: string }>();
  const form = useForm<Fields>({
    resolver: zodResolver(schema),
    defaultValues: { title: '', url: '', location: '' },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;
  // Subscribe to dirty fields so asynchronous tab/default loading preserves edits.
  void dirtyFields;
  useEffect(() => {
    active.current = true;
    const deactivate = () => {
      active.current = false;
    };
    window.addEventListener('pagehide', deactivate);
    return () => {
      deactivate();
      window.removeEventListener('pagehide', deactivate);
    };
  }, []);
  useEffect(() => {
    if (!browser.tabs?.query) return;
    let active = true;
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => {
        if (active)
          setPage({
            title: (tab?.title ?? '')
              .trim()
              .slice(0, 80)
              .replace(/[\uD800-\uDBFF]$/, ''),
            url: tab?.url ?? '',
            incognito: Boolean(tab?.incognito),
          });
      })
      .catch(() => {
        if (active) toast.error(t('popup.tabReadFailed'));
      });
    return () => {
      active = false;
    };
  }, [t]);
  useEffect(() => {
    if (settings) {
      document.documentElement.dataset.theme = settings.theme;
      void i18n.changeLanguage(settings.language);
    }
  }, [settings?.theme, settings?.language]);
  useEffect(() => {
    document.title = `RayTab · ${t('messages.addSite')}`;
  }, [t]);
  useEffect(() => {
    form.reset(
      {
        title: page.title,
        url: page.url,
        location: activeGroupId ? JSON.stringify({ groupId: activeGroupId, folderId: null }) : '',
      },
      { keepDirtyValues: true },
    );
  }, [page, activeGroupId, form]);
  const selectedLocation = form.watch('location');
  // The select stores destinations encoded by this form, including its initial empty value.
  const selectedGroupId = selectedLocation
    ? destinationSchema.parse(JSON.parse(selectedLocation)).groupId
    : undefined;
  const selectedGroup = groups.find((group) => group.id === selectedGroupId);
  const title = form.watch('title');
  const url = form.watch('url');
  const canPrefetch =
    selectedGroup?.spaceId === 'normal' &&
    !selectedGroup.hidden &&
    !state?.spaces.normal.groups.find((group) => group.id === selectedGroupId)?.manualIconFetchOnly;
  const previewUrl =
    canPrefetch && !page.incognito && !saved && url === page.url && /^https?:\/\//i.test(url)
      ? url
      : undefined;
  useEffect(() => {
    setPreview(undefined);
    if (!previewUrl) return;
    let normalized: string;
    try {
      normalized = normalizeUrl(previewUrl);
    } catch {
      return;
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    let objectUrl: string | undefined;
    // Automatic discovery needs only the site's origin, even when the tab URL contains tokens.
    const task = fetchDraft(normalized, new URL(normalized).origin, controller.signal).catch(
      () => undefined,
    );
    const request = { url: normalized, task };
    prefetch.current = request;
    void task.then((draft) => {
      if (controller.signal.aborted || !active.current) return;
      if (draft?.resource) {
        objectUrl = URL.createObjectURL(draft.resource.blob);
        setPreview({ url: previewUrl, image: objectUrl });
      } else if (prefetch.current === request) prefetch.current = undefined;
    });
    window.addEventListener('pagehide', cancel);
    return () => {
      cancel();
      window.removeEventListener('pagehide', cancel);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (prefetch.current === request) prefetch.current = undefined;
    };
  }, [previewUrl, selectedGroupId]);
  const openRayTab = async () => {
    try {
      await browser.tabs.create({ url: browser.runtime.getURL('/newtab.html') });
      window.close();
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  };
  const save = async (data: Fields, withoutIcon = false) => {
    const requestedUrl = form.getValues('url');
    const isCurrent = () => active.current && form.getValues('url') === requestedUrl;
    try {
      form.clearErrors('root');
      const location = destinationSchema.parse(JSON.parse(data.location));
      const group = groups.find((candidate) => candidate.id === location.groupId);
      if (!group) throw new AppError('messages.theDestinationGroupDoesNotExist');
      let draft = iconDraft.current;
      const storedGroup = useRayTabStore
        .getState()
        .state?.spaces.normal.groups.find((item) => item.id === group.id);
      if (!storedGroup) throw new AppError('messages.theDestinationGroupDoesNotExist');
      if (withoutIcon || storedGroup.manualIconFetchOnly) {
        draft = { url: data.url, icon: defaultSiteIcon, background: defaultSiteIconBackground };
      } else if (draft?.url !== data.url) {
        setIconFailure(undefined);
        setFetchingIcon(true);
        try {
          const pending = prefetch.current;
          draft = await (pending?.url === data.url ? pending.task : fetchDraft(data.url, data.url));
          if (!isCurrent()) return;
          if (!draft) {
            setIconFailure({ url: requestedUrl });
            return;
          }
          iconDraft.current = draft;
        } catch (reason) {
          if (isCurrent()) setIconFailure({ url: requestedUrl, detail: errorMessage(reason) });
          return;
        } finally {
          if (active.current) setFetchingIcon(false);
        }
      }
      if (!isCurrent() || !draft) return;
      siteId.current ??= crypto.randomUUID();
      await dispatch(
        {
          type: 'save-site',
          spaceId: group.spaceId,
          id: siteId.current,
          ...location,
          site: {
            title: data.title,
            url: data.url,
            icon: draft.icon,
            iconBackground: draft.background,
          },
        },
        draft.resource ? new Map([[draft.resource.id, draft.resource.blob]]) : undefined,
      );
      if (active.current) {
        setSaved(true);
        toast.success(t('messages.siteAdded'));
      }
    } catch (reason) {
      if (active.current) form.setError('root', { message: errorMessage(reason) });
    }
  };
  const submit = async (event?: BaseSyntheticEvent, withoutIcon = false) => {
    event?.preventDefault();
    if (submitting.current || saved || !active.current) return;
    submitting.current = true;
    try {
      await form.handleSubmit((data) => save(data, withoutIcon))(event);
    } finally {
      submitting.current = false;
    }
  };
  const currentIconFailure = iconFailure?.url === url ? iconFailure : undefined;
  const fieldError = (message?: string) =>
    message ? (
      <p className="text-xs text-destructive" role="alert">
        {message.startsWith('messages.') || message.startsWith('errors.')
          ? t(message)
          : t('errors.invalidInput')}
      </p>
    ) : null;
  return (
    <main className="flex min-h-[420px] flex-col bg-background px-4.5 pt-4 pb-4.5 text-foreground">
      <Toaster theme={settings?.theme ?? 'system'} />
      {!settings || !state ? (
        <div className="grid min-h-[420px] place-items-center text-sm text-muted-foreground">
          <p>{error ? storedErrorMessage(error) : t('messages.openingYourSpace')}</p>
          {error && <Button onClick={() => void refresh()}>{t('messages.retry')}</Button>}
        </div>
      ) : groups.length === 0 ? (
        <div className="grid min-h-70 place-content-center justify-items-center gap-3 text-sm">
          <p className="text-muted-foreground">{t('navigation.noWritableGroups')}</p>
          <Button type="button" variant="outline" onClick={() => void openRayTab()}>
            {t('messages.openHome')}
          </Button>
        </div>
      ) : (
        <>
          <header className="flex items-center justify-between border-b border-[var(--glass-card-border)] pb-3">
            <div className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
              <span className="grid size-6.5 place-items-center rounded-lg bg-primary text-primary-foreground shadow-xs">
                <RayTabMark className="size-4" />
              </span>
              <span>RayTab</span>
            </div>
          </header>
          {saved ? (
            <div
              className="flex min-h-70 flex-col items-center justify-center gap-3 text-center"
              role="status"
            >
              <div className="grid size-12 place-items-center rounded-full border border-success-border bg-success-surface text-success">
                <Check size={28} />
              </div>
              <strong className="text-base font-semibold">{t('messages.siteAdded')}</strong>
              <small className="text-xs text-muted-foreground">{title}</small>
              <div className="flex gap-2 w-full mt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    siteId.current = undefined;
                    iconDraft.current = undefined;
                    setIconFailure(undefined);
                    form.reset({
                      title: '',
                      url: '',
                      location: JSON.stringify({ groupId: activeGroupId, folderId: null }),
                    });
                    setSaved(false);
                  }}
                >
                  {t('messages.continueAdding')}
                </Button>
                <Button type="button" onClick={() => void openRayTab()}>
                  <ExternalLink className="ui-icon-action" aria-hidden="true" />
                  {t('messages.viewHome')}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="popup-preview mt-3.5 flex items-center gap-3 rounded-xl border border-[var(--glass-card-border)] bg-[var(--glass-card-surface)] px-3 py-2.5">
                <SiteIcon
                  site={{
                    title,
                    url,
                    icon: defaultSiteIcon,
                    iconBackground: defaultSiteIconBackground,
                  }}
                  previewUrl={preview && preview.url === previewUrl ? preview.image : undefined}
                  size="preview"
                  radius={settings.iconRadius}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">
                    {title || t('messages.currentTab')}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">{url}</div>
                </div>
              </div>
              <form
                aria-label={t('messages.addSite')}
                className="mt-3.5 flex flex-1 flex-col gap-3"
                onSubmit={submit}
                noValidate
              >
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="url">{t('messages.url')}</Label>
                  <Input
                    id="url"
                    autoFocus
                    placeholder="https://example.com"
                    {...form.register('url')}
                    aria-invalid={Boolean(errors.url)}
                    disabled={isSubmitting}
                  />
                  {fieldError(errors.url?.message)}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="title">{t('messages.name')}</Label>
                  <Input
                    id="title"
                    maxLength={80}
                    {...form.register('title')}
                    aria-invalid={Boolean(errors.title)}
                    disabled={isSubmitting}
                  />
                  {fieldError(errors.title?.message)}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="location">{t('messages.saveTo')}</Label>
                  <NativeSelect
                    id="location"
                    {...form.register('location')}
                    disabled={isSubmitting}
                  >
                    {groups.map((group) => (
                      <NativeSelectOptGroup key={group.id} label={group.name}>
                        <NativeSelectOption
                          value={JSON.stringify({ groupId: group.id, folderId: null })}
                        >
                          {group.name}
                        </NativeSelectOption>
                        {state.spaces.normal.folders
                          .filter((folder) => folder.groupId === group.id)
                          .sort((a, b) => a.order - b.order)
                          .map((folder) => (
                            <NativeSelectOption
                              key={folder.id}
                              value={JSON.stringify({ groupId: group.id, folderId: folder.id })}
                            >
                              {folder.name}
                            </NativeSelectOption>
                          ))}
                      </NativeSelectOptGroup>
                    ))}
                  </NativeSelect>
                  {fieldError(errors.location?.message)}
                </div>
                {errors.root?.message && (
                  <p role="alert" className="text-xs text-destructive">
                    {errors.root.message}
                  </p>
                )}
                {currentIconFailure && (
                  <div className="flex flex-col items-start gap-2">
                    <p role="alert" className="text-xs text-destructive">
                      {t('popup.iconFetchFailed')}
                      {currentIconFailure.detail && ` ${currentIconFailure.detail}`}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isSubmitting}
                      onClick={() => void submit(undefined, true)}
                    >
                      {t('popup.addWithoutIcon')}
                    </Button>
                  </div>
                )}
                <div className="mt-auto flex gap-2 pt-3.5">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => void openRayTab()}
                  >
                    <Globe2 className="ui-icon-action" aria-hidden="true" />
                    {t('messages.openHome')}
                  </Button>
                  <Button type="submit" className="min-w-0 flex-1" disabled={isSubmitting}>
                    <Plus className="ui-icon-action" aria-hidden="true" />
                    {fetchingIcon
                      ? t('popup.fetchingIcon')
                      : isSubmitting
                        ? t('popup.saving')
                        : t('messages.addSite')}
                  </Button>
                </div>
              </form>
            </>
          )}
        </>
      )}
    </main>
  );
}
