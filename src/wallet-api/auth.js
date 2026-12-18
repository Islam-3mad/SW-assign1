'use strict';

// Token-based authentication (Q-22: "simple token-based login is enough").
// The router only needs an object with `async verify(token) -> { userId, role } | null`,
// so the team's real login module can replace StaticTokenAuthenticator without
// touching the wallet API.

function extractBearerToken(header) {
  if (typeof header !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

class StaticTokenAuthenticator {
  // tokens: { '<token>': { userId, role } }
  constructor(tokens) {
    this.tokens = new Map(Object.entries(tokens || {}));
  }

  async verify(token) {
    const user = this.tokens.get(token);
    return user ? { userId: user.userId, role: user.role } : null;
  }
}

module.exports = { extractBearerToken, StaticTokenAuthenticator };
