import { cn } from '@erp/ui';
import {
  Ban,
  Check,
  History,
  Menu,
  Package,
  ReceiptText,
  TriangleAlert,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { keepKeys } from './keep-keys';
import { Key } from './Key';
import type { CounterMessage } from './use-messages';

// The bottom bar (POS spec §11, W2-59): the few actions used all day, More for the rest, and what the last key came to.
// Every key works whether or not it is shown here.

/** An action for the mouse, with the key that does the same (D-053). */
export interface BarAction {
  keys: string;
  label: string;
  run: () => void;
}

/** An action's button in the bar, on the counter and on the cash desk. */
export const ActionButton = ({
  icon: Icon,
  action,
  badge,
  className,
  ...props
}: {
  icon: LucideIcon;
  action: BarAction;
  badge?: ReactNode;
  className?: string;
  'aria-expanded'?: boolean;
  'data-more'?: string;
}) => (
  <button
    type="button"
    {...keepKeys}
    onClick={action.run}
    aria-keyshortcuts={action.keys}
    className={cn(
      'inline-flex h-10 flex-none cursor-pointer items-center gap-2 rounded-[10px] border border-line bg-surface px-2.5 font-medium whitespace-nowrap hover:border-muted-foreground aria-expanded:border-focus aria-expanded:bg-select',
      className,
    )}
    {...props}
  >
    <Icon className="size-[18px] text-muted-foreground" strokeWidth={1.75} aria-hidden />
    {action.label} {badge}
    <Key>{action.keys}</Key>
  </button>
);

export function BottomBar({
  more,
  onMore,
  moreOpen,
  onReturn,
  onRecall,
  held,
  onPosition,
  onFindBill,
  onVoid,
  message,
}: {
  more: readonly BarAction[];
  moreOpen: boolean;
  /** Opens or closes More. */
  onMore: (open: boolean) => void;
  onReturn: () => void;
  onRecall: () => void;
  /** How many bills this person has held here (POS spec §17). */
  held: number;
  onPosition: () => void;
  onFindBill: () => void;
  onVoid: () => void;
  message: CounterMessage | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative">
      {moreOpen && <MorePanel actions={more} onClose={() => onMore(false)} />}
      <footer aria-label={t('keys.actions')} className="flex min-h-10 items-center gap-2">
        <ActionButton
          icon={Menu}
          action={{ keys: 'F1', label: t('keys.more'), run: () => onMore(!moreOpen) }}
          aria-expanded={moreOpen}
          data-more=""
        />
        <ActionButton icon={Undo2} action={{ keys: 'F3', label: t('keys.return'), run: onReturn }} />
        <ActionButton
          icon={History}
          action={{ keys: 'Shift+F8', label: t('keys.recall'), run: onRecall }}
          badge={
            held > 0 && (
              <span className="h-5 min-w-5 rounded-full bg-warn-soft px-1.5 text-center text-xs leading-5 font-semibold text-warn">
                {held}
              </span>
            )
          }
        />
        <ActionButton icon={Package} action={{ keys: 'Alt+I', label: t('keys.position'), run: onPosition }} />
        <ActionButton
          icon={ReceiptText}
          action={{ keys: 'Alt+P', label: t('keys.findBill'), run: onFindBill }}
        />
        <ActionButton icon={Ban} action={{ keys: 'Alt+V', label: t('keys.void'), run: onVoid }} />
        {message && <BarMessage message={message} />}
      </footer>
    </div>
  );
}

/** Beside the buttons, above any pop-up: it covers nothing and moves nothing. */
export function BarMessage({ message }: { message: CounterMessage }) {
  const bad = message.tone === 'bad';
  const Icon = bad ? TriangleAlert : Check;
  return (
    <div
      role={bad ? 'alert' : 'status'}
      className={cn(
        'relative z-[60] ms-auto flex h-10 max-w-[660px] min-w-0 animate-in items-center gap-2 rounded-[10px] px-3 text-[13px] leading-tight font-medium duration-200 fade-in slide-in-from-bottom-2 motion-reduce:animate-none',
        bad ? 'bg-bad text-bad-ink' : 'bg-ok text-ok-ink',
      )}
    >
      <Icon className="size-5 flex-none" strokeWidth={2.2} aria-hidden />
      <span className="line-clamp-2" title={message.text}>
        {message.text}
      </span>
    </div>
  );
}

/**
 * More (`F1`): the actions used less often, and the keys of the bill lines. The keys stay where they were, so a scan
 * still reaches the search; any key or a click elsewhere closes it, and Esc does only that.
 */
function MorePanel({ actions, onClose }: { actions: readonly BarAction[]; onClose: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // F1 closes it by itself; a modifier alone is on its way to a key.
      if (['F1', 'Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
      onClose();
    };
    const onPointer = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('[data-more]'))) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [onClose]);
  const tips: [string, string][] = [
    ['Tab', t('more.toLines')],
    ['+ −', t('more.qty')],
    ['Q', t('more.setQty')],
    ['P', t('more.price')],
    ['D', t('more.discount')],
    ['Shift+D', t('more.billDiscount')],
    ['Del', t('more.delete')],
  ];
  return (
    <div
      role="group"
      aria-label={t('more.title')}
      data-more=""
      {...keepKeys}
      className="absolute start-0 bottom-[calc(100%+12px)] z-30 w-[520px] rounded-xl border border-line bg-surface p-3.5 shadow-[0_8px_32px_rgb(22_32_42/0.2)]"
    >
      <div className="grid grid-cols-2 gap-x-3.5 gap-y-1">
        {actions.map((a) => (
          <button
            key={a.keys}
            type="button"
            aria-keyshortcuts={a.keys}
            className="flex h-10 w-full cursor-pointer items-center justify-between rounded-[7px] px-2.5 font-medium hover:bg-select"
            onClick={() => {
              onClose();
              a.run();
            }}
          >
            {a.label} <Key>{a.keys}</Key>
          </button>
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hair px-2.5 pt-3 text-[13px] whitespace-nowrap text-muted-foreground">
        <span className="text-[11.5px] font-semibold tracking-[.06em] uppercase">{t('more.lineKeys')}</span>
        {tips.map(([keys, label]) => (
          <span key={keys}>
            <Key>{keys}</Key> {label}
          </span>
        ))}
      </div>
    </div>
  );
}
