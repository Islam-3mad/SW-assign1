-- PayLink - tables owned by Biller Integration and Notifications (PostgreSQL 16). Safe to re-run.
-- Mounted by docker-compose as /docker-entrypoint-initdb.d/20-integration.sql

-- Callback dedupe log: INSERT ... ON CONFLICT DO NOTHING is the atomic "record if new" (FR-14, hard case 6).
CREATE TABLE IF NOT EXISTS biller_callbacks (
  id          bigserial   PRIMARY KEY,
  dedupe_key  text        NOT NULL UNIQUE,   -- '<biller>:<payment_ref>'
  biller      text        NOT NULL,
  payment_ref text        NOT NULL,
  status      text        NOT NULL,
  payload     jsonb       NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- One row per (event, payment, channel); the UNIQUE key makes redelivered events harmless (FR-22, FR-23).
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id          bigserial   PRIMARY KEY,
  event_type  text        NOT NULL,
  payment_ref text        NOT NULL,
  channel     text        NOT NULL CHECK (channel IN ('sms', 'push', 'email')),
  status      text        NOT NULL CHECK (status IN ('delivered', 'undelivered')),
  attempts    integer     NOT NULL,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_type, payment_ref, channel)
);
