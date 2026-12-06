const $ = s => document.querySelector(s);
const { SETS } = Core;
const KEY = 'pismenka-v1';
// Omalovánky (img/*.svg, CC0 z openclipart.org) a vlastní obrázky rodičů (jen v zařízení):
// obrázek začíná jako černá silueta, každá správná odpověď vybarví jeden díl.
const PICTURES = ['zamek', 'pernikova-chaloupka', 'hribek', 'karkulka', 'jednorozec', 'trpaslik', 'zabi-princ', 'princezna',
  'vila', 'drak', 'sova', 'chaloupka', 'poklad', 'hrad', 'piratska-lod', 'kouzelna-fazole', 'elf', 'medved', 'carodej', 'zamek-v-oblacich'];
// pozadí (obloha, barevná skvrna za postavou), které do siluety nepatří
const BACKDROP = { elf: '#rect4068,#path3215,#path3217,#path3219', karkulka: '#path4026,#path4105', vila: '#path5046',
  'zamek-v-oblacich': 'svg>g>path:nth-child(-n+5)' };
const PIECES = 6;    // na kolik dílů se obrázek vybarvuje
const HEARTS = 3;    // kolik chyb smí dítě udělat, než o obrázek přijde
const NOVOICE = 'Chybí nahrávka i český hlas. Nahraj zvuk v nastavení (podrž ⚙).';

// starší zálohy nemají omalovánky, srdíčka ani knihovnu
const fix = d => Object.assign(d, { scene: d.scene || 0, painted: Math.min(d.painted || 0, PIECES),
  hearts: d.hearts > 0 ? Math.min(d.hearts, HEARTS) : HEARTS, library: Array.isArray(d.library) ? d.library : [],
  recent: Array.isArray(d.recent) ? d.recent : [] });
let data = load();
let mode = 'letters', item = null, tries = 0, done = false, session = 0;
window.speechSynthesis && speechSynthesis.getVoices(); // Chrome načítá hlasy líně

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && d.letters && d.numbers) return fix(d);
  } catch (e) {}
  return fix(Core.newProgress());
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {} }

