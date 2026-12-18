CREATE TABLE IF NOT EXISTS sessions (token text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS biller_catalog (code text PRIMARY KEY, name text NOT NULL, input_field text NOT NULL, active boolean NOT NULL DEFAULT true);
INSERT INTO biller_catalog(code,name,input_field) VALUES ('electroco','ElectroCo','meter_number'),('aquaco','AquaCo','account_number'),('topupnet','TopUpNet','phone_number') ON CONFLICT DO NOTHING;
ALTER TABLE users ADD COLUMN IF NOT EXISTS push_token text;
