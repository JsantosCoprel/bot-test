'use strict';

// Motor do fluxo de vendas. Cada nó tem:
//   enter(s)          -> mensagens a enviar ao entrar (ou { messages, next } para encadear)
//   onInput(s, inp)   -> { go, say } para avançar, ou { retry: true, say } para repetir
//   kind              -> 'choice' (repete as opções no erro) ou 'text'
//   input             -> dica para o campo de texto do canal (placeholder)
//   noHistory         -> nó não entra na pilha do "voltar"

const M = require('./messages');
const V = require('./validators');
const cat = require('../data/planos.json');
const { buscarCep, CIDADES } = require('../services/cep');
const { consultarViabilidade } = require('../services/viabilidade');
const pedidos = require('../services/pedidos');
const intents = require('./intents');
const nlu = require('./nlu');

const { brl, velocidade } = M;
const C = cat.contatos;

// ---------- utilidades ----------

const go = (next, ...say) => ({ go: next, say });
const retry = (...say) => ({ retry: true, say });

function norm(t) {
  return String(t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s/@.-]/gu, '')
    .toLowerCase()
    .trim();
}

// Resolve a escolha do usuário: botão, número, ordinal, sinônimo, sim/não ou texto
// parecido com o rótulo (tolerando erros de digitação). Regras em nlu.js.
const pick = (inp, options) => nlu.escolher(inp, options);

// Marcador de "não entendi": o motor troca por uma ajuda específica da etapa (ver ajudaDaEtapa).
const NAO_ENTENDI = () => ({ ...M.text('Não entendi 🤔 Toque em uma das opções abaixo (ou digite o número dela).', { typingMs: 1000 }), generico: true });

function choiceNode({ prompt, options, onPick, ...rest }) {
  return {
    kind: 'choice',
    ...rest,
    options,
    onPick,
    enter: (s) => prompt(s),
    onInput: async (s, inp) => {
      const opts = typeof options === 'function' ? options(s) : options;
      const id = pick(inp, opts);
      if (!id) return retry(NAO_ENTENDI());
      return onPick(s, id, inp);
    },
  };
}

const flatRows = (sections) => sections.flatMap((sec) => sec.rows.map((r) => ({ id: r.id, label: r.title })));

const MENU_BTN = { id: 'menu', label: '🏠 Menu principal' };

// ---------- catálogo / regras de negócio ----------

const internetById = (id) => cat.internet.find((p) => p.id === id);
const tvById = (id) => cat.tv.find((p) => p.id === id);
const movelById = (id) => cat.movel.find((p) => p.id === id);
const tvAddById = (id) => cat.tvAdicionais.find((p) => p.id === id);

function planosViaveis(maxMega) {
  return cat.internet.filter((p) => p.mega <= maxMega);
}

function recomendar(uso, pessoas, maxMega) {
  const alvo = { navegar: 'i400', streaming: 'i600play', games: 'i1000gamercombo', casa: 'i1000primecombo' }[uso] || 'i600';
  let rec = internetById(alvo);
  if (pessoas === '5+' && rec.mega < 1000) rec = internetById('i1000combo');
  if (pessoas === '3-4' && rec.mega < 600) rec = internetById('i600');

  if (rec.mega > maxMega) {
    const viaveis = planosViaveis(maxMega);
    const top = Math.max(...viaveis.map((p) => p.mega));
    const candidatos = viaveis.filter((p) => p.mega === top);
    const preferePlay = uso === 'streaming' || uso === 'games';
    rec = (preferePlay && candidatos.find((p) => p.familia === 'play')) || candidatos[0];
  }
  return rec;
}

const MOTIVO = {
  navegar: 'para navegar, estudar e usar redes sociais com folga',
  streaming: 'para streaming em 4K e videochamadas sem travar',
  games: 'para jogar online com baixa latência e IP público',
  casa: 'para muitos aparelhos conectados ao mesmo tempo, com Wi-Fi na casa toda',
};

function itensPedido(d) {
  const itens = [];
  const net = internetById(d.plano);
  if (net) itens.push({ tipo: 'internet', id: net.id, desc: `${net.nome}`, preco: net.preco });
  const tv = tvById(d.tv);
  if (tv) itens.push({ tipo: 'tv', id: tv.id, desc: `TV ${tv.nome} (${tv.canais} canais)`, preco: tv.preco });
  for (const a of d.tvAdicionais || []) {
    const add = tvAddById(a);
    if (add) itens.push({ tipo: 'tv_adicional', id: add.id, desc: add.nome, preco: add.preco });
  }
  const mv = movelById(d.movel);
  if (mv) itens.push({ tipo: 'movel', id: mv.id, desc: `Móvel ${mv.nome} ${mv.gb} GB`, preco: mv.preco });
  if (d.fixo) itens.push({ tipo: 'fixo', id: 'fixo', desc: cat.fixo.nome, preco: cat.fixo.preco });
  for (const [id, qtd] of Object.entries(camerasDoPedido(d))) {
    const cm = cameraById(id);
    if (cm && qtd > 0) itens.push({ tipo: 'camera', id: cm.id, qtd, desc: `${cm.nome}${qtd > 1 ? ` (${qtd} un.)` : ''}`, preco: Math.round(cm.preco * qtd * 100) / 100 });
  }
  if (d.nobreak && cat.nobreak) itens.push({ tipo: 'nobreak', id: cat.nobreak.id, desc: cat.nobreak.nome, preco: cat.nobreak.preco });
  const total = Math.round(itens.reduce((a, i) => a + (i.preco || 0), 0) * 100) / 100;
  const aConfirmar = itens.some((i) => i.preco == null);
  return { itens, total, aConfirmar };
}

// Câmeras no pedido: { cam360: 2, caminterna: 1 }. Estados antigos (número) são ignorados.
function camerasDoPedido(d) {
  return d.cameras && typeof d.cameras === 'object' ? d.cameras : {};
}
const qtdCameras = (d) => Object.values(camerasDoPedido(d)).reduce((a, q) => a + q, 0);
const cameraById = (id) => (cat.cameras ? cat.cameras.modelos.find((m) => m.id === id) : null);
const menorPrecoCamera = () => Math.min(...cat.cameras.modelos.map((m) => m.preco));

const precoTxt = (v) => (v == null ? 'valor a confirmar' : brl(v));

function textoItens(d) {
  const { itens, total, aConfirmar } = itensPedido(d);
  const linhas = itens.map((i) => `• ${i.desc} — ${precoTxt(i.preco)}`);
  const obs = aConfirmar ? '\n_+ itens com valor confirmado pela nossa equipe_' : '';
  return `${linhas.join('\n')}\n\n*Total: ${brl(total)}/mês*${obs}`;
}

function textoEndereco(e) {
  const partes = [`${e.rua || 'Endereço'}, ${e.numero || 'S/N'}`];
  if (e.complemento) partes.push(e.complemento);
  if (e.bairro) partes.push(e.bairro);
  partes.push(`${e.cidade}/${e.uf || 'RS'}`);
  return `${partes.join(' – ')} (CEP ${V.fmt.cep(e.cep)})`;
}

function cardInternet(p, badge) {
  return {
    id: p.id,
    title: p.nome,
    subtitle: velocidade(p.mega),
    subtitleNote: 'download = upload',
    price: brl(p.preco),
    priceSuffix: '/mês',
    badge: badge || null,
    features: p.extras,
    button: 'Escolher',
  };
}

function proximosDiasUteis(qtd, aPartirDe, hoje = new Date()) {
  const dias = [];
  const d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  d.setDate(d.getDate() + Math.max(1, aPartirDe || 1));
  while (dias.length < qtd) {
    if (d.getDay() !== 0 && d.getDay() !== 6) dias.push(new Date(d));
    d.setDate(d.getDate() + 1);
  }
  return dias;
}

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const brDate = (iso) => iso.split('-').reverse().join('/');

function dadosCompletos(c) {
  return c && c.nome && c.cpf && c.nascimento && c.celular && c.email !== undefined;
}

function sugerirFaixaPJ(pj) {
  const nec = pj.necessidades || [];
  if (pj.porte === 'grande' || pj.funcionarios === '200+' || nec.includes('lan2lan') || nec.includes('datacenter')) return 'corporativo';
  if ((pj.porte === 'mei' || pj.funcionarios === '1-10') && !nec.includes('dedicada')) return 'profissional';
  return 'empresarial';
}

// ---------- nós ----------

const nodes = {};

nodes.inicio = choiceNode({
  options: [
    { id: 'contratar', label: '🚀 Contratar internet' },
    { id: 'planos', label: '📋 Conhecer os planos' },
    { id: 'cliente', label: '👤 Já sou cliente' },
  ],
  prompt(s) {
    const msgs = [];
    if (!s.data.greeted) {
      s.data.greeted = true;
      msgs.push(M.text('Olá! 👋 Eu sou o *Coprelito*, o assistente virtual da *Coprel Telecom*.'));
      msgs.push(M.text('Aqui você contrata internet 100% fibra óptica, com download e upload iguais, além de TV, telefone fixo e móvel. 💙'));
    }
    msgs.push(M.buttons('Como posso te ajudar hoje?', nodes.inicio.options));
    return msgs;
  },
  onPick(s, id, inp) {
    // Cada jornada começa limpa (mantém só a saudação).
    s.data = { greeted: true };
    s.history = ['inicio'];
    if (id === 'contratar') {
      // "internet pra minha casa" / "pra minha loja": já responde o perfil e pula a pergunta.
      const falaDoLugar = inp && !inp.payload && /\b(casa|residencia|apartamento|apto|lar|familia|empresa|loja|lojinha|comercio|escritorio|negocio|cnpj|mei|firma|consultorio|mercado)\b/.test(nlu.norm(inp.text));
      const perfil = falaDoLugar ? nlu.escolher({ text: inp.text }, nodes.perfil.options) : null;
      if (perfil) return nodes.perfil.onPick(s, perfil);
      return go('perfil');
    }
    if (id === 'planos') return go('catalogo');
    return go('cliente');
  },
});

// ----- catálogo -----

const CATEGORIAS = [
  { id: 'internet', label: '🌐 Internet' },
  { id: 'tv', label: '📺 TV' },
  { id: 'movel', label: '📱 Móvel' },
  { id: 'fixo', label: '☎️ Telefone fixo' },
  { id: 'cameras', label: '📷 Câmeras' },
  { id: 'empresas', label: '🏢 Para empresas' },
];

nodes.catalogo = choiceNode({
  options: CATEGORIAS,
  prompt: () => [M.buttons('Qual tipo de plano você quer conhecer?', CATEGORIAS)],
  onPick(s, id) {
    s.data.categoria = id;
    return go('catalogo_cat');
  },
});

const NAV_CATALOGO = [
  { id: 'contratar', label: '✅ Quero contratar' },
  { id: 'outra', label: '🔎 Ver outra categoria' },
  MENU_BTN,
];

