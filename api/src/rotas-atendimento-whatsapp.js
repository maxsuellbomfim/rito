// Módulo de Atendimento / CRM de WhatsApp multiequipe:
//   - Setores jurídicos por escritório (Recepção, Cível & Família, Trabalhista, Financeiro...)
//   - Inbox enriquecido com fila ("sua vez"), responsável, status aberta/resolvida e vínculo com cliente/processos
//   - Notas internas privadas da equipe (nunca enviadas ao WhatsApp do cliente)
//   - Simulador de teste de atendimento (restrito ao modo simulador fora de produção)
// Toda leitura e escrita respeita o isolamento por escritório (RLS) e a máscara de privacidade da secretaria.
import { linha, linhas, query } from './db.js';
import { falha, texto, inteiro, opcao, booleano } from './http.js';
import { ehJuridico, exigirDono, exigirAdvogado } from './auth.js';
import * as wa from './whatsapp.js';
import { receber, garantirSetoresPadrao, chaveTelefone, respostaMidiaDaEquipe, apresentarMensagem, ultimaMensagemVisivel } from './atendimento.js';
import { prepararMidia, caminhoArquivo, lerArquivo } from './wa-midia.js';
import { registrarAuditoria } from './auditoria.js';

const RESPOSTAS_PADRAO = [
  { titulo: 'Confirmar recebimento', categoria: 'Atendimento', atalho: 'recebi',
    texto: 'Olá, {nome}! Recebemos sua mensagem por aqui. Um advogado da equipe já está analisando e retorna em breve.' },
  { titulo: 'Pedir documentos', categoria: 'Documentos', atalho: 'docs',
    texto: 'Para avançarmos, pode nos enviar foto nítida ou PDF do RG/CPF, comprovante de residência e os documentos do caso?' },
  { titulo: 'Agendar reunião', categoria: 'Agenda', atalho: 'reuniao',
    texto: 'Podemos agendar uma conversa presencial ou por vídeo. Qual melhor dia e horário para você nesta semana?' },
];

