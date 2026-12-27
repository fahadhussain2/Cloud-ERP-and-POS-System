import { negate, type FitterToPay } from '@erp/domain';
import { cn, formatMoney, Input, Panel, type MoneyFormat } from '@erp/ui';
import { Barcode, ReceiptText, Search } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { keepKeys } from '../counter/keep-keys';
import { Key } from '../counter/Key';
import { FitterList } from './FitterList';
import { Quiet } from './Quiet';
import { waited, type WaitingBill, type WaitingBox } from './queue-list';
import { listClass, rowClass, tagClass } from './rows';

// The left of the cash desk (W2-66 part B, D-174, cash desk spec §3): the box a scanner types into, which always has the
// keys, and under it the bills that wait, a box per salesman. What comes in stands first in a box; what goes out has a
// word for why, and its amount in orange with a minus. The tab beside them has the fitters in their place (W2-68, D-176).

export type DeskTab = 'bills' | 'fitters';

export function QueuePanel({
  tab,
  waiting,
  toPay,
  fitters,
  fitterId,
  onTab,
  onPickFitter,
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
  tab: DeskTab;
  /** How many bills wait, whatever the list is filtered by. */
  waiting: number;
  /** How many fitters can be paid now. */
  toPay: number;
  fitters: readonly FitterToPay[];
  /** The fitter on the right. */
  fitterId: string | null;
  onTab: (tab: DeskTab) => void;
  onPickFitter: (id: string) => void;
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
  }, [currentId, tab]);
  const selected = tab === 'bills' ? currentId : fitterId;

  const tags = (b: WaitingBill) => {
    const late = b.kind === 'in' ? waited(b.createdAt, now) : null;
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">
        {b.kind === 'in' &&
          (late === null ? (
            time(b.createdAt)
          ) : (
            <span className={cn(tagClass, 'bg-warn-key text-warn-ink')} title={time(b.createdAt)}>
              {t(`desk.waited.${late.unit}`, { count: late.count })}
            </span>
          ))}
        {b.kind === 'voided' && (
          <span className={cn(tagClass, 'bg-bad-soft text-bad group-aria-selected:bg-surface')}>
            {t('desk.tag.voided')}
          </span>
        )}
        {/* A bill corrected in the back office (W2-50): only its difference is received or given. */}
        {b.replaces !== null ? (
          <span className={cn(tagClass, 'bg-key-strong text-key-ink group-aria-selected:bg-surface')}>
            {t('desk.tag.corrected')}
          </span>
        ) : (
          b.kind === 'payout' && (
            <span className={cn(tagClass, 'bg-back-head text-back group-aria-selected:bg-surface')}>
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
          aria-controls="desk-list"
          aria-activedescendant={selected === null ? undefined : `desk-row-${selected}`}
          value={text}
          onChange={(e) => onText(e.target.value.toUpperCase())}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        role="tablist"
        aria-label={t('desk.tabs.label')}
        className="mx-3.5 mb-3 grid flex-none grid-cols-2 gap-1 rounded-xl bg-key p-1"
      >
        <TabButton
          name={t('desk.tabs.bills')}
          keys="B"
          on={tab === 'bills'}
          count={waiting}
          countName={t('desk.tabs.waiting', { count: waiting })}
          onClick={() => onTab('bills')}
        />
        <TabButton
          name={t('desk.tabs.fitters')}
          keys="F"
          on={tab === 'fitters'}
          count={toPay}
          countName={t('desk.fittersToPay', { count: toPay })}
          asks
          onClick={() => onTab('fitters')}
        />
      </div>
      {offline && tab === 'bills' && (
        <p
          role="status"
          className="mx-3.5 mt-0 mb-3 flex-none rounded-[10px] bg-warn-soft px-3.5 py-2 font-medium text-warn-ink"
        >
          {offlineSince === null
            ? t('desk.offlineNow')
            : t('desk.offline', { time: time(offlineSince.toISOString()) })}
        </p>
      )}
      {!loaded ? null : tab === 'fitters' ? (
        <FitterList fitters={fitters} currentId={fitterId} money={money} onPick={onPickFitter} />
      ) : boxes.length === 0 ? (
        digits === null ? (
          <Quiet icon={ReceiptText} title={t('desk.nothing')} text={t('desk.nothingHelp')} />
        ) : (
          <Quiet icon={Search} title={t('desk.noneEndsIn', { digits })} text={t('desk.lookInFindBill')} />
        )
      ) : (
        <div ref={list} id="desk-list" role="listbox" aria-label={t('desk.queue')} className={listClass.list}>
          {boxes.map((box) => (
            <div
              key={box.sellerId}
              role="group"
              aria-label={box.sellerName ?? t('desk.unknownSeller')}
              className={listClass.box}
            >
              <div className={listClass.head}>
                <strong className={listClass.name}>{box.sellerName ?? t('desk.unknownSeller')}</strong>
                {box.toReceive !== null && (
                  <span className="flex-none">
                    {t('desk.boxToReceive', { amount: formatMoney(box.toReceive, money) })}
                  </span>
                )}
              </div>
              {box.bills.map((b) => (
                <div
                  key={b.id}
                  id={`desk-row-${b.id}`}
                  role="option"
                  aria-selected={b.id === currentId}
                  // The keys stay in the scan box.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPick(b.id)}
                  className={cn(rowClass, 'grid-cols-[minmax(126px,auto)_minmax(0,1fr)_auto]')}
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

/** A tab with its number and its key. The keys stay in the scan box. */
function TabButton({
  name,
  keys,
  on,
  count,
  countName,
  asks = false,
  onClick,
}: {
  name: string;
  keys: string;
  on: boolean;
  count: number;
  /** What the number counts, in words. */
  countName: string;
  /** Its number asks for something to be done. */
  asks?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      {...keepKeys}
      aria-selected={on}
      aria-controls="desk-list"
      aria-keyshortcuts={keys}
      onClick={onClick}
      className={cn(
        'flex h-10 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-[9px] text-[15px]',
        on
          ? 'bg-surface font-semibold text-ink shadow-[0_1px_3px_rgb(15_23_42/0.16)]'
          : 'font-medium text-key-ink hover:bg-key-strong',
      )}
    >
      {name}
      {count > 0 && (
        <span
          role="img"
          aria-label={countName}
          title={countName}
          className={cn(
            'h-5 min-w-5 rounded-full px-1.5 text-center text-xs leading-5 font-semibold tabular-nums',
            asks ? 'bg-warn-key text-warn-ink' : 'bg-box text-key-ink',
          )}
        >
          {count}
        </span>
      )}
      <Key aria-hidden className={cn(!on && 'bg-line')}>
        {keys}
      </Key>
    </button>
  );
}
