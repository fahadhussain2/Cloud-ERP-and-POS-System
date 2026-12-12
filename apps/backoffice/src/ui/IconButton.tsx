import {
  cn,
  Button as SharedButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@erp/ui';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';

// A row action as an icon (W2-12, owner 2026-11-26): 32px, named by its label for screen readers ("Edit Khan Motors")
// and showing the same label as a tooltip on hover and focus. `danger` turns red on hover (Delete still asks first).
// `outline` is a list's own action beside its filters (W2-45, D-156: Download CSV, Print): 36px with a border, the
// filters' height; with `href` it is a link (a download).

export function IconButton({
  icon: Icon,
  label,
  tone = 'default',
  variant = 'ghost',
  href,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'children'> & {
  icon: LucideIcon;
  label: string;
  /** `danger`: grey, red on hover (a row's Delete). `bad`: red at rest (a document line's bin, W2-16). */
  tone?: 'default' | 'danger' | 'bad';
  /** `outline`: 36px with a border, beside the filters. */
  variant?: 'ghost' | 'outline';
  /** A link to this address in place of a button. */
  href?: string | undefined;
}) {
  const look = cn(
    'rounded-lg focus-visible:border-focus focus-visible:ring-[3px] focus-visible:ring-glow',
    variant === 'outline'
      ? 'size-9 border border-field-line bg-surface text-ink shadow-none hover:bg-surface-2'
      : 'text-muted-foreground hover:bg-surface-2 hover:text-ink',
    tone === 'danger' && 'hover:bg-bad-soft hover:text-bad',
    tone === 'bad' && 'text-bad hover:bg-bad-soft hover:text-bad',
    className,
  );
  const icon = <Icon aria-hidden="true" className="size-4" />;
  return (
    // Its own provider, so an icon button works anywhere (a dialog, a test).
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          {href === undefined ? (
            <SharedButton
              type="button"
              variant={variant}
              size={variant === 'outline' ? 'icon' : 'icon-sm'}
              aria-label={label}
              className={look}
              {...props}
            >
              {icon}
            </SharedButton>
          ) : (
            <SharedButton asChild variant={variant} size="icon" className={look}>
              <a href={href} aria-label={label}>
                {icon}
              </a>
            </SharedButton>
          )}
        </TooltipTrigger>
        {/* Never in the way: a tooltip left showing (focus back on a row's icon after a dialog) must not cover and
            block the icon of the row above (e2e, 2026-11-27). */}
        <TooltipContent sideOffset={4} className="pointer-events-none">
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
