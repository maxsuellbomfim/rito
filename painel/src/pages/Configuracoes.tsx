import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Avatar, prepararFoto } from '../components/Avatar';
import { ConfigWhatsApp, type AbaWhatsApp } from './WhatsApp';
import { ConfigPje } from './ConfigPje';
import { ConfigIntimacoes } from './Intimacoes';
import { ConfigMeta } from '../components/ConfigMeta';
import { Pagina, Topo } from '../ui/kit';
import { FaturamentoConfig } from '../components/FaturamentoConfig';
import { podeGerirCobranca } from '../lib/api-faturamento';
import { Camera, ChevronDown, ExternalLink, Gavel, Globe, ImagePlus, Wallet } from 'lucide-react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  KeyRound,
  Megaphone,
  Landmark,
  MessageCircle,
  Pencil,
  Plug,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  UserRound,
  Webhook as IconeWebhook,
  X,
} from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import {
  ajustesApi,
  contaApi,
  siteApi,
  type DadosSite,
  type Site,
  integracoesApi,
  tokensApi,
  webhooksApi,
  type EntregaWebhook,
  type EscopoToken,
  type EventoWebhook,
  type Integracao,
  type LimitesRadar,
  type TokenApi,
  type Webhook,
} from '../lib/api-config';

// ---------------------------------------------------------------- utilidades e peças visuais

type Aba = 'conta' | 'radar' | 'whatsapp' | 'meta' | 'site' | 'pje' | 'tokens' | 'webhooks' | 'integracoes' | 'cobranca' | 'djen';
const CURTO: Record<Aba, string> = {
  conta: 'Minha conta', cobranca: 'Cobrança', radar: 'Radar', djen: 'Intimações', pje: 'Tribunais',
  whatsapp: 'WhatsApp', meta: 'Instagram', site: 'Site', tokens: 'Tokens', webhooks: 'Webhooks', integracoes: 'Integrações',
};

const CLASSE_INPUT = 'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm';
const CLASSE_PRIMARIO =
  'inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60 disabled:cursor-default';
const CLASSE_SECUNDARIO =
  'inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.08] hover:border-[#e07a5f] px-3.5 py-2 text-xs font-medium text-[#1c2026] transition cursor-pointer disabled:opacity-60 disabled:cursor-default';

function mensagemDe(err: unknown, padrao: string): string {
  return err instanceof ErroApi ? err.message : padrao;
}

function dataHora(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function CaixaErro({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return (
    <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span>{texto}</span>
    </div>
  );
}

function CaixaSucesso({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return (
    <div className="flex items-start gap-2.5 rounded-2xl bg-[#dff2ea] p-3.5 text-sm text-[#174f3d]">
      <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
      <span>{texto}</span>
    </div>
  );
}

function Rotulo({ children }: { children: ReactNode }) {
  return <label className="block text-xs font-medium text-neutral-600 mb-1">{children}</label>;
}

/** Segredo que a API mostra uma única vez (token, segredo de webhook, chave de integração). */
function SegredoUmaVez({
  titulo,
  valor,
  aviso,
  aoFechar,
}: {
  titulo: string;
  valor: string;
  aviso: string;
  aoFechar: () => void;
}) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="rounded-[24px] p-5 bg-[#dff2ea]/60 border border-[#bde3d3] space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-[#174f3d]">{titulo}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#174f3d]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {aviso}
          </div>
        </div>
        <button type="button" onClick={aoFechar} title="Já guardei" className="cursor-pointer">
          <X className="w-4 h-4 text-[#174f3d]" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <code className="bg-white px-3 py-1.5 rounded-xl font-mono border border-black/[0.06] break-all select-all">
          {valor}
        </code>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(valor).then(() => setCopiado(true));
          }}
          className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] text-white px-3 py-1.5 font-medium cursor-pointer"
        >
          {copiado ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copiado ? 'Copiado!' : 'Copiar'}
        </button>
      </div>
    </div>
  );
}

