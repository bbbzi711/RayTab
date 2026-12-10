import { AppError } from '@/lib/errors';
import { z } from '@/lib/zod';
import {
  catalogLimits,
  emptyGroup,
  rayStateSchema,
  spaceDataSchema,
  spaceSettingsSchema,
  spaceResourceIds,
  type RayState,
  type SpaceData,
} from '@/storage/model';
import {
  groupContentsSchema,
  unpackGroups,
  upgradeSettings,
  upgradeV4Space,
} from '@/storage/upgrade-local';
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
const headerSchema = z.object({
  format: z.literal('raytab-backup'),
  createdAt: z.string().datetime(),
});
export const backupSchema = z.object({
  createdAt: headerSchema.shape.createdAt,
  payload: payloadSchema.optional(),
});
export type BackupDocument = z.infer<typeof backupSchema>;

const sectionSchema = z.object({
  settings: spaceSettingsSchema,
  resources: z.array(resourceSchema),
  tombstones: spaceDataSchema.shape.tombstones,
});
const portableSchema = headerSchema.extend({
  version: z.union([z.literal(4), z.literal(5)]),
  coverage: z.enum(['normal', 'all', 'private']),
  groups: z
    .array(
      z.union([
        z.object({ protection: z.literal('password') }),
        z.object({ protection: z.literal('none'), legacyProfile: z.literal(true) }),
        groupContentsSchema.safeExtend({
          protection: z.literal('none'),
          legacyProfile: z.undefined().optional(),
        }),
      ]),
    )
    .max(catalogLimits.groups),
  preferences: sectionSchema.optional(),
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
  if (!payload) throw new AppError('messages.noCompatibleBackupData');
  const groups: (z.infer<typeof groupContentsSchema> & { protection: 'none' })[] =
    payload.data.groups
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
  const invalid = () => new AppError('messages.theBackupFormatIsInvalidOrItsVersionIsUnsupported');
  const header = headerSchema.extend({ version: z.number().int() }).safeParse(value);
  if (!header.success) throw invalid();
  const { version, createdAt } = header.data;
  if (version === 4 || (version === 5 && typeof value === 'object' && value && 'groups' in value)) {
    const parsed = portableSchema.safeParse(value);
    if (!parsed.success) throw invalid();
    const { coverage, groups, preferences } = parsed.data;
    const ordinary = groups.flatMap((entry) => ('group' in entry ? [entry] : []));
    if ((coverage !== 'private') !== Boolean(preferences) || (!preferences && ordinary.length))
      throw invalid();
    if (!preferences) return { createdAt };
    return {
      createdAt,
      payload: payloadSchema.parse({
        ...preferences,
        data: unpackGroups(ordinary, preferences.tombstones),
      }),
    };
  }
  if (version === 5 && typeof value === 'object' && value && 'data' in value)
    return { createdAt, payload: payloadSchema.parse(value) };
  const legacy = headerSchema
    .extend({
      version: z.union([z.literal(2), z.literal(3), z.literal(5)]),
      spaces: z.object({ normal: z.unknown().optional(), private: z.unknown().optional() }),
    })
    .safeParse(value);
  if (!legacy.success) throw invalid();
  const { normal } = legacy.data.spaces;
  if (normal === undefined) {
    if (legacy.data.spaces.private === undefined) throw invalid();
    return { createdAt };
  }
  if (version !== 2) return { createdAt, payload: payloadSchema.parse(normal) };
  const old = z
    .object({ data: z.unknown(), settings: z.unknown(), resources: z.array(resourceSchema) })
    .parse(normal);
  return {
    createdAt,
    payload: payloadSchema.parse({
      data: upgradeV4Space(old.data),
      settings: upgradeSettings(old.settings),
      resources: old.resources,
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
  if (payload) {
    if (mode === 'replace') state.data = payload.data;
    else {
      const merged = mergeSpace(state.data, payload.data);
      state.data = merged.data;
      recovery = merged.recovery;
    }
    state.settings = payload.settings;
    const folders = new Map(state.data.folders.map((folder) => [folder.id, folder.groupId]));
    state.local.selectedFolder = Object.fromEntries(
      Object.entries(state.local.selectedFolder).filter(
        ([groupId, folderId]) => folderId && folders.get(folderId) === groupId,
      ),
    );
    if (!state.data.groups.some((group) => group.id === state.local.activeGroup))
      state.local.activeGroup = state.data.groups[0].id;
  }
  return {
    state: rayStateSchema.parse(state),
    resources: decodeResources(payload?.resources ?? []),
    recovery,
  };
}

function mergeSpace(local: SpaceData, incoming: SpaceData) {
  const merge = <T extends { id: string; updatedAt: number }>(a: T[], b: T[]) => {
    const records = new Map(a.map((item) => [item.id, item]));
    for (const item of b)
      if (!records.has(item.id) || records.get(item.id)!.updatedAt < item.updatedAt)
        records.set(item.id, item);
    return [...records.values()];
  };
  const tombstones = merge(
    local.tombstones.map((item) => ({ ...item, updatedAt: item.deletedAt })),
    incoming.tombstones.map((item) => ({ ...item, updatedAt: item.deletedAt })),
  ).map(({ updatedAt: _, ...item }) => item);
  const deleted = new Set(tombstones.map((item) => `${item.entity}:${item.id}`));
  return reconcileMergedContainers({
    groups: merge(local.groups, incoming.groups).filter((item) => !deleted.has(`group:${item.id}`)),
    folders: merge(local.folders, incoming.folders).filter(
      (item) => !deleted.has(`folder:${item.id}`),
    ),
    sites: merge(local.sites, incoming.sites).filter((item) => !deleted.has(`site:${item.id}`)),
    tombstones,
  });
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
