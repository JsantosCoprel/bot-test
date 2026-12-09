'use strict';

// MOCK da consulta de viabilidade técnica por endereço (requisitos 0314/0332 do Cora:
// "Consulta à viabilidade técnica de atendimento por endereço antes da venda" - MK Solutions).
// A assinatura é assíncrona para ser trocada por uma chamada real ao MK sem mudar o fluxo.
//
// Regras determinísticas para demonstração:
//   - cidade fora da área                 -> fora_area
//   - zona rural, número par              -> fibra (projeto rural) até 400 Mega
//   - zona rural, número ímpar ou S/N     -> sem_fibra (oferece satélite)
//   - urbana, número terminado em 7       -> fibra até 600 Mega
//   - urbana, número terminado em 3       -> fibra até 400 Mega
//   - urbana, demais                      -> fibra até 1 Giga

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function consultarViabilidade(endereco) {
  if (process.env.NODE_ENV !== 'test') await wait(300);
  const { atendida, zona, numero, cep } = endereco;
  if (!atendida) return { status: 'fora_area' };

  const n = parseInt(String(numero || '').replace(/\D/g, ''), 10);
  const temNumero = Number.isFinite(n);
  const cto = `CTO-${String(cep || '').slice(0, 5)}-${String(temNumero ? n % 97 : 0).padStart(2, '0')}`;

  if (zona === 'rural') {
    if (temNumero && n % 2 === 0) {
      return { status: 'fibra', tecnologia: 'Fibra óptica (rede rural)', maxMega: 400, prazoDias: 7, cto };
    }
    return { status: 'sem_fibra', tecnologia: 'Satélite', maxMega: 0, prazoDias: null };
  }

  const ultimo = temNumero ? n % 10 : 0;
  if (ultimo === 7) return { status: 'fibra', tecnologia: 'Fibra óptica', maxMega: 600, prazoDias: 3, cto };
  if (ultimo === 3) return { status: 'fibra', tecnologia: 'Fibra óptica', maxMega: 400, prazoDias: 3, cto };
  return { status: 'fibra', tecnologia: 'Fibra óptica', maxMega: 1000, prazoDias: 2, cto };
}

module.exports = { consultarViabilidade };
