const crypto = require('crypto');
const { db, init, ip, dentroDoLimite } = require('../_lib');
const { body } = require('../_oauth');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    const input = body(req);
    const redirects = input.redirect_uris;
    if (!Array.isArray(redirects) || redirects.length < 1 || redirects.length > 10 ||
        redirects.some((value) => {
          try {
            const u = new URL(value);
            return !((u.protocol === 'https:' && ['chatgpt.com','claude.ai'].includes(u.hostname)) || (process.env.NODE_ENV !== 'production' && u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)));
          } catch { return true; }
        })) return res.status(400).json({ error: 'invalid_redirect_uri' });
    if (input.grant_types && !input.grant_types.every((x) => ['authorization_code','refresh_token'].includes(x))) {
      return res.status(400).json({ error: 'invalid_client_metadata' });
    }
    if (input.response_types && !input.response_types.includes('code')) return res.status(400).json({ error: 'invalid_client_metadata' });
    if (input.token_endpoint_auth_method && input.token_endpoint_auth_method !== 'none') {
      return res.status(400).json({ error: 'invalid_client_metadata' });
    }
    await init();
    // limite folgado: clientes como o ChatGPT registram a partir de endereços compartilhados
    if (!(await dentroDoLimite('oauth-registro:' + ip(req), 30, 3600))) return res.status(429).json({ error: 'temporarily_unavailable' });
    const clientId = crypto.randomUUID();
    const name = String(input.client_name || 'Cliente MCP').slice(0, 120);
    await db()`insert into mcp_oauth_clients(client_id, client_name, redirect_uris)
      values(${clientId}, ${name}, ${JSON.stringify(redirects)}::jsonb)`;
    return res.status(201).json({
      client_id: clientId, client_name: name, redirect_uris: redirects,
      grant_types: ['authorization_code','refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'none'
    });
  } catch (e) {
    console.error('Falha no registro OAuth MCP.');
    return res.status(500).json({ error: 'server_error' });
  }
};
