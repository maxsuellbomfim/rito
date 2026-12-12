import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import {
  BookMarked,
  Send,
  Briefcase,
  Calculator,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileSignature,
  FileText,
  Gavel,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  Plus,
  Radar,
  Receipt,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Timer,
  UserCog,
  Users,
  UsersRound,
  BarChart3,
  Wallet,
  X,
  Megaphone,
  Bot,
  UserPlus,
  BadgeCheck,
  MessagesSquare,
  HeartHandshake,
} from 'lucide-react';
import { authApi, radarApi, type Notificacao, type SessaoRito } from './lib/api';
import { atendimentoWhatsappApi } from './lib/api-atendimento';
import { formatarDataDiaMes, hojeIso } from './lib/format';
import { TelaAuth } from './components/TelaAuth';
import { Notificacoes } from './components/Notificacoes';
import { Avatar } from './components/Avatar';
import { RadarInicio, type SecaoDestino } from './components/RadarInicio';
import { AREA_DE, areaDe } from './components/AbasDaArea';
import { PaginaJurimetria } from './pages/Jurimetria';
import { SeletorEquipe } from './components/SeletorEquipe';
import { EVENTO_EQUIPE } from './lib/api-equipes';
import { PaginaClientes } from './pages/Clientes';
import { PaginaProcessos } from './pages/Processos';
import { PaginaPecas } from './pages/Pecas';
import { PaginaIntimacoes } from './pages/Intimacoes';
import { PaginaAgenda } from './pages/Agenda';
import { PaginaAssistente } from './pages/Assistente';
import { EVENTO_CONFIG_WHATSAPP, PaginaWhatsApp, type AbaWhatsApp } from './pages/WhatsApp';
import { PaginaConfiguracoes } from './pages/Configuracoes';
import { PaginaEquipeArea } from './pages/EquipeArea';
import { PaginaPraFazer } from './pages/PraFazer';
import { Pagina } from './ui/kit';
import { ChipCronometro } from './components/ChipCronometro';
import { PaginaCaso } from './pages/Caso';
import { verFaturamento } from './pages/Faturamento';
import { podeFaturar } from './lib/api-faturamento';
import { PaginaJurisprudencia } from './pages/Jurisprudencia';
import { PaginaFinanceiro, type AcaoFin, type FiltroFin } from './pages/Financeiro';
import { PaginaRelatorios } from './pages/Relatorios';
import { BuscaGlobal, type EscolhaBusca } from './components/BuscaGlobal';
import { PaginaChatEquipe } from './pages/ChatEquipe';
import { PaginaPedagio } from './pages/Pedagio';
import { MarcaRito } from './components/MarcaRito';
import { CONTRIBUIDORES } from './lib/pedagio';
import { marcarNotificacoes, notificacaoDaArea, useNotificacoes } from './lib/notificacoes-estado';
import { cargoPode, chatApi, type ModuloCargo } from './lib/api';

type GrupoMenu = 'atendimento' | 'juridico' | 'gestao' | 'escritorio';

interface ItemMenu {
  id: SecaoDestino;
  rotulo: string;
  grupo: GrupoMenu;
  icone: ComponentType<{ className?: string }>;
  visivel: (s: SessaoRito) => boolean;
}

// de cima para baixo: atendimento → jurídico → dinheiro → equipe e configurações (sempre por último)
const GRUPOS_ORDEM: Array<{ id: GrupoMenu; rotulo: string }> = [
  { id: 'atendimento', rotulo: 'Atendimento' },
  { id: 'juridico', rotulo: 'Jurídico' },
  { id: 'gestao', rotulo: 'Gestão' },
  { id: 'escritorio', rotulo: 'Escritório' },
];

const veFinanceiro = (s: SessaoRito) => s.permissoes.admin || podeFaturar(s);

// as telas "de dentro" ficam no MENU também, para o ⌘K achar rótulo e permissão;
// a barra lateral mostra só as áreas (as que não estão em AREA_DE)
const MENU: ItemMenu[] = [
  { id: 'radar', rotulo: 'Radar', grupo: 'atendimento', icone: Radar, visivel: () => true },
  { id: 'whatsapp', rotulo: 'WhatsApp', grupo: 'atendimento', icone: MessageCircle, visivel: () => true },
  { id: 'assistente', rotulo: 'Assistente', grupo: 'atendimento', icone: Bot, visivel: () => true },
  { id: 'agenda', rotulo: 'Agenda', grupo: 'atendimento', icone: CalendarDays, visivel: () => true },
  { id: 'clientes', rotulo: 'Clientes', grupo: 'atendimento', icone: Users, visivel: () => true },
  { id: 'contatos', rotulo: 'Contatos', grupo: 'atendimento', icone: UserPlus, visivel: () => true },
  { id: 'documentos', rotulo: 'Documentos', grupo: 'atendimento', icone: FileText, visivel: () => true },
  { id: 'campanhas', rotulo: 'Campanhas', grupo: 'atendimento', icone: Megaphone, visivel: () => true },

  { id: 'processos', rotulo: 'Processos', grupo: 'juridico', icone: Briefcase, visivel: (s) => s.permissoes.juridico },
  { id: 'prazos', rotulo: 'Pra fazer', grupo: 'juridico', icone: CalendarClock, visivel: (s) => s.permissoes.juridico },
  { id: 'intimacoes', rotulo: 'Intimações', grupo: 'juridico', icone: Gavel, visivel: (s) => s.permissoes.juridico },
  { id: 'pecas', rotulo: 'Peças', grupo: 'juridico', icone: FileSignature, visivel: (s) => s.permissoes.juridico },
  { id: 'peticoes', rotulo: 'Petições', grupo: 'juridico', icone: Send, visivel: (s) => s.permissoes.juridico },
  { id: 'jurisprudencia', rotulo: 'Jurisprudência', grupo: 'juridico', icone: BookMarked, visivel: (s) => s.permissoes.juridico },
  { id: 'jurimetria', rotulo: 'Jurimetria', grupo: 'gestao', icone: Scale, visivel: (s) => s.permissoes.advogado },

  // Financeiro é um item só: contratos, recebimentos, horas, despesas e faturas ficam na lista única da tela
  { id: 'financeiro', rotulo: 'Financeiro', grupo: 'gestao', icone: Wallet, visivel: () => true },
  { id: 'honorarios', rotulo: 'Contratos e recebimentos', grupo: 'gestao', icone: Receipt, visivel: veFinanceiro },
  { id: 'horas', rotulo: 'Horas', grupo: 'gestao', icone: Timer, visivel: () => true },
  { id: 'despesas', rotulo: 'Despesas', grupo: 'gestao', icone: Calculator, visivel: () => true },
  { id: 'faturamento', rotulo: 'Faturas', grupo: 'gestao', icone: FileText, visivel: verFaturamento },
  { id: 'relatorios', rotulo: 'Relatórios', grupo: 'gestao', icone: BarChart3, visivel: () => true },

  { id: 'equipes', rotulo: 'Equipe', grupo: 'escritorio', icone: UsersRound, visivel: () => true },
  { id: 'equipe', rotulo: 'Pessoas e acessos', grupo: 'escritorio', icone: UserCog, visivel: (s) => s.permissoes.admin },
  { id: 'cargos', rotulo: 'Cargos', grupo: 'escritorio', icone: BadgeCheck, visivel: (s) => s.permissoes.admin },
  { id: 'auditoria', rotulo: 'Auditoria', grupo: 'escritorio', icone: ShieldCheck, visivel: (s) => s.permissoes.admin },
  { id: 'chat', rotulo: 'Chat da equipe', grupo: 'escritorio', icone: MessagesSquare, visivel: () => true },
  { id: 'pedagio', rotulo: 'Pedágio', grupo: 'escritorio', icone: HeartHandshake, visivel: () => CONTRIBUIDORES.length > 0 },
  { id: 'configuracoes', rotulo: 'Configurações', grupo: 'escritorio', icone: Settings, visivel: () => true },
];

