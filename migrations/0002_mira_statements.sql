-- What MIRA's Input and Output Tax Statements need beyond the first schema.

-- "Your Taxable Activity Number", from the GST registration certificate.
ALTER TABLE businesses ADD COLUMN taxable_activity_number TEXT NOT NULL DEFAULT '';

-- The rate the supplier charged (basis points), for the statement's
-- "GST charged at 6% / 8% / 12% / 16% / 17%" columns.
ALTER TABLE expenses ADD COLUMN gst_rate INTEGER NOT NULL DEFAULT 800;

-- Whether the input tax relates to revenue or capital expenditure.
ALTER TABLE expenses ADD COLUMN expenditure TEXT NOT NULL DEFAULT 'revenue'
  CHECK (expenditure IN ('revenue', 'capital'));