nodes.catalogo_cat = {
  kind: 'choice',
  enter(s) {
    const c = s.data.categoria;
    const msgs = [];
    if (c === 'internet') {
      msgs.push(M.text(`Nossos planos de internet são *100% fibra* e *simétricos* (upload igual ao download), com Modem Wi-Fi 6 e ${cat.internetInfo.testeGratisDias} dias para testar sem compromisso. 🚀`));
      msgs.push(M.cards(cat.internet.map((p) => cardInternet(p))));
    } else if (c === 'tv') {
      msgs.push(M.text(`📺 *Planos de TV* (preços no combo com internet):\n\n${cat.tv.map((t) => `• *${t.nome}* — ${t.canais} canais, ${t.telas} tela(s) — ${brl(t.preco)}`).join('\n')}\n\n➕ À la carte: ${cat.tvAdicionais.map((a) => `${a.nome} ${brl(a.preco)}`).join(' · ')}\n\n_${cat.tvInfo.nota}_`));
    } else if (c === 'movel') {
      msgs.push(M.text(`📱 *Planos móveis* — ligações e SMS ilimitados, 5G:\n\n${cat.movel.map((m) => `• *${m.nome}* — ${m.gb} GB — ${brl(m.preco)}`).join('\n')}\n\n_${cat.movelInfo.nota}_`));
    } else if (c === 'fixo') {
      msgs.push(M.text(`☎️ *Telefone fixo* a partir de *${brl(cat.fixo.preco)}/mês*.\n\nTarifas por minuto:\n${cat.fixo.tarifas.map((t) => `• ${t.tipo}: ${t.valor ? brl(t.valor) : 'grátis'}`).join('\n')}\n\nPortabilidade: ${cat.fixo.portabilidade.toLowerCase()} 😉`));
    } else if (c === 'cameras') {
      const cm = cat.cameras;
      msgs.push(M.text(`📷 *${cm.nome}* — ${cm.recursos.join(' · ')}\n\n${cm.modelos.map((m) => `• *${m.nome}* — ${brl(m.preco)}/mês\n  ${m.beneficios.join(' · ')}`).join('\n\n')}\n\n_${cm.nota}_`));
    } else {
      msgs.push(M.text(`🏢 *Coprel Telecom Empresas*\n\n${cat.pj.faixas.map((f) => `*${f.nome}* — ${f.indicado}\n${f.produtos.map((p) => `  • ${p}`).join('\n')}`).join('\n\n')}\n\nSuporte 24h, 7 dias por semana. Os valores são montados sob medida por um consultor.`));
    }
    const opts = c === 'internet' ? NAV_CATALOGO.slice(1) : NAV_CATALOGO;
    const pergunta = c === 'internet' ? 'Toque em *Escolher* no plano que gostou, ou:' : 'O que deseja fazer?';
    msgs.push(M.buttons(pergunta, opts));
    return msgs;
  },
  onInput(s, inp) {
    const c = s.data.categoria;
    const opts = [...(c === 'internet' ? cat.internet.map((p) => ({ id: p.id, label: p.nome })) : []), ...NAV_CATALOGO];
    const id = pick(inp, opts);
    if (!id) return retry(NAO_ENTENDI());
    if (id === 'outra') return go('catalogo');
    if (id === 'menu') return go('inicio');
    if (internetById(id)) {
      s.data.preferido = id;
      return go('perfil', M.text(`Ótima escolha! 😍 Antes de fechar, preciso confirmar se o *${internetById(id).nome}* chega no seu endereço.`));
    }
    if (c === 'empresas') {
      s.data.perfil = 'pj';
      return go('cep', M.text('Perfeito! Vou checar a disponibilidade no endereço da sua empresa. 🏢'));
    }
    return go('perfil');
  },
};

// ----- perfil e endereço -----

nodes.perfil = choiceNode({
  options: [
    { id: 'pf', label: '🏠 Para minha casa' },
    { id: 'pj', label: '🏢 Para minha empresa' },
  ],
  prompt: (s) => [M.buttons('A contratação é para sua casa ou para sua empresa?', nodes.perfil.options)],
  onPick(s, id) {
    s.data.perfil = id;
    const msg = id === 'pf' ? 'Show! Vamos encontrar o plano ideal pra sua casa. 🏡' : 'Ótimo! Temos soluções completas para empresas. 🏢';
    return go('cep', M.text(msg));
  },
});

nodes.cep = {
  kind: 'text',
  kindRetry: 'reenter',
  input: { placeholder: 'Digite o CEP (ex: 99010-100)', inputMode: 'numeric' },
  enter: () => [M.buttons('Primeiro, me informa o *CEP* do endereço de instalação 📍', [{ id: 'semcep', label: 'Não sei o CEP' }])],
  async onInput(s, inp) {
    if (inp.payload === 'semcep' || norm(inp.text).includes('nao sei')) {
      s.data.endereco = { cep: '' };
      return go('cidade');
    }
    const cep = V.cep(inp.text);
    if (!cep) return retry(M.text('Hmm, esse CEP não parece válido. Digite os 8 números, por exemplo: *99010-100*.'));
    const r = await buscarCep(cep);
    s.data.endereco = { cep };
    if (!r.encontrado) {
      return go('cidade', M.text(`Não encontrei o CEP *${V.fmt.cep(cep)}* na nossa área de cobertura.`));
    }
    Object.assign(s.data.endereco, { cidade: r.cidade, uf: r.uf, rua: r.rua, bairro: r.bairro, atendida: true });
    if (r.rua) return go('cep_confirma');
    return go('rua', M.text(`Encontrei: *${r.cidade}/${r.uf}* ✅`));
  },
};

const CIDADE_OUTRA = { id: 'outra', title: 'Minha cidade não está aqui', description: 'Cadastre interesse' };

nodes.cidade = {
  kind: 'choice',
  enter: () => [
    M.list('Em qual cidade fica o endereço?', 'Ver cidades', [
      { title: 'Cidades atendidas', rows: CIDADES.map((c) => ({ id: c.id, title: c.nome, description: c.uf })) },
      { title: 'Outras', rows: [CIDADE_OUTRA] },
    ]),
  ],
  onInput(s, inp) {
    const opts = [...CIDADES.map((c) => ({ id: c.id, label: c.nome })), { id: 'outra', label: CIDADE_OUTRA.title }];
    const id = pick(inp, opts);
    if (!id) return retry(NAO_ENTENDI());
    s.data.endereco = s.data.endereco || { cep: '' };
    if (id === 'outra') return go('cidade_outra');
    const c = CIDADES.find((x) => x.id === id);
    Object.assign(s.data.endereco, { cidade: c.nome, uf: c.uf, atendida: true });
    return go('rua');
  },
};

nodes.cidade_outra = {
  kind: 'text',
  input: { placeholder: 'Ex: Santa Maria/RS' },
  enter: () => [M.text('Qual é a sua cidade?')],
  onInput(s, inp) {
    const t = String(inp.text || '').trim();
    if (t.length < 3) return retry(M.text('Me diz o nome da cidade, por favor. 🙂'));
    const [cidade, uf] = t.split('/').map((x) => x.trim());
    Object.assign(s.data.endereco, { cidade, uf: (uf || 'RS').toUpperCase(), atendida: false });
    return go('viabilidade');
  },
};

nodes.cep_confirma = choiceNode({
  options: [
    { id: 'sim', label: '👍 Sim, está certo' },
    { id: 'nao', label: '✏️ Corrigir CEP' },
  ],
  prompt(s) {
    const e = s.data.endereco;
    return [M.buttons(`Encontrei: *${e.rua}*, ${e.bairro} – ${e.cidade}/${e.uf}. Está certo?`, nodes.cep_confirma.options)];
  },
  onPick: (s, id) => (id === 'sim' ? go('numero') : go('cep')),
});

nodes.rua = {
  kind: 'text',
  input: { placeholder: 'Rua, avenida ou linha' },
  enter: () => [M.text('Qual é o nome da *rua* (ou avenida / linha, se for interior)?')],
  onInput(s, inp) {
    const t = String(inp.text || '').trim();
    if (t.length < 3) return retry(M.text('Pode escrever o nome completo da rua? 🙂'));
    s.data.endereco.rua = t;
    return go('numero');
  },
};

nodes.numero = {
  kind: 'text',
  input: { placeholder: 'Ex: 123 ou S/N' },
  enter: () => [M.buttons('E o *número*?', [{ id: 'sn', label: 'Sem número (S/N)' }])],
  onInput(s, inp) {
    const t = String(inp.text || '').trim();
    const n = norm(t);
    if (inp.payload === 'sn' || /^s\/?n$/i.test(t) || /\b(sem numero|nao tem numero|s\/n)\b/.test(n)) {
      s.data.endereco.numero = 'S/N';
      return go('complemento');
    }
    // "120", "é o 120", "nº 120 B", "120 apto 3", "numero 45, casa dos fundos"
    const m = t.match(/(?:^|\s|n[º°o.]?\s*|numero\s*|número\s*)(\d{1,6})(?:\s?([A-Za-z])(?![A-Za-z]))?(?:[\s,;-]+(.+))?$/i);
    if (!m) return retry(M.text('Digite só o número, por exemplo *120*, ou toque em *Sem número*.'));
    s.data.endereco.numero = `${m[1]}${m[2] ? m[2].toUpperCase() : ''}`;
    const resto = (m[3] || '').trim();
    if (resto && /\b(ap(to|artamento)?|bloco|bl|casa|sala|fundos|andar|lote|torre|cj|conjunto|loja|kit)\b/i.test(resto)) {
      s.data.endereco.complemento = resto.slice(0, 60);
      return go('zona', M.text(`Anotei: nº *${s.data.endereco.numero}*, ${s.data.endereco.complemento}. 👍`));
    }
    return go('complemento');
  },
  kindRetry: 'reenter',
};

nodes.complemento = {
  kind: 'text',
  kindRetry: 'reenter',
  input: { placeholder: 'Apto, bloco, sala... ' },
  enter: () => [M.buttons('Tem *complemento*? (apto, bloco, sala...) Digite ou toque abaixo:', [{ id: 'sem', label: 'Sem complemento' }])],
  onInput(s, inp) {
    const t = String(inp.text || '').trim();
    if (inp.payload === 'sem' || ['nao', 'sem', 'nenhum', 'n', 'nao tem', 'nao possui', 'sem complemento', 'nada', 'e casa', 'casa', 'nao precisa'].includes(norm(t)) || nlu.ehNao(t)) {
      s.data.endereco.complemento = '';
    } else {
      if (t.length > 60) return retry(M.text('Complemento muito longo, pode resumir? (até 60 caracteres)'));
      s.data.endereco.complemento = t;
    }
    return go('zona');
  },
};

nodes.zona = choiceNode({
  options: [
    { id: 'urbana', label: '🏙️ Área urbana' },
    { id: 'rural', label: '🌾 Área rural (interior)' },
  ],
  prompt: () => [M.buttons('O endereço fica na área urbana ou rural?', nodes.zona.options)],
  onPick(s, id) {
    s.data.endereco.zona = id;
    return go('viabilidade');
  },
});

// ----- viabilidade -----

nodes.viabilidade = {
  noHistory: true,
  async enter(s) {
    const e = s.data.endereco;
    const msgs = [];
    if (e.atendida) {
      msgs.push(M.text(`Anotado! 📝 ${textoEndereco(e)}`));
      msgs.push(M.status('Consultando a disponibilidade da rede de fibra no seu endereço…', 3000));
    } else {
      msgs.push(M.status(`Consultando a cobertura em ${e.cidade}…`, 2500));
    }
    const r = await consultarViabilidade(e);
    s.data.viab = r;

    if (r.status === 'fora_area') return { messages: msgs, next: 'viab_fora' };
    if (r.status === 'sem_fibra') return { messages: msgs, next: 'viab_rural' };

    msgs.push(M.text(`Boa notícia! 🎉 Temos *${r.tecnologia.toLowerCase()}* no seu endereço, com velocidade de até *${velocidade(r.maxMega)}*.`));

    if (s.data.perfil === 'pj') return { messages: msgs, next: 'pj_cnpj' };

    // Mudança de endereço depois de escolher o plano.
    const atual = internetById(s.data.plano);
    if (atual) {
      if (atual.mega <= r.maxMega) {
        msgs.push(M.text(`E o seu plano *${atual.nome}* continua disponível nesse endereço. 👍`));
        return { messages: msgs, next: dadosCompletos(s.data.cliente) ? 'resumo' : 'adicionais' };
      }
      msgs.push(M.text(`Só que o *${atual.nome}* não chega nesse endereço, vamos escolher outro. 😉`));
      s.data.plano = null;
      return { messages: msgs, next: s.data.uso ? 'recomendacao' : 'uso' };
    }
    return { messages: msgs, next: 'uso' };
  },
};

nodes.viab_rural = choiceNode({
  options: [
    { id: 'satelite', label: '🛰️ Quero saber do satélite' },
    { id: 'outro', label: '📍 Tentar outro endereço' },
    MENU_BTN,
  ],
  prompt: () => [
    M.text('Ainda não chegamos com fibra nesse ponto do interior. 😕'),
    M.buttons(`Mas temos *${cat.satelite.nome}*, que funciona em qualquer lugar (${cat.satelite.velocidade}). Quer que um consultor te apresente essa opção?`, nodes.viab_rural.options),
  ],
  onPick(s, id) {
    if (id === 'satelite') {
      s.data.leadTipo = 'satelite';
      return go('lead_nome');
    }
    if (id === 'outro') return go('cep');
    return go('inicio');
  },
});

