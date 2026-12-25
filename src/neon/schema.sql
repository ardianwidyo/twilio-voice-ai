-- Tables for the Neon Functions deployment. Safe to run more than once.
CREATE SEQUENCE IF NOT EXISTS ticket_seq START 1001;
CREATE TABLE IF NOT EXISTS tickets (
  ticket_id text PRIMARY KEY,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One row per relay call; seconds is the full reservation until the call ends.
CREATE TABLE IF NOT EXISTS relay_calls (
  id bigserial PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  seconds integer NOT NULL
);
CREATE TABLE IF NOT EXISTS outbound_calls (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