// --- Nahrávky a vlastní obrázky: IndexedDB, klíč "letters:A" / "fb:good:…" / "pic:…" -> Blob ---
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('pismenka', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('rec');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const idb = (rw, fn) => dbp.then(db => new Promise((res, rej) => {
  const t = db.transaction('rec', rw ? 'readwrite' : 'readonly');
  const q = fn(t.objectStore('rec'));
  t.oncomplete = () => res(q.result); t.onerror = () => rej(t.error);
}));
const urls = new Map();   // klíč -> object URL
const recKey = (m, c) => `${m}:${c}`;
const setUrl = (k, blob) => { if (urls.has(k)) URL.revokeObjectURL(urls.get(k)); blob ? urls.set(k, URL.createObjectURL(blob)) : urls.delete(k); };
const pics = new Map();   // vlastní obrázky: "pic:…" -> { url, svg }
const setPic = (k, blob) => {
  if (pics.has(k)) URL.revokeObjectURL(pics.get(k).url);
  blob ? pics.set(k, { url: URL.createObjectURL(blob), svg: /svg/.test(blob.type) }) : pics.delete(k);
};
const loadRecs = () => Promise.all([idb(false, s => s.getAllKeys()), idb(false, s => s.getAll())])
  .then(([ks, vs]) => ks.forEach((k, i) => (String(k).startsWith('pic:') ? setPic : setUrl)(k, vs[i]))).catch(() => {});

// Zvuky jdou za sebou ve frontě, nikdy přes sebe; stopAudio() zruší přehrávaný i čekající.
let chain = Promise.resolve(), audioGen = 0, current = null;
function queue(job) {
  const gen = audioGen;
  return chain = chain.then(() => gen === audioGen ? job() : undefined).catch(() => {});
}
function stopAudio() {
  audioGen++;
  if (current) current();
  window.speechSynthesis && speechSynthesis.cancel();
}
function playOne(url) {
  return new Promise(res => {
    const a = new Audio(url);
    const end = () => { clearTimeout(t); current = null; a.pause(); res(); };
    const t = setTimeout(end, 60000);   // pojistka, kdyby nahrávka nikdy neskončila
    current = end;
    a.onended = a.onerror = end;
    a.play().catch(end);
  });
}
const playUrl = url => queue(() => playOne(url));

function speak(text) {
  return new Promise(res => {
    // anglický hlas čte česká slova nesrozumitelně, takže bez českého hlasu mlčíme
    const voice = window.speechSynthesis && speechSynthesis.getVoices().find(v => v.lang.replace('_', '-').startsWith('cs'));
    if (!voice) return res(false);
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice; u.lang = 'cs-CZ'; u.rate = 0.85;
    const end = () => { clearTimeout(t); current = null; res(true); };
    const t = setTimeout(end, 8000);
    current = () => { speechSynthesis.cancel(); end(); };
    u.onend = u.onerror = end;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  });
}

// Nahraná hláška ('good' / 'bad'), náhodně vybraná; bez nahrávek ticho.
const CLIP_KINDS = [['start', 'Začátek hry'], ['good', 'Správná odpověď'], ['bad', 'Špatná odpověď'],
  ['done', 'Hotový obrázek'], ['lost', 'Ztracený obrázek (došla srdíčka)'], ['fresh', 'Nové písmenko / číslo']];
const hasClip = kind => [...urls.keys()].some(k => k.startsWith(`fb:${kind}:`));
const lastClip = {};
function clip(kind) {
  const all = [...urls.keys()].filter(k => k.startsWith(`fb:${kind}:`));
  const ks = all.length > 1 ? all.filter(k => k !== lastClip[kind]) : all;   // nikdy dvakrát stejná za sebou
  if (!ks.length) return Promise.resolve();
  lastClip[kind] = ks[Math.floor(Math.random() * ks.length)];
  return playUrl(urls.get(lastClip[kind]));
}

// Znak: nejdřív vlastní nahrávka, jinak český hlas.
function sayItem(m, i) {
  const url = urls.get(recKey(m, i.c));
  if (url) return playUrl(url);
  return queue(async () => { if (!(await speak(i.say))) msg(NOVOICE); });
}

let shownScene = null, total = PIECES, paintFn = null, ready = false;   // total = počet dílů aktuálního obrázku

// Seznam obrázků: jakmile rodič přidá vlastní obrázky, hrají se jen ty; jinak vestavěné.
function scenes() {
  const mine = [...pics.keys()].sort().map(key => ({ key, ...pics.get(key) }));
  const built = PICTURES.map(p => ({ key: p, url: `img/${p}.svg`, svg: true, drop: BACKDROP[p] }));
  const ok = s => !broken.has(s.key);
  return mine.some(ok) ? mine.filter(ok) : built.filter(ok);
}
const broken = new Set();   // obrázky, které nejde nakreslit: ve hře se přeskočí, rodiče je uvidí označené
const sceneUrl = key => pics.has(key) ? pics.get(key).url : PICTURES.includes(key) ? `img/${key}.svg` : null;
// Aktuální obrázek drží klíč (data.sceneKey), aby se nezměnil, když rodič přidá nebo smaže jiný.
// Když už v seznamu není, vybere se náhodně jiný.
function cur() {
  const l = scenes();
  return l.find(s => s.key === data.sceneKey) || choose(pickScene(l, data.sceneKey));
}
// Náhodný obrázek, ne ten právě hraný a pokud to jde, ani nedávno hraný (poslední polovina seznamu).
function pickScene(l, not) {
  const others = l.filter(s => s.key !== not), recent = data.recent.slice(0, Math.floor(l.length / 2));
  const fresh = others.filter(s => !recent.includes(s.key));
  const pool = fresh.length ? fresh : others.length ? others : l;
  return pool[Math.floor(Math.random() * pool.length)];
}
function choose(sc) {
  data.sceneKey = sc.key; resetPicture();
  data.recent = [sc.key, ...data.recent.filter(k => k !== sc.key)].slice(0, 100);
  save(); return sc;
}
const resetPicture = () => { data.painted = 0; data.hearts = HEARTS; };
function nextScene() { choose(pickScene(scenes(), data.sceneKey)); renderScene(); }

// Srdíčka a tečky za vybarvené díly – dítě nemusí umět číst.
function status() {
  document.querySelectorAll('.hearts').forEach(h => h.textContent = '❤️'.repeat(data.hearts) + '🤍'.repeat(HEARTS - data.hearts));
  document.querySelectorAll('.progress').forEach(p => {
    p.replaceChildren(...Array.from({ length: total }, (_, k) => { const i = document.createElement('i'); if (k < data.painted) i.className = 'on'; return i; }));
  });
}
const paint = () => paintFn && paintFn();
async function renderScene() {
  if (!ready) return;
  const sc = cur();
  status();
  if (shownScene === sc.key) return paint();
  shownScene = sc.key; paintFn = null; total = PIECES;
  try { await colorScene(sc); }
  catch (e) {
    console.warn('Obrázek nejde nakreslit:', sc.key, e);
    if (shownScene !== sc.key) return;
    shownScene = null;
    if (pics.has(sc.key) && !broken.has(sc.key)) { broken.add(sc.key); if (!$('#parent').hidden) picRows(); return renderScene(); }
  }
  status();
}

const SIZE = 1000;   // nejdelší strana plátna v pixelech
// Obrázek (SVG i PNG/JPG) jako pixely. SVG se kreslí přes <img>, takže v něm neběží žádné skripty.
async function pixels(sc) {
  let url = sc.url, tmp = null;
  if (sc.svg) {
    const svg = new DOMParser().parseFromString(await (await fetch(sc.url)).text(), 'image/svg+xml').documentElement;
    if (svg.nodeName !== 'svg') throw new Error('SVG');
    if (sc.drop) svg.querySelectorAll(sc.drop).forEach(e => e.remove());
    // skripty pryč; foreignObject by navíc zablokoval čtení pixelů z plátna
    svg.querySelectorAll('script,foreignObject,iframe,object,embed').forEach(e => e.remove());
    [svg, ...svg.querySelectorAll('*')].forEach(e => [...e.attributes].forEach(a => {
      if (/^on/i.test(a.name) || (/href$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name);
    }));
    let vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || !(vb[2] > 0 && vb[3] > 0)) {
      const px = a => { const m = /^\s*([\d.]+)\s*(px)?\s*$/.exec(svg.getAttribute(a) || ''); return m ? +m[1] : 0; };
      vb = px('width') > 0 && px('height') > 0 ? [0, 0, px('width'), px('height')] : measure(svg);
      svg.setAttribute('viewBox', vb.join(' '));
    }
    const k = SIZE / Math.max(vb[2], vb[3]);
    svg.setAttribute('width', vb[2] * k); svg.setAttribute('height', vb[3] * k);
    url = tmp = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  }
  try {
    const img = new Image(); img.src = url; await img.decode();
    const s = Math.min(1, SIZE / Math.max(img.naturalWidth, img.naturalHeight));
    const W = Math.max(1, Math.round(img.naturalWidth * s)), H = Math.max(1, Math.round(img.naturalHeight * s));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, W, H);
    return { W, H, d: cx.getImageData(0, 0, W, H).data };
  } finally { if (tmp) URL.revokeObjectURL(tmp); }
}

