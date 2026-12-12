import { usuarioDaRequisicao, contextoProcessos } from '../servidor/src/auth.js';
import { comConta, linha, transacao } from '../servidor/src/db.js';
import { rotasDocumentos } from '../servidor/src/rotas-documentos.js';
import { consultarProcesso } from '../servidor/src/datajud.js';
import { consultarComunicacoes } from '../servidor/src/djen.js';

async function verificar(req,res) {
  const u = await usuarioDaRequisicao(req);
  if (u?.papel !== 'dono' || u.via_token) return enviar(res,403,{erro:'Acesso restrito'});
  const resultado={};
  const teste = async (nome,fn) => {
    try { resultado[nome]=await fn(); } catch(e) { resultado[nome]={falha:e.code || e.name, status:e.status, motivo:String(e.message).split('\n')[0].slice(0,115)}; }
  };
  await teste('arquivos',()=>comConta(u.conta_id,async()=>{
    const ref='Rito QA '+crypto.randomUUID();
    const fim=new Error('rollback');
    let ok=false, doc;
    try {
      await transacao(async()=>{
        const cli=await linha("INSERT INTO clientes(nome) VALUES ($1) RETURNING id",[ref]);
        const dados=Buffer.from('Documento fictício '+ref);
        const enviarDoc=await rotasDocumentos({method:'POST',headers:{}},'/api/documentos',{titulo:ref,nome_arquivo:'teste.txt',conteudo_base64:dados.toString('base64'),cliente_id:cli.id},u);
        doc=enviarDoc[1].documento.id;
        const ler=await rotasDocumentos({method:'GET',headers:{}},'/api/documentos/'+doc+'/download',{},u);
        ok=ler[1].__binario.equals(dados) && enviarDoc[1].documento.sha256===crypto.createHash('sha256').update(dados).digest('hex');
        throw fim;
      });
    } catch(e) { if(e!==fim) throw e; }
    const limpo=!(await linha("SELECT 1 FROM clientes WHERE nome=$1 UNION ALL SELECT 1 FROM documentos_arquivos WHERE id=$2",[ref,doc]));
    return {ok,limpo};
  },contextoProcessos(u)));
  await teste('monitoramento',()=>comConta(u.conta_id,()=>linha("SELECT (SELECT count(*) FROM processos WHERE monitorar AND arquivado_em IS NULL) AS processos, (SELECT count(*) FROM oabs_monitoradas WHERE ativo) AS oabs, (SELECT count(*) FROM termos_monitorados WHERE ativo) AS termos, (SELECT count(*) FROM documentos_arquivos d LEFT JOIN arquivos_privados a ON a.caminho=d.caminho_disco AND a.conta_id=d.conta_id WHERE a.conteudo IS NULL OR encode(sha256(a.conteudo),'hex')<>d.sha256) AS inconsistencias"),contextoProcessos(u)));
  await Promise.all([
    teste('datajud', async()=>({encontrados:(await consultarProcesso('00008323520184013202','trf1',{tentativas:1})).length})),
    teste('djen', async()=>{const r=await consultarComunicacoes({numeroProcesso:'00008323520184013202',inicio:'2026-12-01',fim:'2026-12-11'});return {completo:r.completo,itens:r.itens.length};}),
  ]);
  return enviar(res,200,resultado);
}
// A API e os dados são privados. As migrações rodam separadamente com outro papel.
import crypto from 'node:crypto';
import { ipDe } from '../servidor/src/ip-requisicao.js';
import { tratar } from '../servidor/server.js';
import { banco, conferirPapelDaAplicacao } from '../servidor/src/db.js';
import { rodada } from '../servidor/src/monitor.js';
import { rodadaDjen } from '../servidor/src/intimacoes.js';
import { rodadaWebhooks } from '../servidor/src/webhooks.js';
import { enviar } from '../servidor/src/http.js';

