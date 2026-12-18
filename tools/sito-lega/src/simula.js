/* Il Solito Culo — il calcolo di una partita, come nel file di giornata
 * (funzioni pure, provabili con Node). Serve alla simulazione della giornata in
 * corso: voti ufficiali dove ci sono, voti scritti dall'utente, 6 politico per il
 * resto. Le regole sono in claude/sito-lega/regole-calcolo.md (progetto) e sono
 * state provate rifacendo le 13 giornate giocate del 2026/27. */
(function (root) {
  'use strict';

  // Bonus o malus che il modulo dà all'AVVERSARIO
  const BONUS_MODULO = { '3-4-3': 1.5, '4-3-3': 1, '3-5-2': 0.5, '4-4-2': 0, '5-3-2': -0.5, '4-5-1': -1, '5-4-1': -1.5 };
  const FATTORE_CAMPO = 2;
  // Sostituzioni: al massimo 5, e per reparto P 1, D 3, C 3, A 2
  const MAX_SOST = 5;
  const MAX_REPARTO = { P: 1, D: 3, C: 3, A: 2 };
  // Un titolare che non si può sostituire: 3 d'ufficio il primo, 0 gli altri
  const UFFICIO = [3, 0];
  // Bonus e malus della lega (ricavati dai fantavoti delle giornate giocate)
  const BONUS = { gol: 3, assist: 1, amm: -0.5, esp: -1, rig_sbagliati: -3, autogol: -2, gol_subiti: -1, rig_parati: 3, porta_inviolata: 0.5 };

  const num = v => (v == null || v === '' || isNaN(+v) ? null : +v);
  const tonda = v => Math.round(v * 100) / 100;
  const R = r => String(r || '').trim().toUpperCase().charAt(0);

  // Fantavoto = voto + bonus/malus della lega. Senza voto (s.v.) → null.
  // e: { ruolo, voto, gol, assist, amm, esp, rig_parati, rig_sbagliati, autogol, gol_subiti }
  // (amm ed esp possono essere 0/1 o vero/falso)
  function fantavoto(e) {
    const voto = num(e && e.voto);
    if (voto == null || voto <= 0) return null;
    const n = k => { const v = e[k]; return v === true ? 1 : num(v) || 0; };
    let fv = voto + BONUS.gol * n('gol') + BONUS.assist * n('assist') + BONUS.amm * n('amm') + BONUS.esp * n('esp')
      + BONUS.rig_sbagliati * n('rig_sbagliati') + BONUS.autogol * n('autogol');
    if (R(e.ruolo) === 'P') {
      fv += BONUS.gol_subiti * n('gol_subiti') + BONUS.rig_parati * n('rig_parati');
      if (n('gol_subiti') === 0) fv += BONUS.porta_inviolata;
    }
    return tonda(fv);
  }

  // La squadra in campo. slots: [{ pos, ruolo, fantavoto }] con pos 1–11 titolari,
  // 12–18 panchina, 19–22 panchina extra; fantavoto null = senza voto.
  // I panchinari entrano nell'ordine in cui sono in panchina (poi la panchina
  // extra), solo nello stesso ruolo, entro i limiti di sostituzioni.
  function squadra(slots) {
    const per = new Map((slots || []).filter(s => s && num(s.pos) != null).map(s => [num(s.pos), s]));
    const titolari = [], panchina = [];
    for (let p = 1; p <= 22; p++) {
      const s = per.get(p);
      if (!s) continue;
      (p <= 11 ? titolari : panchina).push(s);
    }
    const usati = new Set(), perReparto = { P: 0, D: 0, C: 0, A: 0 };
    let nSost = 0, nUfficio = 0, punteggio = 0;
    const righe = [], sostituzioni = [], ufficio = [];
    titolari.forEach(t => {
      const fv = num(t.fantavoto), r = R(t.ruolo);
      if (fv != null) { punteggio += fv; righe.push({ pos: t.pos, fantavoto: fv, come: 'titolare' }); return; }
      let b = null;
      if (nSost < MAX_SOST && perReparto[r] < (MAX_REPARTO[r] || 0)) {
        b = panchina.find(x => !usati.has(x.pos) && R(x.ruolo) === r && num(x.fantavoto) != null) || null;
      }
      if (b) {
        usati.add(b.pos); perReparto[r]++; nSost++;
        punteggio += num(b.fantavoto);
        sostituzioni.push({ esce: t.pos, entra: b.pos, ruolo: r });
        righe.push({ pos: b.pos, fantavoto: num(b.fantavoto), come: 'entrato', per: t.pos });
      } else {
        const v = UFFICIO[Math.min(nUfficio, UFFICIO.length - 1)];
        nUfficio++;
        punteggio += v;
        ufficio.push({ pos: t.pos, voto: v });
        righe.push({ pos: t.pos, fantavoto: v, come: 'ufficio' });
      }
    });
    return { punteggio: tonda(punteggio), sostituzioni, ufficio, in_campo: righe, mancano: 11 - titolari.length };
  }

  const bonusModulo = moduloAvversario => (moduloAvversario in BONUS_MODULO ? BONUS_MODULO[moduloAvversario] : 0);
  // 66 = 1 gol, poi uno ogni 6 punti
  const golDa = tot => Math.max(0, Math.floor((tot - 60) / 6 + 1e-9));

  // Gol della partita con i casi particolari del regolamento (al massimo un gol
  // in più per partita):
  //  - sotto i 60 l'avversario prende un gol in più se ha almeno 6 punti in più;
  //  - 0-0: chi stacca l'altro di almeno 6 punti prende un gol in più;
  //  - pari con gol: chi stacca l'altro di almeno 4 punti prende un gol in più.
  function gol(a, b) {
    let ga = golDa(a), gb = golDa(b), regola = null;
    const d = tonda(a - b);
    if (b < 60 && d >= 6) { ga++; regola = 'sotto60'; }
    else if (a < 60 && -d >= 6) { gb++; regola = 'sotto60'; }
    else if (ga === gb) {
      const soglia = ga === 0 ? 6 : 4;
      if (d >= soglia) { ga++; regola = ga === 1 ? 'zero6' : 'pari4'; }
      else if (-d >= soglia) { gb++; regola = gb === 1 ? 'zero6' : 'pari4'; }
    }
    return { casa: ga, fuori: gb, regola };
  }

  const REGOLE = {
    sotto60: 'sotto i 60 punti: gol in più a chi ne ha fatti almeno 6 in più',
    zero6: 'sullo 0-0, almeno 6 punti di scarto: un gol in più',
    pari4: 'in parità, almeno 4 punti di scarto: un gol in più'
  };

  // Una partita. casa/fuori: { slots, modulo }; fattoreCampo: vero/falso
  function partita(casa, fuori, opzioni) {
    const campo = !opzioni || opzioni.fattoreCampo !== false;
    const c = squadra(casa.slots), f = squadra(fuori.slots);
    c.fattore_campo = campo ? FATTORE_CAMPO : 0; f.fattore_campo = 0;
    c.bonus_modulo = bonusModulo(fuori.modulo); f.bonus_modulo = bonusModulo(casa.modulo);
    c.totale = tonda(c.punteggio + c.fattore_campo + c.bonus_modulo);
    f.totale = tonda(f.punteggio + f.fattore_campo + f.bonus_modulo);
    const g = gol(c.totale, f.totale);
    c.gol = g.casa; f.gol = g.fuori;
    return { casa: c, fuori: f, regola: g.regola, spiegazione: g.regola ? REGOLE[g.regola] : null };
  }

  const api = { BONUS_MODULO, FATTORE_CAMPO, MAX_SOST, MAX_REPARTO, BONUS, fantavoto, squadra, bonusModulo, golDa, gol, partita, REGOLE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Simula = api;
})(typeof window !== 'undefined' ? window : globalThis);
