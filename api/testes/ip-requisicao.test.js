import test from 'node:test';
import assert from 'node:assert/strict';
import { ipDe } from '../src/ip-requisicao.js';

test('cadastro na Vercel com socket liberado após leitura do corpo', () => {
  const req = {socket:null, headers:{'x-vercel-forwarded-for':'192.0.2.1', 'x-forwarded-for':'192.0.2.2'}};
  assert.equal(ipDe(req, {VERCEL:'1'}), '192.0.2.1');
  assert.equal(ipDe({socket:null,headers:{'x-forwarded-for':'192.0.2.2'}}, {VERCEL:'1'}), '192.0.2.2');
  assert.equal(ipDe({socket:null,headers:{}}, {VERCEL:'1'}), '');
  assert.equal(ipDe({}, {}), '');
});
test('sem proxy confiável somente o socket é considerado', () => {
  const req={socket:{remoteAddress:'::1'}, headers:{'x-forwarded-for':'192.0.2.1, 192.0.2.2'}};
  assert.equal(ipDe(req, {}), '::1');
  assert.equal(ipDe(req, {TRUST_PROXY:'2'}), '192.0.2.1');
  assert.equal(ipDe(req, {TRUST_PROXY:'1'}), '192.0.2.2');
});
