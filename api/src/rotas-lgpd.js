// LGPD (Issue #30): exportar dados completos de um cliente e anonimizar/excluir a pedido, com auditoria.
// Em escritórios de advocacia há dever legal de guarda de autos e registros fiscais, então a exclusão
// anonimiza os dados pessoais de identificação/contato e desativa o cadastro, preservando a integridade processual.
import { linha, linhas, query, transacao } from './db.js';
import { booleano, falha } from './http.js';
import { exigirDono } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { caminhoArquivo } from './wa-midia.js';
import fs from 'node:fs/promises';

export async function rotasLgpd(req, caminho, corpo, u) {
  let r;

  if ((r = caminho.match(/^\/api\/clientes\/(\d+)\/exportar$/)) && req.method === 'GET') {
    exigirDono(u);
    const id = Number(r[1]);
    const cliente = await linha('SELECT * FROM clientes WHERE id = $1', [id]);
    if (!cliente) falha(404, 'Cliente não encontrado.');
    const processos = await linhas(
      `SELECT p.id, p.numero_cnj, p.tribunal, p.classe, pc.polo, p.arquivado_em
       FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id WHERE pc.cliente_id = $1`,
      [id],
    );
    const prazos = await linhas(
      `SELECT id, descricao, vencimento, situacao, cumprido_em FROM prazos WHERE cliente_id = $1 ORDER BY vencimento`,
      [id],
    );
    const documentos_pendentes = await linhas(
      `SELECT id, descricao, ate, situacao, pedido_em, recebido_em FROM documentos_pendentes WHERE cliente_id = $1`,
      [id],
    );
    const documentos_arquivos = await linhas(
      `SELECT id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, assinado, documento_pai_id, criado_em
       FROM documentos_arquivos WHERE cliente_id = $1 ORDER BY criado_em`,
      [id],
    );
    const honorarios = u.papel === 'dono'
      ? await linhas(`SELECT id, descricao, modalidade, valor_total_centavos, situacao, vencimento, criado_em FROM honorarios WHERE cliente_id = $1`, [id])
      : [];
    const conversas_whatsapp = await linhas(
      `SELECT id, numero, nome, ultima_entrada_em, ultima_saida_em, criado_em
       FROM wa_conversas
       WHERE cliente_id = $1 OR lead_id IN (SELECT id FROM leads WHERE cliente_id = $1)
       ORDER BY criado_em`,
      [id],
    );
    const leads = await linhas(
      `SELECT id, nome, telefone, email, mensagem, origem, campanha_nome, anuncio_nome, respostas, consentiu_em, politica_versao, criado_em
       FROM leads WHERE cliente_id = $1 OR wa_contato_id IN (SELECT id FROM wa_conversas WHERE cliente_id = $1) ORDER BY criado_em`,
      [id],
    );
    const termos_monitorados = await linhas(
      `SELECT id, termo, ativo, ultima_data, criado_em FROM termos_monitorados WHERE cliente_id = $1 ORDER BY criado_em`,
      [id],
    );

    const pacote = {
      exportado_em: new Date().toISOString(),
      base_legal: 'LGPD art. 18 — portabilidade e acesso aos dados do titular',
      cliente,
      processos,
      prazos,
      documentos_pendentes,
      documentos_arquivos,
      honorarios,
      conversas_whatsapp,
      leads,
      termos_monitorados,
    };
    await registrarAuditoria({
      usuario: u,
      acao: 'lgpd.exportar_cliente',
      entidade: 'cliente',
      entidadeId: id,
      depois: { processos: processos.length, documentos: documentos_arquivos.length, conversas: conversas_whatsapp.length },
      req,
      obrigatoria: true,
    });
    return [200, pacote];
  }

  if ((r = caminho.match(/^\/api\/clientes\/(\d+)\/anonimizar$/)) && req.method === 'POST') {
    exigirDono(u);
    if (!booleano(corpo.confirmar, false)) falha(400, 'Confirme a anonimização enviando { "confirmar": true }.');
    const id = Number(r[1]);
    const antes = await linha('SELECT id, nome, tipo_pessoa, cpf_cnpj, telefone, email, endereco, ativo FROM clientes WHERE id = $1', [id]);
    if (!antes) falha(404, 'Cliente não encontrado.');
    const novoNome = `Titular anonimizado #${id}`;
    const { depois, resumo, midias } = await transacao(async () => {
      const cli = await linha(
        `UPDATE clientes
         SET nome = $2, cpf_cnpj = NULL, telefone = NULL, email = NULL, endereco = NULL,
             observacoes = 'Dados pessoais anonimizados a pedido do titular (LGPD art. 18). Registros processuais mantidos por dever legal de guarda.',
             whatsapp_autorizado = false, whatsapp_autorizado_em = NULL, ativo = false, atualizado_em = now()
         WHERE id = $1
         RETURNING id, nome, tipo_pessoa, ativo`,
        [id, novoNome],
      );
      const convs = await linhas(
        `SELECT id FROM wa_conversas
         WHERE cliente_id = $1 OR lead_id IN (SELECT id FROM leads WHERE cliente_id = $1)`,
        [id],
      );
      const convIds = convs.map((c) => c.id);
      // leads do cliente e os que vieram pelas conversas dele (WhatsApp, Instagram, anúncio: ligados só pela conversa)
      const leadsUpd = await query(
        `UPDATE leads SET nome = $2, telefone = NULL, email = NULL, mensagem = '[anonimizado LGPD]', respostas = NULL
         WHERE cliente_id = $1 OR wa_contato_id = ANY($3::int[]) OR id IN (SELECT lead_id FROM wa_conversas WHERE id = ANY($3::int[]))`,
        [id, novoNome, convIds],
      );
      let msgsAnon = 0;
      let midiasApagadas = [];
      if (convIds.length) {
        await query(
          `UPDATE wa_conversas
           SET jid = 'anon-' || id || '@lgpd.invalid', numero = NULL, nome = $2, ia_pausada = true, aguardando_equipe_desde = NULL
           WHERE id = ANY($1::int[])`,
          [convIds, novoNome],
        );
        const mUpd = await query(
          `UPDATE wa_mensagens SET texto = '[anonimizado LGPD]' WHERE conversa_id = ANY($1::int[])`,
          [convIds],
        );
        msgsAnon = mUpd.rowCount || 0;
        await query(`UPDATE wa_notas_internas SET texto = '[anonimizado LGPD]' WHERE conversa_id = ANY($1::int[])`, [convIds]);
        // fotos, áudios e documentos trocados na conversa: as linhas saem aqui; os arquivos, depois do commit
        midiasApagadas = (await linhas('DELETE FROM wa_midias WHERE conversa_id = ANY($1::int[]) RETURNING caminho', [convIds])).map((x) => x.caminho);
      }
      const termosUpd = await query(
        `UPDATE termos_monitorados SET termo = '[anonimizado LGPD #' || id || ']', ativo = false WHERE cliente_id = $1`,
        [id],
      );
      const consultasUpd = antes.nome
        ? await query(
          `UPDATE consultas_registro SET termo = '[anonimizado LGPD]' WHERE tipo = 'parte' AND lower(termo) = lower($1)`,
          [antes.nome],
        )
        : { rowCount: 0 };
      await registrarAuditoria({
        usuario: u,
        acao: 'lgpd.anonimizar_cliente',
        entidade: 'cliente',
        entidadeId: id,
        antes: { cliente_id: antes.id, tipo_pessoa: antes.tipo_pessoa, ativo: antes.ativo },
        depois: {
          cliente_id: cli.id,
          ativo: cli.ativo,
          leads: leadsUpd.rowCount || 0,
          conversas_whatsapp: convIds.length,
          mensagens_whatsapp: msgsAnon,
          termos_monitorados: termosUpd.rowCount || 0,
          consultas_registro: consultasUpd.rowCount || 0,
        },
        req,
        obrigatoria: true,
      });
      return {
        depois: cli,
        midias: midiasApagadas,
        resumo: {
          leads: leadsUpd.rowCount || 0,
          conversas_whatsapp: convIds.length,
          mensagens_whatsapp: msgsAnon,
          midias_whatsapp: midiasApagadas.length,
          termos_monitorados: termosUpd.rowCount || 0,
          consultas_registro: consultasUpd.rowCount || 0,
        },
      };
    });
    // arquivo da mídia é por conteúdo (sha256): só apaga do disco se nenhuma outra conversa do escritório usa o mesmo
    for (const c of new Set(midias)) {
      if (await linha('SELECT 1 FROM wa_midias WHERE caminho = $1 LIMIT 1', [c])) continue;
      if (process.env.VERCEL === '1') {
        await query('DELETE FROM arquivos_privados WHERE caminho = $1', [c]);
        continue;
      }
      try { await fs.unlink(caminhoArquivo(c)); } catch (e) { if (e.code !== 'ENOENT') console.error('[lgpd] mídia não apagada:', e.message); }
    }
    return [200, {
      cliente: depois,
      anonimizados: resumo,
      mensagem: 'Dados cadastrais, leads, conversas/mensagens de WhatsApp, termos monitorados e consultas do titular anonimizados (LGPD).',
      retidos_por_dever_legal: 'Autos/processos, arquivos assinados no cofre e lançamentos fiscais permanecem retidos por dever legal de guarda e sigilo da advocacia.',
    }];
  }

  return null;
}
