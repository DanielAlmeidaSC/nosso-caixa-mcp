# Nosso Caixa — Integração MCP

Conecte sua conta do **Nosso Caixa** a um assistente compatível com MCP, como o ChatGPT ou o Claude, para consultar suas informações financeiras em linguagem natural.

A integração oferece **leitura e escrita**: além de consultar, a IA pode criar, editar e excluir registros financeiros e gerenciar blocos e seções do painel, sempre na conta autenticada.

## Endereço do serviço

Após a implantação, o endereço MCP é:

```
https://nosso-caixa-mcp.vercel.app/api/mcp
```

Se você publicou o projeto em outro domínio, substitua o endereço pelo domínio configurado em `MCP_BASE_URL`, mantendo o caminho `/api/mcp`.

## O que você pode consultar

O assistente poderá utilizar estas consultas:

| Consulta | O que retorna |
|---|---|
| `resumo_financeiro` | Renda, contas, faturas, parcelas do apartamento, amortizações e saldo estimado de um mês. |
| `comparar_meses` | Compara os totais financeiros de dois meses. |
| `listar_rendas` | Fontes de renda e valores mensais. |
| `listar_contas` | Contas do mês, vencimentos, recorrência e situação de pagamento. |
| `listar_faturas` | Faturas de cartão registradas para o mês. |
| `listar_caixinhas` | Valores guardados e metas das caixinhas. |
| `listar_metas` | Objetivos financeiros, valores-alvo e prazos. |
| `listar_amortizacoes` | Amortizações registradas, por mês ou no período completo. |
| `consultar_financiamento_apartamento` | Saldo devedor atual, valor da parcela, total de parcelas, parcelas pagas e restantes e total amortizado. |
| `listar_parcelas_apartamento` | Histórico das parcelas pagas, quantidade paga e quantidade que ainda falta. Aceita filtro por mês. |
| `consultar_painel` | Estrutura da página inicial, seções e blocos existentes. |
| `criar_registro` | Cria pessoas, rendas, contas, faturas, cartões, caixinhas, metas, pagamentos e amortizações. |
| `atualizar_registro` | Edita registros existentes pelo tipo e identificador. |
| `excluir_registro` | Exclui registros; desfaz os efeitos de pagamentos e amortizações no financiamento. |
| `atualizar_financiamento` | Atualiza os dados principais do financiamento do apartamento. |
| `gerenciar_painel` | Cria, edita e remove seções e blocos (tabela, gráfico, indicador, checklist e nota). |
| `gerenciar_conteudo_bloco` | Gerencia linhas de tabelas e itens de checklist. |

### Como informar o mês

As consultas que recebem mês usam o formato `AAAA-MM`.

Exemplos:
- `2026-12`: dezembro de 2026.
- Se o mês não for informado nas consultas opcionais, será utilizado o mês atual no fuso de Brasília (America/Sao_Paulo).

## Como conectar

### ChatGPT

1. Abra as configurações do ChatGPT e acesse a área de aplicativos/conectores.
2. Adicione uma integração ou servidor MCP remoto, conforme as opções disponíveis na sua conta.
3. Informe o endereço MCP:

   `https://nosso-caixa-mcp.vercel.app/api/mcp`

4. Selecione a autenticação OAuth, quando solicitada.
5. Conclua o redirecionamento para o Nosso Caixa.
6. Entre com seu usuário e senha do Nosso Caixa.
7. Confira o nome do aplicativo e as permissões solicitadas.
8. Autorize o acesso somente se reconhecer a integração.

### Claude

1. Abra as configurações de integrações/conectores do Claude.
2. Adicione um servidor MCP remoto.
3. Informe o mesmo endereço MCP indicado acima.
4. Conclua a autenticação OAuth na página do Nosso Caixa.
5. Confira as permissões e autorize o acesso se reconhecer a integração.

> A disponibilidade e os nomes dos menus podem variar conforme o plano, a região e a versão do aplicativo cliente. Utilize a opção de conexão MCP remota quando ela estiver disponível.

## Login e autorização

- Cada pessoa deve entrar com seu próprio usuário do Nosso Caixa.
- A integração consulta e altera somente os dados associados à conta autenticada.
- A conta administrativa utiliza o conjunto de dados legado do casal.
- O consentimento é apresentado antes de liberar as consultas.
- A autorização pode ser revogada pelo endpoint de revogação da integração, quando disponibilizado na interface do cliente ou pelo fluxo OAuth.

**Importante:** nunca informe sua senha do Nosso Caixa diretamente no chat. O login acontece na página HTTPS do servidor MCP.

## Privacidade e segurança

- Login com limite de tentativas compartilhado com o painel.
- Contas com senha temporária precisam trocá-la no painel antes de conectar.
- Ao trocar `ADMIN_PASSWORD` (nos dois projetos da Vercel), os acessos do administrador precisam ser autorizados de novo.

