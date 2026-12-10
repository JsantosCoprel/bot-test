'use strict';

// "Entendimento" sem IA: regras, sinônimos e tolerância a erros de digitação.
// Usado para casar o que o cliente escreve com as opções de cada etapa.
//
// Para ensinar uma palavra nova ao bot, acrescente-a em SINONIMOS (pelo id da opção),
// em SIM/NAO ou nas expressões de CONVERSA. Tudo sem acento e em minúsculas.

function norm(t) {
  return String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s/@.+-]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Palavras que não ajudam a decidir ("quero o de...", "pra minha...").
const STOP = new Set([
  'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das', 'e', 'eh', 'pra', 'pro', 'para', 'por',
  'com', 'no', 'na', 'nos', 'nas', 'em', 'que', 'eu', 'meu', 'minha', 'meus', 'minhas', 'me', 'mim', 'quero', 'queria',
  'gostaria', 'seria', 'vou', 'acho', 'tipo', 'ou', 'ai', 'la', 'aqui', 'opcao', 'esse', 'essa', 'este', 'esta', 'isso',
  'favor', 'porfavor', 'pf', 'ta', 'to', 'tou', 'estou', 'ser', 'ter', 'tem', 'tenho', 'mais', 'ja', 'bem', 'entao', 'agora',
  'voce', 'vc', 'vcs', 'nossa', 'nosso', 'ne', 'mesmo', 'mesma', 'so', 'bom', 'boa',
]);

const tokens = (n) => norm(n).split(/[\s/.,-]+/).filter(Boolean);
const conteudo = (n) => tokens(n).filter((t) => !STOP.has(t));

// "lojinha" -> "loja", "casinha" -> "casa", "cafezinho" -> "cafe".
const semDiminutivo = (t) => (t.length > 6 ? t.replace(/zinh([oa]s?)$/, '').replace(/inh([oa])(s?)$/, '$1$2') : t);

// Distância de edição (com transposição), parando cedo quando passa do limite.
function distancia(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2 = new Array(b.length + 1);
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let menor = i;
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + custo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      menor = Math.min(menor, cur[j]);
    }
    if (menor > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev2[j] = prev[j];
    prev = cur;
  }
  return prev[b.length];
}

// Duas palavras "são a mesma" se iguais ou com erro pequeno (1 letra até 6 letras, 2 a partir de 7).
function parecida(t, w) {
  if (t === w) return true;
  if (t.length < 4 || w.length < 4) return false;
  if (/^\d+$/.test(t) || /^\d+$/.test(w)) return false;
  if (t[0] !== w[0]) return false; // erro de digitação raramente troca a 1ª letra ("xpto" não é "apto")
  return distancia(t, w, 2) <= (Math.min(t.length, w.length) >= 7 ? 2 : 1);
}

// ---------- números ----------

const POR_EXTENSO = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, quinze: 15, vinte: 20, trinta: 30, cinquenta: 50, cem: 100, duzentos: 200, mil: 1000,
};
const ORDINAIS = { primeiro: 1, primeira: 1, segundo: 2, segunda: 2, terceiro: 3, terceira: 3, quarto: 4, quarta: 4, quinto: 5, quinta: 5, sexto: 6, sexta: 6 };

function numeroNoTexto(n) {
  const m = norm(n).match(/\d+/);
  if (m) return Number(m[0]);
  for (const t of tokens(n)) if (t in POR_EXTENSO) return POR_EXTENSO[t];
  return null;
}

// ---------- sim / não ----------

const SIM = [
  'sim', 's', 'ss', 'sss', 'si', 'yes', 'isso', 'isso mesmo', 'isso ai', 'exato', 'exatamente', 'certo', 'correto', 'ok', 'okay',
  'blz', 'beleza', 'pode', 'pode ser', 'pode sim', 'bora', 'vamos', 'vamo', 'claro', 'claro que sim', 'com certeza', 'quero',
  'quero sim', 'aceito', 'uhum', 'aham', 'positivo', 'perfeito', 'fechado', 'fechou', 'top', 'show', 'ta certo', 'ta bom',
  'esta certo', 'confirmo', 'confirmado', 'manda', 'manda ver', 'partiu', 'sim por favor', 'opa', 'demorou', 'tenho interesse',
];
const NAO = [
  'nao', 'n', 'nn', 'no', 'nop', 'negativo', 'agora nao', 'depois', 'mais tarde', 'deixa', 'deixa pra la', 'dispenso',
  'nao quero', 'nao obrigado', 'nao obrigada', 'obrigado nao', 'obrigada nao', 'talvez depois', 'prefiro nao', 'nem',
  'nada', 'nenhum', 'nenhuma', 'sem', 'nao precisa', 'nao preciso', 'tô fora', 'to fora', 'passo', 'dessa vez nao',
];
const NAO_SEI = /\bnao (sei|lembro|faco ideia|tenho certeza)\b|\bsei la\b/;

