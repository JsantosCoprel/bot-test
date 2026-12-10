'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.PEDIDOS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bot-coprel-')), 'pedidos.json');

const flow = require('../api/lib/engine/flow');
const sessions = require('../api/lib/engine/session');
const pedidos = require('../api/lib/services/pedidos');
const V = require('../api/lib/engine/validators');

beforeEach(() => fs.rmSync(process.env.PEDIDOS_FILE, { force: true }));

async function novaSessao() {
  const s = sessions.create();
  const r = await flow.start(s);
  return { s, r };
}

const p = (s, payload) => flow.handle(s, { payload });
// Recusa as ofertas automáticas (nobreak e câmeras) que vêm depois da escolha do plano.
async function semOfertas(s) {
  while (['nobreak', 'oferta_camera'].includes(s.node)) await p(s, 'nao');
}
const t = (s, text) => flow.handle(s, { text });

async function ateEndereco(s, { perfil = 'pf', cep = '99010100', numero = '120', zona = 'urbana' } = {}) {
  await p(s, 'contratar');
  await p(s, perfil);
  await t(s, cep);
  if (s.node === 'cep_confirma') await p(s, 'sim');
  if (s.node === 'rua') await t(s, 'Rua das Flores');
  await t(s, numero);
  await p(s, 'sem');
  return p(s, zona);
}

test('todas as mensagens têm tempo de digitação (bot nunca responde instantâneo)', async () => {
  const { s, r } = await novaSessao();
  assert.ok(r.messages.length >= 2);
  for (const m of r.messages) assert.ok(m.typingMs >= 900, `typingMs baixo em ${m.type}`);
  const r2 = await p(s, 'contratar');
  for (const m of r2.messages) assert.ok(m.typingMs >= 900);
});

test('PF com fibra 1 Giga: jornada completa até o protocolo', async () => {
  const { s } = await novaSessao();
  const r = await ateEndereco(s);
  assert.equal(s.data.viab.maxMega, 1000);
  assert.ok(r.messages.some((m) => m.type === 'status'), 'mostra a consulta de viabilidade');
  assert.equal(s.node, 'uso');

  await p(s, 'games');
  const rec = await p(s, '1-2');
  assert.equal(s.node, 'recomendacao');
  const cards = rec.messages.find((m) => m.type === 'cards').cards;
  assert.equal(cards.length, 9);
  assert.equal(cards[0].id, 'i1000gamercombo');
  assert.equal(cards[0].badge, 'Recomendado');

  await p(s, 'i1000gamercombo');
  await semOfertas(s);
  assert.equal(s.node, 'adicionais');
  await p(s, 'tv');
  await p(s, 'tvtop');
  assert.equal(s.node, 'tv_extras');
  await p(s, 'multi:hbo');
  await p(s, 'movel');
  await p(s, 'mfit');
  await p(s, 'seguir');
  assert.equal(s.node, 'dados_nome');

  await t(s, 'Maria da Silva');
  await t(s, '529.982.247-25');
  await t(s, '15/03/1990');
  await t(s, '(54) 99999-8888');
  const resumo = await t(s, 'maria@exemplo.com');
  assert.equal(s.node, 'resumo');
  assert.match(resumo.messages.at(-1).text, /Total: R\$\s?422,41\/mês/);

  const ag = await p(s, 'confirmar');
  assert.equal(s.node, 'agenda');
  const row = ag.messages.find((m) => m.type === 'list').sections[0].rows[0];
  await p(s, row.id);
  await p(s, 'pix');
  const fim = await p(s, '10');
  assert.equal(s.node, 'fim');
  assert.match(s.data.protocolo, /^CT-\d{8}-[A-Z0-9]{4}$/);
  assert.ok(fim.messages.some((m) => m.text && m.text.includes(s.data.protocolo)));

  const salvos = pedidos.listar();
  assert.equal(salvos.length, 1);
  assert.equal(salvos[0].tipo, 'pedido_pf');
  assert.equal(salvos[0].totalMensal, 422.41);
  assert.equal(salvos[0].itens.length, 4);
  assert.equal(salvos[0].vencimento, 10);
});

