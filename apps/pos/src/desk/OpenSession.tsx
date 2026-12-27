import { type Money } from '@erp/domain';
import { formatMoney, type MoneyFormat } from '@erp/ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { amountText, readAmount } from '../popup/amount-text';
import { LabelRow, MoneyBox } from '../popup/parts';
import { Popup } from '../popup/Popup';

/** The opening float (Alt+O; W2-66 part D, cash desk spec §2): what stayed at the last close is ready, and Enter opens. */
export function OpenSession({
  stayed,
  money,
  onOpen,
  onClose,
}: {
  /** What the last close left in the drawer; null before the first one. */
  stayed: Money | null;
  money: MoneyFormat;
  onOpen: (float: Money) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState(amountText(stayed ?? 0, money));
  const [wrong, setWrong] = useState(false);
  const submit = () => {
    const typed = readAmount(text, money.minorUnits);
    if (typed.kind === 'ok') onOpen(typed.value);
    else setWrong(true);
  };
  return (
    <Popup
      title={t('desk.open.title')}
      actionLabel={t('desk.open.action')}
      onClose={onClose}
      onSubmit={submit}
    >
      <div>
        <LabelRow
          htmlFor={id}
          label={t('desk.open.label')}
          note={wrong ? { text: t('handover.invalid_float') } : null}
        />
        <MoneyBox
          id={id}
          money={money}
          placeholder="0"
          aria-invalid={wrong || undefined}
          value={text}
          onText={(value) => {
            setText(value);
            setWrong(false);
          }}
        />
        {stayed !== null && (
          <p className="m-0 mt-2 text-sm text-muted-foreground">
            {t('desk.open.stayed', { amount: formatMoney(stayed, money) })}
          </p>
        )}
      </div>
    </Popup>
  );
}
