const { auth, db, init } = require('../_lib');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control','no-store');
  try {
    const user = await auth(req,res);
    if (!user) return;
    await init();
    const sql = db();
    if (req.method === 'GET') {
      const rows = await sql`select count(*)::int as total from mcp_oauth_refresh_tokens
        where user_id=${user.id} and revoked_at is null and expires_at > now()`;
      return res.status(200).json({ ativo: Number(rows[0]?.total || 0) > 0 });
    }
    if (req.method === 'DELETE') {
      await sql`update mcp_oauth_access_tokens set revoked_at=now()
        where user_id=${user.id} and revoked_at is null`;
      await sql`update mcp_oauth_refresh_tokens set revoked_at=now()
        where user_id=${user.id} and revoked_at is null`;
      return res.status(200).json({ ok:true });
    }
    res.setHeader('Allow','GET, DELETE');
    return res.status(405).json({ error:'method_not_allowed' });
  } catch (e) {
    console.error('Falha ao revogar autorização OAuth MCP.');
    return res.status(500).json({ error:'server_error' });
  }
};