// campos de uma resposta rápida (atalho: só letras minúsculas, números, - e _; sem a barra)
function dadosResposta(c, nova) {
  const titulo = texto(c.titulo, { campo: 'o título', max: 80, obrigatorio: true });
  const corpoTexto = texto(c.texto, { campo: 'o texto', max: 4000, obrigatorio: true });
  const categoria = texto(c.categoria, { campo: 'a categoria', max: 40 }) || null;
  let atalho = c.atalho === null || c.atalho === undefined || c.atalho === '' ? null : String(c.atalho).trim().toLowerCase().replace(/^\//, '');
  if (atalho !== null && !/^[a-z0-9_-]{1,30}$/.test(atalho)) falha(400, 'Atalho: até 30 letras minúsculas, números, - ou _ (sem espaço nem acento).');
  void nova;
  return { titulo, texto: corpoTexto, categoria, atalho };
}

// variáveis: {nome} primeiro nome do contato · {cliente} nome completo · {atendente} quem está respondendo · {escritorio}
export function preencherResposta(modelo, { contato = '', atendente = '', escritorio = '' } = {}) {
  const primeiro = (n) => String(n || '').trim().split(/\s+/)[0] || '';
  const valores = { nome: primeiro(contato), cliente: String(contato || '').trim(), atendente: primeiro(atendente), escritorio: String(escritorio || '') };
  return String(modelo).replace(/\{(nome|cliente|atendente|escritorio|escritório)\}/gi, (_, k) => {
    const v = valores[k.toLowerCase().replace('ó', 'o')];
    return v || '';
  }).replace(/[ \t]+([,.!?])/g, '$1').replace(/[ \t]{2,}/g, ' ');
}

// resumo de processo enviado ao cliente: a mesma máscara de /api/whatsapp/conversas (apresentarMensagem, atendimento.js)

export async function rotasAtendimentoWhatsapp(req, caminho, corpo, u) {
  if (!['/api/whatsapp/setores', '/api/whatsapp/inbox', '/api/whatsapp/respostas', '/api/whatsapp/equipe', '/api/whatsapp/midias'].some((x) => caminho.startsWith(x))
    && !/^\/api\/whatsapp\/conversas\/\d+\/midia$/.test(caminho)) return null;
  const m = req.method;
  let r;

  // ---------- setores de atendimento ----------
  if (caminho === '/api/whatsapp/setores' && m === 'GET') {
    await garantirSetoresPadrao();
    const setores = await linhas(
      `SELECT s.*,
         (SELECT count(*)::int FROM wa_conversas c WHERE c.setor_id = s.id AND c.status = 'aberta') AS abertas
       FROM wa_setores s ORDER BY s.ordem, s.id`,
    );
    return [200, { setores }];
  }

  if (caminho === '/api/whatsapp/setores' && m === 'POST') {
    exigirDono(u);
    const nome = texto(corpo.nome, { campo: 'o nome do setor', max: 60, obrigatorio: true });
    const cor = /^#[0-9a-fA-F]{6}$/.test(String(corpo.cor || '')) ? String(corpo.cor) : '#4f46e5';
    const descricao = texto(corpo.descricao, { campo: 'a descrição', max: 200 });
    const maxOrdem = Number((await linha('SELECT COALESCE(max(ordem), 0)::int AS m FROM wa_setores')).m);
    const setor = await linha(
      `INSERT INTO wa_setores (nome, cor, descricao, ordem) VALUES ($1, $2, $3, $4) RETURNING *`,
      [nome, cor, descricao, maxOrdem + 1],
    );
    await registrarAuditoria({
      usuario: u,
      acao: 'whatsapp.setor_criar',
      entidade: 'wa_setor',
      entidadeId: setor.id,
      depois: { setor_id: setor.id, ativo: setor.ativo },
      req,
    });
    return [201, { setor }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/setores\/(\d+)$/)) && m === 'PATCH') {
    exigirDono(u);
    const id = Number(r[1]);
    const sets = [];
    const vals = [id];
    if (corpo.nome !== undefined) {
      vals.push(texto(corpo.nome, { campo: 'nome', max: 60, obrigatorio: true }));
      sets.push(`nome = $${vals.length}`);
    }
    if (corpo.cor !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(corpo.cor))) {
      vals.push(String(corpo.cor));
      sets.push(`cor = $${vals.length}`);
    }
    if (corpo.descricao !== undefined) {
      vals.push(texto(corpo.descricao, { campo: 'descrição', max: 200 }));
      sets.push(`descricao = $${vals.length}`);
    }
    if (corpo.ativo !== undefined) {
      vals.push(booleano(corpo.ativo, true));
      sets.push(`ativo = $${vals.length}`);
    }
    if (!sets.length) falha(400, 'Nada para alterar.');
    const setor = await linha(`UPDATE wa_setores SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals);
    if (!setor) falha(404, 'Setor não encontrado.');
    await registrarAuditoria({
      usuario: u,
      acao: 'whatsapp.setor_editar',
      entidade: 'wa_setor',
      entidadeId: setor.id,
      depois: { setor_id: setor.id, ativo: setor.ativo },
      req,
    });
    return [200, { setor }];
  }

  // ---------- inbox multiequipe ----------
  if (caminho === '/api/whatsapp/inbox' && m === 'GET') {
    await garantirSetoresPadrao();
    const setores = await linhas('SELECT * FROM wa_setores WHERE ativo ORDER BY ordem, id');
    const equipe = await linhas(
      'SELECT id, nome, papel FROM usuarios WHERE conta_id = $1 AND ativo ORDER BY nome',
      [u.conta_id],
    );
    const lista = await linhas(
      // primeiro as 200 conversas mais recentes (índice wa_conversas_recentes, migração 039), depois a última mensagem de
      // cada uma numa busca só (LATERAL), em vez de três subconsultas por linha sobre todas as conversas
      `WITH recentes AS (
         SELECT * FROM wa_conversas c ORDER BY GREATEST(c.ultima_entrada_em, c.ultima_saida_em, c.criado_em) DESC NULLS LAST LIMIT 200)
       SELECT c.id, c.jid, c.canal, c.numero, c.nome, c.cliente_id, cl.nome AS cliente_nome, cl.whatsapp_autorizado, c.lead_id,
          c.ia_pausada, c.com_assistente, c.aguardando_equipe_desde, c.ultima_entrada_em, c.ultima_saida_em,
          c.status, c.resolvida_em, c.setor_id, s.nome AS setor_nome, s.cor AS setor_cor,
          c.responsavel_id, resp.nome AS responsavel_nome, c.nao_lidas,
          c.numero_id, num.nome AS numero_nome, num.cor AS numero_cor,
          ult.texto AS ultima_mensagem, ult.autor AS ultimo_autor, ult.direcao AS ultima_direcao, ult.resumo_processo AS ultimo_resumo,
          (SELECT count(*)::int FROM wa_notas_internas n WHERE n.conversa_id = c.id) AS notas_qtd
       FROM recentes c
       LEFT JOIN LATERAL (SELECT w.texto, w.autor, w.direcao, w.resumo_processo FROM wa_mensagens w WHERE w.conversa_id = c.id ORDER BY w.id DESC LIMIT 1) ult ON true
       LEFT JOIN clientes cl ON cl.id = c.cliente_id
       LEFT JOIN wa_setores s ON s.id = c.setor_id
       LEFT JOIN usuarios resp ON resp.id = c.responsavel_id
       LEFT JOIN wa_numeros num ON num.id = c.numero_id
       ORDER BY GREATEST(c.ultima_entrada_em, c.ultima_saida_em, c.criado_em) DESC NULLS LAST`,
    );

    const conversas = lista.map((c) => ({
      ...c,
      ultima_mensagem: ultimaMensagemVisivel(c, u),
      vez: c.ultima_direcao === 'entrada' ? 'escritorio' : c.ultima_direcao === 'saida' ? 'cliente' : null,
    }));

    // contadores sobre TODAS as conversas (a lista acima para em 200)
    const contadores = await linha(`SELECT
        -- conversa com o assistente fica fora das filas da equipe (tem contador próprio)
        count(*) FILTER (WHERE c.status <> 'resolvida' AND NOT c.com_assistente)::int AS abertas,
        -- "sua vez": a última mensagem é do contato, pelas datas que a conversa já guarda (sem buscar mensagem por conversa)
        count(*) FILTER (WHERE c.status <> 'resolvida' AND NOT c.com_assistente AND (c.aguardando_equipe_desde IS NOT NULL
          OR c.ultima_entrada_em > COALESCE(c.ultima_saida_em, '-infinity'::timestamptz)))::int AS aguardando,
        count(*) FILTER (WHERE c.status <> 'resolvida' AND NOT c.com_assistente AND c.responsavel_id = $1)::int AS minhas,
        count(*) FILTER (WHERE c.status <> 'resolvida' AND c.com_assistente)::int AS assistente,
        count(*) FILTER (WHERE c.status = 'resolvida')::int AS resolvidas
      FROM wa_conversas c`, [u.id]);

    const conexao = await wa.status(u.conta_id);
    const cfg = await linha('SELECT ia_ligada, assinar_equipe FROM wa_conexoes');
    return [200, {
      conversas,
      contadores,
      setores,
      equipe,
      conexao,
      ia_ligada: cfg?.ia_ligada !== false,
      assinar_equipe: cfg?.assinar_equipe !== false,
      eu: { id: u.id, nome: u.nome, dono: u.papel === 'dono' },
    }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/inbox\/(\d+)$/)) && m === 'GET') {
    const id = Number(r[1]);
    const c = await linha(
      `SELECT c.*, cl.nome AS cliente_nome, cl.whatsapp_autorizado, cl.email AS cliente_email, cl.telefone AS cliente_telefone,
          s.nome AS setor_nome, s.cor AS setor_cor, resp.nome AS responsavel_nome, num.nome AS numero_nome, num.cor AS numero_cor
       FROM wa_conversas c
       LEFT JOIN wa_numeros num ON num.id = c.numero_id
       LEFT JOIN clientes cl ON cl.id = c.cliente_id
       LEFT JOIN wa_setores s ON s.id = c.setor_id
       LEFT JOIN usuarios resp ON resp.id = c.responsavel_id
       WHERE c.id = $1`,
      [id],
    );
    if (!c) falha(404, 'Conversa não encontrada.');
    if (c.nao_lidas > 0) {
      await query('UPDATE wa_conversas SET nao_lidas = 0 WHERE id = $1', [id]);
      c.nao_lidas = 0;
    }
    const msgs = await linhas(
      `SELECT w.*, us.nome AS usuario_nome,
         CASE WHEN md.id IS NOT NULL THEN json_build_object('id', md.id, 'tipo', md.tipo, 'mime', md.mime, 'nome', md.nome, 'tamanho', md.tamanho, 'voz', md.voz) END AS midia
       FROM (SELECT * FROM wa_mensagens WHERE conversa_id = $1 ORDER BY id DESC LIMIT 200) w
       LEFT JOIN usuarios us ON us.id = w.usuario_id
       LEFT JOIN wa_midias md ON md.id = w.midia_id
       ORDER BY w.id`,
      [id],
    );
    const notas = await linhas(
      `SELECT n.*, us.nome AS usuario_nome
       FROM wa_notas_internas n LEFT JOIN usuarios us ON us.id = n.usuario_id
       WHERE n.conversa_id = $1 ORDER BY n.id`,
      [id],
    );
    let processos = [];
    if (c.cliente_id && ehJuridico(u)) {
      processos = await linhas(
        `SELECT p.id, p.numero_cnj, p.classe, p.tribunal
         FROM processos p JOIN processo_clientes pc ON pc.processo_id = p.id
         WHERE pc.cliente_id = $1 AND p.arquivado_em IS NULL ORDER BY p.id DESC LIMIT 10`,
        [c.cliente_id],
      );
    }
    return [200, { conversa: c, mensagens: msgs.map((x) => apresentarMensagem(x, u)), notas, processos }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/inbox\/(\d+)$/)) && m === 'PATCH') {
    const id = Number(r[1]);
    const atual = await linha('SELECT * FROM wa_conversas WHERE id = $1', [id]);
    if (!atual) falha(404, 'Conversa não encontrada.');
    const sets = [];
    const vals = [id];
    if (corpo.status !== undefined) {
      const st = opcao(corpo.status, ['aberta', 'resolvida'], { campo: 'status', obrigatorio: true });
      vals.push(st);
      sets.push(`status = $${vals.length}`);
      sets.push(st === 'resolvida' ? 'resolvida_em = now(), aguardando_equipe_desde = NULL' : 'resolvida_em = NULL');
    }
    if (corpo.setor_id !== undefined) {
      const sid = corpo.setor_id === null ? null : inteiro(corpo.setor_id, { campo: 'setor' });
      if (sid && !(await linha('SELECT 1 FROM wa_setores WHERE id = $1', [sid]))) falha(400, 'Setor não encontrado.');
      vals.push(sid);
      sets.push(`setor_id = $${vals.length}`);
    }
    if (corpo.responsavel_id !== undefined) {
      const rid = corpo.responsavel_id === null ? null : inteiro(corpo.responsavel_id, { campo: 'responsável' });
      // cada um puxa para si; entregar a outra pessoa (ou tirar de quem está) é do responsável pelo escritório
      if (rid !== u.id && !(rid === null && atual.responsavel_id === u.id)) exigirDono(u);
      if (rid && !(await linha('SELECT 1 FROM usuarios WHERE id = $1 AND conta_id = $2', [rid, u.conta_id]))) {
        falha(400, 'Pessoa não encontrada na equipe.');
      }
      vals.push(rid);
      sets.push(`responsavel_id = $${vals.length}`);
    }
    if (corpo.cliente_id !== undefined) {
      exigirAdvogado(u);
      const cid = corpo.cliente_id === null ? null : inteiro(corpo.cliente_id, { campo: 'cliente' });
      if (cid) {
        const cli = await linha('SELECT telefone FROM clientes WHERE id = $1 AND ativo', [cid]);
        if (!cli) falha(400, 'Cliente não encontrado.');
        if (!atual.numero || chaveTelefone(cli.telefone) !== chaveTelefone(atual.numero)) {
          falha(400, 'O telefone do cadastro do cliente não é o desta conversa. Corrija o telefone no cadastro: o vínculo é feito sozinho na próxima mensagem.');
        }
      }
      vals.push(cid);
      sets.push(`cliente_id = $${vals.length}`);
    }
    if (corpo.ia_pausada !== undefined) {
      const p = booleano(corpo.ia_pausada, false);
      vals.push(p);
      sets.push(`ia_pausada = ${vals.length}`);
      if (p) sets.push('com_assistente = false'); // a equipe assumiu: sai do assistente
    }
    if (!sets.length) falha(400, 'Nada para alterar.');
    await query(`UPDATE wa_conversas SET ${sets.join(', ')} WHERE id = $1`, vals);
    const depois = await linha(
      `SELECT c.*, cl.nome AS cliente_nome, s.nome AS setor_nome, s.cor AS setor_cor, resp.nome AS responsavel_nome
       FROM wa_conversas c
       LEFT JOIN clientes cl ON cl.id = c.cliente_id
       LEFT JOIN wa_setores s ON s.id = c.setor_id
       LEFT JOIN usuarios resp ON resp.id = c.responsavel_id
       WHERE c.id = $1`,
      [id],
    );
    await registrarAuditoria({
      usuario: u,
      acao: 'whatsapp.conversa_atualizar',
      entidade: 'wa_conversa',
      entidadeId: id,
      antes: { status: atual.status, setor_id: atual.setor_id, responsavel_id: atual.responsavel_id, cliente_id: atual.cliente_id },
      depois: { status: depois.status, setor_id: depois.setor_id, responsavel_id: depois.responsavel_id, cliente_id: depois.cliente_id },
      req,
    });
    return [200, { conversa: depois }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/inbox\/(\d+)\/notas$/)) && m === 'POST') {
    const id = Number(r[1]);
    if (!(await linha('SELECT 1 FROM wa_conversas WHERE id = $1', [id]))) falha(404, 'Conversa não encontrada.');
    const t = texto(corpo.texto, { campo: 'a nota interna', max: 2000, obrigatorio: true });
    const nota = await linha(
      `INSERT INTO wa_notas_internas (conversa_id, usuario_id, texto) VALUES ($1, $2, $3) RETURNING *`,
      [id, u.id, t],
    );
    await registrarAuditoria({
      usuario: u,
      acao: 'whatsapp.nota_interna',
      entidade: 'wa_conversa',
      entidadeId: id,
      depois: { nota_id: nota.id },
      req,
    });
    return [201, { nota: { ...nota, usuario_nome: u.nome } }];
  }

  // ---------- detalhe do contato (clicar no nome): cliente e processos em correlação ----------
  // Processos (só para a equipe jurídica; a RLS ainda esconde o que a pessoa não vê):
  //   vinculado  → ligado ao cliente da conversa (processo_clientes)
  //   documento  → o CPF/CNPJ do cliente aparece nas partes do processo (MNI) e ainda não foi ligado
  //   nome       → o nome completo do contato/cliente aparece nas partes (pista: pode ser homônimo)
  // Sem cliente ligado, mostra os clientes com o mesmo telefone (para o advogado ligar) e o lead.
  if ((r = caminho.match(/^\/api\/whatsapp\/inbox\/(\d+)\/contato$/)) && m === 'GET') {
    const c = await linha('SELECT id, jid, numero, nome, cliente_id, lead_id, criado_em FROM wa_conversas WHERE id = $1', [Number(r[1])]);
    if (!c) falha(404, 'Conversa não encontrada.');
    const juridico = ehJuridico(u);
    const cliente = c.cliente_id ? await linha(`SELECT id, nome, tipo_pessoa, cpf_cnpj, telefone, email, endereco, observacoes, whatsapp_autorizado,
        ativo, criado_em FROM clientes WHERE id = $1`, [c.cliente_id]) : null;
    if (cliente && !juridico && cliente.cpf_cnpj) cliente.cpf_cnpj = `${'•'.repeat(Math.max(0, cliente.cpf_cnpj.length - 4))}${cliente.cpf_cnpj.slice(-4)}`;
    const lead = !cliente && c.lead_id ? await linha('SELECT id, nome, situacao, origem, mensagem, criado_em FROM leads WHERE id = $1', [c.lead_id]) : null;

    // clientes com o mesmo telefone (sem vínculo, ou para conferir): últimos 8 dígitos + DDD
    const chave = chaveTelefone(c.numero);
    const mesmoTelefone = !cliente && chave ? (await linhas(`SELECT id, nome, telefone FROM clientes
        WHERE ativo AND right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $1 LIMIT 10`, [chave.slice(-8)])) // a mesma expressão do índice clientes_tel8
      .filter((x) => chaveTelefone(x.telefone) === chave).map(({ id, nome }) => ({ id, nome })) : [];

    let processos = [];
    if (juridico) {
      const SEM_ACENTO = (col) => `translate(lower(${col}), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;
      const nomes = [...new Set([cliente?.nome, c.nome].map((n) => String(n || '').trim()).filter((n) => n.split(/\s+/).length >= 2))];
      const achados = new Map();
      const marcar = (lista, motivo) => { for (const p of lista) if (!achados.has(p.id)) achados.set(p.id, { ...p, correlacao: motivo }); };
      if (cliente) {
        marcar(await linhas(`SELECT p.id, pc.polo, pc.whatsapp_consulta FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id
          WHERE pc.cliente_id = $1`, [cliente.id]), 'vinculado');
        if (cliente.cpf_cnpj && /^\d{11,14}$/.test(cliente.cpf_cnpj)) {
          marcar(await linhas('SELECT DISTINCT pp.processo_id AS id, pp.polo AS polo_mni FROM processo_partes pp WHERE pp.documento = $1', [cliente.cpf_cnpj]), 'documento');
        }
      }
      if (nomes.length) {
        marcar(await linhas(`SELECT DISTINCT pp.processo_id AS id, pp.polo AS polo_mni FROM processo_partes pp
          WHERE ${SEM_ACENTO('pp.nome')} = ANY($1::text[]) LIMIT 20`,
        [nomes.map((n) => n.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''))]), 'nome');
      }
      const ids = [...achados.keys()];
      if (ids.length) {
        const dados = await linhas(`SELECT p.id, p.numero_cnj, p.tribunal, p.classe, p.orgao_julgador, p.nivel_sigilo, p.arquivado_em,
            p.sincronizado_em,
            (SELECT json_build_object('data', m.data_hora, 'nome', m.nome) FROM movimentacoes m WHERE m.processo_id = p.id
              ORDER BY m.data_hora DESC LIMIT 1) AS ultima_movimentacao,
            (SELECT count(*)::int FROM prazos z WHERE z.processo_id = p.id AND z.situacao = 'aberto') AS prazos_abertos,
            (SELECT min(z.vencimento) FROM prazos z WHERE z.processo_id = p.id AND z.situacao = 'aberto') AS proximo_prazo,
            (SELECT count(*)::int FROM intimacoes i WHERE i.processo_id = p.id AND i.lida_em IS NULL AND NOT i.cancelada) AS intimacoes_novas
          FROM processos p WHERE p.id = ANY($1::int[])`, [ids]);
        const ordem = { vinculado: 0, documento: 1, nome: 2 };
        processos = dados.map((p) => ({ ...p, ...achados.get(p.id), id: p.id }))
          .sort((a, b) => ordem[a.correlacao] - ordem[b.correlacao] || !!a.arquivado_em - !!b.arquivado_em
            || String(b.ultima_movimentacao?.data || '').localeCompare(String(a.ultima_movimentacao?.data || '')));
      }
    }

    const compromissos = cliente ? await linhas(`SELECT id, tipo, titulo, inicio, local, situacao, processo_id FROM compromissos
      WHERE cliente_id = $1 AND inicio > now() - interval '1 day' AND situacao IN ('agendado', 'confirmado', 'remarcar')
      ORDER BY inicio LIMIT 5`, [cliente.id]) : [];
    const conversa = await linha(`SELECT count(*)::int AS mensagens, min(criado_em) AS primeira_em FROM wa_mensagens WHERE conversa_id = $1`, [c.id]);
    return [200, { contato: { nome: c.nome, numero: c.numero, desde: conversa.primeira_em || c.criado_em, mensagens: conversa.mensagens },
      cliente, lead, mesmo_telefone: mesmoTelefone, processos, compromissos, ve_processos: juridico }];
  }

  // ---------- mídia (áudio, imagem, vídeo, documento) ----------
  // POST /api/whatsapp/conversas/:id/midia { arquivo_base64, nome, legenda?, voz? }  (voz: áudio gravado na hora)
  if ((r = caminho.match(/^\/api\/whatsapp\/conversas\/(\d+)\/midia$/)) && m === 'POST') {
    const base64 = typeof corpo.arquivo_base64 === 'string' ? corpo.arquivo_base64.replace(/^data:[^;,]+(;[^,]*)?,/, '').trim() : '';
    if (!base64) falha(400, 'Envie o arquivo em arquivo_base64.');
    let midia;
    try {
      midia = prepararMidia(Buffer.from(base64, 'base64'), texto(corpo.nome, { campo: 'o nome do arquivo', max: 200 }) || 'arquivo');
    } catch (e) { falha(e.status || 400, e.message); }
    midia.legenda = texto(corpo.legenda, { campo: 'a legenda', max: 1000 }) || null;
    midia.voz = midia.tipo === 'audio' && booleano(corpo.voz, false);
    const msg = await respostaMidiaDaEquipe(u.conta_id, Number(r[1]), midia, u.id);
    if (!msg) falha(404, 'Conversa não encontrada.');
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.midia_enviar', entidade: 'wa_conversa', entidadeId: Number(r[1]),
      depois: { midia_id: msg.midia.id, tipo: msg.midia.tipo, tamanho: msg.midia.tamanho, erro: !!msg.erro }, req });
    if (msg.erro) falha(409, msg.erro, { mensagem: msg });
    return [201, { mensagem: msg }];
  }
  // GET /api/whatsapp/midias/:id → o arquivo (imagem, áudio e vídeo abrem no navegador; documento baixa)
  if ((r = caminho.match(/^\/api\/whatsapp\/midias\/(\d+)$/)) && m === 'GET') {
    const md = await linha('SELECT * FROM wa_midias WHERE id = $1', [Number(r[1])]);
    if (!md) falha(404, 'Arquivo não encontrado.');
    // o servidor manda o arquivo em partes (Range) depois de soltar a conexão do banco (server.js, __arquivo)
    if (process.env.VERCEL === '1') {
      const buf = await lerArquivo(md.caminho);
      return [200, { __binario: buf, contentType: md.mime, filename: md.nome, inline: md.tipo !== 'documento' }];
    }
    let arquivo;
    try { arquivo = caminhoArquivo(md.caminho); } catch { falha(410, 'O arquivo não está mais no servidor.'); }
    return [200, { __arquivo: arquivo, contentType: md.mime, filename: md.nome, inline: md.tipo !== 'documento' }];
  }

  // ---------- puxar a conversa para si / soltar ----------
  if ((r = caminho.match(/^\/api\/whatsapp\/inbox\/(\d+)\/(puxar|soltar)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const atual = await linha('SELECT c.id, c.responsavel_id, resp.nome AS responsavel_nome FROM wa_conversas c LEFT JOIN usuarios resp ON resp.id = c.responsavel_id WHERE c.id = $1', [id]);
    if (!atual) falha(404, 'Conversa não encontrada.');
    let nota = null;
    if (r[2] === 'puxar') {
      if (atual.responsavel_id === u.id) falha(409, 'A conversa já está com você.');
      // puxar pausa o assistente: quem puxou responde
      const mudou = (await query(`UPDATE wa_conversas SET responsavel_id = $2, responsavel_desde = now(), ia_pausada = true, com_assistente = false, status = 'aberta', resolvida_em = NULL WHERE id = $1 AND responsavel_id IS NOT DISTINCT FROM $3`, [id, u.id, atual.responsavel_id])).rowCount;
      // condicional: dois atendentes puxando juntos, só um leva (o outro recebe 409 e vê com quem ficou)
      if (!mudou) falha(409, 'Outra pessoa acabou de mexer nesta conversa. Atualize e tente de novo.');
      nota = atual.responsavel_id ? `${u.nome} puxou a conversa (estava com ${atual.responsavel_nome || 'outra pessoa'}).` : `${u.nome} puxou a conversa.`;
    } else {
      if (atual.responsavel_id !== u.id) exigirDono(u);
      if (!atual.responsavel_id) falha(409, 'A conversa não está com ninguém.');
      const mudou = (await query('UPDATE wa_conversas SET responsavel_id = NULL, responsavel_desde = NULL WHERE id = $1 AND responsavel_id = $2', [id, atual.responsavel_id])).rowCount;
      // soltar atrasado não apaga quem acabou de puxar
      if (!mudou) falha(409, 'Outra pessoa acabou de mexer nesta conversa. Atualize e tente de novo.');
      nota = `${u.nome} soltou a conversa${atual.responsavel_id !== u.id ? ` (estava com ${atual.responsavel_nome || 'outra pessoa'})` : ''}.`;
    }
    // fica na linha do tempo como nota interna (só a equipe vê)
    await query('INSERT INTO wa_notas_internas (conversa_id, usuario_id, texto) VALUES ($1, $2, $3)', [id, u.id, nota]);
    await registrarAuditoria({ usuario: u, acao: `whatsapp.conversa_${r[2]}`, entidade: 'wa_conversa', entidadeId: id,
      antes: { responsavel_id: atual.responsavel_id }, depois: { responsavel_id: r[2] === 'puxar' ? u.id : null }, req });
    const conversa = await linha(`SELECT c.*, resp.nome AS responsavel_nome FROM wa_conversas c LEFT JOIN usuarios resp ON resp.id = c.responsavel_id WHERE c.id = $1`, [id]);
    return [200, { conversa }];
  }

  // ---------- assinatura das mensagens da equipe ----------
  if (caminho === '/api/whatsapp/equipe' && m === 'PATCH') {
    exigirDono(u);
    const v = booleano(corpo.assinar_equipe, null);
    if (v === null) falha(400, 'Envie { "assinar_equipe": true|false }.');
    await query('UPDATE wa_conexoes SET assinar_equipe = $1', [v]);
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.assinatura', entidade: 'wa_conexao', depois: { assinar_equipe: v }, req });
    return [200, { assinar_equipe: v }];
  }

  // ---------- respostas rápidas ----------
  if (caminho === '/api/whatsapp/respostas' && m === 'GET') {
    // primeira vez: o escritório começa com as respostas que já vinham fixas na tela (depois edita à vontade)
    const ja = await linha('SELECT 1 FROM wa_conexoes WHERE respostas_iniciadas');
    if (!ja) {
      await query(`UPDATE wa_conexoes SET respostas_iniciadas = true`);
      if (!(await linha('SELECT 1 FROM wa_respostas_rapidas WHERE usuario_id IS NULL LIMIT 1'))) {
        for (const x of RESPOSTAS_PADRAO) {
          await query(`INSERT INTO wa_respostas_rapidas (usuario_id, titulo, texto, categoria, atalho) VALUES (NULL, $1, $2, $3, $4)
            ON CONFLICT DO NOTHING`, [x.titulo, x.texto, x.categoria, x.atalho]);
        }
      }
    }
    const respostas = await linhas(`SELECT id, usuario_id, titulo, texto, categoria, atalho, usos, ultimo_uso_em,
        (usuario_id IS NULL) AS do_escritorio FROM wa_respostas_rapidas
      ORDER BY (usuario_id IS NULL), lower(COALESCE(categoria, '~')), usos DESC, lower(titulo)`);
    return [200, { respostas, pode_editar_escritorio: u.papel === 'dono' }];
  }
  if (caminho === '/api/whatsapp/respostas' && m === 'POST') {
    const doEscritorio = corpo.do_escritorio === true;
    if (doEscritorio) exigirDono(u);
    const d = dadosResposta(corpo, true);
    try {
      const resposta = await linha(`INSERT INTO wa_respostas_rapidas (usuario_id, titulo, texto, categoria, atalho, criado_por)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING *, (usuario_id IS NULL) AS do_escritorio`, [doEscritorio ? null : u.id, d.titulo, d.texto, d.categoria, d.atalho, u.id]);
      return [201, { resposta }];
    } catch (e) {
      if (e.code === '23505') falha(409, `Já existe uma resposta com o atalho /${d.atalho}.`);
      throw e;
    }
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/respostas\/(\d+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
    const atual = await linha('SELECT * FROM wa_respostas_rapidas WHERE id = $1', [Number(r[1])]);
    if (!atual) falha(404, 'Resposta não encontrada.');
    if (atual.usuario_id === null) exigirDono(u); // a do escritório só o responsável muda
    if (m === 'DELETE') {
      await query('DELETE FROM wa_respostas_rapidas WHERE id = $1', [atual.id]);
      return [200, { ok: true }];
    }
    const d = dadosResposta({ titulo: atual.titulo, texto: atual.texto, categoria: atual.categoria, atalho: atual.atalho, ...corpo }, false);
    try {
      const resposta = await linha(`UPDATE wa_respostas_rapidas SET titulo = $2, texto = $3, categoria = $4, atalho = $5, atualizado_em = now()
        WHERE id = $1 RETURNING *, (usuario_id IS NULL) AS do_escritorio`, [atual.id, d.titulo, d.texto, d.categoria, d.atalho]);
      return [200, { resposta }];
    } catch (e) {
      if (e.code === '23505') falha(409, `Já existe uma resposta com o atalho /${d.atalho}.`);
      throw e;
    }
  }
  // texto pronto para a conversa (variáveis preenchidas); conta o uso. Não envia: vai para a caixa de texto.
  if ((r = caminho.match(/^\/api\/whatsapp\/respostas\/(\d+)\/usar$/)) && m === 'POST') {
    const resp = await linha('SELECT * FROM wa_respostas_rapidas WHERE id = $1', [Number(r[1])]);
    if (!resp) falha(404, 'Resposta não encontrada.');
    let conv = null;
    if (corpo.conversa_id !== undefined && corpo.conversa_id !== null) {
      conv = await linha('SELECT c.nome, cl.nome AS cliente_nome FROM wa_conversas c LEFT JOIN clientes cl ON cl.id = c.cliente_id WHERE c.id = $1',
        [inteiro(corpo.conversa_id, { campo: 'conversa' })]);
      if (!conv) falha(404, 'Conversa não encontrada.');
    }
    const escritorio = (await linha('SELECT nome FROM contas WHERE id = $1', [u.conta_id]))?.nome || '';
    await query('UPDATE wa_respostas_rapidas SET usos = usos + 1, ultimo_uso_em = now() WHERE id = $1', [resp.id]);
    return [200, { texto: preencherResposta(resp.texto, { contato: conv?.cliente_nome || conv?.nome || '', atendente: u.nome, escritorio }) }];
  }

  // ---------- simulador de teste de atendimento (desligado em produção) ----------
  if (caminho === '/api/whatsapp/inbox/simular' && m === 'POST') {
    if ((await wa.provedorDaConta(u.conta_id)).modo !== 'simulador' || process.env.NODE_ENV === 'production') {
      falha(404, 'Simulador desligado neste ambiente.');
    }
    await garantirSetoresPadrao();
    await wa.conectarSimulador(u.conta_id);

    const numero = String(corpo.numero || '11999887766').replace(/\D/g, '') || '11999887766';
    const nome = texto(corpo.nome, { campo: 'nome', max: 100 }) || 'Cliente Teste (Simulador)';
    const msg = texto(corpo.texto, { campo: 'mensagem', max: 4000, obrigatorio: true });
    const jid = wa.jidDoTelefone(numero);
    if (!jid) falha(400, 'Número inválido: use DDD + número (ex.: 11999887766).');

    // chegar por outro número do escritório (src/wa-numeros.js): só número no simulador
    let numeroId = null;
    if (corpo.numero_id !== undefined && corpo.numero_id !== null && corpo.numero_id !== '') {
      numeroId = inteiro(corpo.numero_id, { campo: 'o número do escritório', min: 1 });
      const n = await linha('SELECT id, provedor, ativo FROM wa_numeros WHERE id = $1', [numeroId]);
      if (!n || !n.ativo || n.provedor !== 'simulador') falha(400, 'Esse número do escritório não está no simulador.');
    }
    const resultado = await receber(u.conta_id, { jid, numero: jid.split('@')[0], nome, texto: msg }, { numeroId });
    // a triagem de setor e o contador de não lidas acontecem no próprio receber (igual a mensagem de verdade)
    const conv = await linha('SELECT c.*, s.nome AS setor_nome FROM wa_conversas c LEFT JOIN wa_setores s ON s.id = c.setor_id WHERE c.jid = $1', [jid]);
    const setorSugerido = conv?.setor_id ? { nome: conv.setor_nome } : null;

    const passos = [{ tipo: 'entrou', texto: `Mensagem recebida de ${nome} no WhatsApp.` }];
    if (setorSugerido) passos.push({ tipo: 'setor', texto: `Triagem sugeriu o setor ${setorSugerido.nome}.` });
    if (resultado.resposta?.texto) {
      passos.push({ tipo: 'ia', texto: `Assistente do Rito respondeu automaticamente (${resultado.resposta.autor || 'modelo'}).` });
    }
    if (resultado.aguardando_equipe || !resultado.resposta) {
      passos.push({ tipo: 'equipe', texto: 'Conversa encaminhada para atendimento humano na fila.' });
    }

    const convAtual = conv ? await linha(
      `SELECT c.*, s.nome AS setor_nome, s.cor AS setor_cor
       FROM wa_conversas c LEFT JOIN wa_setores s ON s.id = c.setor_id
       WHERE c.id = $1`,
      [conv.id],
    ) : null;

    return [200, {
      conversa: convAtual,
      resposta: resultado.resposta ? apresentarMensagem(resultado.resposta, u) : null,
      passos,
    }];
  }

  return null;
}
