import { NavigationMenuItems, type NavigationAction } from './NavigationMenu';
import { useSortable, type AnimateLayoutChanges } from '@dnd-kit/sortable';
import { useDroppable } from '@dnd-kit/core';
import { Folder as FolderIcon } from 'lucide-react';
import { useState, useRef, type ReactElement } from 'react';
import { TooltipRoot, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { Site, Folder } from '@/storage/model';
import { SiteIcon } from '@/features/navigation/SiteIcon';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';

function CardLabel({ title, children }: { title: string; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <TooltipRoot
      delayDuration={300}
      open={open}
      onOpenChange={(next) => {
        const label = trigger.current?.querySelector('.truncate');
        setOpen(Boolean(next && label && label.scrollWidth > label.clientWidth));
      }}
    >
      <TooltipTrigger asChild ref={trigger}>
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-[min(280px,calc(100vw-16px))]">{title}</TooltipContent>
    </TooltipRoot>
  );
}

// After a committed drop, the next drag must hit the card at its new grid position.
const animateWhileSorting: AnimateLayoutChanges = ({ isSorting }) => isSorting;

type CardProps = {
  showTitle: boolean;
  menuActions: () => NavigationAction[];
};
export function SiteTitle({ title }: { title: string }) {
  return (
    <span className="w-full mt-1.5 px-0.5 overflow-hidden">
      <span className="block text-xs font-medium truncate leading-4 [text-shadow:var(--home-title-shadow,none)]">
        {title}
      </span>
    </span>
  );
}

function SiteCenterTarget({ siteId }: { siteId: string }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `site-center:${siteId}`,
  });
  return (
    <span
      ref={setNodeRef}
      data-merge-over={isOver || undefined}
      className="pointer-events-none absolute inset-[28%]"
      aria-hidden="true"
    />
  );
}

function CardMenu({ actions }: { actions: () => NavigationAction[] }) {
  return <NavigationMenuItems actions={actions()} />;
}

function SortableCard({
  sortable,
  menuActions,
  folderOver,
  children,
}: {
  sortable: ReturnType<typeof useSortable>;
  menuActions: CardProps['menuActions'];
  folderOver?: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef, listeners, isDragging, transform, transition } = sortable;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article
          data-navigation-object
          data-folder-over={(folderOver && !isDragging) || undefined}
          ref={setNodeRef}
          {...listeners}
          onDragStart={(event) => event.preventDefault()}
          className={cn('site-card group relative', isDragging && 'opacity-0')}
          style={{
            transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
            transition,
          }}
        >
          {children}
        </article>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <CardMenu actions={menuActions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function SiteCard({
  site,
  mergeTarget,
  openInNewTab,
  showTitle,
  menuActions,
}: CardProps & {
  site: Site;
  mergeTarget?: boolean;
  openInNewTab: boolean;
}) {
  const sortable = useSortable({
    id: `site:${site.id}`,
    animateLayoutChanges: animateWhileSorting,
  });
  return (
    <SortableCard sortable={sortable} menuActions={menuActions}>
      {mergeTarget && <SiteCenterTarget siteId={site.id} />}
      <CardLabel title={site.title}>
        <a
          {...sortable.attributes}
          role={undefined}
          ref={sortable.setActivatorNodeRef}
          draggable={false}
          href={site.url}
          target={openInNewTab ? '_blank' : undefined}
          rel={openInNewTab ? 'noreferrer' : undefined}
          aria-label={site.title}
          className="site-card-main no-underline"
        >
          <SiteIcon site={site} interactive />
          {showTitle && <SiteTitle title={site.title} />}
        </a>
      </CardLabel>
    </SortableCard>
  );
}
export function FolderPreview({ sites }: { sites: Site[] }) {
  return (
    <span className="folder-preview relative flex items-center justify-center pointer-events-none">
      <span
        className="folder-icon-frame absolute inset-0 grid place-content-center place-items-center overflow-hidden rounded-[inherit]"
        data-count={Math.min(sites.length, 4)}
      >
        {sites.length === 0 ? (
          <FolderIcon className="size-[72%] opacity-75" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          sites.slice(0, 4).map((site) => <SiteIcon key={site.id} site={site} size="mini" />)
        )}
      </span>
    </span>
  );
}

export function FolderCard({
  folder,
  previewSites,
  showTitle,
  onClick,
  menuActions,
}: CardProps & {
  folder: Folder;
  previewSites: Site[];
  onClick: () => void;
}) {
  const sortable = useSortable({
    id: `folder:${folder.id}`,
    animateLayoutChanges: animateWhileSorting,
  });
  const { setNodeRef, isOver } = useDroppable({ id: `folder-center:${folder.id}` });
  return (
    <SortableCard sortable={sortable} menuActions={menuActions} folderOver={isOver}>
      {!sortable.isDragging && (
        <div
          ref={setNodeRef}
          className="absolute inset-[25%] z-10 rounded-xl pointer-events-none"
          aria-hidden="true"
        />
      )}

      <CardLabel title={folder.name}>
        <button
          {...sortable.attributes}
          role={undefined}
          ref={sortable.setActivatorNodeRef}
          type="button"
          aria-label={folder.name}
          className="site-card-main"
          onClick={onClick}
        >
          <FolderPreview sites={previewSites} />
          {showTitle && <SiteTitle title={folder.name} />}
        </button>
      </CardLabel>
    </SortableCard>
  );
}
