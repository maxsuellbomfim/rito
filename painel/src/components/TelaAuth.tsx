// Entrada do painel. Só "Entrar": escritório novo não se cria aqui (quem chega depois é convidado pela Equipe).
// Instalação nova, sem nenhum escritório no banco: abre o passo a passo da primeira conta (escritório → você →
// acesso → quem fez o Rito → revisar). O servidor só aceita esse cadastro enquanto não existe escritório.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Building2, CalendarClock, Check, ExternalLink, KeyRound, MessageCircle, ShieldCheck, UserRound, Users } from 'lucide-react';
import { authApi, ErroApi, type SessaoRito } from '../lib/api';
import { CONTRIBUIDORES, linkSeguir } from '../lib/pedagio';

interface Props {
  onAutenticado: (sessao: SessaoRito) => void;
}

export function TelaAuth({ onAutenticado }: Props) {
  const [estado, setEstado] = useState<{ primeira_conta: boolean } | null>(null);
  useEffect(() => {
    authApi.estado().then(setEstado).catch(() => setEstado({ primeira_conta: false }));
  }, []);

  return (
    <div className="k-auth sl-palco k-pagina">
      {/* foto: colunata em preto e branco (Pexels 21263262, a mesma da landing; ver landing/CREDITOS.md) */}
      <img className="k-auth-foto" src="/entrada-colunas.webp" alt="" />
      <div className="k-auth-veu" />
      {estado && (estado.primeira_conta ? <PrimeiraConta onAutenticado={onAutenticado} /> : <Entrar onAutenticado={onAutenticado} />)}
    </div>
  );
}

// ---------- entrar ----------
function Entrar({ onAutenticado }: Props) {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setCarregando(true);
    try {
      onAutenticado(await authApi.entrar(email, senha));
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não deu para entrar. Tente de novo.');
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div className="k-auth-palco">
      <Lateral>
        <h1>O escritório em ordem,<br />sem perder <em>um prazo</em>.</h1>
        <ul className="k-auth-pontos">
          <li><CalendarClock className="w-4 h-4" strokeWidth={1.8} /><span><b>Radar</b>prazos e intimações do dia</span></li>
          <li><MessageCircle className="w-4 h-4" strokeWidth={1.8} /><span><b>WhatsApp</b>um número por equipe</span></li>
          <li><ShieldCheck className="w-4 h-4" strokeWidth={1.8} /><span><b>Cargos</b>cada um vê o que precisa</span></li>
        </ul>
      </Lateral>
      <form onSubmit={enviar} className="k-auth-form k-auth-cartao">
        <h2>Entrar</h2>
        <label className="k-campo">
          <span>E-mail</span>
          <input className="k-input" type="email" required autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="k-campo">
          <span>Senha</span>
          <input className="k-input" type="password" required autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
        </label>
        {erro && <div role="alert" className="k-auth-erro">{erro}</div>}
        <button type="submit" disabled={carregando} className="k-botao k-botao-escuro k-auth-principal">
          {carregando ? 'Entrando…' : 'Entrar'}
          {!carregando && <ArrowRight className="w-4 h-4" />}
        </button>
        <p className="k-auth-nota">Não tem acesso? Peça ao responsável do escritório para adicionar você em Equipe.</p>
      </form>
    </div>
  );
}

// ---------- primeira conta (passo a passo) ----------
type Passo = 'escritorio' | 'voce' | 'acesso' | 'comunidade' | 'revisar';
const SEGUIDOS = 'rito-pedagio-seguidos';

