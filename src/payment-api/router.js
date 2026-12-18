'use strict';

// Mounted like the wallet router: app.use('/payments', createPaymentRouter({ paymentService, authenticator }))
//   POST /inquiry   bill, fee and total before paying
//   POST /          pay (Idempotency-Key header required)
//   GET  /:id       payment state and history (owner only)

const { createPaymentHandlers } = require('./handlers');
const { extractBearerToken } = require('../wallet-api/auth');
const { ApiError, errorToResponse, errorBody } = require('../wallet-api/http-errors');

const STATUS_BY_CODE = Object.freeze({
  PAYMENT_NOT_FOUND: 404,
  UNKNOWN_BILLER: 404,
  BILLER_UNAVAILABLE: 502,
  INVALID_IDEMPOTENCY_KEY: 400,
  INVALID_BODY: 400
});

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

function toResponse(err) {
  const status = STATUS_BY_CODE[err && err.code];
  if (status) {
    return { status, body: errorBody(err.code, err.message) };
  }
  return errorToResponse(err);
}

function createPaymentRouter({ paymentService, authenticator, logger = console, maxBodyBytes = 16 * 1024 }) {
  if (!paymentService || !authenticator) {
    throw new Error('createPaymentRouter requires paymentService and authenticator');
  }
  const handlers = createPaymentHandlers({ paymentService });

  function resolve(pathname, method) {
    const routes = [];
    if (pathname === '/inquiry') {
      routes.push({ method: 'POST', handler: handlers.inquiry, params: {} });
    } else if (pathname === '/') {
      routes.push({ method: 'POST', handler: handlers.pay, params: {} });
    } else {
      const match = /^\/([^/]+)$/.exec(pathname);
      if (match) {
        routes.push({ method: 'GET', handler: handlers.getPayment, params: { id: decodeURIComponent(match[1]) } });
      }
    }
    return { routes, route: routes.find((r) => r.method === method) };
  }

  return async function paymentRouter(req, res, next) {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const { routes, route } = resolve(pathname, req.method);

    if (routes.length === 0) {
      if (typeof next === 'function') {
        next();
        return;
      }
      send(res, 404, errorBody('NOT_FOUND', 'Route not found'));
      return;
    }
    if (!route) {
      res.setHeader('Allow', routes.map((r) => r.method).join(', '));
      send(res, 405, errorBody('METHOD_NOT_ALLOWED', 'Method not allowed'));
      return;
    }

    try {
      const token = extractBearerToken(req.headers.authorization);
      const user = token ? await authenticator.verify(token) : null;
      if (!user) {
        throw new ApiError(401, 'UNAUTHENTICATED', 'A valid Bearer token is required');
      }
      const body = route.method === 'POST' ? await readJsonBody(req, maxBodyBytes) : undefined;
      const result = await route.handler({ user, body, headers: req.headers, params: route.params });
      send(res, result.status, result.body);
    } catch (err) {
      const response = toResponse(err);
      if (response.status >= 500 && response.status !== 502) {
        logger.error('[payment-api] unexpected error', err);
      }
      if (response.status === 401) {
        res.setHeader('WWW-Authenticate', 'Bearer');
      }
      send(res, response.status, response.body);
    }
  };
}

module.exports = { createPaymentRouter };