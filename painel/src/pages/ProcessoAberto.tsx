/**
 * PROCESSO ABERTO — tudo do processo numa tela: acompanhamento do DataJud ao vivo, linha do tempo completa (DataJud +
 * DJEN) com cada ato detalhado, o que pede atenção, prazos, e a análise (regras do sistema; com IA, se o escritório tiver).
 * Os dados vêm de GET /api/processos/:id/analise; capa, clientes e equipe reaproveitam as seções de ProcessoDetalhe.
 */
import { CronogramaDoProcesso } from '../components/CronogramaDoProcesso';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Bot,
  CalendarPlus,
  CheckCheck,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { cargoPode, ErroApi, prazosApi, processosApi, type Cliente, type ProcessoResumo, type SessaoRito } from '../lib/api';
import { analiseApi, type AnaliseProcesso, type EventoProcesso } from '../lib/api-analise';
import { casosApi, type Caso } from '../lib/api-faturamento';
import { CerebroProcesso } from '../components/CerebroProcesso';
import { PerguntarAutos } from '../components/PerguntarAutos';
import { Peticionar } from '../components/Peticionar';
import { ModalEditarProcesso, SecaoCapa, SecaoClientes, SecaoEquipe, SecaoResumoCliente } from './ProcessoDetalhe';
import { EquipeDoProcesso } from '../components/EquipeDoProcesso';
import { Botao, Migalha, Pagina, Pilula, Topo } from '../ui/kit';
import { TrabalhoDoProcesso } from '../components/TrabalhoDoProcesso';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const dataBr = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
const horaBr = (ts?: string) => (ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
function relativo(ts: string | null) {
  if (!ts) return '—';
  const min = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (Math.abs(min) < 1) return 'agora';
  const fmt = (n: number, u: string) => `${n} ${u}${n > 1 ? (u === 'mês' ? 'es' : 's') : ''}`;
  const abs = Math.abs(min);
  const txt = abs < 60 ? fmt(abs, 'minuto') : abs < 1440 ? fmt(Math.round(abs / 60), 'hora') : fmt(Math.round(abs / 1440), 'dia');
  return min > 0 ? `há ${txt}` : `em ${txt}`;
}

const ESCURO = 'bg-[#1c2026] text-white';
const CLARO = 'bg-[#f3f1ec] text-neutral-700';
const TOM_TIPO: Record<string, string> = {
  sentenca: ESCURO, acordao: ESCURO, transito: ESCURO, decisao: CLARO, citacao: CLARO, intimacao: CLARO,
  despacho: CLARO, audiencia: CLARO, decurso: 'bg-[#f3f1ec] text-neutral-500', baixa: 'bg-[#f3f1ec] text-neutral-500',
};
type Filtro = 'tudo' | 'relevantes' | 'novos' | 'datajud' | 'djen';
const FILTROS: Array<[Filtro, string]> = [['tudo', 'Tudo'], ['relevantes', 'Relevantes'], ['novos', 'Novos'], ['datajud', 'DataJud'], ['djen', 'DJEN']];
const POR_PAGINA = 40;
const botaoSec = 'inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-black/25 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export function ProcessoAberto({ id, sessao, clientes, onVoltar, onArquivado, onAtualizarResumo, onAbrirCaso, onLancarHoras }: {
  id: number; sessao: SessaoRito; clientes: Cliente[];
  onVoltar: () => void; onArquivado: (msg: string) => void; onAtualizarResumo?: () => void;
  /** faturamento (#58): processo ligado a um caso abre o caso e lança horas com caso e processo escolhidos */
  onAbrirCaso?: (casoId: number) => void;
  onLancarHoras?: (casoId: number, processoId?: number | null) => void;
}) {
  const [an, setAn] = useState<AnaliseProcesso | null>(null);
  const [processo, setProcesso] = useState<ProcessoResumo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [analisandoIa, setAnalisandoIa] = useState(false);
  const [disparando, setDisparando] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>('tudo');
  const [busca, setBusca] = useState('');
  const [limite, setLimite] = useState(POR_PAGINA);
  const [aba, setAba] = useState<'capa' | 'clientes' | 'equipe'>('capa');
  const [modalEditar, setModalEditar] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const antes = useRef<{ andamentos: number; publicacoes: number } | null>(null);
  const juridico = sessao.permissoes.juridico;
  const advogado = sessao.permissoes.advogado;

  const carregar = useCallback(async (opcoes: { ia?: boolean } = {}) => {
    try {
      const [a, d] = await Promise.all([analiseApi.obter(id, opcoes.ia), processosApi.detalhe(id)]);
      setAn((velho) => (opcoes.ia || !velho || velho.resumo.fonte !== 'ia' ? a : { ...a, resumo: velho.resumo })); // a análise da IA fica até pedir outra
      setProcesso(d.processo);
      setErro(null);
      return a;
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível abrir o processo.'));
      return null;
    }
  }, [id]);
  useEffect(() => { void carregar(); }, [carregar]);

  // acompanhamento ao vivo: consultando o DataJud → a cada 3 s; parado → a cada 60 s (a rotina da API roda sozinha)
  const sincronizando = !!an?.situacao.sincronizando;
  useEffect(() => {
    if (!an) return;
    const t = window.setTimeout(async () => {
      const novo = await carregar();
      if (novo && sincronizando && !novo.situacao.sincronizando) {
        const a0 = antes.current;
        antes.current = null;
        if (novo.situacao.ultimo_erro) setErro(`O DataJud não respondeu: ${novo.situacao.ultimo_erro}`);
        else if (a0) {
          const n = novo.contagem.andamentos - a0.andamentos + novo.contagem.publicacoes - a0.publicacoes;
          setAviso(n > 0 ? `DataJud consultado: ${n} ato(s) novo(s) na linha do tempo.` : 'DataJud consultado: nenhuma novidade desde a última consulta.');
        } else setAviso('DataJud consultado.');
        onAtualizarResumo?.();
      }
    }, sincronizando ? 3000 : 60000);
    return () => window.clearTimeout(t);
  }, [an, sincronizando, carregar, onAtualizarResumo]);

  const atualizarDataJud = async () => {
    if (!an) return;
    setDisparando(true); setErro(null); setAviso(null);
    antes.current = { andamentos: an.contagem.andamentos, publicacoes: an.contagem.publicacoes };
    try {
      await processosApi.sincronizar(id);
      await carregar();
    } catch (e) {
      antes.current = null;
      setErro(mensagemDe(e, 'Não foi possível consultar o DataJud agora.'));
    } finally {
      setDisparando(false);
    }
  };
  const analisarComIa = async () => {
    setAnalisandoIa(true);
    try { await carregar({ ia: true }); } finally { setAnalisandoIa(false); }
  };

  // ações em cada ato
  const agir = async (chave: string, acao: () => Promise<unknown>, ok: string) => {
    setOcupado(chave); setErro(null);
    try { await acao(); setAviso(ok); await carregar(); onAtualizarResumo?.(); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível concluir.')); }
    finally { setOcupado(null); }
  };
  const criarPrazo = (e: EventoProcesso) => agir(`prazo:${e.origem}:${e.id}`, async () => {
    const r = e.origem === 'djen' ? await analiseApi.prazoDaIntimacao(e.id) : await processosApi.criarPrazoDaMovimentacao(e.id);
    return r;
  }, 'Prazo criado com a sugestão. Confira o vencimento em Prazos.');
  const marcarVisto = (e: EventoProcesso) => agir(`visto:${e.origem}:${e.id}`, () => (e.origem === 'djen' ? analiseApi.marcarIntimacaoLida(e.id) : analiseApi.marcarMovimentacaoVista(e.id)), e.origem === 'djen' ? 'Publicação marcada como lida.' : 'Andamento marcado como visto.');
  const marcarTudoVisto = () => agir('tudo', () => processosApi.marcarVistas(id), 'Andamentos do DataJud marcados como vistos.');

  // caso (pasta de cobrança, #58): processo antigo sem caso é ligado aqui a um caso aberto de um dos seus clientes
  const [casosLigar, setCasosLigar] = useState<Caso[] | null>(null);
  const abrirLigarCaso = async () => {
    if (!processo) return;
    setOcupado('casos'); setErro(null);
    try {
      const ids = processo.clientes.map((c) => c.id);
      // o caso precisa ser de um cliente do processo (a API recusa o contrário); sem cliente ligado, vale qualquer caso
      const listas = ids.length
        ? await Promise.all(ids.map((cliente) => casosApi.listar({ cliente, situacao: 'ativo' })))
        : [await casosApi.listar({ situacao: 'ativo' })];
      setCasosLigar(listas.flatMap((r) => r.casos));
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível carregar os casos.'));
    } finally {
      setOcupado(null);
    }
  };
  const ligarCaso = (k: Caso) => agir(`caso:${k.id}`, async () => {
    await casosApi.ligarProcesso(k.id, id);
    setCasosLigar(null);
  }, `Processo ligado ao caso ${k.codigo ? `${k.codigo} · ` : ''}${k.titulo}.`);
  const casoId = processo?.caso_id ?? null;

  const eventos = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (an?.linha_do_tempo ?? []).filter((e) => {
      if (filtro === 'relevantes' && !e.relevante) return false;
      if (filtro === 'novos' && !e.nova) return false;
      if ((filtro === 'datajud' || filtro === 'djen') && e.origem !== filtro) return false;
      return !q || `${e.nome} ${e.rotulo ?? ''} ${(e.complementos ?? []).join(' ')} ${e.resumo ?? ''} ${e.orgao ?? ''}`.toLowerCase().includes(q);
    });
  }, [an, filtro, busca]);

  const irPara = (e: EventoProcesso) => {
    setFiltro('tudo'); setBusca('');
    const i = (an?.linha_do_tempo ?? []).findIndex((x) => x.origem === e.origem && x.id === e.id);
    if (i >= limite) setLimite(i + 10);
    window.setTimeout(() => {
      const el = document.getElementById(`ev-${e.origem}-${e.id}`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.classList.add('ring-2', 'ring-[#1c2026]');
      window.setTimeout(() => el?.classList.remove('ring-2', 'ring-[#1c2026]'), 1600);
    }, 50);
  };

  if (!an) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onVoltar} className={botaoSec}><ArrowLeft className="w-3.5 h-3.5" /> Processos</button>
        {erro ? <Alerta tipo="erro">{erro}</Alerta> : <div className="card-superficie rounded-[26px] p-10 text-center text-sm text-neutral-500"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" /> Abrindo o processo…</div>}
      </div>
    );
  }

  const { processo: p, situacao: s, contagem: c } = an;
  const faseEncerrada = ['transitado', 'baixado', 'arquivado'].includes(s.fase.codigo);

  return (
    <Pagina>
      <Topo
        linha={<>
          <Migalha rotulo="Processos" onClick={onVoltar} />
          <span className="k-suave">·</span>
          <Pilula semPonto>{p.tribunal ? p.tribunal.toUpperCase() : 'Sem DataJud'}</Pilula>
          {p.grau && <Pilula semPonto tom="suave">{p.grau}</Pilula>}
          <Pilula tom={faseEncerrada ? 'suave' : 'ok'}>{s.fase.rotulo}</Pilula>
          <span className="truncate max-w-[520px]">{[p.classe, p.orgao_julgador].filter(Boolean).join(' · ')}</span>
        </>}
        titulo={<span className="tabular-nums">{p.numero_cnj}</span>}
        acoes={<>
          {casoId && onAbrirCaso && <Botao icone={FolderOpen} onClick={() => onAbrirCaso(casoId)}>Caso</Botao>}
          {casoId && onLancarHoras && cargoPode(sessao, 'financeiro', 'criar') && <Botao icone={Clock3} onClick={() => onLancarHoras(casoId, id)}>Lançar horas</Botao>}
          {processo && !casoId && advogado && (
            <Botao icone={ocupado === 'casos' ? Loader2 : Link2} onClick={() => (casosLigar ? setCasosLigar(null) : void abrirLigarCaso())} disabled={ocupado === 'casos'}>Ligar a caso</Botao>
          )}
          {advogado && processo && <Botao icone={Pencil} onClick={() => setModalEditar(true)}>Editar</Botao>}
          <Botao icone={analisandoIa ? Loader2 : Bot} onClick={() => void analisarComIa()} disabled={analisandoIa}>Analisar com IA</Botao>
          <Botao escuro icone={RefreshCw} onClick={() => void atualizarDataJud()} disabled={disparando || sincronizando || !p.tribunal}
            className={disparando || sincronizando ? '[&_svg]:animate-spin' : ''}>
            {sincronizando ? 'Consultando…' : 'Atualizar DataJud'}
          </Botao>
        </>}
      />

      {casosLigar && !casoId && (
        <div className="space-y-2 rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-neutral-700">Ligar a qual caso?</span>
            <button type="button" onClick={() => setCasosLigar(null)} aria-label="Fechar" className="rounded-full p-1 hover:bg-black/[0.05] cursor-pointer"><X className="h-3.5 w-3.5" /></button>
          </div>
          {casosLigar.length ? (
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {casosLigar.map((k) => (
                <li key={k.id}>
                  <button type="button" onClick={() => void ligarCaso(k)} disabled={!!ocupado}
                    className="w-full rounded-xl border border-black/[0.06] bg-white px-3 py-2 text-left text-xs transition hover:border-black/25 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                    {ocupado === `caso:${k.id}` && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
                    <span className="text-neutral-500">{k.cliente_nome ? `${k.cliente_nome} · ` : ''}</span>{k.codigo ? `${k.codigo} · ` : ''}<span className="font-medium text-[#1c2026]">{k.titulo}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-neutral-500">
              {processo?.clientes.length ? 'Nenhum caso aberto para os clientes deste processo. Crie o caso em Clientes › ficha do cliente › Casos.' : 'Nenhum caso aberto no escritório. Crie o caso em Clientes › ficha do cliente › Casos.'}
            </p>
          )}
        </div>
      )}

      {aviso && <Alerta tipo="ok" onFechar={() => setAviso(null)}>{aviso}</Alerta>}
      {erro && <Alerta tipo="erro" onFechar={() => setErro(null)}>{erro}</Alerta>}
      {an.alertas.map((a) => <Alerta key={a} tipo="atencao">{a}</Alerta>)}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[13px] k-suave">
        <span className="flex items-center gap-2 text-[var(--sl-tinta)]">
          {sincronizando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span className={`h-2 w-2 rounded-full ${s.monitorado ? 'bg-[var(--sl-ok)]' : 'bg-neutral-300'}`} />}
          {sincronizando ? 'Consultando o DataJud…' : s.monitorado ? 'Monitorado' : 'Monitoramento desligado'}
        </span>
        <span>consultado {relativo(s.sincronizado_em)}</span>
        <span>·</span>
        <span><b className={`font-medium ${c.novos ? 'text-[var(--sl-tinta)]' : ''}`}>{c.novos}</b> {c.novos === 1 ? 'novo' : 'novos'}</span>
        <span><b className="font-medium text-[var(--sl-tinta)]">{c.prazos_abertos}</b> {c.prazos_abertos === 1 ? 'prazo aberto' : 'prazos abertos'}</span>
        <span><b className="font-medium text-[var(--sl-tinta)]">{c.relevantes}</b> {c.relevantes === 1 ? 'ato relevante' : 'atos relevantes'}</span>
        <span>{c.andamentos} andamentos · {c.publicacoes} {c.publicacoes === 1 ? 'publicação' : 'publicações'}</span>
        <span>última movimentação {dataBr(s.ultima_movimentacao)}</span>
      </div>

      {juridico && <CronogramaDoProcesso processoId={id} advogado={advogado} />}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        {/* linha do tempo */}
        <div className="space-y-5 xl:col-span-7">
        <section className="card-superficie space-y-4 rounded-[26px] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[#1c2026]">Linha do tempo <span className="text-sm font-normal text-neutral-400">({eventos.length})</span></h2>
            <div className="flex flex-wrap items-center gap-2">
            {c.novos > 0 && juridico && <button type="button" onClick={() => void marcarTudoVisto()} disabled={ocupado === 'tudo'} className={botaoSec}><CheckCheck className="w-3.5 h-3.5" /> Marcar tudo como visto</button>}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
              <input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(POR_PAGINA); }} placeholder="Buscar no andamento…" className="w-56 rounded-full border border-black/10 bg-[#faf9f7] py-1.5 pl-8 pr-3 text-xs focus:border-black/30 focus:outline-none" />
            </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {FILTROS.map(([f, r]) => (
              <button key={f} type="button" onClick={() => { setFiltro(f); setLimite(POR_PAGINA); }}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition cursor-pointer ${filtro === f ? 'bg-[#1c2026] text-white' : 'bg-[#f3f1ec] text-neutral-600 hover:text-[#1c2026]'}`}>{r}</button>
            ))}
          </div>

          {eventos.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-black/10 p-8 text-center text-xs text-neutral-500">
              {an.linha_do_tempo.length === 0
                ? sincronizando ? 'Consultando o DataJud… os andamentos aparecem aqui assim que chegarem.' : s.encontrado === false ? 'O DataJud ainda não tem este processo. As publicações do DJEN aparecem aqui quando chegarem.' : 'Nenhum andamento ainda. Clique em “Atualizar DataJud”.'
                : 'Nada com esse filtro.'}
            </div>
          ) : (
            <ol className="relative ml-2 space-y-3 border-l-2 border-[#eceae4] pl-5">
              {eventos.slice(0, limite).map((e) => (
                <li key={`${e.origem}-${e.id}`} id={`ev-${e.origem}-${e.id}`} className="relative rounded-2xl transition">
                  <span className={`absolute -left-[27px] top-3 h-3 w-3 rounded-full border-2 border-white ${e.nova ? 'bg-[#1c2026] ring-4 ring-black/[0.06]' : e.relevante ? 'bg-neutral-500' : 'bg-neutral-300'}`} />
                  <div className={`rounded-2xl border p-3.5 ${e.nova ? 'border-black/[0.12] bg-white shadow-[0_8px_20px_-16px_rgba(0,0,0,0.35)]' : 'border-black/[0.06] bg-white'}`}>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-semibold tabular-nums text-[#1c2026]">{dataBr(e.data)}{e.data_hora ? ` ${horaBr(e.data_hora)}` : ''}</span>
                      <span className={`rounded-full px-2 py-0.5 font-medium ${e.origem === 'djen' ? 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' : 'bg-[#f3f1ec] text-neutral-600'}`}>{e.origem === 'djen' ? 'DJEN' : 'DataJud'}</span>
                      {e.rotulo && e.relevante && <span className={`rounded-full px-2 py-0.5 font-semibold ${TOM_TIPO[e.tipo ?? ''] ?? 'bg-[#f3f1ec] text-neutral-600'}`}>{e.rotulo}</span>}
                      {e.nova && <span className="rounded-full bg-[#1c2026] px-2 py-0.5 font-semibold text-white">novo</span>}
                      {e.tem_prazo && <span className="rounded-full border border-black/10 px-2 py-0.5 font-medium text-neutral-600">com prazo</span>}
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-[#1c2026]">{e.nome}</p>
                    {!!e.complementos?.length && <ul className="mt-1 space-y-0.5 text-xs text-neutral-600">{e.complementos.map((x, i) => <li key={i}>• {x}</li>)}</ul>}
                    {e.resumo && <p className="mt-1.5 line-clamp-4 text-xs leading-relaxed text-neutral-600">{e.resumo}</p>}
                    {(e.orgao || e.grau || e.publicacao) && (
                      <p className="mt-1 text-[11px] text-neutral-400">{[e.orgao, e.grau, e.publicacao ? `publicada em ${dataBr(e.publicacao)}` : null].filter(Boolean).join(' · ')}</p>
                    )}
                    {e.prazo_sugerido && !e.tem_prazo && (
                      <p className="mt-1.5 rounded-xl bg-[#faf9f7] px-2.5 py-1.5 text-[11px] text-neutral-600">
                        Prazo sugerido: <b>{e.prazo_sugerido.dias} dias{e.prazo_sugerido.dias_uteis ? ' úteis' : ''}</b> · {e.prazo_sugerido.descricao}. <span className="text-neutral-400">{e.prazo_sugerido.base}</span>
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {advogado && e.relevante && !e.tem_prazo && (e.origem === 'djen' || e.prazo_sugerido) && (
                        <button type="button" onClick={() => void criarPrazo(e)} disabled={ocupado === `prazo:${e.origem}:${e.id}`} className={botaoSec}><CalendarPlus className="w-3.5 h-3.5" /> Criar prazo sugerido</button>
                      )}
                      {e.nova && juridico && (
                        <button type="button" onClick={() => void marcarVisto(e)} disabled={ocupado === `visto:${e.origem}:${e.id}`} className={botaoSec}><CheckCircle2 className="w-3.5 h-3.5" /> {e.origem === 'djen' ? 'Marcar lida' : 'Marcar visto'}</button>
                      )}
                      {e.link && <a href={e.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-[#1c2026] hover:underline">Ver publicação <ExternalLink className="w-3 h-3" /></a>}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {eventos.length > limite && <button type="button" onClick={() => setLimite((l) => l + POR_PAGINA)} className={`${botaoSec} w-full justify-center`}>Mostrar mais {Math.min(POR_PAGINA, eventos.length - limite)} de {eventos.length - limite}</button>}
        </section>

          <section className="card-superficie space-y-4 rounded-[26px] p-5">
          <div className="inline-flex flex-wrap rounded-full border border-black/[0.07] bg-[#faf9f7] p-1 text-xs font-medium">
            {([['capa', 'Capa e partes', juridico], ['clientes', 'Clientes', true], ['equipe', 'Equipe', juridico]] as const).filter(([, , v]) => v).map(([v, r]) => (
              <button key={v} type="button" onClick={() => setAba(v)} className={`rounded-full px-3 py-1.5 transition cursor-pointer ${aba === v ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'}`}>{r}</button>
            ))}
          </div>
          {aba === 'capa' && juridico && <SecaoCapa processoId={id} />}
          {aba === 'clientes' && processo && (
            <div className="space-y-5">
              <SecaoClientes processo={processo} clientes={clientes} sessao={sessao} onAlterado={() => void carregar()} />
              {advogado && <div className="border-t border-black/[0.06] pt-4"><SecaoResumoCliente processoId={id} /></div>}
            </div>
          )}
          {aba === 'equipe' && juridico && (
            <div className="space-y-5">
              <EquipeDoProcesso processoId={id} equipeId={processo?.equipe_id} podeAlterar={advogado} onAlterado={() => void carregar()} />
              <div className="border-t border-black/[0.06] pt-4"><SecaoEquipe processoId={id} sessao={sessao} /></div>
            </div>
          )}
        </section>
        </div>

        {/* análise e dados */}
        <aside className="space-y-5 xl:col-span-5">
          <section className="card-superficie space-y-2 rounded-[26px] p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><Clock3 className="h-4 w-4 text-neutral-500" /> Prazos do processo</h2>
            {an.prazos.length === 0 ? <p className="text-xs text-neutral-500">Nenhum prazo ligado a este processo.</p> : an.prazos.map((z) => (
              <div key={z.id} className="flex items-center justify-between gap-2 border-t border-black/[0.05] py-2 text-xs first:border-0">
                <span className={z.situacao === 'aberto' ? 'text-[#1c2026]' : 'text-neutral-400 line-through'}>{z.descricao}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className={`tabular-nums ${z.situacao === 'perdido' ? 'text-red-700' : 'text-neutral-600'}`}>{dataBr(String(z.vencimento).slice(0, 10))}{z.situacao !== 'aberto' ? ` · ${z.situacao}` : ''}</span>
                  {z.situacao === 'aberto' && advogado && (
                    <button type="button" disabled={ocupado === `cumprir:${z.id}`} onClick={() => void agir(`cumprir:${z.id}`, () => prazosApi.cumprir(z.id), 'Prazo cumprido.')}
                      className="rounded-full bg-[#17191e] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer disabled:opacity-50">Cumprir</button>
                  )}
                </span>
              </div>
            ))}
          </section>

          <section className="card-superficie space-y-3 rounded-[26px] p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><BellRing className="h-4 w-4 text-neutral-500" /> Pede atenção <span className="text-sm font-normal text-neutral-400">({an.pede_atencao.length})</span></h2>
            {an.pede_atencao.length === 0 ? (
              <p className="flex items-center gap-2 rounded-2xl bg-[#dff2ea] px-3 py-2 text-xs text-[#174f3d]"><CheckCircle2 className="h-3.5 w-3.5" /> Nada pendente identificado nos últimos 60 dias.</p>
            ) : an.pede_atencao.map((e) => (
              <button key={`${e.origem}-${e.id}`} type="button" onClick={() => irPara(e)} className="w-full rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-3 text-left transition hover:border-black/25 cursor-pointer">
                <div className="flex items-center gap-1.5 text-[11px]"><b className="tabular-nums text-[#1c2026]">{dataBr(e.data)}</b>{e.rotulo && <span className={`rounded-full px-2 py-0.5 font-semibold ${TOM_TIPO[e.tipo ?? ''] ?? 'bg-[#f3f1ec]'}`}>{e.rotulo}</span>}</div>
                <p className="mt-1 text-xs font-medium text-[#1c2026]">{e.nome}</p>
                <p className="text-[11px] text-[var(--r-acento)]">{e.motivo}</p>
              </button>
            ))}
          </section>

          <TrabalhoDoProcesso processoId={id} numeroCnj={processo?.numero_cnj ?? null} juridico={juridico} onMudou={() => { void carregar(); onAtualizarResumo?.(); }} />

          <section className="card-superficie space-y-3 rounded-[26px] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]">{an.resumo.fonte === 'ia' ? <Bot className="h-4 w-4 text-neutral-500" /> : <Sparkles className="h-4 w-4 text-neutral-500" />} Análise</h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${an.resumo.fonte === 'ia' ? 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' : 'bg-[#f3f1ec] text-neutral-600'}`}>
                {an.resumo.fonte === 'ia' ? `IA${an.resumo.provedor ? ` · ${an.resumo.provedor}` : ''}` : 'Regras do sistema'}
              </span>
            </div>
            <p className="whitespace-pre-line text-[13px] leading-relaxed text-neutral-700">{an.resumo.texto}</p>
            {an.resumo.aviso && <p className="text-[11px] text-neutral-600">{an.resumo.aviso}</p>}
            <p className="text-[11px] text-neutral-400">A análise aponta; quem decide prazo e estratégia é o advogado. Com IA, a resposta é descartada se trouxer data ou número que não esteja no processo.</p>
          </section>

          <CerebroProcesso processoId={id} />

          {advogado && <PerguntarAutos processoId={id} />}

          {juridico && <Peticionar processoId={id} advogado={advogado} />}



        </aside>
      </div>

      {modalEditar && processo && (
        <ModalEditarProcesso
          processo={processo}
          onFechar={() => setModalEditar(false)}
          onSalvo={(msg) => { setModalEditar(false); setAviso(msg); void carregar(); }}
          onArquivado={(msg) => { setModalEditar(false); onArquivado(msg); }}
        />
      )}
    </Pagina>
  );
}

function Alerta({ tipo, children, onFechar }: { tipo: 'ok' | 'erro' | 'atencao'; children: React.ReactNode; onFechar?: () => void }) {
  const tom = tipo === 'ok' ? 'bg-[#dff2ea] border-[#bde3d3] text-[#174f3d]' : tipo === 'erro' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-[#fdf6e7] border-[#f1dfb5] text-[#7a4d0e]';
  return (
    <div className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs font-medium ${tom}`}>
      <span className="flex items-start gap-2">{tipo !== 'ok' && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}{children}</span>
      {onFechar && <button type="button" onClick={onFechar} aria-label="Fechar" className="cursor-pointer"><X className="h-3.5 w-3.5" /></button>}
    </div>
  );
}
