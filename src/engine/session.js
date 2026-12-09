'use strict';

const crypto = require('crypto');

// Sessões em memória. Em produção, trocar por Redis/banco usando o telefone do cliente como chave.
const sessions = new Map();
const TTL_MS = 2 * 60 * 60 * 1000;

function create() {
  const s = {
    id: crypto.randomUUID(),
    node: null,
    history: [],
    data: {},
    idleWarned: false,
    updatedAt: Date.now(),
  };
  sessions.set(s.id, s);
  return s;
}

function get(id) {
  const s = sessions.get(id);
  if (!s) return null;
  if (Date.now() - s.updatedAt > TTL_MS) {
    sessions.delete(id);
    return null;
  }
  return s;
}

function touch(s) {
  s.updatedAt = Date.now();
}

function count() {
  return sessions.size;
}

// Limpeza periódica de sessões expiradas.
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.updatedAt > TTL_MS) sessions.delete(id);
}, 10 * 60 * 1000).unref();

module.exports = { create, get, touch, count };
