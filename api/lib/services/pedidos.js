'use strict';

// Grava pedidos (PF), leads (PJ, satélite, lista de espera) e encaminhamentos.
// Em produção: criar a oportunidade no CRM e o pedido de venda no MK (dor P6 do Cora).
//
// Destinos:
//  - local (npm start / testes): arquivo JSON em data/pedidos.json (ou PEDIDOS_FILE);
//  - Azure Functions: o disco não é permanente, então o registro vai para o log
//    (Application Insights / "Monitoramento" do Static Web App), com a linha
//    começando por [PEDIDO]. Troque por Table Storage, CRM ou MK quando houver integração.

const fs = require('fs');
const path = require('path');

const emAzure = () => Boolean(process.env.WEBSITE_INSTANCE_ID || process.env.FUNCTIONS_WORKER_RUNTIME) && !process.env.PEDIDOS_FILE;

function arquivo() {
  return process.env.PEDIDOS_FILE || path.join(process.cwd(), 'data', 'pedidos.json');
}

function protocolo(prefixo = 'CT', agora = new Date()) {
  const ymd = `${agora.getFullYear()}${String(agora.getMonth() + 1).padStart(2, '0')}${String(agora.getDate()).padStart(2, '0')}`;
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `${prefixo}-${ymd}-${rnd}`;
}

function listar() {
  if (emAzure()) return [];
  try {
    return JSON.parse(fs.readFileSync(arquivo(), 'utf8'));
  } catch {
    return [];
  }
}

function salvar(registro) {
  const completo = { ...registro, criadoEm: new Date().toISOString() };
  if (emAzure()) {
    console.log(`[PEDIDO] ${JSON.stringify(completo)}`);
    return completo;
  }
  const f = arquivo();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const todos = listar();
  todos.push(completo);
  fs.writeFileSync(f, JSON.stringify(todos, null, 2), 'utf8');
  return completo;
}

module.exports = { protocolo, salvar, listar };