// cargo (Recepcionista, Estagiário...): cada tela pertence a um módulo; sem "ver" no módulo, a tela some do menu e
// da busca ⌘K (a API recusa de qualquer jeito: api/src/cargos.js). Configurações fica sempre (tem "Minha conta").
const MODULO_DA_TELA: Partial<Record<SecaoDestino, ModuloCargo>> = {
  radar: 'radar', whatsapp: 'whatsapp', assistente: 'whatsapp', 'atendimento-whatsapp': 'whatsapp', agenda: 'agenda',
  clientes: 'clientes', contatos: 'clientes', campanhas: 'clientes', documentos: 'documentos',
  processos: 'processos', prazos: 'processos', intimacoes: 'intimacoes', pecas: 'pecas', peticoes: 'pecas', jurisprudencia: 'pecas',
  financeiro: 'financeiro', honorarios: 'financeiro', horas: 'financeiro', despesas: 'financeiro', faturamento: 'financeiro',
  relatorios: 'relatorios', jurimetria: 'relatorios', equipes: 'equipe', equipe: 'equipe', auditoria: 'equipe', cargos: 'equipe', chat: 'chat',
};
for (const item of MENU) {
  const base = item.visivel;
  const modulo = MODULO_DA_TELA[item.id];
  if (modulo) item.visivel = (s) => base(s) && cargoPode(s, modulo);
}

const FILTRO_FIN: Partial<Record<string, FiltroFin>> = { horas: 'horas', despesas: 'despesa', honorarios: 'contratos', faturamento: 'fatura' };

// submódulos de cada área: "Visão geral" primeiro, o resto embaixo (menu lateral dentro da área)
const SUBMODULOS: Partial<Record<SecaoDestino, Array<{ id: SecaoDestino; rotulo?: string; separar?: boolean }>>> = {
  processos: [
    { id: 'processos', rotulo: 'Todos os processos' },
    { id: 'prazos' }, { id: 'intimacoes' }, { id: 'pecas', rotulo: 'Peças e petições' },
  ],
  clientes: [
    { id: 'clientes', rotulo: 'Visão geral' },
    { id: 'contatos', separar: true }, { id: 'documentos' }, { id: 'campanhas' },
  ],
  relatorios: [
    { id: 'relatorios', rotulo: 'Visão geral' }, { id: 'jurimetria' },
  ],
  equipes: [
    { id: 'equipes', rotulo: 'Visão geral' }, { id: 'equipe', rotulo: 'Pessoas e acessos' }, { id: 'cargos' }, { id: 'auditoria' },
  ],
};

