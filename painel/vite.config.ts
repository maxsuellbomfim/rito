import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// A landing (../landing) é estática e fica fora do painel. No desenvolvimento ela é servida em /landing/,
// para "Ver o site" e as fotos-modelo de Configurações › Site funcionarem (/landing/?conta=ID lê /api pelo proxy).
const PASTA_LANDING = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../landing');
const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8', '.md': 'text/plain; charset=utf-8',
};
function landingNoDesenvolvimento(): Plugin {
  return {
    name: 'rito-landing',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url || '/', 'http://local');
        if (url.pathname === '/landing') { res.statusCode = 301; res.setHeader('Location', `/landing/${url.search}`); return res.end(); }
        if (!url.pathname.startsWith('/landing/')) return next();
        let relativo: string;
        try { relativo = decodeURIComponent(url.pathname.slice('/landing/'.length)) || 'index.html'; } catch { return next(); }
        const arquivo = path.resolve(PASTA_LANDING, relativo);
        if (arquivo !== PASTA_LANDING && !arquivo.startsWith(PASTA_LANDING + path.sep)) { res.statusCode = 403; return res.end(); }
        fs.stat(arquivo, (erro, info) => {
          if (erro || !info.isFile()) { res.statusCode = 404; return res.end('Não encontrado.'); }
          res.setHeader('Content-Type', TIPOS[path.extname(arquivo).toLowerCase()] || 'application/octet-stream');
          fs.createReadStream(arquivo).pipe(res);
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_API_TARGET || 'http://127.0.0.1:3000';

  return {
    base: process.env.VERCEL === '1' ? '/admin/' : '/',
    plugins: [
      {
        name: 'rito-caminhos-admin',
        enforce: 'pre',
        transform(code, id) {
          if (process.env.VERCEL !== '1' || !id.includes('/src/') || !/\.tsx?$/.test(id)) return;
          return code.replace(/(["'`])\/(api\/|landing\/|entrada-colunas\.webp|favicon\.svg)/g, '$1/admin/$2');
        },
      },
      react(), tailwindcss(), landingNoDesenvolvimento(),
    ],
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
