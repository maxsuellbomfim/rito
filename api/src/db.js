// Acesso ao PostgreSQL.
// Isolamento entre escritórios: toda tabela de dados tem conta_id e uma política de Row Level Security que só deixa
// ver/gravar as linhas da conta definida em app.conta_id. Cada requisição autenticada pega uma conexão, define
// app.conta_id e a guarda num AsyncLocalStorage: as consultas dentro dela usam essa conexão automaticamente.
// Se uma consulta de dados rodar sem conta definida, o banco dá erro (nunca devolve dados de outro escritório).
import crypto from 'node:crypto';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';

pg.types.setTypeParser(1082, (v) => v); // date → 'AAAA-MM-DD'
pg.types.setTypeParser(1114, (v) => v); // timestamp sem fuso → texto
// timestamptz → ISO 8601 em UTC ('2026-12-06T17:05:00.000Z'): sem ambiguidade para o navegador e para o Node
pg.types.setTypeParser(1184, (v) => {
  const d = new Date(v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
});
pg.types.setTypeParser(20, (v) => Number(v)); // bigint (COUNT)
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric

export const FUSO = process.env.APP_TIMEZONE || 'America/Sao_Paulo';

let pool = null;
const TEMPO_CONSULTA_MS = Math.max(0, Math.floor(Number(process.env.PG_TEMPO_CONSULTA_MS ?? 30000))) || 0;
export function abrirBanco(url = process.env.DATABASE_URL) {
  if (pool) return pool;
  if (!url) throw new Error('Falta DATABASE_URL no .env (endereço do PostgreSQL).');
  if (PAPEL && !/^[a-z_][a-z0-9_]{0,62}$/.test(PAPEL)) throw new Error('DB_PAPEL inválido.');
  if (!/^[A-Za-z_/+-]{1,60}$/.test(FUSO)) throw new Error('APP_TIMEZONE inválido.');
  let ssl;
  if (process.env.VERCEL === '1') {
    const endereco = new URL(url);
    for (const chave of ['sslmode','sslcert','sslkey','sslrootcert','ssl']) endereco.searchParams.delete(chave);
    url = endereco.href;
    ssl = { ca: readFileSync(new URL('./ca-supabase.crt', import.meta.url), 'utf8'), rejectUnauthorized: true };
  }
  pool = new pg.Pool({
    connectionString: url,
    ...(ssl ? { ssl } : {}),
    max: Number(process.env.PG_MAX_CONEXOES) || 10,
    // statement_timeout: uma consulta presa não segura a conexão (o pool é pequeno e comConta a usa a requisição
    // inteira). idle_in_transaction: transação esquecida aberta é derrubada. 0 desliga (PG_TEMPO_CONSULTA_MS=0).
    options: process.env.VERCEL === '1' ? undefined : `-c timezone=${FUSO} -c statement_timeout=${TEMPO_CONSULTA_MS} -c idle_in_transaction_session_timeout=${TEMPO_CONSULTA_MS * 2}`,
    // Na Vercel a instância pode ser suspensa antes do temporizador de inatividade.
    // A sessão fica reservada durante comConta(), inclusive nas transações, e é
    // devolvida ao Supavisor quando o cliente é liberado.
    ...(ssl ? {maxUses: 1, idleTimeoutMillis: 1000} : {idleTimeoutMillis: 30000}),
    connectionTimeoutMillis: 10000,
  });
  pool.on('error', (e) => console.error('PostgreSQL (conexão ociosa):', e.message));
  return pool;
}

// DB_PAPEL: papel sem privilégios para a aplicação, quando o usuário da conexão é administrador (ex.: Supabase,
// testes). Superusuário e dono das tabelas passam por cima da RLS; o papel da aplicação não. O SET ROLE roda (com
// await) na primeira vez que cada conexão sai do pool, antes de qualquer consulta.
const PAPEL = process.env.DB_PAPEL || '';
async function adquirirCliente() {
  const p = pool || abrirBanco();
  if (process.env.VERCEL !== '1') return p.connect();
  // Só a aquisição é repetida. Jamais repetir gravações ou transações.
  for (let i = 0; ; i++) {
    try { return await p.connect(); } catch (e) {
      const lotado = ['53300', 'XX000', '08006', 'ECONNRESET'].includes(e.code);
      if (!lotado || i >= 4) throw e;
      await new Promise(resolve => setTimeout(resolve, 120 * 2 ** i + Math.random() * 170));
    }
  }
}
async function conectar() {
  const c = await adquirirCliente();
  if (process.env.VERCEL === '1' && !c.ritoPreparado) {
    try {
      await c.query("SET search_path TO rito, pg_catalog; SET TIME ZONE 'America/Sao_Paulo'; SET statement_timeout = '30s'; SET idle_in_transaction_session_timeout = '60s'");
      c.ritoPreparado = true;
    } catch (e) { c.release(e); throw e; }
  }
  if (PAPEL && !c.papelAplicado) {
    try { await c.query(`SET ROLE ${PAPEL}`); c.papelAplicado = true; } catch (e) { c.release(e); throw e; }
  }
  return c;
}
// fachada do pool: toda conexão passa por conectar()
const fachada = {
  connect: conectar,
  async query(sql, params) {
    const c = await conectar();
    try { return await c.query(sql, params); } finally { c.release(); }
  },
};
export const banco = () => fachada;
export const bancoAberto = () => pool !== null;

// O papel efetivo da aplicação NÃO pode passar por cima da RLS (superusuário, BYPASSRLS ou dono das tabelas): senão
// todo o isolamento entre escritórios some sem aviso. Chamada na subida (server.js), depois das migrações.
export async function conferirPapelDaAplicacao() {
  const { rows: [r] } = await fachada.query(`SELECT current_user AS nome, r.rolsuper OR r.rolbypassrls AS ignora_rls,
    EXISTS (SELECT 1 FROM pg_tables t WHERE t.schemaname = current_schema() AND t.tablename = 'processos' AND t.tableowner = current_user) AS dono
    FROM pg_roles r WHERE r.rolname = current_user`);
  if (r?.ignora_rls || r?.dono) {
    const msg = `O papel da aplicação (${r.nome}) passa por cima da RLS (${r.ignora_rls ? 'superusuário/BYPASSRLS' : 'dono das tabelas'}): o isolamento entre escritórios não valeria. Defina DB_PAPEL (ex.: rito_app) ou conecte com um usuário sem esses poderes.`;
    if (process.env.PERMITIR_PAPEL_SEM_RLS === '1') console.warn('AVISO:', msg); else throw new Error(msg);
  }
}
// Banco local (npm run banco-local, PGlite) atende uma conexão por vez: com o pool padrão (10), as telas que abrem
// várias consultas juntas tomam ECONNRESET ("Erro interno"). Sem PG_MAX_CONEXOES no .env, a subida pergunta ao banco
// quem ele é e, se for o PGlite, usa 1 conexão (o pg-pool lê options.max a cada pedido).
// O PGlite também tem uma sessão só, que sobrevive às conexões: o pool fecha a conexão parada há 30 s
// (idleTimeoutMillis) e descarta a que deu erro, e a conexão nova esbarrava nas consultas preparadas da anterior
// ("prepared statement ... already exists": o Rito parado meio minuto passava a dar "Erro interno" em toda tela).
// Por isso, no banco local as consultas vão sem nome (query()), com ou sem PG_MAX_CONEXOES no .env.
let bancoLocal = false;
export async function ajustarConexoesDoBancoLocal() {
  if (!pool) return false;
  const { rows: [r] } = await pool.query('SELECT version() AS v');
  if (!/PGlite|emscripten/i.test(r?.v || '')) return false;
  bancoLocal = true;
  if (String(process.env.PG_MAX_CONEXOES ?? '').trim()) return false; // o valor escolhido no .env é respeitado
  pool.options.max = 1;
  console.log('Banco local (PGlite): usando 1 conexão.');
  return true;
}
export async function fecharBanco() { bancoLocal = false; if (pool) { const p = pool; pool = null; await p.end(); } }

const contexto = new AsyncLocalStorage();
export const ctx = () => contexto.getStore() || null;
// roda fn FORA do contexto da requisição (tarefa em segundo plano que continua depois da resposta: usa conexões próprias)
export const foraDoContexto = (fn) => contexto.exit(fn);

// Roda fn com uma conexão presa ao escritório (todas as consultas dentro dela enxergam só esse escritório).
export async function comConta(contaId, fn, extra = {}) {
  if (!Number.isInteger(contaId) || contaId <= 0) throw new Error('Conta inválida.');
  const atual = ctx();
  if (atual && !atual.liberado) {
    // chamada aninhada: reaproveita a conexão (nunca troca de escritório no meio de uma requisição)
    if (atual.contaId !== contaId) throw new Error('Troca de conta dentro de outra conta.');
    return fn();
  }
  const cliente = await banco().connect();
  const store = { cliente, contaId, ...extra };
  try {
    // usuário da requisição: a RLS esconde os processos que ele não pode ver (migracoes/008). Sem usuário = rotina
    // do servidor, que vê tudo do escritório.
    // ve_todos é "fail-closed" no banco (migracoes/029): sem 'on', ninguém vê todos os processos. Rotina do servidor (sem
    // usuário) diz que vê; usuário só com veTodos explícito. so_lista: vê a linha do processo, não o conteúdo (secretaria).
    await cliente.query(`SELECT set_config('app.conta_id', $1, false), set_config('app.usuario_id', $2, false), set_config('app.ve_todos', $3, false), set_config('app.so_lista', $4, false)`,
      [String(contaId), extra.usuarioId ? String(extra.usuarioId) : '', (extra.usuarioId ? extra.veTodos === true : extra.veTodos !== false) ? 'on' : 'off',
        extra.usuarioId && extra.soLista === true ? 'on' : 'off']);
    return await contexto.run(store, fn);
  } finally {
    store.liberado = true;
    // a conexão volta ao pool sem conta nem usuário definidos; se não der para limpar, é descartada
    try { await cliente.query('RESET app.conta_id; RESET app.usuario_id; RESET app.ve_todos; RESET app.so_lista'); cliente.release(); } catch (e) { cliente.release(e); }
  }
}

// Transação dentro do contexto atual
export async function transacao(fn) {
  const atual = ctx();
  if (!atual) throw new Error('transacao() precisa rodar dentro de comConta().');
  if (atual.emTransacao) { // aninhada: savepoint
    const nome = `sp${++atual.emTransacao}`;
    await atual.cliente.query(`SAVEPOINT ${nome}`);
    try { const r = await fn(); await atual.cliente.query(`RELEASE SAVEPOINT ${nome}`); return r; } catch (e) { await atual.cliente.query(`ROLLBACK TO SAVEPOINT ${nome}`).catch(() => {}); throw e; } finally { atual.emTransacao--; }
  }
  await atual.cliente.query('BEGIN');
  atual.emTransacao = 1;
  try { const r = await fn(); await atual.cliente.query('COMMIT'); return r; } catch (e) { await atual.cliente.query('ROLLBACK').catch(() => {}); throw e; } finally { atual.emTransacao = 0; }
}

// Consulta na conexão do escritório atual (ou no pool, fora de contexto: só para tabelas sem RLS)
// Consultas com parâmetros viram "prepared statements" com nome fixo (hash do texto): o Postgres guarda o plano por
// conexão e não replaneja a cada requisição (as políticas de RLS deixam o planejamento caro). Teto de nomes por
// processo, para SQL montado dinamicamente não encher a memória das conexões.
const NOMES_MAX = 600;
const nomes = new Map();
function nomeDaConsulta(sql) {
  let n = nomes.get(sql);
  if (n) return n;
  if (nomes.size >= NOMES_MAX || sql.length > 20000 || /^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET|RESET)\b/i.test(sql)) return null;
  n = `r${crypto.createHash('sha1').update(sql).digest('hex').slice(0, 16)}`;
  nomes.set(sql, n);
  return n;
}
export function query(sql, params = []) {
  const c = ctx();
  if (c?.liberado) throw new Error('Consulta fora do contexto da conta (a conexão já foi devolvida ao pool).');
  // banco local (PGlite): sem nome, para a conexão nova não esbarrar nas consultas da anterior (ajustarConexoesDoBancoLocal)
  const nome = params.length && !bancoLocal && process.env.DB_SEM_PREPARO !== '1' ? nomeDaConsulta(sql) : null;
  return (c?.cliente || banco()).query(nome ? { name: nome, text: sql, values: params } : sql, params);
}
export const linhas = async (sql, params) => (await query(sql, params)).rows;
export const linha = async (sql, params) => (await query(sql, params)).rows[0] || null;
