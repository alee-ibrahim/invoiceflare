-- invoiceflare schema.
--
-- Conventions:
--   money      INTEGER minor units (laari or cents) in the row's own currency
--   *_mvr      the same amount converted to MVR, for MIRA returns and balances
--   rates      INTEGER basis points (800 = 8%)
--   fx         INTEGER MVR per one unit of the currency, times 10000 (15.42 -> 154200)
--   dates      TEXT 'YYYY-MM-DD' (calendar dates, the business's own zone)
--   *_at       INTEGER milliseconds since the epoch

-- One install serves any number of businesses. Every business-owned row
-- carries business_id, and every query is scoped by it (src/server).

-- Businesses: their details, numbering and defaults.
CREATE TABLE businesses (
  id TEXT PRIMARY KEY,
  -- In every URL: /b/<slug>/...
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  tin TEXT NOT NULL DEFAULT '',
  gst_registered INTEGER NOT NULL DEFAULT 1,
  gst_sector TEXT NOT NULL DEFAULT 'general' CHECK (gst_sector IN ('general', 'tourism')),
  filing_period TEXT NOT NULL DEFAULT 'quarterly' CHECK (filing_period IN ('monthly', 'quarterly')),
  default_tax_rate INTEGER NOT NULL DEFAULT 800,
  logo_key TEXT,
  logo_type TEXT,
  -- JSON: [{ "bank": "BML", "accountName": "...", "accountNumber": "...", "currency": "MVR" }]
  bank_accounts TEXT NOT NULL DEFAULT '[]',
  invoice_prefix TEXT NOT NULL DEFAULT 'INV-{YYYY}-',
  invoice_next INTEGER NOT NULL DEFAULT 1,
  quote_prefix TEXT NOT NULL DEFAULT 'QUO-{YYYY}-',
  quote_next INTEGER NOT NULL DEFAULT 1,
  credit_prefix TEXT NOT NULL DEFAULT 'CN-{YYYY}-',
  credit_next INTEGER NOT NULL DEFAULT 1,
  number_padding INTEGER NOT NULL DEFAULT 4,
  payment_terms_days INTEGER NOT NULL DEFAULT 30,
  quote_validity_days INTEGER NOT NULL DEFAULT 30,
  invoice_terms TEXT NOT NULL DEFAULT '',
  quote_terms TEXT NOT NULL DEFAULT '',
  footer_note TEXT NOT NULL DEFAULT 'Thank you for your business!',
  usd_rate INTEGER NOT NULL DEFAULT 154200,
  time_zone TEXT NOT NULL DEFAULT 'Indian/Maldives',
  email_provider TEXT NOT NULL DEFAULT 'none' CHECK (email_provider IN ('none', 'cloudflare', 'resend')),
  email_from_name TEXT NOT NULL DEFAULT '',
  email_from_address TEXT NOT NULL DEFAULT '',
  email_reply_to TEXT NOT NULL DEFAULT '',
  reminders_enabled INTEGER NOT NULL DEFAULT 1,
  -- Days after the due date on which an overdue reminder goes out.
  reminder_days TEXT NOT NULL DEFAULT '1,7,14,30',
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  updated_at INTEGER,
  updated_by TEXT,
  archived_at INTEGER
);

-- People. Access decides who can sign in; this table and memberships decide
-- what they may do. An admin runs the install: creates businesses and adds
-- their owners.
CREATE TABLE users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  is_admin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  last_seen_at INTEGER
);

-- Roles are per business.
CREATE TABLE memberships (
  business_id TEXT NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  email TEXT NOT NULL REFERENCES users (email) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'accountant', 'staff')),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  PRIMARY KEY (business_id, email)
);

CREATE INDEX memberships_email ON memberships (email);

-- A business's own hostnames, besides <slug>.BASE_DOMAIN (which needs no row).
-- Requests to a verified hostname reach that business only.
CREATE TABLE business_domains (
  hostname TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'custom' CHECK (kind IN ('subdomain', 'custom')),
  verified INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  -- A hostname outside the Access application on CONSOLE_HOST has its own.
  access_team TEXT,
  access_aud TEXT,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL
);

CREATE INDEX business_domains_business ON business_domains (business_id);

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  name TEXT NOT NULL,
  tin TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'MVR' CHECK (currency IN ('MVR', 'USD')),
  payment_terms_days INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);

CREATE INDEX customers_name ON customers (business_id, name COLLATE NOCASE);

