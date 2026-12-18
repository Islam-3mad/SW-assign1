'use strict';

// Express router for biller callbacks: mount with app.use('/callbacks', createCallbackRouter(...)).
// If BILLER_<NAME>_CALLBACK_TOKEN is configured, the request must carry the same value in the
// X-Callback-Token header; otherwise anyone could post a fake "success" (see docs/integration).

const crypto = require('node:crypto');
const express = require('express');
const { OUTCOME } = require('./callbacks');

function tokenMatches(expected, given) {
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(given || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createCallbackRouter({ handler, settings }) {
  const router = express.Router();
  router.post('/:biller', express.json(), async (req, res) => {
    const expected = settings.opt(req.params.biller, 'callback_token');
    if (expected && !tokenMatches(expected, req.get('X-Callback-Token'))) {
      return res.status(401).json({ error: 'UNAUTHORIZED_CALLBACK' });
    }
    try {
      const outcome = await handler.handle(req.params.biller, req.body);
      if (outcome === OUTCOME.INVALID) return res.status(400).json({ error: 'INVALID_CALLBACK' });
      return res.json({ outcome }); // duplicates return 200 on purpose so the biller stops retrying
    } catch {
      return res.status(500).json({ error: 'CALLBACK_NOT_APPLIED' }); // biller will retry
    }
  });
  return router;
}

module.exports = { createCallbackRouter };