const SECOES = new Set<string>([...MENU.map((m) => m.id), 'atendimento-whatsapp', 'conexoes']);
const secaoDoEndereco = (): SecaoDestino | null => {
  const h = window.location.hash.replace(/^#\/?/, '').split(/[?/]/)[0];
  return SECOES.has(h) ? (h as SecaoDestino) : null;
};

export function App() {
  const [sessao, setSessao] = useState<SessaoRito | null>(null);
  const [verificando, setVerificando] = useState(true);
  const [secao, setSecao] = useState<SecaoDestino>(() => secaoDoEndereco() || 'radar');
  // trocar a equipe no topo recarrega o conteúdo (as listas chegam recortadas pela API)
  const [versaoEquipe, setVersaoEquipe] = useState(0);
  const notif = useNotificacoes();
  const [temaEscuro, setTemaEscuro] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('rito-tema') === 'escuro';
    } catch {
      return false;
    }
  });
  const [areasFechadas, setAreasFechadas] = useState<Set<string>>(() => new Set());
  const [sidebarCurta, setSidebarCurta] = useState<boolean>(() => {
    try {
      const salvo = window.localStorage.getItem('rito-sidebar');
      return salvo ? salvo === 'curta' : true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('tema-escuro', temaEscuro);
    try {
      window.localStorage.setItem('rito-tema', temaEscuro ? 'escuro' : 'claro');
    } catch {
      // ignora armazenamento indisponível
    }
  }, [temaEscuro]);

  useEffect(() => {
    try {
      window.localStorage.setItem('rito-sidebar', sidebarCurta ? 'curta' : 'expandida');
    } catch {
      // ignora armazenamento indisponível
    }
  }, [sidebarCurta]);

  useEffect(() => {
    const abrir = (e: Event) => {
      const id = Number((e as CustomEvent<number>).detail);
      if (!id) return;
      const url = new URL(window.location.href);
      url.searchParams.set('processo', String(id));
      window.history.pushState(null, '', url);
      setSecao('processos');
    };
    const ir = (e: Event) => { const d = (e as CustomEvent<string>).detail; if (d) { setCasoAberto(null); setSecao(d as SecaoDestino); } };
    const abrirPeca = (e: Event) => {
      const id = Number((e as CustomEvent<number>).detail);
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('peca', String(id)); else url.searchParams.delete('peca');
      window.history.pushState(null, '', url);
      setCasoAberto(null);
      setSecao('pecas');
    };
    window.addEventListener('rito:abrir-processo', abrir);
    window.addEventListener('rito:ir', ir);
    window.addEventListener('rito:abrir-peca', abrirPeca);
    return () => {
      window.removeEventListener('rito:abrir-processo', abrir);
      window.removeEventListener('rito:ir', ir);
      window.removeEventListener('rito:abrir-peca', abrirPeca);
    };
  }, []);

  const [destinoConfig, setDestinoConfig] = useState<{ wa: AbaWhatsApp; n: number } | null>(null);
  useEffect(() => {
    const abrir = (e: Event) => {
      const wa = ((e as CustomEvent<AbaWhatsApp>).detail || 'conexao') as AbaWhatsApp;
      setDestinoConfig((d) => ({ wa, n: (d?.n || 0) + 1 }));
      setSecao('configuracoes');
    };
    window.addEventListener(EVENTO_CONFIG_WHATSAPP, abrir);
    return () => window.removeEventListener(EVENTO_CONFIG_WHATSAPP, abrir);
  }, []);
  useEffect(() => {
    if (secao === 'conexoes') {
      setDestinoConfig((d) => ({ wa: 'conexao', n: (d?.n || 0) + 1 }));
      setSecao('configuracoes');
    } else if (secao !== 'configuracoes') setDestinoConfig(null);
  }, [secao]);

  const busca = ''; // a busca agora é global (⌘K); as telas antigas recebem vazio
  const [menuAberto, setMenuAberto] = useState(false);
  const [tooltipRail, setTooltipRail] = useState<{
    rotulo: string;
    subtitulo?: string;
    badge?: number;
    top: number;
    area?: SecaoDestino;
  } | null>(null);
  const railRef = useRef<HTMLElement>(null);
  const [resumo, setResumo] = useState<{
    total: number;
    criticas: number;
    prazos: number;
    leads: number;
    whatsapp: number;
  }>({ total: 0, criticas: 0, prazos: 0, leads: 0, whatsapp: 0 });
  const [casoAberto, setCasoAberto] = useState<number | null>(null);
  const [acaoFin, setAcaoFin] = useState<(AcaoFin & { n: number }) | null>(null);

  // endereço acompanha a tela (#clientes, #financeiro…): dá para voltar, recarregar e mandar o link
  useEffect(() => {
    const alvo = `#${secao}`;
    if (window.location.hash !== alvo) {
      const url = new URL(window.location.href);
      url.hash = alvo;
      window.history.pushState(null, '', url);
    }
  }, [secao]);
  useEffect(() => {
    const voltar = () => { const s = secaoDoEndereco(); if (s) { setCasoAberto(null); setSecao(s); } };
    window.addEventListener('popstate', voltar);
    window.addEventListener('hashchange', voltar);
    return () => { window.removeEventListener('popstate', voltar); window.removeEventListener('hashchange', voltar); };
  }, []);

  const [paleta, setPaleta] = useState(false);
  const [clienteAlvo, setClienteAlvo] = useState<{ id: number; n: number } | null>(null);

  function irPara(s: SecaoDestino) {
    const daArea = notificacaoDaArea[s];
    if (daArea) marcarNotificacoes(daArea);
    setCasoAberto(null);
    setAcaoFin(null);
    const item = MENU.find((i) => i.id === s);
    if (sessao && item && !item.visivel(sessao)) {
      const alt = (SUBMODULOS[s] || []).map((x) => x.id).find((id) => MENU.find((i) => i.id === id)?.visivel(sessao));
      if (alt) { setSecao(alt); return; }
    }
    setSecao(s);
  }

  function escolherNaBusca(e: EscolhaBusca) {
    setPaleta(false);
    if (e.tipo === 'tela') return irPara(e.id as SecaoDestino);
    if (e.tipo === 'clientes') { irPara('clientes'); setClienteAlvo((c) => ({ id: e.id, n: (c?.n || 0) + 1 })); return; }
    if (e.tipo === 'processos') { window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: e.id })); return; }
    irPara(e.tipo === 'pecas' ? 'pecas' : e.tipo === 'documentos' ? 'documentos' : 'prazos');
  }
  // a própria foto/nome no menu: abre Configurações › Minha conta (troca foto, nome, e-mail…)
  function abrirMinhaConta() {
    sessionStorage.setItem('rito-config-aba', 'conta');
    irPara('configuracoes');
    window.dispatchEvent(new CustomEvent('rito:config-aba', { detail: 'conta' }));
  }

  // notificação: vai exatamente para o item (o processo, a conversa, o cliente); sem destino próprio, para a tela dele
  function abrirNotificacao(i: Notificacao) {
    const processoId = typeof i.processo === 'object' && i.processo ? i.processo.id : null;
    const clienteId = typeof i.cliente === 'object' && i.cliente ? i.cliente.id : null;
    const numero = Number(String(i.id).split(':')[1]) || null;
    if (i.destino) return irPara(i.destino);
    if (i.tipo === 'whatsapp' && numero) {
      sessionStorage.setItem('rito-abrir-conversa', String(numero));
      irPara('whatsapp');
      window.dispatchEvent(new CustomEvent('rito:abrir-conversa', { detail: numero }));
      return;
    }
    if (processoId && ['prazo', 'movimentacao', 'intimacao', 'processo', 'novo_processo', 'compartilhado'].includes(i.tipo)) {
      window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: processoId }));
      return;
    }
    if (clienteId && ['lead', 'documento'].includes(i.tipo)) {
      irPara('clientes');
      setClienteAlvo((c) => ({ id: clienteId, n: (c?.n || 0) + 1 }));
      return;
    }
    const tela: Record<string, SecaoDestino> = { intimacao: 'intimacoes', tarefa: 'agenda', compromisso: 'agenda', documento: 'documentos', lead: 'contatos', faturamento: 'financeiro', prazo: 'prazos' };
    irPara(tela[i.tipo] || 'radar');
  }
  function lancarHoras(casoId: number, processoId: number | null = null) {
    setCasoAberto(null);
    setAcaoFin((a) => ({ acao: 'horas', caso: casoId, processo: processoId, n: (a?.n || 0) + 1 }));
    setSecao('financeiro');
  }

  // mensagens não lidas do chat da equipe (no menu): a cada 20 s
  const [chatNaoLidas, setChatNaoLidas] = useState(0);
  const atualizarChat = useCallback(() => { chatApi.salas().then((r) => setChatNaoLidas(r.nao_lidas)).catch(() => null); }, []);
  useEffect(() => {
    if (!sessao || !cargoPode(sessao, 'chat')) return undefined;
    atualizarChat();
    const t = window.setInterval(atualizarChat, 20000);
    return () => window.clearInterval(t);
  }, [sessao, atualizarChat]);
  // tela fora do cargo (endereço salvo, Radar de quem não vê Radar): vai para a primeira que a pessoa vê
  useEffect(() => {
    if (!sessao) return;
    const item = MENU.find((i) => i.id === secao);
    if (item && !item.visivel(sessao)) {
      const primeira = MENU.find((i) => i.visivel(sessao) && !AREA_DE[i.id]);
      if (primeira) setSecao(primeira.id);
    }
  }, [sessao, secao]);

  const atualizarResumo = useCallback(() => {
    Promise.all([
      radarApi.resumo().catch(() => null),
      atendimentoWhatsappApi.inbox().catch(() => null),
    ]).then(([r, w]) => {
      setResumo((prev) => ({
        total: r?.total ?? prev.total,
        criticas: r ? (r.contagem?.critica || 0) + (r.contagem?.alta || 0) : prev.criticas,
        prazos: r?.por_tipo?.prazo ?? prev.prazos,
        leads: r?.por_tipo?.lead ?? prev.leads,
        whatsapp: w?.contadores?.aguardando ?? prev.whatsapp,
      }));
    });
  }, []);

  useEffect(() => {
    const trocou = () => {
      setVersaoEquipe((v) => v + 1);
      atualizarResumo();
    };
    window.addEventListener(EVENTO_EQUIPE, trocou);
    return () => window.removeEventListener(EVENTO_EQUIPE, trocou);
  }, [atualizarResumo]);

  useEffect(() => {
    authApi
      .eu()
      .then((s) => {
        setSessao(s);
        atualizarResumo();
      })
      .catch(() => setSessao(null))
      .finally(() => setVerificando(false));
  }, [atualizarResumo]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaleta((v) => !v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function sair() {
    await authApi.sair().catch(() => {});
    setSessao(null);
    setSecao('radar');
  }

  if (verificando) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f5f5f3] rito-shell text-sm text-neutral-500">
        Carregando painel do Rito...
      </div>
    );
  }

  if (!sessao) {
    return (
      <TelaAuth
        onAutenticado={(s) => {
          setSessao(s);
          atualizarResumo();
          authApi.eu().then(setSessao).catch(() => null); // traz a foto e o telefone (o login não manda)
        }}
      />
    );
  }

  const itensVisiveis = MENU.filter((item) => item.visivel(sessao) && !AREA_DE[item.id]);
  const gruposVisiveis = GRUPOS_ORDEM.map((g) => ({
    ...g,
    itens: itensVisiveis.filter((i) => i.grupo === g.id),
  })).filter((g) => g.itens.length > 0);

  // submódulos de uma área, já filtrados pela permissão (aparecem no menu da esquerda)
  const subDe = (area: SecaoDestino) => (SUBMODULOS[area] || [])
    .map((x) => ({ x, m: MENU.find((i) => i.id === x.id) }))
    .filter((y): y is { x: { id: SecaoDestino; rotulo?: string; separar?: boolean }; m: ItemMenu } => !!y.m && !!sessao && y.m.visivel(sessao))
    .map(({ x, m }) => ({
      id: m.id, rotulo: x.rotulo || m.rotulo,
      qtd: m.id === 'prazos' ? resumo.prazos : m.id === 'contatos' ? resumo.leads : 0, urgente: m.id === 'prazos',
    }));

  // os números da barra saem das notificações não lidas (o mesmo estado do sino)
  function badgePara(id: SecaoDestino): number {
    if (id === 'chat') return chatNaoLidas;
    const daArea = notificacaoDaArea[id];
    return daArea ? notif.itens.filter((n) => !n.lida && daArea(n)).length : 0;
  }

  function ehUrgenteBadge(id: SecaoDestino): boolean {
    return id === 'radar' || id === 'whatsapp';
  }

  function mostrarTooltip(
    el: HTMLElement,
    rotulo: string,
    opcoes?: { subtitulo?: string; badge?: number; area?: SecaoDestino },
  ) {
    if (!sidebarCurta) return;
    const railRect = railRef.current?.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    if (!railRect) return;
    setTooltipRail({
      rotulo,
      subtitulo: opcoes?.subtitulo,
      badge: opcoes?.badge,
      area: opcoes?.area,
      top: elRect.top - railRect.top + elRect.height / 2,
    });
  }

  return (
    <div className="min-h-screen flex bg-[#f5f5f3] text-[#15181e] rito-shell transition-colors duration-200">
      {/* Sidebar flutuante Apple retrátil (curta 74px <-> expandida 236px) */}
      <aside
        ref={railRef}
        onMouseLeave={() => setTooltipRail(null)}
        className={`hidden md:flex md:flex-col relative ml-3 my-3 h-[calc(100vh-24px)] sticky top-3 z-30 rounded-[26px] rito-sidebar shrink-0 py-3 transition-[width] duration-250 ease-out ${
          sidebarCurta ? 'w-[74px] items-center' : 'w-[236px]'
        }`}
      >
        {/* Alça flutuante na borda para expandir / recolher */}
        <button
          type="button"
          onClick={() => {
            setTooltipRail(null);
            setSidebarCurta((v) => !v);
          }}
          title={sidebarCurta ? 'Expandir barra lateral' : 'Recolher barra lateral'}
          aria-label={sidebarCurta ? 'Expandir barra lateral' : 'Recolher barra lateral'}
          className="absolute top-1/2 -right-3 -translate-y-1/2 z-40 w-6 h-11 rounded-full bg-white rito-btn-circulo border border-black/[0.08] shadow-[0_4px_12px_-4px_rgba(21,24,30,0.22)] flex items-center justify-center text-neutral-400 hover:text-[#15181e] hover:scale-105 transition cursor-pointer"
        >
          {sidebarCurta ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronLeft className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Identidade Rito no topo */}
        <div className={sidebarCurta ? 'mb-2' : 'px-3.5 mb-2.5'}>
          <button
            type="button"
            onClick={() => irPara('radar')}
            onMouseEnter={(e) =>
              mostrarTooltip(e.currentTarget, 'rito', { subtitulo: sessao.conta.nome })
            }
            onFocus={(e) =>
              mostrarTooltip(e.currentTarget, 'rito', { subtitulo: sessao.conta.nome })
            }
            onBlur={() => setTooltipRail(null)}
            aria-label={`Rito — ${sessao.conta.nome}`}
            className={`flex items-center transition cursor-pointer ${
              sidebarCurta
                ? 'w-10 h-10 rounded-2xl justify-center hover:scale-105 active:scale-95'
                : 'w-full gap-2.5 px-2 py-1.5 rounded-2xl hover:bg-black/[0.035] [html.tema-escuro_&]:hover:bg-white/[0.05] text-left'
            }`}
          >
            <MarcaRito
              bater={secao}
              className="w-9 h-9 rounded-[12px] shadow-[0_4px_12px_-4px_rgba(21,24,30,0.3)] shrink-0"
            />
            {!sidebarCurta && (
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-neutral-400 leading-none truncate">
                  {sessao.conta.nome}
                </div>
                <div className="font-marca text-[17px] font-semibold tracking-tight leading-tight text-[#15181e] rito-texto-principal mt-0.5">
                  Rito
                </div>
              </div>
            )}
          </button>
        </div>

        {/* Navegação agrupada — zero sobreposição de badges */}
        <nav
          className={`flex-1 w-full overflow-y-auto scroll-suave py-1 ${
            sidebarCurta ? 'flex flex-col items-center px-2' : 'px-2.5 space-y-3'
          }`}
          aria-label="Navegação principal"
        >
          {gruposVisiveis.map((grupo, idxGrupo) => (
            <div
              key={grupo.id}
              className={
                sidebarCurta
                  ? `w-full flex flex-col items-center gap-1 ${
                      idxGrupo > 0 ? 'mt-2 pt-2 border-t border-black/[0.06] rito-divisor' : ''
                    }`
                  : idxGrupo > 0
                    ? 'pt-2.5 border-t border-black/[0.06] rito-divisor'
                    : ''
              }
            >
              {!sidebarCurta && (
                <div className="px-2.5 pb-1 text-[10.5px] font-medium text-neutral-400">
                  {grupo.rotulo}
                </div>
              )}

              <div className={sidebarCurta ? 'flex flex-col items-center gap-1' : 'space-y-0.5'}>
                {grupo.itens.map((item) => {
                  const Icone = item.icone;
                  const ativo = areaDe(secao) === item.id;
                  const badge = badgePara(item.id);
                  const urgente = ehUrgenteBadge(item.id);

                  if (sidebarCurta) {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => irPara(item.id)}
                        onMouseEnter={(e) =>
                          mostrarTooltip(e.currentTarget, item.rotulo, {
                            badge: badge > 0 ? badge : undefined,
                            area: item.id,
                          })
                        }
                        onFocus={(e) =>
                          mostrarTooltip(e.currentTarget, item.rotulo, {
                            badge: badge > 0 ? badge : undefined,
                          })
                        }
                        onBlur={() => setTooltipRail(null)}
                        aria-label={item.rotulo}
                        aria-current={ativo ? 'page' : undefined}
                        className={`relative w-10 h-10 rounded-[14px] flex items-center justify-center transition-all duration-180 cursor-pointer shrink-0 ${
                          ativo
                            ? 'bg-white/90 text-[#17191e] ring-1 ring-white shadow-[0_8px_20px_-10px_rgba(60,56,100,0.45)] [html.tema-escuro_&]:bg-white/12 [html.tema-escuro_&]:text-white [html.tema-escuro_&]:ring-white/10'
                            : 'text-[#4d5363] hover:bg-white/50 hover:text-[#17191e] [html.tema-escuro_&]:text-neutral-400 [html.tema-escuro_&]:hover:bg-white/[0.08] [html.tema-escuro_&]:hover:text-white'
                        }`}
                      >
                        <Icone className="w-[17px] h-[17px]" />
                        {badge > 0 && (
                          <span
                            aria-hidden="true"
                            className={`absolute top-1.5 right-1.5 w-[7px] h-[7px] rounded-full ring-2 ${
                              ativo
                                ? 'ring-white [html.tema-escuro_&]:ring-[#2a2b38]'
                                : 'ring-white [html.tema-escuro_&]:ring-[#0f1013]'
                            } ${urgente ? 'bg-[var(--r-acento)]' : 'bg-neutral-400'}`}
                          />
                        )}
                      </button>
                    );
                  }

                  const subs = subDe(item.id);
                  const temSubs = subs.length > 1;
                  const aberto = temSubs && ativo && !areasFechadas.has(item.id);
                  return (
                    <div key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (temSubs && ativo) {
                          // clicar de novo na área aberta recolhe; clicar outra vez abre
                          setAreasFechadas((f) => { const n = new Set(f); if (n.has(item.id)) n.delete(item.id); else n.add(item.id); return n; });
                          return;
                        }
                        if (temSubs) setAreasFechadas((f) => { if (!f.has(item.id)) return f; const n = new Set(f); n.delete(item.id); return n; });
                        irPara(item.id);
                      }}
                      aria-expanded={temSubs ? aberto : undefined}
                      aria-current={ativo && secao === item.id ? 'page' : undefined}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-[13px] font-medium transition cursor-pointer ${
                        aberto
                          ? 'text-[#17191e] [html.tema-escuro_&]:text-white hover:bg-white/50 [html.tema-escuro_&]:hover:bg-white/[0.06]'
                          : ativo
                          ? 'bg-white/90 text-[#17191e] ring-1 ring-white shadow-[0_8px_20px_-12px_rgba(60,56,100,0.45)] [html.tema-escuro_&]:bg-white/12 [html.tema-escuro_&]:text-white [html.tema-escuro_&]:ring-white/10'
                          : 'text-[#4d5363] hover:bg-white/50 hover:text-[#17191e] [html.tema-escuro_&]:text-neutral-400 [html.tema-escuro_&]:hover:bg-white/[0.06] [html.tema-escuro_&]:hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icone className="w-4 h-4 shrink-0 opacity-85" />
                        <span className="truncate">{item.rotulo}</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                      {badge > 0 && (
                        <span
                          className={`min-w-[20px] text-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                            ativo
                              ? urgente
                                ? 'bg-[var(--r-acento)] text-white'
                                : 'bg-black/[0.06] text-[#17191e] [html.tema-escuro_&]:bg-white/15 [html.tema-escuro_&]:text-white'
                              : urgente
                                ? 'bg-[var(--r-acento)] text-white'
                                : 'text-neutral-500 [html.tema-escuro_&]:text-neutral-400'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                      {temSubs && (
                        <ChevronRight className={`w-3.5 h-3.5 shrink-0 opacity-50 transition-transform duration-200 ${aberto ? 'rotate-90' : ''}`} />
                      )}
                      </span>
                    </button>
                    {temSubs && (
                      <div className={`grid transition-[grid-template-rows,opacity] duration-250 ease-out ${aberto ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`} aria-hidden={!aberto}>
                      <div className="overflow-hidden">
                      <div className="relative ml-[19px] mt-1 mb-1.5 space-y-0.5 before:absolute before:left-0 before:top-1 before:bottom-1 before:w-px before:bg-black/[0.12] [html.tema-escuro_&]:before:bg-white/15">
                        {subs.map((sb) => {
                          const aqui = secao === sb.id || (sb.id === item.id && !subs.some((o) => o.id === secao));
                          return (
                          <button
                            key={sb.id}
                            type="button"
                            onClick={() => irPara(sb.id)}
                            tabIndex={aberto ? 0 : -1}
                            aria-current={aqui ? 'page' : undefined}
                            className={`relative w-full flex items-center justify-between gap-2 pl-4 pr-2.5 py-[5px] rounded-lg text-[12.5px] transition cursor-pointer ${
                              aqui
                                ? 'bg-white/90 text-[#17191e] font-medium ring-1 ring-white shadow-[0_6px_16px_-10px_rgba(60,56,100,0.45)] [html.tema-escuro_&]:bg-white/10 [html.tema-escuro_&]:ring-white/10 [html.tema-escuro_&]:text-white'
                                : 'text-[#5b6170] hover:bg-white/50 hover:text-[#17191e] [html.tema-escuro_&]:text-neutral-400 [html.tema-escuro_&]:hover:text-white [html.tema-escuro_&]:hover:bg-white/[0.06]'
                            }`}
                          >
                            {aqui && (
                              <span aria-hidden="true" className="rito-martelinho absolute -left-[7px] top-1/2 -translate-y-1/2 w-[15px] h-[15px] rounded-full bg-[#17191e] text-white flex items-center justify-center [html.tema-escuro_&]:bg-white [html.tema-escuro_&]:text-[#17191e]">
                                <Gavel className="w-[9px] h-[9px]" strokeWidth={2.4} />
                              </span>
                            )}
                            <span className="truncate">{sb.rotulo}</span>
                            {sb.qtd > 0 && (
                              <span className={`min-w-[18px] text-center rounded-full px-1.5 text-[10px] font-semibold tabular-nums ${sb.urgente ? 'bg-[var(--r-acento)] text-white' : 'text-neutral-500'}`}>{sb.qtd}</span>
                            )}
                          </button>
                          );
                        })}
                      </div>
                      </div>
                      </div>
                    )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Rodapé: perfil + sair */}
        <div
          className={`pt-2.5 mt-1 w-full border-t border-black/[0.06] rito-divisor ${
            sidebarCurta ? 'flex flex-col items-center gap-1.5 px-2' : 'px-2.5'
          }`}
        >
          {sidebarCurta ? (
            <>
              <button
                type="button"
                onClick={abrirMinhaConta}
                onMouseEnter={(e) =>
                  mostrarTooltip(e.currentTarget, sessao.usuario.nome, {
                    subtitulo: sessao.cargo?.nome || sessao.usuario.papel_rotulo,
                  })
                }
                aria-label="Minha conta"
                className="rounded-full ring-1 ring-black/[0.06] cursor-pointer"
              >
                <Avatar nome={sessao.usuario.nome} foto={sessao.usuario.foto} tamanho={36} />
              </button>
              <button
                type="button"
                onClick={() => void sair()}
                onMouseEnter={(e) => mostrarTooltip(e.currentTarget, 'Sair da conta')}
                onFocus={(e) => mostrarTooltip(e.currentTarget, 'Sair da conta')}
                onBlur={() => setTooltipRail(null)}
                aria-label="Sair da conta"
                className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-red-500/10 hover:text-red-500 transition cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <div className="rounded-2xl bg-[#f7f6f3] rito-chip-suave border border-black/[0.05] p-2 flex items-center justify-between gap-2">
              <button type="button" onClick={abrirMinhaConta} title="Minha conta" className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer">
                <Avatar nome={sessao.usuario.nome} foto={sessao.usuario.foto} tamanho={32} />
                <div className="min-w-0 leading-tight">
                  <div className="text-xs font-semibold text-[#15181e] rito-texto-principal truncate">
                    {sessao.usuario.nome}
                  </div>
                  <div className="text-[10.5px] text-neutral-500 rito-texto-secundario truncate mt-0.5">
                    {sessao.cargo?.nome || sessao.usuario.papel_rotulo}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => void sair()}
                title="Sair da conta"
                aria-label="Sair da conta"
                className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:bg-white [html.tema-escuro_&]:hover:bg-white/10 hover:text-red-500 transition cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Tooltip flutuante Apple no modo curto */}
        {sidebarCurta && tooltipRail?.area && subDe(tooltipRail.area).length > 1 && (
          <div style={{ top: `${tooltipRail.top}px` }} className="absolute left-full -translate-y-[22px] z-50 pl-[14px]">
            <div className="w-[208px] rounded-2xl bg-[#15181e]/95 [html.tema-escuro_&]:bg-[#f3f2ee]/96 text-white [html.tema-escuro_&]:text-[#15181e] p-1.5 shadow-[0_12px_28px_-8px_rgba(0,0,0,0.45)] backdrop-blur-md border border-white/10 [html.tema-escuro_&]:border-black/10">
              <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold opacity-60">{tooltipRail.rotulo}</div>
              {subDe(tooltipRail.area).map((sb) => (
                <button
                  key={sb.id}
                  type="button"
                  onClick={() => { setTooltipRail(null); irPara(sb.id); }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-[12.5px] text-left cursor-pointer transition ${
                    secao === sb.id ? 'bg-white/15 [html.tema-escuro_&]:bg-black/[0.07] font-medium' : 'opacity-85 hover:bg-white/10 [html.tema-escuro_&]:hover:bg-black/[0.05] hover:opacity-100'
                  }`}
                >
                  <span className="truncate">{sb.rotulo}</span>
                  {sb.qtd > 0 && (
                    <span className={`min-w-[18px] text-center rounded-full px-1.5 text-[10px] font-semibold tabular-nums ${sb.urgente ? 'bg-[var(--r-acento)] text-white' : 'opacity-60'}`}>{sb.qtd}</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
        {sidebarCurta && tooltipRail && !(tooltipRail.area && subDe(tooltipRail.area).length > 1) && (
          <div
            role="tooltip"
            style={{ top: `${tooltipRail.top}px` }}
            className="pointer-events-none absolute left-[calc(100%+14px)] -translate-y-1/2 z-50 whitespace-nowrap rounded-xl bg-[#15181e]/95 [html.tema-escuro_&]:bg-[#f3f2ee]/96 text-white [html.tema-escuro_&]:text-[#15181e] px-3 py-1.5 text-xs font-medium shadow-[0_12px_28px_-8px_rgba(0,0,0,0.45)] backdrop-blur-md flex items-center gap-2 border border-white/10 [html.tema-escuro_&]:border-black/10"
          >
            <div>
              <div className="leading-tight font-semibold">{tooltipRail.rotulo}</div>
              {tooltipRail.subtitulo && (
                <div className="text-[10.5px] opacity-65 mt-0.5 leading-tight">
                  {tooltipRail.subtitulo}
                </div>
              )}
            </div>
            {tooltipRail.badge !== undefined && (
              <span className="rounded-full bg-[var(--r-acento)] text-white px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                {tooltipRail.badge}
              </span>
            )}
          </div>
        )}
      </aside>

      {/* Área principal */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar limpa estilo Apple: Título + Data | Switcher Sol/Lua central | Busca + Ações + CTA */}
        <header className="sticky top-0 z-20 relative bg-[#f5f5f3]/86 rito-topbar backdrop-blur-md px-4 md:px-7 py-3 flex items-center justify-between gap-3 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] transition-colors duration-200">
          {/* Esquerda: Menu mobile + Título da página + Data */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMenuAberto((v) => !v)}
              aria-label="Abrir menu"
              className="md:hidden p-2 rounded-xl bg-white rito-btn-circulo border border-black/[0.07] cursor-pointer"
            >
              {menuAberto ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white rito-chip-suave border border-black/[0.06] px-2.5 py-1 text-[11px] font-medium text-neutral-500 tabular-nums shadow-[0_1px_2px_rgba(21,24,30,0.03)]">
                <CalendarDays className="w-3 h-3 opacity-70" />
                {formatarDataDiaMes(hojeIso())}
              </span>
              <SeletorEquipe />
            </div>
          </div>

          {/* Centro absoluto: Switcher animado Sol + Lua */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => setTemaEscuro((v) => !v)}
              data-escuro={temaEscuro ? 'true' : 'false'}
              title={temaEscuro ? 'Alternar para modo claro' : 'Alternar para modo noturno'}
              aria-label={temaEscuro ? 'Alternar para modo claro' : 'Alternar para modo noturno'}
              aria-pressed={temaEscuro}
              className="tema-switch-track cursor-pointer"
            >
              <span
                aria-hidden="true"
                className="tema-estrela w-[2.5px] h-[2.5px] top-[8px] left-[20px]"
                style={{ animationDelay: '0ms' }}
              />
              <span
                aria-hidden="true"
                className="tema-estrela w-[2px] h-[2px] bottom-[9px] left-[29px]"
                style={{ animationDelay: '850ms' }}
              />
              <span
                aria-hidden="true"
                className="tema-estrela w-[2px] h-[2px] top-[13px] left-[34px]"
                style={{ animationDelay: '1650ms' }}
              />

              <span aria-hidden="true" className="tema-switch-thumb" />

              <span className="relative z-10 w-8 h-8 flex items-center justify-center">
                <Sun className="w-[15px] h-[15px] tema-icone-sol" />
              </span>

              <span className="relative z-10 w-8 h-8 flex items-center justify-center">
                <Moon className="w-[15px] h-[15px] tema-icone-lua" />
              </span>
            </button>
          </div>

          {/* Direita: Busca + Cronômetro + Ações circulares + Nova peça */}
          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end min-w-0">
            <button
              type="button"
              onClick={() => setPaleta(true)}
              aria-label="Buscar no escritório (⌘K)"
              className="flex-1 min-w-[120px] sm:flex-initial sm:w-56 lg:w-72 max-w-xs flex items-center gap-2 rounded-full bg-white rito-input border border-black/[0.07] pl-3.5 pr-2 py-2 text-xs text-neutral-400 hover:border-black/20 transition cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="flex-1 text-left truncate">Buscar cliente, processo, prazo…</span>
              <span className="hidden lg:inline-block rounded-md bg-[#f5f5f3] rito-chip-suave border border-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-neutral-500">⌘K</span>
            </button>

            {(secao !== 'horas' || casoAberto !== null) && (
              <ChipCronometro usuarioId={sessao.usuario.id} onAbrir={() => irPara('horas')} />
            )}

            <Notificacoes onAbrir={abrirNotificacao} versao={versaoEquipe} />

            <button
              type="button"
              onClick={() => irPara('configuracoes')}
              title="Configurações"
              aria-label="Configurações"
              className="hidden sm:flex w-9 h-9 rounded-full bg-white rito-btn-circulo border border-black/[0.07] items-center justify-center text-neutral-600 hover:border-black/20 hover:text-[#15181e] transition cursor-pointer shrink-0 shadow-[0_1px_2px_rgba(21,24,30,0.03)]"
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => irPara(sessao.permissoes.juridico ? 'pecas' : 'clientes')}
              className="btn-primario-rito hidden sm:inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold tracking-[-0.01em] cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.4]" />
              <span>{sessao.permissoes.juridico ? 'Nova peça' : 'Novo cliente'}</span>
            </button>
          </div>
        </header>

        {/* Menu mobile */}
        {menuAberto && (
          <div className="md:hidden bg-white rito-sidebar mx-3 mb-2 rounded-2xl px-4 py-4 space-y-4">
            {gruposVisiveis.map((grupo) => (
              <div key={grupo.id} className="space-y-1">
                <div className="px-3 text-[10.5px] font-medium uppercase tracking-[0.08em] text-neutral-400">
                  {grupo.rotulo}
                </div>
                {grupo.itens.map((item) => {
                  const Icone = item.icone;
                  const ativo = areaDe(secao) === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        irPara(item.id);
                        setMenuAberto(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium cursor-pointer ${
                        ativo
                          ? 'bg-white/90 text-[#17191e] ring-1 ring-white [html.tema-escuro_&]:bg-white/12 [html.tema-escuro_&]:text-white'
                          : 'text-neutral-600 [html.tema-escuro_&]:text-neutral-300'
                      }`}
                    >
                      <Icone className="w-4 h-4" />
                      {item.rotulo}
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="pt-2 border-t border-black/[0.06] rito-divisor">
              <button
                type="button"
                onClick={() => void sair()}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-red-500 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sair da conta
              </button>
            </div>
          </div>
        )}

        {/* Conteúdo da página */}
        <main key={versaoEquipe} className="flex-1 px-4 md:px-7 pb-8 pt-2 max-w-[1440px] w-full mx-auto">
          {casoAberto !== null ? (
            <PaginaCaso
              sessao={sessao}
              casoId={casoAberto}
              onVoltar={() => setCasoAberto(null)}
              onLancarHoras={lancarHoras}
            />
          ) : (
            <>
              {secao === 'radar' && (
                <RadarInicio
                  sessao={sessao}
                  buscaGlobal={busca}
                  onIrPara={irPara}
                  onAtualizarResumo={atualizarResumo}
                />
              )}
              {secao === 'prazos' && (
                <PaginaPraFazer sessao={sessao} onAtualizarResumo={atualizarResumo} />
              )}
              {(secao === 'pecas' || secao === 'peticoes') && <Pagina><PaginaPecas key={secao} sessao={sessao} buscaGlobal={busca} inicial={secao === 'peticoes' ? 'peticoes' : 'pecas'} /></Pagina>}
              {secao === 'intimacoes' && <Pagina><PaginaIntimacoes sessao={sessao} buscaGlobal={busca} /></Pagina>}
              {secao === 'agenda' && <PaginaAgenda sessao={sessao} buscaGlobal={busca} />}
              {secao === 'jurisprudencia' && sessao.permissoes.juridico && <Pagina><PaginaJurisprudencia sessao={sessao} /></Pagina>}
              
              {secao === 'assistente' && <Pagina><PaginaAssistente sessao={sessao} /></Pagina>}
              {(secao === 'whatsapp' || secao === 'atendimento-whatsapp') && (
                <PaginaWhatsApp sessao={sessao} onAtualizarResumo={atualizarResumo} />
              )}
              {secao === 'configuracoes' && (
                <PaginaConfiguracoes sessao={sessao} destinoWhatsapp={destinoConfig} onSessao={setSessao} />
              )}
              {['equipes', 'equipe', 'auditoria', 'cargos'].includes(secao) && (
                <PaginaEquipeArea sessao={sessao} secao={secao as 'equipes' | 'equipe' | 'auditoria' | 'cargos'} />
              )}
              {secao === 'chat' && <PaginaChatEquipe sessao={sessao} onLidas={atualizarChat} />}
              {secao === 'pedagio' && <PaginaPedagio />}
              {secao === 'processos' && (
                <PaginaProcessos
                  sessao={sessao}
                  buscaGlobal={busca}
                  onAtualizarResumo={atualizarResumo}
                  onAbrirCaso={setCasoAberto}
                  onLancarHoras={lancarHoras}
                />
              )}
              {['clientes', 'contatos', 'documentos', 'campanhas'].includes(secao) && (
                <PaginaClientes
                  key={`${clienteAlvo?.n ?? 0}-${secao}`}
                  abaInicial={secao as 'clientes' | 'contatos' | 'documentos' | 'campanhas'}
                  clienteInicial={clienteAlvo?.id ?? null}
                  sessao={sessao}
                  buscaGlobal={busca}
                  onAtualizarResumo={atualizarResumo}
                  onAbrirCaso={setCasoAberto}
                />
              )}
              {['financeiro', 'horas', 'despesas', 'honorarios', 'faturamento'].includes(secao) && (
                <PaginaFinanceiro
                  sessao={sessao}
                  filtroInicial={FILTRO_FIN[secao] || 'tudo'}
                  acaoInicial={acaoFin}
                  onAbrirCliente={(id) => escolherNaBusca({ tipo: 'clientes', id })}
                />
              )}
              {secao === 'relatorios' && <PaginaRelatorios sessao={sessao} />}
              {secao === 'jurimetria' && <Pagina><PaginaJurimetria /></Pagina>}
            </>
          )}
        </main>
      </div>
      {paleta && (
        <BuscaGlobal
          telas={MENU.filter((i) => i.visivel(sessao)).map((i) => ({
            id: i.id, rotulo: i.rotulo, icone: i.icone,
            area: AREA_DE[i.id] ? MENU.find((m) => m.id === AREA_DE[i.id])?.rotulo : undefined,
          }))}
          onEscolher={escolherNaBusca}
          onFechar={() => setPaleta(false)}
        />
      )}
    </div>
  );
}
