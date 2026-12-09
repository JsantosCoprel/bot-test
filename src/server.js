'use strict';

// Servidor local para desenvolvimento (npm start). No Azure, as mesmas rotas
// rodam como Azure Functions (pasta api/) e o site estático sai de public/.

const path = require('path');
const express = require('express');
const handler = require('../api/lib/handler');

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
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0 }));

const responder = (res, r) => res.status(r.status).json(r.body);

app.get('/api/health', (req, res) => responder(res, handler.saude()));
app.post('/api/session', async (req, res, next) => {
  try {
    responder(res, await handler.iniciar());
  } catch (e) {
    next(e);
  }
});
app.post('/api/message', async (req, res, next) => {
  try {
    responder(res, await handler.mensagem(req.body));
  } catch (e) {
    next(e);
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
