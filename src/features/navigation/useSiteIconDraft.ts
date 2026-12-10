import { useEffect, useRef, useState, type RefObject, type FocusEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppError, errorMessage } from '@/lib/errors';
import { imageDimensions, prepareImage, validateImageFile } from '@/lib/images';
import { normalizeUrl, type Site } from '@/storage/model';
import { repository } from '@/storage/repository';
import { resolveWebsiteIcon } from './site-metadata';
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
    return new URL(normalizeUrl(url)).hostname;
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
    automaticAttempt.current = requestedUrl;
    setFetching(true);
    try {
      const metadata = await resolveWebsiteIcon(requestedUrl, signal);
      const icon = metadata.icon;
      if (!isCurrent()) return;
      const currentResourceId = form.getValues('websiteResourceId');
      if (
        icon &&
        icon.type !== 'image/svg+xml' &&
        currentResourceId &&
        sameIconHost(requestedUrl)
      ) {
        const currentImage = await selectedBlob('auto', currentResourceId);
        const [nextSize, previousSize] = await Promise.all([
          imageDimensions(icon),
          currentImage ? imageDimensions(currentImage).catch(() => undefined) : undefined,
        ]);
        if (!isCurrent()) return;
        if (
          previousSize &&
          Math.min(nextSize.width, nextSize.height) <
            (currentImage?.type === 'image/svg+xml'
              ? 128
              : Math.min(previousSize.width, previousSize.height, 128))
        ) {
          form.setError('websiteResourceId', { message: 'navigation.iconRefreshFailed' });
          return;
        }
      }
      if (!form.getValues('title').trim()) {
        form.setValue('title', metadata.title, { shouldDirty: true, shouldValidate: true });
        if (!textEdited.current)
          form.setValue('textIcon', iconTextFromName(metadata.title), { shouldDirty: true });
      }
      if (icon) {
        iconHost.current = hostname(requestedUrl);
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
