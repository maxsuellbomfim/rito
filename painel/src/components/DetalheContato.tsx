import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, BellRing, Briefcase, CalendarClock, ExternalLink, Link2, Loader2, Lock, Mail, MapPin, MessageCircle, Phone, ShieldCheck,
  UserRound, X,
} from 'lucide-react';
import { ErroApi } from '../lib/api';
import { atendimentoWhatsappApi, type DetalheContato as Detalhe, type ProcessoDoContato } from '../lib/api-atendimento';

// Detalhe do contato (clicar no nome da conversa): abre já carregando o cliente e os processos em correlação.

const dataBr = (v: string | null | undefined) => (v ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('pt-BR') : '');
const quando = (v: string) => new Date(v).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fone = (n: string | null) => {
  const d = String(n || '').replace(/\D/g, '');
  const sem55 = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
  return sem55.length === 11 ? `(${sem55.slice(0, 2)}) ${sem55.slice(2, 7)}-${sem55.slice(7)}` : sem55.length === 10 ? `(${sem55.slice(0, 2)}) ${sem55.slice(2, 6)}-${sem55.slice(6)}` : n || '';
};
const CORRELACAO: Record<ProcessoDoContato['correlacao'], { rotulo: string; tom: string; ajuda: string }> = {
  vinculado: { rotulo: 'Vinculado', tom: 'bg-emerald-50 text-emerald-700', ajuda: 'Ligado a este cliente no PautaPro.' },
  documento: { rotulo: 'CPF/CNPJ nas partes', tom: 'bg-indigo-50 text-indigo-700', ajuda: 'O CPF/CNPJ do cliente aparece nas partes do processo (PJe), mas ele ainda não está ligado.' },
  nome: { rotulo: 'Nome nas partes', tom: 'bg-amber-50 text-amber-800', ajuda: 'O nome completo aparece nas partes. Pode ser homônimo: confira antes de ligar.' },
};
const TIPO_COMP: Record<string, string> = { atendimento: 'Atendimento', audiencia: 'Audiência', pericia: 'Perícia', outro: 'Compromisso' };

