-- A staff membership can be narrowed to quotes only (src/lib/roles.ts, level "quotes").
ALTER TABLE memberships ADD COLUMN quotes_only INTEGER NOT NULL DEFAULT 0;
