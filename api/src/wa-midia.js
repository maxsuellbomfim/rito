// Mídia das conversas do WhatsApp: tipo conferido pelos BYTES (não pelo nome nem pelo que o navegador diz), limites por
// tipo, gravação em disco fora do Git e conversão do áudio gravado no navegador para o formato da mensagem de voz.
//
// Tipos aceitos (o que o WhatsApp entrega em todos os provedores):
//   imagem    JPEG, PNG, WEBP                          até 5 MB
//   audio     OGG/Opus (voz), MP3, M4A/AAC, AMR; WebM/Opus do navegador vira OGG/Opus aqui   até 16 MB
//   video     MP4, 3GP                                 até 16 MB
//   documento PDF, DOCX, XLSX, PPTX, TXT, CSV            até 16 MB
// Nada de HTML, SVG ou executável: o arquivo é servido de volta só para a equipe logada, com nosniff.
import crypto from 'node:crypto';
import { linha } from './db.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const pastaMidia = () => path.resolve(process.env.WA_MIDIA_PASTA || path.join(PASTA_API, '.whatsapp-midias'));

const MB = 1024 * 1024;
export const LIMITES = { imagem: 5 * MB, audio: 16 * MB, video: 16 * MB, documento: 16 * MB };

const comeca = (buf, bytes, em = 0) => bytes.every((b, i) => buf[em + i] === b);
const ascii = (buf, ini, fim) => buf.subarray(ini, fim).toString('latin1');
const extensao = (nome) => (String(nome || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';

// { tipo, mime, ext } pelo conteúdo, ou null se não for um tipo aceito
export function detectar(buf, nome = '') {
  if (!buf?.length) return null;
  const ext = extensao(nome);
  if (comeca(buf, [0xff, 0xd8, 0xff])) return { tipo: 'imagem', mime: 'image/jpeg', ext: 'jpg' };
  if (comeca(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { tipo: 'imagem', mime: 'image/png', ext: 'png' };
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return { tipo: 'imagem', mime: 'image/webp', ext: 'webp' };
  if (ascii(buf, 0, 4) === 'OggS') return { tipo: 'audio', mime: 'audio/ogg; codecs=opus', ext: 'ogg' };
  if (ascii(buf, 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && ext === 'mp3')) return { tipo: 'audio', mime: 'audio/mpeg', ext: 'mp3' };
  if (ascii(buf, 0, 6) === '#!AMR\n') return { tipo: 'audio', mime: 'audio/amr', ext: 'amr' };
  if (comeca(buf, [0x1a, 0x45, 0xdf, 0xa3])) return { tipo: 'audio', mime: 'audio/webm', ext: 'webm' }; // navegador: convertido depois
  if (ascii(buf, 4, 8) === 'ftyp') {
    const marca = ascii(buf, 8, 12);
    if (/^M4A|^M4B/.test(marca) || ['m4a', 'aac'].includes(ext)) return { tipo: 'audio', mime: 'audio/mp4', ext: 'm4a' };
    if (/^3gp|^3g2/.test(marca)) return { tipo: 'video', mime: 'video/3gpp', ext: '3gp' };
    return { tipo: 'video', mime: 'video/mp4', ext: 'mp4' };
  }
  if (ascii(buf, 0, 5) === '%PDF-') return { tipo: 'documento', mime: 'application/pdf', ext: 'pdf' };
  if (comeca(buf, [0x50, 0x4b, 0x03, 0x04])) {
    const office = {
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    return office[ext] ? { tipo: 'documento', mime: office[ext], ext } : null;
  }
  if (['txt', 'csv'].includes(ext) && !buf.subarray(0, 8192).includes(0)) {
    return { tipo: 'documento', mime: ext === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8', ext };
  }
  return null;
}

// nome de arquivo seguro para guardar e mandar ao WhatsApp (sem caminho nem caractere de controle)
export function nomeSeguro(nome, ext) {
  let n = String(nome || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim().slice(0, 120);
  if (!n) n = `arquivo.${ext}`;
  if (ext && !n.toLowerCase().endsWith(`.${ext}`)) n = `${n.replace(/\.[a-z0-9]{1,5}$/i, '')}.${ext}`;
  return n;
}

export async function gravarArquivo(contaId, buf, ext) {
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const rel = path.join(`conta-${Number(contaId)}`, `${sha256}.${ext}`);
  if (process.env.VERCEL === '1') {
    await linha('INSERT INTO arquivos_privados(conta_id,caminho,conteudo) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [contaId,rel,buf]);
    return { sha256, caminho: rel };
  }
  await fs.mkdir(path.join(pastaMidia(), `conta-${Number(contaId)}`), { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(pastaMidia(), rel), buf, { mode: 0o600 });
  return { sha256, caminho: rel };
}
// caminho absoluto, sempre dentro da pasta de mídia
export function caminhoArquivo(caminho) {
  const base = pastaMidia();
  const alvo = path.resolve(base, caminho);
  if (!alvo.startsWith(base + path.sep)) throw new Error('Caminho de mídia inválido.');
  return alvo;
}
export async function lerArquivo(caminho) {
  if (process.env.VERCEL === '1') {
    const row = await linha('SELECT conteudo FROM arquivos_privados WHERE caminho = $1', [caminho]);
    if (!row) throw new Error('Mídia ausente.');
    return row.conteudo;
  }
  return fs.readFile(caminhoArquivo(caminho));
}

// ---------- WebM/Opus (MediaRecorder do Chrome/Edge) → OGG/Opus (mensagem de voz do WhatsApp) ----------
// Só troca a "caixa": os pacotes Opus são os mesmos (sem recodificar, sem ffmpeg).

function lerVint(buf, pos, manterMarcador) {
  const b = buf[pos];
  if (b === undefined) return null;
  let tam = 1;
  while (tam <= 8 && !(b & (0x80 >> (tam - 1)))) tam++;
  if (tam > 8 || pos + tam > buf.length) return null;
  let v = manterMarcador ? b : b & (0xff >> tam);
  let todosUm = (b & (0xff >> tam)) === 0xff >> tam;
  for (let i = 1; i < tam; i++) { v = v * 256 + buf[pos + i]; if (buf[pos + i] !== 0xff) todosUm = false; }
  return { v, tam, desconhecido: !manterMarcador && todosUm };
}

const MAX_PACOTES = 200000;
const MESTRES = new Set([0x18538067, 0x1654ae6b, 0xae, 0x1f43b675, 0xa0]); // Segment, Tracks, TrackEntry, Cluster, BlockGroup

// lê a trilha Opus (OpusHead) e os pacotes, na ordem
export function pacotesDoWebm(buf) {
  let pos = 0;
  let opusHead = null;
  let trilhaOpus = null;
  let trilhaAtual = { numero: null, codec: null, priv: null };
  const pacotes = [];
  while (pos < buf.length) {
    const id = lerVint(buf, pos, true);
    if (!id) break;
    const tam = lerVint(buf, pos + id.tam, false);
    if (!tam) break;
    const ini = pos + id.tam + tam.tam;
    if (MESTRES.has(id.v)) {
      if (id.v === 0xae) trilhaAtual = { numero: null, codec: null, priv: null };
      pos = ini; // entra no elemento (tamanho desconhecido também funciona)
      continue;
    }
    if (tam.desconhecido) break;
    const fim = ini + tam.v;
    if (fim > buf.length) break;
    const dado = buf.subarray(ini, fim);
    if (id.v === 0xd7) trilhaAtual.numero = dado.reduce((a, b) => a * 256 + b, 0);
    else if (id.v === 0x86) trilhaAtual.codec = dado.toString('latin1');
    else if (id.v === 0x63a2) trilhaAtual.priv = Buffer.from(dado);
    if (trilhaAtual.codec === 'A_OPUS' && trilhaAtual.numero !== null && trilhaOpus === null) {
      trilhaOpus = trilhaAtual.numero;
      opusHead = trilhaAtual.priv;
    } else if (trilhaOpus !== null && trilhaAtual.numero === trilhaOpus && trilhaAtual.priv && !opusHead) opusHead = trilhaAtual.priv;
    if (id.v === 0xa3 || id.v === 0xa1) { // SimpleBlock / Block
      const tr = lerVint(dado, 0, false);
      if (tr && (trilhaOpus === null || tr.v === trilhaOpus)) {
        const flags = dado[tr.tam + 2];
        // bloco truncado (sem cabeçalho completo ou sem dado) é ignorado
        // pacote Opus tem pelo menos 2 bytes; o teto de pacotes (~66 min a 20 ms) barra o WebM com milhões de blocos
        // minúsculos, que travaria o servidor montando milhões de páginas
        if (dado.length > tr.tam + 4 && (flags & 0x06) === 0) {
          if (pacotes.length >= MAX_PACOTES) throw Object.assign(new Error('Áudio longo demais (até cerca de 1 hora).'), { status: 413 });
          pacotes.push(Buffer.from(dado.subarray(tr.tam + 3))); // sem "lacing" (o MediaRecorder não usa)
        }
      }
    }
    pos = fim;
  }
  return { opusHead, pacotes, ehOpus: trilhaOpus !== null };
}

// amostras (a 48 kHz) de um pacote Opus, pelo byte TOC (RFC 6716, 3.1)
export function amostrasOpus(p) {
  if (!p?.length) return 0;
  const config = p[0] >> 3;
  const ms = config < 12 ? [10, 20, 40, 60][config % 4] : config < 16 ? [10, 20][config % 2] : [2.5, 5, 10, 20][config % 4];
  const c = p[0] & 3;
  const quadros = c === 0 ? 1 : c === 3 ? (p[1] ?? 0) & 0x3f : 2;
  return Math.round(quadros * ms * 48);
}

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();
export function crcOgg(buf) {
  let crc = 0;
  for (const b of buf) crc = ((crc << 8) ^ TABELA_CRC[((crc >>> 24) ^ b) & 0xff]) >>> 0;
  return crc >>> 0;
}

function paginaOgg(dado, { tipo, granulo, serial, seq }) {
  const lacos = [];
  let resto = dado.length;
  while (resto >= 255) { lacos.push(255); resto -= 255; }
  lacos.push(resto);
  if (lacos.length > 255) throw new Error('Pacote de áudio grande demais.');
  const cab = Buffer.alloc(27 + lacos.length);
  cab.write('OggS', 0, 'latin1');
  cab[4] = 0;
  cab[5] = tipo;
  cab.writeBigInt64LE(BigInt(granulo), 6);
  cab.writeUInt32LE(serial, 14);
  cab.writeUInt32LE(seq, 18);
  cab[26] = lacos.length;
  lacos.forEach((l, i) => { cab[27 + i] = l; });
  const pagina = Buffer.concat([cab, dado]);
  pagina.writeUInt32LE(crcOgg(pagina), 22);
  return pagina;
}

function opusHeadPadrao(canais = 1) {
  const h = Buffer.alloc(19);
  h.write('OpusHead', 0, 'latin1');
  h[8] = 1; h[9] = canais;
  h.writeUInt16LE(312, 10);
  h.writeUInt32LE(48000, 12);
  return h;
}

export function webmParaOgg(buf) {
  const { opusHead, pacotes, ehOpus } = pacotesDoWebm(buf);
  if (!ehOpus || !pacotes.length) return null;
  const head = opusHead && opusHead.toString('latin1', 0, 8) === 'OpusHead' ? opusHead : opusHeadPadrao();
  const vendor = Buffer.from('Rito', 'latin1');
  const tags = Buffer.alloc(8 + 4 + vendor.length + 4);
  tags.write('OpusTags', 0, 'latin1');
  tags.writeUInt32LE(vendor.length, 8);
  vendor.copy(tags, 12);
  const serial = crypto.randomBytes(4).readUInt32LE(0);
  const paginas = [paginaOgg(head, { tipo: 2, granulo: 0, serial, seq: 0 }), paginaOgg(tags, { tipo: 0, granulo: 0, serial, seq: 1 })];
  let granulo = 0;
  pacotes.forEach((p, i) => {
    granulo += amostrasOpus(p);
    paginas.push(paginaOgg(p, { tipo: i === pacotes.length - 1 ? 4 : 0, granulo, serial, seq: i + 2 }));
  });
  return Buffer.concat(paginas);
}

// Prepara o arquivo enviado pela equipe: confere o tipo e o limite, converte WebM→OGG. Lança { status, message }.
export function prepararMidia(buf, nome) {
  const erro = (status, message) => Object.assign(new Error(message), { status });
  let d = detectar(buf, nome);
  if (!d) throw erro(400, 'Tipo de arquivo não aceito. Envie imagem (JPG, PNG, WEBP), áudio (OGG, MP3, M4A), vídeo (MP4) ou documento (PDF, DOCX, XLSX, PPTX, TXT, CSV).');
  // o limite vale ANTES da conversão (WebM grande não chega a ser convertido)
  if (buf.length > LIMITES[d.tipo]) throw erro(413, `Arquivo grande demais: ${d.tipo} vai até ${LIMITES[d.tipo] / MB} MB.`);
  if (d.mime === 'audio/webm') {
    const ogg = webmParaOgg(buf);
    if (!ogg) throw erro(400, 'Áudio do navegador em formato não suportado (precisa ser Opus).');
    buf = ogg;
    d = { tipo: 'audio', mime: 'audio/ogg; codecs=opus', ext: 'ogg' };
  }
  if (buf.length > LIMITES[d.tipo]) throw erro(413, `Arquivo grande demais: ${d.tipo} vai até ${LIMITES[d.tipo] / MB} MB.`);
  return { buf, ...d, nome: nomeSeguro(nome, d.ext) };
}
