import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRightLeft,
  BellRing,
  Bot,
  Briefcase,
  CheckCheck,
  CheckCircle2,
  Clock,
  Hand,
  Inbox,
  Loader2,
  MessageCircle,
  Plus,
  RotateCcw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  StickyNote,
  UserRound,
  Wifi,
  WifiOff,
  X,
  Zap,
  Instagram,
  Mic,
  Paperclip,
  Square,
  Trash2,
  Phone,
} from 'lucide-react';
import { GerenciarRespostas, SeletorRespostas, filtrarRespostas } from '../components/RespostasRapidas';
import { AvisosClientes } from '../components/AvisosClientes';
import { DetalheContato } from '../components/DetalheContato';
import { MidiaNaMensagem, ehRotuloDeMidia, paraBase64, relogioTexto, useGravadorAudio } from '../components/MidiaWhatsapp';
import { ErroApi, numerosApi, type NumeroWhatsapp, type SessaoRito } from '../lib/api';
import { NumerosWhatsapp } from '../components/NumerosWhatsapp';
import { BotaoAssistente } from '../components/BotaoAssistente';
import {
  atendimentoWhatsappApi,
  type WaConexaoResumo,
  type WaConversaInbox,
  type WaMensagem,
  type WaNotaInterna,
  type WaRespostaRapida,
  type WaSetor,
} from '../lib/api-atendimento';
import { iniciais, tomAvatar } from '../lib/format';

type FiltroVista = 'aguardando' | 'minhas' | 'abertas' | 'resolvidas' | 'assistente';

// paleta travada: grafite e tons terrosos discretos (nada de roxo, rosa ou azul vivo)
const CORES_SETOR = ['#17191e', '#5d6068', '#2f8a62', '#b8323f', '#8a6d3b', '#4a5560'];

const EXEMPLOS_SIMULADOR = [
  'Oi, como está o andamento do meu processo?',
  'Recebi uma notificação trabalhista e preciso falar com advogado',
  'Quanto custa uma revisão de pensão alimentícia?',
  'Pode me mandar o boleto dos honorários deste mês?',
  'Quero falar com uma pessoa da equipe',
];

function formatarTelefoneBr(numero: string | null | undefined): string {
  const d = String(numero || '').replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const ddd = d.slice(2, 4);
    const resto = d.slice(4);
    return resto.length === 9
      ? `+55 (${ddd}) ${resto.slice(0, 5)}-${resto.slice(5)}`
      : `+55 (${ddd}) ${resto.slice(0, 4)}-${resto.slice(4)}`;
  }
  return d ? `+${d}` : 'Sem número';
}

function horaCurta(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
}