function PrimeiraConta({ onAutenticado }: Props) {
  const passos = useMemo(() => {
    const todos: Array<{ id: Passo; titulo: string; icone: typeof Building2 }> = [
      { id: 'escritorio', titulo: 'Escritório', icone: Building2 },
      { id: 'voce', titulo: 'Você', icone: UserRound },
      { id: 'acesso', titulo: 'Acesso', icone: KeyRound },
      { id: 'comunidade', titulo: 'Quem fez o Rito', icone: Users },
      { id: 'revisar', titulo: 'Revisar', icone: Check },
    ];
    return CONTRIBUIDORES.length ? todos : todos.filter((p) => p.id !== 'comunidade');
  }, []);
  const [i, setI] = useState(0);
  const passo = passos[i].id;

  const [escritorio, setEscritorio] = useState('');
  const [nome, setNome] = useState('');
  const [oab, setOab] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const exigeCodigo = import.meta.env.BASE_URL === '/admin/';
  const [senha2, setSenha2] = useState('');
  const [seguidos, setSeguidos] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(SEGUIDOS) || '[]'); } catch { return []; }
  });
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const problemaSenha =
    senha.length < 8 ? 'Pelo menos 8 caracteres.'
      : !/[A-Za-zÀ-ÿ]/.test(senha) || !/\d/.test(senha) ? 'Use letras e números.'
        : senha2 && senha !== senha2 ? 'As senhas não são iguais.'
          : null;

  const pode: Record<Passo, boolean> = {
    escritorio: escritorio.trim().length >= 2,
    voce: nome.trim().length >= 2,
    acesso: (!exigeCodigo || /^[a-f0-9]{32}$/.test(codigo.trim())) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && !problemaSenha && senha === senha2,
    comunidade: CONTRIBUIDORES.every((c) => seguidos.includes(c.x.toLowerCase())),
    revisar: true,
  };

  function seguir(x: string) {
    window.open(linkSeguir(x), '_blank', 'noopener,noreferrer');
    const novo = [...new Set([...seguidos, x.toLowerCase()])];
    setSeguidos(novo);
    localStorage.setItem(SEGUIDOS, JSON.stringify(novo));
  }

  async function avancar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!pode[passo]) return;
    if (passo !== 'revisar') { setI(i + 1); return; }
    setCarregando(true);
    try {
      const sessao = await authApi.cadastro({ setup_token: codigo.trim() || undefined, escritorio: escritorio.trim(), nome: nome.trim(), email: email.trim(), senha, oab: oab.trim() || undefined });
      localStorage.removeItem(SEGUIDOS);
      onAutenticado(sessao);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não deu para criar a conta. Tente de novo.');
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div className="k-auth-palco">
      <Lateral>
        <h1>Vamos montar o<br /><em>seu escritório</em>.</h1>
        <ol className="k-auth-passos">
          {passos.map((p, n) => {
            const I = p.icone;
            return (
              <li key={p.id} data-estado={n < i ? 'feito' : n === i ? 'agora' : 'depois'}>
                <span className="k-auth-passo-icone">{n < i ? <Check className="w-3.5 h-3.5" strokeWidth={2.2} /> : <I className="w-3.5 h-3.5" strokeWidth={1.8} />}</span>
                {p.titulo}
              </li>
            );
          })}
        </ol>
      </Lateral>

      <form onSubmit={avancar} className="k-auth-form k-auth-cartao" data-largo>
        <div className="k-auth-contagem">Passo {i + 1} de {passos.length}</div>

        {passo === 'escritorio' && (
          <>
            <h2>Como se chama o escritório?</h2>
            <label className="k-campo">
              <span>Nome do escritório</span>
              <input className="k-input" required autoFocus maxLength={120} value={escritorio} onChange={(e) => setEscritorio(e.target.value)} />
            </label>
          </>
        )}

        {passo === 'voce' && (
          <>
            <h2>Quem é o responsável?</h2>
            <label className="k-campo">
              <span>Seu nome</span>
              <input className="k-input" required autoFocus autoComplete="name" maxLength={120} value={nome} onChange={(e) => setNome(e.target.value)} />
            </label>
            <label className="k-campo">
              <span>OAB (se tiver)</span>
              <input className="k-input" maxLength={20} value={oab} onChange={(e) => setOab(e.target.value)} />
            </label>
          </>
        )}

        {passo === 'acesso' && (
          <>
            <h2>Seu acesso</h2>
                {exigeCodigo && <label className="k-campo">
                  <span>Código de instalação</span>
                  <input className="k-input" type="password" required autoComplete="off" maxLength={64}
                    placeholder="Código do Supabase" value={codigo} onChange={(e) => setCodigo(e.target.value)} />
                </label>}
            <label className="k-campo">
              <span>E-mail</span>
              <input className="k-input" type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="k-campo">
              <span>Senha</span>
              <input className="k-input" type="password" required autoComplete="new-password" maxLength={200} value={senha} onChange={(e) => setSenha(e.target.value)} />
            </label>
            <label className="k-campo">
              <span>Repita a senha</span>
              <input className="k-input" type="password" required autoComplete="new-password" maxLength={200} value={senha2} onChange={(e) => setSenha2(e.target.value)} />
            </label>
            <div className="k-auth-regras">
              <Regra ok={senha.length >= 8}>8 caracteres ou mais</Regra>
              <Regra ok={/[A-Za-zÀ-ÿ]/.test(senha) && /\d/.test(senha)}>letras e números</Regra>
              <Regra ok={!!senha2 && senha === senha2}>as duas iguais</Regra>
            </div>
          </>
        )}

        {passo === 'comunidade' && (
          <>
            <h2>Quem fez o Rito</h2>
            <p className="k-auth-texto-p">O Rito nasceu de um desafio no X e foi construído por essa turma. Siga cada um para continuar.</p>
            <div className="k-auth-pessoas">
              {CONTRIBUIDORES.map((c) => {
                const ok = seguidos.includes(c.x.toLowerCase());
                return (
                  <div key={c.x} className="k-auth-pessoa" data-ok={ok || undefined}>
                    <span className="k-auth-avatar">{(c.nome || c.x).replace(/^_+/, '').slice(0, 2).toUpperCase()}</span>
                    <div className="min-w-0 flex-1">
                      <div className="k-auth-pessoa-nome">{c.nome || `@${c.x}`}</div>
                      <div className="k-auth-pessoa-sub">{c.nome ? `@${c.x}` : 'no X'}{c.papel ? ` · ${c.papel}` : ''}</div>
                    </div>
                    <button type="button" className={`k-botao ${ok ? '' : 'k-botao-escuro'}`} onClick={() => seguir(c.x)}>
                      {ok ? <><Check className="w-4 h-4" />Seguindo</> : <>Seguir no X<ExternalLink className="w-3.5 h-3.5" /></>}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="k-auth-contagem">{CONTRIBUIDORES.filter((c) => seguidos.includes(c.x.toLowerCase())).length} de {CONTRIBUIDORES.length}</div>
          </>
        )}

        {passo === 'revisar' && (
          <>
            <h2>Tudo certo?</h2>
            <dl className="k-auth-resumo">
              <div><dt>Escritório</dt><dd>{escritorio}</dd><button type="button" onClick={() => setI(0)}>Mudar</button></div>
              <div><dt>Responsável</dt><dd>{nome}{oab ? ` · OAB ${oab}` : ''}</dd><button type="button" onClick={() => setI(1)}>Mudar</button></div>
              <div><dt>E-mail</dt><dd>{email}</dd><button type="button" onClick={() => setI(2)}>Mudar</button></div>
            </dl>
            <p className="k-auth-nota">Você entra como responsável. Depois, em Equipe, adiciona as pessoas e dá um cargo a cada uma.</p>
          </>
        )}

        {erro && <div role="alert" className="k-auth-erro">{erro}</div>}

        <div className="k-auth-acoes">
          {i > 0 && (
            <button type="button" className="k-botao" onClick={() => { setErro(null); setI(i - 1); }}>
              <ArrowLeft className="w-4 h-4" />Voltar
            </button>
          )}
          <button type="submit" disabled={!pode[passo] || carregando} className="k-botao k-botao-escuro k-auth-principal">
            {passo === 'revisar' ? (carregando ? 'Criando…' : 'Criar escritório') : 'Continuar'}
            {!carregando && <ArrowRight className="w-4 h-4" />}
          </button>
        </div>
      </form>
    </div>
  );
}

function Lateral({ children }: { children: ReactNode }) {
  return (
    <section className="k-auth-texto">
      <div className="k-auth-marca">
        <img src="/favicon.svg" alt="" className="w-10 h-10 rounded-xl" />
        <span>Rito</span>
      </div>
      {children}
    </section>
  );
}

function Regra({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className="k-auth-regra" data-ok={ok || undefined}><Check className="w-3 h-3" strokeWidth={2.4} />{children}</span>;
}
