import { cpSync, mkdirSync, readdirSync, renameSync, readFileSync, writeFileSync } from 'node:fs';
const itens = readdirSync('dist');
mkdirSync('dist/admin',{recursive:true});
for (const item of itens) if (item !== 'index.html') renameSync('dist/'+item,'dist/admin/'+item);
cpSync('../landing','dist/admin/landing',{recursive:true,filter: file=>!file.endsWith('.md')});
const js = 'dist/admin/landing/pagina.js';
writeFileSync(js,readFileSync(js,'utf8').replaceAll('/api/publico/', '/admin/api/publico/'));
const html=readFileSync('dist/index.html','utf8');
if(!html.includes('/admin/assets/')) throw new Error('O painel precisa de base /admin/.');
