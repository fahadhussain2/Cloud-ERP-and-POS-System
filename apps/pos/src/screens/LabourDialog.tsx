import { DomainError, labourNeedsApproval, parseWholeAmount, type Money } from '@erp/domain';
import { formatMoney, LABEL_CLASS, TextField, type MoneyFormat } from '@erp/ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { CounterFitter } from '../db/labour';
import { FormDialog } from './BillDialogs';

// Labour Charges (`Alt+B`, W2-39 part B, D-149, mockup F1): a fitter from the dropdown (typing a name or code jumps to
// it) and the charge in whole rupees. Nothing else (owner's answer 4). A charge above the shop's limit goes to a
// manager's approval before it reaches the bill; the parent asks for it.

export function LabourDialog({
  fitters,
  money,
  limit,
  onAdd,
  onClose,
}: {
  /** The active fitters, by code. */
  fitters: readonly CounterFitter[];
  money: MoneyFormat;
  /** The shop's limit (answer 5); 0 = never ask. */
  limit: Money;
  /**
   * Puts the charge on the bill, or asks for the approval first when `needsApproval`; returns the i18n key of what is
   * wrong, or null.
   */
  onAdd: (fitter: CounterFitter, amount: Money, needsApproval: boolean) => string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fitterId = useId();
  const [chosen, setChosen] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<{ field: 'fitter' | 'charge'; key: string } | null>(null);

  const submit = () => {
    const fitter = fitters.find((f) => f.id === chosen);
    if (fitter === undefined) return setError({ field: 'fitter', key: 'labour.chooseFitter' });
    let amount: Money;
    try {
      amount = parseWholeAmount(text, money.minorUnits);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      return setError({ field: 'charge', key: 'labour.invalidCharge' });
    }
    if (amount <= 0) return setError({ field: 'charge', key: 'labour.invalidCharge' });
    const problem = onAdd(fitter, amount, labourNeedsApproval(amount, limit));
    if (problem !== null) setError({ field: 'charge', key: problem });
  };

  return (
    <FormDialog
      title={t('labour.title')}
      description={
        limit > 0 ? t('labour.limitNote', { limit: formatMoney(limit, money) }) : t('labour.noLimitNote')
      }
      actionLabel={t('labour.add')}
      busy={fitters.length === 0}
      onSubmit={submit}
      onClose={onClose}
    >
      {fitters.length === 0 ? (
        <p className="m-0 text-muted-foreground">{t('labour.noFitters')}</p>
      ) : (
        <>
          {/* A label beside the select, not around it: Chrome would name the select after its options too. */}
          <div className="flex flex-col gap-1">
            <label htmlFor={fitterId} className={LABEL_CLASS}>
              {t('labour.fitter')}
            </label>
            <select
              id={fitterId}
              autoFocus
              className="h-11 rounded-md border border-input bg-surface px-2 text-lg"
              value={chosen}
              aria-invalid={error?.field === 'fitter'}
              onChange={(e) => {
                setChosen(e.target.value);
                setError(null);
              }}
            >
              <option value="">{t('labour.choose')}</option>
              {fitters.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} · {f.code}
                </option>
              ))}
            </select>
            {error?.field === 'fitter' && <p className="m-0 text-sm text-bad">{t(error.key)}</p>}
          </div>
          <TextField
            label={t('labour.charge')}
            inputMode="numeric"
            autoComplete="off"
            className="font-mono text-lg"
            value={text}
            error={error?.field === 'charge' ? t(error.key) : null}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
          />
        </>
      )}
    </FormDialog>
  );
}
