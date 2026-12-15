'use strict';

// Integration settings. Business numbers come from here / env vars, never from code (brief 2.6).
// Per-biller options follow BILLER_<NAME>_<KEY>, so a new biller needs no change to this file.

class ConfigError extends Error {}

const DEFAULTS = Object.freeze({
  timeoutMs: 10000,                      // biller timeout: 10 s for live billers
  requeryDelaysSeconds: [60, 300, 900],  // re-query after 1, 5 and 15 minutes
  notificationMaxRetries: 3,             // "retried 3 times, then marked undelivered"
  notificationRetryDelayMs: 5000,
  callbackBaseUrl: 'http://localhost:3000',
  redisUrl: null,
  reportDir: 'reports'
});

function numberList(text) {
  return text.split(',').map((p) => p.trim()).filter(Boolean).map(Number);
}

function createSettings(overrides = {}) {
  const merged = { ...DEFAULTS, billerOptions: {}, ...overrides };
  merged.opt = (biller, key, fallback, required = false) => {
    const envKey = `BILLER_${biller.toUpperCase()}_${key.toUpperCase()}`;
    const value = merged.billerOptions[envKey] ?? fallback;
    if ((value === undefined || value === null) && required) {
      throw new ConfigError(`missing configuration ${envKey}`);
    }
    return value ?? null;
  };
  return Object.freeze(merged);
}

function settingsFromEnv(env = process.env) {
  const billerOptions = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('BILLER_') && k !== 'BILLER_TIMEOUT_MS') billerOptions[k] = v;
  }
  return createSettings({
    timeoutMs: Number(env.BILLER_TIMEOUT_MS ?? DEFAULTS.timeoutMs),
    requeryDelaysSeconds: env.REQUERY_DELAYS_SECONDS ? numberList(env.REQUERY_DELAYS_SECONDS) : DEFAULTS.requeryDelaysSeconds,
    notificationMaxRetries: Number(env.NOTIFICATION_MAX_RETRIES ?? DEFAULTS.notificationMaxRetries),
    notificationRetryDelayMs: Number(env.NOTIFICATION_RETRY_DELAY_MS ?? DEFAULTS.notificationRetryDelayMs),
    callbackBaseUrl: env.CALLBACK_BASE_URL || DEFAULTS.callbackBaseUrl,
    redisUrl: env.REDIS_URL || null,
    reportDir: env.REPORT_DIR || DEFAULTS.reportDir,
    billerOptions
  });
}

module.exports = { ConfigError, createSettings, settingsFromEnv, DEFAULTS };
