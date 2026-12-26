import { negate } from '@erp/domain';
import { cn, formatMoney, Input, Panel, type MoneyFormat } from '@erp/ui';
import { Barcode, ReceiptText, Search } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { Quiet } from './Quiet';
import { waited, type WaitingBill, type WaitingBox } from './queue-list';

// The left of the cash desk (W2-66 part B, D-174, cash desk spec §3): the box a scanner types into, which always has the
// keys, and under it the bills that wait, a box per salesman. What comes in stands first in a box; what goes out has a
// word for why, and its amount in orange with a minus.

const tag = 'rounded-full px-2 text-xs leading-[18px] font-semibold whitespace-nowrap';

export function QueuePanel({
  boxes,
  loaded,
  currentId,
  digits,
  text,
  now,
  offline,
  offlineSince,
  money,
  time,
  inputRef,
  onText,
  onKeyDown,
  onPick,
}: {
  boxes: readonly WaitingBox[];
  /** False until the desk has been read once. */
  loaded: boolean;
  /** The bill on the right; null when it isn't one of these. */
  currentId: string | null;
  /** The last digits the list is filtered by. */
  digits: string | null;
  text: string;
  now: number;
  offline: boolean;
  offlineSince: Date | null;
  money: MoneyFormat;
  time: (iso: string) => string;
  inputRef: Ref<HTMLInputElement>;
  onText: (text: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  // The selected bill stays in view as the arrows or a scan move it.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [currentId]);

  const tags = (b: WaitingBill) => {
    const late = b.kind === 'in' ? waited(b.createdAt, now) : null;
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">
        {b.kind === 'in' &&
          (late === null ? (
            time(b.createdAt)
          ) : (
            <span className={cn(tag, 'bg-warn-key text-warn-ink')} title={time(b.createdAt)}>
              {t(`desk.waited.${late.unit}`, { count: late.count })}
            </span>
          ))}
        {b.kind === 'voided' && (
          <span className={cn(tag, 'bg-bad-soft text-bad group-aria-selected:bg-surface')}>
            {t('desk.tag.voided')}
          </span>
        )}
        {/* A bill corrected in the back office (W2-50): only its difference is received or given. */}
        {b.replaces !== null ? (
          <span className={cn(tag, 'bg-key-strong text-key-ink group-aria-selected:bg-surface')}>
            {t('desk.tag.corrected')}
          </span>
        ) : (
          b.kind === 'payout' && (
            <span className={cn(tag, 'bg-back-head text-back group-aria-selected:bg-surface')}>
              {t('desk.tag.refund')}
            </span>
          )
        )}
      </span>
    );
  };

  return (
    <Panel
      aria-label={t('desk.queue')}
      className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[14px]"
    >
      <div className="relative flex-none px-3.5 py-3">
        <label htmlFor="desk-scan" className="sr-only">
          {t('desk.scan')}
        </label>
        <Barcode
          className="pointer-events-none absolute start-7 top-1/2 size-5 -translate-y-1/2 text-head-ink"
          aria-hidden
        />
        <Input
          id="desk-scan"
          ref={inputRef}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          className="h-12 rounded-[14px] bg-surface ps-11 text-base shadow-none md:text-base"
          placeholder={t('desk.scanPlaceholder')}
          aria-controls="desk-queue"
          aria-activedescendant={currentId === null ? undefined : `desk-bill-${currentId}`}
          value={text}
          onChange={(e) => onText(e.target.value.toUpperCase())}
          onKeyDown={onKeyDown}
        />
      </div>
      {offline && (
        <p
          role="status"
          className="mx-3.5 mt-0 mb-3 flex-none rounded-[10px] bg-warn-soft px-3.5 py-2 font-medium text-warn-ink"
        >
          {offlineSince === null
            ? t('desk.offlineNow')
            : t('desk.offline', { time: time(offlineSince.toISOString()) })}
        </p>
      )}
      {!loaded ? null : boxes.length === 0 ? (
        digits === null ? (
          <Quiet icon={ReceiptText} title={t('desk.nothing')} text={t('desk.nothingHelp')} />
        ) : (
          <Quiet icon={Search} title={t('desk.noneEndsIn', { digits })} text={t('desk.lookInFindBill')} />
        )
      ) : (
        <div
          ref={list}
          id="desk-queue"
          role="listbox"
          aria-label={t('desk.queue')}
          className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-1"
        >
          {boxes.map((box) => (
            <div
              key={box.sellerId}
              role="group"
              aria-label={box.sellerName ?? t('desk.unknownSeller')}
              className="mb-2.5 overflow-hidden rounded-xl border border-box"
            >
              <div className="flex h-[34px] items-center justify-between gap-2.5 bg-bg px-3.5 text-[13px] text-key-ink tabular-nums">
                <strong className="truncate text-sm font-semibold text-ink">
                  {box.sellerName ?? t('desk.unknownSeller')}
                </strong>
                {box.toReceive !== null && (
                  <span className="flex-none">
                    {t('desk.boxToReceive', { amount: formatMoney(box.toReceive, money) })}
                  </span>
                )}
              </div>
              {box.bills.map((b) => (
                <div
                  key={b.id}
                  id={`desk-bill-${b.id}`}
                  role="option"
                  aria-selected={b.id === currentId}
                  // The keys stay in the scan box.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPick(b.id)}
                  className="group grid h-[42px] scroll-my-11 cursor-pointer grid-cols-[minmax(126px,auto)_minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-3.5 hover:bg-bg aria-selected:strip aria-selected:bg-select"
                >
                  <span className="font-mono text-[14.5px] font-medium whitespace-nowrap">{b.number}</span>
                  {tags(b)}
                  <b
                    className={cn(
                      'text-base font-semibold whitespace-nowrap tabular-nums',
                      b.kind !== 'in' && 'text-back',
                    )}
                  >
                    {formatMoney(b.kind === 'in' ? b.amount : negate(b.amount), money)}
                  </b>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
