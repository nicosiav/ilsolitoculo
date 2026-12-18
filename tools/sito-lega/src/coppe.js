/* Il Solito Culo — coppe e playoff (funzioni pure, provabili con Node).
 * Classifica parallela della Coppa (foglio COPPA del file di giornata, regolamento 2.2),
 * accoppiamenti dei quarti e primo turno dei playoff. Le usa la simulazione per la
 * classifica «se finisse così»; il calcolo è lo stesso di calcola.js (ramo
 * calcolo-giornata), provato sulle 13 giornate giocate del 2026/27. */
(function (root) {
  'use strict';

  const tonda = v => Math.round(v * 100) / 100;
  const nome = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // Punti a scalare «densi»: pari merito stessi punti, chi segue prende i successivi
  // (16, 14, 14, 12… e non 16, 14, 14, 10…)
  function puntiDensi(valori, massimo, passo) {
    const distinti = [...new Set(valori.map(v => tonda(v)))].sort((a, b) => b - a);
    return valori.map(v => massimo - passo * distinti.indexOf(tonda(v)));
  }

  // La classifica parallela. righe: [{ id, nome, campionato, coppa_lega, gol, crediti }],
  // nell'ordine della classifica di campionato. Campionato e Coppa di Lega danno 16, 14,
  // 12…; gol reali totali e crediti residui 8, 7, 6…; a parità contano, nell'ordine, i
  // punti presi da campionato, Coppa di Lega, gol reali e crediti (N.B. del foglio).
  const PARTI = [
    { k: 'campionato', doppio: true }, { k: 'coppa_lega', doppio: true },
    { k: 'gol', doppio: false }, { k: 'crediti', doppio: false }
  ];
  function classifica(righe) {
    const n = righe.length;
    const punti = PARTI.map(p => puntiDensi(righe.map(r => +r[p.k] || 0), p.doppio ? 2 * n : n, p.doppio ? 2 : 1));
    const out = righe.map((r, i) => {
      const parti = PARTI.map((p, j) => punti[j][i]);
      return Object.assign({}, r, { parti, punti: parti.reduce((a, x) => a + x, 0) });
    });
    out.sort((a, b) => b.punti - a.punti || b.parti[0] - a.parti[0] || b.parti[1] - a.parti[1]
      || b.parti[2] - a.parti[2] || b.parti[3] - a.parti[3] || nome(a.nome || '', b.nome || ''));
    out.forEach((r, i) => { r.pos = i + 1; });
    return out;
  }

  // Quarti (regolamento 2.2): 1-8 (A), 4-5 (B), 2-7 (C), 3-6 (D), gara unica in casa del
  // meglio piazzato. Semifinali A-B e C-D (2.3).
  const QUARTI = [['A', 1, 8], ['B', 4, 5], ['C', 2, 7], ['D', 3, 6]];
  const quarti = cl => cl.length < 8 ? [] : QUARTI.map(([lettera, a, b]) => ({ lettera, casa: cl[a - 1], fuori: cl[b - 1] }));

  // Playoff, primo turno: 4-1, 3-2, 8-5, 7-6 sulla classifica finale del campionato,
  // andata in casa del peggio piazzato (il primo nominato).
  const PLAYOFF = [[4, 1], [3, 2], [8, 5], [7, 6]];
  const playoff = camp => camp.length < 8 ? [] : PLAYOFF.map(([a, b]) => ({ andataCasa: camp[a - 1], meglio: camp[b - 1], posA: a, posB: b }));

  const api = { puntiDensi, classifica, quarti, playoff, QUARTI, PLAYOFF };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Coppe = api;
})(typeof window !== 'undefined' ? window : this);
