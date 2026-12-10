import { create } from 'zustand';
import { z } from '@/lib/zod';
import { serializeError, type StoredError } from '@/lib/errors';
import { repository } from './repository';
import { applyCommand, type Command } from './operations';
import type { RepositoryCommit } from './database';
import { wallpaperDisplay } from '@/features/appearance/wallpaper-source';
import { effectiveSettings, type RayState, type SpaceSettings } from './model';

const STARTUP_META_KEY = 'raytab-startup-meta';
const commitSchema = z.object({
  revision: z.number().int().nonnegative(),
  resourceIds: z.array(z.string().min(1).max(100)).max(40_000),
});
const readError = (reason: unknown): StoredError => {
  const error = serializeError(reason);
  return error.code === 'messages.anErrorOccurredTryAgain'
    ? { ...error, code: 'errors.localRead' }
    : error;
};

function saveStartupMeta(state: RayState) {
  if (typeof localStorage === 'undefined') return;
  try {
    const wallpaper = wallpaperDisplay(state.settings);
    const previous: unknown = JSON.parse(localStorage.getItem(STARTUP_META_KEY) || '{}');
    if (typeof previous === 'object' && previous && 'wallpaper' in previous) {
      const cached = previous.wallpaper;
      if (
        (wallpaper.resourceId || wallpaper.remoteUrl) &&
        typeof cached === 'object' &&
        cached &&
        'color' in cached &&
        typeof cached.color === 'string' &&
        /^#[\da-f]{6}$/i.test(cached.color)
      )
        wallpaper.color = cached.color;
    }
    localStorage.setItem(
      STARTUP_META_KEY,
      JSON.stringify({
        theme: state.settings.theme,
        homeMode: state.local.homeMode,
        wallpaper,
      }),
    );
  } catch {
    // First-paint metadata is optional; IndexedDB remains the saved data source.
  }
}

type RayTabStore = {
  state: RayState | null;
  error: StoredError | null;
  resourceVersion: number;
  resourceVersions: Map<string, number>;
  settingsPreview: Partial<SpaceSettings> | null;
  previewSettings: (patch: Partial<SpaceSettings>) => void;
  clearSettingsPreview: (savedPatch?: Partial<SpaceSettings>) => void;
  refresh: (commit?: RepositoryCommit) => Promise<void>;
  dispatch: (command: Command, assets?: Map<string, Blob>) => Promise<void>;
};

export const useRayTabStore = create<RayTabStore>((set, get) => {
  let readRequest = 0;

  const publish = (state: RayState, commit?: RepositoryCommit) => {
    const current = get().state;
    if (current && state.revision < current.revision) return false;
    readRequest++;
    const knownCommit = Boolean(
      current && commit?.revision === state.revision && state.revision <= current.revision + 1,
    );
    const invalidateAll = Boolean(current && state.revision !== current.revision && !knownCommit);
    let versions = invalidateAll ? new Map<string, number>() : get().resourceVersions;
    if (
      !invalidateAll &&
      knownCommit &&
      commit &&
      current &&
      state.revision > current.revision &&
      commit.resourceIds.length
    ) {
      versions = new Map(versions);
      for (const id of new Set(commit.resourceIds)) versions.set(id, (versions.get(id) ?? 0) + 1);
    }
    set({
      state,
      error: null,
      resourceVersion: get().resourceVersion + Number(invalidateAll),
      resourceVersions: versions,
    });
    saveStartupMeta(state);
    return true;
  };

  return {
    state: null,
    error: null,
    resourceVersion: 0,
    resourceVersions: new Map<string, number>(),
    settingsPreview: null,
    previewSettings: (patch) =>
      set(({ settingsPreview }) => ({ settingsPreview: { ...settingsPreview, ...patch } })),
    clearSettingsPreview: (savedPatch) => {
      const preview = get().settingsPreview;
      if (!preview) return;
      if (!savedPatch) {
        set({ settingsPreview: null });
        return;
      }
      const patch = { ...preview };
      for (const key of Object.keys(savedPatch) as (keyof SpaceSettings)[])
        if (Object.is(patch[key], savedPatch[key])) delete patch[key];
      set({ settingsPreview: Object.keys(patch).length ? patch : null });
    },
    refresh: async (commit) => {
      const request = ++readRequest;
      try {
        const state = await repository.read();
        if (request === readRequest) publish(state, commit);
      } catch (reason) {
        if (request === readRequest) set({ error: readError(reason) });
      }
    },
    dispatch: async (command, assets) => {
      const state = await repository.update((draft) => applyCommand(draft, command), assets);
      if (
        !publish(state, {
          revision: state.revision,
          resourceIds: [...(assets?.keys() ?? [])],
        })
      )
        await get().refresh();
    },
  };
});

export function selectEffectiveSettings(store: RayTabStore) {
  if (!store.state) return null;
  const settings = effectiveSettings(store.state);
  return store.settingsPreview ? { ...settings, ...store.settingsPreview } : settings;
}

export function selectResourceVersion(store: RayTabStore, id?: string) {
  return id ? `${store.resourceVersion}:${store.resourceVersions.get(id) ?? 0}` : '';
}

export function startRayTabStore() {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem('raytab-quick-cache');
      localStorage.removeItem('raytab-quick-meta');
    } catch {
      // Discarding an obsolete optional cache does not change saved data.
    }
  }
  const channel =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('raytab-updates');
  const refresh = () => void useRayTabStore.getState().refresh();
  const updated = (event: MessageEvent<unknown>) => {
    const commit = commitSchema.safeParse(event.data);
    void useRayTabStore.getState().refresh(commit.success ? commit.data : undefined);
  };
  channel?.addEventListener('message', updated);
  window.addEventListener('focus', refresh);
  refresh();
  return () => {
    channel?.removeEventListener('message', updated);
    channel?.close();
    window.removeEventListener('focus', refresh);
  };
}
