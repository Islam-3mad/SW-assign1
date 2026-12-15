'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { BillerFactory } = require('../../src/billers/factory');
const { UnknownBillerError } = require('../../src/billers/contract');
const { InMemoryEventBus } = require('../../src/shared/bus');
const { createEvent, encode, decode, TYPES } = require('../../src/shared/events');
const { settingsFromEnv } = require('../../src/shared/settings');
const { settingsFor, memoryLogger } = require('./helpers');

const ADAPTERS = path.join(__dirname, '../../src/billers/adapters');

test('the factory finds the three required billers and rejects unknown ones', () => {
  const factory = new BillerFactory(settingsFor({}));
  assert.deepEqual(factory.names(), ['aquaco', 'electroco', 'topupnet']);
  assert.equal(factory.get('ElectroCo'), factory.get('electroco')); // case-insensitive, cached
  assert.throws(() => factory.get('nope'), UnknownBillerError);
});

test('HARD CASE 8: a new biller needs only ONE new adapter file plus configuration', () => {
  const before = fs.readdirSync(ADAPTERS);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adapters-')); // stands in for "one new file in adapters/"
  fs.writeFileSync(path.join(dir, 'newco.js'), `
    const { BillerAdapter } = require(${JSON.stringify(path.join(__dirname, '../../src/billers/contract'))});
    class NewCo extends BillerAdapter { constructor(url) { super(); this.name = 'newco'; this.url = url; } }
    module.exports = { NAME: 'newco', build: (s) => new NewCo(s.opt('newco', 'url', 'http://newco')) };
  `);
  const factory = new BillerFactory(settingsFor({ newco: 'http://newco.test' }), { adaptersDirs: [ADAPTERS, dir] });
  assert.equal(factory.get('newco').url, 'http://newco.test');
  assert.deepEqual(factory.names(), ['aquaco', 'electroco', 'newco', 'topupnet']); // existing billers still resolve
  assert.deepEqual(fs.readdirSync(ADAPTERS), before); // no existing file was touched
});

test('settings come from env: biller options, retry delays, redis', () => {
  const s = settingsFromEnv({ BILLER_TIMEOUT_MS: '2500', REQUERY_DELAYS_SECONDS: '1,2', BILLER_AQUACO_URL: 'http://a', REDIS_URL: 'redis://r' });
  assert.equal(s.timeoutMs, 2500);
  assert.deepEqual(s.requeryDelaysSeconds, [1, 2]);
  assert.equal(s.opt('aquaco', 'url'), 'http://a');
  assert.equal(s.redisUrl, 'redis://r');
  assert.equal(settingsFromEnv({}).timeoutMs, 10000); // brief 2.6 default
});

test('events validate their fields and survive an encode/decode round trip (amounts stay strings)', () => {
  const event = createEvent(TYPES.PAYMENT_COMPLETED, { paymentRef: 'P-1', customerId: 'c1', biller: 'electroco', amount: '352.50' });
  assert.deepEqual(decode(encode(event)), event);
  assert.throws(() => createEvent(TYPES.PAYMENT_FAILED, { paymentRef: 'P-1' }), /needs customerId/);
  assert.throws(() => createEvent('Nope', {}), /unknown event type/);
});

test('one failing subscriber is logged and does not stop the publisher or the other subscribers', async () => {
  const logger = memoryLogger();
  const bus = new InMemoryEventBus(logger);
  const seen = [];
  bus.subscribe(TYPES.PAYMENT_COMPLETED, () => { throw new Error('boom'); });
  bus.subscribe(TYPES.PAYMENT_COMPLETED, (e) => seen.push(e.data.paymentRef));
  await bus.publish(createEvent(TYPES.PAYMENT_COMPLETED, { paymentRef: 'P-1', customerId: 'c', biller: 'b', amount: '1.00' }));
  assert.deepEqual(seen, ['P-1']);
  assert.equal(logger.lines.filter((l) => l.level === 'error').length, 1);
});
