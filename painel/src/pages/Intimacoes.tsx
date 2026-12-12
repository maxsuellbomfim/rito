import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Bell,
  CalendarClock,
  CheckCheck,
  Copy,
  ExternalLink,
  FilePlus2,
  Loader2,
  Lock,
  RefreshCw,
  Repeat,
  Search,
  Trash2,
  UserSearch,
  X,
  Settings2,
} from 'lucide-react';
import {
  clientesApi,
  equipeApi,
  ErroApi,
  processosApi,
  type Cliente,
  type MembroEquipe,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  consultasApi,
  intimacoesApi,
  oabsApi,
  termosApi,
  type AparicaoTermo,
  type DetalheIntimacao,
  type IntimacaoResumo,
  type OabMonitorada,
  type RespostaConsultaDjen,
  type TermoMonitorado,
} from '../lib/api-intimacoes';
import { formatarDataCurta, hojeIso, somarDiasIso } from '../lib/format';

import { Botao, Busca, Paginado, Topo } from '../ui/kit';
// ---------------------------------------------------------------- estilos (mesmos das outras páginas)
const campoCls =
  'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-sm focus:outline-none focus:border-black/30';
const botaoPrimario =
  'inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-black text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed';
const botaoSecundario =
  'inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.08] hover:border-black/25 text-[#1c2026] px-3.5 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const rotuloCls = 'block text-xs font-medium text-neutral-600 mb-1';
const selo = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const quando = (v?: string | null) =>
  v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
/** só abre link http(s) (o texto vem de fonte externa) */
const linkSeguro = (url?: string | null) => (url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null);
const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

type Avisar = (msg: string | null) => void;

