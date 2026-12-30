// The printed bill, one for the counter and the back office (W2-74, D-183), with its words (`en.json`) and its look
// (`@erp/print/bill.css`). Each app adds the words to its own and prints the page in its own way.
export { BillPrint, pageOf } from './BillPrint';
export { printJobFromBillView, type CopyBase } from './from-bill-view';
export { BILL_BARS, pageStyle } from './page-style';
export type { BillProfile, PrintJob } from './print-job';
export { default as billWords } from './en.json';
