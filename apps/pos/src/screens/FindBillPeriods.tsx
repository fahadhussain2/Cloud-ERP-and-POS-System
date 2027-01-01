import { useTranslation } from 'react-i18next';

import { daysOf, FIND_PERIODS, type FindPeriod } from '../search/bill-query';

// Find bill's periods (W2-76, D-185, the owner's mockup of 1 Jan): six buttons beside the search box, `Alt+1` to `Alt+6`,
// and at the end of the row how many bills there are and the days they are of.

type Translate = ReturnType<typeof useTranslation>['t'];

/** The days of a period as the shop writes them: Mon, 14 Dec · 14–15 Dec · since 17 Sept. */
export function periodDates(period: FindPeriod, today: string, locale: string, t: Translate): string {
  const { from, to } = daysOf(period, today);
  if (period === 'today' || period === 'yesterday') return dayName(from, locale);
  const day = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'short' });
  return period === 'last90'
    ? t('findBill.since', { date: day.format(utc(from)) })
    : day.formatRange(utc(from), utc(to));
}

/** One day: Mon, 14 Dec. */
export const dayName = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(utc(day));

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export function FindBillPeriods({
  lit,
  today,
  locale,
  onChoose,
}: {
  /** The days being looked in. */
  lit: FindPeriod;
  /** The business date; empty until the first list is back. */
  today: string;
  locale: string;
  onChoose: (period: FindPeriod) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t('findBill.period')}
      className="flex h-12 max-w-[760px] min-w-0 flex-[1_1_650px] gap-0.5 rounded-xl bg-key p-1"
    >
      {FIND_PERIODS.map((period, i) => (
        <button
          key={period}
          type="button"
          aria-pressed={period === lit}
          aria-keyshortcuts={`Alt+${i + 1}`}
          title={
            today === ''
              ? undefined
              : t('findBill.periodKey', { dates: periodDates(period, today, locale, t), n: i + 1 })
          }
          // The keys stay where they are: in the search box or the list.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChoose(period)}
          className="h-10 flex-auto cursor-pointer rounded-[9px] px-2.5 text-[15px] font-medium whitespace-nowrap text-key-ink hover:bg-key-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field aria-pressed:bg-surface aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:shadow-sm"
        >
          {t(`findBill.periods.${period}`)}
        </button>
      ))}
    </div>
  );
}
