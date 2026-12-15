'use strict';

// One place for outbound HTTP. Never throws: a network error or timeout is returned as
// { networkError } so adapters can map it to UNKNOWN.
async function send(url, { method = 'GET', headers = {}, body, timeoutMs }) {
  try {
    const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let parsed;
    return {
      status: res.status,
      text,
      json() {
        if (parsed === undefined) {
          try { parsed = JSON.parse(text); } catch { parsed = null; }
        }
        return parsed;
      }
    };
  } catch (err) {
    return { networkError: err.name || 'Error' };
  }
}

module.exports = { send };
