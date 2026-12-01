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
  // Caixa sem preço: o produtor vendeu e ainda não sabe quanto recebe.
  const comPreco = colheitas.filter(c => n(c.preco) > 0);
  const caixasComPreco = comPreco.reduce((s, c) => s + n(c.caixas), 0);
  const receita = comPreco.reduce((s, c) => s + n(c.caixas) * n(c.preco), 0);
  const pes = n(plantio?.qtd);
  const lucro = receita - custo;
  return {
    custo, caixas, receita, lucro, pes,
    caixasSemPreco: caixas - caixasComPreco,
    cxMil: div(caixas * 1000, pes),
    precoMedio: div(receita, caixasComPreco),
    custoPe: div(custo, pes),
    custoCx: div(custo, caixas),
    lucroCx: div(lucro, caixasComPreco),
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

// ---------- programas de adubação ----------
const NOMES_DIA = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, 'sáb': 6, sab: 6 };

// Data de um dia da semana (seg, ter...) dentro da semana N do programa.
// Semana 1 = dias 1 a 7 depois do transplante; cada janela de 7 dias tem todos os dias da semana uma vez.
export function dataNaSemana(dataPlantio, semanaN, dia) {
  const inicio = somarDias(dataPlantio, (semanaN - 1) * 7 + 1);
  const alvo = NOMES_DIA[dia];
  for (let k = 0; k < 7; k++) {
    const d = somarDias(inicio, k);
    if (parseISO(d).getDay() === alvo) return d;
  }
  return inicio;
}

// Converte o total (g ou mL) para uma quantidade fácil de pesar.
export function quantidade(totalBase, unidadeBase) {
  const liq = unidadeBase === 'mL';
  const ind = !unidadeBase;
  if (totalBase >= 1000) {
    return { qtd: Math.round(totalBase / 10) / 100, unidade: ind ? 'kg/L' : liq ? 'L' : 'kg' };
  }
  return { qtd: Math.round(totalBase * 10) / 10, unidade: ind ? 'g/mL' : liq ? 'mL' : 'g' };
}

// Gera os dias de adubação de um programa para um plantio, a partir de uma data.
// Retorna [{ data, semana, itens: [{ produto, dosePlanta, qtd, unidade, bio }] }], um por dia.
export function gerarPlano(programa, plantio, { aPartirDe, unidades = {}, ajustes = [] } = {}) {
  const pes = Number(plantio.qtd) || 0;
  const dias = new Map();
  for (const [semStr, itens] of Object.entries(programa.semanas)) {
    const sem = Number(semStr);
    for (const [produto, dose0, diasApl, bio] of itens) {
      let dose = dose0;
      for (const a of ajustes) if (a.produto === produto && sem >= a.aPartirSemana) dose *= 1 + a.pct / 100;
      dose = Math.round(dose * 1000) / 1000;
      const lista = diasApl.length ? diasApl : ['seg'];
      for (const dia of lista) {
        const data = dataNaSemana(plantio.data, sem, dia);
        if (aPartirDe && data < aPartirDe) continue;
        const q = quantidade(dose * pes, unidades[produto]);
        if (!dias.has(data)) dias.set(data, { data, semana: sem, itens: [] });
        dias.get(data).itens.push({ produto, dosePlanta: dose, qtd: q.qtd, unidade: q.unidade, bio: !!bio, ...(diasApl.length ? {} : { diaLivre: true }) });
      }
    }
  }
  return [...dias.values()].sort((a, b) => a.data.localeCompare(b.data));
}

// Nutrientes (g por planta) de uma lista de itens, pela garantia de cada produto.
export function nutrientes(itens, garantias) {
  const t = { N: 0, P2O5: 0, K2O: 0, Ca: 0, Mg: 0 };
  for (const it of itens) {
    const g = garantias[it.produto];
    if (!g) continue;
    for (const k of Object.keys(t)) t[k] += (Number(it.dosePlanta) || 0) * (g[k] || 0) / 100;
  }
  return t;
}

// Semana do programa: dias 1 a 7 depois do transplante = semana 1 (o dia do transplante conta como semana 1).
export function semanaPrograma(dataPlantio, hoje = new Date()) {
  const d = dias(dataPlantio, hoje);
  return d <= 0 ? 1 : Math.floor((d - 1) / 7) + 1;
}

// Converte uma quantidade digitada para g ou mL.
export function paraBase(qtd, unidade) {
  return ['kg', 'L', 'kg/L'].includes(unidade) ? Number(qtd) * 1000 : unidade === 'sacos' ? NaN : Number(qtd);
}