- Comunicação protegida por HTTPS em produção.
- Autenticação OAuth 2.1 com Authorization Code e PKCE S256.
- Escopos OAuth: `finance:read` e `finance:write`, apresentados no consentimento antes da autorização.
- Tokens de acesso têm duração de 15 minutos.
- Tokens de atualização têm duração de 30 dias e são rotacionados durante a renovação.
- Tokens são armazenados no banco como hashes, não em texto puro.
- O servidor usa o banco PostgreSQL/Neon do Nosso Caixa; não é necessário criar uma cópia dos dados.
- As ferramentas de escrita exigem o escopo OAuth `finance:write` e consentimento explícito.
- Cada alteração é limitada ao estado financeiro do usuário autenticado e usa controle de versão para evitar sobrescrever mudanças concorrentes.
- Operações de pagamento e amortização atualizam o financiamento e revertem seus efeitos quando o registro é editado ou excluído.
- A edição de layout afeta as seções e os blocos pessoais do painel, não o modelo global publicado para novas contas.

O acesso deve ser autorizado apenas em clientes que você reconhece. Revogue a integração no cliente conectado se não quiser mais permitir consultas.

## Perguntas frequentes

**A integração consegue alterar lançamentos e o painel?**

Sim. Depois de autorizar a permissão de escrita, a IA pode criar, editar e excluir registros financeiros, atualizar o financiamento, criar e organizar seções, blocos, tabelas, gráficos, indicadores, notas e checklists. Ela não movimenta dinheiro em bancos; altera somente os dados registrados no Nosso Caixa.

**Preciso criar uma API key ou Client Secret?**

Não. O fluxo utiliza registro dinâmico de cliente OAuth e PKCE. O cliente MCP realiza esse processo durante a conexão.

**Preciso criar outro banco de dados?**

Não. A integração utiliza o banco PostgreSQL/Neon já utilizado pelo Nosso Caixa.

**O assistente terá acesso aos dados de outras pessoas?**

A leitura e a escrita são vinculadas à identidade autenticada. Usuários comuns acessam o próprio conjunto de dados; a conta administrativa utiliza o conjunto legado do casal.

**Por que não consigo conectar?**

Confira se o endereço termina em `/api/mcp`, se o domínio está publicado com HTTPS e se as variáveis de ambiente foram configuradas corretamente na Vercel. Se o problema persistir, remova a conexão incompleta no cliente e tente autorizar novamente.

---

# Informações para implantação (mantenedor)

Esta seção é destinada a quem administra o projeto. Clientes finais não precisam configurar uma implantação própria.

## Implantação na Vercel

1. Importe o repositório `DanielAlmeidaSC/nosso-caixa-mcp` como um projeto na Vercel.
2. Configure o projeto para utilizar o mesmo banco Neon/PostgreSQL do painel principal.
3. Cadastre as variáveis de ambiente:

| Variável | Finalidade |
|---|---|
| `DATABASE_URL` | String de conexão do banco PostgreSQL do Nosso Caixa. |
| `SESSION_SECRET` | Mesmo segredo de sessão usado pelo painel principal. |
| `ADMIN_USER` | Usuário administrativo do painel principal. |
| `ADMIN_PASSWORD` | Senha administrativa do painel principal. |
| `MCP_BASE_URL` | Origem HTTPS pública deste projeto, sem barra no final. |

4. Faça o deploy.
5. Verifique os documentos de descoberta OAuth:
   - `https://SEU-DOMINIO/.well-known/oauth-protected-resource`
   - `https://SEU-DOMINIO/.well-known/oauth-authorization-server`
6. Teste o fluxo completo com uma conta de teste antes de disponibilizar a integração.

Não coloque valores reais de variáveis de ambiente no repositório, em issues ou em documentação pública. O arquivo `.env.example` contém apenas exemplos.

## Desenvolvimento local

Requisitos: Node.js 18 ou superior e acesso a um banco de desenvolvimento.

```bash
npm install
```

Configure as variáveis do arquivo `.env.example` em um arquivo local não versionado. Não utilize credenciais de produção em ambientes de teste.

## Estrutura do projeto

```
api/
  _lib.js                    # Banco, sessão e autenticação compartilhada
  _oauth.js                  # Utilitários OAuth
  _oauth_handlers/           # Autorização, registro, tokens e metadados OAuth
  login.js                   # Login da conta Nosso Caixa
  mcp.js                     # Endpoint MCP e ferramentas de consulta
  oauth-handler.js           # Roteador dos endpoints OAuth
.env.example                 # Modelo de variáveis (sem segredos)
vercel.json                  # Rotas públicas e rewrites da Vercel
```

## Persistência OAuth

As tabelas OAuth são criadas automaticamente na primeira utilização:

- `mcp_oauth_clients`
- `mcp_oauth_codes`
- `mcp_oauth_access_tokens`
- `mcp_oauth_refresh_tokens`

Não apague essas tabelas enquanto houver conexões ativas, pois isso invalidará os registros OAuth.

## Limitações conhecidas

A disponibilidade de MCP remoto depende do cliente. Antes de considerar uma implantação pronta para produção, valide registro dinâmico, login, consentimento, chamadas de ferramentas, renovação e revogação de tokens em cada cliente suportado. Mantenha dependências atualizadas e monitore tentativas de login e erros de autenticação.
