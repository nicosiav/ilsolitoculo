// Prova della funzione sebot, dall'inizio alla fine, senza toccare niente di vero.
//
//   - il database è un PostgreSQL locale con gli script della lega (fino a 17_sebot.sql) e i
//     dati di db/test/09_prova_sebot.sql; davanti c'è un finto Supabase che traduce le
//     chiamate /rest/v1/rpc/... in funzioni SQL vere e risponde a /auth/v1/user;
//   - la posta va a un finto server SMTP che tiene i messaggi;
//   - le notifiche vanno a un finto servizio Web Push, e qui si decifrano con la chiave del
//     "telefono", come farebbe il browser, e si controlla la firma VAPID.
//
// Uso (serve deno):
//   cd supabase/functions/sebot/test && npm install
//   PGHOST=/var/tmp/pg PGPORT=5433 PGUSER=postgres PGDATABASE=lega node prova.mjs
//
// Il database deve avere 00_finto_supabase.sql, db/01, 02, 04, 05, 06, 08, 10, 11, 12, 17
// e i dati della prova 09 (si può lanciare dopo db/test/09_prova_sebot.sql).

import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createRequire } from 'node:module';
const ece = createRequire(import.meta.url)('http_ece');

pg.types.setTypeParser(20, Number); // bigint come numero, come PostgREST
const db = new pg.Pool();
const QUI = path.dirname(fileURLToPath(import.meta.url));
const DENO = process.env.DENO || 'deno';
const P = { supa: 7801, smtp: 7802, push: 7803, fn: 7804 };
const VALERIO = '11111111-1111-1111-1111-111111111111', SEBI = '22222222-2222-2222-2222-222222222222';

// ------------------------------------------------------------------ finto Supabase
const firme = new Map();
async function firma(fn) {
  if (!firme.has(fn)) {
    const r = await db.query(`select p.proretset, p.proargnames, array(select format_type(t, null) from unnest(p.proargtypes) t) tipi,
      format_type(p.prorettype, null) ritorno from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1`, [fn]);
    if (!r.rows.length) return null;
    firme.set(fn, r.rows[0]);
  }
  return firme.get(fn);
}
const chiamate = [];
const supa = http.createServer(async (req, res) => {
  let corpo = '';
  for await (const c of req) corpo += c;
  const fine = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  try {
    if (req.url === '/auth/v1/user') {
      const t = (req.headers.authorization || '').replace(/^Bearer /, '');
      const id = { 'tok-valerio': VALERIO, 'tok-sebi': SEBI }[t];
      return id ? fine(200, { id }) : fine(401, { message: 'token non valido' });
    }
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(req.url);
    if (!m) return fine(404, { message: 'non c’è' });
    if (req.headers.authorization !== 'Bearer chiave-service') return fine(401, { message: 'serve la service_role' });
    const f = await firma(m[1]);
    if (!f) return fine(404, { code: 'PGRST202', message: 'funzione sconosciuta ' + m[1] });
    const args = corpo ? JSON.parse(corpo) : {};
    chiamate.push(m[1]);
    const nomi = Object.keys(args), valori = nomi.map(k => {
      const v = args[k];
      return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v;
    });
    const parti = nomi.map((k, i) => `${k} => $${i + 1}::${f.tipi[f.proargnames.indexOf(k)]}`);
    const r = await db.query(`select * from public.${m[1]}(${parti.join(', ')})`, valori);
    if (f.proretset) return fine(200, r.rows);
    if (f.ritorno === 'void') return fine(200, null);
    return fine(200, r.rows[0][Object.keys(r.rows[0])[0]]);
  } catch (e) {
    fine(400, { message: e.message });
  }
});

