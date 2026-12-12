// Contas (escritórios), login, sessões e equipe.
// Papéis: dono (tudo, inclusive equipe e ajustes), advogado (tudo do escritório menos administrar a conta),
// estagiario (lê o conteúdo jurídico dos processos liberados; não pratica atos de advogado: prazo, cadastro de
// processo, OAB, resumo ao cliente, compartilhar) e secretaria (clientes, agenda, leads e documentos; NÃO vê o
// conteúdo de processos, movimentações nem prazos).
// Quais processos cada advogado/estagiário vê: usuarios.acesso_processos = todos | selecionados (o dono escolhe), mais
// os processos de que é responsável e os compartilhados com ele (migracoes/008, aplicado pelo banco).
import crypto from 'node:crypto';
import { banco, bancoAberto, query, linha, linhas, transacao } from './db.js';
import { falha, texto, opcao, inteiro, verificarSetupTokenCadastro } from './http.js';

export const PAPEIS = {
  dono: { rotulo: 'Advogado(a) responsável', juridico: true, advogado: true, admin: true },
  advogado: { rotulo: 'Advogado(a)', juridico: true, advogado: true, admin: false },
  estagiario: { rotulo: 'Estagiário(a)', juridico: true, advogado: false, admin: false },
  secretaria: { rotulo: 'Secretaria / recepção', juridico: false, advogado: false, admin: false },
};

// vê todos os processos do escritório? (o dono sempre; a secretaria vê a lista sem o conteúdo jurídico)
export const veTodosProcessos = (u) => u.papel === 'dono' || u.papel === 'secretaria' || (u.acesso_processos || 'todos') === 'todos';
// o que vai para o banco (RLS, migracoes/029): a secretaria vê a lista de processos, mas não o conteúdo jurídico
export const contextoProcessos = (u) => ({ usuarioId: u.id, veTodos: u.papel !== 'secretaria' && veTodosProcessos(u), soLista: u.papel === 'secretaria' });

const COOKIE = 'rito_sessao';
const DIAS_SESSAO = 30;
const producao = () => process.env.NODE_ENV === 'production';
// Cookie de sessão com Secure (só viaja por HTTPS) sempre que o endereço não for a própria máquina. COOKIE_SECURE=1 força
// sempre; COOKIE_SECURE=0 tira (desenvolvimento em http na rede local) e é IGNORADO em produção.
if (producao() && process.env.COOKIE_SECURE === '0') console.warn('[auth] COOKIE_SECURE=0 ignorado em produção: o cookie de sessão segue com Secure fora de localhost.');
const hostLocal = (req) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(String(req?.headers?.host || ''));
export const cookieSeguro = (req) => process.env.COOKIE_SECURE === '1' || !hostLocal(req) && (producao() || process.env.COOKIE_SECURE !== '0');

// Cadastro de escritório novo: CADASTRO_ABERTO=1 abre, =0 fecha. Sem a variável, só a PRIMEIRA conta da instalação (banco sem
// nenhum escritório), pelo passo a passo do painel; depois disso o cadastro fecha. Quem entra depois é convidado pela Equipe.
async function existeEscritorio() {
  return (await banco().query('SELECT EXISTS (SELECT 1 FROM contas) AS tem')).rows[0].tem;
}

export async function cadastroLiberado() {
  if (process.env.CADASTRO_ABERTO === '1') return true;
  if (process.env.CADASTRO_ABERTO === '0') return false;
  // sem a variável: só a primeira conta (instalação nova, com o passo a passo do painel); depois, fechado
  return !(await existeEscritorio());
}

// ---------- senhas (scrypt, sem dependências) ----------
const N = 65536, R = 8, P = 1, TAM = 64;
const scrypt = (senha, sal, params = {}) => new Promise((ok, erro) => crypto.scrypt(senha, sal, TAM,
  { N, r: R, p: P, maxmem: 160 * 1024 * 1024, ...params }, (e, k) => (e ? erro(e) : ok(k))));
