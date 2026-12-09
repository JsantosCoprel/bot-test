'use strict';

// Detecta pedidos "fora do roteiro" de vendas (suporte, fatura, cancelamento…)
// para que o Coprelito direcione o cliente ao canal certo em vez de repetir "não entendi".
// Regras por palavras-chave sobre o texto normalizado (sem acentos, minúsculo).
// Em produção, dá para trocar por um classificador (NLU/LLM) mantendo a mesma saída.

const INTENTS = [
  {
    id: 'cancelamento',
    re: /\bcancel(ar|amento|o|e|a)\b|rescind|rescisao|encerrar (o |meu )?(contrato|plano|servico)|quero sair da coprel|desistir do plano/,
  },
  {
    id: 'reclamacao',
    re: /reclama|ouvidoria|procon|anatel|pessimo|absurdo|descaso|vergonha|insatisfeit|falta de respeito/,
  },
  {
    id: 'suporte',
    re: new RegExp(
      [
        'sem (internet|sinal|conexao|net|wi-?fi|tv|linha)',
        '(internet|net|conexao|wi-?fi|sinal)( (ta|esta|tá|fica|vive|so))? (caiu|cai|caindo|lent[ao]|ruim|oscilando|travando|parou|fraca?|instavel)',
        '(internet|net|wi-?fi|tv|telefone|linha|modem|roteador)( ainda)? nao (funciona|pega|conecta|liga|esta funcionando|ta funcionando)',
        '(modem|roteador|onu).{0,20}(piscando|vermelh|apagad|desligad|queim|nao liga)',
        '(luz|led) vermelh',
        'lentidao',
        'suporte',
        'visita tecnica',
        'chamar (um )?tecnico',
        'problema (na|no|com a|com o) (internet|conexao|wi-?fi|tv|modem|linha|sinal)',
        'travando',
      ].join('|'),
    ),
  },
  {
    id: 'financeiro',
    re: /segunda via|2a via|2 via|codigo de barras|fatura|minha conta (veio|esta|ta)|cobranca|cobrad[oa]|paguei|em atraso|atrasad[oa]|religa|desbloque|bloquead[oa]|cortaram|reembols|nota fiscal/,
  },
  {
    id: 'preco',
    re: /\bcar[oa]\b|carissim|mais barat|desconto|nao (cabe|da|cabe mais) no (meu )?bolso|muito (alto|salgado)|ta puxado|esta puxado|fora do (meu )?orcamento|tem (algo|plano|opcao) (mais )?(em conta|economic)/,
  },
  {
    id: 'mudanca',
    re: /mudanca de endereco|mudar de endereco|(vou|estou|to) (me )?mudando|transferir (a |minha )?(internet|instalacao|servico)|trocar de endereco/,
  },
  {
    id: 'loja',
    re: /onde (fica|e) a loja|endereco da (loja|coprel|empresa)|horario de atendimento|loja fisica|atendimento presencial/,
  },
  {
    id: 'condicoes',
    re: /fidelidade|multa|taxa de (instalacao|adesao)|instalacao (e |eh )?(gratis|gratuita|paga|cobrada)|tem contrato|prazo de instalacao|quanto tempo (pra|para) instalar/,
  },
];

// Intenções que só respondem uma dúvida e devolvem o cliente ao mesmo passo.
const INFORMATIVAS = new Set(['loja', 'condicoes']);

// Cliente pedindo explicitamente uma pessoa (o bot nunca oferece por conta própria).
const RE_ATENDENTE = /\batendente\b|\bhumano\b|atendimento humano|pessoa de verdade|falar com (uma |um |alguem|algum)?\s?(pessoa|alguem|gente|vendedor|vendedora|consultor|consultora|atendente)|(nao quero|cansei de) falar com (robo|bot|maquina)/;
const pedeAtendente = (n) => RE_ATENDENTE.test(n || '');

function detectar(textoNormalizado) {
  const t = ` ${textoNormalizado || ''} `;
  if (t.trim().length < 4) return null;
  const hit = INTENTS.find((i) => i.re.test(t));
  return hit ? hit.id : null;
}

module.exports = { detectar, pedeAtendente, INFORMATIVAS };
