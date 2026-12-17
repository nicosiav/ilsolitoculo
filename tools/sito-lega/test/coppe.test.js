// node tools/sito-lega/test/coppe.test.js — con GIORNATA=/percorso/file.xls rifà anche la
// classifica della Coppa del file e la confronta con quella scritta nel foglio COPPA.
const assert = require('assert');
const C = require('../src/coppe.js');

// punti densi: i pari merito prendono gli stessi punti, chi segue i successivi
assert.deepStrictEqual(C.puntiDensi([27, 21, 21, 19], 16, 2), [16, 14, 14, 12]);
assert.deepStrictEqual(C.puntiDensi([5, 5, 3], 8, 1), [8, 8, 7]);

// otto squadre finte: la prima vince tutto, poi pari merito risolti dal campionato
const sq = 'ABCDEFGH'.split('').map((x, i) => ({ id: x, nome: x, campionato: 30 - i * 2, coppa_lega: 900 - i * 10, gol: 40 - i, crediti: 100 - i * 5 }));
let cl = C.classifica(sq);
assert.deepStrictEqual(cl.map(r => r.id), 'ABCDEFGH'.split(''));
assert.deepStrictEqual(cl[0].parti, [16, 16, 8, 8]);
assert.strictEqual(cl[0].punti, 48);
// G e H a pari punti: passa chi ha più punti dal campionato
const sq2 = sq.map(r => Object.assign({}, r));
sq2[6].coppa_lega = 0; sq2[7].coppa_lega = 2000;
cl = C.classifica(sq2);
const g = cl.find(r => r.id === 'G'), h = cl.find(r => r.id === 'H');
assert.ok(g.punti !== h.punti || cl.indexOf(g) < cl.indexOf(h));

// quarti e playoff
const q = C.quarti(C.classifica(sq));
assert.deepStrictEqual(q.map(x => x.lettera + x.casa.id + x.fuori.id), ['AAH', 'BDE', 'CBG', 'DCF']);
const p = C.playoff(sq);
assert.deepStrictEqual(p.map(x => x.andataCasa.id + x.meglio.id), ['DA', 'CB', 'HE', 'GF']);
console.log('ok  coppe: punti densi, classifica parallela, quarti, playoff');

if (process.env.GIORNATA) {
  const G = require('../src/giornata.js');
  const d = G.parse(new Uint8Array(require('fs').readFileSync(process.env.GIORNATA)), 'giornata.xls');
  const k = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const tot = (lista, s) => { const r = (lista || []).find(x => k(x.squadra) === k(s)); return r ? r.totale : 0; };
  const cred = s => { const r = (d.crediti || []).find(x => k(x.squadra) === k(s)); return r ? r.crediti : 0; };
  const righe = d.classifica.map(r => ({ id: r.squadra, nome: r.squadra, campionato: r.punti,
    coppa_lega: tot(d.superclassifica.coppa_lega, r.squadra), gol: tot(d.superclassifica.gol_totali, r.squadra), crediti: cred(r.squadra) }));
  const mia = C.classifica(righe);
  const file = d.coppa.quarti;
  // stessi punti a ogni squadra; l'ordine dei pari merito nel file è alfabetico, sul sito
  // segue lo spareggio del regolamento
  file.forEach(f => {
    const m = mia.find(r => k(r.id) === k(f.squadra));
    assert.strictEqual(m.punti, f.punti, f.squadra + ': ' + m.punti + ' invece di ' + f.punti);
  });
  console.log('ok  classifica della Coppa uguale al file (' + file.length + ' squadre): ' + mia.map(r => r.nome + ' ' + r.punti).join(', '));
}
