# MIRA rules used by invoiceflare

Checked on 9 December 2026. The figures and rules below are what the app implements
(`src/lib/mira.ts`, `src/lib/totals.ts`, `src/server/pdf.ts`). Tax law changes; check the
sources before relying on a return, and open an issue if something here is out of date.

> **How these were checked.** The mira.gov.mv pages sit behind a browser check that blocks
> automated fetching, so they were read through search-engine extracts of the official URLs
> listed. Items marked **unverified** could not be confirmed from an official page at all.

## GST rates

| Sector                     | Rate    | Since      | Source                                                                                                                                     |
| :------------------------- | :------ | :--------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| General goods and services | **8%**  | 1 Jan 2023 | https://www.mira.gov.mv/Pages/View/gst                                                                                                     |
| Tourism goods and services | **17%** | 1 Jul 2025 | https://www.mira.gov.mv/ContentItems/View/circular-issued-changes-to-tgst-rate (7th amendment to the GST Act 10/2011, ratified 5 Nov 2024) |

- The rate is the one in force at the time of supply.
- **Zero-rated** (Act s.22): essential goods in Schedule 1, exported goods and services, sale of
  a going concern. Input tax on them can still be claimed; they are reported on the return.
  https://www.mira.gov.mv/Pages/View/gstzerorated
- **Exempt** supplies are listed in Act s.20; input tax on them cannot be claimed.
  https://www.mira.gov.mv/Legislations/View/Goods-And-Services-Act-consolidated
  (the list itself is **unverified** here: the app lets you mark a line exempt, it does not decide).

Each line on a document is standard-rated (at a rate you choose: 8%, 17% or another),
zero-rated, exempt or out of scope.

## Returns and filing periods

- **MIRA 205**: GST return, general sector, filed and paid in **MVR** (current version 25.1, for
  periods from 1 Apr 2023). https://www.mira.gov.mv/Forms/View/GST-Return-GGST-205-v.25.1
- **MIRA 206**: GST return, tourism sector, filed and paid in **USD**.
  https://www.mira.gov.mv/Pages/View/gsthowto
- **Quarterly** while taxable supplies average under **MVR 1,000,000 a month** (past 12 months
  and expected next 12); otherwise **monthly** (anyone may choose monthly).
  https://www.mira.gov.mv/Legislations/View/Quarterly-Taxable-Period
- **Due by the 28th of the month after the period**, return and payment (quarters: 28 Apr,
  28 Jul, 28 Oct, 28 Jan). A deadline on a weekend or holiday moves to the next working day;
  the app shows the statutory date. https://www.mira.gov.mv/Pages/View/gstreturn
- **Registration** is required over **MVR 1 million** of supplies in 12 months; tourism
  businesses must register regardless. https://www.mira.gov.mv/Pages/View/FAQ_GST
- The return's lines, as laid out by the app: standard-rated supplies (per rate, value and
  GST), zero-rated, exempt, out-of-scope, total supplies, output tax, input tax claimable,
  net payable. Source for the structure:
  https://www.mira.gov.mv/Files/GetFile/dc1f5910-f68f-471f-89b4-f02bd6917571 (v22.3 PDF).
  **The box numbers of the current form are unverified**: the app numbers its own lines 1 to 8;
  match them to the boxes when filing on MIRAconnect.

### Statements (schedules)

- **Input Tax Statement** (v18.1) must accompany any claim of input tax.
  https://www.mira.gov.mv/Forms/View/Input-Tax-Statement
- **Output Tax Statement** (v25.1) is required when the previous year's income was
  **MVR 5 million or more**. https://www.mira.gov.mv/Forms/View/output-tax-statement-v25.1

### The Excel files invoiceflare produces

Their layout follows MIRA's own **Input Tax Statement version 25.1** template (the `.xlsx` and
the "How to complete the Input Tax Statement" notes MIRA publishes with it) and the Output Tax
Statement workbook the business already filed from its Invoice Ninja install. All are `.xlsx`;
amounts are MVR, converted at each document's own exchange rate (Invoice Ninja used a fixed
15.42).

**Input Tax Statement** (`Input_Tax_Statement_<business>_<period>.xlsx`, sheet
`Input Tax Statement`), as in the template:

- `M1` "Version 25.1"; `A2:M2` merged title "Input Tax Statement"; `A4` TIN, `A5` Taxpayer
  Name, `A6` Taxable Period; `A8` the note on "Revenue" and "Capital"; headers in row 10, data
  from row 11.