function ehSim(n) {
  const x = norm(n).replace(/[!.]+$/, '');
  if (!x || NAO_SEI.test(x)) return false;
  return SIM.includes(x) || /^(sim|claro|quero|pode|isso|ok|com certeza)\b/.test(x);
}
function ehNao(n) {
  const x = norm(n).replace(/[!.]+$/, '');
  if (!x || NAO_SEI.test(x)) return false;
  return NAO.includes(x) || /^(nao|agora nao|nao quero|dispenso|deixa)\b/.test(x);
}

// Opções que representam "sim" ou "não" em cada etapa.
const IDS_SIM = ['sim', 'add', 'aceitar', 'confirmar', 'espera', 'satelite', 'consultor'];
const IDS_NAO = ['nao', 'manter', 'sem', 'semtv', 'semmovel', 'sememail'];

// ---------- sinônimos por id de opção ----------

const SINONIMOS = {
  // menu inicial e catálogo
  contratar: ['contratar', 'assinar', 'quero internet', 'quero contratar', 'comprar', 'instalar', 'contratar internet', 'quero um plano', 'internet nova', 'fazer plano', 'quero assinar', 'novo plano', 'ser cliente', 'virar cliente', 'fechar', 'preciso de internet', 'quero internet', 'gostaria de internet', 'pra minha casa', 'pra casa', 'pra minha empresa', 'pra minha loja', 'internet pra', 'instalar internet'],
  planos: ['planos', 'ver planos', 'precos', 'valores', 'tabela', 'conhecer', 'catalogo', 'opcoes', 'quanto custa', 'quanto e', 'quais planos', 'pacotes', 'mostrar planos', 'ofertas', 'tem plano', 'giga', 'mega', 'velocidade', 'velocidades'],
  cliente: ['ja sou cliente', 'sou cliente', 'ja tenho', 'ja assino', 'minha conta', 'ja tenho internet', 'cliente coprel', 'sou assinante'],
  internet: ['internet', 'fibra', 'wifi', 'wi-fi', 'banda larga', 'net'],
  tv: ['tv', 'televisao', 'canais', 'tv a cabo', 'tvzinha'],
  movel: ['movel', 'celular', 'chip', '5g', 'plano de celular', 'telefone celular', 'linha movel'],
  fixo: ['fixo', 'telefone fixo', 'linha fixa', 'telefone de casa'],
  empresas: ['empresa', 'empresas', 'cnpj', 'empresarial', 'corporativo', 'negocio'],
  outra: ['outra', 'outra categoria', 'ver outra', 'outros', 'outro'],

  // perfil
  pf: ['casa', 'minha casa', 'residencia', 'residencial', 'pra mim', 'familia', 'apartamento', 'apto', 'pessoal', 'moradia', 'lar', 'cpf', 'pessoa fisica', 'domestico', 'meu ape', 'kitnet'],
  pj: ['empresa', 'minha empresa', 'empresarial', 'negocio', 'comercio', 'loja', 'escritorio', 'cnpj', 'firma', 'mei', 'trabalho', 'comercial', 'pessoa juridica', 'consultorio', 'clinica', 'mercado', 'fabrica'],

  // endereço
  semcep: ['nao sei', 'nao lembro', 'sei la', 'nao tenho', 'esqueci', 'nao sei o cep', 'sem cep'],
  sn: ['sem numero', 's/n', 'sn', 'nao tem numero', 'nao tem'],
  urbana: ['cidade', 'urbana', 'urbano', 'centro', 'bairro', 'zona urbana', 'na cidade', 'perimetro urbano'],
  rural: ['interior', 'rural', 'colonia', 'sitio', 'fazenda', 'chacara', 'linha', 'campo', 'roca', 'zona rural', 'distrito', 'lavoura'],

  // uso da internet
  navegar: ['navegar', 'redes sociais', 'rede social', 'whatsapp', 'zap', 'facebook', 'insta', 'instagram', 'tiktok', 'estudar', 'estudo', 'escola', 'faculdade', 'email', 'basico', 'simples', 'pouco uso', 'noticias', 'banco', 'uso basico', 'so o basico'],
  streaming: ['streaming', 'netflix', 'filme', 'filmes', 'serie', 'series', 'youtube', 'home office', 'trabalhar de casa', 'trabalho remoto', 'videochamada', 'reuniao', 'reunioes', 'zoom', 'teams', 'meet', '4k', 'prime video', 'disney', 'globoplay', 'max', 'assistir'],
  games: ['jogo', 'jogos', 'jogar', 'game', 'games', 'gamer', 'ps5', 'ps4', 'playstation', 'xbox', 'pc gamer', 'fortnite', 'free fire', 'lol', 'cs', 'valorant', 'steam', 'online', 'ping', 'jogando'],
  casa: ['casa cheia', 'muita gente', 'familia grande', 'varios aparelhos', 'muitos aparelhos', 'todo mundo', 'tudo ao mesmo tempo', 'muitos dispositivos', 'varias pessoas', 'muita coisa conectada', 'casa inteligente'],

  // ofertas e pedido
  seguir: ['continuar', 'seguir', 'proximo', 'avancar', 'prosseguir', 'so isso', 'nada mais', 'finalizar', 'fechar pedido', 'pode seguir', 'ta bom assim', 'so a internet', 'segue', 'bora seguir', 'vamos seguir', 'nao quero mais nada'],
  mais: ['incluir', 'adicionar', 'mais coisas', 'mais itens', 'adicionais', 'quero mais', 'ver mais'],
  limpar: ['remover adicionais', 'tirar tudo', 'remover tudo', 'so internet', 'tirar adicionais'],
  confirmar: ['confirmar', 'confirmo', 'pode confirmar', 'fechar', 'fechado', 'finalizar', 'concluir', 'ta certo', 'esta certo', 'tudo certo'],
  plano: ['trocar plano', 'mudar plano', 'alterar plano', 'outro plano', 'trocar o plano', 'mudar o plano', 'mudar velocidade'],
  adicionais: ['alterar adicionais', 'mudar adicionais', 'trocar adicionais', 'mexer nos adicionais', 'adicionar mais'],
  endereco: ['alterar endereco', 'mudar endereco', 'endereco errado', 'trocar endereco', 'outro endereco', 'corrigir endereco'],
  caro: ['caro', 'achei caro', 'muito caro', 'mais barato', 'desconto'],
  continuar: ['continuar', 'voltar', 'seguir', 'de onde parei', 'continuar a compra', 'continuar pedido'],

  // pagamento e agenda
  boleto: ['boleto', 'codigo de barras', 'papel', 'boleto bancario'],
  debito: ['debito', 'debito automatico', 'conta corrente', 'banco', 'desconta na conta'],
  pix: ['pix'],
  manha: ['manha', 'cedo', 'de manha', 'pela manha', 'matutino', 'antes do almoco'],
  tarde: ['tarde', 'a tarde', 'de tarde', 'depois do almoco', 'vespertino'],
  qualquer: ['qualquer', 'tanto faz', 'qualquer horario', 'indiferente', 'qualquer hora', 'tanto faz o horario'],

  // ofertas de interesse
  satelite: ['satelite', 'antena', 'quero satelite'],
  espera: ['lista de espera', 'me avisa', 'avisar', 'quero ser avisado', 'lista'],
  outro_modelo: ['outro modelo', 'outra camera', 'mais uma camera', 'mais camera', 'quero outra', 'sim', 'outro tipo'],
  pronto: ['pronto', 'so isso', 'seguir', 'continuar', 'e isso', 'finalizar', 'ta bom', 'chega'],
  cam360: ['360', 'giratoria', 'externa 360'],
  camfixa: ['fixa', 'externa fixa'],
  caminterna: ['interna', 'dentro de casa', 'baba eletronica'],
  outro: ['outro endereco', 'outro cep', 'tentar outro', 'outro lugar'],
  consultor: ['consultor', 'vendedor', 'falar com consultor', 'quero proposta', 'proposta'],
  sememail: ['nao tenho email', 'sem email', 'nao uso email', 'nao tenho'],

  // já sou cliente
  fatura: ['fatura', 'boleto', '2 via', 'segunda via', 'conta', 'pagamento', 'cobranca'],
  suporte: ['suporte', 'problema', 'sem internet', 'tecnico', 'defeito', 'lenta', 'caiu', 'nao funciona', 'conserto'],
  upgrade: ['mudar de plano', 'upgrade', 'aumentar', 'mais velocidade', 'trocar plano', 'melhorar plano', 'aumentar velocidade'],

  // menu
  menu: ['menu', 'inicio', 'comecar de novo', 'voltar ao inicio', 'menu principal', 'recomecar'],
};