export function DetalheContato({ conversaId, podeVincular, onFechar, onMudou }: {
  conversaId: number;
  /** advogado: liga processo ao cliente, conversa ao cliente e libera a consulta pelo WhatsApp */
  podeVincular: boolean;
  onFechar: () => void;
  onMudou: () => void;
}) {
  const [d, setD] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setD(await atendimentoWhatsappApi.contato(conversaId));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar o contato.');
    }
  }, [conversaId]);
  useEffect(() => {
    setD(null);
    void carregar();
  }, [carregar]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onFechar]);

  async function agir(chave: string, fn: () => Promise<unknown>) {
    setOcupado(chave);
    setErro(null);
    try {
      await fn();
      await carregar();
      onMudou();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível concluir.');
    } finally {
      setOcupado(null);
    }
  }

  const abrirProcesso = (id: number) => window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: id }));
  const cli = d?.cliente;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/20" onClick={onFechar}>
      <aside
        role="dialog"
        aria-label="Detalhe do contato"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col overflow-hidden bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-black/[0.06] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-[#1c2026]">{cli?.nome || d?.contato.nome || 'Contato'}</h2>
            <p className="text-[11px] text-neutral-500">
              {fone(d?.contato.numero ?? null)}
              {d ? ` · conversa desde ${dataBr(d.contato.desde)} · ${d.contato.mensagens} mensagens` : ''}
            </p>
          </div>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="rounded-full p-1.5 hover:bg-neutral-100 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {erro && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{erro}</div>}
          {!d && !erro && (
            <p className="flex items-center gap-2 text-xs text-neutral-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Puxando o cliente e os processos…</p>
          )}

          {d && cli && (
            <section className="space-y-2 rounded-2xl bg-[#f6f5f2] p-4 text-xs">
              <div className="flex items-center gap-2">
                <UserRound className="h-4 w-4 text-neutral-500" />
                <span className="font-semibold text-[#1c2026]">Cliente</span>
                <span className="text-neutral-500">{cli.tipo_pessoa === 'PJ' ? 'Pessoa jurídica' : 'Pessoa física'}</span>
                {!cli.ativo && <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-[10px]">inativo</span>}
              </div>
              {cli.cpf_cnpj && <p className="text-neutral-600">{cli.tipo_pessoa === 'PJ' ? 'CNPJ' : 'CPF'}: <span className="font-mono">{cli.cpf_cnpj}</span></p>}
              {cli.telefone && <p className="flex items-center gap-1.5 text-neutral-600"><Phone className="h-3 w-3" /> {fone(cli.telefone)}</p>}
              {cli.email && <p className="flex items-center gap-1.5 text-neutral-600"><Mail className="h-3 w-3" /> {cli.email}</p>}
              {cli.endereco && <p className="flex items-center gap-1.5 text-neutral-600"><MapPin className="h-3 w-3" /> {cli.endereco}</p>}
              <p className={`flex items-center gap-1.5 ${cli.whatsapp_autorizado ? 'text-emerald-700' : 'text-amber-700'}`}>
                <ShieldCheck className="h-3 w-3" />
                {cli.whatsapp_autorizado ? 'Autorizou receber mensagens pelo WhatsApp' : 'Não autorizou mensagens automáticas (lembretes e avisos não vão)'}
              </p>
              {cli.observacoes && <p className="whitespace-pre-line border-t border-black/[0.06] pt-2 text-neutral-600">{cli.observacoes}</p>}
            </section>
          )}

          {d && !cli && (
            <section className="space-y-2 rounded-2xl border border-dashed border-black/15 p-4 text-xs">
              <p className="font-semibold text-[#1c2026]">Ainda não é cliente</p>
              {d.lead && (
                <p className="text-neutral-600">
                  Lead ({d.lead.situacao.replace('_', ' ')}) desde {dataBr(d.lead.criado_em)}{d.lead.mensagem ? `: "${d.lead.mensagem.slice(0, 120)}"` : ''}
                </p>
              )}
              {d.mesmo_telefone.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-neutral-600">Cadastros com este telefone:</p>
                  {d.mesmo_telefone.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#f6f5f2] px-3 py-1.5">
                      <span>{c.nome}</span>
                      {podeVincular && (
                        <button
                          type="button"
                          disabled={!!ocupado}
                          onClick={() => void agir(`cli-${c.id}`, () => atendimentoWhatsappApi.atualizarConversa(conversaId, { cliente_id: c.id }))}
                          className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer disabled:opacity-50"
                        >
                          {ocupado === `cli-${c.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />} É este
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {d && d.ve_processos && (
            <section className="space-y-2">
              <h3 className="flex items-center gap-2 text-xs font-semibold text-[#1c2026]">
                <Briefcase className="h-4 w-4 text-[#e07a5f]" /> Processos {d.processos.length > 0 && <span className="font-normal text-neutral-400">({d.processos.length})</span>}
              </h3>
              {d.processos.length === 0 && <p className="text-xs text-neutral-500">Nenhum processo ligado ou com este nome/CPF nas partes.</p>}
              {d.processos.map((p) => {
                const cor = CORRELACAO[p.correlacao];
                return (
                  <div key={p.id} className={`space-y-1.5 rounded-2xl border p-3 text-xs ${p.arquivado_em ? 'border-black/[0.05] opacity-70' : 'border-black/[0.08]'}`}>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => abrirProcesso(p.id)} className="font-mono text-[12px] font-semibold text-[#1c2026] hover:text-[#e07a5f] hover:underline cursor-pointer">
                        {p.numero_cnj}
                      </button>
                      <span title={cor.ajuda} className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cor.tom}`}>{cor.rotulo}</span>
                      {Number(p.nivel_sigilo) > 0 && <Lock className="h-3 w-3 text-neutral-400" aria-label="Com sigilo" />}
                    </div>
                    <p className="text-neutral-600">{[String(p.tribunal || '').toUpperCase(), p.classe, p.orgao_julgador].filter(Boolean).join(' · ')}</p>
                    {p.ultima_movimentacao && (
                      <p className="text-neutral-600">Último andamento: <b className="text-[#1c2026]">{p.ultima_movimentacao.nome}</b> em {dataBr(p.ultima_movimentacao.data)}</p>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {p.prazos_abertos > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                          <CalendarClock className="h-3 w-3" /> {p.prazos_abertos} prazo{p.prazos_abertos > 1 ? 's' : ''} · próximo {dataBr(p.proximo_prazo)}
                        </span>
                      )}
                      {p.intimacoes_novas > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          <BellRing className="h-3 w-3" /> {p.intimacoes_novas} intimação{p.intimacoes_novas > 1 ? 'ões' : ''} nova{p.intimacoes_novas > 1 ? 's' : ''}
                        </span>
                      )}
                      {p.arquivado_em && <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px]">arquivado</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button type="button" onClick={() => abrirProcesso(p.id)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#e07a5f] hover:underline cursor-pointer">
                        <ExternalLink className="h-3 w-3" /> Abrir processo
                      </button>
                      {podeVincular && cli && p.correlacao !== 'vinculado' && (
                        <button
                          type="button"
                          disabled={!!ocupado}
                          onClick={() => void agir(`vinc-${p.id}`, () => atendimentoWhatsappApi.vincularProcessos(cli.id, [p.id]))}
                          className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2.5 py-0.5 text-[11px] font-medium text-[#1c2026] hover:bg-neutral-50 cursor-pointer disabled:opacity-50"
                        >
                          {ocupado === `vinc-${p.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />} Ligar ao cliente
                        </button>
                      )}
                      {podeVincular && cli && p.correlacao === 'vinculado' && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!p.whatsapp_consulta}
                            disabled={!!ocupado}
                            onChange={(e) => void agir(`cons-${p.id}`, () => atendimentoWhatsappApi.liberarConsulta(p.id, cli.id, e.target.checked))}
                          />
                          <MessageCircle className="h-3 w-3" /> cliente consulta pelo WhatsApp
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
              {d.processos.some((p) => p.correlacao === 'nome') && (
                <p className="flex items-start gap-1.5 text-[11px] text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> "Nome nas partes" pode ser homônimo: confira o processo antes de ligar ao cliente.
                </p>
              )}
            </section>
          )}

          {d && d.compromissos.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="flex items-center gap-2 text-xs font-semibold text-[#1c2026]"><CalendarClock className="h-4 w-4 text-[#e07a5f]" /> Próximos compromissos</h3>
              {d.compromissos.map((c) => (
                <div key={c.id} className="rounded-xl bg-[#f6f5f2] px-3 py-2 text-xs">
                  <b className="text-[#1c2026]">{TIPO_COMP[c.tipo] || c.tipo}</b>{c.titulo ? ` · ${c.titulo}` : ''}
                  <div className="text-neutral-600">{quando(c.inicio)}{c.situacao === 'confirmado' ? ' · confirmado' : c.situacao === 'remarcar' ? ' · pediu para remarcar' : ''}</div>
                </div>
              ))}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
