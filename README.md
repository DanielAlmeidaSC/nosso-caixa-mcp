# Nosso Caixa MCP

Servidor MCP remoto independente para consultar os dados financeiros do Nosso Caixa. Compatível com clientes MCP remotos, incluindo ChatGPT e Claude, usando Streamable HTTP e OAuth 2.1 + PKCE S256.

## Endpoint
`https://SEU-DOMINIO/api/mcp`

## Implantação
1. Importe este repositório na Vercel.
2. Configure as variáveis de ambiente:
   - `DATABASE_URL`: conexão Neon/PostgreSQL do projeto Nosso Caixa.
   - `SESSION_SECRET`: **o mesmo valor do painel principal**, pois valida os cookies de sessão.
   - `ADMIN_USER` e `ADMIN_PASSWORD`: credenciais de administrador iguais às do painel.
   - `MCP_BASE_URL`: URL HTTPS deste projeto MCP, sem barra final.
3. Implante e teste os documentos:
   - `/.well-known/oauth-protected-resource`
   - `/.well-known/oauth-authorization-server`
4. Configure o cliente MCP com `/api/mcp` e autenticação OAuth.

## Clientes
- ChatGPT: registro dinâmico OAuth (DCR), PKCE S256.
- Claude: registro dinâmico OAuth (DCR), PKCE S256. Redirects HTTPS de `chatgpt.com` e `claude.ai` são aceitos.

## Ferramentas
- `resumo_financeiro`
- `comparar_meses`
- `listar_rendas`
- `listar_contas`
- `listar_faturas`
- `listar_caixinhas`
- `listar_metas`
- `listar_amortizacoes`

Todas são somente leitura. O usuário autoriza a própria conta; uma conta nunca pode consultar os dados de outra. Nenhuma API key manual é necessária.

## Banco compartilhado
O MCP usa as tabelas `estado`, `usuarios` e tabelas OAuth do painel existente. O módulo `api/_lib.js` cria as tabelas OAuth se não existirem. Não copie nem migre dados: use a mesma conexão Neon.

## Segurança
- Use HTTPS.
- `SESSION_SECRET` deve ser idêntico ao painel para que o login durante consentimento reconheça a sessão.
- Nunca publique valores reais de variáveis de ambiente.
- Tokens persistidos como hashes; access token dura 15 minutos e refresh token 30 dias.
- Escopo único: `finance:read`.
- O endpoint MCP não oferece ferramentas de escrita.
