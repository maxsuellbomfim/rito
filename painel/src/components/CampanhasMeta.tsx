// Resultado das campanhas da Meta (Clientes > Campanhas): gasto e leads da conta de anúncios cruzados com os leads do
// sistema daquela campanha e quantos viraram cliente (e com processo). Só leitura; só o responsável vê.
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { metaApi } from '../lib/api-meta';

const moeda = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const num = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR'));

export function CampanhasMeta() {
  const [dias, setDias] = useState(30);
  const [dados, setDados] = useState<Awaited<ReturnType<typeof metaApi.campanhas>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setDados(null);
    setErro(null);
    metaApi.campanhas(dias).then(setDados).catch((e) => setErro(e instanceof ErroApi ? e.message : 'Não foi possível ler as campanhas.'));
  }, [dias]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[13px] k-suave">Período</span>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="k-select">
          {[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>Últimos {d} dias</option>)}
        </select>
      </div>
      {erro && <p className="text-xs text-red-700">{erro}</p>}
      {!dados && !erro && <p className="flex items-center gap-1.5 text-xs text-neutral-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando…</p>}
      {dados && (
        <>
          {dados.aviso && <p className="text-[11px] text-[#8a5a00]">{dados.aviso}</p>}
          <div className="grid sm:grid-cols-4 border-y border-[var(--sl-linha)] divide-x divide-[var(--sl-linha)]">
            {[
              ['Gasto', moeda(dados.total.gasto)], ['Leads no sistema', num(dados.total.leads_rito)],
              ['Viraram cliente', num(dados.total.clientes)],
              ['Custo por cliente', dados.total.gasto != null && dados.total.clientes ? moeda(Math.round((dados.total.gasto / dados.total.clientes) * 100) / 100) : '—'],
            ].map(([r, v]) => (
              <div key={r} className="px-4 py-3 first:pl-1"><p className="text-[12px] text-neutral-500">{r}</p><p className="text-[22px] tracking-tight tabular-nums text-[#1c2026]">{v}</p></div>
            ))}
          </div>
          {dados.campanhas.length === 0 ? (
            <p className="text-xs text-neutral-500">Nenhuma campanha no período.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-[11px] text-neutral-500">
                  <tr>{['Campanha', 'Gasto', 'Cliques', 'Leads (Meta)', 'Leads no sistema', 'Clientes', 'Com processo', 'Custo/lead', 'Custo/cliente'].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {dados.campanhas.map((c) => (
                    <tr key={c.campanha_id || 'sem'} className="tabular-nums">
                      <td className="px-2 py-2 font-medium text-[#1c2026]">{c.campanha_nome}</td>
                      <td className="px-2 py-2">{moeda(c.gasto)}</td>
                      <td className="px-2 py-2">{num(c.cliques)}</td>
                      <td className="px-2 py-2">{num(c.leads_meta)}</td>
                      <td className="px-2 py-2">{c.leads_rito}</td>
                      <td className="px-2 py-2">{c.clientes}</td>
                      <td className="px-2 py-2">{c.com_processo}</td>
                      <td className="px-2 py-2">{moeda(c.custo_por_lead)}</td>
                      <td className="px-2 py-2 font-semibold">{moeda(c.custo_por_cliente)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[10px] text-neutral-400">Período {dados.periodo.desde} a {dados.periodo.ate}. Os números da Meta são atualizados a cada 10 minutos.</p>
        </>
      )}
    </section>
  );
}
