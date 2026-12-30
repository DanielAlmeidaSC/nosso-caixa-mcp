const crypto = require('crypto');
const { db, init } = require('../_lib');
const { resourceUri, hash, randomToken, sessionUser, body, esc } = require('../_oauth');

function page(title, content) {
  return '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><style>body{font:16px system-ui;background:#f4f5f7;margin:0;padding:24px;color:#20232a}.card{max-width:440px;margin:8vh auto;background:white;padding:28px;border-radius:16px;box-shadow:0 8px 30px #0001}input,button{box-sizing:border-box;width:100%;padding:12px;margin:7px 0;border:1px solid #bbb;border-radius:8px;font:inherit}button{background:#20232a;color:white;cursor:pointer}small{color:#666}</style><main class="card"><h2>' + title + '</h2>' + content + '</main></html>';
}
function params(source) {
  return {
    response_type: source.response_type,
    client_id: source.client_id,
    redirect_uri: source.redirect_uri,
    code_challenge: source.code_challenge,
    code_challenge_method: source.code_challenge_method,
    state: source.state,
    resource: source.resource,
    scope: source.scope || 'finance:read finance:write'
  };
}
async function validate(p) {
  if (p.response_type !== 'code' || !p.client_id || !p.redirect_uri ||
      !p.code_challenge || p.code_challenge_method !== 'S256' ||
      !p.state || p.state.length > 500 || p.resource !== resourceUri() ||
      (!String(p.scope || 'finance:read finance:write').split(/\\s+/).includes('finance:read') || String(p.scope || 'finance:read finance:write').split(/\\s+/).some(x => !['finance:read','finance:write'].includes(x))))) return null;
  await init();
  const rows = await db()`select client_name, redirect_uris from mcp_oauth_clients where client_id = ${p.client_id} limit 1`;
  if (!rows.length || !Array.isArray(rows[0].redirect_uris) || !rows[0].redirect_uris.includes(p.redirect_uri)) return null;
  return rows[0];
}
function hidden(p) {
  return Object.entries(p).map(([k,v]) => '<input type="hidden" name="' + k + '" value="' + esc(v) + '">').join('');
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['GET','POST'].includes(req.method)) return res.status(405).send('Método não permitido.');
  try {
    const p = params(req.method === 'GET' ? (req.query || {}) : body(req));
    const client = await validate(p);
    if (!client) return res.status(400).send('Solicitação OAuth inválida. Volte ao ChatGPT e tente conectar novamente.');
    const user = await sessionUser(req);
    if (!user) {
      const content = '<p>Entre no Nosso Caixa para autorizar o acesso aos seus próprios dados financeiros.</p><form id="login"><label>Usuário<input name="usuario" autocomplete="username" required></label><label>Senha<input name="senha" type="password" autocomplete="current-password" required></label><button>Entrar e continuar</button><p id="msg"></p></form><small>As credenciais são enviadas somente ao domínio do Nosso Caixa.</small><script>document.getElementById("login").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.target);const r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({usuario:f.get("usuario"),senha:f.get("senha")})});if(r.ok)location.reload();else document.getElementById("msg").textContent="Usuário ou senha incorretos."})</script>';
      res.status(200); res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.send(page('Entrar no Nosso Caixa', content));
    }
    if (req.method === 'GET') {
      const content = '<p><b>' + esc(client.client_name) + '</b> solicita acesso aos dados financeiros da conta <b>' + esc(user.usuario || user.nome) + '</b>.</p><p>Permissões solicitadas: consultar, criar, editar e excluir lançamentos; atualizar financiamento; criar, editar e remover seções, blocos, linhas e checklists do painel.</p><form method="post" action="/api/oauth/authorize">' + hidden(p) + '<button name="decision" value="approve">Autorizar acesso</button><button name="decision" value="deny" style="background:#777">Cancelar</button></form><small>Você pode revogar o acesso posteriormente nas configurações da integração.</small>';
      res.status(200); res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.send(page('Autorizar integração', content));
    }
    if (body(req).decision !== 'approve') {
      const target = new URL(p.redirect_uri); target.searchParams.set('error','access_denied'); target.searchParams.set('state',p.state); target.searchParams.set('iss', require('../_oauth').baseUrl());
      res.status(302); res.setHeader('Location',target.toString());
      return res.end();
    }
    const code = randomToken();
    await db()`insert into mcp_oauth_codes(code_hash,user_id,client_id,redirect_uri,code_challenge,resource,scope,expires_at)
      values(${hash(code)},${user.id},${p.client_id},${p.redirect_uri},${p.code_challenge},${p.resource},${p.scope},${new Date(Date.now()+5*60*1000).toISOString()})`;
    const target = new URL(p.redirect_uri);
    target.searchParams.set('code',code); target.searchParams.set('state',p.state); target.searchParams.set('iss', require('../_oauth').baseUrl());
    res.status(302); res.setHeader('Location',target.toString());
    return res.end();
  } catch (e) {
    console.error('Falha no endpoint de autorização OAuth MCP.');
    return res.status(500).send('Não foi possível concluir a autorização.');
  }
};
