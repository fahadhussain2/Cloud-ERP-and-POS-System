import { negate, sub, type Money } from '@erp/domain';
import { formatMoney, type MoneyFormat } from '@erp/ui';
import { useTranslation } from 'react-i18next';

import type { DeskState } from '../db/desk';
import { BarButton, Popup } from '../popup/Popup';

export type SessionFigures = NonNullable<DeskState['session']>;

/** What moved the drawer since it was opened: five sums that add up to what it should hold (cash desk spec §2). */
export const drawerSums = (s: SessionFigures): [name: string, amount: Money][] => [
  ['float', s.openingFloat],
  ['bills', s.handedIn],
  ['customers', s.collected],
  ['refunds', negate(s.paidOut)],
  // What came back from the safe or from a fitter is in the same line.
  ['cashOut', negate(sub(sub(s.cashOut, s.fromSafe), s.paidBack))],
];

/** *Today's cash* (`Alt+T`, W2-66): the figures of the open session, and the way to its close. */
export function TodaysCash({
  session,
  money,
  since,
  onCount,
  onClose,
}: {
  session: SessionFigures;
  money: MoneyFormat;
  /** When it was opened. */
  since: string;
  onCount: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const rs = (m: number) => formatMoney(m, money);
  return (
    <Popup
      title={t('desk.today.title')}
      description={t('desk.today.since', { time: since })}
      cancelLabel={t('dialog.close')}
      width={488}
      onSubmit={onCount}
      onClose={onClose}
      bar={
        <BarButton type="submit" main keys="Alt+X" aria-keyshortcuts="Alt+X Enter" data-autofocus="">
          {t('desk.keys.close')}
        </BarButton>
      }
    >
      <dl className="m-0">
        {drawerSums(session).map(([name, amount]) => (
          <div key={name} className="flex h-10 items-center justify-between">
            <dt className="text-muted-foreground">{t(`desk.today.${name}`)}</dt>
            <dd className="m-0 font-medium tabular-nums">{rs(amount)}</dd>
          </div>
        ))}
        <div className="mt-2 flex items-center justify-between border-t border-line pt-3">
          <dt className="text-base">{t('desk.today.expected')}</dt>
          <dd
            data-testid="desk-expected"
            className="m-0 font-display text-[34px] leading-[1.15] font-bold tabular-nums"
          >
            {rs(session.expected)}
          </dd>
        </div>
      </dl>
    </Popup>
  );
}
