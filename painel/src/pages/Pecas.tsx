/**
 * PEÇAS — lista e editor (folha A4 no padrão ABNT) com campos a preencher, legislação (Jurídico Open), conferência das
 * citações, versões, formatação do escritório e modelos. Tudo pela API do sistema (/api/pecas e /api/legislacao).
 * O texto vai e volta como documento JSON (blocos e trechos), nunca HTML; o texto das leis entra na folha como texto.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Bold,
  BookOpen,
  Braces,
  CalendarDays,
  CheckCircle2,
  Download,
  FilePlus2,
  LayoutTemplate,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Pilcrow,
  Printer,
  Redo2,
  RemoveFormatting,
  Scale,
  Search,
  SeparatorHorizontal,
  ShieldCheck,
  Trash2,
  Underline,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  FileText as IconeFileText,
  Send as IconeSend,
} from 'lucide-react';
import {
  clientesApi,
  ErroApi,
  legislacaoApi,
  pecasApi,
  processosApi,
  type ModeloPeca,
  type PecaResumo,
  type SessaoRito,
  type SituacaoPeca,
  type VersaoPeca,
} from '../lib/api';
import { desenharDoc, estiloDaFolha, figuraDeImagem, lerDoc, paginaImpressa, type ConfigPecas } from '../lib/pecas/documento';
import {
  CAMPOS_COMUNS,
  camposNaFolha,
  camposPreenchidos,
  padronizarCampo,
  preenchidoDoCampo,
  trocarPreenchido,
  chaveDaMarca,
  contagem,
  dataPorExtenso,
  localizar,
  marcaDoCampo,
  marcaNova,
  prepararImagem,
  rotuloCampo,
  substituirCampo,
  substituirTodos,
} from '../lib/pecas/ferramentas';
import {
  NIVEIS,
  detalhesLei,
  fonteSegura,
  inserirCitacao,
  nomeLei,
  ordenarConferencia,
  partesDoTrecho,
  rangeDoTrecho,
  textoParaConferir,
  type ArtigoLei,
  type BuscaLeis,
  type Conferencia,
  type NivelConferencia,
  type ResultadoLei,
  TRIBUNAIS,
  type EscopoBusca,
  type Tribunal,
} from '../lib/pecas/legislacao';
import { ModelosPecas } from './ModelosPecas';
import './pecas.css';

import { Botao, Busca, Grupo, Pilula, Tabela, Topo, Vazio } from '../ui/kit';
import { PaginaPeticoes } from './Peticoes';
const SITUACOES: Record<SituacaoPeca, { rotulo: string; tom: string }> = {
  rascunho: { rotulo: 'Rascunho', tom: 'bg-[#f3f1ec] text-neutral-600' },
  revisao: { rotulo: 'Em revisão', tom: 'bg-[#f3f1ec] text-neutral-600' },
  pronta: { rotulo: 'Pronta', tom: 'bg-[#dff2ea] text-[#174f3d]' },
  protocolada: { rotulo: 'Protocolada', tom: 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' },
  arquivada: { rotulo: 'Arquivada', tom: 'bg-[#f3f1ec] text-neutral-500' },
};
const TOM_NIVEL: Record<NivelConferencia, string> = {
  erro: 'bg-red-100 text-red-800',
  atencao: 'bg-[#f3f1ec] text-neutral-600',
  conferir: 'bg-[#f3f1ec] text-neutral-600',
  ok: 'bg-[#dff2ea] text-[#174f3d]',
};
const quando = (v: string) => new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const campoCls = 'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-sm focus:outline-none focus:border-black/30';
const botaoPrimario = 'inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-black text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed';
const botaoSecundario = 'inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.08] hover:border-black/25 text-[#1c2026] px-3.5 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

// ---------------------------------------------------------------- página
export function PaginaPecas({ sessao, buscaGlobal, inicial = 'pecas' }: { sessao: SessaoRito; buscaGlobal: string; inicial?: 'pecas' | 'peticoes' }) {
  const [vista, setVista] = useState<'pecas' | 'peticoes'>(inicial);
  const [buscaLocal, setBuscaLocal] = useState('');
  const [pecas, setPecas] = useState<PecaResumo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aberta, setAberta] = useState<number | null>(() => Number(new URLSearchParams(window.location.search).get('peca')) || null);
  const [config, setConfig] = useState<{ config: ConfigPecas; padrao: ConfigPecas } | null>(null);
  const [nova, setNova] = useState(false);
  const [telaModelos, setTelaModelos] = useState(false);
  // "Usar" um modelo: cria a peça e abre no editor
  const usarModelo = async (modelo: string | number, nome: string) => {
    try { const d = await pecasApi.criar({ modelo, titulo: nome }); setTelaModelos(false); abrir(d.peca.id); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível criar a peça com esse modelo.')); }
  };

  const carregar = useCallback(() => {
    pecasApi
      .listar()
      .then((r) => { setPecas(r.pecas); setErro(null); })
      .catch((e) => setErro(mensagemDe(e, 'Não foi possível carregar as peças.')))
      .finally(() => setCarregando(false));
  }, []);
  useEffect(() => {
    carregar();
    pecasApi.config().then(setConfig).catch((e) => setErro(mensagemDe(e, 'Não foi possível ler a formatação do escritório.')));
  }, [carregar]);

  const abrir = (id: number | null) => {
    setAberta(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('peca', String(id)); else url.searchParams.delete('peca');
    window.history.replaceState(null, '', url);
  };

  const filtradas = useMemo(() => {
    const q = (buscaLocal || buscaGlobal).trim().toLowerCase();
    return pecas.filter((p) => !q || `${p.titulo} ${p.numero_cnj ?? ''} ${p.cliente_nome ?? ''}`.toLowerCase().includes(q));
  }, [pecas, buscaGlobal, buscaLocal]);

  if (telaModelos && !aberta) {
    return <ModelosPecas sessao={sessao} config={config?.config ?? null} onFechar={() => { setTelaModelos(false); carregar(); }} onUsar={usarModelo} />;
  }
  if (aberta && config) {
    return (
      <Editor
        key={aberta}
        id={aberta}
        config={config.config}
        padrao={config.padrao}
        podeFormatar={sessao.permissoes.admin}
        onVoltar={() => { abrir(null); carregar(); }}
        onArquivada={() => { abrir(null); carregar(); }}
        onFormatoSalvo={(c) => setConfig((v) => (v ? { ...v, config: c } : v))}
      />
    );
  }

  return (
    <div className="space-y-5">
      <Topo
        titulo="Peças e petições"
        acoes={<>
          <Botao icone={LayoutTemplate} onClick={() => setTelaModelos(true)}>Modelos</Botao>
          <Botao escuro icone={FilePlus2} onClick={() => setNova(true)}>Nova peça</Botao>
        </>}
      />
      {erro && <Alerta tipo="erro">{erro}</Alerta>}

      <Grupo icone={vista === 'pecas' ? IconeFileText : IconeSend} titulo={vista === 'pecas' ? 'Peças' : 'Petições'} pasta meio={vista === 'pecas' ? <Busca valor={buscaLocal} onChange={setBuscaLocal} placeholder="Título, processo ou cliente" /> : undefined} extra={
        <nav className="k-abas" aria-label="Peças e petições">
          <button type="button" data-ativo={vista === 'pecas'} onClick={() => setVista('pecas')}>Peças<span>{pecas.length}</span></button>
          <button type="button" data-ativo={vista === 'peticoes'} onClick={() => setVista('peticoes')}>Petições</button>
        </nav>
      }>
        {vista === 'peticoes' ? <PaginaPeticoes sessao={sessao} embutida /> : carregando ? (
          <div className="k-tabela-caixa"><div className="k-vazio">Carregando…</div></div>
        ) : (
          <Tabela
            colunas={[
              { id: 'peca', titulo: 'Peça', ordem: (p: PecaResumo) => p.titulo, celula: (p: PecaResumo) => <span className="font-medium">{p.titulo}</span> },
              { id: 'proc', titulo: 'Processo / cliente', celula: (p: PecaResumo) => <span className="k-suave tabular-nums text-[13px]">{p.numero_cnj ?? p.cliente_nome ?? 'sem processo'}</span> },
              { id: 'sit', titulo: 'Situação', ordem: (p: PecaResumo) => p.situacao, celula: (p: PecaResumo) => (
                <Pilula tom={p.situacao === 'pronta' || p.situacao === 'protocolada' ? 'ok' : p.situacao === 'arquivada' ? 'suave' : undefined}>{SITUACOES[p.situacao].rotulo}</Pilula>
              ) },
              { id: 'quando', titulo: 'Atualizada', ordem: (p: PecaResumo) => p.atualizado_em || '', celula: (p: PecaResumo) => (
                <span className="k-suave text-[13px]">{quando(p.atualizado_em)}{p.atualizado_por_nome ? ` · ${p.atualizado_por_nome}` : ''}</span>
              ) },
            ]}
            linhas={filtradas}
            chave={(p) => p.id}
            onLinha={(p) => abrir(p.id)}
            rotulo="peças"
            vazio={<Vazio icone={IconeFileText} titulo={pecas.length ? 'Nada com essa busca' : 'Nenhuma peça ainda'}>{pecas.length ? 'Tente outro termo.' : 'Clique em “Nova peça” e escolha um modelo.'}</Vazio>}
          />
        )}
      </Grupo>

      {nova && <NovaPeca onFechar={() => setNova(false)} onCriada={(id) => { setNova(false); abrir(id); }} onSubirModelo={() => { setNova(false); setTelaModelos(true); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- peças pequenas
function Alerta({ tipo, children, onFechar }: { tipo: 'erro' | 'ok'; children: ReactNode; onFechar?: () => void }) {
  return tipo === 'erro' ? (
    <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span className="flex-1">{children}</span>
      {onFechar && <button type="button" onClick={onFechar} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>}
    </div>
  ) : (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-2.5 text-xs font-medium text-[#174f3d]">
      <span>{children}</span>
      {onFechar && <button type="button" onClick={onFechar} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>}
    </div>
  );
}
function BotaoBarra({ titulo, onAcao, children }: { titulo: string; onAcao: () => void; children: ReactNode }) {
  return (
    <button type="button" title={titulo} aria-label={titulo} onMouseDown={(e) => { e.preventDefault(); onAcao(); }}
      className="grid h-8 min-w-8 place-items-center rounded-full px-2 text-sm text-neutral-600 hover:bg-[#f3f1ec] hover:text-[#1c2026] cursor-pointer">
      {children}
    </button>
  );
}
const Sep = () => <span className="mx-1 h-5 w-px bg-black/[0.08]" />;

// ---------------------------------------------------------------- editor (ocupa a janela inteira, sem tela cheia do navegador)
type Aba = 'campos' | 'leis' | 'versoes' | 'formato' | 'modelo';
const ZOOMS = [0.75, 0.9, 1, 1.1, 1.25, 1.5];

function Editor(props: {
  id: number; config: ConfigPecas; padrao: ConfigPecas; podeFormatar: boolean;
  onVoltar: () => void; onArquivada: () => void; onFormatoSalvo: (c: ConfigPecas) => void;
}) {
  const { id, onVoltar, onArquivada } = props;
  const folha = useRef<HTMLDivElement>(null);
  const arquivoImg = useRef<HTMLInputElement>(null);
  const versao = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendente = useRef(false);
  const salvando = useRef(false);
  const ultimoBloco = useRef<HTMLElement | null>(null);
  const [carregada, setCarregada] = useState<{ tipo: string; processo_id: number | null; cliente_id: number | null; numero_cnj: string | null; cliente_nome: string | null } | null>(null);
  const [titulo, setTitulo] = useState('');
  const [situacao, setSituacao] = useState<SituacaoPeca>('rascunho');
  const [estado, setEstado] = useState('Carregando…');
  const [conflito, setConflito] = useState<string | null>(null);
  const [campos, setCampos] = useState<Array<{ chave: string; vezes: number }>>([]);
  const [preenchidos, setPreenchidos] = useState<Array<{ chave: string; valor: string; vezes: number }>>([]);
  const [numeros, setNumeros] = useState({ palavras: 0, caracteres: 0 });
  const [config, setConfig] = useState(props.config);
  const [estilo, setEstilo] = useState('p');
  const [aba, setAba] = useState<Aba>('campos');
  const [lateral, setLateral] = useState(() => window.innerWidth >= 1100);
  const [zoom, setZoom] = useState(1);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [imagemSel, setImagemSel] = useState<HTMLElement | null>(null);
  const [, refazer] = useState(0); // redesenha a barra da imagem quando ela muda
  const [campoAberto, setCampoAberto] = useState<{ chave: string; x: number; y: number; valor?: string } | null>(null);
  const [menuCampos, setMenuCampos] = useState(false);
  const [localizarAberto, setLocalizarAberto] = useState(false);
  const tituloRef = useRef(titulo);
  const situacaoRef = useRef(situacao);
  tituloRef.current = titulo;
  situacaoRef.current = situacao;

  const avisar = (m: string) => { setAviso(m); window.setTimeout(() => setAviso((a) => (a === m ? null : a)), 4000); };
  const atualizarPainel = useCallback(() => {
    if (!folha.current) return;
    setCampos(camposNaFolha(folha.current));
    setPreenchidos(camposPreenchidos(folha.current));
    setNumeros(contagem(folha.current));
  }, []);

  // a página por trás não rola enquanto o editor ocupa a janela
  useEffect(() => {
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = antes; };
  }, []);

  const carregar = useCallback(async () => {
    try {
      const d = await pecasApi.obter(id);
      if (!folha.current) return;
      desenharDoc(folha.current, d.peca.conteudo);
      versao.current = d.peca.versao;
      pendente.current = false;
      setCarregada({ tipo: d.peca.tipo, processo_id: d.peca.processo_id, cliente_id: d.peca.cliente_id, numero_cnj: d.peca.numero_cnj, cliente_nome: d.peca.cliente_nome });
      setTitulo(d.peca.titulo);
      setSituacao(d.peca.situacao === 'arquivada' ? 'rascunho' : d.peca.situacao);
      setConflito(null);
      setImagemSel(null);
      setEstado(`Salvo · versão ${d.peca.versao}`);
      atualizarPainel();
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível abrir a peça.'));
    }
  }, [id, atualizarPainel]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { document.execCommand('defaultParagraphSeparator', false, 'p'); }, []);

  const salvar = useCallback(async (nova?: SituacaoPeca): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    if (!folha.current || conflito || (!pendente.current && !nova)) return;
    if (salvando.current) { timer.current = setTimeout(() => void salvar(nova), 500); return; }
    salvando.current = true; pendente.current = false; setEstado('Salvando…');
    try {
      const r = await pecasApi.salvar(id, { versao: versao.current, titulo: tituloRef.current.trim() || 'Sem título', conteudo: lerDoc(folha.current), situacao: nova ?? situacaoRef.current });
      versao.current = r.versao;
      setEstado(`Salvo às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · versão ${r.versao}`);
    } catch (e) {
      if (e instanceof ErroApi && e.status === 409) {
        const quem = (e.dados as { atualizado_por?: string } | null)?.atualizado_por;
        setConflito(`Outra pessoa${quem ? ` (${quem})` : ''} salvou esta peça enquanto você editava. Suas últimas mudanças não foram salvas.`);
        setEstado('Não salvo');
      } else {
        pendente.current = true; setEstado('Erro ao salvar'); setErro(mensagemDe(e, 'Não foi possível salvar.'));
      }
    } finally {
      salvando.current = false;
    }
  }, [conflito, id]);

  const agendar = useCallback(() => {
    atualizarPainel();
    if (conflito) return;
    pendente.current = true; setEstado('Alterações não salvas…');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void salvar(), 1500);
  }, [conflito, salvar, atualizarPainel]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    const sair = (e: BeforeUnloadEvent) => { if (pendente.current) { void salvar(); e.preventDefault(); } };
    window.addEventListener('beforeunload', sair);
    return () => window.removeEventListener('beforeunload', sair);
  }, [salvar]);

  // atalhos: Ctrl+S salva agora, Ctrl+F localiza, Esc fecha o que estiver aberto
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); pendente.current = true; void salvar(); }
      else if ((e.ctrlKey || e.metaKey) && k === 'f') { e.preventDefault(); setLocalizarAberto(true); }
      else if (e.key === 'Escape') { setCampoAberto(null); setMenuCampos(false); }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [salvar]);

  // ---- barra de formatação
  const blocoAtual = (): HTMLElement | null => {
    const s = window.getSelection(); const f = folha.current;
    if (!s?.rangeCount || !f || !f.contains(s.anchorNode)) return ultimoBloco.current && f?.contains(ultimoBloco.current) ? ultimoBloco.current : null;
    let n: Node | null = s.anchorNode;
    while (n && n.parentNode !== f) n = n.parentNode;
    return n instanceof HTMLElement ? n : null;
  };
  useEffect(() => {
    const ouvir = () => {
      const s = window.getSelection(); const f = folha.current;
      if (!s?.rangeCount || !f || !f.contains(s.anchorNode)) return;
      let n: Node | null = s.anchorNode;
      while (n && n.parentNode !== f) n = n.parentNode;
      if (!(n instanceof HTMLElement)) return;
      ultimoBloco.current = n; // citação, imagem e campo entram depois deste bloco
      setEstilo(({ H1: 'h1', H2: 'h2', H3: 'h3', BLOCKQUOTE: 'blockquote' } as Record<string, string>)[n.tagName] ?? 'p');
    };
    document.addEventListener('selectionchange', ouvir);
    return () => document.removeEventListener('selectionchange', ouvir);
  }, []);
  const comando = (cmd: string, valor?: string) => { document.execCommand(cmd, false, valor); agendar(); };
  const trocarEstilo = (tag: string) => {
    const b = blocoAtual();
    if (!b || b.classList.contains('quebra') || b.tagName === 'FIGURE') return;
    const novo = document.createElement(tag);
    if (b.tagName === 'OL' || b.tagName === 'UL') Array.from(b.children).forEach((li, k) => { if (k) novo.appendChild(document.createElement('br')); novo.append(...Array.from(li.childNodes)); });
    else novo.append(...Array.from(b.childNodes));
    b.replaceWith(novo);
    setEstilo(tag); agendar();
  };
  const alinhar = (a: 'esquerda' | 'centro' | 'direita' | 'justificado') => {
    const b = blocoAtual();
    if (!b || b.tagName !== 'P') return;
    if (a === 'justificado') delete b.dataset.alinhar; else b.dataset.alinhar = a;
    agendar();
  };
  const semRecuo = () => { const b = blocoAtual(); if (b?.tagName === 'P') { b.classList.toggle('sem-recuo'); agendar(); } };
  const inserirBlocos = (...novos: HTMLElement[]) => {
    const f = folha.current; if (!f) return;
    const b = blocoAtual();
    if (b) b.after(...novos); else f.append(...novos);
    // depois de imagem/quebra no fim, um parágrafo para continuar escrevendo
    const ultimo = novos[novos.length - 1];
    if (!ultimo.nextElementSibling) { const p = document.createElement('p'); p.appendChild(document.createElement('br')); ultimo.after(p); }
    ultimoBloco.current = ultimo;
  };
  const quebra = () => {
    const q = document.createElement('div'); q.className = 'quebra'; q.contentEditable = 'false';
    inserirBlocos(q); agendar();
  };

  // ---- imagens
  const inserirImagem = async (arquivo: Blob) => {
    try {
      const src = await prepararImagem(arquivo);
      const fig = figuraDeImagem(src, 60);
      inserirBlocos(fig);
      selecionarImagem(fig);
      fig.scrollIntoView({ block: 'center', behavior: 'smooth' });
      agendar();
      avisar('Imagem inserida. Ajuste a largura e o alinhamento na barra da imagem.');
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível inserir a imagem.'));
    }
  };
  const selecionarImagem = (fig: HTMLElement | null) => {
    folha.current?.querySelectorAll('figure.imagem.selecionada').forEach((x) => x.classList.remove('selecionada'));
    if (fig) fig.classList.add('selecionada');
    setImagemSel(fig);
  };
  const mudarImagem = (m: { largura?: number; alinhar?: 'esquerda' | 'centro' | 'direita' }) => {
    if (!imagemSel) return;
    if (m.largura) { imagemSel.dataset.largura = String(m.largura); imagemSel.style.width = `${m.largura}%`; }
    if (m.alinhar) { if (m.alinhar === 'centro') delete imagemSel.dataset.alinhar; else imagemSel.dataset.alinhar = m.alinhar; }
    refazer((n) => n + 1);
    agendar();
  };
  const removerImagem = () => {
    if (!imagemSel) return;
    imagemSel.remove(); setImagemSel(null); agendar();
  };

  const colar = (e: React.ClipboardEvent) => {
    const img = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'));
    if (img) { e.preventDefault(); void inserirImagem(img); return; }
    if ((e.target as HTMLElement).closest('figcaption')) { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' ')); return; }
    e.preventDefault();
    const linhas = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').split(/\n+/);
    if (linhas.length === 1) document.execCommand('insertText', false, linhas[0]);
    else document.execCommand('insertHTML', false, linhas.map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join(''));
  };
  const soltar = (e: React.DragEvent) => {
    const img = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
    if (!img) return;
    e.preventDefault();
    void inserirImagem(img);
  };

  // clique na folha: imagem seleciona; campo amarelo abre o preenchimento ali mesmo
  const cliqueNaFolha = (e: React.MouseEvent) => {
    const alvo = e.target as HTMLElement;
    const fig = alvo.closest('figure.imagem') as HTMLElement | null;
    if (fig && !alvo.closest('figcaption')) { selecionarImagem(fig); return; }
    if (!fig) selecionarImagem(null);
    const marca = alvo.closest('mark.preencher');
    const chave = marca ? chaveDaMarca(marca) : null;
    const feito = alvo.closest('span.preenchido') as HTMLElement | null;
    if (marca && chave) {
      const r = marca.getBoundingClientRect();
      setCampoAberto({ chave, x: Math.min(r.left, window.innerWidth - 340), y: r.bottom + 6 });
    } else if (feito?.dataset.campo) {
      const r = feito.getBoundingClientRect();
      setCampoAberto({ chave: feito.dataset.campo, valor: feito.textContent ?? '', x: Math.min(r.left, window.innerWidth - 340), y: r.bottom + 6 });
    } else setCampoAberto(null);
  };

  // ---- campos
  // preenche o que ainda está {{assim}} e troca o que já foi preenchido antes, sempre no padrão do campo
  const aplicarCampo = (chave: string, bruto: string) => {
    const valor = padronizarCampo(chave, bruto);
    if (!valor || !folha.current) return { n: 0, valor };
    // primeiro troca os já preenchidos, depois preenche os {{...}} (senão os recém-preenchidos contariam duas vezes)
    const trocados = trocarPreenchido(folha.current, chave, valor);
    return { n: trocados + substituirCampo(folha.current, chave, valor), valor };
  };
  const preencherCampo = (chave: string, bruto: string) => {
    if (!bruto.trim() || !folha.current) return;
    const { n, valor } = aplicarCampo(chave, bruto);
    avisar(n ? `${rotuloCampo(chave)}: “${valor}” em ${n} lugar(es).` : 'Campo não encontrado no texto.');
    setCampoAberto(null);
    atualizarPainel();
    agendar();
  };
  const preencherVarios = (valores: Record<string, string>) => {
    if (!folha.current) return;
    let n = 0;
    for (const [k, v] of Object.entries(valores)) if (v.trim()) n += aplicarCampo(k, v).n;
    avisar(n ? `${n} lugar(es) preenchido(s).` : 'Preencha pelo menos um campo.');
    atualizarPainel();
    agendar();
  };
  const irAoCampo = (chave: string) => {
    const m = folha.current ? marcaDoCampo(folha.current, chave) ?? preenchidoDoCampo(folha.current, chave) : null;
    if (!m) return;
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    m.classList.add('piscar');
    window.setTimeout(() => m.classList.remove('piscar'), 1400);
  };
  const inserirCampo = (chave: string) => {
    setMenuCampos(false);
    const f = folha.current; if (!f) return;
    const marca = marcaNova(chave);
    const s = window.getSelection();
    if (s?.rangeCount && f.contains(s.anchorNode) && !(s.anchorNode as HTMLElement | null)?.parentElement?.closest('figure')) {
      const r = s.getRangeAt(0);
      r.deleteContents(); r.insertNode(marca);
      r.setStartAfter(marca); r.collapse(true); s.removeAllRanges(); s.addRange(r);
    } else {
      const b = blocoAtual();
      if (b && b.tagName !== 'FIGURE') b.append(' ', marca); else { const p = document.createElement('p'); p.append(marca); inserirBlocos(p); }
    }
    agendar();
  };
  const outroCampo = () => {
    const nome = window.prompt('Nome do campo (letras minúsculas, ex.: testemunha_1 ou cliente.profissao):')?.trim().toLowerCase();
    if (!nome) return;
    if (!/^[a-z_]+(?:\.[a-z_]+)?$/.test(nome)) { setErro('Use só letras minúsculas sem acento, "_" e no máximo um ponto (ex.: cliente.profissao).'); return; }
    inserirCampo(nome);
  };
  const preencherDeNovo = async () => {
    await salvar();
    try {
      const d = await pecasApi.preencher(id, versao.current);
      if (folha.current) desenharDoc(folha.current, d.peca.conteudo);
      versao.current = d.versao;
      atualizarPainel();
      avisar('Campos preenchidos com os dados atuais do processo.');
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível preencher.')); }
  };

  // ---- leis
  const citar = (texto: string, referencia: string) => {
    const f = folha.current;
    if (!f || conflito) return;
    const p = inserirCitacao(f, ultimoBloco.current, texto, referencia);
    ultimoBloco.current = p;
    p.previousElementSibling?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    agendar();
    avisar('Citação inserida (recuo de 4 cm, fonte menor).');
  };
  const irPara = (bloco: number, trecho: string) => {
    const f = folha.current;
    if (!f) return;
    const r = rangeDoTrecho(f, bloco, trecho);
    if (!r) { avisar('O texto mudou: confira de novo.'); return; }
    (r.startContainer.parentElement ?? f).scrollIntoView({ block: 'center', behavior: 'smooth' });
    const s = window.getSelection();
    s?.removeAllRanges(); s?.addRange(r);
  };

  // ---- versões
  const [versoes, setVersoes] = useState<VersaoPeca[] | null>(null);
  const verVersoes = () => { pecasApi.versoes(id).then((r) => setVersoes(r.versoes)).catch((e) => setErro(mensagemDe(e, 'Não foi possível ler as versões.'))); };
  const restaurar = async (v: number) => {
    if (!window.confirm(`Restaurar a versão ${v}? O texto atual fica guardado no histórico.`)) return;
    await salvar();
    try { await pecasApi.restaurar(id, v, versao.current); await carregar(); verVersoes(); avisar(`Versão ${v} restaurada.`); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível restaurar.')); }
  };

  // ---- formatação, modelo, arquivar
  const salvarFormato = async (c: Partial<ConfigPecas>) => {
    try { const r = await pecasApi.salvarConfig(c); setConfig(r.config); props.onFormatoSalvo(r.config); avisar('Formatação do escritório salva.'); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível salvar a formatação.')); }
  };
  const [nomeModelo, setNomeModelo] = useState('');
  const [meusModelos, setMeusModelos] = useState<ModeloPeca[]>([]);
  const [modeloAlvo, setModeloAlvo] = useState('');
  useEffect(() => { if (aba === 'modelo') pecasApi.modelos().then((r) => setMeusModelos(r.modelos.filter((m) => !m.padrao))).catch(() => {}); }, [aba]);
  const atualizarModelo = async () => {
    const alvo = meusModelos.find((m) => String(m.id) === modeloAlvo);
    if (!alvo || !window.confirm(`Trocar o conteúdo do modelo “${alvo.nome}” pelo texto desta peça?`)) return;
    await salvar();
    try { await pecasApi.atualizarModelo(alvo.id, { de_peca: id }); avisar(`Modelo “${alvo.nome}” atualizado com esta peça.`); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível atualizar o modelo.')); }
  };
  const salvarModelo = async () => {
    await salvar();
    try { await pecasApi.salvarModelo({ nome: nomeModelo.trim() || titulo, tipo: carregada?.tipo, de_peca: id }); avisar('Modelo salvo: aparece em “Nova peça”.'); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível salvar o modelo.')); }
  };
  const arquivar = async () => {
    if (!window.confirm('Arquivar esta peça? Ela sai da lista, mas continua guardada.')) return;
    await salvar();
    try { await pecasApi.arquivar(id); onArquivada(); } catch (e) { setErro(mensagemDe(e, 'Não foi possível arquivar.')); }
  };

  const ABAS: Array<[Aba, string, number]> = [['campos', 'Campos', campos.length], ['leis', 'Leis', 0], ['versoes', 'Versões', 0], ['formato', 'Formato', 0], ['modelo', 'Modelo', 0]];
  const alinhamentoImagem = (imagemSel?.dataset.alinhar as 'esquerda' | 'direita' | undefined) ?? 'centro';

  return (
    <div className="rito-pecas fixed inset-0 z-40 flex flex-col bg-[#f6f5f2]">
      <style>{paginaImpressa(config)}</style>

      {/* topo: voltar, título, estado e ações da peça */}
      <header className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] bg-white px-4 py-2">
        <button type="button" onClick={async () => { await salvar(); onVoltar(); }} className={botaoSecundario} title="Voltar para a lista (salva antes)">
          <ArrowLeft className="w-3.5 h-3.5" /> Peças
        </button>
        <input value={titulo} onChange={(e) => { setTitulo(e.target.value); agendar(); }} maxLength={200} aria-label="Título da peça"
          className="min-w-48 flex-1 rounded-full border border-transparent bg-transparent px-3 py-1.5 text-base font-semibold tracking-tight text-[#1c2026] hover:border-black/10 focus:border-black/30 focus:outline-none" />
        <span className="text-[11px] text-neutral-500 whitespace-nowrap">{estado}</span>
        <select value={situacao} onChange={(e) => { const s = e.target.value as SituacaoPeca; setSituacao(s); situacaoRef.current = s; void salvar(s); }}
          aria-label="Situação" className="rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs">
          {(['rascunho', 'revisao', 'pronta', 'protocolada'] as const).map((s) => <option key={s} value={s}>{SITUACOES[s].rotulo}</option>)}
        </select>
        <a href={pecasApi.urlDocx(id)} download onClick={() => void salvar()} className={botaoSecundario}><Download className="w-3.5 h-3.5" /> .docx</a>
        <button type="button" onClick={() => window.print()} className={botaoSecundario}><Printer className="w-3.5 h-3.5" /> PDF</button>
        <button type="button" onClick={() => setLateral((v) => !v)} className={botaoSecundario} title={lateral ? 'Esconder o painel lateral' : 'Mostrar o painel lateral'}>
          {lateral ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
        </button>
      </header>

      {/* barra de formatação */}
      <div className="flex flex-wrap items-center gap-0.5 border-b border-black/[0.06] bg-white px-3 py-1.5">
        <select value={estilo} onChange={(e) => trocarEstilo(e.target.value)} aria-label="Estilo do parágrafo" className="rounded-full border border-black/10 bg-[#faf9f7] px-3 py-1 text-xs mr-1">
          <option value="p">Parágrafo</option><option value="h1">Título 1</option><option value="h2">Título 2</option>
          <option value="h3">Título 3</option><option value="blockquote">Citação longa (ABNT)</option>
        </select>
        <BotaoBarra titulo="Negrito (Ctrl+B)" onAcao={() => comando('bold')}><Bold className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Itálico (Ctrl+I)" onAcao={() => comando('italic')}><Italic className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Sublinhado (Ctrl+U)" onAcao={() => comando('underline')}><Underline className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Limpar formatação" onAcao={() => comando('removeFormat')}><RemoveFormatting className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Alinhar à esquerda" onAcao={() => alinhar('esquerda')}><AlignLeft className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Centralizar" onAcao={() => alinhar('centro')}><AlignCenter className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Alinhar à direita" onAcao={() => alinhar('direita')}><AlignRight className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Justificar" onAcao={() => alinhar('justificado')}><AlignJustify className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Parágrafo sem recuo" onAcao={semRecuo}><Pilcrow className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Lista a), b), c)" onAcao={() => comando('insertOrderedList')}><ListOrdered className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Lista com marcadores" onAcao={() => comando('insertUnorderedList')}><List className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Inserir imagem (PNG, JPEG, WEBP; também dá para colar ou arrastar)" onAcao={() => arquivoImg.current?.click()}><ImagePlus className="w-3.5 h-3.5" /></BotaoBarra>
        <input ref={arquivoImg} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void inserirImagem(f); }} />
        <div className="relative">
          <BotaoBarra titulo="Inserir campo a preencher" onAcao={() => setMenuCampos((v) => !v)}><Braces className="w-3.5 h-3.5" /></BotaoBarra>
          {menuCampos && (
            <div className="absolute left-0 top-9 z-50 w-64 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xl">
              <div className="px-2.5 py-1 text-[11px] font-medium text-neutral-400">Inserir campo no cursor</div>
              {CAMPOS_COMUNS.map((c) => (
                <button key={c} type="button" onMouseDown={(e) => { e.preventDefault(); inserirCampo(c); }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-[#f3f1ec] cursor-pointer">
                  <span>{rotuloCampo(c)}</span><span className="font-mono text-[10px] text-neutral-400">{c}</span>
                </button>
              ))}
              <button type="button" onMouseDown={(e) => { e.preventDefault(); outroCampo(); }} className="w-full rounded-xl px-2.5 py-1.5 text-left text-xs text-[#1c2026] hover:bg-[#f3f1ec] cursor-pointer">Outro campo…</button>
            </div>
          )}
        </div>
        <BotaoBarra titulo="Inserir a data de hoje por extenso" onAcao={() => comando('insertText', dataPorExtenso())}><CalendarDays className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Quebra de página" onAcao={quebra}><SeparatorHorizontal className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Localizar e substituir (Ctrl+F)" onAcao={() => setLocalizarAberto((v) => !v)}><Search className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Desfazer (Ctrl+Z)" onAcao={() => comando('undo')}><Undo2 className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Refazer (Ctrl+Y)" onAcao={() => comando('redo')}><Redo2 className="w-3.5 h-3.5" /></BotaoBarra>
        <div className="ml-auto flex items-center gap-0.5">
          <BotaoBarra titulo="Diminuir zoom" onAcao={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)])}><ZoomOut className="w-3.5 h-3.5" /></BotaoBarra>
          <button type="button" onClick={() => setZoom(1)} className="min-w-12 rounded-full px-2 py-1 text-[11px] tabular-nums text-neutral-600 hover:bg-[#f3f1ec] cursor-pointer" title="Voltar a 100%">{Math.round(zoom * 100)}%</button>
          <BotaoBarra titulo="Aumentar zoom" onAcao={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)])}><ZoomIn className="w-3.5 h-3.5" /></BotaoBarra>
        </div>
      </div>

      {localizarAberto && folha.current && <Localizar folha={folha.current} onMudou={agendar} onFechar={() => setLocalizarAberto(false)} />}

      {imagemSel && (
        <div className="flex flex-wrap items-center gap-3 border-b border-black/[0.06] bg-[#f3f1ec] px-4 py-1.5 text-xs text-[#1c2026]">
          <span className="flex items-center gap-1.5 font-medium"><ImageIcon className="w-3.5 h-3.5 text-neutral-500" /> Imagem</span>
          <label className="flex items-center gap-2">Largura
            <input type="range" min={10} max={100} step={5} value={Number(imagemSel.dataset.largura) || 60} onChange={(e) => mudarImagem({ largura: Number(e.target.value) })} className="accent-[#1c2026]" />
            <span className="w-9 tabular-nums">{imagemSel.dataset.largura}%</span>
          </label>
          <div className="flex items-center gap-0.5">
            {([['esquerda', AlignLeft], ['centro', AlignCenter], ['direita', AlignRight]] as const).map(([a, Ic]) => (
              <button key={a} type="button" onClick={() => mudarImagem({ alinhar: a })} title={`Alinhar ${a === 'centro' ? 'ao centro' : `à ${a}`}`}
                className={`grid h-7 w-7 place-items-center rounded-full cursor-pointer ${alinhamentoImagem === a ? 'bg-[#1c2026] text-white' : 'hover:bg-white'}`}>
                <Ic className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>
          <span className="text-neutral-500">Clique abaixo da imagem para escrever a legenda.</span>
          <button type="button" onClick={removerImagem} className="ml-auto inline-flex items-center gap-1 rounded-full px-3 py-1 text-red-700 hover:bg-red-50 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /> Remover</button>
          <button type="button" onClick={() => selecionarImagem(null)} aria-label="Fechar" className="rounded-full p-1 hover:bg-white cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {(aviso || erro || conflito) && (
        <div className="space-y-2 px-4 pt-2">
          {aviso && <Alerta tipo="ok" onFechar={() => setAviso(null)}>{aviso}</Alerta>}
          {erro && <Alerta tipo="erro" onFechar={() => setErro(null)}>{erro}</Alerta>}
          {conflito && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-red-50 border border-red-200 px-4 py-2.5 text-xs text-red-800">
              <span className="flex-1">{conflito}</span>
              <button type="button" className={botaoSecundario} onClick={() => { void navigator.clipboard.writeText(folha.current?.innerText ?? ''); avisar('Texto copiado.'); }}>Copiar meu texto</button>
              <button type="button" className={botaoPrimario} onClick={() => void carregar()}>Abrir a versão atual</button>
            </div>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* mesa com a folha */}
        <div className="mesa min-w-0 flex-1 overflow-auto px-6 py-8" onDragOver={(e) => { if (Array.from(e.dataTransfer.items).some((i) => i.type.startsWith('image/'))) e.preventDefault(); }} onDrop={soltar}>
          <div style={{ zoom }}>
            <div
              ref={folha}
              className={`folha num-${config.numeracao_titulos}`}
              style={estiloDaFolha(config) as React.CSSProperties}
              contentEditable={!conflito}
              suppressContentEditableWarning
              spellCheck
              lang="pt-BR"
              onInput={agendar}
              onPaste={colar}
              onClick={cliqueNaFolha}
            />
          </div>
        </div>

        {/* lateral */}
        {lateral && (
          <aside className="flex w-[360px] shrink-0 flex-col border-l border-black/[0.06] bg-white">
            <div className="m-3 grid grid-cols-5 gap-0.5 rounded-full bg-[#f3f1ec] p-1">
              {ABAS.map(([v, r, n]) => (
                <button key={v} type="button" onClick={() => { setAba(v); if (v === 'versoes') verVersoes(); }}
                  className={`relative rounded-full px-1 py-1.5 text-[11px] font-medium cursor-pointer transition ${aba === v ? 'bg-white text-[#1c2026] shadow-xs' : 'text-neutral-500 hover:text-[#1c2026]'}`}>
                  {r}
                  {n > 0 && <span className="absolute -top-1 -right-0.5 min-w-4 rounded-full bg-[#1c2026] px-1 text-[9px] font-semibold leading-4 text-white">{n}</span>}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
              {aba === 'campos' && (
                <PainelCampos
                  campos={campos}
                  preenchidos={preenchidos}
                  processo={carregada?.numero_cnj ?? null}
                  cliente={carregada?.cliente_nome ?? null}
                  podePreencherDoProcesso={!!(carregada?.processo_id || carregada?.cliente_id)}
                  onAplicar={preencherCampo}
                  onAplicarTodos={preencherVarios}
                  onIr={irAoCampo}
                  onPreencherDoProcesso={() => void preencherDeNovo()}
                />
              )}
              {aba === 'leis' && (
                <div className="space-y-4">
                  <ConferirCitacoes folha={folha} onIr={irPara} />
                  <BuscarLeis onCitar={citar} />
                </div>
              )}
              {aba === 'versoes' && (
                <div>
                  <p className="mb-2 text-xs text-neutral-500">O sistema guarda uma versão a cada 5 minutos de edição e sempre que outra pessoa edita.</p>
                  {!versoes?.length ? <p className="text-xs text-neutral-500">Ainda não há versões anteriores.</p> : versoes.map((v) => (
                    <div key={v.versao} className="flex items-center justify-between gap-2 border-t border-black/[0.06] py-2">
                      <span className="text-xs"><b>v{v.versao}</b> <span className="text-neutral-500">{quando(v.criado_em)}{v.autor ? ` · ${v.autor}` : ''}</span></span>
                      <button type="button" className={botaoSecundario} onClick={() => void restaurar(v.versao)}>Restaurar</button>
                    </div>
                  ))}
                </div>
              )}
              {aba === 'formato' && <Formato key={JSON.stringify(config)} config={config} padrao={props.padrao} podeFormatar={props.podeFormatar} onSalvar={salvarFormato} />}
              {aba === 'modelo' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-neutral-600">Salvar como modelo do escritório
                    <input value={nomeModelo} onChange={(e) => setNomeModelo(e.target.value)} placeholder={titulo} maxLength={120} className={`${campoCls} mt-1`} />
                  </label>
                  <button type="button" className={botaoPrimario} onClick={() => void salvarModelo()}>Salvar como modelo novo</button>
                  {meusModelos.length > 0 && (
                    <div className="space-y-1.5 border-t border-black/[0.06] pt-3">
                      <label className="block text-xs font-medium text-neutral-600">Ou atualizar um modelo que já existe
                        <select value={modeloAlvo} onChange={(e) => setModeloAlvo(e.target.value)} className={`${campoCls} mt-1`}>
                          <option value="">Escolha o modelo</option>
                          {meusModelos.map((m) => <option key={String(m.id)} value={String(m.id)}>{m.nome}</option>)}
                        </select>
                      </label>
                      <button type="button" className={botaoSecundario} disabled={!modeloAlvo} onClick={() => void atualizarModelo()}>Atualizar modelo com esta peça</button>
                    </div>
                  )}
                  <p className="text-xs text-neutral-500">Dica: antes de salvar, troque os dados do caso por campos (botão <Braces className="inline w-3 h-3" /> na barra), como “Nome do cliente” ou “Número do processo”.</p>
                  <button type="button" className={`${botaoSecundario} mt-4`} onClick={() => void arquivar()}>Arquivar esta peça</button>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* rodapé com os números da peça */}
      <footer className="flex flex-wrap items-center gap-4 border-t border-black/[0.06] bg-white px-4 py-1.5 text-[11px] text-neutral-500">
        <span className="tabular-nums">{numeros.palavras.toLocaleString('pt-BR')} palavras</span>
        <span className="tabular-nums">{numeros.caracteres.toLocaleString('pt-BR')} caracteres</span>
        {campos.length > 0
          ? <button type="button" onClick={() => { setLateral(true); setAba('campos'); }} className="text-[#1c2026] hover:underline cursor-pointer">{campos.length} campo(s) a preencher</button>
          : <span className="text-[#174f3d]">Todos os campos preenchidos</span>}
        <span className="ml-auto">Ctrl+S salva · Ctrl+F localiza · clique num campo (amarelo ou já preenchido) para preencher ou trocar</span>
      </footer>

      {campoAberto && (
        <PopoverCampo
          chave={campoAberto.chave}
          vezes={(campos.find((c) => c.chave === campoAberto.chave)?.vezes ?? 0) + (preenchidos.find((c) => c.chave === campoAberto.chave)?.vezes ?? 0) || 1}
          inicial={campoAberto.valor}
          x={campoAberto.x}
          y={campoAberto.y}
          onAplicar={(v) => preencherCampo(campoAberto.chave, v)}
          onFechar={() => setCampoAberto(null)}
        />
      )}
    </div>
  );
}

// preencher o campo ali mesmo, logo abaixo do destaque amarelo
function PopoverCampo({ chave, vezes, inicial, x, y, onAplicar, onFechar }: { chave: string; vezes: number; inicial?: string; x: number; y: number; onAplicar: (v: string) => void; onFechar: () => void }) {
  const [valor, setValor] = useState(inicial ?? '');
  return (
    <div className="fixed z-50 w-80 rounded-2xl border border-black/10 bg-white p-3 shadow-xl" style={{ left: Math.max(8, x), top: Math.min(y, window.innerHeight - 140) }}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#1c2026]">{rotuloCampo(chave)}</span>
        <button type="button" onClick={onFechar} aria-label="Fechar" className="rounded-full p-1 hover:bg-[#f3f1ec] cursor-pointer"><X className="w-3.5 h-3.5" /></button>
      </div>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); onAplicar(valor); }}>
        <input autoFocus onFocus={(e) => e.currentTarget.select()} value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Digite e tecle Enter" className={campoCls} />
        <button type="submit" className={botaoPrimario} disabled={!valor.trim()}>OK</button>
      </form>
      <p className="mt-1.5 text-[11px] text-neutral-500">Troca {vezes > 1 ? `os ${vezes} lugares` : 'o lugar'} deste campo.{padronizarCampo(chave, valor) !== valor.replace(/\s+/g, ' ').trim() && valor.trim() ? <> Vai como <b className="text-[#1c2026]">{padronizarCampo(chave, valor)}</b>.</> : null}</p>
    </div>
  );
}

// campo já preenchido: mostra o valor atual e deixa trocar em todos os lugares (sempre no padrão do campo)
function LinhaPreenchido({ chave, valor, vezes, onAplicar, onIr }: { chave: string; valor: string; vezes: number; onAplicar: (chave: string, v: string) => void; onIr: (chave: string) => void }) {
  const [novo, setNovo] = useState(valor);
  useEffect(() => { setNovo(valor); }, [valor]);
  const final = padronizarCampo(chave, novo);
  const mudou = !!novo.trim() && final !== valor;
  const aplicar = () => { if (mudou) onAplicar(chave, novo); };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-xs font-medium text-[#1c2026]"><CheckCircle2 className="h-3 w-3 text-[#2f8f6d]" /> {rotuloCampo(chave)}</span>
        <button type="button" onClick={() => onIr(chave)} className="text-[11px] text-[#1c2026] hover:underline cursor-pointer">{vezes > 1 ? `${vezes} lugares` : '1 lugar'} · ver</button>
      </div>
      <div className="flex gap-1.5">
        <input value={novo} onChange={(e) => setNovo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); aplicar(); } }} className={campoCls} aria-label={rotuloCampo(chave)} />
        <button type="button" className={botaoSecundario} disabled={!mudou} onClick={aplicar}>Trocar</button>
      </div>
      {mudou && final !== novo.replace(/\s+/g, ' ').trim() && <p className="text-[11px] text-neutral-500">Vai como <b className="text-[#1c2026]">{final}</b></p>}
    </div>
  );
}

function PainelCampos({ campos, preenchidos, processo, cliente, podePreencherDoProcesso, onAplicar, onAplicarTodos, onIr, onPreencherDoProcesso }: {
  campos: Array<{ chave: string; vezes: number }>; preenchidos: Array<{ chave: string; valor: string; vezes: number }>;
  processo: string | null; cliente: string | null; podePreencherDoProcesso: boolean;
  onAplicar: (chave: string, v: string) => void; onAplicarTodos: (valores: Record<string, string>) => void; onIr: (chave: string) => void; onPreencherDoProcesso: () => void;
}) {
  const [valores, setValores] = useState<Record<string, string>>({});
  const algum = campos.some((c) => valores[c.chave]?.trim());
  return (
    <div className="space-y-3">
      <p className="text-xs text-neutral-500">
        {processo ? <>Processo <b className="text-[#1c2026]">{processo}</b><br /></> : 'Sem processo ligado'}
        {cliente && <>Cliente <b className="text-[#1c2026]">{cliente}</b></>}
      </p>
      {campos.length === 0 ? (
        <div className="flex items-center gap-2 rounded-2xl bg-[#dff2ea] px-3 py-2 text-xs text-[#174f3d]"><CheckCircle2 className="w-3.5 h-3.5" /> Todos os campos preenchidos.</div>
      ) : (
        <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); onAplicarTodos(valores); setValores({}); }}>
          {campos.map(({ chave, vezes }) => (
            <div key={chave} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#1c2026]">{rotuloCampo(chave)}</span>
                <button type="button" onClick={() => onIr(chave)} className="text-[11px] text-[#1c2026] hover:underline cursor-pointer">{vezes > 1 ? `${vezes} lugares` : '1 lugar'} · ver</button>
              </div>
              <div className="flex gap-1.5">
                <input value={valores[chave] ?? ''} onChange={(e) => setValores((v) => ({ ...v, [chave]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && (valores[chave] ?? '').trim()) { e.preventDefault(); onAplicar(chave, valores[chave]); setValores((v) => ({ ...v, [chave]: '' })); } }}
                  placeholder={`{{${chave}}}`} className={campoCls} />
                <button type="button" className={botaoSecundario} disabled={!(valores[chave] ?? '').trim()}
                  onClick={() => { onAplicar(chave, valores[chave]); setValores((v) => ({ ...v, [chave]: '' })); }}>Trocar</button>
              </div>
            </div>
          ))}
          <button type="submit" className={botaoPrimario} disabled={!algum}>Trocar todos os preenchidos</button>
        </form>
      )}
      {preenchidos.length > 0 && (
        <div className="space-y-2.5 border-t border-black/[0.06] pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400">Já preenchidos · dá para trocar</p>
          {preenchidos.map((p) => <LinhaPreenchido key={p.chave} {...p} onAplicar={onAplicar} onIr={onIr} />)}
        </div>
      )}
      <button type="button" className={botaoSecundario} disabled={!podePreencherDoProcesso} onClick={onPreencherDoProcesso}>Preencher de novo com os dados do processo</button>
      <p className="text-xs text-neutral-500">Dica: clique num campo no texto (amarelo ou já preenchido, com sublinhado pontilhado) para preencher ou trocar ali mesmo. Os valores seguem o padrão: nome das partes e vara em CAIXA ALTA, cidade e advogado com iniciais maiúsculas, número CNJ, CPF/CNPJ, OAB e valor com máscara.</p>
    </div>
  );
}

