-- Email through the business's own SMTP account (a Gmail app password, say).
-- businesses.email_provider has a CHECK from 0001 that cannot be widened
-- without rebuilding the table, and dropping businesses would cascade into
-- every child table. So the method lives in a new column: email_method, when
-- set, is the business's provider (src/server/business.ts); email_provider is
-- still written, as 'none' for 'smtp', so it stays valid.
ALTER TABLE businesses ADD COLUMN email_method TEXT NOT NULL DEFAULT '' CHECK (email_method IN ('', 'none', 'cloudflare', 'resend', 'smtp'));
UPDATE businesses SET email_method = email_provider;
ALTER TABLE businesses ADD COLUMN smtp_host TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN smtp_port INTEGER NOT NULL DEFAULT 465;
ALTER TABLE businesses ADD COLUMN smtp_security TEXT NOT NULL DEFAULT 'tls' CHECK (smtp_security IN ('tls', 'starttls'));
ALTER TABLE businesses ADD COLUMN smtp_username TEXT NOT NULL DEFAULT '';
-- AES-GCM ciphertext under the EMAIL_SECRETS_KEY secret ("v1.<iv>.<data>",
-- base64url), bound to the business id. Never sent to the browser.
ALTER TABLE businesses ADD COLUMN smtp_password TEXT NOT NULL DEFAULT '';
