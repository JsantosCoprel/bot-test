'use strict';

// Entendimento sem IA: sinônimos, erros de digitação, papo social, FAQ e dados em frases.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.PEDIDOS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bot-coprel-nlu-')), 'pedidos.json');

const flow = require('../api/lib/engine/flow');
const sessions = require('../api/lib/engine/session');
const nlu = require('../api/lib/engine/nlu');

const p = (s, payload) => flow.handle(s, { payload });
const t = (s, text) => flow.handle(s, { text });
const textos = (r) => r.messages.map((m) => m.text || '').join('\n');

async function nova() {
  const s = sessions.create();
  await flow.start(s);
  return s;
}

async function ateUso(s) {
  await t(s, 'quero assinar');
  await t(s, 'pra minha casa');
  await t(s, 'meu cep é 99010-100');
  await t(s, 'isso mesmo');
  await t(s, '120');
  await t(s, 'não tem');
  await t(s, 'na cidade');
}

test('jornada inteira só com texto livre, do jeito que as pessoas escrevem', async () => {
  const s = await nova();
  await t(s, 'qeuro asinar internet');
  assert.equal(s.node, 'perfil', 'entende com erro de digitação');
  await t(s, 'é pra minha residencia');
  assert.equal(s.node, 'cep');
  await t(s, 'meu cep é 99010-100');
  assert.equal(s.node, 'cep_confirma', 'acha o CEP no meio da frase');
  await t(s, 'isso mesmo');
  assert.equal(s.node, 'numero');
  await t(s, 'é o 120 apto 302');
  assert.equal(s.node, 'zona', 'número + complemento na mesma frase');
  assert.equal(s.data.endereco.numero, '120');
  assert.equal(s.data.endereco.complemento, 'apto 302');
  await t(s, 'fica na cidade');
  assert.equal(s.node, 'uso');
  await t(s, 'assistir netflix e trabalhar de casa');
  assert.equal(s.data.uso, 'streaming');
  await t(s, 'moramos em 4');
  assert.equal(s.data.pessoas, '3-4');
  await t(s, 'quero o de 600 com play');
  assert.equal(s.data.plano, 'i600play');
});

test('perfil, uso e pessoas entendem sinônimos, diminutivos e números por extenso', () => {
  const perfil = [{ id: 'pf', label: 'Para minha casa' }, { id: 'pj', label: 'Para minha empresa' }];
  assert.equal(nlu.escolher({ text: 'tenho uma lojinha' }, perfil), 'pj');
  assert.equal(nlu.escolher({ text: 'empreza' }, perfil), 'pj');
  assert.equal(nlu.escolher({ text: 'apartamento' }, perfil), 'pf');
  const uso = [{ id: 'navegar', label: 'Navegar' }, { id: 'streaming', label: 'Streaming' }, { id: 'games', label: 'Jogos online' }, { id: 'casa', label: 'Casa cheia' }];
  assert.equal(nlu.escolher({ text: 'meu filho joga free fire' }, uso), 'games');
  assert.equal(nlu.escolher({ text: 'só whatsapp mesmo' }, uso), 'navegar');
  assert.equal(nlu.escolher({ text: 'a terceira' }, uso), 'games');
  const pessoas = [{ id: '1-2', label: '1 a 2' }, { id: '3-4', label: '3 a 4' }, { id: '5+', label: '5 ou mais' }];
  assert.equal(nlu.escolher({ text: 'tres pessoas' }, pessoas), '3-4');
  assert.equal(nlu.escolher({ text: 'só eu' }, pessoas), '1-2');
  assert.equal(nlu.escolher({ text: 'somos 7' }, pessoas), '5+');
  const sn = [{ id: 'add', label: 'Quero o nobreak' }, { id: 'nao', label: 'Agora não' }];
  for (const x of ['pode ser', 'claro', 'bora', '👍']) assert.equal(nlu.escolher({ text: x }, sn), 'add', x);
  for (const x of ['não obrigado', 'agora nao', 'dispenso', 'deixa pra lá']) assert.equal(nlu.escolher({ text: x }, sn), 'nao', x);
  // "segunda via" não é "a segunda opção"
  assert.equal(nlu.escolher({ text: 'segunda via do boleto' }, uso), null);
});

test('escolha do plano por velocidade, família ou "o mais barato"', async () => {
  const casos = [
    ['quero o de 1 giga', 'i1000gamercombo'],
    ['o mais barato', 'i400'],
    ['o recomendado', 'i1000gamercombo'],
    ['prime', 'i1000prime'],
    ['400 play', 'i400play'],
  ];
  for (const [frase, esperado] of casos) {
    const s = await nova();
    await ateUso(s);
    await t(s, 'jogos');
    await t(s, '2');
    assert.equal(s.node, 'recomendacao');
    await t(s, frase);
    assert.equal(s.data.plano, esperado, frase);
  }
});

