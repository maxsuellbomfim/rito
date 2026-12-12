import { Pagina, Topo } from '../ui/kit';
// WhatsApp do escritório: conversas (secretária + assistente), conexão por QR, secretária e fila de lembretes,
// IA do assistente e simulador. Referência funcional: api/hud/whatsapp.html. Todo texto vindo da API entra como
// texto do React (nunca como HTML).
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import { PaginaAtendimentoWhatsapp } from './AtendimentoWhatsapp';
import { PaginaConexoesCanais } from './ConexoesCanais';
import {
  whatsappApi,
  type ChaveModelo,
  type ConfigSecretaria,
  type IaAssistente,
  type ItemFila,
  type LoginContaChatgpt,
  type MudancaIa,
  type ProvedorIa,
  type RespostaIa,
  type SituacaoContaChatgpt,
  type SituacaoContaClaude,
  type StatusWhatsapp,
  type TesteIa,
} from '../lib/api-whatsapp';

// ---------------------------------------------------------------- estilos e utilidades
const campoCls =
  'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f] disabled:opacity-60';
const botaoPrimario =
  'inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed';
const botaoSecundario =
  'inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.08] hover:border-[#e07a5f] text-[#1c2026] px-3.5 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const rotuloCls = 'block text-xs font-medium text-neutral-600 mb-1';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const dataHora = (v: string) =>
  new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fone = (n: string | null | undefined) => {
  const d = String(n || '');
  return d.length >= 12 ? `+${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, -4)}-${d.slice(-4)}` : d;
};

/** link do login da conta do ChatGPT: só https da OpenAI */
const linkSeguro = (v: string | undefined) => (v && /^https:\/\/auth\.openai\.com\//.test(v) ? v : null);


/** repete fn a cada ms enquanto ativo e a aba do navegador estiver visível */
function useRepetir(fn: () => void, ms: number, ativo: boolean) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!ativo) return;
    const t = setInterval(() => {
      if (!document.hidden) ref.current();
    }, ms);
    return () => clearInterval(t);
  }, [ms, ativo]);
}

