// Service worker do Agro Gestão: guarda o app no celular para abrir sem internet.
// Os dados (plantios, lançamentos) ficam no cache do próprio Firestore, não aqui.
const CACHE = 'agro-gestao-v4';
const APP = ['./', 'index.html', 'styles.css', 'manifest.json', 'icone.svg', 'js/app.js', 'js/calc.js', 'js/firebase-config.js', 'js/programas.js'];
const SDK = ['app', 'auth', 'firestore'].map(n => `https://www.gstatic.com/firebasejs/10.12.2/firebase-${n}.js`);

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(APP);
    await Promise.allSettled(SDK.map(async u => { const r = await fetch(u); if (r.ok) await c.put(u, r); }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Arquivos do app: tenta a internet primeiro (para pegar atualizações) e, se não vier em 4 s, usa o guardado.
async function internetPrimeiro(req) {
  const c = await caches.open(CACHE);
  // cache: 'no-cache' pergunta ao servidor se mudou (o GitHub guarda as páginas por 10 min no navegador).
  const daRede = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(req, r.clone()); return r; });
  const limite = new Promise((_, nao) => setTimeout(() => nao(new Error('lento')), 4000));
  try {
    return await Promise.race([daRede, limite]);
  } catch (e) {
    const guardado = await c.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await c.match('index.html') : null);
    if (guardado) return guardado;
    return daRede; // nada guardado: espera a internet mesmo
  }
}

// Biblioteca do Firebase e fontes: têm versão fixa, então o guardado serve.
async function guardadoPrimeiro(req) {
  const c = await caches.open(CACHE);
  const g = await c.match(req);
  if (g) return g;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') c.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) e.respondWith(internetPrimeiro(req));
  else if (['www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) e.respondWith(guardadoPrimeiro(req));
  // O resto (Firestore, login) passa direto.
});
