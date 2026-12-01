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
import { PROGRAMAS, GARANTIAS, UNIDADES } from './programas.js';

const APP_NOME = 'Agro Gestão';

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
  perm: { adubacao: true, aplicacoes: true, financeiro: false, fotos: true }, perms: {}, fotos: {},
  menu: null, editando: null, trocarPrograma: false, previa: null, verFuturo: false, verPassado: false, avulsa: false, ajustar: false,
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

// ---------- sem internet ----------
// As gravações vão primeiro para o celular (cache do Firestore) e sobem quando houver sinal.
// Não esperamos o servidor responder: a tela atualiza na hora.
let pendentes = 0;
function gravar(promessa) {
  pendentes++; atualizarAviso();
  promessa
    .catch(e => { console.error(e); toast(erroFirebase(e)); recarregarSilencioso(); })
    .finally(() => { pendentes--; atualizarAviso(); });
}
async function recarregarSilencioso() {
  try { await carregarTudo(); render(); } catch (e) { console.error(e); }
}
const aviso = document.createElement('div');
aviso.id = 'aviso-rede'; aviso.setAttribute('role', 'status');
document.body.appendChild(aviso);
function atualizarAviso() {
  const off = !navigator.onLine;
  const txt = off
    ? (pendentes ? `Sem internet · ${pendentes} lançamento${pendentes > 1 ? 's' : ''} para enviar` : 'Sem internet · o que você lançar fica salvo no celular')
    : (pendentes ? `Enviando ${pendentes} lançamento${pendentes > 1 ? 's' : ''}…` : '');
  aviso.textContent = txt;
  aviso.className = txt ? (off ? 'on off' : 'on') : '';
}
window.addEventListener('online', atualizarAviso);
window.addEventListener('offline', atualizarAviso);
atualizarAviso();
const precisaInternet = () => { if (navigator.onLine) return false; toast('Isso precisa de internet. Tente quando tiver sinal.'); return true; };

if ('serviceWorker' in navigator) {
  // Guarda o app no celular para abrir mesmo sem sinal.
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
}

const ehTecnico = () => S.perfil?.papel === 'tecnico';
const plantiosVisiveis = () => ehTecnico() ? S.plantios.filter(p => p.donoId === S.clienteId) : S.plantios;
const P = () => plantiosVisiveis().find(p => p.id === S.selId) || plantiosVisiveis()[0] || null;
const D = pid => S.dados[pid] || { plano: [], aplicacoes: [], gastos: [], colheitas: [] };
const PERM_PADRAO = { adubacao: true, aplicacoes: true, financeiro: false, fotos: true };
// O que o usuário pode ver neste plantio. Técnico depende das permissões dadas pelo administrador.
const pode = (chave, p = P()) => S.admin || !ehTecnico() || (p && p.donoId === S.user.uid) ? true : !!S.perm[chave];
const ABA_PERM = { adubacao: 'adubacao', aplicacoes: 'aplicacoes', gastos: 'financeiro', colheita: 'financeiro', fotos: 'fotos' };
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
  fotos: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  nota: '<path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5"/>',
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
      ${lista.map(x => `<button class="chip ${p && x.id === p.id && S.view !== 'plantioNovo' ? 'ativo' : ''}" data-a="sel" data-id="${esc(x.id)}">${esc(x.cultura || 'Plantio')}${x.variedade ? ' · ' + esc(x.variedade) : ''}</button>`).join('')}
      <button class="chip novo ${S.view === 'plantioNovo' ? 'ativo' : ''}" data-a="novoPlantio">+ Plantio</button>
    </div>` : ''}
    ${titulo ? `<div class="titulo">${titulo}</div>` : ''}
    ${sub ? `<div class="sub">${sub}</div>` : ''}
  </header>`;
}

function nav() {
  const abas = [['inicio', 'Início'], ['adubacao', 'Adubação'], ['aplicacoes', 'Aplicações'], ['gastos', 'Gastos'], ['colheita', 'Colheita'], ['fotos', 'Fotos']]
    .filter(([k]) => !ABA_PERM[k] || pode(ABA_PERM[k]));
  return `<nav class="nav">${abas.map(([k, l]) => `<button class="${S.view === k ? 'ativo' : ''}" data-a="ir" data-v="${k}">${svg(k)}<span>${l}</span></button>`).join('')}</nav>`;
}

function telaPlantio() {
  const p = P();
  const voltar = ehTecnico() ? `<button class="voltar" data-a="clientes">‹ ${esc(clienteAtual()?.nome || 'Clientes')}</button>` : '';
  if (!p || S.view === 'plantioForm' || S.view === 'plantioNovo') {
    const editar = !!p && S.view === 'plantioForm';
    return topo({ voltar, titulo: editar ? 'Editar plantio' : 'Novo plantio', curto: true }) +
      `<main class="sem-sobe">${formPlantio(editar ? p : null)}</main>`;
  }
  if (ABA_PERM[S.view] && !pode(ABA_PERM[S.view])) S.view = 'inicio';
  const meta = `${num(p.area)} m² · ${num(p.qtd)} pés · ${C.dias(p.data)} dias · semana ${C.semana(p.data)}`;
  const titulo = `${esc(p.cultura)}${p.variedade ? ' · ' + esc(p.variedade) : ''}`;
  const corpo = {
    inicio: viewInicio, adubacao: viewAdubacao, aplicacoes: viewAplicacoes, gastos: viewGastos, colheita: viewColheita, fotos: viewFotos,
  }[S.view] || viewInicio;
  return topo({ voltar, titulo, sub: meta }) + `<main>${corpo(p)}</main>` + nav();
}

// ----- início -----
// Data de um item do plano (itens antigos só tinham a semana do plantio).
const dataPlano = (x, p) => x.data || C.inicioSemana(p.data, x.semana);
const aplicFeita = a => a.feito !== false; // lançamentos antigos contam como feitos
const semanaAtual = () => { const seg = C.segunda(hoje()); return [seg, C.somarDias(seg, 6)]; };
const tituloDia = iso => `${C.diaSemana(iso)}, ${fdataCurta(iso)}${iso === hoje() ? ' · Hoje' : ''}`;

function pendencias(p) {
  const d = D(p.id), [, dom] = semanaAtual();
  return {
    adubacao: d.plano.filter(x => !x.feito && dataPlano(x, p) <= dom).length,
    aplicacoes: d.aplicacoes.filter(a => !aplicFeita(a) && (a.data || '') <= dom).length,
    carencia: d.aplicacoes.filter(a => aplicFeita(a) && C.emCarencia(a)).length,
  };
}

