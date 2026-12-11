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

/** Background-fetch official website icons for newly imported bookmarks, deduplicated by origin. */
export async function hydrateSiteIcons(siteIds: string[], concurrency = 4) {
  const initialSites = useRayTabStore.getState().state?.data.sites ?? [];
  const byOrigin = new Map<string, string[]>();
  for (const id of siteIds) {
    const site = initialSites.find((entry) => entry.id === id);
    if (!site || site.icon.source !== 'auto' || site.icon.resourceId) continue;
    try {
      const origin = new URL(site.url).origin;
      const list = byOrigin.get(origin) ?? [];
      list.push(id);
      byOrigin.set(origin, list);
    } catch {
      /* Ignore malformed URLs. */
    }
  }
  const queue = Array.from(byOrigin.entries());
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const [origin, ids] = queue[cursor++];
      try {
        const { icon, iconBackground } = await resolveWebsiteIcon(origin);
        if (!icon) continue;
        const resource = await prepareImage(icon, 'icon');
        for (const id of ids) {
          const latest = useRayTabStore
            .getState()
            .state?.data.sites.find((entry) => entry.id === id);
          if (
            !latest ||
            latest.icon.source !== 'auto' ||
            latest.icon.resourceId ||
            new URL(latest.url).origin !== origin
          )
            continue;
          await useRayTabStore.getState().dispatch(
            {
              type: 'save-site',
              id: latest.id,
              groupId: latest.groupId,
              folderId: latest.folderId,
              expected: latest.updatedAt,
              site: {
                title: latest.title,
                url: latest.url,
                icon: { source: 'auto', resourceId: resource.id },
                iconBackground:
                  latest.iconBackground.mode === 'auto' && iconBackground
                    ? iconBackground
                    : latest.iconBackground,
              },
            },
            new Map([[resource.id, resource.blob]]),
          );
        }
      } catch {
        /* Keep letter fallback when a website is unreachable or has no icon. */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
}
