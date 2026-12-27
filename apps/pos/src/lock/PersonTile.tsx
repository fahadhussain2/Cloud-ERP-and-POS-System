import { cn } from '@erp/ui';

import { initials } from '../counter/TopBar';

/** A person's initials on their own colour. A profile picture will take this place (a later feature). */
export const PersonTile = ({
  name,
  colour,
  className,
  ...props
}: {
  name: string;
  colour: string;
  className?: string;
  ref?: React.Ref<HTMLSpanElement>;
}) => (
  <span
    aria-hidden
    className={cn('grid flex-none place-items-center font-semibold text-white', className)}
    style={{ backgroundColor: colour }}
    {...props}
  >
    {initials(name)}
  </span>
);
