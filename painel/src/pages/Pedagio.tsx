// Pedágio: a turma que construiu o Rito, com o link para seguir cada um no X (lista em lib/pedagio.ts).
import { useState } from 'react';
import { ArrowUpRight, Check, ExternalLink } from 'lucide-react';
import { AUTOR_X, CONTRIBUIDORES, linkSeguir } from '../lib/pedagio';
import { Grupo, Pagina, Topo } from '../ui/kit';

const CHAVE = 'rito-pedagio-seguidos';

export function PaginaPedagio() {
  const [seguidos, setSeguidos] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(CHAVE) || '[]'); } catch { return []; }
  });

  function seguir(x: string) {
    window.open(linkSeguir(x), '_blank', 'noopener,noreferrer');
    const novo = [...new Set([...seguidos, x.toLowerCase()])];
    setSeguidos(novo);
    localStorage.setItem(CHAVE, JSON.stringify(novo));
  }

  const total = CONTRIBUIDORES.length;
  const feitos = CONTRIBUIDORES.filter((c) => seguidos.includes(c.x.toLowerCase())).length;

  return (
    <Pagina>
      <Topo titulo="Pedágio" />
      <section className="k-pedagio-capa">
        <img src="/entrada-colunas.webp" alt="" />
        <div className="k-pedagio-capa-texto">
          <span className="k-pedagio-selo">Pedágio</span>
          <h2>O Rito é <em>de graça</em>.<br />O pedágio é seguir quem fez.</h2>
          <p>
            Ninguém pagou por este sistema, e ninguém vai pagar. Ele nasceu de um desafio lançado no X: em 48 horas,
            gente de fora abriu issue, mandou PR, achou falha e consertou. Esses {total} botaram a mão na massa de verdade.
            O mínimo que dá para fazer é um follow.
          </p>
        </div>
        <div className="k-pedagio-placar" data-pago={feitos === total || undefined}>
          <div className="k-pedagio-placar-num"><b>{feitos}</b>/{total}</div>
          <div className="k-pedagio-barra"><span style={{ width: `${(feitos / total) * 100}%` }} /></div>
          <div className="k-pedagio-placar-texto">{feitos === total ? 'Pedágio pago. Valeu!' : feitos ? `Faltam ${total - feitos}` : 'Ninguém seguido ainda'}</div>
        </div>
      </section>
      <Grupo titulo="Quem fez o Rito">
        <ul className="k-pedagio-grade">
          {CONTRIBUIDORES.map((c) => {
            const ok = seguidos.includes(c.x.toLowerCase());
            return (
              <li key={c.x} className="k-pedagio-pessoa" data-ok={ok || undefined}>
                <span className="k-pedagio-avatar">{(c.nome || c.x).replace(/^_+/, '').slice(0, 2).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <div className="k-pedagio-nome">{c.nome || `@${c.x}`}</div>
                  {(c.nome || c.papel) && <div className="k-pedagio-sub">{c.nome ? `@${c.x}` : ''}{c.nome && c.papel ? ' · ' : ''}{c.papel}</div>}
                </div>
                <button type="button" className={`k-botao ${ok ? '' : 'k-botao-escuro'}`} onClick={() => seguir(c.x)}>
                  {ok ? <><Check className="w-4 h-4" />Seguindo</> : <>Seguir<ExternalLink className="w-3.5 h-3.5" /></>}
                </button>
              </li>
            );
          })}
        </ul>
      </Grupo>
      {AUTOR_X && (
        <section className="k-pedagio-autor">
          <div>
            <h2>Quer mais projetos como esse?</h2>
            <p>Sistemas abertos, feitos em público e de graça. Me siga no X para ver o próximo nascer.</p>
          </div>
          <a className="k-botao k-botao-escuro" href={linkSeguir(AUTOR_X)} target="_blank" rel="noopener noreferrer">
            Seguir @{AUTOR_X}<ArrowUpRight className="w-4 h-4" />
          </a>
        </section>
      )}
    </Pagina>
  );
}
