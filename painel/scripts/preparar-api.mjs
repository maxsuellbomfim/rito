// Copiar somente arquivos versionados necessários para a função. Nunca copiar .env, backups ou documentos.
import { X509Certificate } from 'node:crypto';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('servidor', {recursive:true});
for (const nome of ['src','coletor','server.js','package.json','package-lock.json']) {
  cpSync('../api/'+nome,'servidor/'+nome,{recursive:true});
}

// A CA do Supabase é a mesma para o pooler de sessão e para a conexão direta.
const raiz = await fetch('https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt', { signal: AbortSignal.timeout(15000) });
if (!raiz.ok) throw new Error('CA do Supabase indisponível: ' + raiz.status);
const cert = new X509Certificate(Buffer.from(await raiz.arrayBuffer()));
if (!cert.ca || !cert.verify(cert.publicKey) || Date.parse(cert.validTo) <= Date.now()) throw new Error('CA do Supabase inválida');
writeFileSync('servidor/src/ca-supabase.crt', cert.toString());
