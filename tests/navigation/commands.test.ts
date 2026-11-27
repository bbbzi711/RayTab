import { describe, expect, it } from 'vitest';
import { createRepository } from '../../src/storage/database';
import { createInitialState, rayStateSchema } from '../../src/storage/model';
import { applyCommand } from '../../src/storage/operations';
import { createPopulatedState } from '../helpers/sites';

describe('navigation data model', () => {
  it('removes a site and records its deletion for other devices', () => {
    const state = createPopulatedState();
    const site = state.spaces.normal.sites[0];
    applyCommand(state, { type: 'delete-site', spaceId: 'normal', id: site.id });
    expect(state.spaces.normal.sites.map(({ id }) => id)).not.toContain(site.id);
    expect(state.spaces.normal.tombstones).toContainEqual(
      expect.objectContaining({ id: site.id, entity: 'site' }),
    );
    expect(rayStateSchema.safeParse(state).success).toBe(true);
  });

  it('deletes multiple sites atomically and records a tombstone for each one', () => {
    const state = createPopulatedState();
    const deletingIds = state.spaces.normal.sites.slice(0, 2).map((site) => site.id);
    const remainingId = state.spaces.normal.sites[2].id;

    const before = structuredClone(state);
    expect(() =>
      applyCommand(state, {
        type: 'delete-sites',
        spaceId: 'normal',
        ids: [deletingIds[0], 'missing-site'],
      }),
    ).toThrow('messages.theSiteDoesNotExist');
    expect(state).toEqual(before);
    applyCommand(state, { type: 'delete-sites', spaceId: 'normal', ids: deletingIds });

    expect(state.spaces.normal.sites.some((site) => deletingIds.includes(site.id))).toBe(false);
    expect(state.spaces.normal.sites).toContainEqual(expect.objectContaining({ id: remainingId }));
    expect(state.spaces.normal.tombstones.map(({ entity, id }) => [entity, id]).sort()).toEqual(
      deletingIds.map((id) => ['site', id]).sort(),
    );
    expect(rayStateSchema.safeParse(state).success).toBe(true);
  });

  it('reorders groups and records every affected order change', () => {
    const state = createInitialState();
    applyCommand(state, { type: 'save-group', spaceId: 'normal', id: 'second', name: '第二页' });
    applyCommand(state, { type: 'save-group', spaceId: 'normal', id: 'third', name: '第三页' });
    const originalFirst = state.spaces.normal.groups.find((item) => item.order === 0)!;
    const previousChanges = new Map(
      state.spaces.normal.groups.map(({ id, changeId }) => [id, changeId]),
    );
    applyCommand(state, {
      type: 'move-group',
      spaceId: 'normal',
      id: 'third',
      beforeId: originalFirst.id,
    });
    const ordered = [...state.spaces.normal.groups].sort((a, b) => a.order - b.order);
    expect(ordered.map((item) => item.id)).toEqual(['third', originalFirst.id, 'second']);
    for (const group of ordered) expect(group.changeId).not.toBe(previousChanges.get(group.id));
    expect(rayStateSchema.safeParse(state).success).toBe(true);
  });
});

