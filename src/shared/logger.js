'use strict';

// Tiny injectable logger so tests can assert what was logged (e.g. an ignored duplicate callback).
const consoleLogger = {
  info: (...a) => console.log(...a),
  warn: (...a) => console.warn(...a),
  error: (...a) => console.error(...a)
};

function memoryLogger() {
  const lines = [];
  const add = (level) => (message, meta) => lines.push({ level, message, meta });
  return { info: add('info'), warn: add('warn'), error: add('error'), lines };
}

module.exports = { consoleLogger, memoryLogger };