export async function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  return `scrypt$${N}$${R}$${P}$${sal.toString('base64')}$${(await scrypt(senha, sal)).toString('base64')}`;
}
export async function conferirSenha(senha, hash) {
  const [alg, n, r, , sal, esperado] = String(hash).split('$');
  if (alg !== 'scrypt') return false;
  let obtido;
  try { obtido = await scrypt(senha, Buffer.from(sal, 'base64'), { N: Number(n) || N, r: Number(r) || R }); } catch { return false; }
  const alvo = Buffer.from(esperado, 'base64');
  return obtido.length === alvo.length && crypto.timingSafeEqual(obtido, alvo);
}
// login com e-mail inexistente demora o mesmo tempo (não revela quem tem conta)
let hashFalso = null;
const HASH_FALSO = async () => (hashFalso ??= await hashSenha(crypto.randomBytes(12).toString('hex')));

export function validarSenha(s) {
  if (typeof s !== 'string' || s.length < 8) falha(400, 'A senha precisa ter pelo menos 8 caracteres.');
  if (s.length > 200) falha(400, 'Senha longa demais.');
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) falha(400, 'Use letras e números na senha.');
  return s;
}
const senhaProvisoria = () => `${crypto.randomBytes(6).toString('base64url').replace(/[^a-zA-Z]/g, 'x')}${10 + crypto.randomInt(90)}`;
const limparEmail = (e) => String(e || '').trim().toLowerCase();
function email(v) {
  const e = limparEmail(v);
  if (!e || e.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) falha(400, 'E-mail inválido.');
  return e;
}

// ---------- limite de tentativas (memória) ----------
const tentativas = new Map(); // chave → { n, ate }
export function excedeu(chave, limite, janelaMin) {
  const agora = Date.now();
  const t = tentativas.get(chave);
  if (!t || t.ate < agora) { tentativas.set(chave, { n: 1, ate: agora + janelaMin * 60000 }); return false; }
  t.n += 1;
  return t.n > limite;
}
const limparTentativas = (chave) => tentativas.delete(chave);
setInterval(() => { const agora = Date.now(); for (const [k, t] of tentativas) if (t.ate < agora) tentativas.delete(k); }, 600000).unref();
// sessões vencidas saem do banco (sem isso a tabela só crescia)
setInterval(() => { if (bancoAberto()) banco().query('DELETE FROM sessoes WHERE expira_em < now()').catch(() => {}); }, 3600000).unref();

// ---------- sessões ----------
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const PROXIES = Math.max(0, Number(process.env.TRUST_PROXY) || 0);
export function ipDe(req) {
  if (PROXIES > 0) {
    const cadeia = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ip = cadeia[cadeia.length - PROXIES];
    if (ip) return ip;
  }
  return req.socket.remoteAddress || '';
}
function lerCookie(req, nome) {
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) { try { return decodeURIComponent(v.join('=')); } catch { return null; } }
  }
  return null;
}
const cookieSessao = (valor, maxAge, req) => `${COOKIE}=${valor}; Path=${process.env.VERCEL === '1' ? '/admin' : '/'}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${cookieSeguro(req) ? '; Secure' : ''}`;

async function criarSessao(res, usuarioId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  await banco().query(`INSERT INTO sessoes (id, usuario_id, expira_em, ip, agente)
    VALUES ($1, $2, LOCALTIMESTAMP(0) + make_interval(days => $3), $4, $5)`,
  [sha(token), usuarioId, DIAS_SESSAO, ipDe(req).slice(0, 60), String(req.headers['user-agent'] || '').slice(0, 300)]);
  await banco().query('UPDATE usuarios SET ultimo_acesso = LOCALTIMESTAMP(0) WHERE id = $1', [usuarioId]);
  res.setHeader('Set-Cookie', cookieSessao(token, DIAS_SESSAO * 86400, req));
}

