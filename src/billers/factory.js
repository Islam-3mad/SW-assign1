'use strict';

// Factory pattern: picks the adapter for a biller code from configuration. Every
// adapters/*.js file that exports { NAME, build(settings) } is discovered automatically, so
// adding a biller means one new file plus configuration (hard case 8).

const fs = require('node:fs');
const path = require('node:path');
const { UnknownBillerError } = require('./contract');

const DEFAULT_DIR = path.join(__dirname, 'adapters');

class BillerFactory {
  constructor(settings, { adaptersDirs = [DEFAULT_DIR] } = {}) {
    this.settings = settings;
    this.builders = new Map();
    this.cache = new Map();
    for (const dir of adaptersDirs) {
      for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
        const mod = require(path.join(dir, file));
        if (mod.NAME && typeof mod.build === 'function') this.builders.set(mod.NAME.toLowerCase(), mod.build);
      }
    }
  }

  names() { return [...this.builders.keys()].sort(); }

  get(name) {
    const key = String(name).toLowerCase();
    if (!this.builders.has(key)) throw new UnknownBillerError(name);
    if (!this.cache.has(key)) this.cache.set(key, this.builders.get(key)(this.settings));
    return this.cache.get(key);
  }
}

module.exports = { BillerFactory };
