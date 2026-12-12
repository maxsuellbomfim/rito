import type { ConfigPecas, Documento } from './pecas/documento';
import { definirFusoEscritorio } from './format';
import { urlArtigo, urlBusca, type ArtigoLei, type BuscaLeis, type Conferencia, type EscopoBusca, type Tribunal } from './pecas/legislacao';

export type Papel = 'dono' | 'advogado' | 'estagiario' | 'secretaria';

export interface SessaoRito {
  usuario: {
    id: number;
    nome: string;
    email: string;
    papel: Papel;
    papel_rotulo: string;
    oab: string | null;
    telefone?: string | null;
    /** data URL (PNG/JPEG/WebP, até 256 px) ou null */
    foto?: string | null;
  };
  conta: {
    id: number;
    nome: string;
  };
  permissoes: {
    juridico: boolean;
    advogado: boolean;
    admin: boolean;
    processos: 'todos' | 'selecionados';
    faturamento?: Array<'aprovar_horas' | 'aprovar_horas_todos' | 'faturar' | 'gerir_cobranca'>;
  };
  /** cargo da pessoa (Recepcionista, Estagiário...): o painel esconde telas; a API confere de novo */
  cargo?: { id: number; nome: string; cor: string; nivel: number; permissoes: PermissoesCargo } | null;
}

export type AcaoCargo = 'ver' | 'criar' | 'editar' | 'apagar';
export type ModuloCargo = 'radar' | 'whatsapp' | 'agenda' | 'clientes' | 'documentos' | 'processos' | 'intimacoes' | 'pecas'
  | 'financeiro' | 'relatorios' | 'chat' | 'equipe' | 'configuracoes';
export interface PermissoesCargo {
  modulos: Partial<Record<ModuloCargo, AcaoCargo[]>>;
  especiais: string[];
  alcance: 'meus' | 'equipe' | 'escritorio';
}
/** a sessão pode usar o módulo? (sem cargo = vale o papel, como sempre foi) */
export const cargoPode = (s: SessaoRito, modulo: ModuloCargo, acao: AcaoCargo = 'ver') =>
  !s.cargo || s.usuario.papel === 'dono' || !!s.cargo.permissoes.modulos[modulo]?.includes(acao);
export const cargoEspecial = (s: SessaoRito, id: string) => !s.cargo || s.usuario.papel === 'dono' || s.cargo.permissoes.especiais.includes(id);

export interface Cargo {
  id: number;
  nome: string;
  cor: string;
  descricao: string | null;
  papel_base: 'advogado' | 'estagiario' | 'secretaria';
  nivel: number;
  permissoes: PermissoesCargo;
  pessoas: number;
}
export interface CatalogoCargos {
  modulos: Array<{ id: ModuloCargo; nome: string; grupo: string }>;
  acoes: AcaoCargo[];
  especiais: Array<{ id: string; nome: string; dica: string }>;
  alcances: Array<{ id: PermissoesCargo['alcance']; nome: string }>;
}
export type ModeloCargo = Omit<Cargo, 'id' | 'pessoas' | 'descricao'> & { descricao: string };

export interface NumeroWhatsapp {
  id: number;
  nome: string;
  cor: string;
  telefone: string | null;
  provedor: string;
  provedor_nome: string;
  ativo: boolean;
  conectado: boolean;
  setores: number[];
  conversas_abertas: number;
  campos?: Record<string, string | { definido: boolean; fim?: string }>;
  webhook?: string | null;
}
export interface ProvedorNumero {
  id: string;
  nome: string;
  dica: string;
  campos: Array<{ key: string; label: string; secret: boolean; required: boolean; placeholder?: string }>;
}

export interface SalaChat {
  sala: string;
  tipo: 'escritorio' | 'equipe' | 'pessoa';
  nome: string;
  cor?: string;
  pessoa_id?: number;
  nao_lidas: number;
  ultima: MensagemChat | null;
}
export interface MensagemChat {
  id: number;
  sala: string;
  autor_id: number;
  autor_nome: string;
  criado_em: string;
  texto: string;
  apagada: boolean;
  minha: boolean;
  pode_apagar: boolean;
}

export interface EtapaCronograma {
  id: number;
  ordem: number;
  nome: string;
  duracao_dias: number;
  paralela: boolean;
  status: 'pendente' | 'andamento' | 'concluida';
  motivo: string | null;
  data_planejada: string | null;
  data_prevista: string | null;
  data_realizada: string | null;
  data_prometida: string | null;
  prevista_fixada: boolean;
  atrasada: boolean;
  desvio_dias: number;
}
export interface Cronograma {
  inicio: string | null;
  etapas: EtapaCronograma[];
  resumo: { total: number; concluidas: number; atrasadas: number; atual: EtapaCronograma | null; fim_previsto: string | null; fim_planejado: string | null };
  modelos: Array<{ id: string; nome: string; etapas: number }>;
}