function textoEspera(iso: string | null | undefined): string {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** Formatação *negrito*, _itálico_ e ~riscado~ do WhatsApp sem HTML injetado. */
function TextoWhatsapp({ texto }: { texto: string }) {
  const partes = useMemo(() => {
    const out: React.ReactNode[] = [];
    const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let i = 0;
    while ((m = re.exec(texto))) {
      if (m.index > last) out.push(texto.slice(last, m.index));
      const inner = m[0].slice(1, -1);
      const k = `w${i++}`;
      if (m[0][0] === '*') out.push(<strong key={k}>{inner}</strong>);
      else if (m[0][0] === '_') out.push(<em key={k}>{inner}</em>);
      else out.push(<s key={k}>{inner}</s>);
      last = m.index + m[0].length;
    }
    if (last < texto.length) out.push(texto.slice(last));
    return out;
  }, [texto]);
  return <span className="whitespace-pre-wrap break-words">{partes}</span>;
}

export function PaginaAtendimentoWhatsapp({
  sessao,
  onAtualizarResumo,
  embutido = false,
}: {
  sessao: SessaoRito;
  onAtualizarResumo: () => void;
  /** dentro da página WhatsApp (aba Conversas): sem título próprio */
  embutido?: boolean;
}) {
  const [conversas, setConversas] = useState<WaConversaInbox[]>([]);
  const [contadores, setContadores] = useState<{ abertas: number; aguardando: number; minhas: number; resolvidas: number; assistente?: number }>({ abertas: 0, aguardando: 0, minhas: 0, resolvidas: 0, assistente: 0 });
  const [setores, setSetores] = useState<WaSetor[]>([]);
  const [equipe, setEquipe] = useState<Array<{ id: number; nome: string; papel: string }>>([]);
  const [conexao, setConexao] = useState<WaConexaoResumo | null>(null);
  const [iaLigadaGlobal, setIaLigadaGlobal] = useState(true);

  const [vista, setVista] = useState<FiltroVista>('abertas');
  const [setorFiltro, setSetorFiltro] = useState<number | 'todos'>('todos');
  // vários números do escritório (api/src/wa-numeros.js): filtro, etiqueta na conversa e simulador por número
  const [numeros, setNumeros] = useState<NumeroWhatsapp[]>([]);
  const [numeroFiltro, setNumeroFiltro] = useState<number | 'todos' | 'principal'>('todos');
  const [numerosAberto, setNumerosAberto] = useState(false);
  const [simNumeroId, setSimNumeroId] = useState<number | ''>('');
  const carregarNumeros = useCallback(() => { numerosApi.listar().then((r) => setNumeros(r.numeros)).catch(() => setNumeros([])); }, []);
  useEffect(() => { carregarNumeros(); }, [carregarNumeros]);
  const [busca, setBusca] = useState('');
  const [selecionadaId, setSelecionadaId] = useState<number | null>(() => {
    // vinda de uma notificação: abre exatamente essa conversa
    const n = Number(sessionStorage.getItem('rito-abrir-conversa'));
    sessionStorage.removeItem('rito-abrir-conversa');
    return n || null;
  });
  useEffect(() => {
    const abrir = (e: Event) => { const n = Number((e as CustomEvent<number>).detail); if (n) { sessionStorage.removeItem('rito-abrir-conversa'); setSelecionadaId(n); } };
    window.addEventListener('rito:abrir-conversa', abrir);
    return () => window.removeEventListener('rito:abrir-conversa', abrir);
  }, []);

  const [detalhe, setDetalhe] = useState<{
    conversa: WaConversaInbox & { cliente_email?: string | null; cliente_telefone?: string | null };
    mensagens: WaMensagem[];
    notas: WaNotaInterna[];
    processos: Array<{ id: number; numero_cnj: string; classe: string | null; tribunal: string | null }>;
  } | null>(null);

  const [modoComposer, setModoComposer] = useState<'mensagem' | 'nota'>('mensagem');
  const [rascunho, setRascunho] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  // Novo setor rápido (dono)
  const [modalSetor, setModalSetor] = useState(false);
  const [novoSetorNome, setNovoSetorNome] = useState('');
  const [novoSetorCor, setNovoSetorCor] = useState('#17191e');

  // Simulador de atendimento
  const [simuladorAberto, setSimuladorAberto] = useState(false);
  const [simNome, setSimNome] = useState('João Paulo (Simulador)');
  const [simNumero, setSimNumero] = useState('11998765432');
  const [simTexto, setSimTexto] = useState('');
  const [simOcupado, setSimOcupado] = useState(false);
  const [simPassos, setSimPassos] = useState<Array<{ tipo: 'entrou' | 'setor' | 'ia' | 'equipe'; texto: string }>>([]);
  const [simResposta, setSimResposta] = useState<string | null>(null);
  const [simConversaId, setSimConversaId] = useState<number | null>(null);

  // equipe no mesmo número (como na GPI): assinatura, puxar a conversa e respostas rápidas
  const [eu, setEu] = useState<{ id: number; nome: string; dono: boolean } | null>(null);
  const [assinarEquipe, setAssinarEquipe] = useState(true);
  const [respostas, setRespostas] = useState<WaRespostaRapida[]>([]);
  const [respostasCarregadas, setRespostasCarregadas] = useState(false);
  const [podeEditarEscritorio, setPodeEditarEscritorio] = useState(false);
  const [seletorAberto, setSeletorAberto] = useState(false);
  const [gerenciarAberto, setGerenciarAberto] = useState(false);
  const [avisosAberto, setAvisosAberto] = useState(false);
  const [contatoAberto, setContatoAberto] = useState(false);
  const caixaTextoRef = useRef<HTMLTextAreaElement>(null);
  const [anexo, setAnexo] = useState<File | null>(null);
  const seletorArquivoRef = useRef<HTMLInputElement>(null);
  const gravador = useGravadorAudio((msg) => setErro(msg));

  const fimMensagensRef = useRef<HTMLDivElement>(null);

  const carregarInbox = useCallback(async () => {
    try {
      const r = await atendimentoWhatsappApi.inbox();
      setConversas(r.conversas);
      setContadores(r.contadores);
      setSetores(r.setores);
      setEquipe(r.equipe);
      setConexao(r.conexao);
      setIaLigadaGlobal(r.ia_ligada);
      setEu(r.eu);
      setAssinarEquipe(r.assinar_equipe);
      setSelecionadaId((atual) => atual ?? r.conversas[0]?.id ?? null);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar conversas.');
    } finally {
      setCarregando(false);
    }
  }, []);

  // conversa aberta agora: a resposta de uma consulta antiga (de outra conversa) não sobrescreve a tela
  const selecionadaRef = useRef<number | null>(null);
  selecionadaRef.current = selecionadaId;

  const carregarDetalhe = useCallback(async (id: number, silencioso = false) => {
    try {
      const novo = await atendimentoWhatsappApi.detalhe(id);
      if (selecionadaRef.current !== id) return;
      // na atualização automática, nada mudou → não redesenha (mídia, rolagem e texto digitado ficam como estão)
      setDetalhe((velho) => (velho && JSON.stringify(velho) === JSON.stringify(novo) ? velho : novo));
    } catch (err) {
      if (!silencioso) setErro(err instanceof ErroApi ? err.message : 'Erro ao abrir conversa.');
    }
  }, []);

  useEffect(() => {
    void carregarInbox();
    // a cada 6 s: a lista e as mensagens da conversa aberta. Aba escondida não consulta; e uma consulta não começa
    // antes da anterior acabar (servidor lento não empilha pedidos)
    let emCurso = false;
    const timer = window.setInterval(() => {
      if (document.hidden || emCurso) return;
      emCurso = true;
      const aberta = selecionadaRef.current;
      void Promise.all([carregarInbox(), aberta ? carregarDetalhe(aberta, true) : null]).finally(() => { emCurso = false; });
    }, 6000);
    return () => window.clearInterval(timer);
  }, [carregarInbox, carregarDetalhe]);

  useEffect(() => {
    if (!selecionadaId) {
      setDetalhe(null);
      return;
    }
    void carregarDetalhe(selecionadaId);
  }, [selecionadaId, carregarDetalhe]);

  // rolagem: desce ao abrir a conversa e quando chega mensagem, mas só se a pessoa já estava no fim
  // (quem subiu para ler o histórico não é puxado para baixo pela atualização automática)
  const listaMensagensRef = useRef<HTMLDivElement>(null);
  const pertoDoFim = useRef(true);
  const conversaRolada = useRef<number | null>(null);
  useEffect(() => {
    const el = listaMensagensRef.current;
    if (!el || !detalhe) return;
    const trocou = conversaRolada.current !== detalhe.conversa.id;
    conversaRolada.current = detalhe.conversa.id;
    if (trocou || pertoDoFim.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: trocou ? 'auto' : 'smooth' });
      pertoDoFim.current = true;
    }
  }, [detalhe?.conversa.id, detalhe?.mensagens.length, detalhe?.notas.length]);

  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return conversas.filter((c) => {
      if (vista === 'resolvidas') {
        if (c.status !== 'resolvida') return false;
      } else if (vista === 'assistente') {
        // conversas que o assistente de atendimento está conduzindo (mesmo número, fora das filas da equipe)
        if (!c.com_assistente || c.status === 'resolvida') return false;
      } else {
        if (c.com_assistente) return false;
        if (c.status === 'resolvida') return false;
        if (vista === 'aguardando' && !c.aguardando_equipe_desde && c.vez !== 'escritorio') return false;
        if (vista === 'minhas' && c.responsavel_id !== sessao.usuario.id) return false;
      }
      if (setorFiltro !== 'todos' && c.setor_id !== setorFiltro) return false;
      if (numeroFiltro === 'principal' && c.numero_id) return false;
      if (typeof numeroFiltro === 'number' && c.numero_id !== numeroFiltro) return false;
      if (q) {
        const alvo = `${c.cliente_nome || ''} ${c.nome || ''} ${c.numero || ''} ${c.ultima_mensagem || ''}`.toLowerCase();
        if (!alvo.includes(q)) return false;
      }
      return true;
    });
  }, [conversas, vista, setorFiltro, busca, sessao.usuario.id]);

  const timeline = useMemo(() => {
    if (!detalhe) return [];
    const itens: Array<
      | { tipo: 'msg'; id: string; criado_em: string; dado: WaMensagem }
      | { tipo: 'nota'; id: string; criado_em: string; dado: WaNotaInterna }
    > = [
      ...detalhe.mensagens.map((m) => ({ tipo: 'msg' as const, id: `m-${m.id}`, criado_em: m.criado_em, dado: m })),
      ...detalhe.notas.map((n) => ({ tipo: 'nota' as const, id: `n-${n.id}`, criado_em: n.criado_em, dado: n })),
    ];
    itens.sort((a, b) => Date.parse(a.criado_em) - Date.parse(b.criado_em));
    return itens;
  }, [detalhe]);

  // mídia: arquivo anexado (📎) ou áudio gravado (🎤). O texto da caixa vira a legenda (o áudio não tem legenda).
  async function enviarMidia(arquivo: Blob, nome: string, voz: boolean) {
    if (!selecionadaId || enviando) return;
    if (arquivo.size > 16 * 1024 * 1024) { setErro('Arquivo acima de 16 MB.'); return; }
    setEnviando(true);
    setErro(null);
    try {
      const legenda = voz ? undefined : rascunho.trim() || undefined;
      await atendimentoWhatsappApi.enviarMidia(selecionadaId, { arquivo_base64: await paraBase64(arquivo), nome, legenda, voz });
      if (legenda) setRascunho('');
      setAnexo(null);
      gravador.limpar();
      onAtualizarResumo();
      pertoDoFim.current = true; // quem envia quer ver a própria mensagem
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível enviar o arquivo.');
    } finally {
      setEnviando(false);
    }
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (modoComposer === 'mensagem' && anexo) { await enviarMidia(anexo, anexo.name, false); return; }
    if (modoComposer === 'mensagem' && gravador.audio) { await enviarMidia(gravador.audio.blob, gravador.audio.nome, true); return; }
    if (!selecionadaId || !rascunho.trim() || enviando) return;
    setEnviando(true);
    setErro(null);
    const textoEnvio = rascunho.trim();
    try {
      if (modoComposer === 'nota') {
        await atendimentoWhatsappApi.adicionarNota(selecionadaId, textoEnvio);
        setAviso('Nota interna registrada (visível apenas para a equipe).');
      } else {
        await atendimentoWhatsappApi.responder(selecionadaId, textoEnvio);
        onAtualizarResumo();
      }
      setRascunho('');
      pertoDoFim.current = true; // quem envia quer ver a própria mensagem
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível enviar.');
    } finally {
      setEnviando(false);
    }
  }

  const carregarRespostas = useCallback(async () => {
    try {
      const r = await atendimentoWhatsappApi.respostas();
      setRespostas(r.respostas);
      setPodeEditarEscritorio(r.pode_editar_escritorio);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar as respostas rápidas.');
    } finally {
      setRespostasCarregadas(true);
    }
  }, []);

  // Ctrl+/ (ou Cmd+/) abre as respostas rápidas de qualquer lugar da tela
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setModoComposer('mensagem');
        setSeletorAberto(true);
        if (!respostasCarregadas) void carregarRespostas();
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [respostasCarregadas, carregarRespostas]);

  // digitando "/atalho" no começo da caixa: sugestões (Enter ou Tab escolhe a primeira)
  const termoBarra = modoComposer === 'mensagem' ? /^\/(\S*)$/.exec(rascunho)?.[1] ?? null : null;
  const sugestoesBarra = useMemo(
    () => (termoBarra === null ? [] : filtrarRespostas(respostas, termoBarra).slice(0, 5)),
    [respostas, termoBarra],
  );
  useEffect(() => {
    if (termoBarra !== null && !respostasCarregadas) void carregarRespostas();
  }, [termoBarra, respostasCarregadas, carregarRespostas]);

  async function escolherResposta(r: WaRespostaRapida) {
    setSeletorAberto(false);
    try {
      const { texto } = await atendimentoWhatsappApi.usarResposta(r.id, selecionadaId);
      // "/atalho" é trocado pelo texto; com algo já escrito, entra numa linha nova
      setRascunho((atual) => (/^\/\S*$/.test(atual) || !atual.trim() ? texto : `${atual.replace(/\s+$/, '')}\n${texto}`));
      setModoComposer('mensagem');
      window.setTimeout(() => caixaTextoRef.current?.focus(), 0);
      setRespostas((lista) => lista.map((x) => (x.id === r.id ? { ...x, usos: x.usos + 1 } : x)));
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao usar a resposta rápida.');
    }
  }

  async function puxarOuSoltar(acao: 'puxar' | 'soltar') {
    if (!selecionadaId) return;
    setErro(null);
    try {
      await (acao === 'puxar' ? atendimentoWhatsappApi.puxar(selecionadaId) : atendimentoWhatsappApi.soltar(selecionadaId));
      setAviso(acao === 'puxar' ? 'A conversa está com você (assistente pausado nela).' : 'Você soltou a conversa.');
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
      onAtualizarResumo();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível mudar o responsável.');
    }
  }

  async function alternarAssinatura() {
    try {
      const r = await atendimentoWhatsappApi.assinatura(!assinarEquipe);
      setAssinarEquipe(r.assinar_equipe);
      setAviso(r.assinar_equipe ? 'As mensagens da equipe saem com o nome de quem respondeu.' : 'As mensagens da equipe saem sem o nome.');
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao mudar a assinatura.');
    }
  }

  async function atualizarConversa(
    dados: Parameters<typeof atendimentoWhatsappApi.atualizarConversa>[1],
    msgOk?: string,
  ) {
    if (!selecionadaId) return;
    setErro(null);
    try {
      await atendimentoWhatsappApi.atualizarConversa(selecionadaId, dados);
      if (msgOk) setAviso(msgOk);
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
      onAtualizarResumo();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao atualizar conversa.');
    }
  }

  async function alternarIaConversa(ligar: boolean) {
    if (!selecionadaId) return;
    try {
      await atendimentoWhatsappApi.alternarIaConversa(selecionadaId, ligar);
      setAviso(ligar ? 'Assistente reativado nesta conversa.' : 'Você assumiu a conversa (IA pausada).');
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao alterar assistente.');
    }
  }

  async function preencherResumoProcesso(processoId: number) {
    setErro(null);
    try {
      const r = await atendimentoWhatsappApi.resumoProcesso(processoId);
      setModoComposer('mensagem');
      setRascunho(r.texto);
      setAviso(r.aviso);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível gerar resumo do processo.');
    }
  }

  async function criarSetor(e: FormEvent) {
    e.preventDefault();
    if (!novoSetorNome.trim()) return;
    try {
      await atendimentoWhatsappApi.criarSetor({ nome: novoSetorNome.trim(), cor: novoSetorCor });
      setNovoSetorNome('');
      setModalSetor(false);
      setAviso('Setor criado.');
      await carregarInbox();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao criar setor.');
    }
  }

  async function enviarSimulador(textoMsg: string) {
    const t = textoMsg.trim();
    if (!t || simOcupado) return;
    setSimOcupado(true);
    setSimTexto('');
    setErro(null);
    try {
      const res = await atendimentoWhatsappApi.simular({ numero: simNumero, nome: simNome, texto: t, numero_id: simNumeroId || undefined });
      setSimPassos(res.passos);
      setSimResposta(res.resposta?.texto || null);
      if (res.conversa?.id) {
        setSimConversaId(res.conversa.id);
        setSelecionadaId(res.conversa.id);
      }
      await carregarInbox();
      if (res.conversa?.id) await carregarDetalhe(res.conversa.id);
      onAtualizarResumo();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao simular mensagem.');
    } finally {
      setSimOcupado(false);
    }
  }

  const conv = detalhe?.conversa || null;

  return (
    <div className="space-y-4">
      {!embutido && <div className="flex flex-wrap items-center justify-between gap-3">
        {!embutido ? (
          <div>
            <h1 className="font-marca text-3xl font-semibold tracking-tight text-[#1c2026]">Atendimento WhatsApp</h1>
            <p className="text-xs text-neutral-500 mt-0.5">
              Inbox multiequipe por setores jurídicos, notas internas privadas e assistente integrado aos processos.
            </p>
          </div>
        ) : <div />}

        <div className="flex flex-wrap items-center gap-2">
          {/* dentro da página WhatsApp a situação da conexão já aparece no topo */}
          {!embutido && <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium border ${
              conexao?.conectado
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {conexao?.conectado ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {conexao?.conectado ? `Conectado · ${conexao.nome || 'WhatsApp'}` : 'Desconectado'}
          </span>}

        </div>
      </div>}

      {erro && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-800 flex items-center justify-between gap-2">
          <span>{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {aviso && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Assistente de atendimento: vem desligado, liga aqui */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <BotaoAssistente />
      </div>

      {/* Barra de setores */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSetorFiltro('todos')}
          className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
            setorFiltro === 'todos'
              ? 'bg-[#1c2026] text-white'
              : 'bg-white border border-black/[0.07] text-neutral-600 hover:text-[#1c2026]'
          }`}
        >
          Todos os setores ({contadores.abertas})
        </button>
        {setores.map((s) => {
          const qtd = conversas.filter((c) => c.status !== 'resolvida' && !c.com_assistente && c.setor_id === s.id).length;
          const ativo = setorFiltro === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setSetorFiltro(s.id)}
              className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                ativo
                  ? 'bg-[#1c2026] text-white'
                  : 'bg-white border border-black/[0.07] text-neutral-600 hover:text-[#1c2026]'
              }`}
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.cor }} />
              {s.nome}
              <span className={`text-[10px] ${ativo ? 'text-white/75' : 'text-neutral-400'}`}>{qtd}</span>
            </button>
          );
        })}
        {sessao.permissoes.admin && (
          <button
            type="button"
            onClick={() => setModalSetor((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full bg-[#f6f5f2] border border-dashed border-black/20 px-3 py-1.5 text-xs font-medium text-neutral-600 hover:text-[#1c2026] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Novo setor
          </button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setNumerosAberto(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1c2026] hover:bg-neutral-50 transition cursor-pointer"
          >
            <Phone className="w-3.5 h-3.5" />
            Números{numeros.length ? ` (${numeros.length + 1})` : ''}
          </button>
          {conexao?.provedor === 'simulador' && (
            <button
              type="button"
              onClick={() => setSimuladorAberto(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-neutral-800 transition cursor-pointer shadow-xs"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Testar atendimento
            </button>
          )}

          {sessao.permissoes.juridico && (
            <button
              type="button"
              onClick={() => setAvisosAberto(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1c2026] hover:bg-neutral-50 transition cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5" />
              Avisos aos clientes
            </button>
          )}
        </div>
      </div>

      {modalSetor && sessao.permissoes.admin && (
        <form onSubmit={(e) => void criarSetor(e)} className="rounded-2xl bg-white border border-black/[0.08] p-3.5 flex flex-wrap items-center gap-3">
          <input
            value={novoSetorNome}
            onChange={(e) => setNovoSetorNome(e.target.value)}
            placeholder="Nome do setor (ex.: Previdenciário)"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setModalSetor(false);
                setNovoSetorNome('');
              }
            }}
            className="flex-1 min-w-[200px] rounded-xl bg-[#faf9f6] border border-black/10 px-3 py-2 text-xs"
          />
          <div className="flex items-center gap-1.5">
            {CORES_SETOR.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setNovoSetorCor(c)}
                className={`w-5 h-5 rounded-full cursor-pointer ${novoSetorCor === c ? 'ring-2 ring-offset-2 ring-[#1c2026]' : ''}`}
                style={{ backgroundColor: c }}
                aria-label={`Cor ${c}`}
              />
            ))}
          </div>
          <button
            type="submit"
            disabled={!novoSetorNome.trim()}
            className="rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            Salvar setor
          </button>
          <button
            type="button"
            onClick={() => {
              setModalSetor(false);
              setNovoSetorNome('');
            }}
            className="rounded-full border border-black/10 bg-white px-4 py-2 text-xs font-medium text-neutral-600 hover:text-[#1c2026] cursor-pointer"
          >
            Cancelar
          </button>
        </form>
      )}

      {numeros.length > 0 && (
        <div className="k-numeros-filtro" role="tablist" aria-label="Número do escritório">
          <Phone className="w-3.5 h-3.5" />
          {([['todos', 'Todos os números'], ['principal', 'Principal']] as const).map(([id, rotulo]) => (
            <button key={id} type="button" data-ativo={numeroFiltro === id} onClick={() => setNumeroFiltro(id)}>{rotulo}</button>
          ))}
          {numeros.map((n) => (
            <button key={n.id} type="button" data-ativo={numeroFiltro === n.id} onClick={() => setNumeroFiltro(n.id)}>
              <i style={{ background: n.conectado ? 'var(--sl-ok)' : 'var(--sl-acento)' }} />{n.nome}
              <span>{conversas.filter((c) => c.numero_id === n.id && c.status !== 'resolvida').length}</span>
            </button>
          ))}
        </div>
      )}
      {numerosAberto && <NumerosWhatsapp onFechar={() => setNumerosAberto(false)} onMudou={() => { carregarNumeros(); void carregarInbox(); }} />}

      {/* Split-View Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-4 lg:h-[calc(100vh-286px)] min-h-[560px]">
        {/* Coluna esquerda */}
        <section className="rounded-[22px] bg-[var(--sl-interno)] flex flex-col overflow-hidden min-h-0">
          <div className="p-3.5 border-b border-black/[0.06] space-y-2.5">
            <div className="grid grid-cols-5 gap-1 bg-[#f6f5f2] p-1 rounded-2xl text-[11px] font-medium">
              {([
                ['aguardando', `Fila (${contadores.aguardando})`],
                ['minhas', `Meus (${contadores.minhas})`],
                ['abertas', `Abertas (${contadores.abertas})`],
                ['resolvidas', `Fim (${contadores.resolvidas})`],
                ['assistente', `Assistente (${contadores.assistente ?? 0})`],
              ] as const).map(([id, rotulo]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setVista(id)}
                  className={`rounded-xl py-1.5 px-1 transition cursor-pointer truncate ${
                    vista === id ? 'bg-white text-[#1c2026] shadow-xs font-semibold' : 'text-neutral-500 hover:text-[#1c2026]'
                  }`}
                >
                  {rotulo}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar contato, telefone ou mensagem..."
                className="w-full rounded-full bg-[#f6f5f2] pl-9 pr-3 py-2 text-xs text-[#1c2026] placeholder:text-neutral-400 focus:outline-none focus:ring-1 focus:ring-[#1c2026]"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-black/[0.05]">
            {carregando ? (
              <div className="p-6 text-center text-xs text-neutral-400">Carregando conversas...</div>
            ) : filtradas.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <Inbox className="w-7 h-7 text-neutral-300 mx-auto" />
                <div className="text-xs text-neutral-500">Nenhuma conversa nesta fila.</div>
                {conexao?.provedor === 'simulador' && (
                  <button
                    type="button"
                    onClick={() => setSimuladorAberto(true)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#f6f5f2] px-3.5 py-1.5 text-xs font-medium text-[#1c2026] hover:bg-neutral-200 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5" /> Simular mensagem de cliente
                  </button>
                )}
              </div>
            ) : (
              filtradas.map((c) => {
                const titulo = c.cliente_nome || c.nome || formatarTelefoneBr(c.numero);
                const sel = c.id === selecionadaId;
                const esperando = c.status !== 'resolvida' && (c.aguardando_equipe_desde || c.vez === 'escritorio');
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelecionadaId(c.id)}
                    className={`w-full text-left px-4 py-3.5 flex items-start gap-3 transition cursor-pointer ${
                      sel ? 'bg-[#f6f5f2]' : 'hover:bg-[#faf9f6]'
                    }`}
                  >
                    <span className={`w-10 h-10 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${tomAvatar(titulo)}`}>
                      {iniciais(titulo)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1">
                          {c.canal === 'instagram' && <Instagram className="h-3 w-3 shrink-0 text-current opacity-70" aria-label="Instagram" />}
                          <span className="text-xs font-semibold text-[#1c2026] truncate">{titulo}</span>
                        </span>
                        <span className="text-[10px] text-neutral-400 shrink-0">
                          {horaCurta(c.ultima_entrada_em || c.ultima_saida_em)}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-500 truncate mt-0.5">
                        {c.ultima_mensagem || 'Sem mensagens'}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        {c.numero_nome && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] text-white px-2 py-0.5 text-[10px] font-medium" title="Número do escritório em que o cliente escreveu">
                            <Phone className="w-2.5 h-2.5" />
                            {c.numero_nome}
                          </span>
                        )}
                        {c.setor_nome && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white border border-black/[0.07] px-2 py-0.5 text-[10px] font-medium text-neutral-600">
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c.setor_cor || '#5d6068' }} />
                            {c.setor_nome}
                          </span>
                        )}
                        {esperando && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#fde5dd] text-[#b54e35] px-2 py-0.5 text-[10px] font-semibold">
                            <Clock className="w-2.5 h-2.5" />
                            Sua vez · {textoEspera(c.aguardando_equipe_desde || c.ultima_entrada_em)}
                          </span>
                        )}
                        {c.com_assistente ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 text-emerald-800 px-2 py-0.5 text-[10px]">
                            <Bot className="w-2.5 h-2.5" /> Assistente
                          </span>
                        ) : c.ia_pausada ? (
                          <span className="rounded-full bg-neutral-100 text-neutral-600 px-2 py-0.5 text-[10px]">
                            Humano
                          </span>
                        ) : iaLigadaGlobal ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-50 text-indigo-700 px-2 py-0.5 text-[10px]">
                            <Bot className="w-2.5 h-2.5" /> IA
                          </span>
                        ) : null}
                        {c.nao_lidas > 0 && (
                          <span className="ml-auto rounded-full bg-[#e07a5f] text-white px-1.5 py-0.5 text-[10px] font-bold">
                            {c.nao_lidas}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Coluna direita */}
        <section className="rounded-[22px] bg-[var(--sl-interno)] flex flex-col overflow-hidden min-h-0">
          {!conv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
              <MessageCircle className="w-10 h-10 text-neutral-300" />
              <div className="text-sm font-medium text-neutral-600">Selecione uma conversa à esquerda</div>
              <p className="text-xs text-neutral-400 max-w-sm">
                As mensagens do WhatsApp, transferências de setor e notas internas da equipe aparecem aqui.
              </p>
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-3 bg-[#faf9f6]">
                {/* clicar no nome (ou na foto) abre o detalhe do contato, que já puxa o cliente e os processos */}
                <button
                  type="button"
                  onClick={() => setContatoAberto(true)}
                  title="Ver o contato, o cliente e os processos"
                  className="flex items-center gap-3 min-w-0 text-left rounded-2xl -m-1 p-1 hover:bg-black/[0.03] transition cursor-pointer"
                >
                  <span
                    className={`w-10 h-10 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${tomAvatar(
                      conv.cliente_nome || conv.nome || 'C',
                    )}`}
                  >
                    {iniciais(conv.cliente_nome || conv.nome || 'C')}
                  </span>
                  <span className="min-w-0 block">
                    <span className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#1c2026] truncate hover:underline">
                        {conv.cliente_nome || conv.nome || formatarTelefoneBr(conv.numero)}
                      </h2>
                      {conv.canal === 'instagram' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#f2f2f4] text-[#17191e] px-2 py-0.5 text-[10px] font-semibold">
                          <Instagram className="h-3 w-3" /> Instagram
                        </span>
                      )}
                      {conv.cliente_id && (
                        <span className="rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5 text-[10px] font-semibold">
                          Cliente vinculado
                        </span>
                      )}
                    </span>
                    <span className="block text-[11px] text-neutral-500">
                      {formatarTelefoneBr(conv.numero)}
                      {conv.responsavel_nome ? ` · Responsável: ${conv.responsavel_nome}` : ' · Sem responsável'}
                    </span>
                  </span>
                </button>

                <div className="k-wa-acoes flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label="Setor da conversa"
                    value={conv.setor_id ?? ''}
                    onChange={(e) =>
                      void atualizarConversa(
                        { setor_id: e.target.value ? Number(e.target.value) : null },
                        'Setor atualizado.',
                      )
                    }
                    className="rounded-full bg-white border border-black/10 px-3 py-1.5 text-[11px] font-medium text-[#1c2026] cursor-pointer"
                  >
                    <option value="">Sem setor</option>
                    {setores.map((s) => (
                      <option key={s.id} value={s.id}>
                        Setor: {s.nome}
                      </option>
                    ))}
                  </select>

                  {conv.responsavel_id === eu?.id ? (
                    <button
                      type="button"
                      onClick={() => void puxarOuSoltar('soltar')}
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium border bg-white text-neutral-700 border-black/10 hover:bg-neutral-50 transition cursor-pointer"
                    >
                      <UserRound className="w-3.5 h-3.5" /> Soltar conversa
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void puxarOuSoltar('puxar')}
                      title={conv.responsavel_nome ? `Está com ${conv.responsavel_nome}: puxar tira dela(e) e passa para você` : 'Fica com você e pausa o assistente nesta conversa'}
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium bg-[#1c2026] text-white hover:bg-neutral-800 transition cursor-pointer"
                    >
                      <Hand className="w-3.5 h-3.5" /> Puxar para mim
                    </button>
                  )}

                  {eu?.dono && (
                  <select
                    aria-label="Responsável pela conversa"
                    value={conv.responsavel_id ?? ''}
                    onChange={(e) =>
                      void atualizarConversa(
                        { responsavel_id: e.target.value ? Number(e.target.value) : null },
                        'Responsável atualizado.',
                      )
                    }
                    className="rounded-full bg-white border border-black/10 px-3 py-1.5 text-[11px] font-medium text-[#1c2026] cursor-pointer"
                  >
                    <option value="">Sem responsável</option>
                    {equipe.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                  </select>
                  )}

                  <button
                    type="button"
                    onClick={() => void alternarIaConversa(conv.ia_pausada)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium border transition cursor-pointer ${
                      conv.ia_pausada
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                        : 'bg-white text-neutral-700 border-black/10 hover:bg-neutral-50'
                    }`}
                  >
                    {conv.ia_pausada ? <Bot className="w-3.5 h-3.5" /> : <Hand className="w-3.5 h-3.5" />}
                    {conv.ia_pausada ? 'Religar IA' : 'Assumir (pausar IA)'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void atualizarConversa(
                        { status: conv.status === 'resolvida' ? 'aberta' : 'resolvida' },
                        conv.status === 'resolvida' ? 'Conversa reaberta.' : 'Conversa marcada como resolvida.',
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                      conv.status === 'resolvida'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}
                  >
                    {conv.status === 'resolvida' ? (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" /> Reabrir
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Resolver
                      </>
                    )}
                  </button>
                </div>
              </div>

              {detalhe && detalhe.processos.length > 0 && (
                <div className="px-5 py-2 bg-[#f6f5f2] border-b border-black/[0.05] flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-medium text-neutral-500">
                    <Briefcase className="w-3 h-3" /> Gerar resumo de processo:
                  </span>
                  {detalhe.processos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void preencherResumoProcesso(p.id)}
                      className="rounded-full bg-white border border-black/[0.08] px-2.5 py-1 text-[11px] font-medium text-[#1c2026] hover:border-[#e07a5f] transition cursor-pointer"
                    >
                      {p.numero_cnj}
                    </button>
                  ))}
                </div>
              )}

              <div
                ref={listaMensagensRef}
                onScroll={(e) => { const el = e.currentTarget; pertoDoFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
                className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-3 bg-[#f6f5f2]/60"
              >
                {timeline.length === 0 ? (
                  <div className="text-center text-xs text-neutral-400 py-8">Nenhuma mensagem nesta conversa ainda.</div>
                ) : (
                  timeline.map((item) => {
                    if (item.tipo === 'nota') {
                      const n = item.dado;
                      return (
                        <div key={item.id} className="flex justify-center">
                          <div className="max-w-lg w-full rounded-2xl bg-amber-50 border border-amber-200/80 px-4 py-2.5 text-xs text-amber-950 shadow-2xs">
                            <div className="flex items-center justify-between gap-2 text-[10px] font-semibold text-amber-700 mb-1">
                              <span className="inline-flex items-center gap-1">
                                <StickyNote className="w-3 h-3" />
                                Nota interna · {n.usuario_nome || 'Equipe'} (não enviada ao cliente)
                              </span>
                              <span>{horaCurta(n.criado_em)}</span>
                            </div>
                            <p className="whitespace-pre-wrap">{n.texto}</p>
                          </div>
                        </div>
                      );
                    }

                    const m = item.dado;
                    const entrada = m.direcao === 'entrada';
                    const ehIa = m.autor === 'ia' || m.autor === 'modelo';
                    return (
                      <div key={item.id} className={`flex ${entrada ? 'justify-start' : 'justify-end'}`}>
                        <div
                          className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed shadow-2xs ${
                            entrada
                              ? 'bg-white border border-black/[0.07] text-[#1c2026] rounded-tl-md'
                              : ehIa
                                ? 'bg-[var(--r-sup-3)] border border-indigo-200/70 text-[#1c2026] rounded-tr-md'
                                : 'bg-[#1c2026] text-white rounded-tr-md'
                          }`}
                        >
                          {!entrada && (
                            <div
                              className={`text-[10px] font-semibold mb-1 flex items-center gap-1 ${
                                ehIa ? 'text-indigo-700' : 'text-white/70'
                              }`}
                            >
                              {ehIa ? (
                                <>
                                  <Bot className="w-3 h-3" /> Assistente do escritório ({m.autor})
                                </>
                              ) : (
                                <>
                                  <UserRound className="w-3 h-3" /> {m.usuario_nome || 'Equipe'}
                                </>
                              )}
                            </div>
                          )}
                          {m.midia && <MidiaNaMensagem midia={m.midia} clara={entrada} />}
                          {!(m.midia && ehRotuloDeMidia(m.texto)) && <TextoWhatsapp texto={m.texto} />}
                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                              entrada ? 'text-neutral-400' : ehIa ? 'text-indigo-500' : 'text-white/60'
                            }`}
                          >
                            <span>{horaCurta(m.criado_em)}</span>
                            {!entrada && <CheckCheck className="w-3 h-3" />}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={fimMensagensRef} />
              </div>

              <div className="p-4 border-t border-black/[0.06] bg-white space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-full bg-[#f6f5f2] p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setModoComposer('mensagem')}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 transition cursor-pointer ${
                        modoComposer === 'mensagem' ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
                      }`}
                    >
                      <MessageCircle className="w-3 h-3" /> Mensagem WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => setModoComposer('nota')}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 transition cursor-pointer ${
                        modoComposer === 'nota' ? 'bg-amber-500 text-white' : 'text-neutral-600'
                      }`}
                    >
                      <StickyNote className="w-3 h-3" /> Nota interna
                    </button>
                  </div>

                  {modoComposer === 'mensagem' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="text-neutral-400">
                        {assinarEquipe ? `Sai como "*${(eu?.nome || '').replace(/^((dr|dra|sr|sra)\.?\s+)+/i, '').split(' ')[0]}:* ..."` : 'Sai sem o seu nome'}
                      </span>
                      {eu?.dono && (
                        <button type="button" onClick={() => void alternarAssinatura()} className="font-medium text-[#1c2026] hover:underline cursor-pointer">
                          {assinarEquipe ? 'tirar o nome' : 'assinar com o nome'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <form onSubmit={(e) => void enviar(e)} className="relative flex items-end gap-2">
                  {seletorAberto && modoComposer === 'mensagem' && (
                    <SeletorRespostas
                      respostas={respostas}
                      carregando={!respostasCarregadas}
                      onEscolher={(r) => void escolherResposta(r)}
                      onFechar={() => setSeletorAberto(false)}
                      onGerenciar={() => {
                        setSeletorAberto(false);
                        setGerenciarAberto(true);
                      }}
                    />
                  )}
                  {!seletorAberto && termoBarra !== null && (
                    <div className="absolute bottom-full left-0 mb-2 w-[min(24rem,90vw)] rounded-2xl bg-white border border-black/10 shadow-lg z-20 p-1.5">
                      {!respostasCarregadas ? (
                        <div className="p-2 text-[11px] text-neutral-500">Carregando respostas...</div>
                      ) : sugestoesBarra.length ? (
                        sugestoesBarra.map((r, i) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => void escolherResposta(r)}
                            className={`w-full text-left rounded-xl px-2.5 py-1.5 text-xs cursor-pointer ${i === 0 ? 'bg-[#f6f5f2]' : 'hover:bg-[#f6f5f2]'}`}
                          >
                            <span className="font-medium text-[#1c2026]">{r.titulo}</span>
                            {r.atalho && <span className="ml-2 font-mono text-[10px] text-[#e07a5f]">/{r.atalho}</span>}
                            <div className="text-[10px] text-neutral-500 truncate">{r.texto}</div>
                          </button>
                        ))
                      ) : (
                        <div className="p-2 text-[11px] text-neutral-500">Nenhuma resposta com /{termoBarra}.</div>
                      )}
                    </div>
                  )}
                  {modoComposer === 'mensagem' && (
                    <button
                      type="button"
                      aria-label="Respostas rápidas (Ctrl+/)"
                      title="Respostas rápidas (Ctrl+/ ou digite /)"
                      onClick={() => {
                        setSeletorAberto((a) => !a);
                        if (!respostasCarregadas) void carregarRespostas();
                      }}
                      className="inline-flex items-center justify-center rounded-2xl border border-black/10 bg-white w-11 h-11 hover:bg-[#f6f5f2] transition cursor-pointer shrink-0"
                    >
                      <Zap className="w-4 h-4 text-[#e07a5f]" />
                    </button>
                  )}
                  {modoComposer === 'mensagem' && gravador.estado === 'parado' && conv?.canal !== 'instagram' && (
                    <>
                      <button
                        type="button"
                        aria-label="Anexar arquivo (foto, vídeo, áudio ou documento)"
                        title="Anexar foto, vídeo, áudio ou documento (até 16 MB)"
                        onClick={() => seletorArquivoRef.current?.click()}
                        className="inline-flex items-center justify-center rounded-2xl border border-black/10 bg-white w-11 h-11 hover:bg-[#f6f5f2] transition cursor-pointer shrink-0"
                      >
                        <Paperclip className="w-4 h-4 text-neutral-600" />
                      </button>
                      <input
                        ref={seletorArquivoRef}
                        type="file"
                        hidden
                        accept="image/jpeg,image/png,image/webp,video/mp4,video/3gpp,audio/*,application/pdf,.docx,.xlsx,.pptx,.txt,.csv"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          e.target.value = '';
                          if (f && f.size > 16 * 1024 * 1024) { setErro('Arquivo acima de 16 MB.'); return; }
                          setAnexo(f);
                          window.setTimeout(() => caixaTextoRef.current?.focus(), 0);
                        }}
                      />
                    </>
                  )}
                  {modoComposer === 'mensagem' && gravador.estado === 'gravando' ? (
                    <div className="flex flex-1 items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-600" />
                      Gravando {relogioTexto(gravador.segundos)}
                      <button type="button" onClick={gravador.cancelar} className="ml-auto font-medium hover:underline cursor-pointer">Cancelar</button>
                      <button type="button" onClick={gravador.parar} className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1 font-medium text-white cursor-pointer">
                        <Square className="h-3 w-3" /> Parar
                      </button>
                    </div>
                  ) : modoComposer === 'mensagem' && gravador.audio ? (
                    <div className="flex flex-1 items-center gap-2 rounded-2xl border border-black/10 bg-[#faf9f6] px-3 py-1.5">
                      <audio controls src={gravador.audio.url} className="h-9 min-w-0 flex-1" />
                      <button type="button" onClick={gravador.cancelar} aria-label="Descartar o áudio" className="rounded-full p-1.5 hover:bg-neutral-200 cursor-pointer">
                        <Trash2 className="h-4 w-4 text-rose-600" />
                      </button>
                    </div>
                  ) : (
                  <div className="flex flex-1 flex-col gap-1.5">
                  {modoComposer === 'mensagem' && anexo && (
                    <div className="flex items-center gap-2 rounded-xl border border-black/10 bg-white px-3 py-1.5 text-[11px] text-[#1c2026]">
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-neutral-500" />
                      <span className="min-w-0 flex-1 truncate">{anexo.name}</span>
                      <span className="shrink-0 text-neutral-400">{anexo.size < 1048576 ? `${Math.max(1, Math.round(anexo.size / 1024))} KB` : `${(anexo.size / 1048576).toFixed(1)} MB`}</span>
                      <button type="button" onClick={() => setAnexo(null)} aria-label="Tirar o anexo" className="rounded-full p-0.5 hover:bg-neutral-100 cursor-pointer">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <textarea
                    ref={caixaTextoRef}
                    rows={2}
                    value={rascunho}
                    onChange={(e) => setRascunho(e.target.value)}
                    onKeyDown={(e) => {
                      if (termoBarra !== null && sugestoesBarra[0] && (e.key === 'Enter' || e.key === 'Tab')) {
                        e.preventDefault();
                        void escolherResposta(sugestoesBarra[0]);
                        return;
                      }
                      if (e.key === 'Escape' && termoBarra !== null) {
                        setRascunho('');
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void enviar(e);
                      }
                    }}
                    placeholder={
                      modoComposer === 'nota'
                        ? 'Escreva uma nota interna para os colegas do escritório (não vai para o cliente)...'
                        : anexo
                          ? 'Legenda (opcional). Enter envia o arquivo.'
                          : 'Escreva sua resposta... (Enter envia, Shift+Enter quebra linha, / ou Ctrl+/ para respostas rápidas)'
                    }
                    className={`flex-1 rounded-2xl border px-3.5 py-2.5 text-xs resize-none focus:outline-none ${
                      modoComposer === 'nota'
                        ? 'bg-amber-50/70 border-amber-300 text-amber-950 placeholder:text-amber-700/60'
                        : 'bg-[#faf9f6] border-black/10 text-[#1c2026] placeholder:text-neutral-400 focus:border-[#e07a5f]'
                    }`}
                  />
                  </div>
                  )}
                  {/* sem texto, anexo nem áudio: o botão vira o microfone (como no WhatsApp) */}
                  {modoComposer === 'mensagem' && gravador.estado === 'parado' && !anexo && !rascunho.trim() && conv?.canal !== 'instagram' ? (
                  <button
                    type="button"
                    onClick={() => void gravador.iniciar()}
                    aria-label="Gravar áudio"
                    title="Gravar mensagem de voz"
                    disabled={enviando}
                    className="inline-flex items-center gap-1.5 rounded-2xl bg-[#1c2026] px-4 py-3 text-xs font-medium text-white hover:bg-neutral-800 transition cursor-pointer disabled:opacity-40"
                  >
                    <Mic className="w-4 h-4" /> Gravar
                  </button>
                  ) : (
                  <button
                    type="submit"
                    disabled={enviando || gravador.estado === 'gravando' || (!rascunho.trim() && !anexo && !gravador.audio)}
                    className={`inline-flex items-center gap-1.5 rounded-2xl px-4 py-3 text-xs font-medium text-white transition cursor-pointer disabled:opacity-40 ${
                      modoComposer === 'nota'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#1c2026] hover:bg-neutral-800'
                    }`}
                  >
                    {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    {modoComposer === 'nota' ? 'Salvar nota' : 'Enviar'}
                  </button>
                  )}
                </form>
              </div>
            </>
          )}
        </section>
      </div>

      {avisosAberto && <AvisosClientes podeMudarModo={!!eu?.dono} onFechar={() => setAvisosAberto(false)} />}

      {contatoAberto && selecionadaId && (
        <DetalheContato
          conversaId={selecionadaId}
          podeVincular={sessao.permissoes.advogado}
          onFechar={() => setContatoAberto(false)}
          onMudou={() => { void carregarDetalhe(selecionadaId); void carregarInbox(); }}
        />
      )}

      {gerenciarAberto && (
        <GerenciarRespostas
          respostas={respostas}
          podeEscritorio={podeEditarEscritorio}
          onFechar={() => setGerenciarAberto(false)}
          onMudou={() => void carregarRespostas()}
        />
      )}

      {/* Modal "Testar atendimento" */}
      {simuladorAberto && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          onMouseDown={(e) => e.target === e.currentTarget && setSimuladorAberto(false)}
        >
          <div className="w-full max-w-xl rounded-3xl bg-white border border-black/10 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-black/[0.06] flex items-center justify-between gap-3 bg-[#faf9f6]">
              <div>
                <h2 className="text-base font-semibold text-[#1c2026] flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#e07a5f]" />
                  Testar atendimento (celular simulado do cliente)
                </h2>
                <p className="text-xs text-neutral-500">
                  Escreva como se fosse um cliente mandando WhatsApp. Nada sai para a internet — cai direto no inbox ao lado.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSimuladorAberto(false)}
                className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-neutral-600">Nome do cliente simulado</span>
                  <input
                    value={simNome}
                    onChange={(e) => setSimNome(e.target.value)}
                    className="w-full rounded-xl bg-[#faf9f6] border border-black/10 px-3 py-2 text-xs"
                  />
                </label>
                {numeros.some((n) => n.provedor === 'simulador' && n.ativo) && (
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] font-medium text-neutral-600">Chega pelo número do escritório</span>
                    <select
                      value={simNumeroId}
                      onChange={(e) => setSimNumeroId(e.target.value ? Number(e.target.value) : '')}
                      className="w-full rounded-xl bg-[#faf9f6] border border-black/10 px-3 py-2 text-xs"
                    >
                      <option value="">Número principal</option>
                      {numeros.filter((n) => n.provedor === 'simulador' && n.ativo).map((n) => <option key={n.id} value={n.id}>{n.nome}</option>)}
                    </select>
                  </label>
                )}
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-neutral-600">WhatsApp (DDD + número)</span>
                  <input
                    value={simNumero}
                    onChange={(e) => setSimNumero(e.target.value)}
                    className="w-full rounded-xl bg-[#faf9f6] border border-black/10 px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <div>
                <div className="text-[11px] font-medium text-neutral-500 mb-2">Clique num exemplo ou digite abaixo:</div>
                <div className="flex flex-wrap gap-1.5">
                  {EXEMPLOS_SIMULADOR.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      disabled={simOcupado}
                      onClick={() => void enviarSimulador(ex)}
                      className="rounded-full bg-[#f6f5f2] hover:bg-[#1c2026] hover:text-white px-3 py-1.5 text-[11px] font-medium text-neutral-700 transition cursor-pointer"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void enviarSimulador(simTexto);
                }}
                className="flex gap-2"
              >
                <input
                  value={simTexto}
                  onChange={(e) => setSimTexto(e.target.value)}
                  placeholder="Digite como se fosse o cliente..."
                  className="flex-1 rounded-full bg-[#faf9f6] border border-black/10 px-4 py-2.5 text-xs focus:outline-none focus:border-[#e07a5f]"
                />
                <button
                  type="submit"
                  disabled={simOcupado || !simTexto.trim()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-5 py-2.5 text-xs font-medium hover:bg-neutral-800 transition cursor-pointer disabled:opacity-40"
                >
                  {simOcupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Simular envio
                </button>
              </form>

              {simPassos.length > 0 && (
                <div className="rounded-2xl bg-[#f6f5f2] p-4 space-y-2.5">
                  <div className="text-[11px] font-semibold text-[#1c2026] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#e07a5f]" />
                    Caminho da mensagem no sistema
                  </div>
                  <div className="space-y-1.5">
                    {simPassos.map((p, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-xs text-neutral-700">
                        {p.tipo === 'entrou' && <Inbox className="w-3.5 h-3.5 text-neutral-500 shrink-0" />}
                        {p.tipo === 'setor' && <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                        {p.tipo === 'ia' && <Bot className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                        {p.tipo === 'equipe' && <Hand className="w-3.5 h-3.5 text-[#e07a5f] shrink-0" />}
                        <span>{p.texto}</span>
                      </div>
                    ))}
                  </div>
                  {simResposta && (
                    <div className="rounded-xl bg-white border border-black/[0.06] p-3 text-xs text-[#1c2026] whitespace-pre-wrap">
                      <div className="text-[10px] font-semibold text-indigo-600 mb-1">Resposta enviada ao cliente:</div>
                      {simResposta}
                    </div>
                  )}
                  {simConversaId && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelecionadaId(simConversaId);
                        setSimuladorAberto(false);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      Abrir conversa no Inbox →
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
