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

type DragPresentation = Partial<
  Pick<
    ReturnType<typeof useSortable>,
    | 'isDragging'
    | 'setNodeRef'
    | 'setActivatorNodeRef'
    | 'attributes'
    | 'listeners'
    | 'transform'
    | 'transition'
  >
>;

export type CardBaseProps = {
  showTitle: boolean;
  disabledDrag?: boolean;
  menuActions?: NavigationAction[];
};

export type SiteCardProps = CardBaseProps & {
  site: Site;
  openInNewTab: boolean;
  mergeTarget?: boolean;
};

export type FolderCardProps = CardBaseProps & {
  folder: Folder;
  previewSites: Site[];
  onClick?: (e: React.MouseEvent) => void;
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
    data: { target: { type: 'site-center', siteId } },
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

function SiteCardView({
  site,
  mergeTarget,
  openInNewTab,
  showTitle,
  isDragging = false,
  setNodeRef,
  setActivatorNodeRef,
  attributes,
  listeners,
  transform,
  transition,
  menuActions,
}: SiteCardProps & DragPresentation) {
  const cardNode = (
    <article
      data-navigation-object
      ref={setNodeRef}
      {...listeners}
      onDragStart={(event) => event.preventDefault()}
      className={cn('site-card group relative', isDragging && 'opacity-0')}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        transition,
      }}
    >
      {mergeTarget && <SiteCenterTarget siteId={site.id} />}
      <CardLabel title={site.title}>
        <a
          {...attributes}
          role={undefined}
          ref={setActivatorNodeRef}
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
    </article>
  );

  if (!menuActions) {
    return cardNode;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{cardNode}</ContextMenuTrigger>
      <ContextMenuContent>
        <NavigationMenuItems actions={menuActions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function SiteCard(props: SiteCardProps) {
  const { disabledDrag, site } = props;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    animateLayoutChanges: animateWhileSorting,
    id: `site:${site.id}`,
    data: { type: 'site', site },
    disabled: disabledDrag,
  });

  return (
    <SiteCardView
      {...props}
      isDragging={isDragging}
      setNodeRef={setNodeRef}
      setActivatorNodeRef={setActivatorNodeRef}
      attributes={!disabledDrag ? attributes : undefined}
      listeners={!disabledDrag ? listeners : undefined}
      transform={transform}
      transition={transition}
    />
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

function FolderCardView({
  folder,
  previewSites,
  showTitle,
  isDragging = false,
  isCenterOver = false,
  onClick,
  setNodeRef,
  setActivatorNodeRef,
  setCenterDropRef,
  attributes,
  listeners,
  transform,
  transition,
  menuActions,
}: FolderCardProps &
  DragPresentation & {
    isCenterOver?: boolean;
    setCenterDropRef?: (node: HTMLElement | null) => void;
  }) {
  const cardNode = (
    <article
      data-navigation-object
      data-folder-over={isCenterOver && !isDragging ? 'true' : undefined}
      ref={setNodeRef}
      {...listeners}
      onDragStart={(event) => event.preventDefault()}
      className={cn('site-card group relative', isDragging && 'opacity-0')}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        transition,
      }}
    >
      {!isDragging && (
        <div
          ref={setCenterDropRef}
          className="absolute inset-[25%] z-10 rounded-xl pointer-events-none"
          aria-hidden="true"
        />
      )}

      <CardLabel title={folder.name}>
        <button
          {...attributes}
          role={undefined}
          ref={setActivatorNodeRef}
          type="button"
          aria-label={folder.name}
          className="site-card-main"
          onClick={onClick}
        >
          <FolderPreview sites={previewSites} />
          {showTitle && <SiteTitle title={folder.name} />}
        </button>
      </CardLabel>
    </article>
  );

  if (!menuActions) {
    return cardNode;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{cardNode}</ContextMenuTrigger>
      <ContextMenuContent>
        <NavigationMenuItems actions={menuActions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function FolderCard(props: FolderCardProps) {
  const { disabledDrag, folder } = props;
  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    animateLayoutChanges: animateWhileSorting,
    id: `folder:${folder.id}`,
    data: { type: 'folder', folder },
    disabled: disabledDrag,
  });

  const { setNodeRef: setCenterDropRef, isOver: isCenterOver } = useDroppable({
    id: `folder-center:${folder.id}`,
    data: { type: 'folder-center', folderId: folder.id },
    disabled: disabledDrag,
  });

  return (
    <FolderCardView
      {...props}
      isDragging={isDragging}
      isCenterOver={isCenterOver}
      setNodeRef={setSortableRef}
      setActivatorNodeRef={setActivatorNodeRef}
      setCenterDropRef={setCenterDropRef}
      attributes={!disabledDrag ? attributes : undefined}
      listeners={!disabledDrag ? listeners : undefined}
      transform={transform}
      transition={transition}
    />
  );
}
