import { useEffect, useRef, useState, type RefObject, type FocusEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppError, errorMessage } from '@/lib/errors';
import { prepareImage, validateImageFile } from '@/lib/images';
import { defaultSiteIconBackground, normalizeUrl, type Site } from '@/storage/model';
import { repository } from '@/storage/repository';
import { resolveWebsiteIcon, selectedCuratedIcon } from './site-metadata';
import { useWebsiteIconRequest } from './site-draft';
import type { SiteEditorForm, SiteForm } from './navigation-form-schemas';
type ImageSource = 'auto' | 'resource';
type ImageDraft = { id: string; blob: Blob; original: Blob };
export const iconTextFromName = (name: string) =>
  Array.from(name.trim().replace(/\s+/g, '') || 'Aa')
    .slice(0, 2)
    .join('');
const resourceField = (source: ImageSource) =>
  source === 'auto' ? 'websiteResourceId' : 'uploadResourceId';

function hostname(url: string) {
  try {
    return new URL(normalizeUrl(url)).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
}

export function useSiteIconDraft(
  form: SiteEditorForm,
  site: Site | undefined,
  groupId: string,
  submitting: RefObject<boolean>,
  focusUrlAfterSubmit: () => void,
) {
  const { t } = useTranslation();
  const url = form.watch('url');
  // Only binary drafts live outside RHF; each source has its own resource selection.
  const imageDrafts = useRef<Partial<Record<ImageSource, ImageDraft>>>({});

  const [cropImage, setCropImage] = useState<{
    source: ImageSource;
    resourceId: string;
    blob: Blob;
  }>();
  const [fetching, setFetching] = useState(false);
  const [openingCrop, setOpeningCrop] = useState(false);
  const { active, begin, cancel } = useWebsiteIconRequest();
  const automaticAttempt = useRef<string | undefined>(undefined);
  const iconHost = useRef(site?.icon.source === 'auto' ? hostname(site.url) : undefined);
  const backgroundHost = useRef(site && hostname(site.url));
  const backgroundChoice = useRef<'automatic' | 'saved' | 'edited'>(
    site?.iconBackground.mode === 'color' ? 'saved' : 'automatic',
  );
  const backgroundEditSeq = useRef(0);
  const iconEdited = useRef(false);
  const textEdited = useRef(site?.icon.source === 'text');
  const invalidateFetch = () => {
    cancel();
    setFetching(false);
  };
  const selectIconSource = (source: SiteForm['iconType']) => {
    invalidateFetch();
    iconEdited.current = true;
    form.clearErrors('websiteResourceId');
    form.setValue('iconType', source, { shouldDirty: true });
  };
  const setImageSelection = (
    source: ImageSource,
    blob: Blob,
    original = blob,
    fit?: 'original',
  ) => {
    validateImageFile(blob);
    invalidateFetch();
    const selection = crypto.randomUUID();
    imageDrafts.current[source] = { id: selection, blob, original };
    form.setValue(resourceField(source), selection, { shouldDirty: true });
    if (source === 'auto') form.setValue('websiteFit', fit, { shouldDirty: true });
    form.setValue('iconType', source, { shouldDirty: true });
    form.clearErrors(['uploadResourceId', 'websiteResourceId']);
    form.clearErrors('root');
  };

  function selectedBlob(source: ImageSource, id: string) {
    const draft = imageDrafts.current[source];
    return draft?.id === id ? draft.blob : repository.resource(id);
  }
  const sameIconHost = (url: string) => !!iconHost.current && hostname(url) === iconHost.current;
  const shouldAutoFetch = () => {
    const requestedUrl = form.getValues('url');
    return (
      form.getValues('iconType') === 'auto' &&
      Boolean(requestedUrl.trim()) &&
      automaticAttempt.current !== requestedUrl &&
      (!form.getValues('websiteResourceId') ? !iconEdited.current : !sameIconHost(requestedUrl))
    );
  };
  useEffect(() => {
    if (submitting.current || !hostname(url)?.includes('.')) return;
    const timer = window.setTimeout(() => {
      if (active.current && !submitting.current && shouldAutoFetch()) void autoFetch(true);
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, groupId]);
  const autoFetch = async (automatic = false) => {
    const requestedUrl = form.getValues('url');
    const signal = begin();
    const isCurrent = () => !signal.aborted && form.getValues('url') === requestedUrl;
    if (!automatic) iconEdited.current = true;
    if (!(await form.trigger('url'))) {
      if (isCurrent()) {
        if (submitting.current) focusUrlAfterSubmit();
        else form.setFocus('url');
      }
      return;
    }
    if (!isCurrent() || form.getValues('iconType') !== 'auto' || (automatic && !shouldAutoFetch()))
      return;
    const requestedHost = hostname(requestedUrl);
    if (backgroundHost.current && requestedHost !== backgroundHost.current)
      backgroundChoice.current = 'automatic';
    backgroundHost.current = requestedHost;
    automaticAttempt.current = requestedUrl;
    setFetching(true);
    try {
      const currentResourceId = form.getValues('websiteResourceId');
      const previousCurated =
        !automatic && currentResourceId && sameIconHost(requestedUrl)
          ? await selectedCuratedIcon(requestedUrl, await selectedBlob('auto', currentResourceId))
          : undefined;
      if (!isCurrent()) return;
      // Preserve a saved custom color. Only an unchanged curated default follows the artwork.
      if (
        backgroundChoice.current === 'saved' &&
        site?.iconBackground.mode === 'color' &&
        previousCurated?.iconBackground?.mode === 'color' &&
        site.iconBackground.color.toLowerCase() === previousCurated.iconBackground.color
      )
        backgroundChoice.current = 'automatic';
      const bypassCurated = Boolean(previousCurated);
      const metadata = await resolveWebsiteIcon(requestedUrl, signal, { bypassCurated });
      const icon = metadata.icon;
      if (!isCurrent()) return;
      if (!form.getValues('title').trim()) {
        form.setValue('title', metadata.title, { shouldDirty: true, shouldValidate: true });
        if (!textEdited.current)
          form.setValue('textIcon', iconTextFromName(metadata.title), { shouldDirty: true });
      }
      if (icon) {
        iconHost.current = hostname(requestedUrl);
        if (backgroundChoice.current === 'automatic')
          form.setValue('iconBackground', metadata.iconBackground ?? defaultSiteIconBackground, {
            shouldDirty: true,
          });
        setImageSelection('auto', icon);
        if (!automatic) toast.success(t('navigation.metadataUpdated'));
      } else form.setError('websiteResourceId', { message: 'navigation.iconFetchFailed' });
    } catch (reason) {
      if (isCurrent()) form.setError('websiteResourceId', { message: errorMessage(reason) });
    } finally {
      if (isCurrent()) setFetching(false);
    }
  };
  const openCrop = async () => {
    const source = form.getValues('iconType');
    if (source === 'text') return;
    const selectedId = form.getValues(resourceField(source));
    if (!selectedId) return;
    invalidateFetch();
    setOpeningCrop(true);
    try {
      const blob = await selectedBlob(source, selectedId);
      if (
        !active.current ||
        form.getValues('iconType') !== source ||
        form.getValues(resourceField(source)) !== selectedId
      )
        return;
      if (!blob) throw new AppError('navigation.noImage');
      validateImageFile(blob);
      setCropImage({ source, resourceId: selectedId, blob });
    } catch (reason) {
      if (active.current) form.setError('root', { message: errorMessage(reason) });
    } finally {
      if (active.current) setOpeningCrop(false);
    }
  };

  function applyCrop(blob: Blob) {
    if (!cropImage) return;

    if (
      form.getValues('iconType') === cropImage.source &&
      form.getValues(resourceField(cropImage.source)) === cropImage.resourceId
    ) {
      iconEdited.current = true;
      setImageSelection(
        cropImage.source,
        blob,
        imageDrafts.current[cropImage.source]?.original ?? cropImage.blob,
        'original',
      );
    }
  }
  function reset() {
    invalidateFetch();
    automaticAttempt.current = undefined;
    iconHost.current = undefined;
    iconEdited.current = false;
    backgroundHost.current = undefined;
    backgroundChoice.current = 'automatic';
    backgroundEditSeq.current++;
    textEdited.current = false;
    imageDrafts.current = {};
  }
  async function prepare(icon: Site['icon']) {
    if (icon.source === 'text') return;
    const image = imageDrafts.current[icon.source];
    if (image && image.id === icon.resourceId) return prepareImage(image.blob, 'icon');
  }
  function upload(file: File) {
    try {
      iconEdited.current = true;
      setImageSelection('resource', file);
    } catch (reason) {
      form.setError('uploadResourceId', { message: errorMessage(reason) });
    }
  }
  const selectedSource = form.watch('iconType');
  const selectedImageSource = selectedSource === 'text' ? undefined : selectedSource;
  const selectedResourceId = selectedImageSource && form.watch(resourceField(selectedImageSource));
  const selectedImage = selectedImageSource && imageDrafts.current[selectedImageSource];
  const urlField = form.register('url', {
    onChange: () => {
      invalidateFetch();
      automaticAttempt.current = undefined;
      form.clearErrors('websiteResourceId');
    },
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      if (
        event.relatedTarget instanceof HTMLElement &&
        event.relatedTarget.closest('[data-skip-icon-fetch]')
      )
        return;
      if (!submitting.current && shouldAutoFetch()) void autoFetch(true);
    },
  });
  const titleField = form.register('title', {
    onChange: (event) => {
      if (!textEdited.current)
        form.setValue('textIcon', iconTextFromName(event.target.value), {
          shouldDirty: true,
        });
    },
  });
  const textField = form.register('textIcon', {
    onChange: () => {
      iconEdited.current = true;
      textEdited.current = true;
    },
  });
  return {
    active,
    fetching,
    openingCrop,
    cropImage,
    closeCrop: () => setCropImage(undefined),
    urlField,
    titleField,
    textField,
    editBackground: (background: SiteForm['iconBackground']) => {
      const seq = ++backgroundEditSeq.current;
      const requestedUrl = form.getValues('url');
      backgroundHost.current = hostname(requestedUrl);
      if (background.mode === 'auto' && form.getValues('iconType') === 'auto') {
        const currentResourceId = form.getValues('websiteResourceId');
        if (currentResourceId && requestedUrl.trim()) {
          void (async () => {
            try {
              const curated = await selectedCuratedIcon(
                requestedUrl,
                await selectedBlob('auto', currentResourceId),
              );
              if (
                !active.current ||
                backgroundEditSeq.current !== seq ||
                form.getValues('iconType') !== 'auto' ||
                form.getValues('websiteResourceId') !== currentResourceId
              )
                return;
              if (curated?.iconBackground) {
                backgroundChoice.current = 'automatic';
                form.setValue('iconBackground', curated.iconBackground, {
                  shouldDirty: true,
                  shouldValidate: true,
                });
                return;
              }
            } catch {
              /* Fall back to standard automatic surface. */
            }
            if (!active.current || backgroundEditSeq.current !== seq) return;
            backgroundChoice.current = 'automatic';
            form.setValue('iconBackground', background, {
              shouldDirty: true,
              shouldValidate: true,
            });
          })();
          return;
        }
      }
      backgroundChoice.current = background.mode === 'auto' ? 'automatic' : 'edited';
      form.setValue('iconBackground', background, { shouldDirty: true, shouldValidate: true });
    },
    selectedSource,
    selectedImageSource,
    selectedResourceId,
    selectedImage,
    selectIconSource,
    autoFetch,
    shouldAutoFetch,
    sameIconHost,
    openCrop,
    applyCrop,
    upload,
    reset,
    prepare,
    restoreOriginal: () => {
      if (selectedImageSource && selectedImage)
        setImageSelection(selectedImageSource, selectedImage.original);
    },
  };
}