function viewInicio(p) {
  const d = D(p.id);
  const r = C.resumo(p, d.gastos, d.colheitas);
  const [seg, dom] = semanaAtual();
  const daSemana = d.plano.filter(x => { const dt = dataPlano(x, p); return dt >= seg && dt <= dom; });
  const atrasados = d.plano.filter(x => !x.feito && dataPlano(x, p) < seg);
  const listaAdub = [...atrasados, ...daSemana].sort((a, b) => dataPlano(a, p).localeCompare(dataPlano(b, p)));
  const feitos = daSemana.filter(x => x.feito).length;
  const carencias = d.aplicacoes.filter(a => aplicFeita(a) && C.emCarencia(a));
  const pendAplic = d.aplicacoes.filter(a => !aplicFeita(a)).sort((a, b) => (a.data || '').localeCompare(b.data || ''));
  const ultimas = d.aplicacoes.filter(aplicFeita).sort((a, b) => (b.data || '').localeCompare(a.data || '')).slice(0, pendAplic.length ? 1 : 2);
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
    ${r.caixasSemPreco ? `<div class="lin"><span>Caixas sem preço</span><span class="vermelho">${num(r.caixasSemPreco)}</span></div>` : ''}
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
    ${listaAdub.length ? `<div class="rot" style="margin-bottom:4px">${feitos} de ${daSemana.length} feito${atrasados.length ? ` · <span class="vermelho">${atrasados.length} atrasada${atrasados.length > 1 ? 's' : ''}</span>` : ''}</div>${listaAdub.map(x => itemPlano(x, true)).join('')}`
      : `<div class="vazio">${p.tecnicoId ? 'O técnico não mandou adubação para esta semana.' : 'Nada programado para esta semana.'}</div>`}
  </section>` : ''}
  ${apl ? `<section class="card">
    <div class="card-topo"><h2>Aplicações</h2><button class="link" data-a="ir" data-v="aplicacoes">Ver tudo</button></div>
    ${pendAplic.length ? `<div class="rot" style="margin-bottom:4px">${pendAplic.length} para fazer</div>` : ''}
    ${[...pendAplic, ...ultimas].length ? [...pendAplic, ...ultimas].map(a => itemAplicacao(a, true)).join('') : '<div class="vazio">Nenhuma aplicação lançada.</div>'}
    <button class="btn sec" data-a="ir" data-v="aplicacoes" style="margin-top:8px">+ Lançar aplicação</button>
  </section>` : ''}`;
}

// ----- menu ⋯ (editar / deletar) e edição -----
const opcoes = (col, id) => `<div class="menu-wrap">
    <button class="mais" data-a="menu" data-id="${esc(id)}" aria-label="Opções" aria-expanded="${S.menu === id}">⋯</button>
    ${S.menu === id ? `<div class="menu" role="menu">
      <button role="menuitem" data-a="editar" data-col="${col}" data-id="${esc(id)}">Editar</button>
      <button role="menuitem" class="vermelho" data-a="apagar" data-col="${col}" data-id="${esc(id)}">Deletar</button>
    </div>` : ''}
  </div>`;
const emEdicao = col => (S.editando && S.editando.col === col && P()) ? D(P().id)[col].find(x => x.id === S.editando.id) || null : null;
const val = (e, k, padrao = '') => esc(e?.[k] ?? padrao);
const botoesForm = (e, textoNovo) => `<div class="acoes">
    ${e ? '<button type="button" class="btn sec" data-a="cancelarEdicao">Cancelar</button>' : ''}
    <button class="btn" type="submit">${e ? 'Salvar alterações' : textoNovo}</button></div>`;
const classeForm = e => `card${e ? ' editando' : ''}`;

// ----- adubação -----
const itensDe = x => x.itens || [{ produto: x.produto, qtd: x.qtd, unidade: x.unidade }];

function itemPlano(x, mostrarDia = false) {
  const p = P();
  const podeEditar = podeMontarPlano(p);
  const dia = dataPlano(x, p);
  const atrasado = !x.feito && dia < hoje();
  const itens = itensDe(x);
  return `<div class="item ${x.feito ? 'feito' : ''}" style="align-items:flex-start">
    <button class="check ${x.feito ? 'on' : ''}" data-a="feito" data-id="${esc(x.id)}" aria-label="${x.feito ? 'Desmarcar' : 'Marcar como feito'}">${x.feito ? svg('check', 3) : ''}</button>
    <div class="txt">
      ${itens.map(i => `<div class="prod"><span><b>${esc(i.produto)}</b>${i.bio ? ' <span class="tag t-irrig">bioestimulante</span>' : ''}${i.dosePlanta != null ? `<small>${num(i.dosePlanta, 2)} por planta${i.diaLivre ? ' · dia livre na semana' : ''}</small>` : ''}</span><span class="num">${num(i.qtd, 2)} ${esc(i.unidade)}</span></div>`).join('')}
      ${x.obs ? `<small>${esc(x.obs)}</small>` : ''}
      ${mostrarDia ? `<small class="${atrasado ? 'vermelho' : ''}">${tituloDia(dia)}${atrasado ? ' · atrasada' : ''}</small>` : ''}
      ${x.feito && x.feitoEm ? `<small class="verde">Feito em ${fdataCurta(x.feitoEm)}</small>` : ''}
    </div>
    ${podeEditar ? opcoes('plano', x.id) : ''}
  </div>`;
}

const PRODUTOS = ['Nitrato de cálcio', 'Nitrato de potássio', 'Sulfato de potássio', 'Sulfato de magnésio', 'MAP purificado', 'MKP', 'Ureia', 'Cloreto de potássio', 'Ácido bórico', 'Sulfato de zinco'];

function cabecalhoDia(iso, itens, feitoDe, p) {
  const feitos = itens.filter(feitoDe).length;
  const tudo = feitos === itens.length;
  const atrasado = !tudo && iso < hoje();
  return `<div class="card-topo" style="margin-bottom:2px">
    <h2>${tituloDia(iso)}</h2>
    <span class="tag ${tudo ? 'ok' : atrasado ? 't-praga' : 't-trato'}">${tudo ? 'Concluído' : atrasado ? 'Atrasado · ' : ''}${tudo ? '' : `${feitos} de ${itens.length} feito`}</span>
  </div>${p ? `<div class="rot">Semana ${C.semanaPrograma(p.data, C.parseISO(iso))} do plantio</div>` : ''}`;
}

const UNIDS = ['kg', 'g', 'L', 'mL', 'kg/L', 'g/mL', 'sacos'];
const linhaProduto = (i = {}) => `<div class="linha-prod">
    <input name="produto" list="produtos" placeholder="Produto" value="${esc(i.produto || '')}" aria-label="Produto">
    <input name="qtd" type="number" step="any" min="0" placeholder="Qtd" value="${esc(i.qtd ?? '')}" aria-label="Quantidade">
    <select name="unidade" aria-label="Unidade">${UNIDS.map(u => `<option ${u === (i.unidade || 'kg') ? 'selected' : ''}>${u}</option>`).join('')}</select>
    <button type="button" class="x" data-a="remLinha" aria-label="Tirar produto">×</button>
  </div>`;

const fmtNut = t => ['N', 'P2O5', 'K2O', 'Ca', 'Mg'].map(k => `<div><div class="rot">${k === 'P2O5' ? 'P₂O₅' : k === 'K2O' ? 'K₂O' : k}</div><div class="val" style="font-size:15px">${num(t[k], 2)}</div></div>`).join('');