// ------------------------------------------------------------------ finto SMTP
const posta = [];
let smtpRifiuta = false;
// con PROVA_TLS=cartella (ca.pem, e cert.pem e key.pem per localhost firmati da quella) il finto SMTP parla TLS come Gmail sulla 465
const TLS = process.env.PROVA_TLS;
const smtp = (TLS ? (o, f) => tls.createServer({ cert: fs.readFileSync(TLS + '/cert.pem'), key: fs.readFileSync(TLS + '/key.pem') }, f) : (o, f) => net.createServer(f))(null, s => {
  let buf = '', inData = false, dati = '', da = '', a = [];
  const dì = l => s.write(l + '\r\n');
  dì('220 finto.smtp pronto');
  s.on('data', c => {
    buf += c.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const riga = buf.slice(0, i); buf = buf.slice(i + 2);
      if (inData) {
        if (riga === '.') { inData = false; posta.push({ da, a, dati }); dati = ''; a = []; dì('250 ok accodata'); }
        else dati += (riga.startsWith('..') ? riga.slice(1) : riga) + '\r\n';
        continue;
      }
      const cmd = riga.split(' ')[0].toUpperCase();
      if (cmd === 'EHLO') { s.write('250-finto.smtp\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 35882577\r\n'); }
      else if (cmd === 'AUTH') {
        const [, u, p] = Buffer.from(riga.split(' ')[2], 'base64').toString().split('\0');
        if (smtpRifiuta || u !== 'valerio@test.it' || p !== 'abcdefghijklmnop') dì('535-5.7.8 Username and Password not accepted.\r\n535 5.7.8 BadCredentials');
        else dì('235 2.7.0 Accepted');
      }
      else if (cmd === 'MAIL') { da = riga; dì('250 ok'); }
      else if (cmd === 'RCPT') { if (riga.includes('rimbalza@')) dì('550 5.1.1 utente inesistente'); else { a.push(riga); dì('250 ok'); } }
      else if (cmd === 'DATA') { inData = true; dì('354 vai'); }
      else if (cmd === 'RSET') { a = []; dì('250 ok'); }
      else if (cmd === 'QUIT') { dì('221 ciao'); s.end(); }
      else dì('502 boh');
    }
  });
  s.on('error', () => {});
});

// ------------------------------------------------------------------ finto Web Push
const spinte = [];
const push = http.createServer(async (req, res) => {
  const pezzi = [];
  for await (const c of req) pezzi.push(c);
  spinte.push({ url: req.url, headers: req.headers, body: Buffer.concat(pezzi) });
  res.writeHead(req.url.includes('/via-') ? 410 : req.url.includes('/rotto-') ? 500 : 201);
  res.end();
});

// ------------------------------------------------------------------ utilità
const ascolta = (srv, porta) => new Promise(r => srv.listen(porta, '127.0.0.1', r));
const attendi = ms => new Promise(r => setTimeout(r, ms));
async function fn(query, { token, secret, body } = {}) {
  const res = await fetch(`http://127.0.0.1:${P.fn}/${query ? '?' + query : ''}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(secret ? { 'x-cron-secret': secret } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, json: await res.json() };
}
const giro = ora => fn('', { secret: 'parola-segreta', body: { ora } });
const b64u = b => Buffer.from(b).toString('base64url');
function telefono() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) };
}
function decifra(spinta, t) {
  return JSON.parse(ece.decrypt(spinta.body, { version: 'aes128gcm', privateKey: t.ecdh, authSecret: t.auth }).toString('utf8'));
}
function controllaVapid(spinta, chiavePubblica) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(spinta.headers.authorization || '');
  assert.ok(m, 'intestazione VAPID: ' + spinta.headers.authorization);
  assert.equal(m[2], chiavePubblica, 'la chiave nell’intestazione è quella pubblicata');
  const [h, c, s] = m[1].split('.');
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(Buffer.from(m[2], 'base64url').subarray(1, 33)), y: b64u(Buffer.from(m[2], 'base64url').subarray(33, 65)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), 'firma VAPID valida');
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.aud, `http://127.0.0.1:${P.push}`);
  assert.equal(claims.sub, 'mailto:valerio@test.it');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 24 * 3600, 'scadenza del JWT entro 24 ore');
}
function leggiMail(m) {
  const [testa, ...resto] = m.dati.split('\r\n\r\n');
  const h = {};
  testa.split('\r\n').forEach(r => { const i = r.indexOf(':'); h[r.slice(0, i).toLowerCase()] = r.slice(i + 1).trim(); });
  const deco = v => v.replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
  const confine = /boundary="([^"]+)"/.exec(h['content-type'])[1];
  const parti = m.dati.split('--' + confine).slice(1, -1).map(p => {
    const [ph, pb] = p.replace(/^\r\n/, '').split('\r\n\r\n');
    return { tipo: /text\/(\w+)/.exec(ph)[1], testo: Buffer.from(pb.replace(/\s+/g, ''), 'base64').toString('utf8') };
  });
  return { from: h.from, to: deco(h.to), oggetto: deco(h.subject), auto: h['auto-submitted'], testo: parti.find(p => p.tipo === 'plain').testo, html: parti.find(p => p.tipo === 'html').testo };
}