export interface ItemRadar {
  id: string;
  tipo: string;
  urgencia: 'critica' | 'alta' | 'media' | 'baixa';
  motivo?: string;
  quando?: string | null;
  titulo: string;
  resumo?: string | null;
  origem?: string;
  acoes?: string[];
  cliente?: { id: number; nome: string } | string | null;
  processo?: { id: number | null; numero_cnj: string } | string | null;
  responsavel?: { id: number; nome: string } | string | null;
  /** lembretes do faturamento (#58): seção do painel que resolve o item */
  destino?: 'faturamento' | 'horas' | 'despesas';
}

export interface RespostaRadar {
  gerado_em?: string;
  hoje?: string;
  fuso?: string;
  de?: 'eu' | 'todos';
  dias?: number;
  contagem?: Record<'critica' | 'alta' | 'media' | 'baixa', number>;
  por_tipo?: Record<string, number>;
  itens: ItemRadar[];
}

export interface Cliente {
  id: number;
  nome: string;
  tipo_pessoa: 'PF' | 'PJ';
  cpf_cnpj: string | null;
  telefone: string | null;
  email: string | null;
  endereco?: string | null;
  observacoes?: string | null;
  responsavel_id: number | null;
  ativo: boolean;
  whatsapp_autorizado?: boolean;
  criado_em?: string;
  /** só na lista: números do cliente (vêm conforme a permissão) */
  responsavel_nome?: string | null;
  processos_ativos?: number;
  prazos_abertos?: number;
  prazos_atrasados?: number;
  a_receber_centavos?: number;
}

export interface FichaCliente {
  cliente: Cliente;
  processos: Array<{
    id: number;
    numero_cnj: string;
    tribunal: string | null;
    polo: string;
    arquivado: boolean;
  }>;
  documentos_pendentes: Array<{
    id: number;
    descricao: string;
    ate: string | null;
    situacao: string;
    pedido_em: string;
  }>;
  tarefas: Array<{
    id: number;
    titulo: string;
    vencimento: string | null;
    situacao: string;
  }>;
}

export interface Lead {
  id: number;
  nome: string | null;
  telefone: string | null;
  email: string | null;
  mensagem: string | null;
  origem: 'site' | 'whatsapp' | 'indicacao' | 'outro' | 'meta_ads' | 'instagram';
  situacao: 'novo' | 'em_atendimento' | 'virou_cliente' | 'arquivado';
  /** Lead Ads (Meta): campanha, anúncio e de onde veio o formulário */
  campanha_nome?: string | null;
  anuncio_nome?: string | null;
  plataforma?: string | null;
  responsavel_id: number | null;
  responsavel_nome?: string | null;
  cliente_id?: number | null;
  ultima_entrada_em: string;
  ultima_resposta_em?: string | null;
}

export interface ProcessoResumo {
  id: number;
  /** equipe do escritório (setor) em que o processo está; null = sem equipe */
  equipe_id?: number | null;
  /** o mais recente entre o DataJud e a publicação no DJEN (só na lista) */
  ultimo_andamento?: {
    origem: 'datajud' | 'djen';
    id: number;
    data: string;
    data_hora: string | null;
    nome: string;
    relevante: boolean;
    tipo: string | null;
    rotulo: string | null;
    novo: boolean;
  } | null;
  numero_cnj: string;
  tribunal: string | null;
  segmento: string | null;
  clientes: Array<{
    id: number;
    nome: string;
    polo: string;
    whatsapp_consulta?: boolean;
  }>;
  responsavel: { id: number; nome: string } | null;
  arquivado: boolean;
  /** caso (pasta) do faturamento a que o processo pertence (#58) */
  caso_id?: number | null;
  classe?: string | null;
  assuntos?: string[] | null;
  orgao_julgador?: string | null;
  grau?: string | null;
  data_ajuizamento?: string | null;
  nivel_sigilo?: number | null;
  anotacoes?: string | null;
  monitoramento?: {
    ligado: boolean;
    sincronizando: boolean;
    encontrado: boolean | null;
    sincronizado_em: string | null;
    aviso: string | null;
  };
  movimentacoes_novas?: number | string;
  intimacoes_novas?: number | string;
  prazos_abertos?: number | string;
}

export interface Movimentacao {
  id: number;
  grau: string | null;
  data_hora: string;
  codigo: number | null;
  nome: string;
  complementos: unknown;
  orgao: string | null;
  relevante: boolean;
  nova: boolean;
  tipo?: string;
  tem_prazo?: boolean;
  prazo_sugerido?: {
    dias: number;
    dias_uteis: boolean;
    descricao: string;
    base?: string;
  } | null;
}

