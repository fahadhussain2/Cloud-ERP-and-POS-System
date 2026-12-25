import { cn, Kbd } from '@erp/ui';
import type { ComponentProps } from 'react';

/** A key's name on the counter: a flat, quiet label (W2-59), where the shared one is drawn as a raised keycap. */
export const Key = ({ className, ...props }: ComponentProps<'kbd'>) => (
  <Kbd className={cn('rounded-[5px] border-0 bg-key py-0.5 text-muted-foreground', className)} {...props} />
);
