import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n';
import { Popup } from './Popup';

// The frame of every pop-up on the counter (W2-59 part C, D-169, POS spec §11): one width, Cancel (Esc) and a main
// button that does what Enter does; a main button that isn't ready looks off but still answers; a pop-up over another
// gives the keys back to it, with everything typed still there.

const wrap = (node: React.ReactNode) => render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
const none = () => {};
afterEach(cleanup);

describe('the pop-up frame', () => {
  it('starts on the field that asks for the keys', async () => {
    wrap(
      <Popup title="Labour" actionLabel="Add" onSubmit={none} onClose={none}>
        <input aria-label="first" />
        <input aria-label="second" data-autofocus="" />
      </Popup>,
    );
    await screen.findByRole('dialog', { name: 'Labour' });
    expect(document.activeElement).toBe(screen.getByLabelText('second'));
  });

  it('without a field, starts on its main button: Enter does what the button says, not Cancel', async () => {
    wrap(
      <Popup title="Clear the bill?" actionLabel="Clear bill" onSubmit={none} onClose={none}>
        <button type="button">Something else</button>
      </Popup>,
    );
    const d = within(await screen.findByRole('dialog'));
    expect(document.activeElement).toBe(d.getByRole('button', { name: 'Clear bill' }));
  });

  it('a main button that isn’t ready looks off but still answers; a busy one doesn’t', async () => {
    const submit = vi.fn();
    const view = (busy: boolean) => (
      <I18nextProvider i18n={i18n}>
        <Popup title="Cash" actionLabel="Finalize" off busy={busy} onSubmit={submit} onClose={none} />
      </I18nextProvider>
    );
    const { rerender } = render(view(false));
    const button = within(await screen.findByRole('dialog')).getByRole<HTMLButtonElement>('button', {
      name: /^Finalize/,
    });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);
    // Not disabled for real: Chrome would take the keys away from it, and a refused save would leave them nowhere.
    rerender(view(true));
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('has the width it is given, whatever it holds', async () => {
    wrap(<Popup title="Split" width={680} actionLabel="Finalize" onSubmit={none} onClose={none} />);
    expect((await screen.findByRole('dialog')).style.width).toBe('680px');
  });

  it('a pop-up over another: Esc closes only the upper one and gives the keys back to the field they were in', async () => {
    const closed = vi.fn();
    const Two = () => {
      const [over, setOver] = useState(false);
      const [text, setText] = useState('');
      return (
        <>
          <Popup title="Below" actionLabel="Ask" onSubmit={() => setOver(true)} onClose={closed}>
            <input aria-label="other" data-autofocus="" />
            <input aria-label="amount" value={text} onChange={(e) => setText(e.target.value)} />
          </Popup>
          {over && (
            <Popup title="Above" actionLabel="Approve" onSubmit={none} onClose={() => setOver(false)}>
              <input aria-label="pin" data-autofocus="" />
            </Popup>
          )}
        </>
      );
    };
    wrap(<Two />);
    const amount = await screen.findByLabelText('amount');
    amount.focus();
    fireEvent.change(amount, { target: { value: '2500' } });
    fireEvent.submit(amount.closest('form')!);
    const pin = await screen.findByLabelText('pin');
    await waitFor(() => expect(document.activeElement).toBe(pin));
    // Only the upper one is there for a screen reader.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    // Until it is heard: not yet in the pop-up's first moment.
    await waitFor(() => {
      if (pin.isConnected) fireEvent.keyDown(pin, { key: 'Escape' });
      expect(pin.isConnected).toBe(false);
    });
    expect(closed).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('amount')));
    expect(screen.getByLabelText<HTMLInputElement>('amount').value).toBe('2500');
  });

  it('Esc the moment a pop-up opens over another never closes the one below, with what is typed there', async () => {
    // Until its next render, the lower one still hears Esc (Radix): it must not take it.
    const closed = vi.fn();
    const back = vi.fn(() => false);
    const view = (over: boolean) => (
      <I18nextProvider i18n={i18n}>
        <Popup title="Below" actionLabel="Ask" onEscape={back} onSubmit={none} onClose={closed}>
          <input aria-label="amount" />
        </Popup>
        {over && (
          <Popup title="Above" actionLabel="Approve" onSubmit={none} onClose={none}>
            <input aria-label="pin" onFocus={(e) => fireEvent.keyDown(e.target, { key: 'Escape' })} />
          </Popup>
        )}
      </I18nextProvider>
    );
    const { rerender } = render(view(false));
    await screen.findByLabelText('amount');
    rerender(view(true));
    expect(document.activeElement).toBe(await screen.findByLabelText('pin'));
    expect(back).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });
});
