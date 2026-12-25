import { useTranslation } from 'react-i18next';

import { Tile, Tiles } from '../popup/parts';
import { BarButton, Popup } from '../popup/Popup';

// The payment question before a void or a return (W1-23, D-111; W2-59 part D, D-169): where the counter can't know
// whether a payment part has reached the shop (the desk's cash while offline; a bank, wallet or card payment always), the
// person is asked. Yes has the keys, so Enter answers that the money has arrived; Esc goes back, and nothing changes.

export function PaymentQuestionDialog({
  title,
  part,
  amount,
  help,
  yes,
  no,
  onAnswer,
  onClose,
}: {
  title: string;
  /** Which money, and of which bill. */
  part: string;
  amount: string;
  help: string;
  yes: string;
  no: string;
  onAnswer: (arrived: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Popup
      title={title}
      cancelLabel={t('dialog.back')}
      onClose={onClose}
      bar={
        <>
          <BarButton data-autofocus="" onClick={() => onAnswer(true)}>
            {yes}
          </BarButton>
          <BarButton main onClick={() => onAnswer(false)}>
            {no}
          </BarButton>
        </>
      }
    >
      <Tiles columns={1}>
        <Tile label={part} amount={amount} />
      </Tiles>
      <p className="m-0 text-[15px] text-muted-foreground">{help}</p>
    </Popup>
  );
}
