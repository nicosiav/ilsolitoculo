/* Il Solito Culo — il sito della lega.
 * Rose, calendario, classifiche, statistiche, coppe, playoff, albo d'oro.
 * I dati arrivano dal database (Supabase), alimentato dal file .xls di giornata. */
(function () {
  'use strict';

  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROLE = { P: 'Portieri', D: 'Difensori', C: 'Centrocampisti', A: 'Attaccanti' };
  const LS = 'ilsolitoculo:v1';
  const n1 = v => (v == null || v === '' ? '—' : (Math.round(v * 100) / 100).toString().replace('.', ','));
  const nz = v => (v == null ? 0 : +v);

  const S = {
    profile: null, team: null, teams: [], rounds: [], matches: [], md: null,
    cache: {}, sezione: '', sotto: '', pronta: false, mancanti: []
  };

  const prefs = () => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } };
  const setPrefs = p => { try { localStorage.setItem(LS, JSON.stringify(p)); } catch (e) { /* ok */ } };

  const teamById = id => S.teams.find(t => t.id === id) || null;
  // "MarcoI" si legge male: sullo schermo diventa "Marco I"
  const bel = n => String(n || '').replace(/([a-zà-ÿ])(I+)$/, '$1 $2');
  const teamName = id => { const t = teamById(id); return t ? bel(t.name) : '\u2014'; };
  const isMe = id => !!(S.team && id === S.team.id);
  const isAdmin = () => !!(S.profile && S.profile.role === 'admin');
  const giocate = () => S.rounds.filter(r => r.giocata);
  const ultima = () => { const g = giocate(); return g.length ? g[g.length - 1] : null; };

  // ------------------------------------------------------------------ dati
  // (il valore si ritorna direttamente: se nel frattempo la cache è stata svuotata,
  // rileggerla darebbe undefined)
  async function carica(chiave, fn) {
    if (S.cache[chiave] !== undefined) return S.cache[chiave];
    const v = await fn();
    S.cache[chiave] = v;
    return v;
  }

  // Se il database della stagione non è ancora stato creato, il sito non deve
  // piantarsi: segna la tabella mancante e va avanti con quello che c'è.
  const NON_CE = e => !!(e && (e.code === 'PGRST205' || e.code === '42P01' ||
    /schema cache|does not exist|non trovat/i.test(e.message || '')));

  async function forse(tabella, query) {
    try {
      return await SB.select(tabella, query);
    } catch (e) {
      if (!NON_CE(e)) throw e;
      if (S.mancanti.indexOf(tabella) < 0) S.mancanti.push(tabella);
      return [];
    }
  }

  async function caricaBase() {
    const uid = (SB.user() || {}).id || ((await SB.me()) || {}).id;
    S.uid = uid;
    const prof = (await SB.select('profiles', 'select=display_name,role,team_id&id=eq.' + uid))[0];
    if (!prof) throw new SB.SbError('Profilo non trovato: scrivi all’amministratore.', 'no_profile');
    S.profile = prof;
    S.teams = await SB.select('teams', 'select=id,name,sheet_name&order=name');
    S.team = S.teams.find(t => t.id === prof.team_id) || null;
    S.mancanti = [];
    S.rounds = await forse('rounds', 'select=id,serie_a,fase,label,giocata,caricata_at&order=id');
    S.matches = await forse('matches', 'select=round,slot,casa,fuori,pos_casa,pos_fuori,gol_casa,gol_fuori,punti_casa,punti_fuori,totale_casa,totale_fuori,modulo_casa,modulo_fuori&competizione=eq.campionato&order=round,slot');
    // la giornata di Serie A in corso (quella in cui si schiera)
    try { S.md = (await SB.select('matchdays', 'select=id,label&is_current=is.true&limit=1'))[0] || null; } catch (e) { S.md = null; }
    S.cache = {};
    S.pronta = true;
  }

  const classifiche = tipo => carica('st:' + tipo, () =>
    forse('standings', 'select=round,team_id,pos,valore,dati&tipo=eq.' + tipo + '&order=round,pos'));
  const tabellini = round => carica('rt:' + round, () =>
    forse('round_teams', 'select=*&round=eq.' + round));
  // chi è uscito dalla rosa resta nel database senza posto (per lo storico delle formazioni)
  const rose = () => carica('players', () =>
    forse('players', 'select=id,team_id,slot,role,name,club&slot=not.is.null&order=team_id,slot'));
  // costo in rosa, penale di svincolo (il "secondo numero" di ROSE) e anno di contratto
  const costi = () => carica('costi', async () => {
    try { return await SB.select('roster_costs', 'select=team_id,slot,nome,costo,valore,anno'); }
    catch (e) { return forse('roster_costs', 'select=team_id,slot,nome,costo,valore'); }
  });
  // la penale di svincolo: il costo diviso 3, 4 o 5 al 1°, 2° o 3° anno di contratto
  const penale = (costo, anno) => anno >= 1 && anno <= 3 && costo !== '' && costo != null && isFinite(+costo) ? Math.round(+costo / (anno + 2)) : null;
  const annoEt = a => a ? a + '° anno' : '';
  // "3° anno · penale 7", senza andare a capo dentro "3° anno" e "penale 7"
  const contratto = c => [c && c.anno ? c.anno + '°\u00a0anno' : null, c && c.valore != null ? 'penale\u00a0' + n1(c.valore) : null].filter(Boolean).join(' · ');
  const statGiocatori = () => carica('pstats', () => forse('player_stats', 'select=*'));
  const marcatori = () => carica('scorers', async () => {
    const u = ultima();
    return u ? forse('scorers', 'select=team_id,nome,gol,gol_sfruttati&round=eq.' + u.id + '&order=gol.desc') : [];
  });
  const stagione = () => carica('season', async () => {
    const u = ultima();
    return u ? forse('team_season', 'select=team_id,crediti,gol_totali,gol_sfruttati&round=eq.' + u.id) : [];
  });
  const alboDoro = () => carica('albo', () => forse('albo', 'select=*&order=stagione.desc'));

  // Tutte le righe, a pagine da 1000 (Supabase non ne dà di più per volta)
  async function tutte(tabella, query, prova) {
    const out = [];
    for (let off = 0; off < 60000; off += 1000) {
      const q = query + '&limit=1000&offset=' + off;
      const pag = prova ? await SB.select(tabella, q) : await forse(tabella, q);
      out.push.apply(out, pag);
      if (pag.length < 1000) break;
    }
    return out;
  }
  const votiTutti = () => carica('voti', () => tutte('player_votes', 'select=round,team_id,nome,ruolo,voto,fantavoto&order=round,team_id,nome'));
  const tabelliniTutti = () => carica('rt', () => tutte('round_teams', 'select=round,team_id,punteggio,formazione&order=round,team_id'));
  // le formazioni salvate in Schiera per una giornata di Serie A: sempre fresche
  // (con i posti rimasti vuoti perché il giocatore è stato svincolato: quella è "da rifare")
  async function salvate(serieA) {
    if (!serieA) return [];
    let ln;
    try {
      ln = await SB.select('lineups', 'select=id,team_id,module,updated_at,lineup_slots(pos,player_id,players(name,role,club,slot))&matchday=eq.' + serieA);
    } catch (e) { console.error(e); return []; }
    const ids = ln.map(l => l.id).filter(Boolean);
    let vuoti = [];
    if (ids.length) {
      try { vuoti = await SB.select('lineup_vuoti', 'select=lineup_id,pos,nome,ruolo,motivo&lineup_id=in.(' + ids.join(',') + ')'); }
      catch (e) { vuoti = []; }
    }
    // le modifiche dell'amministratore (db/12_scadenze.sql): si vedono sulla pagina della squadra
    let adm = [];
    try { adm = await SB.select('lineup_log', 'select=team_id,at,changes,nota,autore&matchday=eq.' + serieA + '&da_admin=is.true&order=at.desc'); }
    catch (e) { adm = []; }
    ln.forEach(l => { l.vuoti = vuoti.filter(v => v.lineup_id === l.id); l.admin = adm.filter(a => a.team_id === l.team_id); });
    return ln;
  }
  // "Modificata dall'amministratore (Sebi) il mar 14 ott, 11:52: ↑ Rossi (posto 3) · ↓ Bianchi. Nota: «…»"
  const cambiTesto = ch => {
    if (!ch) return [];
    const out = [];
    (ch.entrati || []).forEach(x => out.push('↑ ' + x.nome + ' (posto ' + x.pos + ')'));
    (ch.usciti || []).forEach(x => out.push('↓ ' + x.nome));
    (ch.spostati || []).forEach(x => out.push('⇄ ' + x.nome + ' ' + x.da + '→' + x.a));
    if (ch.modulo) out.push('modulo ' + (ch.modulo.da || '—') + ' → ' + ch.modulo.a);
    return out;
  };
  function avvisoAdmin(l) {
    if (!l || !l.admin || !l.admin.length) return '';
    return `<div class="avv-admin" role="note">${l.admin.map(a => {
      const c = cambiTesto(a.changes);
      return `<p><b>✎ Modificata dall’amministratore${a.autore ? ' (' + esc(a.autore) + ')' : ''}</b> ${esc(quando(a.at))}${c.length ? ': ' + esc(c.join(' · ')) : ''}${a.nota ? `<span class="nota">«${esc(a.nota)}»</span>` : ''}</p>`;
    }).join('')}</div>`;
  }
  // "da rifare: Contini svincolato"
  const daRifare = l => 'da rifare: ' + l.vuoti.map(v => v.nome + (v.motivo === 'svincolato' ? ' svincolato' : v.motivo === 'ceduto' ? ' ceduto' : ' fuori rosa')).join(', ');
  // medie di Serie A di Fantacalcio.it (db/10_fantacalcio.sql); se le tabelle non ci sono, niente
  const fc = () => carica('fc', async () => {
    try {
      const meta = (await SB.select('fc_stats_meta', 'select=aggiornate_at,file,stagione,righe'))[0] || null;
      const righe = meta ? await tutte('fc_stats', 'select=nome,squadra,ruolo,pv,mv,fm,gf,gs,rp,rc,r_piu,r_meno,ass,amm,esp,au&order=id', true) : [];
      return { meta, righe };
    } catch (e) {
      return { meta: null, righe: [], manca: NON_CE(e) };
    }
  });

  // la giornata di lega in corso: quella della giornata di Serie A in cui si schiera
  function roundCorrente() {
    const r = S.md ? S.rounds.find(x => x.serie_a === S.md.id) : null;
    return r || S.rounds.find(x => !x.giocata) || ultima();
  }
  // "mer 16:00" se è di questa settimana, altrimenti "7 ott"
  const quandoBreve = ts => {
    if (!ts) return '';
    const d = new Date(ts);
    return Date.now() - d < 6 * 864e5 ? d.toLocaleString('it-IT', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
  };
  const quando = ts => ts ? new Date(ts).toLocaleString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

  // ------------------------------------------------- calcoli fatti in casa
  // Punti accumulati giornata per giornata (3 vittoria, 1 pareggio): serve al grafico.
  function andamento() {
    const per = new Map(S.teams.map(t => [t.id, []]));
    const tot = new Map(S.teams.map(t => [t.id, 0]));
    giocate().forEach(r => {
      S.matches.filter(m => m.round === r.id && m.gol_casa != null).forEach(m => {
        const a = m.gol_casa, b = m.gol_fuori;
        if (m.casa) tot.set(m.casa, nz(tot.get(m.casa)) + (a > b ? 3 : a === b ? 1 : 0));
        if (m.fuori) tot.set(m.fuori, nz(tot.get(m.fuori)) + (b > a ? 3 : a === b ? 1 : 0));
      });
      S.teams.forEach(t => per.get(t.id).push({ x: r.id, y: tot.get(t.id) }));
    });
    return per;
  }

  function partiteDi(teamId) {
    return S.matches.filter(m => m.casa === teamId || m.fuori === teamId);
  }

  // ------------------------------------------------------------- grafici
  // Una linea in evidenza (la squadra scelta) e le altre come sfondo grigio:
  // niente spaghetti di otto colori su uno schermo da telefono.
  function grafico(serie, opts) {
    opts = opts || {};
    const W = 360, H = opts.h || 190, ML = 24, MR = 64, MT = 12, MB = 22;
    const punti = [].concat.apply([], serie.map(s => s.punti));
    if (punti.length < 2) return '<p class="empty">Servono almeno due giornate per il grafico.</p>';
    const xs = punti.map(p => p.x), ys = punti.map(p => p.y);
    const x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    let y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    if (opts.dominio) { y0 = opts.dominio[0]; y1 = opts.dominio[1]; }
    if (opts.inverti) { const t = y0; y0 = y1; y1 = t; }
    if (y0 === y1) { y1 = y0 + 1; }
    const X = v => ML + (W - ML - MR) * (x1 === x0 ? 0.5 : (v - x0) / (x1 - x0));
    const Y = v => MT + (H - MT - MB) * (1 - (v - y0) / (y1 - y0));
    const path = s => s.punti.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join(' ');

    const griglia = [];
    const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
    const passo = opts.passo || passoBello(Math.max(1, hi - lo));
    for (let v = Math.ceil(lo / passo - 1e-9) * passo; v <= hi + 1e-9; v += passo) {
      griglia.push(`<line x1="${ML}" x2="${W - MR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1"/>` +
        `<text x="${ML - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${n1(v)}</text>`);
    }
    const assex = [];
    for (let v = x0; v <= x1; v++) {
      if (x1 - x0 > 9 && v % 2 === 0) continue;
      assex.push(`<text x="${X(v).toFixed(1)}" y="${H - 6}" text-anchor="middle">${v}</text>`);
    }
    const sfondo = serie.filter(s => !s.evidenzia).map(s =>
      `<path d="${path(s)}" fill="none" stroke="var(--chart-mute)" stroke-width="1.5" stroke-opacity=".38" stroke-linejoin="round"/>`).join('');
    const inEvidenza = serie.filter(s => s.evidenzia).sort((a, b) => (b.colore === 'mute') - (a.colore === 'mute'));
    const colore = s => (s.colore === 'b' ? 'var(--chart-b)' : s.colore === 'mute' ? 'var(--chart-mute)' : 'var(--chart-accent)');
    const usate = [];
    const top = inEvidenza.map(s => {
      const ult = s.punti[s.punti.length - 1];
      let y = Y(ult.y) + 4;
      while (usate.some(v => Math.abs(v - y) < 11)) y += 11;   // etichette che non si accavallano
      usate.push(y);
      // la linea di riferimento (media della lega) è grigia e senza punti
      const punti = s.colore === 'mute' ? '' : s.punti.map(p => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="4.5" fill="${colore(s)}" stroke="var(--surface)" stroke-width="2"/>`).join('');
      return `<path d="${path(s)}" fill="none" stroke="${colore(s)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` + punti +
        `<text class="lbl" x="${(X(ult.x) + 8).toFixed(1)}" y="${y.toFixed(1)}">${esc(s.et || bel(s.nome))}</text>`;
    }).join('');
    const legenda = inEvidenza.length > 1
      ? `<div class="legend">${inEvidenza.map(s => `<span class="${s.colore === 'b' ? 'b' : s.colore === 'mute' ? 'm' : ''}"><i></i>${esc(bel(s.nome))}</span>`).join('')}</div>`
      : '';
    const dati = JSON.stringify(inEvidenza.map(s => ({ n: bel(s.nome), p: s.punti.map(p => [p.x, p.y]) })));
    return `${legenda}<div class="chart-wrap" data-tip="${esc(dati)}">
      <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.alt || 'Andamento')}">
        ${griglia.join('')}${assex.join('')}${sfondo}${top}
      </svg><div class="tip" hidden></div></div>`;
  }

  // ---------------------------------------------------------------- pezzi
  const tile = (v, et, cls) => `<div class="tile ${cls || ''}"><b>${esc(v)}</b><span>${esc(et)}</span></div>`;

  function rigaPartita(m, opts) {
    const casa = m.casa ? teamName(m.casa) : (m.pos_casa ? m.pos_casa + 'º in classifica' : '—');
    const fuori = m.fuori ? teamName(m.fuori) : (m.pos_fuori ? m.pos_fuori + 'º in classifica' : '—');
    const g = m.gol_casa != null;
    const cls = !g ? '' : m.gol_casa > m.gol_fuori ? 'win-h' : m.gol_casa < m.gol_fuori ? 'win-a' : '';
    const pts = g && m.totale_casa != null ? `<span class="pts">${n1(m.totale_casa)} · ${n1(m.totale_fuori)}</span>` : '';
    const punteggio = g ? `${m.gol_casa}<span aria-hidden="true">–</span>${m.gol_fuori}` : (opts && opts.ora ? '—' : 'da giocare');
    const tocco = g ? 'data-match="' + m.round + ':' + m.slot + '"'
      : (m.casa && m.fuori && !(opts && opts.fisso) ? 'data-formazioni="' + m.round + ':' + m.slot + '"' : 'disabled');
    return `<button type="button" class="match ${cls}" ${tocco}>
      <span class="t">${esc(casa)}</span>
      <span class="ris"><span class="score">${punteggio}</span>${pts}</span>
      <span class="t a">${esc(fuori)}</span></button>`;
  }

  // ------------------------------------------------------------------ Home
  async function home() {
    const u = ultima();
    if (!u) {
      return `<div class="card"><h2>Ancora nessuna giornata</h2>
        <p class="muted">Quando l’amministratore carica il primo file di giornata, qui compaiono risultati, classifiche e statistiche.</p></div>`;
    }
    const camp = (await classifiche('campionato')).filter(r => r.round === u.id);
    const mia = S.team ? camp.find(r => r.team_id === S.team.id) : null;
    const mieP = S.team ? partiteDi(S.team.id) : [];
    const ultimaP = mieP.filter(m => m.round === u.id)[0];
    const prossima = mieP.filter(m => m.gol_casa == null)[0];
    const cdl = (await classifiche('coppa_lega')).filter(r => r.round === u.id);
    const cdlMia = S.team ? cdl.find(r => r.team_id === S.team.id) : null;

    const tiles = mia ? `<div class="tiles">
      ${tile(mia.pos + 'º', 'in campionato')}
      ${tile(n1(mia.valore), 'punti')}
      ${tile((mia.dati && mia.dati.gf) + '-' + (mia.dati && mia.dati.gs), 'gol fatti-subiti')}
      ${tile(cdlMia ? n1(cdlMia.dati && cdlMia.dati.media) : '—', 'media a giornata')}
    </div>` : '';

    const serie = andamento();
    const grafiche = S.teams.map(t => ({ nome: t.name, evidenzia: isMe(t.id), punti: serie.get(t.id) || [] }));
    // a giornata cominciata il riquadro verde mostra già la tua partita: niente «Prossima» e niente pulsante
    const dg = DIRETTA ? await diretta() : null, dl = dg && dg.avviata ? dg : null;

    return `<div class="stack">
      ${invitoSebot()}
      <div class="card">
        <div class="sec-h"><h2>${esc(S.team ? bel(S.team.name) : 'La lega')}</h2><span>${esc(u.label || 'Giornata ' + u.id)} · ${giocate().length}/20</span></div>
        ${tiles}
        ${ultimaP ? '<div>' + rigaPartita(ultimaP) + '</div>' : ''}
        ${prossima && !dl ? `<p class="small muted" style="margin:0">Prossima: <b>${esc(prossima.casa ? teamName(prossima.casa) : 'da definire')}</b> – <b>${esc(prossima.fuori ? teamName(prossima.fuori) : 'da definire')}</b> (giornata ${prossima.round}, ${prossima.round + 2}ª di Serie A)</p>` : ''}
        ${!dl && prossima && prossima.casa && prossima.fuori && simulabile(S.rounds.find(x => x.id === prossima.round))
          ? `<button type="button" class="btn sim-btn" data-sim="${prossima.round}:${prossima.slot}">Simula la tua partita</button>` : ''}
      </div>

      <div class="card">
        <div class="sec-h"><h3>Giornata ${u.id}</h3><span>${u.serie_a ? u.serie_a + 'ª di Serie A' : ''}</span></div>
        <div>${S.matches.filter(m => m.round === u.id).map(m => rigaPartita(m)).join('')}</div>
      </div>

      <div class="card">
        <div class="sec-h"><h3>Andamento</h3><span>punti accumulati</span></div>
        ${grafico(grafiche, { alt: 'Punti accumulati giornata per giornata' })}
        <p class="small muted" style="margin:0">In evidenza ${esc(S.team ? bel(S.team.name) : 'la tua squadra')}; in grigio le altre sette.</p>
      </div>

      <div class="card">
        <div class="sec-h"><h3>Classifica</h3><a class="linkish" href="#/classifiche">tutte le classifiche</a></div>
        ${tabellaCampionato(camp, true)}
      </div>
    </div>`;
  }

  // -------------------------------------------------------------- classifiche
  function tabellaCampionato(righe, breve) {
    if (!righe.length) return '<p class="empty">Ancora nessuna classifica.</p>';
    const th = breve ? ['', 'Squadra', 'P.ti', 'G', 'DR'] : ['', 'Squadra', 'P.ti', 'M.I.', 'G', 'V', 'N', 'P', 'GF', 'GS', 'DR'];
    return `<div class="scroll-x"><table class="tbl"><thead><tr>${th.map((h, i) => `<th class="${i < 2 ? 'l' : ''}">${h}</th>`).join('')}</tr></thead><tbody>
      ${righe.map(r => {
        const d = r.dati || {};
        const celle = breve
          ? [n1(r.valore), d.g, (d.dr > 0 ? '+' : '') + nz(d.dr)]
          : [n1(r.valore), (d.mi > 0 ? '+' : '') + nz(d.mi), d.g, d.v, d.n, d.p, d.gf, d.gs, (d.dr > 0 ? '+' : '') + nz(d.dr)];
        return `<tr class="${isMe(r.team_id) ? 'me' : ''}"><td class="pos">${r.pos}</td><td class="l nm">${esc(teamName(r.team_id))}</td>${celle.map(c => `<td>${esc(c == null ? '—' : c)}</td>`).join('')}</tr>`;
      }).join('')}
    </tbody></table></div>`;
  }

  function tabellaSemplice(righe, colonne) {
    if (!righe.length) return '<p class="empty">Ancora niente da mostrare.</p>';
    return `<div class="scroll-x"><table class="tbl"><thead><tr><th class="l"></th><th class="l">Squadra</th>${colonne.map(c => `<th>${esc(c.et)}</th>`).join('')}</tr></thead><tbody>
      ${righe.map(r => `<tr class="${isMe(r.team_id) ? 'me' : ''}"><td class="pos">${r.pos}</td><td class="l nm">${esc(teamName(r.team_id))}</td>
        ${colonne.map(c => `<td>${esc(c.val(r))}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`;
  }

  // le schede di Classifiche: le classifiche del regolamento, la Coppa e i playoff
  const CLASSIFICHE = [
    { id: 'campionato', et: 'Campionato', tipo: 'campionato' },
    { id: 'corretta', et: 'Corretta', tipo: 'super_corretta' },
    { id: 'coppa-di-lega', et: 'Coppa di Lega', tipo: 'coppa_lega' },
    { id: 'sfigometro', et: 'Sfigometro', tipo: 'sfigometro' },
    { id: 'gol-reali', et: 'Gol reali', tipo: 'gol_totali' },
    { id: 'coppa', et: 'Coppa', tipo: 'coppa' },
    { id: 'playoff', et: 'Playoff', tipo: null }
  ];

  async function sezioneClassifiche() {
    const u = ultima();
    const vecchia = { super_corretta: 'corretta', coppa_lega: 'coppa-di-lega', gol_totali: 'gol-reali' };
    let quale = S.sotto || vecchia[prefs().classifica] || prefs().classifica || 'campionato';
    if (!CLASSIFICHE.some(c => c.id === quale)) quale = 'campionato';
    if (S.sotto) { const p = prefs(); p.classifica = quale; setPrefs(p); }
    const testa = schede('classifiche', CLASSIFICHE.map(c => ({ id: c.id, et: c.et })), quale);
    if (quale === 'playoff') return `<div class="stack">${testa}${await vistaPlayoff()}</div>`;
    if (!u) return `<div class="stack">${testa}<div class="card"><p class="empty">Ancora nessuna giornata caricata.</p></div></div>`;
    const solo = async tipo => (await classifiche(tipo)).filter(r => r.round === u.id);
    let corpo = '', nota = '', dopo = '';
    if (quale === 'campionato') {
      corpo = tabellaCampionato(await solo('campionato'));
      nota = 'M.I. è la media inglese: punti in più o in meno rispetto a un pareggio a partita.';
      dopo = graficoPunti();
    } else if (quale === 'corretta') {
      const std = await solo('super_standard'), corr = await solo('super_corretta');
      const bonus = new Map(std.map(r => [r.team_id, r.dati || {}]));
      corpo = tabellaSemplice(corr, [
        { et: 'Punti', val: r => n1((bonus.get(r.team_id) || {}).punti) },
        { et: 'Bonus', val: r => n1((bonus.get(r.team_id) || {}).bonus) },
        { et: 'Totale', val: r => n1(r.valore) }
      ]);
      nota = 'Alla classifica del campionato si sommano i punti delle quattro classifiche della superclassifica (Coppa di Lega, sfigometro, gol reali totali e sfruttati).';
    } else if (quale === 'coppa') {
      const q = await solo('coppa');
      corpo = tabellaSemplice(q, [{ et: 'Punti', val: r => n1(r.valore) }]) +
        `<div class="sec-h" style="margin-top:6px"><h3>Accoppiamenti dei quarti</h3><span>gara unica in casa del meglio piazzato</span></div>` + accoppiamenti(q);
      nota = 'La classifica parallela somma campionato, Coppa di Lega, gol reali e crediti residui: determina gli accoppiamenti dei quarti (alla 23ª di Serie A). Semifinali A–B e C–D, poi la finale, in campo neutro o andata e ritorno a seconda di quante giornate liberano i playoff.';
      dopo = `<div class="card">
        <div class="sec-h"><h3>Supercoppa</h3><span>38ª di Serie A</span></div>
        <p class="small muted" style="margin:0">Finale fra il vincente del Campionato e il vincente della Coppa di Lega. Se i playoff liberano tre giornate si gioca anche la semifinale fra vincente della Coppa e vincente della Coppa di Lega.</p>
      </div>`;
    } else {
      const tipo = CLASSIFICHE.find(c => c.id === quale).tipo;
      const r = await solo(tipo);
      corpo = tabellaSemplice(r, [
        { et: 'Totale', val: x => n1((x.dati || {}).totale) },
        { et: 'Media', val: x => n1((x.dati || {}).media) },
        { et: 'Premio', val: x => n1((x.dati || {}).premio) },
        // i punti della superclassifica: media arrotondata più premio (il valore è il totale)
        { et: 'Punti', val: x => n1((x.dati || {}).definitivo != null ? x.dati.definitivo : x.valore) }
      ]);
      nota = tipo === 'sfigometro' ? 'Lo sfigometro somma i punteggi degli avversari: più sei in alto, più ti è andata storta.'
        : tipo === 'gol_totali' ? 'Gol realmente segnati dai giocatori in rosa, schierati o no.'
        : 'Somma dei punteggi di giornata, senza fattore campo e senza bonus del modulo avversario.';
    }
    return `<div class="stack">
      ${testa}
      <div class="card">
        <div class="sec-h"><h2>${esc(CLASSIFICHE.find(c => c.id === quale).et)}</h2><span>dopo la ${u.id}ª</span></div>
        ${corpo}
        <p class="small muted" style="margin:0">${esc(nota)}</p>
      </div>
      ${dopo}
    </div>`;
  }

  function graficoPunti() {
    const serie = andamento();
    const scelta = prefs().graficoSquadra || (S.team && S.team.id);
    const g = S.teams.map(t => ({ nome: t.name, evidenzia: t.id === scelta, punti: serie.get(t.id) || [] }));
    return `<div class="card">
      <div class="sec-h"><h3>Andamento</h3><span>punti accumulati</span></div>
      <div class="chips" id="serieChips">${S.teams.map(t => `<button type="button" class="chip" data-serie="${t.id}" aria-pressed="${t.id === scelta}">${esc(bel(t.name))}</button>`).join('')}</div>
      ${grafico(g, { alt: 'Punti accumulati giornata per giornata' })}
    </div>`;
  }

  function accoppiamenti(q) {
    if (q.length < 8) return '';
    const p = i => teamName((q[i - 1] || {}).team_id);
    const coppie = [['A', 1, 8], ['B', 4, 5], ['C', 2, 7], ['D', 3, 6]];
    return `<div style="margin-top:6px">${coppie.map(([l, a, b]) =>
      `<div class="match"><span class="t">${esc(p(a))}</span><span class="score">${l}</span><span class="t a">${esc(p(b))}</span></div>`).join('')}</div>`;
  }

  // ------------------------------------------------------------------ giornata
  // Schede dentro una sezione: link, così il tasto "indietro" del telefono funziona
  function schede(sez, voci, attiva, cls) {
    return `<nav class="chips schede ${cls || ''}" aria-label="Schede">${voci.map(v =>
      `<a class="chip" href="#/${sez}${v.id ? '/' + v.id : ''}" ${v.id === attiva ? 'aria-current="page"' : ''}>${esc(v.et)}</a>`).join('')}</nav>`;
  }

  async function sezioneGiornata() {
    const tab = S.sotto === 'formazioni' ? 'formazioni' : '';
    const u = ultima(), corr = roundCorrente();
    const base = tab ? (corr || u) : (u || corr);
    const dl = DIRETTA && !tab ? await diretta() : null;
    const live3 = dl && dl.avviata && corr && simulabile(corr);
    const sel = S.giornataScelta || (live3 ? corr.id : base ? base.id : 1);
    const r = S.rounds.find(x => x.id === sel) || { id: sel };
    const prec = S.rounds.filter(x => x.id < sel).pop();
    const succ = S.rounds.filter(x => x.id > sel)[0];
    const inCorso = corr && corr.id === sel && !r.giocata;
    const d3 = dl && dl.r.id === r.id ? dl : null;
    const corpo = tab ? await formazioniGiornata(r) : d3 && d3.vedi
      ? `<div>${d3.partite.slice().sort((a, b) => a.m.slot - b.m.slot).map(p => p.vedi ? rigaProiezione(p) : rigaAttesa(p)).join('')}</div>
         <p class="small muted" style="margin:0">${puntinoSe(d3)}Risultati simulati: ${d3.voti ? 'voti ufficiali (' + esc(fonteLive(d3)) + '), ' : ''}${d3.tuoi ? 'i tuoi voti, ' : ''}6 a chi resta. Tocca una partita per simularla. <a class="linkish" href="#/simula">Classifica se finisse così ›</a></p>`
      : d3 && d3.avviata ? `${partiteGiornata(r)}<p class="small muted" style="margin:0">Giornata in corso: scrivi i voti che pensi e guarda come finisce. <a class="linkish" href="#/simula">Simula ›</a></p>`
      : partiteGiornata(r);
    return `<div class="stack">
      ${schede('giornata', [{ id: '', et: 'Partite' }, { id: 'formazioni', et: 'Formazioni' }], tab, 'larghe')}
      <div class="card">
        <div class="sec-h">
          <h2>Giornata ${sel}</h2>
          <span>${r.serie_a ? r.serie_a + 'ª di Serie A' : ''}${r.fase === 'orologio' ? ' · fase a orologio' : ''}${inCorso ? ' · in corso' : ''}</span>
        </div>
        <div class="chips passo">
          <button type="button" class="chip" data-gio="${prec ? prec.id : ''}" ${prec ? '' : 'disabled'}>‹ precedente</button>
          <button type="button" class="chip" data-gio="${succ ? succ.id : ''}" ${succ ? '' : 'disabled'}>successiva ›</button>
        </div>
        ${corpo}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Tutte le giornate</h3><span>20 giornate</span></div>
        <div class="chips">${S.rounds.map(x => `<button type="button" class="chip" data-gio="${x.id}" aria-pressed="${x.id === sel}">${x.id}${x.giocata ? '' : '·'}</button>`).join('')}</div>
        <p class="small muted" style="margin:0">1–14 stagione regolare, 15–20 fase a orologio. Il puntino segna le giornate non ancora giocate.</p>
      </div>
    </div>`;
  }

  function partiteGiornata(r) {
    const ms = S.matches.filter(m => m.round === r.id);
    if (!ms.length) return '<p class="empty">Nessuna partita.</p>';
    return `<div>${ms.map(m => rigaPartita(m)).join('')}</div>
      <p class="small muted" style="margin:0">${r.giocata ? 'Tocca una partita per il tabellino con voti, subentri e marcatori.'
        : simulabile(r) ? 'Tocca una partita per le formazioni salvate in Schiera e per simulare il risultato.' : 'Tocca una partita per le formazioni salvate in Schiera.'}</p>`;
  }

  // l'ordine delle squadre: la tua e il tuo avversario per primi, poi le coppie delle altre partite
  function ordineSquadre(round) {
    const ms = S.matches.filter(m => m.round === round);
    const ids = [];
    const metti = id => { if (id && !ids.includes(id)) ids.push(id); };
    if (S.team) {
      const mia = ms.find(m => m.casa === S.team.id || m.fuori === S.team.id);
      metti(S.team.id);
      if (mia) metti(mia.casa === S.team.id ? mia.fuori : mia.casa);
    }
    ms.forEach(m => { metti(m.casa); metti(m.fuori); });
    S.teams.forEach(t => metti(t.id));
    return ids;
  }

  // una formazione salvata in Schiera: titolari, panchina, panchina extra
  function elencoSalvata(l) {
    const slots = (l.lineup_slots || []).slice().sort((a, b) => a.pos - b.pos);
    const riga = x => {
      const p = x.players || {};
      return `<div class="prow fr"><span class="num">${x.pos}</span><span class="badge" data-r="${esc(p.role || '')}">${esc(p.role || '·')}</span>
        <span class="who"><b>${esc(p.name || '—')}</b>${p.club ? `<span>${esc(p.club)}</span>` : ''}</span><span class="val"></span></div>`;
    };
    const gruppo = (et, a, b) => {
      const g = slots.filter(x => x.pos >= a && x.pos <= b);
      return g.length ? `<div class="group-h">${et}</div><div class="plist">${g.map(riga).join('')}</div>` : '';
    };
    return gruppo('Titolari', 1, 11) + gruppo('Panchina', 12, 18) + gruppo('Panchina extra', 19, 22);
  }

  // una formazione di una giornata giocata: chi era schierato, con il fantavoto, e chi è entrato
  function elencoGiocata(t) {
    const entrati = new Set((t.formazione || []).filter(x => x.giocato).map(x => x.nome));
    const sch = (t.schierati || []).slice().sort((a, b) => a.pos - b.pos);
    if (!sch.length) {
      return `<div class="plist">${(t.formazione || []).map(x => `<div class="prow fr"><span class="num">${x.pos}</span><span class="badge" data-r="${esc(x.ruolo)}">${esc(x.ruolo)}</span>
        <span class="who"><b>${esc(x.nome)}</b></span>
        <span class="val"><b>${x.giocato ? n1(x.fantavoto) : '—'}</b></span></div>`).join('')}</div>`;
    }
    const riga = x => {
      const dentro = entrati.has(x.nome);
      const nota = x.pos <= 11 ? (dentro ? '' : 'non entrato') : (dentro ? 'entrato' : '');
      return `<div class="prow fr ${dentro ? '' : 'fuori'}"><span class="num">${x.pos}</span><span class="badge" data-r="${esc(x.ruolo)}">${esc(x.ruolo)}</span>
        <span class="who"><b>${esc(x.nome)}</b>${nota ? `<span>${nota}</span>` : ''}</span>
        <span class="val"><b>${x.fantavoto != null && (x.voto || x.fantavoto) ? n1(x.fantavoto) : 's.v.'}</b>${x.voto ? `<span>voto ${n1(x.voto)}</span>` : ''}</span></div>`;
    };
    const gruppo = (et, a, b) => {
      const g = sch.filter(x => x.pos >= a && x.pos <= b);
      return g.length ? `<div class="group-h">${et}</div><div class="plist">${g.map(riga).join('')}</div>` : '';
    };
    return gruppo('Titolari', 1, 11) + gruppo('Panchina', 12, 18) + gruppo('Panchina extra', 19, 22);
  }

  // Giornata → Formazioni: in cima si sceglie la squadra, sotto c'è la sua formazione.
  // Le formazioni sono già tutte nella pagina: cambiare squadra è immediato.
  async function formazioniGiornata(r) {
    const ids = ordineSquadre(r.id);
    const rt = r.giocata ? await tabellini(r.id) : [];
    const ln = (!r.giocata || !rt.length) ? await salvate(r.serie_a) : [];
    const scelta = ids.includes(S.formScelta) ? S.formScelta : ids[0];
    const di = id => ({ t: rt.find(x => x.team_id === id), l: ln.find(x => x.team_id === id) });
    const chip = id => {
      const { t, l } = di(id);
      const [stato, cls] = t ? [n1(t.punteggio) + ' pt', ''] : l && l.vuoti && l.vuoti.length ? ['da rifare', 'warn']
        : l && l.admin && l.admin.length ? ['admin', 'adm']
        : l ? ['salvata', 'ok'] : [r.giocata ? '—' : 'non ancora', 'no'];
      return `<button type="button" class="chip" data-form-sq="${esc(id)}" aria-pressed="${id === scelta}" title="${esc(teamName(id))}"><b>${esc(teamName(id))}</b><span class="${cls}">${esc(stato)}</span></button>`;
    };
    const pannello = id => {
      const { t, l } = di(id);
      const m = S.matches.find(x => x.round === r.id && (x.casa === id || x.fuori === id));
      const avv = m && (m.casa === id ? m.fuori : m.casa);
      const tocco = avv ? (m.gol_casa != null ? `data-match="${m.round}:${m.slot}"` : `data-formazioni="${m.round}:${m.slot}"`) : '';
      const sotto = t ? `${t.modulo || ''} · ${n1(t.punteggio)} punti`
        : l && l.vuoti && l.vuoti.length ? `${l.module || ''} · ${daRifare(l)}`
        : l ? `${l.module || ''} · salvata ${quandoBreve(l.updated_at)}`
        : r.giocata ? 'nessuna formazione' : 'non ancora schierata';
      const corpo = t ? elencoGiocata(t) : l ? elencoSalvata(l)
        : `<p class="empty">${r.giocata ? 'Per questa giornata non c’è la formazione.' : 'Non ha ancora salvato la formazione.'}</p>`;
      // l'amministratore può modificare la formazione delle altre squadre (giornata in corso)
      const modifica = isAdmin() && !t && S.md && r.serie_a === S.md.id && !(S.team && S.team.id === id)
        ? `<button type="button" class="btn btn-ghost adm-mod" data-adm-form="${esc(id)}">✎ Modifica come amministratore</button>` : '';
      return `<div class="form-pan" data-pan="${esc(id)}"${id === scelta ? '' : ' hidden'}>
        <div class="form-testa"><div><h3>${esc(teamName(id))}</h3><span>${esc(sotto)}</span></div>
          ${tocco ? `<button type="button" class="contro" ${tocco}>contro <b>${esc(teamName(avv))}</b> ›</button>` : ''}</div>
        ${avvisoAdmin(l)}${corpo}${modifica}</div>`;
    };
    const salvateN = ln.length;
    const nota = rt.length ? 'Le formazioni come risultano dal file di giornata: fantavoto, chi è entrato e chi no.'
      : r.giocata ? 'Per questa giornata il file non è stato caricato: qui ci sono le formazioni salvate in Schiera.'
      : `Le formazioni salvate in Schiera: ${salvateN} su ${S.teams.length}. Si vedono tutte, sempre. Ogni giocatore si blocca 30 minuti prima della sua partita; alla scadenza (domenica 12.00, mercoledì 20.00) si blocca tutto. Le modifiche dell’amministratore sono segnate con ✎.`;
    const admin = isAdmin() && r.serie_a
      ? `<button type="button" class="btn" data-tutte="${r.serie_a}">Scarica tutte in un file .xls</button>` : '';
    return `<div class="chips sq-sel" role="group" aria-label="Squadra" style="--col:${Math.min(ids.length, 8)}">${ids.map(chip).join('')}</div>
      ${ids.map(pannello).join('')}
      <p class="small muted" style="margin:0">${esc(nota)}</p>${admin}`;
  }

  // cambio squadra in Formazioni senza ricaricare niente
  function mostraFormazione(id) {
    S.formScelta = id;
    document.querySelectorAll('[data-form-sq]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.formSq === id)));
    document.querySelectorAll('.form-pan').forEach(p => { p.hidden = p.dataset.pan !== id; });
  }

  // ---- una partita, le due squadre affiancate: casa a sinistra, fuori a destra (a specchio)
  // intestazione: le due squadre ai lati, il risultato in mezzo; resta in vista mentre si scorre
  function tabellone(m, sotto, info) {
    const g = m.gol_casa != null;
    const perde = lato => g && (lato === 'sx' ? m.gol_casa < m.gol_fuori : m.gol_fuori < m.gol_casa) ? ' perde' : '';
    const sq = (id, lato, s) => `<div class="sq ${lato}${perde(lato)}"><b>${esc(teamName(id))}</b>${[].concat(s || []).filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('')}</div>`;
    return `<div class="sheet-h duo"><p>${esc(info)}</p>
      <div class="tabellone">${sq(m.casa, 'sx', sotto[0])}
        <div class="ris${g ? '' : ' da'}">${g ? `${m.gol_casa}<span aria-hidden="true">–</span>${m.gol_fuori}` : 'vs'}</div>
        ${sq(m.fuori, 'dx', sotto[1])}</div></div>`;
  }

  // le due colonne riga per riga, così titolari e panchine restano allineati.
  // gruppi = [{ et, sx: [celle], dx: [celle], testo }]; le celle vuote non contano
  function duello(gruppi) {
    return `<div class="duello">${gruppi.map(gr => {
      const sx = gr.sx.filter(Boolean), dx = gr.dx.filter(Boolean);
      const n = Math.max(sx.length, dx.length);
      if (!n) return '';
      let h = gr.et ? `<div class="group-h">${esc(gr.et)}</div>` : '';
      for (let i = 0; i < n; i++) {
        const c = (lato, v) => `<div class="dc ${lato}${i ? '' : ' primo'}${gr.testo ? ' testo' : ''}">${v || ''}</div>`;
        h += c('sx', sx[i]) + c('dx', dx[i]);
      }
      return h;
    }).join('')}</div>`;
  }

  const cellaGiocatore = (ruolo, nome, sotto, val) => `<span class="badge" data-r="${esc(ruolo || '')}">${esc(ruolo || '·')}</span>
    <span class="who"><b>${esc(nome || '—')}</b>${sotto ? `<span>${esc(sotto)}</span>` : ''}</span>${val ? `<span class="val">${val}</span>` : ''}`;

  // la partita di una giornata non ancora giocata: le due formazioni salvate
  async function apriFormazioni(round, slot) {
    const m = S.matches.find(x => x.round === round && x.slot === slot);
    const r = S.rounds.find(x => x.id === round);
    if (!m || !r) return;
    const ln = await salvate(r.serie_a);
    const la = ln.find(x => x.team_id === m.casa), lb = ln.find(x => x.team_id === m.fuori);
    const sotto = l => !l ? ['non ancora schierata'] : l.vuoti && l.vuoti.length ? [l.module, daRifare(l)]
      : [l.module, 'salvata ' + quandoBreve(l.updated_at), l.admin && l.admin.length ? '✎ modificata dall’amministratore ' + quandoBreve(l.admin[0].at) : ''];
    const celle = (l, a, b) => {
      if (!l) return a === 1 ? ['<p class="empty">Ancora nessuna formazione salvata.</p>'] : [];
      return (l.lineup_slots || []).filter(x => x.pos >= a && x.pos <= b).sort((x, y) => x.pos - y.pos)
        .map(x => { const p = x.players || {}; return cellaGiocatore(p.role, p.name, p.club); });
    };
    const gruppi = [['Titolari', 1, 11], ['Panchina', 12, 18], ['Panchina extra', 19, 22]]
      .map(([et, a, b]) => ({ et, sx: celle(la, a, b), dx: celle(lb, a, b) }));
    const vuote = !la && !lb;
    const puoi = simulabile(r);
    const el = sheet(`${tabellone(m, [sotto(la), sotto(lb)], `Giornata ${round}${r.serie_a ? ' · ' + r.serie_a + 'ª di Serie A' : ''} · formazioni salvate`)}
      <div class="sheet-b duo">${vuote ? '<p class="empty">Nessuna delle due ha ancora salvato la formazione.</p>' : duello(gruppi)}</div>
      <div class="sheet-f"><button type="button" class="btn ${puoi ? 'btn-ghost' : 'btn-primary'}" data-act="close">Chiudi</button>${puoi
        ? `<button type="button" class="btn btn-primary" data-sim="${round}:${slot}">Simula</button>` : ''}</div>`);
    el.addEventListener('click', ev => {
      const b = ev.target.closest('[data-sim]');
      if (b) { const [x, y] = b.dataset.sim.split(':').map(Number); apriSimula(x, y); }
    });
  }

  // ------------------------------------------------------------------ simulazione
  // Durante la giornata in corso, per ogni partita: le due formazioni salvate con i
  // voti ufficiali che l'amministratore carica dall'Excel di Fantacalcio.it
  // (db/14_voti_live.sql), quelli scritti da chi simula e il 6 politico per tutti gli
  // altri. Il calcolo (sostituzioni, fattore campo, bonus modulo, gol) è in simula.js.
  // I voti scritti sono legati all'account: stanno nel database (db/16_simula_voti.sql:
  // privati, ognuno legge e scrive solo i suoi) e in una copia nel browser, così il
  // calcolo resta immediato e, se il database non risponde, non si perde niente.
  const simulabile = r => !!(r && !r.giocata && S.md && r.serie_a === S.md.id && window.Simula);
  const SIM_V1 = 'ilsolitoculo:simula:v1';
  const simChiave = () => 'ilsolitoculo:simula:v2:' + (S.uid || 'anonimo');
  function simLocale() {
    let x = null;
    try { x = JSON.parse(localStorage.getItem(simChiave())); } catch (e) { x = null; }
    if (!x && S.uid) {
      // i voti scritti prima che finissero sull'account: li prende chi entra per primo
      // da questo browser e al primo collegamento li carica nel database
      try {
        const v = JSON.parse(localStorage.getItem(SIM_V1));
        if (v && v.voti) {
          x = Object.assign({ campo: {} }, v, { t: Date.now(), sporco: true });
          localStorage.setItem(simChiave(), JSON.stringify(x));
        }
        localStorage.removeItem(SIM_V1);
      } catch (e) { /* ok */ }
    }
    return x;
  }
  function simMemoria(md) {
    const x = simLocale();
    return x && x.md === md && x.voti ? Object.assign({ campo: {} }, x) : { md, voti: {}, campo: {} };
  }
  const simScrivi = x => { try { localStorage.setItem(simChiave(), JSON.stringify(x)); } catch (e) { /* ok */ } };
  // ogni modifica: subito nel browser, nel database dopo un attimo (si scrive un voto
  // dopo l'altro: una sola chiamata alla fine)
  let tSimDb = 0;
  function simSalva(x) {
    const vecchio = simLocale();
    const base = vecchio && vecchio.md === x.md ? vecchio.base || null : null;
    simScrivi({ md: x.md, voti: x.voti || {}, campo: x.campo || {}, t: Date.now(), sporco: true, base });
    clearTimeout(tSimDb);
    tSimDb = setTimeout(simInvia, 800);
  }
  async function simInvia() {
    clearTimeout(tSimDb);
    const x = simLocale();
    if (!x || !x.sporco || S.simDb === false || !window.SB || !SB.session()) return;
    try {
      const at = await SB.rpc('salva_sim_voti', { p_matchday: x.md, p_dati: { voti: x.voti, campo: x.campo } });
      const y = simLocale();
      // se nel frattempo si è scritto altro resta da mandare: parte col prossimo giro
      if (y && y.md === x.md) simScrivi(Object.assign(y, { base: at, sporco: y.t !== x.t }));
      S.simDb = true;
    } catch (e) {
      if (NON_CE(e)) S.simDb = false; // db/16 non ancora eseguito: si resta nel browser
    }
  }
  // all'apertura (e quando si torna sulla pagina): vince la versione più recente tra
  // quella nel database, magari scritta da un altro dispositivo, e quella nel browser
  let simLetto = { md: 0, u: '', at: 0, p: null };
  function caricaSimMem(md, forza) {
    if (S.simDb === false || !window.SB || !SB.session()) return Promise.resolve(false);
    if (!forza && simLetto.md === md && simLetto.u === S.uid && Date.now() - simLetto.at < 15000) return simLetto.p;
    const p = (async () => {
      let riga;
      try { riga = (await SB.select('sim_voti', 'select=dati,updated_at&matchday=eq.' + md))[0] || null; }
      catch (e) { if (NON_CE(e)) S.simDb = false; return false; }
      S.simDb = true;
      const loc = simLocale(), mio = loc && loc.md === md ? loc : null;
      const rt = riga ? Date.parse(riga.updated_at) : 0;
      const cambiataAltrove = riga && (!mio || !mio.base || rt > Date.parse(mio.base));
      if (mio && mio.sporco && (!cambiataAltrove || (mio.t || 0) >= rt)) { await simInvia(); return false; }
      if (!riga) { if (mio && Object.keys(mio.voti || {}).length + Object.keys(mio.campo || {}).length) { simSalva(mio); await simInvia(); } return false; }
      if (!cambiataAltrove) return false;
      const d = riga.dati || {};
      simScrivi({ md, voti: d.voti || {}, campo: d.campo || {}, t: rt, sporco: false, base: riga.updated_at });
      return true;
    })();
    simLetto = { md, u: S.uid, at: Date.now(), p };
    return p;
  }
  const dettoSim = () => S.simDb
    ? 'I tuoi voti si salvano sul tuo account: li ritrovi su ogni telefono o computer con cui entri, e nessun altro li vede.'
    : 'I tuoi voti restano solo su questo dispositivo e nessun altro li vede.'
      + (S.simDb === false && isAdmin() ? ' Per salvarli sull’account di ognuno esegui db/16_simula_voti.sql nel SQL Editor di Supabase.' : '');
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') { simInvia(); return; }
    // con la simulazione di una partita aperta non si tocca niente: la si chiude e riapre
    const d = S.cache && S.cache.diretta;
    if (!d || $('#layer .sim')) return;
    if (await caricaSimMem(d.r.serie_a, true)) ridisegnaVista();
  });

  // i voti provvisori della giornata: sempre freschi (l'amministratore li ricarica durante il turno)
  async function votiLive(md) {
    try {
      const meta = (await SB.select('voti_live_meta', 'select=matchday,caricati_at,file,squadre,righe&matchday=eq.' + md))[0] || null;
      const righe = meta ? await SB.select('voti_live', 'select=player_id,voto,ufficio,fantavoto,gol,assist,amm,esp,gol_subiti,rig_parati,rig_sbagliati,autogol&matchday=eq.' + md) : [];
      return { meta, righe };
    } catch (e) {
      return { meta: null, righe: [], manca: NON_CE(e) };
    }
  }

  // "voto 7 · gol · amm."
  function dettaglioVoto(v) {
    const x = [];
    if (v.voto != null) x.push('voto ' + n1(v.voto));
    const k = (n, uno, piu) => { n = +n || 0; if (n === 1) x.push(uno); else if (n > 1) x.push(n + ' ' + piu); };
    k(v.gol, 'gol', 'gol'); k(v.assist, 'assist', 'assist'); k(v.gol_subiti, '1 subito', 'subiti');
    k(v.rig_parati, 'rig. parato', 'rig. parati'); k(v.rig_sbagliati, 'rig. sbagliato', 'rig. sbagliati');
    k(v.autogol, 'autogol', 'autogol'); k(v.amm, 'amm.', 'amm.'); k(v.esp, 'esp.', 'esp.');
    return x.join(' · ');
  }

  // da dove viene il voto: ufficiale, scritto da chi simula, o 6 politico
  function votoSim(id, club, sim) {
    const u = sim.uff.get(id);
    if (u) return u.fantavoto != null
      ? { tipo: 'uff', fv: +u.fantavoto, testo: 'ufficiale · ' + dettaglioVoto(u) }
      : { tipo: 'uff-sv', fv: null, testo: u.ufficio ? 'ufficiale · senza voto (6*)' : 'ufficiale · senza voto' };
    if (club && sim.giocate.has(window.Fantacalcio.chiave(club))) return { tipo: 'uff-sv', fv: null, testo: 'ufficiale · non ha giocato' };
    const m = sim.mem.voti[id];
    if (m === 'sv') return { tipo: 'tuo-sv', fv: null, testo: 'tuo · non gioca' };
    if (m != null && m !== '' && isFinite(+m)) return { tipo: 'tuo', fv: +m, testo: 'voto tuo' };
    return { tipo: 'pol', fv: 6, testo: '6 politico' };
  }

  // la formazione per il calcolo: [{ pos, ruolo, fantavoto }]; un posto rimasto vuoto
  // (giocatore svincolato) è un titolare senza voto del suo ruolo
  function slotsSim(l, sim) {
    if (!l) return [];
    const out = (l.lineup_slots || []).map(x => {
      const p = x.players || {};
      return { pos: x.pos, ruolo: p.role, fantavoto: votoSim(x.player_id, p.club, sim).fv };
    });
    (l.vuoti || []).forEach(v => { if (v.ruolo && !out.some(x => x.pos === v.pos)) out.push({ pos: v.pos, ruolo: v.ruolo, fantavoto: null }); });
    return out;
  }

  const campoSim = sim => sim.mem.campo[sim.m.round + ':' + sim.m.slot] !== false;
  const calcolaSim = sim => window.Simula.partita(
    { slots: slotsSim(sim.la, sim), modulo: sim.la && sim.la.module },
    { slots: slotsSim(sim.lb, sim), modulo: sim.lb && sim.lb.module },
    { fattoreCampo: campoSim(sim) });

  function rigaSim(x, sim, lato) {
    const p = x.players || {};
    const v = votoSim(x.player_id, p.club, sim);
    const mem = sim.mem.voti[x.player_id];
    const uff = v.tipo === 'uff' || v.tipo === 'uff-sv';
    const ctl = uff ? `<b class="uff">${v.fv != null ? n1(v.fv) : 's.v.'}</b>`
      : `<input type="text" inputmode="decimal" autocomplete="off" enterkeyhint="next" data-sim-fv="${esc(x.player_id)}"
          value="${mem != null && mem !== 'sv' ? esc(String(mem).replace('.', ',')) : ''}" placeholder="6"
          aria-label="Fantavoto di ${esc(p.name || '')}"${v.tipo === 'tuo-sv' ? ' disabled' : ''}>
        <button type="button" class="sv" data-sim-sv="${esc(x.player_id)}" aria-pressed="${v.tipo === 'tuo-sv'}" title="Non gioca: senza voto">s.v.</button>`;
    return `<div class="sim-r" data-tipo="${v.tipo}" data-lato="${lato}" data-pos="${x.pos}">
      <span class="num">${x.pos}</span><span class="badge" data-r="${esc(p.role || '')}">${esc(p.role || '·')}</span>
      <span class="who"><b>${esc(p.name || '—')}</b><span>${p.club ? esc(p.club) + ' · ' : ''}<i data-sim-stato>${esc(v.testo)}</i></span><em data-sim-mark hidden></em></span>
      <span class="ctl">${ctl}</span></div>`;
  }

  function pannelloSim(l, sim, lato) {
    if (!l) return `<p class="empty">Non ha ancora salvato la formazione: nel calcolo conta come una squadra senza giocatori.</p>`;
    const vuoti = (l.vuoti || []).map(v => `<div class="sim-r" data-tipo="vuoto" data-lato="${lato}" data-pos="${v.pos}">
      <span class="num">${v.pos}</span><span class="badge" data-r="${esc(v.ruolo || '')}">${esc(v.ruolo || '·')}</span>
      <span class="who"><b>${esc(v.nome || 'posto vuoto')}</b><span>posto vuoto · ${esc(v.motivo || 'fuori rosa')}</span><em data-sim-mark hidden></em></span>
      <span class="ctl"><b class="uff">s.v.</b></span></div>`);
    const tutte = (l.lineup_slots || []).slice().sort((a, b) => a.pos - b.pos);
    const gruppo = (et, a, b) => {
      const g = tutte.filter(x => x.pos >= a && x.pos <= b).map(x => ({ pos: x.pos, h: rigaSim(x, sim, lato) }))
        .concat((l.vuoti || []).map((v, i) => ({ pos: v.pos, h: vuoti[i] })).filter(x => x.pos >= a && x.pos <= b))
        .sort((x, y) => x.pos - y.pos);
      return g.length ? `<div class="group-h">${et}</div><div class="plist">${g.map(x => x.h).join('')}</div>` : '';
    };
    return `<p class="small muted sim-mod">${esc(l.module || '')}${l.module ? ' · bonus all’avversario ' + segno(window.Simula.bonusModulo(l.module)) : ''}</p>`
      + gruppo('Titolari', 1, 11) + gruppo('Panchina', 12, 18) + gruppo('Panchina extra', 19, 22);
  }
  const segno = v => (v > 0 ? '+' : v < 0 ? '−' : '') + n1(Math.abs(v));

  async function apriSimula(round, slot, opz) {
    const m = S.matches.find(x => x.round === round && x.slot === slot);
    const r = S.rounds.find(x => x.id === round);
    if (!m || !r || !m.casa || !m.fuori) return;
    if (!simulabile(r)) { notice('La simulazione c’è solo per le partite della giornata in corso.'); return; }
    const [ln, vl] = await Promise.all([salvate(r.serie_a), votiLive(r.serie_a), caricaSimMem(r.serie_a)]);
    const K = window.Fantacalcio.chiave;
    const mia = S.team && (m.casa === S.team.id || m.fuori === S.team.id);
    const sim = S.sim = {
      m, r, la: ln.find(x => x.team_id === m.casa) || null, lb: ln.find(x => x.team_id === m.fuori) || null, vl,
      uff: new Map(vl.righe.map(x => [x.player_id, x])), giocate: new Set(((vl.meta && vl.meta.squadre) || []).map(K)),
      mem: simMemoria(r.serie_a), calcolato: false,
      // si parte dall'avversario: è la formazione che si vuole guardare (o dal giocatore toccato)
      lato: opz && opz.lato ? opz.lato : mia && m.casa === S.team.id ? 'fuori' : 'casa'
    };
    const fonte = vl.meta
      ? `Voti ufficiali caricati ${esc(quando(vl.meta.caricati_at))}: ${(vl.meta.squadre || []).length} squadre di Serie A hanno già giocato. Fonte: <a href="https://www.fantacalcio.it/voti-fantacalcio-serie-a" target="_blank" rel="noopener">Fantacalcio.it</a>.`
      : vl.manca ? (isAdmin() ? 'Per i voti ufficiali esegui db/14_voti_live.sql nel SQL Editor di Supabase, poi caricali dal menu.' : 'Per ora solo voti scritti da te.')
      : isAdmin() ? 'Nessun voto ufficiale: caricali dal menu, «Carica i voti della giornata».' : 'Nessun voto ufficiale ancora: l’amministratore li carica durante la giornata.';
    const sq = (id, lato, l) => `<div class="sq ${lato}"><b>${esc(teamName(id))}</b><span>${esc(l ? l.module || '' : 'non schierata')}</span><span data-sim-tot="${lato === 'sx' ? 'casa' : 'fuori'}"></span></div>`;
    const chip = (lato, id) => `<button type="button" class="chip" data-sim-lato="${lato}" aria-pressed="${sim.lato === lato}"><b>${esc(teamName(id))}</b><span>${lato === 'casa' ? 'in casa' : 'fuori casa'}</span></button>`;
    const el = sheet(`<div class="sheet-h duo"><p>Giornata ${round} · ${r.serie_a}ª di Serie A · simulazione</p>
        <div class="tabellone">${sq(m.casa, 'sx', sim.la)}<div class="ris da" data-sim-ris>vs</div>${sq(m.fuori, 'dx', sim.lb)}</div></div>
      <div class="sheet-b sim">
        <div data-sim-esito hidden></div>
        <label class="sim-campo"><input type="checkbox" data-sim-campo ${campoSim(sim) ? 'checked' : ''}>
          <span><b>Fattore campo</b><span>+2 a ${esc(teamName(m.casa))}, che gioca in casa</span></span></label>
        <div class="chips sq-sel" role="group" aria-label="Squadra" style="--col:2;grid-template-columns:repeat(2,minmax(0,1fr))">${chip('casa', m.casa)}${chip('fuori', m.fuori)}</div>
        <div class="sim-pan" data-sim-pan="casa"${sim.lato === 'casa' ? '' : ' hidden'}>${pannelloSim(sim.la, sim, 'casa')}</div>
        <div class="sim-pan" data-sim-pan="fuori"${sim.lato === 'fuori' ? '' : ' hidden'}>${pannelloSim(sim.lb, sim, 'fuori')}</div>
        <p class="small muted" style="margin:10px 0 0">Scrivi il fantavoto di chi deve ancora giocare (voto più bonus e malus), oppure «s.v.» se non gioca. Chi lasci vuoto prende il 6 politico. I voti ufficiali non si cambiano. ${DIRETTA ? 'Quello che scrivi conta anche in Simula, in Giornata, in La sfida e nel riquadro della Home. ' : ''}${dettoSim()}</p>
        <p class="small muted" style="margin:6px 0 0">${fonte}</p>
      </div>
      <div class="sheet-f"><button type="button" class="btn btn-ghost" data-act="close">Chiudi</button><button type="button" class="btn btn-ghost" data-sim-azzera>Azzera</button><button type="button" class="btn btn-primary" data-sim-go>Simula punteggio</button></div>`);
    el.addEventListener('click', ev => {
      const t = ev.target;
      const lt = t.closest('[data-sim-lato]');
      if (lt) {
        sim.lato = lt.dataset.simLato;
        el.querySelectorAll('[data-sim-lato]').forEach(b => b.setAttribute('aria-pressed', String(b === lt)));
        el.querySelectorAll('[data-sim-pan]').forEach(p => { p.hidden = p.dataset.simPan !== sim.lato; });
        return;
      }
      const sv = t.closest('[data-sim-sv]');
      if (sv) {
        const id = sv.dataset.simSv;
        if (sim.mem.voti[id] === 'sv') delete sim.mem.voti[id]; else sim.mem.voti[id] = 'sv';
        const inp = el.querySelector(`[data-sim-fv="${id}"]`);
        if (inp) { inp.disabled = sim.mem.voti[id] === 'sv'; if (inp.disabled) inp.value = ''; inp.removeAttribute('aria-invalid'); }
        cambiatoSim(el, id);
        return;
      }
      if (t.closest('[data-sim-go]')) {
        sim.calcolato = true;
        mostraEsitoSim(el);
        const e = el.querySelector('[data-sim-esito]');
        if (e && e.scrollIntoView) e.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (t.closest('[data-sim-azzera]')) {
        const ids = [sim.la, sim.lb].filter(Boolean).reduce((a, l) => a.concat((l.lineup_slots || []).map(x => x.player_id)), []);
        ids.forEach(id => { delete sim.mem.voti[id]; });
        delete sim.mem.campo[m.round + ':' + m.slot];
        simSalva(sim.mem);
        el.querySelectorAll('[data-sim-fv]').forEach(i => { i.value = ''; i.disabled = false; i.removeAttribute('aria-invalid'); cambiatoSim(el, i.dataset.simFv, true); });
        el.querySelectorAll('[data-sim-sv]').forEach(b => b.setAttribute('aria-pressed', 'false'));
        const c = el.querySelector('[data-sim-campo]'); if (c) c.checked = true;
        direttaCambiata();
        mostraEsitoSim(el);
        toast('Voti tuoi azzerati');
      }
    });
    el.addEventListener('input', ev => {
      const i = ev.target.closest('[data-sim-fv]');
      if (!i) return;
      const id = i.dataset.simFv, t = i.value.trim().replace(',', '.');
      const v = +t;
      if (t === '') { delete sim.mem.voti[id]; i.removeAttribute('aria-invalid'); }
      else if (/^-?\d+(\.\d+)?$/.test(t) && v >= -10 && v <= 40) { sim.mem.voti[id] = v; i.removeAttribute('aria-invalid'); }
      else { i.setAttribute('aria-invalid', 'true'); return; }
      cambiatoSim(el, id);
    });
    el.addEventListener('change', ev => {
      const c = ev.target.closest('[data-sim-campo]');
      if (!c) return;
      if (c.checked) delete sim.mem.campo[m.round + ':' + m.slot]; else sim.mem.campo[m.round + ':' + m.slot] = false;
      simSalva(sim.mem);
      direttaCambiata();
      mostraEsitoSim(el);
    });
    mostraEsitoSim(el);
    // aperta da La sfida: la riga del giocatore toccato, pronta per il voto
    if (opz && opz.focus) {
      const l = sim.lato === 'casa' ? sim.la : sim.lb;
      const x = l && (l.lineup_slots || []).find(y => y.player_id === opz.focus);
      const riga = x && el.querySelector(`.sim-r[data-lato="${sim.lato}"][data-pos="${x.pos}"]`);
      if (riga) {
        riga.classList.add('lv-qui');
        riga.scrollIntoView({ block: 'center' });
        const inp = riga.querySelector('[data-sim-fv]');
        if (inp && !inp.disabled) inp.focus({ preventScroll: true });
      }
    }
  }

  // un voto cambiato: si salva, si aggiorna la riga e, se c'è, il risultato
  function cambiatoSim(el, id, senzaEsito) {
    const sim = S.sim;
    if (!sim) return;
    simSalva(sim.mem);
    direttaCambiata();
    el.querySelectorAll('[data-sim-fv="' + id + '"], [data-sim-sv="' + id + '"]').forEach(x => {
      const riga = x.closest('.sim-r');
      const l = riga.dataset.lato === 'casa' ? sim.la : sim.lb;
      const s = l && (l.lineup_slots || []).find(y => y.player_id === id);
      const v = votoSim(id, s && s.players && s.players.club, sim);
      riga.dataset.tipo = v.tipo;
      riga.querySelector('[data-sim-stato]').textContent = v.testo;
      const b = riga.querySelector('[data-sim-sv]'); if (b) b.setAttribute('aria-pressed', String(v.tipo === 'tuo-sv'));
    });
    if (!senzaEsito) mostraEsitoSim(el);
  }

  // il risultato simulato: in testa, nel riquadro dei numeri e riga per riga (chi entra, chi esce)
  function mostraEsitoSim(el) {
    const sim = S.sim;
    if (!sim || !el.isConnected) return;
    const res = calcolaSim(sim);
    el.querySelectorAll('[data-sim-mark]').forEach(x => { x.textContent = ''; x.hidden = true; });
    el.querySelectorAll('.sim-r').forEach(x => x.removeAttribute('data-esito'));
    if (!sim.calcolato) return;
    const marca = (lato, pos, esito, testo) => {
      const r = el.querySelector(`.sim-r[data-lato="${lato}"][data-pos="${pos}"]`);
      if (!r) return;
      r.dataset.esito = esito;
      const mk = r.querySelector('[data-sim-mark]'); if (mk) { mk.textContent = testo; mk.hidden = false; }
    };
    [['casa', res.casa], ['fuori', res.fuori]].forEach(([lato, t]) => {
      t.sostituzioni.forEach(x => { marca(lato, x.esce, 'esce', 'esce: entra il ' + x.entra); marca(lato, x.entra, 'entra', 'entra al posto del ' + x.esce); });
      t.ufficio.forEach(x => marca(lato, x.pos, 'ufficio', x.voto + ' d’ufficio'));
    });
    const ris = el.parentNode.querySelector('[data-sim-ris]');
    if (ris) { ris.classList.remove('da'); ris.innerHTML = `${res.casa.gol}<span aria-hidden="true">–</span>${res.fuori.gol}`; }
    ['casa', 'fuori'].forEach(k => { const x = el.parentNode.querySelector(`[data-sim-tot="${k}"]`); if (x) x.textContent = n1(res[k].totale) + ' punti'; });
    const voce = (k, et, cls) => `<div class="cr ${cls || ''}"><b>${n1(res.casa[k])}</b><span>${et}</span><b>${n1(res.fuori[k])}</b></div>`;
    const sost = t => {
      const n = t.sostituzioni.length, u = t.ufficio;
      return (n === 1 ? '1 cambio' : n + ' cambi') + (u.length ? ` · ${u.length} d’ufficio (${n1(u.reduce((a, x) => a + x.voto, 0))} pt)` : '');
    };
    // il gol in più dei casi particolari: a chi e perché
    let regola = '';
    if (res.regola) {
      const aCasa = res.casa.gol > window.Simula.golDa(res.casa.totale);
      const chi = teamName(aCasa ? sim.m.casa : sim.m.fuori), altro = teamName(aCasa ? sim.m.fuori : sim.m.casa);
      regola = res.regola === 'sotto60' ? `${altro} è sotto i 60 punti e ${chi} ne ha almeno 6 in più: un gol in più a ${chi}.`
        : res.regola === 'zero6' ? `Sullo 0-0 ${chi} ha almeno 6 punti in più: un gol in più a ${chi}.`
        : `In parità ${chi} ha almeno 4 punti in più: un gol in più a ${chi}.`;
    }
    // quanti voti vengono da dove (titolari e panchine di tutte e due)
    const conta = { uff: 0, tuo: 0, pol: 0 };
    [sim.la, sim.lb].filter(Boolean).forEach(l => (l.lineup_slots || []).forEach(x => {
      const v = votoSim(x.player_id, x.players && x.players.club, sim);
      conta[v.tipo.startsWith('uff') ? 'uff' : v.tipo.startsWith('tuo') ? 'tuo' : 'pol']++;
    }));
    const e = el.querySelector('[data-sim-esito]');
    e.hidden = false;
    e.innerHTML = `<div class="confronto">${voce('punteggio', 'Punteggio')}${voce('fattore_campo', 'Fattore campo')}${voce('bonus_modulo', 'Bonus modulo avv.')}${voce('totale', 'Totale', 'tot')}
        <div class="cr"><b>${esc(sost(res.casa))}</b><span>Sostituzioni</span><b>${esc(sost(res.fuori))}</b></div></div>
      ${regola ? `<p class="small sim-regola">${esc(regola)}</p>` : ''}
      <p class="small muted" style="margin:4px 0 0">Voti: ${conta.uff} ufficiali · ${conta.tuo} tuoi · ${conta.pol} al 6 politico. È una simulazione: vale il file di giornata.</p>`;
  }

  // dalla Home e da Schiera: la partita della propria squadra nella giornata in corso
  function apriMiaSimulazione() {
    const r = roundCorrente();
    const m = r && S.team ? S.matches.find(x => x.round === r.id && (x.casa === S.team.id || x.fuori === S.team.id)) : null;
    if (!m || !simulabile(r)) { notice('La simulazione c’è solo per la tua partita della giornata in corso.'); return; }
    apriSimula(m.round, m.slot);
  }
  window.SitoLega = { simula: apriMiaSimulazione };

  // ------------------------------------------------- la simulazione della giornata in corso
  // Tutte le partite della giornata in corso calcolate con i voti ufficiali (quando
  // l'amministratore li carica), poi quelli che chi guarda ha scritto (sul suo account,
  // visibili solo a lui), poi il 6 politico. La sezione Simula c'è per tutta la giornata; dal primo
  // fischio prende risalto: il riquadro verde della Home mostra la tua partita e porta a
  // Simula, Giornata → Partite apre sulla giornata in corso con i risultati simulati, in
  // Schiera c'è «La sfida» accanto alla formazione, e al telefono un pulsante fisso porta a
  // Simula da ogni pagina (tranne Schiera). Il pallino rosso c'è solo con i voti ufficiali.
  // Accesa per tutti; con ?sim=0 nell'indirizzo si torna alla sola simulazione della partita.
  const DIRETTA = (() => { try { return new URLSearchParams(location.search).get('sim') !== '0'; } catch (e) { return true; } })();
  const avviata = () => !!(window.Schiera && Schiera.pronta() && Schiera.avviata && Schiera.avviata());

  // Formazioni e voti ufficiali stanno in cache; il calcolo si rifà ogni volta, così un
  // voto scritto si vede subito nel riquadro, nel pulsante, in Simula, Giornata e La sfida.
  async function datiDiretta() {
    const r = roundCorrente();
    if (!simulabile(r)) return null;
    const [ln, vl] = await Promise.all([salvate(r.serie_a), votiLive(r.serie_a), caricaSimMem(r.serie_a)]);
    return { r, ln, vl, voti: !!(vl.meta && (vl.meta.squadre || []).length) };
  }
  function calcolaDiretta(x) {
    const { r, ln, vl } = x;
    const K = window.Fantacalcio.chiave;
    const mem = simMemoria(r.serie_a);
    const base = { uff: new Map(vl.righe.map(v => [v.player_id, v])), giocate: new Set(((vl.meta && vl.meta.squadre) || []).map(K)), mem };
    const tipi = (l, sim, fino) => !l ? [] : (l.lineup_slots || []).filter(y => y.pos <= fino).map(y => votoSim(y.player_id, (y.players || {}).club, sim).tipo);
    const partite = S.matches.filter(m => m.round === r.id && m.casa && m.fuori).map(m => {
      const sim = Object.assign({ m, r, la: ln.find(y => y.team_id === m.casa) || null, lb: ln.find(y => y.team_id === m.fuori) || null }, base);
      const n = (l, fino, re) => tipi(l, sim, fino).filter(t => re.test(t)).length;
      const p = { m, sim, res: calcolaSim(sim), mia: !!(S.team && (m.casa === S.team.id || m.fuori === S.team.id)), ufficiali: x.voti,
        uffCasa: n(sim.la, 11, /^uff/), uffFuori: n(sim.lb, 11, /^uff/),
        tuoiCasa: n(sim.la, 11, /^tuo/), tuoiFuori: n(sim.lb, 11, /^tuo/),
        tuoi: n(sim.la, 99, /^tuo/) + n(sim.lb, 99, /^tuo/) };
      // il risultato si mostra quando c'è almeno un voto vero o scritto: tutti 6 non dice niente
      p.vedi = x.voti || p.tuoi > 0;
      return p;
    });
    partite.sort((a, b) => (b.mia ? 1 : 0) - (a.mia ? 1 : 0));
    const tuoi = Object.keys(mem.voti).length + Object.keys(mem.campo).length;
    return { r, vl, voti: x.voti, avviata: avviata(), partite, mia: partite.find(p => p.mia) || null, tuoi, scritti: Object.keys(mem.voti).length, vedi: x.voti || partite.some(p => p.tuoi > 0) };
  }
  const direttaOra = () => S.cache.diretta ? calcolaDiretta(S.cache.diretta) : null;
  async function diretta() {
    if (!DIRETTA) return null;
    if (!S.cache.diretta) { const v = await datiDiretta(); if (v) S.cache.diretta = v; }
    return direttaOra();
  }
  // un voto scritto o tolto: si aggiornano subito i pezzi fissi, la pagina sotto quando si
  // chiude la simulazione della partita
  let tDiretta = 0, ridisegnaDopo = false;
  function direttaCambiata() {
    if (!S.cache.diretta) return;
    clearTimeout(tDiretta);
    tDiretta = setTimeout(() => { mostraBox(); fabDiretta(); sfidaTop(); }, 200);
    ridisegnaDopo = true;
  }
  async function ridisegnaVista() {
    const sez = SEZIONI.find(x => x.id === S.sezione) || SEZIONI[0];
    if (!sez.vista) return;
    const y = window.scrollY;
    try { $('#view').innerHTML = await sez.vista(); collegaGrafici(); window.scrollTo(0, y); } catch (e) { console.error(e); }
    mostraBox(); fabDiretta();
  }
  const sottoSim = () => { if (ridisegnaDopo) { ridisegnaDopo = false; ridisegnaVista(); } };
  const nVoti = n => n === 1 ? '1 voto tuo' : n + ' voti tuoi';
  // "definitivi 10/11 e 7/11 · 3 voti tuoi · gli altri 6"
  const fonteP = p => [p.uffCasa + p.uffFuori ? `definitivi ${p.uffCasa}/11 e ${p.uffFuori}/11` : '', p.tuoi ? nVoti(p.tuoi) : '', 'gli altri 6'].filter(Boolean).join(' · ');
  const dSim = p => `data-sim="${p.m.round}:${p.m.slot}"`;
  const puntino = '<i class="lv-dot" aria-hidden="true"></i>';
  // il pallino rosso vuol dire «ci sono voti ufficiali»
  const puntinoSe = d => d && d.voti ? puntino : '';
  // "6 squadre di Serie A su 20 · voti delle 15:02"
  const fonteLive = d => d.voti ? (d.vl.meta.squadre || []).length + ' squadre di Serie A su 20 · voti delle ' + new Date(d.vl.meta.caricati_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
    : 'nessun voto ufficiale';
  const risultato = p => `${p.res.casa.gol}<span aria-hidden="true">–</span>${p.res.fuori.gol}`;
  function tabelloneLive(p, d) {
    const c = p.res.casa, f = p.res.fuori;
    // sotto il nome: quanti titolari hanno il voto ufficiale e quanti quello scritto da te
    const q = (u, t) => (d.voti ? `<small>${u}/11 definitivi</small>` : '') + (t ? `<small class="tuoi">${t} tuoi</small>` : '');
    return `<div class="lv-score">
      <span class="t">${esc(teamName(p.m.casa))}${q(p.uffCasa, p.tuoiCasa)}</span>
      <span class="ris">${p.vedi ? `<b>${c.gol}<i>–</i>${f.gol}</b><small>${n1(c.totale)} · ${n1(f.totale)}</small>` : '<b class="vs">vs</b>'}</span>
      <span class="t a">${esc(teamName(p.m.fuori))}${q(p.uffFuori, p.tuoiFuori)}</span></div>`;
  }

  // il riquadro verde a giornata cominciata: sopra la tua partita (→ Simula), sotto Schiera
  // con il conto alla rovescia, che durante la giornata serve ancora a chi deve cambiare qualcuno
  function boxDiretta() {
    const d = direttaOra();
    if (!d || !d.avviata) return '';
    const p = d.mia;
    const sc = window.Schiera && Schiera.pronta() ? Schiera.scadenza() : { fase: 'nessuna' };
    const conto = contoBreve();
    const fare = daSchierare();
    const top = `<span class="lb-top">${puntinoSe(d)}Giornata ${d.r.id} in corso<span class="lb-go">Simula ›</span></span>`;
    const main = !p ? `${top}<span class="lb-sub">Simula tutte le partite della giornata</span>`
      : p.vedi ? `${top}<span class="lb-big"><span>${esc(teamName(p.m.casa))}</span><b>${p.res.casa.gol}–${p.res.fuori.gol}</b><span>${esc(teamName(p.m.fuori))}</span></span>
          <span class="lb-sub">${n1(p.res.casa.totale)} · ${n1(p.res.fuori.totale)} · ${esc(fonteP(p))}</span>`
      : `${top}<span class="lb-big"><span>${esc(teamName(p.m.casa))}</span><b class="vs">vs</b><span>${esc(teamName(p.m.fuori))}</span></span>
          <span class="lb-sub">Scrivi i voti che pensi e guarda come finisce</span>`;
    const piede = fare ? `<b>⚠ ${Schiera.daRifare && Schiera.daRifare() ? 'Formazione da rifare' : 'Formazione non salvata'}</b>`
      : `<span>${conto ? 'Schiera' : p ? 'Schiera: la sfida e la tua formazione' : 'Schiera: la tua formazione'}</span>`;
    return `<a class="lb-main" href="#/simula">${main}</a>
      <a class="lb-foot${fare ? ' avviso' : ''}" href="#/schiera"${conto || fare ? ' data-a-form' : ''}>${icona('schiera')}${piede}${conto ? `<span class="lb-conto">${fare ? '' : esc(sc.breve || 'prossimo blocco')} <b data-conto>${esc(conto)}</b></span>` : ''}<span aria-hidden="true">›</span></a>`;
  }
  // il riquadro: al telefono solo in Home, sul computer in ogni sezione tranne Schiera e Simula
  function mostraBox() {
    const lb = $('#liveBox'), html = boxDiretta();
    const vedi = !!html && !['schiera', 'simula'].includes(S.sezione);
    lb.hidden = !vedi;
    if (vedi) lb.innerHTML = html;
    $('#schieraBig').hidden = vedi || S.sezione === 'schiera';
  }

  // la sezione Simula: la tua partita, le altre, la classifica se finisse così
  async function vistaDiretta() {
    const d = await diretta();
    if (!d) return `<div class="card"><p class="empty">La simulazione c’è per la giornata in corso: torna quando si apre la prossima.</p></div>`;
    const mia = d.mia, altre = d.partite.filter(p => !p.mia).sort((a, b) => a.m.slot - b.m.slot);
    return `<div class="stack">
      ${mia ? `<div class="card lv-card">
        <div class="sec-h"><h2>${puntinoSe(d)}La tua partita</h2><span>giornata ${d.r.id} · ${d.r.serie_a}ª di Serie A</span></div>
        ${tabelloneLive(mia, d)}
        <div class="lv-azioni${d.avviata ? '' : ' uno'}"><button type="button" class="btn btn-primary" ${dSim(mia)}>Scrivi i voti</button>${d.avviata ? '<button type="button" class="btn" data-vai="schiera">Voti per giocatore</button>' : ''}</div>
        <p class="small muted" style="margin:0">${d.voti ? 'Voti ufficiali: ' + esc(fonteLive(d)) + '. ' : ''}Contano i voti ufficiali, quando l’amministratore li carica, poi quelli che scrivi tu, poi il 6 politico. ${esc(dettoSim())}</p>
        ${d.tuoi ? `<p class="small lv-tuoi">${d.scritti ? esc(nVoti(d.scritti)) + ' in questa giornata' : 'Hai cambiato il fattore campo'} · <button type="button" class="linkish" data-sim-togli>Toglili</button></p>` : ''}
      </div>` : ''}
      <div class="card">
        <div class="sec-h"><h3>${mia ? 'Le altre partite' : 'Le partite'}</h3><span>tocca per simulare</span></div>
        <div>${(mia ? altre : d.partite).map(p => p.vedi ? rigaProiezione(p) : rigaAttesa(p)).join('')}</div>
      </div>
      ${await seFinisseCosi(d)}
    </div>`;
  }

  // «Se finisse così»: campionato, Coppa di Lega, Coppa (classifica parallela e quarti) e
  // primo turno dei playoff, con il risultato simulato della giornata. Contano solo le
  // partite con almeno un voto; i gol reali solo con i voti ufficiali (un voto scritto a
  // mano non dice chi ha segnato); i crediti sono quelli di adesso.
  async function seFinisseCosi(d) {
    const u = ultima();
    const [camp, cdl, gol, rosa, cred] = u ? await Promise.all([classifiche('campionato'), classifiche('coppa_lega'), classifiche('gol_totali'), rose(), creditiOra()])
      .then(([a, b, c, r, k]) => [a.filter(x => x.round === u.id), b.filter(x => x.round === u.id), c.filter(x => x.round === u.id), r, k]) : [[], [], [], [], null];
    const contate = d.partite.filter(p => p.vedi);
    const val = (lista, id) => { const x = lista.find(y => y.team_id === id); return x ? +x.valore || 0 : 0; };
    // la giornata simulata: punti di campionato, punteggio (Coppa di Lega), gol reali
    const oggi = new Map(camp.map(x => [x.team_id, { pt: 0, dr: 0, punteggio: null, gol: 0 }]));
    contate.forEach(p => {
      const c = p.res.casa, f = p.res.fuori, a = oggi.get(p.m.casa), b = oggi.get(p.m.fuori);
      if (a) { a.pt = c.gol > f.gol ? 3 : c.gol === f.gol ? 1 : 0; a.dr = c.gol - f.gol; a.punteggio = c.punteggio; }
      if (b) { b.pt = f.gol > c.gol ? 3 : c.gol === f.gol ? 1 : 0; b.dr = f.gol - c.gol; b.punteggio = f.punteggio; }
    });
    if (d.voti) {
      const squadra = new Map((rosa || []).map(x => [x.id, x.team_id]));
      d.vl.righe.forEach(v => { const t = oggi.get(squadra.get(v.player_id)); if (t) t.gol += +v.gol || 0; });
    }
    const crediti = id => { const x = (cred || []).find(y => y.team_id === id); return x ? +x.crediti || 0 : 0; };
    // prima (classifiche di adesso) e dopo (con la giornata simulata)
    const righe = dopo => camp.map(x => {
      const o = oggi.get(x.team_id);
      return { id: x.team_id, nome: teamName(x.team_id), pos: x.pos,
        campionato: +x.valore + (dopo ? o.pt : 0), dr: nz((x.dati || {}).dr) + (dopo ? o.dr : 0),
        coppa_lega: val(cdl, x.team_id) + (dopo && o.punteggio != null ? o.punteggio : 0), oggi: o.punteggio,
        gol: val(gol, x.team_id) + (dopo ? o.gol : 0), crediti: crediti(x.team_id) };
    });
    const ordina = (lista, k) => lista.slice().sort((a, b) => b[k] - a[k] || (k === 'campionato' ? b.dr - a.dr : 0) || (a.nome < b.nome ? -1 : 1));
    const pos = lista => new Map(lista.map((x, i) => [x.id, i + 1]));
    const campOra = ordina(righe(true), 'campionato');
    const pCamp = new Map(camp.map(x => [x.team_id, x.pos]));
    const cdlPrima = pos(ordina(righe(false), 'coppa_lega')), cdlOra = ordina(righe(true), 'coppa_lega');
    const copPrima = new Map(window.Coppe.classifica(ordina(righe(false), 'campionato')).map(x => [x.id, x.pos]));
    const copOra = window.Coppe.classifica(campOra);
    const mv = (prima, i) => { const m = (prima || i + 1) - (i + 1); return `<td class="lv-mv ${m > 0 ? 'su' : m < 0 ? 'giu' : ''}">${m > 0 ? '▲' + m : m < 0 ? '▼' + (-m) : '='}</td>`; };
    const riga = (x, i, celle, prima) => `<tr class="${isMe(x.id) ? 'me' : ''}"><td class="pos">${i + 1}</td><td class="l nm">${esc(x.nome)}</td>${celle}${mv(prima, i)}</tr>`;
    const tab = (intest, corpo) => `<div class="scroll-x"><table class="tbl lv-tbl"><thead><tr><th></th><th class="l">Squadra</th>${intest.map(h => `<th>${h}</th>`).join('')}<th></th></tr></thead><tbody>${corpo}</tbody></table></div>`;
    const partita = (sx, l, dx, psx, pdx) => `<div class="match"><span class="t">${esc(sx)}${psx ? `<small class="lv-pos">${psx}ª</small>` : ''}</span><span class="score">${esc(l)}</span><span class="t a">${esc(dx)}${pdx ? `<small class="lv-pos">${pdx}ª</small>` : ''}</span></div>`;
    const scelta = S.seFinisse || 'camp';
    const pan = (k, html) => `<div data-sefin-pan="${k}"${k === scelta ? '' : ' hidden'}>${html}</div>`;
    const chip = (k, et) => `<button type="button" class="chip" data-sefin="${k}" aria-pressed="${k === scelta}">${et}</button>`;
    const nota = t => `<p class="small muted" style="margin:0">${t}</p>`;
    const quante = contate.length < d.partite.length ? nota(`Contano ${contate.length === 1 ? 'la partita' : 'le ' + contate.length + ' partite'} con almeno un voto; le altre per ora non spostano niente.`) : '';
    const corpo = !d.vedi || !camp.length ? '<p class="empty">La classifica compare appena c’è un voto, ufficiale o scritto da te.</p>' : `
      <nav class="chips schede larghe lv-sefin" aria-label="Classifica">${chip('camp', 'Campionato')}${chip('cdl', 'Coppa di Lega')}${chip('coppa', 'Coppa')}${chip('playoff', 'Playoff')}</nav>
      ${pan('camp', tab(['P.ti'], campOra.map((x, i) => riga(x, i, `<td>${n1(x.campionato)}</td>`, pCamp.get(x.id))).join('')))}
      ${pan('cdl', tab(['Totale', 'Giornata'], cdlOra.map((x, i) => riga(x, i, `<td>${n1(x.coppa_lega)}</td><td class="lv-oggi">${x.oggi != null ? '+' + n1(x.oggi) : '—'}</td>`, cdlPrima.get(x.id))).join(''))
        + nota('Somma dei punteggi di giornata, senza fattore campo e bonus del modulo.'))}
      ${pan('coppa', tab(['Camp.', 'CdL', 'Gol', 'Cred.', 'Tot.'], copOra.map((x, i) => riga(x, i, x.parti.map(v => `<td class="muted">${v}</td>`).join('') + `<td><b>${x.punti}</b></td>`, copPrima.get(x.id))).join(''))
        + `<div class="group-h">Quarti, se finisse così</div><div>${window.Coppe.quarti(copOra).map(q => partita(q.casa.nome, q.lettera, q.fuori.nome, q.casa.pos, q.fuori.pos)).join('')}</div>`
        + nota(`Classifica parallela: campionato e Coppa di Lega danno 16, 14, 12…, gol reali totali e crediti residui 8, 7, 6…. Quarti alla 23ª di Serie A, gara unica in casa del meglio piazzato; semifinali A–B e C–D. ${d.voti ? 'Gol reali: solo quelli dei voti ufficiali.' : 'Gol reali: fermi finché non ci sono voti ufficiali.'} Crediti: quelli di adesso.`))}
      ${pan('playoff', `<div>${window.Coppe.playoff(campOra).map(x => partita(x.andataCasa.nome, 'vs', x.meglio.nome, x.posA, x.posB)).join('')}</div>`
        + nota('Primo turno sulla classifica di campionato se finisse così: andata in casa del peggio piazzato. Il tabellone vero nasce dalla classifica dopo la 20ª giornata.'))}
      ${quante}`;
    return `<div class="card">
        <div class="sec-h"><h3>Se finisse così</h3><span>dopo la ${d.r.id}ª${d.tuoi ? ', con i tuoi voti' : ''}</span></div>
        ${corpo}
      </div>`;
  }

  // una partita con il risultato simulato (Simula e Giornata → Partite)
  function rigaProiezione(p) {
    const chi = [p.ufficiali ? `${p.uffCasa}/11 · ${p.uffFuori}/11 definitivi` : '', p.tuoi ? `<b class="lv-t">${esc(nVoti(p.tuoi))}</b>` : ''].filter(Boolean).join(' · ');
    return `<div class="lv-row"><button type="button" class="match lv-match ${p.mia ? 'mia' : ''}" ${dSim(p)}>
        <span class="t">${esc(teamName(p.m.casa))}</span>
        <span class="ris"><span class="score proj">${risultato(p)}</span><span class="pts">${n1(p.res.casa.totale)} · ${n1(p.res.fuori.totale)}</span></span>
        <span class="t a">${esc(teamName(p.m.fuori))}</span></button>
      <span class="lv-meta">${p.ufficiali ? puntino : ''}${chi} <button type="button" class="linkish" ${dSim(p)}>Simula ›</button></span></div>`;
  }
  function rigaAttesa(p) {
    return `<div class="lv-row"><button type="button" class="match lv-match" ${dSim(p)}>
        <span class="t">${esc(teamName(p.m.casa))}</span><span class="ris"><span class="score">vs</span></span><span class="t a">${esc(teamName(p.m.fuori))}</span></button>
      <span class="lv-meta"><button type="button" class="linkish" ${dSim(p)}>Scrivi i voti ›</button></span></div>`;
  }

  // al telefono, a giornata cominciata: il pulsante che porta a Simula da ogni pagina,
  // tranne Schiera e Simula stessa; in Home solo quando il riquadro verde è uscito dallo
  // schermo. Scorrendo verso il basso scivola via, verso l'alto torna.
  let boxInVista = false, rifY = 0;
  function fabDiretta() {
    let b = document.getElementById('simFab');
    const d = direttaOra();
    const vedi = !!d && d.avviata && !['schiera', 'simula'].includes(S.sezione) && !(S.sezione === '' && boxInVista);
    if (!vedi) { if (b) b.hidden = true; return; }
    if (!b) {
      b = document.createElement('a'); b.id = 'simFab'; b.className = 'lv-fab'; b.href = '#/simula';
      document.body.appendChild(b);
    }
    const p = d.mia;
    b.hidden = false;
    b.classList.toggle('senza-uff', !d.voti);
    b.innerHTML = `${puntinoSe(d)}<span>${p && p.vedi ? `<b>${p.res.casa.gol}–${p.res.fuori.gol}</b>` : ''}<small>Simula</small></span>`;
    b.setAttribute('aria-label', 'Simula la giornata' + (p && p.vedi ? ': la tua partita ' + p.res.casa.gol + ' a ' + p.res.fuori.gol : ''));
  }
  window.addEventListener('scroll', () => {
    const b = document.getElementById('simFab');
    if (!b || b.hidden) return;
    const y = Math.max(0, window.scrollY), dy = y - rifY;
    if (dy > 12) { if (y > 80) b.classList.add('via'); rifY = y; }
    else if (dy < -12 || y < 80) { b.classList.remove('via'); rifY = y; }
  }, { passive: true });
  if ('IntersectionObserver' in window) {
    const osservaBox = new IntersectionObserver(es => { boxInVista = es[0].isIntersecting; fabDiretta(); });
    document.addEventListener('DOMContentLoaded', () => { const lb = $('#liveBox'); if (lb) osservaBox.observe(lb); });
    if (document.readyState !== 'loading' && $('#liveBox')) osservaBox.observe($('#liveBox'));
  }

  // in Schiera, a giornata cominciata: «La sfida» accanto alla formazione. Si apre sulla
  // sfida, tranne quando la formazione è da salvare o da rifare; poi resta la scheda scelta.
  function sfidaTop() {
    let el = document.getElementById('sfidaTop');
    const d = direttaOra();
    const vedi = !!d && d.avviata && !!d.mia && S.sezione === 'schiera';
    const app = document.getElementById('app');
    if (!vedi) { if (el) el.hidden = true; if (window.Schiera && S.sezione === 'schiera') Schiera.mostra(true); return; }
    if (!el && app) { el = document.createElement('div'); el.id = 'sfidaTop'; el.className = 'sfida-top'; app.parentNode.insertBefore(el, app); }
    if (!el) return;
    const tab = S.sfidaTab || (daSchierare() ? 'form' : 'sfida');
    const p = d.mia, io = S.team && p.m.casa === S.team.id ? 'casa' : 'fuori', lui = io === 'casa' ? 'fuori' : 'casa';
    // ogni giocatore si tocca: si apre la simulazione su di lui, per scrivergli il voto
    const lista = (l, lato) => !l ? '<p class="empty">Non ha salvato la formazione.</p>' : `<div class="plist">${(l.lineup_slots || []).filter(x => x.pos <= 11).sort((a, b) => a.pos - b.pos).map(x => {
      const pl = x.players || {}, v = votoSim(x.player_id, pl.club, p.sim);
      return `<div class="prow fr lv-${v.tipo}" role="button" tabindex="0" data-sim-gioc="${esc(x.player_id)}" data-lato="${lato}" aria-label="${esc((pl.name || '') + ': ' + v.testo)}"><span class="badge" data-r="${esc(pl.role || '')}">${esc(pl.role || '·')}</span><span class="who"><b>${esc(pl.name || '—')}</b></span><span class="val"><b>${v.fv != null ? n1(v.fv) : 's.v.'}</b></span></div>`;
    }).join('')}</div>`;
    el.hidden = false;
    el.innerHTML = `<nav class="chips schede larghe" aria-label="Schiera"><button type="button" class="chip" data-sfida="form" aria-pressed="${tab === 'form'}">La formazione</button>
        <button type="button" class="chip" data-sfida="sfida" aria-pressed="${tab === 'sfida'}">${puntinoSe(d)}La sfida</button></nav>
      ${tab === 'sfida' ? `<div class="card lv-card">
        ${tabelloneLive(p, d)}
        <div class="lv-duo"><div><div class="group-h">${esc(teamName(p.m[io]))}</div>${lista(io === 'casa' ? p.sim.la : p.sim.lb, io)}</div>
          <div><div class="group-h">${esc(teamName(p.m[lui]))}</div>${lista(lui === 'casa' ? p.sim.la : p.sim.lb, lui)}</div></div>
        <div class="lv-azioni"><button type="button" class="btn btn-primary" data-sim-mia>Scrivi i voti</button><button type="button" class="btn" data-vai="simula">Tutta la giornata</button></div>
        <p class="small muted" style="margin:0">${d.voti ? 'Voti ufficiali: ' + esc(fonteLive(d)) + '. ' : ''}In verde il fantavoto ufficiale (voto e bonus), in blu quello che hai scritto tu, in grigio il 6 politico. Tocca un giocatore per scrivergli il voto.</p>
      </div>` : ''}`;
    if (window.Schiera) Schiera.mostra(tab === 'form');
  }

  // dopo ogni disegno: carica la simulazione e aggiorna i pezzi fuori dalla pagina; al primo
  // fischio (con Schiera pronta) ridisegna la pagina, che prende i pezzi in più
  let eraInDiretta = false;
  function aggiornaDiretta() {
    if (!DIRETTA || !S.pronta) return;
    diretta().then(d => {
      const ora = !!(d && d.avviata);
      if (ora !== eraInDiretta) { eraInDiretta = ora; if (S.sezione !== 'schiera') { render(); return; } }
      $('#nav').innerHTML = navHtml();
      mostraBox();
      fabDiretta();
      sfidaTop();
    }).catch(e => console.error(e));
  }
  // il primo fischio può arrivare con il sito aperto
  if (DIRETTA) setInterval(() => { if (!eraInDiretta && avviata()) aggiornaDiretta(); }, 30000);
  document.addEventListener('click', ev => {
    const t = ev.target.closest('[data-sim-mia]');
    if (t) { ev.preventDefault(); apriMiaSimulazione(); return; }
    const sf = ev.target.closest('[data-sfida]');
    if (sf) { S.sfidaTab = sf.dataset.sfida; sfidaTop(); return; }
    const g = ev.target.closest('[data-sim-gioc]');
    if (g) { const d = direttaOra(); if (d && d.mia) apriSimula(d.mia.m.round, d.mia.m.slot, { lato: g.dataset.lato, focus: g.dataset.simGioc }); return; }
    if (ev.target.closest('[data-sim-togli]')) {
      const d = direttaOra();
      if (d) { simSalva({ md: d.r.serie_a, voti: {}, campo: {} }); toast(d.voti ? 'Ora contano solo i voti ufficiali' : 'Voti tuoi tolti'); ridisegnaVista(); }
      return;
    }
    const sf2 = ev.target.closest('[data-sefin]');
    if (sf2) {
      S.seFinisse = sf2.dataset.sefin;
      const card = sf2.closest('.card');
      card.querySelectorAll('[data-sefin]').forEach(x => x.setAttribute('aria-pressed', String(x === sf2)));
      card.querySelectorAll('[data-sefin-pan]').forEach(x => { x.hidden = x.dataset.sefinPan !== S.seFinisse; });
      return;
    }
    // la striscia del riquadro con il conto alla rovescia porta alla formazione
    if (ev.target.closest('[data-a-form]')) S.sfidaTab = 'form';
    const vai = ev.target.closest('[data-vai]');
    if (vai) { if (vai.dataset.vai === 'schiera') S.sfidaTab = 'sfida'; location.hash = '#/' + vai.dataset.vai; }
  });

  // Per l'amministratore: tutte le formazioni salvate in un solo file .xls, come quelli
  // che scarica ognuno (stesso modello della lega), un foglio per squadra.
  async function scaricaTutte(serieA) {
    const r = S.rounds.find(x => x.serie_a === serieA) || {};
    const ln = await salvate(serieA);
    const ids = ordineSquadre(r.id);
    const mancano = ids.filter(id => !ln.some(l => l.team_id === id));
    const el = sheet(`<div class="sheet-h"><div><h4>Tutte le formazioni</h4><p>Giornata ${r.id || ''} · ${serieA}ª di Serie A · un file .xls, un foglio per squadra</p></div></div>
      <div class="sheet-b"><div class="plist">${ids.map(id => {
        const l = ln.find(x => x.team_id === id);
        return `<div class="prow" style="grid-template-columns:20px 1fr auto"><span class="esito ${l ? 'v' : 'p'}" aria-hidden="true">${l ? '✓' : '✕'}</span>
          <span class="who"><b>${esc(teamName(id))}</b><span>${l ? esc((l.module || '') + ' · ' + (l.vuoti && l.vuoti.length ? daRifare(l) : 'salvata ' + quando(l.updated_at))) : 'non ha salvato la formazione'}</span></span>
          <span class="val"></span></div>`;
      }).join('')}</div>
      <p class="small ${mancano.length ? '' : 'muted'}" style="margin:10px 0 0">${mancano.length
        ? `<b>Mancano ${mancano.length}:</b> ${esc(mancano.map(teamName).join(', '))}. Nel file il loro foglio resta senza formazione (colonna D vuota).`
        : 'Ci sono tutte.'}</p></div>
      <div class="sheet-f"><button type="button" class="btn btn-ghost" data-act="close">Annulla</button><button type="button" class="btn btn-primary" data-act="go">Scarica il file .xls</button></div>`);
    el.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-act="go"]');
      if (!b) return;
      b.disabled = true; b.innerHTML = '<span class="spin"></span> Preparo…';
      try {
        const X = window.XlsFormazione;
        const wb = X.load(await SB.download('modelli', 'formazioni.xls'));
        const senzaFoglio = [];
        let nomiDiversi = 0;
        const voci = [];
        S.teams.forEach(t => {
          const foglio = wb.sheetNames.includes(t.sheet_name) ? t.sheet_name : wb.sheetNames.includes(t.name) ? t.name : null;
          if (!foglio) { senzaFoglio.push(bel(t.name)); return; }
          const l = ln.find(x => x.team_id === t.id);
          if (!l) { voci.push({ name: foglio, vuoto: true }); return; }
          const nums = Array(31).fill(null);
          const modello = wb.roster(foglio);
          (l.lineup_slots || []).forEach(x => {
            const p = x.players || {};
            if (p.slot >= 1 && p.slot <= 31) {
              nums[p.slot - 1] = x.pos;
              if (modello[p.slot - 1] && p.name && modello[p.slot - 1].name !== p.name) nomiDiversi++;
            }
          });
          voci.push({ name: foglio, numbers: nums });
        });
        const res = wb.buildMany(voci);
        const d = new Date();
        const nome = 'formazioni_' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '_tutte.xls';
        if (window.Schiera && Schiera.scarica) await Schiera.scarica(res.bytes, nome);
        else {
          const url = URL.createObjectURL(new Blob([res.bytes], { type: 'application/vnd.ms-excel' }));
          const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click();
          setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 5000);
        }
        closeSheet();
        const fatte = res.fogli.filter(f => !f.vuoto).length;
        notice(`Scaricato ${nome}: ${fatte} formazion${fatte === 1 ? 'e' : 'i'}` +
          (mancano.length ? `, foglio vuoto per ${mancano.map(teamName).join(', ')}` : '') + '.' +
          (senzaFoglio.length ? ` Nel modello mancano i fogli di ${senzaFoglio.join(', ')}.` : '') +
          (nomiDiversi ? ` Attenzione: ${nomiDiversi} giocatori hanno nel modello un nome diverso dalla rosa: aggiorna il modello con "Aggiorna le rose da un .xls".` : ''));
      } catch (e) {
        console.error(e);
        closeSheet();
        notice(e && e.message ? e.message : 'Non sono riuscito a preparare il file.', 'error');
      }
    });
  }

  // tabellino di una partita
  async function apriPartita(round, slot) {
    const m = S.matches.find(x => x.round === round && x.slot === slot);
    if (!m) return;
    const r = S.rounds.find(x => x.id === round) || {};
    const rt = await tabellini(round);
    const box = id => rt.find(x => x.team_id === id);
    const a = box(m.casa), b = box(m.fuori);
    // i numeri della partita: a sinistra la casa, a destra la squadra fuori
    const voce = (k, et, cls) => `<div class="cr ${cls || ''}"><b>${a ? n1(a[k]) : '—'}</b><span>${et}</span><b>${b ? n1(b[k]) : '—'}</b></div>`;
    const numeri = `<div class="confronto">${voce('punteggio', 'Punteggio')}${voce('fattore_campo', 'Fattore campo')}${voce('bonus_modulo', 'Bonus modulo avv.')}${voce('totale', 'Totale', 'tot')}</div>`;
    const inCampo = t => !t ? ['<p class="empty">Nessun tabellino.</p>']
      : (t.formazione || []).filter(x => x.giocato).map(x => cellaGiocatore(x.ruolo, x.nome, '', `<b>${n1(x.fantavoto)}</b><span>voto ${n1(x.voto)}</span>`));
    const nonEntrati = t => { const f = t ? (t.formazione || []).filter(x => !x.giocato) : []; return f.length ? esc(f.map(x => x.nome).join(', ')) : ''; };
    const sost = t => { const s = (t && t.sostituzioni) || {}; const r = ['P', 'D', 'C', 'A'].filter(k => nz(s[k])).map(k => k + ' ' + s[k]);
      return s.tot ? s.tot + (r.length ? ' (' + r.join(' · ') + ')' : '') : ''; };
    const marc = t => t && (t.marcatori || []).length ? '⚽ ' + esc(t.marcatori.join(', ')) : '';
    // se una sola delle due ha sostituzioni o marcatori, dall'altra parte si scrive che non ce ne sono
    const coppia = (f, nessuno) => { const x = f(a), y = f(b); return x || y ? [x || (a ? nessuno : ''), y || (b ? nessuno : '')] : ['', '']; };
    const [sa, sb] = coppia(sost, 'nessuna'), [ma, mb] = coppia(marc, 'nessuno');
    const gruppi = [
      { et: 'In campo', sx: inCampo(a), dx: inCampo(b) },
      { et: 'Non entrati', sx: [nonEntrati(a)], dx: [nonEntrati(b)], testo: true },
      { et: 'Sostituzioni', sx: [sa], dx: [sb], testo: true },
      { et: 'Marcatori', sx: [ma], dx: [mb], testo: true }
    ];
    sheet(`${tabellone(m, [a && a.modulo, b && b.modulo], `Giornata ${round}${r.serie_a ? ' · ' + r.serie_a + 'ª di Serie A' : ''}`)}
      <div class="sheet-b duo">${numeri}${duello(gruppi)}</div>
      <div class="sheet-f"><button type="button" class="btn btn-primary" data-act="close">Chiudi</button></div>`);
  }

  // --------------------------------------------------------------------- rose
  async function vistaRosa(scelta) {
    const [pl, cs, ps, se, f, cr] = await Promise.all([rose(), costi(), statGiocatori(), stagione(), fc(), creditiOra()]);
    const t = teamById(scelta);
    const miei = pl.filter(x => x.team_id === scelta);
    // il costo del posto vale solo se è di quel giocatore (dopo il mercato il file può essere indietro)
    const costi_ = new Map(cs.filter(x => x.team_id === scelta).map(x => [x.slot, x]));
    const costoDi = { get: slot => { const c = costi_.get(slot); const p = miei.find(y => y.slot === slot); return c && p && NORM(c.nome) === NORM(p.name) ? c : undefined; } };
    const statDi = new Map(ps.filter(x => x.team_id === scelta).map(x => [x.nome, x]));
    const sea = Object.assign({}, se.find(x => x.team_id === scelta) || {});
    const ora = (cr || []).find(x => x.team_id === scelta);
    if (ora && ora.crediti != null) sea.crediti = ora.crediti;
    const spesa = miei.reduce((s, p) => s + nz((costoDi.get(p.slot) || {}).costo), 0);
    // le medie di Serie A (Fantacalcio.it), abbinate per nome
    const serieA = f.righe.length ? window.Fantacalcio.abbina(miei, f.righe).trovati : null;
    const conA = !!serieA;

    const gruppi = ['P', 'D', 'C', 'A'].map(ro => {
      const l = miei.filter(p => p.role === ro);
      if (!l.length) return '';
      return `<div class="group-h">${ROLE[ro]}</div><div class="plist">${l.map(p => {
        const c = costoDi.get(p.slot) || {}, st = statDi.get(p.name) || {};
        const a = conA ? serieA.get(p.id) : null;
        const lega = `<span class="val"><b>${st.fantamedia != null ? n1(st.fantamedia) : '—'}</b><span>${st.presenze ? st.presenze + ' pres · ' + n1(st.media) : 'mai schierato'}</span></span>`;
        const sa = conA ? `<span class="val"><b>${a && a.pv ? n1(a.fm) : '—'}</b><span>${a ? (a.pv ? a.pv + ' pv · ' + n1(a.mv) : 'mai a voto') : 'non trovato'}</span></span>` : '';
        return `<div class="prow${conA ? ' quattro' : ''}">
          <span class="badge" data-r="${esc(p.role)}">${esc(p.role)}</span>
          <span class="who"><b>${esc(p.name)}</b><span>${esc([p.club, c.costo != null ? n1(c.costo) + ' cr' : null].filter(Boolean).join(' · ') || 'squadra da assegnare')}</span>${contratto(c) ? `<span class="contr">${esc(contratto(c))}</span>` : ''}</span>
          ${lega}${sa}
        </div>`;
      }).join('')}</div>`;
    }).join('');
    const testata = conA ? `<div class="prow quattro testata"><span></span><span></span><span class="val">Lega</span><span class="val">Serie A</span></div>` : '';
    const data = f.meta && f.meta.aggiornate_at ? new Date(f.meta.aggiornate_at).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) : '';
    const contr = cs.some(x => x.team_id === scelta && x.anno)
      ? '<p class="small muted" style="margin:0">Sotto ogni giocatore: costo in rosa, anno di contratto con la squadra e penale di svincolo (il costo diviso 3 al 1° anno, 4 al 2°, 5 al 3°).</p>' : '';
    const fonte = (conA
      ? `<p class="small muted" style="margin:0"><b>Lega</b>: fantamedia, presenze e media voto nelle giornate della lega. <b>Serie A</b>: fantamedia (FM), partite a voto (pv) e media voto di tutto il campionato${data ? ', aggiornate al ' + esc(data) : ''}. Fonte: <a href="https://www.fantacalcio.it/statistiche-serie-a" target="_blank" rel="noopener">Fantacalcio.it</a>.</p>`
      : `<p class="small muted" style="margin:0">Fantamedia e presenze sono calcolate sulle giornate caricate.${isAdmin() ? (f.manca
          ? ' Per mostrare anche le medie di Serie A esegui db/10_fantacalcio.sql nel SQL Editor di Supabase, poi caricale dal menu.'
          : ' Le medie di Serie A di Fantacalcio.it le carichi dal menu: "Carica le medie di Fantacalcio.it".') : ''}</p>`) + contr;

    return `<div class="card">
        <div class="sec-h"><h2>${esc(t ? bel(t.name) : '')}</h2><span>${miei.length} giocatori</span></div>
        <div class="tiles q4">
          ${tile(sea.crediti != null ? sea.crediti : '—', 'crediti residui')}
          ${tile(n1(spesa), 'spesi in rosa')}
          ${tile(sea.gol_totali != null ? sea.gol_totali : '—', 'gol reali')}
          ${tile(sea.gol_sfruttati != null ? sea.gol_sfruttati : '—', 'gol sfruttati')}
        </div>
        ${gruppi ? testata + gruppi : '<p class="empty">Rosa non ancora caricata.</p>'}
        ${fonte}
      </div>`;
  }

  // Per l'amministratore: l'Excel delle statistiche di Serie A scaricato da Fantacalcio.it
  async function caricaFc(file) {
    if (!file) return;
    let dati;
    try {
      dati = await window.Fantacalcio.leggi(new Uint8Array(await file.arrayBuffer()), file.name);
    } catch (e) {
      console.error(e);
      notice(e && e.message ? e.message : 'Non riesco a leggere il file.', 'error');
      return;
    }
    const pl = await rose();
    const ab = window.Fantacalcio.abbina(pl, dati.righe);
    const conVoto = dati.righe.filter(x => x.pv).length;
    const el = sheet(`<div class="sheet-h"><div><h4>Medie di Serie A</h4><p>${esc(file.name)}${dati.stagione ? ' · stagione ' + esc(dati.stagione) : ''}</p></div></div>
      <div class="sheet-b">
        <div class="tiles q3" style="margin-top:12px">
          ${tile(dati.righe.length, 'giocatori nel file')}
          ${tile(conVoto, 'con almeno un voto')}
          ${tile(ab.trovati.size, 'trovati, su ' + pl.length + ' delle rose')}
        </div>
        ${ab.mancano.length ? `<div class="group-h">Non trovati nel file (${ab.mancano.length})</div>
          <p class="small" style="margin:0">${esc(ab.mancano.slice(0, 20).map(g => g.name + ' (' + teamName(g.team_id) + ')').join(', '))}${ab.mancano.length > 20 ? '…' : ''}</p>
          <p class="small muted" style="margin:6px 0 0">Di solito sono giocatori ceduti all'estero o scritti in modo diverso: in Rose avranno "non trovato".</p>` : ''}
        <p class="small muted" style="margin:12px 0 0">Le medie compaiono in Rose accanto a quelle della lega, con la fonte e la data di oggi. Il caricamento sostituisce quello precedente.</p>
      </div>
      <div class="sheet-f"><button type="button" class="btn btn-ghost" data-act="close">Annulla</button><button type="button" class="btn btn-primary" data-act="go">Carica</button></div>`);
    el.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-act="go"]');
      if (!b) return;
      b.disabled = true; b.innerHTML = '<span class="spin"></span> Carico…';
      try {
        const res = await SB.rpc('import_fc_stats', { p: { file: file.name, stagione: dati.stagione, righe: dati.righe } });
        closeSheet();
        delete S.cache.fc;
        notice('Medie di Serie A caricate: ' + res.righe + ' giocatori. Le trovi in Squadre → Rosa.');
        render();
      } catch (e) {
        console.error(e);
        closeSheet();
        notice(NON_CE(e) ? 'Manca la tabella delle medie: esegui db/10_fantacalcio.sql nel SQL Editor di Supabase, poi riprova.'
          : (e && e.message ? e.message : 'Caricamento non riuscito.'), 'error');
      }
    });
  }

  // Per l'amministratore: i voti della giornata in corso, dall'Excel della pagina dei
  // voti di Fantacalcio.it, per la simulazione. Si abbina squadra di Serie A per
  // squadra: chi gioca in una squadra che c'è nel file ma non ha una riga non ha
  // giocato (senza voto).
  function abbinaVoti(pl, dati) {
    const F = window.Fantacalcio, K = F.chiave;
    const perClub = new Map();
    dati.righe.forEach(x => { const k = K(x.squadra); if (!perClub.has(k)) perClub.set(k, []); perClub.get(k).push(x); });
    const trovati = [], nonRiga = [];
    perClub.forEach((righe, k) => {
      const qui = pl.filter(p => p.club && K(p.club) === k);
      const ab = F.abbina(qui, righe);
      qui.forEach(p => { const x = ab.trovati.get(p.id); if (x) trovati.push({ p, x }); else nonRiga.push(p); });
    });
    // chi non ha la squadra di Serie A: solo se il nome è uno solo in tutto il file
    const senzaClub = pl.filter(p => !p.club);
    const ab = F.abbina(senzaClub, dati.righe);
    senzaClub.forEach(p => { const x = ab.trovati.get(p.id); if (x) trovati.push({ p, x }); });
    return { trovati, nonRiga };
  }

  async function caricaVotiLive(file) {
    if (!file) return;
    const md = S.md && S.md.id;
    if (!md) { notice('Non c’è una giornata di Serie A in corso: i voti servono alla simulazione della giornata in corso.', 'error'); return; }
    let dati;
    try {
      dati = await window.Fantacalcio.leggiVoti(new Uint8Array(await file.arrayBuffer()), file.name);
    } catch (e) {
      console.error(e);
      notice(e && e.message ? e.message : 'Non riesco a leggere il file.', 'error');
      return;
    }
    const [pl, ora] = await Promise.all([rose(), votiLive(md)]);
    const { trovati, nonRiga } = abbinaVoti(pl, dati);
    const conVoto = trovati.filter(t => t.x.voto != null).length;
    const diversa = dati.giornata && dati.giornata !== md;
    const el = sheet(`<div class="sheet-h"><div><h4>Voti della giornata</h4><p>${esc(file.name)}${dati.giornata ? ' · ' + dati.giornata + 'ª giornata' : ''} · foglio ${esc(dati.foglio || '')}</p></div></div>
      <div class="sheet-b">
        ${diversa ? `<p class="notice" style="margin:12px 0 0">Il file è della ${dati.giornata}ª giornata, ma quella in corso è la ${md}ª: controlla di aver scaricato quello giusto.</p>` : ''}
        <div class="tiles q3" style="margin-top:12px">
          ${tile(dati.squadre.length + '/20', 'squadre di Serie A che hanno giocato')}
          ${tile(conVoto, 'giocatori delle rose con il voto')}
          ${tile(trovati.length - conVoto + nonRiga.length, 'delle rose senza voto')}
        </div>
        ${nonRiga.length ? `<div class="group-h">Senza riga nel file (${nonRiga.length}): contano senza voto</div>
          <p class="small" style="margin:0">${esc(nonRiga.slice(0, 30).map(p => p.name + ' (' + p.club + ', ' + teamName(p.team_id) + ')').join(', '))}${nonRiga.length > 30 ? '…' : ''}</p>
          <p class="small muted" style="margin:6px 0 0">Di solito non sono entrati in campo. Se uno ha giocato ed è scritto in modo diverso, correggi il nome nella rosa.</p>` : ''}
        <p class="small muted" style="margin:12px 0 0">Il fantavoto è il voto più i bonus e malus della lega. Nella simulazione questi voti sono ufficiali; per gli altri ognuno scrive i suoi. Il caricamento sostituisce quello precedente${ora.meta ? ' (' + esc(quando(ora.meta.caricati_at)) + ')' : ''}.</p>
      </div>
      <div class="sheet-f"><button type="button" class="btn btn-ghost" data-act="close">Annulla</button>${ora.meta ? '<button type="button" class="btn btn-ghost" data-act="via">Togli quelli caricati</button>' : ''}<button type="button" class="btn btn-primary" data-act="go">Carica</button></div>`);
    el.addEventListener('click', async ev => {
      const via = ev.target.closest('[data-act="via"]');
      const b = ev.target.closest('[data-act="go"]');
      if (!b && !via) return;
      (b || via).disabled = true; (b || via).innerHTML = '<span class="spin"></span> ' + (b ? 'Carico…' : 'Tolgo…');
      try {
        if (via) {
          await SB.rpc('svuota_voti_live', {});
          closeSheet();
          notice('Voti della giornata tolti: nella simulazione restano solo quelli scritti da ognuno.');
          return;
        }
        const righe = trovati.map(({ p, x }) => ({
          player_id: p.id, nome: x.nome, club: x.squadra, ruolo: x.ruolo, voto: x.voto, ufficio: x.ufficio,
          gol: x.gol, assist: x.assist, amm: x.amm, esp: x.esp, gol_subiti: x.gol_subiti,
          rig_parati: x.rig_parati, rig_sbagliati: x.rig_sbagliati, autogol: x.autogol,
          fantavoto: window.Simula.fantavoto(x)
        }));
        const res = await SB.rpc('import_voti_live', { p: { matchday: md, file: file.name, giornata: dati.giornata, squadre: dati.squadre, righe } });
        closeSheet();
        notice(`Voti caricati: ${res.righe} giocatori delle rose, ${res.squadre} squadre di Serie A. Li vedi nella simulazione (Giornata → Partite, tocca una partita).`);
      } catch (e) {
        console.error(e);
        closeSheet();
        notice(NON_CE(e) ? 'Manca la tabella dei voti: esegui db/14_voti_live.sql nel SQL Editor di Supabase, poi riprova.'
          : (e && e.message ? e.message : 'Caricamento non riuscito.'), 'error');
      }
    });
  }

  // -------------------------------------------------------- statistiche di lega
  const nomeConGiornata = (id, r) => teamName(id) + (r ? ' · ' + r + 'ª giornata' : '');
  const lista = (righe, mappa) => `<div class="plist">${righe.map((r, i) => {
    const m = mappa(r, i);
    return `<div class="prow"><span class="pos muted" style="text-align:right">${m.pos != null ? m.pos : i + 1}</span>
      <span class="who"><b>${esc(m.titolo)}</b><span>${esc(m.sotto)}</span></span>
      <span class="val"><b>${esc(m.valore)}</b>${m.nota ? `<span>${esc(m.nota)}</span>` : ''}</span></div>`;
  }).join('')}</div>`;

  async function vistaStatLega() {
    const u = ultima();
    if (!u) return '<div class="card"><p class="empty">Ancora nessuna giornata caricata.</p></div>';
    const [ps, sc, rtU, cdl, rt, voti] = await Promise.all([statGiocatori(), marcatori(), tabellini(u.id),
      classifiche('cdl_giornata'), tabelliniTutti(), votiTutti()]);
    const C = window.Calcoli;
    const maxPres = Math.max.apply(null, [1].concat(ps.map(p => nz(p.presenze))));
    const conPres = ps.filter(p => nz(p.presenze) >= Math.max(1, Math.ceil(maxPres / 2)));
    const perFanta = conPres.slice().sort((a, b) => nz(b.fantamedia) - nz(a.fantamedia)).slice(0, 10);
    const perVoto = conPres.slice().sort((a, b) => nz(b.media) - nz(a.media)).slice(0, 10);
    const bomber = sc.filter(x => nz(x.gol) > 0).slice(0, 15);
    const prestazioni = [].concat.apply([], rtU.map(t => (t.formazione || []).filter(x => x.giocato)
      .map(x => ({ nome: x.nome, squadra: teamName(t.team_id), fantavoto: x.fantavoto, voto: x.voto }))))
      .sort((a, b) => nz(b.fantavoto) - nz(a.fantavoto)).slice(0, 8);
    const squadre = rtU.slice().sort((a, b) => nz(b.punteggio) - nz(a.punteggio));

    // record e curiosità
    // a pari merito ci sono tutti: ogni record è una lista
    const rec = C.record(S.matches, cdl);
    const sr = C.serieRecord(S.matches, S.teams.map(t => t.id));
    const partita = m => `${teamName(m.casa)} ${m.gol_casa}–${m.gol_fuori} ${teamName(m.fuori)} · ${m.round}ª`;
    const lato = x => `${teamName(x.team_id)} ${x.gf}–${x.gs} con ${teamName(x.avversario)} · ${x.round}ª`;
    const voce = (titolo, a, riga, valore, nota) => a.length && { titolo, sotto: a.map(riga), valore: valore(a[0]), nota };
    const voci = [
      voce('Punteggio più alto', rec.piu_alto, x => nomeConGiornata(x.team_id, x.round), x => n1(x.v)),
      voce('Punteggio più basso', rec.piu_basso, x => nomeConGiornata(x.team_id, x.round), x => n1(x.v)),
      voce('Vittoria più larga', rec.vittoria_larga, partita, m => Math.abs(m.gol_casa - m.gol_fuori) + ' gol', 'di scarto'),
      voce('Partita con più gol', rec.piu_gol, partita, m => (m.gol_casa + m.gol_fuori) + ' gol'),
      voce('Sconfitta più beffarda', rec.sconfitta_beffa, lato, x => n1(x.v), 'punti, e ha perso'),
      voce('Vittoria più fortunata', rec.vittoria_fortuna, lato, x => n1(x.v), 'punti, e ha vinto'),
      sr.vittorie.squadre.length && { titolo: 'Più vittorie di fila', sotto: [sr.vittorie.squadre.map(teamName).join(', ')], valore: sr.vittorie.n, pari: sr.vittorie.squadre.length > 1 },
      sr.imbattuto.squadre.length && { titolo: 'Più partite senza perdere', sotto: [sr.imbattuto.squadre.map(teamName).join(', ')], valore: sr.imbattuto.n, pari: sr.imbattuto.squadre.length > 1 }
    ].filter(Boolean);

    // punteggi di ogni giornata
    const dist = C.distribuzione(cdl);
    const mioId = S.team ? S.team.id : null;

    // formazione ideale: punti lasciati in panchina da ogni squadra
    const ide = C.idealePerGiornata(voti, rt);
    const perSq = S.teams.map(t => {
      const x = ide.filter(i => i.team_id === t.id);
      return { id: t.id, lasciati: x.reduce((s, i) => s + i.lasciati, 0), eff: x.length ? x.reduce((s, i) => s + i.efficienza, 0) / x.length : null, n: x.length };
    }).filter(x => x.n).sort((a, b) => b.lasciati - a.lasciati);
    const giornateIde = [...new Set(ide.map(i => i.round))].length;

    return `
      <div class="card">
        <div class="sec-h"><h2>Record e curiosità</h2><span>dopo la ${u.id}ª</span></div>
        ${voci.length ? `<div class="plist">${voci.map(v => `<div class="prow" style="grid-template-columns:1fr auto">
          <span class="who"><b>${esc(v.titolo)}</b>${v.sotto.map(x => `<span>${esc(x)}</span>`).join('')}</span>
          <span class="val"><b>${esc(v.valore)}</b>${v.nota ? `<span>${esc(v.nota)}</span>` : ''}${v.sotto.length > 1 || v.pari ? '<span>a pari merito</span>' : ''}</span></div>`).join('')}</div>`
          : '<p class="empty">Servono più giornate.</p>'}
        <p class="small muted" style="margin:0">Punteggi di giornata della Coppa di Lega: la somma dei fantavoti, senza fattore campo e bonus del modulo.</p>
      </div>
      <div class="card">
        <div class="sec-h"><h3>I punteggi di ogni giornata</h3><span>dal più basso al più alto</span></div>
        ${intervalli(dist, mioId, S.team ? S.team.name : '')}
        ${numeri(['Giornata', 'Più basso', 'Mediana', 'Più alto'].concat(S.team ? [bel(S.team.name)] : []),
          dist.map(d => [d.round, n1(d.min), n1(d.mediana), n1(d.max)].concat(S.team ? [n1((d.squadre.find(x => x.team_id === mioId) || {}).v)] : [])))}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Punti lasciati in panchina</h3><span>formazione ideale</span></div>
        ${perSq.length ? barre(perSq.map(x => ({ et: teamName(x.id), v: x.lasciati, mio: isMe(x.id), nota: x.eff != null ? Math.round(x.eff * 100) + '% del massimo' : '' })))
          : '<p class="empty">Servono i voti di almeno una giornata caricata.</p>'}
        <p class="small muted" style="margin:0">Per ogni giornata: quanti punti in più avresti fatto schierando i migliori della rosa (un portiere e il modulo migliore fra quelli ammessi), rispetto ai fantavoti di chi è entrato davvero. Somma su ${giornateIde} giornat${giornateIde === 1 ? 'a' : 'e'} con il file caricato; la percentuale dice quanto del massimo possibile è stato raccolto.</p>
      </div>
      <div class="card">
        <div class="sec-h"><h3>Cannonieri</h3><span>gol reali in stagione</span></div>
        ${bomber.length ? lista(bomber, r => ({ titolo: r.nome, sotto: teamName(r.team_id), valore: r.gol, nota: r.gol_sfruttati + ' sfruttati' }))
          : '<p class="empty">Nessun gol registrato.</p>'}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Migliori fantamedie</h3><span>almeno metà delle giornate</span></div>
        ${perFanta.length ? lista(perFanta, r => ({ titolo: r.nome, sotto: bel(r.squadra) + ' · ' + r.presenze + ' presenze', valore: n1(r.fantamedia), nota: 'voto ' + n1(r.media) }))
          : '<p class="empty">Servono più giornate.</p>'}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Migliori medie voto</h3><span>senza bonus</span></div>
        ${perVoto.length ? lista(perVoto, r => ({ titolo: r.nome, sotto: bel(r.squadra), valore: n1(r.media), nota: n1(r.fantamedia) + ' di fantamedia' }))
          : '<p class="empty">Servono più giornate.</p>'}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Prestazioni della ${u.id}ª</h3><span>fantavoto più alto</span></div>
        ${prestazioni.length ? lista(prestazioni, r => ({ titolo: r.nome, sotto: r.squadra, valore: n1(r.fantavoto), nota: 'voto ' + n1(r.voto) }))
          : '<p class="empty">Nessun voto per questa giornata.</p>'}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Punteggi della ${u.id}ª</h3><span>Coppa di Lega</span></div>
        ${barre(squadre.map(t => ({ et: teamName(t.team_id), v: nz(t.punteggio), mio: isMe(t.team_id) })))}
      </div>`;
  }

  // Barre orizzontali: una misura sola, etichette sempre scritte accanto al valore.
  function barre(righe) {
    if (!righe.length) return '<p class="empty">Niente da mostrare.</p>';
    const max = Math.max.apply(null, righe.map(r => r.v)) || 1;
    return `<div class="plist">${righe.map(r => `<div class="prow" style="grid-template-columns:minmax(0,1fr) auto">
      <span class="who"><b>${esc(r.et)}</b>
        <span style="display:block;height:8px;border-radius:4px;margin-top:5px;background:${r.mio ? 'var(--chart-accent)' : 'var(--chart-mute)'};width:${Math.max(3, Math.round(r.v / max * 100))}%"></span></span>
      <span class="val"><b>${n1(r.v)}</b>${r.nota ? `<span>${esc(r.nota)}</span>` : ''}</span></div>`).join('')}</div>`;
  }


  // Colonne: una misura per giornata (es. punti lasciati in panchina). Un colore solo,
  // estremità arrotondata in cima, etichetta solo sul valore più alto.
  const passoBello = max => [1, 2, 5, 10, 20, 25, 50, 100].find(p => max / p <= 4) || 200;
  function colonne(righe, opts) {
    opts = opts || {};
    if (!righe.length) return '<p class="empty">Niente da mostrare.</p>';
    const W = 360, H = opts.h || 170, ML = 28, MR = 8, MT = 18, MB = 22;
    const vmax = Math.max.apply(null, righe.map(r => r.v));
    const passo = passoBello(Math.max(vmax, 1));
    const top = Math.max(passo, Math.ceil(vmax / passo) * passo);
    const Y = v => MT + (H - MT - MB) * (1 - v / top);
    const band = (W - ML - MR) / righe.length;
    const bw = Math.min(24, band * 0.62);
    const griglia = [];
    for (let v = 0; v <= top + 1e-9; v += passo) {
      griglia.push(`<line x1="${ML}" x2="${W - MR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1"/>` +
        `<text x="${ML - 6}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${n1(v)}</text>`);
    }
    const imax = righe.findIndex(r => r.v === vmax);
    const barre = righe.map((r, i) => {
      const x = ML + band * i + (band - bw) / 2, y = Y(Math.max(0, r.v)), b = Y(0);
      const h = b - y, rr = Math.min(4, h, bw / 2);
      const forma = h <= 0.5 ? '' : `<path d="M${x.toFixed(1)} ${b.toFixed(1)} V${(y + rr).toFixed(1)} Q${x.toFixed(1)} ${y.toFixed(1)} ${(x + rr).toFixed(1)} ${y.toFixed(1)} H${(x + bw - rr).toFixed(1)} Q${(x + bw).toFixed(1)} ${y.toFixed(1)} ${(x + bw).toFixed(1)} ${(y + rr).toFixed(1)} V${b.toFixed(1)} Z" fill="var(--chart-accent)"/>`;
      const et = (righe.length <= 12 || i % 2 === 0) ? `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(r.x)}</text>` : '';
      const val = i === imax && r.v > 0 ? `<text class="lbl" x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${n1(r.v)}</text>` : '';
      return `<g data-tt="${esc(r.tt || (opts.et || '') + ' ' + r.x + ': ' + n1(r.v))}" tabindex="0"><rect x="${(ML + band * i).toFixed(1)}" y="${MT}" width="${band.toFixed(1)}" height="${H - MT - MB}" fill="transparent"/>${forma}</g>${et}${val}`;
    }).join('');
    return `<div class="chart-wrap tt"><svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.alt || '')}">
      <line x1="${ML}" x2="${W - MR}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1"/>
      ${griglia.join('')}${barre}</svg><div class="tip" hidden></div></div>`;
  }

  // Punteggi di ogni giornata: dal più basso al più alto (baffo), la mediana (punto grigio)
  // e la squadra scelta (punto colorato).
  function intervalli(dist, mioId, nomeMio) {
    if (!dist.length) return '<p class="empty">Ancora nessun punteggio.</p>';
    const W = 360, H = 210, ML = 28, MR = 8, MT = 10, MB = 22;
    const tutti = [].concat.apply([], dist.map(d => [d.min, d.max]));
    const lo = Math.floor(Math.min.apply(null, tutti) / 5) * 5, hi = Math.ceil(Math.max.apply(null, tutti) / 5) * 5;
    const Y = v => MT + (H - MT - MB) * (1 - (v - lo) / Math.max(1, hi - lo));
    const band = (W - ML - MR) / dist.length;
    const passo = passoBello(hi - lo);
    const griglia = [];
    for (let v = Math.ceil(lo / passo) * passo; v <= hi + 1e-9; v += passo) {
      griglia.push(`<line x1="${ML}" x2="${W - MR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1"/>` +
        `<text x="${ML - 6}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${v}</text>`);
    }
    const segni = dist.map((d, i) => {
      const cx = ML + band * (i + 0.5);
      const mio = d.squadre.find(x => x.team_id === mioId);
      const tt = `Giornata ${d.round}\npiù alto ${n1(d.max)} · mediana ${n1(d.mediana)} · più basso ${n1(d.min)}` + (mio ? `\n${bel(nomeMio)}: ${n1(mio.v)}` : '');
      const et = (dist.length <= 12 || i % 2 === 0) ? `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${d.round}</text>` : '';
      return `<g data-tt="${esc(tt)}" tabindex="0"><rect x="${(ML + band * i).toFixed(1)}" y="${MT}" width="${band.toFixed(1)}" height="${H - MT - MB}" fill="transparent"/>
        <line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${Y(d.max).toFixed(1)}" y2="${Y(d.min).toFixed(1)}" stroke="var(--chart-mute)" stroke-width="2" stroke-linecap="round"/>
        <circle cx="${cx.toFixed(1)}" cy="${Y(d.mediana).toFixed(1)}" r="4" fill="var(--chart-mute)" stroke="var(--surface)" stroke-width="2"/>
        ${mio ? `<circle cx="${cx.toFixed(1)}" cy="${Y(mio.v).toFixed(1)}" r="5" fill="var(--chart-accent)" stroke="var(--surface)" stroke-width="2"/>` : ''}</g>${et}`;
    }).join('');
    return `<div class="legend"><span class="dot"><i></i>${esc(bel(nomeMio || ''))}</span><span class="dot m"><i></i>mediana della lega</span><span class="baffo"><i></i>dal più basso al più alto</span></div>
      <div class="chart-wrap tt"><svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Punteggi di ogni giornata">${griglia.join('')}${segni}</svg><div class="tip" hidden></div></div>`;
  }

  // Due barre per riga: la squadra (colore) e la media della lega (grigio)
  function coppie(righe, nome) {
    const max = Math.max.apply(null, [1].concat(righe.map(r => Math.max(nz(r.a), nz(r.b)))));
    const w = v => Math.max(2, Math.round(nz(v) / max * 100));
    return `<div class="legend"><span><i></i>${esc(bel(nome))}</span><span class="m"><i></i>media della lega</span></div>
      <div class="plist">${righe.map(r => `<div class="prow">
        <span class="badge" data-r="${esc(r.ruolo)}">${esc(r.ruolo)}</span>
        <span class="who"><b>${esc(r.et)}</b><span class="coppia"><i class="a" style="width:${w(r.a)}%"></i><i class="m" style="width:${w(r.b)}%"></i></span></span>
        <span class="val"><b>${n1(r.a)}</b><span>lega ${n1(r.b)}</span></span></div>`).join('')}</div>`;
  }

  // la tabella con i numeri del grafico, per chi non vuole (o non può) leggere il disegno
  const numeri = (intest, righe) => `<details class="numeri"><summary>Vedi i numeri</summary><div class="scroll-x"><table class="tbl">
    <thead><tr>${intest.map((h, i) => `<th class="${i ? '' : 'l'}">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${righe.map(r => `<tr>${r.map((c, i) => `<td class="${i ? '' : 'l'}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;

  // ------------------------------------------------------------------ playoff
  async function vistaPlayoff() {
    const u = ultima();
    const camp = u ? (await classifiche('campionato')).filter(r => r.round === u.id) : [];
    const p = i => camp[i - 1] ? teamName(camp[i - 1].team_id) : i + 'º classificato';
    const riga = (a, b) => `<div class="match"><span class="t">${esc(p(a))}</span><span class="score">vs</span><span class="t a">${esc(p(b))}</span></div>`;
    const tab = (intestazioni, righe) => `<div class="scroll-x"><table class="tbl"><thead><tr>${intestazioni.map(h => `<th class="l">${esc(h)}</th>`).join('')}</tr></thead><tbody>
      ${righe.map(r => `<tr>${r.map((c, i) => `<td class="l"${i === 0 ? ' style="font-weight:600"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

    return `<div class="card">
        <div class="sec-h"><h2>Playoff</h2><span>dalla 24ª di Serie A</span></div>
        <p class="small muted" style="margin:0">Quattro turni a eliminazione diretta. Il tabellone nasce dalla classifica finale delle 20 giornate a scontri diretti: chi è più in alto parte avvantaggiato, e resta avvantaggiato a ogni turno.</p>
      </div>

      <div class="card">
        <div class="sec-h"><h3>Primo turno</h3><span>andata in casa del peggio piazzato</span></div>
        <div>${[[4, 1], [3, 2], [8, 5], [7, 6]].map(([a, b]) => riga(a, b)).join('')}</div>
        <p class="small muted" style="margin:0">Accoppiamenti 4–1, 3–2, 8–5, 7–6 sulla classifica di oggi: cambieranno fino alla 20ª giornata.</p>
      </div>

      <div class="card">
        <div class="sec-h"><h3>Il vantaggio di chi gioca in casa</h3><span>si somma al punteggio</span></div>
        ${tab(['Partita', 'Vantaggio di chi è in casa'], [
          ['Andata', '2'],
          ['Ritorno', '(differenza punti + 3) ÷ 2, mai meno di 2']
        ])}
        <p class="small muted" style="margin:0">La differenza punti è quella fra le due squadre nella classifica finale del campionato. Esempio: con 7 punti di distacco, al ritorno chi è in casa parte da (7 + 3) ÷ 2 = <b>5</b>; con 0 punti di distacco il vantaggio resta 2.</p>
      </div>

      <div class="card">
        <div class="sec-h"><h3>Come finisce il doppio confronto</h3><span>niente supplementari né rigori</span></div>
        ${tab(['Esito', 'Cosa succede'], [
          ['Passa chi è meglio piazzato', 'Passa il turno, niente bella'],
          ['Perfetta parità<div class="muted small">1–1 e 1–1, 2–1 e 1–2, 2–2 e 1–1…</div>', 'Bella in campo neutro'],
          ['Passa chi è peggio piazzato', 'Bella in casa sua, se il distacco in classifica è di <b>almeno 3 punti</b>.<div class="muted small">Sotto i 3 punti passa il turno direttamente.</div>']
        ])}
      </div>

      <div class="card">
        <div class="sec-h"><h3>La bella</h3><span>quando chi passa era peggio piazzato</span></div>
        ${tab(['Come è andato il doppio confronto', 'Vantaggio nella bella', 'Punti recuperati'], [
          ['Due vittorie', '6', 'tutto il distacco'],
          ['Una vittoria e un pareggio', '4', '3/4 del distacco'],
          ['Una vittoria e una sconfitta', '2', 'metà del distacco'],
          ['Due pareggi', '2', 'metà del distacco']
        ])}
        <p class="small muted" style="margin:0">I punti recuperati riducono il distacco in classifica verso chi è stato eliminato, fino a un massimo di <b>8</b>: servono al vantaggio dei turni successivi.</p>
      </div>

      <div class="card">
        <div class="sec-h"><h3>Le giornate</h3><span>24ª–35ª di Serie A</span></div>
        <p class="small muted" style="margin:0">Ogni turno occupa due giornate più una per l'eventuale bella (24–26, 27–29, 30–32, 33–35). Se una bella non serve, quella giornata va alla Coppa: è così che semifinali e finale di Coppa possono passare da gara secca ad andata e ritorno.</p>
      </div>

      ${camp.length ? `<div class="card"><div class="sec-h"><h3>Classifica attuale</h3><span>dopo la ${u.id}ª</span></div>${tabellaCampionato(camp, true)}
        <p class="small muted" style="margin:0">Il tabellone sopra usa questa classifica: diventerà definitivo dopo la 20ª giornata.</p></div>` : ''}`;
  }

  // ------------------------------------------------------------------- albo
  async function vistaAlbo() {
    const a = await alboDoro();
    const conta = {};
    a.forEach(r => ['campionato', 'coppa', 'coppa_lega', 'supercoppa'].forEach(k => {
      const v = r[k];
      if (!v) return;
      conta[v] = conta[v] || { n: 0, campionato: 0 };
      conta[v].n++;
      if (k === 'campionato') conta[v].campionato++;
    }));
    const bacheca = Object.keys(conta).map(k => ({ nome: k, n: conta[k].n, c: conta[k].campionato }))
      .sort((x, y) => y.c - x.c || y.n - x.n).slice(0, 12);
    return `<div class="stack">
      <div class="card">
        <div class="sec-h"><h2>Bacheca</h2><span>trofei di sempre</span></div>
        <div class="plist">${bacheca.map((b, i) => `<div class="prow" style="grid-template-columns:20px 1fr auto">
          <span class="pos muted">${i + 1}</span>
          <span class="who"><b>${esc(b.nome)}</b><span>${b.c} campionat${b.c === 1 ? 'o' : 'i'}</span></span>
          <span class="val"><b>${b.n}</b><span>trofei</span></span></div>`).join('')}</div>
      </div>
      <div class="card">
        <div class="sec-h"><h2>Albo d’oro</h2><span>${a.length} stagioni</span></div>
        <div class="scroll-x"><table class="tbl"><thead><tr><th class="l">Stagione</th><th class="l">Campionato</th><th class="l">Coppa</th><th class="l">C. di Lega</th><th class="l">Supercoppa</th></tr></thead><tbody>
          ${a.map(r => `<tr><td class="l nm">${esc(r.stagione)}</td><td class="l">${esc(r.campionato || '')}</td><td class="l">${esc(r.coppa || '')}</td><td class="l">${esc(r.coppa_lega || '')}</td><td class="l">${esc(r.supercoppa || '')}</td></tr>`).join('')}
        </tbody></table></div>
      </div>
    </div>`;
  }

  // ------------------------------------------------------------------ premi
  function vistaPremi() {
    const riga = (a, b) => `<div class="prow" style="grid-template-columns:1fr auto"><span class="who"><b>${esc(a)}</b></span><span class="val"><b>${esc(b)}</b></span></div>`;
    return `<div class="stack">
      <div class="card">
        <div class="sec-h"><h2>Montepremi</h2><span>25 euro a squadra · 200 euro in totale</span></div>
        <div class="group-h">Campionato</div>
        <div class="plist">${riga('1º dopo le 20 giornate', '5 €')}${riga('1º classificato', '70 €')}${riga('2º classificato', '40 €')}${riga('3º classificato', '20 €')}${riga('4º classificato', '10 €')}</div>
        <div class="group-h">Coppa di Lega</div>
        <div class="plist">${riga('1º classificato', '20–25 €')}${riga('2º classificato', '10–15 €')}${riga('3º classificato', '5 €')}</div>
        <div class="group-h">Coppa e Supercoppa</div>
        <div class="plist">${riga('Coppa, 1º', '5–10 €')}${riga('Coppa, 2º', '0–5 €')}${riga('Supercoppa', '5 €')}</div>
        <p class="small muted" style="margin:0">Gli importi di Coppa e Coppa di Lega dipendono da come si sviluppa il calendario: più turni si giocano con andata e ritorno, più pesa la Coppa.</p>
      </div>
      <div class="card">
        <div class="sec-h"><h2>Crediti per la prossima stagione</h2><span>si portano al mercato</span></div>
        <div class="plist">
          ${riga('Campionato: 1º stagione regolare', '5')}${riga('Campionato: 1º / 2º / 3º / 4º', '15 / 8 / 4 / 2')}
          ${riga('Coppa di Lega: 1º / 2º / 3º / 4º', '10 / 6 / 3 / 1')}
          ${riga('Coppa: 1º / 2º', '4 / 1')}${riga('Supercoppa: 1º', '1')}
        </div>
      </div>
      <div class="card">
        <div class="sec-h"><h2>Come si fanno i gol</h2><span>dal punteggio al risultato</span></div>
        <p class="small muted" style="margin:0">Il punteggio di giornata è la somma dei fantavoti, più 2 se giochi in casa, più il bonus che ti lascia il modulo dell’avversario
        (3-4-3 +1,5 · 4-3-3 +1 · 3-5-2 +0,5 · 4-4-2 0 · 5-3-2 −0,5 · 4-5-1 −1 · 5-4-1 −1,5).
        Sotto 66 nessun gol, poi un gol ogni 6 punti: 66–71,5 uno, 72–77,5 due, e così via.</p>
      </div>
    </div>`;
  }

  // ----------------------------------------------------------- caricamento xls
  async function caricaGiornata(file) {
    if (!file) return;
    let dati;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      dati = Giornata.parse(bytes, file.name);
    } catch (e) {
      console.error(e);
      notice(e && e.message ? e.message : 'Non riesco a leggere il file.', 'error');
      return;
    }
    const giocate = dati.calendario.filter(m => m.giocata).length;
    // una giornata passata, caricata dopo una più recente (per recuperare quelle mancanti)
    const ultimaCaricata = S.rounds.filter(r => r.caricata_at && r.id !== dati.giornata).reduce((m, r) => Math.max(m, r.id), 0);
    const passata = ultimaCaricata > dati.giornata;
    const mercato = passata ? '' : await mercatoNelFile(dati);
    const el = sheet(`<div class="sheet-h"><div><h4>Caricare la giornata ${dati.giornata}?</h4><p>${esc(file.name)}</p></div></div>
      <div class="sheet-b">
        <div class="tiles" style="margin-top:12px">
          ${tile(dati.giornata, 'giornata di lega')}
          ${tile(dati.serie_a + 'ª', 'di Serie A')}
          ${tile(giocate, 'partite giocate')}
          ${tile(dati.voti.length, 'voti')}
        </div>
        <div class="plist" style="margin-top:12px">
          ${dati.squadre_giornata.map(t => `<div class="prow" style="grid-template-columns:1fr auto">
            <span class="who"><b>${esc(bel(t.squadra))}</b><span>${esc(t.modulo || '')} · ${t.gol_fatti != null ? t.gol_fatti + '–' + t.gol_subiti + ' con ' + esc(t.avversario || '') : 'senza partita'}</span></span>
            <span class="val"><b>${n1(t.punteggio)}</b><span>punteggio</span></span></div>`).join('')}
        </div>
        ${passata ? `<p class="small" style="margin:12px 0 0"><b>È una giornata passata</b>: è già caricata la ${ultimaCaricata}ª. Aggiorno solo i dati della ${dati.giornata}ª (voti, tabellini, classifiche di quella giornata) e i risultati fino a lì; i risultati delle giornate dopo e i costi delle rose restano quelli dell'ultimo file.</p>` : ''}
        ${mercato}
        <p class="small muted" style="margin:12px 0 0">Vengono aggiornati risultati, classifiche, voti, marcatori, rose, crediti e svincolati.
        Le formazioni salvate in Schiera restano dove sono: se non coincidono con il file te lo dico.</p>
      </div>
      <div class="sheet-f"><button type="button" class="btn btn-ghost" data-act="close">Annulla</button><button type="button" class="btn btn-primary" data-act="go">Carica</button></div>`);
    el.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'close') { closeSheet(); return; }
      b.disabled = true; b.innerHTML = '<span class="spin"></span> Carico…';
      try {
        const res = await SB.rpc('import_round', { p: dati });
        closeSheet();
        S.cache = {};
        await caricaBase();
        S.giornataScelta = res.giornata;
        render();
        const diff = res.differenze || [];
        // mercato: il LISTONE del file e il controllo delle rose (non per una giornata passata)
        let roseDiverse = [];
        if (!res.passata) {
          try {
            const m = await SB.rpc('mercato_dal_file', { p_round: res.giornata, p_rose: dati.rose, p_listone: dati.listone || [] });
            roseDiverse = m.differenze || [];
            S.cache = {};
            if (m.riportate) notice(m.riportate + (m.riportate === 1 ? ' operazione di mercato risulta' : ' operazioni di mercato risultano') + ' nel file: crediti allineati.');
          } catch (e) { if (!NON_CE(e)) console.error(e); }
        }
        notice('Giornata ' + res.giornata + (res.passata ? ' (passata)' : '') + ' caricata: ' + res.partite + ' partite, ' + res.voti + ' voti, ' + res.classifiche + ' righe di classifica.');
        if (diff.length || roseDiverse.length) mostraDifferenze(diff, roseDiverse);
      } catch (e) {
        console.error(e);
        closeSheet();
        notice(NON_CE(e)
          ? 'Manca la parte di database della stagione: esegui db/08_stagione.sql nel SQL Editor di Supabase, poi riprova.'
          : (e && e.message ? e.message : 'Caricamento non riuscito.'), 'error');
      }
    });
  }

  function mostraDifferenze(diff, rose) {
    rose = rose || [];
    const daMercato = rose.filter(r => r.operazione), altre = rose.filter(r => !r.operazione);
    const formazioni = diff.length ? `${rose.length ? '<div class="group-h" style="font-size:13px">Formazioni</div>' : ''}
        <p class="small muted" style="margin:0 0 6px">${diff.length} squadr${diff.length === 1 ? 'a' : 'e'}: nel file risulta una formazione diversa da quella salvata nell’app.</p>
        ${diff.map(d => `<div class="group-h">${esc(d.squadra)}</div>
        <p class="small" style="margin:0"><b>Nell’app:</b> ${esc((d.nell_app || []).join(', '))}</p>
        <p class="small" style="margin:4px 0 10px"><b>Nel file:</b> ${esc((d.nel_file || []).join(', '))}</p>`).join('')}
        <p class="small muted">Vale il file: è quello con cui sono stati calcolati i punteggi. La formazione salvata resta nello storico di Schiera.</p>` : '';
    const riga = r => `<div class="prow" style="grid-template-columns:1fr auto"><span class="who"><b>${esc(teamName(r.team_id))} · posto ${r.slot}</b>
        <span>nel file ${esc(r.nel_file || 'nessuno')}, sul sito ${esc(r.sul_sito || 'nessuno')}</span></span><span class="val"></span></div>`;
    const roseHtml = rose.length ? `<div class="group-h" style="font-size:13px">Rose</div>
        ${daMercato.length ? `<p class="small" style="margin:0 0 4px"><b>Operazioni di mercato non ancora nel file</b> (${daMercato.length}): riportale nell’Excel, l’elenco è in Mercato → Operazioni.</p>
          <div class="plist">${daMercato.map(riga).join('')}</div>` : ''}
        ${altre.length ? `<p class="small" style="margin:10px 0 4px"><b>Rose diverse fra file e sito</b> (${altre.length}): se è giusto il file, allinea il sito con "Aggiorna le rose da un .xls".</p>
          <div class="plist">${altre.map(riga).join('')}</div>` : ''}` : '';
    const titolo = diff.length && rose.length ? 'Da controllare' : diff.length ? 'Formazioni diverse' : 'Rose diverse';
    sheet(`<div class="sheet-h"><div><h4>${titolo}</h4><p>Il file di giornata e il sito non dicono la stessa cosa</p></div></div>
      <div class="sheet-b">${formazioni}${roseHtml}</div>
      <div class="sheet-f"><button type="button" class="btn btn-primary" data-act="close">Ho capito</button></div>`);
  }


  // ------------------------------------------------------------- una squadra
  const esitoDi = (m, id) => {
    if (m.gol_casa == null) return null;
    const mio = m.casa === id ? m.gol_casa : m.gol_fuori;
    const suo = m.casa === id ? m.gol_fuori : m.gol_casa;
    return mio > suo ? 'v' : mio === suo ? 'n' : 'p';
  };

  // la forma: gli ultimi risultati, il più recente a destra
  const forma = (ris, n) => `<span class="forma">${ris.slice(-(n || 5)).map(r =>
    `<span class="esito ${r.esito}" title="${esc(teamName(r.avversario) + ' ' + r.gf + '–' + r.gs + ', giornata ' + r.round)}">${r.esito.toUpperCase()}</span>`).join('')}</span>`;
  const inCorso = se => !se.in_corso ? '' : se.in_corso.n + ' ' + ({ v: se.in_corso.n === 1 ? 'vittoria' : 'vittorie', n: se.in_corso.n === 1 ? 'pareggio' : 'pareggi', p: se.in_corso.n === 1 ? 'sconfitta' : 'sconfitte' })[se.in_corso.esito] + ' di fila';

  // ---------------------------------------------------- una squadra: panoramica
  async function vistaSquadra(id) {
    const u = ultima();
    const t = teamById(id);
    if (!u || !t) return '<div class="card"><p class="empty">Ancora nessuna giornata caricata.</p></div>';
    const [camp, cdl, sfiga, ps] = await Promise.all([
      classifiche('campionato'), classifiche('coppa_lega'), classifiche('sfigometro'), statGiocatori()
    ]);
    const mia = camp.filter(r => r.round === u.id).find(r => r.team_id === id) || {};
    const c = cdl.filter(r => r.round === u.id).find(r => r.team_id === id) || {};
    const sf = sfiga.filter(r => r.round === u.id).find(r => r.team_id === id) || {};
    const d = mia.dati || {};
    const mie = partiteDi(id).filter(m => m.gol_casa != null);
    const ris = window.Calcoli.risultati(S.matches, id);
    const se = window.Calcoli.serie(ris.map(r => r.esito));
    const migliori = ps.filter(p => p.team_id === id && nz(p.presenze) > 0)
      .sort((a, b) => nz(b.fantamedia) - nz(a.fantamedia)).slice(0, 6);
    const prossima = partiteDi(id).filter(m => m.gol_casa == null)[0];

    return `<div class="card">
        <div class="sec-h"><h2>${esc(bel(t.name))}</h2><span>dopo la ${u.id}ª</span></div>
        <div class="tiles">
          ${tile(mia.pos ? mia.pos + 'º' : '—', 'in campionato')}
          ${tile(n1(mia.valore), 'punti')}
          ${tile(nz(d.gf) + '-' + nz(d.gs), 'gol')}
          ${tile(n1((c.dati || {}).media), 'media a giornata')}
          ${tile(c.pos ? c.pos + 'º' : '—', 'in Coppa di Lega')}
          ${tile(sf.pos ? sf.pos + 'º' : '—', 'nello sfigometro')}
        </div>
        ${ris.length ? `<div class="riga-forma"><span class="small muted">Ultime partite</span>${forma(ris, 5)}<span class="small muted">${esc(inCorso(se))}</span></div>` : ''}
        ${prossima ? `<p class="small muted" style="margin:0">Prossima: <b>${esc(prossima.casa ? teamName(prossima.casa) : 'da definire')}</b> – <b>${esc(prossima.fuori ? teamName(prossima.fuori) : 'da definire')}</b> (giornata ${prossima.round})</p>` : ''}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Le partite</h3><span>${mie.length} giocate</span></div>
        <div class="plist">${mie.map(m => {
          const e = esitoDi(m, id);
          const avv = m.casa === id ? m.fuori : m.casa;
          const mio = m.casa === id ? m.gol_casa : m.gol_fuori, suo = m.casa === id ? m.gol_fuori : m.gol_casa;
          return `<div class="prow" style="grid-template-columns:20px 1fr auto">
            <span class="esito ${e}">${e.toUpperCase()}</span>
            <span class="who"><b>${esc(teamName(avv))}</b><span>giornata ${m.round} · ${m.casa === id ? 'in casa' : 'in trasferta'}</span></span>
            <span class="val"><b>${mio}–${suo}</b><span>${n1(m.casa === id ? m.totale_casa : m.totale_fuori)}</span></span></div>`;
        }).join('')}</div>
      </div>
      <div class="card">
        <div class="sec-h"><h3>I migliori della rosa</h3><span>per fantamedia</span></div>
        <div class="plist">${migliori.map(p => `<div class="prow">
          <span class="badge" data-r="${esc(p.ruolo)}">${esc(p.ruolo)}</span>
          <span class="who"><b>${esc(p.nome)}</b><span>${p.presenze} presenz${p.presenze === 1 ? 'a' : 'e'}</span></span>
          <span class="val"><b>${n1(p.fantamedia)}</b><span>voto ${n1(p.media)}</span></span></div>`).join('')}</div>
        <a class="linkish" href="#/squadre/statistiche">tutte le statistiche della squadra</a>
      </div>`;
  }

  // -------------------------------------------------- una squadra: statistiche
  async function vistaStatSquadra(id) {
    const u = ultima();
    const t = teamById(id);
    if (!u || !t) return '<div class="card"><p class="empty">Ancora nessuna giornata caricata.</p></div>';
    const C = window.Calcoli;
    const [cdl, camp, ps, rt, voti] = await Promise.all([classifiche('cdl_giornata'), classifiche('campionato'),
      statGiocatori(), tabelliniTutti(), votiTutti()]);
    const nome = bel(t.name);

    // 1) punteggio di giornata contro la media della lega
    const dist = C.distribuzione(cdl);
    const mie = cdl.filter(r => r.team_id === id && r.valore != null).sort((a, b) => a.round - b.round).map(r => ({ x: r.round, y: +r.valore }));
    const media = dist.map(d => ({ x: d.round, y: d.media }));
    const sopra = mie.filter(p => { const m = media.find(x => x.x === p.x); return m && p.y > m.y; }).length;
    const best = mie.reduce((m, x) => (!m || x.y > m.y ? x : m), null), worst = mie.reduce((m, x) => (!m || x.y < m.y ? x : m), null);
    const mediaMia = mie.length ? mie.reduce((s, x) => s + x.y, 0) / mie.length : null;

    // 2) posizione in classifica giornata per giornata
    const pos = C.posizioni(S.matches, S.teams.map(x => x.id), camp);

    // 3) risultati e serie
    const ris = C.risultati(S.matches, id);
    const se = C.serie(ris.map(r => r.esito));

    // 4) chi porta i punti
    const rep = C.reparti(rt);
    const r4 = rep.squadre.get(id);
    const miei = ps.filter(p => p.team_id === id && nz(p.presenze) > 0);
    const maxP = Math.max.apply(null, [1].concat(miei.map(p => nz(p.presenze))));
    const regolari = miei.filter(p => nz(p.presenze) >= Math.max(1, Math.ceil(maxP / 2)));
    const top = regolari.slice().sort((a, b) => nz(b.fantamedia) - nz(a.fantamedia)).slice(0, 3);
    const flop = regolari.slice().sort((a, b) => nz(a.fantamedia) - nz(b.fantamedia)).filter(p => !top.includes(p)).slice(0, 3);
    const bonus = miei.map(p => Object.assign({}, p, { bonus: p.bonus_netti != null ? +p.bonus_netti : (nz(p.fantamedia) - nz(p.media)) * nz(p.presenze) }))
      .filter(p => p.bonus > 0).sort((a, b) => b.bonus - a.bonus).slice(0, 5);
    const presenze = miei.slice().sort((a, b) => nz(b.presenze) - nz(a.presenze)).slice(0, 5);

    // 5) formazione ideale
    const ide = C.idealePerGiornata(voti.filter(v => v.team_id === id), rt.filter(x => x.team_id === id));
    const lasciati = ide.reduce((s, x) => s + x.lasciati, 0);
    const eff = ide.length ? ide.reduce((s, x) => s + x.efficienza, 0) / ide.length : null;
    const peggio = ide.reduce((m, x) => (!m || x.lasciati > m.lasciati ? x : m), null);
    const ultimaIde = ide[ide.length - 1];

    const persona = (p, val, nota) => `<div class="prow">
      <span class="badge" data-r="${esc(p.ruolo)}">${esc(p.ruolo)}</span>
      <span class="who"><b>${esc(p.nome)}</b><span>${p.presenze} presenz${p.presenze === 1 ? 'a' : 'e'}</span></span>
      <span class="val"><b>${val}</b>${nota ? `<span>${nota}</span>` : ''}</span></div>`;

    return `<div class="card">
        <div class="sec-h"><h2>Punteggio di giornata</h2><span>${esc(nome)} contro la media</span></div>
        <div class="tiles q4">
          ${tile(n1(mediaMia), 'media a giornata')}
          ${tile(best ? n1(best.y) : '—', best ? 'il più alto, ' + best.x + 'ª' : 'il più alto')}
          ${tile(worst ? n1(worst.y) : '—', worst ? 'il più basso, ' + worst.x + 'ª' : 'il più basso')}
          ${tile(sopra + '/' + mie.length, 'sopra la media')}
        </div>
        ${grafico([{ nome: t.name, evidenzia: true, punti: mie }, { nome: 'Media lega', et: 'Lega', evidenzia: true, colore: 'mute', punti: media }], { alt: 'Punteggio di ogni giornata contro la media della lega' })}
        ${numeri(['Giornata', nome, 'Media lega'], mie.map(p => [p.x, n1(p.y), n1((media.find(x => x.x === p.x) || {}).y)]))}
      </div>
      <div class="card">
        <div class="sec-h"><h3>In classifica</h3><span>posizione dopo ogni giornata</span></div>
        ${grafico(S.teams.map(x => ({ nome: x.name, evidenzia: x.id === id, punti: pos.get(x.id) || [] })), { inverti: true, dominio: [1, S.teams.length], passo: 1, alt: 'Posizione in campionato giornata per giornata' })}
        <p class="small muted" style="margin:0">In alto il primo posto. In evidenza ${esc(nome)}; in grigio le altre.</p>
        ${numeri(['Giornata', nome], (pos.get(id) || []).map(p => [p.x, p.y + 'º']))}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Risultati</h3><span>${ris.length} partite</span></div>
        ${ris.length ? `<div class="riga-forma">${forma(ris, 20)}</div>` : '<p class="empty">Nessuna partita giocata.</p>'}
        <div class="tiles q4">
          ${tile(se.vittorie, 'vittorie di fila, al massimo')}
          ${tile(se.imbattuto, 'partite senza perdere')}
          ${tile(se.senza_vittorie, 'partite senza vincere')}
          ${tile(se.in_corso ? se.in_corso.n : '—', se.in_corso ? inCorso(se) + ', ora' : 'serie in corso')}
        </div>
      </div>
      <div class="card">
        <div class="sec-h"><h3>Chi porta i punti</h3><span>fantapunti a giornata per reparto</span></div>
        ${r4 ? coppie([['P', 'Portiere'], ['D', 'Difesa'], ['C', 'Centrocampo'], ['A', 'Attacco']].map(([k, et]) => ({ ruolo: k, et, a: r4[k], b: rep.lega[k] })), t.name)
          + `<p class="small muted" style="margin:0">Somma dei fantavoti di chi è entrato, reparto per reparto, in media su ${r4.giornate} giornat${r4.giornate === 1 ? 'a' : 'e'} con il file caricato.</p>`
          : '<p class="empty">Servono le formazioni di almeno una giornata caricata.</p>'}
        ${top.length ? `<div class="group-h">I migliori</div><div class="plist">${top.map(p => persona(p, n1(p.fantamedia), 'voto ' + n1(p.media))).join('')}</div>` : ''}
        ${flop.length ? `<div class="group-h">I meno brillanti</div><div class="plist">${flop.map(p => persona(p, n1(p.fantamedia), 'voto ' + n1(p.media))).join('')}</div>` : ''}
        ${bonus.length ? `<div class="group-h">Più bonus</div><div class="plist">${bonus.map(p => persona(p, '+' + n1(p.bonus), 'fantavoto meno voto')).join('')}</div>` : ''}
        ${presenze.length ? `<div class="group-h">Più presenze</div><div class="plist">${presenze.map(p => persona(p, p.presenze, 'presenze')).join('')}</div>` : ''}
        <p class="small muted" style="margin:0">Fantamedie di chi ha giocato almeno metà delle giornate del più presente della rosa.</p>
      </div>
      <div class="card">
        <div class="sec-h"><h3>Formazione ideale</h3><span>punti lasciati in panchina</span></div>
        ${ide.length ? `<div class="tiles q3">
            ${tile(n1(lasciati), 'punti lasciati in tutto')}
            ${tile(eff != null ? Math.round(eff * 100) + '%' : '—', 'del massimo raccolto')}
            ${tile(peggio ? n1(peggio.lasciati) : '—', peggio ? 'il massimo, ' + peggio.round + 'ª' : 'il massimo')}
          </div>
          ${colonne(ide.map(x => ({ x: x.round, v: x.lasciati, tt: 'Giornata ' + x.round + '\nfatti ' + n1(x.fatto) + ' · ideale ' + n1(x.ideale) + ' (' + x.modulo_ideale + ')\nlasciati in panchina ' + n1(x.lasciati) })), { alt: 'Punti lasciati in panchina, giornata per giornata' })}
          ${ultimaIde && ultimaIde.migliori_fuori.length ? `<p class="small" style="margin:0">Nella ${ultimaIde.round}ª, nella formazione ideale (${esc(ultimaIde.modulo_ideale)}) c'erano anche: ${esc(ultimaIde.migliori_fuori.map(g => g.nome + ' ' + n1(g.fantavoto)).join(', '))}.</p>` : ''}
          ${numeri(['Giornata', 'Fatti', 'Ideale', 'Modulo', 'Lasciati'], ide.map(x => [x.round, n1(x.fatto), n1(x.ideale), x.modulo_ideale, n1(x.lasciati)]))}`
          : '<p class="empty">Servono i voti di almeno una giornata caricata.</p>'}
        <p class="small muted" style="margin:0">La formazione ideale prende i migliori di chi ha giocato: un portiere e il modulo che dà più punti fra quelli ammessi. Il confronto è con i fantavoti di chi è entrato davvero, senza fattore campo e bonus del modulo.</p>
      </div>`;
  }

  // ------------------------------------------------- una squadra: testa a testa
  async function vistaConfronto(a) {
    const u = ultima();
    if (!u) return '<div class="card"><p class="empty">Ancora nessuna giornata caricata.</p></div>';
    const b = S.confrontoB && S.confrontoB !== a ? S.confrontoB : (S.teams.find(t => t.id !== a) || {}).id;
    const ta = teamById(a), tb = teamById(b);
    const [perGiornata, camp] = await Promise.all([classifiche('cdl_giornata'), classifiche('campionato')]);
    const pg = id => perGiornata.filter(r => r.team_id === id).sort((x, y) => x.round - y.round).map(r => ({ x: r.round, y: +r.valore }));
    const serieA = pg(a), serieB = pg(b);
    const scontri = S.matches.filter(m => m.gol_casa != null &&
      ((m.casa === a && m.fuori === b) || (m.casa === b && m.fuori === a)));
    const vinte = id => scontri.filter(m => esitoDi(m, id) === 'v').length;
    const pari = scontri.filter(m => esitoDi(m, a) === 'n').length;
    const media = s => (s.length ? s.reduce((x, p) => x + p.y, 0) / s.length : null);
    const meglio = () => {
      let na = 0, nb = 0;
      serieA.forEach((p, i) => { const q = serieB[i]; if (!q) return; if (p.y > q.y) na++; else if (q.y > p.y) nb++; });
      return na + '–' + nb;
    };
    const sel = `<select data-conf="b" style="padding:9px 10px;border:1px solid var(--line);border-radius:12px;background:var(--surface-2);color:inherit;flex:1;min-width:0">
      ${S.teams.filter(t => t.id !== a).map(t => `<option value="${t.id}" ${t.id === b ? 'selected' : ''}>${esc(bel(t.name))}</option>`).join('')}</select>`;

    return `<div class="card">
        <div class="sec-h"><h2>Testa a testa</h2><span>dopo la ${u.id}ª</span></div>
        <div style="display:flex;gap:8px;align-items:center"><b style="flex:1;min-width:0">${esc(bel(ta ? ta.name : ''))}</b><span class="muted">contro</span>${sel}</div>
        <div class="tiles q4">
          ${tile(vinte(a) + '–' + pari + '–' + vinte(b), 'scontri diretti')}
          ${tile(n1(media(serieA)), 'media ' + bel(ta ? ta.name : ''))}
          ${tile(n1(media(serieB)), 'media ' + bel(tb ? tb.name : ''))}
          ${tile(meglio(), 'giornate vinte')}
        </div>
      </div>
      <div class="card">
        <div class="sec-h"><h3>Punteggi a confronto</h3><span>giornata per giornata</span></div>
        ${grafico([
          { nome: ta ? ta.name : '', evidenzia: true, punti: serieA },
          { nome: tb ? tb.name : '', evidenzia: true, colore: 'b', punti: serieB }
        ], { alt: 'Punteggi di giornata a confronto' })}
        ${numeri(['Giornata', bel(ta ? ta.name : ''), bel(tb ? tb.name : '')], serieA.map(p => [p.x, n1(p.y), n1((serieB.find(q => q.x === p.x) || {}).y)]))}
      </div>
      <div class="card">
        <div class="sec-h"><h3>Precedenti</h3><span>${scontri.length} partit${scontri.length === 1 ? 'a' : 'e'}</span></div>
        ${scontri.length ? '<div>' + scontri.map(m => rigaPartita(m)).join('') + '</div>'
          : '<p class="empty">Non si sono ancora incontrate.</p>'}
      </div>
      <div class="card">
        <div class="sec-h"><h3>In classifica</h3><span>campionato</span></div>
        ${tabellaCampionato(camp.filter(r => r.round === u.id && (r.team_id === a || r.team_id === b)), true)}
      </div>`;
  }

  // ------------------------------------------------------------------ squadre
  async function sezioneSquadre() {
    const tab = ['rosa', 'statistiche', 'confronto'].includes(S.sotto) ? S.sotto : '';
    const id = S.squadraScelta || (S.team && S.team.id) || (S.teams[0] || {}).id;
    const corpo = tab === 'rosa' ? await vistaRosa(id) : tab === 'statistiche' ? await vistaStatSquadra(id)
      : tab === 'confronto' ? await vistaConfronto(id) : await vistaSquadra(id);
    return `<div class="stack">
      ${schede('squadre', [{ id: '', et: 'Sintesi' }, { id: 'rosa', et: 'Rosa' }, { id: 'statistiche', et: 'Statistiche' }, { id: 'confronto', et: 'Confronto' }], tab, 'larghe')}
      <div class="chips scorre" id="sqChips">${S.teams.map(x => `<button type="button" class="chip" data-squadra="${x.id}" aria-pressed="${x.id === id}">${esc(bel(x.name))}</button>`).join('')}</div>
      ${corpo}
    </div>`;
  }

  // --------------------------------------------------------------------- lega
  async function sezioneLega() {
    const tab = ['albo', 'premi'].includes(S.sotto) ? S.sotto : '';
    const corpo = tab === 'albo' ? await vistaAlbo() : tab === 'premi' ? vistaPremi() : await vistaStatLega();
    return `<div class="stack">
      ${schede('lega', [{ id: '', et: 'Statistiche' }, { id: 'albo', et: 'Albo d’oro' }, { id: 'premi', et: 'Premi' }], tab, 'larghe')}
      ${corpo}
    </div>`;
  }

  // ------------------------------------------------------------------ mercato
  // Svincolati: il LISTONE del file di giornata con le statistiche di Fantacalcio.it.
  // Per l'amministratore, le operazioni (db/13_mercato_operazioni.sql): in una sola
  // operazione svincoli, acquisti dagli svincolati in qualsiasi ruolo, cessioni fra
  // squadre (uno scambio sono due cessioni) e passaggi di crediti, con i limiti delle
  // rose e i crediti controllati sul risultato. Dopo l'operazione il sito aggiorna il
  // modello delle formazioni (ROSE e LISTONE) e tiene l'elenco di quello che va
  // riportato nel file di giornata.
  const NORM = s => window.XlsFormazione ? XlsFormazione.norm(s) : String(s || '').toLowerCase().trim();
  const NOSP = s => NORM(s).replace(/ /g, '');
  const RUOLO1 = { P: 'Portiere', D: 'Difensore', C: 'Centrocampista', A: 'Attaccante' };
  const RUOLI_PL = { P: 'portieri', D: 'difensori', C: 'centrocampisti', A: 'attaccanti', T: 'giocatori' };
  const listone = () => carica('listone', () => tutte('listone', 'select=id,ruolo,nome,club,origine&order=id'));
  // le operazioni con i loro movimenti; senza db/13 i movimenti si ricavano dalle colonne di prima
  const operazioni = () => carica('ops', async () => {
    let ops;
    try { ops = await SB.select('market_ops', 'select=*,market_moves(*)&order=id.desc'); }
    catch (e) { ops = await forse('market_ops', 'select=*&order=id.desc'); }
    return ops.map(conMovimenti);
  });
  function conMovimenti(o) {
    const mv = (o.market_moves || []).slice().sort((a, b) => a.n - b.n);
    o.mov = mv.length ? mv : [
      { n: 1, tipo: 'svincolo', ruolo: o.ruolo, nome: o.esce_nome, club: o.esce_club, team_da: o.team_id, slot_da: o.slot,
        costo: o.costo_svincolo, costo_prima: o.esce_costo, valore_prima: o.esce_valore, formazioni: o.formazioni },
      { n: 2, tipo: 'acquisto', ruolo: o.ruolo, nome: o.entra_nome, club: o.entra_club, team_a: o.team_id, slot_a: o.slot, costo: o.costo_acquisto }
    ].filter(x => x.nome);
    o.cred = o.crediti || (o.team_id ? [{ team_id: o.team_id, prima: o.crediti_prima, dopo: o.crediti_dopo }] : []);
    return o;
  }
  // i crediti di adesso: quelli del file meno le operazioni non ancora riportate
  const creditiOra = () => carica('crediti', async () => {
    try { return await SB.rpc('mercato_crediti', {}); } catch (e) { return null; }
  });
  // limiti delle rose (db/13): da 22 a 29 giocatori, P 3–4, D 7–10, C 7–10, A 5–7
  const LIMITI_BASE = [
    { ruolo: 'T', minimo: 22, massimo: 29, riga_da: 1, riga_a: 31 }, { ruolo: 'P', minimo: 3, massimo: 4, riga_da: 1, riga_a: 4 },
    { ruolo: 'D', minimo: 7, massimo: 10, riga_da: 5, riga_a: 14 }, { ruolo: 'C', minimo: 7, massimo: 10, riga_da: 15, riga_a: 24 },
    { ruolo: 'A', minimo: 5, massimo: 7, riga_da: 25, riga_a: 31 }];
  const limiti = () => carica('limiti', async () => {
    try { const l = await SB.select('rosa_limiti', 'select=*'); S.op13 = true; return l.length ? l : LIMITI_BASE; }
    catch (e) { S.op13 = false; return LIMITI_BASE; }
  });
  const squadraDelFile = nome => S.teams.find(t => [t.name, t.sheet_name].some(n => n && NOSP(n) === NOSP(nome))) || null;

  // le colonne delle statistiche (Fantacalcio.it); al telefono si vedono Pv, Mv, Fm e quella scelta
  const COLONNE = [
    { k: 'pv', et: 'Pv', tit: 'Partite a voto', sempre: true },
    { k: 'mv', et: 'Mv', tit: 'Media voto', sempre: true, media: true },
    { k: 'fm', et: 'Fm', tit: 'Fantamedia', sempre: true, media: true },
    { k: 'gf', et: 'Gol', tit: 'Gol fatti', noP: true },
    { k: 'gs', et: 'Gs', tit: 'Gol subiti', soloP: true },
    { k: 'ass', et: 'Ass', tit: 'Assist', noP: true },
    { k: 'rp', et: 'Rp', tit: 'Rigori parati', soloP: true },
    { k: 'amm', et: 'Amm', tit: 'Ammonizioni' },
    { k: 'esp', et: 'Esp', tit: 'Espulsioni' }
  ];
  S.mf = { ruolo: '', club: '', q: '', ord: 'fm', verso: -1 };
  // media voto e fantamedia di chi non ha mai preso un voto non contano
  const statDi = (x, k) => {
    const st = x.st;
    if (!st || st[k] == null || st[k] === '') return null;
    if ((k === 'mv' || k === 'fm') && !nz(st.pv)) return null;
    return +st[k];
  };

  // l'operazione che l'amministratore sta mettendo insieme (resta finché non la conferma)
  const opVuota = () => ({ svincoli: [], acquisti: [], cessioni: [], crediti: [], note: '' });
  S.op = opVuota();
  S.opUi = {};
  const nMov = o => o.svincoli.length + o.acquisti.length + o.cessioni.length + o.crediti.length;

  async function sezioneMercato() {
    const tab = ['operazioni', 'nuova'].includes(S.sotto) && (S.sotto !== 'nuova' || isAdmin()) ? S.sotto : '';
    const corpo = tab === 'nuova' ? await vistaNuovaOperazione() : tab ? await vistaOperazioni() : await vistaSvincolati();
    const n = nMov(S.op);
    const voci = [{ id: '', et: 'Svincolati' }, { id: 'operazioni', et: 'Operazioni' }]
      .concat(isAdmin() ? [{ id: 'nuova', et: n ? 'Operazione (' + n + ')' : 'Nuova operazione' }] : []);
    return `<div class="stack">
      ${schede('mercato', voci, tab, 'larghe')}
      ${corpo}
    </div>`;
  }

  const mercatoAssente = () => `<div class="card"><p class="empty">${isAdmin()
    ? 'Il mercato non è ancora attivo: esegui db/11_mercato.sql nel SQL Editor di Supabase, poi ricarica l’ultimo file di giornata (porta il LISTONE).'
    : 'Il mercato non è ancora attivo.'}</p></div>`;

  async function datiSvincolati() {
    const [ls, pl, f] = await Promise.all([listone(), rose(), fc()]);
    // chi è in una rosa non è svincolato, anche se il LISTONE del file non lo sa ancora
    const inRosa = new Set(pl.map(p => p.role + '|' + NORM(p.name)));
    const liberi = ls.filter(x => !inRosa.has(x.ruolo + '|' + NORM(x.nome)));
    const trovati = f.righe.length
      ? window.Fantacalcio.abbina(liberi.map(x => ({ id: x.id, name: x.nome, role: x.ruolo, club: x.club })), f.righe).trovati
      : new Map();
    return { righe: liberi.map(x => Object.assign({}, x, { st: trovati.get(x.id) || null })), f };
  }

  // per l'amministratore, in cima agli svincolati: l'operazione in corso
  const bannerOperazione = () => isAdmin() && nMov(S.op)
    ? `<a class="op-corso" href="#/mercato/nuova"><span><b>Operazione in corso</b> · ${nMov(S.op) === 1 ? '1 movimento' : nMov(S.op) + ' movimenti'}</span><span>apri ›</span></a>` : '';

  async function vistaSvincolati() {
    const { righe, f } = await datiSvincolati();
    if (S.mancanti.includes('listone')) return mercatoAssente();
    S.svinc = righe;
    if (!righe.length) {
      return `<div class="card"><div class="sec-h"><h2>Svincolati</h2></div><p class="empty">${isAdmin()
        ? 'Ancora nessuno: gli svincolati arrivano dal foglio LISTONE quando carichi il file di giornata. Ricarica l’ultimo file per vederli.'
        : 'Ancora nessuno: arrivano dal file di giornata, quando l’amministratore lo carica.'}</p></div>`;
    }
    const mf = S.mf;
    const clubs = [...new Set(righe.map(x => x.club).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (mf.club && !clubs.includes(mf.club)) mf.club = '';
    const ordini = [{ k: 'nome', et: 'Nome' }, { k: 'club', et: 'Squadra' }].concat(COLONNE.map(c => ({ k: c.k, et: c.tit })));
    const data = f.meta && f.meta.aggiornate_at ? new Date(f.meta.aggiornate_at).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) : '';
    const tabella = tabellaSvincolati();
    const fonte = f.righe.length
      ? `Statistiche di tutta la Serie A${data ? ', aggiornate al ' + esc(data) : ''}. Fonte: <a href="https://www.fantacalcio.it/statistiche-serie-a" target="_blank" rel="noopener">Fantacalcio.it</a>.`
      : (isAdmin() ? 'Le statistiche arrivano dall’Excel di Fantacalcio.it: caricalo dal menu, "Carica le medie di Fantacalcio.it".' : 'Le statistiche arrivano quando l’amministratore carica le medie di Fantacalcio.it.');
    return `${bannerOperazione()}<div class="card mercato">
      <div class="sec-h"><h2>Svincolati</h2><span id="svN">${esc(S.svConta || '')}</span></div>
      <div class="chips ruoli" role="group" aria-label="Ruolo">${['', 'P', 'D', 'C', 'A'].map(r =>
        `<button type="button" class="chip" data-mf-ruolo="${r}" aria-pressed="${mf.ruolo === r}"${r ? ` aria-label="${esc(ROLE[r])}"` : ''}>${r ? `<span class="corto">${r}</span><span class="lungo">${esc(ROLE[r])}</span>` : 'Tutti'}</button>`).join('')}</div>
      <div class="filtri">
        <select data-mf="club" aria-label="Squadra di Serie A"><option value="">Tutte le squadre</option>${clubs.map(c =>
          `<option${c === mf.club ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <input type="search" data-mf="q" placeholder="Cerca un nome" value="${esc(mf.q)}" autocomplete="off" enterkeyhint="search">
      </div>
      <div class="ordina">
        <label>Ordina per <select data-mf="ord">${ordini.map(o => `<option value="${o.k}"${o.k === mf.ord ? ' selected' : ''}>${esc(o.et)}</option>`).join('')}</select></label>
        <button type="button" class="chip" data-mf-verso>${mf.verso < 0 ? '↓ dal più alto' : '↑ dal più basso'}</button>
      </div>
      <div id="svTab">${tabella}</div>
      <p class="small muted" style="margin:0">${fonte}${isAdmin() ? ' Tocca un giocatore per prenderlo.' : ' Tocca un giocatore per tutti i suoi numeri.'}</p>
    </div>`;
  }

  function tabellaSvincolati() {
    const mf = S.mf, q = NORM(mf.q);
    const vis = (S.svinc || []).filter(x => (!mf.ruolo || x.ruolo === mf.ruolo) && (!mf.club || x.club === mf.club) && (!q || NORM(x.nome).includes(q)));
    const cols = COLONNE.filter(c => mf.ruolo === 'P' ? !c.noP : !c.soloP);
    const val = (x, k) => k === 'nome' ? NORM(x.nome) : k === 'club' ? NORM(x.club || '') : statDi(x, k);
    vis.sort((a, b) => {
      const va = val(a, mf.ord), vb = val(b, mf.ord);
      if (va == null || vb == null) {
        if (va != null) return -1;
        if (vb != null) return 1;
      } else if (va !== vb) return (va < vb ? -1 : 1) * mf.verso;
      return NORM(a.nome) < NORM(b.nome) ? -1 : 1;
    });
    const freccia = k => k === mf.ord ? (mf.verso < 0 ? ' ↓' : ' ↑') : '';
    const cls = c => (c.sempre || c.k === mf.ord ? '' : 'x') + (c.k === mf.ord ? ' ord' : '');
    const fmt = (x, c) => { const v = statDi(x, c.k); return v == null ? '—' : c.media ? n1(v) : String(v); };
    const n = vis.length, tot = (S.svinc || []).length;
    S.svConta = n === tot ? tot + ' giocatori' : n + ' di ' + tot;
    const conta = document.getElementById('svN');
    if (conta) conta.textContent = S.svConta;
    if (!n) return '<p class="empty">Nessuno svincolato con questi filtri.</p>';
    const presi = new Set(S.op.acquisti.map(a => a.listone_id));
    return `<table class="tbl svinc">
      <thead><tr>
        <th class="l" data-ord="nome" aria-sort="${mf.ord === 'nome' ? (mf.verso < 0 ? 'descending' : 'ascending') : 'none'}">Giocatore${freccia('nome')}</th>
        <th class="l pc" data-ord="club">Squadra${freccia('club')}</th>
        ${cols.map(c => `<th class="${cls(c)}" data-ord="${c.k}" title="${esc(c.tit)}" aria-sort="${c.k === mf.ord ? (mf.verso < 0 ? 'descending' : 'ascending') : 'none'}">${esc(c.et)}${freccia(c.k)}</th>`).join('')}
      </tr></thead>
      <tbody>${vis.map(x => `<tr class="clickable${presi.has(x.id) ? ' preso' : ''}" data-svinc="${x.id}" tabindex="0">
        <td class="l"><span class="gioc"><span class="badge" data-r="${esc(x.ruolo)}">${esc(x.ruolo)}</span><span><b>${esc(x.nome)}</b><span class="tel">${esc(x.club || '')}</span></span></span></td>
        <td class="l pc">${esc(x.club || '—')}</td>
        ${cols.map(c => `<td class="${cls(c)}">${fmt(x, c)}</td>`).join('')}
      </tr>`).join('')}</tbody>
    </table>`;
  }
  const ridisegnaSvincolati = () => { const t = document.getElementById('svTab'); if (t) t.innerHTML = tabellaSvincolati(); };

  // un giocatore svincolato: i suoi numeri e, per l'amministratore, "aggiungi all'operazione"
  async function apriSvincolato(id) {
    const x = (S.svinc || []).find(y => y.id === id);
    if (!x) return;
    const P = x.ruolo === 'P';
    const voci = P ? [['pv', 'partite a voto'], ['mv', 'media voto'], ['fm', 'fantamedia'], ['gs', 'gol subiti'], ['rp', 'rigori parati'], ['amm', 'ammonizioni'], ['esp', 'espulsioni'], ['au', 'autogol']]
      : [['pv', 'partite a voto'], ['mv', 'media voto'], ['fm', 'fantamedia'], ['gf', 'gol'], ['ass', 'assist'], ['r_piu', 'rigori segnati'], ['amm', 'ammonizioni'], ['esp', 'espulsioni']];
    const numeri = x.st
      ? `<div class="tiles q4 compatti" style="margin-top:12px">${voci.map(([k, et]) => { const v = statDi(x, k); return tile(v == null ? '—' : (k === 'mv' || k === 'fm') ? n1(v) : v, et); }).join('')}</div>`
      : '<p class="small muted" style="margin:12px 0 0">Nell’Excel di Fantacalcio.it non lo trovo: niente statistiche.</p>';
    const gia = S.op.acquisti.find(a => a.listone_id === x.id);
    const admin = !isAdmin() ? '' : `<div class="group-h" style="margin-top:8px">Prendilo</div>
      <div class="op-form">
        <div class="due-campi">
          <label>Per la squadra<select data-op="team"><option value="">Scegli…</option>${S.teams.map(t =>
            `<option value="${t.id}"${gia && gia.team_id === t.id ? ' selected' : ''}>${esc(bel(t.name))}</option>`).join('')}</select></label>
          <label>Costo dell’acquisto<input type="number" step="1" min="0" data-op="acquisto" value="${gia ? gia.costo : 0}"><small data-op="pen">diventa il costo in rosa · 1° anno di contratto, penale ${n1(penale(gia ? gia.costo : 0, 1))}</small></label>
        </div>
        <p class="small muted" style="margin:0">Va nell’operazione in corso (Mercato → ${nMov(S.op) ? 'Operazione' : 'Nuova operazione'}): lì aggiungi chi esce, in qualsiasi ruolo, e confermi.</p>
      </div>`;
    const el = sheet(`<div class="sheet-h"><div><h4>${esc(x.nome)}</h4><p>${esc(RUOLO1[x.ruolo] || x.ruolo)}${x.club ? ' · ' + esc(x.club) : ''} · svincolato${x.origine === 'svincolo' ? ' da poco' : ''}</p></div></div>
      <div class="sheet-b">${numeri}${admin}</div>
      <div class="sheet-f">${isAdmin()
        ? `<button type="button" class="btn btn-ghost" data-act="close">Chiudi</button><button type="button" class="btn btn-primary" data-act="go" ${gia ? '' : 'disabled'}>${gia ? 'Aggiorna l’operazione' : 'Aggiungi all’operazione'}</button>`
        : '<button type="button" class="btn btn-primary" data-act="close">Chiudi</button>'}</div>`);
    if (!isAdmin()) return;
    const team = el.querySelector('[data-op="team"]'), costo = el.querySelector('[data-op="acquisto"]'), go = el.querySelector('[data-act="go"]');
    const pen = el.querySelector('[data-op="pen"]');
    const ok = () => {
      go.disabled = !team.value || !(intero(costo.value) >= 0);
      pen.textContent = 'diventa il costo in rosa · 1° anno di contratto, penale ' + n1(penale(intero(costo.value), 1));
    };
    team.addEventListener('change', ok); costo.addEventListener('input', ok);
    go.addEventListener('click', () => {
      const a = { listone_id: x.id, team_id: team.value, costo: intero(costo.value), nome: x.nome, ruolo: x.ruolo, club: x.club };
      S.op.acquisti = S.op.acquisti.filter(y => y.listone_id !== x.id).concat([a]);
      closeSheet();
      toast(x.nome + ' nell’operazione · ' + nMov(S.op) + (nMov(S.op) === 1 ? ' movimento' : ' movimenti'));
      render();
    });
  }
  const intero = v => { const n = parseInt(v, 10); return isFinite(n) ? n : 0; };

  // ------------------------------------------------- l'operazione in costruzione
  // Lo stesso calcolo del database (rosa_fuori_limiti, crediti): chi esce, chi entra, i
  // crediti di ogni squadra toccata; i problemi bloccano la conferma.
  function simula(op, pl, cr, lim) {
    const L = new Map(lim.map(l => [l.ruolo, l]));
    const sq = new Map();
    const di = id => {
      if (!sq.has(id)) {
        const c = { P: 0, D: 0, C: 0, A: 0 };
        pl.filter(p => p.team_id === id).forEach(p => { if (c[p.role] !== undefined) c[p.role]++; });
        const k = (cr || []).find(y => y.team_id === id) || {};
        sq.set(id, { team_id: id, prima: Object.assign({}, c), dopo: Object.assign({}, c), giocatori: false,
          cred: k.crediti != null ? k.crediti : null, spesa: 0 });
      }
      return sq.get(id);
    };
    const errori = [];
    const usati = new Map();
    const usa = (k, nome) => { if (usati.has(k)) errori.push(nome + ' compare due volte'); usati.set(k, 1); };
    op.svincoli.forEach(x => {
      const p = pl.find(y => y.id === x.player_id);
      if (!p) { errori.push((x.nome || 'Un giocatore') + ' non è più in rosa'); return; }
      usa(p.id, p.name);
      const s = di(p.team_id); s.dopo[p.role]--; s.giocatori = true; s.spesa += intero(x.costo);
    });
    op.cessioni.forEach(x => {
      const p = pl.find(y => y.id === x.player_id);
      if (!p) { errori.push((x.nome || 'Un giocatore') + ' non è più in rosa'); return; }
      usa(p.id, p.name);
      if (!x.team_id) { errori.push('Cessione di ' + p.name + ': manca la squadra di arrivo'); return; }
      if (x.team_id === p.team_id) { errori.push(p.name + ' è già di ' + teamName(p.team_id)); return; }
      const a = di(p.team_id), b = di(x.team_id);
      a.dopo[p.role]--; b.dopo[p.role]++; a.giocatori = b.giocatori = true;
    });
    op.acquisti.forEach(x => {
      usa('l' + x.listone_id, x.nome);
      if (!x.team_id) { errori.push('Acquisto di ' + x.nome + ': manca la squadra'); return; }
      if (intero(x.costo) < 0) errori.push('L’acquisto di ' + x.nome + ' non può costare meno di zero');
      const s = di(x.team_id); s.dopo[x.ruolo]++; s.giocatori = true; s.spesa += intero(x.costo);
    });
    op.crediti.forEach(x => {
      if (!x.da || !x.a || x.da === x.a || !(intero(x.crediti) > 0)) { errori.push('Passaggio di crediti: servono due squadre diverse e almeno un credito'); return; }
      di(x.da).spesa += intero(x.crediti); di(x.a).spesa -= intero(x.crediti);
    });
    const squadre = [...sq.values()].sort((a, b) => teamName(a.team_id).localeCompare(teamName(b.team_id)));
    squadre.forEach(s => {
      s.problemi = [];
      const tot = c => c.P + c.D + c.C + c.A;
      s.prima.T = tot(s.prima); s.dopo.T = tot(s.dopo);
      if (s.giocatori) ['T', 'P', 'D', 'C', 'A'].forEach(r => {
        const l = L.get(r); if (!l) return;
        if (s.dopo[r] < l.minimo) s.problemi.push(RUOLI_PL[r] + ' ' + s.dopo[r] + ' (minimo ' + l.minimo + ')');
        else if (s.dopo[r] > l.massimo) s.problemi.push(RUOLI_PL[r] + ' ' + s.dopo[r] + ' (massimo ' + l.massimo + ')');
      });
      s.credDopo = s.cred != null ? s.cred - s.spesa : null;
      if (s.credDopo != null && s.credDopo < 0) s.problemi.push('crediti sotto zero (' + s.credDopo + ')');
    });
    return { squadre, errori, ok: !errori.length && squadre.every(s => !s.problemi.length) && nMov(op) > 0 };
  }

  async function vistaNuovaOperazione() {
    const [pl, cs, cr, lim] = await Promise.all([rose(), costi(), creditiOra(), limiti()]);
    if (S.mancanti.includes('listone') || S.mancanti.includes('market_ops')) return mercatoAssente();
    if (!S.op13) return `<div class="card"><p class="empty">Per le operazioni nuove (scambi, svincoli senza acquisto, acquisti in qualsiasi ruolo) esegui db/13_mercato_operazioni.sql nel SQL Editor di Supabase.</p></div>`;
    S.svinc = (await datiSvincolati()).righe;        // gli svincolati di adesso, per gli acquisti
    S.opCtx = { pl, cs, cr, lim };
    return `<div class="card" id="opBuilder">${htmlOperazione()}</div>`;
  }
  const ridisegnaOperazione = () => { const b = document.getElementById('opBuilder'); if (b && S.opCtx) b.innerHTML = htmlOperazione(); };

  function htmlOperazione() {
    const { pl, cs, cr, lim } = S.opCtx, op = S.op, ui = S.opUi;
    const sim = simula(op, pl, cr, lim);
    const opz = (sel, vuota, escludi) => `<option value="">${esc(vuota)}</option>` + S.teams.filter(t => t.id !== escludi)
      .map(t => `<option value="${t.id}"${t.id === sel ? ' selected' : ''}>${esc(bel(t.name))}</option>`).join('');
    const rcDi = p => { const c = cs.find(y => y.team_id === p.team_id && y.slot === p.slot); return c && NORM(c.nome) === NORM(p.name) ? c : null; };
    const costoDi = p => { const c = rcDi(p); return c && c.costo != null ? +c.costo : null; };
    const usati = new Set(op.svincoli.map(x => x.player_id).concat(op.cessioni.map(x => x.player_id)));
    const giocatori = (team, cosa, sel) => `<option value="">${esc(cosa)}</option>` + pl.filter(p => p.team_id === team && !usati.has(p.id))
      .sort((a, b) => a.slot - b.slot).map(p => { const c = costoDi(p), r = rcDi(p) || {};
        return `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${esc([p.role + ' · ' + p.name, c != null ? n1(c) + ' cr' : null, r.anno ? annoEt(r.anno) : null, r.valore != null ? 'penale ' + n1(r.valore) : null].filter(Boolean).join(' · '))}</option>`; }).join('');
    const badge = r => `<span class="badge" data-r="${esc(r)}">${esc(r)}</span>`;
    const togli = (k, i) => `<button type="button" class="x" data-opx="togli" data-k="${k}" data-i="${i}" aria-label="Togli">×</button>`;
    const campo = (k, i, f, v, et, min) => `<label class="costo">${esc(et)}<input type="number" step="1"${min != null ? ` min="${min}"` : ''} data-opi="${k}.${i}.${f}" value="${esc(v == null ? '' : v)}"></label>`;

    const sv = op.svincoli.map((x, i) => `<div class="mov"><span class="io out">esce</span>${badge(x.ruolo)}
      <span class="who"><b>${esc(x.nome)}</b><span>${esc([teamName(x.team_id), x.anno ? annoEt(x.anno) : null, x.penale != null ? 'penale ' + n1(x.penale) : 'svincolo'].filter(Boolean).join(' · '))}</span></span>
      <span class="ctl">${campo('svincoli', i, 'costo', x.costo, 'costo (negativo = rimborso)', null)}</span>${togli('svincoli', i)}</div>`).join('');
    const ac = op.acquisti.map((x, i) => `<div class="mov"><span class="io in">entra</span>${badge(x.ruolo)}
      <span class="who"><b>${esc(x.nome)}</b><span>${esc(x.club || 'svincolato')} · <span data-pen="acquisti.${i}">${esc(contratto({ anno: 1, valore: penale(x.costo, 1) }))}</span></span></span>
      <span class="ctl"><select data-opi="acquisti.${i}.team_id" aria-label="Squadra">${opz(x.team_id, 'Squadra…')}</select>${campo('acquisti', i, 'costo', x.costo, 'costo', 0)}</span>${togli('acquisti', i)}</div>`).join('');
    const ce = op.cessioni.map((x, i) => `<div class="mov"><span class="io">cede</span>${badge(x.ruolo)}
      <span class="who"><b>${esc(x.nome)}</b><span>da ${esc(teamName(x.da))}${x.anno ? ` · <span data-pen="cessioni.${i}">${esc(contratto({ anno: x.anno, valore: penale(x.costo, x.anno) }))}</span>` : ''}</span></span>
      <span class="ctl"><select data-opi="cessioni.${i}.team_id" aria-label="Squadra di arrivo">${opz(x.team_id, 'a…', x.da)}</select>${campo('cessioni', i, 'costo', x.costo, 'costo in rosa', 0)}</span>${togli('cessioni', i)}</div>`).join('');
    const crs = op.crediti.map((x, i) => `<div class="mov cr"><span class="io">crediti</span>
      <span class="ctl"><select data-opi="crediti.${i}.da" aria-label="Da">${opz(x.da, 'da…')}</select><span class="freccia">→</span>
      <select data-opi="crediti.${i}.a" aria-label="A">${opz(x.a, 'a…')}</select>${campo('crediti', i, 'crediti', x.crediti, 'quanti', 1)}</span>${togli('crediti', i)}</div>`).join('');

    // gli acquisti si cercano per nome fra gli svincolati
    const q = NORM(ui.acQ || '');
    const presi = new Set(op.acquisti.map(a => a.listone_id));
    const trovati = q.length >= 2 ? (S.svinc || []).filter(x => !presi.has(x.id) && NORM(x.nome).includes(q)).slice(0, 8) : [];

    const riep = sim.squadre.map(s => {
      const comp = s.giocatori ? `rosa ${s.prima.T} → <b>${s.dopo.T}</b> · ${['P', 'D', 'C', 'A'].map(r => r + ' ' + (s.prima[r] !== s.dopo[r] ? s.prima[r] + '→<b>' + s.dopo[r] + '</b>' : s.dopo[r])).join(' · ')}` : 'rosa invariata';
      return `<div class="sim${s.problemi.length ? ' ko' : ''}"><b>${esc(teamName(s.team_id))}</b>
        <span>${comp}</span>
        <span>${s.cred != null ? `crediti ${s.cred} → <b>${s.credDopo}</b>` : 'crediti non noti'}</span>
        ${s.problemi.length ? `<span class="pr">${esc(s.problemi.join('; '))}</span>` : ''}</div>`;
    }).join('');
    const vuota = !nMov(op);
    return `<div class="sec-h"><h2>${vuota ? 'Nuova operazione' : 'Operazione'}</h2><span>${vuota ? '' : nMov(op) + (nMov(op) === 1 ? ' movimento' : ' movimenti')}</span></div>
      <p class="small muted" style="margin:0">Metti insieme svincoli, acquisti, cessioni e crediti, anche fra più squadre: il sito controlla limiti delle rose e crediti sul risultato, poi confermi tutto insieme. Uno scambio sono due cessioni, una per verso.</p>

      <div class="group-h">Svincoli</div>
      ${sv}
      <div class="mov-add">
        <select data-opa="svTeam" aria-label="Squadra">${opz(ui.svTeam, 'Squadra…')}</select>
        <select data-opa="svGioc" aria-label="Giocatore" ${ui.svTeam ? '' : 'disabled'}>${ui.svTeam ? giocatori(ui.svTeam, 'Chi esce…', ui.svGioc) : '<option>Chi esce…</option>'}</select>
        <button type="button" class="btn" data-opx="add-sv">Svincola</button>
      </div>

      <div class="group-h">Acquisti dagli svincolati</div>
      ${ac}
      <div class="mov-add">
        <input type="search" data-opa="acQ" placeholder="Cerca uno svincolato" value="${esc(ui.acQ || '')}" autocomplete="off">
        <select data-opa="acTeam" aria-label="Per la squadra">${opz(ui.acTeam, 'Per…')}</select>
      </div>
      ${trovati.length ? `<div class="trovati">${trovati.map(x => `<button type="button" class="chip" data-opx="add-ac" data-l="${x.id}">${badge(x.ruolo)} ${esc(x.nome)}<span>${esc(x.club || '')}</span></button>`).join('')}</div>`
        : q.length >= 2 ? '<p class="small muted" style="margin:0">Nessuno svincolato con questo nome.</p>' : ''}

      <div class="group-h">Cessioni fra squadre</div>
      ${ce}
      <div class="mov-add">
        <select data-opa="ceDa" aria-label="Da">${opz(ui.ceDa, 'Da…')}</select>
        <select data-opa="ceGioc" aria-label="Giocatore" ${ui.ceDa ? '' : 'disabled'}>${ui.ceDa ? giocatori(ui.ceDa, 'Chi cede…', ui.ceGioc) : '<option>Chi cede…</option>'}</select>
        <select data-opa="ceA" aria-label="A">${opz(ui.ceA, 'A…', ui.ceDa)}</select>
        <button type="button" class="btn" data-opx="add-ce">Cedi</button>
      </div>

      <div class="group-h">Crediti fra squadre</div>
      ${crs}
      <div class="mov-add"><button type="button" class="btn" data-opx="add-cr">Aggiungi un passaggio di crediti</button></div>

      <label class="nota-op"><span>Nota <span class="muted" style="font-weight:400">(facoltativa)</span></span><input type="text" data-opi="note" maxlength="200" value="${esc(op.note || '')}" autocomplete="off"></label>

      ${vuota ? '' : `<div class="group-h">Dopo l’operazione</div><div class="sims" id="opSim">${riep}</div>
        ${sim.errori.length ? `<p class="small ko" style="margin:0">${esc(sim.errori.join('; '))}</p>` : ''}
        <p class="small muted" style="margin:0">Limiti: da ${lim.find(l => l.ruolo === 'T').minimo} a ${lim.find(l => l.ruolo === 'T').massimo} giocatori, ${['P', 'D', 'C', 'A'].map(r => { const l = lim.find(y => y.ruolo === r); return RUOLI_PL[r] + ' ' + l.minimo + '–' + l.massimo; }).join(', ')}.</p>`}
      <div class="op-azioni">
        <button type="button" class="btn btn-ghost" data-opx="svuota" ${vuota ? 'disabled' : ''}>Svuota</button>
        <button type="button" class="btn btn-primary" data-opx="conferma" ${sim.ok ? '' : 'disabled'}>Conferma l’operazione</button>
      </div>`;
  }

  // i comandi del foglio dell'operazione
  function azioneOperazione(b) {
    const { pl, cs } = S.opCtx || {};
    const op = S.op, ui = S.opUi;
    const a = b.dataset.opx;
    const rcDi = p => { const c = (cs || []).find(y => y.team_id === p.team_id && y.slot === p.slot); return c && NORM(c.nome) === NORM(p.name) ? c : {}; };
    const costoDi = p => { const c = rcDi(p); return c.costo != null ? +c.costo : 0; };
    const val = s => { const e = document.querySelector('[data-opa="' + s + '"]'); return e ? e.value : ''; };
    if (a === 'togli') { op[b.dataset.k].splice(+b.dataset.i, 1); }
    else if (a === 'add-sv') {
      const p = pl.find(y => y.id === val('svGioc'));
      if (!p) { toast('Scegli squadra e giocatore'); return; }
      // lo svincolo costa la penale (il secondo numero di ROSE), ma si può cambiare
      const r = rcDi(p), pen = r.valore != null ? +r.valore : null;
      op.svincoli.push({ player_id: p.id, costo: pen != null ? pen : 0, penale: pen, anno: r.anno || null, nome: p.name, ruolo: p.role, team_id: p.team_id });
      ui.svGioc = '';
    } else if (a === 'add-ce') {
      const p = pl.find(y => y.id === val('ceGioc'));
      if (!p) { toast('Scegli la squadra e chi cede'); return; }
      const c = costoDi(p);
      op.cessioni.push({ player_id: p.id, team_id: val('ceA') || '', costo: c, costoOrig: c, anno: rcDi(p).anno || null, nome: p.name, ruolo: p.role, da: p.team_id });
      ui.ceGioc = '';
    } else if (a === 'add-ac') {
      const x = (S.svinc || []).find(y => y.id === +b.dataset.l);
      if (!x) return;
      op.acquisti.push({ listone_id: x.id, team_id: val('acTeam') || '', costo: 0, nome: x.nome, ruolo: x.ruolo, club: x.club });
      ui.acQ = '';
    } else if (a === 'add-cr') {
      op.crediti.push({ da: '', a: '', crediti: 1 });
    } else if (a === 'svuota') {
      S.op = opVuota(); S.opUi = {};
    } else if (a === 'conferma') { confermaOperazione(b); return; }
    ridisegnaOperazione();
  }

  // un campo del foglio: aggiorna l'operazione; il riepilogo si ridisegna, il campo resta
  function campoOperazione(e, ridisegna) {
    if (e.dataset.opa) {
      S.opUi[e.dataset.opa] = e.value;
      if (e.dataset.opa === 'ceDa') { S.opUi.ceGioc = ''; if (S.opUi.ceA === e.value) S.opUi.ceA = ''; }
      if (e.dataset.opa === 'svTeam') S.opUi.svGioc = '';
      if (ridisegna) ridisegnaOperazione();
      else if (e.dataset.opa === 'acQ') {
        // la ricerca: si ridisegna tutto e si rimette il cursore nel campo
        const pos = e.selectionStart;
        ridisegnaOperazione();
        const n = document.querySelector('[data-opa="acQ"]');
        if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (er) { /* ok */ } }
      }
      return;
    }
    const k = e.dataset.opi;
    if (k === 'note') { S.op.note = e.value; return; }
    const [lista, i, f] = k.split('.');
    const x = S.op[lista] && S.op[lista][+i];
    if (!x) return;
    x[f] = e.type === 'number' ? (e.value === '' ? '' : intero(e.value)) : e.value;
    const pen = document.querySelector('[data-pen="' + lista + '.' + i + '"]');
    if (pen && f === 'costo') pen.textContent = contratto({ anno: lista === 'acquisti' ? 1 : x.anno, valore: penale(x.costo, lista === 'acquisti' ? 1 : x.anno) });
    if (ridisegna) ridisegnaOperazione();
    else {
      const s = document.getElementById('opSim');
      if (s) { const tmp = document.createElement('div'); tmp.innerHTML = htmlOperazione(); const n = tmp.querySelector('#opSim'); if (n) s.innerHTML = n.innerHTML;
        const c = document.querySelector('[data-opx="conferma"]'), nc = tmp.querySelector('[data-opx="conferma"]'); if (c && nc) c.disabled = nc.disabled; }
    }
  }

  async function confermaOperazione(b) {
    const op = S.op;
    const p = {
      svincoli: op.svincoli.map(x => ({ player_id: x.player_id, costo: intero(x.costo) })),
      acquisti: op.acquisti.map(x => ({ listone_id: x.listone_id, team_id: x.team_id, costo: intero(x.costo) })),
      // il costo in rosa resta il suo, a meno che non sia stato cambiato
      cessioni: op.cessioni.map(x => Object.assign({ player_id: x.player_id, team_id: x.team_id },
        x.costo !== '' && intero(x.costo) !== x.costoOrig ? { costo: intero(x.costo) } : {})),
      crediti: op.crediti.map(x => ({ da: x.da, a: x.a, crediti: intero(x.crediti) })),
      note: op.note || null
    };
    b.disabled = true; b.innerHTML = '<span class="spin"></span> Registro…';
    try {
      const res = await SB.rpc('mercato_operazione', { p });
      const testo = descriviOp({ mov: (op.svincoli.map(x => ({ tipo: 'svincolo', nome: x.nome, team_da: x.team_id })))
        .concat(op.acquisti.map(x => ({ tipo: 'acquisto', nome: x.nome, team_a: x.team_id })))
        .concat(op.cessioni.map(x => ({ tipo: 'cessione', nome: x.nome, team_da: x.da, team_a: x.team_id })))
        .concat(op.crediti.map(x => ({ tipo: 'crediti', costo: intero(x.crediti), team_da: x.da, team_a: x.a }))) });
      S.op = opVuota(); S.opUi = {}; S.cache = {};
      notice('Operazione registrata: ' + testo + '. ' + (res.crediti || []).filter(c => c.prima != null && c.prima !== c.dopo)
        .map(c => teamName(c.team_id) + ' ' + c.prima + ' → ' + c.dopo + ' crediti').join(', ') + (res.crediti && res.crediti.some(c => c.prima !== c.dopo) ? '. ' : '') +
        'Riportala nel file di giornata: l’elenco è in Mercato → Operazioni.');
      (res.formazioni || []).forEach(f => notice(`${f.nome} era nella formazione salvata di ${teamName(f.team_id)} per la ${f.matchday}ª di Serie A (posto ${f.pos}): l’ho tolto. In Schiera ${teamName(f.team_id)} vede l’avviso e la formazione «da rifare».`));
      location.hash = '#/mercato/operazioni';
      await modelloDopo(res.id, false);
    } catch (e) {
      console.error(e);
      b.disabled = false; b.textContent = 'Riprova';
      notice(NON_CE(e) ? 'Esegui db/13_mercato_operazioni.sql nel SQL Editor di Supabase.' : (e && e.message ? e.message : 'Operazione non riuscita.'), 'error');
    }
  }

  // "Valerio svincola Holm; Bleve a Valerio; Woltemade da Valerio a Massimo; 5 crediti da Valerio a Massimo"
  function descriviOp(o) {
    return (o.mov || []).map(v =>
      v.tipo === 'svincolo' ? teamName(v.team_da) + ' svincola ' + v.nome
      : v.tipo === 'acquisto' ? v.nome + ' a ' + teamName(v.team_a)
      : v.tipo === 'cessione' ? v.nome + ' da ' + teamName(v.team_da) + ' a ' + teamName(v.team_a)
      : n1(v.costo) + ' crediti da ' + teamName(v.team_da) + ' a ' + teamName(v.team_a)).join('; ');
  }
  const squadreOp = o => [...new Set(o.mov.map(v => v.team_da).concat(o.mov.map(v => v.team_a)).filter(Boolean))];

  // dopo un'operazione (o il suo annullamento): il modello delle formazioni
  async function modelloDopo(id, inverso) {
    try {
      let op;
      try { op = (await SB.select('market_ops', 'select=*,market_moves(*)&id=eq.' + id))[0]; }
      catch (e) { op = (await SB.select('market_ops', 'select=*&id=eq.' + id))[0]; }
      if (!op) return;
      const avvisi = await aggiornaModello(conMovimenti(op), inverso);
      if (avvisi.length) notice('Il modello delle formazioni non è stato aggiornato del tutto: ' + avvisi.join('; ') + '. Aggiornalo con "Aggiorna le rose da un .xls" dopo aver sistemato l’Excel.', 'error');
      else toast('Modello delle formazioni aggiornato');
    } catch (e) {
      console.error(e);
      notice('Il modello delle formazioni non è stato aggiornato (' + (e && e.message ? e.message : 'errore') + '). Riprova da Mercato → Operazioni.', 'error');
    }
    S.cache.ops = undefined;
    if (S.sezione === 'mercato') render();
  }

  // Il modello .xls delle formazioni (quello degli export di Schiera): nel foglio ROSE
  // nome e costo di ogni riga toccata e i crediti delle squadre; il "secondo numero" è una
  // formula della riga (il costo diviso 3, 4 o 5) e si ricalcola da sé. Nel LISTONE chi è
  // svincolato entra e chi è preso esce. I fogli squadra prendono i nomi da ROSE con
  // formule: si ricalcolano quelli delle squadre toccate.
  async function aggiornaModello(op, inverso) {
    const X = window.XlsFormazione;
    const wb = X.load(await SB.download('modelli', 'formazioni.xls'));
    const avvisi = [], mod = [];
    const num = v => v == null || v === '' ? null : +v;
    if (wb.has('ROSE')) {
      const g = wb.grid('ROSE');
      const colonna = {};
      const colDi = id => {
        if (colonna[id] !== undefined) return colonna[id];
        const t = teamById(id) || {};
        let col = -1;
        for (let b = 0; b < 12 && col < 0; b++) {
          const s = g.str(0, b * 3);
          if (!s) break;
          if ([t.name, t.sheet_name].some(n => n && NOSP(n) === NOSP(s))) col = b * 3;
        }
        if (col < 0) avvisi.push('nel foglio ROSE non trovo ' + bel(t.name));
        return (colonna[id] = col);
      };
      // celle già cambiate in questo giro (una riga può liberarsi e occuparsi di nuovo)
      const ora = new Map();
      const leggi = (r, c) => ora.has(r + ':' + c) ? ora.get(r + ':' + c) : g.str(r, c);
      const scrivi = (r, c, v) => { mod.push({ foglio: 'ROSE', r, c, v }); ora.set(r + ':' + c, v == null ? '' : String(v)); };
      const via = (team, slot, nome) => {             // la riga si libera
        const col = colDi(team); if (col < 0 || slot == null) return;
        const c = leggi(slot, col);
        if (!c) return;                               // già vuota
        if (NORM(c) !== NORM(nome)) { avvisi.push(`nel foglio ROSE, riga ${slot + 1} di ${teamName(team)}, c’è «${c}» invece di «${nome}»`); return; }
        scrivi(slot, col, ''); scrivi(slot, col + 1, null);
      };
      const dentro = (team, slot, nome, costo) => {          // la riga si occupa
        const col = colDi(team); if (col < 0 || slot == null) return;
        const c = leggi(slot, col);
        if (c && NORM(c) !== NORM(nome)) { avvisi.push(`nel foglio ROSE, riga ${slot + 1} di ${teamName(team)}, c’è «${c}»: lì va ${nome}`); return; }
        scrivi(slot, col, nome); scrivi(slot, col + 1, num(costo));
      };
      const mv = op.mov;
      if (!inverso) {
        mv.filter(v => v.tipo === 'svincolo' || v.tipo === 'cessione').forEach(v => via(v.team_da, v.slot_da, v.nome));
        mv.filter(v => v.tipo === 'acquisto' || v.tipo === 'cessione').forEach(v => dentro(v.team_a, v.slot_a, v.nome, v.costo));
      } else {
        mv.filter(v => v.tipo === 'acquisto' || v.tipo === 'cessione').forEach(v => via(v.team_a, v.slot_a, v.nome));
        mv.filter(v => v.tipo === 'svincolo' || v.tipo === 'cessione').forEach(v => dentro(v.team_da, v.slot_da, v.nome, v.costo_prima));
      }
      (op.cred || []).forEach(c => {
        const col = colDi(c.team_id), v = inverso ? c.prima : c.dopo;
        if (col >= 0 && v != null && g.num(0, col + 1) != null) mod.push({ foglio: 'ROSE', r: 0, c: col + 1, v });
      });
    } else avvisi.push('nel modello non c’è il foglio ROSE');
    if (wb.has('LISTONE')) {
      const L = wb.grid('LISTONE');
      const h = L.find(/^nome$/i, 0, 6, 0, 6);
      if (h) {
        const svinc = op.mov.filter(v => v.tipo === 'svincolo'), presi = op.mov.filter(v => v.tipo === 'acquisto');
        const entrano = (inverso ? presi : svinc).map(v => [v.ruolo, v.nome, v.club || '']);
        const escono = (inverso ? svinc : presi).map(v => v.nome);
        const righe = new Map(); let ultima = h.r, vuote = 0;
        for (let r = h.r + 1; r < h.r + 3000 && vuote < 40; r++) {
          const nm = L.str(r, h.c);
          if (!nm) { vuote++; continue; }
          vuote = 0; ultima = r;
          righe.set(NORM(nm), r);
        }
        const libere = [];
        escono.forEach(n => { const r = righe.get(NORM(n)); if (r != null) libere.push(r); });
        entrano.filter(x => !righe.has(NORM(x[1]))).forEach(x => {
          const r = libere.length ? libere.shift() : ++ultima;
          x.forEach((v, i) => mod.push({ foglio: 'LISTONE', r, c: h.c - 1 + i, v }));
        });
        libere.forEach(r => [0, 1, 2].forEach(i => mod.push({ foglio: 'LISTONE', r, c: h.c - 1 + i, v: null })));
      }
    }
    if (mod.length) {
      // una cella scritta due volte (la riga si libera e si occupa di nuovo): vale l'ultima
      const ultime = new Map();
      mod.forEach(x => { const k = x.foglio + ':' + x.r + ':' + x.c; ultime.delete(k); ultime.set(k, x); });
      mod.length = 0; mod.push(...ultime.values());
      const fogli = squadreOp(op).map(id => teamById(id) || {}).map(t => [t.sheet_name, t.name].find(n => n && wb.sheetNames.includes(n))).filter(Boolean)
        .concat(wb.has('ROSE') ? [{ foglio: 'ROSE', r0: 1, r1: 32, c0: 0, c1: 36 }] : []);
      const bytes = wb.modifica(mod, fogli);
      await SB.upload('modelli', 'formazioni.xls', new Blob([bytes], { type: 'application/vnd.ms-excel' }), 'application/vnd.ms-excel');
    }
    if (!avvisi.length) await SB.rpc('mercato_modello', { p_op: op.id, p_ok: !inverso });
    return avvisi;
  }

  // Cosa riportare nel file di giornata: le righe di ROSE (riga = posto + 1), i crediti,
  // il LISTONE e la riga per il registro MERCATO del foglio ROSE, come le scrivete voi
  function riepilogoOp(o) {
    const SQ = id => bel(teamName(id)).toUpperCase();
    const fuori = [];
    o.mov.filter(v => v.tipo === 'svincolo' || v.tipo === 'cessione').forEach(v =>
      fuori.push({ t: v.team_da, r: v.slot_da, txt: `riga ${v.slot_da + 1}: togli ${v.nome}` }));
    o.mov.filter(v => v.tipo === 'acquisto' || v.tipo === 'cessione').forEach(v => {
      const f = fuori.find(x => x.t === v.team_a && x.r === v.slot_a);
      // chi arriva dagli svincolati è al 1° anno; chi è ceduto tiene il suo: il secondo numero
      // (la penale) è la formula della riga, con il divisore del suo anno
      const anno = v.tipo === 'acquisto' ? 1 : v.anno;
      const pen = anno ? `, ${annoEt(anno)} (secondo numero = costo/${anno + 2}${penale(v.costo, anno) != null ? ' = ' + penale(v.costo, anno) : ''})`
        : v.tipo === 'cessione' && v.valore != null ? ` (a ${bel(teamName(v.team_da))} il secondo numero era ${n1(v.valore)})` : '';
      const testo = `riga ${v.slot_a + 1}: ${f ? f.txt.replace(/^riga \d+: togli /, '') + ' → ' : 'scrivi '}${v.nome}, costo ${n1(v.costo)}${pen}`;
      if (f) f.txt = testo; else fuori.push({ t: v.team_a, r: v.slot_a, txt: testo });
    });
    const perSq = new Map();
    fuori.forEach(x => { if (!perSq.has(x.t)) perSq.set(x.t, []); perSq.get(x.t).push(x); });
    const righe = [...perSq.entries()].map(([t, xs]) => `${SQ(t)} · ROSE, ${xs.sort((a, b) => a.r - b.r).map(x => x.txt.replace(/^togli (.*)$/, 'togli $1')).map(s => s.replace(/: togli (.*)$/, ': togli $1 (lascia vuota)')).join('; ')}`);
    const cr = (o.cred || []).filter(c => c.prima != null && c.prima !== c.dopo);
    if (cr.length) righe.push('Crediti: ' + cr.map(c => SQ(c.team_id) + ' ' + c.prima + ' → ' + c.dopo).join(' · '));
    const piu = o.mov.filter(v => v.tipo === 'svincolo'), meno = o.mov.filter(v => v.tipo === 'acquisto');
    if (piu.length || meno.length) righe.push('LISTONE: ' + [].concat(meno.map(v => 'togli ' + v.nome), piu.map(v => `aggiungi ${v.nome} (${v.ruolo}${v.club ? ', ' + v.club : ''})`)).join('; '));
    righe.push('Registro MERCATO: ' + registroOp(o).join(' · '));
    return righe;
  }
  // le righe del registro MERCATO del foglio ROSE, nel vostro formato:
  // "MASSIMO | Acquisto (-1) di BIRINDELLI", "MARCO II | Scarto (+1) di PELLEGRINI LO.",
  // "[MARCO II] --- [SEBI] | Scambio: [PROVEDEL] --- [GRABARA]"
  function registroOp(o) {
    const SQ = id => bel(teamName(id)).toUpperCase(), G = s => String(s || '').toUpperCase();
    const out = [];
    o.mov.filter(v => v.tipo === 'svincolo').forEach(v => out.push(`${SQ(v.team_da)} | Scarto (${v.costo < 0 ? '+' + n1(-v.costo) : '-' + n1(v.costo || 0)}) di ${G(v.nome)}`));
    o.mov.filter(v => v.tipo === 'acquisto').forEach(v => out.push(`${SQ(v.team_a)} | Acquisto (-${n1(v.costo || 0)}) di ${G(v.nome)}`));
    // cessioni e crediti fra le stesse due squadre: uno scambio (prima la squadra del primo movimento)
    const coppie = new Map();
    o.mov.filter(v => v.tipo === 'cessione' || v.tipo === 'crediti').forEach(v => {
      const k = [v.team_da, v.team_a].sort().join('|');
      if (!coppie.has(k)) coppie.set(k, { a: v.team_da, b: v.team_a, ab: [], ba: [], cr: [] });
      const c = coppie.get(k);
      if (v.tipo === 'crediti') c.cr.push(v); else (v.team_da === c.a ? c.ab : c.ba).push(G(v.nome));
    });
    coppie.forEach(c => {
      const cr = c.cr.map(v => `+${n1(v.costo)} crediti a ${SQ(v.team_a)}`).join(', ');
      const [x, y, da] = !c.ab.length && c.ba.length ? [c.b, c.a, c.ba] : [c.a, c.b, c.ab];
      const gioc = c.ab.length && c.ba.length ? `Scambio: [${c.ab.join(', ')}] --- [${c.ba.join(', ')}]`
        : da.length ? `Cessione: [${da.join(', ')}]` : 'Crediti';
      out.push(`[${SQ(x)}] --- [${SQ(y)}] | ${gioc}${cr ? ' (' + cr + ')' : ''}`);
    });
    return out;
  }

  async function vistaOperazioni() {
    const ops = await operazioni();
    if (S.mancanti.includes('market_ops')) return mercatoAssente();
    const sospese = ops.filter(o => !o.annullata_at && !o.riportata_at).reverse();
    const ultimaViva = ops.find(o => !o.annullata_at);
    const annullabile = isAdmin() && ultimaViva && !ultimaViva.riportata_at ? ultimaViva.id : null;
    const stato = o => o.annullata_at ? `<span class="tag no">annullata ${esc(quandoBreve(o.annullata_at))}</span>`
      : !isAdmin() ? '' : o.riportata_at ? `<span class="tag ok">nel file${o.riportata_round ? ' (' + o.riportata_round + 'ª)' : ''}</span>` : '<span class="tag">da riportare</span>';
    const badge = r => r ? `<span class="badge" data-r="${esc(r)}">${esc(r)}</span>` : '<span></span>';
    const mov = v => v.tipo === 'svincolo'
      ? `<div class="op-r"><span class="io out">esce</span>${badge(v.ruolo)}<span class="who"><b>${esc(v.nome)}</b><span>${esc(teamName(v.team_da))}${v.club ? ' · ' + esc(v.club) : ''}${v.anno ? ' · ' + annoEt(v.anno) : ''}</span></span><span class="val"><b>${n1(Math.abs(v.costo || 0))}</b><span>${v.costo < 0 ? 'rimborso' : 'svincolo'}</span></span></div>`
      : v.tipo === 'acquisto'
      ? `<div class="op-r"><span class="io in">entra</span>${badge(v.ruolo)}<span class="who"><b>${esc(v.nome)}</b><span>${esc(teamName(v.team_a))}${v.club ? ' · ' + esc(v.club) : ''}${v.anno ? ' · ' + annoEt(v.anno) : ''}</span></span><span class="val"><b>${n1(v.costo || 0)}</b><span>crediti</span></span></div>`
      : v.tipo === 'cessione'
      ? `<div class="op-r"><span class="io">cede</span>${badge(v.ruolo)}<span class="who"><b>${esc(v.nome)}</b><span>${esc(teamName(v.team_da))} → ${esc(teamName(v.team_a))}${v.anno ? ' · ' + annoEt(v.anno) : ''}</span></span><span class="val"><b>${n1(v.costo || 0)}</b><span>in rosa</span></span></div>`
      : `<div class="op-r"><span class="io">crediti</span><span></span><span class="who"><b>${esc(teamName(v.team_da))} → ${esc(teamName(v.team_a))}</b></span><span class="val"><b>${n1(v.costo)}</b><span>crediti</span></span></div>`;
    const crediti = o => (o.cred || []).filter(c => c.prima != null && c.prima !== c.dopo).map(c => `${teamName(c.team_id)} ${c.prima} → ${c.dopo}`).join(' · ');
    const riga = o => `<div class="op${o.annullata_at ? ' annullata' : ''}">
      <div class="op-h"><b>${esc(squadreOp(o).map(teamName).join(' · '))}</b><span>${esc(quando(o.at))}</span></div>
      ${o.mov.map(mov).join('')}
      <div class="op-f"><span class="small muted">${esc([crediti(o) ? 'crediti ' + crediti(o) : '', o.note || ''].filter(Boolean).join(' · '))}</span>${stato(o)}</div>
      ${isAdmin() && !o.annullata_at && (o.id === annullabile || !o.modello_at || !o.riportata_at) ? `<div class="op-a">
        ${!o.modello_at ? `<button type="button" class="linkish" data-op-modello="${o.id}">Aggiorna il modello delle formazioni</button>` : ''}
        ${o.id === annullabile ? `<button type="button" class="linkish" data-op-annulla="${o.id}">Annulla l’operazione</button>` : ''}
        ${!o.riportata_at && S.op13 !== false ? `<button type="button" class="linkish" data-op-riportata="${o.id}">È già nel file</button>` : ''}</div>` : ''}
    </div>`;
    await limiti();
    const daRiportare = isAdmin() && sospese.length ? `<div class="card">
        <div class="sec-h"><h3>Da riportare nel file</h3><span>${sospese.length === 1 ? '1 operazione' : sospese.length + ' operazioni'}</span></div>
        <ol class="riep">${sospese.map(o => `<li><b>${esc(quandoBreve(o.at))}</b> · ${esc(squadreOp(o).map(teamName).join(', '))}<ul>${riepilogoOp(o).map(r => `<li>${esc(r)}</li>`).join('')}</ul></li>`).join('')}</ol>
        <button type="button" class="btn" data-copia-riep>Copia l’elenco</button>
        <p class="small muted" style="margin:0">La riga di ROSE è quella del foglio (il posto in rosa più uno, per l’intestazione). Quando carichi il file di giornata il sito controlla le rose: le operazioni che trova escono da qui e i crediti si allineano da soli. Quelle di soli crediti segnale con «È già nel file».</p>
      </div>` : '';
    return `${bannerOperazione()}${daRiportare}<div class="card">
        <div class="sec-h"><h2>Operazioni</h2><span>${ops.filter(o => !o.annullata_at).length}</span></div>
        ${ops.length ? `<div class="ops">${ops.map(riga).join('')}</div>` : '<p class="empty">Ancora nessuna operazione di mercato.</p>'}
      </div>`;
  }

  function annullaOp(id) {
    const o = (S.cache.ops || []).find(x => x.id === id);
    if (!o) return;
    const indietro = o.mov.slice().reverse().map(v =>
      v.tipo === 'svincolo' ? `${v.nome} torna a ${teamName(v.team_da)}`
      : v.tipo === 'acquisto' ? `${v.nome} torna fra gli svincolati`
      : v.tipo === 'cessione' ? `${v.nome} torna da ${teamName(v.team_a)} a ${teamName(v.team_da)}`
      : `${n1(v.costo)} crediti tornano a ${teamName(v.team_da)}`);
    const el = sheet(`<div class="sheet-h"><div><h4>Annullare l’operazione?</h4><p>${esc(squadreOp(o).map(teamName).join(' · '))} · ${esc(quando(o.at))}</p></div></div>
      <div class="sheet-b"><ul class="riep" style="margin:12px 0 0">${indietro.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        ${(o.cred || []).some(c => c.prima != null && c.prima !== c.dopo) ? `<p class="small">Crediti come prima: ${esc(o.cred.filter(c => c.prima != null && c.prima !== c.dopo).map(c => teamName(c.team_id) + ' ' + c.prima).join(', '))}.</p>` : ''}
        ${o.mov.some(v => (v.formazioni || []).length) ? '<p class="small muted">Chi era stato tolto da una formazione salvata ci torna, se il suo posto è ancora libero e la giornata non è iniziata.</p>' : ''}</div>
      <div class="sheet-f"><button type="button" class="btn btn-ghost" data-act="close">No</button><button type="button" class="btn btn-primary" data-act="go">Annulla l’operazione</button></div>`);
    el.querySelector('[data-act="go"]').addEventListener('click', async ev => {
      const b = ev.currentTarget;
      b.disabled = true; b.innerHTML = '<span class="spin"></span> Annullo…';
      try {
        const res = await SB.rpc('mercato_annulla', { p_op: id });
        closeSheet();
        S.cache = {};
        notice('Operazione annullata: ' + indietro.join('; ') + (res && res.rimessi ? '. Chi era stato tolto è di nuovo nella sua formazione salvata.' : '.'));
        render();
        await modelloDopo(id, true);
      } catch (e) {
        closeSheet();
        notice(e && e.message ? e.message : 'Non sono riuscito ad annullarla.', 'error');
      }
    });
  }

  async function segnaRiportata(id) {
    try {
      await SB.rpc('mercato_riportata', { p_op: id });
      S.cache.ops = undefined; S.cache.crediti = undefined;
      toast('Segnata come già nel file');
      render();
    } catch (e) { notice(e && e.message ? e.message : 'Non riesco a segnarla.', 'error'); }
  }

  async function copiaRiepilogo() {
    const ops = (S.cache.ops || []).filter(o => !o.annullata_at && !o.riportata_at).reverse();
    const testo = ops.map((o, i) => (i + 1) + '. ' + quandoBreve(o.at) + ' · ' + squadreOp(o).map(teamName).join(', ') + '\n' +
      riepilogoOp(o).map(r => '   - ' + r).join('\n')).join('\n');
    try { await navigator.clipboard.writeText(testo); toast('Elenco copiato'); }
    catch (e) { notice(testo); }
  }

  // Al caricamento del file di giornata: le operazioni di mercato ci sono già?
  async function mercatoNelFile(dati) {
    let ops = [];
    try {
      try { ops = (await SB.select('market_ops', 'select=*,market_moves(*)&annullata_at=is.null&riportata_at=is.null&order=id')) || []; }
      catch (e) { ops = (await SB.select('market_ops', 'select=*&annullata_at=is.null&riportata_at=is.null&order=id')) || []; }
    } catch (e) { return ''; }
    ops = ops.map(conMovimenti);
    if (!ops.length) return '';
    const nelFile = (team, slot, nome) => dati.rose.some(r => { const t = squadraDelFile(r.squadra); return t && t.id === team && r.slot === slot && NORM(r.nome) === NORM(nome); });
    const soloCrediti = o => o.mov.every(v => v.tipo === 'crediti');
    const riportata = o => !soloCrediti(o) &&
      o.mov.filter(v => v.tipo === 'acquisto' || v.tipo === 'cessione').every(v => nelFile(v.team_a, v.slot_a, v.nome)) &&
      o.mov.filter(v => v.tipo === 'svincolo' || v.tipo === 'cessione').every(v => !nelFile(v.team_da, v.slot_da, v.nome));
    const si = ops.filter(riportata), no = ops.filter(o => !riportata(o));
    return `<p class="small" style="margin:12px 0 0"><b>Mercato</b>: ${si.length ? si.length + ' operazion' + (si.length === 1 ? 'e è' : 'i sono') + ' nel file' : ''}${si.length && no.length ? ', ' : ''}${no.length
      ? no.length + ' non ancora (' + esc(no.map(descriviOp).join(' / ')) + '): restano in Mercato → Operazioni e i crediti tengono conto di loro'
      : ''}.</p>`;
  }

  // ------------------------------------------------------------------ sezioni
  // icone a tratto, 24x24
  const ICONE = {
    home: '<path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z"/>',
    cal: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
    podio: '<path d="M9 20V9.5h6V20M3.5 20v-6H9M15 20v-8.5h5.5V20M2.5 20h19"/>',
    stat: '<path d="M5 20v-7M10 20V6M15 20v-9M20 20V9"/>',
    altro: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
    maglia: '<path d="M9 4 4 7l2 4 2-1v10h8V10l2 1 2-4-5-3a3 3 0 0 1-6 0z"/>',
    schiera: '<path d="M9 4 4 7l2 4 2-1v10h8V10l2 1 2-4-5-3a3 3 0 0 1-6 0z"/><path d="M10.5 13.5l1.5 1.5 3-3"/>',
    rose: '<path d="M8 7h12M8 12h12M8 17h12"/><circle cx="4.5" cy="7" r=".9"/><circle cx="4.5" cy="12" r=".9"/><circle cx="4.5" cy="17" r=".9"/>',
    vs: '<path d="M4 8h12l-3-3M20 16H8l3 3"/>',
    coppa: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7l-1-3h-5z"/>',
    tabellone: '<path d="M3 5h5v4h4M3 13h5V9M12 9v7h4M3 19h9v-3M16 12.5h5"/>',
    albo: '<circle cx="12" cy="9" r="5"/><path d="m9 13.5-1.5 6.5L12 18l4.5 2L15 13.5"/>',
    premi: '<circle cx="12" cy="12" r="8"/><path d="M15 9a3.5 3.5 0 1 0 0 6M8 11h5M8 13.5h5"/>',
    via: '<path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4"/>',
    simula: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/><path d="M4 12h5M13 12h7"/><circle cx="11" cy="12" r="2.2"/>',
    mercato: '<path d="M3.5 12.2V5a1.5 1.5 0 0 1 1.5-1.5h7.2l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-6.4 6.4a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.5"/>'
  };
  const icona = (k, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONE[k]}</svg>`;

  // Sette sezioni. Al telefono quelle con "barra" stanno nella barra in basso (Schiera al
  // centro) e le altre nel pannello "Altro"; sul computer stanno tutte nella barra in alto.
  const SEZIONI = [
    { id: '', et: 'Home', ico: 'home', barra: true, vista: home },
    { id: 'giornata', et: 'Giornata', ico: 'cal', barra: true, vista: sezioneGiornata },
    { id: 'schiera', et: 'Schiera', ico: 'schiera', barra: true, vista: null },
    { id: 'classifiche', et: 'Classifiche', ico: 'podio', barra: true, vista: sezioneClassifiche },
    { id: 'squadre', et: 'Squadre', ico: 'maglia', vista: sezioneSquadre, desc: 'Rosa, statistiche e testa a testa di ogni squadra' },
    { id: 'lega', et: 'Lega', ico: 'stat', vista: sezioneLega, desc: 'Statistiche di lega, record, albo d’oro e premi' },
    { id: 'mercato', et: 'Mercato', ico: 'mercato', vista: sezioneMercato, desc: 'Svincolati con le statistiche e operazioni di mercato' },
    { id: 'simula', et: 'Simula', ico: 'simula', vista: vistaDiretta, desc: 'La giornata in corso: scrivi i voti e guarda come finisce', nascosta: true }
  ];

  // i vecchi indirizzi (prima del riordino) portano dove sta ora la stessa cosa
  const VECCHIE = {
    calendario: 'giornata', statistiche: 'lega', squadra: 'squadre', rose: 'squadre/rosa', confronto: 'squadre/confronto',
    coppe: 'classifiche/coppa', playoff: 'classifiche/playoff', albo: 'lega/albo', premi: 'lega/premi',
    svincolati: 'mercato', listone: 'mercato', operazioni: 'mercato/operazioni', diretta: 'simula'
  };
  function leggiIndirizzo() {
    let [a, b] = (location.hash || '').replace(/^#\/?/, '').split('/');
    if (VECCHIE[a]) {
      const nuovo = VECCHIE[a];
      try { history.replaceState(null, '', '#/' + nuovo); } catch (e) { /* ok */ }
      [a, b] = nuovo.split('/');
    }
    S.sezione = a || '';
    S.sotto = b || '';
  }

  // da fare: giornata aperta e formazione non ancora salvata
  const daSchierare = () => {
    const sc = window.Schiera ? Schiera.scadenza() : { fase: 'nessuna' };
    const daRifare = !!(window.Schiera && Schiera.daRifare && Schiera.daRifare());
    return !!(window.Schiera && Schiera.pronta() && (!Schiera.salvata() || daRifare) && !['nessuna', 'chiusa', 'scaduta'].includes(sc.fase));
  };

  function navHtml() {
    const qui = SEZIONI.find(s => s.id === S.sezione) || SEZIONI[0];
    // con una giornata da simulare, sul computer «Simula» entra nella barra dopo Giornata (al
    // telefono sta in Altro); il pallino rosso solo con i voti ufficiali
    const live = !!S.cache.diretta, dot = live && S.cache.diretta.voti ? puntino : '';
    const cls = s => s.id === 'schiera' ? 'tb-schiera' : s.id === 'simula' ? 'solo-pc tb-diretta' : s.barra ? '' : 'solo-pc';
    const voci = SEZIONI.filter(s => !s.nascosta || (s.id === 'simula' && live));
    if (live) { const k = voci.findIndex(s => s.id === 'simula'); const d = voci.splice(k, 1)[0]; voci.splice(2, 0, d); }
    return voci.map(s =>
      `<a href="#/${s.id}" ${s === qui ? 'aria-current="page"' : ''} class="${cls(s)}"${s.id === 'schiera' && daSchierare() ? ' data-da-fare' : ''}>${icona(s.ico)}<span>${s.id === 'simula' ? dot : ''}${esc(s.et)}</span></a>`).join('') +
      `<button type="button" id="altroBtn" class="solo-tel" aria-haspopup="dialog" ${qui.barra ? '' : 'aria-current="page"'}>${icona('altro')}<span>${qui.barra ? 'Altro' : esc(qui.et)}</span></button>`;
  }

  // il riquadro verde per andare a schierare: in Home, con il conto alla rovescia
  const due = n => String(n).padStart(2, '0');
  function contoBreve() {
    if (!window.Schiera || !Schiera.pronta()) return '';
    const sc = Schiera.scadenza();
    if (!sc.t || ['chiusa', 'scaduta', 'nessuna'].includes(sc.fase)) return '';
    const p = Schiera.pezzi(sc.t);
    return (p.g ? p.g + 'g ' : '') + due(p.h) + ':' + due(p.m) + ':' + due(p.s);
  }
  function schieraDentro() {
    const pronta = window.Schiera && Schiera.pronta();
    const sc = pronta ? Schiera.scadenza() : { fase: 'nessuna' };
    let quando = pronta ? Schiera.giornata() : '';
    if (!quando) {
      const r = S.rounds.find(x => !x.giocata);
      quando = r ? `Giornata ${r.id} (${r.serie_a || r.id + 2}ª di Serie A)` : 'per la prossima giornata';
    }
    const stato = !pronta ? '' : sc.fase === 'chiusa' ? 'giornata chiusa'
      : sc.fase === 'scaduta' ? (Schiera.salvata() ? '✓ formazione salvata · scadenza passata' : 'scadenza passata: scrivi all’amministratore')
      : Schiera.daRifare && Schiera.daRifare() ? '⚠ formazione da rifare'
      : Schiera.salvata() ? '✓ formazione salvata' : 'formazione non ancora salvata';
    const conto = contoBreve();
    return `${icona('schiera')}<span class="t"><b>Schiera la formazione</b><span>${esc(quando)}${stato ? ' · ' + esc(stato) : ''}</span></span>`
      + (conto ? `<span class="conto-mini"><i>${esc(sc.breve || 'prossimo blocco')}</i><b data-conto>${esc(conto)}</b></span>` : '');
  }
  function aggiornaSchieraSito() {
    if (!S.pronta) return;
    $('#nav').innerHTML = navHtml();
    $('#schieraBig').innerHTML = schieraDentro();
    mostraBox();
    aggiornaDiretta();
  }
  // ogni secondo, solo il numero del conto alla rovescia
  setInterval(() => {
    ['#schieraBig', '#liveBox'].forEach(q => {
      const b = document.querySelector(q + ' [data-conto]');
      if (b && !$(q).hidden) b.textContent = contoBreve();
    });
  }, 1000);

  function apriAltro() {
    const qui = S.sezione;
    const el = sheet(`<div class="sheet-b altro">
      <div class="altro-grid due">${SEZIONI.filter(s => (!s.barra && !s.nascosta) || (s.id === 'simula' && S.cache.diretta)).sort((a, b) => (b.id === 'simula') - (a.id === 'simula')).map(s =>
        `<a href="#/${s.id}" ${s.id === qui ? 'aria-current="page"' : ''}>${icona(s.ico)}<span><b>${s.id === 'simula' && S.cache.diretta.voti ? puntino : ''}${esc(s.et)}</b><small>${esc(s.desc || '')}</small></span></a>`).join('')}</div>
    </div>`);
    el.addEventListener('click', ev => { if (ev.target.closest('.altro-grid a')) closeSheet(); });
  }

  async function render() {
    const sez = SEZIONI.find(s => s.id === S.sezione) || SEZIONI[0];
    $('#nav').innerHTML = navHtml();
    $('#schieraBig').innerHTML = schieraDentro();
    // il riquadro verde: al telefono solo in Home (c'è il pulsante al centro della
    // barra), sul computer in tutte le sezioni; mai dentro Schiera
    document.body.dataset.sez = sez.id || 'home';
    mostraBox();
    const fb = document.getElementById('simFab');
    if (fb) fb.classList.remove('via');
    rifY = window.scrollY;
    const inSchiera = sez.id === 'schiera';
    document.body.classList.toggle('in-schiera', inSchiera);
    if (window.Schiera) Schiera.mostra(inSchiera);
    $('#view').hidden = inSchiera;
    if (inSchiera) {
      $('#foot').textContent = '';
      window.scrollTo(0, 0);
      aggiornaDiretta();
      return;
    }
    $('#view').innerHTML = '<div class="card"><p class="empty"><span class="spin"></span></p></div>';
    try {
      $('#view').innerHTML = await sez.vista();
    } catch (e) {
      console.error(e);
      $('#view').innerHTML = '<div class="card"><p class="empty">' + esc(e && e.message ? e.message : 'Qualcosa non ha funzionato.') + '</p></div>';
    }
    collegaGrafici();
    aggiornaDiretta();
    // la squadra scelta resta visibile nella riga che scorre
    const scelta = document.querySelector('.chips.scorre [aria-pressed="true"]');
    if (scelta) scelta.parentNode.scrollLeft = scelta.offsetLeft - scelta.parentNode.offsetLeft - 8;
    const u = ultima();
    $('#foot').textContent = u ? 'Dati della giornata ' + u.id + (u.caricata_at ? ' · caricati il ' + new Date(u.caricata_at).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) : '') : '';
  }

  // tocco e passaggio del dito sul grafico
  function collegaGrafici() {
    // colonne e baffi: ogni segno ha il suo riquadro (più grande del segno) con data-tt
    document.querySelectorAll('.chart-wrap.tt').forEach(w => {
      const tip = w.querySelector('.tip');
      let attivo = null;
      const mostra = g => {
        if (attivo) attivo.classList.remove('su');
        attivo = g; g.classList.add('su');
        const r = w.getBoundingClientRect(), b = g.getBoundingClientRect();
        tip.hidden = false; tip.style.opacity = '1';
        tip.style.left = Math.max(70, Math.min(r.width - 70, b.left - r.left + b.width / 2)) + 'px';
        tip.style.top = Math.max(40, b.top - r.top + 24) + 'px';
        tip.innerHTML = g.dataset.tt.split('\n').map((x, i) => i ? esc(x) : '<b>' + esc(x) + '</b>').join('<br>');
      };
      const nascondi = () => { tip.style.opacity = '0'; if (attivo) attivo.classList.remove('su'); attivo = null; };
      const su = ev => {
        const pt = ev.touches ? ev.touches[0] : ev;
        const el = document.elementFromPoint(pt.clientX, pt.clientY);
        const g = el && el.closest && el.closest('[data-tt]');
        if (g && w.contains(g)) mostra(g); else nascondi();
      };
      w.addEventListener('mousemove', su);
      w.addEventListener('touchstart', su, { passive: true });
      w.addEventListener('touchmove', su, { passive: true });
      w.addEventListener('mouseleave', nascondi);
      w.addEventListener('touchend', () => setTimeout(nascondi, 1200));
      w.addEventListener('focusin', ev => { const g = ev.target.closest('[data-tt]'); if (g) mostra(g); });
      w.addEventListener('focusout', nascondi);
    });
    document.querySelectorAll('.chart-wrap:not(.tt)').forEach(w => {
      let serie = [];
      try { serie = JSON.parse(w.dataset.tip || '[]'); } catch (e) { serie = []; }
      const punti = (serie[0] || {}).p || [];
      if (!punti.length) return;
      const tip = w.querySelector('.tip');
      const muovi = ev => {
        const r = w.getBoundingClientRect();
        const x = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) / r.width;
        const i = Math.max(0, Math.min(punti.length - 1, Math.round(x * (punti.length - 1))));
        tip.hidden = false;
        tip.style.opacity = '1';
        tip.style.left = (24 / 360 * r.width + (r.width - (24 + 64) / 360 * r.width) * (punti.length === 1 ? .5 : i / (punti.length - 1))) + 'px';
        tip.style.top = (r.height * .55) + 'px';
        tip.innerHTML = 'Giornata ' + punti[i][0] + '<br>' + serie.map(s => {
          const v = (s.p[i] || [])[1];
          return esc(s.n) + ': <b>' + (v == null ? '—' : n1(v)) + '</b>';
        }).join('<br>');
      };
      const via = () => { tip.style.opacity = '0'; };
      w.addEventListener('mousemove', muovi);
      w.addEventListener('touchstart', muovi, { passive: true });
      w.addEventListener('touchmove', muovi, { passive: true });
      w.addEventListener('mouseleave', via);
      w.addEventListener('touchend', via);
    });
  }

  // ------------------------------------------------------------------ modali
  function sheet(html) {
    closeSheet();
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    scrim.addEventListener('click', ev => {
      if (ev.target === scrim || ev.target.closest('[data-act="close"]')) closeSheet();
    });
    $('#layer').appendChild(scrim);
    const f = scrim.querySelector('button');
    if (f) f.focus({ preventScroll: true });
    return scrim.firstElementChild;
  }
  // chiusa la simulazione della partita, la pagina sotto (Simula, Giornata, Home) si aggiorna ai voti scritti
  const closeSheet = () => { const c = !!$('#layer').firstChild; $('#layer').innerHTML = ''; if (c) sottoSim(); };

  function notice(text, kind) {
    const d = document.createElement('div');
    d.className = 'notice' + (kind === 'error' ? ' error' : '');
    d.innerHTML = `<span>${esc(text)}</span>`;
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = 'OK';
    b.addEventListener('click', () => d.remove());
    d.appendChild(b);
    $('#notices').appendChild(d);
  }
  const clearNotices = () => { $('#notices').innerHTML = ''; };
  let toastT;
  function toast(t) {
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const d = document.createElement('div');
    d.className = 'toast'; d.setAttribute('role', 'status'); d.textContent = t;
    document.body.appendChild(d);
    clearTimeout(toastT); toastT = setTimeout(() => d.remove(), 2600);
  }

  // ------------------------------------------------------------------ accesso
  function mostraLogin(msg) {
    if (window.Schiera) Schiera.esci();
    document.body.classList.remove('in-schiera');
    $('#view').hidden = false;
    $('#loginCard').hidden = false;
    $('#nav').hidden = true;
    $('#schieraBig').hidden = true;
    $('#liveBox').hidden = true;
    const fb = document.getElementById('simFab');
    if (fb) fb.hidden = true;
    $('#userBtn').hidden = true;
    $('#view').innerHTML = '';
    $('#foot').textContent = '';
    if (msg) notice(msg);
  }

  async function entra() {
    await caricaBase();
    $('#loginCard').hidden = true;
    $('#nav').hidden = false;
    $('#schieraBig').hidden = false;
    $('#userBtn').hidden = false;
    $('#userBtn').textContent = S.team ? bel(S.team.name) : 'Account';
    $('#userHead').innerHTML = `<b>${esc(S.profile.display_name || '')}</b><span>${esc(S.team ? bel(S.team.name) : 'senza squadra')}${isAdmin() ? ' · amministratore' : ''}</span>`;
    $('#adminMenu').hidden = !isAdmin();
    $('#sub').textContent = 'stagione 2026/27';
    clearNotices();
    if (window.Schiera) {
      Schiera.onCambio = aggiornaSchieraSito;
      Schiera.avvia();
    }
    await render();
    avvisaTabelleMancanti();
    rinnovaSebot();
  }

  function avvisaTabelleMancanti() {
    if (!S.mancanti.length) return;
    notice(isAdmin()
      ? 'Il database della stagione non c\u2019è ancora (manca ' + S.mancanti.join(', ') + '). Esegui db/08_stagione.sql nel SQL Editor di Supabase e ricarica: se le tabelle ci sono gi\u00e0, basta "notify pgrst, \'reload schema\';".'
      : 'Il sito è in attesa dei dati della stagione: l\u2019amministratore deve ancora completare l\u2019installazione.');
  }

  // -------------------------------------------------------------------- Sebot
  // Il promemoria della formazione (db/17_sebot.sql e la funzione "sebot"). La mail del
  // giorno prima alle 9 arriva a tutti; le notifiche (il giorno prima alle 14 e un'ora prima
  // che si blocchino i primi giocatori) arrivano sui dispositivi dove si attivano qui.
  const SEBOT_NO = 'ilsolitoculo:sebot:no';                        // invito in Home chiuso
  const sebotSi = () => 'ilsolitoculo:sebot:si:' + (S.uid || '');   // attivate su questo dispositivo
  const standalone = () => !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const suIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* ok */ } } };
  // 'ok' | 'bloccate' | 'ios-browser' (iPhone senza l'app sulla schermata Home) | 'no'
  function pushStato() {
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return suIos() && !standalone() ? 'ios-browser' : 'no';
    return Notification.permission === 'denied' ? 'bloccate' : 'ok';
  }
  const pushReg = () => Promise.race([navigator.serviceWorker.ready,
    new Promise((_, no) => setTimeout(() => no(new Error('Il sito non è pronto per le notifiche: ricarica la pagina e riprova.')), 8000))]);
  const b64uDa = s => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '==='.slice((t.length + 3) % 4)), c => c.charCodeAt(0)); };
  const b64uA = buf => btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // la chiave pubblica delle notifiche: la dà la funzione (e la crea la prima volta)
  let sebotChiave = null;
  async function chiaveSebot() {
    if (sebotChiave) return sebotChiave;
    let r;
    try { r = await SB.fn('sebot', 'azione=chiave'); }
    catch (e) {
      if (e && (e.status === 404 || /not.?found/i.test(e.message || ''))) {
        const x = new Error(isAdmin() ? 'Sebot non è ancora acceso: pubblica la funzione «sebot» ed esegui db/17_sebot.sql (istruzioni in supabase/functions/README.md).'
          : 'Sebot non è ancora acceso: l’amministratore deve completare l’installazione.');
        x.spento = true; throw x;
      }
      throw e;
    }
    if (!r || !r.chiave) throw new Error('Sebot non ha risposto: riprova fra un po’.');
    return (sebotChiave = r.chiave);
  }
  function nomeDispositivo() {
    const ua = navigator.userAgent;
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh|Mac OS/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'computer';
    const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
    return os + (standalone() ? ' · app' : br ? ' · ' + br : '');
  }
  // attiva (o rinnova) le notifiche su questo dispositivo. chiedi: solo da un tocco, perché
  // il permesso il browser lo chiede solo lì
  async function iscriviSebot(chiedi) {
    if (pushStato() !== 'ok') return pushStato();
    if (Notification.permission === 'default') {
      if (!chiedi) return 'no';
      const p = await Notification.requestPermission();
      if (p !== 'granted') return p === 'denied' ? 'bloccate' : 'no';
    }
    const [reg, chiave] = await Promise.all([pushReg(), chiaveSebot()]);
    let sub = await reg.pushManager.getSubscription();
    // chiave cambiata sul server: l'iscrizione vecchia non serve più
    const k = sub && sub.options && sub.options.applicationServerKey;
    if (sub && k && b64uA(k) !== chiave) { await sub.unsubscribe().catch(() => {}); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uDa(chiave) });
    const j = sub.toJSON();
    await SB.rpc('sebot_iscrivi', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_dispositivo: nomeDispositivo() });
    ls.set(sebotSi(), '1');
    return 'attive';
  }
  async function spegniSebot() {
    const reg = await pushReg();
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await SB.rpc('sebot_disiscrivi', { p_endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    ls.set(sebotSi(), null);
  }
  async function sebotAttive() {
    if (pushStato() !== 'ok' || Notification.permission !== 'granted') return false;
    try { return !!(await (await pushReg()).pushManager.getSubscription()) && !!ls.get(sebotSi()); } catch (e) { return false; }
  }
  // a ogni ingresso: chi le ha attivate qui le rinnova in silenzio (chiave nuova, iscrizione
  // scaduta, dispositivo passato a un altro account)
  let sebotRinnovate = false;
  function rinnovaSebot() {
    if (sebotRinnovate || !ls.get(sebotSi()) || pushStato() !== 'ok' || Notification.permission !== 'granted') return;
    sebotRinnovate = true;
    iscriviSebot(false).catch(e => console.warn('Sebot:', e && e.message));
  }

  const SEBOT_ICONA = '<img class="sebot-ico" src="icons/sebot-192.png" alt="" width="44" height="44">';
  // l'invito in Home: solo nell'app installata, finché non si risponde
  function invitoSebot() {
    if (!standalone() || pushStato() !== 'ok' || Notification.permission !== 'default' || ls.get(SEBOT_NO)) return '';
    return `<div class="card sebot-invito">${SEBOT_ICONA}<div><b>Sebot</b> ti ricorda di schierare: il giorno prima della giornata e un’ora prima che si blocchino i primi giocatori.
      <div class="sebot-azioni"><button type="button" class="btn btn-primary" data-sebot-attiva>Attiva le notifiche</button><button type="button" class="btn btn-ghost" data-sebot-no>Non ora</button></div></div></div>`;
  }

  const SEBOT_TESTI = {
    attive: 'Le notifiche sono attive su questo dispositivo.',
    bloccate: 'Le notifiche per questo sito sono bloccate. Riattivale dalle impostazioni del browser (o del telefono, se usi l’app), poi torna qui.',
    'ios-browser': 'Sull’iPhone le notifiche arrivano solo all’app: in Safari tocca Condividi → Aggiungi alla schermata Home, apri Il Solito Culo da lì e torna qui.',
    no: 'Questo browser non riceve notifiche. Ti arriva comunque la mail.'
  };
  async function apriSebot() {
    const email = (SB.user() || {}).email || '';
    const el = sheet(`<div class="sheet-h"><div><h4>Sebot</h4><p>il promemoria della formazione</p></div></div>
      <div class="sheet-b">
        <div class="sebot-testa">${SEBOT_ICONA}<p>Prima di ogni giornata Sebot ti ricorda di schierare: una <b>mail il giorno prima alle 9</b>${email ? ' a ' + esc(email) : ''}, e una <b>notifica il giorno prima alle 14</b> e <b>un’ora prima che si blocchino i primi giocatori</b>. Arrivano a tutti, anche a chi ha già schierato.</p></div>
        <p class="sebot-stato" data-sebot-stato>…</p>
        ${isAdmin() ? `<div class="sebot-prova"><p class="small muted">Per l’amministratore: una mail e una notifica di prova, solo a te.</p>
          <button type="button" class="btn" data-sebot-prova>Manda una prova a me</button><p class="small" data-sebot-esito></p></div>` : ''}
      </div>
      <div class="sheet-f"><button type="button" class="btn btn-ghost" data-act="close">Chiudi</button><button type="button" class="btn btn-primary" data-sebot-tasto hidden></button></div>`);
    const stato = el.querySelector('[data-sebot-stato]'), tasto = el.querySelector('[data-sebot-tasto]');
    let attive = false;
    const mostra = async () => {
      const st = pushStato();
      attive = await sebotAttive();
      stato.textContent = attive ? SEBOT_TESTI.attive : st === 'ok' ? 'Le notifiche non sono attive su questo dispositivo.' : SEBOT_TESTI[st];
      tasto.hidden = st !== 'ok';
      tasto.textContent = attive ? 'Spegni le notifiche' : 'Attiva le notifiche';
      tasto.classList.toggle('btn-primary', !attive); tasto.classList.toggle('btn-ghost', attive);
    };
    await mostra();
    if (pushStato() === 'ok' && !attive) chiaveSebot().catch(() => {}); // pronta per il tocco
    tasto.addEventListener('click', async () => {
      tasto.disabled = true;
      try {
        if (attive) { await spegniSebot(); toast('Notifiche di Sebot spente su questo dispositivo'); }
        else {
          const r = await iscriviSebot(true);
          if (r === 'attive') toast('Notifiche di Sebot attive');
        }
      } catch (e) { stato.textContent = e && e.message ? e.message : 'Non è andata: riprova.'; tasto.disabled = false; return; }
      tasto.disabled = false;
      await mostra();
    });
    const pb = el.querySelector('[data-sebot-prova]');
    if (pb) pb.addEventListener('click', async () => {
      const out = el.querySelector('[data-sebot-esito]');
      pb.disabled = true; out.textContent = 'Sebot sta mandando la prova…';
      try {
        const r = await SB.fn('sebot', 'azione=prova');
        const m = r.mail || {}, n = r.notifiche || {};
        out.textContent = (m.inviata ? 'Mail mandata a ' + m.inviata + '. ' : 'Mail non partita: ' + (m.errore || '?') + ' ')
          + (n.errore ? 'Notifiche: ' + n.errore : n.dispositivi ? `Notifiche: ${n.inviate} su ${n.dispositivi} ${n.dispositivi === 1 ? 'dispositivo' : 'dispositivi'}.` : 'Nessun tuo dispositivo ha le notifiche attive.');
      } catch (e) {
        out.textContent = e && (e.status === 404 || /not.?found/i.test(e.message || '')) ? 'La funzione «sebot» non è pubblicata: vedi supabase/functions/README.md.' : (e && e.message) || 'Prova non riuscita.';
      }
      pb.disabled = false;
    });
  }
  document.addEventListener('click', async ev => {
    if (ev.target.closest('[data-sebot-no]')) { ls.set(SEBOT_NO, '1'); const c = ev.target.closest('.sebot-invito'); if (c) c.remove(); return; }
    const b = ev.target.closest('[data-sebot-attiva]');
    if (!b) return;
    b.disabled = true;
    try {
      const r = await iscriviSebot(true);
      const c = b.closest('.sebot-invito'); if (c) c.remove();
      if (r === 'attive') toast('Notifiche di Sebot attive');
      else if (r === 'bloccate') notice(SEBOT_TESTI.bloccate);
      else ls.set(SEBOT_NO, '1');
    } catch (e) { notice(e && e.message ? e.message : 'Non è andata: riprova dal menu, «Notifiche di Sebot».', 'error'); b.disabled = false; }
  });

  // -------------------------------------------------------------------- eventi
  $('#loginForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const b = $('#loginBtn');
    b.disabled = true; b.textContent = 'Entro…';
    try {
      await SB.signIn($('#email').value, $('#password').value);
      $('#password').value = '';
      await entra();
    } catch (e) {
      console.error(e);
      notice(e && e.message ? e.message : 'Accesso non riuscito.', 'error');
      if (e.code === 'no_profile') await SB.signOut();
    }
    b.disabled = false; b.textContent = 'Entra';
  });

  $('#recoverBtn').addEventListener('click', async () => {
    const email = $('#email').value.trim();
    if (!email) { notice('Scrivi prima la tua email, poi tocca di nuovo.'); return; }
    try { await SB.recover(email, location.origin + location.pathname); notice('Ti ho mandato un’email con il link per reimpostare la password.'); }
    catch (e) { notice(e.message || 'Invio non riuscito.', 'error'); }
  });

  const apriMenu = open => {
    const p = $('#userPop');
    p.hidden = open === undefined ? !p.hidden : !open;
    $('#userBtn').setAttribute('aria-expanded', String(!p.hidden));
  };
  $('#userBtn').addEventListener('click', e => { e.stopPropagation(); apriMenu(); });
  document.addEventListener('click', e => { if (!e.target.closest('.top')) apriMenu(false); });
  $('#logoutBtn').addEventListener('click', async () => {
    apriMenu(false);
    await SB.signOut();
    S.profile = null; S.team = null; S.pronta = false;
    mostraLogin();
  });
  $('#adminBtn').addEventListener('click', () => { apriMenu(false); $('#roundFile').click(); });
  // tutte le formazioni della giornata in corso in un file solo
  $('#tutteBtn').addEventListener('click', () => {
    apriMenu(false);
    const r = roundCorrente();
    const sa = (S.md && S.md.id) || (r && r.serie_a);
    if (!sa) { notice('Non c’è una giornata in corso.'); return; }
    if (r) S.giornataScelta = r.id;
    if (location.hash !== '#/giornata/formazioni') location.hash = '#/giornata/formazioni';
    scaricaTutte(sa);
  });
  $('#fcBtn').addEventListener('click', () => { apriMenu(false); $('#fcFile').click(); });
  $('#votiBtn').addEventListener('click', () => { apriMenu(false); $('#votiFile').click(); });
  $('#votiFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; caricaVotiLive(f); });
  $('#fcFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; caricaFc(f); });
  // le funzioni da amministratore di Schiera: si aprono nella sezione Schiera
  [['#rosterBtn', 'rose'], ['#calBtn', 'calendario'], ['#clubBtn', 'squadre'], ['#matchdayBtn', 'giornata'],
   ['#scadBtn', 'scadenza'], ['#admFormBtn', 'formazione']].forEach(([id, f]) => {
    $(id).addEventListener('click', () => {
      apriMenu(false);
      // a giornata in corso Schiera può aprirsi su La sfida: qui serve la formazione
      S.sfidaTab = 'form'; sfidaTop();
      if (S.sezione !== 'schiera') location.hash = '#/schiera';
      Schiera.admin[f]();
    });
  });
  $('#pwdBtn').addEventListener('click', () => { apriMenu(false); Schiera.nuovaPassword(null, { annullabile: true }); });
  $('#sebotBtn').addEventListener('click', () => { apriMenu(false); apriSebot(); });
  // l'app sul telefono (Android): il browser la propone, noi mettiamo il pulsante nel menu
  let installa = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installa = e; $('#installBtn').hidden = false; });
  $('#installBtn').addEventListener('click', async () => {
    apriMenu(false);
    if (!installa) return;
    installa.prompt();
    try { await installa.userChoice; } catch (e) { /* ignora */ }
    installa = null; $('#installBtn').hidden = true;
  });
  $('#roundFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; caricaGiornata(f); });
  $('#themeBtn').addEventListener('click', () => {
    apriMenu(false);
    const ora = document.documentElement.getAttribute('data-theme');
    const scuro = ora ? ora === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', scuro ? 'light' : 'dark');
    const p = prefs(); p.tema = scuro ? 'light' : 'dark'; setPrefs(p);
  });

  // tocchi dentro le sezioni
  $('#view').addEventListener('click', ev => {
    // mercato
    const sv = ev.target.closest('[data-svinc]');
    if (sv) { apriSvincolato(+sv.dataset.svinc); return; }
    const mr = ev.target.closest('[data-mf-ruolo]');
    if (mr) {
      S.mf.ruolo = mr.dataset.mfRuolo;
      if (S.mf.ruolo !== 'P' && ['gs', 'rp'].includes(S.mf.ord)) S.mf.ord = 'fm';
      if (S.mf.ruolo === 'P' && ['gf', 'ass'].includes(S.mf.ord)) S.mf.ord = 'fm';
      document.querySelectorAll('[data-mf-ruolo]').forEach(b => b.setAttribute('aria-pressed', String(b === mr)));
      const so = document.querySelector('[data-mf="ord"]'); if (so) so.value = S.mf.ord;
      ridisegnaSvincolati(); return;
    }
    const th = ev.target.closest('th[data-ord]');
    if (th) {
      const k = th.dataset.ord;
      S.mf.verso = S.mf.ord === k ? -S.mf.verso : (k === 'nome' || k === 'club' ? 1 : -1);
      S.mf.ord = k;
      const so = document.querySelector('[data-mf="ord"]'); if (so) so.value = k;
      const vb = document.querySelector('[data-mf-verso]'); if (vb) vb.textContent = S.mf.verso < 0 ? '↓ dal più alto' : '↑ dal più basso';
      ridisegnaSvincolati(); return;
    }
    const mv = ev.target.closest('[data-mf-verso]');
    if (mv) { S.mf.verso = -S.mf.verso; mv.textContent = S.mf.verso < 0 ? '↓ dal più alto' : '↑ dal più basso'; ridisegnaSvincolati(); return; }
    const oa = ev.target.closest('[data-op-annulla]');
    if (oa) { annullaOp(+oa.dataset.opAnnulla); return; }
    const om = ev.target.closest('[data-op-modello]');
    if (om) { om.disabled = true; modelloDopo(+om.dataset.opModello, false); return; }
    if (ev.target.closest('[data-copia-riep]')) { copiaRiepilogo(); return; }
    const ox = ev.target.closest('[data-opx]');
    if (ox) { if (!ox.disabled) azioneOperazione(ox); return; }
    const or = ev.target.closest('[data-op-riportata]');
    if (or) { or.disabled = true; segnaRiportata(+or.dataset.opRiportata); return; }
    const fsq = ev.target.closest('[data-form-sq]');
    if (fsq) { mostraFormazione(fsq.dataset.formSq); return; }
    const af = ev.target.closest('[data-adm-form]');
    if (af && window.Schiera) { S.sfidaTab = 'form'; location.hash = '#/schiera'; Schiera.admin.modifica(af.dataset.admForm); return; }
    const si = ev.target.closest('[data-sim]');
    if (si) { const [r, s] = si.dataset.sim.split(':').map(Number); apriSimula(r, s); return; }
    const m = ev.target.closest('[data-match]');
    if (m) { const [r, s] = m.dataset.match.split(':').map(Number); apriPartita(r, s); return; }
    const fm = ev.target.closest('[data-formazioni]');
    if (fm) { const [r, s] = fm.dataset.formazioni.split(':').map(Number); apriFormazioni(r, s); return; }
    const tt = ev.target.closest('[data-tutte]');
    if (tt) { scaricaTutte(+tt.dataset.tutte); return; }
    const g = ev.target.closest('[data-gio]');
    if (g && g.dataset.gio) { S.giornataScelta = +g.dataset.gio; render(); return; }
    const sq = ev.target.closest('[data-squadra]');
    if (sq) { S.squadraScelta = sq.dataset.squadra; render(); return; }
    const cf = ev.target.closest('[data-conf]');
    if (cf) return;
    const se = ev.target.closest('[data-serie]');
    if (se) { const p = prefs(); p.graficoSquadra = se.dataset.serie; setPrefs(p); render(); return; }
  });

  // filtri degli svincolati: si ridisegna solo la tabella
  const filtroMercato = ev => {
    const f = ev.target.closest('[data-mf]');
    if (!f) return false;
    S.mf[f.dataset.mf] = f.value;
    if (f.dataset.mf === 'ord') {
      S.mf.verso = f.value === 'nome' || f.value === 'club' ? 1 : -1;
      const vb = document.querySelector('[data-mf-verso]'); if (vb) vb.textContent = S.mf.verso < 0 ? '↓ dal più alto' : '↑ dal più basso';
    }
    ridisegnaSvincolati();
    return true;
  };
  $('#view').addEventListener('input', ev => {
    if (ev.target.matches('[data-mf="q"]')) filtroMercato(ev);
    // l'operazione: numeri, nota e ricerca degli svincolati (le tendine passano da "change")
    else if (ev.target.matches('input[data-opi], input[data-opa]')) campoOperazione(ev.target, false);
  });
  $('#view').addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.target.matches('tr[data-svinc]')) apriSvincolato(+ev.target.dataset.svinc);
  });

  $('#view').addEventListener('change', ev => {
    // la ricerca si aggiorna mentre si scrive: il "change" all'uscita dal campo ridisegnerebbe
    // la tabella proprio mentre si tocca un giocatore, e il tocco andrebbe perso
    if (ev.target.matches('[data-mf="q"]')) return;
    if (filtroMercato(ev)) return;
    if (ev.target.matches('select[data-opa], select[data-opi]')) { campoOperazione(ev.target, true); return; }
    const cf = ev.target.closest('[data-conf]');
    if (!cf) return;
    S.confrontoB = cf.value;
    render();
  });

  $('#nav').addEventListener('click', ev => { if (ev.target.closest('#altroBtn')) apriAltro(); });

  window.addEventListener('hashchange', () => {
    const prima = S.sezione;
    leggiIndirizzo();
    if (S.sezione === 'giornata' && prima !== 'giornata') S.giornataScelta = null;   // si riparte dalla giornata giusta
    if (S.pronta) render();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); apriMenu(false); } });
  // i giocatori de La sfida si aprono anche da tastiera
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-sim-gioc]')) { e.preventDefault(); e.target.click(); }
  });

  // --------------------------------------------------------------------- avvio
  (async function start() {
    const p = prefs();
    if (p.tema) document.documentElement.setAttribute('data-theme', p.tema);
    leggiIndirizzo();
    if (!window.SB || !SB.configured()) {
      $('#loginCard').hidden = true;
      $('#view').innerHTML = '<div class="card"><h2>Sito non collegato</h2><p class="muted">Manca la configurazione del database della lega.</p></div>';
      return;
    }
    const hash = SB.adoptFromHash ? SB.adoptFromHash() : null;
    try {
      if (hash && hash.type === 'recovery') {
        mostraLogin();
        if (window.Schiera) Schiera.nuovaPassword(() => entra());
        return;
      }
      if (SB.session()) { await entra(); return; }
    } catch (e) {
      console.error(e);
      await SB.signOut();
      mostraLogin(e && e.message ? e.message : 'Devi entrare di nuovo.');
      return;
    }
    mostraLogin();
  })();
})();
