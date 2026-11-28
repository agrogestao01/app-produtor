import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, sendPasswordResetEmail, updateProfile
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, getFirestore,
  doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc, collection, query, where, getDocs,
  serverTimestamp, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import * as C from './calc.js';

const APP_NOME = 'App do Produtor';

const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
let db;
try {
  // Cache local: o app continua funcionando sem internet e sincroniza depois.
  db = initializeFirestore(fb, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch (e) {
  db = getFirestore(fb);
}

// ---------- estado ----------
const S = {
  carregando: true, user: null, perfil: null,
  modoLogin: 'entrar', papelNovo: 'produtor', registrando: false,
  plantios: [], clientes: [], dados: {}, admin: false, todos: [], aba: 'meus',
  perm: { adubacao: true, aplicacoes: true, financeiro: false }, perms: {},
  selId: null, clienteId: null, view: 'inicio',
};

// ---------- utilidades ----------
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = v => (v == null || !isFinite(v)) ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brlCurto = v => {
  if (v == null || !isFinite(v)) return '—';
  return Math.abs(v) >= 10000 ? 'R$ ' + (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : brl(v);
};
const num = (v, d = 0) => (v == null || !isFinite(v)) ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d });
const fdata = iso => iso ? iso.split('-').reverse().join('/') : '';
const fdataCurta = iso => iso ? iso.split('-').reverse().slice(0, 2).join('/') : '';
const hoje = () => C.hojeISO();
const iniciais = nome => String(nome || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();

let toastT;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2800);
}
function erroFirebase(e) {
  const c = e?.code || '';
  const m = {
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/invalid-email': 'E-mail inválido.',
    'auth/email-already-in-use': 'Já existe uma conta com esse e-mail.',
    'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
    'auth/missing-password': 'Digite a senha.',
    'auth/too-many-requests': 'Muitas tentativas. Espere um pouco e tente de novo.',
    'auth/network-request-failed': 'Sem internet. Tente de novo quando tiver sinal.',
    'permission-denied': 'Sem permissão para isso.',
  };
  return m[c] || 'Algo deu errado. Tente de novo.';
}
async function seguro(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); }
  catch (e) { console.error(e); toast(erroFirebase(e)); }
}

const ehTecnico = () => S.perfil?.papel === 'tecnico';
const plantiosVisiveis = () => ehTecnico() ? S.plantios.filter(p => p.donoId === S.clienteId) : S.plantios;
const P = () => plantiosVisiveis().find(p => p.id === S.selId) || plantiosVisiveis()[0] || null;
const D = pid => S.dados[pid] || { plano: [], aplicacoes: [], gastos: [], colheitas: [] };
const PERM_PADRAO = { adubacao: true, aplicacoes: true, financeiro: false };
// O que o usuário pode ver neste plantio. Técnico depende das permissões dadas pelo administrador.
const pode = (chave, p = P()) => S.admin || !ehTecnico() || (p && p.donoId === S.user.uid) ? true : !!S.perm[chave];
const ABA_PERM = { adubacao: 'adubacao', aplicacoes: 'aplicacoes', gastos: 'financeiro', colheita: 'financeiro' };
const podeMontarPlano = p => !!p && (S.admin || (p.tecnicoId === S.user.uid && pode('adubacao', p)) || (p.donoId === S.user.uid && !p.tecnicoId));
const clienteAtual = () => S.clientes.find(c => c.id === S.clienteId) || S.todos.find(c => c.id === S.clienteId);
const tecnicos = () => S.todos.filter(u => u.papel === 'tecnico');
const nomeUsuario = id => { const u = S.todos.find(x => x.id === id); return u ? (u.nome || u.email) : ''; };

// ---------- dados ----------
async function carregarDadosPlantio(pid) {
  const subs = ['plano', 'aplicacoes', 'gastos', 'colheitas'];
  // Partes sem permissão (ex.: financeiro para técnico) voltam vazias.
  const res = await Promise.all(subs.map(s => getDocs(collection(db, 'plantios', pid, s)).catch(() => ({ docs: [] }))));
  const d = {};
  subs.forEach((s, i) => { d[s] = res[i].docs.map(x => ({ id: x.id, ...x.data() })); });
  S.dados[pid] = d;
}

async function carregarTudo() {
  const uid = S.user.uid;
  if (S.admin) {
    const [us, pl] = await Promise.all([getDocs(collection(db, 'users')), getDocs(collection(db, 'plantios'))]);
    S.todos = us.docs.map(x => ({ id: x.id, ...x.data() })).sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
    S.clientes = S.todos.filter(u => u.tecnicoId === uid);
    S.plantios = pl.docs.map(x => ({ id: x.id, ...x.data() }));
    const pm = await getDocs(collection(db, 'permissoes'));
    S.perms = Object.fromEntries(pm.docs.map(x => [x.id, { ...PERM_PADRAO, ...x.data() }]));
  } else if (ehTecnico()) {
    try {
      const pm = await getDoc(doc(db, 'permissoes', uid));
      S.perm = { ...PERM_PADRAO, ...(pm.exists() ? pm.data() : {}) };
    } catch (e) { S.perm = { ...PERM_PADRAO }; }
    const [cl, pl] = await Promise.all([
      getDocs(query(collection(db, 'users'), where('tecnicoId', '==', uid))),
      getDocs(query(collection(db, 'plantios'), where('tecnicoId', '==', uid))),
    ]);
    S.clientes = cl.docs.map(x => ({ id: x.id, ...x.data() })).sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
    S.plantios = pl.docs.map(x => ({ id: x.id, ...x.data() }));
  } else {
    const pl = await getDocs(query(collection(db, 'plantios'), where('donoId', '==', uid)));
    S.plantios = pl.docs.map(x => ({ id: x.id, ...x.data() }));
  }
  S.plantios.sort((a, b) => (b.data || '').localeCompare(a.data || ''));
  await Promise.all(S.plantios.map(p => carregarDadosPlantio(p.id)));
  if (!P()) S.selId = plantiosVisiveis()[0]?.id || null;
}