// Usuário da requisição (ou null). Renova a sessão quando falta menos da metade do prazo.
// Token de API pessoal (servidor a servidor): Authorization: Bearer ritopat_<id>_<segredo>. Age como o usuário dono
// do token, com o papel e os processos dele. Escopo "leitura" só faz GET.
async function usuarioDoToken(req) {
  const m = String(req.headers.authorization || '').match(/^Bearer ritopat_(\d{1,10})_([A-Za-z0-9_-]{20,100})$/);
  if (!m || Number(m[1]) > 2147483647) return null;
  const { rows } = await banco().query(`
    SELECT u.id, u.conta_id, u.nome, u.email, u.papel, u.oab, u.acesso_processos, u.permissoes_extras, u.cargo_id, c.nome AS conta_nome, t.id AS token_id, t.hash, t.escopo
    FROM tokens_api t JOIN usuarios u ON u.id = t.usuario_id JOIN contas c ON c.id = u.conta_id
    WHERE t.id = $1 AND t.revogado_em IS NULL AND (t.expira_em IS NULL OR t.expira_em > now()) AND u.ativo AND c.ativo AND t.conta_id = u.conta_id`, [Number(m[1])]);
  const t = rows[0];
  if (!t) return null;
  const a = Buffer.from(sha(m[2]), 'hex'), b = Buffer.from(t.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  // grava o último uso no máximo uma vez por minuto (não uma escrita a cada requisição)
  banco().query("UPDATE tokens_api SET ultimo_uso = now() WHERE id = $1 AND (ultimo_uso IS NULL OR ultimo_uso < now() - interval '1 minute')", [t.token_id]).catch(() => {});
  const { hash: _h, ...u } = t;
  return { ...u, via_token: true, permissoes: PAPEIS[u.papel] };
}

export async function usuarioDaRequisicao(req) {
  if (String(req.headers.authorization || '').startsWith('Bearer ritopat_')) return usuarioDoToken(req);
  const token = lerCookie(req, COOKIE);
  if (!token || token.length > 100) return null;
  const { rows } = await banco().query(`
    SELECT u.id, u.conta_id, u.nome, u.email, u.papel, u.oab, u.acesso_processos, u.permissoes_extras, u.cargo_id, c.nome AS conta_nome, s.id AS sessao,
      s.expira_em < LOCALTIMESTAMP(0) + make_interval(days => $2) AS renovar
    FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id JOIN contas c ON c.id = u.conta_id
    WHERE s.id = $1 AND s.expira_em > LOCALTIMESTAMP(0) AND u.ativo AND c.ativo
      AND s.criado_em > LOCALTIMESTAMP(0) - interval '90 days'`, [sha(token), DIAS_SESSAO / 2]);
  const u = rows[0];
  if (!u) return null;
  if (u.renovar) await banco().query('UPDATE sessoes SET expira_em = LOCALTIMESTAMP(0) + make_interval(days => $2) WHERE id = $1', [u.sessao, DIAS_SESSAO]);
  return { ...u, permissoes: PAPEIS[u.papel] };
}

const publico = (u) => ({
  usuario: { id: u.id, nome: u.nome, email: u.email, papel: u.papel, papel_rotulo: PAPEIS[u.papel].rotulo, oab: u.oab || null },
  conta: { id: u.conta_id, nome: u.conta_nome },
  permissoes: { juridico: PAPEIS[u.papel].juridico, advogado: PAPEIS[u.papel].advogado, admin: PAPEIS[u.papel].admin,
    processos: veTodosProcessos(u) ? 'todos' : 'selecionados',
    // permissões extras do faturamento (#58); o dono tem todas. O painel usa só para mostrar menus: a API confere de novo.
    faturamento: u.papel === 'dono' ? ['aprovar_horas', 'aprovar_horas_todos', 'faturar', 'gerir_cobranca'] : (u.permissoes_extras || []) },
  // cargo (src/cargos.js): o painel usa para esconder telas; a API confere de novo em cada requisição
  cargo: u.cargo ? { id: u.cargo.id, nome: u.cargo.nome, cor: u.cargo.cor, nivel: u.cargo.nivel, permissoes: u.cargo.permissoes } : null,
});

const comPerfil = (p, extra) => ({ ...p, usuario: { ...p.usuario, telefone: extra?.telefone || null, foto: extra?.foto || null } });

// foto do perfil: data URL de PNG, JPEG ou WebP, até ~290 KB de imagem. null apaga. Confere a assinatura dos bytes
// (não basta o prefixo): um SVG ou HTML disfarçado não passa.
function validarFoto(valor) {
  if (valor === null || valor === '') return null;
  if (typeof valor !== 'string' || valor.length > 400000) falha(400, 'Foto grande demais (use uma imagem menor).');
  const m = valor.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!m) falha(400, 'Foto inválida (use PNG, JPEG ou WebP).');
  const b = Buffer.from(m[2], 'base64');
  const assinatura = { png: [0x89, 0x50, 0x4e, 0x47], jpeg: [0xff, 0xd8, 0xff], webp: [0x52, 0x49, 0x46, 0x46] }[m[1]];
  if (b.length < 12 || !assinatura.every((x, i) => b[i] === x) || (m[1] === 'webp' && b.subarray(8, 12).toString('latin1') !== 'WEBP')) {
    falha(400, 'Foto inválida (o arquivo não é a imagem que diz ser).');
  }
  return valor;
}

