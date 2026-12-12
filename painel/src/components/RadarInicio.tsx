import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Hourglass,
  Inbox,
  CalendarDays,
  ChevronDown,
  FileText,
  Gavel,
  Landmark,
  RefreshCw,
  Scale,
  Users,
} from 'lucide-react';
import {
  api,
  clientesApi,
  ErroApi,
  intimacoesApi,
  leadsApi,
  prazosApi,
  processosApi,
  radarApi,
  type ItemRadar,
  type Prazo,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  diffDiasIso,
  formatarDataDiaMes,
  hojeIso,
  primeiroNome,
  saudacao,
  somarDiasIso,
} from '../lib/format';

export type SecaoDestino =
  | 'radar'
  | 'jurisprudencia'
  | 'peticoes'
  | 'clientes'
  | 'processos'
  | 'pecas'
  | 'intimacoes'
  | 'agenda'
  | 'whatsapp'
  | 'assistente'
  | 'atendimento-whatsapp'
  | 'conexoes'
  | 'configuracoes'
  | 'prazos'
  | 'jurimetria'
  | 'documentos'
  | 'contatos'
  | 'campanhas'
  | 'honorarios'
  | 'horas'
  | 'despesas'
  | 'faturamento'
  | 'equipe'
  | 'equipes'
  | 'auditoria'
  | 'financeiro'
  | 'relatorios'
  | 'cargos'
  | 'chat'
  | 'pedagio';

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onIrPara: (secao: SecaoDestino) => void;
  onAtualizarResumo?: () => void;
}

const LABEL_TIPO: Record<string, string> = {
  prazo: 'Prazo',
  intimacao: 'Intimação',
  movimentacao: 'Andamento',
  lead: 'Novo contato',
  documento: 'Documento',
  tarefa: 'Tarefa',
  compromisso: 'Audiência',
  whatsapp: 'WhatsApp',
  faturamento: 'Faturamento',
};

const DESTINO_TIPO: Record<string, SecaoDestino> = {
  intimacao: 'intimacoes',
  tarefa: 'agenda',
  compromisso: 'agenda',
  whatsapp: 'whatsapp',
  documento: 'documentos',
  processo: 'processos',
  movimentacao: 'processos',
  prazo: 'prazos',
  lead: 'clientes',
};

const ACAO_TIPO: Record<string, string> = {
  prazo: 'Cumprir',
  intimacao: 'Ciente',
  lead: 'Virar cliente',
  movimentacao: 'Visto',
};

function textoDe(valor: ItemRadar['cliente']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  return valor.nome || null;
}

function numeroDe(valor: ItemRadar['processo']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  return valor.numero_cnj || null;
}

function destinoDe(item: ItemRadar): SecaoDestino {
  if (item.destino) return item.destino;
  return DESTINO_TIPO[item.tipo] || 'radar';
}

/** Sigla do tribunal a partir do texto da intimação ("Decisão (TJSP)") */
function siglaDe(item: ItemRadar): string {
  const m = item.titulo.match(/\(([A-Z]{2,5}\d?)\)/);
  if (m) return m[1].replace(/\d$/, '');
  return item.tipo === 'movimentacao' ? 'DJ' : 'DJ';
}

function prazoRelativo(vencimento: string): { texto: string; tom: 'urgente' | 'alerta' | 'neutro' } {
  const d = diffDiasIso(vencimento);
  if (d < 0) return { texto: `${Math.abs(d)}d atrasado`, tom: 'urgente' };
  if (d === 0) return { texto: 'hoje', tom: 'urgente' };
  if (d === 1) return { texto: 'amanhã', tom: 'alerta' };
  return { texto: `em ${d} dias`, tom: 'neutro' };
}

