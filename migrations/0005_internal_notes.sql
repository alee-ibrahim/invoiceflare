-- Notes for the business only: shown in the app, never printed, emailed or shared.
-- (0004 is taken by the attachments branch.)
ALTER TABLE documents ADD COLUMN internal_notes TEXT NOT NULL DEFAULT '';