test('PF com fibra limitada a 600 Mega mostra só planos viáveis', async () => {
  const { s } = await novaSessao();
  await ateEndereco(s, { numero: '127' });
  assert.equal(s.data.viab.maxMega, 600);
  await p(s, 'casa');
  const rec = await p(s, '5+');
  const cards = rec.messages.find((m) => m.type === 'cards').cards;
  assert.ok(cards.every((c) => !c.subtitle.includes('Giga')));
  assert.equal(cards.length, 4);
  const r = await p(s, 'i1000combo');
  assert.equal(s.node, 'recomendacao', 'plano inviável é recusado');
  assert.ok(r.messages.length >= 1);
});

test('rural sem fibra oferece satélite e registra lead', async () => {
  const { s } = await novaSessao();
  await ateEndereco(s, { cep: '98200000', numero: '51', zona: 'rural' });
  assert.equal(s.data.endereco.rua, 'Rua das Flores');
  assert.equal(s.node, 'viab_rural');
  await p(s, 'satelite');
  await t(s, 'João');
  await t(s, '54 98888-7777');
  assert.equal(s.node, 'lead_fim');
  const [lead] = pedidos.listar();
  assert.equal(lead.tipo, 'satelite');
  assert.match(lead.protocolo, /^SAT-/);
});

test('rural com número par tem fibra rural até 400 Mega', async () => {
  const { s } = await novaSessao();
  await ateEndereco(s, { cep: '98200000', numero: '52', zona: 'rural' });
  assert.equal(s.node, 'uso');
  assert.equal(s.data.viab.maxMega, 400);
});

test('cidade fora da área vai para lista de espera', async () => {
  const { s } = await novaSessao();
  await p(s, 'contratar');
  await p(s, 'pf');
  await t(s, '01310-100');
  assert.equal(s.node, 'cidade');
  await p(s, 'outra');
  await t(s, 'São Paulo/SP');
  assert.equal(s.node, 'viab_fora');
  await p(s, 'espera');
  await t(s, 'Ana');
  await t(s, '11987654321');
  assert.equal(pedidos.listar()[0].tipo, 'lista_espera');
});

test('PJ: qualifica e gera lead para consultor', async () => {
  const { s } = await novaSessao();
  await ateEndereco(s, { perfil: 'pj' });
  assert.equal(s.node, 'pj_cnpj');
  await t(s, '11.222.333/0001-81');
  await t(s, 'Agro Exemplo Ltda');
  await p(s, 'media');
  await p(s, '51-200');
  const sug = await p(s, 'multi:dedicada,lan2lan');
  assert.equal(s.data.pj.faixa, 'corporativo');
  assert.ok(sug.messages.some((m) => m.text && m.text.includes('Planos Corporativos')));
  await p(s, 'consultor');
  await t(s, 'Carlos Pereira');
  await t(s, '54999990000');
  await t(s, 'carlos@agroexemplo.com.br');
  await p(s, 'tarde');
  assert.equal(s.node, 'pj_fim');
  const [lead] = pedidos.listar();
  assert.equal(lead.tipo, 'lead_pj');
  assert.equal(lead.empresa.cnpj, '11222333000181');
});

test('entradas inválidas não avançam', async () => {
  const { s } = await novaSessao();
  await p(s, 'contratar');
  await p(s, 'pf');
  const r = await t(s, '123');
  assert.equal(s.node, 'cep');
  assert.ok(r.messages.some((m) => m.type === 'buttons'), 'reapresenta o botão "Não sei o CEP"');

  const s2 = (await novaSessao()).s;
  await ateEndereco(s2);
  await p(s2, 'navegar');
  await p(s2, '1-2');
  await p(s2, 'i400');
  await p(s2, 'manter');
  await semOfertas(s2);
  await p(s2, 'seguir');
  await t(s2, 'Maria');
  assert.equal(s2.node, 'dados_nome');
  await t(s2, 'Maria Souza');
  await t(s2, '111.111.111-11');
  assert.equal(s2.node, 'dados_cpf');

  const s3 = (await novaSessao()).s;
  await ateEndereco(s3, { perfil: 'pj' });
  await t(s3, '11.222.333/0001-00');
  assert.equal(s3.node, 'pj_cnpj');
});

