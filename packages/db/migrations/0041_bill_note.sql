-- The note on a bill (W2-75, D-184, POS-09): what the customer asked for or should know, typed at the counter and
-- printed on the bill, or changed on a correction. NULL is none, as on every bill made before. It is one paragraph of at
-- most 200 characters (`billNote` in packages/domain), apart from `correct_note`, which says why a bill was corrected and
-- never prints. The table's tenant rule, sync and audit are there already (0008) and take the column in.
ALTER TABLE erp.sales_documents
  ADD COLUMN note text CHECK (char_length(note) BETWEEN 1 AND 200);