-- People at a customer, and which documents each of them gets.
CREATE TABLE customer_contacts (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  -- Comma-separated.
  emails TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  gets_invoices INTEGER NOT NULL DEFAULT 1,
  gets_quotes INTEGER NOT NULL DEFAULT 1,
  gets_statements INTEGER NOT NULL DEFAULT 1,
  gets_reminders INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX customer_contacts_customer ON customer_contacts (customer_id, position);

-- Quotes, invoices and credit notes.
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  kind TEXT NOT NULL CHECK (kind IN ('quote', 'invoice', 'credit_note')),
  -- Assigned when the document is first issued; drafts have none.
  number TEXT,
  status TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers (id),
  -- The customer as billed, frozen with the document.
  customer_name TEXT NOT NULL,
  customer_tin TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '',
  issue_date TEXT NOT NULL,
  due_date TEXT,
  valid_until TEXT,
  reference TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'MVR' CHECK (currency IN ('MVR', 'USD')),
  exchange_rate INTEGER NOT NULL DEFAULT 10000,
  tax_mode TEXT NOT NULL DEFAULT 'document' CHECK (tax_mode IN ('line', 'document')),
  subtotal INTEGER NOT NULL DEFAULT 0,
  tax_total INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  subtotal_mvr INTEGER NOT NULL DEFAULT 0,
  tax_total_mvr INTEGER NOT NULL DEFAULT 0,
  total_mvr INTEGER NOT NULL DEFAULT 0,
  -- Invoices: payments and issued credit notes against them, in the document's currency.
  paid INTEGER NOT NULL DEFAULT 0,
  credited INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT '',
  source_quote_id TEXT REFERENCES documents (id),
  converted_invoice_id TEXT REFERENCES documents (id),
  credited_invoice_id TEXT REFERENCES documents (id),
  recurring_id TEXT,
  share_token TEXT UNIQUE,
  issued_at INTEGER,
  sent_at INTEGER,
  voided_at INTEGER,
  last_reminder_at INTEGER,
  reminders_sent INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX documents_number ON documents (business_id, number) WHERE number IS NOT NULL;
CREATE INDEX documents_kind_date ON documents (business_id, kind, issue_date DESC, created_at DESC);
CREATE INDEX documents_kind_status ON documents (business_id, kind, status);
CREATE INDEX documents_customer ON documents (customer_id, issue_date);
CREATE INDEX documents_credited ON documents (credited_invoice_id) WHERE credited_invoice_id IS NOT NULL;

CREATE TABLE document_lines (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  description TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  -- Thousandths: 2.5 -> 2500.
  quantity INTEGER NOT NULL,
  rate INTEGER NOT NULL,
  tax_category TEXT NOT NULL DEFAULT 'standard'
    CHECK (tax_category IN ('standard', 'zero', 'exempt', 'out_of_scope')),
  tax_rate INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL,
  tax INTEGER NOT NULL
);

CREATE INDEX document_lines_document ON document_lines (document_id, position);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  invoice_id TEXT NOT NULL REFERENCES documents (id),
  customer_id TEXT NOT NULL REFERENCES customers (id),
  date TEXT NOT NULL,
  -- In the invoice's currency.
  amount INTEGER NOT NULL CHECK (amount > 0),
  amount_mvr INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('bank_transfer', 'cash', 'cheque', 'card', 'other')),
  bank TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX payments_invoice ON payments (invoice_id);
CREATE INDEX payments_customer_date ON payments (customer_id, date);
CREATE INDEX payments_date ON payments (business_id, date);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  date TEXT NOT NULL,
  vendor TEXT NOT NULL,
  vendor_tin TEXT NOT NULL DEFAULT '',
  bill_number TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'MVR' CHECK (currency IN ('MVR', 'USD')),
  exchange_rate INTEGER NOT NULL DEFAULT 10000,
  -- Including GST.
  amount INTEGER NOT NULL CHECK (amount >= 0),
  gst INTEGER NOT NULL DEFAULT 0 CHECK (gst >= 0),
  amount_mvr INTEGER NOT NULL,
  gst_mvr INTEGER NOT NULL,
  -- Input tax can be claimed only with a full tax invoice, for a taxable activity.
  gst_claimable INTEGER NOT NULL DEFAULT 1,
  payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
  receipt_key TEXT,
  receipt_type TEXT,
  receipt_name TEXT,
  recurring_id TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX expenses_date ON expenses (business_id, date DESC);
CREATE INDEX expenses_category ON expenses (business_id, category, date);

-- Schedules for invoices, quotes and expenses, run by the daily cron.
CREATE TABLE recurring (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  kind TEXT NOT NULL CHECK (kind IN ('invoice', 'quote', 'expense')),
  name TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'quarterly', 'yearly')),
  every INTEGER NOT NULL DEFAULT 1 CHECK (every >= 1),
  start_date TEXT NOT NULL,
  end_date TEXT,
  next_date TEXT,
  -- Invoices and quotes: create a draft, or issue and email it.
  action TEXT NOT NULL DEFAULT 'draft' CHECK (action IN ('draft', 'send')),
  -- JSON: what to create each time (src/lib/schemas.ts, recurringTemplate).
  template TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  runs INTEGER NOT NULL DEFAULT 0,
  last_run_date TEXT,
  last_error TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX recurring_due ON recurring (active, next_date);
CREATE INDEX recurring_business ON recurring (business_id);

CREATE TABLE email_log (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  at INTEGER NOT NULL,
  document_id TEXT,
  customer_id TEXT,
  kind TEXT NOT NULL,
  to_addrs TEXT NOT NULL,
  cc_addrs TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  error TEXT,
  message_id TEXT,
  sent_by TEXT NOT NULL
);

CREATE INDEX email_log_document ON email_log (document_id, at DESC);
CREATE INDEX email_log_at ON email_log (at DESC);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- NULL for install-level changes (businesses, admins).
  business_id TEXT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL,
  -- JSON, optional: what changed.
  details TEXT
);

CREATE INDEX audit_log_at ON audit_log (business_id, at DESC);
CREATE INDEX audit_log_entity ON audit_log (entity, entity_id, at DESC);
