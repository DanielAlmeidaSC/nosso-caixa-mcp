// Login, OAuth e acesso às ferramentas, sobre um PostgreSQL em memória
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const http = require('http');
const Module = require('module');
const { PGlite } = require('@electric-sql/pglite');

const pg = new PGlite();
const sql = async (p, ...v) => (await pg.query(p.reduce((t, x, i) => t + '$' + i + x), v)).rows;
const carregar = Module._load;
Module._load = function (nome, ...resto) {
  return nome === '@neondatabase/serverless' ? { neon: () => sql } : carregar.call(this, nome, ...resto);
};
Object.assign(process.env, { DATABASE_URL: 'teste', ADMIN_USER: 'admin', ADMIN_PASSWORD: 'senha-do-admin', SESSION_SECRET: 's'.repeat(32), MCP_BASE_URL: 'https://mcp.teste' });

const lib = require('../api/_lib');
async function chamar(mod, { method = 'POST', body, ip = '10.0.0.1', cookie } = {}) {
  const out = { headers: {} };
  const res = { setHeader(k, v) { out.headers[k] = v; }, status(c) { out.status = c; return this; }, json(j) { out.body = j; return this; }, send(j) { out.body = j; return this; }, end() {} };
  await require(mod)({ method, body, headers: { 'x-real-ip': ip, cookie }, query: {} }, res);
  return out;
}
const login = (usuario, senha, ip) => chamar('../api/login', { body: { usuario, senha }, ip });

// pedido real ao endpoint MCP
async function mcp(token, method, params) {
  const handler = require('../api/mcp');
  const server = http.createServer((req, res) => {
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (j) => res.end(JSON.stringify(j));
    handler(req, res);
  });
  await new Promise((ok) => server.listen(0, ok));
  const r = await fetch('http://127.0.0.1:' + server.address().port, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const texto = await r.text();
  server.close();
  return JSON.parse(texto.startsWith('{') ? texto : texto.split('data: ')[1]);
}
const tool = async (t, name, args) => (await mcp(t, 'tools/call', { name, arguments: args })).result;

async function autorizar(userId) {
  const code = crypto.randomBytes(32).toString('base64url'), verifier = 'v'.repeat(50);
  await pg.query("insert into mcp_oauth_clients values('c','c','[]') on conflict do nothing");
  await pg.query("insert into mcp_oauth_codes(code_hash,user_id,client_id,redirect_uri,code_challenge,resource,scope,expires_at) values($1,$2,'c','https://chatgpt.com/x',$3,'https://mcp.teste/api/mcp','finance:read finance:write',now()+interval '5 minutes')",
    [crypto.createHash('sha256').update(code).digest('hex'), userId, crypto.createHash('sha256').update(verifier).digest('base64url')]);
  return chamar('../api/_oauth_handlers/token', { body: { grant_type: 'authorization_code', client_id: 'c', code, code_verifier: verifier, redirect_uri: 'https://chatgpt.com/x', resource: 'https://mcp.teste/api/mcp' } });
}
const renovar = (refresh_token) => chamar('../api/_oauth_handlers/token', { body: { grant_type: 'refresh_token', client_id: 'c', refresh_token, resource: 'https://mcp.teste/api/mcp' } });

async function usuario(id) {
  const salt = 'sal', senha = 'senha-' + id;
  await pg.query('insert into usuarios(id,nome,usuario,senha_hash,senha_salt) values($1,$1,$1,$2,$3)', [id, lib.hashPassword(senha, salt), salt]);
}

test.before(() => lib.init());

test('login tem limite de tentativas, inclusive trocando de endereço', async () => {
  await usuario('ana');
  const s = [];
  for (let i = 0; i < 32; i++) s.push((await login('ana', 'errada', '172.16.0.' + i)).status);
  assert.strictEqual(s[29], 401);
  assert.strictEqual(s[30], 429);
  assert.strictEqual((await login('ana', 'senha-ana', '172.16.1.1')).status, 429);
});

test('cada conta lê e grava só os próprios dados pelas ferramentas', async () => {
  await usuario('bia'); await usuario('carla');
  const b = (await autorizar('bia')).body.access_token, c = (await autorizar('carla')).body.access_token;
  const r = await tool(b, 'criar_registro', { tipo: 'people', dados: { name: 'Pessoa da Bia' } });
  assert.ok(!r.isError, JSON.stringify(r));
  await tool(b, 'criar_registro', { tipo: 'boxes', dados: { name: 'Caixa da Bia', goal: 10, saved: 5 } });
  assert.match((await tool(b, 'listar_caixinhas', {})).content[0].text, /Caixa da Bia/);
  assert.doesNotMatch((await tool(c, 'listar_caixinhas', {})).content[0].text, /Bia/);
  assert.strictEqual((await tool('x'.repeat(43), 'listar_caixinhas', {})).isError, true);
  assert.ok((await mcp(null, 'tools/list', {})).result.tools.length > 15);
});

test('senha temporária bloqueia login, código e acesso', async () => {
  await usuario('duda');
  const t = (await autorizar('duda')).body;
  await pg.query("update usuarios set trocar_senha=true, senha_expira=now()+interval '1 hour' where id='duda'");
  assert.strictEqual((await login('duda', 'senha-duda', '10.1.1.1')).status, 403);
  assert.strictEqual((await autorizar('duda')).status, 400);
  assert.strictEqual((await tool(t.access_token, 'listar_caixinhas', {})).isError, true);
  assert.strictEqual((await renovar(t.refresh_token)).status, 400);
});

test('trocar a senha do administrador encerra os acessos de IA dele', async () => {
  const t = (await autorizar('admin')).body;
  assert.ok(!(await tool(t.access_token, 'listar_caixinhas', {})).isError);
  process.env.ADMIN_PASSWORD = 'outra-senha-do-admin';
  assert.strictEqual((await tool(t.access_token, 'listar_caixinhas', {})).isError, true);
  assert.strictEqual((await renovar(t.refresh_token)).status, 400);
});

test('registro de clientes OAuth tem limite', async () => {
  const s = [];
  for (let i = 0; i < 31; i++) s.push((await chamar('../api/_oauth_handlers/register', { body: { redirect_uris: ['https://claude.ai/x'] }, ip: '192.0.2.9' })).status);
  assert.strictEqual(s[29], 201);
  assert.strictEqual(s[30], 429);
});
