import type { Money } from '@erp/domain';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { CounterCustomer } from '../db/customers';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { CustomerDialog, type CustomerChoice } from './CustomerDialog';

// The customer pop-up (`F4`, W2-59 part C, D-169, POS spec §15): the customers billed here lately until something is
// typed, then the matches with the best one selected. Enter never picks Walk-in because a name was typed.

const customer = (id: string, name: string, over: Partial<CounterCustomer> = {}): CounterCustomer => ({
  id,
  code: id.toUpperCase(),
  name,
  phones: ['0300-1234567'],
  city: 'Karachi',
  account: { tierId: 't2', creditAllowed: true, creditLimit: null, offlineDailyCap: 0 as Money },
  balance: 0 as Money,
  ...over,
});
const KHAN = customer('c1', 'Khan Motors');
const REHMAN = customer('c2', 'Rehman Autos', {
  phones: ['0321-7654321'],
  account: { ...KHAN.account, creditAllowed: false },
});
const KHANSONS = customer('c3', 'Khan & Sons', { phones: [], city: null });

const open = (over: Partial<Parameters<typeof CustomerDialog>[0]> = {}) => {
  const chosen: CustomerChoice[] = [];
  let closed = 0;
  render(
    <I18nextProvider i18n={i18n}>
      <CustomerDialog
        customers={[KHANSONS, KHAN, REHMAN]}
        recent={['c2', 'c1']}
        walkInTier="Retail"
        current={null}
        walkinPhone={null}
        onChoose={(c) => chosen.push(c)}
        onClose={() => closed++}
        {...over}
      />
    </I18nextProvider>,
  );
  const d = within(screen.getByRole('dialog'));
  const search = d.getByRole<HTMLInputElement>('combobox', { name: en.customer.search });
  const names = () =>
    d
      .getAllByRole('option')
      .filter((o) => o.id !== 'customer-walk-in')
      .map((o) => o.querySelector('strong')!.textContent);
  const selected = () => d.queryByRole('option', { selected: true })?.querySelector('strong')?.textContent;
  const type = (value: string) => fireEvent.change(search, { target: { value } });
  const enter = () => fireEvent.submit(search.closest('form')!);
  return { d, search, names, selected, type, enter, chosen, closed: () => closed };
};
afterEach(cleanup);

describe('the customer pop-up', () => {
  it('opens on the recent customers, newest first, with Walk-in selected: Enter changes nothing by accident', () => {
    const p = open();
    expect(document.activeElement).toBe(p.search);
    expect(p.d.getByText(en.customer.recent)).toBeDefined();
    expect(p.names()).toEqual(['Rehman Autos', 'Khan Motors']);
    expect(p.selected()).toBe(en.customer.walkIn);
    p.enter();
    expect(p.chosen).toEqual([{ customer: null, walkinPhone: null }]);
  });

  it('typing selects the best match, and Enter picks them', () => {
    const p = open();
    p.type('khan m');
    expect(p.d.getByText('1 match')).toBeDefined();
    expect(p.selected()).toBe('Khan Motors');
    p.enter();
    expect(p.chosen).toEqual([{ customer: KHAN, walkinPhone: null }]);
  });

  it('with no match nobody is selected: Choose looks off and Enter does nothing', () => {
    const p = open();
    p.type('zzz');
    expect(p.d.getByText('No customer matches “zzz”.')).toBeDefined();
    expect(p.selected()).toBeUndefined();
    expect(p.d.getByRole('button', { name: /^Choose/ }).getAttribute('aria-disabled')).toBe('true');
    p.enter();
    expect(p.chosen).toEqual([]);
    // Empty again: as it opened.
    p.type('');
    expect(p.selected()).toBe(en.customer.walkIn);
  });

  it('the bill’s own customer comes first and is selected', () => {
    const p = open({ current: { id: 'c1', code: 'C1', name: 'Khan Motors' } });
    expect(p.names()).toEqual(['Khan Motors', 'Rehman Autos']);
    expect(p.selected()).toBe('Khan Motors');
  });

  it('↓ and ↑ go through the people, then Walk-in, and round again', () => {
    const p = open();
    p.type('khan');
    const seen = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp'].map((key) => {
      fireEvent.keyDown(p.search, { key });
      return p.selected();
    });
    const [first, second] = p.names();
    expect(seen).toEqual([second, en.customer.walkIn, first, en.customer.walkIn]);
  });

  it('a row says who they are without the whole phone, and who buys for cash only; one click picks', () => {
    const p = open();
    const rehman = p.d.getByRole('option', { name: /Rehman/ });
    expect(rehman.textContent).toContain('C2 · Karachi · •••• 4321');
    expect(rehman.textContent).toContain(en.customer.cashOnly);
    expect(p.d.getByRole('option', { name: /Khan Motors/ }).textContent).not.toContain(en.customer.cashOnly);
    fireEvent.click(rehman);
    expect(p.chosen).toEqual([{ customer: REHMAN, walkinPhone: null }]);
  });

  it('a counter that has billed nobody yet says so', () => {
    const p = open({ recent: [] });
    expect(p.d.getByText(en.customer.noRecent)).toBeDefined();
  });

  it('the walk-in’s phone: typing there selects Walk-in; a wrong one says so in place of the prices', () => {
    const p = open({ walkinPhone: '0300 111 2222' });
    const phone = p.d.getByLabelText<HTMLInputElement>(en.customer.walkinPhone);
    const walkIn = () => p.d.getByRole('option', { name: /Walk-in/ }).textContent;
    expect(phone.value).toBe('0300 111 2222');
    expect(walkIn()).toContain('Retail prices, no account');
    p.type('khan');
    fireEvent.focus(phone);
    expect(p.selected()).toBe(en.customer.walkIn);
    fireEvent.change(phone, { target: { value: '12' } });
    p.enter();
    expect(p.chosen).toEqual([]);
    expect(p.d.getByRole('alert').textContent).toBe(en.bill.badPhone);
    expect(walkIn()).not.toContain('Retail prices');
    expect(document.activeElement).toBe(phone);
    fireEvent.change(phone, { target: { value: '+92 300 1234567' } });
    p.enter();
    expect(p.chosen).toEqual([{ customer: null, walkinPhone: '+92 300 1234567' }]);
  });
});
