# Il sito della lega

Il sito con tutto quello che succede nella lega: rose, calendario e risultati,
classifiche, statistiche, coppe, playoff, albo d'oro e premi.

**Aprilo qui:** https://nicosiav.github.io/ilsolitoculo/

Serve l'account della lega: rose, voti e formazioni restano fra i partecipanti.

## Le sezioni

Sette sezioni. Al telefono la barra in basso ha Home, Giornata, **Schiera** (il
pulsante verde al centro, con un pallino rosso finché la formazione della
giornata non è salvata), Classifiche e **Altro**, che apre Squadre, Lega e Mercato. Sul
computer stanno tutte nella barra in alto e Schiera è il riquadro verde con il
conto alla rovescia in cima a ogni sezione.

| Sezione | Schede | Cosa c'è |
|---|---|---|
| Home | | il riquadro verde per schierare, con il conto alla rovescia; la tua squadra, l'ultima giornata, la prossima partita, l'andamento, la classifica |
| Giornata | Partite · Formazioni | le partite di ogni giornata: toccandone una si aprono le due squadre affiancate, casa a sinistra e fuori a destra (tabellino con i fantavoti se è giocata, formazioni salvate in Schiera se è da giocare); in Formazioni si sceglie la squadra in cima (si vede subito chi ha salvato, e con ✎ chi ha avuto una modifica dell'amministratore) e sotto c'è la sua formazione, salvata in Schiera o, per le giornate giocate, come risulta dal file con i fantavoti, con **contro …** per la partita. All'amministratore: **Scarica tutte in un file .xls** |
| Schiera | | la formazione della giornata ([dettagli](../schiera-formazione/README.md)) |
| Classifiche | Campionato · Corretta · Coppa di Lega · Sfigometro · Gol reali · Coppa · Playoff | tutte le classifiche del regolamento, la Coppa con gli accoppiamenti e la Supercoppa, il tabellone e le regole dei playoff |
| Squadre | Sintesi · Rosa · Statistiche · Confronto | per ogni squadra: numeri e ultime partite; la rosa con costo, anno di contratto e penale di svincolo, media e fantamedia di lega e (se caricate) di Serie A da Fantacalcio.it; punteggio contro la media, posizione nel tempo, serie, punti per reparto, migliori e peggiori, bonus, formazione ideale; il confronto con un'altra squadra |
| Lega | Statistiche · Albo d'oro · Premi | record e curiosità, punteggi di ogni giornata, punti lasciati in panchina, cannonieri, migliori medie; la bacheca e tutte le stagioni dal 1991/92; montepremi e crediti |
| Mercato | Svincolati · Operazioni | gli svincolati (il LISTONE del file di giornata) con le statistiche di Serie A di Fantacalcio.it: filtri per ruolo, squadra e nome, ordinamento su ogni colonna (sul computer toccando l'intestazione, al telefono con "Ordina per"); lo storico delle operazioni. All'amministratore: **prendere** uno svincolato al posto di un giocatore in rosa, l'elenco di cosa riportare nel file e l'annullamento |

I vecchi indirizzi (`#/calendario`, `#/rose`, `#/statistiche`…) portano da soli
alla sezione nuova.

### La formazione ideale

Per ogni squadra e giornata: i migliori di chi ha preso un voto, con un portiere e
il modulo che dà più punti fra quelli ammessi (3-4-3, 3-5-2, 4-3-3, 4-4-2, 4-5-1,
5-3-2, 5-4-1). I "punti lasciati in panchina" sono la differenza con i fantavoti di
chi è entrato davvero (il punteggio di Coppa di Lega: senza fattore campo e bonus
del modulo). I calcoli stanno in `src/calcoli.js`.

Il sito si installa come app: su Android dal menu in alto a destra ("Installa
l'app sul telefono") o dal menu di Chrome; su iPhone da Safari → Condividi →
"Aggiungi alla schermata Home".

## Per l'amministratore

Nel menu in alto a destra, oltre a **Carica la giornata** (qui sotto):

- **Scarica tutte le formazioni**: un solo `.xls` con il modello della lega
  (Supabase Storage, `modelli/formazioni.xls`) e ogni foglio squadra compilato con
  la formazione salvata, come se ognuno avesse scaricato il suo; chi non ha salvato
  resta con il foglio vuoto (colonna D e H31:K52) e il sito lo dice prima. Lo stesso
  pulsante sta in fondo a Giornata → Formazioni, per qualsiasi giornata.
- **Modifica una formazione**: sceglie una squadra e ne modifica la formazione in
  Schiera, senza blocchi né scadenze (lo stesso dal pulsante «✎ Modifica come
  amministratore» sulla pagina della squadra in Giornata → Formazioni, o dal menu
  «Formazione di» in Schiera). Salva con una nota facoltativa; la modifica è
  pubblica: compare con ✎ nel selettore e con un avviso (autore, ora, cambi, nota)
  sulla pagina della formazione di quella squadra e nella partita, e la squadra la
  vede in Schiera ([`db/12_scadenze.sql`](../../db/12_scadenze.sql)).
- **Scadenza delle formazioni**: la scadenza della formazione completa della
  giornata in corso, ricavata dal calendario (domenica 12.00 nel weekend, mercoledì
  20.00 nei turni infrasettimanali); si può spostare o rimettere com'era.
- **Carica le medie di Fantacalcio.it**: l'Excel scaricato a mano dalla pagina
  [Statistiche Serie A](https://www.fantacalcio.it/statistiche-serie-a) (`.xlsx`, o
  `.xls`). Il sito lo legge nel browser (`src/fantacalcio.js`), abbina i giocatori
  per nome (e ruolo e squadra quando serve), mostra un'anteprima e lo salva con
  `import_fc_stats()` ([`db/10_fantacalcio.sql`](../../db/10_fantacalcio.sql)).
  Niente scaricamenti automatici: le condizioni d'uso di Fantacalcio.it (art. 3.3 e
  8) non li permettono, né permettono di ripubblicare i dati; in Rosa compaiono solo
  ai partecipanti, con la fonte e la data.

## Mercato

L'amministratore mette insieme un'**operazione** in **Mercato → Nuova operazione**
([`db/13_mercato_operazioni.sql`](../../db/13_mercato_operazioni.sql),
`mercato_operazione()`): in una sola operazione, anche fra più squadre,

- **svincoli**: chi esce, anche senza nessun acquisto in cambio. Il costo dello
  svincolo parte dalla penale del giocatore e si può cambiare (negativo se è un
  rimborso);
- **acquisti dagli svincolati**, in qualsiasi ruolo (si cercano per nome lì, o si
  toccano in Mercato → Svincolati → «Aggiungi all'operazione»), con la squadra e il
  costo, che diventa il costo in rosa;
- **cessioni fra squadre**, senza vincoli di reparto: uno scambio sono due
  cessioni, una per verso, e una cessione da sola dà un giocatore senza riceverne
  uno. Il costo in rosa resta il suo, ma si può cambiare; gli anni di contratto
  restano i suoi;
- **passaggi di crediti** da una squadra all'altra.

Sotto, «Dopo l'operazione» mostra per ogni squadra toccata la rosa prima e dopo
(totale e reparti) e i crediti: limiti delle rose (da 22 a 29 giocatori; portieri
3–4, difensori 7–10, centrocampisti 7–10, attaccanti 5–7, nella tabella
`rosa_limiti`) e crediti si controllano sul risultato, e se qualcosa non torna
**Conferma l'operazione** resta spenta (il database rifà gli stessi controlli).
L'operazione in costruzione resta finché non si conferma o si svuota.

**Anni di contratto e penale.** Il "secondo numero" del foglio ROSE è la penale di
svincolo: `=IF(costo="","",ROUND(costo/k,0))`, con k = 3, 4 o 5 se il giocatore è al
1°, 2° o 3° anno di contratto con la squadra. Il sito legge l'anno dal divisore della
formula di ogni riga quando carichi il file di giornata (`src/giornata.js`, con
`grid().tokens()` del motore) e lo mostra in Squadre → Rosa («3° anno · penale 7»),
nel foglio dell'operazione, in Operazioni e nell'elenco da riportare. Chi viene preso
dagli svincolati parte dal 1° anno (penale = costo/3); chi passa a un'altra squadra
tiene i suoi anni e la penale si ricalcola dal costo con lo stesso divisore.

Alla conferma:

- chi esce va fra gli svincolati (o nella squadra nuova, se ceduto); resta nel
  database senza posto, così le formazioni passate lo mostrano ancora, ed esce
  dalle formazioni salvate delle giornate non iniziate. La squadra in Schiera vede
  l'avviso «La tua formazione ha un posto vuoto: X è stato svincolato» (o «è stato
  ceduto a un'altra squadra»), lo stato «da rifare» e il pallino rosso, finché non
  la salva di nuovo; anche in Giornata → Formazioni risulta «da rifare»;
- chi entra prende la riga lasciata libera da chi esce dalla stessa squadra con lo
  stesso ruolo, altrimenti la prima riga libera del suo ruolo (P 1–4, D 5–14,
  C 15–24, A 25–31 del foglio ROSE, cioè posti 1–31), con il suo costo, la penale e
  l'anno di contratto;
- il sito aggiorna il modello delle formazioni (`modelli/formazioni.xls`): nel
  foglio ROSE nome, costo e crediti delle squadre toccate (il "secondo numero" è una
  formula della riga e si ricalcola dal costo), nel LISTONE chi è svincolato entra
  e chi è preso esce. I fogli squadra prendono i nomi da ROSE, così il file che
  ognuno scarica da Schiera ha già i giocatori nuovi.

In **Mercato → Operazioni** ci sono tutte le operazioni con i loro movimenti (le
vedono tutti) e, solo per l'amministratore, l'elenco di cosa riportare nel file di
giornata: per ogni squadra le righe di ROSE da cambiare (con l'anno di contratto e il
divisore del secondo numero: «costo 2, 1° anno (secondo numero = costo/3 = 1)»), i
crediti, il LISTONE e le
righe del registro MERCATO nel vostro formato («VALERIO | Scarto (+1) di RAMON»,
«[VALERIO] --- [MASSIMO] | Scambio: [DAVIS K.] --- [MIRANDA J.] (+5 crediti a
MASSIMO)»), con **Copia l'elenco**. L'ultima operazione si annulla finché il file
di giornata non l'ha recepita: torna tutto com'era, anche nelle formazioni salvate
se il posto è ancora libero e la giornata non è iniziata. **È già nel file** segna
a mano un'operazione già riportata (serve per quelle di soli crediti).

Quando carichi il file di giornata l'anteprima dice quali operazioni ci sono già
e quali no; dopo il caricamento il LISTONE del file diventa la lista degli
svincolati, le operazioni trovate nel foglio ROSE escono dall'elenco, i crediti si
allineano e il sito segnala le rose diverse fra file e sito.

Senza `13_mercato_operazioni.sql` il sito mostra le operazioni già fatte e chiede
di eseguirlo per farne di nuove.

## Simulazione della giornata in corso

Durante il turno, in **Giornata → Partite** ogni partita della giornata in corso ha
il pulsante **Simula** (ci si arriva anche da «Simula la tua partita» in Home e
da «Simula la partita» in Schiera). Si vedono le due formazioni salvate, una per
volta; per ogni giocatore che non ha ancora un voto ufficiale si scrive il
fantavoto (voto più bonus e malus) oppure «s.v.» se non gioca; chi resta vuoto
prende il **6 politico**. **Simula punteggio** fa il calcolo come il file di
giornata: sostituzioni (al massimo 5, P 1 · D 3 · C 3 · A 2, nell'ordine della
panchina e poi della panchina extra; il primo titolare non sostituibile prende 3
d'ufficio, gli altri 0), fattore campo (+2 a chi gioca in casa, con un interruttore
per toglierlo), bonus modulo dato all'avversario (3-4-3 +1,5 · 4-3-3 +1 · 3-5-2
+0,5 · 4-4-2 0 · 5-3-2 −0,5 · 4-5-1 −1 · 5-4-1 −1,5), gol (66 = 1, poi uno ogni 6
punti) e i casi particolari (sotto i 60, 0-0 con 6 punti di scarto, pari con 4
punti di scarto: un gol in più, al massimo uno). I voti scritti si salvano
sull'account di chi simula (tabella `sim_voti` di
[`db/16_simula_voti.sql`](../../db/16_simula_voti.sql)): li ritrova su ogni
telefono o computer con cui entra e nessun altro li vede. Il sito ne tiene una copia
nel browser, così il calcolo è immediato: ogni modifica va subito nella copia e nel
database dopo un attimo (una chiamata sola per una serie di voti scritti di fila).
All'apertura, e quando si torna sulla pagina, vince la versione più recente tra
quella del database (magari scritta da un altro dispositivo) e quella del browser; i
voti rimasti nel browser da prima di 16 si caricano sull'account al primo accesso.
La copia nel browser è per account, quindi chi entra dopo sullo stesso telefono non
vede i voti dell'altro. Senza 16 (o se il database non risponde) i voti restano nel
browser, come prima, e il sito lo dice.

I **voti ufficiali** li carica l'amministratore: menu → **Carica i voti della
giornata**, con l'Excel scaricato a mano dalla pagina dei voti di Fantacalcio.it
(pulsante «Scarica»; niente download automatici, come per le medie). Il sito legge
il foglio «Fantacalcio» (i voti della redazione, quelli della lega), abbina i
giocatori alle rose squadra di Serie A per squadra e calcola il fantavoto con i
bonus della lega: gol +3 (anche su rigore, colonna Rf), assist +1, ammonizione
−0,5, espulsione −1, rigore sbagliato −3, autogol −2; per il portiere −1 a gol
subito, rigore parato +3, porta inviolata +0,5. Un «6*» è senza voto. Le squadre
di Serie A presenti nel file hanno giocato: chi è in rosa in una di quelle squadre
e non ha una riga è senza voto (e scatta la sostituzione). Si può ricaricare a ogni
partita; il caricamento sostituisce il precedente e si può togliere. Serve
[`db/14_voti_live.sql`](../../db/14_voti_live.sql); senza, la simulazione va con i
soli voti scritti a mano.

### La sezione Simula

Per tutta la giornata in corso c'è la sezione **Simula** (`#/simula`; al telefono in
Altro, sul computer nella barra): la tua partita, le altre col risultato simulato e
«Se finisse così» con quattro schede, Campionato, Coppa di Lega (totale con il
punteggio della giornata), Coppa (classifica parallela e quarti) e Playoff (primo
turno). Il calcolo usa i voti ufficiali se l'amministratore li ha caricati, poi i
voti scritti da chi guarda, poi il 6 politico; un voto scritto vale subito
dappertutto e resta sull'account per la giornata. Le partite senza nessun voto non
spostano le classifiche; i gol reali contano solo i voti ufficiali; i crediti sono
quelli di adesso. Dal primo fischio la sezione prende risalto: il riquadro verde
della Home mostra la tua partita (sotto, la striscia per Schiera con il conto alla
rovescia, gialla se la formazione non è salvata), Giornata → Partite apre sulla
giornata in corso, Schiera ha la scheda **La sfida** accanto alla formazione e al
telefono un pulsante fisso porta a Simula (scivola via scorrendo verso il basso).
Il pallino rosso c'è solo con i voti ufficiali. Con `?sim=0` nell'indirizzo si
torna alla sola simulazione della partita. La classifica parallela della Coppa è in
`src/coppe.js` (provata da `test/coppe.test.js`: con il file della 13ª dà gli
stessi punti del foglio COPPA); il regolamento delle coppe è nel progetto
(`claude/sito-lega/regolamento-coppe.md`).

