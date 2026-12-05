const $ = s => document.querySelector(s);
const { SETS } = Core;
const KEY = 'pismenka-v1';
// Omalovánky na pozadí (img/*.svg, CC0 z openclipart.org) a vlastní obrázky rodičů (jen v zařízení):
// každá správná odpověď vybarví jednu část.
const PICTURES = ['zamek', 'pernikova-chaloupka', 'hribek', 'karkulka', 'jednorozec', 'trpaslik', 'zabi-princ', 'princezna',
  'vila', 'drak', 'sova', 'chaloupka', 'poklad', 'hrad', 'piratska-lod', 'kouzelna-fazole', 'elf', 'medved', 'carodej', 'zamek-v-oblacich'];
const PIECES = 10;   // nejvýš tolik částí na obrázek
const NOVOICE = 'Chybí nahrávka i český hlas. Nahraj zvuk v nastavení (podrž ⚙).';

// starší zálohy nemají omalovánky
const fix = d => Object.assign(d, { scene: d.scene || 0, painted: Math.min(d.painted || 0, PIECES) });
let data = load();
let mode = 'letters', item = null, tries = 0, done = false, session = 0;
window.speechSynthesis && speechSynthesis.getVoices(); // Chrome načítá hlasy líně

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && d.letters && d.numbers) return fix(d);
  } catch (e) {}
  return Core.newProgress();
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
  ['done', 'Hotový obrázek'], ['fresh', 'Nové písmenko / číslo']];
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

let shownScene = null, parts = [], total = PIECES, paintFn = null, ready = false;   // total = počet částí aktuálního obrázku

// Seznam obrázků: vlastní (pokud jsou) a vestavěné, nebo jen vlastní.
function scenes() {
  const mine = [...pics.keys()].sort().map(key => ({ key, ...pics.get(key) }));
  const built = PICTURES.map(p => ({ key: p, url: `img/${p}.svg`, svg: true }));
  return data.onlyMine && mine.length ? mine : mine.concat(built);
}
// Aktuální obrázek drží klíč (data.sceneKey), aby se nezměnil, když rodič přidá nebo smaže jiný.
function cur() {
  const l = scenes();
  let i = l.findIndex(s => s.key === data.sceneKey);
  if (i < 0) i = (data.scene || 0) % l.length;
  data.scene = i;
  return l[i];
}
function nextScene() { cur(); data.scene = (data.scene + 1) % scenes().length; data.sceneKey = null; data.painted = 0; save(); renderScene(); }
const DRAW = 'path,rect,circle,ellipse,polygon,polyline,line,text,use,image';
const SKIP = 'defs,clipPath,mask,pattern,marker,symbol,linearGradient,radialGradient,filter,style,title,desc';
const kids = el => [...el.children].filter(c => !c.matches(SKIP) && (c.matches(DRAW) || c.querySelector(DRAW)));

