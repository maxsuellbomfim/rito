import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Copy, Plus, Shield, UserCheck, UserX, X } from 'lucide-react';
import { cargosApi, equipeApi, ErroApi, type Cargo, type MembroEquipe } from '../lib/api';
import { iniciais, tomAvatar } from '../lib/format';

import { Botao, Busca, Paginado } from '../ui/kit';
export function PaginaEquipe({ alvoAcoes, alvoMeio }: { alvoAcoes?: HTMLElement | null; alvoMeio?: HTMLElement | null } = {}) {
  const [busca, setBusca] = useState('');
  const campoBusca = <Busca valor={busca} onChange={setBusca} placeholder="Nome, e-mail, papel ou OAB" />;
  const acoes = (n: ReactNode) => (alvoAcoes ? createPortal(n, alvoAcoes) : <div className="flex justify-end gap-2">{n}</div>);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [modalNovo, setModalNovo] = useState(false);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [papel, setPapel] = useState<'advogado' | 'estagiario' | 'secretaria'>('advogado');
  const [oab, setOab] = useState('');
  const [erroModal, setErroModal] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [criadoRecente, setCriadoRecente] = useState<{ nome: string; email: string; senha: string } | null>(null);
  const [copiado, setCopiado] = useState(false);

  const [cargos, setCargos] = useState<Cargo[]>([]);
  useEffect(() => { cargosApi.listar().then((r) => setCargos(r.cargos)).catch(() => setCargos([])); }, []);
  async function darCargo(m: MembroEquipe, valor: string) {
    setErro(null);
    try {
      await cargosApi.atribuir(m.id, valor ? Number(valor) : null);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível mudar o cargo.');
    }
  }

  async function carregar() {
    setErro(null);
    try {
      const r = await equipeApi.listar();
      setEquipe(r.equipe);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar a equipe.');
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  async function adicionarMembro(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErroModal(null);
    setErro(null);
    try {
      const res = await equipeApi.criar({
        nome,
        email,
        papel,
        oab: oab.trim() || undefined,
      });
      setCriadoRecente({ nome: res.usuario.nome, email: res.usuario.email, senha: res.senha_provisoria });
      setCopiado(false);
      setModalNovo(false);
      setNome('');
      setEmail('');
      setOab('');
      await carregar();
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao adicionar integrante.');
    } finally {
      setSalvando(false);
    }
  }

  async function alternarAtivo(m: MembroEquipe) {
    try {
      await equipeApi.atualizar(m.id, { ativo: !m.ativo });
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao atualizar acesso.');
    }
  }

  async function alternarEscopo(m: MembroEquipe) {
    try {
      await equipeApi.atualizar(m.id, {
        acesso_processos: m.acesso_processos === 'todos' ? 'selecionados' : 'todos',
      });
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao alterar permissão de processos.');
    }
  }

  return (
    <div className="space-y-5">
      {alvoMeio ? createPortal(campoBusca, alvoMeio) : <div className="k-barra">{campoBusca}</div>}
      {acoes(
        <Botao escuro icone={Plus} onClick={() => { setErroModal(null); setModalNovo(true); }}>Adicionar integrante</Botao>,
      )}

      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {criadoRecente && (
        <div className="card-superficie rounded-[24px] p-5 bg-[#dff2ea]/60 border-[#bde3d3] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#174f3d]">
              Conta criada para {criadoRecente.nome} — copie a senha provisória agora (ela não aparece de novo)
            </span>
            <button type="button" onClick={() => setCriadoRecente(null)} className="cursor-pointer">
              <X className="w-4 h-4 text-[#174f3d]" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="bg-white px-3 py-1.5 rounded-xl font-mono border border-black/[0.06]">
              {criadoRecente.email} · <strong>{criadoRecente.senha}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(
                  `Acesso ao painel de Maxsuell Bomfim Advocacia\nE-mail: ${criadoRecente.email}\nSenha provisória: ${criadoRecente.senha}`,
                );
                setCopiado(true);
              }}
              className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] text-white px-3 py-1.5 font-medium cursor-pointer"
            >
              {copiado ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiado ? 'Copiado!' : 'Copiar acesso'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Paginado itens={equipe.filter((m) => !busca.trim() || `${m.nome} ${m.email} ${m.papel_rotulo} ${m.oab ?? ''}`.toLowerCase().includes(busca.trim().toLowerCase()))} rotulo="pessoas" reiniciarCom={busca}>{(visEquipe) => visEquipe.map((m) => (
          <div
            key={m.id}
            className={`card-superficie rounded-[24px] p-5 flex flex-col justify-between gap-4 ${
              !m.ativo ? 'opacity-60' : ''
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`w-11 h-11 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${tomAvatar(m.nome)}`}
              >
                {iniciais(m.nome)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-sm text-[#1c2026] truncate">{m.nome}</div>
                <div className="text-xs text-neutral-500 truncate">{m.email}</div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {m.cargo_nome ? (
                    <span className="k-cargo-pilula" style={{ ['--cor' as string]: m.cargo_cor || '#3f3f46' }}>{m.cargo_nome}</span>
                  ) : (
                    <span className="rounded-full bg-[#f3f1ec] px-2.5 py-0.5 text-[10px] font-semibold text-[#1c2026]">
                      {m.papel_rotulo}
                    </span>
                  )}
                  {m.oab && (
                    <span className="rounded-full bg-[var(--r-sup-3)] text-[var(--r-tinta)] px-2 py-0.5 text-[10px] font-semibold">
                      OAB {m.oab}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {m.papel !== 'dono' && (
              <label className="k-cargo-escolha">
                <span>Cargo</span>
                <select
                  aria-label={`Cargo de ${m.nome}`}
                  className="k-select k-select-mini"
                  value={m.cargo_id ?? ''}
                  onChange={(e) => void darCargo(m, e.target.value)}
                >
                  <option value="">Sem cargo (vale o papel)</option>
                  {cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </label>
            )}

            <div className="pt-3 border-t border-black/[0.06] flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1 text-neutral-500">
                <Shield className="w-3.5 h-3.5" />
                {m.papel === 'secretaria'
                  ? 'Sem conteúdo jurídico'
                  : m.acesso_processos === 'todos'
                    ? 'Vê todos processos'
                    : 'Só selecionados'}
              </span>
              {m.papel !== 'dono' && (
                <div className="flex items-center gap-1.5">
                  {(m.papel === 'advogado' || m.papel === 'estagiario') && (
                    <button
                      type="button"
                      onClick={() => void alternarEscopo(m)}
                      className="rounded-full border border-black/10 px-2.5 py-1 text-[11px] font-medium hover:border-[#1c2026] cursor-pointer"
                    >
                      {m.acesso_processos === 'todos' ? 'Restringir' : 'Liberar todos'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void alternarAtivo(m)}
                    title={m.ativo ? 'Desativar conta' : 'Reativar conta'}
                    className="p-1.5 rounded-full border border-black/10 text-neutral-500 hover:text-neutral-400 cursor-pointer"
                  >
                    {m.ativo ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}</Paginado>
      </div>

      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Novo integrante da equipe</h3>
              <button type="button" onClick={() => setModalNovo(false)} className="p-1 rounded-full hover:bg-neutral-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={adicionarMembro} className="space-y-3.5">
              {erroModal && (
                <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {erroModal}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Nome</label>
                <input
                  required
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Nome completo"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">E-mail</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="pessoa@escritorio.test"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Papel</label>
                  <select
                    value={papel}
                    onChange={(e) => setPapel(e.target.value as 'advogado' | 'estagiario' | 'secretaria')}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="advogado">Advogado(a)</option>
                    <option value="estagiario">Estagiário(a)</option>
                    <option value="secretaria">Secretaria</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">OAB (opcional)</label>
                  <input
                    value={oab}
                    onChange={(e) => setOab(e.target.value)}
                    placeholder="000000/UF"
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalNovo(false)}
                  className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="rounded-full bg-[#e07a5f] text-white px-5 py-2 text-xs font-medium cursor-pointer"
                >
                  {salvando ? 'Criando...' : 'Criar acesso'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
