'use strict';

// Framework-agnostic middleware: works mounted in Express
//   app.use('/wallet', createWalletRouter({ walletService, authenticator, cardGateway }));
// or directly on node:http. It does its own routing, auth and JSON body reading
// (it reuses req.body when express.json() already parsed it).
//
//   GET  /balance        own available + held balance
//   GET  /transactions   own ledger history, newest first (?limit=&offset=)
//   POST /topups         top up (Idempotency-Key header required)

const { createWalletHandlers } = require('./handlers');
const { extractBearerToken } = require('./auth');
const { ApiError, errorToResponse, errorBody } = require('./http-errors');

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(payload));
  res.setHeader('Cache-Control', 'no-store');
  res.end(payload);
}

async function readJsonBody(req, maxBytes) {
  if (req.body !== undefined) {
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `Request body must be at most ${maxBytes} bytes`);
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text.length === 0) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
}

function createWalletRouter({ walletService, authenticator, cardGateway, logger = console, maxBodyBytes = 16 * 1024 }) {
  if (!walletService || !authenticator || !cardGateway) {
    throw new Error('createWalletRouter requires walletService, authenticator and cardGateway');
  }
  const handlers = createWalletHandlers({ walletService, cardGateway });
  const routes = [
    { method: 'GET', path: '/balance', handler: handlers.getBalance },
    { method: 'GET', path: '/transactions', handler: handlers.getTransactions },
    { method: 'POST', path: '/topups', handler: handlers.createTopUp }
  ];

  async function authenticate(req) {
    const token = extractBearerToken(req.headers.authorization);
    const user = token ? await authenticator.verify(token) : null;
    if (!user) {
      throw new ApiError(401, 'UNAUTHENTICATED', 'A valid Bearer token is required');
    }
    return user;
  }

  return async function walletRouter(req, res, next) {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const matching = routes.filter((r) => r.path === pathname);

    if (matching.length === 0) {
      if (typeof next === 'function') {
        next();
        return;
      }
      send(res, 404, errorBody('NOT_FOUND', 'Route not found'));
      return;
    }
    const route = matching.find((r) => r.method === req.method);
    if (!route) {
      res.setHeader('Allow', matching.map((r) => r.method).join(', '));
      send(res, 405, errorBody('METHOD_NOT_ALLOWED', 'Method not allowed'));
      return;
    }

    try {
      const user = await authenticate(req);
      const body = route.method === 'POST' ? await readJsonBody(req, maxBodyBytes) : undefined;
      const query = {};
      for (const key of new Set(url.searchParams.keys())) {
        const values = url.searchParams.getAll(key);
        query[key] = values.length === 1 ? values[0] : values;
      }
      const result = await route.handler({ user, query, body, headers: req.headers });
      send(res, result.status, result.body);
    } catch (err) {
      const response = errorToResponse(err);
      if (response.status >= 500) {
        logger.error('[wallet-api] unexpected error', err);
      }
      if (response.status === 401) {
        res.setHeader('WWW-Authenticate', 'Bearer');
      }
      send(res, response.status, response.body);
    }
  };
}

module.exports = { createWalletRouter };
