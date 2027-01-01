-- Students sign up with a code sent to their email, or with Google.
--   signups           a sign-up waiting for its code. The account is created only
--                     when the code is right, so nobody can hold another person's
--                     email. Rows are removed after a day.
--   users.google_sub  Google's permanent id of the account. Such an account needs
--                     no password.

CREATE TABLE signups (
  signup_id          BIGSERIAL      NOT NULL,
  token_hash         BYTEA          NOT NULL,
  email              CITEXT         NOT NULL,
  full_name          VARCHAR(120)   NOT NULL,
  password_hash      TEXT           NOT NULL,
  preferred_language ui_language    NOT NULL DEFAULT 'si',
  district_id        SMALLINT,
  school_name        VARCHAR(200),
  al_year            SMALLINT,
  code_hash          BYTEA          NOT NULL,
  code_expires_at    TIMESTAMPTZ(6) NOT NULL,
  code_sent_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  attempt_count      SMALLINT       NOT NULL DEFAULT 0,
  send_count         SMALLINT       NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT signups_pkey PRIMARY KEY (signup_id)
);
CREATE UNIQUE INDEX signups_token_hash_key ON signups (token_hash);
CREATE INDEX signups_email_idx ON signups (email);
CREATE INDEX signups_created_at_idx ON signups (created_at);

ALTER TABLE users ADD COLUMN google_sub VARCHAR(255);
CREATE UNIQUE INDEX users_google_sub_key ON users (google_sub);

ALTER TABLE users
  DROP CONSTRAINT password_unless_invited,
  ADD CONSTRAINT password_unless_invited
    CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL OR account_status = 'invited');
