# ربط الاختبارات بالـUser Stories

الملفات: `C` = `tests/wallet/contract.js` (بيشتغل على Memory وعلى Postgres)، `A` = `tests/wallet-api/wallet-api.test.js`، `M` = `tests/wallet/money.test.js`، `S` = `wallet-service.memory.test.js` / `wallet-service.pg.test.js`.

| User Story / NFR | الاختبارات |
|---|---|
| **US-01** محفظة فاضية EGP لكل مستخدم | C: wallets › creates one empty EGP wallet… ; A: GET /balance › zero balances |
| **US-04** رصيد متاح/محجوز + سجل أحدث أولاً + بياناتي بس | A: GET /balance (held في held)، own wallet only، GET /transactions كلها؛ C: history newest first, paginated |
| **US-05** شحن كارت / كاش وكيل / فشل الكارت | A: POST /topups by card (نجاح، مرفوض، idempotent، 10 متزامنة)، by agent cash؛ C: top-up |
| **US-06** كل حركة قيد، الرصيد = مجموع القيود، append-only | C: ledger integrity › balance equals the sum…; S(pg): append-only triggers; A: sumByBucket يطابق الرصيد |
| **US-14 / US-29** رسوم صفر، عمولة 40% (1.00 من 2.50)، لا عمولة بدون رسوم | C: capture › agent 40% commission، fee is 0 (promotion) ; A: the agent sees the commission |
| **US-15** hold ثم تأكيد الخصم، رفض الرصيد غير الكافي | C: hold › moves the total…، rejects insufficient funds، capture › turns the hold…; A: hold then capture |
| **US-16** تكرار الطلب لا يخصم مرتين | C: hold is idempotent، capture is idempotent، the same payment held 10 times، 10 simultaneous captures |
| **US-18 / Hard case 4 / NFR-02** طلبين 352.50 على 400 | C: two simultaneous… (30 جولة)، 20 simultaneous holds…؛ S: negative control (بدون قفل بيحصل سالب)؛ A: concurrent holds |
| **US-27** فك الحجز لما الدفع يفشل + منع التكرار (D09) | C: release › returns…، releases only once، 10 simultaneous release triggers، capture and release racing |
| **US-33 / NFR-05** audit لكل حركة | C: every ledger entry has exactly one audit record؛ S(pg): append-only audit_log |
| **NFR-07** أرقام عشرية دقيقة | M كله؛ C: exact decimal arithmetic (0.10 + 0.20) |
| سلامة المعاملة (ذرّية) | C: atomicity › failure half-way through a hold / while recording the fee |
| أمان الـAPI | A: authentication، validation، routing، 403 للـagent_cash، card top-up can't target another user |
| تكامل Wallet API مع خدمة مهند والـLedger | A: integration with the wallet service and ledger (4 سيناريوهات + التزامن) |