function Localizar({ folha, onMudou, onFechar }: { folha: HTMLElement; onMudou: () => void; onFechar: () => void }) {
  const [termo, setTermo] = useState('');
  const [por, setPor] = useState('');
  const [diferenciar, setDiferenciar] = useState(false);
  const [atual, setAtual] = useState(0);
  const [, refazer] = useState(0);
  const achados = useMemo(() => localizar(folha, termo, diferenciar), [folha, termo, diferenciar, atual]); // eslint-disable-line react-hooks/exhaustive-deps
  const mostrar = (i: number) => {
    if (!achados.length) return;
    const k = ((i % achados.length) + achados.length) % achados.length;
    setAtual(k);
    const r = achados[k];
    (r.startContainer.parentElement ?? folha).scrollIntoView({ block: 'center', behavior: 'smooth' });
    const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r);
  };
  const trocarAtual = () => {
    const r = achados[atual];
    if (!r) return;
    r.deleteContents(); r.insertNode(document.createTextNode(por));
    folha.normalize();
    onMudou(); refazer((n) => n + 1);
  };
  const trocarTodos = () => {
    const n = substituirTodos(folha, termo, por, diferenciar);
    onMudou(); refazer((x) => x + 1); setAtual(0);
    window.alert(n ? `${n} ocorrência(s) substituída(s).` : 'Nada encontrado.');
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] bg-[#faf9f7] px-4 py-1.5 text-xs">
      <Search className="w-3.5 h-3.5 text-neutral-400" />
      <input autoFocus value={termo} onChange={(e) => { setTermo(e.target.value); setAtual(0); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); mostrar(atual + (e.shiftKey ? -1 : 1)); } }}
        placeholder="Localizar" className="w-48 rounded-full border border-black/10 bg-white px-3 py-1 text-xs focus:outline-none focus:border-black/30" />
      <span className="w-16 tabular-nums text-neutral-500">{termo ? (achados.length ? `${atual + 1} de ${achados.length}` : 'nada') : ''}</span>
      <button type="button" onClick={() => mostrar(atual - 1)} disabled={!achados.length} className="rounded-full px-2 py-1 hover:bg-white disabled:opacity-40 cursor-pointer" title="Anterior (Shift+Enter)">↑</button>
      <button type="button" onClick={() => mostrar(atual + 1)} disabled={!achados.length} className="rounded-full px-2 py-1 hover:bg-white disabled:opacity-40 cursor-pointer" title="Próximo (Enter)">↓</button>
      <label className="flex items-center gap-1 text-neutral-600"><input type="checkbox" checked={diferenciar} onChange={(e) => setDiferenciar(e.target.checked)} /> Aa</label>
      <input value={por} onChange={(e) => setPor(e.target.value)} placeholder="Substituir por" className="w-48 rounded-full border border-black/10 bg-white px-3 py-1 text-xs focus:outline-none focus:border-black/30" />
      <button type="button" onClick={trocarAtual} disabled={!achados.length} className={botaoSecundario}>Substituir</button>
      <button type="button" onClick={trocarTodos} disabled={!achados.length} className={botaoSecundario}>Substituir todos</button>
      <button type="button" onClick={onFechar} aria-label="Fechar" className="ml-auto rounded-full p-1 hover:bg-white cursor-pointer"><X className="w-3.5 h-3.5" /></button>
    </div>
  );
}

