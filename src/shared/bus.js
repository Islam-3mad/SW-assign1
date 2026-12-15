'use strict';

// Event bus. In-memory (synchronous, for tests and single-process use) or Redis Streams (the
// broker used in docker compose). A failing subscriber is logged and never breaks the publisher
// or the other subscribers (hard case 5 relies on this).

const { encode, decode } = require('./events');
const { consoleLogger } = require('./logger');

class BaseBus {
  constructor(logger = consoleLogger) {
    this.handlers = new Map();
    this.logger = logger;
  }

  subscribe(type, handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(handler);
  }

  async dispatch(event) {
    for (const handler of [...(this.handlers.get(event.type) || [])]) {
      try {
        await handler(event);
      } catch (err) {
        this.logger.error(`subscriber failed for ${event.type}`, { error: String(err) });
      }
    }
  }
}

class InMemoryEventBus extends BaseBus {
  constructor(logger) {
    super(logger);
    this.published = [];
  }

  async publish(event) {
    this.published.push(event);
    await this.dispatch(event);
  }

  async poll() { return 0; } // synchronous bus: nothing to poll
}

class RedisStreamBus extends BaseBus {
  // `client` is an ioredis instance. Use a separate client per blocking consumer.
  constructor(client, { stream = 'paylink.events', group = 'paylink-worker', consumer = 'worker-1', logger } = {}) {
    super(logger);
    this.client = client;
    this.stream = stream;
    this.group = group;
    this.consumer = consumer;
    this.groupReady = false;
  }

  async publish(event) {
    await this.client.xadd(this.stream, '*', 'payload', encode(event));
  }

  async ensureGroup() {
    if (this.groupReady) return;
    try {
      await this.client.xgroup('CREATE', this.stream, this.group, '0', 'MKSTREAM');
    } catch (err) {
      if (!String(err.message).includes('BUSYGROUP')) throw err;
    }
    this.groupReady = true;
  }

  async poll(blockMs = 1000, count = 10) {
    await this.ensureGroup();
    const response = await this.client.xreadgroup(
      'GROUP', this.group, this.consumer, 'COUNT', count, 'BLOCK', blockMs, 'STREAMS', this.stream, '>'
    );
    let handled = 0;
    for (const [, messages] of response || []) {
      for (const [id, fields] of messages) {
        const payload = fields[fields.indexOf('payload') + 1];
        let event = null;
        try {
          event = decode(payload);
        } catch (err) {
          this.logger.error('undecodable event dropped', { error: String(err) }); // poison message: ack so it cannot block
        }
        if (event) await this.dispatch(event);
        await this.client.xack(this.stream, this.group, id);
        handled += 1;
      }
    }
    return handled;
  }
}

function buildBus(settings, { consumer = 'worker-1', logger } = {}) {
  if (!settings.redisUrl) return new InMemoryEventBus(logger);
  const Redis = require('ioredis'); // lazy: tests do not need a Redis server
  return new RedisStreamBus(new Redis(settings.redisUrl), { consumer, logger });
}

module.exports = { InMemoryEventBus, RedisStreamBus, buildBus };