// ---------- escolha da opção ----------

// Opções do tipo faixa numérica ("1-2", "3-4", "5+", "1-10", "200+").
function porFaixa(n, options) {
  const faixas = options.map((o) => {
    const m = String(o.id).match(/^(\d+)-(\d+)$|^(\d+)\+$/);
    if (!m) return null;
    return m[3] ? { id: o.id, min: Number(m[3]), max: Infinity } : { id: o.id, min: Number(m[1]), max: Number(m[2]) };
  });
  if (faixas.some((f) => !f)) return null;
  let qtd = numeroNoTexto(n);
  const x = norm(n);
  if (qtd == null) {
    if (/\b(sozinh[oa]|so eu|moro so)\b/.test(x)) qtd = 1;
    else if (/\b(casal|eu e (minha|meu) \w+|nos dois|a dois)\b/.test(x)) qtd = 2;
    else if (/\b(muit[oa]s?|bastante|familia grande)\b/.test(x)) qtd = 6;
  } else if (/\beu e\b/.test(x) && !/\bpessoas?\b/.test(x)) {
    qtd += 1; // "eu e mais 2"
  }
  if (qtd == null) return null;
  const f = faixas.find((r) => qtd >= r.min && qtd <= r.max);
  return f ? f.id : null;
}

function ordinal(n, options) {
  const x = norm(n);
  // Só vale se a frase for basicamente o ordinal ("a segunda", "o último", "primeira opção"),
  // para "segunda via" ou "primeiro mês" não virarem escolha de opção.
  const resto = conteudo(x).filter((t) => !(t in ORDINAIS) && !/^ultim[oa]s?$/.test(t) && !/^\d+$/.test(t) && !['opcao', 'plano', 'botao', 'item', 'numero', 'n'].includes(t));
  if (resto.length) return null;
  if (/\b(ultim[oa])\b/.test(x)) return options[options.length - 1].id;
  for (const t of tokens(x)) if (t in ORDINAIS && options[ORDINAIS[t] - 1]) return options[ORDINAIS[t] - 1].id;
  const m = x.match(/^(?:opcao|numero|n)\s*(\d+)$/);
  if (m && options[Number(m[1]) - 1]) return options[Number(m[1]) - 1].id;
  return null;
}

