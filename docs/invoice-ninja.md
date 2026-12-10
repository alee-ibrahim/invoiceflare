# Moving from Invoice Ninja

Not built yet: this is how an import from Invoice Ninja v5 (its API, `/api/v1/...`) would map
onto invoiceflare's tables, so the schema stays ready for it. Every record goes into one
business; ids are new, and the import keeps an Invoice Ninja id → invoiceflare id map while it
runs (and in each record's audit row) so it can be re-run without duplicates.

| Invoice Ninja                      | invoiceflare                       | Notes                                                                                                                                                                                                                                |
| :--------------------------------- | :--------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client                             | `customers`                        | `name`, `vat_number` → `tin`, address lines → `address`, `currency_id` → MVR or USD, `public_notes`/`private_notes` → `notes`.                                                                                                       |
| Client contacts                    | `customer_contacts`                | One per contact; `email` → `emails`; the "send email" flag → the four "gets …" flags.                                                                                                                                                |
| Product                            | `products`                         | `product_key` → `code` (and `name` when there is no better one), `notes` → `name` (first line) and `notes` (the rest), `price` → `rate`, `tax_rate1` → GST rate.                                                                     |
| Project                            | `projects`                         | `name`, `client_id` → `customer_id`, `budgeted_hours` × `task_rate` → `budget` when both are set, `public_notes` + `private_notes` → `notes`, archived → `closed`.                                                                   |
| Invoice                            | `documents` (`kind = invoice`)     | `number`, `date` → `issue_date`, `due_date`, `po_number` → `reference`, `project_id`, `exchange_rate`. Status from the figures (`refreshInvoice`), never copied.                                                                     |
| Invoice `line_items`               | `document_lines`                   | `notes` → `description`, `quantity` × 1000, `cost` → `rate`, `tax_rate1` → GST; a `product_key` that matches a product → `product_id`. Totals recomputed by `computeTotals`.                                                         |
| Quote                              | `documents` (`kind = quote`)       | As invoices; a converted quote links its invoice (`converted_invoice_id`).                                                                                                                                                           |
| Credit                             | `documents` (`kind = credit_note`) | Against the invoice it was applied to (`credited_invoice_id`); unapplied credits need a decision per case.                                                                                                                           |
| Payment + `paymentables`           | `payments`                         | One `payments` row per paymentable (invoice), `amount − refunded`, dated `payment.date`; `type_id` → method, `transaction_reference` → `reference`. Skip deleted, pending, cancelled and failed ones, and the part paid by a credit. |
| Expense                            | `expenses`                         | `vendor_id` → `vendor` (name) and `vendor_tin`, `category_id` → `category` (name), `amount` and taxes → `amount` incl. GST and `gst`, `payment_date` (or `date`) → `date`, `project_id`.                                             |
| Expense category ("Blaze Desktop") | `expenses.category`, or a project  | A category that stands for a line of business becomes a project: its expenses get `project_id`.                                                                                                                                      |
| Documents (files)                  | `attachments`                      | Into R2 under `b/<business id>/`, attached to the matching record.                                                                                                                                                                   |

## Blaze Desktop

The Blaze balance tracker (blaze.ebot.mv) works out `received − expenses` from Invoice Ninja:
invoices with a line whose product key or notes start with the Blaze product name, and
expenses in the "Blaze Desktop" category. After the import the same figure is a project: make a
"Blaze Desktop" project, put those invoices in it (whole invoices; a mixed invoice can be split
or left with a note) and the category's expenses, and its page shows the balance, payments
received, what is still owed, and a monthly running balance, with an Excel or CSV export.

## Rules the import must keep

- Money in minor units, quantities in thousandths, rates in basis points (AGENTS.md).
- Every row carries `business_id`; ids are invoiceflare's own (`newId`).
- Issued invoices keep their Invoice Ninja numbers; numbering continues after the highest.
  Numbers are unique within a kind (migration 0008), so an invoice and a quote can both be
  "0001", as Invoice Ninja allows.
- MVR figures (`*_mvr`) from each document's own exchange rate.
- Through the app's server code (`createDocument`, `issueDocument`, `recordPayment`,
  `createExpense`, `createProduct`, `createProject`, `assignProject`), so every row is checked
  and audited, as the CSV/XLSX import does.
