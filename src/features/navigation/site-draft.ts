import type { Command } from '@/storage/operations';
import { useRayTabStore } from '@/storage/store';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Each editor owns one lookup. A new request or a closed page invalidates its result. */
export function useWebsiteIconRequest() {
  const active = useRef(true);
  const current = useRef<AbortController>(undefined);
  const cancel = useCallback(() => current.current?.abort(), []);
  useEffect(() => {
    active.current = true;
    const close = () => {
      active.current = false;
      cancel();
    };
    window.addEventListener('pagehide', close);
    return () => {
      close();
      window.removeEventListener('pagehide', close);
    };
  }, [cancel]);
  const begin = useCallback(() => {
    cancel();
    const controller = new AbortController();
    current.current = controller;
    return controller.signal;
  }, [cancel]);
  return { active, begin, cancel };
}

export function useBlobPreview(blob?: Blob) {
  const [preview, setPreview] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(blob);
    setPreview({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return preview && preview.blob === blob ? preview.url : undefined;
}

export function useSaveSite() {
  const dispatch = useRayTabStore((store) => store.dispatch);
  return (
    command: Omit<Extract<Command, { type: 'save-site' }>, 'type'>,
    resource?: { id: string; blob: Blob },
  ) => {
    const { site } = command;
    const icon =
      resource && site.icon.source !== 'text'
        ? { ...site.icon, resourceId: resource.id }
        : site.icon;
    return dispatch(
      { type: 'save-site', ...command, site: { ...site, icon } },
      resource ? new Map([[resource.id, resource.blob]]) : undefined,
    );
  };
}
