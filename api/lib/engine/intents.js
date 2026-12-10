'use strict';

// Detecta pedidos "fora do roteiro" de vendas (suporte, fatura, cancelamento…)
// para que o Coprelito direcione o cliente ao canal certo em vez de repetir "não entendi".
// Regras por palavras-chave sobre o texto normalizado (sem acentos, minúsculo).
// Em produção, dá para trocar por um classificador (NLU/LLM) mantendo a mesma saída.

const INTENTS = [
  {
    // vem antes de "cancelamento": "se eu não gostar, posso cancelar?" é dúvida de venda
    id: 'teste',
    re: /(se|caso) (eu )?nao gostar|teste gratis|testar (a internet|o plano|antes)|periodo de teste|dias de teste|\b30 dias\b|garantia de satisfacao|posso testar/,
  },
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
        '(internet|net|conexao|wi-?fi|sinal)( (ta|esta|tá|fica|vive|so|anda))?( (muito|meio|bem|super|mt))? (caiu|cai|caindo|lent[ao]|ruim|oscilando|travando|parou|fraca?|instavel|horrivel|pessima)',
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
    re: /fidelidade|multa|taxa de (instalacao|adesao)|instalacao (e |eh )?(gratis|gratuita|paga|cobrada)|tem contrato/,
  },
  {
    id: 'instalacao',
    re: /(quanto tempo|quando|demora|prazo|quantos dias).{0,25}(instal|ligar|ativar|funcionar|chegar)|prazo de instalacao|tecnico (vem|vai|instala)|agendar (a )?instalacao|como (e|eh|funciona) a instalacao/,
  },
  {
    id: 'fibra',
    re: /simetric|o que (e|eh|significa) (a )?fibra|fibra optica (e|eh)|upload|download (e|igual|=)|velocidade de envio/,
  },
  {
    id: 'wifi',
    re: /roteador|modem (e|eh|vem|incluso|gratis|emprestado)|vem (com )?(o )?(modem|roteador)|mesh|repetidor|wi-?fi (6|na casa toda|pega|alcanc|em todos|no quarto|forte|bom|e bom)|alcance do wi-?fi/,
  },
  {
    id: 'pagamento',
    re: /cartao|credito|formas? de pagamento|como (eu )?(pago|pagar|faco pra pagar)|como (e|eh|funciona) o pagamento|aceita(m)? pix|pagar com|debito em conta/,
  },
  {
    id: 'promocao',
    re: /promoc|\bpromo\b|black friday|cupom|campanha|tem (alguma )?oferta/,
  },
  {
    id: 'cobertura',
    re: /\batendem?\b.{0,20}\b(em|no|na|minha|meu|ai|aqui|cidade|bairro|interior)\b|cobertura|tem (internet|fibra|coprel) (em|no|na|ai|aqui|pra)|chega (ai|aqui|em|no|na|ate)|tem disponibilidade/,
  },
  {
    id: 'ip',
    re: /\bip (publico|fixo|valido|dedicado)\b/,
  },
  {
    id: 'diferenca',
    re: /coprel play|biblioteca digital|coprel security|diferenca (entre|do|de|dos)|o que (e|eh|vem) (no|o|nos|com o) (play|prime|combo|gamer)|o que (tem|inclui) (no|o) plano/,
  },
  {
    id: 'recomendacao',
    re: /quantos mega|qual (plano|velocidade) (e|eh|seria|fica) (melhor|ideal|bom)|qual (voce|vc) (recomenda|indica)|o que (voce|vc) (recomenda|indica)|me (indica|recomenda)|qual o melhor plano/,
  },
  {
    id: 'produto_tv',
    re: /\b(tem|quero|e a|e o|com|incluir|adicionar|colocar) (a |uma )?(tv|televisao)\b|pacotes? de (tv|canais)|canais de tv|tem (hbo|globo|sportv|premiere|telecine|espn|discovery)/,
  },
  {
    id: 'produto_camera',
    re: /\bcamera|\bcameras\b|monitoramento|seguranca (da|pra|para a|de) (casa|minha casa)|\bcftv\b|vigiar a casa/,
  },
  {
    id: 'produto_movel',
    re: /\b(tem|quero|incluir|adicionar|colocar) (um |o )?(plano de )?(celular|movel|chip)\b|plano movel|tem 5g/,
  },
];

// Intenções que só respondem uma dúvida e devolvem o cliente ao mesmo passo.
const INFORMATIVAS = new Set(['loja', 'condicoes', 'teste', 'instalacao', 'fibra', 'wifi', 'pagamento', 'promocao', 'cobertura', 'ip', 'diferenca', 'recomendacao', 'produto_tv', 'produto_movel', 'produto_camera']);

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
