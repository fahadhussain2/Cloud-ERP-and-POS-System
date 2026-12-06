import type { LabelsView } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { notify, Toaster } from '../ui';
import { LabelsScreen } from './LabelsScreen';

// Printing item labels (W1-17, CAT-08) over a fake API: a posted receipt's labels with their counts, the preview in
// the legacy layout (shop and supplier abbreviations, the Code 39 barcode, the item name), a count changed before
// printing, a line that can't print, and the template only the owner changes (owner answer 5).

const TEMPLATE = {
  widthMm: 40,
  heightMm: 28,
  marginMm: 1,
  shopAbbr: 'DCAC',
  showName: true,
  labelMakerBarcoded: true,
};
const RECEIPT: LabelsView = {
  source: { number: 'GR000001', supplier: 'Naveed Glass' },
  template: TEMPLATE,
  lines: [
    {
      itemId: 'i1',
      code: 'ABEA001',
      name: 'ADJUSTER BEARING SALOON',
      supplierAbbr: 'NG',
      count: 2,
      problems: [],
      warnings: [],
    },
    {
      itemId: 'i2',
      code: 'AB#2',
      name: 'OLD LEGACY CODE',
      supplierAbbr: 'NG',
      count: 3,
      problems: ['code_unprintable'],
      warnings: [],
    },
    {
      itemId: 'i3',
      code: 'OIL050',
      name: 'ENGINE OIL',
      supplierAbbr: null,
      count: 1,
      problems: [],
      warnings: ['supplier_abbr_missing'],
    },
  ],
};

function fakeApi(answers: Record<string, { status: number; body: unknown }> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    if (answers[key]) return Promise.resolve(answers[key]);
    if (key === 'GET /api/catalog/labels/receipt') return Promise.resolve({ status: 200, body: RECEIPT });
    if (key === 'GET /api/catalog/labels/template') return Promise.resolve({ status: 200, body: TEMPLATE });
    return Promise.resolve({ status: 200, body: { ...RECEIPT, source: null } });
  };
  return { api, calls };
}

const show = (ui: ReactElement) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
afterEach(cleanup);

const preview = () => screen.getByRole('region', { name: en.labels.preview });
const labelsIn = (el: HTMLElement) => within(el).queryAllByRole('img', { name: /^Label / });

