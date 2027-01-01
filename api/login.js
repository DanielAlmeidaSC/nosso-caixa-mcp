// POST /api/login   { usuario, senha }  -> cria a sessão (cookie HttpOnly)
// DELETE /api/login                     -> encerra a sessão
const { COOKIE, db, init, configOk, admin, igual, hashPassword, marcaAdmin, marcaUsuario, token, limiteLogin, liberarLogin } = require('./_lib');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const attrs = 'Path=/; HttpOnly; Secure; SameSite=Strict';

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', `${COOKIE}=; ${attrs}; Max-Age=0`);
    return res.status(200).json({ ok: true });
  }
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });
  if (!configOk(res)) return;

  const usuario = String((req.body && req.body.usuario) || '').trim().toLowerCase();
  const senha = String((req.body && req.body.senha) || '').slice(0, 1024);
  const entrar = (id, marca) => {
    res.setHeader('Set-Cookie', `${COOKIE}=${token(id, marca)}; ${attrs}; Max-Age=${30 * 24 * 3600}`);
    return res.status(200).json({ ok: true });
  };

  try {
    await init();
    if (!(await limiteLogin(req, usuario))) {
      return res.status(429).json({ erro: 'Muitas tentativas. Aguarde 15 minutos.' });
    }
    const a = admin();
    if (usuario === a.usuario && igual(senha, a.senha)) {
      await liberarLogin(req, usuario);
      return entrar('admin', marcaAdmin());
    }

    const r = await db()`select id, senha_hash, senha_salt, trocar_senha from usuarios where usuario = ${usuario} and ativo`;
    // calcula o hash mesmo sem usuário, para não revelar quais nomes existem
    const hash = hashPassword(senha, r.length ? r[0].senha_salt : 'sem-usuario');
    if (r.length && igual(hash, r[0].senha_hash)) {
      if (r[0].trocar_senha) return res.status(403).json({ erro: 'Troque a senha temporária no painel do Nosso Caixa antes de conectar.' });
      await liberarLogin(req, usuario);
      return entrar(r[0].id, marcaUsuario(r[0].senha_hash));
    }

    await new Promise((ok) => setTimeout(ok, 800)); // atrasa tentativas erradas
    res.status(401).json({ erro: 'Usuário ou senha incorretos.' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro no servidor' });
  }
};
