// Funções compartilhadas pela API (arquivos com "_" não viram rota na Vercel)
const crypto = require('crypto');

const COOKIE = 'caixa_sess';
let _sql, _ready;

function db() {
  if (!_sql) {
    const { neon } = require('@neondatabase/serverless');
    _sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  }
  return _sql;
}

// Cria as tabelas no primeiro acesso
async function init() {
  if (!_ready) {
    const sql = db();
    _ready = (async () => {
      await sql`create table if not exists estado (
        id text primary key,
        dados jsonb not null,
        versao integer not null default 1,
        atualizado_em timestamptz not null default now()
      )`;
      await sql`create table if not exists layout_global (
        id text primary key,
        dados jsonb not null,
        atualizado_em timestamptz not null default now()
      )`;
      await sql`create table if not exists usuarios (
        id text primary key,
        nome text not null,
        usuario text not null unique,
        senha_hash text not null,
        senha_salt text not null,
        perfil text not null default 'usuario',
        ativo boolean not null default true,
        criado_em timestamptz not null default now()
      )`;
      // mesmas colunas e tabelas do painel (os dois projetos compartilham o banco)
      await sql`alter table usuarios add column if not exists aprovacao text not null default 'aprovado'`;
      await sql`alter table usuarios add column if not exists trocar_senha boolean not null default false`;
      await sql`alter table usuarios add column if not exists senha_expira timestamptz`;
      await sql`create table if not exists limites (chave text primary key, total integer not null, inicio timestamptz not null default now())`;
      await sql`create table if not exists sessoes_encerradas (sid text primary key, expira timestamptz not null)`;
      await sql`create table if not exists mcp_oauth_clients (
        client_id text primary key,
        client_name text not null,
        redirect_uris jsonb not null,
        created_at timestamptz not null default now()
      )`;
      await sql`create table if not exists mcp_oauth_codes (
        code_hash text primary key,
        user_id text not null,
        client_id text not null references mcp_oauth_clients(client_id) on delete cascade,
        redirect_uri text not null,
        code_challenge text not null,
        resource text not null,
        expires_at timestamptz not null,
        used_at timestamptz
      )`;
      await sql`alter table mcp_oauth_codes add column if not exists scope text not null default 'finance:read'`;
      await sql`create table if not exists mcp_oauth_access_tokens (
        token_hash text primary key,
        user_id text not null,
        client_id text not null references mcp_oauth_clients(client_id) on delete cascade,
        resource text not null,
        scope text not null,
        expires_at timestamptz not null,
        revoked_at timestamptz
      )`;
      await sql`create table if not exists mcp_oauth_refresh_tokens (
        token_hash text primary key,
        user_id text not null,
        client_id text not null references mcp_oauth_clients(client_id) on delete cascade,
        resource text not null,
        scope text not null,
        expires_at timestamptz not null,
        revoked_at timestamptz
      )`;
      // identifica com qual senha do administrador o acesso foi concedido
      await sql`alter table mcp_oauth_access_tokens add column if not exists admin_marca text`;
      await sql`alter table mcp_oauth_refresh_tokens add column if not exists admin_marca text`;
    })().catch((e) => { _ready = null; throw e; });
  }
  return _ready;
}

// O administrador vem só das variáveis de ambiente (não fica no banco)
function admin() {
  const env = process.env;
  return {
    usuario: String(env.ADMIN_USER || env.admin_user || '').trim().toLowerCase(),
    senha: env.ADMIN_PASSWORD || env.admin_password || env.APP_PASSWORD || '',
  };
}

function configOk(res) {
  const a = admin(), falta = [];
  if (!a.usuario) falta.push('ADMIN_USER');
  if (!a.senha) falta.push('ADMIN_PASSWORD');
  if (!process.env.SESSION_SECRET) falta.push('SESSION_SECRET');
  if (!(process.env.DATABASE_URL || process.env.POSTGRES_URL)) falta.push('DATABASE_URL');
  if (falta.length) {
    console.error('Variáveis de ambiente ausentes: ' + falta.join(', '));
    res.status(500).json({ erro: 'Servidor não configurado. Consulte os logs.' });
    return false;
  }
  return true;
}

