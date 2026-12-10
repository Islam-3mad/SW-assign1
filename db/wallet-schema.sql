-- PayLink - wallet & ledger schema (PostgreSQL 16). Safe to run more than once.
-- Mount into the db container with:  ./db/wallet-schema.sql:/docker-entrypoint-initdb.d/10-wallet.sql
-- Matches docs/design/06-er-diagram.puml, with these documented differences:
--   * ledger_entries.seq      : strict insertion order, used for "newest first".
--   * ledger_entries.reference: idempotency key of a top-up.
--   * payment_id / refund_request_id have no FK yet: the payments and refund_requests
--     tables belong to the payment module. Add the FKs when those tables exist.

CREATE TABLE IF NOT EXISTS users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               varchar     NOT NULL,
  phone              varchar     NOT NULL UNIQUE,
  role               varchar     NOT NULL,
  verification_level varchar     NOT NULL DEFAULT 'BASIC',
  status             varchar     NOT NULL DEFAULT 'ACTIVE',
  blocked_until      timestamptz
);

CREATE TABLE IF NOT EXISTS wallets (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id  uuid    NOT NULL UNIQUE REFERENCES users (id),
  currency char(3) NOT NULL DEFAULT 'EGP'
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  seq               bigserial     NOT NULL UNIQUE,
  id                uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id         uuid          NOT NULL REFERENCES wallets (id),
  payment_id        uuid,
  refund_request_id uuid,
  reference         varchar(100),
  amount            numeric(14,2) NOT NULL CHECK (amount <> 0),
  bucket            varchar(10)   NOT NULL CHECK (bucket IN ('AVAILABLE', 'HELD')),
  entry_type        varchar(20)   NOT NULL CHECK (entry_type IN
                      ('TOPUP', 'HOLD', 'RELEASE', 'CHARGE', 'FEE', 'COMMISSION', 'REFUND', 'REVERSAL')),
  reason            varchar(255)  NOT NULL,
  created_at        timestamptz   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ledger_entries_wallet_seq_idx ON ledger_entries (wallet_id, seq DESC);
CREATE INDEX IF NOT EXISTS ledger_entries_wallet_payment_idx ON ledger_entries (wallet_id, payment_id);

-- Safety net behind the service logic: the same hold/charge/release/fee/commission
-- can never be recorded twice for one payment on one wallet.
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_once_per_payment
  ON ledger_entries (wallet_id, payment_id, entry_type, bucket)
  WHERE payment_id IS NOT NULL AND entry_type IN ('HOLD', 'CHARGE', 'RELEASE', 'FEE', 'COMMISSION');

-- A top-up reference can credit a wallet only once.
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_topup_reference
  ON ledger_entries (wallet_id, reference)
  WHERE entry_type = 'TOPUP' AND reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id        uuid         NOT NULL REFERENCES users (id),
  action          varchar      NOT NULL,
  entity_type     varchar,
  entity_id       uuid,
  ledger_entry_id uuid REFERENCES ledger_entries (id),
  reason          varchar      NOT NULL,
  old_value       varchar,
  new_value       varchar,
  at              timestamptz  NOT NULL DEFAULT now()
);

-- One audit record per ledger entry (ER: ledger_entries |o--o| audit_log).
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_ledger_entry_idx
  ON audit_log (ledger_entry_id) WHERE ledger_entry_id IS NOT NULL;

-- Append-only: ledger entries and audit records can never be edited or deleted (US-06, US-33).
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: append-only table', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ledger_entries_append_only ON ledger_entries;
CREATE TRIGGER ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
