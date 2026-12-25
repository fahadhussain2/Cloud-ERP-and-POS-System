import { labourNeedsApproval, type Money } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { CounterFitter } from '../db/labour';
import { readAmount } from '../popup/amount-text';
import { boxClass, LabelRow, MoneyBox } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { goTo } from './paying';

// Labour Charges (`Alt+B`, W2-39 part B, D-149; W2-59 part C, D-169): a fitter from the dropdown (typing a name or code
// jumps to it) and the charge in whole rupees. A charge above the shop's limit goes to a manager's approval before it
// reaches the bill; the button says so, and the parent asks for it.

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
  const uid = useId();
  const ids = { fitter: `${uid}-fitter`, charge: `${uid}-charge` };
  const [chosen, setChosen] = useState('');
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState<{ field: 'fitter' | 'charge'; key: string } | null>(null);
  /** The keys walk through the closed list, a change at a time; the mouse picks one. */
  const byKeys = useRef(false);
  const typed = readAmount(text, money.minorUnits);
  const amount = typed.kind === 'ok' && typed.value > 0 ? typed.value : null;
  const above = amount !== null && labourNeedsApproval(amount, limit);

  const refuse = (field: 'fitter' | 'charge', key: string) => {
    setWrong({ field, key });
    goTo(ids[field]);
  };
  const submit = () => {
    const fitter = fitters.find((f) => f.id === chosen);
    if (!fitter) return refuse('fitter', 'labour.chooseFitter');
    if (amount === null) return refuse('charge', 'labour.invalidCharge');
    const problem = onAdd(fitter, amount, above);
    if (problem !== null) refuse('charge', problem);
  };

  return (
    <Popup
      title={t('labour.title')}
      actionLabel={above ? t('pay.askManager') : t('labour.add')}
      off={fitters.length === 0}
      onSubmit={() => fitters.length > 0 && submit()}
      onClose={onClose}
    >
      {fitters.length === 0 ? (
        <p className="m-0 text-muted-foreground">{t('labour.noFitters')}</p>
      ) : (
        <>
          <div>
            {/* A label beside the select, not around it: Chrome would name the select after its options too. */}
            <LabelRow
              htmlFor={ids.fitter}
              label={t('labour.fitter')}
              note={wrong?.field === 'fitter' ? { text: t(wrong.key) } : null}
            />
            <select
              id={ids.fitter}
              className={cn(boxClass, 'h-12', chosen === '' && 'text-muted-foreground')}
              value={chosen}
              aria-invalid={wrong?.field === 'fitter' || undefined}
              onChange={(e) => {
                setChosen(e.target.value);
                setWrong(null);
                if (e.target.value !== '' && !byKeys.current) goTo(ids.charge);
              }}
              onPointerDown={() => (byKeys.current = false)}
              onKeyDown={(e) => {
                byKeys.current = true;
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (chosen !== '' && text.trim() === '') goTo(ids.charge);
                else submit();
              }}
            >
              <option value="">{t('labour.choose')}</option>
              {fitters.map((f) => (
                <option key={f.id} value={f.id} className="text-ink">
                  {f.name} · {f.code}
                </option>
              ))}
            </select>
          </div>
          <div>
            <LabelRow
              htmlFor={ids.charge}
              label={t('labour.charge')}
              note={
                wrong?.field === 'charge'
                  ? { text: t(wrong.key) }
                  : above
                    ? { text: t('labour.above', { limit: formatMoney(limit, money) }), tone: 'warn' }
                    : null
              }
            />
            <MoneyBox
              id={ids.charge}
              money={money}
              placeholder="0"
              aria-invalid={wrong?.field === 'charge' || undefined}
              value={text}
              onText={(value) => {
                setText(value);
                setWrong(null);
              }}
            />
          </div>
        </>
      )}
    </Popup>
  );
}