test('botão ou texto desconhecido reapresenta as opções', async () => {
  const { s } = await novaSessao();
  const r = await t(s, 'qualquer coisa');
  assert.equal(s.node, 'inicio');
  assert.ok(r.messages.some((m) => m.type === 'buttons'));
  await t(s, '1');
  assert.equal(s.node, 'perfil', 'aceita o número da opção');
  await t(s, 'empresa');
  assert.equal(s.node, 'cep', 'aceita parte do rótulo');
});

test('comandos globais: voltar e menu', async () => {
  const { s } = await novaSessao();
  await p(s, 'contratar');
  await p(s, 'pf');
  assert.equal(s.node, 'cep');
  await t(s, 'voltar');
  assert.equal(s.node, 'perfil');
  await t(s, 'menu');
  assert.equal(s.node, 'inicio');
});

test('trocar endereço depois de escolher o plano reaproveita os dados', async () => {
  const { s } = await novaSessao();
  await ateEndereco(s);
  await p(s, 'games');
  await p(s, '1-2');
  await p(s, 'i1000gamercombo');
  await semOfertas(s);
  await p(s, 'seguir');
  await t(s, 'Maria da Silva');
  await t(s, '52998224725');
  await t(s, '15/03/1990');
  await t(s, '54999998888');
  await t(s, 'maria@exemplo.com');
  await p(s, 'endereco');
  await t(s, '99025000');
  await p(s, 'sim');
  await t(s, '33');
  await p(s, 'sem');
  await p(s, 'urbana');
  assert.equal(s.data.viab.maxMega, 400);
  assert.equal(s.node, 'recomendacao');
  await p(s, 'i400');
  await p(s, 'manter');
  await semOfertas(s);
  await p(s, 'seguir');
  assert.equal(s.node, 'resumo', 'pula os dados já preenchidos');
});

test('fora do roteiro: suporte no meio da venda direciona e permite continuar', async () => {
  const s = (await novaSessao()).s;
  await ateEndereco(s);
  const etapa = s.node;
  const r = await t(s, 'minha internet caiu desde ontem');
  assert.equal(s.node, 'desvio');
  const textos = r.messages.map((m) => m.text || '').join('\n');
  assert.match(textos, /suporte técnico 24h/);
  assert.match(textos, /0800 039 0039/);
  const enc = pedidos.listar().find((x) => x.tipo === 'encaminhamento');
  assert.equal(enc.motivo, 'suporte');
  assert.equal(enc.etapa, etapa);
  await p(s, 'continuar');
  assert.equal(s.node, etapa, 'volta exatamente para onde parou');
});

test('fora do roteiro: cancelamento, fatura, reclamação e mudança', async () => {
  const casos = [
    ['quero cancelar meu plano', 'cancelamento', /AT-\d{8}-/],
    ['preciso da segunda via do boleto', 'financeiro', /Área do Cliente/],
    ['vou fazer uma reclamação no procon', 'reclamacao', /AT-\d{8}-/],
    ['estou me mudando, como faço?', 'mudanca', /central/],
  ];
  for (const [frase, motivo, esperado] of casos) {
    const { s } = await novaSessao();
    const r = await t(s, frase);
    assert.equal(s.node, 'desvio', frase);
    assert.equal(s.data.desvio, motivo, frase);
    assert.match(r.messages.map((m) => m.text || '').join('\n'), esperado, frase);
    assert.ok(!r.messages.some((m) => m.buttons && m.buttons.some((b) => b.id === 'atendente')), 'não oferece atendente');
  }
});

test('fora do roteiro: dúvida rápida responde e mantém o passo', async () => {
  const s = (await novaSessao()).s;
  await p(s, 'contratar');
  await p(s, 'pf');
  const r = await t(s, 'tem fidelidade?');
  assert.equal(s.node, 'cep');
  assert.match(r.messages[0].text, /fidelidade/);
});