// ---------------------------------------------------------------- conferência das citações
function ConferirCitacoes({ folha, onIr }: { folha: React.RefObject<HTMLDivElement | null>; onIr: (bloco: number, trecho: string) => void }) {
  const [res, setRes] = useState<Conferencia | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const conferir = async () => {
    if (!folha.current) return;
    setCarregando(true); setErro(null);
    try { setRes(await legislacaoApi.conferir(textoParaConferir(folha.current))); }
    catch (e) { setErro(mensagemDe(e, 'A conferência falhou.')); }
    finally { setCarregando(false); }
  };
  return (
    <div className="space-y-2 border-b border-black/[0.06] pb-4">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#1c2026]"><ShieldCheck className="w-4 h-4 text-neutral-500" /> Conferir citações da peça</div>
      <p className="text-xs text-neutral-500">Confere cada artigo, lei, súmula e tema citado com o acervo: se existe, se foi revogado e se o trecho citado bate com a fonte. Não altera a peça.</p>
      <button type="button" className={botaoPrimario} disabled={carregando} onClick={() => void conferir()}>{carregando ? 'Conferindo…' : 'Conferir citações'}</button>
      {erro && <p className="text-xs text-red-700">{erro}</p>}
      {res && (res.citacoes.length === 0 ? (
        <p className="text-xs text-neutral-500">Nenhuma citação de lei, súmula, tema ou julgado encontrada no texto.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1">
            {(Object.keys(NIVEIS) as NivelConferencia[]).filter((n) => res.resumo[n]).map((n) => (
              <span key={n} className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${TOM_NIVEL[n]}`}>{res.resumo[n]} {NIVEIS[n].toLowerCase()}</span>
            ))}
          </div>
          {ordenarConferencia(res.citacoes).map((c, i) => {
            const fonte = fonteSegura(c.norma?.fonte ?? null);
            return (
              <div key={`${c.codigo}#${c.bloco}#${c.trecho}#${i}`} className="space-y-1 border-t border-black/[0.06] py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${TOM_NIVEL[c.nivel]}`}>{NIVEIS[c.nivel]}</span>
                  <button type="button" title="Mostrar na peça" onClick={() => onIr(c.bloco, c.trecho)} className="text-left text-xs font-semibold text-[#1c2026] underline decoration-dotted cursor-pointer">{c.trecho}</button>
                  {c.vezes > 1 && <span className="text-[11px] text-neutral-400">citado {c.vezes} vezes</span>}
                </div>
                <p className="text-xs text-neutral-700">{c.mensagem}</p>
                {!!c.opcoes?.length && <p className="text-[11px] text-neutral-500">Opções: {c.opcoes.join('; ')}</p>}
                {c.texto && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-[11px] text-neutral-500">{c.tipo === 'artigo' ? 'Texto do artigo no acervo' : 'Enunciado no acervo'}</summary>
                    <p className="mt-1 whitespace-pre-line text-neutral-700">{c.texto}{c.truncado ? ' […]' : ''}</p>
                  </details>
                )}
                {fonte && <a href={fonte} target="_blank" rel="noopener noreferrer" className="text-xs text-[#1c2026] underline">Fonte oficial ↗</a>}
              </div>
            );
          })}
          <p className="text-[11px] text-neutral-400">{res.aviso}</p>
        </>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- busca de leis e de jurisprudência (Jurídico Open)
const ROTULO_TRIBUNAL: Record<Tribunal, string> = { stf: 'STF', stj: 'STJ', tst: 'TST', tnu: 'TNU', trf4: 'TRF4' };

function BuscarLeis({ onCitar }: { onCitar: (texto: string, referencia: string) => void }) {
  const [escopo, setEscopo] = useState<EscopoBusca>('leis');
  const [tribunal, setTribunal] = useState<Tribunal | null>(null);
  const [q, setQ] = useState('');
  const [vigentes, setVigentes] = useState(true);
  const [res, setRes] = useState<BuscaLeis | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const buscar = async (e: EscopoBusca = escopo, t: Tribunal | null = tribunal) => {
    if (!q.trim()) return;
    setCarregando(true); setErro(null);
    try { setRes(await legislacaoApi.buscar(q, vigentes, { escopo: e, tribunal: t })); }
    catch (er) { setErro(mensagemDe(er, 'A busca falhou.')); }
    finally { setCarregando(false); }
  };
  const trocarEscopo = (e: EscopoBusca) => { setEscopo(e); setRes(null); if (e === 'leis') setTribunal(null); if (q.trim()) void buscar(e, e === 'leis' ? null : tribunal); };
  const trocarTribunal = (t: Tribunal | null) => { setTribunal(t); if (q.trim()) void buscar(escopo, t); };
  const juris = escopo === 'jurisprudencia';
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#1c2026]">
        {juris ? <Scale className="w-4 h-4 text-neutral-500" /> : <BookOpen className="w-4 h-4 text-neutral-500" />}
        {juris ? 'Buscar jurisprudência' : 'Buscar na legislação'}
      </div>
      <div className="grid grid-cols-2 gap-0.5 rounded-full bg-[#f3f1ec] p-1" role="tablist" aria-label="O que buscar">
        {([['leis', 'Leis'], ['jurisprudencia', 'Jurisprudência']] as const).map(([v, r]) => (
          <button key={v} type="button" role="tab" aria-selected={escopo === v} onClick={() => trocarEscopo(v)}
            className={`rounded-full py-1.5 text-[11px] font-medium cursor-pointer transition ${escopo === v ? 'bg-white text-[#1c2026] shadow-xs' : 'text-neutral-500 hover:text-[#1c2026]'}`}>{r}</button>
        ))}
      </div>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void buscar(); }}>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} aria-label={juris ? 'Buscar jurisprudência' : 'Buscar lei'}
            placeholder={juris ? 'ex.: súmula 385 STJ, dano moral negativação' : 'ex.: art. 186 CC, dano moral'} className={`${campoCls} pl-8`} />
        </div>
        {juris && (
          <div className="flex flex-wrap gap-1">
            {([null, ...TRIBUNAIS] as Array<Tribunal | null>).map((t) => (
              <button key={t ?? 'todos'} type="button" onClick={() => trocarTribunal(t)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] cursor-pointer transition ${tribunal === t ? 'border-[#1c2026] bg-[#1c2026] text-white' : 'border-black/10 bg-white text-neutral-600 hover:border-black/25'}`}>
                {t ? ROTULO_TRIBUNAL[t] : 'Todos'}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs text-neutral-600"><input type="checkbox" checked={vigentes} onChange={(e) => setVigentes(e.target.checked)} /> {juris ? 'Esconder canceladas' : 'Esconder normas revogadas'}</label>
          <button type="submit" className={botaoSecundario} disabled={carregando}>{carregando ? 'Buscando…' : 'Buscar'}</button>
        </div>
      </form>
      {erro ? <p className="text-xs text-red-700">{erro}</p>
        : !res ? <p className="text-xs text-neutral-500">{juris
          ? 'Súmulas, temas repetitivos e de repercussão geral, OJs do TST, PUIL da TNU e ações de controle do STF. Digite o número (“súmula 37 STJ”, “tema 1078”) ou o assunto. “Adicionar” põe o enunciado na peça com a referência.'
          : 'Busque por palavras ou pelo artigo (ex.: “art. 5º CF”, “art. 300 CPC”). “Adicionar” põe o artigo na peça como citação longa, com a referência.'}</p>
        : !res.resultados.length ? <p className="text-xs text-neutral-500">Nada encontrado. Tente menos palavras{juris ? ', outro tribunal' : ' ou o número do artigo'}.</p>
        : res.resultados.map((r, i) => <ResultadoDeLei key={`${r.caminho}#${r.artigo ?? ''}#${i}`} r={r} onCitar={onCitar} />)}
      {res?.aviso && <p className="text-[11px] text-neutral-400">{res.aviso} Fonte: Jurídico Open (acervo ctresb/leis).</p>}
    </div>
  );
}

function ResultadoDeLei({ r, onCitar }: { r: ResultadoLei; onCitar: (texto: string, referencia: string) => void }) {
  const [artigo, setArtigo] = useState<ArtigoLei | null>(null);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [adicionado, setAdicionado] = useState(false);
  const fonte = fonteSegura(r.fonte);
  const juris = r.enunciado !== undefined;
  const alerta = r.sem_tese || r.revogada === true || /cancelad|revogad|superad|sem efic/i.test(r.situacao ?? '');

  const pegarArtigo = async (): Promise<ArtigoLei | null> => {
    if (artigo) return artigo;
    if (!r.artigo) return null;
    const a = await legislacaoApi.artigo(r.caminho, r.artigo);
    setArtigo(a);
    return a;
  };
  const marcar = () => { setAdicionado(true); window.setTimeout(() => setAdicionado(false), 2500); };
  // "Adicionar": põe direto na peça. Artigo com numeração repetida (ADCT, anexo) abre as ocorrências para escolher.
  const adicionar = async () => {
    setErro(null);
    if (juris) {
      if (!r.enunciado?.trim()) { setErro('Este precedente não tem enunciado no acervo: confira na fonte.'); return; }
      onCitar(r.enunciado + (r.enunciado_truncado ? ' […]' : ''), r.referencia);
      marcar();
      return;
    }
    setOcupado(true);
    try {
      const a = await pegarArtigo();
      if (!a) { onCitar(r.trecho.replace(/[\u0002\u0003]/g, ''), r.referencia); marcar(); return; }
      if (a.ocorrencias.length > 1) { setAberto(true); setErro('Este número de artigo aparece mais de uma vez nesta norma: escolha a ocorrência abaixo.'); return; }
      const o = a.ocorrencias[0];
      onCitar(o.texto + (o.truncado ? ' […]' : ''), a.referencia);
      marcar();
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível adicionar.')); }
    finally { setOcupado(false); }
  };
  const verArtigo = async () => {
    setOcupado(true);
    try { await pegarArtigo(); setAberto(true); } catch (e) { setErro(mensagemDe(e, 'Não abriu o artigo.')); } finally { setOcupado(false); }
  };

  return (
    <div className="space-y-1 border-t border-black/[0.06] py-2">
      <div className="flex items-start justify-between gap-2">
        <b className="block text-xs text-[#1c2026]">{juris ? (r.titulo ?? r.referencia) : <>{nomeLei(r)}{r.artigo ? `, art. ${r.artigo}` : ' (ementa)'}</>}</b>
        {r.tribunal && <span className="shrink-0 rounded-full bg-[#1c2026] px-2 py-0.5 text-[10px] font-semibold text-white">{r.tribunal}</span>}
      </div>
      <span className={`block text-[11px] ${alerta ? 'text-red-700' : 'text-neutral-500'}`}>{detalhesLei(r)}</span>
      {juris ? (
        <p className="whitespace-pre-line text-xs leading-relaxed text-neutral-800">{r.enunciado ? (r.enunciado.length > 600 && !aberto ? `${r.enunciado.slice(0, 600)}…` : r.enunciado) : <span className="text-neutral-500">Sem enunciado no acervo: confira na fonte.</span>}</p>
      ) : (
        <p className="text-xs leading-relaxed text-neutral-700">
          {partesDoTrecho(r.trecho).map((p, i) => (p.destaque ? <mark key={i} className="rounded-sm bg-[#f3f1ec] px-0.5 text-[#1c2026]">{p.texto}</mark> : <span key={i}>{p.texto}</span>))}
        </p>
      )}
      {erro && <p className="text-xs text-red-700">{erro}</p>}
      {aberto && artigo?.ocorrencias.map((o, i) => (
        <div key={i} className="space-y-1 rounded-2xl bg-[#faf9f7] p-2.5">
          {artigo.ocorrencias.length > 1 && <span className="block text-[11px] text-neutral-500">Ocorrência {i + 1}{o.secao ? ` · ${o.secao}` : ''}</span>}
          <p className="whitespace-pre-line text-xs text-neutral-800">{o.texto}{o.truncado ? ' […]' : ''}</p>
          <button type="button" className={botaoSecundario} onClick={() => { onCitar(o.texto + (o.truncado ? ' […]' : ''), artigo.referencia); marcar(); }}><Plus className="w-3 h-3" /> Adicionar esta</button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button type="button" className={botaoPrimario} disabled={ocupado} onClick={() => void adicionar()} title="Inserir na peça como citação longa, com a referência, depois do parágrafo do cursor">
          {adicionado ? <><CheckCircle2 className="w-3.5 h-3.5" /> Adicionado</> : <><Plus className="w-3.5 h-3.5" /> Adicionar</>}
        </button>
        {!juris && r.artigo && !aberto && <button type="button" className={botaoSecundario} disabled={ocupado} onClick={() => void verArtigo()}>Ver artigo</button>}
        {juris && (r.enunciado?.length ?? 0) > 600 && <button type="button" className={botaoSecundario} onClick={() => setAberto((v) => !v)}>{aberto ? 'Ver menos' : 'Ver tudo'}</button>}
        {fonte && <a href={fonte} target="_blank" rel="noopener noreferrer" className="text-xs text-[#1c2026] underline">Fonte oficial ↗</a>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- formatação do escritório
function Formato({ config, padrao, podeFormatar, onSalvar }: { config: ConfigPecas; padrao: ConfigPecas; podeFormatar: boolean; onSalvar: (c: Partial<ConfigPecas>) => Promise<void> }) {
  const [c, setC] = useState(config);
  const num = (v: string) => Number(v.replace(',', '.'));
  if (!podeFormatar) return <p className="text-xs text-neutral-500">A formatação vale para todas as peças do escritório e só o responsável muda. Padrão: ABNT NBR 14724 e 10520.</p>;
  const Campo = ({ rotulo, children }: { rotulo: string; children: ReactNode }) => <label className="grid gap-1 text-[11px] font-medium text-neutral-600">{rotulo}{children}</label>;
  const entrada = 'w-full rounded-xl border border-black/10 bg-[#faf9f7] px-2.5 py-1.5 text-xs';
  return (
    <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void onSalvar(c); }}>
      <p className="text-xs text-neutral-500">Vale para todas as peças do escritório. Padrão: ABNT NBR 14724 e 10520.</p>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Fonte"><select className={entrada} value={c.fonte} onChange={(e) => setC({ ...c, fonte: e.target.value })}><option>Times New Roman</option><option>Arial</option></select></Campo>
        <Campo rotulo="Tamanho (pt)"><input className={entrada} type="number" min={10} max={14} step={0.5} value={c.tamanho} onChange={(e) => setC({ ...c, tamanho: num(e.target.value) })} /></Campo>
        <Campo rotulo="Entrelinha"><select className={entrada} value={String(c.entrelinha)} onChange={(e) => setC({ ...c, entrelinha: num(e.target.value) })}>{['1', '1.15', '1.5', '2'].map((v) => <option key={v} value={v}>{v.replace('.', ',')}</option>)}</select></Campo>
        <Campo rotulo="Recuo (cm)"><input className={entrada} type="number" min={0} max={3} step={0.25} value={c.recuo_cm} onChange={(e) => setC({ ...c, recuo_cm: num(e.target.value) })} /></Campo>
        {(['sup', 'inf', 'esq', 'dir'] as const).map((k) => (
          <Campo key={k} rotulo={`Margem ${{ sup: 'superior', inf: 'inferior', esq: 'esquerda', dir: 'direita' }[k]} (cm)`}>
            <input className={entrada} type="number" min={1} max={5} step={0.5} value={c.margens[k]} onChange={(e) => setC({ ...c, margens: { ...c.margens, [k]: num(e.target.value) } })} />
          </Campo>
        ))}
        <Campo rotulo="Citação: recuo (cm)"><input className={entrada} type="number" min={1} max={6} step={0.5} value={c.citacao.recuo_cm} onChange={(e) => setC({ ...c, citacao: { ...c.citacao, recuo_cm: num(e.target.value) } })} /></Campo>
        <Campo rotulo="Citação: fonte (pt)"><input className={entrada} type="number" min={8} max={12} step={0.5} value={c.citacao.tamanho} onChange={(e) => setC({ ...c, citacao: { ...c.citacao, tamanho: num(e.target.value) } })} /></Campo>
      </div>
      <Campo rotulo="Numeração dos títulos"><select className={entrada} value={c.numeracao_titulos} onChange={(e) => setC({ ...c, numeracao_titulos: e.target.value as ConfigPecas['numeracao_titulos'] })}>
        <option value="romanos">I, II · 1, 2</option><option value="arabicos">1, 1.1, 1.1.1 (NBR 6024)</option><option value="nenhuma">Sem numeração</option></select></Campo>
      <label className="flex items-center gap-2 text-xs text-neutral-600"><input type="checkbox" checked={c.numerar_paginas} onChange={(e) => setC({ ...c, numerar_paginas: e.target.checked })} /> Número da página no canto superior direito</label>
      <Campo rotulo="Cidade (para o fecho)"><input className={entrada} value={c.cidade} maxLength={80} onChange={(e) => setC({ ...c, cidade: e.target.value })} /></Campo>
      <Campo rotulo="Cabeçalho (timbrado)"><input className={entrada} value={c.cabecalho} maxLength={300} onChange={(e) => setC({ ...c, cabecalho: e.target.value })} /></Campo>
      <Campo rotulo="Rodapé"><input className={entrada} value={c.rodape} maxLength={300} onChange={(e) => setC({ ...c, rodape: e.target.value })} /></Campo>
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="submit" className={botaoPrimario}>Salvar formatação</button>
        <button type="button" className={botaoSecundario} onClick={() => void onSalvar({ ...padrao, cidade: c.cidade, cabecalho: c.cabecalho, rodape: c.rodape })}>Voltar ao padrão ABNT</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- nova peça
function NovaPeca({ onFechar, onCriada, onSubirModelo }: { onFechar: () => void; onCriada: (id: number) => void; onSubirModelo: () => void }) {
  const [modelos, setModelos] = useState<ModeloPeca[]>([]);
  const [processos, setProcessos] = useState<Array<{ id: number; numero_cnj: string }>>([]);
  const [clientes, setClientes] = useState<Array<{ id: number; nome: string }>>([]);
  const [modelo, setModelo] = useState<string | number>('padrao:inicial');
  const [processo, setProcesso] = useState('');
  const [cliente, setCliente] = useState('');
  const [titulo, setTitulo] = useState('');
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    pecasApi.modelos().then((r) => setModelos(r.modelos)).catch(() => {});
    processosApi.listar().then((r) => setProcessos(r.processos.map((p) => ({ id: p.id, numero_cnj: p.numero_cnj })))).catch(() => {});
    clientesApi.listar().then((r) => setClientes(r.clientes.map((c) => ({ id: c.id, nome: c.nome })))).catch(() => {});
  }, []);
  const criar = async () => {
    setCriando(true); setErro(null);
    try {
      const d = await pecasApi.criar({ modelo: modelo || undefined, processo_id: Number(processo) || undefined, cliente_id: Number(cliente) || undefined, titulo: titulo.trim() || undefined });
      onCriada(d.peca.id);
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível criar a peça.')); setCriando(false); }
  };
  const todos: ModeloPeca[] = [{ id: '', nome: 'Em branco', descricao: 'Folha vazia, já com a formatação do escritório.', padrao: true }, ...modelos];
  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[#1c2026]">Nova peça</h3>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <p className="text-xs text-neutral-500">Escolha um modelo. Com o processo, o sistema já preenche vara, número, cliente e a data. <button type="button" onClick={onSubirModelo} className="font-medium text-[#1c2026] hover:underline cursor-pointer">Subir um modelo do escritório (.docx)</button></p>
        <div className="grid max-h-64 gap-2 overflow-y-auto pr-1">
          {todos.map((m) => (
            <button key={String(m.id)} type="button" onClick={() => setModelo(m.id)}
              className={`rounded-2xl border p-3 text-left transition cursor-pointer ${modelo === m.id ? 'border-[#1c2026] bg-[#f3f1ec]' : 'border-black/[0.08] hover:border-black/20'}`}>
              <span className="flex items-center gap-2 text-sm font-medium text-[#1c2026]">{m.nome}{!m.padrao && <span className="rounded-full bg-[var(--r-sup-3)] px-2 py-0.5 text-[10px] text-[var(--r-tinta)]">do escritório</span>}</span>
              {m.descricao && <span className="block text-xs text-neutral-500">{m.descricao}</span>}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-neutral-600">Processo
            <select value={processo} onChange={(e) => setProcesso(e.target.value)} className={`${campoCls} mt-1`}>
              <option value="">(sem processo)</option>
              {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-neutral-600">Cliente
            <select value={cliente} onChange={(e) => setCliente(e.target.value)} className={`${campoCls} mt-1`}>
              <option value="">(o do processo, se houver)</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </label>
        </div>
        <label className="block text-xs font-medium text-neutral-600">Título
          <input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="usa o nome do modelo" maxLength={200} className={`${campoCls} mt-1`} />
        </label>
        {erro && <p className="text-xs text-red-700">{erro}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} className={botaoSecundario}>Cancelar</button>
          <button type="button" disabled={criando} onClick={() => void criar()} className={botaoPrimario}>{criando ? 'Criando…' : 'Criar'}</button>
        </div>
      </div>
    </div>
  );
}