// SVG bez rozměrů: kde kresba ve skutečnosti leží (bez skriptů, viz výše).
function measure(svg) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;height:1000px;visibility:hidden';
  const live = document.importNode(svg, true);
  live.removeAttribute('width'); live.removeAttribute('height');
  host.append(live); document.body.append(host);
  try {
    const b = live.getBBox(), m = Math.max(b.width, b.height) * 0.02;   // rezerva na tloušťku čar
    if (!(b.width > 0 && b.height > 0)) throw new Error('Prázdné SVG');
    return [b.x - m, b.y - m, b.width + 2 * m, b.height + 2 * m];
  } finally { host.remove(); }
}

// Co je postava a co pozadí: průhledné body jsou pozadí; když má obrázek neprůhledný okraj,
// je pozadím i jednolitá barva okraje, kam se od okraje dá dojít (bílý papír, obloha…).
function solid(d, W, H) {
  const n = W * H, a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = d[i * 4 + 3] < 40 ? 0 : d[i * 4 + 3];
  const border = [];
  for (let x = 0; x < W; x++) border.push(x, (H - 1) * W + x);
  for (let y = 1; y < H - 1; y++) border.push(y * W, y * W + W - 1);
  const opaque = border.filter(i => a[i]);
  if (opaque.length > border.length * 0.3) {
    const cnt = new Map(); let ref = opaque[0], best = 0;
    opaque.forEach(i => {
      const q = (d[i * 4] >> 5) << 6 | (d[i * 4 + 1] >> 5) << 3 | d[i * 4 + 2] >> 5, c = (cnt.get(q) || 0) + 1;
      cnt.set(q, c); if (c > best) { best = c; ref = i; }
    });
    const diff = (i, j) => Math.max(Math.abs(d[i * 4] - d[j * 4]), Math.abs(d[i * 4 + 1] - d[j * 4 + 1]), Math.abs(d[i * 4 + 2] - d[j * 4 + 2]));
    const seen = new Uint8Array(n), stack = opaque.filter(i => diff(i, ref) < 60);
    stack.forEach(i => seen[i] = 1);
    while (stack.length) {
      const i = stack.pop(), x = i % W;
      a[i] = 0;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        // plynulý přechod (obloha) projde, ostrá hrana obrysu ne
        if (j >= 0 && j < n && !seen[j] && a[j] && diff(i, j) < 16 && diff(j, ref) < 110) { seen[j] = 1; stack.push(j); }
      }
    }
  }
  if (a.every(v => !v)) a.fill(255);   // nic nezbylo: bereme celý obrázek
  return a;
}

