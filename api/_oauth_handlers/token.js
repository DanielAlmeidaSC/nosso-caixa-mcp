const { db, init, marcaAdmin } = require('../_lib');
const { resourceUri, hash, randomToken, body } = require('../_oauth');

const lifetime = 15 * 60;
async function issue(userId, clientId, resource, scope) {
  const access = randomToken(), refresh = randomToken();
  const marca = userId === 'admin' ? marcaAdmin() : null;
  await db()`insert into mcp_oauth_access_tokens(token_hash,user_id,client_id,resource,scope,admin_marca,expires_at)
    values(${hash(access)},${userId},${clientId},${resource},${scope},${marca},${new Date(Date.now()+lifetime*1000).toISOString()})`;
  await db()`insert into mcp_oauth_refresh_tokens(token_hash,user_id,client_id,resource,scope,admin_marca,expires_at)
    values(${hash(refresh)},${userId},${clientId},${resource},${scope},${marca},${new Date(Date.now()+30*24*3600*1000).toISOString()})`;
  return { access_token: access, token_type: 'Bearer', expires_in: lifetime, refresh_token: refresh, scope };
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Pragma','no-cache');
  if (req.method !== 'POST') return res.status(405).json({ error:'method_not_allowed' });
  try {
    await init();
    const p = body(req), sql = db();
    if (!p.client_id || p.resource !== resourceUri()) return res.status(400).json({ error:'invalid_request' });
    if (p.grant_type === 'authorization_code') {
      if (!p.code || !p.redirect_uri || !p.code_verifier) return res.status(400).json({ error:'invalid_request' });
      const rows = await sql`select user_id,client_id,redirect_uri,code_challenge,resource,scope
        from mcp_oauth_codes where code_hash = ${hash(p.code)} and used_at is null and expires_at > now() limit 1`;
      if (!rows.length) return res.status(400).json({ error:'invalid_grant' });
      const c = rows[0];
      const challenge = require('crypto').createHash('sha256').update(String(p.code_verifier)).digest('base64url');
      if (c.client_id !== p.client_id || c.redirect_uri !== p.redirect_uri ||
          c.resource !== p.resource || challenge !== c.code_challenge) return res.status(400).json({ error:'invalid_grant' });
      const consumed = await sql`update mcp_oauth_codes set used_at=now()
        where code_hash=${hash(p.code)} and used_at is null and expires_at > now() returning user_id`;
      if (!consumed.length) return res.status(400).json({ error:'invalid_grant' });
      if (c.user_id !== 'admin') {
        const ok = await sql`select id from usuarios where id=${c.user_id} and ativo=true and not trocar_senha limit 1`;
        if (!ok.length) return res.status(400).json({ error:'invalid_grant' });
      }
      return res.status(200).json(await issue(c.user_id,c.client_id,c.resource,c.scope || 'finance:read'));
    }
    if (p.grant_type === 'refresh_token') {
      if (!p.refresh_token) return res.status(400).json({ error:'invalid_request' });
      const rows = await sql`update mcp_oauth_refresh_tokens set revoked_at=now()
        where token_hash=${hash(p.refresh_token)} and client_id=${p.client_id}
          and resource=${p.resource} and revoked_at is null and expires_at > now()
        returning user_id,client_id,resource,scope,admin_marca`;
      if (!rows.length) return res.status(400).json({ error:'invalid_grant' });
      const t = rows[0];
      if (t.user_id === 'admin') {
        // a senha do administrador mudou: é preciso autorizar de novo
        if (t.admin_marca !== marcaAdmin()) return res.status(400).json({ error:'invalid_grant' });
      } else {
        const active = await sql`select id from usuarios where id=${t.user_id} and ativo=true and not trocar_senha limit 1`;
        if (!active.length) return res.status(400).json({ error:'invalid_grant' });
      }
      return res.status(200).json(await issue(t.user_id,t.client_id,t.resource,t.scope || 'finance:read'));
    }
    return res.status(400).json({ error:'unsupported_grant_type' });
  } catch (e) {
    console.error('Falha no endpoint de token OAuth MCP.');
    return res.status(500).json({ error:'server_error' });
  }
};
