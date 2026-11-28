import assert from 'node:assert/strict';
import * as C from '../js/calc.js';

const hoje = new Date(2026, 10, 27); // 27/11/2026
assert.equal(C.dias('2026-11-27', hoje), 0);
assert.equal(C.semana('2026-11-27', hoje), 1);
assert.equal(C.semana('2026-11-21', hoje), 1); // 6 dias
assert.equal(C.semana('2026-11-20', hoje), 2); // 7 dias
assert.equal(C.dias('2026-08-19', hoje), 100);
assert.equal(C.semana('2026-08-19', hoje), 15);
assert.equal(C.inicioSemana('2026-08-19', 15), '2026-11-25');
assert.equal(C.somarDias('2026-12-30', 3), '2027-01-02');

const r = C.resumo({ qtd: 5000 },
  [2250, 900, 1850, 1320, 3000].map(v => ({ valor: v })),
  [{ caixas: 180, preco: 85 }, { caixas: 260, preco: 70 }, { caixas: 220, preco: 95 }]);
assert.equal(r.custo, 9320);
assert.equal(r.caixas, 660);
assert.equal(r.receita, 54400);
assert.equal(r.lucro, 45080);
assert.equal(r.cxMil, 132);
assert.equal(r.precoMedio.toFixed(2), '82.42');
assert.equal(r.custoPe.toFixed(2), '1.86');
assert.equal(r.custoCx.toFixed(2), '14.12');
assert.equal(r.lucroCx.toFixed(2), '68.30');

const vazio = C.resumo({ qtd: 0 }, [], []);
assert.equal(vazio.cxMil, null);
assert.equal(vazio.custoCx, null);

assert.equal(C.liberadoEm({ data: '2026-11-24', carencia: 7 }), '2026-12-01');
assert.equal(C.emCarencia({ data: '2026-11-24', carencia: 7 }, hoje), true);
assert.equal(C.emCarencia({ data: '2026-11-10', carencia: 7 }, hoje), false);
assert.equal(C.liberadoEm({ data: '2026-11-24', carencia: 0 }), null);

assert.equal(Math.round(C.vazaoTotalLh({ area: 2500, espL: 1, espG: 0.3, vazao: 1.6 })), 13333);
assert.equal(C.vazaoTotalLh({ area: 0 }), null);
assert.match(C.gerarCodigo(), /^[A-Z2-9]{6}$/);
console.log('calc ok');
