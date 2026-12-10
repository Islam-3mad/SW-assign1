# PayLink — جزء مهند (Wallet & Ledger) + جزء محمد (Wallet API & Integration Tests)

الفولدر ده **مستقل تماماً عن الريبو** (ما اتعدّلش فيه أي ملف). تقدر تشغّله لوحده، ولما تحب تدمجه اتبع "الدمج في الريبو" تحت.

## المحتويات

```
src/wallet/            جزء مهند: WalletService + المخازن (Memory / Postgres) + الأخطاء + الأموال
src/wallet-api/        جزء محمد: Wallet API (router + handlers + auth + بوابة كارت محاكاة)
db/wallet-schema.sql   جداول users/wallets/ledger_entries/audit_log + الـindexes + triggers (append-only)
tests/wallet/          اختبارات الخدمة (نفس الـcontract بيشتغل على Memory وعلى Postgres)
tests/wallet-api/      اختبارات الـAPI على HTTP حقيقي + اختبارات التكامل مع الخدمة
docs/CONTRACT.md       الاتفاق مع صابر: دوال الخدمة وأشكال الأخطاء (ده اللي يتسلّم له)
docs/TEST-MAP.md       كل اختبار مربوط بالـUser Story اللي بيغطيه
```

## تشغيل الاختبارات

لا يحتاج أي `npm install` (بيستخدم `node:test` المدمج):

```bash
node --test
```

النتيجة اللي طلعت فعلاً: **82 اختبار — 80 نجحوا، 0 فشلوا، 2 اتخطّوا** (اختبار Postgres واختبار Express بيتخطّوا نفسهم لو `pg` / `express` / `DATABASE_URL` مش موجودين).

### اختبار Postgres الحقيقي (لازم تعمله قبل التسليم)

```bash
docker compose up -d db          # من جذر الريبو
npm install pg --no-save         # جوه الفولدر ده
DATABASE_URL=postgres://postgres:postgres@localhost:5433/appdb node --test tests/wallet/wallet-service.pg.test.js
```

ده بيطبّق `db/wallet-schema.sql` ويشغّل **نفس** اختبارات الخدمة (بما فيهم التزامن: طلبين 352.50 على 400) على Postgres، ويتأكد إن الـtriggers بتمنع تعديل/حذف الـledger والـaudit.

## الـAPI (جزء محمد)

كل الطلبات: `Authorization: Bearer <token>`. المحفظة بتتحدد **من التوكن فقط** (مفيش walletId في الطلب).

| Method | Path | الوصف |
|---|---|---|
| GET | `/balance` | `{ walletId, currency, available, held }` |
| GET | `/transactions?limit=50&offset=0` | الحركات الأحدث أولاً: `{ walletId, entries[], pagination{limit,offset,total} }` |
| POST | `/topups` | شحن. هيدر `Idempotency-Key` إجباري. Body: `{ amount, method: "card"\|"agent_cash", cardToken?, customerUserId? }` |

الأخطاء دايماً: `{ "error": { "code", "message", "details?" } }` — 400 مدخلات، 401 توكن، 403 صلاحية، 404 مش موجود، 409 تعارض، 413 حجم، 422 كارت مرفوض.
`POST /topups`: ‏201 لو اتنفذ، 200 + `duplicate:true` لو نفس المفتاح اتبعت تاني (من غير خصم تاني من الكارت). كارت مرفوض = 422 `TOPUP_DECLINED` + السبب والرصيد زي ما هو.
توكنات الكارت المحاكاة: `tok_declined` / `tok_insufficient` / `tok_expired` بترفض، أي قيمة تانية بتقبل.

## الدمج في الريبو (لسه ما اتعملش — دي الخطوات)

1. انسخ `src/wallet/` و`src/wallet-api/` إلى `src/`، و`tests/` إلى جذر الريبو، و`db/wallet-schema.sql` إلى `db/`.
2. `package.json`: غيّر `"test": "node --test src/index.test.js"` إلى `"test": "node --test"` (عشان يلقط الاختبارات الجديدة، وبيشتغل على Node 20 في الـCI)، وضيف `npm install pg` ثم **اعمل commit لـ`package-lock.json`** (الـCI بيستخدم `npm ci`).
3. `docker-compose.yml` (خدمة `db`): ضيف  
   `volumes: - ./db/wallet-schema.sql:/docker-entrypoint-initdb.d/10-wallet.sql`  
   (بيشتغل لما الـvolume يتعمل من الأول؛ لو `pgdata` موجود قديم نفّذ `docker compose down -v` مرة).
