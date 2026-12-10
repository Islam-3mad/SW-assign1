'use strict';

// System accounts the wallet module needs in PostgreSQL:
//  - a "system" user: the actor written to audit_log for automatic operations
//    (hold / capture / release triggered by the payment flow)
//  - the PayLink user + wallet: receives service fees and pays agent commissions
// Fixed ids make this idempotent and let every module refer to the same wallet.

const SYSTEM_USER_ID = '00000000-0000-4000-8000-000000000001';
const PAYLINK_USER_ID = '00000000-0000-4000-8000-000000000002';
const PAYLINK_WALLET_ID = '00000000-0000-4000-8000-000000000003';

async function ensureSystemAccounts(pool) {
  await pool.query(
    'INSERT INTO users (id, name, phone, role) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8) ON CONFLICT DO NOTHING',
    [SYSTEM_USER_ID, 'System', 'system:internal', 'SYSTEM', PAYLINK_USER_ID, 'PayLink', 'system:paylink', 'SYSTEM']);
  await pool.query(
    'INSERT INTO wallets (id, user_id, currency) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [PAYLINK_WALLET_ID, PAYLINK_USER_ID, 'EGP']);
  return { systemActorId: SYSTEM_USER_ID, payLinkWalletId: PAYLINK_WALLET_ID };
}

module.exports = { ensureSystemAccounts, SYSTEM_USER_ID, PAYLINK_USER_ID, PAYLINK_WALLET_ID };
