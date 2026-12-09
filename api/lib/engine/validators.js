'use strict';

const digits = (s) => String(s || '').replace(/\D/g, '');

// Os validadores aceitam o dado no meio de uma frase ("meu cep é 99010-100"),
// procurando o padrão dentro do texto antes de olhar só os dígitos.
const achar = (value, re) => {
  const m = String(value || '').match(re);
  return m ? m[0] : String(value || '');
};

function cpf(value) {
  const d = digits(achar(value, /\d{3}\.?\d{3}\.?\d{3}[-.\s]?\d{2}/));
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return null;
  for (let t = 9; t < 11; t++) {
    let sum = 0;
    for (let i = 0; i < t; i++) sum += Number(d[i]) * (t + 1 - i);
    const dv = ((sum * 10) % 11) % 10;
    if (dv !== Number(d[t])) return null;
  }
  return d;
}

function cnpj(value) {
  const d = digits(achar(value, /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}[-.\s]?\d{2}/));
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return null;
  const calc = (len) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(d[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  if (calc(12) !== Number(d[12]) || calc(13) !== Number(d[13])) return null;
  return d;
}

function cep(value) {
  const d = digits(achar(value, /\b\d{5}[-.\s]?\d{3}\b/));
  return d.length === 8 && !/^0{8}$/.test(d) ? d : null;
}

function celular(value) {
  const d = digits(achar(value, /(\+?55[\s-]?)?\(?\d{2}\)?[\s-]?9?\s?\d{4}[\s-]?\d{4}/)).replace(/^55(?=\d{10,11}$)/, '');
  if (d.length !== 10 && d.length !== 11) return null;
  if (Number(d.slice(0, 2)) < 11) return null;
  return d;
}

function email(value) {
  const v = achar(value, /[^\s@:;,<>()]+@[^\s@:;,<>()]+\.[^\s@:;,<>()]{2,}/)
    .trim()
    .toLowerCase()
    .replace(/[.,;!?]+$/, '');
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v : null;
}

const MESES = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
  jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
};

// Aceita 15/03/1990, 15-03-1990, 15031990, "15 de março de 1990" e a data no meio da frase.
function textoData(value) {
  const t = String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const ext = t.match(/(\d{1,2})\s*(?:de\s+)?([a-z]{3,9})\.?\s*(?:de\s+)?(\d{4})/);
  if (ext && MESES[ext[2]]) return `${ext[1]}/${MESES[ext[2]]}/${ext[3]}`;
  const sep = t.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (sep) return sep[0];
  const junto = t.match(/\b(\d{2})(\d{2})(\d{4})\b/);
  if (junto) return `${junto[1]}/${junto[2]}/${junto[3]}`;
  return t.trim();
}

// dd/mm/aaaa, data real e maior de 18 anos. Retorna ISO (aaaa-mm-dd) ou { erro }.
function nascimento(value, hoje = new Date()) {
  const m = textoData(value).match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return { erro: 'formato' };
  const [, dd, mm, yyyy] = m.map(Number);
  const dt = new Date(yyyy, mm - 1, dd);
  if (dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return { erro: 'formato' };
  let idade = hoje.getFullYear() - yyyy;
  if (hoje.getMonth() < mm - 1 || (hoje.getMonth() === mm - 1 && hoje.getDate() < dd)) idade--;
  if (idade < 18) return { erro: 'menor' };
  if (idade > 110) return { erro: 'formato' };
  return { iso: `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}` };
}

// Tira "meu nome é", "me chamo", "sou a"… e a pontuação do fim.
function limparNome(value) {
  return String(value || '')
    .trim()
    .replace(/^(ol[aá]|oi)[,!.\s]+/i, '')
    .replace(/^(o\s+)?(meu\s+nome\s+(completo\s+)?(é|e|eh)|me\s+chamo|eu\s+sou\s+(o|a)|sou\s+(o|a)|nome\s*:)\s*/i, '')
    .replace(/[.!,;]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function nomeCompleto(value) {
  const v = limparNome(value);
  if (!/^[A-Za-zÀ-ÿ' ]+$/.test(v)) return null;
  const partes = v.split(' ').filter((p) => p.length >= 2);
  return partes.length >= 2 ? v : null;
}

const fmt = {
  cep: (d) => `${d.slice(0, 5)}-${d.slice(5)}`,
  cpf: (d) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`,
  cnpj: (d) => `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`,
  celular: (d) => (d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`),
};

module.exports = { cpf, cnpj, cep, celular, email, nascimento, nomeCompleto, limparNome, digits, fmt };
