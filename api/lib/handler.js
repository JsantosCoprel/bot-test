'use strict';

// Lógica das rotas da API, igual para o servidor local (Express) e para as Azure Functions.
// Cada função devolve { status, body }.

const flow = require('./engine/flow');
const sessao = require('./engine/session');
const M = require('./engine/messages');

// Limite simples: no máximo 30 mensagens por minuto por conversa.
const RATE = { windowMs: 60000, max: 30 };
function excedeuLimite(s) {
  const agora = Date.now();
  s.hits = (s.hits || []).filter((t) => agora - t < RATE.windowMs);
  s.hits.push(agora);
  return s.hits.length > RATE.max;
}

function saude() {
  return { status: 200, body: { ok: true, segredoConfigurado: sessao.segredoConfigurado() } };
}

async function iniciar() {
  const s = sessao.create();
  const r = await flow.start(s);
  return { status: 200, body: { state: sessao.selar(s), ...r } };
}

async function mensagem(body) {
  const { state, text, payload, event } = body || {};
  const s = sessao.abrir(state);
  if (!s) return { status: 404, body: { error: 'sessao_expirada' } };
  if (excedeuLimite(s)) return { status: 429, body: { error: 'muitas_mensagens' } };

  try {
    const r = await flow.handle(s, {
      text: typeof text === 'string' ? text.slice(0, 300) : '',
      payload: typeof payload === 'string' ? payload.slice(0, 200) : null,
      event: event === 'idle' ? 'idle' : null,
    });
    return { status: 200, body: { state: sessao.selar(s), ...r } };
  } catch (e) {
    console.error(`[sessao ${s.id}] erro no nó ${s.node}:`, e);
    // Devolve o estado anterior: a conversa continua do ponto em que estava.
    return {
      status: 200,
      body: {
        state,
        messages: [M.text('Opa, algo não saiu como esperado aqui do meu lado. 😅 Pode tentar de novo? Se preferir, digite *menu* para recomeçar.')],
        input: { placeholder: 'Digite uma mensagem' },
      },
    };
  }
}

module.exports = { saude, iniciar, mensagem };
