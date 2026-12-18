-- PayLink - payment tables (PostgreSQL 16). Safe to re-run. Needs db/wallet-schema.sql first.
CREATE TABLE IF NOT EXISTS payments (
  id              uuid          PRIMARY KEY,
  idempotency_key varchar(100)  NOT NULL,
  customer_id     uuid          NOT NULL REFERENCES users (id),
  wallet_id       uuid          NOT NULL REFERENCES wallets (id),
  biller          varchar(50)   NOT NULL,
  amount          numeric(14,2) NOT NULL CHECK (amount > 0),
  fee             numeric(14,2) NOT NULL CHECK (fee >= 0),
  commission      numeric(14,2) NOT NULL DEFAULT 0 CHECK (commission >= 0),
  agent_wallet_id uuid          REFERENCES wallets (id),
  state           varchar(20)   NOT NULL CHECK (state IN ('INITIATED', 'FUNDS_HELD', 'SENT_TO_BILLER',
                    'UNKNOWN', 'FAILED', 'COMPLETED', 'REJECTED', 'REFUNDED')),
  reason          varchar(255),
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  state_since     timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS payments_state_idx ON payments (state);
CREATE INDEX IF NOT EXISTS payments_biller_created_idx ON payments (lower(biller), created_at);

CREATE TABLE IF NOT EXISTS payment_history (
  seq        bigserial   PRIMARY KEY,
  payment_id uuid        NOT NULL REFERENCES payments (id),
  from_state varchar(20),
  to_state   varchar(20) NOT NULL,
  reason     varchar(255),
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_history_payment_idx ON payment_history (payment_id, seq);
