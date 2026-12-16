// Prove del calcolo di una partita (src/simula.js) per la simulazione (Node 18+).
//   node tools/sito-lega/test/simula.test.js
//   STORICO=storico.json VOTI=Voti_..._Giornata_15.xlsx GIORNATA="13 Campionato….xls" node …/simula.test.js
// Senza variabili: casi inventati, uno per regola. STORICO rifà le giornate già
// giocate e le confronta con i punteggi del file di giornata; VOTI + GIORNATA
// leggono l'Excel dei voti di Fantacalcio.it e controllano che voto + bonus ridia
// i fantavoti del file di lega della stessa giornata. Nessuno di questi file è
// nella repo (dati della lega e di Fantacalcio.it): come crearli è in
// tools/sito-lega/README.md.
const fs = require('fs'), path = require('path'), assert = require('assert');
const S = require('../src/simula.js');

// ------------------------------------------------------------ fantavoto
assert.strictEqual(S.fantavoto({ ruolo: 'A', voto: 7, gol: 2, assist: 1 }), 14);
assert.strictEqual(S.fantavoto({ ruolo: 'C', voto: 6.5, amm: true }), 6);
assert.strictEqual(S.fantavoto({ ruolo: 'C', voto: 6, esp: 1, rig_sbagliati: 1 }), 2);
assert.strictEqual(S.fantavoto({ ruolo: 'D', voto: 5, autogol: 1, amm: 1 }), 2.5);
assert.strictEqual(S.fantavoto({ ruolo: 'D', voto: 6.5, gol: 1 }), 9.5);              // gol +3 anche al difensore
assert.strictEqual(S.fantavoto({ ruolo: 'P', voto: 6, gol_subiti: 0 }), 6.5);         // porta inviolata
assert.strictEqual(S.fantavoto({ ruolo: 'P', voto: 6.5, gol_subiti: 2 }), 4.5);
assert.strictEqual(S.fantavoto({ ruolo: 'P', voto: 7, gol_subiti: 1, rig_parati: 1 }), 9);
assert.strictEqual(S.fantavoto({ ruolo: 'P', voto: 7, rig_parati: 1 }), 10.5);
assert.strictEqual(S.fantavoto({ ruolo: 'A', voto: null }), null);                    // s.v.
assert.strictEqual(S.fantavoto({ ruolo: 'A', voto: 0 }), null);

// ------------------------------------------------------------ squadra e sostituzioni
// 3-4-3 + panchina (12 P, 13-14 D, 15-16 C, 17-18 A) + panchina extra 19-22
const RUOLI = ['P', 'D', 'D', 'D', 'C', 'C', 'C', 'C', 'A', 'A', 'A', 'P', 'D', 'D', 'C', 'C', 'A', 'A', 'D', 'C', 'A', 'C'];
const squadra = (fv, extra) => RUOLI.map((r, i) => ({ pos: i + 1, ruolo: r, fantavoto: i < fv.length ? fv[i] : 6, ...(extra && extra[i + 1]) }));
const tutti6 = squadra([]);
let q = S.squadra(tutti6);
assert.strictEqual(q.punteggio, 66); assert.strictEqual(q.sostituzioni.length, 0);

// il titolare senza voto: entra il primo panchinaro dello stesso ruolo con voto
q = S.squadra(squadra([6, null, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, null, 7.5]));
assert.deepStrictEqual(q.sostituzioni, [{ esce: 2, entra: 14, ruolo: 'D' }]);
assert.strictEqual(q.punteggio, 67.5);

// panchina finita: si pesca dalla panchina extra (stesso ruolo, nel suo ordine)
q = S.squadra(squadra([6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, null, null, 6, 6, 6, 8, 6, 9]).map(s => s.pos === 5 ? { ...s, fantavoto: null } : s));
assert.deepStrictEqual(q.sostituzioni, [{ esce: 5, entra: 20, ruolo: 'C' }]);
assert.strictEqual(q.punteggio, 68);

// un solo cambio per il portiere; il secondo P senza voto non c'è: 3 d'ufficio
q = S.squadra(squadra([null, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, null]));
assert.deepStrictEqual(q.ufficio, [{ pos: 1, voto: 3 }]);
assert.strictEqual(q.punteggio, 63);