async function iniciar(user) {
  S.user = user;
  const snap = await getDoc(doc(db, 'users', user.uid));
  if (snap.exists()) {
    S.perfil = snap.data();
  } else {
    S.perfil = { nome: user.displayName || user.email.split('@')[0], email: user.email, papel: 'produtor', tecnicoId: null, criadoEm: serverTimestamp() };
    await setDoc(doc(db, 'users', user.uid), S.perfil);
  }
  try { S.admin = (await getDoc(doc(db, 'admins', user.uid))).exists(); } catch (e) { S.admin = false; }
  await carregarTudo();
  S.view = ehTecnico() ? 'clientes' : 'inicio';
}

onAuthStateChanged(auth, async user => {
  if (S.registrando) return;
  S.carregando = true; render();
  try {
    if (user) await iniciar(user);
    else Object.assign(S, { user: null, perfil: null, plantios: [], clientes: [], dados: {}, selId: null, clienteId: null, papelNovo: 'produtor', modoLogin: 'entrar', admin: false, todos: [], aba: 'meus' });
  } catch (e) { console.error(e); toast(erroFirebase(e)); }
  S.carregando = false; render();
});

// ---------- ícones ----------
const ic = {
  inicio: '<path d="M3 11l9-7 9 7v9H3z"/>',
  adubacao: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>',
  aplicacoes: '<path d="M6 3h12v18H6zM9 3v18M12 8h4M12 12h4"/>',
  gastos: '<path d="M4 6h16v12H4zM4 10h16"/>',
  colheita: '<path d="M4 9h16l-2 10H6zM8 9V6h8v3"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
};
const svg = (k, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic[k]}</svg>`;

// ---------- telas ----------
function render() {
  if (S.carregando) { $app.innerHTML = '<div class="carregando">Carregando…</div>'; return; }
  if (!S.user) { $app.innerHTML = telaLogin(); return; }
  if (S.view === 'perfil') { $app.innerHTML = telaPerfil(); return; }
  if (ehTecnico() && (!S.clienteId || S.view === 'clientes')) { $app.innerHTML = telaClientes(); return; }
  $app.innerHTML = telaPlantio();
}

function telaLogin() {
  const criar = S.modoLogin === 'criar';
  return `<div class="login">
    <div><h1>${APP_NOME}</h1><div style="color:var(--mut)">Adubação, aplicações, gastos e colheita da roça.</div></div>
    <div class="abas" role="tablist">
      <button data-a="modoLogin" data-v="entrar" class="${criar ? '' : 'ativo'}">Entrar</button>
      <button data-a="modoLogin" data-v="criar" class="${criar ? 'ativo' : ''}">Criar conta</button>
    </div>
    <form class="card" data-f="login" style="display:grid;gap:12px">
      ${criar ? `
        <label>Seu nome<input name="nome" autocomplete="name" required></label>
        <div><div style="font-size:13px;color:var(--mut);margin-bottom:6px">Você é</div>
          <div class="papeis">
            <button type="button" class="papel ${S.papelNovo === 'produtor' ? 'ativo' : ''}" data-a="papel" data-v="produtor"><b>Produtor</b><span>Anoto a minha roça</span></button>
            <button type="button" class="papel ${S.papelNovo === 'tecnico' ? 'ativo' : ''}" data-a="papel" data-v="tecnico"><b>Técnico</b><span>Acompanho clientes</span></button>
          </div></div>` : ''}
      <label>E-mail<input name="email" type="email" autocomplete="email" required></label>
      <label>Senha<input name="senha" type="password" autocomplete="${criar ? 'new-password' : 'current-password'}" minlength="6" required></label>
      <div class="erro" id="erroLogin"></div>
      <button class="btn" type="submit">${criar ? 'Criar conta' : 'Entrar'}</button>
      ${criar ? '' : '<button type="button" class="link" data-a="esqueci">Esqueci a senha</button>'}
    </form>
  </div>`;
}

function topo({ voltar = '', titulo = '', sub = '', chips = true, curto = false } = {}) {
  const p = P();
  const lista = plantiosVisiveis();
  return `<header class="topo ${curto ? 'curto' : ''}">
    <div class="linha">
      ${voltar || `<div class="marca">${APP_NOME}</div>`}
      <button class="avatar" data-a="ir" data-v="perfil" aria-label="Meu perfil">${esc(iniciais(S.perfil.nome))}</button>
    </div>
    ${chips ? `<div class="chips">
      ${lista.map(x => `<button class="chip ${p && x.id === p.id ? 'ativo' : ''}" data-a="sel" data-id="${esc(x.id)}">${esc(x.cultura || 'Plantio')}${x.variedade ? ' · ' + esc(x.variedade) : ''}</button>`).join('')}
      <button class="chip novo" data-a="novoPlantio">+ Plantio</button>
    </div>` : ''}
    ${titulo ? `<div class="titulo">${titulo}</div>` : ''}
    ${sub ? `<div class="sub">${sub}</div>` : ''}
  </header>`;
}

function nav() {
  const abas = [['inicio', 'Início'], ['adubacao', 'Adubação'], ['aplicacoes', 'Aplicações'], ['gastos', 'Gastos'], ['colheita', 'Colheita']]
    .filter(([k]) => !ABA_PERM[k] || pode(ABA_PERM[k]));
  return `<nav class="nav">${abas.map(([k, l]) => `<button class="${S.view === k ? 'ativo' : ''}" data-a="ir" data-v="${k}">${svg(k)}<span>${l}</span></button>`).join('')}</nav>`;
}

function telaPlantio() {
  const p = P();
  const voltar = ehTecnico() ? `<button class="voltar" data-a="clientes">‹ ${esc(clienteAtual()?.nome || 'Clientes')}</button>` : '';
  if (!p || S.view === 'plantioForm') {
    return topo({ voltar, titulo: p && S.view === 'plantioForm' ? 'Editar plantio' : 'Novo plantio', curto: true }) +
      `<main class="sem-sobe">${formPlantio(S.view === 'plantioForm' ? p : null)}</main>`;
  }
  if (ABA_PERM[S.view] && !pode(ABA_PERM[S.view])) S.view = 'inicio';
  const meta = `${num(p.area)} m² · ${num(p.qtd)} pés · ${C.dias(p.data)} dias · semana ${C.semana(p.data)}`;
  const titulo = `${esc(p.cultura)}${p.variedade ? ' · ' + esc(p.variedade) : ''}`;
  const corpo = {
    inicio: viewInicio, adubacao: viewAdubacao, aplicacoes: viewAplicacoes, gastos: viewGastos, colheita: viewColheita,
  }[S.view] || viewInicio;
  return topo({ voltar, titulo, sub: meta }) + `<main>${corpo(p)}</main>` + nav();
}

// ----- início -----
function viewInicio(p) {
  const d = D(p.id);
  const r = C.resumo(p, d.gastos, d.colheitas);
  const sem = C.semana(p.data);
  const daSemana = d.plano.filter(x => Number(x.semana) === sem);
  const feitos = daSemana.filter(x => x.feito).length;
  const carencias = d.aplicacoes.filter(a => C.emCarencia(a));
  const ultimas = [...d.aplicacoes].sort((a, b) => (b.data || '').localeCompare(a.data || '')).slice(0, 2);
  const fin = pode('financeiro'), adu = pode('adubacao'), apl = pode('aplicacoes');
  const vaz = C.vazaoTotalLh(p);
  return `
  ${fin ? `<section class="card">
    <div class="tres">
      <div><div class="rot">Receita</div><div class="val">${brlCurto(r.receita)}</div></div>
      <div><div class="rot">Gastos</div><div class="val">${brlCurto(r.custo)}</div></div>
      <div><div class="rot">Lucro</div><div class="val ${r.lucro >= 0 ? 'verde' : 'vermelho'}">${brlCurto(r.lucro)}</div></div>
    </div>
    ${r.pctGasto != null ? `<div class="barra"><span style="width:${r.pctGasto.toFixed(1)}%"></span></div>
    <div class="legenda"><span>Gastos ${num(r.pctGasto)}%</span><span>${r.lucro >= 0 ? 'Lucro ' + num(100 - r.pctGasto) + '%' : 'Prejuízo'}</span></div>` : ''}
  </section>` : ''}
  ${apl && carencias.length ? `<div class="alerta">Em carência: não colher antes de ${fdata(carencias.map(C.liberadoEm).sort().pop())}.</div>` : ''}
  <section class="card tabela">
    <div class="card-topo"><h2>${fin ? 'Indicadores' : 'Plantio'}</h2><button class="link" data-a="editarPlantio">Editar plantio</button></div>
    ${fin ? `<div class="lin"><span>Caixas colhidas</span><span>${num(r.caixas)}</span></div>
    <div class="lin"><span>Caixas por mil pés</span><span>${num(r.cxMil, 1)}</span></div>
    <div class="lin"><span>Preço médio da caixa</span><span>${brl(r.precoMedio)}</span></div>
    <div class="lin"><span>Custo por caixa</span><span>${brl(r.custoCx)}</span></div>
    <div class="lin"><span>Custo por pé</span><span>${brl(r.custoPe)}</span></div>
    <div class="lin"><span>Lucro por caixa</span><span>${brl(r.lucroCx)}</span></div>`
    : `<div class="lin"><span>Data de plantio</span><span>${fdata(p.data)}</span></div>
    <div class="lin"><span>Espaçamento</span><span>${num(p.espL, 2)} × ${num(p.espP, 2)} m</span></div>
    <div class="lin"><span>Gotejador</span><span>${num(p.espG, 2)} m · ${num(p.vazao, 1)} L/h</span></div>
    <div class="lin"><span>Vazão do setor</span><span>${vaz ? num(vaz / 1000, 1) + ' m³/h' : '—'}</span></div>`}
  </section>
  ${adu ? `<section class="card">
    <div class="card-topo"><h2>Adubação da semana</h2><button class="link" data-a="ir" data-v="adubacao">Ver plano</button></div>
    ${daSemana.length ? `<div class="rot" style="margin-bottom:4px">${feitos} de ${daSemana.length} feito</div>${daSemana.map(itemPlano).join('')}`
      : `<div class="vazio">${p.tecnicoId ? 'O técnico não mandou adubação para esta semana.' : 'Nada programado para esta semana.'}</div>`}
  </section>` : ''}
  ${apl ? `<section class="card">
    <div class="card-topo"><h2>Aplicações</h2><button class="link" data-a="ir" data-v="aplicacoes">Ver tudo</button></div>
    ${ultimas.length ? ultimas.map(itemAplicacao).join('') : '<div class="vazio">Nenhuma aplicação lançada.</div>'}
    <button class="btn sec" data-a="ir" data-v="aplicacoes" style="margin-top:8px">+ Lançar aplicação</button>
  </section>` : ''}`;
}

// ----- adubação -----
function itemPlano(x) {
  const p = P();
  const podeApagar = podeMontarPlano(p);
  return `<div class="item ${x.feito ? 'feito' : ''}">
    <button class="check ${x.feito ? 'on' : ''}" data-a="feito" data-id="${esc(x.id)}" aria-label="${x.feito ? 'Desmarcar' : 'Marcar como feito'}">${x.feito ? svg('check', 3) : ''}</button>
    <div class="txt"><b>${esc(x.produto)}</b>${x.obs ? `<small>${esc(x.obs)}</small>` : ''}</div>
    <div class="num">${num(x.qtd, 2)} ${esc(x.unidade)}</div>
    ${podeApagar ? `<button class="x" data-a="apagar" data-col="plano" data-id="${esc(x.id)}" aria-label="Apagar">×</button>` : ''}
  </div>`;
}

const PRODUTOS = ['Nitrato de cálcio', 'Nitrato de potássio', 'Sulfato de potássio', 'Sulfato de magnésio', 'MAP purificado', 'MKP', 'Ureia', 'Cloreto de potássio', 'Ácido bórico', 'Sulfato de zinco'];

function viewAdubacao(p) {
  const d = D(p.id);
  const sem = C.semana(p.data);
  const semanas = [...new Set(d.plano.map(x => Number(x.semana)))].sort((a, b) => a - b);
  const pode = podeMontarPlano(p);
  return `
  ${pode ? `<form class="card" data-f="plano">
    <h2 style="margin-bottom:10px">Mandar adubação</h2>
    <div class="campos">
      <label>Semana<input name="semana" type="number" min="1" value="${sem}" required></label>
      <label>Unidade<select name="unidade"><option>kg</option><option>g</option><option>L</option><option>mL</option><option>sacos</option></select></label>
      <label class="cheio">Produto<input name="produto" list="produtos" required placeholder="Ex.: Nitrato de cálcio"></label>
      <label>Quantidade<input name="qtd" type="number" step="any" min="0" required></label>
      <label>Observação<input name="obs" placeholder="Ex.: dividir em 3"></label>
    </div>
    <datalist id="produtos">${PRODUTOS.map(x => `<option value="${x}">`).join('')}</datalist>
    <div class="acoes"><button class="btn" type="submit">Adicionar ao plano</button></div>
  </form>` : ''}
  <section class="card">
    <h2>Plano de adubação</h2>
    ${semanas.length ? semanas.map(s => `
      <div class="semana-tit ${s === sem ? 'agora' : ''}">Semana ${s} · a partir de ${fdataCurta(C.inicioSemana(p.data, s))}${s === sem ? ' · esta semana' : ''}</div>
      ${d.plano.filter(x => Number(x.semana) === s).map(itemPlano).join('')}`).join('')
      : `<div class="vazio">${pode ? 'Adicione os produtos de cada semana acima.' : 'O técnico ainda não mandou o plano.'}</div>`}
  </section>`;
}

// ----- aplicações -----
const TIPOS = [['Aplicação', 't-aplic'], ['Praga e doença', 't-praga'], ['Trato', 't-trato'], ['Irrigação', 't-irrig'], ['Outro', 't-outro']];
const classeTipo = t => (TIPOS.find(x => x[0] === t) || TIPOS[4])[1];

function itemAplicacao(a) {
  const lib = C.liberadoEm(a);
  const detalhes = [a.dose && `Dose ${esc(a.dose)}`, a.calda && `${num(a.calda)} L de calda`, a.alvo && `Alvo: ${esc(a.alvo)}`].filter(Boolean).join(' · ');
  return `<div class="item" style="align-items:flex-start">
    <div class="txt">
      <span class="tag ${classeTipo(a.tipo)}">${esc(a.tipo)}</span> <small style="display:inline">${fdata(a.data)}</small>
      <div style="margin-top:4px"><b>${esc(a.produto || a.obs || '')}</b></div>
      ${detalhes ? `<small>${detalhes}</small>` : ''}
      ${a.produto && a.obs ? `<small>${esc(a.obs)}</small>` : ''}
      ${lib ? `<div class="alerta ${C.emCarencia(a) ? '' : 'ok'}">${C.emCarencia(a) ? 'Carência: colher a partir de ' + fdata(lib) : 'Carência cumprida em ' + fdata(lib)}</div>` : ''}
    </div>
    <button class="x" data-a="apagar" data-col="aplicacoes" data-id="${esc(a.id)}" aria-label="Apagar">×</button>
  </div>`;
}

function viewAplicacoes(p) {
  const lista = [...D(p.id).aplicacoes].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
  return `
  <form class="card" data-f="aplicacao">
    <h2 style="margin-bottom:10px">Lançar aplicação ou anotação</h2>
    <div class="campos">
      <label>Data<input name="data" type="date" value="${hoje()}" required></label>
      <label>Tipo<select name="tipo">${TIPOS.map(([t]) => `<option>${t}</option>`).join('')}</select></label>
      <label class="cheio">Produto ou o que foi feito<input name="produto" placeholder="Ex.: fungicida, mosca-branca, desbrota"></label>
      <label>Dose<input name="dose" placeholder="Ex.: 50 mL/20 L"></label>
      <label>Calda (L)<input name="calda" type="number" step="any" min="0"></label>
      <label>Alvo<input name="alvo" placeholder="Ex.: requeima"></label>
      <label>Carência (dias)<input name="carencia" type="number" min="0" step="1"></label>
      <label class="cheio">Observação<input name="obs" placeholder="Canteiro, clima, quem aplicou…"></label>
    </div>
    <div class="acoes"><button class="btn" type="submit">Salvar</button></div>
  </form>
  <section class="card"><h2>Histórico</h2>${lista.length ? lista.map(itemAplicacao).join('') : '<div class="vazio">Nada lançado ainda.</div>'}</section>`;
}

// ----- gastos -----
const CATS = ['Mudas', 'Adubo', 'Defensivo', 'Mão de obra', 'Material', 'Frete', 'Caixas', 'Irrigação', 'Outro'];
function viewGastos(p) {
  const lista = [...D(p.id).gastos].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
  const total = lista.reduce((s, g) => s + Number(g.valor || 0), 0);
  return `
  <form class="card" data-f="gasto">
    <h2 style="margin-bottom:10px">Lançar gasto</h2>
    <div class="campos">
      <label>Data<input name="data" type="date" value="${hoje()}" required></label>
      <label>Tipo<select name="cat">${CATS.map(c => `<option>${c}</option>`).join('')}</select></label>
      <label>Descrição<input name="desc" placeholder="Ex.: 2 diárias"></label>
      <label>Valor (R$)<input name="valor" type="number" step="0.01" min="0" required></label>
    </div>
    <div class="acoes"><button class="btn" type="submit">Lançar gasto</button></div>
  </form>
  <section class="card"><h2>Gastos do plantio</h2>
    ${lista.length ? lista.map(g => `<div class="item"><div class="txt"><b>${esc(g.desc || g.cat)}</b><small>${fdata(g.data)} · ${esc(g.cat)}</small></div><div class="num">${brl(Number(g.valor))}</div><button class="x" data-a="apagar" data-col="gastos" data-id="${esc(g.id)}" aria-label="Apagar">×</button></div>`).join('')
      + `<div class="total"><span>Total</span><span>${brl(total)}</span></div>` : '<div class="vazio">Nenhum gasto lançado.</div>'}
  </section>`;
}

// ----- colheita -----
function viewColheita(p) {
  const lista = [...D(p.id).colheitas].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
  const r = C.resumo(p, D(p.id).gastos, lista);
  return `
  <form class="card" data-f="colheita">
    <h2 style="margin-bottom:10px">Lançar colheita e venda</h2>
    <div class="campos">
      <label>Data<input name="data" type="date" value="${hoje()}" required></label>
      <label>Caixas<input name="caixas" type="number" step="any" min="0" required></label>
      <label class="cheio">Preço da caixa (R$)<input name="preco" type="number" step="0.01" min="0" required></label>
    </div>
    <div class="acoes"><button class="btn" type="submit">Lançar colheita</button></div>
  </form>
  <section class="card"><h2>Colheitas</h2>
    ${lista.length ? lista.map(c => `<div class="item"><div class="txt"><b>${num(c.caixas)} caixas</b><small>${fdata(c.data)} · ${brl(Number(c.preco))} a caixa</small></div><div class="num">${brl(c.caixas * c.preco)}</div><button class="x" data-a="apagar" data-col="colheitas" data-id="${esc(c.id)}" aria-label="Apagar">×</button></div>`).join('')
      + `<div class="total"><span>${num(r.caixas)} caixas · média ${brl(r.precoMedio)}</span><span>${brl(r.receita)}</span></div>` : '<div class="vazio">Nenhuma colheita lançada.</div>'}
  </section>`;
}

// ----- plantio -----
function formPlantio(p) {
  const v = k => esc(p?.[k] ?? '');
  const vaz = p ? C.vazaoTotalLh(p) : null;
  const semCliente = ehTecnico() && !S.clienteId;
  return `<form class="card" data-f="plantio">
    ${!p ? `<p style="margin:0 0 12px;color:var(--mut);font-size:14px">${ehTecnico() ? 'Cadastre o plantio do cliente.' : 'Cadastre o seu plantio para começar.'}</p>` : ''}
    <div class="campos">
      <label>Cultura<input name="cultura" value="${v('cultura')}" required placeholder="Ex.: Tomate"></label>
      <label>Variedade<input name="variedade" value="${v('variedade')}" placeholder="Ex.: Italiano"></label>
      <label>Área (m²)<input name="area" type="number" step="any" min="0" value="${v('area')}"></label>
      <label>Quantidade de pés<input name="qtd" type="number" step="1" min="0" value="${v('qtd')}" required></label>
      <label>Espaço entre linhas (m)<input name="espL" type="number" step="any" min="0" value="${v('espL')}"></label>
      <label>Espaço entre plantas (m)<input name="espP" type="number" step="any" min="0" value="${v('espP')}"></label>
      <label>Espaço do gotejador (m)<input name="espG" type="number" step="any" min="0" value="${v('espG')}"></label>
      <label>Vazão do gotejador (L/h)<input name="vazao" type="number" step="any" min="0" value="${v('vazao')}"></label>
      <label class="cheio">Data de plantio<input name="data" type="date" value="${v('data') || hoje()}" required></label>
    </div>
    ${vaz ? `<p class="rot" style="margin:10px 0 0">Vazão aproximada do setor: ${num(vaz / 1000, 1)} m³/h</p>` : ''}
    <div class="acoes">
      ${plantiosVisiveis().length ? '<button type="button" class="btn sec" data-a="ir" data-v="inicio">Cancelar</button>' : ''}
      <button class="btn" type="submit" ${semCliente ? 'disabled' : ''}>Salvar</button>
    </div>
    ${p && p.donoId === S.user.uid ? '<button type="button" class="btn perigo" style="margin-top:10px" data-a="apagarPlantio">Apagar plantio</button>' : ''}
  </form>`;
}

// ----- técnico: clientes -----
function cardCliente(c, comTecnico) {
  const ps = S.plantios.filter(p => p.donoId === c.id);
  let pend = 0, car = 0;
  ps.forEach(p => {
    const d = D(p.id), s = C.semana(p.data);
    pend += d.plano.filter(x => Number(x.semana) === s && !x.feito).length;
    car += d.aplicacoes.filter(a => C.emCarencia(a)).length;
  });
  const abrir = `<button class="cliente" data-a="abrirCliente" data-id="${esc(c.id)}">
      <div class="linha"><b>${esc(c.nome || c.email)}</b><span class="rot">${ps.length} plantio${ps.length === 1 ? '' : 's'}</span></div>
      <div class="rot">${ps.map(p => esc(p.cultura) + ' · sem. ' + C.semana(p.data)).join(' — ') || 'Sem plantio cadastrado'}</div>
      ${pend || car ? `<div class="pills">${pend ? `<span class="tag t-trato">${pend} adubação pendente</span>` : ''}${car ? `<span class="tag t-praga">${car} em carência</span>` : ''}</div>` : ''}
    </button>`;
  if (!comTecnico) return abrir;
  return `<div class="card" style="padding:0;overflow:hidden">
    <div style="border-bottom:1px solid var(--line2)">${abrir.replace('class="cliente"', 'class="cliente" style="border:0;border-radius:0"')}</div>
    <label style="padding:10px 14px;display:flex;align-items:center;gap:10px">
      <span style="white-space:nowrap">Técnico</span>
      <select data-atribuir="${esc(c.id)}">
        <option value="">Sem técnico</option>
        ${tecnicos().map(t => `<option value="${esc(t.id)}" ${c.tecnicoId === t.id ? 'selected' : ''}>${esc(t.nome || t.email)}${t.id === S.user.uid ? ' (você)' : ''}</option>`).join('')}
      </select>
    </label>
  </div>`;
}

function telaClientes() {
  const todos = S.admin && S.aba === 'todos';
  const produtores = S.todos.filter(u => u.papel !== 'tecnico');
  let corpo;
  if (todos) {
    const resumoTec = tecnicos().map(t => {
      const pm = S.perms[t.id] || PERM_PADRAO;
      const ck = (k, l) => `<label style="display:inline-flex;align-items:center;gap:6px;color:var(--ink);font-size:13px"><input type="checkbox" data-perm="${esc(t.id)}" data-k="${k}" ${pm[k] ? 'checked' : ''} ${t.id === S.user.uid ? 'disabled' : ''} style="width:20px;min-height:20px;height:20px">${l}</label>`;
      return `<div class="lin" style="flex-wrap:wrap"><span>${esc(t.nome || t.email)}${t.id === S.user.uid ? ' (você)' : ''} · código ${esc(t.codigo || '—')}</span><span>${(n => n + (n === 1 ? ' produtor' : ' produtores'))(produtores.filter(p => p.tecnicoId === t.id).length)}</span>
        ${t.id === S.user.uid ? '' : `<div style="flex-basis:100%;display:flex;gap:14px;flex-wrap:wrap;padding-top:6px"><span class="rot" style="align-self:center">Pode ver:</span>${ck('adubacao', 'Adubação')}${ck('aplicacoes', 'Aplicações')}${ck('financeiro', 'Financeiro')}</div>`}</div>`;
    }).join('');
    const semTec = produtores.filter(p => !p.tecnicoId).length;
    corpo = `<section class="card tabela"><h2 style="margin-bottom:6px">Técnicos</h2>${resumoTec || '<div class="vazio">Nenhum técnico cadastrado.</div>'}
        ${semTec ? `<div class="lin"><span>Produtores sem técnico</span><span>${semTec}</span></div>` : ''}</section>
      ${produtores.length ? produtores.map(c => cardCliente(c, true)).join('') : '<div class="card vazio">Nenhum produtor cadastrado ainda.</div>'}`;
  } else {
    corpo = S.clientes.length ? S.clientes.map(c => cardCliente(c, false)).join('')
      : `<div class="card vazio">Nenhum cliente ainda. Peça para o produtor criar a conta no app e digitar o seu código <b>${esc(S.perfil.codigo || '')}</b> no perfil dele.</div>`;
  }
  return `<header class="topo curto">
      <div class="linha"><div class="marca">${APP_NOME}${S.admin ? ' · Administrador' : ''}</div><button class="avatar" data-a="ir" data-v="perfil" aria-label="Meu perfil">${esc(iniciais(S.perfil.nome))}</button></div>
      <div class="titulo">${todos ? 'Todos os produtores' : 'Meus clientes'}</div>
      <div class="sub">Seu código para vincular clientes: <b style="color:#fff;letter-spacing:2px">${esc(S.perfil.codigo || '—')}</b></div>
      ${S.admin ? `<div class="chips"><button class="chip ${todos ? '' : 'ativo'}" data-a="aba" data-v="meus">Meus clientes</button><button class="chip ${todos ? 'ativo' : ''}" data-a="aba" data-v="todos">Todos (${produtores.length})</button></div>` : ''}
    </header>
    <main class="sem-sobe" style="padding-bottom:30px">
      ${corpo}
      <button class="btn sec" data-a="recarregar">Atualizar lista</button>
    </main>`;
}

// ----- perfil -----
function telaPerfil() {
  const pr = S.perfil;
  const voltar = `<button class="voltar" data-a="ir" data-v="${ehTecnico() ? 'clientes' : 'inicio'}">‹ Voltar</button>`;
  return `<header class="topo curto"><div class="linha">${voltar}</div><div class="titulo">${esc(pr.nome)}</div><div class="sub">${esc(pr.email)} · ${ehTecnico() ? 'Técnico' : 'Produtor'}</div></header>
  <main class="sem-sobe" style="padding-bottom:30px">
    ${ehTecnico() ? `<section class="card"><h2>Seu código</h2><div class="codigo">${esc(pr.codigo || '—')}</div>
      <p class="rot" style="margin:0">Passe esse código para o produtor. Ele digita no perfil dele e você passa a ver os plantios dele e mandar a adubação.</p></section>`
    : `<section class="card"><h2>Técnico</h2>
      ${pr.tecnicoId ? `<p style="font-size:14px">Você está vinculado a um técnico (código <b>${esc(pr.codigoVinculo)}</b>). Ele vê os seus plantios e manda o plano de adubação.</p>
        <button class="btn perigo" data-a="desvincular">Desvincular técnico</button>`
      : `<form data-f="vincular" style="display:grid;gap:10px;margin-top:8px">
        <label>Código do técnico<input name="codigo" maxlength="6" autocapitalize="characters" required placeholder="Ex.: K7M2QX" style="text-transform:uppercase;letter-spacing:2px"></label>
        <button class="btn" type="submit">Vincular</button>
        <p class="rot" style="margin:0">Ao vincular, o técnico passa a ver os seus plantios, gastos e colheitas. Você pode desvincular quando quiser.</p>
      </form>`}
    </section>`}
    <form class="card" data-f="nome" style="display:grid;gap:10px"><h2>Seu nome</h2><input name="nome" value="${esc(pr.nome)}" required><button class="btn sec" type="submit">Salvar nome</button></form>
    <button class="btn perigo" data-a="sair">Sair da conta</button>
  </main>`;
}

// ---------- ações ----------
const dadosForm = f => Object.fromEntries(new FormData(f).entries());
const numero = v => (v === '' || v == null ? null : Number(v));

async function salvarSub(col, dados) {
  const p = P();
  const ref = await addDoc(collection(db, 'plantios', p.id, col), { ...dados, criadoPor: S.user.uid, criadoEm: serverTimestamp() });
  if (!S.dados[p.id]) S.dados[p.id] = { plano: [], aplicacoes: [], gastos: [], colheitas: [] };
  S.dados[p.id][col].push({ id: ref.id, ...dados });
}

const formularios = {
  async login(f) {
    const v = dadosForm(f);
    const err = document.getElementById('erroLogin');
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true; err.textContent = '';
    try {
      if (S.modoLogin === 'entrar') {
        await signInWithEmailAndPassword(auth, v.email.trim(), v.senha);
      } else {
        S.registrando = true;
        const cred = await createUserWithEmailAndPassword(auth, v.email.trim(), v.senha);
        const uid = cred.user.uid;
        await updateProfile(cred.user, { displayName: v.nome.trim() });
        const perfil = { nome: v.nome.trim(), email: v.email.trim(), papel: S.papelNovo, tecnicoId: null, criadoEm: serverTimestamp() };
        await setDoc(doc(db, 'users', uid), perfil);
        if (S.papelNovo === 'tecnico') {
          let codigo;
          for (let i = 0; i < 8; i++) {
            const c = C.gerarCodigo();
            if (!(await getDoc(doc(db, 'codigos', c))).exists()) { codigo = c; break; }
          }
          await setDoc(doc(db, 'codigos', codigo), { tecnicoId: uid, criadoEm: serverTimestamp() });
          await updateDoc(doc(db, 'users', uid), { codigo });
        }
        S.registrando = false;
        S.carregando = true; render();
        await iniciar(cred.user);
        S.carregando = false; render();
      }
    } catch (e) {
      console.error(e);
      S.registrando = false;
      err.textContent = erroFirebase(e); btn.disabled = false;
    }
  },
  async plantio(f) {
    const v = dadosForm(f);
    const dados = {
      cultura: v.cultura.trim(), variedade: v.variedade.trim(), data: v.data,
      area: numero(v.area), qtd: numero(v.qtd), espL: numero(v.espL), espP: numero(v.espP), espG: numero(v.espG), vazao: numero(v.vazao),
    };
    const atual = S.view === 'plantioForm' ? P() : null;
    await seguro(async () => {
      if (atual) {
        await updateDoc(doc(db, 'plantios', atual.id), dados);
        Object.assign(atual, dados);
      } else {
        const donoId = ehTecnico() ? S.clienteId : S.user.uid;
        const tecnicoId = S.admin ? (clienteAtual()?.tecnicoId || null) : ehTecnico() ? S.user.uid : (S.perfil.tecnicoId || null);
        const novo = { ...dados, donoId, tecnicoId, criadoEm: serverTimestamp() };
        const ref = await addDoc(collection(db, 'plantios'), novo);
        S.plantios.unshift({ id: ref.id, ...novo });
        S.dados[ref.id] = { plano: [], aplicacoes: [], gastos: [], colheitas: [] };
        S.selId = ref.id;
      }
      S.view = 'inicio'; render();
    }, 'Plantio salvo');
  },
  async plano(f) {
    const v = dadosForm(f);
    await seguro(async () => {
      await salvarSub('plano', { semana: Number(v.semana), produto: v.produto.trim(), qtd: Number(v.qtd), unidade: v.unidade, obs: v.obs.trim(), feito: false });
      render();
    }, 'Adicionado ao plano');
  },
  async aplicacao(f) {
    const v = dadosForm(f);
    if (!v.produto.trim() && !v.obs.trim()) { toast('Escreva o produto ou uma observação.'); return; }
    await seguro(async () => {
      await salvarSub('aplicacoes', { data: v.data, tipo: v.tipo, produto: v.produto.trim(), dose: v.dose.trim(), calda: numero(v.calda), alvo: v.alvo.trim(), carencia: numero(v.carencia), obs: v.obs.trim() });
      render();
    }, 'Salvo');
  },
  async gasto(f) {
    const v = dadosForm(f);
    await seguro(async () => {
      await salvarSub('gastos', { data: v.data, cat: v.cat, desc: v.desc.trim(), valor: Number(v.valor) });
      render();
    }, 'Gasto lançado');
  },
  async colheita(f) {
    const v = dadosForm(f);
    await seguro(async () => {
      await salvarSub('colheitas', { data: v.data, caixas: Number(v.caixas), preco: Number(v.preco) });
      render();
    }, 'Colheita lançada');
  },
  async vincular(f) {
    const codigo = dadosForm(f).codigo.trim().toUpperCase();
    await seguro(async () => {
      const snap = await getDoc(doc(db, 'codigos', codigo));
      if (!snap.exists()) { toast('Código não encontrado. Confira com o técnico.'); return; }
      const tecnicoId = snap.data().tecnicoId;
      await updateDoc(doc(db, 'users', S.user.uid), { tecnicoId, codigoVinculo: codigo });
      Object.assign(S.perfil, { tecnicoId, codigoVinculo: codigo });
      await atualizarTecnicoDosPlantios(tecnicoId);
      toast('Técnico vinculado');
      render();
    });
  },
  async nome(f) {
    const nome = dadosForm(f).nome.trim();
    await seguro(async () => {
      await updateDoc(doc(db, 'users', S.user.uid), { nome });
      S.perfil.nome = nome; render();
    }, 'Nome salvo');
  },
};

async function atribuirTecnico(prodId, tecId) {
  const tec = S.todos.find(u => u.id === tecId);
  const dados = { tecnicoId: tecId || null, codigoVinculo: tec?.codigo || null };
  await updateDoc(doc(db, 'users', prodId), dados);
  const dele = S.plantios.filter(p => p.donoId === prodId);
  if (dele.length) {
    const b = writeBatch(db);
    dele.forEach(p => { b.update(doc(db, 'plantios', p.id), { tecnicoId: dados.tecnicoId }); p.tecnicoId = dados.tecnicoId; });
    await b.commit();
  }
  const u = S.todos.find(x => x.id === prodId);
  if (u) Object.assign(u, dados);
  S.clientes = S.todos.filter(x => x.tecnicoId === S.user.uid);
}

async function atualizarTecnicoDosPlantios(tecnicoId) {
  const meus = S.plantios.filter(p => p.donoId === S.user.uid);
  if (!meus.length) return;
  const b = writeBatch(db);
  meus.forEach(p => { b.update(doc(db, 'plantios', p.id), { tecnicoId }); p.tecnicoId = tecnicoId; });
  await b.commit();
}

const acoes = {
  modoLogin: el => { S.modoLogin = el.dataset.v; render(); },
  papel: el => { S.papelNovo = el.dataset.v; document.querySelectorAll('.papel').forEach(b => b.classList.toggle('ativo', b.dataset.v === S.papelNovo)); },
  async esqueci() {
    const email = document.querySelector('input[name=email]')?.value.trim();
    if (!email) { document.getElementById('erroLogin').textContent = 'Digite o seu e-mail acima e clique de novo.'; return; }
    await seguro(() => sendPasswordResetEmail(auth, email), 'Enviamos um e-mail para trocar a senha.');
  },
  ir: el => { S.view = el.dataset.v; render(); window.scrollTo(0, 0); },
  sel: el => { S.selId = el.dataset.id; if (S.view === 'plantioForm') S.view = 'inicio'; render(); },
  novoPlantio: () => { S.selId = null; S.view = 'plantioForm'; render(); },
  editarPlantio: () => { S.view = 'plantioForm'; render(); },
  clientes: () => { S.clienteId = null; S.view = 'clientes'; render(); },
  aba: el => { S.aba = el.dataset.v; render(); },
  abrirCliente: el => { S.clienteId = el.dataset.id; S.selId = plantiosVisiveis()[0]?.id || null; S.view = 'inicio'; render(); window.scrollTo(0, 0); },
  async recarregar() { await seguro(async () => { await carregarTudo(); render(); }, 'Atualizado'); },
  async feito(el) {
    const p = P(); const it = D(p.id).plano.find(x => x.id === el.dataset.id);
    if (!it) return;
    const feito = !it.feito;
    await seguro(async () => {
      await updateDoc(doc(db, 'plantios', p.id, 'plano', it.id), { feito, feitoEm: feito ? hoje() : null });
      it.feito = feito; it.feitoEm = feito ? hoje() : null; render();
    });
  },
  async apagar(el) {
    if (!confirm('Apagar este lançamento?')) return;
    const p = P(); const col = el.dataset.col; const id = el.dataset.id;
    await seguro(async () => {
      await deleteDoc(doc(db, 'plantios', p.id, col, id));
      S.dados[p.id][col] = D(p.id)[col].filter(x => x.id !== id); render();
    }, 'Apagado');
  },
  async apagarPlantio() {
    const p = P();
    if (!confirm(`Apagar o plantio ${p.cultura}? Os lançamentos dele deixam de aparecer.`)) return;
    await seguro(async () => {
      await deleteDoc(doc(db, 'plantios', p.id));
      S.plantios = S.plantios.filter(x => x.id !== p.id);
      S.selId = plantiosVisiveis()[0]?.id || null; S.view = 'inicio'; render();
    }, 'Plantio apagado');
  },
  async desvincular() {
    if (!confirm('Desvincular o técnico? Ele deixa de ver os seus plantios.')) return;
    await seguro(async () => {
      // Primeiro o perfil, depois os plantios: as regras conferem o técnico do perfil.
      await updateDoc(doc(db, 'users', S.user.uid), { tecnicoId: null, codigoVinculo: null });
      Object.assign(S.perfil, { tecnicoId: null, codigoVinculo: null });
      await atualizarTecnicoDosPlantios(null);
      render();
    }, 'Técnico desvinculado');
  },
  async sair() { await signOut(auth); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]');
  if (!el || !acoes[el.dataset.a]) return;
  e.preventDefault();
  acoes[el.dataset.a](el);
});
document.addEventListener('change', e => {
  const ck = e.target.closest('input[data-perm]');
  if (ck && S.admin) {
    const tecId = ck.dataset.perm;
    const novo = { ...(S.perms[tecId] || PERM_PADRAO), [ck.dataset.k]: ck.checked };
    seguro(async () => { await setDoc(doc(db, 'permissoes', tecId), novo); S.perms[tecId] = novo; }, 'Permissão salva');
    return;
  }
  const sel = e.target.closest('select[data-atribuir]');
  if (!sel || !S.admin) return;
  const prod = S.todos.find(u => u.id === sel.dataset.atribuir);
  const tecNome = sel.value ? nomeUsuario(sel.value) : 'nenhum técnico';
  if (!confirm(`Passar ${prod?.nome || 'este produtor'} para ${tecNome}?`)) { render(); return; }
  seguro(async () => { await atribuirTecnico(sel.dataset.atribuir, sel.value); render(); }, 'Técnico alterado');
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-f]');
  if (!f || !formularios[f.dataset.f]) return;
  e.preventDefault();
  formularios[f.dataset.f](f);
});
