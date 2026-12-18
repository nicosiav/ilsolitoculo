# Funzioni sul server (Supabase Edge Functions)

## `sync-calendario`

Scarica il calendario della Serie A da [football-data.org](https://www.football-data.org/)
e lo scrive nella tabella `fixtures`. Da lì il database ricava le giornate
(prima partita, ultima partita, chiusura, scadenza della formazione completa) e
il blocco partita per partita: ogni giocatore si blocca 30 minuti prima della
partita della sua squadra.

### Una volta sola

1. Registra una chiave gratuita su https://www.football-data.org/client/register
   (piano *Free tier*: Serie A inclusa, 10 richieste al minuto).
2. Nel progetto Supabase, **Edge Functions → Secrets**, aggiungi:

   | Segreto | Valore |
   |---|---|
   | `FOOTBALL_DATA_TOKEN` | la chiave ricevuta per email |
   | `CRON_SECRET` | una parola d'ordine a tua scelta (serve alla schedulazione) |

   La chiave resta sul server: nel sito pubblicato non finisce mai.
3. Pubblica la funzione (serve la [CLI di Supabase](https://supabase.com/docs/guides/cli)):

   ```bash
   supabase login
   supabase link --project-ref <PROGETTO>
   supabase functions deploy sync-calendario
   ```

   In alternativa, dal sito: **Edge Functions → Deploy a new function**, nome
   `sync-calendario`, e incolla il contenuto di `sync-calendario/index.ts`.
4. Esegui `db/07_cron.sql` dopo aver sostituito `<PROGETTO>` e `<CRON_SECRET>`:
   da quel momento il calendario si aggiorna ogni notte e la giornata corrente
   si sposta da sola ogni ora.

### Come si usa

Dall'app, come amministratore: **Opzioni → Aggiorna il calendario**.

A mano:

```bash
# solo calendario
curl -X POST "https://<PROGETTO>.supabase.co/functions/v1/sync-calendario" \
     -H "x-cron-secret: <CRON_SECRET>"

# calendario + squadra di Serie A di ogni giocatore in rosa
curl -X POST "https://<PROGETTO>.supabase.co/functions/v1/sync-calendario?squadre=1" \
     -H "x-cron-secret: <CRON_SECRET>"

# una stagione diversa da quella in corso
curl -X POST "https://<PROGETTO>.supabase.co/functions/v1/sync-calendario?stagione=2026" \
     -H "x-cron-secret: <CRON_SECRET>"
```

Risposta tipica:

```json
{ "partite": 380, "giornate": 38, "corrente": 5, "da_controllare": null,
  "squadre": { "abbinati": 228, "aggiornati": 12, "da_sistemare": 3,
               "elenco": ["Stankovic F. (non trovato)"] } }
```

- `da_controllare`: squadre del calendario che non compaiono in nessuna rosa.
  Di solito basta aggiungere l'alias giusto in `club_aliases`.
- `da_sistemare`: giocatori a cui non è stato possibile assegnare una squadra.
  Si correggono dall'app: **Opzioni → Squadre dei giocatori**.

Chi non ha una squadra assegnata si blocca all'inizio della giornata, non
alla sua partita: conviene sistemarli.

## `sebot`

**Sebot** è il promemoria della formazione. Prima di ogni giornata di lega manda a
tutti i partecipanti, abbiano già schierato o no:

| Cosa | Quando (ora italiana) |
|---|---|
| una mail | il giorno prima della prima partita, alle 9:00 |
| una notifica sull'app | il giorno prima, alle 14:00 |
| una notifica sull'app | un'ora prima del primo blocco, cioè 1h30 prima della prima partita |

La mail parte dalla Gmail configurata con il nome «Sebot» e dice che è un messaggio
automatico, a cui non rispondere. Le notifiche arrivano solo sui dispositivi dove
ognuno le ha attivate (menu → **Notifiche di Sebot**, o l'invito in Home nell'app
installata); sull'iPhone solo all'app aggiunta alla schermata Home (iOS 16.4 o dopo).

Quando mandare cosa lo decide il database (`db/17_sebot.sql`): ogni 5 minuti una
schedulazione controlla se c'è qualcosa da mandare e solo allora chiama la
funzione. Ogni invio parte una volta sola; se fallisce (Gmail non risponde, per
esempio) si riprova al giro dopo, al massimo 6 volte, e solo finché i primi
giocatori non sono bloccati. Le giornate di Serie A senza una giornata di lega
non hanno promemoria.

### Una volta sola

1. **La password per le app di Gmail.** Sull'account Google da cui partono le mail
   serve la verifica in due passaggi. Poi su
   <https://myaccount.google.com/apppasswords> crea una password per le app
   (nome: «Sebot»): sono 16 lettere. Non è la password dell'account e si può
   revocare da lì in ogni momento.
2. **I segreti.** Nel progetto Supabase, **Edge Functions → Secrets**, aggiungi:

   | Segreto | Valore |
   |---|---|
   | `GMAIL_UTENTE` | l'indirizzo Gmail, es. `nome@gmail.com` |
   | `GMAIL_PASSWORD_APP` | le 16 lettere del passo 1 (gli spazi non contano) |

   `CRON_SECRET` c'è già (è quello del calendario). Facoltativo: `SITO_URL`, se il
   sito si sposta da `https://nicosiav.github.io/ilsolitoculo/`.
3. **Pubblica la funzione**, come `sync-calendario`:

   ```bash
   supabase functions deploy sebot
   ```

   oppure dal sito: **Edge Functions → Deploy a new function**, nome `sebot`, e
   incolla il contenuto di `sebot/index.ts` (è un file solo, senza librerie).
4. **Esegui `db/17_sebot.sql`** nel SQL Editor. Non c'è niente da sostituire:
   indirizzo del progetto e parola d'ordine li prende dalla schedulazione del
   calendario (`07_cron.sql`). Alla fine scrive «Sebot: schedulazione attiva».
5. **Prova.** Sul sito, menu → **Notifiche di Sebot** → **Attiva le notifiche**,
   poi **Manda una prova a me** (c'è solo per l'amministratore): arrivano una
   mail e una notifica solo a te, e sotto il pulsante leggi com'è andata.

Le chiavi delle notifiche (VAPID) non servono: la funzione le crea da sola la
prima volta e le tiene nel database (`sebot_config`, la legge solo il server).

### Come si controlla

Dal SQL Editor:

```sql
select * from public.sebot_programma();                     -- i prossimi invii, con l'ora
select * from public.sebot_invii order by at desc limit 10;  -- cosa è partito e com'è andata
select u.email, i.dispositivo, i.ultimo_invio_at
  from public.push_iscrizioni i join auth.users u on u.id = i.user_id;  -- chi ha le notifiche
```

A mano (manda subito quello che è da mandare adesso, se c'è):

```bash
curl -X POST "https://<PROGETTO>.supabase.co/functions/v1/sebot" -H "x-cron-secret: <CRON_SECRET>"
```

Risposta: `{"fatti": [...]}`, un elemento per invio con l'esito (mail inviate e
rimbalzate, notifiche arrivate, dispositivi tolti). Vuoto vuol dire che non c'era
niente da mandare.

### Se qualcosa non va

| Cosa vedi | Cosa fai |
|---|---|
| «Gmail non accetta l'accesso» nell'esito | Controlla `GMAIL_UTENTE` e `GMAIL_PASSWORD_APP`: serve una password per le app, non quella dell'account |
| Sul sito: «Sebot non è ancora acceso» | La funzione non è pubblicata: passo 3 |
| `db/17_sebot.sql` dice che non trova la schedulazione del calendario | Esegui prima `07_cron.sql` (con progetto e parola d'ordine), poi di nuovo il 17 |
| Una notifica non arriva su un telefono | Su quel telefono menu → Notifiche di Sebot: se le notifiche sono bloccate lo dice. Un dispositivo che non esiste più si toglie da solo |

### La prova

`sebot/test/prova.mjs` fa girare la funzione dall'inizio alla fine senza toccare
niente di vero: un PostgreSQL locale con gli script della lega (e i dati di
`db/test/09_prova_sebot.sql`), un finto Supabase davanti, un finto server SMTP e un
finto servizio di notifiche; le notifiche si decifrano con la chiave del "telefono"
e si controlla la firma VAPID. Serve [Deno](https://deno.com):

```bash
cd supabase/functions/sebot/test && npm install
PGHOST=/var/tmp/pg PGPORT=5433 PGUSER=postgres PGDATABASE=lega node prova.mjs
# con PROVA_TLS=<cartella con ca.pem, cert.pem, key.pem> il finto SMTP parla TLS come Gmail sulla 465
```
