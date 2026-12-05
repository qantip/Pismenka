const $ = s => document.querySelector(s);
const { SETS } = Core;
const KEY = 'pismenka-v1';
// Omalovánky na pozadí: každá správná odpověď vybarví jeden díl. [barva, SVG tvar]
const SCENES = [
  [ ['#8fd3ff','<rect width="400" height="600"/>'], ['#ffd23f','<circle cx="330" cy="80" r="45"/>'],
    ['#9ad46a','<path d="M0 380Q100 300 220 370T400 350V600H0Z"/>'], ['#6cbf4a','<path d="M0 460Q150 400 400 470V600H0Z"/>'],
    ['#e9c46a','<path d="M150 450Q170 520 120 600H200Q215 520 180 450Z"/>'], ['#ffb36b','<rect x="90" y="330" width="140" height="120"/>'],
    ['#e85d5d','<polygon points="75,335 160,260 245,335"/>'], ['#8b5a2b','<rect x="145" y="385" width="34" height="65"/>'],
    ['#fff2a8','<rect x="105" y="355" width="30" height="30"/>'], ['#8b5a2b','<rect x="290" y="340" width="22" height="100"/>'],
    ['#3fa34d','<circle cx="301" cy="315" r="48"/>'], ['#ff6fae','<circle cx="60" cy="520" r="14"/>'],
    ['#b47cff','<circle cx="340" cy="530" r="14"/>'] ],
  [ ['#ffcf9f','<rect width="400" height="600"/>'], ['#ff7a45','<circle cx="200" cy="230" r="60"/>'],
    ['#3b8fd8','<rect y="260" width="400" height="210"/>'], ['#8fd3ff','<path d="M0 330Q50 315 100 330T200 330T300 330T400 330V350Q350 335 300 350T200 350T100 350T0 350Z"/>'],
    ['#f6d68b','<path d="M0 450Q200 420 400 460V600H0Z"/>'], ['#8b5a2b','<path d="M60 300H180L160 330H80Z"/>'],
    ['#ff6b6b','<polygon points="120,200 120,295 175,295"/>'], ['#ffd23f','<ellipse cx="250" cy="400" rx="24" ry="12"/>'],
    ['#a0703c','<path d="M320 600Q300 500 330 400L345 402Q318 500 340 600Z"/>'],
    ['#3fa34d','<path d="M337 400Q290 360 255 395Q300 375 337 405Q380 360 400 380Q370 370 337 400Z"/>'],
    ['#e85d5d','<circle cx="120" cy="525" r="22"/>'] ]
];
const NOVOICE = 'Chybí nahrávka i český hlas. Nahraj zvuk v nastavení (podrž ⚙).';

// starší zálohy nemají omalovánky
const fix = d => Object.assign(d, { scene: (d.scene || 0) % SCENES.length, painted: d.painted || 0 });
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

// Znak: nejdřív vlastní nahrávka, jinak český hlas.
async function sayItem(m, i) {
  const url = urls.get(recKey(m, i.c));
  if (url) return playUrl(url);
  if (!(await speak(i.say))) msg(NOVOICE);
}

function renderScene() {
  $('#scene').innerHTML = SCENES[data.scene].map(([f, shape], i) =>
    `<g style="--f:${f}"${i < data.painted ? ' class="on"' : ''}>${shape}</g>`).join('');
  document.querySelectorAll('.progress').forEach(p => p.textContent = `🖍 ${data.painted} / ${SCENES[data.scene].length}`);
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
  if (data.painted >= SCENES[data.scene].length) { data.scene = (data.scene + 1) % SCENES.length; data.painted = 0; save(); renderScene(); }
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
    await sayItem(mode, item);
    setTimeout(() => mine === session && next(), 1500);
  } else {
    msg('Zkus to znovu!');
    await sayItem(mode, item);
  }
}

async function success() {
  done = true;
  const mine = session;
  if (tries === 0) record(true);   // po chybě už jde jen o opakování
  data.painted = Math.min(data.painted + 1, SCENES[data.scene].length);
  const fresh = Core.maybeUnlock(data[mode], SETS[mode]);
  save();
  $('#scene').children[data.painted - 1].classList.add('on');
  document.querySelectorAll('.progress').forEach(p => p.textContent = `🖍 ${data.painted} / ${SCENES[data.scene].length}`);
  const finished = data.painted >= SCENES[data.scene].length;
  msg(finished ? 'Obrázek je hotový!' : 'Výborně!');
  if (finished) confetti();
  await speak(finished ? 'Obrázek je hotový!' : 'Výborně!');
  if (mine !== session) return;
  if (fresh) { msg('Nový znak: ' + fresh.c); confetti(); await speak('Nový znak!'); }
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

function recRows() {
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
