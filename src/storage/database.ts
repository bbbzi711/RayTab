import { AppError } from '@/lib/errors';
import type { IDBPObjectStore } from 'idb';
import { openRayDatabase, RAY_DATABASE_NAME, type RayDatabase } from './connection';
import { createInitialState, rayStateSchema, spaceResourceIds, type RayState } from './model';
import { upgradeLocalState } from './upgrade-local';

export type RepositoryCommit = { revision: number; resourceIds: string[] };

export function createRepository(
  name = RAY_DATABASE_NAME,
  onCommit: (commit: RepositoryCommit) => void = () => {},
) {
  const dbPromise = openRayDatabase(name);

  async function loadState(
    store: IDBPObjectStore<RayDatabase, ('state' | 'resources')[], 'state', 'readwrite'>,
  ) {
    const saved = await store.get('current');
    if (saved && typeof saved === 'object' && 'schemaVersion' in saved && saved.schemaVersion === 7)
      return rayStateSchema.parse(saved);
    const state = saved === undefined ? createInitialState() : upgradeLocalState(saved);
    await store.put(state, 'current');
    return state;
  }

  async function update(
    change: (draft: RayState) => void,
    assets = new Map<string, Blob>(),
    expectedRevision?: number,
  ) {
    const db = await dbPromise;
    const tx = db.transaction(['state', 'resources'], 'readwrite');
    try {
      const store = tx.objectStore('state');
      const draft = await loadState(store);
      if (expectedRevision !== undefined && draft.revision !== expectedRevision)
        throw new AppError('messages.localDataChangedDuringThisOperationTryAgain');
      change(draft);
      draft.revision++;
      const state = rayStateSchema.parse(draft);
      const resources = tx.objectStore('resources');
      const ids = spaceResourceIds(state.data, state.settings);
      for (const [id, blob] of assets) if (ids.has(id)) await resources.put(blob, id);
      const keys = new Set(await resources.getAllKeys());
      for (const id of ids)
        if (!keys.has(id))
          throw new AppError('messages.anImageResourceIsMissingNoChangesWereSaved');
      for (const key of keys) if (!ids.has(key)) await resources.delete(key);
      await store.put(state, 'current');
      await tx.done;
      onCommit({ revision: state.revision, resourceIds: [...assets.keys()] });
      return state;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* already finished */
      }
      await tx.done.catch(() => {});
      throw error;
    }
  }

  return {
    async read() {
      const tx = (await dbPromise).transaction('state', 'readwrite');
      const state = await loadState(tx.store);
      await tx.done;
      return state;
    },
    update,
    async resource(id: string) {
      return (await dbPromise).get('resources', id);
    },
    async snapshot() {
      const tx = (await dbPromise).transaction(['state', 'resources'], 'readwrite');
      const state = await loadState(tx.objectStore('state'));
      const resources = new Map<string, Blob>();
      for (const id of spaceResourceIds(state.data, state.settings)) {
        const blob = await tx.objectStore('resources').get(id);
        if (!blob)
          throw new AppError('messages.aLocalImageIsMissingSoACompleteBackupCannotBeCreated');
        resources.set(id, blob);
      }
      await tx.done;
      return { state, resources };
    },
    restore(state: RayState, assets: Map<string, Blob>, expectedRevision?: number) {
      return update(
        (draft) => {
          draft.data = state.data;
          draft.settings = state.settings;
          draft.local.activeGroup = state.local.activeGroup;
          draft.local.selectedFolder = state.local.selectedFolder;
        },
        assets,
        expectedRevision,
      );
    },
    async close() {
      (await dbPromise).close();
    },
  };
}
