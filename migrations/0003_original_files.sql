-- The original file a document was imported from (a PDF made elsewhere), in
-- R2. Shown beside the PDF invoiceflare draws.
ALTER TABLE documents ADD COLUMN original_key TEXT;
ALTER TABLE documents ADD COLUMN original_name TEXT;