// ---------------------------------------------------------------- página
export function PaginaIntimacoes({ sessao, buscaGlobal }: { sessao: SessaoRito; buscaGlobal: string }) {
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const podeAdvogar = sessao.permissoes.advogado;


  if (!sessao.permissoes.juridico) {
    return (
      <div className="space-y-5">
        <Topo titulo="Intimações" />
        <div className="card-superficie rounded-[26px] p-10 text-center">
          <Lock className="w-8 h-8 mx-auto text-neutral-500 mb-2" />
          <p className="text-sm font-semibold text-[#1c2026]">Seu acesso não inclui o conteúdo jurídico</p>
          <p className="text-xs text-neutral-500 mt-1">
            Intimações trazem o texto das publicações oficiais. Peça a um advogado da equipe.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Topo
        titulo="Intimações"
        acoes={<Botao icone={Settings2} onClick={() => { sessionStorage.setItem('rito-config-aba', 'djen'); window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'configuracoes' })); }}>OABs e nomes monitorados</Botao>}
      />

      {aviso && (
        <div className="flex items-center justify-between rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer" aria-label="Fechar aviso">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span className="flex-1">{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="cursor-pointer" aria-label="Fechar erro">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <AbaIntimacoes podeAdvogar={podeAdvogar} buscaGlobal={buscaGlobal} setAviso={setAviso} setErro={setErro} />
    </div>
  );
}

function Modal({ titulo, aoFechar, children }: { titulo: string; aoFechar: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[#1c2026]">{titulo}</h3>
          <button type="button" onClick={aoFechar} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer" aria-label="Fechar">
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Vazio({ icone, titulo, texto }: { icone: ReactNode; titulo: string; texto: string }) {
  return (
    <div className="py-12 text-center">
      <div className="w-8 h-8 mx-auto text-neutral-500 mb-2 flex items-center justify-center">{icone}</div>
      <p className="text-sm font-semibold text-[#1c2026]">{titulo}</p>
      <p className="text-xs text-neutral-500 mt-1">{texto}</p>
    </div>
  );
}

// ---------------------------------------------------------------- aba: intimações
function AbaIntimacoes({
  podeAdvogar,
  buscaGlobal,
  setAviso,
  setErro,
}: {
  podeAdvogar: boolean;
  buscaGlobal: string;
  setAviso: Avisar;
  setErro: Avisar;
}) {
  const [lista, setLista] = useState<IntimacaoResumo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [soNovas, setSoNovas] = useState(true);
  const [buscaLocal, setBuscaLocal] = useState('');
  const [semProcesso, setSemProcesso] = useState(false);
  const [copias, setCopias] = useState(false);
  const [processoId, setProcessoId] = useState('');
  const [oabId, setOabId] = useState('');
  const [desde, setDesde] = useState('');
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [oabs, setOabs] = useState<OabMonitorada[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);

  const [selecionada, setSelecionada] = useState<number | null>(null);
  const [detalhe, setDetalhe] = useState<DetalheIntimacao | null>(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const [modalPrazo, setModalPrazo] = useState(false);
  const [modalCadastro, setModalCadastro] = useState(false);

  async function carregar() {
    setCarregando(true);
    try {
      const r = await intimacoesApi.listar({
        novas: soNovas,
        sem_processo: semProcesso,
        copias,
        processo: processoId ? Number(processoId) : undefined,
        oab: oabId ? Number(oabId) : undefined,
        desde: desde || undefined,
      });
      setLista(r.intimacoes);
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao carregar as intimações.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soNovas, semProcesso, copias, processoId, oabId, desde]);

  useEffect(() => {
    processosApi.listar().then((r) => setProcessos(r.processos)).catch(() => setProcessos([]));
    oabsApi.listar().then((r) => setOabs(r.oabs)).catch(() => setOabs([]));
    if (podeAdvogar) {
      equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => setEquipe([]));
      clientesApi.listar().then((r) => setClientes(r.clientes.filter((c) => c.ativo))).catch(() => setClientes([]));
    }
  }, [podeAdvogar]);

  async function abrir(id: number) {
    setSelecionada(id);
    setCarregandoDetalhe(true);
    setDetalhe(null);
    try {
      setDetalhe(await intimacoesApi.detalhe(id));
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao abrir a intimação.'));
    } finally {
      setCarregandoDetalhe(false);
    }
  }

  async function marcarLida(id: number) {
    setOcupado(true);
    try {
      await intimacoesApi.marcarLida(id);
      setAviso('Intimação marcada como lida (saiu do Radar).');
      await carregar();
      if (selecionada === id) await abrir(id);
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao marcar como lida.'));
    } finally {
      setOcupado(false);
    }
  }

  async function marcarTodas() {
    if (!window.confirm('Marcar todas as intimações novas como lidas? Elas saem do Radar.')) return;
    setOcupado(true);
    try {
      const r = await intimacoesApi.marcarLidas();
      setAviso(r.marcadas === 1 ? '1 intimação marcada como lida.' : `${r.marcadas} intimações marcadas como lidas.`);
      await carregar();
      if (selecionada) await abrir(selecionada);
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao marcar as intimações.'));
    } finally {
      setOcupado(false);
    }
  }

  const filtrada = useMemo(() => {
    const q = normalizar((buscaLocal || buscaGlobal).trim());
    if (!q) return lista;
    return lista.filter((i) =>
      normalizar(
        [i.numero_cnj, i.sigla_tribunal, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.nome_classe, i.resumo]
          .filter(Boolean)
          .join(' '),
      ).includes(q),
    );
  }, [lista, buscaGlobal, buscaLocal]);

  const novasNaLista = lista.filter((i) => i.nova).length;
  const nomeOab = (id: number | null) => {
    const o = oabs.find((x) => x.id === id);
    return o ? `OAB ${o.numero}/${o.uf}` : null;
  };

  return (
    <section className="k-grupo k-pasta space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="k-chips">
            <button type="button" className="k-chip" data-ativo={soNovas} aria-pressed={soNovas} onClick={() => setSoNovas((v) => !v)}>Só novas</button>
            <button type="button" className="k-chip" data-ativo={semProcesso} aria-pressed={semProcesso}
              onClick={() => { const v = !semProcesso; setSemProcesso(v); if (v) setProcessoId(''); }}>Sem processo cadastrado</button>
            <button type="button" className="k-chip" data-ativo={copias} aria-pressed={copias} onClick={() => setCopias((v) => !v)}
              title="O DJEN manda a mesma decisão para cada parte e às vezes republica: por padrão só aparece a mais recente.">Cópias repetidas</button>
          </div>
          <div className="k-cab-meio"><Busca valor={buscaLocal} onChange={setBuscaLocal} placeholder="Processo, tribunal, órgão ou texto" /></div>
          <div className="k-barra-fim">
            <Botao icone={RefreshCw} onClick={() => void carregar()} disabled={carregando} className={carregando ? '[&_svg]:animate-spin' : ''}>Atualizar</Botao>
            <Botao escuro icone={CheckCheck} onClick={() => void marcarTodas()} disabled={ocupado || novasNaLista === 0}>Marcar todas como lidas</Botao>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className="k-campo">
            <span>Processo</span>
            <select value={processoId} disabled={semProcesso} onChange={(e) => setProcessoId(e.target.value)} className="w-full">
              <option value="">Todos</option>
              {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}</option>)}
            </select>
          </label>
          <label className="k-campo">
            <span>OAB</span>
            <select value={oabId} onChange={(e) => setOabId(e.target.value)} className="w-full">
              <option value="">Todas</option>
              {oabs.map((o) => <option key={o.id} value={o.id}>{o.numero}/{o.uf}</option>)}
            </select>
          </label>
          <label className="k-campo">
            <span>Publicadas desde</span>
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="w-full" />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-5 rounded-[22px] bg-[var(--sl-interno)] p-3">
          <h2 className="text-[13px] font-medium k-suave px-3 pt-1 pb-2">
            {soNovas ? 'Novas' : 'Intimações'} ({filtrada.length}
            {filtrada.length !== lista.length ? ` de ${lista.length}` : ''})
          </h2>
          {carregando && lista.length === 0 ? (
            <div className="py-12 flex justify-center text-neutral-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : filtrada.length === 0 ? (
            <Vazio
              icone={<Bell className="w-8 h-8" />}
              titulo={soNovas ? 'Nenhuma intimação nova' : 'Nenhuma intimação encontrada'}
              texto="Cadastre a OAB da equipe na aba “OABs monitoradas” para receber as publicações do DJEN."
            />
          ) : (
            <ul className="space-y-0.5 max-h-[70vh] overflow-y-auto pr-1">
              <Paginado itens={filtrada} rotulo="intimações">{(visFiltrada) => visFiltrada.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    onClick={() => void abrir(i.id)}
                    className={`w-full text-left rounded-2xl px-3 py-3 transition cursor-pointer ${
                      selecionada === i.id ? 'bg-[var(--k-hover)] shadow-[0_0_0_1px_var(--sl-linha)]' : 'hover:bg-[var(--k-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {i.nova && <span className="w-2 h-2 rounded-full bg-[var(--sl-acento)]" aria-label="nova" />}
                      <span className="text-xs font-semibold text-[var(--sl-tinta)]">{i.sigla_tribunal || '—'}</span>
                      <span className="text-[11px] text-neutral-500">
                        publ. {formatarDataCurta(i.data_publicacao || i.data_disponibilizacao)}
                      </span>
                      <span className="ml-auto flex gap-1 flex-wrap">
                        {i.republicada && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-suave)]`}>
                          <Repeat className="w-3 h-3" /> republicada
                        </span>}
                        {i.copias > 0 && (
                          <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-suave)]`} title="Outras publicações com o mesmo texto">
                            <Copy className="w-3 h-3" /> +{i.copias}
                          </span>
                        )}
                        {i.principal_id && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-suave)]`}>cópia</span>}
                        {i.tem_prazo && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-ok)]`}>com prazo</span>}
                        {!i.processo_id && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-tinta)]`}>sem processo</span>}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-[var(--sl-tinta)] mt-1">
                      {[i.tipo_comunicacao, i.tipo_documento].filter(Boolean).join(' · ') || 'Comunicação'}
                      {i.numero_cnj ? <span className="text-neutral-500 font-normal"> · {i.numero_cnj}</span> : null}
                    </div>
                    <p className="text-[11px] text-neutral-500 mt-1 line-clamp-2">{i.resumo}</p>
                  </button>
                </li>
              ))}</Paginado>
            </ul>
          )}
        </section>

        <section className="lg:col-span-7 rounded-[22px] bg-[var(--sl-interno)] p-6 min-h-[300px]">
          {!selecionada ? (
            <Vazio
              icone={<Bell className="w-8 h-8" />}
              titulo="Selecione uma intimação"
              texto="O texto completo, o link oficial e o prazo sugerido aparecem aqui."
            />
          ) : carregandoDetalhe || !detalhe ? (
            <div className="py-12 flex justify-center text-neutral-400">
              {carregandoDetalhe ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
            </div>
          ) : (
            <DetalheView
              d={detalhe}
              nomeOab={nomeOab(detalhe.intimacao.oab_id)}
              podeAdvogar={podeAdvogar}
              ocupado={ocupado}
              aoMarcarLida={() => void marcarLida(detalhe.intimacao.id)}
              aoCriarPrazo={() => setModalPrazo(true)}
              aoCadastrar={() => setModalCadastro(true)}
            />
          )}
        </section>
      </div>

      {modalPrazo && detalhe && (
        <ModalPrazo
          detalhe={detalhe}
          equipe={equipe}
          aoFechar={() => setModalPrazo(false)}
          aoCriar={async (msg) => {
            setModalPrazo(false);
            setAviso(msg);
            await carregar();
            await abrir(detalhe.intimacao.id);
          }}
          setErro={setErro}
        />
      )}
      {modalCadastro && detalhe && (
        <ModalCadastrarProcesso
          detalhe={detalhe}
          clientes={clientes}
          equipe={equipe}
          aoFechar={() => setModalCadastro(false)}
          aoCadastrar={async (msg) => {
            setModalCadastro(false);
            setAviso(msg);
            processosApi.listar().then((r) => setProcessos(r.processos)).catch(() => undefined);
            await carregar();
            await abrir(detalhe.intimacao.id);
          }}
          setErro={setErro}
        />
      )}
    </section>
  );
}

