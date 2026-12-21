// Posting engine: document -> stock, party and GL entries (server only, CLAUDE.md rule 4).
export {
  postCustomerReceipt,
  postExpense,
  postFundTransfer,
  postJournalVoucher,
  postReversal,
} from './accounting';
export { postCashMovement, postCollection, postSession } from './cash';
export { averageAfterReceipt } from './cost';
export {
  holdPostingOrder,
  postDocument,
  postPending,
  waitingReturns,
  type PostOutcome,
  type SourceType,
} from './db/post';
export { REVERSIBLE, type ReversibleType } from './db/load';
export { writeFloors } from './db/write';
export { applyRebuild, checkRebuild, RebuildRefused, type RebuildCheck } from './db/rebuild';
export { DeleteRefused, deleteShop, type DeleteReport } from './db/delete-shop';
export { KEPT_TABLES, markLive, WIPED_TABLES, WipeRefused, wipePilot, type WipeReport } from './db/wipe';
export { postHandover } from './handover';
export { postOpening } from './opening';
export {
  postGoodsReceipt,
  postPurchaseReturn,
  postReceiptAmendment,
  postReturnAmendment,
  postSupplierPayment,
} from './purchasing';
export { emptyState, replay, type ReplayStep } from './replay';
export { postSale } from './sale';
export { postReturnCorrection, returnStock } from './return-correction';
export { postSaleCorrection, saleOut } from './sale-correction';
export { postStockAdjustment, postStockTransfer } from './stock';
export { postVoid } from './void';
export type {
  CostState,
  JournalLine,
  LedgerState,
  PartyEntry,
  PartyRole,
  Posting,
  PostingCashMovement,
  PostingCollection,
  PostingContext,
  PostingCustomerReceipt,
  PostingError,
  PostingExpense,
  PostingFundTransfer,
  PostingJournalVoucher,
  PostingReversal,
  PostingException,
  PostingHandover,
  PostingOpening,
  PostingReceiptAmendment,
  PostingReturnAmendment,
  LastPurchase,
  PostingResult,
  PostingRole,
  PostingSale,
  PostingReturnCorrection,
  PostingSaleCorrection,
  PostingSaleLine,
  PostingSessionEvent,
  PostingStockAdjustment,
  PostingStockTransfer,
  PostingVoid,
  StockMovement,
} from './types';