- Columns: `#` · Supplier TIN · Supplier Name · Supplier Invoice Number · Invoice Date ·
  Invoice Total (excluding GST) · GST Charged at 6% · 8% · 12% · 16% · 17% · Your Taxable
  Activity Number · Revenue / Capital.
- Rules from MIRA's notes: serial numbers ascending; the supplier's 13-character TIN with "GST"
  in capitals; the invoice number and date as on the tax invoice, the date written long ("1 July
  2025", an Excel date formatted `d mmmm yyyy`); the total excluding GST; the GST under the rate
  the supplier charged (each expense records that rate); the taxable activity number from the
  GST registration certificate (Settings); "Revenue" or "Capital" per expense.
- Only expenses marked **claimable** with GST on them are listed: input tax needs the full tax
  invoice (MIRA). An invoice that is part capital, part revenue is entered as two expenses (MIRA
  asks for two rows); Invoice Ninja split by a fixed 50% guess, which invoiceflare does not.
- Amount cells use the template's accounting format `_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)`.

**Output Tax Statement** (`Output_Tax_Statement_<business>_<period>.xlsx`):

- Sheet `TaxInvoices`, one row per issued tax invoice to a customer **with a TIN**: Customer TIN
  · Customer Name · Invoice No. · Invoice Date · Value of Supplies Subject to GST at 8% or 17% ·
  Value of Zero-Rated Supplies · Value of Exempt Supplies · Value of Out-of-Scope Supplies ·
  Your Taxable Activity No. Values exclude GST and are split by each line's GST category.
  Credit notes appear as negative rows.
- Sheet `OtherTransactions`, one total row for sales to customers without a TIN: Your Taxable
  Activity No. · the same four values.
- Invoice Ninja took "sent" invoices and called every untaxed line zero-rated; invoiceflare
  takes issued (not draft or void) invoices by issue date and uses the category each line was
  given.

**GST return workbook** (`GST_Return_<business>_<period>.xlsx`): a `GST Return` summary sheet
(supplies by kind and rate, output tax, input tax, net payable, due date) followed by both
statements, to check the figures against before filing on MIRAconnect. The summary's line order
follows the return; the official box numbers of the current MIRA 205/206 forms remain
**unverified**.

## Tax invoices

The words **"Tax Invoice"** shown prominently, the supplier's and buyer's **name, address and
TIN**, the **invoice number and date**, each supply's **description and quantity**, the value
**excluding and including GST**, and the **GST charged**. Issue it within 3 days of the supply,
and whenever a registered buyer asks. Only the original full tax invoice supports an input tax
claim. Credit notes and receipts also carry the TIN. Keep records for 5 years.
https://www.mira.gov.mv/Pages/View/gsttaxinvoice

The app prints all of these. A business that is not GST-registered can't charge GST, so it gets a
plain "INVOICE" with no GST column, rows or registration numbers, and no return, only the income
tax summary (`src/lib/gst.ts`). An invoice it issued while registered still prints as the tax
invoice it was.
(An MVR 5,000 threshold for reduced particulars appears only in an old unofficial translation
and is **unverified**; the app always prints the full set.)

## Foreign currency

A USD (or other) invoice must show its figures in MVR too, converted at a rate **within 2% of
the Maldives Monetary Authority (MMA) rate** for the date of supply (the last published rate if
there was none that day), from a consistent source. Each document stores its own rate and
prints the MVR value, GST and total.
https://www.mira.gov.mv/Files/GetFile/1bfa3873-7bb7-4849-8175-4da5728b1196 (guide M818)

## Income tax

Income Tax Act 25/2019, in force from 1 Jan 2020 (it replaced Business Profit Tax).

- Companies: 0% on the first MVR 500,000 of taxable income, 15% above.
  https://mira.gov.mv/Pages/View/ictcompanies (banks 25%: https://mira.gov.mv/Pages/View/ictbanks)
- Individuals (sole traders): 0% up to MVR 720,000 a year, then 5.5% to 1.2M, then rising to 15%
  above 2.4M. https://mira.gov.mv/Pages/View/ictindividuals (the 1.2M–1.8M band rate is
  **unverified**; the app does not compute individual tax).
- **MIRA 604** annual return; **MIRA 603** interim return (if the previous year's tax was over
  MVR 20,000). https://www.mira.gov.mv/Files/GetFile/36dc031b-fe72-41df-9e31-2443896d4d6b

The app gives a summary (revenue, expenses, accounting profit, a company-rate estimate). It
makes none of the adjustments taxable income needs (depreciation, disallowed expenses, losses).