// k-means: rozdělí body [x, y] do k shluků, vrátí jejich středy.
function kmeans(pts, k) {
  const d2 = (p, c) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2;
  // start: body co nejdál od sebe (vždy stejný výsledek)
  const cs = [pts[Math.floor(pts.length / 2)].slice()], near = pts.map(p => d2(p, cs[0]));
  while (cs.length < k) {
    let f = 0; near.forEach((v, i) => { if (v > near[f]) f = i; });
    if (!near[f]) break;
    cs.push(pts[f].slice()); pts.forEach((p, i) => near[i] = Math.min(near[i], d2(p, cs[cs.length - 1])));
  }
  for (let it = 0; it < 20; it++) {
    const sum = cs.map(() => [0, 0, 0]);
    pts.forEach(p => {
      let b = 0; cs.forEach((c, j) => { if (d2(p, c) < d2(p, cs[b])) b = j; });
      sum[b][0] += p[0]; sum[b][1] += p[1]; sum[b][2]++;
    });
    sum.forEach((s, j) => { if (s[2]) cs[j] = [s[0] / s[2], s[1] / s[2]]; });
  }
  return cs;
}

// Na začátku je jen černá silueta rozdělená na PIECES dílů (jako puzzle se zvlněnými hranami);
// každá správná odpověď jeden díl vybarví, shora dolů.
const BLACK = [17, 17, 17], SEAM = [160, 168, 196];
async function colorScene(sc) {
  const { W, H, d } = await pixels(sc);
  if (shownScene !== sc.key) return;
  const n = W * H, a = solid(d, W, H);
  const pts = [], step = Math.max(1, Math.round(Math.sqrt(n / 20000)));
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) if (a[y * W + x]) pts.push([x, y]);
  const cs = kmeans(pts, PIECES).sort((p, q) => p[1] - q[1] || p[0] - q[0]);
  total = cs.length;
  // díl = nejbližší střed, ke vzdálenosti se přičte vlnění, aby hrany nebyly rovné
  const S = Math.max(W, H), A = S * 0.05, f = 2 * Math.PI / (S * 0.28);
  const label = new Uint8Array(n).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!a[i]) continue;
    let b = 0, bd = Infinity;
    for (let j = 0; j < cs.length; j++) {
      const v = Math.hypot(x - cs[j][0], y - cs[j][1])
        + A * (Math.sin(x * f + j * 1.7) * Math.cos(y * f * 1.3 + j * 2.9) + 0.5 * Math.sin((x + y) * f * 2.1 + j * 0.7));
      if (v < bd) { bd = v; b = j; }
    }
    label[i] = b;
  }
  // švy mezi díly, aby bylo vidět, z čeho se obrázek skládá
  const seam = new Uint8Array(n), r = Math.max(1, Math.round(S / 300));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, l = label[i]; if (l === 255) continue;
    for (let o = 1; o <= r && !seam[i]; o++) {
      if ((x + o < W && label[i + o] !== l && label[i + o] !== 255) || (y + o < H && label[i + o * W] !== l && label[i + o * W] !== 255)) seam[i] = 1;
    }
  }
  const seg = cs.map(() => []);
  for (let i = 0; i < n; i++) if (label[i] !== 255) seg[label[i]].push(i);
  const cv = document.createElement('canvas'); cv.id = 'sceneTop'; cv.width = W; cv.height = H; cv.setAttribute('aria-hidden', 'true');
  $('#sceneTop').replaceWith(cv);
  const ctx = cv.getContext('2d'), out = ctx.createImageData(W, H), o = out.data;
  const fill = (k, t) => { for (const i of seg[k]) {   // t: 0 = černá, 1 = barva
    const p = i * 4, b = seam[i] ? SEAM : BLACK;
    o[p] = b[0] + (d[p] - b[0]) * t; o[p + 1] = b[1] + (d[p + 1] - b[1]) * t; o[p + 2] = b[2] + (d[p + 2] - b[2]) * t; o[p + 3] = a[i];
  } };
  let shown = Math.min(data.painted, total), anim = 0;
  paintFn = () => {
    cancelAnimationFrame(anim);
    const to = Math.min(data.painted, total), from = Math.min(shown, to), t0 = performance.now();
    shown = to;
    let first = true;
    const frame = now => {
      const t = 1 - (1 - Math.min(1, (now - t0) / 900)) ** 2;   // nový díl se rozsvítí
      for (let k = 0; k < total; k++) if (first || (k >= from && k < to)) fill(k, k < from ? 1 : k < to ? t : 0);
      first = false; ctx.putImageData(out, 0, 0);
      if (t < 1 && to > from) anim = requestAnimationFrame(frame);
    };
    frame(t0);
  };
  paint();
}
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.hidden = s.id !== id);
  const st = document.querySelector(`#${id} .stage`);
  if (st) st.append($('#sceneTop'));   // obrázek má vlastní místo, nic přes něj nepřekáží
  renderScene();
}
const msg = t => $('#msg').textContent = t;
// --- Hra: poslechni a vyber ze 4 ---
function next() {
  item = Core.pick(data[mode], SETS[mode], item && item.c);
  tries = 0; done = false;
  if (data.painted >= total) nextScene();
  const opts = $('#opts');
  opts.replaceChildren(...Core.choices(item, SETS[mode], data[mode].active).map(o => {
    const b = document.createElement('button');
    b.textContent = o.c;
    b.onclick = () => answer(o, b);
    return b;
  }));
  opts.className = ''; void opts.offsetWidth; opts.className = 'pop';
  msg(mode === 'letters' ? 'Které písmenko slyšíš?' : 'Které číslo slyšíš?');
  sayItem(mode, item);
}

