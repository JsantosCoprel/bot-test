'use strict';

const crypto = require('crypto');

// Sessão "sem servidor": o estado da conversa viaja com o navegador, criptografado
// (AES-256-GCM). Assim qualquer instância da Azure Function consegue continuar a
// conversa, e o cliente não consegue ler nem alterar o estado (ex.: forjar a viabilidade).
// Em produção, com WhatsApp, o estado pode ir para Redis/Cosmos usando o telefone como chave.

const TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TOKEN = 32 * 1024;
const SEGREDO_DEV = 'coprelito-dev-somente-local';

let avisou = false;
function chave() {
  const segredo = process.env.SESSION_SECRET;
  if (!segredo && !avisou && process.env.NODE_ENV !== 'test') {
    avisou = true;
    console.warn('[sessao] SESSION_SECRET não configurado: usando segredo de desenvolvimento. Configure no Azure antes de usar com clientes.');
  }
  return crypto.createHash('sha256').update(segredo || SEGREDO_DEV).digest();
}

const segredoConfigurado = () => Boolean(process.env.SESSION_SECRET);

function create() {
  return {
    id: crypto.randomUUID(),
    node: null,
    history: [],
    data: {},
    idleWarned: false,
    updatedAt: Date.now(),
  };
}

function selar(s) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const json = JSON.stringify({ ...s, updatedAt: Date.now() });
  const enc = Buffer.concat([c.update(json, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}

// Devolve a sessão, ou null se o token for inválido, adulterado ou expirado.
function abrir(token) {
  if (typeof token !== 'string' || token.length > MAX_TOKEN) return null;
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  try {
    const [iv, tag, enc] = partes.map((p) => Buffer.from(p, 'base64url'));
    const d = crypto.createDecipheriv('aes-256-gcm', chave(), iv);
    d.setAuthTag(tag);
    const s = JSON.parse(Buffer.concat([d.update(enc), d.final()]).toString('utf8'));
    if (!s || typeof s !== 'object' || Date.now() - s.updatedAt > TTL_MS) return null;
    return s;
  } catch {
    return null;
  }
}

module.exports = { create, selar, abrir, segredoConfigurado, TTL_MS };