Le regole sono in `src/simula.js`; rifatte sulle 13 giornate giocate del 2026/27
danno gli stessi totali e gli stessi gol del file in tutte le 104 righe; voto +
bonus sull'Excel della 15ª di Serie A ridà i 166 fantavoti del file di lega della 13ª.

## Sebot, il promemoria della formazione

Prima di ogni giornata **Sebot** manda a tutti una mail il giorno prima della prima
partita alle 9 e una notifica sull'app il giorno prima alle 14 e un'ora prima che si
blocchino i primi giocatori (server: `db/17_sebot.sql` e la funzione
[`sebot`](../../supabase/functions/README.md#sebot)). Sul sito:

- menu → **Notifiche di Sebot**: dice cosa arriva e quando, se le notifiche sono
  attive su questo dispositivo, e le accende o le spegne. Se non si può spiega
  perché: notifiche bloccate nelle impostazioni, iPhone senza l'app sulla schermata
  Home (lì le notifiche arrivano solo all'app), browser senza notifiche. Per
  l'amministratore c'è **Manda una prova a me** (una mail e una notifica solo a lui,
  con l'esito);
- nell'app installata, in Home, l'invito «Attiva le notifiche / Non ora» finché non
  si risponde;
- l'iscrizione usa la chiave pubblica che dà la funzione (`?azione=chiave`) e si
  salva con `sebot_iscrivi()`; a ogni ingresso chi le ha attivate le rinnova in
  silenzio (chiave nuova, iscrizione scaduta, telefono passato a un altro account);
- `src/sw.js` mostra la notifica (titolo «Sebot», icona del robot) e al tocco apre
  Schiera, o ci riporta il sito se è già aperto.

Le icone di Sebot sono `src/sebot.svg` (a colori) e `src/sebot-badge.svg` (la sagoma
per la barra delle notifiche di Android): `python3 tools/sito-lega/sebot_icone.py`
ne ricava `docs/icons/sebot-192.png` e `sebot-badge-96.png`, che usano anche le mail.

## Ogni settimana: carica la giornata

L'amministratore apre il menu in alto a destra → **Carica la giornata** e sceglie
il file `.xls` della giornata (quello con i fogli `voti`, `CALENDARIO`,
`CLASSIFICHE`, `SUPERCLASSIFICA`, `GOL REALI`, `ROSE` e un foglio per squadra).

Il sito legge il file nel browser, mostra un'anteprima (giornata, partite, voti,
punteggi di ogni squadra) e, dopo la conferma, scrive tutto nel database in una
sola operazione: risultati e calendario, voti e fantavoti di ogni giocatore,
formazioni realmente schierate con subentri e marcatori, classifiche,
superclassifica, gol reali, rose e crediti.

Le formazioni salvate in Schiera **non vengono toccate**: se non coincidono con
quelle del file, il sito le mostra a confronto. Vale il file, perché è quello
con cui sono stati calcolati i punteggi.

La giornata 1 della lega è la 3ª di Serie A (regolamento, punto 5.1): il
collegamento lo fa il sito da solo.

## Se il sito dice che manca una tabella

*"Could not find the table 'public.rounds' in the schema cache"* vuol dire che
il database della stagione non c'è ancora: esegui `db/08_stagione.sql` nel SQL
Editor di Supabase. Se le tabelle ci sono già, è solo la cache di PostgREST:

```sql
notify pgrst, 'reload schema';
```

Il sito in quel caso entra lo stesso e lo dice in chiaro all'amministratore: le
sezioni restano vuote finché le tabelle non ci sono.

## Sviluppo

- `src/index.html`, `src/app.css`, `src/app.js` — il sito.
- `src/giornata.js` — lettura del file .xls di giornata (tutti i fogli).
- `src/calcoli.js` — formazione ideale, punti per reparto, serie, record, distribuzione dei punteggi, posizioni nel tempo (funzioni pure, provate da `test/calcoli.test.js`).
- `src/fantacalcio.js` — lettura degli Excel di Fantacalcio.it (statistiche di Serie A e voti di una giornata; `.xlsx` senza librerie, `.xls` con il motore di Schiera) e abbinamento alle rose.
- `src/simula.js` — il calcolo di una partita come nel file di giornata (fantavoto da voto ed eventi, sostituzioni, fattore campo, bonus modulo, gol e casi particolari), per la simulazione; funzioni pure, provate da `test/simula.test.js`.
- `src/coppe.js` — classifica parallela della Coppa (punti densi e spareggio del regolamento), quarti e primo turno dei playoff, per «Se finisse così»; funzioni pure, provate da `test/coppe.test.js`.
- Schiera arriva da `tools/schiera-formazione/src/` (`ui.html`, `ui.css`, `ui.js`): `build.py` la mette al posto del segnaposto in `src/index.html` e ne chiude lo stile sotto `.sch`, così non tocca il resto del sito.
- `src/manifest.webmanifest`, `src/sw.js` — il sito come app installabile (il service worker non tiene niente in cache) e le notifiche di Sebot; `test/sw.test.js` prova notifica e tocco.
- `src/logo.svg` — il marchio della lega (il "colpo di culo"). `build.py` lo mette
  nell'intestazione e lo usa come favicon; `icons/make_icons.py` ne ricava le PNG
  in `docs/icons/` (favicon, icone dell'app e icona per la schermata Home dell'iPhone). Se cambi il
  logo, rilancia tutti e due.
- il motore `.xls` e il client Supabase arrivano da `tools/schiera-formazione/src/`.

```bash
python3 tools/sito-lega/build.py                      # aggiorna docs/index.html
node -e "const G=require('./tools/sito-lega/src/giornata.js'),fs=require('fs');
         console.log(Object.keys(G.parse(new Uint8Array(fs.readFileSync('giornata.xls')),'x')))"
```

Le prove del sito girano contro un finto Supabase costruito dal file di giornata
vero: vedi [`test/mock/`](test/mock/README.md). I calcoli si provano anche da soli:

```bash
python3 tools/sito-lega/test/mock/fantacalcio_finto.py /tmp/fc_stats.xlsx    # un Excel di Fantacalcio.it finto
node tools/sito-lega/test/calcoli.test.js "giornata.xls" /tmp/fc_stats.xlsx
node tools/sito-lega/test/simula.test.js              # le regole, su casi inventati
node tools/sito-lega/test/coppe.test.js               # classifica della Coppa, quarti, playoff (GIORNATA=… per il confronto con il file)
node tools/sito-lega/test/sw.test.js                  # il service worker: notifiche di Sebot
# con i dati veri (non nella repo): le giornate giocate e l'Excel dei voti di Fantacalcio.it
STORICO=/tmp/storico.json VOTI=Voti_Fantacalcio_..._Giornata_15.xlsx GIORNATA="13 Campionato - Tredicesima Giornata.xls" \
  node tools/sito-lega/test/simula.test.js
```

`storico.json` sono le formazioni delle giornate giocate con i fantavoti, una riga
per squadra e giornata: `[{round, squadra, casa, modulo, avversario, totale,
gol_fatti, gol_subiti, slots: [{pos, ruolo, fantavoto}]}]` (fantavoto `null` = senza
voto). Si ricava dal database con `round_teams` (formazione, modulo, totale, gol) e
`player_votes` (ruolo e fantavoto di ognuno, anche dei panchinari non entrati);
`VOTI` e `GIORNATA` devono essere della stessa giornata (la 15ª di Serie A è la 13ª
della lega).