function answer(o, b) {
  if (done) return;
  if (o === item) { b.classList.add('ok'); success(); }
  else { b.disabled = true; b.classList.add('bad'); mistake(); }
}

function record(ok) {
  const p = data[mode];
  p.score[item.c] = Core.update(p.score[item.c] || 0, ok);
  save();
}

async function mistake() {
  const mine = session;
  if (tries === 0) record(false);   // za jeden znak se strhává jen jednou
  tries++;
  data.hearts = Math.max(0, data.hearts - 1); save(); status();   // každá chyba stojí srdíčko
  document.querySelectorAll('.hearts').forEach(h => { h.classList.remove('hit'); void h.offsetWidth; h.classList.add('hit'); });
  if (!data.hearts) {
    done = true;
    [...$('#opts').children].find(b => b.textContent === item.c).classList.add('ok');
    msg(`Tohle je ${item.c}.`);
    await sayItem(mode, item);
    if (mine !== session) return;
    await lose();
    if (mine === session) next();
  } else if (tries >= 2) {
    done = true;
    [...$('#opts').children].find(b => b.textContent === item.c).classList.add('ok');
    msg(`Tohle je ${item.c}.`);
    await clip('bad');
    await sayItem(mode, item);
    setTimeout(() => mine === session && next(), 1500);
  } else {
    msg('Zkus to znovu!');
    await clip('bad');
    if (mine === session) await sayItem(mode, item);
  }
}

