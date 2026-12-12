// "Perguntar aos autos" (api/src/autos.js): o advogado pergunta e o sistema responde com base nos documentos do processo,
// citando a peça e a página de cada afirmação. Os documentos são baixados pelo MNI com a credencial do advogado,
// convertidos no servidor e não ficam guardados; à IA vão só os trechos que respondem à pergunta.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookMarked, BookOpenText, Check, FileText, Loader2, RefreshCw, Search } from 'lucide-react';
import { api, ErroApi } from '../lib/api';
import { acervoApi } from '../lib/api-acervo';

// atos do juízo que podem ir para o acervo de jurisprudência (petições e documentos das partes não)
const EH_DECISAO = /senten|ac[oó]rd|decis|ementa|liminar|tutela/i;

interface DocAutos { id_documento: string; tipo: string | null; descricao: string | null; data_hora: string | null; mimetype: string | null }
interface Trecho { n: number; id_documento: string; descricao: string | null; tipo: string | null; data: string | null; pagina: number; texto: string }
interface Lido { id_documento: string; descricao: string | null; paginas: number; situacao: 'lido' | 'erro' | 'escaneado' | 'formato'; erro?: string }
interface Resposta { resposta: string | null; citacoes: number[]; provedor: string | null; aviso: string | null; documentos: Lido[]; trechos: Trecho[] }

const dataBr = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '');
const nomeDoc = (d: { descricao: string | null; tipo?: string | null }) => d.descricao || d.tipo || 'Documento';
const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

/** texto com [n] clicáveis que levam ao trecho citado */
export function ComCitacoes({ texto, onCitar }: { texto: string; onCitar: (n: number) => void }) {
  const partes = texto.split(/(\[\d+\])/g);
  return (
    <p className="whitespace-pre-line text-[13px] leading-relaxed text-neutral-800">
      {partes.map((p, i) => {
        const m = p.match(/^\[(\d+)\]$/);
        return m ? (
          <button key={i} type="button" onClick={() => onCitar(Number(m[1]))}
            className="mx-0.5 rounded-md bg-[var(--r-sup-3)] px-1 text-[11px] font-semibold text-[var(--r-tinta)] hover:bg-[#e4e4e8] cursor-pointer">
            {m[1]}
          </button>
        ) : <span key={i}>{p}</span>;
      })}
    </p>
  );
}