function Modal({ titulo, aoFechar, children }: { titulo: string; aoFechar: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[#1c2026]">{titulo}</h3>
          <button type="button" onClick={aoFechar} className="p-1 rounded-full hover:bg-neutral-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Confirmacao({
  titulo,
  texto,
  rotulo,
  aoConfirmar,
  aoCancelar,
}: {
  titulo: string;
  texto: string;
  rotulo: string;
  aoConfirmar: () => Promise<void>;
  aoCancelar: () => void;
}) {
  const [indo, setIndo] = useState(false);
  return (
    <Modal titulo={titulo} aoFechar={aoCancelar}>
      <p className="text-sm text-neutral-600">{texto}</p>
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={aoCancelar} className={CLASSE_SECUNDARIO}>
          Cancelar
        </button>
        <button
          type="button"
          disabled={indo}
          onClick={async () => {
            setIndo(true);
            try {
              await aoConfirmar();
            } finally {
              setIndo(false);
            }
          }}
          className="inline-flex items-center gap-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-medium cursor-pointer disabled:opacity-60"
        >
          <Trash2 className="w-3.5 h-3.5" />
          {indo ? 'Aguarde...' : rotulo}
        </button>
      </div>
    </Modal>
  );
}

/** bloco de configuração: fechado por padrão, abre com um clique */
function Cartao({ titulo, acao, children, aberto: abertoInicial = false }: { titulo: string; descricao?: string; acao?: ReactNode; children: ReactNode; aberto?: boolean }) {
  const [aberto, setAberto] = useState(abertoInicial);
  return (
    <section className="rounded-[22px] bg-[var(--sl-interno)]">
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto}
        className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left cursor-pointer">
        <span className="text-[15px] font-medium text-[var(--sl-tinta)]">{titulo}</span>
        <ChevronDown className={`w-4 h-4 k-suave transition-transform duration-200 ${aberto ? 'rotate-180' : ''}`} />
      </button>
      {aberto && (
        <div className="px-5 pb-5 space-y-4">
          {acao && <div className="flex justify-end">{acao}</div>}
          {children}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- página

export function PaginaConfiguracoes({
  sessao,
  destinoWhatsapp = null,
  onSessao,
}: {
  sessao: SessaoRito;
  /** vindo da página WhatsApp: abre a categoria WhatsApp na sub-aba pedida */
  destinoWhatsapp?: { wa: AbaWhatsApp; n: number } | null;
  /** Minha conta salvou: a sessão (nome, foto, escritório) muda no painel todo */
  onSessao?: (s: SessaoRito) => void;
}) {
  const ehDono = sessao.usuario.papel === 'dono';
  type ItemAba = { id: Aba; rotulo: string; icone: ReactNode; ajuda: string };
  const gruposTodos: Array<{ titulo: string; itens: ItemAba[] }> = [
    { titulo: 'Você', itens: [
      { id: 'conta' as Aba, rotulo: 'Minha conta', icone: <UserRound className="w-4 h-4" />, ajuda: 'Nome, e-mail, senha e verificação em duas etapas.' },
    ] },
    { titulo: 'Escritório', itens: [
      ...(podeGerirCobranca(sessao) ? [{ id: 'cobranca' as Aba, rotulo: 'Cobrança e valor-hora', icone: <Wallet className="w-4 h-4" />, ajuda: 'Categorias profissionais, tabelas de honorários e arredondamento das horas.' }] : []),
      { id: 'radar' as Aba, rotulo: 'Radar e urgência', icone: <Gauge className="w-4 h-4" />, ajuda: 'Quando cada coisa vira média, alta ou crítica no Radar.' },
      ...(sessao.permissoes.juridico ? [{ id: 'djen' as Aba, rotulo: 'Intimações (DJEN)', icone: <Gavel className="w-4 h-4" />, ajuda: 'OABs e nomes monitorados no Diário de Justiça, e consulta avulsa.' }] : []),
      ...(sessao.permissoes.juridico ? [{ id: 'pje' as Aba, rotulo: 'Tribunais (PJe)', icone: <Landmark className="w-4 h-4" />, ajuda: 'Acesso aos tribunais para intimações e protocolo.' }] : []),
    ] },
    { titulo: 'Canais', itens: [
      { id: 'whatsapp' as Aba, rotulo: 'WhatsApp', icone: <MessageCircle className="w-4 h-4" />, ajuda: 'Número do escritório, setores, respostas e lembretes.' },
      ...(ehDono ? [{ id: 'meta' as Aba, rotulo: 'Instagram e anúncios', icone: <Megaphone className="w-4 h-4" />, ajuda: 'Contatos vindos do Instagram e dos anúncios da Meta.' }] : []),
      ...(ehDono ? [{ id: 'site' as Aba, rotulo: 'Site do escritório', icone: <Globe className="w-4 h-4" />, ajuda: 'Textos, fotos e contatos da página do escritório.' }] : []),
    ] },
    { titulo: 'Integrações', itens: [
      { id: 'tokens' as Aba, rotulo: 'Tokens de API', icone: <KeyRound className="w-4 h-4" />, ajuda: 'Chaves para outros sistemas lerem e escreverem no PautaPro.' },
      ...(ehDono ? [
        { id: 'webhooks' as Aba, rotulo: 'Webhooks', icone: <IconeWebhook className="w-4 h-4" />, ajuda: 'Avisos automáticos para outros sistemas quando algo acontece.' },
        { id: 'integracoes' as Aba, rotulo: 'Integrações', icone: <Plug className="w-4 h-4" />, ajuda: 'Serviços conectados ao escritório.' },
      ] : []),
    ] },
  ];
  const grupos = gruposTodos.filter((g) => g.itens.length);
  const [aba, setAba] = useState<Aba>(() => {
    if (destinoWhatsapp) return 'whatsapp';
    const pedido = sessionStorage.getItem('rito-config-aba') as Aba | null;
    if (pedido) { sessionStorage.removeItem('rito-config-aba'); return pedido; }
    return 'conta';
  });
  useEffect(() => {
    if (destinoWhatsapp) setAba('whatsapp');
  }, [destinoWhatsapp]);
  // clicar na própria foto (menu lateral) com Configurações já aberta: vai para Minha conta
  useEffect(() => {
    const ir = (e: Event) => setAba((e as CustomEvent<Aba>).detail);
    window.addEventListener('rito:config-aba', ir);
    return () => window.removeEventListener('rito:config-aba', ir);
  }, []);
  const [avisoCobranca, setAvisoCobranca] = useState<string | null>(null);
  const atual = grupos.flatMap((g) => g.itens).find((i) => i.id === aba);

  return (
    <Pagina>
      <Topo titulo="Configurações" />
      <nav className="k-config-barra" aria-label="Seções das configurações">
        {grupos.flatMap((g) => g.itens).map((i) => (
          <button key={i.id} type="button" data-ativo={aba === i.id} aria-current={aba === i.id ? 'page' : undefined} onClick={() => setAba(i.id)} title={i.rotulo}>
            {i.icone}{CURTO[i.id]}
          </button>
        ))}
      </nav>
      <div className="k-config-centro">
        <section className="k-grupo min-w-0">
          {atual && (
            <div className="sl-cab mb-4">
              <span className="sl-cab-icone">{atual.icone}</span>
              <h2 className="sl-cab-titulo">{atual.rotulo}</h2>
            </div>
          )}
          <div className="k-config-corpo">
            {aba === 'conta' && <AbaConta sessao={sessao} onSessao={onSessao} />}
            {aba === 'radar' && <AbaRadar podeEditar={ehDono} />}
            {aba === 'meta' && ehDono && <ConfigMeta sessao={sessao} />}
            {aba === 'pje' && sessao.permissoes.juridico && <ConfigPje sessao={sessao} />}
            {aba === 'djen' && sessao.permissoes.juridico && <ConfigIntimacoes sessao={sessao} />}
            {aba === 'whatsapp' && <ConfigWhatsApp sessao={sessao} abaInicial={destinoWhatsapp?.wa ?? 'conexao'} />}
            {aba === 'site' && <AbaSite />}
            {aba === 'tokens' && <AbaTokens />}
            {aba === 'webhooks' && ehDono && <AbaWebhooks />}
            {aba === 'integracoes' && ehDono && <AbaIntegracoes />}
            {aba === 'cobranca' && podeGerirCobranca(sessao) && (
              <>
                {avisoCobranca && <div className="k-aviso mb-3">{avisoCobranca}</div>}
                <FaturamentoConfig sessao={sessao} onAviso={setAvisoCobranca} onErro={setAvisoCobranca} />
              </>
            )}
          </div>
        </section>
      </div>
    </Pagina>
  );
}

// ---------------------------------------------------------------- 1. Minha conta

function AbaConta({ sessao, onSessao }: { sessao: SessaoRito; onSessao?: (s: SessaoRito) => void }) {
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function trocar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setOk(null);
    // mesmas regras da API (validarSenha), para avisar antes de enviar
    if (nova.length < 8) return setErro('A nova senha precisa ter pelo menos 8 caracteres.');
    if (!/[a-zA-Z]/.test(nova) || !/\d/.test(nova)) return setErro('Use letras e números na nova senha.');
    if (nova !== confirmar) return setErro('A confirmação não confere com a nova senha.');
    setSalvando(true);
    try {
      await contaApi.trocarSenha(atual, nova);
      setOk('Senha trocada. As outras sessões abertas com a senha antiga foram encerradas.');
      setAtual('');
      setNova('');
      setConfirmar('');
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao trocar a senha.'));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="space-y-3">
      <SeusDados sessao={sessao} onSessao={onSessao} />

      <Cartao titulo="Trocar senha" descricao="Pelo menos 8 caracteres, com letras e números.">
        <form onSubmit={trocar} className="space-y-3.5">
          <CaixaErro texto={erro} />
          <CaixaSucesso texto={ok} />
          <div>
            <Rotulo>Senha atual</Rotulo>
            <input type="password" required autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} className={CLASSE_INPUT} />
          </div>
          <div>
            <Rotulo>Nova senha</Rotulo>
            <input type="password" required autoComplete="new-password" value={nova} onChange={(e) => setNova(e.target.value)} className={CLASSE_INPUT} />
          </div>
          <div>
            <Rotulo>Confirme a nova senha</Rotulo>
            <input type="password" required autoComplete="new-password" value={confirmar} onChange={(e) => setConfirmar(e.target.value)} className={CLASSE_INPUT} />
            {confirmar && nova !== confirmar && <p className="mt-1 text-[11px] text-red-700">As senhas não conferem.</p>}
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={salvando} className={CLASSE_PRIMARIO}>
              {salvando ? 'Salvando...' : 'Trocar senha'}
            </button>
          </div>
        </form>
      </Cartao>
    </div>
  );
}

// Seus dados: a própria pessoa troca foto, nome, e-mail, telefone e OAB (e o responsável, o nome do escritório).
// Papel e cargo aparecem, mas só o responsável muda (em Equipe). Trocar o e-mail pede a senha atual.
function SeusDados({ sessao, onSessao }: { sessao: SessaoRito; onSessao?: (s: SessaoRito) => void }) {
  const { usuario, conta } = sessao;
  const ehDono = usuario.papel === 'dono';
  const [nome, setNome] = useState(usuario.nome);
  const [email, setEmail] = useState(usuario.email);
  const [telefone, setTelefone] = useState(usuario.telefone || '');
  const [oab, setOab] = useState(usuario.oab || '');
  const [escritorio, setEscritorio] = useState(conta.nome);
  const [senhaAtual, setSenhaAtual] = useState('');
  const [foto, setFoto] = useState<string | null | undefined>(undefined); // undefined = não mexeu
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);

  const fotoAtual = foto === undefined ? usuario.foto || null : foto;
  const trocaEmail = email.trim().toLowerCase() !== usuario.email.toLowerCase();
  const mudou = foto !== undefined || nome.trim() !== usuario.nome || trocaEmail || telefone.trim() !== (usuario.telefone || '')
    || oab.trim() !== (usuario.oab || '') || (ehDono && escritorio.trim() !== conta.nome);

  async function escolherFoto(f: File | undefined) {
    if (!f) return;
    setErro(null);
    try { setFoto(await prepararFoto(f)); } catch (e) { setErro(e instanceof Error ? e.message : 'Imagem inválida.'); }
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setOk(null);
    const dados: Parameters<typeof contaApi.atualizar>[0] = {};
    if (nome.trim() !== usuario.nome) dados.nome = nome.trim();
    if (telefone.trim() !== (usuario.telefone || '')) dados.telefone = telefone.trim();
    if (oab.trim() !== (usuario.oab || '')) dados.oab = oab.trim();
    if (foto !== undefined) dados.foto = foto;
    if (ehDono && escritorio.trim() !== conta.nome) dados.escritorio = escritorio.trim();
    if (trocaEmail) {
      if (!senhaAtual) return setErro('Para trocar o e-mail, digite a sua senha atual.');
      dados.email = email.trim();
      dados.senha_atual = senhaAtual;
    }
    setSalvando(true);
    try {
      const nova = await contaApi.atualizar(dados);
      onSessao?.({ ...sessao, ...nova });
      setFoto(undefined);
      setSenhaAtual('');
      setOk(trocaEmail ? 'Dados salvos. Com o e-mail novo, as outras sessões abertas foram encerradas.' : 'Dados salvos.');
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao salvar os dados.'));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Cartao titulo="Seus dados">
      <form onSubmit={salvar} className="space-y-4">
        <CaixaErro texto={erro} />
        <CaixaSucesso texto={ok} />
        <div className="k-perfil-foto">
          <Avatar nome={nome || usuario.nome} foto={fotoAtual} tamanho={72} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={CLASSE_SECUNDARIO} onClick={() => arquivo.current?.click()}>
              <Camera className="w-3.5 h-3.5" />{fotoAtual ? 'Trocar foto' : 'Pôr foto'}
            </button>
            {fotoAtual && <button type="button" className={CLASSE_SECUNDARIO} onClick={() => setFoto(null)}>Tirar foto</button>}
          </div>
          <input ref={arquivo} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/avif" className="hidden"
            onChange={(e) => { void escolherFoto(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Rotulo>Nome</Rotulo>
            <input required maxLength={120} autoComplete="name" value={nome} onChange={(e) => setNome(e.target.value)} className={CLASSE_INPUT} />
          </div>
          <div>
            <Rotulo>E-mail (é o seu login)</Rotulo>
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={CLASSE_INPUT} />
          </div>
          <div>
            <Rotulo>Telefone</Rotulo>
            <input type="tel" maxLength={30} autoComplete="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} className={CLASSE_INPUT} />
          </div>
          <div>
            <Rotulo>OAB</Rotulo>
            <input maxLength={20} value={oab} onChange={(e) => setOab(e.target.value)} className={CLASSE_INPUT} />
          </div>
          {ehDono && (
            <div className="sm:col-span-2">
              <Rotulo>Nome do escritório</Rotulo>
              <input required maxLength={120} value={escritorio} onChange={(e) => setEscritorio(e.target.value)} className={CLASSE_INPUT} />
            </div>
          )}
          {trocaEmail && (
            <div className="sm:col-span-2">
              <Rotulo>Sua senha atual (para trocar o e-mail)</Rotulo>
              <input type="password" required autoComplete="current-password" value={senhaAtual} onChange={(e) => setSenhaAtual(e.target.value)} className={CLASSE_INPUT} />
            </div>
          )}
        </div>
        <dl className="k-perfil-fixos">
          <div><dt>Papel</dt><dd>{sessao.cargo?.nome || usuario.papel_rotulo}</dd></div>
          <div><dt>Processos</dt><dd>{sessao.permissoes.processos === 'todos' ? 'Todos do escritório' : 'Só os liberados'}</dd></div>
          {!ehDono && <div><dt>Escritório</dt><dd>{conta.nome}</dd></div>}
        </dl>
        <div className="flex justify-end">
          <button type="submit" disabled={salvando || !mudou} className={CLASSE_PRIMARIO}>
            {salvando ? 'Salvando...' : 'Salvar dados'}
          </button>
        </div>
      </form>
    </Cartao>
  );
}

// ---------------------------------------------------------------- 2. Radar e urgência

const LIMITES: Array<{ chave: keyof LimitesRadar; rotulo: string; ajuda: string; unidade: 'dias' | 'horas' }> = [
  { chave: 'prazo_dias_media', rotulo: 'Prazo próximo', unidade: 'dias', ajuda: 'Prazo que vence em até N dias aparece como urgência média. Vencido ou vencendo hoje é sempre crítico; amanhã, alto.' },
  { chave: 'intim_horas_critica', rotulo: 'Intimação sem leitura', unidade: 'horas', ajuda: 'Intimação nova que ninguém leu há mais de N horas vira crítica (antes disso, alta).' },
  { chave: 'mov_horas_critica', rotulo: 'Movimentação relevante sem leitura', unidade: 'horas', ajuda: 'Movimentação relevante não lida há mais de N horas vira crítica (antes disso, alta).' },
  { chave: 'tarefa_dias_critica', rotulo: 'Tarefa atrasada', unidade: 'dias', ajuda: 'Tarefa atrasada há mais de N dias vira crítica (antes disso, alta).' },
  { chave: 'lead_horas_media', rotulo: 'Lead sem resposta: entra no Radar', unidade: 'horas', ajuda: 'Contato novo sem resposta há mais de N horas entra no Radar como média. Também define quando um cliente esperando no WhatsApp passa a alta.' },
  { chave: 'lead_horas_alta', rotulo: 'Lead sem resposta: alta', unidade: 'horas', ajuda: 'Sem resposta há mais de N horas vira alta. Cliente esperando no WhatsApp há mais que isso vira crítico.' },
  { chave: 'lead_horas_critica', rotulo: 'Lead sem resposta: crítica', unidade: 'horas', ajuda: 'Sem resposta há mais de N horas vira crítica.' },
  { chave: 'doc_prazo_dias_critica', rotulo: 'Documento pendente ligado a prazo', unidade: 'dias', ajuda: 'Documento pedido ao cliente vira crítico quando o prazo ligado a ele vence em até N dias.' },
];

function AbaRadar({ podeEditar }: { podeEditar: boolean }) {
  const [valores, setValores] = useState<Record<string, string>>({});
  const [padrao, setPadrao] = useState<LimitesRadar | null>(null);
  const [feriados, setFeriados] = useState<string[]>([]);
  const [novoFeriado, setNovoFeriado] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  function aplicar(limites: LimitesRadar, lista: string[]) {
    setValores(Object.fromEntries(Object.entries(limites).map(([k, v]) => [k, String(v)])));
    setFeriados(lista);
  }

  useEffect(() => {
    ajustesApi
      .obter()
      .then((r) => {
        aplicar(r.limites, r.feriados);
        setPadrao(r.padrao.limites);
      })
      .catch((err) => setErro(mensagemDe(err, 'Erro ao carregar os ajustes.')))
      .finally(() => setCarregando(false));
  }, []);

  async function salvar(limitesEnviar: Partial<LimitesRadar>, lista: string[], mensagem: string) {
    setSalvando(true);
    setErro(null);
    setOk(null);
    try {
      const r = await ajustesApi.salvar({ limites: limitesEnviar, feriados: lista });
      aplicar(r.limites, r.feriados);
      setOk(mensagem);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao salvar os ajustes.'));
    } finally {
      setSalvando(false);
    }
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    const limites: Partial<LimitesRadar> = {};
    for (const l of LIMITES) {
      const n = Number(valores[l.chave]);
      if (!Number.isInteger(n) || n < 0 || n > 720) {
        setErro(`"${l.rotulo}" precisa ser um número inteiro entre 0 e 720.`);
        return;
      }
      limites[l.chave] = n;
    }
    void salvar(limites, feriados, 'Ajustes salvos. O Radar já usa os novos limites.');
  }

  if (carregando) return <div className="text-sm text-neutral-500">Carregando ajustes...</div>;

  return (
    <form onSubmit={enviar} className="space-y-4">
      <CaixaErro texto={erro} />
      <CaixaSucesso texto={ok} />
      {!podeEditar && (
        <div className="rounded-2xl bg-[#f3f1ec] p-3.5 text-xs text-neutral-600">
          Só o responsável pelo escritório muda estes ajustes. Você está vendo os valores em uso.
        </div>
      )}

      <Cartao
        titulo="Limites de urgência do Radar"
        descricao="Quando cada item sobe de nível no Radar (crítica, alta, média, baixa). Valores inteiros de 0 a 720."
        acao={
          podeEditar && padrao ? (
            <button
              type="button"
              disabled={salvando}
              onClick={() => void salvar(padrao, feriados, 'Limites voltaram ao padrão do PautaPro.')}
              className={CLASSE_SECUNDARIO}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Voltar ao padrão
            </button>
          ) : undefined
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          {LIMITES.map((l) => (
            <div key={l.chave}>
              <Rotulo>{l.rotulo}</Rotulo>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={720}
                  step={1}
                  disabled={!podeEditar}
                  value={valores[l.chave] ?? ''}
                  onChange={(e) => setValores((v) => ({ ...v, [l.chave]: e.target.value }))}
                  className={`${CLASSE_INPUT} max-w-[110px] disabled:opacity-70`}
                />
                <span className="text-xs text-neutral-500">{l.unidade}</span>
                {padrao && String(padrao[l.chave]) !== valores[l.chave] && (
                  <span className="text-[10px] text-neutral-400">padrão: {padrao[l.chave]}</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-neutral-500 leading-snug">{l.ajuda}</p>
            </div>
          ))}
        </div>
      </Cartao>

      <Cartao
        titulo="Feriados locais"
        descricao="Datas sem expediente na sua comarca. Entram na contagem de prazos em dias úteis (os feriados nacionais e o recesso de 20/12 a 20/01 já são considerados)."
      >
        <div className="flex flex-wrap gap-1.5">
          {feriados.length === 0 && <span className="text-xs text-neutral-500">Nenhum feriado local cadastrado.</span>}
          {feriados.map((f) => (
            <span key={f} className="inline-flex items-center gap-1 rounded-full bg-[#f3f1ec] px-2.5 py-1 text-xs text-[#1c2026]">
              {f.split('-').reverse().join('/')}
              {podeEditar && (
                <button type="button" onClick={() => setFeriados((l) => l.filter((x) => x !== f))} title="Remover" className="cursor-pointer">
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}
        </div>
        {podeEditar && (
          <div className="flex items-center gap-2">
            <input type="date" value={novoFeriado} onChange={(e) => setNovoFeriado(e.target.value)} className={`${CLASSE_INPUT} max-w-[180px]`} />
            <button
              type="button"
              disabled={!novoFeriado}
              onClick={() => {
                setFeriados((l) => [...new Set([...l, novoFeriado])].sort());
                setNovoFeriado('');
              }}
              className={CLASSE_SECUNDARIO}
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar
            </button>
          </div>
        )}
      </Cartao>

      {podeEditar && (
        <div className="flex justify-end">
          <button type="submit" disabled={salvando} className={CLASSE_PRIMARIO}>
            {salvando ? 'Salvando...' : 'Salvar ajustes'}
          </button>
        </div>
      )}
    </form>
  );
}

// ---------------------------------------------------------------- 3. Tokens de API pessoais

function AbaTokens() {
  const [tokens, setTokens] = useState<TokenApi[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const [nome, setNome] = useState('');
  const [escopo, setEscopo] = useState<EscopoToken>('leitura');
  const [dias, setDias] = useState('90');
  const [salvando, setSalvando] = useState(false);
  const [novo, setNovo] = useState<{ nome: string; valor: string; aviso: string } | null>(null);
  const [revogar, setRevogar] = useState<TokenApi | null>(null);

  async function carregar() {
    try {
      const r = await tokensApi.listar();
      setTokens(r.tokens);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao carregar os tokens.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  async function criar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      const r = await tokensApi.criar({ nome: nome.trim() || undefined, escopo, dias: Number(dias) || undefined });
      setNovo({ nome: r.dados.nome, valor: r.token, aviso: r.aviso });
      setModal(false);
      setNome('');
      setEscopo('leitura');
      setDias('90');
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao criar o token.'));
      setModal(false);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="space-y-4">
      <CaixaErro texto={erro} />
      {novo && (
        <SegredoUmaVez
          titulo={`Token "${novo.nome}" criado`}
          valor={novo.valor}
          aviso={novo.aviso}
          aoFechar={() => setNovo(null)}
        />
      )}

      <Cartao
        titulo="Tokens de API pessoais"
        descricao="Para outro sistema acessar o PautaPro em seu nome (servidor a servidor, Authorization: Bearer seguido do token). O token age com o seu papel e os seus processos. Leitura só consulta; escrita também altera. Até 10 ativos."
        acao={
          <button type="button" onClick={() => setModal(true)} className={CLASSE_PRIMARIO}>
            <Plus className="w-3.5 h-3.5" />
            Novo token
          </button>
        }
      >
        {carregando ? (
          <div className="text-sm text-neutral-500">Carregando...</div>
        ) : tokens.length === 0 ? (
          <div className="text-sm text-neutral-500">Nenhum token ativo.</div>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {tokens.map((t) => {
              const expirado = new Date(t.expira_em).getTime() < Date.now();
              return (
                <div key={t.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#1c2026]">{t.nome}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${t.escopo === 'escrita' ? 'bg-[#fde8e1] text-[#9a3f26]' : 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]'}`}>
                        {t.escopo === 'escrita' ? 'Leitura e escrita' : 'Só leitura'}
                      </span>
                      {expirado && <span className="rounded-full bg-red-50 text-red-700 px-2 py-0.5 text-[10px] font-semibold">Expirado</span>}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-neutral-500">{t.token}</div>
                    <div className="mt-0.5 text-[11px] text-neutral-500">
                      Criado {dataHora(t.criado_em)} · expira {dataHora(t.expira_em)} · último uso {t.ultimo_uso ? dataHora(t.ultimo_uso) : 'nunca'}
                    </div>
                  </div>
                  <button type="button" onClick={() => setRevogar(t)} className={CLASSE_SECUNDARIO}>
                    <Trash2 className="w-3.5 h-3.5" />
                    Revogar
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Cartao>

      {modal && (
        <Modal titulo="Novo token de API" aoFechar={() => setModal(false)}>
          <form onSubmit={criar} className="space-y-3.5">
            <div>
              <Rotulo>Nome</Rotulo>
              <input value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Planilha do financeiro" className={CLASSE_INPUT} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Rotulo>Acesso</Rotulo>
                <select value={escopo} onChange={(e) => setEscopo(e.target.value as EscopoToken)} className={CLASSE_INPUT}>
                  <option value="leitura">Só leitura</option>
                  <option value="escrita">Leitura e escrita</option>
                </select>
              </div>
              <div>
                <Rotulo>Validade (dias, 1 a 365)</Rotulo>
                <input type="number" min={1} max={365} value={dias} onChange={(e) => setDias(e.target.value)} className={CLASSE_INPUT} />
              </div>
            </div>
            <p className="text-[11px] text-neutral-500">O token aparece uma única vez, logo depois de criado.</p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(false)} className={CLASSE_SECUNDARIO}>
                Cancelar
              </button>
              <button type="submit" disabled={salvando} className={CLASSE_PRIMARIO}>
                {salvando ? 'Criando...' : 'Criar token'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {revogar && (
        <Confirmacao
          titulo="Revogar token?"
          texto={`O token "${revogar.nome}" (${revogar.token}) para de funcionar na hora. Os sistemas que usam ele perdem o acesso. Não dá para desfazer.`}
          rotulo="Revogar"
          aoCancelar={() => setRevogar(null)}
          aoConfirmar={async () => {
            try {
              await tokensApi.revogar(revogar.id);
              if (novo && novo.valor.startsWith(`ritopat_${revogar.id}_`)) setNovo(null);
              await carregar();
            } catch (err) {
              setErro(mensagemDe(err, 'Erro ao revogar o token.'));
            }
            setRevogar(null);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 4. Webhooks

const ROTULO_EVENTO: Record<EventoWebhook, string> = {
  'processo.movimentacao_nova': 'Movimentação nova em processo',
  'processo.nao_encontrado': 'Processo não encontrado no DataJud',
  'intimacao.nova': 'Intimação nova (DJEN)',
  'cliente.novo_processo': 'Cliente apareceu em processo novo',
};

const ROTULO_ENTREGA: Record<EntregaWebhook['situacao'], string> = {
  pendente: 'Pendente',
  entregue: 'Entregue',
  erro: 'Falhou',
};

function AbaWebhooks() {
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [eventos, setEventos] = useState<EventoWebhook[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [editando, setEditando] = useState<Webhook | 'novo' | null>(null);
  const [url, setUrl] = useState('');
  const [marcados, setMarcados] = useState<EventoWebhook[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [segredo, setSegredo] = useState<{ valor: string; aviso: string } | null>(null);
  const [excluir, setExcluir] = useState<Webhook | null>(null);
  const [aberto, setAberto] = useState<number | null>(null);
  const [entregas, setEntregas] = useState<EntregaWebhook[]>([]);
  const [ocupado, setOcupado] = useState<number | null>(null);

  async function carregar() {
    try {
      const r = await webhooksApi.listar();
      setWebhooks(r.webhooks);
      setEventos(r.eventos);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao carregar os webhooks.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  function abrirForm(w: Webhook | 'novo') {
    setEditando(w);
    setUrl(w === 'novo' ? 'https://' : w.url);
    setMarcados(w === 'novo' ? [...eventos] : [...w.eventos]);
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!marcados.length) {
      setErro('Escolha pelo menos um evento.');
      return;
    }
    setSalvando(true);
    setErro(null);
    setOk(null);
    try {
      if (editando === 'novo') {
        const r = await webhooksApi.criar({ url: url.trim(), eventos: marcados });
        setSegredo({ valor: r.segredo, aviso: r.aviso });
      } else if (editando) {
        await webhooksApi.atualizar(editando.id, { url: url.trim(), eventos: marcados });
        setOk('Webhook atualizado.');
      }
      setEditando(null);
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao salvar o webhook.'));
    } finally {
      setSalvando(false);
    }
  }

  async function alternar(w: Webhook) {
    setErro(null);
    setOk(null);
    try {
      await webhooksApi.atualizar(w.id, { ativo: !w.ativo });
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao ligar/desligar o webhook.'));
    }
  }

  async function verEntregas(id: number) {
    if (aberto === id) {
      setAberto(null);
      return;
    }
    setAberto(id);
    setEntregas([]);
    try {
      const r = await webhooksApi.entregas(id);
      setEntregas(r.entregas);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao carregar as entregas.'));
    }
  }

  async function testar(w: Webhook) {
    setOcupado(w.id);
    setErro(null);
    setOk(null);
    try {
      const r = await webhooksApi.testar(w.id);
      const e = r.entrega;
      if (e.situacao === 'entregue') setOk(`Teste entregue (HTTP ${e.resposta_status}).`);
      else setErro(`O teste não foi entregue: ${e.erro || `HTTP ${e.resposta_status}`}. O PautaPro tenta de novo em 1 min, 5 min, 30 min, 2 h e 12 h.`);
      await carregar();
      if (aberto === w.id) setEntregas((await webhooksApi.entregas(w.id)).entregas);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao testar o webhook.'));
    } finally {
      setOcupado(null);
    }
  }

  async function reenviar(webhookId: number, entregaId: number) {
    setErro(null);
    setOk(null);
    try {
      const r = await webhooksApi.reenviar(entregaId);
      if (r.entrega.situacao === 'entregue') setOk('Entrega reenviada com sucesso.');
      else setErro(`Reenvio falhou: ${r.entrega.erro || `HTTP ${r.entrega.resposta_status}`}.`);
      setEntregas((await webhooksApi.entregas(webhookId)).entregas);
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao reenviar a entrega.'));
    }
  }

  return (
    <div className="space-y-4">
      <CaixaErro texto={erro} />
      <CaixaSucesso texto={ok} />
      {segredo && (
        <SegredoUmaVez titulo="Webhook criado: segredo de assinatura" valor={segredo.valor} aviso={segredo.aviso} aoFechar={() => setSegredo(null)} />
      )}

      <Cartao
        titulo="Webhooks"
        descricao="O PautaPro avisa outro sistema (https) quando algo acontece. Cada aviso vai assinado com o segredo do webhook no cabeçalho da requisição e leva só identificadores, nunca o texto das publicações. Até 10 por escritório."
        acao={
          <button type="button" onClick={() => abrirForm('novo')} disabled={!eventos.length} className={CLASSE_PRIMARIO}>
            <Plus className="w-3.5 h-3.5" />
            Novo webhook
          </button>
        }
      >
        {carregando ? (
          <div className="text-sm text-neutral-500">Carregando...</div>
        ) : webhooks.length === 0 ? (
          <div className="text-sm text-neutral-500">Nenhum webhook cadastrado.</div>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {webhooks.map((w) => (
              <div key={w.id} className={`py-3.5 space-y-2 ${!w.ativo ? 'opacity-70' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-[#1c2026] break-all">{w.url}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${w.ativo ? 'bg-[#dff2ea] text-[#174f3d]' : 'bg-[#f3f1ec] text-neutral-600'}`}>
                        {w.ativo ? 'Ligado' : 'Desligado'}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {w.eventos.map((ev) => (
                        <span key={ev} className="rounded-full bg-[#f3f1ec] px-2 py-0.5 text-[10px] text-[#1c2026]">
                          {ROTULO_EVENTO[ev] ?? ev}
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 text-[11px] text-neutral-500">
                      Criado {dataHora(w.criado_em)}
                      {w.falhas_seguidas > 0 ? (
                        <span className="text-red-700">
                          {' '}· {w.falhas_seguidas} falha{w.falhas_seguidas > 1 ? 's' : ''} seguida{w.falhas_seguidas > 1 ? 's' : ''}
                          {w.ultimo_erro ? `: ${w.ultimo_erro}` : ''}
                        </span>
                      ) : (
                        ' · sem falhas recentes'
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" onClick={() => void alternar(w)} className={CLASSE_SECUNDARIO}>
                      {w.ativo ? 'Desligar' : 'Ligar'}
                    </button>
                    <button type="button" onClick={() => void testar(w)} disabled={ocupado === w.id || !w.ativo} title={w.ativo ? 'Enviar um aviso de teste' : 'Ligue o webhook para testar'} className={CLASSE_SECUNDARIO}>
                      <Send className="w-3.5 h-3.5" />
                      {ocupado === w.id ? 'Testando...' : 'Testar'}
                    </button>
                    <button type="button" onClick={() => void verEntregas(w.id)} className={CLASSE_SECUNDARIO}>
                      Entregas
                    </button>
                    <button type="button" onClick={() => abrirForm(w)} title="Editar" className="p-2 rounded-full border border-black/[0.08] text-neutral-500 hover:text-[#e07a5f] hover:border-[#e07a5f] cursor-pointer">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setExcluir(w)} title="Excluir" className="p-2 rounded-full border border-black/[0.08] text-neutral-500 hover:text-red-600 hover:border-red-300 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {aberto === w.id && (
                  <div className="rounded-2xl bg-[#faf9f7] border border-black/[0.06] p-3">
                    {entregas.length === 0 ? (
                      <div className="text-xs text-neutral-500">Nenhuma entrega ainda.</div>
                    ) : (
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-left text-neutral-500">
                            <th className="font-medium pb-1.5">Evento</th>
                            <th className="font-medium pb-1.5">Situação</th>
                            <th className="font-medium pb-1.5">Tentativas</th>
                            <th className="font-medium pb-1.5">Quando</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {entregas.slice(0, 20).map((e) => (
                            <tr key={e.id} className="border-t border-black/[0.05] align-top">
                              <td className="py-1.5 pr-2">{ROTULO_EVENTO[e.evento as EventoWebhook] ?? e.evento}</td>
                              <td className="py-1.5 pr-2">
                                <span className={e.situacao === 'entregue' ? 'text-[#174f3d]' : e.situacao === 'erro' ? 'text-red-700' : 'text-neutral-600'}>
                                  {ROTULO_ENTREGA[e.situacao] ?? e.situacao}
                                  {e.resposta_status ? ` (HTTP ${e.resposta_status})` : ''}
                                </span>
                                {e.erro && <div className="text-[10px] text-neutral-500 break-all">{e.erro}</div>}
                              </td>
                              <td className="py-1.5 pr-2">{e.tentativas}</td>
                              <td className="py-1.5 pr-2">{dataHora(e.entregue_em || e.criado_em)}</td>
                              <td className="py-1.5 text-right">
                                {e.situacao !== 'entregue' && (
                                  <button type="button" onClick={() => void reenviar(w.id, e.id)} className="text-[#e07a5f] hover:underline cursor-pointer">
                                    Reenviar
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Cartao>

      {editando && (
        <Modal titulo={editando === 'novo' ? 'Novo webhook' : 'Editar webhook'} aoFechar={() => setEditando(null)}>
          <form onSubmit={salvar} className="space-y-3.5">
            <div>
              <Rotulo>URL (https)</Rotulo>
              <input
                required
                type="url"
                value={url}
                maxLength={500}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://seu-sistema.exemplo/pautapro"
                className={CLASSE_INPUT}
              />
              <p className="mt-1 text-[11px] text-neutral-500">Só https, sem usuário e senha na URL e nunca endereço interno.</p>
            </div>
            <div>
              <Rotulo>Eventos</Rotulo>
              <div className="space-y-1.5">
                {eventos.map((ev) => (
                  <label key={ev} className="flex items-center gap-2 text-sm text-[#1c2026] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={marcados.includes(ev)}
                      onChange={(e) => setMarcados((l) => (e.target.checked ? [...l, ev] : l.filter((x) => x !== ev)))}
                      className="accent-[#e07a5f]"
                    />
                    {ROTULO_EVENTO[ev] ?? ev}
                    <span className="text-[10px] font-mono text-neutral-400">{ev}</span>
                  </label>
                ))}
              </div>
            </div>
            {editando === 'novo' && <p className="text-[11px] text-neutral-500">O segredo de assinatura aparece uma única vez, logo depois de criar.</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditando(null)} className={CLASSE_SECUNDARIO}>
                Cancelar
              </button>
              <button type="submit" disabled={salvando} className={CLASSE_PRIMARIO}>
                {salvando ? 'Salvando...' : editando === 'novo' ? 'Criar webhook' : 'Salvar'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {excluir && (
        <Confirmacao
          titulo="Excluir webhook?"
          texto={`Os avisos para ${excluir.url} param, e o histórico de entregas dele é apagado. Não dá para desfazer.`}
          rotulo="Excluir"
          aoCancelar={() => setExcluir(null)}
          aoConfirmar={async () => {
            try {
              await webhooksApi.excluir(excluir.id);
              if (aberto === excluir.id) setAberto(null);
              await carregar();
            } catch (err) {
              setErro(mensagemDe(err, 'Erro ao excluir o webhook.'));
            }
            setExcluir(null);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 5. Integrações (chaves do painel)

function AbaIntegracoes() {
  const [lista, setLista] = useState<Integracao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const [nome, setNome] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [nova, setNova] = useState<{ nome: string; valor: string; aviso: string } | null>(null);
  const [revogar, setRevogar] = useState<Integracao | null>(null);

  async function carregar() {
    try {
      const r = await integracoesApi.listar();
      setLista(r.integracoes);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao carregar as integrações.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  async function criar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      const r = await integracoesApi.criar(nome.trim() || undefined);
      setNova({ nome: r.integracao.nome, valor: r.chave, aviso: r.aviso });
      setModal(false);
      setNome('');
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao gerar a chave.'));
      setModal(false);
    } finally {
      setSalvando(false);
    }
  }

  const ativas = lista.filter((i) => !i.revogada_em);
  const revogadas = lista.filter((i) => i.revogada_em);

  return (
    <div className="space-y-4">
      <CaixaErro texto={erro} />
      {nova && <SegredoUmaVez titulo={`Chave "${nova.nome}" gerada`} valor={nova.valor} aviso={nova.aviso} aoFechar={() => setNova(null)} />}

      <Cartao
        titulo="Chaves de integração do painel"
        descricao="Ligam o painel do escritório (WhatsApp conectado no WAHA) ao PautaPro. Cole a chave no painel; ele chama o PautaPro com Authorization: Bearer, servidor a servidor. A chave só acessa as rotas de integração do WhatsApp deste escritório. Até 5 ativas."
        acao={
          <button type="button" onClick={() => setModal(true)} className={CLASSE_PRIMARIO}>
            <Plus className="w-3.5 h-3.5" />
            Gerar chave
          </button>
        }
      >
        {carregando ? (
          <div className="text-sm text-neutral-500">Carregando...</div>
        ) : lista.length === 0 ? (
          <div className="text-sm text-neutral-500">Nenhuma chave gerada.</div>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {[...ativas, ...revogadas].map((i) => (
              <div key={i.id} className={`py-3 flex flex-wrap items-center justify-between gap-3 ${i.revogada_em ? 'opacity-60' : ''}`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#1c2026]">{i.nome}</span>
                    {i.revogada_em ? (
                      <span className="rounded-full bg-[#f3f1ec] px-2 py-0.5 text-[10px] font-semibold text-neutral-600">Revogada {dataHora(i.revogada_em)}</span>
                    ) : (
                      <span className="rounded-full bg-[#dff2ea] px-2 py-0.5 text-[10px] font-semibold text-[#174f3d]">Ativa</span>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-neutral-500">{i.chave}</div>
                  <div className="mt-0.5 text-[11px] text-neutral-500">
                    Criada {dataHora(i.criado_em)} · último uso {i.ultimo_uso ? dataHora(i.ultimo_uso) : 'nunca'}
                  </div>
                </div>
                {!i.revogada_em && (
                  <button type="button" onClick={() => setRevogar(i)} className={CLASSE_SECUNDARIO}>
                    <Trash2 className="w-3.5 h-3.5" />
                    Revogar
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Cartao>

      {modal && (
        <Modal titulo="Nova chave de integração" aoFechar={() => setModal(false)}>
          <form onSubmit={criar} className="space-y-3.5">
            <div>
              <Rotulo>Nome</Rotulo>
              <input value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} placeholder="Painel do escritório" className={CLASSE_INPUT} />
            </div>
            <p className="text-[11px] text-neutral-500">A chave aparece uma única vez, logo depois de gerada.</p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(false)} className={CLASSE_SECUNDARIO}>
                Cancelar
              </button>
              <button type="submit" disabled={salvando} className={CLASSE_PRIMARIO}>
                {salvando ? 'Gerando...' : 'Gerar chave'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {revogar && (
        <Confirmacao
          titulo="Revogar chave?"
          texto={`A chave "${revogar.nome}" (${revogar.chave}) para de funcionar na hora: o painel que usa ela deixa de falar com o PautaPro (o WhatsApp para de responder pelo PautaPro). Não dá para desfazer.`}
          rotulo="Revogar"
          aoCancelar={() => setRevogar(null)}
          aoConfirmar={async () => {
            try {
              await integracoesApi.revogar(revogar.id);
              await carregar();
            } catch (err) {
              setErro(mensagemDe(err, 'Erro ao revogar a chave.'));
            }
            setRevogar(null);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Site do escritório (a landing)
// O responsável preenche textos e troca fotos aqui; a página em /landing lê tudo pela API (sem mexer em arquivo).

const CAMPOS_SITE: Array<{ titulo: string; campos: Array<{ k: keyof DadosSite; rotulo: string; longo?: boolean; max: number; dica?: string }> }> = [
  { titulo: 'Escritório e contato', campos: [
    { k: 'escritorio', rotulo: 'Nome do escritório', max: 120 },
    { k: 'oab', rotulo: 'Registro na OAB', max: 60 },
    { k: 'cidade', rotulo: 'Cidade', max: 80 },
    { k: 'desde', rotulo: 'Desde (ano)', max: 20 },
    { k: 'atendimento', rotulo: 'Atende', max: 60, dica: 'ex.: presencial e online' },
    { k: 'whatsapp', rotulo: 'WhatsApp (com DDI e DDD)', max: 20 },
    { k: 'telefoneExibicao', rotulo: 'Telefone', max: 30 },
    { k: 'email', rotulo: 'E-mail', max: 120 },
    { k: 'enderecoLinha1', rotulo: 'Endereço', max: 140 },
    { k: 'enderecoLinha2', rotulo: 'Cidade e estado do endereço', max: 140 },
    { k: 'horarioLinha1', rotulo: 'Dias de atendimento', max: 60 },
    { k: 'horarioLinha2', rotulo: 'Horário', max: 60 },
  ] },
  { titulo: 'Topo da página', campos: [
    { k: 'topoTitulo', rotulo: 'Título', longo: true, max: 120, dica: 'Cada linha vira uma linha do título; *palavra* fica em itálico.' },
    { k: 'topoFrase', rotulo: 'Frase', longo: true, max: 300 },
  ] },
  { titulo: 'Quem cuida do caso', campos: [
    { k: 'advogadoNome', rotulo: 'Nome do advogado', max: 120 },
    { k: 'apresentacao', rotulo: 'Apresentação', longo: true, max: 1200, dica: 'Formação e jeito de trabalhar. Sem prometer resultado (regra da OAB).' },
    { k: 'citacao', rotulo: 'Citação', longo: true, max: 300 },
    { k: 'formacao', rotulo: 'Formação', max: 120 },
    { k: 'especializacao', rotulo: 'Especialização', max: 120 },
    { k: 'atendimentoForma', rotulo: 'Forma de atendimento', max: 120 },
  ] },
];

/** reduz a foto no navegador (lado maior até 2400 px) para caber nos 3 MB; a estátua mantém o fundo transparente */
async function prepararFotoSite(arquivo: File, transparente: boolean): Promise<string> {
  if (!/^image\//.test(arquivo.type)) throw new Error('Escolha uma imagem (JPG, PNG ou WebP).');
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, erro) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => erro(new Error('Não deu para abrir essa imagem.'));
      i.src = url;
    });
    for (const lado of [2400, 1800, 1400, 1000]) {
      const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
      const dado = c.toDataURL(transparente ? 'image/webp' : 'image/jpeg', 0.85);
      if (dado.length * 0.75 < 2.9 * 1024 * 1024) return dado;
    }
    throw new Error('Imagem grande demais mesmo reduzida.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function AbaSite() {
  const [site, setSite] = useState<Site | null>(null);
  const [dados, setDados] = useState<DadosSite>({});
  const [salvando, setSalvando] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [mudou, setMudou] = useState(false);

  useEffect(() => {
    siteApi.obter().then((s) => { setSite(s); setDados(s.dados); }).catch((e) => setErro(mensagemDe(e, 'Erro ao carregar o site.')));
  }, []);

  const pôr = (k: keyof DadosSite, v: string) => { setDados((d) => ({ ...d, [k]: v })); setMudou(true); setOk(null); };
  const duvidas = dados.duvidas || [];
  const porDuvidas = (lista: Array<{ pergunta: string; resposta: string }>) => { setDados((d) => ({ ...d, duvidas: lista })); setMudou(true); setOk(null); };

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      const r = await siteApi.salvar({ ...dados, duvidas: duvidas.filter((d) => d.pergunta.trim() || d.resposta.trim()) });
      setDados(r.dados);
      setMudou(false);
      setOk('Site salvo. A página já mostra os textos novos.');
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao salvar o site.'));
    } finally {
      setSalvando(false);
    }
  }

  async function trocarFoto(slot: string, arquivo: File | undefined) {
    if (!arquivo) return;
    setEnviando(slot);
    setErro(null);
    try {
      const imagem = await prepararFotoSite(arquivo, slot === 'foto-7');
      const r = await siteApi.trocarFoto(slot, imagem);
      setSite((s) => (s ? { ...s, fotos: r.fotos } : s));
      setOk('Foto trocada.');
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao enviar a foto.'));
    } finally {
      setEnviando(null);
    }
  }

  async function tirarFoto(slot: string) {
    try {
      const r = await siteApi.tirarFoto(slot);
      setSite((s) => (s ? { ...s, fotos: r.fotos } : s));
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao tirar a foto.'));
    }
  }

  if (!site) return erro ? <CaixaErro texto={erro} /> : <div className="text-sm text-neutral-500">Carregando o site...</div>;
  const linkSite = `/landing/?conta=${site.conta_id}`;

  return (
    <div className="space-y-3">
      <div className="k-site-barra">
        <a className={CLASSE_SECUNDARIO} href={linkSite} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-3.5 h-3.5" />Ver o site</a>
        <button type="button" className={CLASSE_PRIMARIO} disabled={!mudou || salvando} onClick={() => void salvar()}>
          {salvando ? 'Salvando...' : mudou ? 'Salvar site' : 'Salvo'}
        </button>
      </div>
      <CaixaErro texto={erro} />
      <CaixaSucesso texto={ok} />

      {CAMPOS_SITE.map((g) => (
        <Cartao key={g.titulo} titulo={g.titulo}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {g.campos.map((c) => (
              <div key={c.k} className={c.longo ? 'sm:col-span-2' : ''}>
                <Rotulo>{c.rotulo}</Rotulo>
                {c.longo ? (
                  <textarea rows={c.max > 300 ? 5 : 3} maxLength={c.max} value={String(dados[c.k] || '')} onChange={(e) => pôr(c.k, e.target.value)} className={`${CLASSE_INPUT} resize-y`} />
                ) : (
                  <input maxLength={c.max} value={String(dados[c.k] || '')} onChange={(e) => pôr(c.k, e.target.value)} className={CLASSE_INPUT} />
                )}
                {c.dica && <p className="mt-1 text-[11.5px] text-neutral-500">{c.dica}</p>}
              </div>
            ))}
          </div>
        </Cartao>
      ))}

      <Cartao titulo={`Perguntas frequentes${duvidas.length ? ` (${duvidas.length})` : ''}`}>
        <div className="space-y-2.5">
          {!duvidas.length && <p className="text-sm text-neutral-500">Sem perguntas próprias: o site mostra as perguntas do modelo.</p>}
          {duvidas.map((d, i) => (
            <div key={i} className="k-site-duvida">
              <span className="k-site-duvida-n">{String(i + 1).padStart(2, '0')}</span>
              <div className="flex-1 space-y-2">
                <input placeholder="Pergunta" maxLength={160} value={d.pergunta} className={CLASSE_INPUT}
                  onChange={(e) => porDuvidas(duvidas.map((x, j) => (j === i ? { ...x, pergunta: e.target.value } : x)))} />
                <textarea placeholder="Resposta" rows={2} maxLength={800} value={d.resposta} className={`${CLASSE_INPUT} resize-y`}
                  onChange={(e) => porDuvidas(duvidas.map((x, j) => (j === i ? { ...x, resposta: e.target.value } : x)))} />
              </div>
              <button type="button" className="k-site-tirar" aria-label="Tirar pergunta" onClick={() => porDuvidas(duvidas.filter((_, j) => j !== i))}>
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
          {duvidas.length < 12 && (
            <button type="button" className={CLASSE_SECUNDARIO} onClick={() => porDuvidas([...duvidas, { pergunta: '', resposta: '' }])}>
              <Plus className="w-3.5 h-3.5" />Pergunta
            </button>
          )}
        </div>
      </Cartao>

      <Cartao titulo="Fotos">
        <div className="k-site-fotos">
          {site.slots.map((f) => {
            const propria = site.fotos[f.slot];
            const src = propria ? `/api/publico/site/${site.conta_id}/foto/${f.slot}?v=${propria.versao}` : `/landing/fotos/${f.slot}.webp`;
            return (
              <figure key={f.slot} className="k-site-foto" data-transparente={f.slot === 'foto-7' || undefined}>
                <div className="k-site-foto-img">
                  <img src={src} alt="" loading="lazy" />
                  {!propria && <span className="k-site-foto-selo">modelo</span>}
                </div>
                <figcaption>
                  <span className="k-site-foto-nome">{f.nome}</span>
                  <span className="k-site-foto-dica">{f.dica}</span>
                </figcaption>
                <div className="k-site-foto-acoes">
                  <label className={`${CLASSE_SECUNDARIO} ${enviando ? 'pointer-events-none opacity-60' : ''}`}>
                    <ImagePlus className="w-3.5 h-3.5" />{enviando === f.slot ? 'Enviando...' : 'Trocar'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                      onChange={(e) => { void trocarFoto(f.slot, e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                  {propria && <button type="button" className={CLASSE_SECUNDARIO} onClick={() => void tirarFoto(f.slot)}>Voltar ao modelo</button>}
                </div>
              </figure>
            );
          })}
        </div>
      </Cartao>
    </div>
  );
}
