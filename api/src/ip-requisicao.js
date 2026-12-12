// Em funções da Vercel o socket pode já ter sido liberado após ler o corpo.
// A configuração do adaptador pode ser definida depois da importação do módulo.
export function ipDe(req, env = process.env) {
  const vercel = env.VERCEL === '1';
  const proxies = vercel ? 1 : Math.max(0, Number(env.TRUST_PROXY) || 0);
  if (proxies > 0) {
    const origem = (vercel && req.headers?.['x-vercel-forwarded-for']) || req.headers?.['x-forwarded-for'];
    const cadeia = String(origem || '').split(',').map(s => s.trim()).filter(Boolean);
    const ip = cadeia[cadeia.length - proxies];
    if (ip) return ip;
  }
  return req.socket?.remoteAddress || '';
}