export interface Prazo {
  id: number;
  processo_id: number | null;
  cliente_id: number | null;
  descricao: string;
  inicio: string | null;
  dias: number | null;
  dias_uteis: boolean;
  vencimento: string;
  situacao: 'aberto' | 'cumprido' | 'perdido';
  responsavel_id: number | null;
  numero_cnj?: string | null;
  cliente_nome?: string | null;
  responsavel_nome?: string | null;
  cumprido_em?: string | null;
}

export interface HistoricoPrazo {
  vencimento_antes: string;
  vencimento_depois: string;
  motivo: string;
  em: string;
  usuario: string | null;
}

export interface DocumentoPendente {
  id: number;
  cliente_id: number;
  cliente_nome: string;
  processo_id: number | null;
  numero_cnj: string | null;
  descricao: string;
  ate: string | null;
  situacao: 'pendente' | 'recebido' | 'cancelado';
  pedido_em: string;
  vezes_cobrado?: number;
}

export interface MembroEquipe {
  id: number;
  nome: string;
  email: string;
  papel: Papel;
  papel_rotulo: string;
  oab: string | null;
  ativo: boolean;
  ultimo_acesso: string | null;
  acesso_processos: 'todos' | 'selecionados';
  processos_liberados: number;
  cargo_id?: number | null;
  cargo_nome?: string | null;
  cargo_cor?: string | null;
}

export interface Honorario {
  id: number;
  cliente_id: number;
  cliente_nome: string | null;
  processo_id: number | null;
  numero_cnj: string | null;
  descricao: string;
  modalidade: 'fixo' | 'parcelado' | 'exito' | 'fatura';
  valor_total_centavos: number;
  recebido_centavos: number;
  em_aberto_centavos: number;
  parcelas: number;
  pagamentos_qtd: number;
  percentual_exito: number | null;
  vencimento: string | null;
  situacao: 'aberto' | 'quitado' | 'cancelado';
  atrasado: boolean;
  observacoes: string | null;
  criado_em: string;
}

export interface ResumoHonorarios {
  combinado_centavos: number;
  recebido_centavos: number;
  em_aberto_centavos: number;
  atrasado_centavos: number;
  percentual_recebido: number;
}

export interface DocumentoArquivo {
  id: number;
  cliente_id: number | null;
  cliente_nome?: string | null;
  processo_id: number | null;
  numero_cnj?: string | null;
  documento_pai_id: number | null;
  titulo: string;
  nome_arquivo: string;
  mime: string;
  tamanho_bytes: number;
  sha256: string;
  assinado: boolean;
  observacoes: string | null;
  criado_em: string;
  criado_por_nome?: string | null;
}

export interface RegistroAuditoria {
  id: number;
  usuario_id: number | null;
  usuario_nome: string | null;
  acao: string;
  entidade: string;
  entidade_id: string | null;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
  ip: string | null;
  criado_em: string;
}

export interface ConcentracaoJurimetria {
  entidades: number;
  total: number;
  top: Array<{ posicao: number; valor: number; parcela: number }>;
  parcela_top: number;
}

export interface Jurimetria {
  gerado_em: string;
  hoje: string;
  volume: {
    total: number;
    ativos: number;
    arquivados: number;
    sigilosos: number;
    por_tribunal: Array<{ tribunal: string; total: number; ativos: number }>;
    por_classe: Array<{ classe_codigo: number | null; total: number }>;
    por_area: Array<{ area: string; total: number }>;
  };
  valor_causa: {
    com_valor: number;
    total: number;
    mediana: number | null;
    por_tribunal: Array<{ tribunal: string; total: number; mediana: number | null }>;
  };
  prazos: {
    total: number;
    cumpridos: number;
    perdidos: number;
    abertos: number;
    concluidos: number;
    pct_no_prazo: number | null; // null: nenhum prazo encerrado nem vencido ainda
    vencidos_abertos?: number;
    a_vencer_7: number;
    a_vencer_30: number;
  };
  tempo: {
    idade_media_dias_ativos: number | null;
    tempo_medio_dias_arquivamento: number | null;
  };
  clientes: {
    com_processo: number;
    por_processos: ConcentracaoJurimetria;
    por_valor: ConcentracaoJurimetria;
  };
  parados: { dias: number; total: number };
}

export class ErroApi extends Error {
  status: number;
  /** corpo da resposta de erro (ex.: 409 da peça traz quem salvou antes) */
  dados: unknown;

