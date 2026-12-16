-- Per-business document design (src/lib/design.ts): the business name beside
-- the logo, the logo's size, and an accent colour for the table header and
-- totals. The defaults are the look documents had before.
ALTER TABLE businesses ADD COLUMN doc_show_name INTEGER NOT NULL DEFAULT 1 CHECK (doc_show_name IN (0, 1));
ALTER TABLE businesses ADD COLUMN doc_logo_size TEXT NOT NULL DEFAULT 'm' CHECK (doc_logo_size IN ('s', 'm', 'l'));
-- '#rrggbb' (lower case), or '' for the default grey.
ALTER TABLE businesses ADD COLUMN doc_accent TEXT NOT NULL DEFAULT '' CHECK (doc_accent = '' OR (length(doc_accent) = 7 AND doc_accent GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'));