// ------------------------------------------------------------------ via
await ascolta(supa, P.supa); await (TLS ? new Promise(r => smtp.listen(P.smtp, r)) : ascolta(smtp, P.smtp)); await ascolta(push, P.push);
await db.query(`delete from public.sebot_invii; delete from public.push_iscrizioni; delete from public.sebot_config;
  update public.profiles set role = 'admin' where id = '${VALERIO}'; update public.profiles set role = 'player' where id = '${SEBI}';`);
const telVal = telefono(), telSebi = telefono(), telVecchio = telefono(), telRotto = telefono();
const iscrivi = (user, nome, t, disp) => db.query(`insert into public.push_iscrizioni (user_id, endpoint, p256dh, auth, dispositivo) values ($1, $2, $3, $4, $5)`,
  [user, `http://127.0.0.1:${P.push}/push/${nome}`, t.p256dh, t.auth, disp]);
await iscrivi(VALERIO, 'ok-valerio', telVal, 'iPhone · app');
await iscrivi(SEBI, 'ok-sebi', telSebi, 'Android · Chrome');
await iscrivi(SEBI, 'via-vecchio', telVecchio, 'vecchio telefono');
await iscrivi(SEBI, 'rotto-tablet', telRotto, 'tablet');

const figlio = spawn(DENO, ['run', '--allow-net', '--allow-env', '--no-prompt', ...(TLS ? ['--cert', TLS + '/ca.pem'] : []), path.join(QUI, 'avvia.ts')], {
  env: { ...process.env, PORT: String(P.fn), SUPABASE_URL: `http://127.0.0.1:${P.supa}`, SUPABASE_SERVICE_ROLE_KEY: 'chiave-service',
    CRON_SECRET: 'parola-segreta', GMAIL_UTENTE: 'valerio@test.it', GMAIL_PASSWORD_APP: 'abcd efgh ijkl mnop',
    SMTP_HOST: TLS ? 'localhost' : '127.0.0.1', SMTP_PORT: String(P.smtp), SMTP_TLS: TLS ? '1' : '0', SITO_URL: 'https://nicosiav.github.io/ilsolitoculo/' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
figlio.stdout.on('data', d => { log += d; }); figlio.stderr.on('data', d => { log += d; });
for (let i = 0; i < 100 && !/Listening|http:\/\//.test(log); i++) await attendi(200);
if (!/Listening|http:\/\//.test(log)) { console.error(log); process.exit(1); }

let fallita = false;
async function caso(nome, f) {
  try { await f(); console.log('  ok  ', nome); }
  catch (e) { fallita = true; console.log('  NO  ', nome, '\n       ', e.message); }
}

let chiave;
await caso('la chiave delle notifiche: si crea la prima volta, poi resta quella; senza accesso niente', async () => {
  assert.equal((await fn('azione=chiave')).status, 401);
  const a = await fn('azione=chiave', { token: 'tok-sebi' });
  assert.equal(a.status, 200);
  chiave = a.json.chiave;
  assert.match(chiave, /^B[A-Za-z0-9_-]{86}$/, 'chiave P-256 non compressa in base64url');
  assert.equal((await fn('azione=chiave', { token: 'tok-valerio' })).json.chiave, chiave);
  const r = await db.query('select vapid_pubblica, vapid_privata ? $1 as ha_d from public.sebot_config', ['d']);
  assert.equal(r.rows.length, 1); assert.equal(r.rows[0].vapid_pubblica, chiave); assert.ok(r.rows[0].ha_d);
});

await caso('la schedulazione senza parola d’ordine non passa', async () => {
  assert.equal((await fn('', { secret: 'sbagliata' })).status, 401);
  assert.equal((await fn('')).status, 401);
});

await caso('giovedì 7 gennaio alle 8:59 niente, alle 9:00 la mail a tutti e due', async () => {
  assert.deepEqual((await giro('2027-01-07T08:59:00+01:00')).json, { fatti: [] });
  const r = await giro('2027-01-07T09:00:00+01:00');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.fatti.length, 1); assert.equal(r.json.fatti[0].tipo, 'mail'); assert.ok(r.json.fatti[0].ok, JSON.stringify(r.json));
  assert.equal(posta.length, 2, 'due mail');
  const [s, v] = posta.map(leggiMail).sort((x, y) => x.to.localeCompare(y.to));
  assert.equal(s.from, 'Sebot <valerio@test.it>');
  assert.equal(s.to, 'Sebi <sebi@test.it>'); assert.equal(v.to, 'Valerio <valerio@test.it>');
  assert.equal(s.auto, 'auto-generated');
  assert.equal(s.oggetto, 'Sebot: domani si gioca, schiera la formazione (15ª giornata)');
  for (const t of ['Ciao Sebi,', 'Domani si gioca la 15ª giornata della lega (17ª di Serie A).',
    'Prima partita: venerdì 8 gennaio alle 20:45, Inter-Como.', 'I primi giocatori si bloccano alle 20:15.',
    'La formazione completa va chiusa entro domenica 10 gennaio alle 12:00.',
    'Schiera la formazione: https://nicosiav.github.io/ilsolitoculo/?v=2#/schiera',
    'Messaggio automatico di Sebot: non rispondere a questa mail.', 'Per qualsiasi cosa scrivi a Valerio.'])
    assert.ok(s.testo.includes(t), 'manca nel testo: ' + t + '\n' + s.testo);
  assert.ok(s.html.includes('href="https://nicosiav.github.io/ilsolitoculo/?v=2#/schiera"') && s.html.includes('icons/sebot-192.png'));
  console.log('\n' + s.testo.split('\n').map(r => '        │ ' + r).join('\n') + '\n');
  if (process.env.SALVA_MAIL) fs.writeFileSync(process.env.SALVA_MAIL, s.html); // per guardarla
  const i = await db.query(`select stato, esito from public.sebot_invii where matchday = 17 and tipo = 'mail'`);
  assert.equal(i.rows[0].stato, 'fatto'); assert.equal(i.rows[0].esito.mail.inviate, 2);
});

await caso('alla chiamata dopo la mail non riparte', async () => {
  posta.length = 0;
  assert.deepEqual((await giro('2027-01-07T09:05:00+01:00')).json, { fatti: [] });
  assert.equal(posta.length, 0);
});

await caso('giovedì alle 14:00 la notifica a tutti i dispositivi: cifrata, firmata; il telefono dismesso si toglie', async () => {
  const r = await giro('2027-01-07T14:00:00+01:00');
  assert.equal(r.json.fatti.length, 1); assert.equal(r.json.fatti[0].tipo, 'notifica_giorno_prima');
  const n = r.json.fatti[0].notifiche;
  assert.equal(n.dispositivi, 4); assert.equal(n.inviate, 2); assert.equal(n.tolte, 1); assert.equal(n.errori, 1);
  assert.equal(spinte.length, 4);
  const val = spinte.find(s => s.url.endsWith('ok-valerio')), sebi = spinte.find(s => s.url.endsWith('ok-sebi'));
  for (const s of [val, sebi]) {
    controllaVapid(s, chiave);
    assert.equal(s.headers['content-encoding'], 'aes128gcm');
    assert.equal(s.headers.urgency, 'normal'); assert.equal(s.headers.topic, 'sebot17');
    assert.equal(Number(s.headers.ttl), 86400, 'vale fino al primo blocco, al massimo un giorno (TTL ' + s.headers.ttl + ')');
  }
  const p = decifra(val, telVal);
  assert.equal(p.title, 'Sebot');
  assert.equal(p.body, 'Domani si gioca la 15ª giornata: prima partita alle 20:45 (Inter-Como). Schiera la formazione.');
  assert.equal(p.url, 'https://nicosiav.github.io/ilsolitoculo/?v=2#/schiera');
  assert.equal(p.icon, 'https://nicosiav.github.io/ilsolitoculo/icons/sebot-192.png');
  assert.equal(p.tag, 'sebot-17');
  assert.deepEqual(decifra(sebi, telSebi), p, 'stesso messaggio a Sebi');
  assert.throws(() => decifra(sebi, telVal), 'con la chiave di un altro telefono non si legge');
  const rimaste = (await db.query('select dispositivo, errori, ultimo_invio_at is not null as arrivata from public.push_iscrizioni order by id')).rows;
  assert.deepEqual(rimaste, [
    { dispositivo: 'iPhone · app', errori: 0, arrivata: true },
    { dispositivo: 'Android · Chrome', errori: 0, arrivata: true },
    { dispositivo: 'tablet', errori: 1, arrivata: false },
  ]);
});

await caso('venerdì alle 19:15, un’ora prima del primo blocco, la seconda notifica (urgente)', async () => {
  spinte.length = 0;
  const r = await giro('2027-01-08T19:15:00+01:00');
  assert.deepEqual(r.json.fatti.map(f => f.tipo), ['notifica_ora_prima']);
  const val = spinte.find(s => s.url.endsWith('ok-valerio'));
  assert.equal(val.headers.urgency, 'high'); assert.equal(Number(val.headers.ttl), 3600);
  assert.equal(decifra(val, telVal).body, 'Fra un’ora si bloccano i primi giocatori della 15ª giornata, alle 20:15. Controlla la formazione.');
  assert.deepEqual((await giro('2027-01-08T19:40:00+01:00')).json, { fatti: [] }, 'una volta sola');
});

await caso('il tablet che sbaglia 5 volte di fila si toglie', async () => {
  await db.query(`update public.push_iscrizioni set errori = 4 where dispositivo = 'tablet'`);
  await db.query(`delete from public.sebot_invii where matchday = 17 and tipo = 'notifica_ora_prima'`);
  await giro('2027-01-08T19:16:00+01:00');
  assert.equal((await db.query(`select count(*)::int n from public.push_iscrizioni where dispositivo = 'tablet'`)).rows[0].n, 0);
});

await caso('Gmail rifiuta la password: errore chiaro, l’invio resta da rifare', async () => {
  smtpRifiuta = true; posta.length = 0;
  const r = await giro('2027-04-05T09:00:00+02:00');
  const f = r.json.fatti.find(x => x.tipo === 'mail');
  assert.equal(f.ok, false); assert.match(f.errore, /password per le app/);
  const i = await db.query(`select stato, tentativi from public.sebot_invii where matchday = 19 and tipo = 'mail'`);
  assert.deepEqual(i.rows[0], { stato: 'errore', tentativi: 1 });
  smtpRifiuta = false;
  const r2 = await giro('2027-04-05T09:05:00+02:00');
  assert.equal(r2.json.fatti.find(x => x.tipo === 'mail').ok, true, 'al giro dopo riparte e va');
  assert.equal(posta.length, 2);
  assert.ok(leggiMail(posta[0]).testo.includes('Prima partita: martedì 6 aprile alle 18:30, Atalanta-Bologna.'));
});

await caso('un indirizzo che rimbalza non ferma gli altri', async () => {
  posta.length = 0;
  await db.query(`update auth.users set email = 'rimbalza@test.it' where id = '${SEBI}'`);
  const r = await giro('2027-03-27T09:00:00+01:00');
  const f = r.json.fatti.find(x => x.tipo === 'mail');
  await db.query(`update auth.users set email = 'sebi@test.it' where id = '${SEBI}'`);
  assert.equal(f.ok, true); assert.equal(f.mail.inviate, 1); assert.equal(f.mail.errori.length, 1);
  assert.match(f.mail.errori[0].errore, /^550/);
  assert.equal(posta.length, 1);
  assert.ok(leggiMail(posta[0]).testo.includes('Prima partita: domenica 28 marzo alle 12:30, Juventus-Torino.'), 'al cambio d’ora l’ora resta quella italiana');
});

await caso('la prova: solo l’amministratore, solo a lui', async () => {
  posta.length = 0; spinte.length = 0;
  assert.equal((await fn('azione=prova', { token: 'tok-sebi' })).status, 403);
  const r = await fn('azione=prova', { token: 'tok-valerio' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.mail, { inviata: 'valerio@test.it' });
  assert.equal(r.json.notifiche.inviate, 1); assert.equal(r.json.notifiche.dispositivi, 1);
  assert.equal(posta.length, 1); assert.equal(leggiMail(posta[0]).oggetto, 'Sebot: prova');
  assert.equal(spinte.length, 1); assert.ok(spinte[0].url.endsWith('ok-valerio'));
  assert.match(decifra(spinte[0], telVal).body, /^Prova:/);
});

figlio.kill(); supa.close(); smtp.close(); push.close(); await db.end();
if (fallita) { console.log('\nPROVA FALLITA'); process.exit(1); }
console.log('\nok  sebot: chiave, schedulazione protetta, mail del giorno prima, notifiche cifrate e firmate, dispositivi tolti, errori di Gmail, rimbalzi, prova dell’amministratore');
