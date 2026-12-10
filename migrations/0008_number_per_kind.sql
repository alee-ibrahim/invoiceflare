-- A document number is unique within its kind, not across kinds. Invoice
-- Ninja (and paper books) number quotes, invoices and credit notes in their
-- own series, so a business moved from it can have both an invoice "0001"
-- and a quote "0001". Relaxing the index is safe for existing data.
DROP INDEX documents_number;
CREATE UNIQUE INDEX documents_number ON documents (business_id, kind, number) WHERE number IS NOT NULL;
