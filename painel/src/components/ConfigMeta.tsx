// Configurações > Meta: app da Meta do escritório para o Direct do Instagram (na caixa da equipe), o Lead Ads (vira
// lead) e o resultado das campanhas. Só o responsável configura; token e App Secret ficam cifrados e não voltam.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, Copy, Download, Instagram, Loader2, Megaphone, PlugZap, ShieldCheck } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import { metaApi, type ConfigMeta } from '../lib/api-meta';

const CLASSE_INPUT = 'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm';
const BOTAO = 'inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-default';
const PRIMARIO = `${BOTAO} bg-[#e07a5f] hover:bg-[#c46247] text-white`;
const SECUNDARIO = `${BOTAO} bg-white border border-black/[0.08] hover:border-[#e07a5f] text-[#1c2026]`;
const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

function Copiavel({ rotulo, valor }: { rotulo: string; valor: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="space-y-1">
      <span className="block text-[11px] font-medium text-neutral-500">{rotulo}</span>
      <div className="flex items-center gap-2">
        <code className="flex-1 truncate rounded-xl border border-black/[0.06] bg-white px-3 py-1.5 font-mono text-[11px]">{valor}</code>
        <button type="button" onClick={() => void navigator.clipboard.writeText(valor).then(() => setOk(true))} className={SECUNDARIO}>
          {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {ok ? 'Copiado' : 'Copiar'}
        </button>
      </div>
    </div>
  );
}

function Chave({ rotulo, descricao, valor, onMudar }: { rotulo: string; descricao: ReactNode; valor: boolean; onMudar: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-black/[0.06] bg-white p-3">
      <input type="checkbox" checked={valor} onChange={(e) => onMudar(e.target.checked)} className="mt-0.5 accent-[#e07a5f]" />
      <span>
        <span className="block text-sm text-[#1c2026]">{rotulo}</span>
        <span className="block text-[11px] text-neutral-500">{descricao}</span>
      </span>
    </label>
  );
}

export function ConfigMeta({ sessao }: { sessao: SessaoRito }) {
  const dono = sessao.usuario.papel === 'dono';
  const [cfg, setCfg] = useState<ConfigMeta | null>(null);
  const [token, setToken] = useState('');
  const [segredo, setSegredo] = useState('');
  const [pagina, setPagina] = useState('');
  const [anuncios, setAnuncios] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [teste, setTeste] = useState<Awaited<ReturnType<typeof metaApi.testar>> | null>(null);

  useEffect(() => {
    metaApi.ler().then((c) => { setCfg(c); setPagina(c.pagina_id || ''); setAnuncios(c.conta_anuncios_id || ''); })
      .catch((e) => setErro(mensagem(e, 'Não foi possível ler a configuração da Meta.')));
  }, []);

  async function acao<T>(nome: string, fn: () => Promise<T>, padrao: string): Promise<T | null> {
    setOcupado(nome);
    setErro(null);
    setAviso(null);
    try { return await fn(); } catch (e) { setErro(mensagem(e, padrao)); return null; } finally { setOcupado(null); }
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const c = await acao('salvar', () => metaApi.salvar({
      ...(token.trim() ? { token: token.trim() } : {}), ...(segredo.trim() ? { app_secret: segredo.trim() } : {}),
      pagina_id: pagina.trim(), conta_anuncios_id: anuncios.trim(),
    }), 'Não foi possível salvar.');
    if (c) { setCfg(c); setToken(''); setSegredo(''); setAviso('Salvo. Agora clique em "Testar conexão".'); }
  }
  async function alternar(campo: 'instagram_ligado' | 'leads_ligado' | 'lead_whatsapp', v: boolean) {
    const c = await acao('chave', () => metaApi.salvar({ [campo]: v }), 'Não foi possível salvar.');
    if (c) setCfg(c);
  }

  if (!dono) {
    return <p className="text-xs text-neutral-500">Só o responsável pelo escritório configura a integração com a Meta.</p>;
  }

  return (
    <div className="space-y-4">
      <section className="card-superficie space-y-4 rounded-[26px] p-6">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><PlugZap className="h-4 w-4 text-[#e07a5f]" /> App da Meta do escritório</h2>
          <p className="mt-0.5 max-w-2xl text-xs text-neutral-500">
            Um app só para o Direct do Instagram, o Lead Ads e o resultado das campanhas. Crie em developers.facebook.com (tipo Empresa), ligue a
            página do Facebook à conta profissional do Instagram e gere um token de usuário do sistema com as permissões
            <code className="mx-1">pages_show_list</code>, <code className="mr-1">pages_manage_metadata</code>, <code className="mr-1">pages_read_engagement</code>,
            <code className="mr-1">pages_messaging</code>, <code className="mr-1">instagram_basic</code>, <code className="mr-1">instagram_manage_messages</code>,
            <code className="mr-1">leads_retrieval</code> e <code>ads_read</code>. O token e o App Secret ficam cifrados e não voltam para a tela.
          </p>
        </div>

        {erro && <p className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-xs text-red-800">{erro}</p>}
        {aviso && <p className="rounded-2xl bg-[#dff2ea] px-3.5 py-2.5 text-xs text-[#174f3d]">{aviso}</p>}

        <form onSubmit={(e) => void salvar(e)} className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1">
            <span className="block text-xs font-medium text-neutral-600">Token de acesso {cfg?.tem_token && '(vazio = manter o guardado)'}</span>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" className={CLASSE_INPUT} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-neutral-600">App Secret {cfg?.tem_app_secret && '(vazio = manter)'}</span>
            <input type="password" value={segredo} onChange={(e) => setSegredo(e.target.value)} autoComplete="off" className={CLASSE_INPUT} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-neutral-600">ID da página do Facebook</span>
            <input value={pagina} onChange={(e) => setPagina(e.target.value)} inputMode="numeric" placeholder="ex.: 100012345678901" className={CLASSE_INPUT} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-neutral-600">Conta de anúncios (opcional, para o resultado das campanhas)</span>
            <input value={anuncios} onChange={(e) => setAnuncios(e.target.value)} placeholder="act_123456789" className={CLASSE_INPUT} />
          </label>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <button type="submit" disabled={!!ocupado} className={PRIMARIO}>{ocupado === 'salvar' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />} Salvar</button>
            <button type="button" disabled={!!ocupado || !cfg?.tem_token} onClick={() => void acao('testar', metaApi.testar, 'Falha ao testar.').then((r) => { if (r) { setTeste(r); void metaApi.ler().then(setCfg); } })} className={SECUNDARIO}>
              {ocupado === 'testar' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />} Testar conexão
            </button>
            <button type="button" disabled={!!ocupado || !cfg?.configurado} onClick={() => void acao('assinar', metaApi.assinar, 'Falha ao assinar a página.').then((r) => r && setAviso(r.aviso))} className={SECUNDARIO}>
              Assinar a página no app
            </button>
          </div>
        </form>

        {teste && (
          <div className="space-y-1 rounded-2xl bg-[#faf9f7] p-3.5 text-xs text-neutral-700">
            <p>Token: {teste.token ? <b>{teste.token}</b> : '—'}</p>
            <p>Página: {teste.pagina ? <b>{teste.pagina}</b> : '—'}</p>
            <p>Instagram: {teste.instagram ? <b>@{teste.instagram.usuario}</b> : '—'}</p>
            <p>Conta de anúncios: {teste.anuncios ? <b>{teste.anuncios}</b> : '—'}</p>
            {teste.erros.map((x, i) => <p key={i} className="text-red-700">{x}</p>)}
          </div>
        )}
      </section>

      {cfg?.verify_token && (
        <section className="card-superficie space-y-3 rounded-[26px] p-6">
          <h2 className="text-base font-semibold text-[#1c2026]">Webhook (avisos da Meta em tempo real)</h2>
          {cfg.webhook_url ? (
            <>
              <p className="max-w-2xl text-xs text-neutral-500">
                No painel do app da Meta, em Webhooks, cadastre esta URL e o verify token nos objetos <b>Page</b> (campo <code>leadgen</code>) e
                <b> Instagram</b> (campo <code>messages</code>). Depois clique em "Assinar a página no app".
              </p>
              <Copiavel rotulo="URL de callback" valor={cfg.webhook_url} />
              <Copiavel rotulo="Verify token" valor={cfg.verify_token} />
            </>
          ) : (
            <p className="max-w-2xl text-xs text-[#8a5a00]">
              Este servidor não tem endereço público configurado, então a Meta não consegue avisar o PautaPro. O Lead Ads funciona pelo botão
              "Buscar leads agora"; o Direct do Instagram precisa do endereço público com HTTPS.
            </p>
          )}
        </section>
      )}

      {cfg?.configurado && (
        <section className="card-superficie space-y-3 rounded-[26px] p-6">
          <h2 className="text-base font-semibold text-[#1c2026]">O que a integração faz</h2>
          <div className="grid gap-2 md:grid-cols-3">
            <Chave rotulo="Direct do Instagram na caixa da equipe" valor={cfg.instagram_ligado} onMudar={(v) => void alternar('instagram_ligado', v)}
              descricao={<><Instagram className="mr-1 inline h-3 w-3" />{cfg.instagram_usuario ? `@${cfg.instagram_usuario}` : 'conta ligada à página'}. Resposta só em texto, até 24 h depois da última mensagem.</>} />
            <Chave rotulo="Lead Ads vira lead" valor={cfg.leads_ligado} onMudar={(v) => void alternar('leads_ligado', v)}
              descricao={<><Megaphone className="mr-1 inline h-3 w-3" />Formulários dos anúncios entram em Clientes › Leads, com a campanha.</>} />
            <Chave rotulo="Mensagem informativa no WhatsApp para o lead" valor={cfg.lead_whatsapp} onMudar={(v) => void alternar('lead_whatsapp', v)}
              descricao="Só confirma que o contato chegou e que a equipe vai responder (sem promessa nem preço, Provimento 205/2021)." />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={!!ocupado} onClick={() => void acao('leads', metaApi.buscarLeads, 'Falha ao buscar os leads.').then((r) => r && setAviso(`${r.novos} lead(s) novo(s) em ${r.formularios} formulário(s)${r.ja_tinha ? ` · ${r.ja_tinha} já estavam no PautaPro` : ''}.`))} className={SECUNDARIO}>
              {ocupado === 'leads' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Buscar leads agora
            </button>
            {cfg.leads_buscados_em && <span className="text-[11px] text-neutral-500">Última busca: {new Date(cfg.leads_buscados_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>}
          </div>
        </section>
      )}
    </div>
  );
}
