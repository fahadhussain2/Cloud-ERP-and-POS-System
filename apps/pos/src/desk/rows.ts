/** The looks the bills' list and the fitters' share (W2-66, W2-68): boxes with a name, rows with an amount at the end. */
export const listClass = {
  list: 'min-h-0 flex-1 overflow-y-auto px-3.5 pb-1',
  box: 'mb-2.5 overflow-hidden rounded-xl border border-box',
  head: 'flex h-[34px] items-center justify-between gap-2.5 bg-bg px-3.5 text-[13px] text-key-ink tabular-nums',
  name: 'truncate text-sm font-semibold text-ink',
};
export const rowClass =
  'group grid h-[42px] scroll-my-11 cursor-pointer items-center gap-3 border-t border-line px-3.5 hover:bg-bg aria-selected:strip aria-selected:bg-select';
export const tagClass = 'rounded-full px-2 text-xs leading-[18px] font-semibold whitespace-nowrap';
