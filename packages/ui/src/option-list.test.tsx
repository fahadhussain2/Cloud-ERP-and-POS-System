import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OptionList } from './option-list';

// The shared list shows the chosen row (POS-03). W2-76 (D-185): Find bill adds rows while the list is scrolled, and that
// must not throw it back to the chosen one.

interface Row {
  id: string;
}
const rows = (from: number, count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: `r${from + i}` }));
const scrolled = vi.fn<(id: string) => void>();

const list = (items: readonly Row[], selected: number) => (
  <OptionList
    id="rows"
    label="Rows"
    items={items}
    selected={selected}
    itemKey={(r) => r.id}
    onSelect={() => {}}
  >
    {(r) => r.id}
  </OptionList>
);

describe('the list scrolls to the chosen row', () => {
  beforeEach(() => {
    // jsdom has no layout, so no scrolling either.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled(this.textContent);
    };
  });
  afterEach(() => {
    cleanup();
    scrolled.mockClear();
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('when it opens, and when another row is chosen', () => {
    const ten = rows(0, 10);
    const { rerender } = render(list(ten, 0));
    expect(scrolled.mock.calls).toEqual([['r0']]);
    rerender(list(ten, 4));
    expect(scrolled.mock.calls).toEqual([['r0'], ['r4']]);
    // Drawn again, and nothing changed.
    rerender(list(ten, 4));
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it('not when rows are added after the ones there', () => {
    const ten = rows(0, 10);
    const { rerender } = render(list(ten, 2));
    rerender(list([...ten, ...rows(10, 10)], 2));
    expect(screen.getAllByRole('option')).toHaveLength(20);
    expect(scrolled.mock.calls).toEqual([['r2']]);
    // The next choice is seen again.
    rerender(list([...ten, ...rows(10, 10)], 12));
    expect(scrolled.mock.calls).toEqual([['r2'], ['r12']]);
  });

  it('when other rows take their place, as a new search does', () => {
    const { rerender } = render(list(rows(0, 10), 0));
    rerender(list(rows(20, 30), 0));
    expect(scrolled.mock.calls).toEqual([['r0'], ['r20']]);
    // The same first row, found again.
    rerender(list(rows(20, 5), 0));
    expect(scrolled).toHaveBeenCalledTimes(3);
  });
});
