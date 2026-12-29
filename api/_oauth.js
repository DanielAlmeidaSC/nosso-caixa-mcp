const crypto = require('crypto');
const { auth } = require('./_lib');

function baseUrl() {
  const configured = process.env.MCP_BASE_URL || (process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : '');
  if (!configured) throw new Error('Configure MCP_BASE_URL com a origem HTTPS do site.');
  const url = new URL(configured);
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.hostname === 'localhost')) {
    throw new Error('MCP_BASE_URL deve usar HTTPS.');
  }
  return url.origin;
}
function resourceUri() { return baseUrl() + '/api/mcp'; }
function hash(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
function randomToken() { return crypto.randomBytes(32).toString('base64url'); }
async function sessionUser(req) {
  const fake = { status() { return this; }, json() { return this; } };
  return auth(req, fake);
}
function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return Object.fromEntries(new URLSearchParams(req.body));
  return {};
}
function esc(value) {
  return String(value || '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
module.exports = { baseUrl, resourceUri, hash, randomToken, sessionUser, body, esc };