const hashPassword = (senha, salt) => crypto.scryptSync(String(senha), salt, 64).toString('hex');

function igual(x, y) {
  const h = (v) => crypto.createHash('sha256').update(String(v)).digest();
  return crypto.timingSafeEqual(h(x), h(y));
}

const sign = (v) => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(v).digest('hex');

// "marca" muda quando a senha (ou o usuário admin) muda, derrubando as sessões antigas
const marcaAdmin = () => sign('admin:' + admin().usuario + ':' + admin().senha);
const marcaUsuario = (hash) => sign('usuario:' + hash);

function token(id, marca) {
  const sid = crypto.randomBytes(16).toString('hex');
  const corpo = Buffer.from(JSON.stringify({ id, marca, sid, exp: Date.now() + 30 * 24 * 3600 * 1000 })).toString('base64url');
  return corpo + '.' + sign(corpo);
}

function ler(tok) {
  if (!tok) return null;
  const [corpo, sig] = tok.split('.');
  if (!corpo || !sig || !igual(sig, sign(corpo))) return null;
  const p = JSON.parse(Buffer.from(corpo, 'base64url').toString());
  return p.sid && Date.now() < p.exp ? p : null;
}

const ip = (req) => String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || 'desconhecido').trim();

async function dentroDoLimite(chave, max, segundos) {
  await init();
  const r = await db()`insert into limites (chave, total) values (${chave}, 1)
    on conflict (chave) do update set
      total = case when limites.inicio < now() - make_interval(secs => ${segundos}) then 1 else limites.total + 1 end,
      inicio = case when limites.inicio < now() - make_interval(secs => ${segundos}) then now() else limites.inicio end
    returning total`;
  return r[0].total <= max;
}
const zerarLimite = (chave) => db()`delete from limites where chave = ${chave}`;

// Mesmas chaves do painel, para as tentativas nos dois somarem
async function limiteLogin(req, usuario) {
  const u = usuario.slice(0, 40), origem = 'login:' + ip(req);
  return (await dentroDoLimite(origem, 50, 900))
    && (await dentroDoLimite(origem + ':' + u, 10, 900))
    && (await dentroDoLimite('login-u:' + u, 30, 900));
}
async function liberarLogin(req, usuario) {
  const u = usuario.slice(0, 40);
  await zerarLimite('login:' + ip(req) + ':' + u);
  await zerarLimite('login-u:' + u);
}

// Devolve o usuário logado, ou responde o erro e devolve null.
// Usuários padrão são conferidos no banco a cada pedido: desativar ou remover vale na hora.
async function auth(req, res) {
  if (!configOk(res)) return null;
  const c = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  const p = ler(c && c.slice(COOKIE.length + 1));
  if (p) {
    await init();
    const fora = await db()`select 1 from sessoes_encerradas where sid = ${p.sid}`;
    if (fora.length) {
      // sessão encerrada
    } else if (p.id === 'admin') {
      const u = admin().usuario;
      if (p.marca === marcaAdmin()) return { id: 'admin', nome: u, usuario: u, perfil: 'admin' };
    } else {
      const r = await db()`select id, nome, usuario, perfil, senha_hash from usuarios where id = ${p.id} and ativo and not trocar_senha`;
      if (r.length && p.marca === marcaUsuario(r[0].senha_hash)) {
        const { senha_hash, ...user } = r[0];
        return user;
      }
    }
  }
  res.status(401).json({ erro: 'Não autorizado' });
  return null;
}

module.exports = { COOKIE, db, init, configOk, admin, igual, hashPassword, marcaAdmin, marcaUsuario, token, auth, ip, dentroDoLimite, limiteLogin, liberarLogin };
