// Jurisprudência do escritório: o acervo de sentenças, acórdãos e decisões dos processos do escritório (e as que o
// advogado enviar), com busca, filtros e pergunta à IA citando a decisão e a página. API em api/src/acervo.js.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BookMarked, Download, FileUp, Loader2, MessageSquareQuote, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import {
  acervoApi, ROTULO_RESULTADO, ROTULO_TIPO, type Decisao, type Resultado, type TipoAto, type TrechoAcervo,
} from '../lib/api-acervo';
import { arquivoEmBase64 } from '../lib/api-pje';
import { ComCitacoes } from '../components/PerguntarAutos';

import { Botao, Migalha, Paginado, Topo } from '../ui/kit';
const CLASSE_INPUT = 'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2 text-sm';
const BOTAO = 'inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-default';
const PRIMARIO = `${BOTAO} bg-[#1c2026] hover:bg-black text-white`;
const SECUNDARIO = `${BOTAO} bg-white border border-black/[0.08] hover:border-black/25 text-[#1c2026]`;
const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);
const dataBr = (iso?: string | null) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '');
const TOM_RESULTADO: Record<string, string> = {
  procedente: 'bg-[#dff2ea] text-[#174f3d]', provido: 'bg-[#dff2ea] text-[#174f3d]',
  parcialmente_procedente: 'bg-[#f3f1ec] text-[#8a5a00]', parcialmente_provido: 'bg-[#f3f1ec] text-[#8a5a00]',
  improcedente: 'bg-red-50 text-red-800', nao_provido: 'bg-red-50 text-red-800',
};

