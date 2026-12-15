'use strict';

// Minimal XML helpers for AquaCo's flat SOAP-style messages (no dependency needed).
const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function build(root, children) {
  const inner = Object.entries(children).map(([k, v]) => `<${k}>${escape(v)}</${k}>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?><${root}>${inner}</${root}>`;
}

// Returns { root, get(tag) } or null when the text is not a readable message.
function parse(text) {
  const match = /^\s*(?:<\?xml[^>]*\?>)?\s*<(\w+)>([\s\S]*)<\/\1>\s*$/.exec(text || '');
  if (!match) return null;
  return {
    root: match[1],
    get(tag) {
      const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(match[2]);
      return m ? unescape(m[1]).trim() : null;
    }
  };
}

module.exports = { build, parse };
