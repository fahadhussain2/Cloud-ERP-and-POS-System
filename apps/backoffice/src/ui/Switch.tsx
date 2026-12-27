import { cn } from '@erp/ui';

// On or off, taken at once (W2-69, D-177): green when on, grey when off, with no words beside it; a screen reader hears
// `label` and on or off. For a choice that is saved with a form, use Checkbox.

export function Switch({
  label,
  checked,
  onCheckedChange,
  busy = false,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** While it is being saved: a press does nothing, and it keeps the focus. */
  busy?: boolean;
  /** For someone who may only look. */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={() => !busy && onCheckedChange(!checked)}
      className={cn(
        'inline-flex h-6 w-11 flex-none items-center rounded-full border-0 p-[3px] align-middle outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-glow motion-reduce:transition-none',
        disabled ? 'cursor-default' : 'cursor-pointer',
        checked ? 'justify-end bg-ok' : 'justify-start bg-muted-foreground/70',
      )}
    >
      <span className="size-[18px] rounded-full bg-surface" />
    </button>
  );
}