nodes.viab_fora = choiceNode({
  options: [
    { id: 'espera', label: '🔔 Entrar na lista de espera' },
    { id: 'outro', label: '📍 Tentar outro endereço' },
    MENU_BTN,
  ],
  prompt: (s) => [
    M.buttons(`Que pena! Ainda não atendemos *${s.data.endereco.cidade}*. 😔 Posso te colocar na lista de espera e te avisar assim que chegarmos?`, nodes.viab_fora.options),
  ],
  onPick(s, id) {
    if (id === 'espera') {
      s.data.leadTipo = 'lista_espera';
      return go('lead_nome');
    }
    if (id === 'outro') return go('cep');
    return go('inicio');
  },
});

nodes.lead_nome = {
  kind: 'text',
  input: { placeholder: 'Seu nome' },
  enter: () => [M.text('Qual é o seu nome?')],
  onInput(s, inp) {
    const t = String(inp.text || '').trim();
    if (t.length < 2) return retry(M.text('Me diz seu nome, por favor. 🙂'));
    s.data.lead = { nome: t };
    return go('lead_tel');
  },
};

nodes.lead_tel = {
  kind: 'text',
  input: { placeholder: '(54) 99999-9999', inputMode: 'tel' },
  enter: (s) => [M.text(`Prazer, ${s.data.lead.nome.split(' ')[0]}! Qual o seu *celular com DDD*?`)],
  onInput(s, inp) {
    const cel = V.celular(inp.text);
    if (!cel) return retry(M.text('Esse número não parece válido. Digite com DDD, ex: *(54) 99999-9999*.'));
    s.data.lead.celular = cel;
    const reg = pedidos.salvar({
      tipo: s.data.leadTipo,
      protocolo: pedidos.protocolo(s.data.leadTipo === 'satelite' ? 'SAT' : 'ESP'),
      contato: s.data.lead,
      endereco: s.data.endereco,
      viabilidade: s.data.viab,
    });
    s.data.protocolo = reg.protocolo;
    return go('lead_fim');
  },
};

nodes.lead_fim = choiceNode({
  options: [{ id: 'menu', label: '🏠 Voltar ao menu' }],
  prompt(s) {
    const txt = s.data.leadTipo === 'satelite'
      ? 'Pronto! ✅ Um consultor vai te chamar para apresentar a internet via satélite.'
      : `Pronto! ✅ Você está na lista de espera de *${s.data.endereco.cidade}*. Avisaremos assim que a fibra chegar aí.`;
    return [M.text(txt), M.buttons(`Seu protocolo: *${s.data.protocolo}*`, [{ id: 'menu', label: '🏠 Voltar ao menu' }])];
  },
  onPick: () => go('inicio'),
});

// ----- PF: descoberta e oferta -----

const USOS = [
  { id: 'navegar', title: 'Navegar e redes sociais', description: 'WhatsApp, redes sociais, estudos' },
  { id: 'streaming', title: 'Streaming e home office', description: 'Filmes em 4K, videochamadas' },
  { id: 'games', title: 'Jogos online', description: 'Baixa latência e IP público' },
  { id: 'casa', title: 'Casa cheia', description: 'Muitos aparelhos ao mesmo tempo' },
];

nodes.uso = {
  kind: 'choice',
  enter: () => [M.list('Pra eu te indicar o plano ideal: como a internet vai ser *mais usada* na sua casa?', 'Escolher uso', [{ title: 'Uso principal', rows: USOS }])],
  onInput(s, inp) {
    const id = pick(inp, USOS.map((u) => ({ id: u.id, label: u.title })));
    if (!id) return retry(NAO_ENTENDI());
    s.data.uso = id;
    return go('pessoas');
  },
};

const PESSOAS = [
  { id: '1-2', label: '👤 1 a 2 pessoas' },
  { id: '3-4', label: '👨‍👩‍👦 3 a 4 pessoas' },
  { id: '5+', label: '👨‍👩‍👧‍👦 5 ou mais' },
];

nodes.pessoas = choiceNode({
  options: PESSOAS,
  prompt: () => [M.buttons('E quantas pessoas moram com você (contando você)?', PESSOAS)],
  onPick(s, id) {
    s.data.pessoas = id;
    return go('recomendacao');
  },
});

nodes.recomendacao = {
  kind: 'choice',
  enter(s) {
    const max = s.data.viab.maxMega;
    const viaveis = planosViaveis(max);
    const preferido = internetById(s.data.preferido);
    const rec = recomendar(s.data.uso, s.data.pessoas, max);
    s.data.recomendado = rec.id;

    const msgs = [];
    if (preferido && preferido.mega <= max && preferido.id !== rec.id) {
      msgs.push(M.text(`O *${preferido.nome}* que você escolheu está disponível. 👍`));
    }
    msgs.push(M.text(`Pelo que você me contou, recomendo o *${rec.nome}* ⭐ — ideal ${MOTIVO[s.data.uso] || 'para o seu dia a dia'}.`));
    if (max < 1000) msgs.push(M.text(`_No seu endereço a velocidade máxima é ${velocidade(max)}, então mostrei só os planos disponíveis._`));

    const ordenados = [rec, ...viaveis.filter((p) => p.id !== rec.id).sort((a, b) => a.preco - b.preco)];
    msgs.push(M.cards(ordenados.map((p) => cardInternet(p, p.id === rec.id ? 'Recomendado' : p.id === preferido?.id ? 'Sua escolha' : null))));
    msgs.push(M.text(`Todos com ${cat.internetInfo.testeGratisDias} dias de teste sem compromisso. Use as setas ‹ › (ou arraste) para ver todas as opções e toque em *Escolher*. 👆`));
    return msgs;
  },
  onInput(s, inp) {
    const viaveis = planosViaveis(s.data.viab.maxMega);
    const id = escolherPlano(inp, viaveis, s.data.recomendado) || pick(inp, viaveis.map((p) => ({ id: p.id, label: p.nome })));
    if (!id) return retry(NAO_ENTENDI());
    s.data.plano = id;
    return go(prepararUpsell(s, 'internet') ? 'upsell' : 'adicionais', M.text(`Perfeito! *${internetById(id).nome}* selecionado ✅`));
  },
  kindRetry: 'say',
};

// Entende "o de 600", "1 giga", "o mais barato", "o recomendado", "o play de 400", "gamer"…
function escolherPlano(inp, planos, recomendadoId) {
  if (inp.payload || !inp.text) return null;
  const n = norm(inp.text);
  if (/\b(recomendad[oa]|indicad[oa]|esse que (voce|vc) (indicou|recomendou)|o seu|sugerid[oa]|o primeiro)\b/.test(n) && planos.some((p) => p.id === recomendadoId)) return recomendadoId;
  if (/\b(mais barat[oa]|mais em conta|menor preco|mais simples|mais economic[oa])\b/.test(n)) return [...planos].sort((a, b) => a.preco - b.preco)[0].id;
  if (/\b(mais rapid[oa]|mais veloz|melhor (plano|de todos)|mais complet[oa]|top de linha|o mais caro)\b/.test(n)) return [...planos].sort((a, b) => b.mega - a.mega || b.preco - a.preco)[0].id;

  let mega = null;
  if (/\b(1|um)\s?(giga|gb|g)\b|\b1000\b|\bgiga\b|\bmil\b/.test(n)) mega = 1000;
  else {
    const num = n.match(/\b(400|600)\b/);
    if (num) mega = Number(num[1]);
  }
  const familias = { play: /\bplay\b/, prime: /\bprime\b/, gamer: /\b(gamer|game|jogo)/, residencial: /\bresidencial\b/ };
  const fam = Object.keys(familias).find((f) => familias[f].test(n));
  const combo = /\bcombo\b/.test(n);
  let cands = planos.filter((p) => (mega ? p.mega === mega : true) && (fam ? p.familia === fam : true));
  const soCombo = cands.filter((p) => /combo/i.test(p.nome));
  if (combo && soCombo.length) cands = soCombo;
  if (!mega && !fam) return null;
  if (!cands.length) return null;
  if (cands.length === 1) return cands[0].id;
  // Vários com a mesma velocidade: prefere o recomendado; senão o mais barato.
  if (cands.some((p) => p.id === recomendadoId)) return recomendadoId;
  return [...cands].sort((a, b) => a.preco - b.preco)[0].id;
}

// ----- upsell -----

// Ofertas uma de cada vez: primeiro o nobreak, depois câmeras, e só então
// o resumo do combo com duas opções (incluir mais itens ou continuar).

// Itens que dá para incluir pelo menu (mostrados numa lista, não em vários botões).
function itensMenuAdicionais(d) {
  const rows = [
    { id: 'tv', title: d.tv ? '📺 Trocar TV' : '📺 TV', description: `A partir de ${brl(Math.min(...cat.tv.map((t) => t.preco)))}/mês no combo` },
    { id: 'movel', title: d.movel ? '📱 Trocar móvel' : '📱 Móvel', description: `A partir de ${brl(Math.min(...cat.movel.map((m) => m.preco)))}/mês, 5G` },
  ];
  if (!d.fixo) rows.push({ id: 'fixo', title: '☎️ Telefone fixo', description: `${brl(cat.fixo.preco)}/mês` });
  if (cat.cameras) rows.push({ id: 'camera', title: qtdCameras(d) ? '📷 Alterar câmeras' : '📷 Câmeras de segurança', description: `A partir de ${brl(menorPrecoCamera())}/mês` });
  if (cat.nobreak && !d.nobreak) rows.push({ id: 'nobreak', title: '🔋 Nobreak para modem', description: cat.nobreak.preco == null ? 'Internet ligada sem luz' : `${brl(cat.nobreak.preco)}/mês` });
  if (temAdicionais(d)) rows.push({ id: 'limpar', title: '🗑️ Remover adicionais', description: 'Fica só a internet' });
  return rows;
}

const BOTOES_ADICIONAIS = [
  { id: 'mais', label: '➕ Incluir TV, móvel ou fixo' },
  { id: 'seguir', label: '➡️ Continuar' },
];

nodes.adicionais = choiceNode({
  // Aceita também os itens do menu (por toque na lista ou digitando o nome).
  options: (s) => [...BOTOES_ADICIONAIS, ...itensMenuAdicionais(s.data).map((r) => ({ id: r.id, label: r.title }))],
  prompt(s) {
    const d = s.data;
    if (cat.nobreak && !d.nobreak && !d.ofertaNobreak) {
      d.ofertaNobreak = true;
      return { messages: [], next: 'nobreak' };
    }
    if (cat.cameras && !qtdCameras(d) && !d.ofertaCamera) {
      d.ofertaCamera = true;
      return { messages: [], next: 'oferta_camera' };
    }
    return [M.buttons(`🧾 *Seu pedido até agora:*\n\n${textoItens(d)}`, BOTOES_ADICIONAIS)];
  },
  onPick(s, id) {
    if (id === 'mais') return go('adicionais_menu');
    if (id === 'tv') return go('tv');
    if (id === 'movel') return go('movel');
    if (id === 'fixo') return go('fixo');
    if (id === 'camera') return go('camera');
    if (id === 'nobreak') return go('nobreak');
    if (id === 'limpar') {
      Object.assign(s.data, SEM_ADICIONAIS);
      return go('adicionais', M.text('Adicionais removidos. 👌'));
    }
    return go(dadosCompletos(s.data.cliente) ? 'resumo' : 'dados_nome');
  },
});

nodes.adicionais_menu = {
  kind: 'choice',
  noHistory: true,
  enter: (s) => [
    M.list('O que você quer incluir? 👇', 'Ver opções', [
      { title: 'Adicionais', rows: itensMenuAdicionais(s.data) },
      { title: 'Pedido', rows: [{ id: 'seguir', title: '➡️ Nada, continuar', description: 'Seguir com o pedido' }] },
    ]),
  ],
  onInput(s, inp) {
    const opts = [...itensMenuAdicionais(s.data).map((r) => ({ id: r.id, label: r.title })), { id: 'seguir', label: 'Continuar' }];
    const id = pick(inp, opts);
    if (!id) return retry(NAO_ENTENDI());
    return nodes.adicionais.onPick(s, id);
  },
  kindRetry: 'reenter',
};

