'use strict';

const CHANNELS = Object.freeze({ SMS: 'sms', PUSH: 'push', EMAIL: 'email' });

class ConsoleProvider {
  constructor(channel, logger = console) { this.channel = channel; this.logger = logger; this.sent = []; }
  async send(recipient, subject, body) {
    this.sent.push({ recipient, body });
    this.logger.log(`[${this.channel}] to=${recipient} ${body}`);
  }
}

// Always fails. Used to demonstrate hard case 5 (the SMS provider is down).
class UnavailableProvider {
  constructor(channel) { this.channel = channel; this.calls = 0; }
  async send() {
    this.calls += 1;
    throw new Error(`${this.channel} provider unavailable`);
  }
}

// SMS_PROVIDER=down|console, PUSH_PROVIDER=..., EMAIL_PROVIDER=...
function providersFromEnv(env = process.env) {
  const out = {};
  for (const channel of Object.values(CHANNELS)) {
    out[channel] = env[`${channel.toUpperCase()}_PROVIDER`] === 'down' ? new UnavailableProvider(channel) : new ConsoleProvider(channel);
  }
  return out;
}

module.exports = { CHANNELS, ConsoleProvider, UnavailableProvider, providersFromEnv };