// Rozdělí obrázek na nejvýš PIECES smysluplných částí: rozbaluje skupiny (<g>) z kreslicího programu,
// pak slučuje díly, které jsou na obrázku nejblíž u sebe (nejmenší společný obdélník). Pořadí = pořadí kreslení.
function pieces(svg) {
  let level = kids(svg);
  // rozbalit hodně (ať je co rozumně slučovat), ale nejvýš na MAX dílů kvůli rychlosti
  const MAX = 120;
  while (level.length < MAX) {
    let best = -1, most = 1;
    level.forEach((e, i) => {
      const k = e.matches('g,a,switch') ? kids(e).length : 0;
      const n = k && (level.length - 1 + k <= MAX || level.length < PIECES) ? e.querySelectorAll(DRAW).length : 0;
      if (n > most) { best = i; most = n; }
    });
    if (best < 0) break;
    level.splice(best, 1, ...kids(level[best]));
  }
  // díl jen ze šedé/černé (stíny, obrysy) by po vybarvení skoro nebyl vidět – přilepí se k barevnému
  const colorless = e => [e, ...e.querySelectorAll(DRAW)].filter(x => x.matches(DRAW)).every(x => {
    const st = getComputedStyle(x);
    return [st.fill, st.stroke].every(c => { const m = c.match(/\d+/g); return !c.startsWith('rgb') || (m && Math.max(...m.slice(0, 3)) - Math.min(...m.slice(0, 3)) < 25 && Math.max(...m.slice(0, 3)) < 200); })
      && !/url\(/.test(st.fill);
  });
  let us = level.map((e, i) => { const r = e.getBoundingClientRect(); return { els: [e], i, x: r.left, y: r.top, X: r.right, Y: r.bottom, grey: colorless(e) }; });
  const join = (a, b) => ({ els: a.els.concat(b.els), i: Math.min(a.i, b.i), x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), X: Math.max(a.X, b.X), Y: Math.max(a.Y, b.Y), grey: a.grey && b.grey });
  // moc dílů (jedna obří skupina): nejdřív sloučit sousedy v pořadí kreslení
  if (us.length > MAX) { const n = Math.ceil(us.length / MAX), g = []; for (let i = 0; i < us.length; i += n) g.push(us.slice(i, i + n).reduce(join)); us = g; }
  const ar = a => Math.max(0, a.X - a.x) * Math.max(0, a.Y - a.y);
  const union = (a, b) => (Math.max(a.X, b.X) - Math.min(a.x, b.x)) * (Math.max(a.Y, b.Y) - Math.min(a.y, b.y));
  const inter = (a, b) => Math.max(0, Math.min(a.X, b.X) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.Y, b.Y) - Math.max(a.y, b.y));
  const full = union(us.reduce((a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), X: Math.max(a.X, b.X), Y: Math.max(a.Y, b.Y) })), us[0]) || 1;
  const bg = u => ar(u) > full * 0.5;   // pozadí přes půl obrázku zůstává samostatně
  // Levné je sloučit díly ležící na sobě (obrys + výplň téhož předmětu) a díly blízko u sebe.
  const tiny = u => ar(u) < full * 0.02;   // drobnosti se přilepí k něčemu jinému nejdřív
  const cost = (a, b) => bg(a) !== bg(b) ? full * 10
    : union(a, b) * (1 - 0.9 * inter(a, b) / Math.max(1, Math.min(ar(a), ar(b)))) * (tiny(a) || tiny(b) ? 0.05 : 1);
  // vrstvy téhož předmětu (skoro stejný obdélník) a drobnosti slučujeme vždy, i když pak bude dílů méně než PIECES
  const must = (a, b) => tiny(a) || tiny(b) || a.grey || b.grey || inter(a, b) > 0.8 * Math.max(ar(a), ar(b));
  while (us.length > 1) {
    let best = null, bestMust = null;   // [cena, i, j]
    for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) {
      const c = cost(us[i], us[j]);
      if (!best || c < best[0]) best = [c, i, j];
      if (must(us[i], us[j]) && (!bestMust || c < bestMust[0])) bestMust = [c, i, j];
    }
    const pick = us.length > PIECES ? best : bestMust;
    if (!pick) break;
    us[pick[1]] = join(us[pick[1]], us.splice(pick[2], 1)[0]);
  }
  return us.sort((a, b) => a.i - b.i);
}
const progress = () => document.querySelectorAll('.progress').forEach(p => p.textContent = `🖍 ${Math.min(data.painted, total)} / ${total}`);
const paint = () => paintFn && paintFn();
async function renderScene() {
  if (!ready) return;
  const sc = cur();
  if (data.sceneKey !== sc.key) { if (data.sceneKey) data.painted = 0; data.sceneKey = sc.key; save(); }
  progress();
  if (shownScene === sc.key) return paint();
  shownScene = sc.key; parts = []; paintFn = null; total = PIECES;
  $('#sceneBase').src = sc.url;   // bledá předloha pod barevným obrázkem
  try { await (sc.svg ? svgScene(sc) : rasterScene(sc)); }
  catch (e) { if (shownScene === sc.key) shownScene = null; }
  progress();
}