4. في `src/index.js` (مثال توضيحي، مش متجرّب هنا):
   ```js
   const { Pool } = require('pg');
   const { WalletService, PgStore, ensureSystemAccounts } = require('./wallet');
   const { createWalletRouter, StaticTokenAuthenticator, SimulatedCardGateway } = require('./wallet-api');

   const pool = new Pool({ host: process.env.DB_HOST, user: process.env.DB_USER,
     password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
   const accounts = await ensureSystemAccounts(pool); // داخل دالة async عند الإقلاع
   const walletService = new WalletService({ store: new PgStore({ pool }), ...accounts });
   app.use('/wallet', createWalletRouter({ walletService, authenticator, cardGateway: new SimulatedCardGateway() }));
   ```
   `authenticator` = أي كائن فيه `async verify(token) -> { userId, role } | null` (جاهز `StaticTokenAuthenticator` للتجارب).
5. ملاحظة: `src/index.test.js` الحالي بيعمل `require('./index')`؛ لو الـrequire بقى يفتح Pool، خلّي فتح الاتصال جوه `if (require.main === module)` عشان الاختبار ما يعلّقش.

## افتراضات لازم الفريق يوافق عليها

- **التسجيل (US-01)** لازم ينادي `walletService.createWallet({ userId })` عشان كل مستخدم يبقى له محفظة. محدش في التوزيع مسؤول عن الـusers/login رسمياً؛ الـschema بيعمل جدول `users` بـ`IF NOT EXISTS` طبق الـER.
- **الدخول**: توكن Bearer بسيط (Q-22). الـrouter مش مربوط بشكل معين.
- **سجل الحركات** بيعرض سطور الـledger الخام (الـhold سطرين: خصم من AVAILABLE + إضافة لـHELD) مع الـ`bucket`.
- **الرسوم والعمولة** بيحسبهم صابر ويبعتهم لـ`capture`؛ مهند بيسجّل بس ويتحقق إن العمولة ≤ الرسوم ≤ المحجوز.
- **الـIdempotency-Key** في الشحن مفتاحه فريد **لكل محفظة**.
- `agent_cash` للـAGENT بس، وبيشحن محفظة العميل (`customerUserId`).
- `INSUFFICIENT_FUNDS` بيرجع 422 (بيظهر للعميل من Payment API عند صابر، مش من Wallet API).
- لا يوجد FK على `payment_id` / `refund_request_id` لأن جدولي payments وrefund_requests عند صابر؛ يتضافوا لما يتعملوا.
- الـschema بيضيف عمودين على الـER: `ledger_entries.seq` (ترتيب الإدخال) و`ledger_entries.reference` (مفتاح الشحن).

## اللي اتحقق منه واللي لسه لأ

| | الحالة |
|---|---|
| منطق الخدمة (hold/capture/release/topUp، التكرار، الذرّية، التزامن) | اتجرّب هنا على Memory store (التزامن بيتحاكى بقفل لكل محفظة) |
| الاختبارات بتكشف الأخطاء فعلاً | اتجرّب: كسرت الكود عمداً 9 مرات وكل مرة فشل اختبار؛ وبدون القفل بيحصل رصيد سالب (negative control) |
| الـAPI | اتجرّب على HTTP حقيقي (`node:http`) |
| **PgStore + `wallet-schema.sql` + triggers** | **ما اتشغّلوش** (مفيش Postgres هنا) — اختبار الـPG جاهز، شغّله |
| **تركيب الـrouter على Express الحقيقي** | **ما اتجرّبش** (مفيش express هنا) — الاختبار موجود وبيشتغل أوتوماتيك في الريبو |
| **ESLint** | ما اتشغّلش (مش متاح)؛ عملت فحص بديل لقاعدة `semi` والمتغيرات غير المستخدمة، نضيف |
| Docker / GitHub Actions | ما اتجرّبوش |