nodes.tv = {
  kind: 'choice',
  enter: () => [
    M.list('Escolha o seu pacote de TV (preços no combo). Todos com app grátis e até 3 dias de programação para voltar:', 'Ver pacotes', [
      { title: 'Pacotes de TV', rows: cat.tv.map((t) => ({ id: t.id, title: `${t.nome} — ${brl(t.preco)}`, description: `${t.canais} canais · ${t.telas} tela(s) · ${t.extras.join(' · ')}` })) },
      { title: 'Outras', rows: [{ id: 'semtv', title: 'Sem TV', description: 'Remover a TV do pedido' }] },
    ]),
  ],
  onInput(s, inp) {
    const opts = [...cat.tv.map((t) => ({ id: t.id, label: t.nome })), { id: 'semtv', label: 'Sem TV' }];
    const id = pick(inp, opts);
    if (!id) return retry(NAO_ENTENDI());
    if (id === 'semtv') {
      Object.assign(s.data, { tv: null, tvAdicionais: [] });
      return go('adicionais');
    }
    s.data.tv = id;
    return go(prepararUpsell(s, 'tv') ? 'upsell' : 'tv_extras', M.text(`*TV ${tvById(id).nome}* adicionada 📺`));
  },
};

nodes.tv_extras = {
  kind: 'choice',
  enter: () => [M.multi('Quer incluir algum pacote à la carte? Marque e confirme (ou confirme sem marcar nada):', cat.tvAdicionais.map((a) => ({ id: a.id, label: `${a.nome} — ${brl(a.preco)}` })), 'Confirmar')],
  onInput(s, inp) {
    let ids = [];
    if (inp.payload && inp.payload.startsWith('multi:')) {
      ids = inp.payload.slice(6).split(',').filter(Boolean);
    } else {
      const n = norm(inp.text);
      if (!['nao', 'nenhum', 'nada', 'sem', 'n'].includes(n)) {
        ids = cat.tvAdicionais.filter((a) => n.includes(norm(a.id)) || n.includes(norm(a.nome).split(' ')[1] || '')).map((a) => a.id);
        if (!ids.length) return retry(M.text('Marque os pacotes e toque em *Confirmar*, ou responda *não*.'));
      }
    }
    s.data.tvAdicionais = ids.filter((id) => tvAddById(id));
    return go('adicionais');
  },
};

nodes.movel = {
  kind: 'choice',
  enter: () => [
    M.list('Escolha o plano móvel. Todos com ligações e SMS ilimitados e 5G:', 'Ver planos', [
      { title: 'Planos móveis', rows: cat.movel.map((m) => ({ id: m.id, title: `${m.nome} ${m.gb} GB — ${brl(m.preco)}`, description: '1 SIM · ligações e SMS ilimitados' })) },
      { title: 'Outras', rows: [{ id: 'semmovel', title: 'Sem móvel', description: 'Remover do pedido' }] },
    ]),
  ],
  onInput(s, inp) {
    const opts = [...cat.movel.map((m) => ({ id: m.id, label: `${m.nome} ${m.gb} GB` })), { id: 'semmovel', label: 'Sem móvel' }];
    const id = pick(inp, opts);
    if (!id) return retry(NAO_ENTENDI());
    s.data.movel = id === 'semmovel' ? null : id;
    if (s.data.movel && prepararUpsell(s, 'movel')) return go('upsell', M.text(`*Móvel ${movelById(id).nome}* adicionado 📱`));
    return go('adicionais', id === 'semmovel' ? M.text('Ok, sem móvel. 👌') : M.text(`*Móvel ${movelById(id).nome}* adicionado 📱`));
  },
};

nodes.fixo = choiceNode({
  options: [
    { id: 'add', label: '✅ Adicionar fixo' },
    { id: 'nao', label: 'Agora não' },
  ],
  prompt: () => [
    M.buttons(`☎️ *${cat.fixo.nome}* — ${brl(cat.fixo.preco)}/mês\n\n${cat.fixo.tarifas.map((t) => `• ${t.tipo}: ${t.valor ? `${brl(t.valor)}/min` : 'grátis'}`).join('\n')}\n• Portabilidade: grátis`, [
      { id: 'add', label: '✅ Adicionar fixo' },
      { id: 'nao', label: 'Agora não' },
    ]),
  ],
  onPick(s, id) {
    s.data.fixo = id === 'add';
    return go('adicionais');
  },
});

// ----- câmeras e nobreak -----

function opcoesModeloCamera(s) {
  const opts = cat.cameras.modelos.map((m) => ({ id: m.id, label: m.nome }));
  if (qtdCameras(s.data)) opts.push({ id: 'pronto', label: '✅ Pronto, seguir' });
  opts.push({ id: 'nao', label: qtdCameras(s.data) ? 'Remover câmeras' : 'Agora não' });
  return opts;
}

function textoCamerasNoPedido(d) {
  const itens = Object.entries(camerasDoPedido(d)).filter(([, q]) => q > 0);
  return itens.map(([id, q]) => `${q}× ${cameraById(id).nome}`).join(', ');
}

nodes.camera = {
  kind: 'choice',
  enter(s) {
    const cm = cat.cameras;
    const msgs = [];
    const noPedido = textoCamerasNoPedido(s.data);
    if (!noPedido) {
      msgs.push(M.text(`📷 *${cm.nome}*\n${cm.descricao}\n\n✅ ${cm.recursos.join(' · ')}\n\n_${cm.nota}_`));
    }
    const outras = [];
    if (noPedido) outras.push({ id: 'pronto', title: '✅ Pronto, seguir', description: `No pedido: ${noPedido}` });
    outras.push({ id: 'nao', title: noPedido ? '🗑️ Remover câmeras' : 'Agora não', description: noPedido ? 'Tirar as câmeras do pedido' : 'Seguir sem câmeras' });
    msgs.push(
      M.list(noPedido ? `📷 No pedido: *${noPedido}*.\nQuer incluir outro modelo?` : 'Qual câmera combina com você? (valor mensal por câmera)', 'Ver câmeras', [
        { title: 'Câmeras', rows: cm.modelos.map((m) => ({ id: m.id, title: `${m.nome} — ${brl(m.preco)}`, description: m.beneficios.slice(0, 2).join(' · ') })) },
        { title: 'Outras', rows: outras },
      ]),
    );
    return msgs;
  },
  onInput(s, inp) {
    const id = escolherCamera(inp) || pick(inp, opcoesModeloCamera(s));
    if (!id) return retry(NAO_ENTENDI());
    if (id === 'nao') {
      s.data.cameras = {};
      return go('adicionais', M.text('Ok, sem câmeras. 👌'));
    }
    if (id === 'pronto') return go('adicionais');
    s.data.camModelo = id;
    // "quero 2 internas": já vem com a quantidade
    const n = inp.payload ? null : nlu.numeroNoTexto(norm(inp.text));
    if (n && n >= 1 && n <= cat.cameras.maxQtd) return definirCameras(s, id, n);
    return go('camera_qtd');
  },
  kindRetry: 'reenter',
};

// Entende o modelo pelo jeito que a pessoa descreve o lugar ou o uso.
function escolherCamera(inp) {
  if (inp.payload || !inp.text) return null;
  const n = norm(inp.text);
  if (/\b360\b|giratori|que gira|gira (tudo|pra todo)|sem ponto cego/.test(n)) return 'cam360';
  if (/\binterna|dentro de casa|\bbab[ae]\b|baba eletronica|\bbebe\b|nenem|\bsala\b|\bquarto\b|\bpet\b|cachorro|gato|cozinha/.test(n)) return 'caminterna';
  if (/\bfixa\b|externa fixa|garagem|quintal|portao|fachada|frente da casa|patio|calcada/.test(n)) return 'camfixa';
  return null;
}

function definirCameras(s, id, qtd) {
  s.data.cameras = { ...camerasDoPedido(s.data), [id]: qtd };
  if (!qtd) delete s.data.cameras[id];
  delete s.data.camModelo;
  const cm = cameraById(id);
  const msg = qtd ? `${qtd}× *${cm.nome}* no pedido 📷 (${brl(cm.preco * qtd)}/mês)` : `${cm.nome} removida. 👌`;
  return go('camera_mais', M.text(msg));
}

nodes.camera_qtd = {
  kind: 'choice',
  noHistory: true,
  enter(s) {
    const cm = cameraById(s.data.camModelo);
    return [M.buttons(`📷 *${cm.nome}* — ${brl(cm.preco)}/mês cada\n${cm.beneficios.map((b) => `• ${b}`).join('\n')}\n\nQuantas você quer?`, opcoesQtdCamera(s))];
  },
  onInput(s, inp) {
    const id = pick(inp, opcoesQtdCamera(s));
    if (!id) return retry(NAO_ENTENDI());
    if (id === 'voltar') return go('camera');
    return definirCameras(s, s.data.camModelo, id === 'tirar' ? 0 : Number(id.slice(1)));
  },
  kindRetry: 'reenter',
};

function opcoesQtdCamera(s) {
  const opts = Array.from({ length: cat.cameras.maxQtd }, (_, i) => ({ id: `q${i + 1}`, label: `${i + 1}` }));
  if (camerasDoPedido(s.data)[s.data.camModelo]) opts.push({ id: 'tirar', label: 'Tirar este modelo' });
  opts.push({ id: 'voltar', label: '↩️ Outro modelo' });
  return opts;
}

nodes.camera_mais = choiceNode({
  noHistory: true,
  options: [
    { id: 'outro_modelo', label: '➕ Outro modelo' },
    { id: 'seguir', label: '✅ Seguir' },
  ],
  prompt: () => [M.buttons('Quer incluir câmera de outro modelo?', nodes.camera_mais.options)],
  onPick: (s, id) => go(id === 'outro_modelo' ? 'camera' : 'adicionais'),
});

nodes.nobreak = choiceNode({
  options: [
    { id: 'add', label: '✅ Quero o nobreak' },
    { id: 'nao', label: 'Agora não' },
  ],
  // Uma única mensagem, com o gancho conforme o uso do cliente.
  prompt(s) {
    const nb = cat.nobreak;
    const gancho = {
      games: 'Pra sua partida não cair quando falta luz: 🎮',
      streaming: 'Pra série e o home office não pararem quando falta luz: 🎬',
      casa: 'Com a casa cheia, ninguém fica sem internet quando falta luz: 🏠',
    }[s.data.uso] || 'Uma dica pra sua internet não parar quando falta luz: 💡';
    const preco = nb.preco == null ? '_valor confirmado pela nossa equipe_' : `*${brl(nb.preco)}/mês*`;
    const txt = `${gancho}\n\n🔋 *${nb.nome}* — ${preco}\n${nb.beneficios.slice(0, 3).map((b) => `• ${b}`).join('\n')}\n\nQuer incluir no seu combo?`;
    return [M.buttons(txt, nodes.nobreak.options)];
  },
  onPick(s, id) {
    s.data.nobreak = id === 'add';
    return s.data.nobreak ? go('adicionais', M.text('Nobreak incluído 🔋')) : go('adicionais');
  },
});

nodes.oferta_camera = choiceNode({
  noHistory: true,
  options: [
    { id: 'sim', label: '📷 Tenho interesse' },
    { id: 'nao', label: 'Agora não' },
  ],
  prompt: () => [M.buttons(`E pra aproveitar o combo: tem interesse em *câmeras de segurança*? 📷\n${cat.cameras.descricao}\nA partir de *${brl(menorPrecoCamera())}/mês* por câmera, com instalação e app inclusos.`, nodes.oferta_camera.options)],
  onPick: (s, id) => go(id === 'sim' ? 'camera' : 'adicionais'),
});

const SEM_ADICIONAIS = { tv: null, tvAdicionais: [], movel: null, fixo: false, cameras: {}, nobreak: false };
const temAdicionais = (d) => Boolean(d.tv || d.movel || d.fixo || qtdCameras(d) || d.nobreak);

// ----- upsell (oferta de um degrau acima, só quando a diferença é pequena) -----

const extrasNovos = (de, para) => (para.extras || []).filter((e) => !(de.extras || []).includes(e));

