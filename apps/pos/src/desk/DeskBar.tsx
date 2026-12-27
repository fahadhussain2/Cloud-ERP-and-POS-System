import { ArrowDownToLine, ArrowUpFromLine, Banknote, ReceiptText, ShoppingCart } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ActionButton, BarMessage } from '../counter/BottomBar';
import type { CounterMessage } from '../counter/use-messages';

/** The desk's bottom bar (W2-66 part B): money in, money out, the day, and what the last key came to. */
export function DeskBar({
  message,
  onCollect,
  onCashOut,
  onFindBill,
  onToday,
  onSell,
}: {
  message: CounterMessage | null;
  onCollect: () => void;
  onCashOut: () => void;
  onFindBill: () => void;
  onToday: () => void;
  onSell: () => void;
}) {
  const { t } = useTranslation();
  return (
    <footer aria-label={t('keys.actions')} className="flex min-h-10 flex-none items-center gap-2">
      <ActionButton
        icon={ArrowDownToLine}
        action={{ keys: 'Alt+R', label: t('desk.keys.collect'), run: onCollect }}
      />
      <ActionButton
        icon={ArrowUpFromLine}
        action={{ keys: 'Alt+M', label: t('desk.keys.cashOut'), run: onCashOut }}
      />
      <ActionButton
        icon={ReceiptText}
        action={{ keys: 'Alt+P', label: t('keys.findBill'), run: onFindBill }}
      />
      <ActionButton icon={Banknote} action={{ keys: 'Alt+T', label: t('desk.keys.today'), run: onToday }} />
      {message ? (
        <BarMessage message={message} />
      ) : (
        <ActionButton
          icon={ShoppingCart}
          action={{ keys: 'Alt+Q', label: t('keys.sell'), run: onSell }}
          className="ms-auto"
        />
      )}
    </footer>
  );
}
