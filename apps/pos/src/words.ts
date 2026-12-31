import { billWords } from '@erp/print/bill';

import own from './locales/en.json';

// The counter's words: its own, and those of the printed bill, which the back office prints too (W2-74, D-183).
export const en = {
  ...own,
  print: { ...billWords.print, ...own.print },
  return: { ...billWords.return, ...own.return },
};