function melhorUpgrade(tipo, s) {
  const o = cat.ofertas || {};
  if (tipo === 'internet') {
    const de = internetById(s.data.plano);
    const max = s.data.viab ? s.data.viab.maxMega : 1000;
    const c = cat.internet
      .filter((p) => p.preco > de.preco && p.preco - de.preco <= (o.upsellInternetMaxDelta ?? 25) && p.mega >= de.mega && p.mega <= max)
      .filter((p) => (de.extras || []).every((e) => p.extras.includes(e)) && (p.mega > de.mega || extrasNovos(de, p).length))
      .sort((a, b) => a.preco - b.preco)[0];
    if (!c) return null;
    const ganhos = [];
    if (c.mega > de.mega) ganhos.push(`Velocidade ${c.mega >= de.mega * 2 ? 'dobra' : 'sobe'} para *${velocidade(c.mega)}*`);
    ganhos.push(...extrasNovos(de, c).map((e) => `*${e}*`));
    return { de, para: c, ganhos, campo: 'plano' };
  }
  if (tipo === 'tv') {
    const de = tvById(s.data.tv);
    const c = cat.tv.filter((p) => p.preco > de.preco && p.preco - de.preco <= (o.upsellTvMaxDelta ?? 30)).sort((a, b) => a.preco - b.preco)[0];
    if (!c) return null;
    const ganhos = [`*+${c.canais - de.canais} canais* (${c.canais} no total)`];
    if (c.telas > de.telas) ganhos.push(`*${c.telas} telas* simultâneas`);
    return { de: { ...de, nome: `TV ${de.nome}` }, para: { ...c, nome: `TV ${c.nome}` }, ganhos, campo: 'tv' };
  }
  if (tipo === 'movel') {
    const de = movelById(s.data.movel);
    const c = cat.movel.filter((p) => p.preco > de.preco && p.preco - de.preco <= (o.upsellMovelMaxDelta ?? 15)).sort((a, b) => a.preco - b.preco)[0];
    if (!c) return null;
    return { de: { ...de, nome: `Móvel ${de.nome}` }, para: { ...c, nome: `Móvel ${c.nome}` }, ganhos: [`*${c.gb} GB* em vez de ${de.gb} GB (+${c.gb - de.gb} GB)`], campo: 'movel' };
  }
  return null;
}

const UPSELL_PROXIMO = { internet: 'adicionais', tv: 'tv_extras', movel: 'adicionais' };

// Prepara a oferta e diz se vale mostrar (cada item é oferecido no máximo uma vez).
function prepararUpsell(s, tipo) {
  const atual = s.data[{ internet: 'plano', tv: 'tv', movel: 'movel' }[tipo]];
  s.data.upsellVisto = s.data.upsellVisto || [];
  if (s.data.upsellVisto.includes(atual)) return false;
  const up = melhorUpgrade(tipo, s);
  if (!up) return false;
  s.data.upsellVisto.push(atual);
  s.data.upsell = { tipo, campo: up.campo, de: up.de.id, para: up.para.id, deNome: up.de.nome, paraNome: up.para.nome, delta: Math.round((up.para.preco - up.de.preco) * 100) / 100, ganhos: up.ganhos };
  return true;
}

const opcoesUpsell = (u) => [
  { id: 'aceitar', label: `⬆️ Quero o ${u.paraNome}` },
  { id: 'manter', label: `Manter ${u.deNome}` },
];

nodes.upsell = choiceNode({
  noHistory: true,
  options: (s) => opcoesUpsell(s.data.upsell),
  prompt(s) {
    const u = s.data.upsell;
    return [M.buttons(`✨ Por só *+${brl(u.delta)}/mês* você leva o *${u.paraNome}*:\n${u.ganhos.map((g) => `• ${g}`).join('\n')}\n\nQuer aproveitar?`, opcoesUpsell(u))];
  },
  onPick(s, id) {
    const u = s.data.upsell;
    s.data.upsell = null;
    if (id === 'aceitar') {
      s.data[u.campo] = u.para;
      return go(UPSELL_PROXIMO[u.tipo], M.text(`Boa escolha! 🎉 Trocado para *${u.paraNome}*.`));
    }
    return go(UPSELL_PROXIMO[u.tipo], M.text(`Sem problemas, mantive o *${u.deNome}*. 👍`));
  },
});

// Aceita respostas livres na oferta: "sim/quero" aceita, "não/agora não" mantém.
{
  const base = nodes.upsell.onInput;
  nodes.upsell.onInput = (s, inp) => {
    const n = norm(inp.text);
    if (!inp.payload && /^(sim|s|quero|pode ser|bora|claro|aceito|ok)\b/.test(n)) return nodes.upsell.onPick(s, 'aceitar');
    if (!inp.payload && /^(nao|n|agora nao|deixa|dispenso|nao quero|so esse|manter)\b/.test(n)) return nodes.upsell.onPick(s, 'manter');
    return base(s, inp);
  };
}

// ----- downsell (cliente acha caro: oferece alternativas antes de perder a venda) -----

function opcoesDownsell(s) {
  const d = s.data;
  const opts = [];
  const atual = internetById(d.plano);
  if (atual) {
    const max = d.viab ? d.viab.maxMega : 1000;
    const maisBarato = cat.internet.filter((p) => p.preco < atual.preco && p.mega <= max).sort((a, b) => b.preco - a.preco)[0];
    if (maisBarato) opts.push({ id: `plano:${maisBarato.id}`, label: `💸 ${maisBarato.nome} (−${brl(atual.preco - maisBarato.preco)})`, economia: atual.preco - maisBarato.preco });
  }
  const { itens } = itensPedido(d);
  const extras = itens.filter((i) => i.tipo !== 'internet');
  if (extras.length) {
    const eco = extras.reduce((a, i) => a + (i.preco || 0), 0);
    opts.push({ id: 'semadicionais', label: `🗑️ Tirar adicionais (−${brl(eco)})`, economia: eco });
  }
  if (d.tv && d.tv !== cat.tv[0].id) {
    const tvAtual = tvById(d.tv);
    const tvMenor = cat.tv.filter((t) => t.preco < tvAtual.preco).sort((a, b) => b.preco - a.preco)[0];
    if (tvMenor) opts.push({ id: `tv:${tvMenor.id}`, label: `📺 TV ${tvMenor.nome} (−${brl(tvAtual.preco - tvMenor.preco)})`, economia: tvAtual.preco - tvMenor.preco });
  }
  opts.push({ id: 'manter', label: '👍 Manter meu pedido' });
  return opts;
}

nodes.downsell = {
  kind: 'choice',
  noHistory: true,
  enter(s) {
    const opts = opcoesDownsell(s);
    if (opts.length === 1) {
      return {
        messages: [M.text(`Entendo! 💙 Esse já é o nosso plano mais em conta no seu endereço. Lembre que você tem *${cat.internetInfo.testeGratisDias} dias de teste* sem compromisso.`)],
        next: s.resume || 'resumo',
      };
    }
    return [
      M.text('Entendo, o orçamento conta muito! 💙 Separei algumas formas de deixar a mensalidade mais leve:'),
      M.buttons(`Hoje seu pedido está em *${brl(itensPedido(s.data).total)}/mês*. O que prefere?`, opts),
    ];
  },
  onInput(s, inp) {
    const id = pick(inp, opcoesDownsell(s));
    if (!id) return retry(NAO_ENTENDI());
    const volta = s.resume || 'resumo';
    s.resume = null;
    if (id === 'manter') return go(volta, M.text('Combinado, mantive tudo como estava. 👍'));
    if (id === 'semadicionais') Object.assign(s.data, SEM_ADICIONAIS);
    else if (id.startsWith('plano:')) s.data.plano = id.slice(6);
    else if (id.startsWith('tv:')) s.data.tv = id.slice(3);
    const destino = ['resumo', 'adicionais'].includes(volta) ? volta : 'adicionais';
    return go(destino, M.text(`Pronto! ✅ Agora fica *${brl(itensPedido(s.data).total)}/mês*.`));
  },
  kindRetry: 'reenter',
};

// ----- dados PF -----

function textoNode(key, { pergunta, placeholder, inputMode, validar, erro, next }) {
  return {
    kind: 'text',
    input: { placeholder, inputMode },
    enter: (s) => [M.text(typeof pergunta === 'function' ? pergunta(s) : pergunta)],
    onInput(s, inp) {
      const r = validar(inp.text, s);
      if (r && r.erro) return retry(M.text(r.erro));
      if (!r) return retry(M.text(erro));
      s.data.cliente = s.data.cliente || {};
      s.data.cliente[key] = r;
      return go(typeof next === 'function' ? next(s) : next);
    },
  };
}

const proxDados = (s) => (dadosCompletos(s.data.cliente) ? 'resumo' : null);

nodes.dados_nome = textoNode('nome', {
  pergunta: 'Agora só preciso de alguns dados para o cadastro. 📝\n\nQual o seu *nome completo*?',
  placeholder: 'Nome e sobrenome',
  validar: (t) => V.nomeCompleto(t),
  erro: 'Preciso do nome completo (nome e sobrenome), por favor.',
  next: (s) => proxDados(s) || 'dados_cpf',
});

nodes.dados_cpf = textoNode('cpf', {
  pergunta: (s) => `Obrigado, ${s.data.cliente.nome.split(' ')[0]}! Qual o seu *CPF*?`,
  placeholder: '000.000.000-00',
  inputMode: 'numeric',
  validar: (t) => V.cpf(t),
  erro: 'Esse CPF não é válido. 🤔 Confere os números e digita de novo?',
  next: (s) => proxDados(s) || 'dados_nasc',
});

nodes.dados_nasc = textoNode('nascimento', {
  pergunta: 'Qual a sua *data de nascimento*? (dd/mm/aaaa)',
  placeholder: 'dd/mm/aaaa',
  inputMode: 'numeric',
  validar: (t) => {
    const r = V.nascimento(t);
    if (r.erro === 'menor') return { erro: 'O titular do contrato precisa ter 18 anos ou mais. Pode informar a data de nascimento de um responsável?' };
    if (r.erro) return { erro: 'Data inválida. Use o formato *dd/mm/aaaa*, ex: 15/03/1990.' };
    return r.iso;
  },
  next: (s) => proxDados(s) || 'dados_cel',
});

nodes.dados_cel = textoNode('celular', {
  pergunta: 'Qual o seu *celular com DDD*? (de preferência com WhatsApp)',
  placeholder: '(54) 99999-9999',
  inputMode: 'tel',
  validar: (t) => V.celular(t),
  erro: 'Esse número não parece válido. Digite com DDD, ex: *(54) 99999-9999*.',
  next: (s) => proxDados(s) || 'dados_email',
});

nodes.dados_email = {
  kind: 'text',
  kindRetry: 'reenter',
  input: { placeholder: 'seu@email.com', inputMode: 'email' },
  enter: () => [M.buttons('E o seu *e-mail*? (para enviar o contrato e as faturas)', [{ id: 'sememail', label: 'Não tenho e-mail' }])],
  onInput(s, inp) {
    if (inp.payload === 'sememail') {
      s.data.cliente.email = '';
      return go('resumo');
    }
    const e = V.email(inp.text);
    if (!e) return retry(M.text('Esse e-mail não parece válido. Confere e digita de novo? 🙂'));
    s.data.cliente.email = e;
    return go('resumo');
  },
};

// ----- fechamento PF -----

nodes.resumo = choiceNode({
  options: [
    { id: 'confirmar', label: '✅ Confirmar pedido' },
    { id: 'plano', label: '🔁 Alterar plano' },
    { id: 'adicionais', label: '➕ Alterar adicionais' },
    { id: 'endereco', label: '📍 Alterar endereço' },
    { id: 'caro', label: '💸 Achei caro' },
  ],
  prompt(s) {
    const c = s.data.cliente;
    const txt = [
      '📋 *Resumo do seu pedido*',
      '',
      textoItens(s.data),
      '',
      `👤 ${c.nome} · CPF ${V.fmt.cpf(c.cpf)}`,
      `📱 ${V.fmt.celular(c.celular)}${c.email ? ` · ${c.email}` : ''}`,
      `📍 ${textoEndereco(s.data.endereco)}`,
      '',
      '_Taxa de instalação e fidelidade são confirmadas pela nossa equipe no contato de ativação._',
    ].join('\n');
    return [M.buttons(txt, nodes.resumo.options)];
  },
  onPick(s, id) {
    if (id === 'confirmar') return go('agenda');
    if (id === 'plano') return go('recomendacao');
    if (id === 'adicionais') return go('adicionais');
    if (id === 'caro') return go('downsell');
    return go('cep');
  },
});

function opcoesAgenda(s) {
  const dias = proximosDiasUteis(5, s.data.viab?.prazoDias || 2, s.hoje ? new Date(s.hoje) : new Date());
  return dias.map((d) => {
    const iso = isoDate(d);
    const label = `${SEMANA[d.getDay()]}, ${brDate(iso).slice(0, 5)}`;
    return {
      title: label.charAt(0).toUpperCase() + label.slice(1),
      rows: [
        { id: `ag:${iso}:manha`, title: `${brDate(iso).slice(0, 5)} · Manhã`, description: '8h às 12h' },
        { id: `ag:${iso}:tarde`, title: `${brDate(iso).slice(0, 5)} · Tarde`, description: '13h às 18h' },
      ],
    };
  });
}

