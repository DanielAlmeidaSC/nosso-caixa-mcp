# Nosso Caixa MCP

Servidor MCP remoto independente para consultar dados financeiros do Nosso Caixa. Implementa Streamable HTTP e OAuth 2.1 Authorization Code + PKCE S256.

## Endpoint MCP
`https://SEU-DOMINIO/api/mcp`

## Implantação na Vercel
1. Importe `DanielAlmeidaSC/nosso-caixa-mcp` como um projeto novo na Vercel.
2. Conecte o mesmo banco Neon/PostgreSQL usado pelo painel principal.
3. Configure as variáveis:
   - `DATABASE_URL`: a mesma connection string do banco do Nosso Caixa.
   - `SESSION_SECRET`: exatamente o mesmo valor do painel principal, para validar as sessões.
   - `ADMIN_USER` e `ADMIN_PASSWORD`: mesmas credenciais administrativas do painel.
   - `MCP_BASE_URL`: domínio HTTPS atribuído a este novo projeto, sem barra final.
4. Faça o deploy.
5. Teste os metadados:
   - `https://SEU-DOMINIO/.well-known/oauth-protected-resource`
   - `https://SEU-DOMINIO/.well-known/oauth-authorization-server`

Não use variáveis reais no GitHub. Consulte `.env.example` para os nomes.

## Conectar ao ChatGPT ou Claude
Cadastre um servidor/conector MCP remoto com a URL `https://SEU-DOMINIO/api/mcp` e autenticação OAuth. O registro dinâmico de clientes (DCR) e PKCE S256 são usados automaticamente; não há Client Secret ou API key manual.

A implementação aceita URIs de retorno HTTPS dos domínios `chatgpt.com` e `claude.ai`. A disponibilidade de conectores MCP remotos depende do plano, região e versão do cliente.

No consentimento, o usuário entra com sua conta do Nosso Caixa e autoriza somente leitura. O cookie de sessão é emitido no domínio deste servidor MCP; por isso, o formulário de login é hospedado aqui.

## Ferramentas somente leitura
- `resumo_financeiro({ mes? })`
- `comparar_meses({ mes_anterior, mes_atual })`
- `listar_rendas()`
- `listar_contas({ mes? })`
- `listar_faturas({ mes? })`
- `listar_caixinhas()`
- `listar_metas()`
- `listar_amortizacoes({ mes? })`

Meses usam `AAAA-MM`. Quando omitido, o mês atual é calculado no fuso de São Paulo.

## Dados e segurança
- O servidor usa o mesmo banco Neon do painel. Não migre nem duplique os dados.
- Cada usuário consulta somente a própria conta; os dados do administrador usam o registro legado `casal`.
- As tabelas OAuth são criadas automaticamente: `mcp_oauth_clients`, `mcp_oauth_codes`, `mcp_oauth_access_tokens` e `mcp_oauth_refresh_tokens`.
- Access tokens duram 15 minutos; refresh tokens duram 30 dias e são rotacionados.
- Tokens são armazenados como hashes.
- Escopo único: `finance:read`.
- Não existem ferramentas de inclusão, alteração ou exclusão de lançamentos.

## Observação
A implantação independente ainda precisa ser validada no domínio definitivo da Vercel com os fluxos reais de registro DCR, login, consentimento, chamada de ferramenta, renovação e revogação em cada cliente.
