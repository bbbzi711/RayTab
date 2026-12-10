import { Fragment } from 'react';
import { Check, type LucideIcon } from 'lucide-react';
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';

export type NavigationAction = {
  id: string;
  label: string;
  icon: LucideIcon;
  run?: () => void | Promise<unknown>;
  children?: NavigationAction[];
  disabled?: boolean;
  checked?: boolean;
  destructive?: boolean;
  separator?: boolean;
  indent?: boolean;
};

export function NavigationMenuItems({
  actions,
  dropdown = false,
}: {
  actions: NavigationAction[];
  dropdown?: boolean;
}) {
  const Item = dropdown ? DropdownMenuItem : ContextMenuItem;
  const Separator = dropdown ? DropdownMenuSeparator : ContextMenuSeparator;
  const Sub = dropdown ? DropdownMenuSub : ContextMenuSub;
  const SubTrigger = dropdown ? DropdownMenuSubTrigger : ContextMenuSubTrigger;
  const SubContent = dropdown ? DropdownMenuSubContent : ContextMenuSubContent;
  return actions.map((action) => (
    <Fragment key={action.id}>
      {action.separator && <Separator />}
      {action.children ? (
        <Sub>
          <SubTrigger disabled={action.disabled}>
            <action.icon aria-hidden="true" />
            <span className="truncate">{action.label}</span>
          </SubTrigger>
          <SubContent className="max-h-[300px] max-w-[240px] overflow-y-auto">
            <NavigationMenuItems actions={action.children} dropdown={dropdown} />
          </SubContent>
        </Sub>
      ) : (
        <Item
          disabled={action.disabled}
          variant={action.destructive ? 'destructive' : 'default'}
          className={action.indent ? 'pl-6' : undefined}
          onSelect={() => {
            void action.run?.();
          }}
        >
          <action.icon aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{action.label}</span>
          {action.checked && <Check className="ml-auto size-3.5 opacity-70" aria-hidden="true" />}
        </Item>
      )}
    </Fragment>
  ));
}