describe('labels for a posted receipt', () => {
  it('lists the lines with their counts and shows one label per piece in the legacy layout', async () => {
    const f = fakeApi();
    show(<LabelsScreen api={f.api} source={{ receipt: 'GR000001' }} permissions={['cat.label.print']} />);
    expect(await screen.findByText(/GR000001/)).toBeDefined();
    expect(f.calls[0]!.path).toBe('/api/catalog/labels/receipt?receipt=GR000001');
    // ABEA001 × 2 and OIL050 × 1; the line that can't print is left out.
    const labels = labelsIn(preview());
    expect(labels).toHaveLength(3);
    const first = labels[0]!;
    expect(within(first).getByText('DCAC')).toBeDefined();
    expect(within(first).getByText('NG')).toBeDefined();
    // The code as legacy prints it: between Code 39's start and stop stars, one character per cell across the width.
    const code = first.querySelector('.item-label-code')!;
    expect(code.textContent).toBe('*ABEA001*');
    expect(code.children).toHaveLength(9);
    // Under the bars only, not under the quiet zones (owner review, 2026-11-07): 10 of 149.5 units on each side.
    expect((code as HTMLElement).style.getPropertyValue('--quiet')).toBe('6.689%');
    expect(within(first).getByText('ADJUSTER BEARING SALOON')).toBeDefined();
    expect(first.querySelector('svg rect')).not.toBeNull();
    expect(screen.getByText(en.labels.problems.code_unprintable)).toBeDefined();
    expect(screen.getByText(en.labels.warnings.supplier_abbr_missing)).toBeDefined();
    expect(screen.getByText('3 labels')).toBeDefined();
  });

  it('a changed count or supplier abbreviation changes the labels', async () => {
    show(
      <LabelsScreen api={fakeApi().api} source={{ receipt: 'GR000001' }} permissions={['cat.label.print']} />,
    );
    await screen.findByText(/GR000001/);
    fireEvent.change(screen.getByLabelText('Labels for ABEA001'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Supplier abbreviation for OIL050'), {
      target: { value: 'dcen' },
    });
    expect(labelsIn(preview())).toHaveLength(6);
    expect(within(preview()).getByText('DCEN')).toBeDefined();
    expect(screen.queryByText(en.labels.warnings.supplier_abbr_missing)).toBeNull();
    expect(screen.getByText('6 labels')).toBeDefined();
  });

  it('prints with the browser, the page the size of one label', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    show(
      <LabelsScreen api={fakeApi().api} source={{ receipt: 'GR000001' }} permissions={['cat.label.print']} />,
    );
    await screen.findByText(/GR000001/);
    fireEvent.click(screen.getByRole('button', { name: en.labels.print }));
    expect(print).toHaveBeenCalledOnce();
    // The page size is added by an effect once the labels are drawn, which a busy CI can run late (2026-11-07).
    await waitFor(() => expect(document.head.innerHTML).toContain('size: 40mm 28mm'));
    print.mockRestore();
  });

  it('a draft receipt says to post it first', async () => {
    show(
      <LabelsScreen
        api={
          fakeApi({ 'GET /api/catalog/labels/receipt': { status: 409, body: { error: 'not_posted' } } }).api
        }
        source={{ receipt: 'GR000009' }}
        permissions={['cat.label.print']}
      />,
    );
    expect(await screen.findByText(en.labels.errors.not_posted)).toBeDefined();
  });

  it('a receipt number typed in loads its labels', async () => {
    const f = fakeApi();
    show(<LabelsScreen api={f.api} source={null} permissions={['cat.label.print']} />);
    fireEvent.change(screen.getByLabelText(en.labels.receiptNumber), { target: { value: 'gr000001' } });
    fireEvent.click(screen.getByRole('button', { name: en.labels.load }));
    expect(await screen.findByText(/Naveed Glass/)).toBeDefined();
    expect(f.calls.at(-1)!.path).toBe('/api/catalog/labels/receipt?receipt=gr000001');
  });
});

describe('a long item name (W2-30, owner 2026-12-06, D-142)', () => {
  // A fake canvas: each character is 0.6 of the font size wide, in px (96 px = 25.4 mm). The label is 40 mm with 1 mm
  // margins, so 38 mm of name: 23 characters fit at 6 pt, 40 at 5.75 pt, 50 need two lines.
  const fakeCanvas = () => {
    const ctx = { font: '', measureText: (s: string) => ({ width: s.length * parseFloat(ctx.font) * 0.6 }) };
    return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  };
  const named = (name: string): LabelsView => ({
    ...RECEIPT,
    lines: [{ ...RECEIPT.lines[0]!, name, count: 1 }],
  });
  const nameOn = async (name: string) => {
    const canvas = fakeCanvas();
    const api = fakeApi({ 'GET /api/catalog/labels/receipt': { status: 200, body: named(name) } }).api;
    show(<LabelsScreen api={api} source={{ receipt: 'GR000001' }} permissions={['cat.label.print']} />);
    await waitFor(() => expect(labelsIn(preview())).toHaveLength(1));
    const el = labelsIn(preview())[0]!.querySelector<HTMLElement>('.item-label-name')!;
    canvas.mockRestore();
    return el;
  };

  it('a name that fits prints at 6 pt on one line', async () => {
    const el = await nameOn('ADJUSTER BEARING SALOON');
    expect(el.style.fontSize).toBe('6pt');
    expect(el.dataset.lines).toBe('1');
  });

  it('a little too long prints smaller, on one line', async () => {
    const el = await nameOn('CLUSTER BEARING SALOON 1.6 (16620-22010)');
    expect(el.style.fontSize).toBe('5.75pt');
    expect(el.dataset.lines).toBe('1');
    expect(el.textContent).toBe('CLUSTER BEARING SALOON 1.6 (16620-22010)');
  });

  it('too long at 5 pt prints whole on two lines at 5 pt', async () => {
    const el = await nameOn('CLUSTER BEARING SALOON 1.6 (16620-22010) COROLLA 08');
    expect(el.style.fontSize).toBe('5pt');
    expect(el.dataset.lines).toBe('2');
    expect(el.textContent).toBe('CLUSTER BEARING SALOON 1.6 (16620-22010) COROLLA 08');
  });
});