async function success() {
  done = true;
  const mine = session;
  if (tries === 0) record(true);   // po chybě už jde jen o opakování
  data.painted = Math.min(data.painted + 1, total);
  const fresh = Core.maybeUnlock(data[mode], SETS[mode]);
  const finished = data.painted >= total;
  if (finished) data.library = [data.sceneKey, ...data.library.filter(k => k !== data.sceneKey)];   // do knihovny
  save(); paint(); status();
  msg(finished ? 'Obrázek je hotový!' : 'Výborně!');
  if (finished) confetti();
  // hotový obrázek má vlastní hlášky; když žádné nejsou, zazní pochvala
  await clip(finished && hasClip('done') ? 'done' : 'good');
  if (mine !== session) return;
  if (fresh) await showFresh(fresh);
  if (mine !== session) return;
  setTimeout(() => mine === session && next(), finished ? 3000 : 900);
}

// Došla srdíčka: obrázek se otřese a zmizí, přijde nový.
function lose() {
  const box = $('#lost'), st = $('#sceneTop').parentNode;
  st.classList.remove('shake'); void st.offsetWidth; st.classList.add('shake');
  box.hidden = false;
  return new Promise(res => {
    let closed = false;
    const close = () => { if (closed) return; closed = true; box.onclick = null; box.hidden = true; st.classList.remove('shake'); nextScene(); res(); };
    box.onclick = () => { stopAudio(); close(); };
    Promise.all([clip(hasClip('lost') ? 'lost' : 'bad'), new Promise(r => setTimeout(r, 2200))]).then(close);
  });
}

// Nový znak: přes celou obrazovku, hláška a vyslovení; pokračuje po doznění (nebo ťuknutím).
function showFresh(f) {
  const box = $('#fresh'), mine = session;
  $('#freshChar').textContent = f.c;
  $('#freshTitle').textContent = mode === 'letters' ? 'Nové písmenko!' : 'Nové číslo!';
  box.hidden = false; confetti();
  return new Promise(res => {
    const close = () => { box.onclick = null; box.hidden = true; res(); };
    box.onclick = () => { stopAudio(); close(); };
    clip('fresh').then(() => sayItem(mode, f))
      .then(() => setTimeout(() => !box.hidden && mine === session && close(), 1200));
  });
}

function confetti() {
  for (let i = 0; i < 24; i++) {
    const c = document.createElement('span');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = `hsl(${Math.random() * 360} 90% 60%)`;
    c.style.animationDelay = Math.random() * 0.3 + 's';
    document.body.append(c);
    setTimeout(() => c.remove(), 1800);
  }
}

// --- Pro rodiče: skóre ---
function stats() {
  const box = $('#stats'); box.innerHTML = '';
  for (const [m, title] of [['letters', 'Písmenka'], ['numbers', 'Čísla']]) {
    const h = document.createElement('h3'); h.textContent = title; box.append(h);
    SETS[m].slice(0, data[m].active).forEach(i => {
      const v = Math.round(data[m].score[i.c] || 0);
      const row = document.createElement('div'); row.className = 'stat';
      row.innerHTML = `<b>${i.c}</b><meter min="0" max="100" value="${v}"></meter><span>${v} %</span>`;
      box.append(row);
    });
  }
}

// --- Pro rodiče: nahrávky ---
let recorder = null;   // { rec: MediaRecorder, key }