test('fora do roteiro: campo de texto livre detecta pedido, mas aceita nome comum', async () => {
  const s = (await novaSessao()).s;
  await ateEndereco(s);
  await p(s, 'navegar');
  await p(s, '1-2');
  await p(s, 'i400');
  await p(s, 'manter');
  await semOfertas(s);
  await p(s, 'seguir');
  assert.equal(s.node, 'dados_nome');
  await t(s, 'quero cancelar tudo isso');
  assert.equal(s.node, 'desvio');
  await p(s, 'continuar');
  assert.equal(s.node, 'dados_nome');
  await t(s, 'Maria da Silva Souza');
  assert.equal(s.node, 'dados_cpf');
});

test('fora do roteiro: depois de 3 mensagens incompreendidas guia pelas opções, sem oferecer atendente', async () => {
  const { s } = await novaSessao();
  await t(s, 'blablabla');
  await t(s, 'xyz abc');
  assert.equal(s.node, 'inicio');
  const r = await t(s, 'hmmm');
  assert.equal(s.node, 'desvio');
  assert.ok(!r.messages.some((m) => m.buttons && m.buttons.some((b) => b.id === 'atendente')));
});

test('atendente: nunca é oferecido, mas abre quando o cliente pede', async () => {
  const { s, r } = await novaSessao();
  const todosBotoes = (res) => res.messages.flatMap((m) => m.buttons || []).map((b) => b.id);
  assert.ok(!todosBotoes(r).includes('atendente'), 'menu inicial sem atendente');
  await ateEndereco(s);
  await t(s, 'quero falar com um atendente');
  assert.equal(s.node, 'atendente');

  const s2 = (await novaSessao()).s;
  await p(s2, 'contratar');
  await t(s2, 'prefiro falar com uma pessoa');
  assert.equal(s2.node, 'atendente');
});

test('upsell: oferece um degrau acima quando a diferença é pequena', async () => {
  const s = (await novaSessao()).s;
  await ateEndereco(s);
  await p(s, 'navegar');
  await p(s, '1-2');
  const r = await p(s, 'i400');
  assert.equal(s.node, 'upsell');
  assert.match(r.messages.at(-1).text, /\+R\$\s?7,00\/mês.*400 Mega Play/s);
  await p(s, 'aceitar');
  await semOfertas(s);
  assert.equal(s.data.plano, 'i400play');
  assert.equal(s.node, 'adicionais');

  // TV Digital → Top (+R$ 20,09) e móvel Mega → Platinum (+R$ 10,00)
  await p(s, 'tv');
  await p(s, 'tvdigital');
  assert.equal(s.node, 'upsell');
  await p(s, 'manter');
  assert.equal(s.node, 'tv_extras');
  assert.equal(s.data.tv, 'tvdigital');
  await p(s, 'multi:');
  await p(s, 'movel');
  await p(s, 'mmega');
  assert.equal(s.node, 'upsell');
  await p(s, 'aceitar');
  assert.equal(s.data.movel, 'mplatinum');

  // respostas livres na oferta
  await p(s, 'movel');
  await p(s, 'mlight');
  assert.equal(s.node, 'upsell');
  await t(s, 'não, obrigado');
  assert.equal(s.data.movel, 'mlight');
  await p(s, 'tv');
  await p(s, 'tvlight');
  assert.equal(s.node, 'upsell');
  await t(s, 'tá caro');
  assert.equal(s.data.tv, 'tvlight', '"tá caro" na oferta mantém a escolha');
  assert.equal(s.node, 'tv_extras');
  await p(s, 'multi:');
  await p(s, 'tv');
  await p(s, 'tvdigital');
  await p(s, 'multi:');

  // não oferece de novo o mesmo item
  await p(s, 'tv');
  await p(s, 'tvdigital');
  assert.equal(s.node, 'tv_extras');
});

