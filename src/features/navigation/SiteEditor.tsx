import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useDialogExit,
} from '@/components/ui/dialog';
import { useDiscardChanges } from '@/components/ui/confirm-dialog';
import { useSaveSite } from './site-draft';
import {
  defaultSiteIcon,
  defaultSiteIconBackground,
  type Group,
  type Folder,
  type Site,
} from '@/storage/model';
import { DestinationSelect } from './NavigationDialogs';
import { siteEditorSchema, type SiteForm, type SavedSiteForm } from './navigation-form-schemas';
import { SiteIconFields } from './SiteIconFields';
import { useSiteIconDraft, iconTextFromName } from './useSiteIconDraft';
import { errorMessage } from '@/lib/errors';
import './site-editor.css';

const IconCropDialog = lazy(() => import('./IconCropDialog'));
export type SiteEditorProps = {
  site?: Site;

  groupId: string;
  folderId: string | null;
  groups: Group[];
  folders: Folder[];
  onClose: () => void;
};

let lastSave = 0;
let savedCount = 0;
export function SiteEditor({ site, groupId, folderId, groups, folders, onClose }: SiteEditorProps) {
  const { t } = useTranslation();
  const dialog = useDialogExit(onClose);
  const id = useId();
  const save = useSaveSite();
  const initialDestination = useRef({
    groupId: site?.groupId ?? groupId,
    folderId: site ? site.folderId : folderId,
  });
  const [destination, setDestination] = useState(initialDestination.current);
  const destinationChanged =
    destination.groupId !== initialDestination.current.groupId ||
    destination.folderId !== initialDestination.current.folderId;
  const form = useForm<SiteForm, unknown, SavedSiteForm>({
    resolver: zodResolver(siteEditorSchema),
    shouldFocusError: false,
    defaultValues: {
      title: site?.title ?? '',
      url: site?.url ?? '',
      iconType: site?.icon.source ?? defaultSiteIcon.source,
      textIcon: site?.icon.source === 'text' ? site.icon.text : iconTextFromName(site?.title ?? ''),
      websiteResourceId: site?.icon.source === 'auto' ? (site.icon.resourceId ?? '') : '',
      websiteFit: site?.icon.source === 'auto' ? site.icon.fit : undefined,
      uploadResourceId: site?.icon.source === 'resource' ? site.icon.resourceId : '',
      iconBackground: site?.iconBackground ?? defaultSiteIconBackground,
    },
  });

  const { errors, isDirty, isSubmitting } = form.formState;
  const [preparingSave, setPreparingSave] = useState(false);
  const submitting = useRef(false);

  const [discard, confirmDialog] = useDiscardChanges('navigation');
  const iconSection = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<'url' | 'title' | 'textIcon' | 'iconSource' | undefined>(undefined);
  const draft = useSiteIconDraft(form, site, destination.groupId, submitting, () => {
    pendingFocus.current = 'url';
  });
  const { active, fetching, openingCrop, cropImage, shouldAutoFetch, autoFetch, sameIconHost } =
    draft;
  const [expanded, setExpanded] = useState(Boolean(site));
  const iconError =
    errors.textIcon || errors.uploadResourceId || errors.websiteResourceId || errors.iconBackground;
  useEffect(() => {
    if (iconError) setExpanded(true);
  }, [iconError]);
  const busy = isSubmitting || preparingSave;
  useEffect(() => {
    if (busy || !pendingFocus.current) return;
    const field = pendingFocus.current;
    if ((field === 'textIcon' || field === 'iconSource') && !expanded) return;
    pendingFocus.current = undefined;
    if (field === 'iconSource')
      iconSection.current
        ?.querySelector<HTMLButtonElement>('[role="radio"][data-state="checked"]')
        ?.focus();
    else form.setFocus(field);
  }, [busy, expanded, form]);
  const requestClose = async () => {
    if (busy) return;
    if ((isDirty || destinationChanged) && !(await discard())) return;
    dialog.close();
  };
  const submit = (continueAdding: boolean) =>
    form.handleSubmit(
      async (data) => {
        try {
          const resource = await draft.prepare(data.icon);
          if (!active.current) return;
          await save(
            {
              id: site?.id ?? crypto.randomUUID(),
              expected: site?.updatedAt,
              ...destination,
              site: data,
            },
            resource,
          );
          if (active.current) {
            const now = performance.now();
            savedCount = now - lastSave < 2000 ? savedCount + 1 : 1;
            lastSave = now;
            toast.success(
              savedCount === 1
                ? t('navigation.siteSaved')
                : t('navigation.sitesSaved', { count: savedCount }),
              {
                id: 'site-saved',
                className: 'site-saved',
                position: 'bottom-center',
                duration: 2000,
              },
            );
            if (continueAdding) {
              draft.reset();
              setExpanded(false);
              initialDestination.current = destination;
              pendingFocus.current = 'url';
              form.reset();
            } else dialog.close();
          }
        } catch (reason) {
          if (active.current) form.setError('root', { message: errorMessage(reason) });
        }
      },
      (invalid) => {
        if (invalid.url) pendingFocus.current = 'url';
        else if (invalid.title) pendingFocus.current = 'title';
        else pendingFocus.current = invalid.textIcon ? 'textIcon' : 'iconSource';
      },
    );
  const saveSite = async (continueAdding = false) => {
    if (submitting.current || fetching || openingCrop) return;
    submitting.current = true;
    setPreparingSave(true);
    try {
      if (shouldAutoFetch()) await autoFetch(true);
      // A retained image belongs to its original website. Do not silently save
      // that brand under a new host when fetching its replacement failed.
      if (
        active.current &&
        form.getValues('iconType') === 'auto' &&
        form.getValues('websiteResourceId') &&
        !sameIconHost(form.getValues('url')) &&
        (await form.trigger('url'))
      ) {
        form.setError('websiteResourceId', { message: 'navigation.changedSiteIconFailed' });
        pendingFocus.current = 'iconSource';
        return;
      }
      if (active.current) await submit(continueAdding)();
    } finally {
      submitting.current = false;
      if (active.current) setPreparingSave(false);
    }
  };
  return (
    <Dialog open={dialog.open} onOpenChange={(open) => !open && void requestClose()}>
      <DialogContent
        inert={!dialog.open}
        onCloseAutoFocus={dialog.afterExit}
        layout="custom"
        className="site-edit-dialog left-1/2 flex w-[min(480px,calc(100vw-32px))] overflow-hidden max-[380px]:w-[calc(100vw-20px)] [@media(max-height:480px)]:max-h-[calc(100dvh-16px)]"
        overlayClassName="bg-slate-950/40 backdrop-blur-[3px]"
        closeLabel={t('messages.close')}
        showCloseButton={!busy}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          form.setFocus('url');
        }}
      >
        <form
          className="site-edit-form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveSite();
          }}
          noValidate
        >
          <DialogHeader className="site-edit-heading">
            <DialogTitle>{t(site ? 'messages.editSite' : 'messages.addSite')}</DialogTitle>
          </DialogHeader>
          <div className="site-edit-body">
            <div className="site-edit-controls">
              <section className="site-edit-information">
                <div className="site-edit-field">
                  <Label htmlFor={`${id}-url`}>{t('messages.url')}</Label>
                  <Input
                    id={`${id}-url`}
                    {...draft.urlField}
                    aria-invalid={Boolean(errors.url)}
                    aria-describedby={errors.url ? `${id}-url-error` : undefined}
                    disabled={busy}
                    placeholder="example.com"
                  />
                  {errors.url && (
                    <p id={`${id}-url-error`} className="form-error" role="alert">
                      {t(errors.url.message!)}
                    </p>
                  )}
                </div>
                <div className="site-edit-field">
                  <Label htmlFor={`${id}-title`}>{t('messages.name')}</Label>
                  <Input
                    id={`${id}-title`}
                    {...draft.titleField}
                    aria-invalid={Boolean(errors.title)}
                    aria-describedby={errors.title ? `${id}-title-error` : undefined}
                    disabled={busy}
                  />
                  {errors.title && (
                    <p id={`${id}-title-error`} className="form-error" role="alert">
                      {t(errors.title.message!)}
                    </p>
                  )}
                </div>
              </section>
              <SiteIconFields
                form={form}
                draft={draft}
                busy={busy}
                expanded={expanded}
                setExpanded={setExpanded}
                iconSection={iconSection}
                id={id}
              >
                {groups.length > 0 && (
                  <div className="site-edit-field">
                    <Label htmlFor={`${id}-location`}>{t('messages.saveTo')}</Label>
                    <DestinationSelect
                      id={`${id}-location`}
                      groups={groups}
                      folders={folders}
                      value={destination}
                      onChange={setDestination}
                      disabled={busy}
                    />
                  </div>
                )}
              </SiteIconFields>
            </div>
          </div>
          {errors.root && (
            <p className="form-error site-edit-error" role="alert">
              {errors.root.message}
            </p>
          )}
          <DialogFooter className="site-edit-footer">
            <Button
              type="button"
              variant="ghost"
              className="sm:min-w-19"
              data-skip-icon-fetch
              disabled={busy}
              onClick={() => void requestClose()}
            >
              {t('messages.cancel')}
            </Button>
            {!site && (
              <Button
                type="button"
                variant="outline"
                data-skip-icon-fetch
                disabled={busy || fetching || openingCrop}
                onClick={() => void saveSite(true)}
              >
                {t('messages.addAnother')}
              </Button>
            )}
            <Button
              type="submit"
              className="sm:min-w-20"
              data-skip-icon-fetch
              disabled={busy || fetching || openingCrop}
            >
              {busy && <LoaderCircle className="spin" size={15} />}
              {t('messages.save')}
            </Button>
          </DialogFooter>
        </form>
        {confirmDialog}
        {cropImage && (
          <Suspense fallback={null}>
            <IconCropDialog
              image={cropImage.blob}
              onClose={draft.closeCrop}
              onApply={draft.applyCrop}
            />
          </Suspense>
        )}
      </DialogContent>
    </Dialog>
  );
}
