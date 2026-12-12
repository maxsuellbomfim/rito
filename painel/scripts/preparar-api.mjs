// Copiar somente arquivos versionados necessários para a função. Nunca copiar .env, backups ou documentos.
import { cpSync, mkdirSync } from 'node:fs';
mkdirSync('servidor', {recursive:true});
for (const nome of ['src','coletor','server.js','package.json','package-lock.json']) {
  cpSync('../api/'+nome,'servidor/'+nome,{recursive:true});
}
