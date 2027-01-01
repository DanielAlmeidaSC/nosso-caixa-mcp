// Operações de escrita do MCP, isoladas por usuário e com controle otimista de versão.
const crypto = require('crypto');
const { db, init } = require('./_lib');
const { z } = require('zod');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use AAAA-MM.');
const uid = () => crypto.randomUUID();
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const arr = (d,k) => { if(!Array.isArray(d[k])) d[k]=[]; return d[k]; };
const txt = (v,k,max=160) => { if(typeof v!=='string'||!v.trim()||v.trim().length>max) throw Error('Informe '+k+' (até '+max+' caracteres).'); return v.trim(); };
const num = (v,k) => { const n=Number(v); if(!Number.isFinite(n)||n<0||n>1e12) throw Error('Valor inválido: '+k+'.'); return n; };
const aptOf = d => { if(!d.apt||typeof d.apt!=='object') d.apt={parcela:0,divida:0,restantes:0,total:0,amort:0}; return d.apt; };

async function mutate(ownerId, fn) {
  await init(); const sql=db();
  const rows=await sql`select dados,versao from estado where id=${ownerId} limit 1`;
  const data=rows.length?obj(rows[0].dados):{};
  const result=fn(data), json=JSON.stringify(data);
  if(Buffer.byteLength(json)>2*1024*1024) throw Error('Os dados excedem o limite permitido.');
  if(!rows.length){
    const r=await sql`insert into estado(id,dados,versao) values(${ownerId},${json}::jsonb,1) on conflict(id) do nothing returning versao`;
    if(!r.length) throw Error('Os dados mudaram em outra operação. Consulte novamente e tente de novo.');
  } else {
    const r=await sql`update estado set dados=${json}::jsonb,versao=versao+1,atualizado_em=now() where id=${ownerId} and versao=${rows[0].versao} returning versao`;
    if(!r.length) throw Error('Os dados mudaram em outra operação. Consulte novamente e tente de novo.');
  }
  return result;
}
const schemaFields={
 people:['name'],incomes:['pid','desc','val'],boxes:['name','goal','saved'],cartoes:['name','closeDay','lastDay'],
 contas:['name','cat','val','day','rec','ym','paid'],metas:['name','target','ym','bid'],
 card:['cid','ym','val','lastDay','dueDate'],cardTx:['cid','date','desc','val'],pays:['ym','val','dec','abate'],amorts:['ym','val']
};
function normalize(type,input,d,creating){
  const allowed=schemaFields[type]; if(!allowed)throw Error('Tipo de registro não permitido.');
  const o={}; for(const k of allowed)if(Object.prototype.hasOwnProperty.call(input,k))o[k]=input[k];
  if('name'in o)o.name=txt(o.name,'o nome');
  if('desc'in o)o.desc=txt(o.desc,'a descrição');
  for(const k of ['val','goal','saved','target'])if(k in o)o[k]=num(o[k],k);
  if('day'in o)o.day=Math.max(1,Math.min(31,Math.trunc(num(o.day,'dia'))));
  if('closeDay'in o)o.closeDay=Math.max(1,Math.min(31,Math.trunc(num(o.closeDay,'dia de fechamento'))));
  if('date'in o){if(typeof o.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(o.date)||!Number.isFinite(Date.parse(o.date+'T12:00:00Z')))throw Error('Informe uma data válida no formato AAAA-MM-DD.');}
  if('lastDay'in o)o.lastDay=Boolean(o.lastDay);
  if('dueDate'in o&&o.dueDate!==''&&(typeof o.dueDate!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(o.dueDate)||!Number.isFinite(Date.parse(o.dueDate+'T12:00:00Z'))))throw Error('Informe uma data de vencimento válida no formato AAAA-MM-DD.');
  if('ym'in o)o.ym=month.parse(o.ym);
  if('rec'in o)o.rec=Boolean(o.rec);
  if('dec'in o)o.dec=Boolean(o.dec);
  if('abate'in o)o.abate=Boolean(o.abate);
  if('cat'in o)o.cat=String(o.cat||'Sem categoria').slice(0,80);
  if('paid'in o)o.paid=obj(o.paid);
  if('pid'in o&&!arr(d,'people').some(x=>x.id===o.pid))throw Error('Pessoa vinculada não encontrada.');
  if('cid'in o&&!arr(d,'cartoes').some(x=>x.id===o.cid))throw Error('Cartão não encontrado.');
  if(type==='cartoes'){if(o.closeDay!==undefined)o.closeDay=Math.max(1,Math.min(30,Math.trunc(num(o.closeDay,'dia de fechamento'))));if(o.lastDay!==undefined)o.lastDay=Boolean(o.lastDay);if(creating&&o.closeDay===undefined)o.closeDay=25;if(creating&&o.lastDay===undefined)o.lastDay=false;}
  if('bid'in o&&o.bid&&!arr(d,'boxes').some(x=>x.id===o.bid))throw Error('Caixinha vinculada não encontrada.');
  if(creating){
    const required={people:['name'],incomes:['pid','desc','val'],boxes:['name','goal','saved'],cartoes:['name'],contas:['name','val','day','ym'],metas:['name','target','ym'],card:['cid','ym','val'],cardTx:['cid','date','desc','val'],pays:['ym','val'],amorts:['ym','val']}[type]||[];
    for(const k of required)if(o[k]===undefined||o[k]===null||o[k]==='')throw Error('Campo obrigatório: '+k+'.');
    if(type==='incomes')o.desc=txt(o.desc,'a descrição');
    if(type==='contas'){o.day=Math.max(1,Math.min(31,Math.trunc(num(o.day||1,'dia'))));o.rec=Boolean(o.rec);o.paid={};}
    if(['card','pays','amorts','metas'].includes(type))o.ym=month.parse(o.ym);
    if(type==='card'&&o.lastDay){const [y,m]=o.ym.split('-').map(Number);o.dueDate=o.ym+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0');}
    if(type==='cardTx'){o.date=String(o.date);o.ym=invoiceMonth(d,o.cid,o.date);}
    if(type==='pays'){o.dec=Boolean(o.dec);o.abate=Boolean(o.abate);}
    if(type==='boxes'){o.goal=num(o.goal,'meta');o.saved=num(o.saved,'guardado');}
  }
  if(!Object.keys(o).length)throw Error('Informe campos válidos para alterar.');
  return o;
}
function payEffect(a,p,dir){if(p.dec)a.restantes=Math.max(0,Number(a.restantes||0)+dir);if(p.abate)a.divida=Math.max(0,Number(a.divida||0)+dir*Number(p.val||0));}
function amortEffect(a,p,dir){a.divida=Math.max(0,Number(a.divida||0)+dir*Number(p.val||0));a.amort=Math.max(0,Number(a.amort||0)-dir*Number(p.val||0));}
function invoiceMonth(d,cid,date){const card=arr(d,'cartoes').find(c=>c.id===cid);if(!card)throw Error('Cartão não encontrado.');const [y,m,day]=date.split('-').map(Number);const last=new Date(Date.UTC(y,m,0)).getUTCDate();const close=card.lastDay||Number(card.closeDay)===31?last:Math.max(1,Math.min(last,Math.trunc(Number(card.closeDay)||25)));const base=new Date(Date.UTC(y,m-1+(day>close?2:1),1));return base.getUTCFullYear()+'-'+String(base.getUTCMonth()+1).padStart(2,'0');}
function adjustInvoice(d,cid,ym,delta){const list=arr(d,'card');let f=list.find(x=>x.cid===cid&&x.ym===ym);if(!f){if(delta<=0)return;f={id:uid(),cid,ym,val:0};list.push(f);}f.val=Math.max(0,Number(f.val||0)+delta);}

function registerWriteTools(server,ctx){
 const owner=ctx&&ctx.ownerId, scopes=ctx&&ctx.scopes||[];
 const tool=(name,description,inputSchema,handler)=>server.registerTool(name,{
  description,inputSchema,annotations:{readOnlyHint:false,destructiveHint:['excluir_registro','gerenciar_painel','gerenciar_conteudo_bloco'].includes(name)},
  securitySchemes:[{type:'oauth2',scopes:['finance:write']}],_meta:{securitySchemes:[{type:'oauth2',scopes:['finance:write']}]}
 },async args=>{
  if(!owner||!scopes.includes('finance:write'))return{isError:true,content:[{type:'text',text:'Permissão de escrita não autorizada. Reconecte e aprove a permissão de alteração.'}]};
  try{return{content:[{type:'text',text:JSON.stringify(await handler(args),null,2)}]};}
  catch(e){console.error('Falha em escrita MCP:',e.message);return{isError:true,content:[{type:'text',text:e.message||'Não foi possível salvar.'}]};}
 });

 tool('criar_registro','Cria rendas, contas, faturas, cartões, pessoas, caixinhas, metas, pagamentos e amortizações no painel autenticado.',{
  tipo:z.enum(['people','incomes','boxes','cartoes','contas','metas','card','cardTx','pays','amorts']),dados:z.record(z.string(), z.unknown())
 },({tipo,dados})=>mutate(owner,d=>{
  const row=normalize(tipo,obj(dados),d,true);row.id=uid();
  if(tipo==='card'){const list=arr(d,'card'),old=list.find(x=>x.cid===row.cid&&x.ym===row.ym);if(old){old.val=row.val;return{acao:'fatura_atualizada',registro:old};}list.push(row);}
  else if(tipo==='cardTx'){arr(d,'cardTx').push(row);adjustInvoice(d,row.cid,row.ym,row.val);}
  else arr(d,tipo).push(row);
  if(tipo==='pays')payEffect(aptOf(d),row,-1);
  if(tipo==='amorts')amortEffect(aptOf(d),row,-1);
  return{acao:'criado',tipo,registro:row};
 }));
 tool('listar_cartoes','Lista os cartões cadastrados para o usuário autenticado. Sempre consulte esta ferramenta antes de registrar uma compra se o identificador do cartão não estiver disponível. Retorna o ID interno, nome e dia de fechamento de cada cartão.',{},
  async()=>{await init();const rows=await db()`select dados from estado where id=${owner} limit 1`;const d=rows.length?obj(rows[0].dados):{};return{cartoes:arr(d,'cartoes').map(c=>({id:c.id,nome:c.name,dia_fechamento:c.lastDay||Number(c.closeDay)===31?'ultimo_dia_do_mes':Number(c.closeDay)||25,fechamento_ultimo_dia:Boolean(c.lastDay)||Number(c.closeDay)===31}))};});
 tool('registrar_transacao_cartao','Registra uma compra no cartão. Informe o nome do cartão exatamente como aparece em listar_cartoes (ou seu ID, se já conhecido), a data real da compra, descrição e valor. O servidor resolve o ID internamente, calcula o mês da fatura pelo fechamento e soma o valor automaticamente. Não invente nem solicite um ID quando o nome do cartão estiver disponível.',{
  cartao:z.string().min(1).max(100),data:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),descricao:z.string().min(1).max(160),valor:z.number().positive().max(1e12)
 },({cartao,data,descricao,valor})=>mutate(owner,d=>{
  const key=String(cartao).trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
  const selected=arr(d,'cartoes').find(c=>String(c.id)===String(cartao).trim()||String(c.name||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR')===key);
  if(!selected){const available=arr(d,'cartoes').map(c=>c.name).filter(Boolean);throw Error('Cartão não encontrado. Cartões cadastrados: '+(available.join(', ')||'nenhum cartão cadastrado')+'. Use listar_cartoes e informe um nome válido.');}
  const row=normalize('cardTx',{cid:selected.id,date:data,desc:descricao,val:valor},d,true);row.id=uid();
  arr(d,'cardTx').push(row);adjustInvoice(d,row.cid,row.ym,row.val);
  return{acao:'transacao_registrada',transacao:{id:row.id,cartao:selected.name,descricao:row.desc,data:row.date,valor:row.val,fatura_mes:row.ym},fatura:{mes:row.ym,valor:arr(d,'card').find(c=>c.cid===row.cid&&c.ym===row.ym)?.val||0}};
 }));
 tool('listar_transacoes_cartao','Lista transações do extrato, com filtro opcional por cartão e período. Retorna também o mês de fatura calculado.',{
  cartao_id:z.string().optional(),mes:z.string().regex(/^\d{4}-\d{2}$/).optional()
 },async ({cartao_id,mes})=>{
  await init();const rows=await db()`select dados from estado where id=${owner} limit 1`;
  const d=rows.length?obj(rows[0].dados):{};
  const items=arr(d,'cardTx').filter(x=>(!cartao_id||x.cid===cartao_id)&&(!mes||x.ym===mes)).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  return{quantidade:items.length,total:items.reduce((t,x)=>t+Number(x.val||0),0),transacoes:items.map(x=>({id:x.id,cartao:(arr(d,'cartoes').find(c=>c.id===x.cid)||{}).name||'Cartão não identificado',descricao:x.desc,data:x.date,valor:Number(x.val||0),mes_fatura:x.ym}))};
 });
 tool('editar_transacao_cartao','Edita uma transação existente e recalcula automaticamente os valores das faturas antiga e nova.',{
  id:z.string().min(1).max(40),cartao_id:z.string().min(1).max(40).optional(),data:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),descricao:z.string().min(1).max(160).optional(),valor:z.number().positive().max(1e12).optional()
 },a=>mutate(owner,d=>{
  const rows=arr(d,'cardTx'),i=rows.findIndex(x=>x.id===a.id);if(i<0)throw Error('Transação não encontrada.');
  const old=rows[i],next={...old,cid:a.cartao_id||old.cid,date:a.data||old.date,desc:a.descricao||old.desc,val:a.valor===undefined?old.val:num(a.valor,'valor')};
  next.ym=invoiceMonth(d,next.cid,next.date);
  adjustInvoice(d,old.cid,old.ym,-Number(old.val||0));rows[i]=next;adjustInvoice(d,next.cid,next.ym,Number(next.val||0));
  return{acao:'transacao_atualizada',transacao:{id:next.id,cartao:(arr(d,'cartoes').find(c=>c.id===next.cid)||{}).name,descricao:next.desc,data:next.date,valor:next.val,mes_fatura:next.ym}};
 }));
 tool('excluir_transacao_cartao','Exclui uma transação do extrato e subtrai seu valor da fatura correspondente.',{
  id:z.string().min(1).max(40)
 },({id})=>mutate(owner,d=>{
  const rows=arr(d,'cardTx'),i=rows.findIndex(x=>x.id===id);if(i<0)throw Error('Transação não encontrada.');
  const [old]=rows.splice(i,1);adjustInvoice(d,old.cid,old.ym,-Number(old.val||0));
  return{acao:'transacao_excluida',id,valor_removido:Number(old.val||0),mes_fatura:old.ym};
 }));
 tool('atualizar_fatura','Altera o valor de uma fatura de cartão já cadastrada no painel do usuário autenticado. Primeiro use listar_faturas para localizar a fatura e obter seu id. Informe o id exato e o novo valor em reais. Não cria outra fatura e não altera faturas de outros usuários.',{
  id:z.string().min(1).max(40).describe('ID exato retornado por listar_faturas.'),
  valor:z.number().nonnegative().max(1e12).describe('Novo valor total da fatura em reais.')
 },({id,valor})=>mutate(owner,d=>{
  const list=arr(d,'card'),i=list.findIndex(x=>x.id===id);
  if(i<0)throw Error('Fatura não encontrada para este usuário. Consulte listar_faturas e tente novamente com o ID retornado.');
  const next=num(valor,'valor');
  list[i]={...list[i],val:next};
  return{acao:'fatura_atualizada',fatura:{id:list[i].id,cartao:(arr(d,'cartoes').find(c=>c.id===list[i].cid)||{}).name||'Cartão não identificado',mes:list[i].ym,valor:list[i].val}};
 }));
 
 tool('atualizar_registro','Edita um registro existente por tipo e ID. Pagamentos e amortizações ajustam o financiamento automaticamente.',{
  tipo:z.enum(['people','incomes','boxes','cartoes','contas','metas','card','pays','amorts']),id:z.string().min(1).max(40),dados:z.record(z.string(), z.unknown())
 },({tipo,id,dados})=>mutate(owner,d=>{
  const list=arr(d,tipo),i=list.findIndex(x=>x.id===id);if(i<0)throw Error('Registro não encontrado.');
  const old={...list[i]},next={...old,...normalize(tipo,obj(dados),d,false),id:old.id};
  if(tipo==='card'&&list.some((x,j)=>j!==i&&x.cid===next.cid&&x.ym===next.ym))throw Error('Já existe uma fatura para esse cartão e mês.');
  if(tipo==='pays'){const a=aptOf(d);payEffect(a,old,1);payEffect(a,next,-1);}
  if(tipo==='amorts'){const a=aptOf(d);amortEffect(a,old,1);amortEffect(a,next,-1);}
  list[i]=next;return{acao:'atualizado',tipo,registro:next};
 }));
 tool('excluir_registro','Exclui um registro por tipo e ID. Desfaz automaticamente o impacto de pagamentos e amortizações no financiamento.',{
  tipo:z.enum(['people','incomes','boxes','cartoes','contas','metas','card','pays','amorts']),id:z.string().min(1).max(40)
 },({tipo,id})=>mutate(owner,d=>{
  const list=arr(d,tipo),i=list.findIndex(x=>x.id===id);if(i<0)throw Error('Registro não encontrado.');
  if(tipo==='people'&&arr(d,'incomes').some(x=>x.pid===id))throw Error('Não é possível excluir uma pessoa vinculada a rendas. Remova ou altere as rendas primeiro.');
  if(tipo==='boxes'&&arr(d,'metas').some(x=>x.bid===id))throw Error('Não é possível excluir uma caixinha vinculada a metas. Altere as metas primeiro.');
  if(tipo==='cartoes'&&arr(d,'card').some(x=>x.cid===id))throw Error('Não é possível excluir um cartão que possui faturas cadastradas. Remova as faturas primeiro.');
  if(tipo==='people'&&arr(d,'incomes').some(x=>x.pid===id))throw Error('Não é possível excluir uma pessoa vinculada a rendas. Remova ou altere as rendas primeiro.');
  if(tipo==='boxes'&&arr(d,'metas').some(x=>x.bid===id))throw Error('Não é possível excluir uma caixinha vinculada a metas. Altere as metas primeiro.');
  if(tipo==='cartoes'&&arr(d,'card').some(x=>x.cid===id))throw Error('Não é possível excluir um cartão que possui faturas cadastradas. Remova as faturas primeiro.');
  const [old]=list.splice(i,1);if(tipo==='pays')payEffect(aptOf(d),old,1);if(tipo==='amorts')amortEffect(aptOf(d),old,1);
  return{acao:'excluido',tipo,id};
 }));
 tool('atualizar_financiamento','Atualiza parcela, saldo devedor, parcelas restantes, total de parcelas, total amortizado e mês de início do financiamento.',{
  dados:z.object({parcela:z.number().nonnegative().optional(),divida:z.number().nonnegative().optional(),restantes:z.number().int().nonnegative().optional(),total:z.number().int().nonnegative().optional(),amort:z.number().nonnegative().optional(),inicio:month.optional()})
 },({dados})=>mutate(owner,d=>{const a=aptOf(d);Object.assign(a,dados);if(a.total!==undefined&&a.restantes!==undefined&&a.restantes>a.total)throw Error('Parcelas restantes não podem superar o total.');return{acao:'financiamento_atualizado',financiamento:a};}));

 tool('gerenciar_painel','Cria, edita e remove seções e blocos no painel pessoal. Tipos de bloco: tabela, grafico, kpi, check e nota. Sem section_id, atua na página inicial.',{
  acao:z.enum(['criar_secao','editar_secao','excluir_secao','criar_bloco','editar_bloco','excluir_bloco']),
  section_id:z.string().optional(),block_id:z.string().optional(),nome:z.string().optional(),icone:z.string().optional(),
  tipo_bloco:z.enum(['tabela','grafico','kpi','check','nota']).optional(),titulo:z.string().optional(),propriedades:z.record(z.string(), z.unknown()).optional()
 },a=>mutate(owner,d=>{
  if(!d.cfg||typeof d.cfg!=='object')d.cfg={};if(!Array.isArray(d.cfg.secs))d.cfg.secs=[];if(!Array.isArray(d.cfg.homeWs))d.cfg.homeWs=[];
  const secs=d.cfg.secs;
  if(a.acao==='criar_secao'){const s={id:uid(),name:txt(a.nome,'o nome da seção',80),icon:String(a.icone||'◇').slice(0,8),ws:[]};secs.push(s);return{acao:'secao_criada',secao:s};}
  if(a.acao==='editar_secao'||a.acao==='excluir_secao'){
   const i=secs.findIndex(s=>s.id===a.section_id);if(i<0)throw Error('Seção não encontrada.');
   if(a.acao==='excluir_secao'){secs.splice(i,1);return{acao:'secao_excluida',id:a.section_id};}
   if(a.nome!==undefined)secs[i].name=txt(a.nome,'o nome',80);if(a.icone!==undefined)secs[i].icon=String(a.icone).slice(0,8);return{acao:'secao_atualizada',secao:secs[i]};
  }
  let ws=d.cfg.homeWs;if(a.section_id){const s=secs.find(x=>x.id===a.section_id);if(!s)throw Error('Seção não encontrada.');if(!Array.isArray(s.ws))s.ws=[];ws=s.ws;}
  if(a.acao==='criar_bloco'){
   if(!a.tipo_bloco)throw Error('Informe tipo_bloco.');const p=obj(a.propriedades),b={id:uid(),t:a.tipo_bloco,title:txt(a.titulo||'Novo bloco','o título',80)};
   if(b.t==='grafico'||b.t==='kpi'){let source=ws.find(x=>x.t==='tabela');if(!source){source={id:uid(),t:'tabela',title:'Registros',rows:[]};ws.push(source);}b.src=source.id;}
   if(b.t==='tabela')b.rows=[];if(b.t==='check')b.items=[];if(b.t==='nota')b.text=String(p.text||'').slice(0,5000);
   if(b.t==='grafico'){b.kind=['bar','line','doughnut'].includes(p.kind)?p.kind:'bar';b.by=['c','m'].includes(p.by)?p.by:'c';}
   if(b.t==='kpi')b.op=['sum','count','avg'].includes(p.op)?p.op:'sum';if(p.src){const source=ws.find(x=>x.id===String(p.src)&&x.t==='tabela');if(!source)throw Error('A origem informada precisa ser uma tabela existente nesta página ou seção.');b.src=source.id;}
   ws.push(b);return{acao:'bloco_criado',bloco:b,local:a.section_id?'secao':'inicio'};
  }
  const i=ws.findIndex(b=>b.id===a.block_id);if(i<0)throw Error('Bloco não encontrado.');
  if(a.acao==='excluir_bloco'){ws.splice(i,1);return{acao:'bloco_excluido',id:a.block_id};}
  const b=ws[i],p=obj(a.propriedades);if(a.titulo!==undefined)b.title=txt(a.titulo,'o título',80);
  if(b.t==='nota'&&p.text!==undefined)b.text=String(p.text).slice(0,5000);
  if(p.src!==undefined){const source=ws.find(x=>x.id===String(p.src)&&x.t==='tabela');if(!source)throw Error('A origem informada precisa ser uma tabela existente nesta página ou seção.');b.src=source.id;}
  if(b.t==='grafico'){if(['bar','line','doughnut'].includes(p.kind))b.kind=p.kind;if(['c','m'].includes(p.by))b.by=p.by;}
  if(b.t==='kpi'&&['sum','count','avg'].includes(p.op))b.op=p.op;
  return{acao:'bloco_atualizado',bloco:b};
 }));

 tool('gerenciar_conteudo_bloco','Adiciona, edita e remove linhas de tabelas e itens de checklist em blocos existentes.',{
  acao:z.enum(['adicionar_linha','editar_linha','excluir_linha','adicionar_item','editar_item','excluir_item']),
  section_id:z.string().optional(),block_id:z.string().min(1),item_id:z.string().optional(),
  descricao:z.string().optional(),categoria:z.string().optional(),valor:z.number().nonnegative().optional(),mes:month.optional(),concluido:z.boolean().optional()
 },a=>mutate(owner,d=>{
  const sec=a.section_id?(d.cfg?.secs||[]).find(s=>s.id===a.section_id):null;if(a.section_id&&!sec)throw Error('Seção não encontrada.');
  const ws=sec?(sec.ws||[]):(d.cfg?.homeWs||[]),b=ws.find(x=>x.id===a.block_id);if(!b)throw Error('Bloco não encontrado.');
  const row=['adicionar_linha','editar_linha','excluir_linha'].includes(a.acao);if(row&&b.t!=='tabela')throw Error('A operação exige um bloco tabela.');if(!row&&b.t!=='check')throw Error('A operação exige um bloco checklist.');
  const key=row?'rows':'items';if(!Array.isArray(b[key]))b[key]=[];
  if(a.acao==='adicionar_linha'){const x={id:uid(),d:txt(a.descricao,'a descrição',120),c:String(a.categoria||'').slice(0,80),v:num(a.valor??0,'valor'),m:month.parse(a.mes||new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(new Date()))};b.rows.push(x);return{acao:'linha_adicionada',linha:x};}
  if(a.acao==='adicionar_item'){const x={id:uid(),t:txt(a.descricao,'o texto',180),x:Boolean(a.concluido)};b.items.push(x);return{acao:'item_adicionado',item:x};}
  const i=b[key].findIndex(x=>x.id===a.item_id);if(i<0)throw Error('Linha ou item não encontrado.');
  if(a.acao==='excluir_linha'||a.acao==='excluir_item'){b[key].splice(i,1);return{acao:'conteudo_excluido',id:a.item_id};}
  const x=b[key][i];if(a.descricao!==undefined){if(row)x.d=txt(a.descricao,'a descrição',120);else x.t=txt(a.descricao,'o texto',180);}
  if(row&&a.categoria!==undefined)x.c=String(a.categoria).slice(0,80);if(row&&a.valor!==undefined)x.v=num(a.valor,'valor');if(row&&a.mes!==undefined)x.m=month.parse(a.mes);if(!row&&a.concluido!==undefined)x.x=Boolean(a.concluido);
  return{acao:'conteudo_atualizado',item:x};
 }));
}
module.exports={registerWriteTools};
