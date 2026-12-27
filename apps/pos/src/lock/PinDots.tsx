import { cn } from '@erp/ui';
import type { ComponentProps } from 'react';

/** A PIN's box: a round mark per digit, at least the four a PIN has. The orange ring is on the one that has the keys. */
export function PinDots({
  label,
  value,
  bad = false,
  onText,
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
  label: string;
  value: string;
  bad?: boolean;
  onText: (text: string) => void;
}) {
  // A scan can bring many more than six: the box shows no more than it has room for.
  const marks = Math.min(Math.max(4, value.length), 10);
  return (
    <div
      className={cn(
        'relative flex items-center justify-center gap-3 border-[1.5px] bg-white focus-within:border-field focus-within:shadow-ring',
        bad ? 'border-bad bg-[#fff6f5] focus-within:border-bad' : 'border-[#8b98a5]',
        className,
      )}
    >
      {Array.from({ length: marks }, (_, i) => (
        <i
          key={i}
          aria-hidden
          className={cn(
            'size-[11px] rounded-full border-2',
            i < value.length ? 'border-ink bg-ink' : 'border-[#8593a0]',
          )}
        />
      ))}
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        aria-invalid={bad || undefined}
        value={value}
        onChange={(e) => onText(e.target.value)}
        className="absolute inset-0 size-full cursor-text border-0 bg-transparent p-0 opacity-0"
        {...props}
      />
    </div>
  );
}