test('upsell respeita a viabilidade e não oferece plano que tira benefícios', async () => {
  const s = (await novaSessao()).s;
  await ateEndereco(s, { numero: '33' }); // até 400 Mega
  await p(s, 'navegar');
  await p(s, '1-2');
  await p(s, 'i400play');
  await semOfertas(s);
  assert.equal(s.node, 'adicionais', 'i600 Play não chega neste endereço');

  const s2 = (await novaSessao()).s;
  await ateEndereco(s2);
  await p(s2, 'games');
  await p(s2, '1-2');
  await p(s2, 'i1000gamercombo');
  await semOfertas(s2);
  assert.equal(s2.node, 'adicionais', 'Gamer Prime perderia benefícios, então não é oferecido');
});

test('cross-sell: nobreak soma no total e câmera fica com valor a confirmar', async () => {
  const s = (await novaSessao()).s;
  await ateEndereco(s);
  await p(s, 'games');
  await p(s, '1-2');
  // 1º: só o nobreak, numa mensagem única com gancho para gamer
  const r = await p(s, 'i1000gamercombo');
  assert.equal(s.node, 'nobreak');
  const oferta = r.messages.at(-1);
  assert.equal(oferta.type, 'buttons');
  assert.match(oferta.text, /partida não cair/);
  assert.match(oferta.text, /R\$\s?19,90\/mês/);
  assert.ok(!r.messages.some((m) => /câmera/i.test(m.text || '')), 'não empilha ofertas');

  // 2º: depois pergunta sobre câmeras
  const rc = await p(s, 'add');
  assert.equal(s.node, 'oferta_camera');
  assert.match(rc.messages.at(-1).text, /câmeras de segurança/);
  await p(s, 'sim');
  assert.equal(s.node, 'camera');

  // escolhe o modelo, a quantidade, e pode somar outro modelo
  await p(s, 'cam360');
  assert.equal(s.node, 'camera_qtd');
  await p(s, 'q2');
  assert.equal(s.node, 'camera_mais');
  await p(s, 'outro_modelo');
  assert.equal(s.node, 'camera');
  await t(s, 'quero 1 interna');
  assert.equal(s.node, 'camera_mais', 'modelo e quantidade na mesma frase');
  assert.deepEqual(s.data.cameras, { cam360: 2, caminterna: 1 });

  // 3º: resumo enxuto com só dois botões
  const ad = await p(s, 'seguir');
  assert.equal(s.node, 'adicionais');
  const hub = ad.messages.at(-1);
  assert.deepEqual(hub.buttons.map((b) => b.id), ['mais', 'seguir']);
  const txt = hub.text;
  assert.match(txt, /Câmera Externa 360° \(2 un\.\) — R\$\s?89,80/);
  assert.match(txt, /Câmera Interna — R\$\s?31,90/);
  assert.match(txt, /Nobreak para modem — R\$\s?19,90/);
  assert.match(txt, /Total: R\$\s?321,59\/mês/);
  assert.doesNotMatch(txt, /valor confirmado pela nossa equipe/);

  // menu com os demais itens, em lista
  const menu = await p(s, 'mais');
  assert.equal(menu.messages.at(-1).type, 'list');
  await p(s, 'tv');
  assert.equal(s.node, 'tv');
});

test('downsell: "achei caro" no resumo oferece alternativas', async () => {
  const s = (await novaSessao()).s;
  await ateEndereco(s);
  await p(s, 'games');
  await p(s, '1-2');
  await p(s, 'i1000gamercombo');
  await semOfertas(s);
  await p(s, 'tv');
  await p(s, 'tvtop');
  await p(s, 'multi:');
  await p(s, 'seguir');
  await t(s, 'Maria da Silva');
  await t(s, '52998224725');
  await t(s, '15/03/1990');
  await t(s, '54999998888');
  await t(s, 'maria@exemplo.com');
  assert.equal(s.node, 'resumo');

  const r = await p(s, 'caro');
  assert.equal(s.node, 'downsell');
  const ids = r.messages.at(-1).buttons.map((b) => b.id);
  assert.deepEqual(ids, ['plano:i1000primecombo', 'semadicionais', 'tv:tvdigital', 'manter']);
  const r2 = await p(s, 'plano:i1000primecombo');
  assert.equal(s.data.plano, 'i1000primecombo');
  assert.equal(s.node, 'resumo');
  assert.match(r2.messages[0].text, /289,89/);

  // por texto, no meio do fluxo
  await p(s, 'adicionais');
  await t(s, 'tá muito caro');
  assert.equal(s.node, 'downsell');
  await p(s, 'semadicionais');
  assert.equal(s.data.tv, null);
  assert.equal(s.node, 'adicionais');
});

