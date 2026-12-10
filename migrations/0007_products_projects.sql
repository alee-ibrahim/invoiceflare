-- A product list (catalogue) and projects, per business.
--
-- Products fill a document line (description, unit, rate, GST) and lines keep
-- the product they came from, so "Sales by item" can group by product. A
-- line's own text stays editable and is what is printed.
--
-- Projects group invoices, quotes and expenses (and, through the invoices,
-- payments) to show what a piece of work has earned and spent.
--
-- Both map one to one from Invoice Ninja products and projects; see
-- docs/invoice-ninja.md.

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  name TEXT NOT NULL,
  -- Bundle, Roll, Bag, Pack…: copied to the line's unit.
  unit TEXT NOT NULL DEFAULT '',
  -- Optional SKU or product key, unique in the business when given.
  code TEXT NOT NULL DEFAULT '',
  -- Extra text for the line (a second description line), optional.
  notes TEXT NOT NULL DEFAULT '',
  -- Default rate excluding GST, in minor units of the document's currency.
  rate INTEGER NOT NULL DEFAULT 0,
  tax_category TEXT NOT NULL DEFAULT 'standard'
    CHECK (tax_category IN ('standard', 'zero', 'exempt', 'out_of_scope')),
  tax_rate INTEGER NOT NULL DEFAULT 800,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX products_name ON products (business_id, name COLLATE NOCASE);
CREATE UNIQUE INDEX products_code ON products (business_id, code COLLATE NOCASE) WHERE code <> '';

ALTER TABLE document_lines ADD COLUMN product_id TEXT REFERENCES products (id);
CREATE INDEX document_lines_product ON document_lines (product_id) WHERE product_id IS NOT NULL;

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  name TEXT NOT NULL,
  customer_id TEXT REFERENCES customers (id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  -- MVR minor units; NULL for none.
  budget INTEGER CHECK (budget IS NULL OR budget >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX projects_name ON projects (business_id, status, name COLLATE NOCASE);

-- Invoices and quotes (credit notes follow the invoice they credit).
ALTER TABLE documents ADD COLUMN project_id TEXT REFERENCES projects (id);
CREATE INDEX documents_project ON documents (project_id, kind) WHERE project_id IS NOT NULL;

ALTER TABLE expenses ADD COLUMN project_id TEXT REFERENCES projects (id);
CREATE INDEX expenses_project ON expenses (project_id, date) WHERE project_id IS NOT NULL;
