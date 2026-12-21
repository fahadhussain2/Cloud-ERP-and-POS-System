-- 0037 A void of a return or exchange (W2-54 bug fix): the counter offered it, but the server refused the void.
-- The server now takes it while the refund is still at the desk. A refund paid out for a voided return all the same
-- (the void or the payout came offline) is accepted and flagged, never refused (rule 7): refund_paid_for_void.
ALTER TABLE erp.exceptions DROP CONSTRAINT exceptions_kind_check;
ALTER TABLE erp.exceptions ADD CONSTRAINT exceptions_kind_check CHECK (kind IN ('below_floor_no_override',
  'discount_over_limit', 'document_inconsistent', 'credit_limit_exceeded', 'offline_cap_exceeded', 'negative_stock',
  'missing_handover', 'handover_amount_mismatch', 'cash_received_for_void', 'seq_gap', 'clock_skew',
  'revoked_device_doc', 'bad_signature', 'no_cost', 'posting_failed', 'posted_after_lock', 'duplicate_handover',
  'handover_not_permitted', 'cash_not_permitted', 'float_mismatch', 'void_not_permitted', 'duplicate_void',
  'return_over_quantity', 'return_original_invalid', 'return_price_mismatch', 'return_not_permitted',
  'refund_before_payment', 'void_cash_duplicate', 'void_cash_not_voided', 'void_cash_without_handover',
  'void_cash_amount_mismatch', 'bank_missing', 'bank_not_linked', 'unknown_fitter', 'labour_over_limit',
  'fitter_overpaid', 'void_of_corrected_bill', 'return_of_corrected_bill', 'refund_paid_for_void'));
