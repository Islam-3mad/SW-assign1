# عقد WalletService (اللي بيتسلّم لصابر)

كل المبالغ **نصوص عشرية** (`"352.50"`، حد أقصى رقمين عشريين، موجبة). أي رقم زيادة عن رقمين أو سالب أو غير رقمي ← `INVALID_AMOUNT`. كل الأرقام التعريفية UUID.

```js
const svc = new WalletService({ store, payLinkWalletId, systemActorId });
```

| الدالة | المدخلات | النتيجة |
|---|---|---|
| `createWallet` | `{ userId, currency='EGP' }` | المحفظة (idempotent لكل مستخدم) |
| `getWalletByUserId` | `userId` | محفظة أو `null` |
| `getBalance` | `walletId` | `{ walletId, currency, available, held }` |
| `getHistory` | `walletId, { limit=50, offset=0 }` | `{ entries[], total, limit, offset }` أحدث أولاً |
| `topUp` | `{ walletId, amount, reference, method, actorId }` | `{ duplicate, topUp, balance }` |
| `hold` | `{ walletId, paymentId, amount, actorId? }` | `{ status:'HELD', alreadyProcessed, amount, balance }` |
| `capture` | `{ walletId, paymentId, feeAmount='0.00', commissionAmount='0.00', agentWalletId?, actorId? }` | `{ status:'CAPTURED', alreadyProcessed, ... }` |
| `release` | `{ walletId, paymentId, reason?, actorId? }` | `{ status:'RELEASED', alreadyProcessed, ... }` |

## قواعد مهمة لصابر

- `amount` في `hold` = **الإجمالي** (مبلغ الفاتورة + الرسوم) زي `352.50`.
- `capture`: الإجمالي كله بيتخصم من المحجوز؛ `feeAmount` بيتسجّل دخل لمحفظة PayLink؛ لو `commissionAmount > 0` لازم `agentWalletId` وبيتحوّل من PayLink للوكيل. الشروط: `commission ≤ fee ≤ المحجوز`، وإلا `INVALID_FEE`. رسوم صفر (برومو) ← لا قيود fee/commission.
- **تكرار آمن**: نفس `paymentId` في `hold`/`capture`/`release` مرة تانية ما بيعملش حاجة ويرجّع `alreadyProcessed: true`. `hold` بنفس الـpaymentId ومبلغ مختلف ← `HOLD_CONFLICT`.
- `capture` بعد `release` أو العكس ← `INVALID_HOLD_STATE` (والتزامن بينهم: واحد بس ينجح).
- `capture`/`release` بدون hold ← `HOLD_NOT_FOUND`.
- الحالة `Unknown`: ما تنادي `release`؛ سيب الفلوس محجوزة لحد ما يجي دليل.
- كل دالة بتتنفذ في **transaction واحدة** (القيود + الـaudit)، يا كلها يا ولا حاجة.

## أكواد الأخطاء (`err.code`) وحالة HTTP المقابلة

| الكود | HTTP |
|---|---|
| INVALID_ID / INVALID_AMOUNT / INVALID_REFERENCE / INVALID_FEE / INVALID_CURRENCY / INVALID_PAGINATION | 400 |
| WALLET_NOT_FOUND / USER_NOT_FOUND / HOLD_NOT_FOUND | 404 |
| INSUFFICIENT_FUNDS | 422 |
| HOLD_CONFLICT / INVALID_HOLD_STATE / DUPLICATE_REFERENCE_CONFLICT / DUPLICATE_OPERATION | 409 |

## محفظة اختبار برصيد معروف (لكل الفريق)

```js
const { WalletService, MemoryStore } = require('./src/wallet');
const crypto = require('node:crypto');
const store = new MemoryStore();
const payLink = await store.createWallet({ id: crypto.randomUUID(), userId: crypto.randomUUID(), currency: 'EGP' });
const svc = new WalletService({ store, payLinkWalletId: payLink.id, systemActorId: crypto.randomUUID() });
const { id: walletId } = await svc.createWallet({ userId: crypto.randomUUID() });
await svc.topUp({ walletId, amount: '400.00', reference: 'seed-1' });   // رصيد 400.00 جاهز
```
(`MemoryStore` بيحاكي نفس سلوك Postgres؛ للاختبارات المدمجة استخدم `PgStore`.)
