import type { MoneyFormat } from '@erp/ui';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { isWhole, useBillView, type BillReading, type BillRef } from '../bill/bill-view';
import { BillPage, BillSays, BillSteps, CopyButton } from '../bill/BillPage';
import { Blank, FullPopup, tableClass } from '../popup/FullPopup';

/**
 * *View bill* (`V`, W2-66 part C, D-174, cash desk spec §3a): the bill at hand as an invoice, with what became of its
 * cash. ← → go along the waiting bills, and the desk stays with the one shown last; P prints a marked copy. It only
 * shows: no key here moves cash.
 */
export function ViewBillDialog({
  start,
  rows,
  reading,
  money,
  timeZone,
  syncedAt,
  onMove,
  onClose,
}: {
  start: BillRef;
  /** The waiting bills, as the desk lists them. */
  rows: readonly BillRef[];
  reading: BillReading;
  money: MoneyFormat;
  timeZone: string;
  syncedAt: string | null;
  /** The bill now shown. */
  onMove: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [at, setAt] = useState(start);
  /** The queue has it, its lines haven't come yet. */
  const [missing, setMissing] = useState(false);
  const view = useBillView(rows, reading);
  const { opened, busy } = view;

  const show = async (row: BillRef) => {
    setAt(row);
    setMissing(false);
    if (await view.open(row)) return;
    view.close();
    setMissing(true);
  };
  const first = useRef(show);
  useEffect(() => {
    void first.current(start);
    // Once, for the bill it was opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const index = rows.findIndex((r) => r.id === at.id);
  const neighbour = (by: -1 | 1) => (index < 0 ? undefined : rows[index + by]);
  const step = (by: -1 | 1) => {
    const row = neighbour(by);
    if (row === undefined || busy) return;
    onMove(row.id);
    void show(row);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') step(e.key === 'ArrowLeft' ? -1 : 1);
    else if (e.key === 'p' || e.key === 'P') void view.print();
    // The browser's own search and address bar have nothing to do here.
    else if (e.key !== 'F3' && e.key !== 'F2') return;
    e.preventDefault();
  };

  return (
    <FullPopup
      title={t('findBill.billTitle', { number: at.number })}
      head={
        <BillSteps previous={neighbour(-1) !== undefined} next={neighbour(1) !== undefined} onStep={step} />
      }
      way={{ label: t('dialog.back'), run: onClose }}
      message={<BillSays view={view} />}
      actions={
        <CopyButton main off={opened === null || !isWhole(opened.bill)} onClick={() => void view.print()} />
      }
      onKeyDown={onKeyDown}
      onClose={onClose}
    >
      {opened === null ? (
        <div className={tableClass}>
          {missing && (
            <Blank>
              <p className="m-0">{t('desk.view.missing')}</p>
              <p className="m-0">{t('desk.view.missingHelp')}</p>
            </Blank>
          )}
        </div>
      ) : (
        <BillPage
          view={view}
          money={money}
          timeZone={timeZone}
          syncedAt={syncedAt}
          keys="P ArrowLeft ArrowRight Escape"
        />
      )}
    </FullPopup>
  );
}
