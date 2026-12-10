import { z } from '@/lib/zod';
import {
  siteSchema,
  siteIconSchema,
  siteIconBackgroundSchema,
  spaceSettingsSchema,
} from '@/storage/model';
import { upgradeSettings, upgradeV4Site } from '@/storage/upgrade-local';
import { createSyncConflict, syncConflictSchema, type SyncConflict } from './merge';

const storedErrorSchema = z.object({
  code: z.string(),
  values: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  detail: z.string().optional(),
});
const legacyConflictSchema = syncConflictSchema.omit({ key: true });
const statusFields = {
  recovery: z
    .object({
      groupId: z.string().min(1),
      sites: z.number().int().nonnegative(),
      folders: z.number().int().nonnegative(),
      createdGroup: z.boolean(),
    })
    .optional(),
  lastSuccess: z.string().optional(),
  lastError: z.union([storedErrorSchema, z.string()]).optional(),
  retryCount: z.number().int().nonnegative().optional(),
  nextRetryAt: z.string().optional(),
};
const syncStatusSchema = z.object({
  schemaVersion: z.literal(1),
  ...statusFields,
  conflicts: z.array(syncConflictSchema),
});
export type SyncStatus = z.infer<typeof syncStatusSchema>;

export function upgradeSyncStatus(value: unknown): SyncStatus {
  if (value === undefined) return { schemaVersion: 1, conflicts: [] };
  const legacy =
    typeof value === 'object' && value !== null && 'schemaVersion' in value
      ? syncStatusSchema.parse(value)
      : z.object({ ...statusFields, conflicts: z.array(legacyConflictSchema) }).parse(value);
  return {
    ...legacy,
    schemaVersion: 1,
    conflicts: legacy.conflicts.filter(isCurrentConflict).map(upgradeConflict),
  };
}

function upgradeConflict(conflict: Omit<SyncConflict, 'key'>) {
  function convert(field: string, parse: (value: unknown) => unknown) {
    return createSyncConflict({
      ...conflict,
      field,
      local: parse(conflict.local),
      remote: parse(conflict.remote),
    });
  }
  const { field } = conflict;
  if (conflict.id === 'settings' && field === '*')
    return convert(field, (value) => spaceSettingsSchema.parse(upgradeSettings(value)));
  if (conflict.entity === 'site') {
    if (field === 'iconId')
      return convert('icon', (id) =>
        siteIconSchema.parse(id ? { source: 'resource', resourceId: id } : { source: 'auto' }),
      );
    if (field === 'color')
      return convert('iconBackground', (color) =>
        siteIconBackgroundSchema.parse({ mode: 'color', color }),
      );
    if (field === 'icon') return convert(field, (value) => siteIconSchema.parse(value));
    if (field === '*')
      return convert(field, (site) => {
        const current = siteSchema.safeParse(site);
        return current.success ? current.data : upgradeV4Site(site);
      });
  }
  return createSyncConflict(conflict);
}

export function isCurrentConflict(conflict: Pick<SyncConflict, 'id' | 'field'>) {
  return (
    conflict.id !== 'private-space' &&
    !['protected-group', 'protected-settings', 'hidden', 'manualIconFetchOnly'].includes(
      conflict.field,
    )
  );
}