function DetalheView({
  d,
  nomeOab,
  podeAdvogar,
  ocupado,
  aoMarcarLida,
  aoCriarPrazo,
  aoCadastrar,
}: {
  d: DetalheIntimacao;
  nomeOab: string | null;
  podeAdvogar: boolean;
  ocupado: boolean;
  aoMarcarLida: () => void;
  aoCriarPrazo: () => void;
  aoCadastrar: () => void;
}) {
  const i = d.intimacao;
  const link = linkSeguro(i.link);
  const destinatarios = Array.isArray(i.destinatarios) ? i.destinatarios : [];
  const advogados = Array.isArray(i.advogados) ? i.advogados : [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs text-neutral-500">
            {i.sigla_tribunal || '—'}
            {i.nome_orgao ? ` · ${i.nome_orgao}` : ''}
          </div>
          <h2 className="text-lg font-semibold text-[#1c2026]">
            {[i.tipo_comunicacao, i.tipo_documento].filter(Boolean).join(' · ') || 'Comunicação'}
          </h2>
          <div className="text-xs text-neutral-600 mt-0.5">
            {i.numero_cnj || i.numero_limpo}
            {i.nome_classe ? ` · ${i.nome_classe}` : ''}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!i.lida_em && (
            <button type="button" onClick={aoMarcarLida} disabled={ocupado} className={botaoSecundario}>
              <BadgeCheck className="w-3.5 h-3.5" />
              Marcar como lida
            </button>
          )}
          {!i.processo_id && (
            <button
              type="button"
              onClick={aoCadastrar}
              disabled={!podeAdvogar}
              title={podeAdvogar ? undefined : 'Cadastrar processo é ato de advogado.'}
              className={botaoSecundario}
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Cadastrar processo
            </button>
          )}
          {d.prazo_sugerido && (
            <button
              type="button"
              onClick={aoCriarPrazo}
              disabled={!podeAdvogar}
              title={podeAdvogar ? undefined : 'Criar prazo é ato de advogado.'}
              className={botaoPrimario}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Criar prazo
            </button>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div>
          <dt className="text-neutral-400">Disponibilizada</dt>
          <dd className="font-medium text-[#1c2026]">{formatarDataCurta(i.data_disponibilizacao)}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">Publicação</dt>
          <dd className="font-medium text-[#1c2026]">{formatarDataCurta(i.data_publicacao)}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">Situação</dt>
          <dd className="font-medium text-[#1c2026]">
            {i.cancelada ? 'Cancelada' : i.lida_em ? `Lida em ${quando(i.lida_em)}` : 'Nova'}
          </dd>
        </div>
        <div>
          <dt className="text-neutral-400">Chegou por</dt>
          <dd className="font-medium text-[#1c2026]">{nomeOab || (i.oab_id ? 'OAB' : 'Processo monitorado')}</dd>
        </div>
      </dl>

      {d.prazo_sugerido && (
        <div className="rounded-2xl bg-[#f3f1ec] border border-black/10 p-3.5 text-xs text-[#7a3a26]">
          <div className="font-semibold">
            Prazo sugerido: {d.prazo_sugerido.dias} dias {d.prazo_sugerido.dias_uteis ? 'úteis' : 'corridos'} —{' '}
            {d.prazo_sugerido.descricao}
          </div>
          <div className="mt-0.5">
            Conta da publicação ({formatarDataCurta(d.prazo_sugerido.inicio)}); começa no 1º dia útil seguinte.
            {d.prazo_sugerido.base ? ` Base: ${d.prazo_sugerido.base}.` : ''} Confira o ato.
          </div>
        </div>
      )}
      {d.prazos.length > 0 && (
        <div className="rounded-2xl bg-[#dff2ea] border border-[#bde3d3] p-3.5 text-xs text-[#174f3d] space-y-1">
          <div className="font-semibold">Prazos criados desta intimação</div>
          {d.prazos.map((z) => (
            <div key={z.id}>
              {z.descricao} · vence {formatarDataCurta(z.vencimento)} · {z.situacao}
            </div>
          ))}
        </div>
      )}

      {(destinatarios.length > 0 || advogados.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {destinatarios.length > 0 && (
            <div>
              <div className="text-neutral-400 mb-1">Destinatários</div>
              <ul className="space-y-0.5 text-[#1c2026]">
                {destinatarios.map((p, k) => (
                  <li key={k}>
                    {p.nome || '—'}
                    {p.polo ? <span className="text-neutral-500"> ({p.polo})</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {advogados.length > 0 && (
            <div>
              <div className="text-neutral-400 mb-1">Advogados</div>
              <ul className="space-y-0.5 text-[#1c2026]">
                {advogados.map((a, k) => (
                  <li key={k}>
                    {a.nome || '—'}
                    {a.numero_oab ? <span className="text-neutral-500"> · OAB {a.numero_oab}/{a.uf_oab || ''}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <div className="text-xs font-semibold text-[#1c2026]">Texto da publicação</div>
          {link && (
            <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-[#1c2026] hover:underline">
              Ver no site oficial <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
        <div className="rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-4 text-sm text-[#1c2026] whitespace-pre-wrap break-words max-h-[55vh] overflow-y-auto leading-relaxed">
          {i.texto || 'Sem texto.'}
        </div>
      </div>
    </div>
  );
}

function ModalPrazo({
  detalhe,
  equipe,
  aoFechar,
  aoCriar,
  setErro,
}: {
  detalhe: DetalheIntimacao;
  equipe: MembroEquipe[];
  aoFechar: () => void;
  aoCriar: (msg: string) => Promise<void>;
  setErro: Avisar;
}) {
  const sug = detalhe.prazo_sugerido;
  const [descricao, setDescricao] = useState(sug?.descricao ?? '');
  const [dias, setDias] = useState(String(sug?.dias ?? 15));
  const [uteis, setUteis] = useState(sug?.dias_uteis ?? true);
  const [inicio, setInicio] = useState(sug?.inicio?.slice(0, 10) ?? detalhe.intimacao.data_publicacao?.slice(0, 10) ?? '');
  const [responsavel, setResponsavel] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const n = Number(dias);
    if (!Number.isInteger(n) || n < 1 || n > 3650) {
      setErroLocal('Informe a quantidade de dias (1 a 3650).');
      return;
    }
    setSalvando(true);
    setErroLocal(null);
    try {
      const r = await intimacoesApi.criarPrazo(detalhe.intimacao.id, {
        descricao: descricao.trim() || undefined,
        dias: n,
        dias_uteis: uteis,
        inicio: inicio || undefined,
        responsavel_id: responsavel ? Number(responsavel) : undefined,
      });
      await aoCriar(`Prazo criado: vence em ${formatarDataCurta(r.prazo.vencimento)}. ${r.observacao}`);
    } catch (err) {
      const msg = mensagemDe(err, 'Erro ao criar o prazo.');
      setErroLocal(msg);
      setErro(null);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Criar prazo da intimação" aoFechar={aoFechar}>
      {sug && (
        <p className="text-xs text-neutral-500">
          Sugerido: {sug.dias} dias {sug.dias_uteis ? 'úteis' : 'corridos'}
          {sug.base ? ` (${sug.base})` : ''}. Contado a partir da publicação; o 1º dia é o dia útil seguinte.
        </p>
      )}
      <form onSubmit={enviar} className="space-y-3.5">
        <div>
          <label className={rotuloCls}>Descrição</label>
          <input value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={300} className={campoCls} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={rotuloCls}>Dias</label>
            <input type="number" min={1} max={3650} value={dias} onChange={(e) => setDias(e.target.value)} className={campoCls} />
          </div>
          <div>
            <label className={rotuloCls}>Contagem</label>
            <select value={uteis ? 'uteis' : 'corridos'} onChange={(e) => setUteis(e.target.value === 'uteis')} className={campoCls}>
              <option value="uteis">Dias úteis</option>
              <option value="corridos">Dias corridos</option>
            </select>
          </div>
          <div>
            <label className={rotuloCls}>Publicação (início)</label>
            <input type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} className={campoCls} />
          </div>
        </div>
        <div>
          <label className={rotuloCls}>Responsável</label>
          <select value={responsavel} onChange={(e) => setResponsavel(e.target.value)} className={campoCls}>
            <option value="">Padrão (responsável pelo processo ou você)</option>
            {equipe
              .filter((m) => m.papel !== 'secretaria')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nome}
                </option>
              ))}
          </select>
        </div>
        {erroLocal && (
          <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{erroLocal}</span>
          </div>
        )}
        <p className="text-[11px] text-neutral-500">Vencimento estimado pelo calendário do PautaPro: confira no tribunal.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={aoFechar} className={botaoSecundario}>
            Cancelar
          </button>
          <button type="submit" disabled={salvando} className={botaoPrimario}>
            {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarClock className="w-3.5 h-3.5" />}
            Criar prazo
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ModalCadastrarProcesso({
  detalhe,
  clientes,
  equipe,
  aoFechar,
  aoCadastrar,
  setErro,
}: {
  detalhe: DetalheIntimacao;
  clientes: Cliente[];
  equipe: MembroEquipe[];
  aoFechar: () => void;
  aoCadastrar: (msg: string) => Promise<void>;
  setErro: Avisar;
}) {
  const [clienteId, setClienteId] = useState('');
  const [polo, setPolo] = useState<'ativo' | 'passivo' | 'terceiro'>('ativo');
  const [responsavel, setResponsavel] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErroLocal(null);
    try {
      const r = await intimacoesApi.cadastrarProcesso(detalhe.intimacao.id, {
        cliente_ids: clienteId ? [Number(clienteId)] : undefined,
        polo: clienteId ? polo : undefined,
        responsavel_id: responsavel ? Number(responsavel) : undefined,
      });
      await aoCadastrar(`Processo ${r.processo.numero_cnj} cadastrado e monitorado.`);
    } catch (err) {
      setErroLocal(mensagemDe(err, 'Erro ao cadastrar o processo.'));
      setErro(null);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Cadastrar processo" aoFechar={aoFechar}>
      <p className="text-xs text-neutral-500">
        Processo {detalhe.intimacao.numero_cnj || detalhe.intimacao.numero_limpo} ainda não está no escritório. Ao cadastrar, ele
        passa a ser monitorado (DataJud e DJEN).
      </p>
      <form onSubmit={enviar} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={rotuloCls}>Cliente (opcional)</label>
            <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campoCls}>
              <option value="">Nenhum por enquanto</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={rotuloCls}>Polo do cliente</label>
            <select
              value={polo}
              disabled={!clienteId}
              onChange={(e) => setPolo(e.target.value as 'ativo' | 'passivo' | 'terceiro')}
              className={campoCls}
            >
              <option value="ativo">Ativo</option>
              <option value="passivo">Passivo</option>
              <option value="terceiro">Terceiro</option>
            </select>
          </div>
        </div>
        <div>
          <label className={rotuloCls}>Responsável</label>
          <select value={responsavel} onChange={(e) => setResponsavel(e.target.value)} className={campoCls}>
            <option value="">Você</option>
            {equipe
              .filter((m) => m.papel !== 'secretaria')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nome}
                </option>
              ))}
          </select>
        </div>
        {erroLocal && (
          <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{erroLocal}</span>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={aoFechar} className={botaoSecundario}>
            Cancelar
          </button>
          <button type="submit" disabled={salvando} className={botaoPrimario}>
            {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FilePlus2 className="w-3.5 h-3.5" />}
            Cadastrar e monitorar
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- aba: OABs monitoradas
function AbaOabs({
  sessao,
  buscaGlobal,
  setAviso,
  setErro,
}: {
  sessao: SessaoRito;
  buscaGlobal: string;
  setAviso: Avisar;
  setErro: Avisar;
}) {
  const podeAdvogar = sessao.permissoes.advogado;
  const ehDono = sessao.usuario.papel === 'dono';
  const [oabs, setOabs] = useState<OabMonitorada[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [nova, setNova] = useState(sessao.usuario.oab ?? '');
  const [usuarioId, setUsuarioId] = useState('');
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [ocupado, setOcupado] = useState<number | 'nova' | null>(null);

  async function carregar(silencioso = false) {
    if (!silencioso) setCarregando(true);
    try {
      setOabs((await oabsApi.listar()).oabs);
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao carregar as OABs.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
    if (ehDono) equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo && m.papel !== 'secretaria'))).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // enquanto alguma consulta roda em segundo plano, atualiza a lista
  const algumaConsultando = oabs.some((o) => o.consultando);
  useEffect(() => {
    if (!algumaConsultando) return;
    const t = window.setTimeout(() => void carregar(true), 8000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [algumaConsultando, oabs]);

  async function adicionar(e: FormEvent) {
    e.preventDefault();
    if (!nova.trim()) return;
    setOcupado('nova');
    setErro(null);
    try {
      const r = await oabsApi.adicionar(nova.trim(), usuarioId ? Number(usuarioId) : undefined);
      setAviso(
        `OAB ${r.oab.numero}/${r.oab.uf} monitorada.${
          r.consultando ? ' Consulta em andamento: buscando os últimos 30 dias no DJEN (as dos últimos 5 dias entram como novas).' : ''
        }`,
      );
      setNova('');
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao cadastrar a OAB.'));
    } finally {
      setOcupado(null);
    }
  }

  async function remover(o: OabMonitorada) {
    if (!window.confirm(`Parar de monitorar a OAB ${o.numero}/${o.uf}? As intimações já recebidas continuam.`)) return;
    setOcupado(o.id);
    setErro(null);
    try {
      await oabsApi.remover(o.id);
      setAviso(`OAB ${o.numero}/${o.uf} deixou de ser monitorada.`);
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao remover a OAB.'));
    } finally {
      setOcupado(null);
    }
  }

  async function consultar(o: OabMonitorada) {
    setOcupado(o.id);
    setErro(null);
    try {
      const r = await oabsApi.consultar(o.id);
      setAviso(r.mensagem || `Consulta em andamento para a OAB ${o.numero}/${o.uf}. As novas intimações aparecem em instantes.`);
      await carregar(true);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao consultar a OAB.'));
    } finally {
      setOcupado(null);
    }
  }

  const q = normalizar(buscaGlobal.trim());
  const filtradas = q
    ? oabs.filter((o) => normalizar(`${o.numero}/${o.uf} ${o.usuario_nome || ''}`).includes(q))
    : oabs;

  return (
    <div className="space-y-5">
      {podeAdvogar && (
        <section className="card-superficie rounded-[26px] p-5">
          <form onSubmit={adicionar} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[180px]">
              <label className={rotuloCls}>OAB (número/UF)</label>
              <input value={nova} onChange={(e) => setNova(e.target.value)} placeholder="123456/SP" className={campoCls} />
            </div>
            {ehDono && equipe.length > 0 && (
              <div className="min-w-[200px]">
                <label className={rotuloCls}>De quem é a inscrição</label>
                <select value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} className={campoCls}>
                  <option value="">Você</option>
                  {equipe
                    .filter((m) => m.id !== sessao.usuario.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <button type="submit" disabled={ocupado === 'nova' || !nova.trim()} className={botaoPrimario}>
              {ocupado === 'nova' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BadgeCheck className="w-3.5 h-3.5" />}
              Monitorar OAB
            </button>
            <p className="text-[11px] text-neutral-500 basis-full">
              O DJEN é consultado a cada 6 horas. A 1ª consulta busca os últimos 30 dias; só as dos últimos 5 dias entram como novas.
            </p>
          </form>
        </section>
      )}

      <section className="card-superficie rounded-[26px] p-6">
        <h2 className="text-sm font-semibold text-[#1c2026] mb-4">OABs monitoradas ({filtradas.length})</h2>
        {carregando && oabs.length === 0 ? (
          <div className="py-12 flex justify-center text-neutral-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : filtradas.length === 0 ? (
          <Vazio
            icone={<BadgeCheck className="w-8 h-8" />}
            titulo="Nenhuma OAB monitorada"
            texto={podeAdvogar ? 'Cadastre a OAB da equipe acima.' : 'Peça a um advogado para cadastrar a OAB da equipe.'}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-black/[0.06] text-[11px] uppercase tracking-wider text-neutral-400">
                  <th className="py-2.5 pr-3">OAB</th>
                  <th className="py-2.5 px-3">Advogado(a)</th>
                  <th className="py-2.5 px-3">Última consulta</th>
                  <th className="py-2.5 px-3">Novas</th>
                  <th className="py-2.5 pl-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {filtradas.map((o) => (
                  <tr key={o.id} className="hover:bg-[#faf9f7] transition align-top">
                    <td className="py-3 pr-3 font-semibold text-[#1c2026] whitespace-nowrap">
                      {o.numero}/{o.uf}
                    </td>
                    <td className="py-3 px-3 text-xs text-neutral-600">{o.usuario_nome || '—'}</td>
                    <td className="py-3 px-3 text-xs text-neutral-600">
                      {o.consultando ? (
                        <span className="inline-flex items-center gap-1 text-neutral-600">
                          <Loader2 className="w-3 h-3 animate-spin" /> Consulta em andamento
                        </span>
                      ) : (
                        quando(o.consultado_em)
                      )}
                      {o.ultimo_erro && (
                        <div className="text-[11px] text-red-700 mt-0.5 flex items-start gap-1">
                          <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {o.ultimo_erro}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs font-semibold tabular-nums">{Number(o.novas) || 0}</td>
                    <td className="py-3 pl-3">
                      {podeAdvogar ? (
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => void consultar(o)}
                            disabled={ocupado === o.id || o.consultando}
                            className={botaoSecundario}
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Consultar agora
                          </button>
                          <button
                            type="button"
                            onClick={() => void remover(o)}
                            disabled={ocupado === o.id}
                            className={botaoSecundario}
                            aria-label="Parar de monitorar"
                            title="Parar de monitorar"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="block text-right text-[11px] text-neutral-400">Só advogado altera</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- aba: consulta avulsa no DJEN (advogado)
function AbaConsulta({ buscaGlobal, setErro }: { buscaGlobal: string; setErro: Avisar }) {
  const [tipo, setTipo] = useState<'oab' | 'parte' | 'processo'>('oab');
  const [termo, setTermo] = useState('');
  const [de, setDe] = useState(somarDiasIso(hojeIso(), -90));
  const [ate, setAte] = useState(hojeIso());
  const [consultando, setConsultando] = useState(false);
  const [resultado, setResultado] = useState<RespostaConsultaDjen | null>(null);

  async function consultar(e: FormEvent) {
    e.preventDefault();
    if (!termo.trim()) return;
    setConsultando(true);
    setErro(null);
    try {
      const por =
        tipo === 'oab' ? { oab: termo.trim() } : tipo === 'parte' ? { parte: termo.trim() } : { processo: termo.trim() };
      setResultado(await consultasApi.djen(por, tipo === 'processo' ? {} : { de, ate }));
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao consultar o DJEN.'));
    } finally {
      setConsultando(false);
    }
  }

  const q = normalizar(buscaGlobal.trim());
  const processos = resultado
    ? q
      ? resultado.processos.filter((p) => normalizar(`${p.numero_cnj} ${p.tribunal || ''} ${p.ultimo_tipo || ''}`).includes(q))
      : resultado.processos
    : [];

  return (
    <div className="space-y-5">
      <section className="card-superficie rounded-[26px] p-5">
        <form onSubmit={consultar} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[150px]">
            <label className={rotuloCls}>Consultar por</label>
            <select value={tipo} onChange={(e) => setTipo(e.target.value as 'oab' | 'parte' | 'processo')} className={campoCls}>
              <option value="oab">OAB</option>
              <option value="parte">Nome da parte</option>
              <option value="processo">Número do processo</option>
            </select>
          </div>
          <div className="flex-1 min-w-[220px]">
            <label className={rotuloCls}>{tipo === 'oab' ? 'OAB' : tipo === 'parte' ? 'Nome completo' : 'Número CNJ'}</label>
            <input
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              placeholder={tipo === 'oab' ? '123456/SP' : tipo === 'parte' ? 'Nome e sobrenome' : '0000000-00.0000.0.00.0000'}
              className={campoCls}
            />
          </div>
          {tipo !== 'processo' && (
            <>
              <div className="min-w-[140px]">
                <label className={rotuloCls}>De</label>
                <input type="date" value={de} onChange={(e) => setDe(e.target.value)} className={campoCls} />
              </div>
              <div className="min-w-[140px]">
                <label className={rotuloCls}>Até</label>
                <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className={campoCls} />
              </div>
            </>
          )}
          <button type="submit" disabled={consultando || !termo.trim()} className={botaoPrimario}>
            {consultando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            Consultar
          </button>
          <p className="text-[11px] text-neutral-500 basis-full">
            Consulta direta na API pública do DJEN (CNJ), período de até 366 dias. Fica registrada (quem, o quê, quando). Pode
            demorar: o DJEN limita as consultas.
          </p>
        </form>
      </section>

      {resultado && (
        <section className="card-superficie rounded-[26px] p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c2026]">
              {resultado.processos.length} processo(s) · {resultado.consulta.termo}
              {resultado.consulta.de
                ? ` · ${formatarDataCurta(resultado.consulta.de)} a ${formatarDataCurta(resultado.consulta.ate)}`
                : ''}
            </h2>
            <span className="text-[11px] text-neutral-500">Fonte: {resultado.consulta.fonte}</span>
          </div>
          {!resultado.consulta.completo && (
            <div className="rounded-2xl bg-[#f3f1ec] text-neutral-600 px-3.5 py-2.5 text-xs">
              Muitas publicações: o resultado pode estar incompleto. Reduza o período.
            </div>
          )}
          {resultado.aviso && (
            <div className="rounded-2xl bg-[#f3f1ec] text-neutral-600 px-3.5 py-2.5 text-xs">{resultado.aviso}</div>
          )}
          {processos.length === 0 ? (
            <Vazio icone={<Search className="w-8 h-8" />} titulo="Nenhuma publicação encontrada" texto="Tente outro período ou termo." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-black/[0.06] text-[11px] uppercase tracking-wider text-neutral-400">
                    <th className="py-2.5 pr-3">Processo</th>
                    <th className="py-2.5 px-3">Tribunal</th>
                    <th className="py-2.5 px-3">Publicações</th>
                    <th className="py-2.5 px-3">Período</th>
                    <th className="py-2.5 px-3">Último ato</th>
                    {resultado.consulta.tipo === 'parte' && <th className="py-2.5 px-3">Polo</th>}
                    <th className="py-2.5 pl-3">No escritório</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {processos.map((p) => (
                    <tr key={p.numero_cnj} className="hover:bg-[#faf9f7] transition">
                      <td className="py-3 pr-3 font-medium text-[#1c2026] whitespace-nowrap">{p.numero_cnj}</td>
                      <td className="py-3 px-3 text-xs text-neutral-600">{p.tribunal || '—'}</td>
                      <td className="py-3 px-3 text-xs tabular-nums">{p.publicacoes}</td>
                      <td className="py-3 px-3 text-xs text-neutral-600 whitespace-nowrap">
                        {formatarDataCurta(p.primeira_publicacao)} – {formatarDataCurta(p.ultima_publicacao)}
                      </td>
                      <td className="py-3 px-3 text-xs text-neutral-600">{p.ultimo_tipo || '—'}</td>
                      {resultado.consulta.tipo === 'parte' && (
                        <td className="py-3 px-3 text-xs text-neutral-600">{p.polo || '—'}</td>
                      )}
                      <td className="py-3 pl-3">
                        {p.processo_id ? (
                          <span className={`${selo} bg-[#dff2ea] text-[#174f3d]`}>Cadastrado</span>
                        ) : (
                          <span className={`${selo} bg-[#f3f1ec] text-neutral-600`}>Não</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- aba: nomes de cliente monitorados
function AbaTermos({
  podeAdvogar,
  buscaGlobal,
  setAviso,
  setErro,
}: {
  podeAdvogar: boolean;
  buscaGlobal: string;
  setAviso: Avisar;
  setErro: Avisar;
}) {
  const [termos, setTermos] = useState<TermoMonitorado[]>([]);
  const [aparicoes, setAparicoes] = useState<AparicaoTermo[]>([]);
  const [soNovas, setSoNovas] = useState(true);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteId, setClienteId] = useState('');
  const [termo, setTermo] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState<string | null>(null);

  async function carregar(silencioso = false) {
    if (!silencioso) setCarregando(true);
    try {
      const [t, a] = await Promise.all([termosApi.listar(), termosApi.aparicoes(soNovas)]);
      setTermos(t.termos);
      setAparicoes(a.aparicoes);
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao carregar os nomes monitorados.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soNovas]);

  useEffect(() => {
    if (podeAdvogar) clientesApi.listar().then((r) => setClientes(r.clientes.filter((c) => c.ativo))).catch(() => undefined);
  }, [podeAdvogar]);

  const algumConsultando = termos.some((t) => t.consultando);
  useEffect(() => {
    if (!algumConsultando) return;
    const t = window.setTimeout(() => void carregar(true), 8000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [algumConsultando, termos]);

  async function executar(chave: string, fn: () => Promise<string>) {
    setOcupado(chave);
    setErro(null);
    try {
      setAviso(await fn());
      await carregar(true);
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível concluir a ação.'));
    } finally {
      setOcupado(null);
    }
  }

  function adicionar(e: FormEvent) {
    e.preventDefault();
    if (!clienteId) return;
    void executar('novo', async () => {
      const r = await termosApi.adicionar(Number(clienteId), termo.trim() || undefined);
      setClienteId('');
      setTermo('');
      return `Monitorando “${r.termo.termo}”.${r.consultando ? ' Consulta em andamento no DJEN.' : ''}`;
    });
  }

  const clienteSel = clientes.find((c) => String(c.id) === clienteId);
  const q = normalizar(buscaGlobal.trim());
  const termosF = q ? termos.filter((t) => normalizar(`${t.termo} ${t.cliente_nome}`).includes(q)) : termos;
  const aparicoesF = q
    ? aparicoes.filter((a) => normalizar(`${a.termo} ${a.cliente_nome} ${a.numero_cnj || a.numero_limpo} ${a.sigla_tribunal || ''}`).includes(q))
    : aparicoes;

  return (
    <div className="space-y-5">
      {podeAdvogar && (
        <section className="card-superficie rounded-[26px] p-5">
          <form onSubmit={adicionar} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px]">
              <label className={rotuloCls}>Cliente</label>
              <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campoCls}>
                <option value="">Selecione</option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 min-w-[220px]">
              <label className={rotuloCls}>Nome como sai nas publicações (opcional)</label>
              <input
                value={termo}
                onChange={(e) => setTermo(e.target.value)}
                maxLength={150}
                placeholder={clienteSel ? clienteSel.nome : 'Padrão: o nome do cliente'}
                className={campoCls}
              />
            </div>
            <button type="submit" disabled={!clienteId || ocupado === 'novo'} className={botaoPrimario}>
              {ocupado === 'novo' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserSearch className="w-3.5 h-3.5" />}
              Monitorar nome
            </button>
            <p className="text-[11px] text-neutral-500 basis-full">
              Avisa quando o cliente aparece numa publicação de processo que o escritório ainda não tem. Nome completo (nome e
              sobrenome). Consulta o DJEN a cada 12 horas; o texto da publicação não é guardado.
            </p>
          </form>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 card-superficie rounded-[26px] p-6">
          <h2 className="text-sm font-semibold text-[#1c2026] mb-4">Nomes monitorados ({termosF.length})</h2>
          {carregando && termos.length === 0 ? (
            <div className="py-12 flex justify-center text-neutral-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : termosF.length === 0 ? (
            <Vazio icone={<UserSearch className="w-8 h-8" />} titulo="Nenhum nome monitorado" texto="Monitore o nome de um cliente cadastrado." />
          ) : (
            <ul className="divide-y divide-black/[0.05]">
              {termosF.map((t) => (
                <li key={t.id} className="py-3 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[#1c2026] truncate">{t.termo}</div>
                    <div className="text-[11px] text-neutral-500">
                      Cliente: {t.cliente_nome} ·{' '}
                      {t.consultando ? (
                        <span className="text-neutral-600">consulta em andamento</span>
                      ) : (
                        `consultado ${quando(t.consultado_em)}`
                      )}
                      {t.novas > 0 ? ` · ${t.novas} nova(s)` : ''}
                    </div>
                    {t.ultimo_erro && <div className="text-[11px] text-red-700 mt-0.5">{t.ultimo_erro}</div>}
                  </div>
                  {podeAdvogar && (
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        title="Consultar agora"
                        aria-label="Consultar agora"
                        disabled={ocupado === `t${t.id}` || t.consultando}
                        onClick={() =>
                          void executar(`t${t.id}`, async () => {
                            await termosApi.consultar(t.id);
                            return `Consulta em andamento para “${t.termo}”.`;
                          })
                        }
                        className={botaoSecundario}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Parar de monitorar"
                        aria-label="Parar de monitorar"
                        disabled={ocupado === `t${t.id}`}
                        onClick={() => {
                          if (!window.confirm(`Parar de monitorar “${t.termo}”?`)) return;
                          void executar(`t${t.id}`, async () => {
                            await termosApi.remover(t.id);
                            return `“${t.termo}” deixou de ser monitorado.`;
                          });
                        }}
                        className={botaoSecundario}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:col-span-7 card-superficie rounded-[26px] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-semibold text-[#1c2026]">Onde o nome apareceu ({aparicoesF.length})</h2>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 cursor-pointer">
              <input type="checkbox" checked={soNovas} onChange={(e) => setSoNovas(e.target.checked)} className="accent-[#1c2026]" />
              Só novas (processo não cadastrado)
            </label>
          </div>
          {aparicoesF.length === 0 ? (
            <Vazio
              icone={<Bell className="w-8 h-8" />}
              titulo="Nenhuma aparição"
              texto="Quando um cliente aparecer numa publicação de processo novo, ele surge aqui e no Radar."
            />
          ) : (
            <ul className="space-y-2">
              {aparicoesF.map((a) => {
                const passivo = a.polo === 'P';
                return (
                  <li key={a.id} className="rounded-2xl border border-black/[0.06] bg-white p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#1c2026]">
                          {a.cliente_nome}
                          {a.polo && (
                            <span className={`${selo} ml-2 ${passivo ? 'bg-red-100 text-red-700' : 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]'}`}>
                              polo {passivo ? 'passivo' : a.polo === 'A' ? 'ativo' : a.polo}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-neutral-600 mt-0.5">
                          {a.numero_cnj || a.numero_limpo} · {a.sigla_tribunal || '—'}
                          {a.tipo_documento ? ` · ${a.tipo_documento}` : ''}
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">
                          {a.publicacoes} publicação(ões) · {formatarDataCurta(a.primeira_data)} a {formatarDataCurta(a.ultima_data)} · como “
                          {a.termo}”
                        </div>
                      </div>
                      <div className="flex gap-2 items-center">
                        {a.processo_id ? (
                          <span className={`${selo} bg-[#dff2ea] text-[#174f3d]`}>Processo cadastrado</span>
                        ) : a.vista_em ? (
                          <span className={`${selo} bg-[#f3f1ec] text-neutral-600`}>Ignorada</span>
                        ) : podeAdvogar ? (
                          <>
                            <button
                              type="button"
                              disabled={ocupado === `a${a.id}`}
                              onClick={() =>
                                void executar(`a${a.id}`, async () => {
                                  await termosApi.ignorarAparicao(a.id);
                                  return 'Aparição ignorada (saiu do Radar).';
                                })
                              }
                              className={botaoSecundario}
                            >
                              Ignorar
                            </button>
                            <button
                              type="button"
                              disabled={ocupado === `a${a.id}`}
                              onClick={() =>
                                void executar(`a${a.id}`, async () => {
                                  const r = await termosApi.cadastrarAparicao(a.id);
                                  return r.novo
                                    ? `Processo cadastrado e monitorado, ligado a ${a.cliente_nome} (polo ${passivo ? 'passivo' : 'ativo'}).`
                                    : `O processo já estava cadastrado; ${a.cliente_nome} foi ligado a ele.`;
                                })
                              }
                              className={botaoPrimario}
                            >
                              <FilePlus2 className="w-3.5 h-3.5" />
                              Cadastrar processo
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-neutral-400">Só advogado cadastra</span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** OABs monitoradas, nomes monitorados e consulta avulsa no DJEN: ficam nas Configurações. */
export function ConfigIntimacoes({ sessao }: { sessao: SessaoRito }) {
  const [aba, setAba] = useState<'oabs' | 'termos' | 'consulta'>('oabs');
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const podeAdvogar = sessao.permissoes.advogado;
  return (
    <div className="space-y-4">
      <nav className="k-abas" aria-label="Intimações">
        <button type="button" data-ativo={aba === 'oabs'} onClick={() => setAba('oabs')}>OABs monitoradas</button>
        <button type="button" data-ativo={aba === 'termos'} onClick={() => setAba('termos')}>Nomes monitorados</button>
        {podeAdvogar && <button type="button" data-ativo={aba === 'consulta'} onClick={() => setAba('consulta')}>Consulta no DJEN</button>}
      </nav>
      {aviso && <div className="k-aviso" data-tom="ok">{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente">{erro}</div>}
      {aba === 'oabs' && <AbaOabs sessao={sessao} buscaGlobal="" setAviso={setAviso} setErro={setErro} />}
      {aba === 'termos' && <AbaTermos podeAdvogar={podeAdvogar} buscaGlobal="" setAviso={setAviso} setErro={setErro} />}
      {aba === 'consulta' && podeAdvogar && <AbaConsulta buscaGlobal="" setErro={setErro} />}
    </div>
  );
}