// due titolari non sostituibili: 3 al primo, 0 al secondo
q = S.squadra(squadra([6, 6, 6, 6, 6, 6, 6, 6, null, null, 6, 6, 6, 6, 6, 6, null, null, 6, 6, null, 6]));
assert.deepStrictEqual(q.ufficio, [{ pos: 9, voto: 3 }, { pos: 10, voto: 0 }]);
assert.strictEqual(q.punteggio, 57);

// attacco: al massimo 2 cambi, il terzo attaccante senza voto prende 3
q = S.squadra(squadra([6, 6, 6, 6, 6, 6, 6, 6, null, null, null, 6, 6, 6, 6, 6, 7, 7, 6, 6, 7]));
assert.strictEqual(q.sostituzioni.length, 2);
assert.deepStrictEqual(q.ufficio, [{ pos: 11, voto: 3 }]);

// al massimo 5 sostituzioni in tutto (P1 D3 C3 A2 = 9 possibili, ma ne entrano 5)
const tanti = squadra([null, null, null, null, null, null, 6, 6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7]);
q = S.squadra(tanti);
assert.strictEqual(q.sostituzioni.length, 5);
assert.deepStrictEqual(q.sostituzioni.map(x => x.esce), [1, 2, 3, 4, 5]);
assert.deepStrictEqual(q.ufficio, [{ pos: 6, voto: 3 }]);

// ------------------------------------------------------------ bonus modulo e gol
assert.strictEqual(S.bonusModulo('3-4-3'), 1.5);
assert.strictEqual(S.bonusModulo('5-3-2'), -0.5);
assert.strictEqual(S.bonusModulo('5-4-1'), -1.5);
assert.strictEqual(S.golDa(65.5), 0); assert.strictEqual(S.golDa(66), 1);
assert.strictEqual(S.golDa(71.5), 1); assert.strictEqual(S.golDa(72), 2); assert.strictEqual(S.golDa(90), 5);
const g = (a, b) => { const x = S.gol(a, b); return [x.casa, x.fuori, x.regola]; };
assert.deepStrictEqual(g(63, 59), [0, 0, null]);             // esempio del regolamento
assert.deepStrictEqual(g(70, 59), [2, 0, 'sotto60']);        // esempio del regolamento
assert.deepStrictEqual(g(59, 66), [0, 2, 'sotto60']);
assert.deepStrictEqual(g(65, 59), [1, 0, 'sotto60']);        // un solo gol in più
assert.deepStrictEqual(g(65.5, 59.5), [1, 0, 'sotto60']);
assert.deepStrictEqual(g(64, 59), [0, 0, null]);
assert.deepStrictEqual(g(65.5, 60), [0, 0, null]);           // 0-0 con 5,5 di scarto
assert.deepStrictEqual(g(66, 60), [1, 0, null]);
assert.deepStrictEqual(g(61, 65.5), [0, 0, null]);
assert.deepStrictEqual(g(60, 65.5), [0, 0, null]);
assert.deepStrictEqual(g(65.5, 59.5), [1, 0, 'sotto60']);
assert.deepStrictEqual(g(64, 58), [1, 0, 'sotto60']);
assert.deepStrictEqual(g(77.5, 73.5), [3, 2, 'pari4']);      // 11ª giornata
assert.deepStrictEqual(g(73.5, 77.5), [2, 3, 'pari4']);
assert.deepStrictEqual(g(80, 82.5), [3, 3, null]);
assert.deepStrictEqual(g(73.5, 73.5), [2, 2, null]);
// sullo 0-0 sei punti di scarto ci sono solo se uno è sotto i 60: un gol in più, non due
assert.deepStrictEqual(S.gol(60, 54).regola, 'sotto60');
assert.deepStrictEqual(g(65.5, 60.5), [0, 0, null]);

