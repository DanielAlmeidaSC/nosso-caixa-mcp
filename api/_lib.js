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
    res.status(500).json({ erro: 'Variáveis de ambiente ausentes: ' + falta.join(', ') });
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
  const corpo = Buffer.from(JSON.stringify({ id, marca, exp: Date.now() + 30 * 24 * 3600 * 1000 })).toString('base64url');
  return corpo + '.' + sign(corpo);
}

function ler(tok) {
  if (!tok) return null;
  const [corpo, sig] = tok.split('.');
  if (!corpo || !sig || !igual(sig, sign(corpo))) return null;
  const p = JSON.parse(Buffer.from(corpo, 'base64url').toString());
  return Date.now() < p.exp ? p : null;
}

// Valida e grava um usuário padrão (usado pelo cadastro público e pelo administrador)
async function criarUsuario(body) {
  const nome = String((body && body.nome) || '').trim();
  const usuario = String((body && body.usuario) || '').trim().toLowerCase();
  const senha = String((body && body.senha) || '');
  if (nome.length < 2 || nome.length > 80) return { status: 400, erro: 'Informe um nome entre 2 e 80 caracteres.' };
  if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) return { status: 400, erro: 'Usuário deve ter 3 a 40 caracteres: letras, números, ponto, _ ou -.' };
  if (senha.length < 8 || senha.length > 128) return { status: 400, erro: 'A senha deve ter entre 8 e 128 caracteres.' };
  // mesma mensagem de nome repetido, para não revelar qual é o usuário do administrador
  const repetido = { status: 409, erro: 'Este nome de usuário já está cadastrado.' };
  if (usuario === admin().usuario) return repetido;

  await init();
  const salt = crypto.randomBytes(16).toString('hex'), hash = hashPassword(senha, salt);
  const r = await db()`insert into usuarios(id, nome, usuario, senha_hash, senha_salt, perfil)
    values(${crypto.randomUUID()}, ${nome}, ${usuario}, ${hash}, ${salt}, 'usuario')
    on conflict (usuario) do nothing returning id, nome, usuario, perfil, ativo, criado_em`;
  if (!r.length) return repetido;
  return { status: 201, usuario: r[0], marca: marcaUsuario(hash) };
}

// Devolve o usuário logado, ou responde o erro e devolve null.
// Usuários padrão são conferidos no banco a cada pedido: desativar ou remover vale na hora.
async function auth(req, res) {
  if (!configOk(res)) return null;
  const c = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  const p = ler(c && c.slice(COOKIE.length + 1));
  if (p) {
    if (p.id === 'admin') {
      const u = admin().usuario;
      if (p.marca === marcaAdmin()) return { id: 'admin', nome: u, usuario: u, perfil: 'admin' };
    } else {
      await init();
      const r = await db()`select id, nome, usuario, perfil, senha_hash from usuarios where id = ${p.id} and ativo`;
      if (r.length && p.marca === marcaUsuario(r[0].senha_hash)) {
        const { senha_hash, ...user } = r[0];
        return user;
      }
    }
  }
  res.status(401).json({ erro: 'Não autorizado' });
  return null;
}

module.exports = { COOKIE, db, init, configOk, admin, igual, hashPassword, marcaAdmin, marcaUsuario, token, criarUsuario, auth };
