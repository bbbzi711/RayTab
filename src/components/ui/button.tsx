import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[background-color,color,border-color,box-shadow,opacity,transform] cursor-pointer outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50 disabled:active:scale-100 aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[var(--ui-icon-action)] active:scale-[0.98]",
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_12px_-3px_color-mix(in_srgb,var(--preferences-primary)_55%,transparent)] hover:bg-primary/92',
        destructive:
          'bg-destructive text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/75 dark:focus-visible:ring-destructive/40',
        outline:
          'border border-[var(--glass-card-border)] bg-[var(--glass-field-surface)] text-foreground hover:bg-accent hover:text-accent-foreground shadow-xs',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'text-muted-foreground hover:bg-accent/70 hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
        navigation:
          'text-[color:var(--navigation-text,var(--preferences-muted))] hover:bg-[var(--navigation-hover,var(--preferences-field))] hover:text-[color:var(--navigation-hover-text,var(--preferences-text))] aria-pressed:bg-[var(--navigation-selection,var(--preferences-selection))] aria-pressed:text-[color:var(--navigation-selected-text,var(--preferences-accent))] aria-pressed:shadow-[inset_0_1px_0_var(--hud-pill-active-ring,transparent)] aria-pressed:font-semibold',
        tab: 'text-muted-foreground hover:bg-accent/55 hover:text-foreground aria-selected:bg-[var(--preferences-selection)] aria-selected:text-[color:var(--preferences-accent)] aria-selected:font-semibold',
        choice:
          'border border-[var(--glass-card-border)] bg-[var(--glass-field-surface)] text-muted-foreground hover:border-ring/50 aria-pressed:border-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        xs: "h-6 gap-1 rounded-sm px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-8 gap-1.5 rounded-sm px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-9',
        'icon-xs': "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-8 rounded-sm',
        'icon-lg': 'size-10 rounded-md',
        navigation: 'h-auto min-h-11 justify-start gap-2.5 rounded-[10px] px-3 py-2 text-[13px]',
        'form-action': 'h-auto min-h-8 gap-1.5 rounded-sm px-3 py-1.5 whitespace-normal text-left',
        rail: 'h-7 w-auto min-w-0 flex-row gap-1.5 rounded-full px-3 text-xs leading-none',
        'rail-action': 'size-7 rounded-full p-0',
        choice: 'h-auto flex-col gap-2 rounded-[12px] px-1.5 py-2.5 text-xs',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