test('downsell: no plano mais barato e sem adicionais, só reforça o teste grátis', async () => {
  const s = (await novaSessao()).s;
  await ateEndereco(s);
  await p(s, 'navegar');
  await p(s, '1-2');
  await p(s, 'i400');
  await p(s, 'manter');
  await semOfertas(s);
  const r = await t(s, 'tem algo mais barato?');
  assert.match(r.messages.map((m) => m.text || '').join('\n'), /mais em conta/);
  assert.equal(s.node, 'adicionais');
});

test('validadores', () => {
  assert.equal(V.cpf('529.982.247-25'), '52998224725');
  assert.equal(V.cpf('529.982.247-24'), null);
  assert.equal(V.cnpj('11.222.333/0001-81'), '11222333000181');
  assert.equal(V.cep('99010-100'), '99010100');
  assert.equal(V.celular('+55 (54) 99999-8888'), '54999998888');
  assert.equal(V.nascimento('10/10/2015').erro, 'menor');
  assert.equal(V.nascimento('31/02/1990').erro, 'formato');
  assert.equal(V.email('a@b.com'), 'a@b.com');
});

test('API HTTP: sessão, mensagem, sessão inválida e erro tratado', async () => {
  const app = require('../src/server');
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (url, body) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const s = await (await post('/api/session', {})).json();
    assert.ok(s.state, 'devolve o estado criptografado');
    assert.ok(!s.state.includes('inicio'), 'estado não é legível pelo cliente');
    assert.ok(s.messages.some((m) => m.text && m.text.includes('Coprelito')));
    const r = await (await post('/api/message', { state: s.state, payload: 'contratar' })).json();
    assert.ok(r.messages.length > 0);
    assert.ok(r.messages.every((m) => m.typingMs >= 900), 'sempre mostra digitando');
    assert.notEqual(r.state, s.state, 'estado avança a cada mensagem');
    const r2 = await (await post('/api/message', { state: r.state, payload: 'pf' })).json();
    assert.match(r2.messages.map((m) => m.text || '').join('\n'), /CEP/);
    assert.equal((await post('/api/message', { state: 'nao-existe', text: 'oi' })).status, 404);
    assert.equal((await post('/api/message', { text: 'oi' })).status, 404);
    const saude = await (await fetch(`${base}/api/health`)).json();
    assert.equal(saude.ok, true);
  } finally {
    srv.close();
  }
});

test('estado da conversa: criptografado, à prova de adulteração e com validade', () => {
  const sessao = require('../api/lib/engine/session');
  const s = sessao.create();
  s.node = 'resumo';
  s.data = { viab: { maxMega: 400 }, cliente: { cpf: '52998224725' } };
  const token = sessao.selar(s);
  assert.ok(!token.includes('52998224725'), 'CPF não aparece no token');
  assert.equal(sessao.abrir(token).data.viab.maxMega, 400);

  // trocar um caractere do conteúdo invalida o token
  const [iv, tag, enc] = token.split('.');
  const adulterado = [iv, tag, (enc[0] === 'A' ? 'B' : 'A') + enc.slice(1)].join('.');
  assert.equal(sessao.abrir(adulterado), null);

  // token com mais de 2 horas expira
  const velho = sessao.abrir(token);
  const agora = Date.now;
  Date.now = () => agora() + sessao.TTL_MS + 1000;
  try {
    assert.equal(sessao.abrir(token), null);
  } finally {
    Date.now = agora;
  }
  assert.ok(velho);
  assert.equal(sessao.abrir('lixo'), null);
});
