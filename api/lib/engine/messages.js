'use strict';

// Construtores de mensagens independentes de canal.
// Cada mensagem leva `typingMs`: quanto tempo o canal deve mostrar
// "digitando..." antes de exibi-la (o bot nunca responde instantaneamente).

// Ritmo ágil: ~0,5s para começar + ~12ms por caractere, entre 0,9s e 2,2s.
const MIN_TYPING = 900;
const MAX_TYPING = 2200;

function typingFor(text) {
  const len = (text || '').length;
  return Math.max(MIN_TYPING, Math.min(MAX_TYPING, 500 + 12 * len));
}

function normalizeButtons(btns) {
  return btns.map((b) => (typeof b === 'string' ? { id: b, label: b } : b));
}

const text = (t, opts = {}) => ({ type: 'text', text: t, typingMs: opts.typingMs ?? typingFor(t) });

const buttons = (t, btns) => ({
  type: 'buttons',
  text: t,
  buttons: normalizeButtons(btns),
  typingMs: typingFor(t),
});

// Lista com seções (estilo "lista" do WhatsApp). rows: [{id, title, description}]
const list = (t, buttonLabel, sections) => ({
  type: 'list',
  text: t,
  button: buttonLabel,
  sections,
  typingMs: typingFor(t),
});

// Carrossel de cards de plano.
const cards = (items) => ({ type: 'cards', cards: items, typingMs: 1300 });

// Múltipla escolha com botão de confirmação. Resposta: payload "multi:id1,id2".
const multi = (t, options, confirmLabel = 'Confirmar') => ({
  type: 'multi',
  text: t,
  options: normalizeButtons(options),
  confirmLabel,
  typingMs: typingFor(t),
});

// Mensagem de processamento (ex.: consulta de viabilidade): fica "girando" por holdMs.
const status = (t, holdMs = 2500) => ({ type: 'status', text: t, holdMs, typingMs: 900 });

function brl(v) {
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function velocidade(mega) {
  return mega >= 1000 ? `${mega / 1000} Giga` : `${mega} Mega`;
}

module.exports = { text, buttons, list, cards, multi, status, brl, velocidade, typingFor };
