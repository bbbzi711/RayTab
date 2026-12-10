import { z } from '@/lib/zod';
import { AppError } from '@/lib/errors';
import {
  emptyGroup,
  folderSchema,
  tombstoneSchema,
  defaultSettings,
  groupSchema,
  rayStateSchema,
  siteSchema,
  spaceDataSchema,
} from './model';

// Only the published local v2/v3/v4 formats enter through this conversion boundary.
const legacySiteSchema = siteSchema.omit({ icon: true, iconBackground: true }).extend({
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  iconId: z.string().min(1).max(100).optional(),
});
const legacySpaceSchema = z.object({
  groups: z.array(groupSchema),
  folders: spaceDataSchema.shape.folders,
  sites: z.array(legacySiteSchema),
  tombstones: spaceDataSchema.shape.tombstones,
});
const oldSpaceSchema = z.object({
  desktops: z.array(groupSchema),
  categories: z.array(z.object({ id: z.string(), desktopId: z.string(), order: z.number() })),
  sites: z.array(
    legacySiteSchema.omit({ groupId: true, folderId: true }).extend({ categoryId: z.string() }),
  ),
  tombstones: z.array(
    z.object({
      id: z.string(),
      entity: z.enum(['desktop', 'category', 'site']),
      deletedAt: z.number(),
      changeId: z.string(),
    }),
  ),
});

export function upgradeV4Site(value: unknown) {
  const { color, iconId, ...site } = legacySiteSchema.parse(value);
  return siteSchema.parse({
    ...site,
    icon: iconId ? { source: 'resource', resourceId: iconId } : { source: 'auto' },
    iconBackground: { mode: 'color', color },
  });
}

export function upgradeV4Space(value: unknown) {
  const old = legacySpaceSchema.parse(value);
  return spaceDataSchema.parse({ ...old, sites: old.sites.map(upgradeV4Site) });
}

export function upgradeLocalSpace(value: unknown) {
  const current = spaceDataSchema.safeParse(value);
  if (current.success) return current.data;
  if (!value || typeof value !== 'object' || !('desktops' in value)) return upgradeV4Space(value);
  const old = oldSpaceSchema.parse(value);
  const categories = new Map(old.categories.map((item) => [item.id, item]));
  const sites = [...old.sites].sort(
    (a, b) =>
      (categories.get(a.categoryId)?.order ?? 0) - (categories.get(b.categoryId)?.order ?? 0) ||
      a.order - b.order ||
      a.id.localeCompare(b.id),
  );
  const orders = new Map<string, number>();
  return spaceDataSchema.parse({
    groups: old.desktops,
    folders: [],
    sites: sites.map(({ categoryId, ...site }) => {
      const groupId = categories.get(categoryId)?.desktopId;
      if (!groupId)
        throw new AppError('messages.anExistingSiteReferencesAMissingCategoryDataWasNotMigrated');
      const order = orders.get(groupId) ?? 0;
      orders.set(groupId, order + 1);
      return upgradeV4Site({ ...site, groupId, folderId: null, order });
    }),
    tombstones: old.tombstones
      .filter((item) => item.entity !== 'category')
      .map((item) => ({ ...item, entity: item.entity === 'desktop' ? 'group' : 'site' })),
  });
}

export function upgradeSettings(value: unknown) {
  const settings = z.record(z.string(), z.unknown()).parse(value);
  const { showCategories, showGroups, iconSize, ...rest } = settings;
  const defaults = { iconRadius: defaultSettings.iconRadius };
  if (iconSize === undefined) return { ...defaults, ...rest };

  const pixels = z.number().int().min(44).max(80).parse(iconSize);
  const cardSize = Math.max(defaultSettings.cardSize, Math.ceil(pixels / 0.65));
  return {
    sidebarMode: defaultSettings.sidebarMode,
    sidebarPosition: defaultSettings.sidebarPosition,
    ...defaults,
    ...rest,
    cardSize,
    iconSizeRatio: pixels / cardSize,
  };
}

