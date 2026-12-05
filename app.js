const $ = s => document.querySelector(s);
const { SETS } = Core;
const KEY = 'pismenka-v1';
// Omalovánky na pozadí (img/*.svg, CC0 z openclipart.org): každá správná odpověď vybarví jednu část.
const PICTURES = ['zamek', 'pernikova-chaloupka', 'hribek', 'karkulka', 'jednorozec', 'trpaslik', 'zabi-princ', 'princezna',
  'vila', 'drak', 'sova', 'chaloupka', 'poklad', 'hrad', 'piratska-lod', 'kouzelna-fazole', 'elf', 'medved', 'carodej', 'zamek-v-oblacich'];
const PIECES = 10;   // nejvýš tolik částí na obrázek
const NOVOICE = 'Chybí nahrávka i český hlas. Nahraj zvuk v nastavení (podrž ⚙).';

// starší zálohy nemají omalovánky
const fix = d => Object.assign(d, { scene: (d.scene || 0) % PICTURES.length, painted: Math.min(d.painted || 0, PIECES) });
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

// --- Nahrávky: IndexedDB, klíč "letters:A" -> Blob ---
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
const loadRecs = () => Promise.all([idb(false, s => s.getAllKeys()), idb(false, s => s.getAll())])
  .then(([ks, vs]) => ks.forEach((k, i) => setUrl(k, vs[i]))).catch(() => {});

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

let shownScene = -1, parts = [], total = PIECES;   // total = počet částí aktuálního obrázku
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
const paint = () => parts.forEach(e => {
  const on = +e.dataset.k < data.painted;
  e.classList.toggle('on', on); e.setAttribute('filter', on ? 'url(#white)' : 'url(#black)');
});
async function renderScene() {
  progress();
  if (shownScene === data.scene) return paint();
  const scene = shownScene = data.scene, url = `img/${PICTURES[scene]}.svg`;
  parts = [];
  $('#sceneBase').src = url;   // bledá předloha pod barevným obrázkem
  try {
    const doc = new DOMParser().parseFromString(await (await fetch(url)).text(), 'image/svg+xml');
    if (scene !== data.scene) return;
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
    total = us.length; paint();
  } catch (e) { shownScene = -1; }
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
  if (data.painted >= total) { data.scene = (data.scene + 1) % PICTURES.length; data.painted = 0; save(); renderScene(); }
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

function openParent() { stats(); recRows(); show('parent'); }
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
$('#import').onchange = async e => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!d.letters || !d.numbers) throw 0;
    data = fix(d); save(); stats();
  } catch (x) { alert('Soubor se nepodařilo načíst.'); }
  e.target.value = '';
};

loadRecs();
show('home');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
