// Contas do app — funções puras, sem Firebase, fáceis de testar.

const DIA = 864e5;

export function parseISO(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function hojeISO(d = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export function somarDias(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + Number(n || 0));
  return hojeISO(d);
}

// Dias desde a data de plantio (0 no dia do plantio).
export function dias(dataISO, hoje = new Date()) {
  if (!dataISO) return 0;
  const h = new Date(hoje); h.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((h - parseISO(dataISO)) / DIA));
}

// Semana do plantio: dias 0–6 = semana 1, 7–13 = semana 2...
export function semana(dataISO, hoje = new Date()) {
  return Math.floor(dias(dataISO, hoje) / 7) + 1;
}

// Data (ISO) em que começa uma semana do plantio.
export function inicioSemana(dataISO, sem) {
  return somarDias(dataISO, (Number(sem) - 1) * 7);
}

const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const div = (a, b) => (b > 0 ? a / b : null);

export function resumo(plantio, gastos = [], colheitas = []) {
  const custo = gastos.reduce((s, g) => s + n(g.valor), 0);
  const caixas = colheitas.reduce((s, c) => s + n(c.caixas), 0);
  const receita = colheitas.reduce((s, c) => s + n(c.caixas) * n(c.preco), 0);
  const pes = n(plantio?.qtd);
  const lucro = receita - custo;
  return {
    custo, caixas, receita, lucro, pes,
    cxMil: div(caixas * 1000, pes),
    precoMedio: div(receita, caixas),
    custoPe: div(custo, pes),
    custoCx: div(custo, caixas),
    lucroCx: div(lucro, caixas),
    pctGasto: receita > 0 ? Math.min(100, (custo / receita) * 100) : null,
  };
}

// Data a partir da qual pode colher, pela carência da aplicação.
export function liberadoEm(aplic) {
  const c = n(aplic?.carencia);
  if (!aplic?.data || c <= 0) return null;
  return somarDias(aplic.data, c);
}

export function emCarencia(aplic, hoje = new Date()) {
  const lib = liberadoEm(aplic);
  return !!lib && lib > hojeISO(hoje);
}

// Vazão aproximada do setor em L/h: nº de gotejadores × vazão de cada um.
export function vazaoTotalLh(p) {
  const area = n(p?.area), espL = n(p?.espL), espG = n(p?.espG), vaz = n(p?.vazao);
  if (!(area > 0 && espL > 0 && espG > 0 && vaz > 0)) return null;
  return (area / (espL * espG)) * vaz;
}

export function gerarCodigo(rand = Math.random) {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += abc[Math.floor(rand() * abc.length)];
  return s;
}

// Segunda-feira da semana (calendário) de uma data.
export function segunda(iso) {
  const d = parseISO(iso);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return hojeISO(d);
}

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export function diaSemana(iso) { return DIAS[parseISO(iso).getDay()]; }

// Agrupa itens por dia: [[dataISO, itens], ...], do dia mais recente para o mais antigo.
export function porDia(lista, dataDe) {
  const m = new Map();
  lista.forEach(x => { const d = dataDe(x) || ''; if (!m.has(d)) m.set(d, []); m.get(d).push(x); });
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}
