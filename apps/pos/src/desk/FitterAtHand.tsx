import { negate, sum, type FitterToPay } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { useTranslation } from 'react-i18next';

import type { DeskFitterDay } from '../db/desk';
import { groupOf, laterOf, mostOf } from './fitter-list';
import { MainButton } from './MainButton';
import { tagClass } from './rows';

// The right of the cash desk on the Fitters tab (W2-68, D-176, cash desk spec §9): one fitter, one amount, and the jobs
// behind it, by bill. Under the jobs stands what else makes up the amount: left from before, paid today. The button
// opens Cash out, filled in; nothing is paid here.

const row =
  'grid min-h-11 flex-none grid-cols-[minmax(118px,auto)_minmax(64px,auto)_minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-[18px]';

export function FitterAtHand({
  fitter,
  day,
  money,
  at,
  onGo,
}: {
  fitter: FitterToPay;
  day: DeskFitterDay | undefined;
  money: MoneyFormat;
  /** The time, with the day when it isn't today. */
  at: (iso: string) => string;
  onGo: () => void;
}) {
  const { t } = useTranslation();
  const rs = (minor: number) => formatMoney(minor, money);
  const group = groupOf(fitter);
  const most = mostOf(fitter);
  const later = laterOf(fitter);
  const lines = day?.lines ?? [];
  const rest =
    day === undefined
      ? []
      : (
          [
            ['fromBefore', day.fromBefore],
            ['paidToday', negate(day.paidToday)],
            ['paidBack', day.paidBack],
          ] as const
        ).filter(([, amount]) => amount !== 0);
  // What is only left from before is the amount itself: no box repeats it.
  const box = lines.length > 0 || rest.some(([what]) => what !== 'fromBefore');

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="min-h-[60px] flex-none px-6 pt-4">
        <h2 className="m-0 truncate text-xl leading-[1.3] font-semibold">{fitter.name}</h2>
        <p className="m-0 truncate text-muted-foreground tabular-nums">
          {[
            fitter.jobs > 0 ? t('desk.fitters.jobsToday', { count: fitter.jobs }) : t('desk.fitters.noJob'),
            fitter.lastPaidAt !== null &&
              t('desk.fitters.paidAt', { amount: rs(fitter.paidToday), time: at(fitter.lastPaidAt) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div className="mx-auto my-auto flex h-[450px] w-[500px] max-w-full flex-none flex-col gap-5">
        <div className="flex-none text-center">
          <span className="block text-base text-muted-foreground">{t(`desk.fitters.word.${group}`)}</span>
          <b
            data-testid="desk-amount"
            className={cn(
              'block font-display leading-[1.05] font-bold whitespace-nowrap tabular-nums',
              rs(most).length > 10 ? 'text-[72px]' : 'text-[92px]',
              group === 'toPay' ? 'text-back' : group !== 'owes' && 'text-muted-foreground',
            )}
          >
            {rs(most)}
          </b>
        </div>
        {box && (
          <div className="flex min-h-0 flex-initial flex-col overflow-hidden rounded-[14px] border border-box">
            {lines.length > 0 && (
              <div className="flex h-9 flex-none items-center justify-between bg-bg px-[18px] text-sm text-key-ink tabular-nums">
                <span>{t('desk.fitters.todaysJobs')}</span>
                <span>{rs(sum(lines.map((l) => l.amount)))}</span>
              </div>
            )}
            <div className="flex min-h-0 flex-col overflow-y-auto">
              {lines.map((l) => (
                <div key={`${l.documentId} ${l.kind}`} className={row}>
                  <span className="font-mono text-[14.5px] font-medium whitespace-nowrap">{l.number}</span>
                  <span className="text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">
                    {at(l.at)}
                  </span>
                  <span className="flex min-w-0 gap-1.5">
                    {l.kind !== 'job' && (
                      <span
                        className={cn(
                          tagClass,
                          l.kind === 'refund' ? 'bg-back-head text-back' : 'bg-key-strong text-key-ink',
                        )}
                      >
                        {t(l.kind === 'refund' ? 'desk.tag.refund' : 'desk.tag.corrected')}
                      </span>
                    )}
                    {l.waiting && (
                      <span className={cn(tagClass, 'bg-warn-key text-warn-ink')}>
                        {t('desk.fitters.notPaidYet')}
                      </span>
                    )}
                  </span>
                  <b
                    className={cn(
                      'text-end text-base whitespace-nowrap tabular-nums',
                      l.waiting ? 'font-medium text-muted-foreground' : 'font-semibold',
                    )}
                  >
                    {rs(l.amount)}
                  </b>
                </div>
              ))}
            </div>
            {rest.map(([what, amount], i) => (
              <div
                key={what}
                className={cn(
                  'flex h-10 flex-none items-center justify-between px-[18px] tabular-nums',
                  (i > 0 || lines.length > 0) && 'border-t border-line',
                )}
              >
                <span className="text-muted-foreground">
                  {/* Below 0 it is what they owed, or what another desk paid them: this desk can't tell which. */}
                  {t(
                    what === 'fromBefore' && amount < 0
                      ? 'desk.fitters.fromBeforeOff'
                      : `desk.fitters.${what}`,
                  )}
                </span>
                <b className="text-base font-semibold">{rs(amount)}</b>
              </div>
            ))}
          </div>
        )}
        {later > 0 && (
          <p className="m-0 flex-none text-center text-muted-foreground tabular-nums">
            {t(most > 0 ? 'desk.fitters.laterMore' : 'desk.fitters.later', { amount: rs(later) })}
          </p>
        )}
        {most > 0 && (
          <MainButton keys="Enter" onClick={onGo} className="w-full">
            {t(group === 'owes' ? 'desk.fitters.take' : 'desk.fitters.pay')}
          </MainButton>
        )}
      </div>
    </div>
  );
}
