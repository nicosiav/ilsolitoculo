# Database della lega (Supabase)

Postgres gestito, con account e permessi. È la base su cui crescerà la piattaforma: per ora ci vivono squadre, rose, giornate, formazioni e log.

## Cosa c'è dentro

| Tabella | A cosa serve |
|---|---|
| `teams` | le squadre della lega (una per partecipante) |
| `profiles` | un record per account: nome, ruolo (`player` o `admin`), squadra |
| `players` | le rose: 31 posti per squadra, con ruolo, nome e squadra di Serie A. Chi esce dalla rosa resta senza posto (`slot` vuoto) per lo storico delle formazioni |
| `fixtures` | il calendario della Serie A: partite, orari, giornata |
| `club_aliases` | i nomi delle squadre secondo l'API tradotti in quelli della lega |
| `matchdays` | le giornate ricavate dal calendario: prima partita, ultima partita, chiusura, scadenza della formazione completa (dal calendario, o scelta dall'amministratore) |
| `lineups` | una formazione per squadra e giornata (si sovrascrive) |
| `lineup_slots` | i 22 posti: 1–11 titolari, 12–18 riserve, 19–22 panchina extra |
| `lineup_log` | ogni salvataggio: quando, chi, cosa è cambiato, formazione completa; le modifiche dell'amministratore sono segnate (`da_admin`, con autore e nota) e pubbliche |
| `rounds` | le giornate della lega (1–20) e la giornata di Serie A corrispondente |
| `matches` | le partite di campionato con risultato e punteggi |
| `round_teams` | il tabellino di ogni squadra per giornata: formazione, subentri, marcatori |
| `player_votes` | voto e fantavoto di ogni giocatore, giornata per giornata |
| `standings` | le classifiche fotografate a ogni giornata (campionato, Coppa di Lega, sfigometro, gol reali, Coppa) |
| `team_season`, `scorers`, `roster_costs`, `albo` | crediti, gol reali per giocatore, costo delle rose, albo d'oro |
| `fc_stats`, `fc_stats_meta` | medie di Serie A di Fantacalcio.it (caricate a mano dall'amministratore), con data e file |
| `listone` | gli svincolati: il foglio LISTONE dell'ultimo file di giornata, più chi è stato svincolato dal sito |
| `market_ops` | le operazioni di mercato: chi entra, chi esce, costi, crediti prima e dopo, se il file di giornata le ha già recepite |
| `voti_live`, `voti_live_meta` | i voti provvisori della giornata in corso per la simulazione: caricati dall'amministratore dall'Excel dei voti di Fantacalcio.it, solo i giocatori in rosa, con il fantavoto della lega; nel meta file, ora e squadre di Serie A che hanno giocato |
| `lineup_vuoti` | i posti rimasti vuoti nelle formazioni salvate perché il giocatore non è più in rosa: Schiera mostra la formazione «da rifare» finché la squadra non la salva di nuovo |

## Regole applicate dal database (non solo dall'app)

- Ognuno legge tutto, ma **modifica solo la formazione della propria squadra**.
- **Le formazioni sono pubbliche**: ogni partecipante vede quelle di tutti, sempre.
- **Blocco partita per partita** (`12_scadenze.sql`): un giocatore si blocca **30
  minuti prima** della partita della sua squadra di Serie A. Da quel momento non
  lo si può più togliere, spostare o inserire; chi non è bloccato si cambia a
  piacere. Chi non ha una squadra di Serie A assegnata si blocca 30 minuti prima
  della **prima partita** della giornata; chi gioca in una squadra che riposa, una
  partita rinviata o un recupero lontano resta libero fino alla scadenza.
- **Il reparto davanti a un panchinaro bloccato resta fermo**: se un giocatore
  bloccato è in panchina (12–18) o in panchina extra (19–22), i giocatori del suo
  ruolo messi prima di lui (titolari compresi) restano gli stessi, si possono solo
  scambiare fra loro, e i titolari di quel ruolo restano tanti quanti erano, nel
  modulo e in campo (regolamento 7.2).
- **Scadenza della formazione completa**: domenica alle 12.00 nei turni del
  weekend, mercoledì alle 20.00 in quelli infrasettimanali (regolamento 7.1),
  ricavata dal calendario (`scadenza_auto`, dal giorno della partita «di mezzo»
  della giornata); l'amministratore la può spostare (`set_scadenza()`, colonna
  `scadenza_admin`). Dopo la scadenza `save_lineup()` rifiuta tutto (errore `P0008`).
- La giornata resta aperta **fino alla fine dell'ultima partita** (`closes_at`,
  cioè ultimo calcio d'inizio più due ore). Prima partita, ultima partita e
  chiusura si contano senza le partite rinviate e senza i recuperi giocati
  settimane dopo, così una giornata con un recupero non resta «corrente» fino al
  recupero.
- Si scrive **solo tramite `save_lineup()`**: è la funzione a controllare squadra,
  giornata, scadenza e blocchi, e a calcolare il log. Sulle tabelle restano lettura e
  poteri dell'amministratore.
- **L'amministratore modifica qualsiasi formazione** con `admin_save_lineup()`,
  senza blocchi né scadenze: la modifica va nel log con `da_admin = true`, il suo
  nome e una nota, e il sito la mostra a tutti sulla pagina della formazione di
  quella squadra.
- Il log si scrive da solo a ogni salvataggio: non si modifica e non si cancella.
- L'amministratore (`profiles.role = 'admin'`) vede e modifica tutto, rose comprese.

Sono regole di Row Level Security: valgono anche se qualcuno chiama il database fuori dall'app.

## Installazione

1. Crea un progetto su [supabase.com](https://supabase.com) (piano gratuito). Scegli la region europea (`eu-central-1`) e conserva la password del database.
2. Nel progetto apri **SQL Editor** ed esegui, in quest'ordine:
   - `01_schema.sql`
   - `02_policies.sql`
   - `03_seed_rose.sql` — prima di eseguirlo **modifica l'ultima query**: numero, etichetta e scadenza della giornata corrente.
   - `04_functions.sql` — salvataggio della formazione, log e bucket per il modello .xls.
   - `06_calendario.sql` — calendario, giornate automatiche, blocco partita per partita, formazioni pubbliche.
   - `08_stagione.sql` — giornate, partite, voti, classifiche e caricamento del file .xls di giornata.
     In fondo c'è `notify pgrst, 'reload schema';`: serve a far vedere subito le
     tabelle nuove all'app. Se il sito dice *"Could not find the table
     'public.rounds' in the schema cache"*, o questo file non è stato eseguito,
     oppure basta rieseguire quella riga.
   - `10_fantacalcio.sql` — le medie di Serie A di Fantacalcio.it mostrate in Rosa
     (`fc_stats`, `fc_stats_meta`, `import_fc_stats()`): le carica l'amministratore
     dal sito con l'Excel scaricato a mano.
   - `11_mercato.sql` — il mercato: svincolati (`listone`), operazioni
     (`market_ops`), crediti di adesso (`mercato_crediti()`), l'operazione
     (`mercato_sostituisci()`) e il suo annullamento (`mercato_annulla()`), il
     controllo al caricamento del file di giornata (`mercato_dal_file()`).
     Cambia anche due cose delle rose: chi esce non si cancella più (resta senza
     posto, così le formazioni passate lo mostrano ancora) e nessuno può
     schierare chi non è più in rosa. Chi esce viene tolto dalle formazioni delle
     giornate non iniziate e il posto resta segnato in `lineup_vuoti` (formazione
     «da rifare»), finché la squadra non salva di nuovo. Dopo averlo eseguito,
     ricarica l'ultimo file di giornata: porta il LISTONE. Si può rieseguire: chi
     l'ha già eseguito lo riesegue per avere le novità.
   - `12_scadenze.sql` — le scadenze del regolamento: blocco 30 minuti prima
     della partita, reparto fermo davanti a un panchinaro bloccato, scadenza della
     formazione completa (domenica 12.00 / mercoledì 20.00, dal calendario e
     modificabile), modifiche dell'amministratore pubbliche
     (`admin_save_lineup()`, `set_scadenza()`). Ricalcola subito le giornate già
     nel database. Si può rieseguire; se si riesegue `06_calendario.sql`, poi va
     rieseguito anche questo. Toglie anche all'app la possibilità di chiamare
     direttamente `togli_dalle_formazioni()` (la usano solo le funzioni
     dell'amministratore).
   - `13_mercato_operazioni.sql` — le operazioni di mercato composte: in una
     sola operazione svincoli (anche senza acquisto, costo a mano), acquisti in
     qualsiasi ruolo, cessioni fra squadre (scambi senza vincoli di reparto) e
     passaggi di crediti (`mercato_operazione()`, movimenti in `market_moves`),
     con i limiti delle rose controllati sul risultato (`rosa_limiti`: da 22 a 29
     giocatori, P 3–4, D 7–10, C 7–10, A 5–7) e i crediti che non vanno sotto
     zero. Riscrive per i movimenti l'annullamento, i crediti di adesso e il
     controllo del file di giornata, e aggiunge `mercato_riportata()` («È già nel
     file»). Le operazioni fatte prima restano e si vedono come movimenti. Aggiunge
     anche gli **anni di contratto**: `roster_costs.anno` (1°, 2°, 3°, dal divisore
     della formula del secondo numero di ROSE, scritto da `mercato_dal_file()` a ogni
     file di giornata) e `penale_svincolo(costo, anno)` = costo / (anno + 2)
     arrotondato; lo svincolo senza costo scritto costa la penale, chi viene
     acquistato parte dal 1° anno, chi viene ceduto tiene i suoi anni. Si può
     rieseguire; va eseguito dopo `11_mercato.sql`, e se si riesegue l'11 poi va
     rieseguito anche questo. Dopo averlo eseguito ricarica l'ultimo file di giornata:
     porta gli anni di contratto.
   - `14_voti_live.sql` — i voti provvisori della giornata in corso, per la
     simulazione: `voti_live` (voto, eventi e fantavoto della lega dei giocatori in
     rosa) e `voti_live_meta` (file, ora, squadre di Serie A presenti nel file).
     Li leggono tutti i partecipanti; li scrive solo l'amministratore con
     `import_voti_live()` (sostituisce il caricamento precedente, anche di
     un'altra giornata) e li toglie con `svuota_voti_live()`. Va eseguito dopo
     `12_scadenze.sql`; si può rieseguire.
   - `16_simula_voti.sql` — i voti scritti in Simula legati all'account:
     `sim_voti` (una riga per account e giornata di Serie A, con i fantavoti
     scritti e i fattori campo tolti), privata con la row level security (ognuno
     legge e scrive solo la sua riga, l'amministratore compreso), e
     `salva_sim_voti(p_matchday, p_dati)` che la sostituisce e cancella le giornate
     vecchie di quell'account. Senza, il sito tiene i voti nel browser. Va eseguito
     dopo `14_voti_live.sql`; si può rieseguire senza perdere i voti. (Il 15 è il
     calcolo della giornata, in attesa.)
   - `17_sebot.sql` — **Sebot**, il promemoria della formazione: mail il giorno
     prima della prima partita alle 9, notifica sull'app il giorno prima alle 14 e
     un'ora prima del primo blocco, a tutti. `push_iscrizioni` (i dispositivi con le
     notifiche attive, ognuno vede e toglie solo i suoi, con `sebot_iscrivi()` e
     `sebot_disiscrivi()`), `sebot_invii` (cosa è partito: niente doppioni, al
     massimo 6 tentativi), `sebot_config` (le chiavi delle notifiche, solo il
     server), `sebot_programma()` / `sebot_da_inviare()` (le ore, in ora italiana) e
     la schedulazione ogni 5 minuti verso la funzione `sebot`, che prende indirizzo
     e parola d'ordine da quella del calendario (`07_cron.sql`). Va eseguito dopo
     `12_scadenze.sql` e dopo aver pubblicato la funzione: istruzioni in
     [`supabase/functions/README.md`](../supabase/functions/README.md#sebot). Si
     può rieseguire.
3. In **Authentication → Sign In / Providers → Email** togli **Allow new users to sign up**: la chiave `anon` è pubblica, quindi senza questo chiunque potrebbe crearsi un account.
4. Crea gli account dei partecipanti e collegali alle squadre: vedi
   [Aggiungere i partecipanti](#aggiungere-i-partecipanti) qui sotto.
5. Esegui `05_admin.sql` e poi di nuovo `06_calendario.sql`, `11_mercato.sql`,
   `12_scadenze.sql` e `13_mercato_operazioni.sql` (l'ordine conta: ognuno
   aggiorna le funzioni dei precedenti):
   ruolo `admin` agli amministratori e funzioni di amministrazione.
   Poi pubblica la funzione `sync-calendario` seguendo
   [`supabase/functions/README.md`](../supabase/functions/README.md) ed esegui
   `07_cron.sql` per l'aggiornamento automatico.
6. In **Authentication → URL Configuration** metti `https://nicosiav.github.io/ilsolitoculo/`
   come **Site URL** e aggiungilo anche fra le **Redirect URLs**: è lì che porta il
   link "password dimenticata" (il sito apre da solo la finestra per sceglierne
   una nuova). Il vecchio `…/ilsolitoculo/schiera/` si può lasciare: rimanda al sito.
7. In **Storage** carica il file Excel della lega nel bucket `modelli` con nome `formazioni.xls` (serve solo all'export; in alternativa lo carica l'app quando un amministratore aggiorna le rose).
8. In **Project Settings → API** copia **Project URL** e chiave **anon public**: servono all'app. Sono valori pubblici: la protezione dei dati sta nelle policy, non nella chiave. La chiave `service_role` invece non va mai messa nel sito.

## Aggiungere i partecipanti

Gli account li crei tu: le iscrizioni dal sito sono chiuse (passo 3). Due strade,
scegline una.

### Con lo script (consigliata: fa tutto e prepara i messaggi)

1. Copia `db/account-esempio.csv` in `db/account.csv` e metti le email vere, una
   riga per partecipante: `email,squadra,nome,ruolo` (ruolo `giocatore` o
   `amministratore`). `account.csv` resta sul tuo computer: è in `.gitignore`.
2. Tieni a portata la chiave segreta: **Project Settings → API Keys**, la
   **service_role** (o una *secret key* `sb_secret_…`). Mai la `anon` o la
   *publishable*: lo script le riconosce e si ferma. La chiave resta sul tuo
   computer: mai nel sito, nella repo o in una chat.
3. Nel terminale, dalla cartella della repo (quella con dentro `db/` e `docs/`):

   ```
   python3 db/crea_account.py db/account.csv --password PROVVISORIA
   ```

   (al posto di `PROVVISORIA` la password comune che hai scelto). Lo script
   chiede la chiave: incollala e premi Invio (mentre incolli non si
   vede niente, è normale). È una prova: dice cosa farebbe e non cambia niente.
   Se torna tutto, rilancia lo stesso comando con `--davvero` in fondo.

   Scrivi i comandi così come sono, senza segni `<` `>` e senza commenti con
   `#`: in zsh (il terminale del Mac) i primi danno *parse error* e i secondi
   finiscono dentro il comando. L'indirizzo del progetto lo script lo prende da
   solo dalla configurazione del sito.

   Chi non ha un account lo riceve già confermato, con la password provvisoria
   di `--password`, uguale per tutti (almeno 6 caratteri; la scrivi solo nel
   comando, mai in un file della repo, che è pubblica). Senza `--password`
   ognuno ne riceve una diversa, tipo `traversa-4827`. Chi l'account ce l'ha già (tu e Sebi) viene solo collegato
   alla squadra e al ruolo, e la sua password non cambia. Nessuna email parte da
   Supabase.

   Con la password uguale per tutti, finché qualcuno non la cambia chiunque
   conosca la sua email può entrare al posto suo: chiedi a tutti di cambiarla
   appena entrano (menu in alto a destra → **Cambia password**).
4. Apri `db/credenziali.txt`: c'è un messaggio pronto per ciascuno (link, email,
   password provvisoria, come cambiarla, promemoria del file .xls). Mandali su
   WhatsApp insieme alla guida, poi **cancella il file**.

Lo script si può rilanciare quando vuoi (un partecipante nuovo, una squadra
cambiata): non crea doppioni. Con `--nuova-password` cambia la password anche
a chi l'account ce l'ha già (generata a caso, o quella di `--password`), per
esempio se qualcuno l'ha persa e non riesce a usare "password dimenticata":
in quel caso metti nel file solo la sua riga. Si prova senza rete con
`python3 db/test/prova_crea_account.py`.

### Tutta dal pannello di Supabase

1. **Authentication → Users → Add user → Create new user** per ogni
   partecipante: email, una password provvisoria, spunta **Auto Confirm User**.
2. Apri `09_account.sql`, metti le email vere ed eseguilo nel **SQL Editor**:
   collega ogni account a squadra, nome e ruolo, poi mostra una riga per squadra
   (con "manca l'account" dove qualcosa non torna).
3. Manda a ciascuno link del sito, email e password provvisoria.

### Dopo

- Ognuno cambia la password dal sito: tocca il suo nome in alto a destra →
  **Cambia password**. Se la dimentica, "Password dimenticata?" nella pagina di
  accesso gli manda una mail (servono Site URL e Redirect URLs del passo 6).
- Le email di Supabase gratuite sono poche all'ora: se molti chiedono il
  recupero insieme, alcuni devono aspettare. In quel caso fai prima con
  `--nuova-password` o con **Authentication → Users → … → Reset password**.
- Chi è entrato almeno una volta: la colonna `ultimo_accesso` in fondo a
  `09_account.sql` (oppure **Authentication → Users → Last signed in**).

## Ogni settimana

Niente: la giornata corrente si sposta da sola. `refresh_matchdays()` gira ogni
ora e passa alla giornata successiva appena finisce l'ultima partita di quella
in corso; il calendario si riscarica ogni notte, così orari spostati e recuperi
arrivano da soli. Le formazioni delle giornate passate restano dove sono,
insieme al loro log.

Dopo ogni giornata, dal sito come amministratore: **menu → Carica la giornata**
con il file `.xls` della lega. Da quel file nascono risultati, voti, classifiche,
statistiche, rose e crediti (`import_round()`).

**Giornate passate.** Si può caricare anche il file di una giornata già passata
(per esempio le prime, se mancano), in qualsiasi ordine: `import_round()` si
accorge che è già caricata una giornata più recente e aggiorna solo i dati di
quella giornata (voti, tabellini, classifiche fotografate) e i risultati fino a
lì; i risultati delle giornate dopo, i costi delle rose e l'albo restano quelli
dell'ultimo file. Il sito lo dice nell'anteprima. Per avere questa regola su un
database già installato basta rieseguire `08_stagione.sql` (si può rieseguire:
non tocca i dati).

**Mercato.** Le operazioni si fanno dal sito, in **Mercato → Svincolati**: si
tocca uno svincolato, si sceglie la squadra e chi esce (stesso ruolo), si
scrivono i costi. In un colpo solo chi esce va fra gli svincolati e fuori dalle
formazioni delle giornate non ancora iniziate, chi entra prende il suo posto (con
la squadra di Serie A del LISTONE, per il blocco partita per partita), i crediti
scendono e il sito aggiorna il modello delle formazioni (`modelli/formazioni.xls`:
fogli ROSE e LISTONE). Le operazioni vanno poi riportate nell'Excel della lega:
l'elenco è in **Mercato → Operazioni**. Al caricamento del file di giornata
`mercato_dal_file()` prende il LISTONE del file, segna come riportate le
operazioni che trova nel foglio ROSE e segnala le rose che non coincidono.

I crediti (`mercato_crediti()`) sono quelli dell'ultimo file di giornata meno le
operazioni non ancora riportate: un'operazione conta subito e non conta due
volte quando arriva il file.

Se il mercato lo fai nell'Excel invece che sul sito: **menu → Aggiorna le rose da
un .xls** (allinea le rose e il modello per gli export) e **menu → Aggiorna il
calendario di Serie A** con l'abbinamento delle squadre, per far ripartire il
blocco partita per partita sui giocatori nuovi. Quelli rimasti senza squadra si
sistemano da **menu → Squadre dei giocatori**.

A mano, se serve:

```sql
select public.refresh_matchdays();                                   -- ricalcola le giornate
select public.set_current_matchday(2::smallint, 'Giornata 2',        -- giornata forzata, senza calendario
       '2026-10-03 18:00+02'::timestamptz);
```

## Controlli utili

```sql
-- chi ha schierato per la giornata corrente e quando
select t.name, l.module, l.updated_at
from public.lineups l join public.teams t on t.id = l.team_id
where l.matchday = (select id from public.matchdays where is_current)
order by l.updated_at;

-- storico delle modifiche di una squadra
select at, action, changes from public.lineup_log
where team_id = (select id from public.teams where name = 'Valerio')
order by at desc limit 20;

-- giornate: chiusura e scadenza (quella che vale, dal calendario, scelta dall'amministratore)
select id, first_kickoff, closes_at, scadenza, scadenza_auto, scadenza_admin, is_current
from public.matchdays order by id;

-- le modifiche dell'amministratore alle formazioni
select at, (select name from public.teams where id = team_id) squadra, autore, nota, changes
from public.lineup_log where da_admin order by at desc;

-- chi è già bloccato nella giornata corrente (kickoff = partita; si blocca 30 minuti prima)
select p.name, rl.club, rl.kickoff, rl.locked
from public.roster_locks((select id from public.matchdays where is_current),
                         (select id from public.teams where name = 'Valerio')) rl
join public.players p on p.id = rl.player_id
order by rl.kickoff nulls last;

-- giocatori senza squadra di Serie A (si bloccano 30 minuti prima della prima partita)
select t.name, count(*) from public.players p
join public.teams t on t.id = p.team_id
where p.club is null group by t.name order by 2 desc;
```

Le regole si possono provare su un PostgreSQL qualsiasi: vedi
[`test/`](test/README.md).
