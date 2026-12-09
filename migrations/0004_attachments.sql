-- Files kept with a record: cheque photos and transfer slips on payments,
-- signed copies on documents, receipts on expenses, contracts and POs on
-- customers. The bytes are in R2 (r2_key, under the business's b/<id>/
-- prefix); this table says whose they are.
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  -- 'document' covers invoices, quotes and credit notes (documents.kind).
  entity_type TEXT NOT NULL CHECK (entity_type IN ('document', 'payment', 'expense', 'customer')),
  entity_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  -- Sniffed from the file's bytes, not taken from the browser.
  mime TEXT NOT NULL,
  -- Bytes; 0 for receipts moved here from expenses (their size was never kept).
  size INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  -- Shown on the document's public link (documents only). Off unless ticked.
  in_share INTEGER NOT NULL DEFAULT 0 CHECK (in_share IN (0, 1)),
  -- Attached when the document is emailed (documents only). Off unless ticked.
  in_email INTEGER NOT NULL DEFAULT 0 CHECK (in_email IN (0, 1)),
  uploaded_by TEXT NOT NULL,
  uploaded_at INTEGER NOT NULL
);
CREATE INDEX attachments_entity ON attachments (business_id, entity_type, entity_id, uploaded_at);

-- Existing expense receipts become the expense's first attachment. The R2
-- object stays where it is; expenses.receipt_* are no longer read.
INSERT INTO attachments (id, business_id, entity_type, entity_id, r2_key, filename, mime, size,
  uploaded_by, uploaded_at)
SELECT 'rc' || lower(hex(randomblob(10))), business_id, 'expense', id, receipt_key,
  COALESCE(NULLIF(receipt_name, ''), 'receipt'), COALESCE(receipt_type, 'application/octet-stream'),
  0, created_by, updated_at
FROM expenses WHERE receipt_key IS NOT NULL;
