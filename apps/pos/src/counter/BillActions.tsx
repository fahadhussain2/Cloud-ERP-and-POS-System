import { cn, Kbd } from '@erp/ui';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';

import { keepKeys } from './keep-keys';

const Small = ({ className, ...props }: ComponentProps<'button'>) => (
  <button
    type="button"
    {...keepKeys}
    className={cn(
      'inline-flex h-8 cursor-pointer items-center gap-[7px] rounded-[10px] border border-line bg-surface ps-3 pe-2.5 text-[13.5px] font-medium whitespace-nowrap enabled:hover:border-muted-foreground disabled:cursor-default disabled:opacity-50',
      className,
    )}
    {...props}
  />
);
const Key = ({ className, ...props }: ComponentProps<'kbd'>) => (
  <Kbd className={cn('border-0 bg-key py-0.5 text-key-ink', className)} {...props} />
);

/** The small buttons under the lines (W2-59): the bill's discount, labour, hold and clear, as their keys do. */
export function BillActions({
  noItems,
  empty,
  onDiscount,
  onLabour,
  onHold,
  onClear,
}: {
  /** No item on the bill: nothing to discount. */
  noItems: boolean;
  /** Nothing on the bill at all, not even a return. */
  empty: boolean;
  onDiscount: () => void;
  onLabour: () => void;
  onHold: () => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t('bill.actions')} className="flex gap-2 border-t border-hair px-3.5 py-2">
      <Small disabled={noItems} onClick={onDiscount}>
        {t('bill.discountAction')} <Key>D</Key>
      </Small>
      <Small onClick={onLabour} aria-keyshortcuts="Alt+B">
        {t('bill.labourAction')} <Key>Alt+B</Key>
      </Small>
      <Small
        disabled={empty}
        onClick={onHold}
        aria-keyshortcuts="F8"
        className="ms-auto border-warn-line bg-warn-soft text-warn-ink"
      >
        {t('bill.holdAction')} <Key className="bg-warn-key text-warn-ink">F8</Key>
      </Small>
      <Small
        disabled={empty}
        onClick={onClear}
        aria-keyshortcuts="Alt+C"
        title={t('bill.clearHelp')}
        className="px-3 text-muted-foreground enabled:hover:border-bad enabled:hover:text-bad"
      >
        {t('bill.clearAction')}
      </Small>
    </div>
  );
}