nodes.agenda = {
  kind: 'choice',
  enter: (s) => [
    M.text('Pedido confirmado! 🎉 Agora vamos agendar a instalação.'),
    M.list('Escolha o melhor dia e período para o nosso técnico ir até você:', 'Ver horários', opcoesAgenda(s)),
  ],
  onInput(s, inp) {
    const id = pick(inp, flatRows(opcoesAgenda(s)));
    if (!id) return retry(M.text('Toque em *Ver horários* e escolha um dia e período. 🗓️'));
    const [, data, periodo] = id.split(':');
    s.data.agenda = { data, periodo };
    return go('pagamento');
  },
  kindRetry: 'reenter',
};

const PAGAMENTOS = [
  { id: 'boleto', label: '🧾 Boleto' },
  { id: 'debito', label: '🏦 Débito automático' },
  { id: 'pix', label: '⚡ PIX' },
];

nodes.pagamento = choiceNode({
  options: PAGAMENTOS,
  prompt: () => [M.buttons('Como você prefere pagar a mensalidade?', PAGAMENTOS)],
  onPick(s, id) {
    s.data.pagamento = id;
    return go('vencimento');
  },
});

const VENCIMENTOS = ['5', '10', '15', '20'].map((d) => ({ id: d, label: `Dia ${d}` }));

nodes.vencimento = choiceNode({
  options: VENCIMENTOS,
  prompt: () => [M.buttons('E qual o melhor *dia de vencimento*?', VENCIMENTOS)],
  onPick(s, id) {
    s.data.vencimento = Number(id);
    const { itens, total, aConfirmar } = itensPedido(s.data);
    const reg = pedidos.salvar({
      tipo: 'pedido_pf',
      protocolo: pedidos.protocolo('CT'),
      cliente: s.data.cliente,
      endereco: s.data.endereco,
      viabilidade: s.data.viab,
      itens,
      totalMensal: total,
      itensComValorAConfirmar: aConfirmar,
      instalacao: s.data.agenda,
      pagamento: s.data.pagamento,
      vencimento: s.data.vencimento,
      origem: 'bot',
    });
    s.data.protocolo = reg.protocolo;
    return go('fim');
  },
});

nodes.fim = choiceNode({
  options: [{ id: 'menu', label: '🏠 Voltar ao menu' }],
  prompt(s) {
    const a = s.data.agenda;
    const pag = PAGAMENTOS.find((p) => p.id === s.data.pagamento).label.replace(/^\S+\s/, '');
    const nome = s.data.cliente.nome.split(' ')[0];
    return [
      M.text(`Tudo certo, ${nome}! 🥳 Seu pedido foi registrado.`),
      M.text([
        `🔖 Protocolo: *${s.data.protocolo}*`,
        `🗓️ Instalação: ${brDate(a.data)} – ${a.periodo === 'manha' ? 'manhã (8h às 12h)' : 'tarde (13h às 18h)'}`,
        `💳 Pagamento: ${pag}, vencimento dia ${s.data.vencimento}`,
        `💰 Total: ${brl(itensPedido(s.data).total)}/mês`,
      ].join('\n')),
      M.text(`*Próximos passos:*\n1. Você vai receber a confirmação no WhatsApp ${V.fmt.celular(s.data.cliente.celular)}.\n2. No dia agendado, nosso técnico vai até você (tenha um documento com foto em mãos).\n3. Depois da instalação, é só aproveitar! 🚀`),
      M.buttons(`Obrigado por escolher a Coprel Telecom! 💙 Qualquer dúvida: ${C.telefone}.`, [{ id: 'menu', label: '🏠 Voltar ao menu' }]),
    ];
  },
  onPick(s) {
    s.data = { greeted: true };
    s.history = [];
    return go('inicio');
  },
});

// ----- PJ -----

nodes.pj_cnpj = textoNodePJ('cnpj', {
  pergunta: 'Agora me conta um pouco da sua empresa. Qual o *CNPJ*?',
  placeholder: '00.000.000/0000-00',
  inputMode: 'numeric',
  validar: (t) => V.cnpj(t),
  erro: 'Esse CNPJ não é válido. 🤔 Confere os números e digita de novo?',
  next: 'pj_razao',
});

nodes.pj_razao = textoNodePJ('razaoSocial', {
  pergunta: 'Qual a *razão social* (ou nome fantasia)?',
  placeholder: 'Nome da empresa',
  validar: (t) => (String(t || '').trim().length >= 2 ? String(t).trim() : null),
  erro: 'Me diz o nome da empresa, por favor. 🙂',
  next: 'pj_porte',
});

function textoNodePJ(key, cfg) {
  const n = textoNode(key, cfg);
  return {
    ...n,
    onInput(s, inp) {
      const r = cfg.validar(inp.text, s);
      if (!r) return retry(M.text(cfg.erro));
      s.data.pj = s.data.pj || {};
      s.data.pj[key] = r;
      return go(cfg.next);
    },
  };
}

const PORTES = [
  { id: 'mei', label: 'MEI' },
  { id: 'pequena', label: 'Pequena empresa' },
  { id: 'media', label: 'Média empresa' },
  { id: 'grande', label: 'Grande empresa' },
];

nodes.pj_porte = choiceNode({
  options: PORTES,
  prompt: () => [M.buttons('Qual o porte da empresa?', PORTES)],
  onPick(s, id) {
    s.data.pj.porte = id;
    return go('pj_func');
  },
});

const FUNCIONARIOS = [
  { id: '1-10', label: '1 a 10' },
  { id: '11-50', label: '11 a 50' },
  { id: '51-200', label: '51 a 200' },
  { id: '200+', label: 'Mais de 200' },
];

nodes.pj_func = choiceNode({
  options: FUNCIONARIOS,
  prompt: () => [M.buttons('Quantos colaboradores usam a internet no dia a dia?', FUNCIONARIOS)],
  onPick(s, id) {
    s.data.pj.funcionarios = id;
    return go('pj_necess');
  },
});

nodes.pj_necess = {
  kind: 'choice',
  enter: () => [M.multi('Do que a empresa precisa? Pode marcar mais de uma opção:', cat.pj.necessidades.map((n) => ({ id: n.id, label: n.nome })), 'Confirmar')],
  onInput(s, inp) {
    let ids = [];
    if (inp.payload && inp.payload.startsWith('multi:')) ids = inp.payload.slice(6).split(',').filter((id) => cat.pj.necessidades.some((n) => n.id === id));
    else {
      const n = norm(inp.text);
      ids = cat.pj.necessidades.filter((x) => n.includes(norm(x.nome).split(' ')[0]) || n.includes(x.id)).map((x) => x.id);
    }
    if (!ids.length) return retry(M.text('Marque pelo menos uma opção e toque em *Confirmar*. ✔️'));
    s.data.pj.necessidades = ids;
    return go('pj_sugestao');
  },
  kindRetry: 'say',
};

nodes.pj_sugestao = choiceNode({
  options: [
    { id: 'consultor', label: '🤝 Falar com consultor' },
    MENU_BTN,
  ],
  prompt(s) {
    const faixa = cat.pj.faixas.find((f) => f.id === sugerirFaixaPJ(s.data.pj));
    s.data.pj.faixa = faixa.id;
    const nec = s.data.pj.necessidades.map((id) => cat.pj.necessidades.find((n) => n.id === id).nome);
    return [
      M.text(`Pelo perfil da *${s.data.pj.razaoSocial}*, a linha indicada é: *${faixa.nome}* 🏢\n_${faixa.indicado}_`),
      M.text(`Inclui:\n${faixa.produtos.map((p) => `• ${p}`).join('\n')}\n\nVocê marcou: ${nec.join(', ')}.`),
      M.buttons('Planos empresariais são montados sob medida, com suporte 24h. Quer que um consultor prepare a sua proposta?', [
        { id: 'consultor', label: '🤝 Falar com consultor' },
        MENU_BTN,
      ]),
    ];
  },
  onPick: (s, id) => (id === 'consultor' ? go('pj_contato') : go('inicio')),
});

nodes.pj_contato = textoNodePJ('responsavel', {
  pergunta: 'Ótimo! Qual o *nome do responsável* pelo contato?',
  placeholder: 'Nome do responsável',
  validar: (t) => V.nomeCompleto(t) || (String(t || '').trim().length >= 2 ? String(t).trim() : null),
  erro: 'Me diz o nome do responsável, por favor.',
  next: 'pj_cel',
});

nodes.pj_cel = textoNodePJ('celular', {
  pergunta: 'Qual o *telefone/WhatsApp* com DDD?',
  placeholder: '(54) 99999-9999',
  inputMode: 'tel',
  validar: (t) => V.celular(t),
  erro: 'Esse número não parece válido. Digite com DDD, ex: *(54) 99999-9999*.',
  next: 'pj_email',
});

nodes.pj_email = textoNodePJ('email', {
  pergunta: 'E o *e-mail* corporativo?',
  placeholder: 'contato@empresa.com.br',
  inputMode: 'email',
  validar: (t) => V.email(t),
  erro: 'Esse e-mail não parece válido. Confere e digita de novo? 🙂',
  next: 'pj_horario',
});

const HORARIOS = [
  { id: 'manha', label: '🌅 Manhã' },
  { id: 'tarde', label: '🌇 Tarde' },
  { id: 'qualquer', label: '🕐 Qualquer horário' },
];

nodes.pj_horario = choiceNode({
  options: HORARIOS,
  prompt: () => [M.buttons('Qual o melhor horário para o consultor entrar em contato?', HORARIOS)],
  onPick(s, id) {
    s.data.pj.horario = id;
    const reg = pedidos.salvar({
      tipo: 'lead_pj',
      protocolo: pedidos.protocolo('PJ'),
      empresa: s.data.pj,
      endereco: s.data.endereco,
      viabilidade: s.data.viab,
      origem: 'bot',
    });
    s.data.protocolo = reg.protocolo;
    return go('pj_fim');
  },
});

nodes.pj_fim = choiceNode({
  options: [{ id: 'menu', label: '🏠 Voltar ao menu' }],
  prompt(s) {
    const h = HORARIOS.find((x) => x.id === s.data.pj.horario).label.replace(/^\S+\s/, '').toLowerCase();
    return [
      M.text(`Prontinho! ✅ Um consultor empresarial vai entrar em contato pelo ${V.fmt.celular(s.data.pj.celular)} no período da ${h === 'qualquer horário' ? 'manhã ou tarde' : h}.`),
      M.buttons(`🔖 Protocolo: *${s.data.protocolo}*\n\nObrigado por escolher a Coprel Telecom Empresas! 💙`, [{ id: 'menu', label: '🏠 Voltar ao menu' }]),
    ];
  },
  onPick(s) {
    s.data = { greeted: true };
    s.history = [];
    return go('inicio');
  },
});

// ----- já sou cliente / atendente -----

const CLIENTE_OPTS = [
  { id: 'fatura', label: '🧾 2ª via da fatura' },
  { id: 'suporte', label: '🛠️ Suporte técnico' },
  { id: 'upgrade', label: '⬆️ Mudar de plano' },
  MENU_BTN,
];

nodes.cliente = choiceNode({
  options: CLIENTE_OPTS,
  prompt: () => [M.buttons('Que bom ter você com a gente! 💙 Como posso ajudar?', CLIENTE_OPTS)],
  onPick(s, id) {
    if (id === 'fatura') return go('cliente_fim', M.text(`🧾 A 2ª via fica disponível na *Área do Cliente* do site copreltelecom.com.br, ou pelo ${C.telefone}.`));
    if (id === 'suporte') return go('cliente_fim', M.text(`🛠️ Antes de tudo, tente desligar o modem da tomada por 30 segundos e ligar de novo. Se continuar, nosso suporte é 24h: ${C.telefone}.`));
    if (id === 'upgrade') {
      s.data.perfil = 'pf';
      return go('cep', M.text('Bora ver as opções disponíveis no seu endereço! 🚀'));
    }
    return go('inicio');
  },
});