function pontuar(n, opcao) {
  const x = ` ${norm(n)} `;
  // O id não entra aqui: ids curtos ("mais", "sem") casariam com qualquer frase.
  const cands = [opcao.label, ...(SINONIMOS[opcao.id] || [])].map(norm).filter(Boolean);
  const userTok = [...new Set(conteudo(n).flatMap((t) => [t, semDiminutivo(t)]))];
  let melhor = 0;
  const cobertas = new Set(); // palavras do cliente explicadas por esta opção (desempate)
  for (const c of cands) {
    if (x.includes(` ${c} `)) {
      melhor = Math.max(melhor, 100 + c.length); // frase inteira aparece no texto
      continue;
    }
    const cTok = conteudo(c);
    if (!cTok.length || !userTok.length) continue;
    const casadas = cTok.filter((w) => userTok.some((t) => parecida(t, w))).length;
    userTok.forEach((t) => cTok.some((w) => parecida(t, w)) && cobertas.add(t));
    if (casadas === cTok.length) melhor = Math.max(melhor, 60 + 5 * casadas); // todas as palavras, com erro de digitação
    else if (casadas) melhor = Math.max(melhor, 10 * casadas);
  }
  return melhor ? melhor + 3 * cobertas.size : 0;
}

// Escolhe a opção a partir do texto do cliente. Retorna o id ou null.
function escolher(inp, options) {
  if (inp.payload) return options.some((o) => o.id === inp.payload) ? inp.payload : null;
  const bruto = String(inp.text || '').trim();
  if (/^(👍|👌|✅|🙌|🤝)+$/u.test(bruto)) {
    const s = options.find((o) => IDS_SIM.includes(o.id));
    return s ? s.id : null;
  }
  const n = norm(bruto);
  if (!n) return null;

  if (/^\d+$/.test(n)) {
    const f = porFaixa(n, options);
    if (f) return f;
    if (options[Number(n) - 1]) return options[Number(n) - 1].id;
  }
  const exato = options.find((o) => norm(o.label) === n || norm(o.id) === n);
  if (exato) return exato.id;

  const faixa = porFaixa(n, options);
  if (faixa) return faixa;
  const ord = ordinal(n, options);
  if (ord) return ord;

  const sim = options.filter((o) => IDS_SIM.includes(o.id));
  const nao = options.filter((o) => IDS_NAO.includes(o.id));
  if (sim.length === 1 && ehSim(n)) return sim[0].id;
  if (nao.length === 1 && ehNao(n)) return nao[0].id;

  // Pontua cada opção; só aceita se houver uma vencedora clara.
  const notas = options.map((o) => ({ id: o.id, nota: pontuar(n, o) })).sort((a, b) => b.nota - a.nota);
  const [a, b] = notas;
  if (a && a.nota >= 20 && (!b || a.nota > b.nota)) return a.id;

  // Compatibilidade: parte do rótulo ("empresa" em "Para minha empresa").
  if (n.length >= 3) {
    const parcial = options.filter((o) => norm(o.label).includes(n));
    if (parcial.length === 1) return parcial[0].id;
  }
  return null;
}

