import { AppError } from '@/lib/errors';
import { z } from '@/lib/zod';
import {
  catalogLimits,
  emptyGroup,
  groupSchema,
  rayStateSchema,
  spaceDataSchema,
  spaceSettingsSchema,
  spaceResourceIds,
  type RayState,
  type SpaceData,
  type Tombstone,
} from '@/storage/model';
import { reconcileMergedContainers, type ContainerRecovery } from '@/storage/merge-containers';

export const resourceSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.string(),
});
const payloadSchema = z
  .object({
    data: spaceDataSchema,
    settings: spaceSettingsSchema,
    resources: z.array(resourceSchema),
  })
  .superRefine((payload, ctx) => {
    const ids = new Set(payload.resources.map((item) => item.id));
    for (const id of spaceResourceIds(payload.data, payload.settings))
      if (!ids.has(id))
        ctx.addIssue({
          code: 'custom',
          message: 'messages.anImageResourceIsMissingNoChangesWereSaved',
        });
  });
export const backupSchema = z.object({
  createdAt: z.string().datetime(),
  payload: payloadSchema,
});
export type BackupDocument = z.infer<typeof backupSchema>;

// The v4 wire format groups records by parent. Reject unknown sections before restoring or syncing.
const groupContentsSchema = z
  .strictObject({
    protection: z.literal('none'),
    group: groupSchema.strict(),
    folders: spaceDataSchema.shape.folders,
    sites: spaceDataSchema.shape.sites,
  })
  .refine(
    ({ group, folders, sites }) =>
      group.id !== emptyGroup.id &&
      folders.every((item) => item.groupId === group.id) &&
      sites.every((item) => item.groupId === group.id),
  );
const portableSchema = z.strictObject({
  format: z.literal('raytab-backup'),
  version: z.literal(4),
  coverage: z.literal('normal'),
  createdAt: backupSchema.shape.createdAt,
  groups: z.array(groupContentsSchema).max(catalogLimits.groups),
  preferences: z.strictObject({
    settings: spaceSettingsSchema.strict(),
    resources: z.array(resourceSchema),
    tombstones: spaceDataSchema.shape.tombstones,
  }),
});

export async function createBackup(state: RayState, resources: Map<string, Blob>) {
  const encoded = [];
  for (const id of spaceResourceIds(state.data, state.settings)) {
    const blob = resources.get(id);
    if (!blob) throw new AppError('errors.backup.missingResource', { id });
    encoded.push({
      id,
      type: blob.type || 'application/octet-stream',
      data: await blobToBase64(blob),
    });
  }
  return {
    createdAt: new Date().toISOString(),
    payload: payloadSchema.parse({
      data: state.data,
      settings: state.settings,
      resources: encoded,
    }),
  };
}

export function encodeBackup({ createdAt, payload }: BackupDocument) {
  const groups: z.infer<typeof groupContentsSchema>[] = payload.data.groups
    .filter((group) => group.id !== emptyGroup.id)
    .map((group) => ({ protection: 'none', group, folders: [], sites: [] }));
  const byId = new Map(groups.map((entry) => [entry.group.id, entry]));
  for (const folder of payload.data.folders) byId.get(folder.groupId)!.folders.push(folder);
  for (const site of payload.data.sites) byId.get(site.groupId)!.sites.push(site);
  return {
    format: 'raytab-backup',
    version: 4,
    coverage: 'normal',
    createdAt,
    groups,
    preferences: {
      settings: payload.settings,
      resources: payload.resources,
      tombstones: payload.data.tombstones,
    },
  };
}

export function parseBackup(input: unknown): BackupDocument {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      throw new AppError('messages.theBackupFileIsNotValidJson');
    }
  }
  const parsed = portableSchema.safeParse(value);
  if (!parsed.success)
    throw new AppError('messages.theBackupFormatIsInvalidOrItsVersionIsUnsupported');
  const { createdAt, groups, preferences } = parsed.data;
  return {
    createdAt,
    payload: payloadSchema.parse({
      settings: preferences.settings,
      resources: preferences.resources,
      data: {
        groups: groups.length ? groups.map((item) => item.group) : [emptyGroup],
        folders: groups.flatMap((item) => item.folders),
        sites: groups.flatMap((item) => item.sites),
        tombstones: preferences.tombstones,
      },
    }),
  };
}

export function restoreBackup(
  current: RayState,
  { payload }: BackupDocument,
  mode: 'merge' | 'replace',
) {
  const state = structuredClone(current);
  let recovery: ContainerRecovery | undefined;
  if (mode === 'replace') {
    state.data = payload.data;
    state.settings = payload.settings;
  } else {
    const merged = mergeSpace(state.data, payload.data);
    state.data = merged.data;
    recovery = merged.recovery;
  }
  const folders = new Map(state.data.folders.map((folder) => [folder.id, folder.groupId]));
  state.local.selectedFolder = Object.fromEntries(
    Object.entries(state.local.selectedFolder).filter(
      ([groupId, folderId]) => folderId && folders.get(folderId) === groupId,
    ),
  );
  if (!state.data.groups.some((group) => group.id === state.local.activeGroup))
    state.local.activeGroup = state.data.groups[0].id;
  let resources = payload.resources;
  if (mode === 'merge') {
    const existing = spaceResourceIds(current.data, current.settings);
    const needed = spaceResourceIds(state.data, state.settings);
    resources = resources.filter(({ id }) => needed.has(id) && !existing.has(id));
  }
  return {
    state: rayStateSchema.parse(state),
    resources: decodeResources(resources),
    recovery,
  };
}

function mergeSpace(local: SpaceData, incoming: SpaceData) {
  const deleted = new Map<string, Tombstone>();
  for (const item of [...local.tombstones, ...incoming.tombstones]) {
    const key = item.entity + ':' + item.id;
    const previous = deleted.get(key);
    if (!previous || previous.deletedAt < item.deletedAt) deleted.set(key, item);
  }
  const merge = <T extends { id: string; updatedAt: number }>(
    entity: Tombstone['entity'],
    a: T[],
    b: T[],
  ) => {
    const records = new Map(a.map((item) => [item.id, item]));
    for (const item of b)
      if (!records.has(item.id) || records.get(item.id)!.updatedAt < item.updatedAt)
        records.set(item.id, item);
    return [...records.values()].filter((item) => {
      const key = entity + ':' + item.id;
      const deletion = deleted.get(key);
      if (!deletion) return true;
      if (deletion.deletedAt >= item.updatedAt) return false;
      deleted.delete(key);
      return true;
    });
  };
  const groups = merge('group', local.groups, incoming.groups);
  const folders = merge('folder', local.folders, incoming.folders);
  const sites = merge('site', local.sites, incoming.sites);
  return reconcileMergedContainers({ groups, folders, sites, tombstones: [...deleted.values()] });
}

export function decodeResources(input: z.infer<typeof resourceSchema>[]) {
  const output = new Map<string, Blob>();
  for (const item of input)
    output.set(item.id, new Blob([fromBase64(item.data)], { type: item.type }));
  return output;
}
async function blobToBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
