-- The refresh tokens a single sign-on provider gave (src/sso.ts), one for each sign-in, kept by the
-- Workspace (scope "workspace" in src/migrations.ts). Migration 0079 kept one for each account, in
-- `identities`, so each sign-in wrote over the one before, and once someone signed out at the provider on
-- the device they signed in on last, its refusal of that one token ended their sessions everywhere.
--
-- Each is of the account at `issuer` with `subject`, sealed under SESSION_SECRET, with the provider's
-- session it came from, OpenID Connect's `sid`, when the Workspace next asks with it, or null while it
-- waits for the account's others to be refused, as one whose sessions here are all signed out of does,
-- since when the provider hasn't answered for it, or null while it has, as 0079 has them, and when its
-- sign-in was, in milliseconds since the epoch, by which the latest are kept, or 0 once the provider has
-- said that its session there ended, after which any other is better. Signing in again from a session of
-- the provider's takes the place of its token here, as it may there. A provider that names no session
-- leaves `sid` null, which is never the same as another null, so each sign-in keeps its own.
--
-- The tokens `identities` still keeps move here as the Workspace next asks, or someone next signs in
-- (`MOVING_GRANTS`), rather than now, since on D1 the Worker from before goes on keeping them there
-- until its deploy ends.
CREATE TABLE IF NOT EXISTS identity_grants (
  id TEXT PRIMARY KEY NOT NULL,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  sid TEXT,
  refresh_token TEXT NOT NULL,
  refresh_due_at INTEGER,
  refresh_failing_since INTEGER,
  kept_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS index_identity_grants_on_issuer_and_subject_and_sid ON identity_grants (issuer, subject, sid);
CREATE INDEX IF NOT EXISTS index_identity_grants_on_issuer_and_sid ON identity_grants (issuer, sid);
CREATE INDEX IF NOT EXISTS index_identity_grants_on_refresh_due_at ON identity_grants (refresh_due_at);

-- Which of them each session came with, which the provider's refusal of it ends. Null for a session that
-- came with none, and for those from before.
ALTER TABLE sessions ADD COLUMN identity_grant TEXT;
CREATE INDEX IF NOT EXISTS index_sessions_on_identity_grant ON sessions (identity_grant);
