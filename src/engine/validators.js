'use strict';

const digits = (s) => String(s || '').replace(/\D/g, '');

function cpf(value) {
  const d = digits(value);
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
  const d = digits(value);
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
  const d = digits(value);
  return d.length === 8 && !/^0{8}$/.test(d) ? d : null;
}

function celular(value) {
  const d = digits(value).replace(/^55(?=\d{10,11}$)/, '');
  if (d.length !== 10 && d.length !== 11) return null;
  if (Number(d.slice(0, 2)) < 11) return null;
  return d;
}

function email(value) {
  const v = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v : null;
}

// dd/mm/aaaa, data real e maior de 18 anos. Retorna ISO (aaaa-mm-dd) ou null.
function nascimento(value, hoje = new Date()) {
  const m = String(value || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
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

function nomeCompleto(value) {
  const v = String(value || '').trim().replace(/\s+/g, ' ');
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

module.exports = { cpf, cnpj, cep, celular, email, nascimento, nomeCompleto, digits, fmt };
