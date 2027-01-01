-- The customer's contact person, phone and email as printed, frozen with the
-- document like their name, TIN and address.
ALTER TABLE documents ADD COLUMN customer_contact TEXT NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN customer_phone TEXT NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN customer_email TEXT NOT NULL DEFAULT '';

-- Documents that can still be edited take them from the customer, by the same
-- rule as `customerParty` (src/server/customers.ts). Final ones stay as issued.
UPDATE documents SET
  customer_contact = COALESCE((
    SELECT k.name FROM customer_contacts k
    WHERE k.customer_id = documents.customer_id
      AND CASE documents.kind WHEN 'quote' THEN k.gets_quotes ELSE k.gets_invoices END = 1
    ORDER BY k.position LIMIT 1), ''),
  customer_phone = COALESCE(
    (SELECT NULLIF(c.phone, '') FROM customers c WHERE c.id = documents.customer_id),
    (SELECT k.phone FROM customer_contacts k
     WHERE k.customer_id = documents.customer_id
       AND CASE documents.kind WHEN 'quote' THEN k.gets_quotes ELSE k.gets_invoices END = 1
     ORDER BY k.position LIMIT 1), ''),
  customer_email = COALESCE(
    (SELECT NULLIF(c.email, '') FROM customers c WHERE c.id = documents.customer_id),
    (SELECT trim(substr(k.emails, 1, instr(k.emails || ',', ',') - 1)) FROM customer_contacts k
     WHERE k.customer_id = documents.customer_id
       AND CASE documents.kind WHEN 'quote' THEN k.gets_quotes ELSE k.gets_invoices END = 1
     ORDER BY k.position LIMIT 1), '')
WHERE status = 'draft'
  OR (kind = 'quote' AND status = 'sent' AND converted_invoice_id IS NULL);
