import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { Pencil, Trash2, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SortableContext, rectSortingStrategy } from '@dnd-kit/sortable';
import { useShallow } from 'zustand/react/shallow';
import { selectEffectiveSettings, useRayTabStore } from '@/storage/store';
import type { Group } from '@/storage/model';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from '@/components/ui/context-menu';
import { NavigationMenuItems, type NavigationAction } from './NavigationMenu';
import { DroppableGroupTab } from './NavigationDrag';
import { InlineName } from './NavigationDialogs';
import { iconForGroup } from './group-icons';
import type { NavigationPageProps } from './NavigationPage';
type RailProps = Pick<
  NavigationPageProps,
  'active' | 'groupTabs' | 'onSelectGroup' | 'onAddGroup' | 'onEditGroup' | 'onDeleteGroup'
> & { activeGroupId: string; dragging: boolean };
export function GroupRail({
  active,
  activeGroupId,
  dragging,
  groupTabs,
  onSelectGroup,
  onAddGroup,
  onEditGroup,
  onDeleteGroup,
}: RailProps) {
  const { t } = useTranslation();
  const settings = useRayTabStore(useShallow(selectEffectiveSettings))!;
  const dispatch = useRayTabStore((store) => store.dispatch);
  const [renamingGroup, setRenamingGroup] = useState<string>();
  const groupStrip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active) {
      groupStrip.current
        ?.querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [active, activeGroupId]);

  useLayoutEffect(() => {
    const strip = groupStrip.current;
    if (!strip) return;
    const update = () => {
      const horizontal =
        settings.sidebarPosition === 'center' || window.matchMedia('(max-width: 640px)').matches;
      const offset = horizontal ? strip.scrollLeft : strip.scrollTop;
      const remaining = horizontal
        ? strip.scrollWidth - strip.clientWidth
        : strip.scrollHeight - strip.clientHeight;
      strip.toggleAttribute('data-overflow-start', offset > 1);
      strip.toggleAttribute('data-overflow-end', remaining - offset > 1);
    };
    const selected = strip.querySelector<HTMLElement>('[aria-pressed="true"]')?.parentElement;
    const measure = () => {
      if (selected) {
        strip.style.setProperty('--tab-x', selected.offsetLeft + 'px');
        strip.style.setProperty('--tab-y', selected.offsetTop + 'px');
        strip.style.setProperty('--tab-width', selected.offsetWidth + 'px');
        strip.style.setProperty('--tab-height', selected.offsetHeight + 'px');
      }
      update();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    for (const tab of strip.children) observer.observe(tab);
    strip.addEventListener('scroll', update, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      strip.removeEventListener('scroll', update);
    };
  }, [activeGroupId, groupTabs, renamingGroup, settings.sidebarMode, settings.sidebarPosition]);

  const groupActions = (tab: Group): NavigationAction[] => {
    return [
      {
        id: 'edit',
        label: t('navigation.editGroup'),
        icon: Pencil,
        run: () => onEditGroup(tab),
      },
      {
        id: 'delete',
        label: t('messages.delete'),
        icon: Trash2,
        separator: true,
        destructive: true,
        run: () => onDeleteGroup(tab),
      },
    ];
  };

  const groupTooltipSide =
    settings.sidebarPosition === 'left'
      ? 'right'
      : settings.sidebarPosition === 'right'
        ? 'left'
        : 'bottom';

  const handleRailKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      !(event.target instanceof HTMLButtonElement) ||
      event.target.dataset.groupDragging
    )
      return;
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = buttons.indexOf(event.target);
    const horizontal =
      settings.sidebarPosition === 'center' || window.matchMedia('(max-width: 640px)').matches;
    let target: HTMLButtonElement | undefined;
    if (event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp')) target = buttons.at(index - 1);
    else if (event.key === (horizontal ? 'ArrowRight' : 'ArrowDown'))
      target = buttons[(index + 1) % buttons.length];
    else if (event.key === 'Home') target = buttons[0];
    else if (event.key === 'End')
      target = buttons.filter((button) => button.dataset.groupId).at(-1);
    if (!target) return;
    event.preventDefault();
    target.focus();
    const group = groupTabs.find((tab) => tab.id === target.dataset.groupId);
    if (group) onSelectGroup(group);
  };

  const renderGroupTab = (tab: Group) => {
    if (renamingGroup === tab.id)
      return (
        <InlineName
          key={tab.id}
          item={tab}
          label={t('navigation.editGroup')}
          onSave={(name, expected) => dispatch({ type: 'save-group', id: tab.id, name, expected })}
          onClose={() => setRenamingGroup(undefined)}
        />
      );
    const GroupIcon = iconForGroup(tab, groupTabs[0]);
    return (
      <DroppableGroupTab key={tab.id} group={tab} className="min-w-0 shrink-0">
        {({ attributes, listeners, setActivatorNodeRef }) => (
          <ContextMenu>
            <Tooltip content={tab.name} side={groupTooltipSide}>
              <ContextMenuTrigger asChild>
                <Button
                  {...attributes}
                  {...listeners}
                  ref={setActivatorNodeRef}
                  tabIndex={tab.id === activeGroupId ? 0 : -1}
                  data-group-id={tab.id}
                  data-group-dragging={attributes['aria-pressed'] || undefined}
                  type="button"
                  variant="navigation"
                  size="rail"
                  aria-label={tab.name}
                  aria-pressed={tab.id === activeGroupId}
                  className={'home-group-tab min-w-0 focus-visible:ring-current shrink-0'}
                  onDoubleClick={() => setRenamingGroup(tab.id)}
                  onClick={() => onSelectGroup(tab)}
                >
                  <GroupIcon className="home-group-tab-icon shrink-0" aria-hidden="true" />
                  <span className="home-group-name truncate">{tab.name}</span>
                </Button>
              </ContextMenuTrigger>
            </Tooltip>
            <ContextMenuContent>
              <NavigationMenuItems actions={groupActions(tab)} />
            </ContextMenuContent>
          </ContextMenu>
        )}
      </DroppableGroupTab>
    );
  };

  return (
    <div className="home-group-rail" data-dragging={dragging || undefined}>
      <nav
        aria-label={t('messages.groupNavigation')}
        className="home-group-nav glass-capsule"
        onKeyDown={handleRailKeyDown}
      >
        <div ref={groupStrip} className="home-group-strip">
          <SortableContext
            items={groupTabs.map((group) => `group-sort:${group.id}`)}
            strategy={rectSortingStrategy}
          >
            {groupTabs.map(renderGroupTab)}
          </SortableContext>
        </div>
        <div className="home-group-divider" aria-hidden="true" />
        <Tooltip content={t('messages.addGroup')} side={groupTooltipSide}>
          <Button
            type="button"
            variant="navigation"
            size="rail-action"
            className="home-add-group home-rail-action shrink-0"
            tabIndex={groupTabs.length ? -1 : 0}
            aria-label={t('messages.addGroup')}
            onClick={(event) => onAddGroup(event.currentTarget)}
          >
            <Plus className="home-group-tab-icon" aria-hidden="true" />
          </Button>
        </Tooltip>
      </nav>
    </div>
  );
}
