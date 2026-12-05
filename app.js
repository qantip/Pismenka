const $ = s => document.querySelector(s);
const { SETS } = Core;
const KEY = 'pismenka-v1';
// Omalovánky na pozadí (img/*.svg, CC0 z openclipart.org): každá správná odpověď vybarví 1/PIECES obrázku.
const PICTURES = ['zamek', 'hribek', 'jednorozec', 'zabi-princ', 'vila', 'drak', 'chaloupka', 'hrad', 'zamek-v-oblacich'];
const PIECES = 12;
const NOVOICE = 'Chybí nahrávka i český hlas. Nahraj zvuk v nastavení (podrž ⚙).';

// starší zálohy nemají omalovánky
const fix = d => Object.assign(d, { scene: (d.scene || 0) % PICTURES.length, painted: d.painted || 0 });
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

function playUrl(url) {
  return new Promise(res => {
    const a = new Audio(url);
    const t = setTimeout(res, 6000);
    a.onended = a.onerror = () => { clearTimeout(t); res(); };
    a.play().catch(() => { clearTimeout(t); res(); });
  });
}

function speak(text) {
  return new Promise(res => {
    // anglický hlas čte česká slova nesrozumitelně, takže bez českého hlasu mlčíme
    const voice = window.speechSynthesis && speechSynthesis.getVoices().find(v => v.lang.replace('_', '-').startsWith('cs'));
    if (!voice) return res(false);
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice; u.lang = 'cs-CZ'; u.rate = 0.85;
    const t = setTimeout(() => res(true), 4000);
    u.onend = u.onerror = () => { clearTimeout(t); res(true); };
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  });
}

// Nahraná hláška ('good' / 'bad'), náhodně vybraná; bez nahrávek ticho.
function clip(kind) {
  const ks = [...urls.keys()].filter(k => k.startsWith(`fb:${kind}:`));
  return ks.length ? playUrl(urls.get(ks[Math.floor(Math.random() * ks.length)])) : Promise.resolve();
}

// Znak: nejdřív vlastní nahrávka, jinak český hlas.
async function sayItem(m, i) {
  const url = urls.get(recKey(m, i.c));
  if (url) return playUrl(url);
  if (!(await speak(i.say))) msg(NOVOICE);
}

let shownScene = -1, parts = [];
const progress = () => document.querySelectorAll('.progress').forEach(p => p.textContent = `🖍 ${data.painted} / ${PIECES}`);
const paint = () => parts.forEach(e => e.classList.toggle('on', +e.dataset.k < data.painted));
async function renderScene() {
  progress();
  if (shownScene === data.scene) return paint();
  const scene = shownScene = data.scene, url = `img/${PICTURES[scene]}.svg`;
  $('#sceneBase').src = url;   // šedá předloha pod barevnými díly
  parts = [];
  try {
    const doc = new DOMParser().parseFromString(await (await fetch(url)).text(), 'image/svg+xml');
    if (scene !== data.scene) return;
    const svg = document.importNode(doc.documentElement, true);
    svg.id = 'sceneTop'; svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    $('#sceneTop').replaceWith(svg);
    const all = [...svg.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,line,text,use,image')]
      .filter(e => !e.closest('defs,clipPath,mask,pattern,marker,symbol'));
    all.forEach((e, i) => e.dataset.k = Math.floor(i * PIECES / all.length));
    parts = all; paint();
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
  if (data.painted >= PIECES) { data.scene = (data.scene + 1) % PICTURES.length; data.painted = 0; save(); renderScene(); }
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
  data.painted = Math.min(data.painted + 1, PIECES);
  const fresh = Core.maybeUnlock(data[mode], SETS[mode]);
  save(); paint(); progress();
  const finished = data.painted >= PIECES;
  msg(finished ? 'Obrázek je hotový!' : 'Výborně!');
  if (finished) confetti();
  await clip('good');
  if (mine !== session) return;
  if (fresh) { msg('Nový znak: ' + fresh.c); confetti(); }
  if (mine !== session) return;
  setTimeout(() => mine === session && next(), finished ? 3000 : 900);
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
  for (const [kind, title] of [['good', 'Pochvaly (správná odpověď)'], ['bad', 'Špatná odpověď']]) {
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
  mode = b.dataset.mode; item = null; session++; show('game'); next();
});
$('#back').onclick = () => { session++; done = true; window.speechSynthesis && speechSynthesis.cancel(); show('home'); };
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