Object.assign(process.env, {
  HUD: '0', COOKIE_SECURE: '1', TRUST_PROXY: '1',
  PG_MAX_CONEXOES: '2', DB_SEM_PREPARO: '1', WHATSAPP_PROVEDOR: 'simulador',
  IA_CONTA_CHATGPT: '0', RITO_URL_PUBLICA: 'https://www.maxsuellbomfim.com.br/admin',
});
let pronto;
async function validarBanco() {
  if (!process.env.DATABASE_URL || process.env.VERCEL !== '1') throw new Error('Configuração indisponível');
  await conferirPapelDaAplicacao();
  const {rows:[r]} = await banco().query("SELECT current_schema() AS esquema, current_user AS papel, count(*) AS versoes FROM rito.schema_migracoes");
  if (r.esquema !== 'rito' || r.papel !== 'rito_app' || Number(r.versoes) < 57) throw new Error('Instalação não validada');
}
async function rotina() {
  const db = await banco().connect();
  try {
    const {rows:[r]} = await db.query('SELECT pg_try_advisory_lock(3148582) AS ok');
    if (!r.ok) return;
    try {
      await db.query('DELETE FROM rito.tentativas_rito WHERE ate < now()');
      if (!(await db.query('SELECT 1 FROM rito.contas WHERE ativo LIMIT 1')).rowCount) return;
      if (process.env.DATAJUD_API_KEY) await rodada({porRodada:5});
      await rodadaDjen({porRodada:6});
      await rodadaWebhooks({limite:10});
    } finally { await db.query('SELECT pg_advisory_unlock(3148582)'); }
  } finally { db.release(true); }
}
async function limitarLogin(req) {
  const ip = ipDe(req) || '-';
  const chave = crypto.createHash('sha256').update(ip).digest('hex');
  const {rows:[r]} = await banco().query(`INSERT INTO rito.tentativas_rito AS t (chave,ate,quantidade)
    VALUES ($1,now()+interval '15 minutes',1) ON CONFLICT(chave) DO UPDATE SET
    quantidade=CASE WHEN t.ate<now() THEN 1 ELSE t.quantidade+1 END,
    ate=CASE WHEN t.ate<now() THEN EXCLUDED.ate ELSE t.ate END RETURNING quantidade`,[chave]);
  return r.quantidade <= 30;
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  const url = new URL(req.url,'https://local');
  const rota = url.pathname.startsWith('/admin/api/') ? url.pathname.slice(11) : (url.searchParams.get('__rota') || req.query?.__rota);
  url.searchParams.delete('__rota');
  const cron = !rota && req.method === 'GET' && process.env.CRON_SECRET &&
    req.headers.authorization === 'Bearer ' + process.env.CRON_SECRET;
  if (!cron && !rota) return enviar(res,404,{erro:'Rota ausente.'});
  if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.headers.origin &&
      !['https://www.maxsuellbomfim.com.br','https://maxsuellbomfim.com.br'].includes(req.headers.origin)) {
    return enviar(res,403,{erro:'Acesse o painel pelo site do escritório.'});
  }
  try {
    await (pronto ||= validarBanco().catch(e=>{ pronto=undefined; throw e; }));
    if (cron) { await rotina(); return enviar(res,200,{ok:true}); }
    if (typeof rota !== 'string' || !/^[a-z0-9_./%~-]+$/i.test(rota) || rota.includes('..') || rota.startsWith('/')) return enviar(res,400,{erro:'Rota inválida.'});
    if (req.method==='POST' && /^auth\/(entrar|cadastro)\/*$/.test(rota) && !await limitarLogin(req)) {
      return enviar(res,429,{erro:'Aguarde alguns minutos antes de tentar de novo.'});
    }
    if (req.method === 'GET' && rota === 'validacao-interna-rito') return await verificar(req,res);
    req.url = '/api/' + rota + url.search;
    return await tratar(req,res);
  } catch (e) {
    const motivo = /max.?clients|too many|pool_size|connection limit/i.test(e.message) ? 'limite de conexões' :
      /tenant or user/i.test(e.message) ? 'papel não encontrado' :
      /timeout/i.test(e.message) ? 'tempo esgotado' : 'falha de serviço';
    console.error('Rito indisponível', String(e.code || e.name).slice(0,45), motivo);
    if (!res.headersSent) return enviar(res,503,{erro:'Rito temporariamente indisponível.'});
    res.destroy();
  }
}
