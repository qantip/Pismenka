// Učicí logika – bez DOM, aby šla testovat i upravovat samostatně.
(function (root) {
  const CONFIG = {
    gain: 0.30,        // správně: přidá 30 % toho, co zbývá do 100
    loss: 0.30,        // chyba: ubere 30 % z toho, co už dítě má
    startActive: 3,    // kolik znaků je na začátku
    unlockAvg: 70,     // nový znak: průměr aktivních aspoň tolik
    unlockMin: 50,     // ...a žádný aktivní pod touto hodnotou
    maxWeak: 70
  };

  const L = (c, say, alt) => ({ c, say, alt: [c.toLowerCase(), say, ...alt] });
  const SETS = {
    letters: [
      L('A','á',['a']), L('E','é',['e','eh']), L('M','em',['ém','m']),
      L('L','el',['él','l']), L('I','í',['měkké i']), L('O','ó',['o']),
      L('S','es',['és','s']), L('U','ú',['u']), L('P','pé',['pe','p']),
      L('T','té',['te']), L('J','jé',['je']), L('Y','ypsilon',['ypsylon','tvrdé y','ý']),
      L('N','en',['én']), L('V','vé',['ve']), L('D','dé',['de']), L('K','ká',['ka']),
      L('R','er',['ér']), L('Z','zet',['zed']), L('B','bé',['be']), L('H','há',['ha']),
      L('C','cé',['ce']), L('Č','čé',['če']), L('Š','eš',['éš']), L('Ž','žet',['žed']),
      L('Ř','eř',['éř']), L('CH','chá',['cha']), L('F','ef',['éf']), L('G','gé',['ge'])
    ],
    numbers: [
      ['1','jedna','jeden','jednička','jedničku'], ['2','dva','dvě','dvojka','dvojku'],
      ['3','tři','trojka','trojku'], ['4','čtyři','čtyřka','čtyřku'],
      ['5','pět','pětka','pětku'], ['6','šest','šestka','šestku'],
      ['7','sedm','sedum','sedmička','sedmičku'], ['8','osm','osum','osmička','osmičku'],
      ['9','devět','devítka','devítku'], ['10','deset','desítka','desítku'],
      ['0','nula','nulu']
    ].map(([c, ...w]) => ({ c, say: w[0], alt: [c, ...w] }))
  };

  const clamp = v => Math.max(0, Math.min(100, v));
  const update = (s, ok) => clamp(ok ? s + (100 - s) * CONFIG.gain : s - s * CONFIG.loss);

  const shuffle = (a, rnd) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // 4 možnosti: správná + 3 jiné, přednostně z už naučených znaků.
  function choices(item, set, active, rnd = Math.random) {
    const known = set.slice(0, active).filter(i => i !== item);
    const rest = set.slice(active).filter(i => i !== item);
    return shuffle([item, ...[...shuffle(known, rnd), ...shuffle(rest, rnd)].slice(0, 3)], rnd);
  }

  function newProgress() {
    return { letters: { active: CONFIG.startActive, score: {} },
             numbers: { active: CONFIG.startActive, score: {} }, scene: 0, painted: 0 };
  }

  // Vrátí nově odemčený znak, nebo null.
  function maybeUnlock(p, set) {
    if (p.active >= set.length) return null;
    const s = set.slice(0, p.active).map(i => p.score[i.c] || 0);
    const avg = s.reduce((a, b) => a + b, 0) / s.length;
    if (avg < CONFIG.unlockAvg || Math.min(...s) < CONFIG.unlockMin) return null;
    return set[p.active++];
  }

  // Slabší znaky chodí častěji; stejný znak ne dvakrát po sobě.
  function pick(p, set, last, rnd = Math.random) {
    const pool = set.slice(0, p.active).filter(i => i.c !== last);
    const w = pool.map(i => 110 - (p.score[i.c] || 0));
    let r = rnd() * w.reduce((a, b) => a + b, 0);
    return pool.find((_, k) => (r -= w[k]) < 0) || pool[pool.length - 1];
  }

  root.Core = { CONFIG, SETS, update, choices, newProgress, maybeUnlock, pick };
})(typeof window !== 'undefined' ? window : globalThis);