/** Cabeçalho padrão dos cards: ícone em círculo + título + atalho */
function CabecalhoCard({
  icone,
  titulo,
  extra,
  onAbrir,
}: {
  icone: ReactNode;
  titulo: string;
  extra?: ReactNode;
  onAbrir?: () => void;
}) {
  return (
    <div className="sl-cab">
      <span className="sl-cab-icone">{icone}</span>
      <h3 className="sl-cab-titulo">{titulo}</h3>
      {extra}
      {onAbrir && (
        <button type="button" className="sl-cab-abrir" onClick={onAbrir} aria-label={`Abrir ${titulo}`}>
          <ArrowUpRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

/** Colunas arredondadas compactas (vazias viram "pílula" bege) */
function MiniColunas({
  valores,
  destaques = [],
  rotulos,
}: {
  valores: number[];
  destaques?: number[];
  rotulos?: string[];
}) {
  const w = 140;
  const h = 56;
  const n = Math.max(1, valores.length);
  const passo = w / n;
  const bw = 3;
  const max = Math.max(1, ...valores);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="sl-mini-grafico" aria-hidden="true">
      {valores.map((v, i) => {
        const alt = v > 0 ? Math.max(10, (v / max) * h) : bw;
        const classe = v === 0 ? 'sl-g-vazio' : destaques.includes(i) ? 'sl-g-acento' : 'sl-g-cheio';
        return (
          <rect
            key={i}
            x={i * passo + (passo - bw) / 2}
            y={h - alt}
            width={bw}
            height={alt}
            rx={bw / 2}
            className={`sl-g-barra ${classe}`}
            style={{ animationDelay: `${i * 35}ms` }}
          >
            {rotulos?.[i] && <title>{rotulos[i]}</title>}
          </rect>
        );
      })}
    </svg>
  );
}

/** Trilha de 14 dias com as audiências marcadas */
function MiniTrilha({ dias }: { dias: number[] }) {
  const w = 140;
  const h = 56;
  const passo = w / (dias.length - 1 || 1);
  const primeira = dias.findIndex((d) => d > 0);
  return (
    <svg viewBox={`-6 0 ${w + 12} ${h}`} className="sl-mini-grafico" aria-hidden="true">
      <line x1={0} y1={h - 14} x2={w} y2={h - 14} className="sl-g-trilho" />
      {dias.map((_, i) => (
        <line
          key={`t${i}`}
          x1={i * passo}
          x2={i * passo}
          y1={h - 17}
          y2={h - 11}
          className={i === 0 ? 'sl-g-hoje' : 'sl-g-marca'}
        />
      ))}
      {dias.map((d, i) =>
        d > 0 ? (
          <g key={`d${i}`}>
            <line x1={i * passo} x2={i * passo} y1={h - 14} y2={h - 30 - d * 6} className="sl-g-haste" />
            <circle
              cx={i * passo}
              cy={h - 34 - d * 6}
              r={i === primeira ? 9 : 7}
              className={i === primeira ? 'sl-g-acento' : 'sl-g-cheio'}
            />
            <text x={i * passo} y={h - 30.5 - d * 6} textAnchor="middle" className="sl-g-num">
              {d}
            </text>
          </g>
        ) : null,
      )}
      <text x={0} y={h - 1} className="sl-g-texto">hoje</text>
      <text x={w} y={h - 1} textAnchor="end" className="sl-g-texto">+14d</text>
    </svg>
  );
}

/** Barra segmentada por tribunal */
function MiniSegmentos({ partes }: { partes: Array<[string, number]> }) {
  const total = partes.reduce((s, [, n]) => s + n, 0) || 1;
  return (
    <div className="sl-segmentos" aria-hidden="true">
      <div className="sl-segmentos-barra">
        {partes.map(([sigla, n], i) => (
          <span key={sigla} style={{ flexGrow: n / total }} data-i={i} />
        ))}
      </div>
      <div className="sl-segmentos-legenda">
        {partes.map(([sigla, n], i) => (
          <span key={sigla}>
            <i data-i={i} />
            {sigla} <b>{n}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Mostrador da tribuna: data em destaque dentro de um anel com marcações */
function Mostrador({ quando, progresso }: { quando: string | null | undefined; progresso: number }) {
  const r = 50;
  const c = 2 * Math.PI * r;
  const dia = quando ? quando.slice(8, 10) : null;
  const mes = quando ? formatarDataDiaMes(quando).slice(3) : null;
  return (
    <div className="sl-mostrador">
      <svg viewBox="0 0 128 128" aria-hidden="true">
        {Array.from({ length: 60 }, (_, i) => {
          const a = (i / 60) * Math.PI * 2;
          const r1 = i % 5 === 0 ? 58 : 60;
          return (
            <line
              key={i}
              x1={64 + Math.sin(a) * r1}
              y1={64 - Math.cos(a) * r1}
              x2={64 + Math.sin(a) * 62}
              y2={64 - Math.cos(a) * 62}
              className={i % 5 === 0 ? 'sl-m-marca-forte' : 'sl-m-marca'}
            />
          );
        })}
        <circle cx="64" cy="64" r={r} className="sl-m-trilho" />
        <circle
          cx="64"
          cy="64"
          r={r}
          className="sl-m-arco"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - progresso)}
          transform="rotate(-90 64 64)"
        />
      </svg>
      <div className="sl-mostrador-centro">
        {dia ? (
          <>
            <b>{dia}</b>
            <span>{mes}</span>
          </>
        ) : (
          <Scale className="w-7 h-7 opacity-80" />
        )}
      </div>
    </div>
  );
}

export function RadarInicio({ sessao, buscaGlobal, onIrPara, onAtualizarResumo }: Props) {
  const [escopo, setEscopo] = useState<'todos' | 'eu'>('todos');
  const [pautaAberta, setPautaAberta] = useState(false);
  const [itens, setItens] = useState<ItemRadar[]>([]);
  const [prazos, setPrazos] = useState<Prazo[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [totalClientes, setTotalClientes] = useState(0);
  const [totalLeads, setTotalLeads] = useState(0);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [acaoEmCurso, setAcaoEmCurso] = useState<string | null>(null);
  const [posTribuna, setPosTribuna] = useState(0);
  const [cnjCopiado, setCnjCopiado] = useState(false);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [rad, clis, lds, procs, przs] = await Promise.all([
        radarApi.listar(escopo, 14),
        clientesApi.listar().catch(() => ({ clientes: [] })),
        leadsApi.listar('abertos').catch(() => ({ leads: [] })),
        sessao.permissoes.juridico
          ? processosApi.listar('', { porEquipe: true }).catch(() => ({ processos: [] }))
          : Promise.resolve({ processos: [] }),
        sessao.permissoes.juridico
          ? prazosApi.listar('todos', undefined, { porEquipe: true }).catch(() => ({ prazos: [] }))
          : Promise.resolve({ prazos: [] }),
      ]);
      setItens(Array.isArray(rad?.itens) ? rad.itens : []);
      setTotalClientes(clis.clientes.length);
      setTotalLeads(lds.leads.length);
      setProcessos(procs.processos);
      setPrazos(przs.prazos);
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar o Radar.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [escopo]);

  const hoje = hojeIso();

  const prazosAbertos = useMemo(
    () =>
      prazos
        .filter((p) => p.situacao === 'aberto')
        .sort((a, b) => a.vencimento.localeCompare(b.vencimento)),
    [prazos],
  );
  const prazosCumpridos = useMemo(() => prazos.filter((p) => p.situacao === 'cumprido').length, [prazos]);
  const atrasados = useMemo(
    () => prazosAbertos.filter((p) => diffDiasIso(p.vencimento) < 0).length,
    [prazosAbertos],
  );
  const vencemHoje = useMemo(
    () => prazosAbertos.filter((p) => diffDiasIso(p.vencimento) === 0).length,
    [prazosAbertos],
  );
  const audiencias = useMemo(() => itens.filter((i) => i.tipo === 'compromisso'), [itens]);
  const intimacoes = useMemo(() => itens.filter((i) => i.tipo === 'intimacao'), [itens]);
  const movNovas = useMemo(
    () => processos.reduce((acc, p) => acc + Number(p.movimentacoes_novas || 0), 0),
    [processos],
  );
  const proximaAudiencia = useMemo(
    () =>
      [...audiencias]
        .filter((a) => a.quando)
        .sort((a, b) => (a.quando || '').localeCompare(b.quando || ''))[0] ?? null,
    [audiencias],
  );

  const publicacoes = useMemo(
    () => [...intimacoes, ...itens.filter((i) => i.tipo === 'movimentacao')].slice(0, 5),
    [itens, intimacoes],
  );

  const tribunais = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const p of processos) {
      const sigla = (p.tribunal || 'Outros').trim().toUpperCase();
      mapa.set(sigla, (mapa.get(sigla) || 0) + 1);
    }
    return Array.from(mapa.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [processos]);

  const semana = useMemo(() => {
    const nomes = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    return Array.from({ length: 7 }, (_, idx) => {
      const iso = somarDiasIso(hoje, idx);
      const dt = new Date(`${iso}T12:00:00Z`);
      return {
        iso,
        dia: nomes[dt.getUTCDay()],
        num: iso.slice(8, 10),
        ehHoje: idx === 0,
        fds: dt.getUTCDay() === 0 || dt.getUTCDay() === 6,
        prazos: prazosAbertos.filter((p) => p.vencimento.slice(0, 10) === iso).length,
        aud: audiencias.filter((a) => (a.quando || '').slice(0, 10) === iso).length,
      };
    });
  }, [prazosAbertos, audiencias, hoje]);
  const totalSemana = semana.reduce((s, d) => s + d.prazos + d.aud, 0);
  const maxDia = Math.max(2, ...semana.map((d) => Math.max(d.prazos, d.aud)));

  const emDia = useMemo(() => {
    const total = prazosAbertos.length + prazosCumpridos;
    if (!total) return 100;
    return Math.round(((total - atrasados) / total) * 100);
  }, [prazosAbertos.length, prazosCumpridos, atrasados]);

  const pautaFiltrada = useMemo(() => {
    const q = buscaGlobal.trim().toLowerCase();
    if (!q) return itens;
    return itens.filter((i) => {
      const cli = textoDe(i.cliente)?.toLowerCase() || '';
      const proc = numeroDe(i.processo)?.toLowerCase() || '';
      return (
        i.titulo.toLowerCase().includes(q) ||
        cli.includes(q) ||
        proc.includes(q) ||
        (i.motivo || '').toLowerCase().includes(q)
      );
    });
  }, [itens, buscaGlobal]);

  async function cumprirPrazo(prazoId: number) {
    setAcaoEmCurso(`prazo:${prazoId}`);
    try {
      await prazosApi.cumprir(prazoId);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível cumprir o prazo.');
    } finally {
      setAcaoEmCurso(null);
    }
  }

  // certidão do DJEN: o item do Radar não diz se a comunicação tem certidão (hash), então em vez de abrir uma aba às
  // cegas o painel baixa por fetch; se a API recusar (sem certidão, CNJ fora do ar…), o motivo aparece aqui na tela
  async function baixarCertidao(item: ItemRadar) {
    const id = Number(item.id.split(':')[1]);
    if (!id) return;
    setAcaoEmCurso(`certidao:${item.id}`);
    setErro(null);
    try {
      const r = await fetch(intimacoesApi.urlCertidao(id), { credentials: 'include' });
      const tipo = r.headers.get('Content-Type') || '';
      if (!r.ok || !tipo.includes('pdf')) {
        const dados: unknown = await r.json().catch(() => null);
        const msg = dados && typeof dados === 'object' && 'erro' in dados && typeof dados.erro === 'string' ? dados.erro : null;
        throw new Error(msg ? `Certidão: ${msg}` : `Não foi possível baixar a certidão (HTTP ${r.status}).`);
      }
      const nome = /filename="?([^";]+)"?/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `certidao-${id}.pdf`;
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = nome;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      // TypeError = a rede/API não respondeu; os demais são a recusa da API, com o motivo
      setErro(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Não foi possível baixar a certidão agora.');
      window.scrollTo({ top: 0, behavior: 'smooth' }); // o aviso de erro fica no topo do Radar
    } finally {
      setAcaoEmCurso(null);
    }
  }

  async function acaoRapida(item: ItemRadar) {
    const [tipo, rawId] = item.id.split(':');
    const id = Number(rawId);
    if (!id) return;
    setAcaoEmCurso(item.id);
    try {
      if (tipo === 'prazo') {
        await prazosApi.cumprir(id);
      } else if (tipo === 'lead') {
        await leadsApi.virarCliente(id);
      } else if (tipo === 'intimacao') {
        await api(`/api/intimacoes/${id}/lida`, { method: 'POST', body: {} });
      } else if (
        tipo === 'movimentacao' &&
        item.processo &&
        typeof item.processo !== 'string' &&
        item.processo.id
      ) {
        await processosApi.marcarVistas(item.processo.id);
      }
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível concluir a ação.');
    } finally {
      setAcaoEmCurso(null);
    }
  }

  const posAtual = itens.length ? Math.min(posTribuna, itens.length - 1) : 0;
  const naTribuna = itens[posAtual] ?? null;
  const fila = itens.slice(posAtual + 1, posAtual + 3);
  const irTribuna = (delta: number) => {
    if (!itens.length) return;
    setCnjCopiado(false);
    setPosTribuna((p) => (Math.min(p, itens.length - 1) + delta + itens.length) % itens.length);
  };
  const progressoTribuna = (() => {
    if (!naTribuna?.quando) return naTribuna?.urgencia === 'critica' ? 1 : 0.5;
    const d = diffDiasIso(naTribuna.quando);
    if (d <= 0) return 1;
    return Math.max(0.12, 1 - d / 14);
  })();
  const tomTribuna = (() => {
    if (!naTribuna) return 'neutro';
    if (naTribuna.urgencia === 'critica') return 'urgente';
    if (naTribuna.urgencia === 'alta') return 'alerta';
    return 'neutro';
  })();
  async function copiarCnj(cnj: string) {
    try {
      await navigator.clipboard.writeText(cnj);
      setCnjCopiado(true);
      window.setTimeout(() => setCnjCopiado(false), 1600);
    } catch {
      /* sem permissão de área de transferência */
    }
  }

  // Séries dos mini gráficos da bancada
  const seriePrazos = (() => {
    const vals = [atrasados];
    const rot = [`${atrasados} atrasado(s)`];
    for (let i = 0; i < 9; i++) {
      const iso = somarDiasIso(hoje, i);
      const n = prazosAbertos.filter((p) => p.vencimento.slice(0, 10) === iso).length;
      vals.push(n);
      rot.push(`${i === 0 ? 'hoje' : formatarDataDiaMes(iso)}: ${n}`);
    }
    return { vals, rot };
  })();
  const trilhaAudiencias = Array.from({ length: 15 }, (_, i) => {
    const iso = somarDiasIso(hoje, i);
    return audiencias.filter((a) => (a.quando || '').slice(0, 10) === iso).length;
  });
  const intimacoesPorTribunal = (() => {
    const m = new Map<string, number>();
    for (const i of intimacoes) m.set(siglaDe(i), (m.get(siglaDe(i)) || 0) + 1);
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
  })();
  const andamentosPorProcesso = [...processos]
    .map((p) => ({ n: Number(p.movimentacoes_novas || 0), cnj: p.numero_cnj }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);


  return (
    <div className="space-y-4">
      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-500/10 border border-red-500/25 p-4 text-sm text-red-600">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      <section className="sl-palco">
        {/* ========== Abertura da sessão (centralizada, eixo da sala) ========== */}
        <header className="sl-abertura sl-abertura-linha gap-x-6 gap-y-3">
          <h1 className="sl-saudacao !mt-0">
            {saudacao()}, {primeiroNome(sessao.usuario.nome)}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {sessao.permissoes.juridico && (
              <div className="sl-segmento" role="group" aria-label="Escopo">
                <button type="button" data-ativo={escopo === 'todos'} onClick={() => setEscopo('todos')}>
                  Escritório
                </button>
                <button type="button" data-ativo={escopo === 'eu'} onClick={() => setEscopo('eu')}>
                  Meus itens
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => void carregar()}
              disabled={carregando}
              className="sl-icone-btn"
              aria-label="Atualizar"
              title="Atualizar"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* ========== Bancada: a pauta do dia ========== */}
        <article className="sl-card sl-bancada">
          <CabecalhoCard
            icone={<Gavel className="w-4 h-4" />}
            titulo="Pauta do dia"
            extra={
              <div className="sl-tribunais">
                {tribunais.map(([sigla, n]) => (
                  <button key={sigla} type="button" onClick={() => onIrPara('processos')}>
                    {sigla} <span>{n}</span>
                  </button>
                ))}
              </div>
            }
            onAbrir={() => onIrPara('prazos')}
          />
          <div className="sl-bancada-grade">
            <button type="button" className="sl-interno" onClick={() => onIrPara('prazos')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><Hourglass className="w-3.5 h-3.5" /></span>
                Prazos para hoje
              </div>
              <div className="sl-interno-base">
                <div>
                  <div className="sl-num">{vencemHoje + atrasados}</div>
                  <div className="sl-interno-nota" data-tom={atrasados > 0 ? 'urgente' : 'neutro'}>
                    {atrasados > 0 ? `${atrasados} atrasado${atrasados === 1 ? '' : 's'}` : 'nenhum atrasado'}
                  </div>
                </div>
                <MiniColunas valores={seriePrazos.vals} destaques={[0, 1]} rotulos={seriePrazos.rot} />
              </div>
            </button>
            <button type="button" className="sl-interno" onClick={() => onIrPara('agenda')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><CalendarDays className="w-3.5 h-3.5" /></span>
                Audiências
              </div>
              <div className="sl-interno-base">
                <div>
                  <div className="sl-num">{audiencias.length}</div>
                  <div className="sl-interno-nota">
                    {proximaAudiencia?.quando ? `próxima ${formatarDataDiaMes(proximaAudiencia.quando)}` : 'nenhuma marcada'}
                  </div>
                </div>
                <MiniTrilha dias={trilhaAudiencias} />
              </div>
            </button>
            <button type="button" className="sl-interno" onClick={() => onIrPara('intimacoes')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><Inbox className="w-3.5 h-3.5" /></span>
                Intimações a ler
              </div>
              <div className="sl-interno-base">
                <div>
                  <div className="sl-num">{intimacoes.length}</div>
                  <div className="sl-interno-nota">no DJEN</div>
                </div>
                {intimacoesPorTribunal.length > 0 ? (
                  <MiniSegmentos partes={intimacoesPorTribunal} />
                ) : (
                  <span className="sl-interno-nota">caixa limpa</span>
                )}
              </div>
            </button>
            <button type="button" className="sl-interno" onClick={() => onIrPara('processos')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><Activity className="w-3.5 h-3.5" /></span>
                Andamentos novos
              </div>
              <div className="sl-interno-base">
                <div>
                  <div className="sl-num">{movNovas}</div>
                  <div className="sl-interno-nota">em {processos.length} processos</div>
                </div>
                <MiniColunas
                  valores={andamentosPorProcesso.map((p) => p.n)}
                  destaques={[0]}
                  rotulos={andamentosPorProcesso.map((p) => `${p.cnj}: ${p.n}`)}
                />
              </div>
            </button>
          </div>
        </article>

        {/* ========== Mesa · Tribuna · Cartório ========== */}
        <div className="sl-piso">
          <article className="sl-card">
            <CabecalhoCard
              icone={<FileText className="w-4 h-4" />}
              titulo="Sua mesa"
              onAbrir={() => onIrPara('prazos')}
            />
            <ul className="sl-lista">
              {prazosAbertos.slice(0, 5).map((p) => {
                const rel = prazoRelativo(p.vencimento);
                return (
                  <li key={p.id} className="sl-linha">
                    <span className="sl-data">{formatarDataDiaMes(p.vencimento)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="sl-linha-titulo">{p.descricao}</div>
                      <div className="sl-linha-meta">{p.cliente_nome || 'Sem cliente'}</div>
                    </div>
                    <button
                      type="button"
                      className="sl-pilula sl-pilula-acao"
                      data-tom={rel.tom}
                      disabled={acaoEmCurso === `prazo:${p.id}`}
                      onClick={() => void cumprirPrazo(p.id)}
                      title="Marcar como cumprido"
                    >
                      <span className="sl-pilula-normal">{rel.texto}</span>
                      <span className="sl-pilula-hover">Cumprir</span>
                    </button>
                  </li>
                );
              })}
              {prazosAbertos.length === 0 && <li className="sl-vazio">Mesa limpa. Nenhum prazo aberto.</li>}
            </ul>
          </article>

          <article
            className="sl-card sl-tribuna"
            tabIndex={0}
            aria-label="Com a palavra: item em foco"
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') irTribuna(1);
              if (e.key === 'ArrowLeft') irTribuna(-1);
            }}
          >
            <div className="sl-tribuna-cab">
              <span className="sl-cab-icone">
                <Scale className="w-4 h-4" />
              </span>
              <span className="mr-auto">Com a palavra</span>
              {itens.length > 1 && (
                <div className="sl-navegador">
                  <button type="button" onClick={() => irTribuna(-1)} aria-label="Item anterior">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="tabular-nums">
                    {posAtual + 1}
                    <em>/{itens.length}</em>
                  </span>
                  <button type="button" onClick={() => irTribuna(1)} aria-label="Próximo item">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
            {naTribuna ? (
              <>
                <div className="sl-tribuna-corpo" key={naTribuna.id}>
                  <Mostrador quando={naTribuna.quando} progresso={progressoTribuna} />
                  <span className="sl-tribuna-status" data-tom={tomTribuna}>
                    <i />
                    {LABEL_TIPO[naTribuna.tipo] || naTribuna.tipo}
                    {naTribuna.motivo ? ` · ${naTribuna.motivo}` : ''}
                  </span>
                  <h2 className="sl-tribuna-titulo">{naTribuna.titulo}</h2>
                  {textoDe(naTribuna.cliente) && (
                    <p className="sl-tribuna-cliente">{textoDe(naTribuna.cliente)}</p>
                  )}
                  {numeroDe(naTribuna.processo) && (
                    <button
                      type="button"
                      className="sl-cnj"
                      onClick={() => void copiarCnj(numeroDe(naTribuna.processo) as string)}
                      title="Copiar número do processo"
                    >
                      <span className="tabular-nums">{numeroDe(naTribuna.processo)}</span>
                      {cnjCopiado ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <div className="sl-tribuna-acoes">
                    {ACAO_TIPO[naTribuna.tipo] && (
                      <button
                        type="button"
                        className="sl-btn-escuro"
                        disabled={acaoEmCurso === naTribuna.id}
                        onClick={() => void acaoRapida(naTribuna)}
                      >
                        <Check className="w-4 h-4" />
                        {ACAO_TIPO[naTribuna.tipo]}
                      </button>
                    )}
                    {/* "Abrir autos" só para o que é de um processo; lead, faturamento etc. abrem a própria tela */}
                    {destinoDe(naTribuna) !== 'radar' && (
                      <button type="button" className="sl-btn-claro" onClick={() => onIrPara(destinoDe(naTribuna))}>
                        {naTribuna.processo ? 'Abrir autos' : 'Abrir'}
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {fila.length > 0 && (
                  <div className="sl-tribuna-fila">
                    <span className="sl-tribuna-fila-rotulo">A seguir</span>
                    {fila.map((i, k) => (
                      <button key={i.id} type="button" onClick={() => irTribuna(k + 1)}>
                        <i data-urgencia={i.urgencia} />
                        <span className="truncate flex-1 text-left">{i.titulo}</span>
                        <em>{LABEL_TIPO[i.tipo] || i.tipo}</em>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="sl-vazio">Nada pendente. A sessão está em ordem.</p>
            )}
          </article>

          <article className="sl-card">
            <CabecalhoCard
              icone={<Landmark className="w-4 h-4" />}
              titulo="Cartório"
              onAbrir={() => onIrPara('intimacoes')}
            />
            <ul className="sl-lista">
              {publicacoes.map((i) => (
                <li key={i.id} className="sl-linha">
                  <span className="sl-avatar">{siglaDe(i)}</span>
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    onClick={() => onIrPara(destinoDe(i))}
                  >
                    <div className="sl-linha-titulo">{i.titulo.replace(/^Intimação:\s*/, '')}</div>
                    <div className="sl-linha-meta">
                      {i.tipo === 'intimacao' ? 'DJEN' : 'DataJud'}
                      {textoDe(i.cliente) ? ` · ${textoDe(i.cliente)}` : ''}
                    </div>
                  </button>
                  {i.tipo === 'intimacao' && sessao.permissoes.juridico && (
                    <button
                      type="button"
                      onClick={() => void baixarCertidao(i)}
                      disabled={acaoEmCurso === `certidao:${i.id}`}
                      title="Baixar a certidão oficial (PDF) desta comunicação no DJEN"
                      className="sl-btn-mini inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <FileText className="w-3 h-3" />
                      {acaoEmCurso === `certidao:${i.id}` ? 'Baixando…' : 'Certidão'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="sl-btn-escuro sl-btn-mini"
                    disabled={acaoEmCurso === i.id}
                    onClick={() => void acaoRapida(i)}
                  >
                    {i.tipo === 'intimacao' ? 'Ciente' : 'Visto'}
                  </button>
                </li>
              ))}
              {publicacoes.length === 0 && <li className="sl-vazio">Nenhuma publicação nova.</li>}
            </ul>
          </article>
        </div>

        {/* ========== Galeria (semana) · Carteira ========== */}
        <div className="sl-galeria">
          <article className="sl-card">
            <CabecalhoCard
              icone={<CalendarDays className="w-4 h-4" />}
              titulo="Pauta da semana"
              extra={
                <span className="sl-legenda">
                  <i data-tipo="prazo" /> prazos <i data-tipo="aud" /> audiências
                </span>
              }
              onAbrir={() => onIrPara('agenda')}
            />
            <div className="flex items-baseline gap-2 mt-4">
              <span className="sl-num">{totalSemana}</span>
              <span className="sl-texto-suave text-[14px]">compromissos nos próximos 7 dias</span>
            </div>
            <div className="sl-semana">
              {semana.map((d) => {
                const alturaP = d.prazos ? 26 + (d.prazos / maxDia) * 86 : 0;
                const alturaA = d.aud ? 26 + (d.aud / maxDia) * 86 : 0;
                return (
                  <button
                    key={d.iso}
                    type="button"
                    className="sl-dia"
                    data-hoje={d.ehHoje}
                    onClick={() => onIrPara('agenda')}
                    title={`${d.prazos} prazo(s) · ${d.aud} audiência(s)`}
                  >
                    <span className="sl-dia-barras">
                      {d.prazos + d.aud === 0 && <i data-tipo="livre" />}
                      {d.aud > 0 && <i data-tipo="aud" style={{ height: alturaA }}>{d.aud}</i>}
                      {d.prazos > 0 && <i data-tipo="prazo" style={{ height: alturaP }}>{d.prazos}</i>}
                    </span>
                    <span className="sl-dia-nome">{d.ehHoje ? 'hoje' : `${d.dia} ${d.num}`}</span>
                  </button>
                );
              })}
            </div>
          </article>

          <article className="sl-card">
            <CabecalhoCard
              icone={<Users className="w-4 h-4" />}
              titulo="Carteira"
              onAbrir={() => onIrPara('clientes')}
            />
            <div className="flex items-baseline gap-2 mt-4">
              <span className="sl-num">{totalClientes}</span>
              <span className="sl-texto-suave text-[14px]">
                clientes · {processos.length} processos
              </span>
            </div>
            <div className="sl-juri" aria-hidden="true">
              {Array.from({ length: Math.min(totalClientes, 14) }, (_, k) => (
                <i key={`c${k}`} />
              ))}
              {Array.from({ length: Math.min(totalLeads, 4) }, (_, k) => (
                <i key={`l${k}`} data-novo="true" />
              ))}
            </div>
            <div className="sl-rodape-card">
              <span>
                <i className="sl-ponto" data-tom="ok" /> {emDia}% dos prazos em dia
              </span>
              {totalLeads > 0 && (
                <button type="button" onClick={() => onIrPara('clientes')}>
                  <i className="sl-ponto" data-tom="urgente" /> {totalLeads} novos contatos
                </button>
              )}
            </div>
          </article>
        </div>

        <div className="flex justify-center pt-1">
          <button
            type="button"
            className="sl-btn-claro"
            onClick={() => setPautaAberta((v) => !v)}
            aria-expanded={pautaAberta}
          >
            {pautaAberta ? 'Recolher pauta' : `Pauta completa · ${pautaFiltrada.length}`}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${pautaAberta ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {pautaAberta && (
          <article className="sl-card">
            <ul className="sl-lista">
              {pautaFiltrada.map((i) => (
                <li key={i.id} className="sl-linha">
                  <i className="sl-ponto" data-tom={i.urgencia === 'critica' ? 'urgente' : i.urgencia === 'alta' ? 'alerta' : 'neutro'} />
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    onClick={() => onIrPara(destinoDe(i))}
                  >
                    <div className="sl-linha-titulo">{i.titulo}</div>
                    <div className="sl-linha-meta">
                      {LABEL_TIPO[i.tipo] || i.tipo}
                      {i.motivo ? ` · ${i.motivo}` : ''}
                      {textoDe(i.cliente) ? ` · ${textoDe(i.cliente)}` : ''}
                    </div>
                  </button>
                  {ACAO_TIPO[i.tipo] && (
                    <button
                      type="button"
                      className="sl-btn-escuro sl-btn-mini"
                      disabled={acaoEmCurso === i.id}
                      onClick={() => void acaoRapida(i)}
                    >
                      {ACAO_TIPO[i.tipo]}
                    </button>
                  )}
                </li>
              ))}
              {pautaFiltrada.length === 0 && <li className="sl-vazio">Nada na pauta.</li>}
            </ul>
          </article>
        )}
      </section>
    </div>
  );
}
