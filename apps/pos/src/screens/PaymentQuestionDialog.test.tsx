import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n';
import en from '../locales/en.json';
import { PaymentQuestionDialog } from './PaymentQuestionDialog';

// The payment question (W1-23, W2-59 part D): Yes has the keys, so a quick Enter never voids a bill that may be paid.

afterEach(cleanup);

const open = () => {
  const onAnswer = vi.fn();
  const onClose = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <PaymentQuestionDialog
        title={en.void.ask.accountTitle}
        part="Raast for C01-S000001"
        amount="Rs 4,500"
        help={en.void.ask.accountHelp}
        yes={en.void.ask.accountYes}
        no={en.void.ask.accountNo}
        onAnswer={onAnswer}
        onClose={onClose}
      />
    </I18nextProvider>,
  );
  return { onAnswer, onClose };
};
const button = (name: string) => screen.getByRole('button', { name });

describe('PaymentQuestionDialog', () => {
  it('shows which money it is about; Yes has the keys', async () => {
    open();
    expect(screen.getByRole('dialog', { name: en.void.ask.accountTitle }).textContent).toContain(
      'Raast for C01-S000001Rs 4,500',
    );
    await waitFor(() => expect(document.activeElement).toBe(button(en.void.ask.accountYes)));
  });

  it('each answer says itself; a stray submit answers nothing; Back only closes', () => {
    const { onAnswer, onClose } = open();
    fireEvent.submit(button(en.void.ask.accountNo).closest('form')!);
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(button(en.void.ask.accountYes));
    expect(onAnswer).toHaveBeenLastCalledWith(true);
    fireEvent.click(button(en.void.ask.accountNo));
    expect(onAnswer).toHaveBeenLastCalledWith(false);
    fireEvent.click(button(en.dialog.back));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });
});