// ---------- rotas sem login: /api/auth/* ----------
export async function rotasAuth(req, res, caminho, corpo) {
  // o painel pergunta antes de mostrar o login: instalação sem escritório abre o passo a passo da primeira conta
  if (caminho === '/api/auth/estado' && req.method === 'GET') {
    return [200, { primeira_conta: !(await existeEscritorio()), cadastro: await cadastroLiberado() }];
  }

  if (caminho === '/api/auth/cadastro' && req.method === 'POST') {
    if (!(await cadastroLiberado())) falha(403, 'O cadastro de novos escritórios está fechado nesta instalação.');
    if (excedeu(`cadastro:${ipDe(req)}`, 5, 60)) falha(429, 'Muitos cadastros deste endereço. Tente mais tarde.');
    if (process.env.VERCEL === '1') {
      const codigo = typeof corpo.setup_token === 'string' ? corpo.setup_token.trim() : '';
      if (!/^[a-f0-9]{32}$/.test(codigo) ||
          !(await banco().query('SELECT 1 FROM rito.ativacao WHERE codigo = $1', [codigo])).rowCount) {
        falha(403, 'O código de instalação é obrigatório. Confira o código no painel do Supabase.');
      }
    }
    verificarSetupTokenCadastro(req, corpo);
    const escritorio = texto(corpo.escritorio, { campo: 'o nome do escritório', max: 120, obrigatorio: true });
    const nome = texto(corpo.nome, { campo: 'seu nome', max: 120, obrigatorio: true });
    const mail = email(corpo.email);
    const senha = validarSenha(corpo.senha);
    const oab = texto(corpo.oab, { campo: 'a OAB', max: 20 });
    const hash = await hashSenha(senha);
    const cliente = await banco().connect();
    let usuario;
    try {
      await cliente.query('BEGIN');
      if ((await cliente.query('SELECT 1 FROM usuarios WHERE lower(email) = $1', [mail])).rowCount) falha(409, 'Já existe uma conta com este e-mail.');
      const conta = (await cliente.query('INSERT INTO contas (nome) VALUES ($1) RETURNING id, nome', [escritorio])).rows[0];
      usuario = (await cliente.query(`INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel, oab)
        VALUES ($1, $2, $3, $4, 'dono', $5) RETURNING id, conta_id, nome, email, papel, oab`, [conta.id, nome, mail, hash, oab])).rows[0];
      usuario.conta_nome = conta.nome;
      await cliente.query('COMMIT');
    } catch (e) { await cliente.query('ROLLBACK').catch(() => {}); throw e; } finally { cliente.release(); }
    await criarSessao(res, usuario.id, req);
    return [201, publico(usuario)];
  }

  if (caminho === '/api/auth/entrar' && req.method === 'POST') {
    const mail = limparEmail(corpo.email).slice(0, 254);
    const senha = typeof corpo.senha === 'string' ? corpo.senha.slice(0, 1024) : '';
    // limite por IP, por e-mail neste IP e (mais alto) por e-mail no geral: freia força bruta sem deixar qualquer um
    // bloquear o login de um advogado de qualquer lugar
    if (excedeu(`login-ip:${ipDe(req)}`, 30, 15) || excedeu(`login-email-ip:${mail}:${ipDe(req)}`, 8, 15) || excedeu(`login-email:${mail}`, 60, 15)) {
      falha(429, 'Muitas tentativas. Espere alguns minutos e tente de novo.');
    }
    const u = (await banco().query(`SELECT u.*, c.nome AS conta_nome FROM usuarios u JOIN contas c ON c.id = u.conta_id
      WHERE lower(u.email) = $1 AND u.ativo AND c.ativo`, [mail])).rows[0];
    const ok = await conferirSenha(senha, u?.senha_hash || await HASH_FALSO());
    if (!u || !ok) falha(401, 'E-mail ou senha incorretos.');
    limparTentativas(`login-email-ip:${mail}:${ipDe(req)}`);
    await criarSessao(res, u.id, req);
    u.cargo = await (await import('./cargos.js')).cargoDoUsuario(u);
    return [200, publico(u)];
  }

  if (caminho === '/api/auth/sair' && req.method === 'POST') {
    const token = lerCookie(req, COOKIE);
    if (token) await banco().query('DELETE FROM sessoes WHERE id = $1', [sha(token)]);
    res.setHeader('Set-Cookie', cookieSessao('', 0, req));
    return [200, { ok: true }];
  }
  return null;
}

