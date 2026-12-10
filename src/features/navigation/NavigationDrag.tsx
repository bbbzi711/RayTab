import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { pointerWithin, closestCenter, useDroppable, type CollisionDetection } from '@dnd-kit/core';
import { useSortable } from '@dnd-kit/sortable';
import { CSS, useCombinedRefs } from '@dnd-kit/utilities';
import { FolderUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { GroupLabel, SpaceData } from '@/storage/model';
import type { NavigationDrag, NavigationDrop } from './navigation-drop';

export function createNavigationCollision({
  activeDrag,
  selectedFolderId,
  space,
}: {
  activeDrag: NavigationDrag | null;
  selectedFolderId: string | null;
  space: SpaceData;
}): CollisionDetection {
  return (args) => {
    const { pointerCoordinates, droppableContainers } = args;

    if (String(args.active.id).startsWith('group-sort:')) {
      const groups = droppableContainers.filter((item) =>
        String(item.id).startsWith('group-sort:'),
      );
      return (pointerCoordinates ? pointerWithin : closestCenter)({
        ...args,
        droppableContainers: groups,
      });
    }

    const filtered = droppableContainers.filter((container) => {
      const id = String(container.id);

      if (id.startsWith('group-sort:')) return false;
      if (activeDrag?.type === 'folder') {
        if (id === `folder-center:${activeDrag.id}`) return false;
        const site = space.sites.find((s) => s.id === id.replace('site:', ''));
        if (site && site.folderId === activeDrag.id) return false;
      }

      if (selectedFolderId !== null) {
        if (
          id === 'container:root' ||
          id.startsWith('container:group:') ||
          id.startsWith('folder:') ||
          id.startsWith('folder-center:')
        ) {
          return false;
        }
        if (id.startsWith('site:')) {
          const siteId = id.replace('site:', '');
          const site = space.sites.find((s) => s.id === siteId);
          if (site && site.folderId !== selectedFolderId) return false;
        }
      } else {
        if (id === 'container:out-of-folder' || id.startsWith('container:modal:group:')) {
          return false;
        }
      }

      return true;
    });

    if (pointerCoordinates) {
      if (activeDrag?.type === 'site') {
        const center = filtered.find((container) => {
          const id = String(container.id);
          const isSite = id.startsWith('site-center:');
          if (!isSite && !id.startsWith('folder-center:')) return false;
          const rect = args.droppableRects.get(id.replace('-center:', ':'));
          if (!rect) return false;
          const inset = isSite ? 0.28 : 0.25;
          return (
            pointerCoordinates.x >= rect.left + rect.width * inset &&
            pointerCoordinates.x <= rect.right - rect.width * inset &&
            pointerCoordinates.y >= rect.top + rect.height * inset &&
            pointerCoordinates.y <= rect.bottom - rect.height * inset
          );
        });
        if (center) return [{ id: center.id, data: { droppableContainer: center, value: 0 } }];
      }

      const collisions = pointerWithin({
        ...args,
        droppableContainers: filtered.filter(
          (container) =>
            !String(container.id).startsWith('folder-center:') &&
            !String(container.id).startsWith('site-center:'),
        ),
      });

      if (collisions.length === 0) {
        return [];
      }

      const itemCollision = collisions.find(
        (c) => String(c.id).startsWith('site:') || String(c.id).startsWith('folder:'),
      );
      if (itemCollision) return [itemCollision];

      const containerCollision = collisions.find((c) => String(c.id).startsWith('container:'));
      if (containerCollision) return [containerCollision];

      return collisions.slice(0, 1);
    }

    const sortableContainers = filtered.filter(
      (c) => String(c.id).startsWith('site:') || String(c.id).startsWith('folder:'),
    );

    return closestCenter({
      ...args,
      droppableContainers: sortableContainers,
    });
  };
}

export function resolveDropTarget(
  overId: string,
  overData: Record<string, unknown> | undefined,
): NavigationDrop | undefined {
  if (overData?.target) {
    return overData.target as NavigationDrop;
  }
  if (overId.startsWith('site-center:')) {
    return { type: 'site-center', siteId: overId.slice('site-center:'.length) };
  }
  if (overData?.type === 'folder-center' && typeof overData.folderId === 'string') {
    return { type: 'folder-center', folderId: overData.folderId };
  }
  if (overId.startsWith('folder-center:')) {
    return { type: 'folder-center', folderId: overId.replace('folder-center:', '') };
  }
  if (overData?.type === 'site') {
    const site = overData.site as { id: string };
    return { type: 'item', id: site.id };
  }
  if (overData?.type === 'folder') {
    const folder = overData.folder as { id: string };
    return { type: 'item', id: folder.id };
  }
  if (overId.startsWith('site:')) {
    return { type: 'item', id: overId.replace('site:', '') };
  }
  if (overId.startsWith('folder:')) {
    return { type: 'item', id: overId.replace('folder:', '') };
  }
  return undefined;
}

export function DroppableRootGrid({
  groupId,
  children,
  style,
  className,
}: {
  groupId: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}) {
  const { setNodeRef } = useDroppable({
    id: 'container:root',
    data: {
      target: {
        type: 'container',
        groupId,
        folderId: null,
      } satisfies NavigationDrop,
    },
  });

  return (
    <div ref={setNodeRef} style={style} className={className}>
      {children}
    </div>
  );
}

export function DroppableGroupTab({
  group,
  className,
  children,
}: {
  group: GroupLabel;
  className?: string;
  children: (
    sortable: Pick<
      ReturnType<typeof useSortable>,
      'attributes' | 'listeners' | 'setActivatorNodeRef'
    >,
  ) => React.ReactNode;
}) {
  const sortable = useSortable({ id: `group-sort:${group.id}` });
  const { setNodeRef, isOver } = useDroppable({
    id: `container:group:${group.id}`,
    data: {
      target: {
        type: 'container',
        groupId: group.id,
        folderId: null,
      } satisfies NavigationDrop,
    },
  });

  const ref = useCombinedRefs(setNodeRef, sortable.setNodeRef);
  return (
    <div
      ref={ref}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={cn(
        className,
        'rounded-[14px]',
        isOver && 'bg-[var(--hud-pill-active)] ring-2 ring-[var(--hud-ink)]/70',
      )}
    >
      {children(sortable)}
    </div>
  );
}

export function FolderModalDropTargets({
  activeGroupId,
  groups,
}: {
  activeGroupId: string;
  groups: GroupLabel[];
}) {
  const { t } = useTranslation();
  const { setNodeRef: setOutRef, isOver: isOutOver } = useDroppable({
    id: 'container:out-of-folder',
    data: {
      target: {
        type: 'container',
        groupId: activeGroupId,
        folderId: null,
      } satisfies NavigationDrop,
    },
  });

  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-[var(--preferences-accent)]/40 bg-[var(--glass-card-surface)] p-2.5">
      <div
        ref={setOutRef}
        className={cn(
          'flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-default',
          isOutOver
            ? 'border-ring bg-accent text-accent-foreground'
            : 'border-[var(--glass-card-border)] bg-[var(--glass-field-surface)] text-foreground/85',
        )}
      >
        <FolderUp size={14} />
        <span>{t('messages.moveOutOfFolder')}</span>
      </div>
      {groups
        .filter((g) => g.id !== activeGroupId)
        .map((group) => (
          <ModalGroupDropItem key={group.id} group={group} />
        ))}
    </div>
  );
}

function ModalGroupDropItem({ group }: { group: GroupLabel }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `container:modal:group:${group.id}`,
    data: {
      target: {
        type: 'container',
        groupId: group.id,
        folderId: null,
      } satisfies NavigationDrop,
    },
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs transition-colors cursor-default',
        isOver
          ? 'border-ring bg-accent text-accent-foreground'
          : 'border-[var(--glass-card-border)] bg-[var(--glass-field-surface)] text-foreground/75',
      )}
    >
      <span>{group.name}</span>
    </div>
  );
}
