import { screen, waitFor, type ByRoleOptions } from '@testing-library/react';

/**
 * A report's list once its rows are in. The list shows its headings while it loads (W2-44 part B, D-153), so finding
 * the table alone no longer means the answer has come.
 */
export function findList(options: ByRoleOptions): Promise<HTMLElement> {
  return waitFor(() => {
    const table = screen.getByRole('table', options);
    if (table.getAttribute('aria-busy') === 'true') throw new Error('The list is still loading.');
    return table;
  });
}