function Alerta({ tipo, children, onFechar }: { tipo: 'erro' | 'ok'; children: ReactNode; onFechar?: () => void }) {
  return tipo === 'erro' ? (
    <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span className="flex-1 whitespace-pre-wrap">{children}</span>
      {onFechar && (
        <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  ) : (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-2.5 text-xs font-medium text-[#174f3d]">
      <span className="whitespace-pre-wrap">{children}</span>
      {onFechar && (
        <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

function Etiqueta({ tom, children }: { tom: 'cliente' | 'lead' | 'neutro' | 'alerta' | 'ok'; children: ReactNode }) {
  const cls = {
    cliente: 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]',
    lead: 'bg-[#fdf0d5] text-[#8a5a00]',
    neutro: 'bg-neutral-100 text-neutral-500',
    alerta: 'bg-red-100 text-red-700',
    ok: 'bg-[#dff2ea] text-[#1e6a52]',
  }[tom];
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>{children}</span>;
}

function SoDono() {
  return (
    <p className="text-[11px] text-neutral-500">Só o responsável pelo escritório altera estes ajustes.</p>
  );
}

// ---------------------------------------------------------------- página
export type AbaWhatsApp = 'conexao' | 'secretaria' | 'ia';
type Aba = AbaWhatsApp;
export const EVENTO_CONFIG_WHATSAPP = 'rito:config-whatsapp';
/** leva para Configurações > WhatsApp (o App escuta) */
export function abrirConfigWhatsApp(aba: Aba = 'conexao') {
  window.dispatchEvent(new CustomEvent(EVENTO_CONFIG_WHATSAPP, { detail: aba }));
}

function useStatusWhatsapp(ativo: boolean) {
  const [status, setStatus] = useState<StatusWhatsapp | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(() => {
    whatsappApi
      .status()
      .then(setStatus)
      .catch((e) => setErro(mensagemDe(e, 'Não foi possível ler a conexão do WhatsApp.')));
  }, []);
  useEffect(carregar, [carregar]);
  useRepetir(carregar, 15000, ativo);
  return { status, erro, setErro, carregar };
}

function SituacaoConexao({ status, onClick }: { status: StatusWhatsapp | null; onClick?: () => void }) {
  const conexao = status?.conexao;
  if (!conexao) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      title={onClick ? 'Abrir a conexão em Configurações' : undefined}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium ${onClick ? 'cursor-pointer' : 'cursor-default'} ${
        conexao.conectado ? 'bg-[#dff2ea] text-[#174f3d]' : 'bg-[#fdf0d5] text-[#8a5a00]'
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${conexao.conectado ? 'bg-emerald-600' : 'bg-amber-500'}`} />
      {conexao.conectado
        ? `Conectado · ${fone(conexao.numero)}${conexao.provedor === 'simulador' ? ' · simulador' : ''}`
        : conexao.situacao === 'aguardando_qr'
          ? 'Aguardando a leitura do QR'
          : 'WhatsApp desconectado'}
    </button>
  );
}

// Página WhatsApp: só as conversas da equipe (src/pages/AtendimentoWhatsapp.tsx). Conexão, Secretária e IA ficam em
// Configurações > WhatsApp (ConfigWhatsApp, abaixo).
export function PaginaWhatsApp({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo: () => void }) {
  const { status, erro, setErro } = useStatusWhatsapp(true);
  const ehDono = sessao.usuario.papel === 'dono';
  return (
    <Pagina>
      <Topo titulo="WhatsApp" lado={<SituacaoConexao status={status} onClick={ehDono ? () => abrirConfigWhatsApp('conexao') : undefined} />} />
      {erro && (
        <Alerta tipo="erro" onFechar={() => setErro(null)}>
          {erro}
        </Alerta>
      )}
      <section className="k-grupo k-pasta">
        <PaginaAtendimentoWhatsapp sessao={sessao} onAtualizarResumo={onAtualizarResumo} embutido />
      </section>
    </Pagina>
  );
}

/** Configurações > WhatsApp: número do escritório (provedor), secretária e IA do assistente */
export function ConfigWhatsApp({ sessao, abaInicial = 'conexao' }: { sessao: SessaoRito; abaInicial?: Aba }) {
  const ehDono = sessao.usuario.papel === 'dono';
  const [aba, setAba] = useState<Aba>(abaInicial);
  useEffect(() => setAba(abaInicial), [abaInicial]);
  const { status, erro, setErro, carregar } = useStatusWhatsapp(aba !== 'conexao');
  const [aviso, setAviso] = useState<string | null>(null);

  const abas: Array<{ id: Aba; rotulo: string; icone: ReactNode }> = [
    { id: 'conexao', rotulo: 'Conexão', icone: <QrCode className="w-3.5 h-3.5" /> },
    { id: 'secretaria', rotulo: 'Secretária', icone: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: 'ia', rotulo: 'IA do assistente', icone: <Cpu className="w-3.5 h-3.5" /> },
  ];
  // estáveis: as abas usam como dependência dos carregamentos
  const ok = useCallback((t: string) => {
    setErro(null);
    setAviso(t);
  }, [setErro]);
  const falhou = useCallback((e: unknown, padrao: string) => {
    setAviso(null);
    setErro(mensagemDe(e, padrao));
  }, [setErro]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full bg-[#f1efea] p-1 gap-0.5" role="tablist">
          {abas.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={aba === a.id}
              onClick={() => setAba(a.id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                aba === a.id ? 'bg-white text-[#1c2026] shadow-xs' : 'text-neutral-500 hover:text-[#1c2026]'
              }`}
            >
              {a.icone}
              {a.rotulo}
            </button>
          ))}
        </div>
        <SituacaoConexao status={status} onClick={() => setAba('conexao')} />
      </div>

      {aviso && (
        <Alerta tipo="ok" onFechar={() => setAviso(null)}>
          {aviso}
        </Alerta>
      )}
      {erro && (
        <Alerta tipo="erro" onFechar={() => setErro(null)}>
          {erro}
        </Alerta>
      )}

      {aba === 'conexao' && (ehDono ? <PaginaConexoesCanais embutido /> : <SoDono />)}
      {aba === 'secretaria' && <AbaSecretaria ehDono={ehDono} onOk={ok} onErro={falhou} />}
      {aba === 'ia' && <AbaIa ehDono={ehDono} onOk={ok} onErro={falhou} onSalva={carregar} />}
    </div>
  );
}

// ---------------------------------------------------------------- secretária
const MODELOS: Array<{ chave: ChaveModelo; rotulo: string }> = [
  { chave: 'confirmacao', rotulo: 'Confirmação de atendimento' },
  { chave: 'instrucoes', rotulo: 'Instruções antes da audiência' },
  { chave: 'instrucoes_presencial', rotulo: 'Orientações: audiência presencial' },
  { chave: 'instrucoes_online', rotulo: 'Orientações: audiência on-line' },
  { chave: 'confirmou', rotulo: 'Resposta ao "1" (confirmou)' },
  { chave: 'remarcar', rotulo: 'Resposta ao "2" (remarcar atendimento)' },
  { chave: 'remarcar_audiencia', rotulo: 'Resposta ao "2" (audiência)' },
  { chave: 'sair', rotulo: 'Resposta ao SAIR' },
  { chave: 'fora_expediente', rotulo: 'Fora do expediente' },
];
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const TIPO_FILA: Record<string, string> = { confirmacao: 'confirmação', instrucoes: 'instruções', resposta: 'resposta' };
const TOM_FILA: Record<string, string> = {
  pendente: 'bg-[#fdf0d5] text-[#8a5a00]',
  enviada: 'bg-[#dff2ea] text-[#1e6a52]',
  cancelada: 'bg-neutral-100 text-neutral-500',
  erro: 'bg-red-100 text-red-700',
};

function AbaSecretaria(props: { ehDono: boolean; onOk: (t: string) => void; onErro: (e: unknown, padrao: string) => void }) {
  const { ehDono, onOk, onErro } = props;
  const [form, setForm] = useState<ConfigSecretaria | null>(null);
  const [padrao, setPadrao] = useState<ConfigSecretaria | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [fila, setFila] = useState<ItemFila[] | null>(null);

  useEffect(() => {
    whatsappApi
      .config()
      .then((r) => {
        setForm(r.config);
        setPadrao(r.padrao);
      })
      .catch((e) => onErro(e, 'Não foi possível ler a configuração da secretária.'));
  }, [onErro]);
  const carregarFila = useCallback(() => {
    whatsappApi
      .fila()
      .then((r) => setFila(r.fila))
      .catch((e) => onErro(e, 'Não foi possível ler a fila de lembretes.'));
  }, [onErro]);
  useEffect(carregarFila, [carregarFila]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSalvando(true);
    try {
      const r = await whatsappApi.salvarConfig({
        consulta_processos: form.consulta_processos,
        confirmar_atendimento: form.confirmar_atendimento,
        instrucoes_audiencia: form.instrucoes_audiencia,
        janela: form.janela,
        expediente: form.expediente,
        pausa_horas: form.pausa_horas,
        modelos: form.modelos,
      });
      setForm(r.config);
      onOk('Secretária salva.');
    } catch (err) {
      onErro(err, 'Não foi possível salvar a secretária.');
    } finally {
      setSalvando(false);
    }
  }

  const muda = (f: (c: ConfigSecretaria) => ConfigSecretaria) => setForm((c) => (c ? f(c) : c));
  const numero = (v: string) => (v === '' ? 0 : Math.trunc(Number(v)));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_420px] gap-5">
      <section className="rounded-[26px] card-superficie p-6">
        <h2 className="text-sm font-semibold text-[#1c2026] mb-4">Secretária</h2>
        {!form ? (
          <p className="text-sm text-neutral-500">Carregando…</p>
        ) : (
          <form onSubmit={(e) => void salvar(e)}>
            <fieldset disabled={!ehDono || salvando} className="space-y-4">
              <div>
                <label className={rotuloCls}>Quem pode consultar o andamento do processo pelo WhatsApp</label>
                <select
                  value={form.consulta_processos}
                  onChange={(e) => muda((c) => ({ ...c, consulta_processos: e.target.value as ConfigSecretaria['consulta_processos'] }))}
                  className={campoCls}
                >
                  <option value="alguns">Só alguns (o advogado libera processo por processo)</option>
                  <option value="todos">Todos os clientes</option>
                  <option value="nenhum">Nenhum</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ['confirmar_atendimento', 'Confirmar atendimento'],
                    ['instrucoes_audiencia', 'Instruções da audiência/perícia'],
                  ] as const
                ).map(([k, rotulo]) => (
                  <div key={k} className="rounded-2xl border border-black/[0.06] bg-white p-3 space-y-2">
                    <label className="flex items-center gap-2 text-sm font-medium text-[#1c2026]">
                      <input
                        type="checkbox"
                        className="accent-[#e07a5f]"
                        checked={form[k].ativo}
                        onChange={(e) => muda((c) => ({ ...c, [k]: { ...c[k], ativo: e.target.checked } }))}
                      />
                      {rotulo}
                    </label>
                    <label className="flex items-center gap-2 text-xs text-neutral-600">
                      <input
                        type="number"
                        min={1}
                        max={168}
                        value={form[k].horas}
                        onChange={(e) => muda((c) => ({ ...c, [k]: { ...c[k], horas: numero(e.target.value) } }))}
                        className={`${campoCls} w-20`}
                      />
                      horas antes
                    </label>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={rotuloCls}>Lembretes só saem entre</label>
                  <div className="flex items-center gap-2 text-xs text-neutral-500">
                    <input
                      type="time"
                      value={form.janela.ini}
                      onChange={(e) => muda((c) => ({ ...c, janela: { ...c.janela, ini: e.target.value } }))}
                      className={campoCls}
                    />
                    e
                    <input
                      type="time"
                      value={form.janela.fim}
                      onChange={(e) => muda((c) => ({ ...c, janela: { ...c.janela, fim: e.target.value } }))}
                      className={campoCls}
                    />
                  </div>
                </div>
                <div>
                  <label className={rotuloCls}>Expediente</label>
                  <div className="flex items-center gap-2 text-xs text-neutral-500">
                    <input
                      type="time"
                      value={form.expediente.ini}
                      onChange={(e) => muda((c) => ({ ...c, expediente: { ...c.expediente, ini: e.target.value } }))}
                      className={campoCls}
                    />
                    às
                    <input
                      type="time"
                      value={form.expediente.fim}
                      onChange={(e) => muda((c) => ({ ...c, expediente: { ...c.expediente, fim: e.target.value } }))}
                      className={campoCls}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className={rotuloCls}>Dias de expediente</label>
                <div className="flex flex-wrap gap-1.5">
                  {DIAS.map((d, i) => {
                    const ligado = form.expediente.dias.includes(i);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() =>
                          muda((c) => ({
                            ...c,
                            expediente: {
                              ...c.expediente,
                              dias: ligado ? c.expediente.dias.filter((x) => x !== i) : [...c.expediente.dias, i].sort(),
                            },
                          }))
                        }
                        className={`rounded-full px-3 py-1 text-xs font-medium border transition cursor-pointer disabled:cursor-not-allowed ${
                          ligado ? 'bg-[#1c2026] text-white border-[#1c2026]' : 'bg-white text-neutral-600 border-black/[0.08]'
                        }`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className={rotuloCls}>Depois que a equipe responde, o assistente fica quieto na conversa por</label>
                <div className="flex items-center gap-2 text-xs text-neutral-500">
                  <input
                    type="number"
                    min={0}
                    max={72}
                    value={form.pausa_horas}
                    onChange={(e) => muda((c) => ({ ...c, pausa_horas: numero(e.target.value) }))}
                    className={`${campoCls} w-20`}
                  />
                  horas
                </div>
              </div>

              <details className="rounded-2xl border border-black/[0.06] bg-white p-3">
                <summary className="cursor-pointer text-sm font-medium text-[#1c2026]">Textos das mensagens</summary>
                <p className="mt-2 text-[11px] text-neutral-500">
                  Variáveis como {'{nome}'}, {'{escritorio}'}, {'{quando}'} são trocadas na hora do envio. *negrito* e _itálico_
                  funcionam como no WhatsApp. Em branco volta ao texto padrão.
                </p>
                <div className="mt-3 space-y-3">
                  {MODELOS.map(({ chave, rotulo }) => (
                    <div key={chave}>
                      <div className="flex items-center justify-between">
                        <label className={rotuloCls}>{rotulo}</label>
                        {ehDono && padrao && form.modelos[chave] !== padrao.modelos[chave] && (
                          <button
                            type="button"
                            onClick={() => muda((c) => ({ ...c, modelos: { ...c.modelos, [chave]: padrao.modelos[chave] } }))}
                            className="text-[11px] text-[#c46247] hover:underline cursor-pointer"
                          >
                            restaurar padrão
                          </button>
                        )}
                      </div>
                      <textarea
                        value={form.modelos[chave] ?? ''}
                        onChange={(e) => muda((c) => ({ ...c, modelos: { ...c.modelos, [chave]: e.target.value } }))}
                        rows={4}
                        maxLength={2000}
                        className={`${campoCls} font-mono text-xs`}
                      />
                    </div>
                  ))}
                </div>
              </details>

              {ehDono ? (
                <button type="submit" className={botaoPrimario}>
                  {salvando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Salvar secretária
                </button>
              ) : (
                <SoDono />
              )}
            </fieldset>
          </form>
        )}
      </section>

      <section className="rounded-[26px] card-superficie p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-[#1c2026]">Fila de lembretes</h2>
          <button type="button" onClick={carregarFila} className={botaoSecundario}>
            <RefreshCw className="w-3.5 h-3.5" />
            Atualizar
          </button>
        </div>
        {!fila ? (
          <p className="text-sm text-neutral-500">Carregando…</p>
        ) : fila.length === 0 ? (
          <p className="text-sm text-neutral-500">
            Fila vazia. Os lembretes entram sozinhos quando chega a hora (marque o compromisso na Agenda).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-black/[0.06] text-[11px] uppercase tracking-wider text-neutral-400">
                  <th className="py-2 pr-2">Cliente</th>
                  <th className="py-2 px-2">Tipo</th>
                  <th className="py-2 pl-2">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {fila.map((x) => (
                  <tr key={x.id} title={x.texto} className="align-top">
                    <td className="py-2 pr-2">
                      <div className="font-medium text-[#1c2026]">{x.cliente_nome ?? '—'}</div>
                      <div className="text-[10px] text-neutral-400">{dataHora(x.enviada_em ?? x.criado_em)}</div>
                    </td>
                    <td className="py-2 px-2 text-xs text-neutral-600">{TIPO_FILA[x.tipo] ?? x.tipo}</td>
                    <td className="py-2 pl-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${TOM_FILA[x.situacao] ?? TOM_FILA.cancelada}`}>
                        {x.situacao}
                      </span>
                      {x.erro && <div className="mt-0.5 text-[10px] text-neutral-500">{x.erro}</div>}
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

// ---------------------------------------------------------------- IA do assistente
const ORDEM_IA: ProvedorIa[] = ['ollama', 'claude', 'openai', 'gemini', 'chatgpt_conta', 'claude_conta', 'nenhum'];
const TAG_IA: Record<ProvedorIa, string> = {
  ollama: 'grátis · no servidor',
  nenhum: 'grátis',
  gemini: 'plano gratuito',
  claude: 'pago',
  openai: 'pago',
  chatgpt_conta: 'experimental',
  claude_conta: 'experimental',
};

function AbaIa(props: {
  ehDono: boolean;
  onOk: (t: string) => void;
  onErro: (e: unknown, padrao: string) => void;
  onSalva: () => void;
}) {
  const { ehDono, onOk, onErro, onSalva } = props;
  const [info, setInfo] = useState<RespostaIa | null>(null);
  const [escolhido, setEscolhido] = useState<ProvedorIa>('nenhum');
  const [modelo, setModelo] = useState('');
  const [chave, setChave] = useState('');
  const [aceite, setAceite] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [teste, setTeste] = useState<TesteIa | 'testando' | null>(null);

  const aplicar = useCallback((ia: IaAssistente) => {
    setEscolhido(ia.provedor);
    setModelo(ia.modelo || '');
    setAceite(ia.aceite_nuvem);
    setChave('');
  }, []);
  const carregar = useCallback(() => {
    whatsappApi
      .ia()
      .then((r) => {
        setInfo(r);
        aplicar(r.ia);
      })
      .catch((e) => onErro(e, 'Não foi possível ler a IA do assistente.'));
  }, [aplicar, onErro]);
  useEffect(carregar, [carregar]);

  if (!info) return <p className="text-sm text-neutral-500">Carregando…</p>;
  const { ia, provedores } = info;
  const p = provedores[escolhido];
  const mesmo = escolhido === ia.provedor;
  const faltaAceite = !!p?.nuvem && !aceite;

  function escolher(k: ProvedorIa) {
    setEscolhido(k);
    setChave('');
    setModelo(k === ia.provedor ? ia.modelo || '' : '');
    setAceite(k === ia.provedor ? ia.aceite_nuvem : false);
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!p || faltaAceite) return;
    setSalvando(true);
    try {
      // uma chamada só: a API troca o provedor primeiro (apaga a chave do anterior) e depois aplica o resto
      const corpo: MudancaIa = { provedor: escolhido, modelo: modelo.trim() };
      if (p.chave && chave.trim()) corpo.chave = chave.trim();
      if (p.nuvem) corpo.aceite_nuvem = aceite;
      const r = await whatsappApi.salvarIa(corpo);
      setInfo((x) => (x ? { ...x, ia: r.ia } : x));
      aplicar(r.ia);
      setTeste(null);
      onOk(r.ia.pronta ? 'IA do assistente salva.' : 'Salvo. Falta a chave de API ou a conta para o assistente usar esta IA.');
      onSalva();
    } catch (err) {
      onErro(err, 'Não foi possível salvar a IA.');
    } finally {
      setSalvando(false);
    }
  }

  async function testar() {
    setTeste('testando');
    try {
      setTeste(await whatsappApi.testarIa());
    } catch (err) {
      setTeste(null);
      onErro(err, 'Não foi possível testar a IA.');
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-5">
      <section className="rounded-[26px] card-superficie p-6">
        <h2 className="text-sm font-semibold text-[#1c2026] mb-1">IA do assistente</h2>
        <p className="text-xs text-neutral-500 mb-4">
          Em uso: <span className="font-medium text-[#1c2026]">{provedores[ia.provedor]?.nome ?? ia.provedor}</span>
          {ia.modelo ? ` · ${ia.modelo}` : ''}
          {ia.pronta ? '' : ' · ainda não pronta (falta chave, conta ou autorização)'}
        </p>
        <form onSubmit={(e) => void salvar(e)}>
          <fieldset disabled={!ehDono || salvando} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ORDEM_IA.filter((k) => provedores[k]).map((k) => {
                const x = provedores[k]!;
                return (
                  <label
                    key={k}
                    className={`flex items-start gap-2.5 rounded-2xl border p-3 cursor-pointer transition ${
                      escolhido === k ? 'border-[#e07a5f] bg-[#fff7f4]' : 'border-black/[0.08] bg-white hover:border-[#e07a5f]/60'
                    }`}
                  >
                    <input
                      type="radio"
                      name="provedor-ia"
                      className="mt-1 accent-[#e07a5f]"
                      checked={escolhido === k}
                      onChange={() => escolher(k)}
                    />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-[#1c2026]">
                        {x.nome}
                        <Etiqueta tom={k === 'ollama' || k === 'nenhum' ? 'ok' : 'lead'}>{TAG_IA[k]}</Etiqueta>
                      </span>
                      <span className="block text-[11px] text-neutral-500">{x.custo}</span>
                    </span>
                  </label>
                );
              })}
            </div>

            {p && escolhido !== 'nenhum' && (
              <div>
                <label className={rotuloCls}>Modelo</label>
                <input
                  value={modelo}
                  onChange={(e) => setModelo(e.target.value)}
                  placeholder={p.modelo ? `padrão: ${p.modelo}` : 'padrão do provedor'}
                  maxLength={80}
                  className={`${campoCls} font-mono`}
                />
              </div>
            )}

            {p?.chave && (
              <div>
                <label className={rotuloCls}>
                  Chave de API{' '}
                  <span className="font-normal text-neutral-400">
                    {mesmo && ia.chave ? `(atual: ${ia.chave})` : '(nenhuma salva)'}
                  </span>
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={chave}
                  onChange={(e) => setChave(e.target.value)}
                  disabled={!info.pode_guardar_chave}
                  placeholder={
                    info.pode_guardar_chave
                      ? 'cole a chave para trocar (ela não volta para a tela)'
                      : 'servidor sem RITO_CHAVE_SEGREDOS: configure a chave no .env do servidor'
                  }
                  className={`${campoCls} font-mono`}
                />
              </div>
            )}

            {p?.nuvem && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                <p>
                  Este provedor roda na nuvem: o resumo do processo sai do servidor do escritório. {p.custo}.
                </p>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-[#e07a5f]"
                    checked={aceite}
                    onChange={(e) => setAceite(e.target.checked)}
                  />
                  <span>
                    Autorizo enviar ao provedor o resumo do processo (número, tribunal, datas e andamentos).{' '}
                    <b>O nome do cliente não é enviado.</b>
                  </span>
                </label>
              </div>
            )}

            {escolhido === 'chatgpt_conta' && <ContaChatgpt ehDono={ehDono} onModelo={setModelo} onErro={onErro} onMudou={carregar} />}
            {escolhido === 'claude_conta' && <ContaClaude ehDono={ehDono} onModelo={setModelo} onErro={onErro} onMudou={carregar} />}

            {ehDono ? (
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={faltaAceite} className={botaoPrimario}>
                  {salvando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Salvar
                </button>
                {faltaAceite && <span className="text-[11px] text-neutral-500">Marque a autorização para usar uma IA na nuvem.</span>}
              </div>
            ) : (
              <SoDono />
            )}
          </fieldset>
        </form>
      </section>

      <section className="rounded-[26px] card-superficie p-6 space-y-4">
        <h2 className="text-sm font-semibold text-[#1c2026]">Testar a IA salva</h2>
        <p className="text-xs text-neutral-500">
          Usa um processo fictício: nenhum dado de cliente vai para o provedor. A IA só reescreve em linguagem simples um
          resumo montado com os dados do DataJud e do DJEN; se inventar data, prazo ou valor, o cliente recebe o texto original.
        </p>
        {ehDono ? (
          <button type="button" onClick={() => void testar()} disabled={teste === 'testando'} className={botaoSecundario}>
            {teste === 'testando' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cpu className="w-3.5 h-3.5" />}
            Testar
          </button>
        ) : (
          <SoDono />
        )}
        {teste && teste !== 'testando' && (
          teste.ok ? (
            <div className="rounded-2xl bg-[#dff2ea] border border-[#bde3d3] p-3 text-xs text-[#174f3d] whitespace-pre-wrap">
              {teste.aviso
                ? teste.aviso
                : `Funcionou em ${((teste.ms ?? 0) / 1000).toFixed(1)} s${
                    teste.confiavel ? '' : ' (mas a resposta não passou na trava: o cliente receberia o texto original)'
                  }:\n\n${teste.texto ?? ''}`}
            </div>
          ) : (
            <Alerta tipo="erro">Não funcionou: {teste.erro ?? 'sem resposta da IA.'}</Alerta>
          )
        )}
      </section>
    </div>
  );
}

function ContaChatgpt(props: {
  ehDono: boolean;
  onModelo: (m: string) => void;
  onErro: (e: unknown, padrao: string) => void;
  onMudou: () => void;
}) {
  const { ehDono, onModelo, onErro, onMudou } = props;
  const [sit, setSit] = useState<SituacaoContaChatgpt | null>(null);
  const [login, setLogin] = useState<LoginContaChatgpt | null>(null);
  const [modelos, setModelos] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);

  const ler = useCallback(() => {
    whatsappApi
      .contaChatgpt()
      .then((r) => {
        setSit(r);
        setLogin(r.login);
      })
      .catch((e) => onErro(e, 'Não foi possível ler a conta do ChatGPT.'));
  }, [onErro]);
  useEffect(ler, [ler]);

  const aguardando = !sit?.conta && login?.situacao === 'aguardando';
  // enquanto espera a aprovação, consulta a cada 3 s
  useRepetir(
    () => {
      whatsappApi
        .contaChatgpt()
        .then((r) => {
          if (r.conta || r.login.situacao !== 'aguardando') {
            setSit(r);
            setLogin(r.login);
            if (r.conta) onMudou();
          }
        })
        .catch(() => undefined);
    },
    3000,
    aguardando,
  );

  const conectada = !!sit?.conta;
  useEffect(() => {
    if (!conectada || !ehDono) return;
    whatsappApi
      .modelosContaChatgpt()
      .then((r) => setModelos(r.modelos))
      .catch(() => setModelos([]));
  }, [conectada, ehDono]);

  async function entrar() {
    setOcupado(true);
    try {
      setLogin((await whatsappApi.entrarContaChatgpt()).login);
    } catch (e) {
      onErro(e, 'Não foi possível iniciar o login.');
    } finally {
      setOcupado(false);
    }
  }
  async function sair() {
    if (!window.confirm('Sair da conta do ChatGPT? Os tokens guardados são apagados.')) return;
    setOcupado(true);
    try {
      await whatsappApi.sairContaChatgpt();
      ler();
      onMudou();
    } catch (e) {
      onErro(e, 'Não foi possível sair da conta.');
    } finally {
      setOcupado(false);
    }
  }

  const link = linkSeguro(login?.url);
  return (
    <div className="rounded-2xl border border-black/[0.08] bg-white p-3 space-y-3 text-xs">
      <p className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-amber-900">
        Experimental: usa a sua assinatura do ChatGPT pelo login do aplicativo Codex. Não é oficial para outros apps: pode
        parar de funcionar e a OpenAI pode bloquear a conta. O resumo do processo passa pela sua conta pessoal.
      </p>
      {!sit ? (
        <p className="text-neutral-500">Carregando…</p>
      ) : sit.conta ? (
        <>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span className="font-medium text-[#1c2026]">Conta conectada</span>
            <span className="text-neutral-500">
              {sit.conta.email ?? ''}
              {sit.conta.plano ? ` · plano ${sit.conta.plano}` : ''}
            </span>
          </div>
          {modelos.length > 0 && (
            <label className="flex items-center gap-2">
              Modelo da conta:
              <select onChange={(e) => onModelo(e.target.value)} defaultValue="" className={`${campoCls} w-auto`}>
                <option value="" disabled>
                  escolher…
                </option>
                {modelos.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}
          {ehDono && (
            <button type="button" onClick={() => void sair()} disabled={ocupado} className={botaoSecundario}>
              <LogOut className="w-3.5 h-3.5" />
              Sair da conta
            </button>
          )}
        </>
      ) : aguardando && login ? (
        <div className="space-y-2">
          <p>
            1. Abra{' '}
            {link ? (
              <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-[#c46247] hover:underline">
                auth.openai.com/codex/device <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              'auth.openai.com/codex/device'
            )}{' '}
            e entre na sua conta do ChatGPT.
          </p>
          <p>2. Digite este código:</p>
          <div className="inline-block rounded-xl bg-[#1c2026] text-white px-4 py-2 font-mono text-lg tracking-[0.2em]">
            {login.codigo}
          </div>
          <p className="flex items-center gap-1.5 text-neutral-500">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Aguardando você aprovar… (vale 15 min)
          </p>
        </div>
      ) : (
        <>
          {login?.situacao === 'expirado' && <p className="text-red-700">O código expirou. Gere outro.</p>}
          {login?.situacao === 'erro' && login.erro && <p className="text-red-700">{login.erro}</p>}
          {ehDono ? (
            <button type="button" onClick={() => void entrar()} disabled={ocupado} className={botaoPrimario}>
              Entrar com a conta do ChatGPT
            </button>
          ) : (
            <SoDono />
          )}
        </>
      )}
    </div>
  );
}


function ContaClaude(props: {
  ehDono: boolean;
  onModelo: (m: string) => void;
  onErro: (e: unknown, padrao: string) => void;
  onMudou: () => void;
}) {
  const { ehDono, onModelo, onErro, onMudou } = props;
  const [sit, setSit] = useState<SituacaoContaClaude | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const ler = useCallback(() => {
    whatsappApi
      .contaClaude()
      .then(setSit)
      .catch((e) => onErro(e, 'Não foi possível ler a conta da Claude.'));
  }, [onErro]);
  useEffect(ler, [ler]);

  async function entrar() {
    setOcupado(true);
    try {
      await whatsappApi.entrarContaClaude();
      ler();
      onMudou();
    } catch (e) {
      onErro(e, 'Não foi possível conectar a conta da Claude.');
    } finally {
      setOcupado(false);
    }
  }
  async function sair() {
    if (!window.confirm('Sair da conta da Claude? O Claude Code continua logado no servidor; só o Rito deixa de usar.')) return;
    setOcupado(true);
    try {
      await whatsappApi.sairContaClaude();
      ler();
      onMudou();
    } catch (e) {
      onErro(e, 'Não foi possível sair da conta.');
    } finally {
      setOcupado(false);
    }
  }

  const conectada = !!sit?.conta;
  const instrucao = sit?.status?.instalado
    ? 'O Claude Code já está no servidor. Se ainda não entrou, rode no terminal do servidor: claude auth login (e escolha a conta claude.ai). Depois clique abaixo.'
    : 'Instale o Claude Code no servidor (claude.com/code) e rode no terminal: claude auth login. Depois clique abaixo.';
  return (
    <div className="rounded-2xl border border-black/[0.08] bg-white p-3 space-y-3 text-xs">
      <p className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-amber-900">
        Experimental: usa a sua assinatura claude.ai (Pro/Max) pelo Claude Code instalado no servidor, sem chave de API. Não é
        oficial para outros apps: pode parar de funcionar e a Anthropic pode limitar a conta. O resumo do processo passa pela
        sua conta pessoal.
      </p>
      {!sit ? (
        <p className="text-neutral-500">Carregando…</p>
      ) : conectada ? (
        <>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span className="font-medium text-[#1c2026]">Conta conectada</span>
            <span className="text-neutral-500">{sit.status?.detalhe || (sit.conta?.plano ? `plano ${sit.conta.plano}` : '')}</span>
          </div>
          {sit.modelos.length > 0 && (
            <label className="flex items-center gap-2">
              Modelo:
              <select onChange={(e) => onModelo(e.target.value)} defaultValue="" className={`${campoCls} w-auto`}>
                <option value="" disabled>
                  escolher…
                </option>
                {sit.modelos.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}
          {ehDono && (
            <button type="button" onClick={() => void sair()} disabled={ocupado} className={botaoSecundario}>
              <LogOut className="w-3.5 h-3.5" />
              Sair da conta
            </button>
          )}
        </>
      ) : (
        <>
          <p className="text-neutral-600">{sit.status?.detalhe || 'Conta não conectada.'}</p>
          <p className="text-neutral-500">{instrucao}</p>
          {ehDono ? (
            <button type="button" onClick={() => void entrar()} disabled={ocupado} className={botaoPrimario}>
              Conectar a conta da Claude
            </button>
          ) : (
            <SoDono />
          )}
        </>
      )}
    </div>
  );
}