  constructor(mensagem: string, status: number, dados: unknown = null) {
    super(mensagem);
    this.name = 'ErroApi';
    this.status = status;
    this.dados = dados;
  }
}

/** Equipe escolhida no seletor do topo (null = todas). Fica no navegador, por pessoa. */
export const CHAVE_EQUIPE = 'rito-equipe';
export function esquecerEquipe() {
  try { localStorage.removeItem(CHAVE_EQUIPE); } catch { /* navegador sem localStorage */ }
}
export function equipeEscolhida(): number | null {
  try {
    const n = Number(localStorage.getItem(CHAVE_EQUIPE));
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export async function api<T>(
  caminho: string,
  opcoes: Omit<RequestInit, 'body'> & { body?: unknown; porEquipe?: boolean } = {},
): Promise<T> {
  const { headers, porEquipe, ...resto } = opcoes;
  // a API só aceita escrita com JSON (proteção contra CSRF: 415 sem Content-Type); escrita sem corpo vai como {}
  const escrita = !['GET', 'HEAD', 'OPTIONS'].includes(String(resto.method || 'GET').toUpperCase());
  const body = opcoes.body === undefined && escrita ? {} : opcoes.body;
  delete (resto as { body?: unknown }).body;
  const cabecalhos = new Headers(headers);
  // equipe escolhida no topo do painel: só as listas que a tela recorta por equipe pedem (porEquipe) — Radar, lista de
  // prazos, lista de processos e o cadastro de processo (entra na equipe). Os seletores de processo de Agenda,
  // Documentos, Honorários, Intimações e Peças continuam vendo todos (a maioria dos processos não tem equipe).
  const equipe = porEquipe ? equipeEscolhida() : null;
  if (equipe && !cabecalhos.has('X-Rito-Equipe')) cabecalhos.set('X-Rito-Equipe', String(equipe));
  if (body !== undefined && !cabecalhos.has('Content-Type')) {
    cabecalhos.set('Content-Type', 'application/json');
  }

  let resposta: Response;
  try {
    resposta = await fetch(caminho, {
      ...resto,
      credentials: 'include',
      headers: cabecalhos,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ErroApi(
      'Não foi possível conectar na API do Rito. Verifique se `api/` está rodando em http://127.0.0.1:3000.',
      0,
    );
  }

  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok) {
    const mensagem =
      dados && typeof dados === 'object' && 'erro' in dados && typeof dados.erro === 'string'
        ? dados.erro
        : `Erro inesperado (HTTP ${resposta.status}).`;
    throw new ErroApi(mensagem, resposta.status, dados);
  }

  return dados as T;
}

export const authApi = {
  eu: () => api<SessaoRito>('/api/eu'),
  /** instalação nova (sem escritório) mostra o passo a passo da primeira conta em vez do login */
  estado: () => api<{ primeira_conta: boolean; cadastro: boolean }>('/api/auth/estado'),
  entrar: (email: string, senha: string) =>
    // a equipe escolhida é de quem estava logado neste navegador: outra pessoa (ou outro escritório) começa em "todas"
    api<SessaoRito>('/api/auth/entrar', { method: 'POST', body: { email, senha } }).then((s) => { esquecerEquipe(); return s; }),
  cadastro: (dados: {
    setup_token?: string;
    escritorio: string;
    nome: string;
    email: string;
    senha: string;
    oab?: string;
  }) => api<SessaoRito>('/api/auth/cadastro', { method: 'POST', body: dados }).then((s) => { esquecerEquipe(); return s; }),
  sair: () => api<{ ok: boolean }>('/api/auth/sair', { method: 'POST', body: {} }).finally(esquecerEquipe),
};

export type Notificacao = ItemRadar & { chave: string; lida: boolean };
export const notificacoesApi = {
  listar: () => api<{ itens: Notificacao[]; nao_lidas: number }>('/api/notificacoes', { porEquipe: true }),
  marcar: (chaves?: string[]) => api<{ ok: boolean }>('/api/notificacoes/lidas', { method: 'POST', body: chaves ? { chaves } : {}, porEquipe: true }),
};

export const radarApi = {
  listar: (de: 'eu' | 'todos' = 'todos', dias = 14) =>
    api<RespostaRadar>(`/api/radar?de=${de}&dias=${dias}`, { porEquipe: true }).then((r) => {
      definirFusoEscritorio(r.fuso); // "hoje" do painel passa a ser o do escritório
      return r;
    }),
  resumo: () =>
    api<{
      contagem: Record<'critica' | 'alta' | 'media' | 'baixa', number>;
      por_tipo: Record<string, number>;
      total: number;
    }>('/api/radar/resumo?de=todos', { porEquipe: true }),
};

export const jurimetriaApi = {
  carregar: () => api<Jurimetria>('/api/jurimetria'),
};

export const clientesApi = {
  listar: (
    busca = '',
    situacao: 'ativos' | 'inativos' | 'todos' | boolean = 'ativos',
    limite?: number,
  ) => {
    const q = new URLSearchParams();
    if (busca.trim()) q.set('busca', busca.trim());
    if (typeof situacao === 'boolean') {
      if (situacao) q.set('inativos', '1');
    } else if (situacao !== 'ativos') {
      q.set('situacao', situacao);
    }
    if (limite !== undefined) q.set('limite', String(limite));
    const qs = q.toString();
    return api<{ clientes: Cliente[] }>(`/api/clientes${qs ? `?${qs}` : ''}`);
  },
  criar: (dados: {
    nome: string;
    tipo_pessoa: 'PF' | 'PJ';
    cpf_cnpj?: string;
    telefone?: string;
    email?: string;
    endereco?: string;
    observacoes?: string;
    whatsapp_autorizado?: boolean;
  }) => api<{ cliente: Cliente }>('/api/clientes', { method: 'POST', body: dados }),
  ficha: (id: number) => api<FichaCliente>(`/api/clientes/${id}`),
  atualizar: (id: number, dados: Partial<Cliente>) =>
    api<{ cliente: Cliente }>(`/api/clientes/${id}`, { method: 'PATCH', body: dados }),
};

export const leadsApi = {
  listar: (situacao = 'abertos') =>
    api<{ leads: Lead[] }>(`/api/leads?situacao=${encodeURIComponent(situacao)}`),
  criar: (dados: { nome?: string; telefone?: string; email?: string; mensagem?: string; origem?: string }) =>
    api<{ lead: Lead }>('/api/leads', { method: 'POST', body: dados }),
  assumir: (id: number) => api<{ lead: Lead }>(`/api/leads/${id}/assumir`, { method: 'POST', body: {} }),
  respondido: (id: number) =>
    api<{ lead: Lead }>(`/api/leads/${id}/respondido`, { method: 'POST', body: {} }),
  arquivar: (id: number) =>
    api<{ id: number }>(`/api/leads/${id}/arquivar`, { method: 'POST', body: {} }),
  virarCliente: (id: number, nome?: string) =>
    api<{ cliente: Cliente }>(`/api/leads/${id}/cliente`, {
      method: 'POST',
      body: nome ? { nome } : {},
    }),
};

export const processosApi = {
  /** porEquipe: só a tela de Processos e o Radar recortam pela equipe do topo; seletores de processo pedem todos */
  listar: (busca = '', opcoes: { porEquipe?: boolean } = {}) =>
    api<{ processos: ProcessoResumo[] }>(
      `/api/processos${busca.trim() ? `?busca=${encodeURIComponent(busca.trim())}` : ''}`,
      { porEquipe: opcoes.porEquipe },
    ),
  /** o processo novo entra na equipe escolhida no topo (a API lê o cabeçalho) */
  criar: (dados: {
    numero_cnj: string;
    cliente_ids?: number[];
    polo?: 'ativo' | 'passivo' | 'terceiro';
    anotacoes?: string;
  }) =>
    api<{ processo: ProcessoResumo; aviso: string | null }>('/api/processos', {
      method: 'POST',
      body: dados,
      porEquipe: true,
    }),
  detalhe: (id: number) =>
    api<{
      processo: ProcessoResumo;
      prazos?: Prazo[];
      movimentacoes?: Movimentacao[];
    }>(`/api/processos/${id}`),
  atualizar: (id: number, dados: { anotacoes?: string; monitorar?: boolean }) =>
    api<{ processo: ProcessoResumo }>(`/api/processos/${id}`, { method: 'PATCH', body: dados }),
  sincronizar: (id: number) =>
    api<{ em_andamento: boolean; mensagem: string }>(`/api/processos/${id}/sincronizar`, {
      method: 'POST',
      body: {},
    }),
  movimentacoes: (id: number) =>
    api<{ movimentacoes: Movimentacao[] }>(`/api/processos/${id}/movimentacoes`),
  marcarVistas: (id: number) =>
    api<{ marcadas: number }>(`/api/processos/${id}/movimentacoes/vistas`, {
      method: 'POST',
      body: {},
    }),
  criarPrazoDaMovimentacao: (movId: number) =>
    api<{ prazo: Prazo; observacao: string }>(`/api/movimentacoes/${movId}/prazo`, {
      method: 'POST',
      body: {},
    }),
};

export const prazosApi = {
  listar: (
    situacao: 'aberto' | 'cumprido' | 'perdido' | 'todos' = 'todos',
    clienteId?: number,
    opcoes: { porEquipe?: boolean } = {},
  ) => {
    const q = new URLSearchParams({ situacao });
    if (clienteId !== undefined) q.set('cliente', String(clienteId));
    return api<{ prazos: Prazo[] }>(`/api/prazos?${q.toString()}`, { porEquipe: opcoes.porEquipe });
  },
  calcular: (dados: { inicio: string; dias: number; dias_uteis: boolean }) =>
    api<{
      vencimento: string;
      nao_contados: Array<{ data: string; motivo: string }>;
      observacao: string;
    }>('/api/prazos/calcular', { method: 'POST', body: dados }),
  criar: (dados: {
    descricao: string;
    processo_id?: number;
    cliente_id?: number;
    vencimento?: string;
    inicio?: string;
    dias?: number;
    dias_uteis?: boolean;
  }) => api<{ prazo: Prazo }>('/api/prazos', { method: 'POST', body: dados }),
  cumprir: (id: number) =>
    api<{ id: number; situacao: string }>(`/api/prazos/${id}/cumprir`, { method: 'POST', body: {} }),
  reabrir: (id: number) =>
    api<{ prazo: Prazo }>(`/api/prazos/${id}/reabrir`, { method: 'POST', body: {} }),
  adiar: (id: number, vencimento: string, motivo: string) =>
    api<{ prazo: Prazo }>(`/api/prazos/${id}/adiar`, {
      method: 'POST',
      body: { vencimento, motivo },
    }),
  historico: (id: number) => api<{ historico: HistoricoPrazo[] }>(`/api/prazos/${id}/historico`),
};

export const documentosApi = {
  listarPendentes: (situacao: 'pendente' | 'recebido' | 'cancelado' | 'todos' = 'todos') =>
    api<{ documentos: DocumentoPendente[] }>(`/api/documentos-pendentes?situacao=${situacao}`),
  criarPendente: (dados: {
    cliente_id: number;
    processo_id?: number;
    descricao: string;
    ate?: string;
  }) => api<{ documentos: DocumentoPendente[] }>('/api/documentos-pendentes', { method: 'POST', body: dados }),
  recebido: (id: number) =>
    api<{ id: number }>(`/api/documentos-pendentes/${id}/recebido`, { method: 'POST', body: {} }),
  cobrar: (id: number) =>
    api<{ mensagem_sugerida: string; cobrados: number }>(
      `/api/documentos-pendentes/${id}/cobrar`,
      { method: 'POST', body: {} },
    ),
};

export const equipeApi = {
  listar: () => api<{ equipe: MembroEquipe[] }>('/api/equipe'),
  criar: (dados: {
    nome: string;
    email: string;
    papel: 'advogado' | 'estagiario' | 'secretaria';
    oab?: string;
    acesso_processos?: 'todos' | 'selecionados';
  }) =>
    api<{ usuario: MembroEquipe; senha_provisoria: string }>('/api/equipe', {
      method: 'POST',
      body: dados,
    }),
  atualizar: (
    id: number,
    dados: {
      papel?: 'advogado' | 'estagiario' | 'secretaria';
      acesso_processos?: 'todos' | 'selecionados';
      ativo?: boolean;
    },
  ) => api<{ usuario: MembroEquipe }>(`/api/equipe/${id}`, { method: 'PATCH', body: dados }),
};

export const honorariosApi = {
  listar: (clienteId?: number) =>
    api<{ honorarios: Honorario[]; resumo: ResumoHonorarios }>(
      `/api/honorarios${clienteId ? `?cliente=${clienteId}` : ''}`,
    ),
  criar: (dados: {
    cliente_id: number;
    processo_id?: number;
    descricao: string;
    modalidade: 'fixo' | 'parcelado' | 'exito';
    valor_total_centavos: number;
    parcelas?: number;
    percentual_exito?: number;
    vencimento?: string;
    observacoes?: string;
  }) => api<{ honorario: Honorario }>('/api/honorarios', { method: 'POST', body: dados }),
  registrarPagamento: (
    id: number,
    dados: {
      valor_centavos: number;
      data_pagamento?: string;
      forma?: 'pix' | 'transferencia' | 'boleto' | 'cartao' | 'dinheiro' | 'outro';
      observacoes?: string;
    },
  ) => api<{ honorario: Honorario }>(`/api/honorarios/${id}/pagamentos`, { method: 'POST', body: dados }),
};

export const arquivosApi = {
  listar: (clienteId?: number) =>
    api<{ documentos: DocumentoArquivo[] }>(
      `/api/documentos${clienteId ? `?cliente=${clienteId}` : ''}`,
    ),
  enviar: (dados: {
    cliente_id?: number;
    processo_id?: number;
    documento_pai_id?: number;
    titulo: string;
    nome_arquivo: string;
    conteudo_base64: string;
    assinado?: boolean;
    observacoes?: string;
  }) => api<{ documento: DocumentoArquivo }>('/api/documentos', { method: 'POST', body: dados }),
  urlDownload: (id: number) => `/api/documentos/${id}/download`,
};

export const intimacoesApi = {
  // certidão oficial (PDF) da comunicação no DJEN: o servidor baixa do CNJ na 1ª vez, arquiva e envia o arquivo.
  // download autenticado (cookie de sessão), como no cofre de documentos.
  urlCertidao: (id: number) => `/api/intimacoes/${id}/certidao`,
};

export const auditoriaApi = {
  listar: (entidade = '') =>
    api<{ registros: RegistroAuditoria[] }>(
      `/api/auditoria${entidade ? `?entidade=${encodeURIComponent(entidade)}` : ''}`,
    ),
};

export const lgpdApi = {
  exportarCliente: (id: number) => api<Record<string, unknown>>(`/api/clientes/${id}/exportar`),
  anonimizarCliente: (id: number) =>
    api<{ cliente: Cliente; mensagem: string }>(`/api/clientes/${id}/anonimizar`, {
      method: 'POST',
      body: { confirmar: true },
    }),
};

// ---------------------------------------------------------------- peças (editor ABNT) e legislação
export type SituacaoPeca = 'rascunho' | 'revisao' | 'pronta' | 'protocolada' | 'arquivada';
export interface PecaResumo {
  id: number;
  titulo: string;
  tipo: string;
  situacao: SituacaoPeca;
  numero_cnj: string | null;
  cliente_nome: string | null;
  atualizado_em: string;
  atualizado_por_nome: string | null;
  versao: number;
}
export interface Peca extends PecaResumo {
  processo_id: number | null;
  cliente_id: number | null;
  conteudo: Documento;
}
export interface ModeloPeca {
  id: string | number;
  nome: string;
  tipo?: string;
  descricao?: string | null;
  padrao: boolean;
}
export interface ImportacaoModelo {
  modelo?: ModeloPeca;
  conteudo?: Documento;
  campos: string[];
  trocas: Array<[string, string]>;
  avisos: string[];
  resumo: { paragrafos: number; titulos: number; citacoes: number; listas: number; imagens: number; quebras: number };
}
export interface VersaoPeca {
  versao: number;
  titulo?: string;
  criado_em: string;
  autor: string | null;
}

export const pecasApi = {
  listar: () => api<{ pecas: PecaResumo[] }>('/api/pecas'),
  obter: (id: number) => api<{ peca: Peca; pendentes: string[]; config: ConfigPecas }>(`/api/pecas/${id}`),
  criar: (dados: { modelo?: string | number; processo_id?: number; cliente_id?: number; titulo?: string }) =>
    api<{ peca: Peca; pendentes: string[] }>('/api/pecas', { method: 'POST', body: dados }),
  salvar: (id: number, dados: { versao: number; titulo: string; conteudo: Documento; situacao: SituacaoPeca }) =>
    api<{ peca: PecaResumo; versao: number; pendentes: string[] }>(`/api/pecas/${id}`, { method: 'PUT', body: dados }),
  arquivar: (id: number) => api<{ ok: boolean }>(`/api/pecas/${id}`, { method: 'DELETE', body: {} }), // a API só aceita escrita com JSON
  versoes: (id: number) => api<{ atual: number; versoes: VersaoPeca[] }>(`/api/pecas/${id}/versoes`),
  restaurar: (id: number, versao: number, versao_atual: number) =>
    api<{ peca: Peca; versao: number }>(`/api/pecas/${id}/restaurar`, { method: 'POST', body: { versao, versao_atual } }),
  preencher: (id: number, versao: number) =>
    api<{ peca: Peca; versao: number; pendentes: string[] }>(`/api/pecas/${id}/preencher`, { method: 'POST', body: { versao } }),
  urlDocx: (id: number) => `/api/pecas/${id}/docx`,
  config: () => api<{ config: ConfigPecas; padrao: ConfigPecas }>('/api/pecas/config'),
  salvarConfig: (c: Partial<ConfigPecas>) => api<{ config: ConfigPecas }>('/api/pecas/config', { method: 'PUT', body: c }),
  modelos: () => api<{ modelos: ModeloPeca[] }>('/api/pecas/modelos'),
  importarModelo: (dados: { nome_arquivo: string; conteudo_base64: string; nome?: string; tipo?: string; descricao?: string; converter_marcadores?: boolean; so_previa?: boolean }) =>
    api<ImportacaoModelo>('/api/pecas/modelos/importar', { method: 'POST', body: dados }),
  verModelo: (id: string | number) => api<{ modelo: ModeloPeca & { conteudo: Documento } }>(`/api/pecas/modelos/${id}`),
  atualizarModelo: (id: number | string, dados: { nome?: string; descricao?: string; tipo?: string; de_peca?: number }) =>
    api<{ modelo: ModeloPeca }>(`/api/pecas/modelos/${id}`, { method: 'PUT', body: dados }),
  apagarModelo: (id: number | string) => api<{ ok: boolean }>(`/api/pecas/modelos/${id}`, { method: 'DELETE', body: {} }),
  salvarModelo: (dados: { nome: string; tipo?: string; de_peca: number }) =>
    api<{ modelo: ModeloPeca }>('/api/pecas/modelos', { method: 'POST', body: dados }),
};

export const legislacaoApi = {
  buscar: (q: string, vigentes: boolean, opcoes: { escopo?: EscopoBusca; tribunal?: Tribunal | null } = {}) => api<BuscaLeis>(urlBusca(q, vigentes, opcoes)),
  artigo: (caminho: string, numero: string) => api<ArtigoLei>(urlArtigo(caminho, numero)),
  conferir: (blocos: Array<{ texto: string; citacao: boolean }>) =>
    api<Conferencia>('/api/legislacao/conferir', { method: 'POST', body: { blocos } }),
};

export const cargosApi = {
  listar: () => api<{ cargos: Cargo[]; catalogo: CatalogoCargos; modelos: ModeloCargo[] }>('/api/cargos'),
  criar: (dados: Partial<Cargo>) => api<{ cargo: Cargo }>('/api/cargos', { method: 'POST', body: dados }),
  atualizar: (id: number, dados: Partial<Cargo>) => api<{ cargo: Cargo }>(`/api/cargos/${id}`, { method: 'PATCH', body: dados }),
  apagar: (id: number) => api<{ ok: boolean }>(`/api/cargos/${id}`, { method: 'DELETE' }),
  atribuir: (usuario_id: number, cargo_id: number | null) =>
    api<{ ok: boolean; papel?: string }>('/api/cargos/atribuir', { method: 'POST', body: { usuario_id, cargo_id } }),
};

export const numerosApi = {
  listar: () => api<{ numeros: NumeroWhatsapp[]; provedores: ProvedorNumero[]; pode_cadastrar: boolean }>('/api/whatsapp/numeros'),
  criar: (dados: Record<string, unknown>) => api<{ numero: NumeroWhatsapp }>('/api/whatsapp/numeros', { method: 'POST', body: dados }),
  atualizar: (id: number, dados: Record<string, unknown>) => api<{ numero: NumeroWhatsapp }>(`/api/whatsapp/numeros/${id}`, { method: 'PATCH', body: dados }),
  apagar: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/numeros/${id}`, { method: 'DELETE' }),
  conectar: (id: number) => api<{ conectado: boolean; detalhe: string | null }>(`/api/whatsapp/numeros/${id}/conectar`, { method: 'POST' }),
};

export const chatApi = {
  salas: () => api<{ salas: SalaChat[]; nao_lidas: number }>('/api/chat/salas'),
  mensagens: (sala: string) => api<{ mensagens: MensagemChat[] }>(`/api/chat/salas/${encodeURIComponent(sala)}/mensagens`),
  enviar: (sala: string, texto: string) =>
    api<{ mensagem: MensagemChat }>(`/api/chat/salas/${encodeURIComponent(sala)}/mensagens`, { method: 'POST', body: { texto } }),
  apagar: (id: number) => api<{ ok: boolean }>(`/api/chat/mensagens/${id}`, { method: 'DELETE' }),
};

export const cronogramaApi = {
  ler: (processoId: number) => api<Cronograma>(`/api/processos/${processoId}/cronograma`),
  aplicarModelo: (processoId: number, modelo: string, inicio: string) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/modelo`, { method: 'POST', body: { modelo, inicio } }),
  mudarInicio: (processoId: number, inicio: string) => api<Cronograma>(`/api/processos/${processoId}/cronograma`, { method: 'PATCH', body: { inicio } }),
  novaEtapa: (processoId: number, dados: { nome: string; duracao_dias: number; paralela?: boolean }) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/etapas`, { method: 'POST', body: dados }),
  mudarEtapa: (processoId: number, etapaId: number, dados: Record<string, unknown>) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/etapas/${etapaId}`, { method: 'PATCH', body: dados }),
  apagarEtapa: (processoId: number, etapaId: number) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/etapas/${etapaId}`, { method: 'DELETE' }),
};
