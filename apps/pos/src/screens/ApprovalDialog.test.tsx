import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n';
import en from '../locales/en.json';
import type { Approver } from '../unlock/approve';
import { ApprovalDialog, type ApprovalAsk, type ApprovalAttempt } from './ApprovalDialog';

// A manager's approval in one step (W2-59 part D, D-169): what is asked, the reason, the name and the PIN together.
// Nobody is picked beforehand, since a wrong PIN counts towards that person's lock (PLT-04).

const person = (id: string, fullName: string, shortCode: string | null, locked = false): Approver => ({
  id,
  fullName,
  shortCode,
  pinVerifier: 'v',
  pinMustChange: false,
  status: 'active',
  deletedAt: null,
  locked,
});
const TARIQ = person('m1', 'Tariq Manager', '41');
const IMRAN = person('m2', 'Imran Owner', '7');
const ASK: ApprovalAsk = {
  why: ['Below the floor price'],
  by: 'Asif Khan',
  rows: [
    { name: 'Item', value: 'BRAKE PADS' },
    { name: 'List price', value: 'Rs 4,500' },
    { name: 'Floor', value: 'Rs 4,000' },
  ],
  total: { label: 'Price asked', value: 'Rs 3,800' },
};

afterEach(cleanup);

const open = async (over: { people?: Approver[]; onApprove?: ApprovalAttempt; reasons?: string[] } = {}) => {
  const onApprove = vi.fn<ApprovalAttempt>(
    over.onApprove ?? (() => Promise.resolve({ result: 'approved', failures: 0 })),
  );
  const onClose = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <ApprovalDialog
        ask={ASK}
        approvers={() => Promise.resolve(over.people ?? [TARIQ, IMRAN])}
        onApprove={onApprove}
        onClose={onClose}
        {...(over.reasons ? { reasons: over.reasons } : {})}
      />
    </I18nextProvider>,
  );
  if (over.people?.length !== 0) await screen.findAllByRole('button', { name: /Manager|Owner/ });
  return { onApprove, onClose };
};
const name = (who: Approver) => screen.getByRole<HTMLButtonElement>('button', { name: who.fullName });
const pin = () => screen.getByLabelText<HTMLInputElement>(en.approval.pin);
const reason = () => screen.getByLabelText<HTMLSelectElement>(en.approval.reason);
const approve = () => screen.getByRole('button', { name: en.approval.action });
const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
const submit = () => fireEvent.submit(pin().closest('form')!);

describe('a manager’s approval', () => {
  it('shows why, who asks and the figures, with nobody picked and the first name ready for the keys', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: en.approval.title }).textContent).toContain(
      'Below the floor price · asked by Asif Khan',
    );
    expect(screen.getByText('List price').closest('div')!.textContent).toBe('List priceRs 4,500');
    expect(screen.getByTestId('approval-amount').textContent).toBe('Rs 3,800');
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(name(TARIQ)));
    expect(pin().disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(en.approval.pickFirst);
    expect(approve().getAttribute('aria-disabled')).toBe('true');
  });

  it('a name picked with the arrows or a click opens the PIN; Enter approves with the first reason', async () => {
    const { onApprove } = await open();
    await waitFor(() => expect(document.activeElement).toBe(name(TARIQ)));
    key('ArrowRight');
    expect(document.activeElement).toBe(name(IMRAN));
    fireEvent.click(name(IMRAN));
    await waitFor(() => expect(document.activeElement).toBe(pin()));
    expect(name(IMRAN).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe(i18n.t('approval.ownPin', { name: 'Imran Owner' }));
    // Digits only, as a PIN is.
    fireEvent.change(pin(), { target: { value: '43a21' } });
    expect(pin().value).toBe('4321');
    submit();
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith(IMRAN, '4321', 'customer_bargain', null));
  });

  it('a short code typed on the names picks its person', async () => {
    await open();
    await waitFor(() => expect(document.activeElement).toBe(name(TARIQ)));
    key('4');
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
    key('1');
    await waitFor(() => expect(document.activeElement).toBe(pin()));
    expect(name(TARIQ).getAttribute('aria-pressed')).toBe('true');
  });

  it('a short code typed before the names are read picks its person as they come', async () => {
    let read: (people: Approver[]) => void = () => undefined;
    render(
      <I18nextProvider i18n={i18n}>
        <ApprovalDialog
          ask={ASK}
          approvers={() => new Promise((resolve) => (read = resolve))}
          onApprove={() => Promise.resolve({ result: 'approved', failures: 0 })}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('group'));
    key('4');
    key('1');
    read([TARIQ, IMRAN]);
    await waitFor(() => expect(document.activeElement).toBe(pin()));
    expect(name(TARIQ).getAttribute('aria-pressed')).toBe('true');
  });

  it('“Other” needs the reason written, beside it; no other reason asks for a note', async () => {
    const { onApprove } = await open();
    fireEvent.click(name(TARIQ));
    expect(screen.queryByLabelText(en.approval.note)).toBeNull();
    fireEvent.change(reason(), { target: { value: 'other' } });
    fireEvent.change(pin(), { target: { value: '4321' } });
    submit();
    expect(screen.getByRole('alert').textContent).toBe(en.approval.noteRequired);
    expect(document.activeElement).toBe(screen.getByLabelText(en.approval.note));
    expect(onApprove).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(en.approval.note), { target: { value: '  his last pair ' } });
    submit();
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith(TARIQ, '4321', 'other', 'his last pair'));
  });

  it('a wrong PIN says how many tries are left, for whom; the last one locks the name and asks for another', async () => {
    let failures = 3;
    await open({
      onApprove: () => {
        failures++;
        return Promise.resolve({ result: failures === 5 ? 'approver_locked' : 'wrong', failures });
      },
    });
    fireEvent.click(name(TARIQ));
    fireEvent.change(pin(), { target: { value: '0000' } });
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(
      i18n.t('approval.wrong', { count: 1, name: 'Tariq Manager' }),
    );
    expect(pin().value).toBe('');
    fireEvent.change(pin(), { target: { value: '0000' } });
    submit();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        i18n.t('approval.locked', { name: 'Tariq Manager' }),
      ),
    );
    expect(name(TARIQ).disabled).toBe(true);
    expect(pin().disabled).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(name(IMRAN)));
  });

  it('somebody locked already can’t be picked, not by their code either', async () => {
    await open({ people: [{ ...TARIQ, locked: true }, IMRAN] });
    expect(name(TARIQ).disabled).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(name(IMRAN)));
    key('4');
    key('1');
    expect(screen.getByRole('alert').textContent).toBe(i18n.t('approval.locked', { name: 'Tariq Manager' }));
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
  });

  it('nobody here may approve: one line says so; Esc goes back', async () => {
    const { onClose } = await open({ people: [] });
    expect((await screen.findByRole('alert')).textContent).toBe(en.approval.nobody);
    fireEvent.click(screen.getByRole('button', { name: en.dialog.back }));
    expect(onClose).toHaveBeenCalled();
  });

  it('asks for no reason where none is kept (cash given back at the desk)', async () => {
    const { onApprove } = await open({ reasons: [] });
    expect(screen.queryByLabelText(en.approval.reason)).toBeNull();
    fireEvent.click(name(TARIQ));
    fireEvent.change(pin(), { target: { value: '4321' } });
    submit();
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith(TARIQ, '4321', '', null));
  });
});
