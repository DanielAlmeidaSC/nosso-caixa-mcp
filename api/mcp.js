// MCP remoto do Nosso Caixa — leitura e escrita, autenticado por OAuth.
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { z } = require('zod');
const { db, init, marcaAdmin } = require('./_lib');
const { hash, resourceUri } = require('./_oauth');
const { registerWriteTools } = require('./_write');

const money = (v) => Number(v || 0);
const currentMonth = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit'
}).format(new Date());
const monthSchema = z.string().regex(/^\d{4}-\d{2}$/, 'Use o formato AAAA-MM.');

async function authorized(req) {
  const header = req.headers.authorization || '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(supplied)) return null;
  await init();
  const rows = await db()`select t.user_id, t.scope from mcp_oauth_access_tokens t
    left join usuarios u on u.id=t.user_id
    where t.token_hash=${hash(supplied)} and t.resource=${resourceUri()}
      and t.scope like '%finance:read%' and t.revoked_at is null and t.expires_at > now()
      and ((t.user_id='admin' and t.admin_marca=${marcaAdmin()}) or (u.id is not null and u.ativo=true and not u.trocar_senha))
    limit 1`;
  if (!rows.length) return null;
  return { ownerId: rows[0].user_id === 'admin' ? 'casal' : 'u:' + rows[0].user_id, scopes: String(rows[0].scope || '').split(/\s+/).filter(Boolean) };
}

async function loadData(ownerId) {
  await init();
  const rows = await db()`select dados, atualizado_em from estado where id = ${ownerId} limit 1`;
  return rows.length ? { data: rows[0].dados || {}, updatedAt: rows[0].atualizado_em } : { data: {}, updatedAt: null };
}

function personName(data, pid) {
  const person = (data.people || []).find((p) => p.id === pid);
  return person ? person.name : 'Pessoa não identificada';
}
function incomeList(data) {
  return (data.incomes || []).map((item) => ({
    pessoa: personName(data, item.pid),
    descricao: item.desc || '',
    valor_mensal: money(item.val)
  }));
}
function billsFor(data, month) {
  return (data.contas || []).filter((item) => item.rec ? item.ym <= month : item.ym === month)
    .map((item) => ({
      nome: item.name || '',
      categoria: item.cat || 'Sem categoria',
      valor: money(item.val),
      vencimento_dia: money(item.day),
      recorrente: Boolean(item.rec),
      pago: Boolean(item.paid && item.paid[month])
    }));
}
function cardBills(data, month) {
  return (data.card || []).filter((item) => item.ym === month).map((item) => {
    const card = (data.cartoes || []).find((c) => c.id === item.cid);
    return { cartao: card ? card.name : 'Cartão não identificado', mes: item.ym, valor: money(item.val) };
  });
}
function sum(list, key) {
  return list.reduce((total, item) => total + money(item[key]), 0);
}
function monthSummary(data, month) {
  const incomes = incomeList(data);
  const bills = billsFor(data, month);
  const cards = cardBills(data, month);
  const payments = (data.pays || []).filter((x) => x.ym === month);
  const amortizations = (data.amorts || []).filter((x) => x.ym === month);
  const income = sum(incomes, 'valor_mensal');
  const billsTotal = sum(bills, 'valor');
  const cardsTotal = sum(cards, 'valor');
  const paymentsTotal = sum(payments, 'val');
  const amortizationsTotal = sum(amortizations, 'val');
  return {
    mes: month,
    renda_mensal: income,
    contas: billsTotal,
    faturas_cartao: cardsTotal,
    parcelas_apartamento: paymentsTotal,
    amortizacoes: amortizationsTotal,
    despesas_e_compromissos: billsTotal + cardsTotal + paymentsTotal + amortizationsTotal,
    saldo_estimado: income - billsTotal - cardsTotal - paymentsTotal - amortizationsTotal,
    atualizado_em: null
  };
}

