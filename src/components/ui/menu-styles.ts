import './menu.css';

export const menuSurfaceClass =
  'menu-surface z-50 min-w-44 max-w-[min(20rem,calc(100vw-16px))] origin-(--radix-popper-transform-origin) overflow-x-hidden overflow-y-auto rounded-[14px] border border-[var(--glass-drawer-border)] bg-[var(--surface-popover)] p-1.5 text-sm text-[color:var(--surface-text)] shadow-[var(--elevation-popover)] backdrop-blur-2xl backdrop-saturate-150 data-[state=open]:duration-150 data-[state=closed]:duration-100 ease-[cubic-bezier(0.22,1,0.36,1)] motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-98 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-98';

export const menuItemClass =
  'menu-item relative flex min-h-9 cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 outline-none select-none transition-colors duration-(--motion-fast) ease-(--ease-standard) data-highlighted:bg-muted data-[state=open]:bg-muted data-disabled:pointer-events-none data-disabled:opacity-45 data-[inset=true]:pl-8 motion-reduce:transition-none [&>svg]:pointer-events-none [&>svg]:size-[var(--ui-icon-action)] [&>svg]:shrink-0';

export const menuCheckableItemClass = 'menu-item--checkable pr-8';
export const menuIndicatorClass =
  'pointer-events-none absolute right-2.5 flex size-[var(--ui-icon-action)] items-center justify-center [&_svg]:size-[var(--ui-icon-action)]';
export const menuLabelClass =
  'px-2.5 py-1 text-xs font-semibold text-muted-foreground select-none data-[inset=true]:pl-8';
export const menuSeparatorClass = 'mx-1 my-1 h-px bg-[var(--surface-divider)]';
export const menuShortcutClass = 'ml-auto text-xs text-muted-foreground';
