import { formatMoney, type MoneyFormat } from '@erp/ui';
import type { TFunction } from 'i18next';

import type { DeskBill } from '../db/desk';

/**
 * *At the cash desk* on a bill (W2-66 part C, D-174, cash desk spec §3a): what became of its cash, a line each. Received
 * when, by whom and on which number; the cash and the change; the salesman's figure if the cashier changed it; a voided
 * bill's cash. Of a bill another desk took, only that it was.
 */
export function deskWords(
  bill: DeskBill,
  {
    t,
    money,
    timeZone,
    nameOf,
    now,
  }: {
    t: TFunction;
    money: MoneyFormat;
    timeZone: string;
    nameOf: (userId: string) => string;
    now: number;
  },
): string[] {
  const rs = (minor: number) => formatMoney(minor, money);
  /** *at 5:18 pm*, or *on 25 Dec 2026, 5:18 pm* for another day. */
  const when = (iso: string) => {
    const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(ms);
    const at = new Date(iso);
    const today = day(at.getTime()) === day(now);
    const time = new Intl.DateTimeFormat(money.locale, {
      timeZone,
      timeStyle: 'short',
      ...(today ? {} : { dateStyle: 'medium' }),
    }).format(at);
    return t(today ? 'desk.did.at' : 'desk.did.on', { time });
  };
  const { kind, here, back } = bill;
  const lines: string[] = [];
  if (here !== null) {
    lines.push(
      t(`desk.did.here.${kind}`, { when: when(here.at), name: nameOf(here.cashierId), number: here.number }),
    );
    if (here.cashReceived !== null && here.changeGiven !== null)
      lines.push(t('desk.did.given', { got: rs(here.cashReceived), change: rs(here.changeGiven) }));
    if (here.correctedFrom !== null && here.cashReceived !== null)
      lines.push(t('desk.did.corrected', { said: rs(here.correctedFrom), got: rs(here.cashReceived) }));
  } else if (bill.done) lines.push(t(`desk.did.elsewhere.${kind}`));
  else if (!bill.voided) {
    lines.push(t(`desk.did.waiting.${kind}`));
    if (kind === 'in' && bill.cashReceived !== null && bill.changeDue !== null)
      lines.push(t('desk.did.gave', { got: rs(bill.cashReceived), change: rs(bill.changeDue) }));
  }
  if (bill.voided) {
    if (!bill.done) lines.push(t(`desk.did.voidedBefore.${kind}`));
    // Nothing goes back for a voided return whose refund was paid out: the owner settles it (D-165).
    else if (kind === 'payout') lines.push(t('desk.did.voided'));
    else if (back === null) lines.push(t('desk.did.giveBack'));
    else if (back.at === null || back.cashierId === null)
      lines.push(t('desk.did.backElsewhere', { number: back.number }));
    else
      lines.push(
        t('desk.did.back', { when: when(back.at), name: nameOf(back.cashierId), number: back.number }),
      );
  }
  return lines;
}