test('papo social responde e continua da mesma etapa', async () => {
  const s = await nova();
  let r = await t(s, 'oi, bom dia');
  assert.equal(s.node, 'inicio');
  assert.match(textos(r), /Oi!/);
  assert.ok(r.messages.some((m) => m.type === 'buttons'), 'reapresenta as opções');

  await t(s, 'contratar');
  r = await t(s, 'vc é um robô?');
  assert.match(textos(r), /Coprelito/);
  assert.equal(s.node, 'perfil');

  r = await t(s, 'obrigado!');
  assert.match(textos(r), /prazer/);
  r = await t(s, 'tchau');
  assert.match(textos(r), /Até mais/);
  assert.equal(s.node, 'perfil');
});

test('"bom dia" no campo de nome não vira o nome do cliente', async () => {
  const s = await nova();
  await ateUso(s);
  await t(s, 'navegar');
  await t(s, '1');
  await t(s, 'o mais barato');
  while (['upsell', 'nobreak', 'oferta_camera'].includes(s.node)) await t(s, 'não');
  await t(s, 'continuar');
  assert.equal(s.node, 'dados_nome');
  await t(s, 'bom dia');
  assert.equal(s.node, 'dados_nome');
  await t(s, 'Meu nome é Maria da Silva.');
  assert.equal(s.data.cliente.nome, 'Maria da Silva');
  await t(s, 'meu cpf é 529.982.247-25');
  await t(s, 'nasci em 15 de março de 1990');
  assert.equal(s.data.cliente.nascimento, '1990-03-15');
  await t(s, 'meu zap é (54) 99999-8888');
  await t(s, 'pode mandar em Maria@Exemplo.com.');
  assert.equal(s.data.cliente.email, 'maria@exemplo.com');
  assert.equal(s.node, 'resumo');
});

test('FAQ: responde dúvidas comuns sem sair da etapa', async () => {
  const casos = [
    ['tem fidelidade?', /fidelidade/],
    ['se eu não gostar posso cancelar?', /30 dias/],
    ['vocês atendem em passo fundo?', /CEP/],
    ['o upload é igual ao download?', /simétrica/],
    ['vem com roteador?', /Wi-Fi 6/],
    ['aceita cartão de crédito?', /boleto/],
    ['quanto tempo demora pra instalar?', /dias úteis/],
    ['tem promoção?', /promoç/],
    ['qual a diferença do play pro prime?', /Prime/],
  ];
  for (const [frase, esperado] of casos) {
    const s = await nova();
    await t(s, 'contratar');
    await t(s, 'casa');
    assert.equal(s.node, 'cep');
    const r = await t(s, frase);
    assert.match(textos(r), esperado, frase);
    assert.equal(s.node, 'cep', `continua no CEP: ${frase}`);
  }
});

test('"quero TV também" com o plano escolhido abre a escolha da TV', async () => {
  const s = await nova();
  await ateUso(s);
  await t(s, 'navegar');
  await t(s, '1');
  await t(s, 'o mais barato');
  while (['upsell', 'nobreak', 'oferta_camera'].includes(s.node)) await t(s, 'não');
  assert.equal(s.node, 'adicionais');
  await t(s, 'quero tv também');
  assert.equal(s.node, 'tv');
});

test('"não entendi" explica o que a etapa espera, com frases diferentes', async () => {
  const s = await nova();
  await t(s, 'contratar');
  const r1 = await t(s, 'xpto abc');
  assert.match(textos(r1), /casa.*empresa/s);
  const r2 = await t(s, 'qwerty');
  assert.notEqual(r1.messages[0].text, r2.messages[0].text, 'varia a frase');
  assert.ok(!r1.messages.some((m) => m.generico), 'não vaza o marcador interno');
});

test('no início: entende o pedido completo e não pergunta de novo', async () => {
  let s = await nova();
  await t(s, 'preciso de internet pra minha loja');
  assert.equal(s.data.perfil, 'pj');
  assert.equal(s.node, 'cep');
  s = await nova();
  await t(s, 'minha internet ta muito lenta');
  assert.equal(s.node, 'desvio', 'problema técnico vai para o suporte');
  s = await nova();
  const r = await t(s, 'me ajuda');
  assert.match(textos(r), /te explico/);
});

test('câmeras: catálogo, dúvida e escolha pelo jeito de falar', async () => {
  let s = await nova();
  await t(s, 'ver os planos');
  let r = await t(s, 'câmeras');
  assert.equal(s.node, 'catalogo_cat');
  assert.match(textos(r), /Câmera Externa 360°\*? — R\$\s?44,90/);
  assert.match(textos(r), /Câmera Interna\*? — R\$\s?31,90/);

  s = await nova();
  await t(s, 'contratar');
  await t(s, 'casa');
  r = await t(s, 'vocês tem câmera de segurança?');
  assert.equal(s.node, 'cep');
  assert.match(textos(r), /Externa Fixa — R\$\s?39,90/);
});