// partita intera: fattore campo che si può spegnere
const p1 = S.partita({ slots: tutti6, modulo: '3-4-3' }, { slots: tutti6, modulo: '5-4-1' });
assert.strictEqual(p1.casa.totale, 66 + 2 - 1.5); assert.strictEqual(p1.fuori.totale, 66 + 1.5);
assert.deepStrictEqual([p1.casa.gol, p1.fuori.gol], [1, 1]);
const p2 = S.partita({ slots: tutti6, modulo: '3-4-3' }, { slots: tutti6, modulo: '5-4-1' }, { fattoreCampo: false });
assert.strictEqual(p2.casa.totale, 64.5); assert.strictEqual(p2.casa.fattore_campo, 0);
assert.deepStrictEqual([p2.casa.gol, p2.fuori.gol], [0, 1]);
console.log('ok  regole: fantavoto, sostituzioni, bonus modulo, gol e casi particolari');

// ------------------------------------------------------------ le giornate giocate
const file = process.env.STORICO;
if (file) {
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const idx = new Map(st.map(x => [x.round + '|' + x.squadra, x]));
  const diff = [];
  let okP = 0, okG = 0;
  st.forEach(x => {
    const o = idx.get(x.round + '|' + x.avversario);
    const [c, f] = x.casa ? [x, o] : [o, x];
    const r = S.partita({ slots: c.slots, modulo: c.modulo }, { slots: f.slots, modulo: f.modulo });
    const io = x.casa ? r.casa : r.fuori, lui = x.casa ? r.fuori : r.casa;
    const pOk = Math.abs(io.totale - x.totale) < 0.01, gOk = io.gol === x.gol_fatti && lui.gol === x.gol_subiti;
    okP += pOk; okG += gOk;
    if (!pOk || !gOk) diff.push(`${x.round}ª ${x.squadra}: totale ${io.totale} (file ${x.totale}), gol ${io.gol}-${lui.gol} (file ${x.gol_fatti}-${x.gol_subiti})`);
  });
  console.log(`ok  giornate giocate: totali ${okP}/${st.length}, gol ${okG}/${st.length}`);
  diff.forEach(d => console.log('    differenza: ' + d));
  // i gol tornano tutti; i totali tutti tranne quelli noti (vedi regole-calcolo.md)
  assert.strictEqual(okG, st.length, 'gol diversi dal file');
  assert.ok(st.length - okP <= 1, 'troppi totali diversi dal file');
}

// ------------------------------------------------------------ l'Excel dei voti
if (process.env.VOTI) {
  const F = require('../src/fantacalcio.js'), G = require('../src/giornata.js');
  F.leggiVoti(new Uint8Array(fs.readFileSync(process.env.VOTI)), path.basename(process.env.VOTI)).then(v => {
    assert.ok(v.giornata > 0, 'giornata non letta dal titolo');
    assert.strictEqual(v.foglio, 'Fantacalcio');
    assert.ok(v.squadre.length >= 2 && v.righe.every(x => v.squadre.includes(x.squadra)));
    assert.ok(v.righe.every(x => ['P', 'D', 'C', 'A'].includes(x.ruolo)), 'allenatori da escludere');
    console.log(`ok  Excel dei voti: ${v.giornata}ª giornata, ${v.squadre.length} squadre, ${v.righe.length} giocatori, ${v.righe.filter(x => x.ufficio).length} con 6*`);
    if (!process.env.GIORNATA) return;
    const d = G.parse(new Uint8Array(fs.readFileSync(process.env.GIORNATA)), path.basename(process.env.GIORNATA));
    const { trovati } = F.abbina(d.voti.map((x, i) => ({ id: i, name: x.nome, role: x.ruolo })), v.righe);
    let uguali = 0;
    const diversi = [];
    d.voti.forEach((x, i) => {
      const r = trovati.get(i);
      if (!r) return;
      const fv = S.fantavoto(r), lega = x.voto > 0 ? x.fantavoto : null;
      if ((fv == null && lega == null) || (fv != null && lega != null && Math.abs(fv - lega) < 0.01)) uguali++;
      else diversi.push(`${x.nome}: ${fv} (lega ${lega})`);
    });
    console.log(`ok  fantavoti come nel file di lega della ${d.giornata}ª: ${uguali}/${trovati.size}`);
    assert.deepStrictEqual(diversi, []);
    assert.ok(trovati.size >= d.voti.filter(x => x.voto > 0).length * 0.9, 'troppi giocatori non abbinati');
  }).catch(e => { console.error(e); process.exit(1); });
}