// Both local v6 catalogs and portable backups store children with their group.
export const groupContentsSchema = z
  .object({
    group: groupSchema,
    folders: spaceDataSchema.shape.folders,
    sites: spaceDataSchema.shape.sites,
  })
  .refine(
    ({ group, folders, sites }) =>
      [...folders, ...sites].every((item) => item.groupId === group.id),
    'errors.model.missingSiteGroup',
  );

export function unpackGroups(groups: z.infer<typeof groupContentsSchema>[], tombstones: unknown) {
  return spaceDataSchema.parse({
    groups: groups.length ? groups.map((entry) => entry.group) : [{ ...emptyGroup }],
    folders: groups.flatMap((entry) => entry.folders),
    sites: groups.flatMap((entry) => entry.sites),
    tombstones,
  });
}

const legacyCatalog = z.object({
  revision: z.number().int().nonnegative(),
  groups: z.array(
    z.union([
      z.object({ storage: z.literal('vault') }),
      z.object({ storage: z.literal('plain'), legacyPrivate: z.literal(true) }),
      groupContentsSchema.safeExtend({
        storage: z.literal('plain'),
        legacyPrivate: z.undefined().optional(),
      }),
    ]),
  ),
  settings: z.unknown(),
  tombstones: z.array(tombstoneSchema.extend({ legacyPrivate: z.literal(true).optional() })),
  local: z.object({
    groupId: groupSchema.shape.id,
    homeMode: rayStateSchema.shape.local.shape.homeMode,
    folders: z.array(
      z.object({
        groupId: groupSchema.shape.id,
        folderId: folderSchema.shape.id.nullable(),
        legacyPrivate: z.literal(true).optional(),
      }),
    ),
    legacyPrivateSelection: z.literal(true).optional(),
  }),
});

export function upgradeLocalState(value: unknown) {
  const { schemaVersion } = z.object({ schemaVersion: z.number().int() }).parse(value);
  if (schemaVersion === 6) {
    const catalog = legacyCatalog.parse(value);
    const data = unpackGroups(
      catalog.groups.flatMap((entry) => ('group' in entry ? [entry] : [])),
      catalog.tombstones.filter((entry) => !entry.legacyPrivate),
    );
    const { groupId, folders, homeMode, legacyPrivateSelection } = catalog.local;
    return rayStateSchema.parse({
      schemaVersion: 7,
      revision: catalog.revision + 1,
      data,
      settings: catalog.settings,
      local: {
        activeGroup:
          !legacyPrivateSelection && data.groups.some((group) => group.id === groupId)
            ? groupId
            : data.groups[0].id,
        selectedFolder: Object.fromEntries(
          folders
            .filter((entry) => !entry.legacyPrivate)
            .map((entry) => [entry.groupId, entry.folderId]),
        ),
        homeMode,
      },
    });
  }
  const old = z
    .object({
      schemaVersion: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
      revision: z.number().int().nonnegative(),
      spaces: z.object({ normal: z.unknown() }),
      normalSettings: z.unknown(),
      local: z.object({
        activeDesktop: z.object({ normal: groupSchema.shape.id }).optional(),
        activeGroup: z.object({ normal: groupSchema.shape.id }).optional(),
        selectedFolder: z
          .object({ normal: rayStateSchema.shape.local.shape.selectedFolder })
          .optional(),
        homeMode: rayStateSchema.shape.local.shape.homeMode,
      }),
    })
    .parse(value);
  return rayStateSchema.parse({
    schemaVersion: 7,
    revision: old.revision + 1,
    data:
      old.schemaVersion === 5
        ? spaceDataSchema.parse(old.spaces.normal)
        : upgradeLocalSpace(old.spaces.normal),
    settings: old.schemaVersion === 5 ? old.normalSettings : upgradeSettings(old.normalSettings),
    local: {
      activeGroup:
        old.schemaVersion === 2 ? old.local.activeDesktop?.normal : old.local.activeGroup?.normal,
      selectedFolder: old.schemaVersion === 2 ? {} : old.local.selectedFolder?.normal,
      homeMode: old.local.homeMode,
    },
  });
}