nodes.cliente_fim = choiceNode({
  options: [{ id: 'menu', label: '🏠 Voltar ao menu' }, { id: 'cliente', label: '↩️ Outro assunto' }],
  prompt: () => [M.buttons('Posso ajudar em mais alguma coisa?', [{ id: 'menu', label: '🏠 Voltar ao menu' }, { id: 'cliente', label: '↩️ Outro assunto' }])],
  onPick: (s, id) => go(id === 'cliente' ? 'cliente' : 'inicio'),
});

nodes.atendente = choiceNode({
  options: [MENU_BTN],
  prompt: () => [
    M.text('Vou te passar para um dos nossos atendentes. 👩‍💼'),
    M.text(`Enquanto isso, você também pode falar com a gente por:\n📞 ${C.telefone} (gratuito)\n💬 WhatsApp vendas: ${C.whatsappVendas}`),
    M.buttons('_(Nesta demonstração, a transferência para a fila humana é simulada.)_', [MENU_BTN]),
  ],
  onPick: () => go('inicio'),
});

// ----- pedidos fora do roteiro de vendas -----

// Passos que aceitam qualquer texto (por isso o pedido fora do roteiro é checado antes).
const TEXTO_LIVRE = new Set(['rua', 'cidade_outra', 'complemento', 'dados_nome', 'lead_nome', 'pj_razao', 'pj_contato']);

// Passos de venda que não faz sentido "retomar" (início ou já finalizados).
const SEM_RETOMADA = new Set(['inicio', 'fim', 'pj_fim', 'lead_fim', 'cliente_fim', 'atendente', 'desvio', 'viabilidade', 'downsell', 'upsell']);

const DESVIOS = {
  suporte: {
    titulo: 'suporte técnico',
    msgs: () => [
      M.text('Entendi, você está com um problema técnico. 🛠️ Eu cuido das *vendas*, mas vou te mostrar o caminho mais rápido.'),
      M.text(`*Antes de tudo, tente isto:*\n1. Desligue o modem da tomada por 30 segundos.\n2. Ligue de novo e espere uns 3 minutos.\n\nSe não resolver, fale com o *suporte técnico 24h*:\n📞 ${C.telefone} (gratuito)\n🌐 Área do Cliente em copreltelecom.com.br`),
    ],
  },
  financeiro: {
    titulo: 'financeiro',
    msgs: () => [
      M.text('Assuntos de fatura e pagamento são com o nosso *financeiro*. 🧾'),
      M.text(`Você pode:\n🌐 Tirar a 2ª via na *Área do Cliente* em copreltelecom.com.br\n📞 Ligar para ${C.telefone} (gratuito)`),
    ],
  },
  cancelamento: {
    titulo: 'cancelamento',
    protocolo: true,
    extra: [{ id: 'planos', label: '💡 Ver planos melhores' }],
    msgs: (s, prot) => [
      M.text('Poxa, que pena! 😔 Por segurança, o cancelamento é feito pela nossa central, com o titular do contrato.'),
      M.text(`📞 ${C.telefone} (gratuito)\nAnotei o seu pedido com o protocolo *${prot}* para agilizar o atendimento.`),
      M.text('Se o motivo for preço ou velocidade, talvez exista um plano que combine mais com você. Quer dar uma olhada antes?'),
    ],
  },
  reclamacao: {
    titulo: 'relacionamento',
    protocolo: true,
    msgs: (s, prot) => [
      M.text('Sinto muito pela experiência. 🙏 Quero que você seja ouvido pela equipe certa.'),
      M.text(`Registrei sua manifestação com o protocolo *${prot}*. Para falar com a equipe de relacionamento:\n📞 ${C.telefone} (gratuito)`),
    ],
  },
  mudanca: {
    titulo: 'mudança de endereço',
    extra: [{ id: 'cobertura', label: '📍 Ver cobertura no novo endereço' }],
    msgs: () => [
      M.text(`Mudança de endereço de quem já é cliente é feita pela central: 📞 ${C.telefone} (gratuito). 🏠`),
      M.text('Se quiser, eu já confiro agora se o novo endereço tem fibra.'),
    ],
  },
  nao_entendi: {
    titulo: 'atendimento',
    msgs: () => [M.text('Hmm, não consegui entender. 😅 Vamos seguir pelas opções? Assim fica mais rápido.')],
  },
};

// Dúvidas rápidas: responde e devolve o cliente ao mesmo passo.
const RESPOSTAS_RAPIDAS = {
  loja: () => M.text(`📍 Nossa sede fica na ${C.endereco}.\nAtendimento também pelo 📞 ${C.telefone} e pelo WhatsApp ${C.whatsappVendas}.`),
  condicoes: () => M.text('Boa pergunta! 📝 Taxa de instalação, fidelidade e prazo variam conforme a região e a campanha do momento. Nossa equipe confirma tudo com você antes de ativar, sem surpresas.'),
  teste: () => M.text(`Pode ficar tranquilo! 😉 Todos os planos de internet têm *${cat.internetInfo.testeGratisDias} dias de teste sem compromisso*.`),
  instalacao: () => M.text('🛠️ Depois de confirmar o pedido, você mesmo escolhe o dia da instalação entre os *próximos dias úteis*, de *manhã* ou à *tarde*. No dia, nosso técnico vai até você.'),
  fibra: () => M.text('Nossa internet é *100% fibra óptica* e *simétrica*: a velocidade de *upload* (enviar) é igual à de *download* (baixar). 🚀 Faz diferença em videochamada, backup na nuvem e live.'),
  wifi: () => {
    const casaToda = cat.internet.filter((p) => (p.extras || []).some((e) => /casa toda/i.test(e))).map((p) => p.nome);
    return M.text(`📶 Todos os planos vêm com *Modem Wi-Fi 6*.${casaToda.length ? ` Para cobrir a casa inteira, os planos com *Wi-Fi na casa toda* são: ${casaToda.join(', ')}.` : ''}`);
  },
  pagamento: () => M.text('💳 Você pode pagar por *boleto*, *débito automático* ou *PIX*. A escolha é feita no fim do pedido, junto com o dia de vencimento.'),
  promocao: () => M.text('🎉 As promoções mudam conforme a cidade e a época. Quando houver uma vigente no seu endereço, nossa equipe aplica antes de ativar. 😉'),
  cobertura: (s) => M.text(s.node === 'cep' ? 'Consigo conferir agora mesmo! 📍 É só me mandar o *CEP* do endereço.' : 'Eu confiro a cobertura pelo *CEP* do endereço, na hora. 📍'),
  ip: () => {
    const comIp = cat.internet.filter((p) => (p.extras || []).some((e) => /ip p[uú]blico/i.test(e))).map((p) => p.nome);
    return M.text(comIp.length ? `🎮 Os planos com *IP Público* são: ${comIp.join(', ')}.` : 'Sobre IP público, nossa equipe confirma as condições para o seu caso. 🙂');
  },
  diferenca: () => {
    const fam = {};
    for (const p of cat.internet) (fam[p.familia] = fam[p.familia] || new Set()) && p.extras.forEach((e) => fam[p.familia].add(e));
    const nomes = { residencial: 'Residencial / Combo', play: 'Play', prime: 'Prime', gamer: 'Gamer' };
    const linhas = Object.entries(fam).map(([f, ex]) => `• *${nomes[f] || f}*: ${[...ex].filter((e) => e !== 'Modem Wi-Fi 6').join(', ') || 'internet + Modem Wi-Fi 6'}`);
    return M.text(`Os planos mudam nos benefícios incluídos 👇\n${linhas.join('\n')}\n\nTodos têm Modem Wi-Fi 6 e upload igual ao download.`);
  },
  recomendacao: (s) => M.text(s.node === 'recomendacao'
    ? 'O plano que eu indico pra você está com a etiqueta ⭐ *Recomendado*, primeiro da lista. 😉'
    : 'Eu te indico o plano ideal já já! Só preciso do endereço e de saber como você usa a internet. 😉'),
  produto_tv: () => M.text(`📺 Temos TV a partir de *${brl(Math.min(...cat.tv.map((t) => t.preco)))}/mês* no combo, com app grátis. ${cat.tv.length} pacotes, até ${Math.max(...cat.tv.map((t) => t.canais))} canais. Te mostro assim que escolher a internet.`),
  produto_camera: () => {
    const cm = cat.cameras;
    return M.text(`📷 Temos câmeras inteligentes com app, alerta de movimento e gravação em nuvem:\n${cm.modelos.map((m) => `• ${m.nome} — ${brl(m.preco)}/mês`).join('\n')}\n\nValor por câmera, com instalação inclusa. Te mostro depois de escolher a internet.`);
  },
  produto_movel: () => M.text(`📱 Temos planos móveis 5G a partir de *${brl(Math.min(...cat.movel.map((m) => m.preco)))}/mês*, com ligações e SMS ilimitados. Te mostro depois de escolher a internet.`),
};

// Pedidos de TV ou móvel quando o plano já foi escolhido: leva direto para a escolha.
const ETAPAS_DE_ADICIONAIS = new Set(['adicionais', 'adicionais_menu', 'nobreak', 'oferta_camera', 'resumo']);

// Papo social: responde de forma simpática e devolve o cliente ao mesmo passo.
const RESPOSTAS_CONVERSA = {
  saudacao: (s) => (s.node === 'inicio' ? 'Oi! 😊 Que bom ter você aqui.' : 'Oi! 😊 Tô aqui, vamos continuar?'),
  agradecimento: () => 'Imagina, é um prazer ajudar! 💙',
  tudo_bem: () => 'Tudo ótimo por aqui, obrigado por perguntar! 😄',
  robo: () => 'Sou o *Coprelito*, o assistente virtual da Coprel Telecom 🤖💙 Respondo na hora e te ajudo do começo ao fim.',
  quem: () => 'Eu sou o *Coprelito*, o assistente virtual da Coprel Telecom! 🤖💙',
  risada: () => '😄',
  elogio: () => 'Que bom que você está gostando! 😄',
  ofensa: () => 'Desculpa se eu não fui claro. 🙏 Vou tentar explicar melhor:',
};

// O que cada etapa espera, para o "não entendi" explicar em vez de só repetir.
const AJUDA = {
  inicio: 'Me conta o que você precisa: *contratar internet*, *ver os planos* ou se *já é cliente*.',
  catalogo: 'Qual tipo de plano: *internet*, *TV*, *móvel*, *fixo* ou *empresas*?',
  catalogo_cat: 'Toque em *Escolher* num plano, ou escreva *quero contratar* ou *outra categoria*.',
  perfil: 'É pra *casa* ou pra *empresa*? Pode responder com uma palavra só. 🙂',
  cep: 'Me manda o CEP com 8 números, tipo *99010-100*. Se não souber, toque em *Não sei o CEP*.',
  cidade: 'Escreva o nome da cidade (ex.: *Passo Fundo*) ou toque em *Ver cidades*.',
  cep_confirma: 'O endereço está certo? Responda *sim* ou *não*.',
  numero: 'Só o número da casa, por exemplo *120*. Se não tiver, escreva *sem número*.',
  zona: 'Fica na *cidade* ou no *interior*?',
  viab_rural: 'Quer saber do *satélite* ou *tentar outro endereço*?',
  viab_fora: 'Quer entrar na *lista de espera* ou *tentar outro endereço*?',
  uso: 'Me fala do seu jeito como usa a internet: *Netflix*, *jogos*, *WhatsApp*, *home office*… 🙂',
  pessoas: 'Quantas pessoas moram aí? Pode mandar só o número, tipo *3*.',
  recomendacao: 'Toque em *Escolher* num plano, ou escreva a velocidade (ex.: *quero o de 600*), *o recomendado* ou *o mais barato*.',
  upsell: 'Quer trocar? Responda *sim* ou *não*. 🙂',
  nobreak: 'Quer incluir o nobreak? Responda *sim* ou *não*.',
  oferta_camera: 'Tem interesse nas câmeras? Responda *sim* ou *não*.',
  camera: 'Escreva o modelo: *externa 360*, *externa fixa* ou *interna*. Ou *agora não*.',
  camera_qtd: 'Quantas câmeras deste modelo? Mande o número, de *1* a *4*.',
  camera_mais: 'Quer outro modelo de câmera? Responda *sim* ou *seguir*.',
  adicionais: 'Escreva *continuar* para seguir, ou o que quer incluir: *TV*, *móvel* ou *fixo*.',
  adicionais_menu: 'Escolha na lista ou escreva: *TV*, *móvel*, *fixo* ou *continuar*.',
  tv: 'Escreva o nome do pacote (ex.: *Light*, *Top*) ou *sem TV*.',
  tv_extras: 'Marque os pacotes e toque em *Confirmar*, ou responda *não*.',
  movel: 'Escreva o plano (ex.: *Fit* ou *25 GB*) ou *sem móvel*.',
  fixo: 'Quer o telefone fixo? Responda *sim* ou *não*.',
  downsell: 'Escolha uma das opções para baixar o valor, ou *manter meu pedido*.',
  resumo: 'Está tudo certo? Escreva *confirmar*, ou o que quer mudar: *plano*, *adicionais* ou *endereço*.',
  agenda: 'Toque em *Ver horários* e escolha o dia e o período.',
  pagamento: 'Como prefere pagar: *boleto*, *débito automático* ou *PIX*?',
  vencimento: 'Qual dia de vencimento: *5*, *10*, *15* ou *20*?',
  pj_porte: 'Qual o porte: *MEI*, *pequena*, *média* ou *grande*?',
  pj_func: 'Quantos funcionários, mais ou menos? Pode mandar só o número.',
  pj_sugestao: 'Quer *falar com um consultor* para receber a proposta?',
  pj_horario: 'Melhor horário para o consultor ligar: *manhã*, *tarde* ou *qualquer horário*?',
  cliente: 'Posso ajudar com *2ª via*, *suporte* ou *mudar de plano*.',
  desvio: 'Escreva *continuar* para voltar de onde parou, ou *menu*.',
};