function apartmentSummary(data) {
  const apt = data.apt || {};
  const total = Math.max(0, Math.trunc(money(apt.total)));
  const restantes = Math.max(0, Math.min(total || money(apt.restantes), Math.trunc(money(apt.restantes))));
  const pagas = Math.max(0, total - restantes);
  const historico = (data.pays || []).slice().sort((a, b) =>
    String(b.ym || '').localeCompare(String(a.ym || ''))
  ).map((item) => ({ mes: item.ym || null, valor_pago: money(item.val) }));
  return {
    valor_parcela: money(apt.parcela),
    saldo_devedor_atual: money(apt.divida),
    total_parcelas: total,
    parcelas_pagas: pagas,
    parcelas_restantes: restantes,
    total_amortizado: money(apt.amort),
    mes_primeira_parcela: apt.inicio || null,
    total_registros_pagamento: historico.length,
    valor_total_registrado_em_pagamentos: sum(historico, 'valor_pago'),
    historico_parcelas_pagas: historico
  };
}

function addTool(server, name, description, schema, authContext, handler) {
  const ownerId = authContext && authContext.ownerId;
  server.registerTool(name, {
    description,
    inputSchema: schema,
    annotations: { readOnlyHint: true },
    // OpenAI lê o esquema no nível da ferramenta; _meta mantém compatibilidade
    // com clientes MCP que ainda usam o espelho legado.
    securitySchemes: [{ type: 'oauth2', scopes: ['finance:read'] }],
    _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['finance:read'] }] }
  }, async (args) => {
    if (!ownerId) {
      let challenge = 'Bearer error="invalid_token", error_description="Entre no Nosso Caixa para autorizar o acesso.", scope="finance:read finance:write"';
      try { challenge = 'Bearer resource_metadata="' + require('./_oauth').baseUrl() + '/.well-known/oauth-protected-resource", error="invalid_token", error_description="Entre no Nosso Caixa para autorizar o acesso.", scope="finance:read finance:write"'; } catch (e) {}
      return {
        isError: true,
        content: [{ type: 'text', text: 'Autorização necessária. Conecte sua conta do Nosso Caixa para consultar seus dados.' }],
        _meta: { 'mcp/www_authenticate': [challenge] }
      };
    }
    try {
      const { data, updatedAt } = await loadData(ownerId);
      const result = await handler(data, args);
      if (result && typeof result === 'object' && !Array.isArray(result) && 'atualizado_em' in result) {
        result.atualizado_em = updatedAt;
      }
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (error) {
      console.error('Falha ao executar ferramenta MCP:', error && error.message ? error.message : 'erro desconhecido');
      return { isError: true, content: [{ type: 'text', text: 'Não foi possível consultar os dados financeiros. Tente novamente mais tarde.' }] };
    }
  });
}