// ---------- conversa (papo social) ----------

const CONVERSA = [
  { id: 'despedida', re: /^(tchau|xau|ate mais|ate logo|ate breve|falou|flw|fui|bye|ate amanha|boa noite e obrigad\w*)\b/ },
  { id: 'agradecimento', re: /\b(obrigad\w*|brigad\w*|valeu|vlw|agradec\w*|grat[oa]|thanks|muito obrigado)\b/ },
  { id: 'saudacao', re: /^(oi+|ola|opa|eai|e ai|eae|bom dia|boa tarde|boa noite|hey|hello|salve|fala|alo|oii+|oie)\b/ },
  { id: 'tudo_bem', re: /\b(tudo bem|tudo bom|tudo certo|como vai|como voce esta|como vc ta|beleza\?)/ },
  { id: 'robo', re: /\b(e|eh|vc e|voce e|ce e|to falando com|estou falando com) (um )?(robo|bot|maquina|humano|pessoa de verdade|gente)\b|\b(e robo|eh robo|e um bot)\b/ },
  { id: 'quem', re: /\b(qual (e )?(o )?seu nome|quem (e|eh) (voce|vc)|como (voce|vc) se chama|quem ta falando)\b/ },
  { id: 'risada', re: /^(k{2,}|(ha){2,}h?|(he){2,}|rs+|kkk\w*|haha\w*|hehe\w*)$/ },
  { id: 'elogio', re: /^(muito )?(bom|legal|top|show|otimo|massa|excelente|maravilha|perfeito|gostei|adorei|amei|que legal|bacana)( demais)?$/ },
  { id: 'ofensa', re: /\b(burro|idiota|lixo|inutil|porcaria|merda|bosta|droga de bot|bot ruim|que saco|horrivel)\b/ },
  { id: 'espera', re: /^(um momento|peraí|perai|pera|so um minuto|ja volto|aguarda|espera|um minuto|um segundo|ja ja)\b/ },
  { id: 'ajuda', re: /^(ajuda|socorro|help|como funciona|nao entendi|o que (eu )?(faco|devo fazer)|e agora|como assim|\?+|hein|ue|oque|me ajuda|pode me ajudar|nao sei|sei la|nao sei o que (fazer|responder|escolher)|to perdid[oa]|estou perdid[oa])$/ },
];

function conversa(n) {
  const x = norm(n);
  if (!x && /^[?¿]+$/.test(String(n || '').trim())) return 'ajuda';
  const hit = CONVERSA.find((c) => c.re.test(x));
  return hit ? hit.id : null;
}

module.exports = { norm, tokens, conteudo, distancia, parecida, numeroNoTexto, ehSim, ehNao, escolher, conversa, SINONIMOS };
