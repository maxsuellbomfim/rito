import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRight, Briefcase, Check, Plus, Upload, X } from 'lucide-react';
import { CardMonitoramento, ModalImportar } from './ProcessoDetalhe';
import { ProcessoAberto } from './ProcessoAberto';
import { clientesApi, ErroApi, processosApi, type Cliente, type ProcessoResumo, type SessaoRito } from '../lib/api';
import { casosApi, type Caso } from '../lib/api-faturamento';

import { Avatar, Busca, Chips, dataBr, Grupo, Pagina, Pilula, Tabela, Topo, Vazio, type Coluna } from '../ui/kit';

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onAtualizarResumo?: () => void;
  onAbrirCaso?: (casoId: number) => void;
  onLancarHoras?: (casoId: number, processoId?: number | null) => void;
}

const processoDaUrl = () => Number(new URLSearchParams(window.location.search).get('processo')) || null;

export function PaginaProcessos({ sessao, buscaGlobal, onAtualizarResumo, onAbrirCaso, onLancarHoras }: Props) {
  const [aba, setAba] = useState<'todos' | 'novidades' | 'meus'>('todos');
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  // processo aberto na tela detalhada (fica na URL: ?processo=ID)
  const [abertoId, setAbertoId] = useState<number | null>(processoDaUrl);
  const [carregando, setCarregando] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Modal cadastrar CNJ
  const [modalNovo, setModalNovo] = useState(false);
  const [erroModal, setErroModal] = useState<string | null>(null); // erro do cadastro aparece dentro do modal, não atrás dele
  const [numeroCnj, setNumeroCnj] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [polo, setPolo] = useState<'ativo' | 'passivo' | 'terceiro'>('ativo');
  const [anotacoes, setAnotacoes] = useState('');
  const [salvando, setSalvando] = useState(false);
  // caso (pasta de cobrança, #58): escolhido no cadastro entre os casos abertos do cliente; depois, pelo processo aberto
  const [casoNovo, setCasoNovo] = useState('');
  const [casosDoCliente, setCasosDoCliente] = useState<Caso[]>([]);

  useEffect(() => {
    setCasoNovo('');
    setCasosDoCliente([]);
    if (!clienteId) return;
    let vivo = true;
    casosApi.listar({ cliente: Number(clienteId), situacao: 'ativo' })
      .then((r) => { if (vivo) setCasosDoCliente(r.casos); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [clienteId]);

  const [modalImportar, setModalImportar] = useState(false);
  const [buscaLocal, setBuscaLocal] = useState('');
  const [versaoMonitor, setVersaoMonitor] = useState(0);
  const juridico = sessao.permissoes.juridico;
  const advogado = sessao.permissoes.advogado;

  function abrir(id: number | null) {
    setAbertoId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('processo', String(id)); else url.searchParams.delete('processo');
    window.history.replaceState(null, '', url);
  }

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [pr, cl] = await Promise.all([
        processosApi.listar(buscaGlobal, { porEquipe: true }),
        clientesApi.listar().catch(() => ({ clientes: [] })),
      ]);
      setProcessos(pr.processos);
      setClientes(cl.clientes);
      setVersaoMonitor((v) => v + 1);
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar processos.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [buscaGlobal]);

  // a lista se atualiza sozinha enquanto houver processo sendo consultado no DataJud
  useEffect(() => {
    if (abertoId || !processos.some((p) => p.monitoramento?.sincronizando)) return;
    const t = window.setTimeout(() => void carregar(), 4000);
    return () => window.clearTimeout(t);
  }, [processos, abertoId]);

  const filtrados = useMemo(() => {
    return processos.filter((p) => {
      if (aba === 'novidades') return Number(p.movimentacoes_novas || 0) > 0;
      if (aba === 'meus') return p.responsavel?.id === sessao.usuario.id;
      return true;
    });
  }, [processos, aba, sessao.usuario.id]);

  async function cadastrarProcesso(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErroModal(null);
    try {
      const res = await processosApi.criar({
        numero_cnj: numeroCnj,
        cliente_ids: clienteId ? [Number(clienteId)] : [],
        polo,
        anotacoes: anotacoes.trim() || undefined,
      });
      // o processo já existe: se a ligação ao caso falhar, avisa e deixa ligar depois pelo processo aberto
      let avisoCaso = '';
      if (casoNovo) {
        try {
          await casosApi.ligarProcesso(Number(casoNovo), res.processo.id);
        } catch (err) {
          avisoCaso = ` Não deu para ligar ao caso: ${err instanceof ErroApi ? err.message : 'erro desconhecido'}. Use “Ligar a caso” no processo.`;
        }
      }
      setModalNovo(false);
      setNumeroCnj('');
      setAnotacoes('');
      setCasoNovo('');
      if (res.aviso) setAviso(res.aviso + avisoCaso);
      else setAviso('Processo cadastrado! Consulta inicial ao DataJud disparada em segundo plano.' + avisoCaso);
      await carregar();
      abrir(res.processo.id);
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Número CNJ inválido ou erro ao cadastrar.');
    } finally {
      setSalvando(false);
    }
  }


  if (abertoId) {
    return (
      <ProcessoAberto
        key={abertoId}
        id={abertoId}
        sessao={sessao}
        clientes={clientes}
        onVoltar={() => { abrir(null); void carregar(); }}
        onArquivado={(msg) => { abrir(null); setAviso(msg); void carregar(); }}
        onAtualizarResumo={onAtualizarResumo}
        onAbrirCaso={onAbrirCaso}
        onLancarHoras={onLancarHoras}
      />
    );
  }

  const buscaT = buscaLocal.trim().toLowerCase();
  const lista = filtrados.filter((p) => !buscaT || `${p.numero_cnj} ${p.classe || ''} ${p.tribunal || ''} ${p.clientes.map((c) => c.nome).join(' ')}`.toLowerCase().includes(buscaT)
    || p.numero_cnj.replace(/\D/g, '').includes(buscaT.replace(/\D/g, '') || '§'));

  const colProc: Coluna<ProcessoResumo>[] = [
    { id: 'cnj', titulo: 'Processo', celula: (p) => (
      <div className="min-w-0 max-w-[290px]">
        <b className="k-mono block font-medium">{p.numero_cnj}</b>
        <small className="block text-[12.5px] k-suave truncate">{[p.tribunal ? p.tribunal.toUpperCase() : null, p.classe, p.orgao_julgador].filter(Boolean).join(' · ') || 'aguardando DataJud'}</small>
      </div>
    ) },
    { id: 'cli', titulo: 'Cliente', celula: (p) => (p.clientes[0]
      ? <div className="k-celula-nome"><Avatar nome={p.clientes[0].nome} tamanho={28} /><span className="truncate max-w-[150px]">{p.clientes[0].nome}{p.clientes.length > 1 ? ` +${p.clientes.length - 1}` : ''}</span></div>
      : <span className="k-suave">—</span>) },
    { id: 'and', titulo: 'Último andamento', celula: (p) => (p.ultimo_andamento
      ? <div className="min-w-0 max-w-[210px]"><span className="block truncate text-[13px]">{p.ultimo_andamento.nome}</span><small className="k-suave text-[12px]">{dataBr(p.ultimo_andamento.data)}</small></div>
      : <span className="k-suave text-[13px]">{p.monitoramento?.sincronizando ? 'consultando…' : '—'}</span>) },
    { id: 'nov', titulo: 'Novidades', classe: 'k-num', celula: (p) => (Number(p.movimentacoes_novas || 0) ? <Pilula>{Number(p.movimentacoes_novas)} {Number(p.movimentacoes_novas) === 1 ? 'nova' : 'novas'}</Pilula> : <span className="k-suave">—</span>) },
    { id: 'prz', titulo: 'Prazos', classe: 'k-num', celula: (p) => Number(p.prazos_abertos || 0) || <span className="k-suave">0</span> },
    { id: 'resp', titulo: 'Resp.', celula: (p) => (p.responsavel ? <Avatar nome={p.responsavel.nome} tamanho={28} /> : <span className="k-suave">—</span>) },
    { id: 'abrir', titulo: '', classe: 'k-acao', celula: () => <ArrowRight className="w-4 h-4 k-suave" /> },
  ];

  return (
    <Pagina>
      <Topo
        titulo="Processos"
        acoes={<>
          {advogado && <button type="button" className="sl-btn-claro" onClick={() => setModalImportar(true)}><Upload className="w-4 h-4" /> Importar vários</button>}
          {advogado && <button type="button" className="sl-btn-escuro" onClick={() => { setErroModal(null); setModalNovo(true); }}><Plus className="w-4 h-4" /> Cadastrar processo</button>}
        </>}
      />

      {aviso && <div className="k-aviso" data-tom="ok"><Check className="w-4 h-4 mt-0.5" />{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}

      <Grupo pasta icone={Briefcase} titulo="Processos" meio={<Busca valor={buscaLocal} onChange={setBuscaLocal} placeholder="Número, classe, tribunal ou cliente" autoFocus />} extra={
        <Chips valor={aba} onChange={setAba} opcoes={[
          { id: 'todos', rotulo: 'Todos', qtd: processos.length },
          { id: 'novidades', rotulo: 'Com novidades', qtd: processos.filter((p) => Number(p.movimentacoes_novas || 0) > 0).length },
          { id: 'meus', rotulo: 'Meus', qtd: processos.filter((p) => p.responsavel?.id === sessao.usuario.id).length },
        ]} />
      }>
        {carregando && !processos.length ? <div className="k-tabela-caixa"><div className="k-vazio">Carregando processos…</div></div> : (
          <Tabela colunas={colProc} linhas={lista} chave={(p) => p.id} onLinha={(p) => abrir(p.id)} reiniciarCom={`${aba}|${buscaLocal}`} rotulo="processos" porPagina={15}
            vazio={<Vazio icone={Briefcase} titulo="Nenhum processo aqui">Cadastre pelo número CNJ: o PautaPro descobre o tribunal e acompanha o DataJud.</Vazio>} />
        )}
      </Grupo>

      {juridico && <div className="k-embutido"><CardMonitoramento atualizarEm={versaoMonitor} /></div>}

      {modalImportar && (
        <ModalImportar onFechar={() => setModalImportar(false)} onImportado={() => void carregar()} />
      )}

      {/* Modal: Cadastrar processo CNJ */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Cadastrar processo pelo CNJ</h3>
              <button
                type="button"
                onClick={() => { setModalNovo(false); setErroModal(null); }}
                className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {erroModal && (
              <div role="alert" className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{erroModal}</span>
              </div>
            )}
            <form onSubmit={cadastrarProcesso} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Número CNJ (validação automática de dígito verificador)
                </label>
                <input
                  required
                  value={numeroCnj}
                  onChange={(e) => setNumeroCnj(e.target.value)}
                  placeholder="0000000-00.0000.8.26.0100"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 font-mono text-sm focus:outline-none focus:bg-white focus:border-black/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente</label>
                  <select
                    value={clienteId}
                    onChange={(e) => setClienteId(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="">Vincular depois</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Polo do cliente</label>
                  <select
                    value={polo}
                    onChange={(e) => setPolo(e.target.value as 'ativo' | 'passivo' | 'terceiro')}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="ativo">Polo ativo (autor)</option>
                    <option value="passivo">Polo passivo (réu)</option>
                    <option value="terceiro">Terceiro</option>
                  </select>
                </div>
              </div>

              {clienteId && (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Caso (pasta de cobrança)</label>
                  {casosDoCliente.length ? (
                    <select
                      value={casoNovo}
                      onChange={(e) => setCasoNovo(e.target.value)}
                      className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                    >
                      <option value="">Ligar depois</option>
                      {casosDoCliente.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.codigo ? `${k.codigo} · ` : ''}{k.titulo}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[11px] text-neutral-500">Este cliente ainda não tem caso aberto. Crie em Clientes › ficha do cliente › Casos e ligue o processo depois.</p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Observações / parte contrária (opcional)
                </label>
                <textarea
                  rows={3}
                  value={anotacoes}
                  onChange={(e) => setAnotacoes(e.target.value)}
                  placeholder="Área, resumo do caso ou parte contrária..."
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-black/30"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalNovo(false)}
                  className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="rounded-full bg-[#1c2026] hover:bg-black text-white px-5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60"
                >
                  {salvando ? 'Validando...' : 'Cadastrar e monitorar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Pagina>
  );
}