function clipRows() {
  const box = $('#clips'); box.innerHTML = '';
  for (const [kind, title] of CLIP_KINDS) {
    const h = document.createElement('h3'); h.textContent = title; box.append(h);
    const ks = [...urls.keys()].filter(k => k.startsWith(`fb:${kind}:`)).sort();
    ks.forEach((k, n) => {
      const row = document.createElement('div'); row.className = 'rec';
      row.innerHTML = `<b>${n + 1}</b><button class="p" aria-label="Přehrát">▶</button><button class="d" aria-label="Smazat">🗑</button>`;
      row.querySelector('.p').onclick = () => playUrl(urls.get(k));
      row.querySelector('.d').onclick = async () => {
        if (!confirm('Smazat tuto hlášku?')) return;
        await idb(true, s => s.delete(k)); setUrl(k, null); clipRows();
      };
      box.append(row);
    });
    const busy = recorder && recorder.key.startsWith(`fb:${kind}:`);
    const add = document.createElement('button'); add.className = 'r' + (busy ? ' on' : '');
    add.textContent = busy ? '■ Zastavit' : '● Nahrát novou';
    add.onclick = () => busy ? recorder.rec.stop() : startRec(`fb:${kind}:${Date.now()}`);
    box.append(add);
  }
}

function recRows() {
  clipRows();
  const box = $('#recs'); box.innerHTML = '';
  for (const [m, title] of [['letters', 'Písmenka'], ['numbers', 'Čísla']]) {
    const h = document.createElement('h3'); h.textContent = title; box.append(h);
    for (const i of SETS[m]) {
      const k = recKey(m, i.c), has = urls.has(k), busy = recorder && recorder.key === k;
      const row = document.createElement('div'); row.className = 'rec';
      row.innerHTML = `<b>${i.c}</b>
        <button class="r${busy ? ' on' : ''}" aria-label="${busy ? 'Zastavit' : 'Nahrát'} ${i.c}">${busy ? '■' : '●'}</button>
        <button class="p" aria-label="Přehrát ${i.c}" ${has ? '' : 'disabled'}>▶</button>
        <button class="d" aria-label="Smazat ${i.c}" ${has ? '' : 'disabled'}>🗑</button>
        <small>${busy ? 'nahrávám…' : has ? 'nahráno' : 'hlas počítače'}</small>`;
      row.querySelector('.r').onclick = () => busy ? recorder.rec.stop() : startRec(k);
      row.querySelector('.p').onclick = () => playUrl(urls.get(k));
      row.querySelector('.d').onclick = async () => {
        if (!confirm(`Smazat nahrávku ${i.c}?`)) return;
        await idb(true, s => s.delete(k)); setUrl(k, null); recRows();
      };
      box.append(row);
    }
  }
}

async function startRec(k) {
  if (recorder) recorder.rec.stop();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { return alert('Mikrofon není dostupný: ' + e.message); }
  const rec = new MediaRecorder(stream), parts = [];
  rec.ondataavailable = e => parts.push(e.data);
  rec.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    if (recorder && recorder.rec === rec) recorder = null;
    const blob = new Blob(parts, { type: rec.mimeType });
    if (blob.size) {
      try { await idb(true, s => s.put(blob, k)); setUrl(k, blob); }
      catch (e) { alert('Nahrávku se nepodařilo uložit.'); }
    }
    recRows();
  };
  recorder = { rec, key: k };
  rec.start();
  recRows();
}

// --- Pro rodiče: vlastní obrázky ---
function picRows() {
  const box = $('#pics'); box.innerHTML = '';
  const now = cur().key;
  [...pics.keys()].sort().forEach(k => {
    const fig = document.createElement('figure'); fig.className = (k === now ? 'now' : '') + (broken.has(k) ? ' broken' : '');
    fig.title = broken.has(k) ? 'Tento obrázek nejde nakreslit, ve hře se přeskakuje.' : '';
    fig.innerHTML = `<img alt=""><button class="d" aria-label="Smazat obrázek">🗑</button>`;
    fig.querySelector('img').src = pics.get(k).url;
    fig.querySelector('img').onclick = () => { broken.delete(k); data.sceneKey = k; resetPicture(); save(); renderScene(); picRows(); };
    fig.querySelector('.d').onclick = async () => {
      if (!confirm('Smazat tento obrázek?')) return;
      await idb(true, s => s.delete(k)); setPic(k, null); renderScene(); picRows();
    };
    box.append(fig);
  });
  if (!pics.size) box.innerHTML = '<small>Zatím žádné vlastní obrázky.</small>';
}