export function PerguntarAutos({ processoId }: { processoId: number }) {
  const [docs, setDocs] = useState<DocAutos[] | null>(null);
  const [sigiloso, setSigiloso] = useState(false);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [verDocs, setVerDocs] = useState(false);
  const [pergunta, setPergunta] = useState('');
  const [lendo, setLendo] = useState(false);
  const [atualizando, setAtualizando] = useState(false);
  const [res, setRes] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [destaque, setDestaque] = useState<number | null>(null);
  const [guardados, setGuardados] = useState<Record<string, 'indo' | 'ok'>>({});

  async function guardar(idDocumento: string) {
    setGuardados((g) => ({ ...g, [idDocumento]: 'indo' }));
    setErro(null);
    try {
      await acervoApi.guardarDoProcesso(processoId, idDocumento);
      setGuardados((g) => ({ ...g, [idDocumento]: 'ok' }));
    } catch (e) {
      setGuardados((g) => { const n = { ...g }; delete n[idDocumento]; return n; });
      setErro(mensagem(e, 'Não foi possível guardar no acervo.'));
    }
  }

  const carregar = useCallback(async () => {
    try {
      const r = await api<{ documentos: DocAutos[]; sigiloso: boolean }>(`/api/processos/${processoId}/mni`);
      setDocs(r.documentos);
      setSigiloso(r.sigiloso);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler a lista de documentos.'));
    }
  }, [processoId]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function atualizarLista() {
    setAtualizando(true);
    setErro(null);
    try {
      await api(`/api/processos/${processoId}/mni`, { method: 'POST', body: {} });
      await carregar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível consultar o processo pelo MNI.'));
    } finally {
      setAtualizando(false);
    }
  }

  async function perguntar(e: FormEvent) {
    e.preventDefault();
    if (pergunta.trim().length < 5 || lendo) return;
    setLendo(true);
    setErro(null);
    setRes(null);
    setDestaque(null);
    try {
      setRes(await api<Resposta>(`/api/processos/${processoId}/autos/perguntar`, {
        method: 'POST', body: { pergunta: pergunta.trim(), ...(marcados.size ? { documentos: [...marcados] } : {}) },
      }));
    } catch (err) {
      setErro(mensagem(err, 'Não foi possível ler os autos.'));
    } finally {
      setLendo(false);
    }
  }

  function citar(n: number) {
    setDestaque(n);
    document.getElementById(`trecho-autos-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const alternar = (id: string) => setMarcados((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else if (n.size < 8) n.add(id);
    return n;
  });

  return (
    <section className="card-superficie space-y-3 rounded-[26px] p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><BookOpenText className="h-4 w-4 text-neutral-500" /> Perguntar aos autos</h2>
        {docs && docs.length > 0 && (
          <button type="button" onClick={() => setVerDocs((v) => !v)} className="text-[11px] text-neutral-500 hover:text-[#1c2026] cursor-pointer">
            {marcados.size ? `${marcados.size} documento(s) escolhido(s)` : 'Escolher documentos'}
          </button>
        )}
      </div>

      {docs === null && !erro ? (
        <p className="flex items-center gap-1.5 text-xs text-neutral-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando a lista de documentos…</p>
      ) : sigiloso ? (
        <p className="text-xs text-neutral-500">Processo em segredo de justiça: o sistema não lê os documentos. Consulte no PJe.</p>
      ) : docs && docs.length === 0 ? (
        <div className="space-y-2">
          <p className="text-xs text-neutral-500">Ainda não há lista de documentos. Consulte o processo pelo MNI (com a sua credencial do PJe) para começar.</p>
          <button type="button" onClick={() => void atualizarLista()} disabled={atualizando}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1c2026] hover:border-black/25 cursor-pointer disabled:opacity-60">
            {atualizando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Consultar pelo MNI
          </button>
        </div>
      ) : (
        <>
          {verDocs && docs && (
            <ul className="max-h-44 space-y-1 overflow-y-auto rounded-2xl bg-[#faf9f7] p-2">
              {docs.map((d) => (
                <li key={d.id_documento}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1 text-xs hover:bg-white">
                    <input type="checkbox" checked={marcados.has(d.id_documento)} onChange={() => alternar(d.id_documento)} className="accent-[#1c2026]" />
                    <FileText className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                    <span className="truncate text-[#1c2026]">{nomeDoc(d)}</span>
                    <span className="ml-auto shrink-0 text-[10px] text-neutral-400">{dataBr(d.data_hora)}</span>
                    {EH_DECISAO.test(`${d.descricao || ''} ${d.tipo || ''}`) && (
                      <button type="button" title="Guardar no acervo de jurisprudência do escritório" disabled={!!guardados[d.id_documento]}
                        onClick={(e) => { e.preventDefault(); void guardar(d.id_documento); }}
                        className="shrink-0 rounded-full p-1 text-[var(--r-tinta)] hover:bg-[var(--r-sup-3)] cursor-pointer disabled:cursor-default">
                        {guardados[d.id_documento] === 'ok' ? <Check className="h-3.5 w-3.5" /> : guardados[d.id_documento] === 'indo' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookMarked className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </label>
                </li>
              ))}
              <li className="px-2 pt-1 text-[10px] text-neutral-400">Até 8. Sem escolha, o sistema pega as decisões e os documentos cujo nome casa com a pergunta.</li>
            </ul>
          )}
          <form onSubmit={(e) => void perguntar(e)} className="flex gap-2">
            <input value={pergunta} onChange={(e) => setPergunta(e.target.value)} maxLength={600}
              placeholder='Ex.: "qual foi o valor da condenação?"'
              className="flex-1 rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2 text-sm" />
            <button type="submit" disabled={lendo || pergunta.trim().length < 5}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] px-4 py-2 text-xs font-medium text-white cursor-pointer disabled:opacity-50">
              {lendo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />} {lendo ? 'Lendo…' : 'Perguntar'}
            </button>
          </form>
        </>
      )}

      {erro && <p className="rounded-2xl bg-red-50 px-3 py-2 text-xs text-red-800">{erro}</p>}

      {res && (
        <div className="space-y-2.5">
          {res.resposta && (
            <div className="space-y-1 rounded-2xl border border-[var(--r-borda-forte)] bg-[var(--r-sup-3)] p-3">
              <ComCitacoes texto={res.resposta} onCitar={citar} />
              {res.provedor && <p className="text-[10px] text-[var(--r-tinta)]">IA · {res.provedor}</p>}
            </div>
          )}
          {res.aviso && <p className="text-[11px] text-neutral-600">{res.aviso}</p>}

          {res.trechos.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-neutral-500">Trechos lidos ({res.trechos.length})</p>
              {res.trechos.map((t) => (
                <details key={t.n} id={`trecho-autos-${t.n}`} open={destaque === t.n}
                  className={`rounded-xl border px-3 py-2 text-xs transition ${destaque === t.n ? 'border-[var(--r-borda-forte)] bg-white' : 'border-black/[0.06] bg-[#faf9f7]'}`}>
                  <summary className="cursor-pointer text-[#1c2026]">
                    <b className="text-[var(--r-tinta)]">[{t.n}]</b> {nomeDoc(t)}{t.data ? ` · ${dataBr(t.data)}` : ''} · pág. {t.pagina}
                  </summary>
                  <p className="mt-1.5 whitespace-pre-line text-[12px] leading-relaxed text-neutral-700">{t.texto}</p>
                </details>
              ))}
            </div>
          )}

          <p className="text-[10px] text-neutral-400">
            Lidos: {res.documentos.map((d) => `${nomeDoc(d)}${d.situacao === 'lido' ? ` (${d.paginas} pág.)` : ` (${d.erro})`}`).join(' · ')}
          </p>
        </div>
      )}

      <p className="text-[10px] text-neutral-400">
        Os documentos são baixados pelo MNI e lidos no servidor, sem OCR na nuvem, e não ficam guardados. À IA do escritório vão só os
        trechos que respondem à pergunta; resposta sem citação ou com número que não está nos autos é descartada. Confira sempre no trecho.
      </p>
    </section>
  );
}