describe('a relabel of items', () => {
  // W2-30 (owner, 2026-12-06, D-142): a relabel starts with no supplier abbreviation, so none is asked for.
  it('says nothing about a missing supplier abbreviation', async () => {
    show(
      <LabelsScreen api={fakeApi().api} source={{ items: ['i1', 'i3'] }} permissions={['cat.label.print']} />,
    );
    await waitFor(() => expect(labelsIn(preview()).length).toBeGreaterThan(0));
    expect(screen.getByLabelText('Supplier abbreviation for OIL050')).toBeDefined();
    expect(screen.queryByText(en.labels.warnings.supplier_abbr_missing)).toBeNull();
  });

  it('asks for the items picked on the items screen', async () => {
    const f = fakeApi();
    show(<LabelsScreen api={f.api} source={{ items: ['i1', 'i3'] }} permissions={['cat.label.print']} />);
    await waitFor(() => expect(labelsIn(preview()).length).toBeGreaterThan(0));
    expect(f.calls[0]).toMatchObject({
      method: 'POST',
      path: '/api/catalog/labels/items',
      body: { itemIds: ['i1', 'i3'] },
    });
  });
});

describe('the label template', () => {
  it('is not offered without admin.settings', async () => {
    show(
      <LabelsScreen api={fakeApi().api} source={{ receipt: 'GR000001' }} permissions={['cat.label.print']} />,
    );
    await screen.findByText(/GR000001/);
    expect(screen.queryByRole('button', { name: en.labels.template.edit })).toBeNull();
  });

  it('the owner changes it in a dialog, and the labels follow', async () => {
    const saved = { ...TEMPLATE, shopAbbr: 'DXA', showName: false };
    const f = fakeApi({ 'PUT /api/catalog/labels/template': { status: 200, body: saved } });
    show(
      <LabelsScreen
        api={f.api}
        source={{ receipt: 'GR000001' }}
        permissions={['cat.label.print', 'admin.settings']}
      />,
    );
    await screen.findByText(/GR000001/);
    fireEvent.click(screen.getByRole('button', { name: en.labels.template.edit }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(en.labels.template.shopAbbr), {
      target: { value: 'dxa' },
    });
    fireEvent.click(within(dialog).getByLabelText(en.labels.template.showName));
    fireEvent.click(within(dialog).getByRole('button', { name: en.labels.template.save }));
    await waitFor(() => expect(within(preview()).getAllByText('DXA').length).toBe(3));
    expect(f.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      ...TEMPLATE,
      shopAbbr: 'dxa',
      showName: false,
    });
    expect(within(preview()).queryByText('ADJUSTER BEARING SALOON')).toBeNull();
  });

  it('shows what the API refused', async () => {
    const f = fakeApi({
      'PUT /api/catalog/labels/template': {
        status: 400,
        body: { error: 'invalid', problems: ['width_out_of_range'] },
      },
    });
    show(
      <LabelsScreen
        api={f.api}
        source={{ receipt: 'GR000001' }}
        permissions={['cat.label.print', 'admin.settings']}
      />,
    );
    await screen.findByText(/GR000001/);
    fireEvent.click(screen.getByRole('button', { name: en.labels.template.edit }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.labels.template.save }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      en.labels.template.problems.width_out_of_range,
    );
  });
});

// W2-26 (D-138): saving the label layout says so in the frame's green toast (W2-12, owner answer 6).
describe('a message after saving the label layout (W2-26, D-138)', () => {
  afterEach(() => notify.clear());

  it('says the layout is saved', async () => {
    const f = fakeApi({ 'PUT /api/catalog/labels/template': { status: 200, body: TEMPLATE } });
    render(
      <I18nextProvider i18n={i18n}>
        <LabelsScreen
          api={f.api}
          source={{ receipt: 'GR000001' }}
          permissions={['cat.label.print', 'admin.settings']}
        />
        <Toaster />
      </I18nextProvider>,
    );
    await screen.findByText(/GR000001/);
    fireEvent.click(screen.getByRole('button', { name: en.labels.template.edit }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.labels.template.save }));
    const el = await screen.findByText('Label layout saved.');
    expect(el.closest('[data-toaster] [role="status"]')).not.toBeNull();
  });
});