function createServer(authContext) {
  const ownerId = authContext && authContext.ownerId;
  const server = new McpServer({ name: 'nosso-caixa', version: '1.1.0' });

  addTool(server, 'resumo_financeiro',
    'Retorna renda, contas, faturas, compromissos e saldo estimado de um mês. Não altera dados.',
    { mes: monthSchema.optional() },
    authContext,
    (data, args) => monthSummary(data, args.mes || currentMonth()));

  addTool(server, 'comparar_meses',
    'Compara os principais totais financeiros de dois meses no formato AAAA-MM.',
    { mes_anterior: monthSchema, mes_atual: monthSchema },
    authContext,
    (data, args) => ({
      anterior: monthSummary(data, args.mes_anterior),
      atual: monthSummary(data, args.mes_atual),
      variacao_contas: monthSummary(data, args.mes_atual).contas - monthSummary(data, args.mes_anterior).contas,
      variacao_faturas: monthSummary(data, args.mes_atual).faturas_cartao - monthSummary(data, args.mes_anterior).faturas_cartao,
      variacao_saldo: monthSummary(data, args.mes_atual).saldo_estimado - monthSummary(data, args.mes_anterior).saldo_estimado
    }));

  addTool(server, 'listar_rendas',
    'Lista as fontes de renda e seus valores mensais cadastrados.',
    {},
    authContext,
    (data) => ({ total_mensal: sum(incomeList(data), 'valor_mensal'), rendas: incomeList(data) }));

  addTool(server, 'listar_contas',
    'Lista as contas previstas para um mês, incluindo recorrência, vencimento e situação de pagamento.',
    { mes: monthSchema.optional() },
    authContext,
    (data, args) => {
      const mes = args.mes || currentMonth();
      const contas = billsFor(data, mes);
      return { mes, total: sum(contas, 'valor'), contas };
    });

  addTool(server, 'listar_faturas',
    'Lista faturas de cartão. Quando o usuário mencionar um mês ou vencimento específico, informe obrigatoriamente mes no formato AAAA-MM (por exemplo, janeiro de 2027 = 2027-01). Quando mes for omitido, retorna todas as faturas cadastradas, sem limitar silenciosamente ao mês atual.',
    { mes: monthSchema.optional() },
    authContext,
    (data, args) => {
      const mes = args.mes || null;
      const faturas = (data.card || [])
        .filter((item) => !mes || String(item.ym || '').slice(0, 7) === mes)
        .map((item) => {
          const card = (data.cartoes || []).find((c) => c.id === item.cid);
          return {
            id: item.id || null,
            cartao: card ? card.name : 'Cartão não identificado',
            mes: String(item.ym || '').slice(0, 7) || null,
            valor: money(item.val)
          };
        })
        .sort((a, b) => String(a.mes || '').localeCompare(String(b.mes || '')) || a.cartao.localeCompare(b.cartao, 'pt-BR'));
      return {
        mes,
        total: sum(faturas, 'valor'),
        quantidade: faturas.length,
        faturas
      };
    });

  addTool(server, 'listar_caixinhas',
    'Lista as caixinhas, valores guardados e metas de cada uma.',
    {},
    authContext,
    (data) => {
      const caixinhas = (data.boxes || []).map((item) => ({
        nome: item.name || '', guardado: money(item.saved), meta: money(item.goal),
        percentual: money(item.goal) > 0 ? Math.round(money(item.saved) / money(item.goal) * 100) : null
      }));
      return { total_guardado: sum(caixinhas, 'guardado'), caixinhas };
    });

  addTool(server, 'listar_metas',
    'Lista objetivos financeiros e seus prazos e caixinhas vinculadas.',
    {},
    authContext,
    (data) => ({
      metas: (data.metas || []).map((item) => {
        const box = (data.boxes || []).find((b) => b.id === item.bid);
        return { nome: item.name || '', valor_alvo: money(item.target), prazo: item.ym || null, caixinha: box ? box.name : null };
      })
    }));

  addTool(server, 'listar_amortizacoes',
    'Lista as amortizações registradas por mês e o total amortizado.',
    { mes: monthSchema.optional() },
    authContext,
    (data, args) => {
      const rows = (data.amorts || []).filter((item) => !args.mes || item.ym === args.mes)
        .map((item) => ({ mes: item.ym, valor: money(item.val) }));
      return { total: sum(rows, 'valor'), amortizacoes: rows };
    });

  addTool(server, 'consultar_financiamento_apartamento',
    'Consulta saldo devedor atual, valor da parcela, total de parcelas, parcelas pagas e restantes e total amortizado do financiamento do apartamento.',
    {},
    authContext,
    (data) => apartmentSummary(data));

  addTool(server, 'listar_parcelas_apartamento',
    'Lista as parcelas do apartamento já pagas e informa quantas ainda faltam. Pode filtrar o histórico por mês no formato AAAA-MM.',
    { mes: monthSchema.optional() },
    authContext,
    (data, args) => {
      const resumo = apartmentSummary(data);
      const pagamentos = resumo.historico_parcelas_pagas.filter((item) => !args.mes || item.mes === args.mes);
      return {
        total_parcelas: resumo.total_parcelas,
        parcelas_pagas: resumo.parcelas_pagas,
        parcelas_restantes: resumo.parcelas_restantes,
        mes_filtro: args.mes || null,
        quantidade_registros: pagamentos.length,
        valor_total_registrado: sum(pagamentos, 'valor_pago'),
        pagamentos
      };
    });

  addTool(server, 'consultar_painel',
    'Lista a estrutura da página inicial e das seções do painel, incluindo os tipos e títulos dos blocos.',
    {}, authContext,
    (data) => ({ pagina_inicial: data.cfg && Array.isArray(data.cfg.homeWs) ? data.cfg.homeWs : [], secoes: data.cfg && Array.isArray(data.cfg.secs) ? data.cfg.secs : [] }));

  registerWriteTools(server, authContext);
  return server;
}