function Selo({ children, tom = 'bg-[#f3f1ec] text-neutral-600' }: { children: ReactNode; tom?: string }) {
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${tom}`}>{children}</span>;
}

function MetaDecisao({ d }: { d: Pick<Decisao, 'tipo' | 'resultado' | 'tribunal' | 'data' | 'numero_cnj'> }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500">
      <Selo tom="bg-[#1c2026] text-white">{ROTULO_TIPO[d.tipo]}</Selo>
      {d.resultado && <Selo tom={TOM_RESULTADO[d.resultado]}>{ROTULO_RESULTADO[d.resultado]}</Selo>}
      {d.tribunal && <span className="uppercase">{d.tribunal}</span>}
      {d.data && <span>· {dataBr(d.data)}</span>}
      {d.numero_cnj && <span>· {d.numero_cnj}</span>}
    </div>
  );
}

export function PaginaJurisprudencia({ sessao }: { sessao: SessaoRito }) {
  const advogado = sessao.permissoes.advogado;
  const [q, setQ] = useState('');
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState('');
  const [resultado, setResultado] = useState('');
  const [tribunal, setTribunal] = useState('');
  const [tema, setTema] = useState('');
  const [dados, setDados] = useState<Awaited<ReturnType<typeof acervoApi.listar>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [aberta, setAberta] = useState<number | null>(null);
  const [adicionando, setAdicionando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setDados(await acervoApi.listar({ q: busca, tipo, resultado, tribunal, tema }));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível carregar o acervo.'));
    }
  }, [busca, tipo, resultado, tribunal, tema]);
  useEffect(() => { void carregar(); }, [carregar]);

  const tribunais = [...new Set((dados?.facetas || []).map((f) => f.tribunal).filter(Boolean) as string[])].sort();

  return (
    <div className="space-y-4">
      <Topo
        linha={<><Migalha para="processos" rotulo="Processos" />{dados && <span>· {dados.total === 1 ? '1 decisão' : `${dados.total} decisões`} no acervo · {dados.dos_processos} dos processos do escritório</span>}</>}
        titulo="Jurisprudência"
        sub="Sentenças, acórdãos e decisões guardados com o texto, para buscar e perguntar à IA quando precisar."
        acoes={advogado ? <Botao icone={Plus} onClick={() => setAdicionando(true)}>Adicionar decisão</Botao> : undefined}
      />

      {erro && <Faixa tipo="erro" texto={erro} onFechar={() => setErro(null)} />}
      {aviso && <Faixa tipo="ok" texto={aviso} onFechar={() => setAviso(null)} />}

      {advogado && <Importar onFim={() => void carregar()} />}

      <PerguntarAcervo filtros={{ tipo, resultado, tribunal, tema }} onAbrir={setAberta} />

      <section className="card-superficie space-y-3 rounded-[26px] p-5">
        <form onSubmit={(e) => { e.preventDefault(); setBusca(q.trim()); }} className="flex flex-wrap gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-neutral-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar no texto das decisões (ex.: negativação indevida dano moral)" className={`${CLASSE_INPUT} pl-9`} />
          </div>
          <select value={tipo} onChange={(e) => setTipo(e.target.value)} className="rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs">
            <option value="">Todos os tipos</option>
            {(Object.keys(ROTULO_TIPO) as TipoAto[]).map((t) => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
          </select>
          <select value={resultado} onChange={(e) => setResultado(e.target.value)} className="rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs">
            <option value="">Qualquer resultado</option>
            {(Object.keys(ROTULO_RESULTADO) as Resultado[]).map((r) => <option key={r} value={r}>{ROTULO_RESULTADO[r]}</option>)}
          </select>
          <select value={tribunal} onChange={(e) => setTribunal(e.target.value)} className="rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs">
            <option value="">Todos os tribunais</option>
            {tribunais.map((t) => <option key={t} value={t}>{t.toUpperCase()}</option>)}
          </select>
          <button type="submit" className={`${BOTAO} bg-[#1c2026] text-white`}><Search className="h-3.5 w-3.5" /> Buscar</button>
        </form>
        {tema && (
          <p className="text-xs text-neutral-600">Tema: <Selo>{tema}</Selo> <button type="button" onClick={() => setTema('')} className="ml-1 text-[11px] text-neutral-500 underline cursor-pointer">limpar</button></p>
        )}

        {!dados ? (
          <p className="flex items-center gap-1.5 text-xs text-neutral-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando…</p>
        ) : dados.decisoes.length === 0 ? (
          <p className="text-xs text-neutral-500">
            {dados.total === 0
              ? 'O acervo ainda está vazio. Importe as decisões dos seus processos ou adicione uma decisão.'
              : 'Nenhuma decisão com esses filtros.'}
          </p>
        ) : (
          <ul className="space-y-2">
            <Paginado itens={dados.decisoes} rotulo="decisões">{(visDadosdecisoes) => visDadosdecisoes.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => setAberta(d.id)} className="w-full rounded-2xl border border-black/[0.06] bg-white p-3.5 text-left transition hover:border-black/25 cursor-pointer">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-sm font-medium text-[#1c2026]">{d.titulo}</span>
                    <span className="shrink-0 text-[10px] text-neutral-400">{d.paginas} pág.</span>
                  </div>
                  <MetaDecisao d={d} />
                  {(d.destaque || d.ementa) && (
                    <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-neutral-600">{d.destaque || d.ementa}</p>
                  )}
                  {d.temas.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {d.temas.slice(0, 5).map((t) => (
                        <span key={t} role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); setTema(t); }}
                          className="rounded-full bg-[var(--r-sup-3)] px-2 py-0.5 text-[10px] text-[var(--r-tinta)] hover:bg-[#e4e4e8]">{t}</span>
                      ))}
                    </div>
                  )}
                </button>
              </li>
            ))}</Paginado>
          </ul>
        )}
      </section>

      {aberta !== null && (
        <DetalheDecisao id={aberta} sessao={sessao} onFechar={() => setAberta(null)}
          onMudou={() => void carregar()} onRemovida={() => { setAberta(null); setAviso('Decisão retirada do acervo.'); void carregar(); }} />
      )}
      {adicionando && (
        <AdicionarDecisao onFechar={() => setAdicionando(false)}
          onSalvo={(d, nova) => { setAdicionando(false); setAviso(nova ? 'Decisão adicionada ao acervo.' : 'Esta decisão já estava no acervo.'); setAberta(d.id); void carregar(); }} />
      )}
    </div>
  );
}

function Faixa({ tipo, texto, onFechar }: { tipo: 'erro' | 'ok'; texto: string; onFechar: () => void }) {
  return (
    <div className={`flex items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-xs ${tipo === 'erro' ? 'border border-red-200 bg-red-50 text-red-800' : 'bg-[#dff2ea] text-[#174f3d]'}`}>
      <span>{texto}</span>
      <button type="button" onClick={onFechar} className="cursor-pointer"><X className="h-3.5 w-3.5" /></button>
    </div>
  );
}

