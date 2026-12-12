import { prepareImage } from '@/lib/images';
import type { Command } from '@/storage/operations';
import { useRayTabStore } from '@/storage/store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveWebsiteIcon } from './site-metadata';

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

export async function hydrateSiteIcons(siteIds: string[]) {
  const requested = new Set(siteIds);
  const byOrigin = new Map<string, string[]>();
  for (const site of useRayTabStore.getState().state?.data.sites ?? []) {
    if (!requested.has(site.id) || site.icon.source !== 'auto' || site.icon.resourceId) continue;
    const origin = new URL(site.url).origin;
    const list = byOrigin.get(origin) ?? [];
    list.push(site.id);
    byOrigin.set(origin, list);
  }
  const queue = [...byOrigin];
  const concurrency = 4;
  const batchSize = 16;
  for (let start = 0; start < queue.length; start += batchSize) {
    const batch = queue.slice(start, start + batchSize).values();
    const updates: Extract<Command, { type: 'hydrate-icons' }>['updates'] = new Map();
    const resources = new Map<string, Blob>();
    const worker = async () => {
      for (const [origin, ids] of batch) {
        try {
          const { icon, iconBackground } = await resolveWebsiteIcon(origin);
          if (!icon) continue;
          const resource = await prepareImage(icon, 'icon');
          resources.set(resource.id, resource.blob);
          for (const id of ids)
            updates.set(id, { origin, resourceId: resource.id, iconBackground });
        } catch {
          // Unavailable icons keep their letter fallback.
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (updates.size)
      await useRayTabStore.getState().dispatch({ type: 'hydrate-icons', updates }, resources);
  }
}