const INTRO_NAO_ENTENDI = ['Hmm, não peguei essa. 🤔', 'Opa, acho que me perdi aqui. 😅', 'Desculpa, não consegui entender. 🙏'];

function ajudaDaEtapa(s) {
  const intro = INTRO_NAO_ENTENDI[(Math.max(1, s.misses || 1) - 1) % INTRO_NAO_ENTENDI.length];
  const dica = AJUDA[s.node] || 'Toque em uma das opções abaixo, ou escreva com as suas palavras. 🙂';
  return M.text(`${intro} ${dica}`, { typingMs: 1000 });
}

function desvioOpts(s) {
  const d = DESVIOS[s.data.desvio] || DESVIOS.nao_entendi;
  const opts = [...(d.extra || [])];
  // Atendimento humano não é oferecido: só abre quando o próprio cliente pede.
  if (s.resume) opts.push({ id: 'continuar', label: '↩️ Continuar de onde parei' });
  opts.push(MENU_BTN);
  return opts;
}

nodes.desvio = choiceNode({
  noHistory: true,
  options: desvioOpts,
  prompt(s) {
    const motivo = s.data.desvio;
    const d = DESVIOS[motivo] || DESVIOS.nao_entendi;
    let prot = s.data.desvioProtocolo;
    if (!s.data.desvioRegistrado) {
      prot = d.protocolo ? pedidos.protocolo('AT') : null;
      // Registra o encaminhamento para a equipe ter o contexto (e para medir o que chega fora do roteiro).
      pedidos.salvar({ tipo: 'encaminhamento', motivo, protocolo: prot, mensagem: s.data.desvioTexto, etapa: s.resume || s.node });
      s.data.desvioRegistrado = true;
      s.data.desvioProtocolo = prot;
    }
    return [...d.msgs(s, prot), M.buttons('Como prefere seguir?', desvioOpts(s))];
  },
  onPick(s, id) {
    const resume = s.resume;
    s.resume = null;
    s.data.desvioRegistrado = false;
    if (id === 'continuar' && resume) return go(resume, M.text('Combinado! Voltando de onde paramos… 👍'));
    if (id === 'atendente') return go('atendente');
    if (id === 'planos' || id === 'cobertura') {
      s.data.perfil = 'pf';
      return go('cep', M.text('Bora conferir! 🚀'));
    }
    return go('inicio');
  },
});

// Tenta entender um texto livre que o passo atual não aceitou.
// Retorna true se tratou (mensagens já adicionadas em `out`).
async function tratarForaDoRoteiro(s, inp, out) {
  if (inp.payload || !inp.text) return false;
  const intent = intents.detectar(norm(inp.text));

  if (intent === 'preco') {
    // "Tá caro" na oferta de upgrade = recusa: mantém o que o cliente escolheu.
    if (s.node === 'upsell') {
      const r = nodes.upsell.onPick(s, 'manter');
      out.push(...r.say);
      await enterNode(s, r.go, out);
      return true;
    }
    if (s.data.plano && s.data.perfil !== 'pj' && !SEM_RETOMADA.has(s.node)) {
      s.resume = s.node;
      await enterNode(s, 'downsell', out);
      return true;
    }
    out.push(M.text(`Temos opções pra todo bolso! 💙 A internet 100% fibra começa em *${brl(Math.min(...cat.internet.map((p) => p.preco)))}/mês*, com ${cat.internetInfo.testeGratisDias} dias de teste grátis.`));
    await reapresentar(s, out);
    return true;
  }

  // "Quero TV também" com o plano já escolhido: vai direto para a escolha.
  const PRODUTO_NO = { produto_tv: 'tv', produto_movel: 'movel', produto_camera: 'camera' };
  if (PRODUTO_NO[intent] && s.data.plano && s.data.perfil !== 'pj' && ETAPAS_DE_ADICIONAIS.has(s.node)) {
    await enterNode(s, PRODUTO_NO[intent], out);
    return true;
  }

  if (intent && intents.INFORMATIVAS.has(intent)) {
    out.push(RESPOSTAS_RAPIDAS[intent](s));
    if (s.node !== 'inicio' && !SEM_RETOMADA.has(s.node)) out.push(M.text('Agora, voltando ao que estávamos vendo… 👇'));
    await reapresentar(s, out);
    return true;
  }

  // Papo social ("oi", "obrigado", "é robô?"…): responde e segue do mesmo ponto.
  const papo = intent ? null : nlu.conversa(inp.text);
  if (papo === 'despedida') {
    out.push(M.text('Até mais! 👋 Quando quiser continuar, é só mandar uma mensagem por aqui. 💙'));
    return true;
  }
  if (papo === 'espera') {
    out.push(M.text('Sem pressa! Fico aqui te esperando. ⏳'));
    return true;
  }
  if (papo === 'ajuda') {
    out.push(M.text(`Claro, te explico! 🙂 ${AJUDA[s.node] || 'Toque em uma das opções abaixo, ou escreva com as suas palavras.'}`));
    await reapresentar(s, out);
    return true;
  }
  if (papo && RESPOSTAS_CONVERSA[papo]) {
    out.push(M.text(RESPOSTAS_CONVERSA[papo](s)));
    await reapresentar(s, out);
    return true;
  }

  let motivo = intent;
  if (!motivo) {
    s.misses = (s.misses || 0) + 1;
    if (s.misses < 3) return false;
    motivo = 'nao_entendi';
  }
  s.misses = 0;
  if (s.node !== 'desvio') s.resume = SEM_RETOMADA.has(s.node) ? null : s.node;
  s.data.desvio = motivo;
  s.data.desvioTexto = inp.text.slice(0, 300);
  s.data.desvioRegistrado = false;
  await enterNode(s, 'desvio', out);
  return true;
}

// Reapresenta só as mensagens interativas do passo atual (sem repetir textos de introdução).
async function reapresentar(s, out) {
  const node = nodes[s.node];
  const again = await node.enter(s);
  if (!Array.isArray(again) && again.next) {
    // etapa que encadeia em outra (ex.: adicionais -> oferta pendente)
    out.push(...(again.messages || []));
    await enterNode(s, again.next, out);
    return;
  }
  const msgs = Array.isArray(again) ? again : again.messages || [];
  const interativas = msgs.filter((m) => m.type !== 'text' && m.type !== 'status');
  out.push(...(interativas.length ? interativas : msgs));
}

// ---------- engine ----------

const GLOBAL = {
  menu: ['menu', 'inicio', 'comecar', 'reiniciar'],
  voltar: ['voltar', 'anterior'],
  atendente: ['atendente', 'humano', 'falar com atendente', 'pessoa'],
};

async function enterNode(s, name, out) {
  let guard = 0;
  while (name && guard++ < 10) {
    const node = nodes[name];
    if (!node) throw new Error(`Nó inexistente: ${name}`);
    s.node = name;
    const r = await node.enter(s);
    const res = Array.isArray(r) ? { messages: r } : r;
    out.push(...(res.messages || []));
    if (res.next) {
      name = res.next;
      continue;
    }
    if (!node.noHistory && s.history[s.history.length - 1] !== name) s.history.push(name);
    break;
  }
}

function inputHint(s) {
  const node = nodes[s.node];
  return { placeholder: 'Digite uma mensagem', inputMode: 'text', ...(node && node.input) };
}

async function start(s) {
  const out = [];
  await enterNode(s, 'inicio', out);
  return { messages: out, input: inputHint(s) };
}

async function handle(s, input = {}) {
  const out = [];

  if (input.event === 'idle') {
    if (s.idleWarned || ['fim', 'pj_fim', 'lead_fim', 'inicio'].includes(s.node)) return { messages: [], input: inputHint(s) };
    s.idleWarned = true;
    return { messages: [M.text('Ainda está por aí? 😊 Podemos continuar de onde paramos, é só responder.')], input: inputHint(s) };
  }
  s.idleWarned = false;

  const inp = { text: String(input.text || '').trim(), payload: input.payload || null };
  const n = norm(inp.text);

  const isGlobal = (key) => !inp.payload && GLOBAL[key].includes(n);
  if ((inp.payload === 'menu' || isGlobal('menu')) && s.node !== 'inicio') {
    await enterNode(s, 'inicio', out);
    return { messages: out, input: inputHint(s) };
  }
  if (isGlobal('voltar')) {
    s.history.pop();
    const prev = s.history.pop() || 'inicio';
    out.push(M.text('Ok, voltando… ↩️'));
    await enterNode(s, prev, out);
    return { messages: out, input: inputHint(s) };
  }
  // Atendente humano: só quando o cliente pede (por texto, em qualquer etapa).
  if (!inp.payload && (GLOBAL.atendente.includes(n) || intents.pedeAtendente(n)) && s.node !== 'atendente') {
    await enterNode(s, 'atendente', out);
    return { messages: out, input: inputHint(s) };
  }

  const node = nodes[s.node];
  if (!node || !node.onInput) {
    await enterNode(s, 'inicio', out);
    return { messages: out, input: inputHint(s) };
  }

  // Passos que aceitam texto livre (nome, rua…) não "falham": checa antes se é um pedido fora do roteiro.
  const palavras = inp.text.split(/\s+/).filter(Boolean).length;
  const ehPapo = palavras <= 4 && nlu.conversa(inp.text);
  if (TEXTO_LIVRE.has(s.node) && !inp.payload && ((palavras >= 3 && intents.detectar(n)) || ehPapo)) {
    await tratarForaDoRoteiro(s, inp, out);
    return { messages: out, input: inputHint(s) };
  }

  // Pedidos fortes (suporte, fatura, cancelamento…) valem antes das opções da etapa,
  // para "minha internet tá lenta" não cair numa opção parecida por acaso.
  const forte = !inp.payload && intents.detectar(n);
  if (forte && DESVIOS[forte] && !['cliente', 'desvio'].includes(s.node)) {
    await tratarForaDoRoteiro(s, inp, out);
    return { messages: out, input: inputHint(s) };
  }

  const r = await node.onInput(s, inp);
  if (r.retry && (await tratarForaDoRoteiro(s, inp, out))) {
    return { messages: out, input: inputHint(s) };
  }
  // Troca o "não entendi" genérico por uma ajuda específica da etapa.
  out.push(...(r.say || []).filter(Boolean).map((m) => (m.generico ? ajudaDaEtapa(s) : m)));
  if (r.go) {
    s.misses = 0;
    await enterNode(s, r.go, out);
  } else if (r.retry) {
    const modo = node.kindRetry || (node.kind === 'choice' ? 'reenter' : 'say');
    if (modo === 'reenter') await reapresentar(s, out);
  }
  return { messages: out, input: inputHint(s) };
}

module.exports = { start, handle, nodes, _internals: { recomendar, itensPedido, sugerirFaixaPJ, pick, planosViaveis } };