describe('repository transactions', () => {
  it('serializes writes from multiple tabs and rejects stale edits', async () => {
    const name = crypto.randomUUID();
    const first = createRepository(name);
    const second = createRepository(name);
    await first.update((state) => {
      state.spaces.normal.sites = createPopulatedState().spaces.normal.sites;
    });
    const site = (await second.read()).spaces.normal.sites[0];
    await first.update((state) =>
      applyCommand(state, {
        type: 'save-site',
        spaceId: 'normal',
        id: site.id,
        groupId: site.groupId,
        folderId: site.folderId,
        expected: site.updatedAt,
        site: { ...site, title: 'Fresh' },
      }),
    );
    await expect(
      second.update((state) =>
        applyCommand(state, {
          type: 'save-site',
          spaceId: 'normal',
          id: site.id,
          groupId: site.groupId,
          folderId: site.folderId,
          expected: site.updatedAt,
          site: { ...site, title: 'Stale' },
        }),
      ),
    ).rejects.toThrow('messages.thisItemChangedInAnotherPageCloseTheEditorAndTryAgain');
    expect(
      (await second.read()).spaces.normal.sites.find((item) => item.id === site.id)?.title,
    ).toBe('Fresh');
    await first.close();
    await second.close();
  });

  it('persists a complete navigation flow after closing and reopening the database', async () => {
    const name = crypto.randomUUID();
    const first = createRepository(name);
    const initial = await first.read();
    const originalGroup = initial.local.activeGroup.normal;
    const url = 'https://example.com/Docs%2FPage?token=AbC%2B123&tag=One&tag=two&empty=#Section-2';
    await first.update((state) => {
      applyCommand(state, { type: 'save-group', spaceId: 'normal', id: 'work', name: 'Work' });
      applyCommand(state, {
        type: 'save-folder',
        spaceId: 'normal',
        id: 'research',
        groupId: 'work',
        name: 'Research',
      });
      applyCommand(state, {
        type: 'save-site',
        spaceId: 'normal',
        id: 'docs',
        groupId: 'work',
        folderId: 'research',
        site: {
          title: 'Docs',
          url: url.slice('https://'.length),
          icon: { source: 'auto' },
          iconBackground: { mode: 'color', color: '#123456' },
        },
      });
      applyCommand(state, {
        type: 'move-site',
        spaceId: 'normal',
        id: 'docs',
        groupId: originalGroup,
        folderId: null,
      });
      applyCommand(state, { type: 'select-group', spaceId: 'normal', groupId: 'work' });
    });
    await first.close();

    const reopened = createRepository(name);
    const persisted = await reopened.read();
    expect(persisted.local.activeGroup.normal).toBe('work');
    expect(persisted.spaces.normal.groups).toContainEqual(expect.objectContaining({ id: 'work' }));
    expect(persisted.spaces.normal.folders).toContainEqual(
      expect.objectContaining({ id: 'research', groupId: 'work' }),
    );
    expect(persisted.spaces.normal.sites).toContainEqual(
      expect.objectContaining({ id: 'docs', groupId: originalGroup, folderId: null, url }),
    );
    expect(rayStateSchema.safeParse(persisted).success).toBe(true);
    await reopened.close();
  });

  it('preserves every record in a large collection after reopening', async () => {
    const name = crypto.randomUUID();
    const repository = createRepository(name);
    await repository.update((state) => {
      state.spaces.normal.sites = Array.from({ length: 2_000 }, (_, order) => ({
        id: `site-${order}`,
        groupId: state.local.activeGroup.normal,
        folderId: null,
        title: `Site ${order}`,
        url: `https://example.com/${order}`,
        icon: { source: 'auto' },
        iconBackground: { mode: 'color', color: '#4f7c68' },
        order,
        createdAt: order,
        updatedAt: order,
        changeId: `change-${order}`,
      }));
    });
    await repository.close();

    const reopened = createRepository(name);
    const persisted = await reopened.read();
    const sites = [...persisted.spaces.normal.sites].sort((a, b) => a.order - b.order);
    expect(sites.map(({ id, url }) => [id, url])).toEqual(
      Array.from({ length: 2_000 }, (_, index) => [
        `site-${index}`,
        `https://example.com/${index}`,
      ]),
    );
    expect(rayStateSchema.safeParse(persisted).success).toBe(true);
    await reopened.close();
  });
});

it('moves a selected batch atomically and preserves their relative order and URLs', () => {
  const state = createPopulatedState();
  applyCommand(state, {
    type: 'save-folder',
    spaceId: 'normal',
    id: 'target',
    groupId: state.local.activeGroup.normal,
    name: 'Target',
  });
  const before = structuredClone(state);
  const original = before.spaces.normal.sites.slice(0, 2);
  const destination = state.spaces.normal.folders[0];
  expect(() =>
    applyCommand(state, {
      type: 'move-sites',
      spaceId: 'normal',
      ids: [original[0].id, 'missing'],
      groupId: state.local.activeGroup.normal,
      folderId: destination.id,
    }),
  ).toThrow('messages.theSiteDoesNotExist');
  expect(state).toEqual(before);
  applyCommand(state, {
    type: 'move-sites',
    spaceId: 'normal',
    ids: original.map((s) => s.id),
    groupId: state.local.activeGroup.normal,
    folderId: destination.id,
  });
  expect(
    state.spaces.normal.sites
      .filter((s) => s.folderId === destination.id)
      .sort((a, b) => a.order - b.order)
      .map((s) => s.url),
  ).toEqual(original.map((s) => s.url));
});
