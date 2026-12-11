import { useCallback, useSyncExternalStore } from 'react';
import { repository } from '@/storage/repository';
import { selectResourceVersion, useRayTabStore } from '@/storage/store';

type ResourceState =
  | { status: 'loading' | 'missing'; url?: undefined; type?: undefined }
  | { status: 'ready'; url: string; type: string };
const LOADING: ResourceState = { status: 'loading' };
const MISSING: ResourceState = { status: 'missing' };
type ResourceEntry = { id: string; state: ResourceState; listeners: Set<() => void> };
const resources = new Map<string, ResourceEntry>();
const MAX_CACHED_RESOURCES = 240;

// IndexedDB can finish hundreds of separate reads while a populated tab is mounting.
// Publish their snapshots together to avoid a synchronous React commit per icon.
const readyEntries = new Set<ResourceEntry>();
function notifyReady(entry: ResourceEntry) {
  if (!readyEntries.size) {
    window.setTimeout(() => {
      const entries = [...readyEntries];
      readyEntries.clear();
      for (const ready of entries) for (const notify of ready.listeners) notify();
    }, 0);
  }
  readyEntries.add(entry);
}

function removeResource(key: string, entry: ResourceEntry) {
  resources.delete(key);
  if (entry.state.url) URL.revokeObjectURL(entry.state.url);
}

export function useResourceUrl(id?: string) {
  const version = useRayTabStore((store) => selectResourceVersion(store, id));
  const key = `${version}/${id}`;
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!id) return () => {};
      for (const [existingKey, entry] of resources) {
        if (entry.id === id && existingKey !== key && !entry.listeners.size)
          removeResource(existingKey, entry);
      }
      let entry = resources.get(key);
      if (entry) {
        resources.delete(key);
        resources.set(key, entry);
      } else {
        const pending: ResourceEntry = { id, state: LOADING, listeners: new Set() };
        entry = pending;
        resources.set(key, pending);
        void (async () => {
          try {
            const blob = await repository.resource(id);
            if (resources.get(key) !== pending) return;
            pending.state = blob
              ? { status: 'ready', url: URL.createObjectURL(blob), type: blob.type }
              : MISSING;
          } catch {
            pending.state = MISSING;
          }
          notifyReady(pending);
        })();
      }
      entry.listeners.add(notify);
      return () => {
        entry.listeners.delete(notify);
        for (const [idleKey, idle] of resources) {
          if (resources.size <= MAX_CACHED_RESOURCES) break;
          if (!idle.listeners.size) removeResource(idleKey, idle);
        }
      };
    },
    [id, key],
  );
  return useSyncExternalStore(subscribe, () =>
    id ? (resources.get(key)?.state ?? LOADING) : MISSING,
  );
}
