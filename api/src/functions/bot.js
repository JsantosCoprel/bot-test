'use strict';

// Azure Functions (modelo v4) usadas pelo Azure Static Web Apps em /api/*.
// A lógica fica em lib/handler.js, a mesma do servidor local.

const { app } = require('@azure/functions');
const handler = require('../../lib/handler');

const json = (r) => ({ status: r.status, jsonBody: r.body, headers: { 'Cache-Control': 'no-store' } });

async function lerCorpo(request) {
  const txt = await request.text();
  if (txt.length > 64 * 1024) return null;
  try {
    return txt ? JSON.parse(txt) : {};
  } catch {
    return null;
  }
}

app.http('health', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'health',
  handler: async () => json(handler.saude()),
});

app.http('session', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'session',
  handler: async () => json(await handler.iniciar()),
});

app.http('message', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'message',
  handler: async (request) => {
    const body = await lerCorpo(request);
    if (!body) return { status: 400, jsonBody: { error: 'requisicao_invalida' } };
    return json(await handler.mensagem(body));
  },
});
