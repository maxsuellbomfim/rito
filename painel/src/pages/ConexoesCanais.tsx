import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  Copy,
  Loader2,
  LogOut,
  MessageCircle,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ErroApi } from '../lib/api';
import {
  conexoesApi,
  type WaConexaoStatus,
  type WaIaConfig,
  type WaIaProvedorDef,
  type WaProvedorId,
  type WaProvedorInfo,
} from '../lib/api-conexoes';

const ORDEM_PROVEDORES: WaProvedorId[] = [
  'simulador',
  'baileys',
  'meta',
  'evolution',
  'waha',
  'zapi',
  'uazapi',
];

type BlocoId = 'whatsapp' | 'ia';

/** embutido: dentro da página WhatsApp (aba Conexão), sem título próprio e sem o bloco da IA (aba "IA do assistente") */
export function PaginaConexoesCanais({ embutido = false }: { embutido?: boolean } = {}) {
  const [status, setStatus] = useState<WaConexaoStatus | null>(null);
  const [provedorAtivo, setProvedorAtivo] = useState<WaProvedorId | null>('simulador');
  const [avisoServidor, setAvisoServidor] = useState<string | null>(null);
  const [provedores, setProvedores] = useState<Record<WaProvedorId, WaProvedorInfo> | null>(null);
  const [selecionado, setSelecionado] = useState<WaProvedorId>('simulador');
  const [formCampos, setFormCampos] = useState<Record<string, string>>({});
  const [webhook, setWebhook] = useState<{ url: string; token_fim: string } | null>(null);

  const [iaLigada, setIaLigada] = useState(true);
  const [iaCfg, setIaCfg] = useState<WaIaConfig | null>(null);
  const [iaProvedores, setIaProvedores] = useState<Record<string, WaIaProvedorDef>>({});
  const [iaProv, setIaProv] = useState('ollama');
  const [iaModelo, setIaModelo] = useState('');
  const [iaChave, setIaChave] = useState('');
  const [iaAceite, setIaAceite] = useState(false);
  const [testeIa, setTesteIa] = useState<{ ok: boolean; texto?: string | null; aviso?: string; erro?: string; ms?: number } | null>(null);

  const [abertos, setAbertos] = useState<Set<BlocoId>>(() => new Set(['whatsapp', 'ia']));
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);
  const pollRef = useRef<number | null>(null);
  const primeiraCargaFeita = useRef(false);
  const [numeroTeste, setNumeroTeste] = useState('');

  const notificar = useCallback((tom: 'ok' | 'erro', texto: string) => {
    setAviso({ tom, texto });
    window.setTimeout(() => setAviso((a) => (a?.texto === texto ? null : a)), 5000);
  }, []);

  const carregar = useCallback(async () => {
    try {
      const [cx, basico, iaRes] = await Promise.all([
        conexoesApi.obterWhatsapp(),
        conexoesApi.statusBasico(),
        conexoesApi.obterIa(),
      ]);
      setStatus(cx.conexao);
      setProvedorAtivo(cx.provedor_ativo);
      setAvisoServidor(cx.aviso_servidor ?? null);
      setProvedores(cx.provedores);
      // na primeira carga, abre no provedor que está ativo (depois, mantém o que a pessoa escolheu na grade)
      if (!primeiraCargaFeita.current) {
        primeiraCargaFeita.current = true;
        const ativo = cx.provedor_ativo;
        if (ativo && cx.provedores[ativo]) setSelecionado(ativo);
      }
      setWebhook(cx.webhook);
      setIaLigada(basico.assistente.ligado);
      setIaCfg(iaRes.ia);
      setIaProvedores(iaRes.provedores);
      setIaProv(iaRes.ia.provedor || 'ollama');
      setIaModelo(iaRes.ia.modelo || '');
      setIaAceite(Boolean(iaRes.ia.aceite_nuvem));
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao carregar conexões.');
    } finally {
      setCarregando(false);
    }
  }, [notificar]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(() => {
    if (!provedores) return;
    const info = provedores[selecionado];
    if (!info) return;
    setFormCampos(Object.fromEntries(info.fields.map((f) => [f.key, f.value || ''])));
  }, [selecionado, provedores]);

  useEffect(() => {
    const aguardando = status?.situacao === 'aguardando_qr' || status?.situacao === 'conectando';
    if (!aguardando) return;
    let emCurso = false;
    pollRef.current = window.setInterval(async () => {
      // aba escondida não consulta; e não empilha pedidos se o gateway demorar
      if (document.hidden || emCurso) return;
      emCurso = true;
      try {
        const res = await conexoesApi.consultarQr();
        setStatus(res);
        if (res.conectado) notificar('ok', 'WhatsApp conectado com sucesso.');
      } catch {
        // aguarda próxima consulta
      } finally {
        emCurso = false;
      }
    }, 2000);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [status?.situacao, notificar]);

  function toggleBloco(id: BlocoId) {
    setAbertos((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function conectarQr() {
    setOcupado(true);
    try {
      const res = await conexoesApi.iniciarQr();
      setStatus(res);
      notificar('ok', res.conectado ? 'WhatsApp já está conectado.' : 'QR Code gerado. Aguardando leitura.');
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Não foi possível iniciar o QR.');
    } finally {
      setOcupado(false);
    }
  }

  async function desconectar() {
    setOcupado(true);
    try {
      const res = await conexoesApi.desconectar();
      setStatus(res);
      notificar('ok', 'WhatsApp desconectado.');
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao desconectar.');
    } finally {
      setOcupado(false);
    }
  }

  async function salvarProvedor(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    try {
      const res = await conexoesApi.salvarProvedor(selecionado, formCampos);
      setProvedorAtivo(res.provedor_ativo);
      setAvisoServidor(null);
      setProvedores(res.provedores);
      notificar('ok', `Provedor "${res.provedores[selecionado].label}" salvo e ativado.`);
      // situação da conexão já pelo provedor novo (gateway/Meta respondem na hora)
      const cx = await conexoesApi.obterWhatsapp().catch(() => null);
      if (cx) setStatus(cx.conexao);
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao salvar provedor.');
    } finally {
      setOcupado(false);
    }
  }

  async function rotacionarWebhook() {
    setOcupado(true);
    try {
      const res = await conexoesApi.rotacionarWebhook();
      setWebhook(res.webhook);
      notificar('ok', 'Novo token de webhook gerado.');
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao rotacionar webhook.');
    } finally {
      setOcupado(false);
    }
  }

  async function configurarWebhookNoProvedor() {
    setOcupado(true);
    try {
      await conexoesApi.configurarWebhookNoProvedor();
      notificar('ok', 'Webhook cadastrado no provedor: as mensagens recebidas passam a chegar no PautaPro.');
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao cadastrar o webhook no provedor.');
    } finally {
      setOcupado(false);
    }
  }

  async function enviarTeste(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    try {
      const r = await conexoesApi.enviarTeste(numeroTeste);
      notificar('ok', r.simulado ? 'Simulador: a mensagem de teste não sai de verdade.' : r.na_fila ? 'Mensagem de teste na fila do painel.' : 'Mensagem de teste enviada.');
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao enviar a mensagem de teste.');
    } finally {
      setOcupado(false);
    }
  }

  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      notificar('ok', 'URL copiada.');
    } catch {
      notificar('erro', 'Não foi possível copiar.');
    }
  }

  async function alternarIa(ligar: boolean) {
    setOcupado(true);
    try {
      await conexoesApi.alternarAssistente(ligar);
      setIaLigada(ligar);
      notificar('ok', ligar ? 'Assistente automático ligado.' : 'Assistente automático pausado.');
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao alternar assistente.');
    } finally {
      setOcupado(false);
    }
  }

  async function salvarIa(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    try {
      const res = await conexoesApi.salvarIa({
        provedor: iaProv,
        modelo: iaModelo.trim() || undefined,
        ...(iaChave.trim() ? { chave: iaChave.trim() } : {}),
        aceite_nuvem: iaAceite,
      });
      setIaCfg(res.ia);
      setIaChave('');
      notificar('ok', 'Configuração do assistente salva.');
    } catch (err) {
      notificar('erro', err instanceof ErroApi ? err.message : 'Erro ao salvar configuração de IA.');
    } finally {
      setOcupado(false);
    }
  }

  async function executarTesteIa() {
    setOcupado(true);
    setTesteIa(null);
    try {
      setTesteIa(await conexoesApi.testarIa());
    } catch (err) {
      setTesteIa({ ok: false, erro: err instanceof ErroApi ? err.message : 'Erro ao testar IA.' });
    } finally {
      setOcupado(false);
    }
  }

  const infoSelecionado = provedores?.[selecionado] || null;
  const conectado = Boolean(status?.conectado);
  const iaDef = iaProvedores[iaProv];

  if (carregando) {
    return <div className="p-8 text-sm text-neutral-500">Carregando conexões e canais...</div>;
  }

  return (
    <div className="space-y-6">
      {!embutido && (<div>
        <h1 className="font-marca text-3xl font-semibold tracking-tight text-[#1c2026]">Conexões & Canais</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Conecte o WhatsApp do escritório (Simulador, QR Code, API oficial da Meta ou gateways) e configure o assistente automático.
        </p>
      </div>)}

      {avisoServidor && (
        <div className="rounded-2xl px-4 py-3 text-xs font-medium flex items-center gap-2 border bg-amber-50 text-amber-800 border-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {avisoServidor}
        </div>
      )}

      {aviso && (
        <div
          className={`rounded-2xl px-4 py-3 text-xs font-medium flex items-center gap-2 border ${
            aviso.tom === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {aviso.tom === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          {aviso.texto}
        </div>
      )}

      {/* Bloco 1: WhatsApp multi-provedor */}
      <section className="rounded-3xl bg-white border border-black/[0.07] overflow-hidden shadow-xs">
        <button
          type="button"
          onClick={() => toggleBloco('whatsapp')}
          className="w-full px-6 py-5 flex items-center justify-between gap-4 text-left hover:bg-[#faf9f6] transition cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-[#e9f7ef] text-emerald-700 flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#1c2026]">WhatsApp do escritório</h2>
              <p className="text-xs text-neutral-500">
                Escolha como conectar o número: Simulador, QR Code (Baileys), API oficial da Meta, Evolution, WAHA, Z-API ou UAZAPI.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${
                conectado
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : status?.situacao === 'aguardando_qr'
                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                    : 'bg-neutral-100 text-neutral-600 border border-neutral-200'
              }`}
            >
              {conectado ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {conectado
                ? `Conectado${status?.numero ? ` · ${status.numero}` : ''}`
                : status?.situacao === 'aguardando_qr'
                  ? 'Aguardando QR'
                  : 'Desconectado'}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-neutral-400 transition-transform ${abertos.has('whatsapp') ? 'rotate-180' : ''}`}
            />
          </div>
        </button>

        {abertos.has('whatsapp') && provedores && (
          <div className="px-6 pb-6 pt-2 border-t border-black/[0.05] space-y-6">
            <div>
              <div className="text-xs font-medium text-neutral-500 mb-2.5">Provedor de conexão</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {ORDEM_PROVEDORES.map((id) => {
                  const p = provedores[id];
                  if (!p) return null;
                  const ativo = provedorAtivo === id;
                  const sel = selecionado === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelecionado(id)}
                      className={`text-left rounded-2xl p-3.5 border transition cursor-pointer ${
                        sel
                          ? 'bg-[#1c2026] text-white border-[#1c2026] shadow-xs'
                          : 'bg-[#faf9f6] text-[#1c2026] border-black/[0.07] hover:border-black/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{p.label}</span>
                        {ativo && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              sel ? 'bg-[#e07a5f] text-white' : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            Ativo
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {p.official ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              sel ? 'bg-white/15 text-white' : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            <ShieldCheck className="w-3 h-3" /> Seguro
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              sel ? 'bg-amber-400/20 text-amber-200' : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            <AlertTriangle className="w-3 h-3" /> Não oficial
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {infoSelecionado && (
              <div className="rounded-2xl bg-[#f6f5f2] border border-black/[0.06] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1c2026]">{infoSelecionado.label}</h3>
                    <p className="text-xs text-neutral-600 mt-0.5">{infoSelecionado.hint}</p>
                  </div>
                  {infoSelecionado.banRisk && (
                    <span className="inline-flex max-w-md items-start gap-1.5 rounded-xl bg-amber-50 border border-amber-200 px-3 py-1.5 text-[11px] text-amber-800">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Não é a API oficial: o WhatsApp pode bloquear o número. Prefira a API oficial da Meta. O PautaPro não
                      se responsabiliza pelo uso indevido do WhatsApp.
                    </span>
                  )}
                </div>

                {(infoSelecionado.usesQr || provedorAtivo === selecionado) && (
                  <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-5 items-center bg-white rounded-2xl border border-black/[0.06] p-5">
                    <div className="space-y-3">
                      <div className="text-xs font-medium text-neutral-500">Status da sessão</div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#1c2026]">
                        {provedorAtivo !== selecionado ? (
                          <>
                            <WifiOff className="w-4 h-4 text-neutral-400" />
                            Este provedor ainda não está ativo
                          </>
                        ) : conectado ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            Conectado como {status?.nome || 'Escritório'} ({status?.numero || 'simulador'})
                          </>
                        ) : status?.situacao === 'aguardando_qr' ? (
                          <>
                            <Loader2 className="w-4 h-4 text-amber-600 animate-spin" />
                            Aguardando leitura do QR Code...
                          </>
                        ) : (
                          <>
                            <WifiOff className="w-4 h-4 text-neutral-400" />
                            Nenhuma sessão ativa no momento
                          </>
                        )}
                      </div>
                      {status?.aviso && provedorAtivo === selecionado && <p className="text-xs text-neutral-500">{status.aviso}</p>}
                      {provedorAtivo !== selecionado && infoSelecionado.fields.length > 0 && (
                        <p className="text-xs text-neutral-500">Salve as credenciais abaixo para ativar este provedor.</p>
                      )}
                      {status?.erro && provedorAtivo === selecionado && !conectado && (
                        <p className="text-xs text-rose-700">{status.erro}</p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {provedorAtivo !== selecionado ? null : !conectado ? (
                          infoSelecionado.usesQr && (
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => void conectarQr()}
                            className="inline-flex items-center gap-2 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium hover:bg-neutral-800 transition cursor-pointer disabled:opacity-50"
                          >
                            <QrCode className="w-4 h-4" />
                            {status?.situacao === 'aguardando_qr' ? 'Gerar novo QR' : 'Conectar via QR Code'}
                          </button>
                          )
                        ) : (selecionado === 'baileys' || selecionado === 'simulador') && (
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => void desconectar()}
                            className="inline-flex items-center gap-2 rounded-full bg-rose-50 text-rose-700 border border-rose-200 px-4 py-2 text-xs font-medium hover:bg-rose-100 transition cursor-pointer disabled:opacity-50"
                          >
                            <LogOut className="w-4 h-4" />
                            Desconectar sessão
                          </button>
                        )}
                        {provedorAtivo !== selecionado && infoSelecionado.fields.length === 0 && (
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={(e) => void salvarProvedor(e)}
                            className="inline-flex items-center gap-2 rounded-full bg-white border border-black/15 px-4 py-2 text-xs font-medium text-[#1c2026] hover:bg-neutral-50 transition cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Definir como provedor ativo
                          </button>
                        )}
                      </div>
                    </div>

                    {status?.qr_png && !conectado && (
                      <div className="flex flex-col items-center gap-2 rounded-2xl bg-[#faf9f6] border border-black/[0.08] p-4">
                        <img src={status.qr_png} alt="QR Code WhatsApp" className="w-44 h-44 rounded-xl bg-white p-2 border border-black/[0.06]" />
                        <span className="text-[11px] text-neutral-500">Aponte a câmera no WhatsApp</span>
                      </div>
                    )}
                    {!status?.qr_png && status?.qr_texto && !conectado && (
                      <div className="max-w-56 rounded-2xl bg-[#faf9f6] border border-black/[0.08] p-4 text-[11px] text-neutral-600">
                        O gateway mandou o QR só em texto. Abra o QR no painel do gateway, ou instale a biblioteca qrcode no
                        servidor do PautaPro para vê-lo aqui.
                      </div>
                    )}
                    {provedorAtivo === selecionado && (
                      <form onSubmit={(e) => void enviarTeste(e)} className="md:col-span-2 flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-3">
                        <input
                          value={numeroTeste}
                          onChange={(e) => setNumeroTeste(e.target.value)}
                          placeholder="Seu número com DDD (ex.: 11987654321)"
                          className="flex-1 min-w-48 rounded-xl bg-white border border-black/10 px-3.5 py-2 text-xs text-[#1c2026] placeholder:text-neutral-400 focus:outline-none focus:border-[#e07a5f]"
                        />
                        <button
                          type="submit"
                          disabled={ocupado || !numeroTeste.trim()}
                          className="inline-flex items-center gap-2 rounded-full bg-white border border-black/15 px-4 py-2 text-xs font-medium text-[#1c2026] hover:bg-neutral-50 transition cursor-pointer disabled:opacity-50"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          Enviar mensagem de teste
                        </button>
                      </form>
                    )}
                  </div>
                )}

                {infoSelecionado.fields.length > 0 && (
                  <form onSubmit={(e) => void salvarProvedor(e)} className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {infoSelecionado.fields.map((f) => (
                        <label key={f.key} className="block space-y-1.5">
                          <span className="text-xs font-medium text-[#1c2026] flex items-center justify-between">
                            <span>
                              {f.label} {f.required && <span className="text-[#e07a5f]">*</span>}
                            </span>
                            {f.hasSecret && (
                              <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                                Salvo ({f.secretHint})
                              </span>
                            )}
                          </span>
                          <input
                            type={f.secret ? 'password' : 'text'}
                            value={formCampos[f.key] || ''}
                            onChange={(e) => setFormCampos((prev) => ({ ...prev, [f.key]: e.target.value }))}
                            placeholder={f.hasSecret ? 'Deixe em branco para manter o segredo salvo' : f.placeholder}
                            className="w-full rounded-xl bg-white border border-black/10 px-3.5 py-2.5 text-xs text-[#1c2026] placeholder:text-neutral-400 focus:outline-none focus:border-[#e07a5f]"
                          />
                        </label>
                      ))}
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="submit"
                        disabled={ocupado}
                        className="inline-flex items-center gap-2 rounded-full bg-[#1c2026] text-white px-5 py-2.5 text-xs font-medium hover:bg-neutral-800 transition cursor-pointer disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Salvar e ativar {infoSelecionado.label}
                      </button>
                    </div>
                  </form>
                )}

                {webhook && selecionado !== 'simulador' && selecionado !== 'baileys' && (
                  <div className="rounded-2xl bg-white border border-black/[0.06] p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#1c2026]">URL do Webhook do escritório</span>
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void rotacionarWebhook()}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 hover:text-[#1c2026] cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" /> Gerar novo token
                      </button>
                    </div>
                    <p className="text-[11px] text-neutral-500">
                      Informe esta URL no seu provedor (Meta, Evolution, WAHA, Z-API ou UAZAPI) para encaminhar mensagens recebidas.
                      {provedorAtivo === 'meta' && ' Na Meta: painel do app → WhatsApp → Configuração → Webhook; use o mesmo "verify token" salvo acima e assine o campo "messages".'}
                      {provedorAtivo === 'waha' && ' No WAHA: webhooks da sessão com o evento "message" (ou WHATSAPP_HOOK_URL).'}
                    </p>
                    {(provedorAtivo === 'evolution' || provedorAtivo === 'zapi' || provedorAtivo === 'uazapi') && (
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void configurarWebhookNoProvedor()}
                        className="inline-flex items-center gap-2 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium hover:bg-neutral-800 transition cursor-pointer disabled:opacity-50"
                      >
                        <Wifi className="w-3.5 h-3.5" />
                        Cadastrar esta URL no provedor
                      </button>
                    )}
                    <div className="flex items-center gap-2">
                      <code className="flex-1 rounded-xl bg-[#f6f5f2] px-3 py-2 text-[11px] text-neutral-700 overflow-x-auto whitespace-nowrap">
                        {webhook.url}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copiar(webhook.url)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#f6f5f2] hover:bg-neutral-200 px-3 py-2 text-xs font-medium text-[#1c2026] transition cursor-pointer shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copiar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {!embutido && (<>
      {/* Bloco 2: Assistente de IA no WhatsApp */}
      <section className="rounded-3xl bg-white border border-black/[0.07] overflow-hidden shadow-xs">
        <button
          type="button"
          onClick={() => toggleBloco('ia')}
          className="w-full px-6 py-5 flex items-center justify-between gap-4 text-left hover:bg-[#faf9f6] transition cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-[var(--r-sup-3)] text-indigo-700 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#1c2026]">Assistente de IA no WhatsApp</h2>
              <p className="text-xs text-neutral-500">
                Responde dúvidas simples de andamento usando apenas fatos oficiais do DataJud/DJEN e encaminha casos complexos para a equipe.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span
              className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                iaLigada
                  ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                  : 'bg-neutral-100 text-neutral-500 border border-neutral-200'
              }`}
            >
              {iaLigada ? `Ligado · ${iaCfg?.provedor || 'ollama'}` : 'Desligado'}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-neutral-400 transition-transform ${abertos.has('ia') ? 'rotate-180' : ''}`}
            />
          </div>
        </button>

        {abertos.has('ia') && (
          <div className="px-6 pb-6 pt-3 border-t border-black/[0.05] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f6f5f2] px-4 py-3.5">
              <div>
                <div className="text-xs font-semibold text-[#1c2026]">Atendimento automático inicial</div>
                <div className="text-[11px] text-neutral-500">
                  Também é possível pausar a IA individualmente em cada conversa.
                </div>
              </div>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void alternarIa(!iaLigada)}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                  iaLigada
                    ? 'bg-[#1c2026] text-white hover:bg-neutral-800'
                    : 'bg-white border border-black/15 text-[#1c2026] hover:bg-neutral-50'
                }`}
              >
                {iaLigada ? 'Desligar assistente' : 'Ligar assistente'}
              </button>
            </div>

            <form onSubmit={(e) => void salvarIa(e)} className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-[#1c2026]">Motor de IA</span>
                <select
                  value={iaProv}
                  onChange={(e) => {
                    const p = e.target.value;
                    setIaProv(p);
                    setIaModelo(iaProvedores[p]?.modelo_padrao || '');
                  }}
                  className="w-full rounded-xl bg-[#faf9f6] border border-black/10 px-3 py-2.5 text-xs text-[#1c2026] focus:outline-none focus:border-[#e07a5f]"
                >
                  {Object.entries(iaProvedores).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.nome}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-[#1c2026]">Modelo</span>
                <input
                  type="text"
                  value={iaModelo}
                  onChange={(e) => setIaModelo(e.target.value)}
                  placeholder={iaDef?.modelo_padrao || 'Ex.: qwen3:4b'}
                  className="w-full rounded-xl bg-[#faf9f6] border border-black/10 px-3 py-2.5 text-xs text-[#1c2026] focus:outline-none focus:border-[#e07a5f]"
                />
              </label>

              {iaDef?.chave && (
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-[#1c2026]">
                    Chave de API {iaCfg?.chave_fim ? `(salva ••••${iaCfg.chave_fim})` : ''}
                  </span>
                  <input
                    type="password"
                    value={iaChave}
                    onChange={(e) => setIaChave(e.target.value)}
                    placeholder="Cole a nova chave para salvar cifrada"
                    className="w-full rounded-xl bg-[#faf9f6] border border-black/10 px-3 py-2.5 text-xs text-[#1c2026] focus:outline-none focus:border-[#e07a5f]"
                  />
                </label>
              )}

              {iaDef?.nuvem && (
                <label className="md:col-span-3 flex items-start gap-2.5 rounded-2xl bg-amber-50/70 border border-amber-200 px-4 py-3 text-xs text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={iaAceite}
                    onChange={(e) => setIaAceite(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Autorizo o envio de resumos de andamentos (sem CPF/sigilo) para o provedor de IA em nuvem escolhido, conforme LGPD.
                  </span>
                </label>
              )}

              <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void executarTesteIa()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#f6f5f2] hover:bg-neutral-200 px-4 py-2 text-xs font-medium text-[#1c2026] transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#e07a5f]" />
                  Testar resposta com processo fictício
                </button>
                <button
                  type="submit"
                  disabled={ocupado}
                  className="inline-flex items-center gap-2 rounded-full bg-[#1c2026] text-white px-5 py-2 text-xs font-medium hover:bg-neutral-800 transition cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Salvar motor de IA
                </button>
              </div>
            </form>

            {testeIa && (
              <div
                className={`rounded-2xl p-4 text-xs border ${
                  testeIa.ok ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950' : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <div className="font-semibold mb-1">
                  {testeIa.ok ? `Teste concluído${testeIa.ms ? ` em ${testeIa.ms} ms` : ''}` : 'Motor indisponível neste servidor'}
                </div>
                <p className="whitespace-pre-wrap text-[12px] leading-relaxed">
                  {testeIa.texto || testeIa.aviso || testeIa.erro}
                </p>
              </div>
            )}
          </div>
        )}
      </section>
      </>)}
    </div>
  );
}
