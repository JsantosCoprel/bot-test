'use strict';

// Grava pedidos (PF) e leads (PJ, satélite, lista de espera) em JSON local.
// Em produção: criar a oportunidade no CRM e o pedido de venda no MK (dor P6 do Cora).

const fs = require('fs');
const path = require('path');

function arquivo() {
  return process.env.PEDIDOS_FILE || path.join(__dirname, '..', '..', 'data', 'pedidos.json');
}

function protocolo(prefixo = 'CT', agora = new Date()) {
  const ymd = `${agora.getFullYear()}${String(agora.getMonth() + 1).padStart(2, '0')}${String(agora.getDate()).padStart(2, '0')}`;
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `${prefixo}-${ymd}-${rnd}`;
}

function listar() {
  try {
    return JSON.parse(fs.readFileSync(arquivo(), 'utf8'));
  } catch {
    return [];
  }
}

function salvar(registro) {
  const f = arquivo();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const todos = listar();
  const completo = { ...registro, criadoEm: new Date().toISOString() };
  todos.push(completo);
  fs.writeFileSync(f, JSON.stringify(todos, null, 2), 'utf8');
  return completo;
}

module.exports = { protocolo, salvar, listar };