// Vlastní SVG může obsahovat skripty: ty ani obsluhy událostí do stránky nepustíme.
function clean(root) {
  root.querySelectorAll('script,foreignObject,iframe,object,embed').forEach(e => e.remove());
  [root, ...root.querySelectorAll('*')].forEach(e => [...e.attributes].forEach(a => {
    if (/^on/i.test(a.name) || (/href$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name);
  }));
  const w = parseFloat(root.getAttribute('width')), h = parseFloat(root.getAttribute('height'));
  if (!root.getAttribute('viewBox') && w > 0 && h > 0) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
}

async function svgScene(sc) {
  {
    const doc = new DOMParser().parseFromString(await (await fetch(sc.url)).text(), 'image/svg+xml');
    if (shownScene !== sc.key) return;
    if (doc.documentElement.nodeName !== 'svg') throw new Error('SVG');
    clean(doc.documentElement);
    const svg = document.importNode(doc.documentElement, true);
    svg.id = 'sceneTop'; svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    $('#sceneTop').replaceWith(svg);
    // Barevný obrázek je vidět přes masku: tvary všech částí v pořadí kreslení, vybarvené bíle, ostatní černě.
    // Bod je barevný, právě když je vybarvená ta část, která je v něm vidět navrchu.
    const NS = 'http://www.w3.org/2000/svg', mk = (t, a = {}) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    const art = mk('g', { mask: 'url(#reveal)' });
    [...svg.childNodes].filter(n => !(n.matches && n.matches('defs,style'))).forEach(n => art.append(n));
    svg.append(art);
    const us = pieces(svg);
    const mask = mk('mask', { id: 'reveal', maskUnits: 'userSpaceOnUse', x: -1e5, y: -1e5, width: 2e5, height: 2e5 });
    const flat = (id, v) => { const f = mk('filter', { id }); f.append(mk('feColorMatrix', { type: 'matrix', values: `0 0 0 0 ${v} 0 0 0 0 ${v} 0 0 0 0 ${v} 0 0 0 1 0` })); return f; };
    const toRoot = svg.getScreenCTM().inverse();
    const order = us.flatMap((u, k) => u.els.map(e => [e, k]))
      .sort((a, b) => a[0].compareDocumentPosition(b[0]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    parts = order.map(([e, k]) => {
      const m = toRoot.multiply(e.parentNode.getScreenCTM());
      const w = mk('g', { transform: `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})` }); w.dataset.k = k;
      const c = e.cloneNode(true); [c, ...c.querySelectorAll('[id]')].forEach(x => x.removeAttribute('id'));
      w.append(c); mask.append(w); return w;
    });
    const defs = mk('defs'); defs.append(flat('white', 1), flat('black', 0), mask); svg.prepend(defs);
    total = us.length;
    paintFn = () => parts.forEach(e => {
      const on = +e.dataset.k < data.painted;
      e.classList.toggle('on', on); e.setAttribute('filter', on ? 'url(#white)' : 'url(#black)');
    });
    paint();
  }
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

// PNG/JPG nemají části jako SVG: obrázek se rozdělí na nejvýš PIECES oblastí podle toho, kde něco je
// (průhledné pozadí se nepočítá), a ty se odkrývají shora dolů.
async function rasterScene(sc) {
  const img = new Image(); img.src = sc.url; await img.decode();
  if (shownScene !== sc.key) return;
  const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.max(1, Math.round(img.naturalWidth * s)), H = Math.max(1, Math.round(img.naturalHeight * s));
  const cv = document.createElement('canvas'); cv.id = 'sceneTop'; cv.width = W; cv.height = H;
  $('#sceneTop').replaceWith(cv);
  const r = Math.min(1, 160 / Math.max(W, H)), w = Math.max(1, Math.round(W * r)), h = Math.max(1, Math.round(H * r));
  const mask = document.createElement('canvas'); mask.width = w; mask.height = h;
  const mx = mask.getContext('2d', { willReadFrequently: true });
  mx.drawImage(img, 0, 0, w, h);
  const px = mx.getImageData(0, 0, w, h).data, all = [], solid = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { all.push([x, y]); if (px[(y * w + x) * 4 + 3] > 40) solid.push([x, y]); }
  const cs = kmeans(solid.length >= PIECES * 10 ? solid : all, PIECES).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const labels = new Uint8Array(w * h);
  all.forEach((p, i) => { let b = 0; cs.forEach((c, j) => { if ((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 < (p[0] - cs[b][0]) ** 2 + (p[1] - cs[b][1]) ** 2) b = j; }); labels[i] = b; });
  total = cs.length;
  const md = mx.createImageData(w, h), ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  let shown = Math.min(data.painted, total), anim = 0;
  paintFn = () => {
    const n = Math.min(data.painted, total), from = Math.min(shown, n), t0 = performance.now();
    shown = n; cancelAnimationFrame(anim);
    const frame = now => {
      const a = Math.min(1, 0.15 + (now - t0) / 1000);   // nově vybarvená část se rozsvítí jako u SVG
      for (let i = 0; i < labels.length; i++) md.data[i * 4 + 3] = labels[i] < from ? 255 : labels[i] < n ? 255 * a : 0;
      mx.putImageData(md, 0, 0);
      ctx.globalCompositeOperation = 'copy'; ctx.drawImage(img, 0, 0, W, H);
      ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(mask, 0, 0, W, H);
      if (a < 1 && n > from) anim = requestAnimationFrame(frame);
    };
    frame(t0);
  };
  paint();
}
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.hidden = s.id !== id);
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
  if (tries >= 2) {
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
  save(); paint(); progress();
  const finished = data.painted >= total;
  msg(finished ? 'Obrázek je hotový!' : 'Výborně!');
  if (finished) confetti();
  // hotový obrázek má vlastní hlášky; když žádné nejsou, zazní pochvala
  await clip(finished && hasClip('done') ? 'done' : 'good');
  if (mine !== session) return;
  if (fresh) await showFresh(fresh);
  if (mine !== session) return;
  setTimeout(() => mine === session && next(), finished ? 3000 : 900);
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
    const fig = document.createElement('figure'); fig.className = k === now ? 'now' : '';
    fig.innerHTML = `<img alt=""><button class="d" aria-label="Smazat obrázek">🗑</button>`;
    fig.querySelector('img').src = pics.get(k).url;
    fig.querySelector('img').onclick = () => { data.sceneKey = k; data.painted = 0; save(); renderScene(); picRows(); };
    fig.querySelector('.d').onclick = async () => {
      if (!confirm('Smazat tento obrázek?')) return;
      await idb(true, s => s.delete(k)); setPic(k, null); renderScene(); picRows();
    };
    box.append(fig);
  });
  if (!pics.size) box.innerHTML = '<small>Zatím žádné vlastní obrázky.</small>';
  $('#onlyMine').checked = !!data.onlyMine;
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
  if (last) { data.sceneKey = last; data.painted = 0; save(); renderScene(); }   // nový obrázek hned na řadě
  picRows();
  if (bad) alert(bad === 1 ? 'Jeden soubor není obrázek, nebo se nepodařilo ho uložit.' : `${bad} souborů nejsou obrázky, nebo se je nepodařilo uložit.`);
}

function openParent() { stats(); recRows(); picRows(); show('parent'); }
function closeParent() { if (recorder) recorder.rec.stop(); show('home'); }

document.querySelectorAll('.choice').forEach(b => b.onclick = () => {
  mode = b.dataset.mode; item = null; const mine = ++session; show('game');
  $('#opts').replaceChildren(); msg('');
  clip('start').then(() => mine === session && next());
});
$('#back').onclick = () => { session++; done = true; stopAudio(); $('#fresh').hidden = true; show('home'); };
$('#say').onclick = () => item && sayItem(mode, item);

let hold;
$('#gear').onpointerdown = () => hold = setTimeout(openParent, 1500);
$('#gear').onpointerup = $('#gear').onpointerleave = $('#gear').onpointercancel = () => clearTimeout(hold);
$('#gear').oncontextmenu = e => e.preventDefault();
$('#pback').onclick = closeParent;
$('#reset').onclick = () => { if (confirm('Opravdu smazat všechen pokrok? (Nahrávky zůstanou.)')) { data = Core.newProgress(); save(); stats(); } };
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
$('#onlyMine').onchange = e => { data.onlyMine = e.target.checked; save(); renderScene(); picRows(); };
$('#import').onchange = async e => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!d.letters || !d.numbers) throw 0;
    data = fix(d); save(); stats();
  } catch (x) { alert('Soubor se nepodařilo načíst.'); }
  e.target.value = '';
};

show('home');
loadRecs().then(() => { ready = true; renderScene(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
