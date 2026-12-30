import type { DeleteHeldBillRefusal, HeldBillListRow, ReportMoney } from '@erp/contracts';
import { HELD_DELETE_REASONS, MAX_NOTE_LENGTH, type HeldDeleteReason } from '@erp/domain';
import { formatMoney } from '@erp/ui';
import { Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { FormDialog, notify, REQUIRED, Select, TextInput, useDates } from '../ui';
import { heldCustomer, heldName } from './held-words';

// Deleting a held bill from the back office (W2-71, D-180): an owner only, with a reason, and a note for Other. The
// server refuses one that a counter opened meanwhile, or that is billed or gone; the list then shows it as it is.

export function HeldDeleteDialog({
  api,
  bill,
  money,
  onClose,
  onOver,
}: {
  api: Api;
  bill: HeldBillListRow;
  money: ReportMoney;
  onClose: () => void;
  /** It is deleted, or is not what the page shows any more: read the page again. */
  onOver: () => void;
}) {
  const { t } = useTranslation();
  const dates = useDates();
  const [reason, setReason] = useState<HeldDeleteReason | ''>('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = heldName(t, bill);
  const s = (key: string, o?: Record<string, unknown>) => t(`heldBills.delete.${key}`, o ?? {});
  const noReason = reason === '';
  const noNote = reason === 'other' && note.trim() === '';

  const remove = async () => {
    setTried(true);
    if (noReason || noNote || busy) return;
    setBusy(true);
    try {
      const res = await api('POST', `/api/held-bills/${bill.id}/delete`, {
        reason,
        note: note.trim() || null,
      });
      if (res.status === 200) {
        notify.done(s('done', { name }));
        return onOver();
      }
      const why = res.body as DeleteHeldBillRefusal | null;
      if (res.status === 409 && why) {
        notify.problem(
          s(`refused.${why.error}`, { counter: why.on ?? '', by: why.by ?? '', number: why.number ?? '' }),
        );
        return onOver();
      }
      notify.problem(s('failed'));
    } catch {
      notify.problem(s('failed'));
    }
    setBusy(false);
  };
  const errors = {
    reason: tried && noReason ? s('reasonRequired') : undefined,
    note: tried && noNote ? s('noteRequired') : undefined,
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={s('title')}
      actionLabel={s('action')}
      actionIcon={Trash2}
      tone="danger"
      size="sm"
      busy={busy}
      errors={errors}
      onSubmit={() => void remove()}
    >
      <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-surface-2 px-3.5 py-3 text-sm">
        <div className="flex min-w-0 flex-col gap-0.5">
          <strong className="truncate font-semibold">{name}</strong>
          <span className="text-muted-foreground">
            {heldCustomer(t, bill)} · {t('heldBills.items', { count: bill.items })}
          </span>
          <span className="text-muted-foreground">
            {s('held', { at: dates.dateTime(bill.heldAt), by: bill.heldBy, counter: bill.heldOn })}
          </span>
        </div>
        <b className="whitespace-nowrap tabular-nums">{formatMoney(bill.total, money)}</b>
      </div>
      {bill.pickListAt !== null && (
        <p className="m-0 flex items-start gap-2 rounded-lg bg-warn-soft px-3.5 py-2.5 text-sm text-warn">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{s('pickList')}</span>
        </p>
      )}
      <Select
        label={<span className={REQUIRED}>{s('reason')}</span>}
        value={reason}
        placeholder={s('reasonPick')}
        error={errors.reason}
        onValueChange={(v) => setReason(v as HeldDeleteReason)}
        options={HELD_DELETE_REASONS.map((r) => ({ value: r, label: t(`heldBills.reasons.${r}`) }))}
      />
      {reason === 'other' && (
        <TextInput
          label={<span className={REQUIRED}>{s('note')}</span>}
          value={note}
          maxLength={MAX_NOTE_LENGTH}
          error={errors.note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      <p className="m-0 text-[13px] text-muted-foreground">{s('after')}</p>
    </FormDialog>
  );
}
