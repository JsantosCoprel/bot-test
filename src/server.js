'use strict';

const path = require('path');
const express = require('express');
const flow = require('./engine/flow');
const sessions = require('./engine/session');
const M = require('./engine/messages');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
  });
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0 }));

// Limite simples por sessão: no máximo 30 mensagens por minuto.
const RATE = { windowMs: 60000, max: 30 };
function rateLimited(s) {
  const now = Date.now();
  s.hits = (s.hits || []).filter((t) => now - t < RATE.windowMs);
  s.hits.push(now);
  return s.hits.length > RATE.max;
}

app.get('/api/health', (req, res) => res.json({ ok: true, sessoes: sessions.count() }));

app.post('/api/session', async (req, res, next) => {
  try {
    const s = sessions.create();
    const r = await flow.start(s);
    res.json({ sessionId: s.id, ...r });
  } catch (e) {
    next(e);
  }
});

app.post('/api/message', async (req, res) => {
  const { sessionId, text, payload, event } = req.body || {};
  const s = typeof sessionId === 'string' ? sessions.get(sessionId) : null;
  if (!s) return res.status(404).json({ error: 'sessao_expirada' });
  if (rateLimited(s)) return res.status(429).json({ error: 'muitas_mensagens' });
  sessions.touch(s);

  // Processa uma mensagem por vez por sessão (evita corrida com cliques duplos).
  const prev = s.lock || Promise.resolve();
  let release;
  s.lock = new Promise((r) => { release = r; });
  await prev;
  try {
    const r = await flow.handle(s, {
      text: typeof text === 'string' ? text.slice(0, 300) : '',
      payload: typeof payload === 'string' ? payload.slice(0, 200) : null,
      event: event === 'idle' ? 'idle' : null,
    });
    res.json(r);
  } catch (e) {
    console.error(`[sessao ${s.id}] erro no nó ${s.node}:`, e);
    res.json({
      messages: [M.text('Opa, algo não saiu como esperado aqui do meu lado. 😅 Pode tentar de novo? Se preferir, digite *menu* para recomeçar.')],
      input: { placeholder: 'Digite uma mensagem' },
    });
  } finally {
    release();
  }
});

app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'erro_interno' });
});

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Coprelito (Coprel Telecom) rodando em http://localhost:${PORT}`));
}

module.exports = app;
