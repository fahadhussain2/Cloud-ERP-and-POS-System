import {
  cn,
  Label,
  SelectContent,
  SelectItem,
  Select as SharedSelect,
  SelectTrigger,
  SelectValue,
} from '@erp/ui';
import { ChevronsUpDown } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { FIELD_BOX, FIELD_LABEL, FieldNote } from './Field';

// The back office's dropdown (W2-12, D-127), for short fixed lists (owner answer 3; long ones get a searchable
// picker): the chosen option with ↕, the open list a rounded card with a tick beside the chosen option. ↑ ↓, Home,
// End, typing a letter, Enter and Esc come from Radix's select (the shared one in packages/ui, composed, not edited).

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function Select({
  label,
  hint,
  error,
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  id,
  className,
  wrapperClassName,
  'aria-label': ariaLabel,
  note,
  prefix,
  arrows = true,
}: {
  /** Shown above; leave it out in a toolbar and give `aria-label` instead. */
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  wrapperClassName?: string;
  'aria-label'?: string;
  /** A line of help under the options, not an option (the cash note under Paid, W2-16). */
  note?: ReactNode;
  /** Words before the chosen option in the box: a report filter's label ("Paid by:", W2-42). */
  prefix?: ReactNode;
  /** The ↕ at the end; off where a set report filter shows its × there instead (W2-43). */
  arrows?: boolean;
}) {
  const { t } = useTranslation();
  const own = useId();
  const triggerId = id ?? own;
  const noteId = `${triggerId}-note`;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', wrapperClassName)}>
      {label !== undefined && (
        <Label htmlFor={triggerId} className={FIELD_LABEL}>
          {label}
        </Label>
      )}
      <SharedSelect value={value} onValueChange={onValueChange} disabled={disabled}>
        <SelectTrigger
          id={triggerId}
          aria-label={ariaLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? noteId : undefined}
          className={cn(
            FIELD_BOX,
            'w-full justify-between gap-2 data-[size=default]:h-9 [&>svg:last-child]:hidden',
            className,
          )}
        >
          {prefix === undefined ? (
            <SelectValue placeholder={placeholder} />
          ) : (
            <span className="flex min-w-0 items-center gap-1 truncate">
              <span className="text-muted-foreground">{prefix}</span>
              <SelectValue placeholder={placeholder} />
            </span>
          )}
          {arrows && <ChevronsUpDown aria-hidden="true" className="size-4 text-muted-foreground" />}
        </SelectTrigger>
        <SelectContent position="popper" sideOffset={4} className="rounded-xl border-line shadow-panel">
          {options.length === 0 ? (
            <p className="m-0 px-3 py-2 text-sm text-muted-foreground">{t('app.noOptions')}</p>
          ) : (
            options.map((o) => (
              <SelectItem
                key={o.value}
                value={o.value}
                // Tests pick an option by its value (`chooseValue`).
                data-value={o.value}
                {...(o.disabled ? { disabled: true } : {})}
                className="h-[34px] cursor-pointer rounded-md ps-2.5 text-sm focus:bg-surface-2 focus:text-ink data-[state=checked]:font-semibold [&_svg]:text-primary"
              >
                {o.label}
              </SelectItem>
            ))
          )}
          {note && (
            <p className="m-0 mt-1 max-w-80 border-t border-line px-2.5 pt-2 pb-1.5 text-xs text-muted-foreground">
              {note}
            </p>
          )}
        </SelectContent>
      </SharedSelect>
      <FieldNote id={noteId} hint={hint} error={error} />
    </div>
  );
}