// ---------- rotas com login: /api/eu e /api/equipe ----------
export async function rotasConta(req, caminho, corpo, u) {
  if (caminho === '/api/eu' && req.method === 'GET') {
    const extra = await linha('SELECT telefone, foto FROM usuarios WHERE id = $1', [u.id]);
    return [200, comPerfil(publico(u), extra)];
  }

  // Minha conta: a própria pessoa muda os dados dela. Papel e cargo não (isso é do responsável, em Equipe).
  // Trocar o e-mail (que é o login) pede a senha atual e derruba as outras sessões e os tokens de API.
  if (caminho === '/api/eu' && req.method === 'PATCH') {
    const mudar = {};
    if (corpo.nome !== undefined) mudar.nome = texto(corpo.nome, { campo: 'o nome', max: 120, obrigatorio: true });
    if (corpo.oab !== undefined) mudar.oab = texto(corpo.oab, { campo: 'a OAB', max: 20 }) || null;
    if (corpo.telefone !== undefined) {
      const t = texto(corpo.telefone, { campo: 'o telefone', max: 30 }) || null;
      if (t && !/^[+\d\s().-]{8,30}$/.test(t)) falha(400, 'Telefone inválido.');
      mudar.telefone = t;
    }
    if (corpo.foto !== undefined) mudar.foto = validarFoto(corpo.foto);
    let trocouEmail = false;
    if (corpo.email !== undefined) {
      const novo = email(corpo.email);
      if (novo !== limparEmail(u.email)) {
        if (excedeu(`senha-atual:${u.id}`, 8, 15)) falha(429, 'Muitas tentativas. Espere alguns minutos.');
        const atual = await linha('SELECT senha_hash FROM usuarios WHERE id = $1', [u.id]);
        if (!(await conferirSenha(typeof corpo.senha_atual === 'string' ? corpo.senha_atual : '', atual.senha_hash))) {
          falha(400, 'Para trocar o e-mail, confirme com a sua senha atual.');
        }
        if (await linha('SELECT 1 FROM usuarios WHERE lower(email) = $1 AND id <> $2', [novo, u.id])) falha(409, 'Já existe uma conta com este e-mail.');
        mudar.email = novo;
        trocouEmail = true;
      }
    }
    let escritorio = null;
    if (corpo.escritorio !== undefined) {
      if (u.papel !== 'dono') falha(403, 'Só o responsável muda o nome do escritório.');
      escritorio = texto(corpo.escritorio, { campo: 'o nome do escritório', max: 120, obrigatorio: true });
    }
    const campos = Object.keys(mudar);
    if (!campos.length && !escritorio) falha(400, 'Nada para mudar.');
    if (campos.length) {
      await query(`UPDATE usuarios SET ${campos.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [u.id, ...campos.map((c) => mudar[c])]);
    }
    if (escritorio) await query('UPDATE contas SET nome = $2 WHERE id = $1', [u.conta_id, escritorio]);
    if (trocouEmail) {
      await query('DELETE FROM sessoes WHERE usuario_id = $1 AND id <> $2', [u.id, u.sessao]);
      await query('UPDATE tokens_api SET revogado_em = now() WHERE usuario_id = $1 AND revogado_em IS NULL', [u.id]);
    }
    const extra = await linha('SELECT nome, email, oab, telefone, foto FROM usuarios WHERE id = $1', [u.id]);
    return [200, comPerfil(publico({ ...u, ...extra, conta_nome: escritorio || u.conta_nome }), extra)];
  }

  if (caminho === '/api/equipe' && req.method === 'GET') {
    const equipe = (await query(`SELECT u.id, u.nome, u.email, u.papel, u.oab, u.ativo, u.ultimo_acesso, u.acesso_processos,
        u.cargo_id, cg.nome AS cargo_nome, cg.cor AS cargo_cor,
        (SELECT count(*) FROM processo_acessos a WHERE a.usuario_id = u.id)::int AS processos_liberados
      FROM usuarios u LEFT JOIN cargos cg ON cg.id = u.cargo_id WHERE u.conta_id = $1 ORDER BY u.ativo DESC, u.nome`, [u.conta_id])).rows;
    return [200, { equipe: equipe.map((p) => ({ ...p, papel_rotulo: PAPEIS[p.papel].rotulo, acesso_processos: veTodosProcessos(p) ? 'todos' : 'selecionados' })) }];
  }

  if (caminho === '/api/equipe' && req.method === 'POST') {
    exigirDono(u);
    const nome = texto(corpo.nome, { campo: 'o nome', max: 120, obrigatorio: true });
    const mail = email(corpo.email);
    const papel = opcao(corpo.papel, ['advogado', 'estagiario', 'secretaria'], { campo: 'papel', padrao: 'advogado' });
    // estagiário começa vendo só o que o responsável liberar; advogado, tudo (dá para restringir depois)
    const acesso = opcao(corpo.acesso_processos, ['todos', 'selecionados'], { campo: 'acesso_processos', padrao: papel === 'estagiario' ? 'selecionados' : 'todos' });
    const oab = texto(corpo.oab, { campo: 'a OAB', max: 20 });
    if (await linha('SELECT 1 FROM usuarios WHERE lower(email) = $1', [mail])) falha(409, 'Já existe uma conta com este e-mail.');
    const provisoria = senhaProvisoria();
    const novo = await linha(`INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel, oab, acesso_processos) VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, nome, email, papel, oab, acesso_processos`, [u.conta_id, nome, mail, await hashSenha(provisoria), papel, oab, acesso]);
    // a senha provisória aparece só nesta resposta (o responsável repassa; a pessoa troca em POST /api/eu/senha)
    return [201, { usuario: novo, senha_provisoria: provisoria }];
  }

  let r;
  // ---------- tokens de API pessoais (cada um gerencia os seus; com login, não com outro token) ----------
  if (caminho === '/api/tokens' || caminho.startsWith('/api/tokens/')) {
    if (u.via_token) falha(403, 'Gerencie os tokens com login, não com outro token.');
    if (caminho === '/api/tokens' && req.method === 'GET') {
      const lista = await linhas(`SELECT id, nome, fim, escopo, expira_em, ultimo_uso, criado_em FROM tokens_api
        WHERE usuario_id = $1 AND revogado_em IS NULL ORDER BY id DESC`, [u.id]);
      return [200, { tokens: lista.map((t) => ({ ...t, token: `ritopat_${t.id}_••••${t.fim}` })) }];
    }
    if (caminho === '/api/tokens' && req.method === 'POST') {
      const nome = texto(corpo.nome, { campo: 'o nome', max: 80 }) || 'Integração';
      const escopo = opcao(corpo.escopo, ['leitura', 'escrita'], { campo: 'escopo', padrao: 'leitura' });
      const dias = inteiro(corpo.dias, { campo: 'dias', min: 1, max: 365 }) || 90;
      const ativos = Number((await linha('SELECT count(*) AS n FROM tokens_api WHERE usuario_id = $1 AND revogado_em IS NULL', [u.id])).n);
      if (ativos >= 10) falha(409, 'Limite de 10 tokens ativos. Revogue um antes.');
      const segredo = crypto.randomBytes(32).toString('base64url');
      const t = await linha(`INSERT INTO tokens_api (conta_id, usuario_id, nome, hash, fim, escopo, expira_em)
        VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) RETURNING id, nome, escopo, expira_em`,
      [u.conta_id, u.id, nome, sha(segredo), segredo.slice(-4), escopo, dias]);
      return [201, { token: `ritopat_${t.id}_${segredo}`, dados: t, aviso: 'Copie agora: o token não aparece de novo. Ele age com o seu papel e os seus processos.' }];
    }
    if ((r = caminho.match(/^\/api\/tokens\/(\d+)$/)) && req.method === 'DELETE') {
      const n = (await query('UPDATE tokens_api SET revogado_em = now() WHERE id = $1 AND usuario_id = $2 AND revogado_em IS NULL', [Number(r[1]), u.id])).rowCount;
      if (!n) falha(404, 'Token não encontrado.');
      return [200, { ok: true }];
    }
  }
  // o responsável muda o papel, o acesso (todos | selecionados) ou desativa alguém da equipe
  if ((r = caminho.match(/^\/api\/equipe\/(\d+)$/)) && req.method === 'PATCH') {
    exigirDono(u);
    const alvo = await membro(Number(r[1]), u);
    if (alvo.papel === 'dono') falha(400, 'O acesso do responsável pelo escritório não muda.');
    const papel = corpo.papel === undefined ? alvo.papel : opcao(corpo.papel, ['advogado', 'estagiario', 'secretaria'], { campo: 'papel' });
    const acesso = corpo.acesso_processos === undefined ? alvo.acesso_processos : opcao(corpo.acesso_processos, ['todos', 'selecionados'], { campo: 'acesso_processos' });
    if (corpo.ativo !== undefined && typeof corpo.ativo !== 'boolean') falha(400, 'ativo: true ou false.');
    const ativo = corpo.ativo === undefined ? alvo.ativo : corpo.ativo;
    const novo = await linha(`UPDATE usuarios SET cargo_id = CASE WHEN papel <> $2 THEN NULL ELSE cargo_id END, papel = $2, acesso_processos = $3, ativo = $4 WHERE id = $1
      RETURNING id, nome, email, papel, oab, ativo, acesso_processos`, [alvo.id, papel, acesso, ativo]);
    if (!ativo) {
      // desativado: sai de tudo, inclusive dos tokens de API
      await query('DELETE FROM sessoes WHERE usuario_id = $1', [alvo.id]);
      await query('UPDATE tokens_api SET revogado_em = now() WHERE usuario_id = $1 AND revogado_em IS NULL', [alvo.id]);
    }
    return [200, { usuario: { ...novo, papel_rotulo: PAPEIS[novo.papel].rotulo } }];
  }
  // processos que uma pessoa da equipe vê no modo "selecionados" (o responsável marca)
  if ((r = caminho.match(/^\/api\/equipe\/(\d+)\/processos$/))) {
    exigirDono(u);
    const alvo = await membro(Number(r[1]), u);
    if (req.method === 'PUT') {
      if (!Array.isArray(corpo.processo_ids) || corpo.processo_ids.length > 2000) falha(400, 'processo_ids: lista de processos.');
      const ids = [...new Set(corpo.processo_ids.map((x) => inteiro(x, { campo: 'processo', obrigatorio: true })))];
      const existem = await linhas('SELECT id FROM processos WHERE id = ANY($1)', [ids]);
      if (existem.length !== ids.length) falha(400, 'Algum processo não foi encontrado.');
      await transacao(async () => {
        await query(`DELETE FROM processo_acessos WHERE usuario_id = $1 AND origem = 'selecao' AND NOT (processo_id = ANY($2))`, [alvo.id, ids]);
        await query(`INSERT INTO processo_acessos (processo_id, usuario_id, origem, concedido_por, visto_em)
          SELECT unnest($2::int[]), $1, 'selecao', $3, now() ON CONFLICT (processo_id, usuario_id) DO NOTHING`, [alvo.id, ids, u.id]);
      });
    } else if (req.method !== 'GET') return null;
    const processos = await linhas(`SELECT p.id, p.numero_cnj, p.tribunal, p.classe, p.responsavel_id, a.origem,
        a.origem IS NOT NULL OR p.responsavel_id = $1 AS liberado
      FROM processos p LEFT JOIN processo_acessos a ON a.processo_id = p.id AND a.usuario_id = $1
      WHERE p.arquivado_em IS NULL ORDER BY p.id DESC`, [alvo.id]);
    return [200, { usuario: { id: alvo.id, nome: alvo.nome, papel: alvo.papel, acesso_processos: veTodosProcessos(alvo) ? 'todos' : 'selecionados' }, processos }];
  }

  if (caminho === '/api/eu/senha' && req.method === 'POST') {
    if (excedeu(`senha-atual:${u.id}`, 8, 15)) falha(429, 'Muitas tentativas. Espere alguns minutos.');
    const atual = await linha('SELECT senha_hash FROM usuarios WHERE id = $1', [u.id]);
    if (!(await conferirSenha(typeof corpo.atual === 'string' ? corpo.atual : '', atual.senha_hash))) falha(400, 'Senha atual incorreta.');
    const nova = validarSenha(corpo.nova);
    await query('UPDATE usuarios SET senha_hash = $2 WHERE id = $1', [u.id, await hashSenha(nova)]);
    // derruba as outras sessões e revoga os tokens de API (quem tinha a senha antiga, ou um token vazado, sai)
    await query('DELETE FROM sessoes WHERE usuario_id = $1 AND id <> $2', [u.id, u.sessao]);
    await query('UPDATE tokens_api SET revogado_em = now() WHERE usuario_id = $1 AND revogado_em IS NULL', [u.id]);
    return [200, { ok: true }];
  }
  return null;
}

// confere que um usuário é da equipe do escritório atual (para responsável de prazo, tarefa, processo...)
export async function exigirMembro(usuarioId, contaId) {
  if (usuarioId == null) return null;
  const ok = await linha('SELECT id FROM usuarios WHERE id = $1 AND conta_id = $2 AND ativo', [usuarioId, contaId]);
  if (!ok) falha(400, 'Responsável não encontrado na equipe do escritório.');
  return usuarioId;
}

export const ehJuridico = (u) => PAPEIS[u.papel]?.juridico === true;
export function exigirJuridico(u) {
  if (!ehJuridico(u)) falha(403, 'Seu acesso não inclui o conteúdo jurídico (processos, movimentações e prazos).');
}
// atos de advogado (prazo, cadastro/arquivamento de processo, OAB, resumo ao cliente, compartilhar): estagiário não
export const ehAdvogado = (u) => PAPEIS[u.papel]?.advogado === true;
export function exigirAdvogado(u) {
  exigirJuridico(u);
  if (!ehAdvogado(u)) falha(403, 'Esta ação é de advogado. Peça a um advogado da equipe.');
}
export function exigirDono(u) {
  if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório administra a equipe.');
}
async function membro(id, u) {
  const m = await linha('SELECT id, nome, papel, ativo, acesso_processos FROM usuarios WHERE id = $1 AND conta_id = $2', [id, u.conta_id]);
  if (!m) falha(404, 'Pessoa não encontrada na equipe.');
  return m;
}