// ---------- importar dos processos (chama a API em lotes até acabar) ----------
function Importar({ onFim }: { onFim: () => void }) {
  const [rodando, setRodando] = useState(false);
  const [placar, setPlacar] = useState<{ importadas: number; ja_tinha: number; erros: Array<{ documento: string | null; erro: string }>; restantes: number; sem_lista: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const parar = useRef(false);

  async function importar() {
    setRodando(true);
    setErro(null);
    parar.current = false;
    let ignorar: string[] = [];
    const total = { importadas: 0, ja_tinha: 0, erros: [] as Array<{ documento: string | null; erro: string }>, restantes: 0, sem_lista: 0 };
    try {
      let restantesAntes = Infinity;
      for (let volta = 0; volta < 200 && !parar.current; volta++) {
        const r = await acervoApi.importar(ignorar, 5);
        ignorar = r.ignorar;
        total.importadas += r.importadas;
        total.ja_tinha += r.ja_tinha;
        total.erros.push(...r.erros);
        total.restantes = r.restantes;
        total.sem_lista = r.sem_lista;
        setPlacar({ ...total, erros: [...total.erros] });
        // para quando acabou ou quando a volta não andou (nada novo e a fila não diminuiu): senão repetiria as mesmas
        // chamadas ao PJe até o limite de voltas
        if (!r.restantes || (!r.importadas && r.restantes >= restantesAntes)) break;
        restantesAntes = r.restantes;
      }
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível importar.'));
    } finally {
      setRodando(false);
      onFim();
    }
  }

  return (
    <section className="card-superficie space-y-2.5 rounded-[26px] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><Download className="h-4 w-4 text-neutral-500" /> Importar dos meus processos</h2>
          <p className="mt-0.5 max-w-2xl text-xs text-neutral-500">
            Baixa pelo MNI, com a sua credencial do PJe, as sentenças, acórdãos e decisões que ainda não estão no acervo. Petições,
            documentos das partes e processos em sigilo ficam de fora; CPF e CNPJ são mascarados.
          </p>
        </div>
        {rodando
          ? <button type="button" onClick={() => { parar.current = true; }} className={SECUNDARIO}><Loader2 className="h-3.5 w-3.5 animate-spin" /> Parar</button>
          : <button type="button" onClick={() => void importar()} className={PRIMARIO}><Download className="h-3.5 w-3.5" /> Importar decisões</button>}
      </div>
      {erro && <p className="text-xs text-red-700">{erro}</p>}
      {placar && (
        <div className="space-y-1 rounded-2xl bg-[#faf9f7] px-3.5 py-2.5 text-xs text-neutral-700">
          <p>
            <b>{placar.importadas}</b> importada(s){placar.ja_tinha ? ` · ${placar.ja_tinha} já estavam` : ''}{placar.erros.length ? ` · ${placar.erros.length} com erro` : ''}
            {rodando ? ` · faltam ${placar.restantes}` : placar.restantes ? ` · ${placar.restantes} ficaram para depois` : ' · nada mais a importar'}
          </p>
          {placar.sem_lista > 0 && (
            <p className="text-[11px] text-[#8a5a00]">{placar.sem_lista} processo(s) ainda sem a lista de documentos: rode a coleta em Configurações › Tribunais (PJe) e importe de novo.</p>
          )}
          {placar.erros.slice(0, 5).map((e, i) => <p key={i} className="text-[11px] text-red-700">{e.documento || 'Documento'}: {e.erro}</p>)}
        </div>
      )}
    </section>
  );
}

// ---------- perguntar ao acervo ----------
function PerguntarAcervo({ filtros, onAbrir }: { filtros: { tipo: string; resultado: string; tribunal: string; tema: string }; onAbrir: (id: number) => void }) {
  const [pergunta, setPergunta] = useState('');
  const [lendo, setLendo] = useState(false);
  const [res, setRes] = useState<Awaited<ReturnType<typeof acervoApi.perguntar>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [destaque, setDestaque] = useState<number | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (pergunta.trim().length < 5 || lendo) return;
    setLendo(true);
    setErro(null);
    setRes(null);
    setDestaque(null);
    try {
      setRes(await acervoApi.perguntar(pergunta.trim(), filtros));
    } catch (err) {
      setErro(mensagem(err, 'Não foi possível consultar o acervo.'));
    } finally {
      setLendo(false);
    }
  }
  const citar = (n: number) => {
    setDestaque(n);
    document.getElementById(`trecho-acervo-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  return (
    <section className="card-superficie space-y-3 rounded-[26px] p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><MessageSquareQuote className="h-4 w-4 text-neutral-500" /> Perguntar ao acervo</h2>
      <form onSubmit={(e) => void enviar(e)} className="flex gap-2">
        <input value={pergunta} onChange={(e) => setPergunta(e.target.value)} maxLength={600}
          placeholder='Ex.: "já ganhamos dano moral por negativação indevida? Qual valor?"' className={`flex-1 ${CLASSE_INPUT}`} />
        <button type="submit" disabled={lendo || pergunta.trim().length < 5} className={`${BOTAO} bg-[#1c2026] text-white`}>
          {lendo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} {lendo ? 'Lendo…' : 'Perguntar'}
        </button>
      </form>
      {erro && <p className="text-xs text-red-700">{erro}</p>}
      {res && (
        <div className="space-y-2.5">
          {res.resposta && (
            <div className="space-y-1 rounded-2xl border border-[var(--r-borda-forte)] bg-[var(--r-sup-3)] p-3">
              <ComCitacoes texto={res.resposta} onCitar={citar} />
              {res.provedor && <p className="text-[10px] text-[var(--r-tinta)]">IA · {res.provedor}</p>}
            </div>
          )}
          {res.aviso && <p className="text-[11px] text-neutral-600">{res.aviso}</p>}
          {res.trechos.map((t: TrechoAcervo) => (
            <details key={t.n} id={`trecho-acervo-${t.n}`} open={destaque === t.n}
              className={`rounded-xl border px-3 py-2 text-xs ${destaque === t.n ? 'border-[var(--r-borda-forte)] bg-white' : 'border-black/[0.06] bg-[#faf9f7]'}`}>
              <summary className="cursor-pointer text-[#1c2026]">
                <b className="text-[var(--r-tinta)]">[{t.n}]</b> {t.titulo}{t.numero_cnj ? ` · ${t.numero_cnj}` : ''}{t.tribunal ? ` · ${t.tribunal.toUpperCase()}` : ''}{t.data ? ` · ${dataBr(t.data)}` : ''} · pág. {t.pagina}
                {t.resultado && <> · <Selo tom={TOM_RESULTADO[t.resultado]}>{ROTULO_RESULTADO[t.resultado]}</Selo></>}
              </summary>
              <p className="mt-1.5 whitespace-pre-line text-[12px] leading-relaxed text-neutral-700">{t.texto}</p>
              <button type="button" onClick={() => onAbrir(t.decisao_id)} className="mt-1.5 text-[11px] text-[var(--r-tinta)] underline cursor-pointer">Abrir a decisão inteira</button>
            </details>
          ))}
        </div>
      )}
      <p className="text-[10px] text-neutral-400">
        À IA do escritório vão só os trechos que respondem à pergunta; resposta sem citação ou com número que não está nas decisões é descartada.
        Confira sempre na decisão.
      </p>
    </section>
  );
}

// ---------- decisão aberta ----------
function DetalheDecisao({ id, sessao, onFechar, onMudou, onRemovida }: { id: number; sessao: SessaoRito; onFechar: () => void; onMudou: () => void; onRemovida: () => void }) {
  const [d, setD] = useState<(Decisao & { paginas_texto: string[] }) | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [notas, setNotas] = useState('');
  const [temas, setTemas] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const advogado = sessao.permissoes.advogado;

  useEffect(() => {
    acervoApi.abrir(id).then((r) => { setD(r.decisao); setNotas(r.decisao.notas || ''); setTemas(r.decisao.temas.join(', ')); })
      .catch((e) => setErro(mensagem(e, 'Não foi possível abrir a decisão.')));
  }, [id]);

  async function salvar(mud: Parameters<typeof acervoApi.editar>[1], msg = 'Salvo.') {
    if (!d) return;
    setOcupado(true);
    try {
      const r = await acervoApi.editar(d.id, mud);
      setD({ ...d, ...r.decisao });
      setAviso(msg);
      onMudou();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível salvar.'));
    } finally {
      setOcupado(false);
    }
  }
  async function ementaIa() {
    if (!d) return;
    setOcupado(true);
    setAviso(null);
    try {
      const r = await acervoApi.ementaIa(d.id);
      setD({ ...d, ...r.decisao });
      setAviso(r.aviso || 'Ementa escrita pela IA. Confira com a decisão.');
      onMudou();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível gerar a ementa.'));
    } finally {
      setOcupado(false);
    }
  }
  async function remover() {
    if (!d || !window.confirm('Tirar esta decisão do acervo? O texto guardado é apagado.')) return;
    try {
      await acervoApi.remover(d.id);
      onRemovida();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível tirar do acervo.'));
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onFechar}>
      <aside className="h-full w-full max-w-2xl space-y-4 overflow-y-auto bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold text-[#1c2026]">{d?.titulo || 'Decisão'}</h2>
          <button type="button" onClick={onFechar} className="rounded-full p-1 hover:bg-neutral-100 cursor-pointer"><X className="h-4 w-4" /></button>
        </div>
        {erro && <p className="text-xs text-red-700">{erro}</p>}
        {aviso && <p className="text-xs text-[#174f3d]">{aviso}</p>}
        {!d ? <Loader2 className="h-4 w-4 animate-spin text-neutral-400" /> : (
          <>
            <MetaDecisao d={d} />
            {d.orgao && <p className="text-[11px] text-neutral-500">{d.orgao}</p>}

            <div className="space-y-1 rounded-2xl bg-[#faf9f7] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-neutral-500">
                  Ementa{d.ementa_fonte === 'documento' ? ' (do acórdão)' : d.ementa_fonte === 'dispositivo' ? ' (dispositivo da decisão)' : d.ementa_fonte === 'ia' ? ' (escrita pela IA)' : ''}
                </span>
                {advogado && <button type="button" disabled={ocupado} onClick={() => void ementaIa()} className="text-[11px] text-[var(--r-tinta)] underline cursor-pointer disabled:opacity-50">Gerar ementa com IA</button>}
              </div>
              <p className="whitespace-pre-line text-[13px] leading-relaxed text-neutral-800">{d.ementa || 'Sem ementa.'}</p>
            </div>

            {advogado && (
              <div className="grid gap-3 md:grid-cols-2">
                <label className="space-y-1">
                  <span className="block text-[11px] font-medium text-neutral-500">Resultado</span>
                  <select value={d.resultado || ''} disabled={ocupado} onChange={(e) => void salvar({ resultado: (e.target.value || null) as Resultado | null }, 'Resultado salvo.')} className={CLASSE_INPUT}>
                    <option value="">Não identificado</option>
                    {(Object.keys(ROTULO_RESULTADO) as Resultado[]).map((r) => <option key={r} value={r}>{ROTULO_RESULTADO[r]}</option>)}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-medium text-neutral-500">Temas (separados por vírgula)</span>
                  <input value={temas} onChange={(e) => setTemas(e.target.value)} onBlur={() => void salvar({ temas: temas.split(',').map((x) => x.trim()).filter(Boolean) }, 'Temas salvos.')} className={CLASSE_INPUT} />
                </label>
                <label className="space-y-1 md:col-span-2">
                  <span className="block text-[11px] font-medium text-neutral-500">Notas do escritório</span>
                  <textarea value={notas} onChange={(e) => setNotas(e.target.value)} onBlur={() => notas !== (d.notas || '') && void salvar({ notas }, 'Notas salvas.')} rows={2} className={CLASSE_INPUT} placeholder="Ex.: boa para contestação em negativação" />
                </label>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-[11px] font-medium text-neutral-500">Texto da decisão ({d.paginas} pág.) · CPF e CNPJ mascarados</p>
              {d.paginas_texto.map((p, i) => (
                <details key={i} open={d.paginas_texto.length <= 3} className="rounded-xl border border-black/[0.06] px-3 py-2">
                  <summary className="cursor-pointer text-xs text-neutral-600">Página {i + 1}</summary>
                  <p className="mt-1.5 whitespace-pre-line text-[12px] leading-relaxed text-neutral-700">{p}</p>
                </details>
              ))}
            </div>

            {advogado && (
              <button type="button" onClick={() => void remover()} className="inline-flex items-center gap-1.5 text-xs text-red-700 hover:underline cursor-pointer">
                <Trash2 className="h-3.5 w-3.5" /> Tirar do acervo
              </button>
            )}
          </>
        )}
      </aside>
    </div>
  );
}

// ---------- adicionar de outra fonte ----------
function AdicionarDecisao({ onFechar, onSalvo }: { onFechar: () => void; onSalvo: (d: Decisao, nova: boolean) => void }) {
  const [titulo, setTitulo] = useState('');
  const [tipo, setTipo] = useState<TipoAto>('sentenca');
  const [tribunal, setTribunal] = useState('');
  const [numero, setNumero] = useState('');
  const [data, setData] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [texto, setTexto] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!titulo.trim()) return setErro('Dê um título (ex.: "Sentença · negativação indevida · 3ª Vara Cível").');
    if (!arquivo && texto.trim().length < 40) return setErro('Envie o arquivo (PDF, HTML ou texto) ou cole o texto da decisão.');
    if (arquivo && arquivo.size > 6 * 1024 * 1024) return setErro('Arquivo de até 6 MB.');
    setSalvando(true);
    try {
      const r = await acervoApi.adicionar({
        titulo: titulo.trim(), tipo, tribunal: tribunal.trim() || undefined, numero_cnj: numero.trim() || undefined, data: data || undefined,
        ...(arquivo ? { arquivo_base64: await arquivoEmBase64(arquivo), mimetype: arquivo.type } : { texto }),
      });
      onSalvo(r.decisao, r.nova);
    } catch (err) {
      setErro(mensagem(err, 'Não foi possível adicionar.'));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onClick={onFechar}>
      <form onSubmit={(e) => void salvar(e)} onClick={(e) => e.stopPropagation()} className="w-full max-w-xl space-y-3 rounded-[26px] bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-[#1c2026]"><BookMarked className="h-4 w-4 text-neutral-500" /> Adicionar decisão</h3>
          <button type="button" onClick={onFechar} className="rounded-full p-1 hover:bg-neutral-100 cursor-pointer"><X className="h-4 w-4" /></button>
        </div>
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Título" className={CLASSE_INPUT} autoFocus />
        <div className="grid gap-2 md:grid-cols-4">
          <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoAto)} className={CLASSE_INPUT}>
            {(Object.keys(ROTULO_TIPO) as TipoAto[]).map((t) => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
          </select>
          <input value={tribunal} onChange={(e) => setTribunal(e.target.value)} placeholder="Tribunal (tjsp)" className={CLASSE_INPUT} />
          <input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="Nº CNJ (opcional)" className={CLASSE_INPUT} />
          <input type="date" value={data} onChange={(e) => setData(e.target.value)} className={CLASSE_INPUT} />
        </div>
        <label className={`${CLASSE_INPUT} flex cursor-pointer items-center gap-2`}>
          <FileUp className="h-4 w-4 shrink-0 text-neutral-500" />
          <span className="truncate text-neutral-600">{arquivo ? arquivo.name : 'Enviar PDF, HTML ou texto (até 6 MB)'}</span>
          <input type="file" accept=".pdf,.html,.htm,.txt,application/pdf,text/html,text/plain" className="hidden" onChange={(e) => setArquivo(e.target.files?.[0] || null)} />
        </label>
        {!arquivo && <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={6} placeholder="…ou cole aqui o texto da decisão" className={CLASSE_INPUT} />}
        <p className="text-[10px] text-neutral-400">CPF e CNPJ são mascarados antes de guardar. Documento escaneado (sem texto) não entra: o PautaPro não faz OCR.</p>
        {erro && <p className="text-xs text-red-700">{erro}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} className={SECUNDARIO}>Cancelar</button>
          <button type="submit" disabled={salvando} className={PRIMARIO}>{salvando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookMarked className="h-3.5 w-3.5" />} Guardar no acervo</button>
        </div>
      </form>
    </div>
  );
}