async function addPic(blob) {
  const svg = /svg/.test(blob.type) || /<svg[\s>]/i.test(await blob.slice(0, 4000).text());
  if (svg) {
    const doc = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml');
    if (doc.documentElement.nodeName !== 'svg') throw new Error('SVG');
  } else (await createImageBitmap(blob)).close();   // jde vůbec o obrázek?
  const b = new Blob([blob], { type: svg ? 'image/svg+xml' : blob.type || 'image/png' });
  const k = `pic:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await idb(true, s => s.put(b, k)); setPic(k, b);
  return k;
}
async function addPics(blobs) {
  let last = null, bad = 0;
  for (const b of blobs) { try { last = await addPic(b); } catch (e) { bad++; } }
  if (last) { data.sceneKey = last; resetPicture(); save(); renderScene(); }   // nový obrázek hned na řadě
  picRows();
  if (bad) alert(bad === 1 ? 'Jeden soubor není obrázek, nebo se nepodařilo ho uložit.' : `${bad} souborů nejsou obrázky, nebo se je nepodařilo uložit.`);
}

// --- Knihovna: hotové obrázky, nejnovější první; ťuknutím se zvětší ---
function openLibrary() {
  const box = $('#shelf');
  const ks = data.library.filter(sceneUrl);
  box.replaceChildren(...ks.map(k => {
    const img = document.createElement('img'); img.alt = ''; img.src = sceneUrl(k);
    img.onclick = () => { $('#viewImg').src = img.src; $('#view').hidden = false; };
    return img;
  }));
  if (!ks.length) box.innerHTML = '<div class="empty">🖼️</div>';
  show('library');
}
$('#lib').onclick = openLibrary;
$('#lback').onclick = () => show('home');
$('#view').onclick = () => $('#view').hidden = true;

function openParent() { stats(); recRows(); picRows(); show('parent'); }
function closeParent() { if (recorder) recorder.rec.stop(); show('home'); }

document.querySelectorAll('.choice').forEach(b => b.onclick = () => {
  mode = b.dataset.mode; item = null; const mine = ++session; show('game');
  $('#opts').replaceChildren(); msg('');
  clip('start').then(() => mine === session && next());
});
$('#back').onclick = () => { session++; done = true; stopAudio(); $('#fresh').hidden = true; $('#lost').hidden = true; show('home'); };
$('#say').onclick = () => item && sayItem(mode, item);

let hold;
$('#gear').onpointerdown = () => hold = setTimeout(openParent, 1500);
$('#gear').onpointerup = $('#gear').onpointerleave = $('#gear').onpointercancel = () => clearTimeout(hold);
$('#gear').oncontextmenu = e => e.preventDefault();
$('#pback').onclick = closeParent;
$('#reset').onclick = () => { if (confirm('Opravdu smazat všechen pokrok? (Nahrávky zůstanou.)')) { data = fix(Core.newProgress()); save(); stats(); renderScene(); } };
$('#export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = 'pismenka-zaloha.json'; a.click();
};
$('#picFile').onchange = async e => { await addPics([...e.target.files]); e.target.value = ''; };
$('#picAdd').onclick = async () => {
  const url = $('#picUrl').value.trim();
  if (!url) return;
  let blob;
  try { const r = await fetch(url); if (!r.ok) throw 0; blob = await r.blob(); }
  catch (e) { return alert('Obrázek se nepodařilo stáhnout (server to možná nedovoluje). Ulož ho do zařízení a přidej ze souboru.'); }
  await addPics([blob]);
  $('#picUrl').value = '';
};
$('#import').onchange = async e => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!d.letters || !d.numbers) throw 0;
    data = fix(d); save(); stats(); renderScene();
  } catch (x) { alert('Soubor se nepodařilo načíst.'); }
  e.target.value = '';
};

show('home');
loadRecs().then(() => { ready = true; renderScene(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