// O SDK monta os cabeçalhos a partir de req.rawHeaders (Content-Type em especial),
// então alterar apenas req.headers não tem efeito.
function setHeader(req, name, value) {
  req.headers[name] = value;
  const raw = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() !== name) raw.push(req.rawHeaders[i], req.rawHeaders[i + 1]);
  }
  raw.push(name, value);
  req.rawHeaders = raw;
}

// A Vercel entrega req.body como objeto, texto, Buffer ou undefined, conforme o Content-Type.
async function readPayload(req) {
  let body = req.body;
  if (body === undefined) {
    body = await new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (body === '') return undefined;
  return typeof body === 'string' ? JSON.parse(body) : body;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  let ownerId = null;
  try { ownerId = await authorized(req); } catch (error) {
    console.error('Falha ao validar token OAuth MCP.');
    return res.status(500).json({ erro: 'Falha ao validar autenticação MCP.' });
  }
  // A descoberta MCP (initialize/tools/list) permanece pública.
  // A autorização é exigida dentro de cada ferramenta, antes de acessar dados ou gravar alterações.
  // Lê e converte o corpo antes de entregar ao SDK, qualquer que seja o Content-Type.
  const originalType = req.headers['content-type'] || '(ausente)';
  let payload;
  try { payload = await readPayload(req); } catch (error) {
    console.error('Corpo MCP inválido. Content-Type recebido:', originalType, '| bytes:', req.headers['content-length'], '| Content-Encoding:', req.headers['content-encoding'] || '(nenhum)');
    return res.status(400).json({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error: Invalid JSON' }, id: null });
  }
  // POST sem corpo é uma sondagem do cliente (o aiohttp a envia como application/octet-stream).
  // Sem token, respondemos com o desafio OAuth para o cliente localizar o login.
  if (payload === undefined) {
    console.log('POST MCP sem corpo. Autenticado:', Boolean(ownerId));
    if (ownerId) return res.status(400).json({ jsonrpc: '2.0', error: { code: -32600, message: 'Invalid Request: empty body' }, id: null });
    try {
      const metadata = require('./_oauth').baseUrl() + '/.well-known/oauth-protected-resource';
      res.setHeader('WWW-Authenticate', 'Bearer resource_metadata="' + metadata + '", scope="finance:read finance:write"');
    } catch (e) {}
    return res.status(401).json({ erro: 'Autorização OAuth necessária.' });
  }
  if (!String(originalType).startsWith('application/json')) {
    console.log('Content-Type MCP normalizado. Recebido:', originalType);
  }
  // Compatibilidade: o SDK exige estes dois cabeçalhos exatamente assim.
  setHeader(req, 'content-type', 'application/json');
  setHeader(req, 'accept', 'application/json, text/event-stream');

  const server = createServer(ownerId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, payload);
  } catch (error) {
    console.error('Falha no endpoint MCP.');
    if (!res.headersSent) res.status(500).json({ erro: 'Falha ao processar solicitação MCP.' });
  }
};
