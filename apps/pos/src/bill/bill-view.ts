import type { CounterBillView } from '@erp/contracts';
import { useEffect, useRef, useState } from 'react';

import type { Counter } from '../counter';
import type { FindBillDetail } from '../db/find-bill';
import {
  sheetFromDocument,
  sheetFromSummary,
  sheetFromView,
  type BillSheetModel,
  type SheetHead,
  type SheetNames,
} from './bill-sheet';

/** A bill read for the invoice or a copy: what the counter has, and the server's whole bill when it answered. */
export interface OpenedBill {
  detail: FindBillDetail;
  view: CounterBillView | null;
}

export type CopyOutcome = 'printed' | 'needs_connection';

/** What a bill is asked for by. */
export interface BillRef {
  id: string;
  number: string;
}

/** What reading and copying a bill needs, the same on the counter and at the cash desk. */
export interface BillReading {
  counter: Pick<Counter, 'findBillDetail' | 'serverBill'>;
  offline: boolean;
  /** This counter's shop name, header lines and policy, for its own bills and the summary. */
  head: SheetHead;
  names: SheetNames;
  /** Prints a marked copy (the counter's own document, or the server's whole bill); else says it needs the server. */
  onPrint: (bill: OpenedBill) => Promise<CopyOutcome>;
  /** At the cash desk, what it did with the bill (W2-66 part C); null: nothing to say. */
  atDesk?: ((bill: BillRef) => Promise<string[] | null>) | undefined;
}

/** A copy of this one can be printed: not the pulled summary, which hasn't the whole bill (owner answer 4 to W2-49). */
export const isWhole = (bill: OpenedBill) => bill.detail.document !== null || bill.view !== null;

/**
 * One bill of a list, open as an invoice (POS spec §21): this counter's own document, else the server's whole bill (5
 * seconds at most), else the pulled summary; the next and the previous one of the list; a marked copy. The counter's Find
 * bill and the cash desk's *View bill* are both this (W2-66 part C, D-174).
 */
export function useBillView<Row extends BillRef>(
  rows: readonly Row[],
  { counter, offline, head, names, onPrint, atDesk }: BillReading,
) {
  const [opened, setOpened] = useState<{
    id: string;
    bill: OpenedBill;
    sheet: BillSheetModel;
    desk: string[] | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  /** The last copy: the number it was of, and whether it printed. */
  const [copied, setCopied] = useState<{ number: string; outcome: CopyOutcome } | null>(null);
  /** The bill's panel, which scrolls: it has the keys as soon as a bill is drawn (CI, 15 Dec, #338). */
  const page = useRef<HTMLDivElement>(null);
  const openedId = opened?.id ?? null;
  useEffect(() => {
    if (openedId !== null) page.current?.focus();
  }, [openedId]);

  const read = async (row: Row): Promise<OpenedBill | null> => {
    const detail = await counter.findBillDetail(row.id);
    if (detail === null) return null;
    const view = detail.document !== null || offline ? null : await counter.serverBill(row.number);
    return { detail, view };
  };
  const sheetOf = ({ detail, view }: OpenedBill): BillSheetModel =>
    detail.document !== null
      ? sheetFromDocument(detail, detail.document, head, names)
      : view !== null
        ? sheetFromView(detail, view)
        : sheetFromSummary(detail, detail.summary!, head, names);

  /** Opens a bill; false when this counter hasn't it (yet). */
  const open = async (row: Row | undefined): Promise<boolean> => {
    if (row === undefined || busy) return true;
    setBusy(true);
    setCopied(null);
    try {
      const [bill, desk] = await Promise.all([read(row), atDesk?.(row) ?? null]);
      if (bill !== null) setOpened({ id: row.id, bill, sheet: sheetOf(bill), desk });
      return bill !== null;
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setOpened(null);
    setCopied(null);
  };

  const index = opened === null ? -1 : rows.findIndex((r) => r.id === opened.id);
  const neighbour = (by: -1 | 1): Row | undefined => (index < 0 ? undefined : rows[index + by]);

  /** A copy of the open bill, or of `row` from the list. */
  const print = async (row?: Row) => {
    if (busy || (opened === null && row === undefined)) return;
    setBusy(true);
    setCopied(null);
    try {
      const bill = opened?.bill ?? (await read(row!));
      // Another counter's bill copies only from the server's whole bill: the summary hasn't its discounts, salesman or
      // cash received, and a copy must match the original (owner answer 4).
      const outcome = bill === null || !isWhole(bill) ? 'needs_connection' : await onPrint(bill);
      if (outcome === 'printed')
        setOpened((o) => o && { ...o, sheet: { ...o.sheet, copies: o.sheet.copies + 1 } });
      setCopied({ number: opened?.sheet.number ?? row!.number, outcome });
    } finally {
      setBusy(false);
    }
  };

  return { opened, page, busy, copied, forget: () => setCopied(null), open, close, neighbour, print };
}

export type BillView<Row extends BillRef> = ReturnType<typeof useBillView<Row>>;
