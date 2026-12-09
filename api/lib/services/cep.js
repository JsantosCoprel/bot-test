'use strict';

// MOCK de consulta de CEP e abrangência.
// Trocar por: ViaCEP/Correios para o endereço + base de abrangência real da Coprel Telecom.
// As cidades vêm das menções no site; as faixas de CEP e logradouros abaixo são ilustrativos.

const CIDADES = [
  { id: 'ibiruba', nome: 'Ibirubá', uf: 'RS', prefixos: ['98200'] },
  { id: 'passofundo', nome: 'Passo Fundo', uf: 'RS', prefixos: ['990'] },
  { id: 'naometoque', nome: 'Não-Me-Toque', uf: 'RS', prefixos: ['99470'] },
  { id: 'sarandi', nome: 'Sarandi', uf: 'RS', prefixos: ['99560'] },
  { id: 'palmeira', nome: 'Palmeira das Missões', uf: 'RS', prefixos: ['98300'] },
  { id: 'tiohugo', nome: 'Tio Hugo', uf: 'RS', prefixos: ['99345'] },
  { id: 'pousonovo', nome: 'Pouso Novo', uf: 'RS', prefixos: ['95945'] },
];

// Alguns CEPs de rua para demonstração (fictícios).
const LOGRADOUROS = {
  '99010100': { rua: 'Rua Independência', bairro: 'Centro' },
  '99010010': { rua: 'Avenida Brasil', bairro: 'Centro' },
  '99025000': { rua: 'Rua Paissandu', bairro: 'Vila Rodrigues' },
  '98200000': { rua: null, bairro: null },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function buscarCep(cep) {
  if (process.env.NODE_ENV !== 'test') await wait(150);
  const cidade = CIDADES.find((c) => c.prefixos.some((p) => cep.startsWith(p)));
  if (!cidade) return { cep, encontrado: false };
  const log = LOGRADOUROS[cep] || {};
  return {
    cep,
    encontrado: true,
    cidade: cidade.nome,
    uf: cidade.uf,
    rua: log.rua || null,
    bairro: log.bairro || null,
    atendida: true,
  };
}

module.exports = { buscarCep, CIDADES };