function cardPrograma(p) {
  const prog = PROGRAMAS.find(x => x.id === p.programaId);
  const pode = podeMontarPlano(p);
  if (!pode) return prog ? `<section class="card"><div class="rot">Programa de adubação</div><b>${esc(prog.nome)}</b></section>` : '';
  if (!prog || S.trocarPrograma) {
    const mesma = PROGRAMAS.filter(x => (p.cultura || '').trim() && x.cultura.toLowerCase().includes((p.cultura || '').trim().toLowerCase().split(' ')[0]));
    const lista = [...mesma, ...PROGRAMAS.filter(x => !mesma.includes(x))];
    return `<form class="card" data-f="programa">
      <h2>Programa de adubação</h2>
      <p class="rot" style="margin:4px 0 10px">O app cria os dias de adubação deste plantio, de hoje em diante, com as doses por planta × ${num(p.qtd)} pés. Depois dá para editar qualquer dia.</p>
      <label>Programa<select name="programa" required>${lista.map(x => `<option value="${esc(x.id)}" ${x.id === p.programaId ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select></label>
      ${!(Number(p.qtd) > 0) ? '<p class="alerta">Cadastre a quantidade de pés do plantio antes (Editar plantio).</p>' : ''}
      <div class="acoes">${prog ? '<button type="button" class="btn sec" data-a="cancelarPrograma">Cancelar</button>' : ''}<button class="btn" type="submit" ${Number(p.qtd) > 0 ? '' : 'disabled'}>${prog ? 'Trocar programa' : 'Aplicar programa'}</button></div>
    </form>`;
  }
  const d = D(p.id);
  const semP = C.semanaPrograma(p.data);
  const daSemana = d.plano.filter(x => Number(x.semana) === semP).flatMap(itensDe);
  const produtos = [...new Set(Object.values(prog.semanas).flat().map(i => i[0]))];
  const pr = S.previa && S.previa.pid === p.id ? S.previa : null;
  return `<section class="card">
    <div class="card-topo"><h2>Programa de adubação</h2><button class="link" data-a="trocarPrograma">Trocar</button></div>
    <b>${esc(prog.nome)}</b>
    ${prog.fases ? `<div class="rot" style="margin-top:4px">${esc(prog.fases)}</div>` : ''}
    ${prog.notas.map(n => `<div class="rot">${esc(n)}</div>`).join('')}
    <div class="rot" style="margin-top:10px">Nutrientes da semana ${semP} (g por planta, só produtos com garantia cadastrada)</div>
    <div class="nut">${fmtNut(C.nutrientes(daSemana, GARANTIAS))}</div>
    ${(p.ajustes || []).length ? `<div class="rot" style="margin-top:10px">Ajustes feitos</div>${p.ajustes.map(a => `<div style="font-size:13px">${esc(a.produto)} ${a.pct > 0 ? '+' : ''}${num(a.pct)}% a partir da semana ${a.aPartirSemana} <span class="rot">(${fdataCurta(a.em)})</span></div>`).join('')}` : ''}
    <div class="acoes"><button class="btn sec" data-a="abrir" data-v="ajustar">${S.ajustar ? 'Fechar ajuste' : 'Ajustar um produto'}</button><button class="btn sec" data-a="abrir" data-v="avulsa">${S.avulsa ? 'Fechar avulsa' : '+ Adubação avulsa'}</button></div>
  </section>
  ${S.ajustar || pr ? `<form class="card" data-f="previaAjuste">
    <h2>Ajustar um produto</h2>
    <p class="rot" style="margin:4px 0 10px">Muda a dose desse produto nos dias ainda não feitos, a partir da semana escolhida, e mostra o efeito nos nutrientes antes de aplicar.</p>
    <div class="campos">
      <label class="cheio">Produto<select name="produto">${produtos.map(x => `<option ${pr && pr.produto === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label>Mudar (%)<input name="pct" type="number" step="1" required placeholder="Ex.: 20 ou -30" value="${pr ? pr.pct : ''}"></label>
      <label>A partir da semana<input name="semana" type="number" min="1" required value="${pr ? pr.aPartirSemana : semP}"></label>
    </div>
    <div class="acoes"><button class="btn sec" type="submit">Ver efeito</button></div>
    ${pr ? `<div class="previa">
      <div class="rot">${esc(pr.produto)} muda em ${pr.dias} dias. Total por planta das semanas ${pr.semanas} (todos os produtos):</div>
      <div class="rot" style="margin-top:6px">Antes</div><div class="nut">${fmtNut(pr.antes)}</div>
      <div class="rot" style="margin-top:6px">Depois</div><div class="nut">${fmtNut(pr.depois)}</div>
      <div class="rot" style="margin-top:6px">Diferença</div><div class="nut">${['N', 'P2O5', 'K2O', 'Ca', 'Mg'].map(k => { const a = pr.antes[k], d = pr.depois[k]; const pc = a > 0 ? (d - a) / a * 100 : 0; return `<div class="val" style="font-size:14px;${pc > 0.05 ? 'color:var(--green)' : pc < -0.05 ? 'color:var(--red)' : ''}">${pc > 0.05 ? '+' : ''}${num(pc, 1)}%</div>`; }).join('')}</div>
      ${GARANTIAS[pr.produto] ? '' : '<p class="alerta">Esse produto não tem garantia cadastrada, então os nutrientes não mudam na conta.</p>'}
      <div class="acoes"><button type="button" class="btn sec" data-a="cancelarPrevia">Cancelar</button><button type="button" class="btn" data-a="aplicarAjuste">Aplicar ajuste</button></div>
    </div>` : ''}
  </form>` : ''}`;
}

function viewAdubacao(p) {
  const d = D(p.id);
  const pode = podeMontarPlano(p);
  const dias = C.porDia(d.plano, x => dataPlano(x, p));
  const e = emEdicao('plano');
  const linhas = e ? itensDe(e) : [{}];
  return `
  ${cardPrograma(p)}
  ${pode && (e || S.avulsa || !PROGRAMAS.some(x => x.id === p.programaId)) ? `<form class="${classeForm(e)}" data-f="plano">
    <h2 style="margin-bottom:10px">${e ? 'Editar adubação do dia' : 'Mandar adubação avulsa'}</h2>
    <div class="campos">
      <label class="cheio">Dia<input name="data" type="date" value="${esc(e ? dataPlano(e, p) : hoje())}" required></label>
    </div>
    <div class="rot" style="margin:10px 0 4px">Produtos (quantidade total para o plantio)</div>
    <div class="linhas">${linhas.map(linhaProduto).join('')}</div>
    <button type="button" class="link" data-a="addLinha">+ Outro produto</button>
    <label style="margin-top:8px">Observação<input name="obs" placeholder="Ex.: dividir em 3" value="${val(e, 'obs')}"></label>
    <datalist id="produtos">${[...new Set([...PRODUTOS, ...Object.keys(GARANTIAS)])].map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    ${botoesForm(e, 'Adicionar ao plano')}
  </form>` : ''}
  ${dias.length ? listaDias(dias, p) : `<section class="card"><div class="vazio">${pode ? 'Aplique um programa ou mande uma adubação avulsa.' : 'O técnico ainda não mandou o plano.'}</div></section>`}`;
}

// Atrasados e próximas 2 semanas primeiro, em ordem de data; o resto fica atrás de botões.
function listaDias(dias, p) {
  const hj = hoje(), limite = C.somarDias(hj, 13);
  const asc = [...dias].reverse();
  const quadro = ([dia, itens]) => `<section class="card">${cabecalhoDia(dia, itens, x => x.feito, p)}${itens.map(x => itemPlano(x)).join('')}</section>`;
  const atrasados = asc.filter(([d, it]) => d < hj && it.some(x => !x.feito));
  const passados = dias.filter(([d, it]) => d < hj && it.every(x => x.feito));
  const proximos = asc.filter(([d]) => d >= hj && d <= limite);
  const futuro = asc.filter(([d]) => d > limite);
  return `
    ${atrasados.length ? `<div class="semana-tit vermelho" style="margin:4px 2px 0">Atrasados</div>${atrasados.map(quadro).join('')}` : ''}
    <div class="semana-tit agora" style="margin:4px 2px 0">Próximas 2 semanas</div>
    ${proximos.length ? proximos.map(quadro).join('') : '<section class="card"><div class="vazio">Nada programado para as próximas 2 semanas.</div></section>'}
    ${futuro.length ? (S.verFuturo ? futuro.map(quadro).join('') + '<button class="btn sec" data-a="verFuturo">Esconder as semanas seguintes</button>'
      : `<button class="btn sec" data-a="verFuturo">Ver as semanas seguintes (${futuro.length} dias)</button>`) : ''}
    ${passados.length ? (S.verPassado ? '<div class="semana-tit" style="margin:4px 2px 0">Já feitos</div>' + passados.map(quadro).join('') + '<button class="btn sec" data-a="verPassado">Esconder os dias já feitos</button>'
      : `<button class="btn sec" data-a="verPassado">Ver dias já feitos (${passados.length})</button>`) : ''}`;
}

// ----- aplicações -----
function itemAplicacao(a, mostrarDia = false) {
  const lib = C.liberadoEm(a);
  const feita = aplicFeita(a);
  const atrasada = !feita && (a.data || '') < hoje();
  // Lançamentos antigos tinham produto e dose em campos separados.
  const produtos = a.produtos || [a.produto, a.dose].filter(Boolean).join(' — ');
  return `<div class="item" style="align-items:flex-start">
    <button class="check ${feita ? 'on' : ''}" data-a="feitoAplic" data-id="${esc(a.id)}" aria-label="${feita ? 'Desmarcar' : 'Marcar como feita'}">${feita ? svg('check', 3) : ''}</button>
    <div class="txt">
      <b>${esc(a.alvo || 'Aplicação')}</b>
      ${mostrarDia ? `<small class="${atrasada ? 'vermelho' : ''}">${tituloDia(a.data)}${atrasada ? ' · atrasada' : ''}</small>` : ''}
      ${!feita ? `<small class="${atrasada ? 'vermelho' : ''}" style="font-weight:600">${atrasada ? 'Não foi feita ainda' : 'Para fazer'}</small>` : ''}
      ${produtos ? `<div style="white-space:pre-line;margin-top:4px">${esc(produtos)}</div>` : ''}
      ${a.obs ? `<small style="white-space:pre-line;margin-top:4px">${esc(a.obs)}</small>` : ''}
      ${feita && a.feitoEm && a.feitoEm !== a.data ? `<small class="verde">Feita em ${fdataCurta(a.feitoEm)}</small>` : ''}
      ${feita && lib ? `<div class="alerta ${C.emCarencia(a) ? '' : 'ok'}">${C.emCarencia(a) ? 'Carência: colher a partir de ' + fdata(lib) : 'Carência cumprida em ' + fdata(lib)}</div>` : ''}
    </div>
    ${opcoes('aplicacoes', a.id)}
  </div>`;
}

function viewAplicacoes(p) {
  const dias = C.porDia(D(p.id).aplicacoes, a => a.data);
  // Técnico ou administrador lançando para o produtor: por padrão é uma aplicação programada.
  const programar = p.donoId !== S.user.uid;
  const e = emEdicao('aplicacoes');
  const produtosE = e ? (e.produtos || [e.produto, e.dose].filter(Boolean).join(' — ')) : '';
  const feitaMarcada = e ? aplicFeita(e) : !programar;
  return `
  <form class="${classeForm(e)}" data-f="aplicacao">
    <h2 style="margin-bottom:10px">${e ? 'Editar aplicação' : programar ? 'Mandar aplicação' : 'Lançar aplicação'}</h2>
    <div class="campos">
      <label>Data<input name="data" type="date" value="${val(e, 'data', hoje())}" required></label>
      <label>Alvo principal<input name="alvo" placeholder="Ex.: requeima" value="${val(e, 'alvo')}"></label>
      <label class="cheio">Produtos e doses<textarea name="produtos" rows="4" placeholder="Um produto por linha&#10;Ex.: Fungicida X — 50 mL/20 L&#10;Inseticida Y — 30 mL/20 L">${esc(produtosE)}</textarea></label>
      <label class="cheio">Observação<textarea name="obs" rows="2" placeholder="Canteiro, clima, quem aplicou, volume de calda…">${val(e, 'obs')}</textarea></label>
      <label>Carência (dias)<input name="carencia" type="number" min="0" step="1" placeholder="Opcional" value="${val(e, 'carencia')}"></label>
      <label style="display:flex;align-items:center;gap:8px;color:var(--ink);font-size:14px;align-self:end;min-height:44px"><input type="checkbox" name="feita" ${feitaMarcada ? 'checked' : ''} style="width:22px;height:22px;min-height:22px">Já foi feita</label>
    </div>
    ${e ? '' : `<p class="rot" style="margin:8px 0 0">${programar ? 'Deixe desmarcado para o produtor marcar quando fizer.' : 'Desmarque se for uma aplicação para fazer depois.'}</p>`}
    ${botoesForm(e, 'Salvar')}
  </form>
  ${dias.length ? dias.map(([dia, itens]) => `<section class="card">${cabecalhoDia(dia, itens, aplicFeita)}${itens.map(a => itemAplicacao(a)).join('')}</section>`).join('')
    : '<section class="card"><div class="vazio">Nada lançado ainda.</div></section>'}`;
}

// ----- gastos -----
const CATS = ['Mudas', 'Adubo', 'Defensivo', 'Mão de obra', 'Material', 'Frete', 'Caixas', 'Irrigação', 'Outro'];
function viewGastos(p) {
  const lista = D(p.id).gastos;
  const total = lista.reduce((s, g) => s + Number(g.valor || 0), 0);
  const e = emEdicao('gastos');
  const cat = e?.cat || '';
  return `
  <form class="${classeForm(e)}" data-f="gasto">
    <h2 style="margin-bottom:10px">${e ? 'Editar gasto' : 'Lançar gasto'}</h2>
    <div class="campos">
      <label>Data<input name="data" type="date" value="${val(e, 'data', hoje())}" required></label>
      <label>Tipo<input name="cat" list="cats" required placeholder="Escolha ou escreva" value="${esc(cat)}" autocomplete="off"></label>
      <label>Descrição<input name="desc" placeholder="Ex.: 2 diárias" value="${val(e, 'desc')}"></label>
      <label>Valor (R$)<input name="valor" type="number" step="0.01" min="0" required value="${val(e, 'valor')}"></label>
      <label class="cheio">Foto da nota (opcional)<input name="nota" type="file" accept="image/*" class="arquivo"></label>
      ${e?.notaId ? `<div class="cheio linha-nota"><button type="button" class="link" data-a="verNota" data-id="${esc(e.notaId)}">${svg('nota')} Ver a nota anexada</button>
        <label style="display:flex;gap:6px;align-items:center;color:var(--ink);font-size:14px"><input type="checkbox" name="tirarNota" style="width:20px;height:20px;min-height:20px">Tirar a nota</label></div>` : ''}
    </div>
    <datalist id="cats">${[...new Set([...CATS, ...lista.map(g => g.cat).filter(Boolean)])].map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    ${botoesForm(e, 'Lançar gasto')}
  </form>
  ${lista.length ? `<section class="card"><div class="total" style="border:0;margin:0;padding:0"><span>Total de gastos do plantio</span><span>${brl(total)}</span></div></section>
  ${C.porDia(lista, g => g.data).map(([dia, itens]) => `<section class="card">
    <div class="card-topo" style="margin-bottom:2px"><h2>${tituloDia(dia)}</h2><span class="num">${brl(itens.reduce((s, g) => s + Number(g.valor || 0), 0))}</span></div>
    ${itens.map(g => `<div class="item"><div class="txt"><b>${esc(g.desc || g.cat)}</b><small>${esc(g.cat)}</small>
      ${g.notaId ? `<button class="link" data-a="verNota" data-id="${esc(g.notaId)}" style="display:inline-flex;gap:4px;align-items:center">${svg('nota')} Ver nota</button>` : ''}</div>
      <div class="num">${brl(Number(g.valor))}</div>${opcoes('gastos', g.id)}</div>`).join('')}
  </section>`).join('')}` : '<section class="card"><div class="vazio">Nenhum gasto lançado.</div></section>'}`;
}

// ----- fotos (acompanhamento) -----
function viewFotos(p) {
  const fotos = S.fotos[p.id];
  if (!fotos) { carregarFotos(p.id); return '<section class="card"><div class="vazio">Carregando as fotos…</div></section>'; }
  return `
  <form class="card" data-f="foto">
    <h2 style="margin-bottom:6px">Fotos do acompanhamento</h2>
    <p class="rot" style="margin:0 0 10px">Registre como a lavoura está: pegamento, floração, pragas, manchas, frutos…</p>
    <div class="campos">
      <label>Data<input name="data" type="date" value="${hoje()}" required></label>
      <label>Legenda<input name="legenda" placeholder="Ex.: início da floração"></label>
      <label class="cheio">Fotos<input name="arquivos" type="file" accept="image/*" multiple required class="arquivo"></label>
    </div>
    <div class="acoes"><button class="btn" type="submit">Salvar fotos</button></div>
  </form>
  ${fotos.length ? C.porDia(fotos, f => f.data).map(([dia, lista]) => `<section class="card">
    <h2>${tituloDia(dia)} <span class="rot">· semana ${C.semanaPrograma(p.data, C.parseISO(dia))}</span></h2>
    <div class="galeria">${lista.map(f => `<button class="miniatura" data-a="verFoto" data-id="${esc(f.id)}" aria-label="Abrir foto${f.legenda ? ': ' + esc(f.legenda) : ''}">
      <img src="${esc(f.thumb)}" alt="" loading="lazy">${f.legenda ? `<span>${esc(f.legenda)}</span>` : ''}</button>`).join('')}</div>
  </section>`).join('') : '<section class="card"><div class="vazio">Nenhuma foto ainda.</div></section>'}`;
}

async function carregarFotos(pid) {
  try {
    const r = await getDocs(collection(db, 'plantios', pid, 'fotos'));
    S.fotos[pid] = r.docs.map(x => ({ id: x.id, ...x.data() }));
  } catch (e) { console.error(e); S.fotos[pid] = []; toast(erroFirebase(e)); }
  if (P()?.id === pid && S.view === 'fotos') render();
}

// Reduz a foto (o Firestore aceita até 1 MB por documento).
async function comprimir(arquivo, maxLado, qualidade, limite) {
  let fonte;
  try { fonte = await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); }
  catch (e) {
    fonte = await new Promise((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = URL.createObjectURL(arquivo); });
  }
  const w0 = fonte.width, h0 = fonte.height;
  let lado = maxLado, q = qualidade, url = '';
  for (let k = 0; k < 6; k++) {
    const f = Math.min(1, lado / Math.max(w0, h0));
    const cv = document.createElement('canvas');
    cv.width = Math.round(w0 * f); cv.height = Math.round(h0 * f);
    cv.getContext('2d').drawImage(fonte, 0, 0, cv.width, cv.height);
    url = cv.toDataURL('image/jpeg', q);
    if (url.length <= limite) return url;
    q = Math.max(0.4, q - 0.1); lado = Math.round(lado * 0.8);
  }
  return url;
}
const fotoGrande = a => comprimir(a, 1400, 0.72, 850000);
const fotoPequena = a => comprimir(a, 360, 0.6, 60000);

// Visor de foto em tela cheia (carrega a imagem grande só quando abre).
function abrirVisor(col, id, titulo, apagar) {
  const v = document.createElement('div');
  v.className = 'visor'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-label', titulo || 'Foto');
  v.innerHTML = `<div class="visor-topo"><span></span><button class="btn sec" data-fechar>Fechar</button></div>
    <div class="visor-img"><div class="vazio" style="color:#fff">Carregando…</div></div>
    ${apagar ? '<button class="btn perigo" data-apagar style="margin-top:12px">Deletar foto</button>' : ''}`;
  v.querySelector('.visor-topo span').textContent = titulo || '';
  document.body.appendChild(v);
  const fechar = () => v.remove();
  v.querySelector('[data-fechar]').onclick = fechar;
  v.addEventListener('click', e => { if (e.target === v) fechar(); });
  if (apagar) v.querySelector('[data-apagar]').onclick = async () => { if (confirm('Deletar esta foto?')) { fechar(); await apagar(); } };
  getDoc(doc(db, 'plantios', P().id, col, id)).then(s => {
    const box = v.querySelector('.visor-img');
    if (!s.exists()) { box.innerHTML = '<div class="vazio" style="color:#fff">Foto não encontrada (pode estar esperando internet para enviar).</div>'; return; }
    const img = document.createElement('img'); img.src = s.data().img; img.alt = titulo || 'Foto';
    box.replaceChildren(img);
  }).catch(e => { console.error(e); v.querySelector('.visor-img').innerHTML = '<div class="vazio" style="color:#fff">Não deu para abrir a foto. Precisa de internet na primeira vez.</div>'; });
}

// ----- colheita -----
function viewColheita(p) {
  const lista = D(p.id).colheitas;
  const r = C.resumo(p, D(p.id).gastos, lista);
  const e = emEdicao('colheitas');
  return `
  <form class="${classeForm(e)}" data-f="colheita">
    <h2 style="margin-bottom:10px">${e ? 'Editar colheita' : 'Lançar colheita e venda'}</h2>
    <div class="campos">
      <label>Data<input name="data" type="date" value="${val(e, 'data', hoje())}" required></label>
      <label>Caixas<input name="caixas" type="number" step="any" min="0" required value="${val(e, 'caixas')}"></label>
      <label class="cheio">Preço da caixa (R$)<input name="preco" type="number" step="0.01" min="0" placeholder="Preço a definir" value="${val(e, 'preco')}"></label>
    </div>

    ${botoesForm(e, 'Lançar colheita')}
  </form>
  ${lista.length ? `<section class="card"><div class="total" style="border:0;margin:0;padding:0"><span>${num(r.caixas)} caixas${r.precoMedio != null ? ' · média ' + brl(r.precoMedio) : ''}</span><span>${brl(r.receita)}</span></div>
    ${r.caixasSemPreco ? `<div class="alerta" style="margin-top:8px">${num(r.caixasSemPreco)} caixa${r.caixasSemPreco === 1 ? '' : 's'} ainda sem preço. O total e o lucro contam só as que têm preço.</div>` : ''}</section>
  ${C.porDia(lista, c => c.data).map(([dia, itens]) => `<section class="card">
    <div class="card-topo" style="margin-bottom:2px"><h2>${tituloDia(dia)}</h2><span class="num">${brl(itens.reduce((s, c) => s + (Number(c.preco) > 0 ? c.caixas * c.preco : 0), 0))}</span></div>
    ${itens.map(c => Number(c.preco) > 0
      ? `<div class="item"><div class="txt"><b>${num(c.caixas)} caixas</b><small>${brl(Number(c.preco))} a caixa</small></div><div class="num">${brl(c.caixas * c.preco)}</div>${opcoes('colheitas', c.id)}</div>`
      : `<div class="item"><div class="txt"><b>${num(c.caixas)} caixas</b><small><span class="tag t-trato">Preço a definir</span></small></div><button class="btn sec" style="width:auto;min-height:40px;padding:8px 12px" data-a="editar" data-col="colheitas" data-id="${esc(c.id)}" data-foco="preco">Pôr preço</button>${opcoes('colheitas', c.id)}</div>`).join('')}
  </section>`).join('')}` : '<section class="card"><div class="vazio">Nenhuma colheita lançada.</div></section>'}`;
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
    const pe = pendencias(p);
    pend += pe.adubacao + pe.aplicacoes;
    car += pe.carencia;
  });
  const abrir = `<button class="cliente" data-a="abrirCliente" data-id="${esc(c.id)}">
      <div class="linha"><b>${esc(c.nome || c.email)}</b><span class="rot">${ps.length} plantio${ps.length === 1 ? '' : 's'}</span></div>
      <div class="rot">${ps.map(p => esc(p.cultura) + ' · sem. ' + C.semana(p.data)).join(' — ') || 'Sem plantio cadastrado'}</div>
      ${pend || car ? `<div class="pills">${pend ? `<span class="tag t-trato">${pend} pendente${pend > 1 ? 's' : ''} até domingo</span>` : ''}${car ? `<span class="tag t-praga">${car} em carência</span>` : ''}</div>` : ''}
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
        ${t.id === S.user.uid ? '' : `<div style="flex-basis:100%;display:flex;gap:14px;flex-wrap:wrap;padding-top:6px"><span class="rot" style="align-self:center">Pode ver:</span>${ck('adubacao', 'Adubação')}${ck('aplicacoes', 'Aplicações')}${ck('financeiro', 'Financeiro')}${ck('fotos', 'Fotos')}</div>`}</div>`;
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
  const ref = doc(collection(db, 'plantios', p.id, col));
  gravar(setDoc(ref, { ...dados, criadoPor: S.user.uid, criadoEm: serverTimestamp() }));
  if (!S.dados[p.id]) S.dados[p.id] = { plano: [], aplicacoes: [], gastos: [], colheitas: [] };
  S.dados[p.id][col].push({ id: ref.id, ...dados });
}

// Salva um lançamento novo ou as alterações do que está sendo editado.
async function salvarLancamento(col, dados) {
  const p = P();
  const e = emEdicao(col);
  if (e) {
    gravar(updateDoc(doc(db, 'plantios', p.id, col, e.id), dados));
    Object.assign(e, dados);
    S.editando = null;
    return 'Alterações salvas';
  }
  await salvarSub(col, dados);
  return null;
}

async function aplicarPrograma(p, prog) {
  const d = D(p.id);
  // Tira os dias futuros, ainda não feitos, que vieram de programa; os avulsos e os já feitos ficam.
  const sair = d.plano.filter(x => x.origem === 'programa' && !x.feito && dataPlano(x, p) >= hoje());
  const novos = C.gerarPlano(prog, p, { aPartirDe: hoje(), unidades: UNIDADES });
  // Uma gravação por dia (as regras de segurança consultam o plantio em cada uma; em lote isso tem limite).
  gravar(updateDoc(doc(db, 'plantios', p.id), { programaId: prog.id, ajustes: [] }));
  sair.forEach(x => gravar(deleteDoc(doc(db, 'plantios', p.id, 'plano', x.id))));
  const criados = novos.map(dia => {
    const ref = doc(collection(db, 'plantios', p.id, 'plano'));
    const dados = { ...dia, obs: '', feito: false, origem: 'programa', programaId: prog.id, criadoPor: S.user.uid, criadoEm: serverTimestamp() };
    gravar(setDoc(ref, dados));
    return { id: ref.id, ...dados };
  });
  d.plano = d.plano.filter(x => !sair.includes(x)).concat(criados);
  p.programaId = prog.id; p.ajustes = [];
  return criados.length;
}

const formularios = {
  async programa(f) {
    const p = P(); const prog = PROGRAMAS.find(x => x.id === dadosForm(f).programa);
    if (!prog) return;
    if (p.programaId && !confirm('Trocar o programa? Os dias futuros que ainda não foram feitos serão refeitos com o programa novo.')) return;
    await seguro(async () => {
      const n = await aplicarPrograma(p, prog);
      S.trocarPrograma = false; render();
      toast(n ? `${n} dias de adubação criados` : 'O programa já terminou para a data deste plantio');
    });
  },
  previaAjuste(f) {
    const p = P(); const v = dadosForm(f);
    const pct = Number(v.pct); const aPartirSemana = Number(v.semana);
    if (!pct || pct <= -100) { toast('Coloque um percentual, ex.: 20 ou -30.'); return; }
    // Período: todos os dias futuros, ainda não feitos, do programa, a partir da semana escolhida.
    const periodo = D(p.id).plano.filter(x => x.origem === 'programa' && !x.feito && dataPlano(x, p) >= hoje() && Number(x.semana) >= aPartirSemana);
    const alvos = periodo.filter(x => itensDe(x).some(i => i.produto === v.produto && i.dosePlanta != null));
    if (!alvos.length) { toast('Nenhum dia futuro com esse produto a partir dessa semana.'); return; }
    const todos = periodo.flatMap(itensDe);
    const depois = todos.map(i => i.produto === v.produto ? { ...i, dosePlanta: i.dosePlanta * (1 + pct / 100) } : i);
    const semanas = [...new Set(periodo.map(x => Number(x.semana)))];
    S.previa = { pid: p.id, produto: v.produto, pct, aPartirSemana, alvos, dias: alvos.length, semanas: `${Math.min(...semanas)} a ${Math.max(...semanas)}`,
      antes: C.nutrientes(todos, GARANTIAS), depois: C.nutrientes(depois, GARANTIAS) };
    render();
  },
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
        gravar(updateDoc(doc(db, 'plantios', atual.id), dados));
        Object.assign(atual, dados);
      } else {
        const donoId = ehTecnico() ? S.clienteId : S.user.uid;
        const tecnicoId = S.admin ? (clienteAtual()?.tecnicoId || null) : ehTecnico() ? S.user.uid : (S.perfil.tecnicoId || null);
        const novo = { ...dados, donoId, tecnicoId, criadoEm: serverTimestamp() };
        const ref = doc(collection(db, 'plantios'));
        gravar(setDoc(ref, novo));
        S.plantios.unshift({ id: ref.id, ...novo });
        S.dados[ref.id] = { plano: [], aplicacoes: [], gastos: [], colheitas: [] };
        S.selId = ref.id;
      }
      S.view = 'inicio'; render();
    }, 'Plantio salvo');
  },
  async plano(f) {
    const v = dadosForm(f);
    const p = P();
    const pes = Number(p.qtd) || 0;
    const nomes = f.querySelectorAll('[name=produto]'), qtds = f.querySelectorAll('[name=qtd]'), unis = f.querySelectorAll('[name=unidade]');
    const e = emEdicao('plano');
    const antigos = e ? itensDe(e) : [];
    const itens = [];
    nomes.forEach((n, k) => {
      const produto = n.value.trim(); const qtd = Number(qtds[k].value); const unidade = unis[k].value;
      if (!produto || !(qtd > 0)) return;
      const ant = antigos.find(a => a.produto === produto);
      const mesmo = ant && Number(ant.qtd) === qtd && ant.unidade === unidade;
      const base = C.paraBase(qtd, unidade);
      const it = { produto, qtd, unidade };
      if (mesmo && ant.dosePlanta != null) it.dosePlanta = ant.dosePlanta;
      else if (pes > 0 && isFinite(base)) it.dosePlanta = Math.round(base / pes * 1000) / 1000;
      if (mesmo && ant.bio) it.bio = true;
      itens.push(it);
    });
    if (!itens.length) { toast('Coloque pelo menos um produto com quantidade.'); return; }
    await seguro(async () => {
      const dados = { data: v.data, semana: C.semanaPrograma(p.data, C.parseISO(v.data)), itens, obs: v.obs.trim() };
      if (!e) Object.assign(dados, { feito: false, origem: 'manual' });
      toast(await salvarLancamento('plano', dados) || 'Adicionado ao plano');
      S.avulsa = false; render();
    });
  },
  async aplicacao(f) {
    const v = dadosForm(f);
    if (!v.produtos.trim() && !v.alvo.trim()) { toast('Escreva o alvo ou os produtos.'); return; }
    await seguro(async () => {
      const feito = f.elements.feita.checked;
      const e = emEdicao('aplicacoes');
      const feitoEm = feito ? (e?.feitoEm || v.data) : null;
      toast(await salvarLancamento('aplicacoes', { data: v.data, alvo: v.alvo.trim(), produtos: v.produtos.trim(), obs: v.obs.trim(), carencia: numero(v.carencia), feito, feitoEm }) || 'Salvo');
      render();
    });
  },
  async gasto(f) {
    const v = dadosForm(f);
    const p = P();
    const arquivo = f.elements.nota.files[0];
    const e = emEdicao('gastos');
    const btn = f.querySelector('button[type=submit]');
    await seguro(async () => {
      const dados = { data: v.data, cat: v.cat.trim(), desc: v.desc.trim(), valor: Number(v.valor) };
      const tirar = f.elements.tirarNota?.checked;
      if (arquivo) {
        btn.disabled = true; btn.textContent = 'Preparando a foto…';
        const img = await fotoGrande(arquivo);
        const ref = doc(collection(db, 'plantios', p.id, 'notasImg'));
        gravar(setDoc(ref, { img, criadoPor: S.user.uid, criadoEm: serverTimestamp() }));
        dados.notaId = ref.id;
      } else if (tirar) dados.notaId = null;
      if (e?.notaId && (arquivo || tirar)) gravar(deleteDoc(doc(db, 'plantios', p.id, 'notasImg', e.notaId)));
      toast(await salvarLancamento('gastos', dados) || 'Gasto lançado');
      render();
    });
    btn.disabled = false;
  },
  async foto(f) {
    const v = dadosForm(f);
    const p = P();
    const arquivos = [...f.elements.arquivos.files];
    if (!arquivos.length) return;
    const btn = f.querySelector('button[type=submit]');
    await seguro(async () => {
      let n = 0;
      for (const a of arquivos) {
        btn.disabled = true; btn.textContent = `Preparando ${++n} de ${arquivos.length}…`;
        const [img, thumb] = await Promise.all([fotoGrande(a), fotoPequena(a)]);
        const ref = doc(collection(db, 'plantios', p.id, 'fotos'));
        const dados = { data: v.data, legenda: v.legenda.trim(), thumb, criadoPor: S.user.uid, autor: S.perfil.nome || '', criadoEm: serverTimestamp() };
        gravar(setDoc(ref, dados));
        gravar(setDoc(doc(db, 'plantios', p.id, 'fotosImg', ref.id), { img, criadoPor: S.user.uid }));
        (S.fotos[p.id] ||= []).push({ id: ref.id, ...dados });
      }
      render();
    }, arquivos.length > 1 ? `${arquivos.length} fotos salvas` : 'Foto salva');
  },
  async colheita(f) {
    const v = dadosForm(f);
    await seguro(async () => {
      const preco = v.preco === '' ? null : Number(v.preco);
      toast(await salvarLancamento('colheitas', { data: v.data, caixas: Number(v.caixas), preco }) || (preco == null ? 'Colheita lançada sem preço' : 'Colheita lançada'));
      render();
    });
  },
  async vincular(f) {
    if (precisaInternet()) return;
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
      gravar(updateDoc(doc(db, 'users', S.user.uid), { nome }));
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
  ir: el => { S.view = el.dataset.v; S.editando = null; S.previa = null; S.trocarPrograma = false; S.ajustar = false; S.avulsa = false; render(); window.scrollTo(0, 0); },
  sel: el => { S.selId = el.dataset.id; S.editando = null; S.previa = null; S.trocarPrograma = false; if (S.view === 'plantioForm' || S.view === 'plantioNovo') S.view = 'inicio'; render(); },
  novoPlantio: () => { S.view = 'plantioNovo'; render(); window.scrollTo(0, 0); },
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
      gravar(updateDoc(doc(db, 'plantios', p.id, 'plano', it.id), { feito, feitoEm: feito ? hoje() : null }));
      it.feito = feito; it.feitoEm = feito ? hoje() : null; render();
    });
  },
  async feitoAplic(el) {
    const p = P(); const a = D(p.id).aplicacoes.find(x => x.id === el.dataset.id);
    if (!a) return;
    const feito = !aplicFeita(a);
    await seguro(async () => {
      gravar(updateDoc(doc(db, 'plantios', p.id, 'aplicacoes', a.id), { feito, feitoEm: feito ? hoje() : null }));
      a.feito = feito; a.feitoEm = feito ? hoje() : null; render();
    }, feito ? 'Aplicação marcada como feita' : 'Desmarcada');
  },
  menu: el => { S.menu = S.menu === el.dataset.id ? null : el.dataset.id; render(); },
  editar: el => {
    const vistas = { plano: 'adubacao', aplicacoes: 'aplicacoes', gastos: 'gastos', colheitas: 'colheita' };
    S.menu = null; S.editando = { col: el.dataset.col, id: el.dataset.id }; S.view = vistas[el.dataset.col];
    render(); window.scrollTo(0, 0);
    // Só põe o cursor num campo quando o botão pede (ex.: "Pôr preço" vai direto no preço).
    // Abrir focado na data fazia o calendário abrir sozinho no celular.
    if (el.dataset.foco) {
      const campo = document.querySelector(`form.editando [name="${el.dataset.foco}"]`);
      if (campo) { campo.focus({ preventScroll: true }); campo.scrollIntoView({ block: 'center' }); }
    }
  },
  cancelarEdicao: () => { S.editando = null; render(); },
  addLinha: el => { el.previousElementSibling.insertAdjacentHTML('beforeend', linhaProduto()); el.previousElementSibling.lastElementChild.querySelector('input').focus(); },
  remLinha: el => { const l = el.closest('.linha-prod'); if (l.parentElement.children.length > 1) l.remove(); else l.querySelectorAll('input').forEach(i => { i.value = ''; }); },
  trocarPrograma: () => { S.trocarPrograma = true; render(); },
  cancelarPrograma: () => { S.trocarPrograma = false; render(); },
  cancelarPrevia: () => { S.previa = null; render(); },
  verFuturo: () => { S.verFuturo = !S.verFuturo; render(); },
  abrir: el => { S[el.dataset.v] = !S[el.dataset.v]; render(); },
  verPassado: () => { S.verPassado = !S.verPassado; render(); },
  async aplicarAjuste() {
    const p = P(); const pr = S.previa;
    if (!pr || pr.pid !== p.id) return;
    await seguro(async () => {
      const pes = Number(p.qtd) || 0;
      let n = 0;
      for (const x of pr.alvos) {
        x.itens = x.itens.map(i => {
          if (i.produto !== pr.produto) return i;
          const dose = Math.round(i.dosePlanta * (1 + pr.pct / 100) * 1000) / 1000;
          return { ...i, dosePlanta: dose, ...C.quantidade(dose * pes, UNIDADES[i.produto]) };
        });
        gravar(updateDoc(doc(db, 'plantios', p.id, 'plano', x.id), { itens: x.itens })); n++;
      }
      const ajustes = [...(p.ajustes || []), { produto: pr.produto, pct: pr.pct, aPartirSemana: pr.aPartirSemana, em: hoje() }];
      gravar(updateDoc(doc(db, 'plantios', p.id), { ajustes })); p.ajustes = ajustes;
      S.previa = null; S.ajustar = false; render();
      toast(`Ajuste aplicado em ${n} dia${n === 1 ? '' : 's'}`);
    });
  },
  verNota: el => abrirVisor('notasImg', el.dataset.id, 'Nota do gasto'),
  verFoto: el => {
    const p = P(); const f = (S.fotos[p.id] || []).find(x => x.id === el.dataset.id);
    if (!f) return;
    const podeApagar = f.criadoPor === S.user.uid || p.donoId === S.user.uid || S.admin;
    abrirVisor('fotosImg', f.id, [tituloDia(f.data), f.legenda, f.autor && 'por ' + f.autor].filter(Boolean).join(' · '), podeApagar ? async () => {
      gravar(deleteDoc(doc(db, 'plantios', p.id, 'fotos', f.id)));
      gravar(deleteDoc(doc(db, 'plantios', p.id, 'fotosImg', f.id)));
      S.fotos[p.id] = S.fotos[p.id].filter(x => x.id !== f.id); render(); toast('Foto deletada');
    } : null);
  },
  async apagar(el) {
    S.menu = null;
    if (!confirm('Deletar este lançamento?')) { render(); return; }
    const p = P(); const col = el.dataset.col; const id = el.dataset.id;
    const item = D(p.id)[col].find(x => x.id === id);
    if (col === 'gastos' && item?.notaId) gravar(deleteDoc(doc(db, 'plantios', p.id, 'notasImg', item.notaId)));
    await seguro(async () => {
      gravar(deleteDoc(doc(db, 'plantios', p.id, col, id)));
      S.dados[p.id][col] = D(p.id)[col].filter(x => x.id !== id);
      if (S.editando?.id === id) S.editando = null;
      render();
    }, 'Deletado');
  },
  async apagarPlantio() {
    const p = P();
    if (!confirm(`Apagar o plantio ${p.cultura}? Os lançamentos dele deixam de aparecer.`)) return;
    await seguro(async () => {
      gravar(deleteDoc(doc(db, 'plantios', p.id)));
      S.plantios = S.plantios.filter(x => x.id !== p.id);
      S.selId = plantiosVisiveis()[0]?.id || null; S.view = 'inicio'; render();
    }, 'Plantio apagado');
  },
  async desvincular() {
    if (precisaInternet()) return;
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
  // Clicou fora do menu ⋯: fecha.
  if (S.menu && !e.target.closest('.menu-wrap')) { S.menu = null; if (!el) { render(); return; } }
  if (!el || !acoes[el.dataset.a]) return;
  e.preventDefault();
  acoes[el.dataset.a](el);
});
document.addEventListener('change', e => {
  const ck = e.target.closest('input[data-perm]');
  if (ck && S.admin) {
    if (precisaInternet()) { ck.checked = !ck.checked; return; }
    const tecId = ck.dataset.perm;
    const novo = { ...(S.perms[tecId] || PERM_PADRAO), [ck.dataset.k]: ck.checked };
    seguro(async () => { await setDoc(doc(db, 'permissoes', tecId), novo); S.perms[tecId] = novo; }, 'Permissão salva');
    return;
  }
  const sel = e.target.closest('select[data-atribuir]');
  if (!sel || !S.admin) return;
  if (precisaInternet()) { render(); return; }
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
