import { negate, sum, type FitterToPay } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { Wrench } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { fitterGroups, laterOf, mostOf } from './fitter-list';
import { Quiet } from './Quiet';
import { listClass, rowClass } from './rows';

/** The fitters in the bills' place (W2-68, D-176, cash desk spec §9): a box for who can be paid, who owes, who waits. */
export function FitterList({
  fitters,
  currentId,
  money,
  onPick,
}: {
  fitters: readonly FitterToPay[];
  currentId: string | null;
  money: MoneyFormat;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [currentId]);

  if (fitters.length === 0)
    return <Quiet icon={Wrench} title={t('desk.fitters.none')} text={t('desk.fitters.noneHelp')} />;
  return (
    <div
      ref={list}
      id="desk-list"
      role="listbox"
      aria-label={t('desk.tabs.fitters')}
      className={listClass.list}
    >
      {fitterGroups(fitters).map(({ group, fitters: members }) => (
        <div key={group} role="group" aria-label={t(`desk.fitters.group.${group}`)} className={listClass.box}>
          <div className={listClass.head}>
            <strong className={listClass.name}>{t(`desk.fitters.group.${group}`)}</strong>
            {group === 'toPay' && members.length > 1 && (
              <span className="flex-none">{formatMoney(sum(members.map((f) => f.payableNow)), money)}</span>
            )}
          </div>
          {members.map((f) => (
            <div
              key={f.partyId}
              id={`desk-row-${f.partyId}`}
              role="option"
              aria-selected={f.partyId === currentId}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(f.partyId)}
              className={cn(rowClass, 'grid-cols-[minmax(0,1fr)_64px_minmax(96px,auto)]')}
            >
              <span className="truncate text-[15.5px] font-medium" title={f.name}>
                {f.name}
              </span>
              <span className="text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">
                {f.jobs > 0 && t('desk.fitters.jobs', { count: f.jobs })}
              </span>
              <b
                className={cn(
                  'text-end text-base whitespace-nowrap tabular-nums',
                  group === 'toPay'
                    ? 'font-semibold text-back'
                    : group === 'owes'
                      ? 'font-semibold'
                      : 'font-medium text-muted-foreground',
                )}
              >
                {formatMoney(
                  group === 'toPay' ? negate(f.payableNow) : group === 'owes' ? mostOf(f) : laterOf(f),
                  money,
                )}
              </b>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
