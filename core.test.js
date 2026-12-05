// node core.test.js
require('./core.js');
const assert = require('assert');
const S = Core.SETS.letters;
for (let n = 0; n < 2000; n++) {
  const it = S[n % 3], o = Core.choices(it, S, 3);
  assert(o.length === 4 && o.includes(it) && new Set(o).size === 4);
}
const p = Core.newProgress().numbers; p.active = 11;
let last = null;
for (let i = 0; i < 5000; i++) { const x = Core.pick(p, Core.SETS.numbers, last); assert(x.c !== last); last = x.c; }
console.log('ok');
