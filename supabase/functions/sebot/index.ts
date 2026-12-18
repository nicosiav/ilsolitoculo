// Il Solito Culo — Sebot, il promemoria della formazione
//
// Prima di ogni giornata manda a tutti i partecipanti:
//   - una mail, il giorno prima della prima partita alle 9:00 (dalla Gmail configurata,
//     con mittente «Sebot»);
//   - una notifica sull'app, il giorno prima alle 14:00;
//   - una notifica un'ora prima del primo blocco (1h30 prima della prima partita).
// Quando mandare cosa lo decide il database (db/17_sebot.sql): la schedulazione chiama
// questa funzione ogni 5 minuti, ma solo se c'è qualcosa da mandare.
//
//   POST /functions/v1/sebot                 (schedulazione, "x-cron-secret")
//        -> manda quello che è da mandare; body facoltativo {"ora": "..."} per le prove
//   POST /functions/v1/sebot?azione=chiave   (chi gioca, con il suo accesso)
//        -> la chiave pubblica per attivare le notifiche (creata la prima volta)
//   POST /functions/v1/sebot?azione=prova    (l'amministratore)
//        -> una mail e una notifica di prova solo a chi la chiede
//
// Segreti (Project Settings -> Edge Functions -> Secrets):
//   GMAIL_UTENTE         l'indirizzo Gmail da cui partono le mail
//   GMAIL_PASSWORD_APP   la "password per le app" di quell'account (non la password vera)
//   CRON_SECRET          la stessa parola d'ordine del calendario
//   SITO_URL             facoltativo, l'indirizzo del sito
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già presenti. Le chiavi delle notifiche
// le crea la funzione da sola e le tiene nel database (sebot_config, solo il server le legge).
//
// Niente librerie esterne: la mail parla SMTP con Gmail sulla porta 465 (le funzioni di
// Supabase non possono usare la 587) e le notifiche seguono gli standard Web Push
// (RFC 8291 e 8292) con le funzioni crittografiche del runtime.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const env = (k: string) => Deno.env.get(k) || '';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const NOME = 'Sebot';
const SITO = (env('SITO_URL') || 'https://nicosiav.github.io/ilsolitoculo/').replace(/\/?$/, '/');
const SCHIERA = SITO + '?v=2#/schiera';

// ---------------------------------------------------------------- Supabase
const SUPA = env('SUPABASE_URL').replace(/\/+$/, '');
const SERVICE = env('SUPABASE_SERVICE_ROLE_KEY');

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${SUPA}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// Chi sta chiamando (con il suo accesso alla lega)?
async function utente(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const res = await fetch(`${SUPA}/auth/v1/user`, {
    headers: { apikey: env('SUPABASE_ANON_KEY') || SERVICE, Authorization: auth },
  });
  if (!res.ok) return null;
  const u = await res.json();
  if (!u || !u.id) return null;
  const righe = await rpc('sebot_utente', { p_user: u.id });
  return righe && righe.length ? { id: u.id as string, ...righe[0] } : null;
}

// ---------------------------------------------------------------- base64url
const b64u = (b: Uint8Array | ArrayBuffer) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const deB64u = (s: string) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  const bin = atob(t + '==='.slice((t.length + 3) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
};
const unisci = (...parti: Uint8Array[]) => {
  const out = new Uint8Array(parti.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parti) { out.set(p, i); i += p.length; }
  return out;
};
const testo = (s: string) => new TextEncoder().encode(s);

// ---------------------------------------------------------------- chiavi VAPID
type Chiavi = { pubblica: string; privata: JsonWebKey };
let chiaviCache: Chiavi | null = null;

async function chiavi(): Promise<Chiavi> {
  if (chiaviCache) return chiaviCache;
  let righe = await rpc('sebot_chiavi');
  if (!righe || !righe.length) {
    // la prima volta: una coppia di chiavi P-256 nuova, salvata nel database
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pubblica = b64u(await crypto.subtle.exportKey('raw', k.publicKey));
    const jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
    const privata = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d };
    righe = await rpc('sebot_salva_chiavi', { p_pubblica: pubblica, p_privata: privata });
  }
  chiaviCache = { pubblica: righe[0].vapid_pubblica, privata: righe[0].vapid_privata };
  return chiaviCache;
}

// VAPID (RFC 8292): un JWT ES256 per l'origine del servizio di notifiche
async function vapid(endpoint: string, k: Chiavi) {
  const aud = new URL(endpoint).origin;
  const sub = 'mailto:' + (env('GMAIL_UTENTE') || 'sebot@example.com');
  const head = b64u(testo(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(testo(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })));
  const key = await crypto.subtle.importKey('jwk', { ...k.privata, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const firma = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, testo(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(firma)}, k=${k.pubblica}`;
}

// Cifratura del messaggio (RFC 8291, aes128gcm)
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bits: number) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bits));
}
async function cifra(payload: Uint8Array, p256dh: string, authSecret: string) {
  const uaPub = deB64u(p256dh), auth = deB64u(authSecret);
  const ua = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const segreto = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: ua }, as.privateKey, 256));
  const ikm = await hkdf(auth, segreto, unisci(testo('WebPush: info\0'), uaPub, asPub), 256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, testo('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(salt, ikm, testo('Content-Encoding: nonce\0'), 96);
  const chiave = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cifrato = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, chiave, unisci(payload, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  return unisci(salt, rs, new Uint8Array([asPub.length]), asPub, cifrato);
}

type Iscrizione = { id: number; user_id: string; endpoint: string; p256dh: string; auth: string };
type Notifica = { title: string; body: string; url: string; tag: string; icon?: string; badge?: string };

async function notifiche(iscrizioni: Iscrizione[], n: Notifica, opz: { ttl: number; urgenza: string; topic?: string }) {
  const k = await chiavi();
  const corpo = testo(JSON.stringify({ icon: SITO + 'icons/sebot-192.png', badge: SITO + 'icons/sebot-badge-96.png', ...n }));
  const ok: number[] = [], via: number[] = [], errore: number[] = [], dettagli: string[] = [];
  await Promise.all(iscrizioni.map(async s => {
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          Authorization: await vapid(s.endpoint, k),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(Math.max(60, Math.min(86400, Math.floor(opz.ttl)))),
          Urgency: opz.urgenza,
          ...(opz.topic ? { Topic: opz.topic } : {}),
        },
        body: await cifra(corpo, s.p256dh, s.auth),
      });
      await res.body?.cancel();
      if (res.status >= 200 && res.status < 300) ok.push(s.id);
      else if (res.status === 404 || res.status === 410) via.push(s.id);
      else { errore.push(s.id); dettagli.push(`${res.status} da ${new URL(s.endpoint).host}`); }
    } catch (e) {
      errore.push(s.id); dettagli.push(e instanceof Error ? e.message : String(e));
    }
  }));
  const tolte = iscrizioni.length ? await rpc('sebot_esito_push', { p_ok: ok, p_via: via, p_errore: errore }) : 0;
  return { dispositivi: iscrizioni.length, inviate: ok.length, tolte, errori: errore.length, ...(dettagli.length ? { dettagli: dettagli.slice(0, 5) } : {}) };
}

// ---------------------------------------------------------------- mail (SMTP)
type Mail = { a: string; nome: string; oggetto: string; testo: string; html: string };

const b64 = (s: string) => {
  const u = testo(s);
  let bin = '';
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
};
const parola = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;
const righe76 = (s: string) => s.replace(/.{1,76}/g, '$&\r\n');

function messaggio(da: string, m: Mail) {
  const confine = 'sebot-' + crypto.randomUUID();
  return [
    `From: ${NOME} <${da}>`,
    `To: ${parola(m.nome)} <${m.a}>`,
    `Subject: ${parola(m.oggetto)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@sebot.ilsolitoculo>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
    'X-Auto-Response-Suppress: All',
    `Content-Type: multipart/alternative; boundary="${confine}"`,
    '',
    `--${confine}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    righe76(b64(m.testo)),
    `--${confine}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    righe76(b64(m.html)),
    `--${confine}--`,
    '',
  ].join('\r\n');
}

class ErroreSmtp extends Error {}

// Una connessione per tutte le mail; ogni destinatario ha il suo esito
async function mandaMail(mail: Mail[]) {
  const utente = env('GMAIL_UTENTE'), password = env('GMAIL_PASSWORD_APP').replace(/\s+/g, '');
  if (!utente || !password) throw new ErroreSmtp('Mancano i segreti GMAIL_UTENTE e GMAIL_PASSWORD_APP.');
  const host = env('SMTP_HOST') || 'smtp.gmail.com';
  const port = Number(env('SMTP_PORT') || 465);
  const conn: Deno.Conn = env('SMTP_TLS') === '0'
    ? await Deno.connect({ hostname: host, port })
    : await Deno.connectTls({ hostname: host, port });
  const dec = new TextDecoder();
  const buf = new Uint8Array(4096);
  let resto = '';
  const scrivi = async (s: string) => {
    const dati = testo(s);
    for (let i = 0; i < dati.length;) i += await conn.write(dati.subarray(i));
  };
  const risposta = async () => {
    const righe: string[] = [];
    for (;;) {
      let i;
      while ((i = resto.indexOf('\r\n')) >= 0) {
        const r = resto.slice(0, i);
        resto = resto.slice(i + 2);
        righe.push(r);
        if (/^\d{3}(?: |$)/.test(r)) return { codice: Number(r.slice(0, 3)), testo: righe.join(' | ') };
      }
      const n = await conn.read(buf);
      if (n === null) throw new ErroreSmtp('Il server della posta ha chiuso la connessione.');
      resto += dec.decode(buf.subarray(0, n), { stream: true });
    }
  };
  const comando = async (riga: string | null, attesi: number[]) => {
    if (riga !== null) await scrivi(riga + '\r\n');
    const r = await risposta();
    if (!attesi.includes(r.codice)) throw new ErroreSmtp(`${r.codice} ${r.testo}`.slice(0, 300));
    return r;
  };
  const scadenza = setTimeout(() => { try { conn.close(); } catch { /* già chiusa */ } }, 45000);
  const esiti: { a: string; ok: boolean; errore?: string }[] = [];
  try {
    await comando(null, [220]);
    await comando('EHLO sebot.ilsolitoculo', [250]);
    try {
      await comando('AUTH PLAIN ' + btoa(`\0${utente}\0${password}`), [235]);
    } catch (e) {
      throw new ErroreSmtp('Gmail non accetta l\'accesso: controlla GMAIL_UTENTE e GMAIL_PASSWORD_APP (serve una password per le app). ' + (e as Error).message);
    }
    for (const m of mail) {
      try {
        await comando(`MAIL FROM:<${utente}>`, [250]);
        await comando(`RCPT TO:<${m.a}>`, [250, 251]);
        await comando('DATA', [354]);
        await scrivi(messaggio(utente, m).replace(/^\./gm, '..') + '\r\n.\r\n');
        await comando(null, [250]);
        esiti.push({ a: m.a, ok: true });
      } catch (e) {
        if (!(e instanceof ErroreSmtp)) throw e;
        esiti.push({ a: m.a, ok: false, errore: e.message });
        await comando('RSET', [250]).catch(() => {});
      }
    }
    await comando('QUIT', [221]).catch(() => {});
  } finally {
    clearTimeout(scadenza);
    try { conn.close(); } catch { /* già chiusa */ }
  }
  return esiti;
}

// ---------------------------------------------------------------- i testi
const TZ = 'Europe/Rome';
const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('it-IT', { timeZone: TZ, ...o }).format(d);
const ore = (d: Date) => fmt(d, { hour: '2-digit', minute: '2-digit' });
const giorno = (d: Date) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long' });
const dataRoma = (d: Date) => fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/').reverse().join('-');
function quandoRel(d: Date, ora: Date) {
  const diff = Math.round((Date.parse(dataRoma(d)) - Date.parse(dataRoma(ora))) / 86400000);
  return diff === 0 ? 'oggi' : diff === 1 ? 'domani' : fmt(d, { weekday: 'long' });
}
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

type Giro = {
  matchday: number; giornata: number; tipo: string; quando: string; prima_partita: string;
  primo_blocco: string; scadenza: string | null; casa: string | null; fuori: string | null;
};
type Destinatario = { user_id: string; nome: string; squadra: string; email: string; admin: boolean };

function contatti(dest: Destinatario[]) {
  const n = dest.filter(d => d.admin).map(d => d.nome);
  return n.length > 1 ? n.slice(0, -1).join(', ') + ' o a ' + n[n.length - 1] : n[0] || 'all’amministratore';
}

function mailGiornata(g: Giro, d: Destinatario, tutti: Destinatario[], ora: Date): Mail {
  const k = new Date(g.prima_partita), blocco = new Date(g.primo_blocco);
  const rel = quandoRel(k, ora);
  const partita = g.casa && g.fuori ? `, ${g.casa}-${g.fuori}` : '';
  const scad = g.scadenza ? new Date(g.scadenza) : null;
  const righe = [
    `Ciao ${d.nome},`,
    '',
    `${rel === 'oggi' || rel === 'domani' ? rel[0].toUpperCase() + rel.slice(1) : 'Presto'} si gioca la ${g.giornata}ª giornata della lega (${g.matchday}ª di Serie A).`,
    '',
    `Prima partita: ${giorno(k)} alle ${ore(k)}${partita}.`,
    `I primi giocatori si bloccano alle ${ore(blocco)}.`,
    ...(scad ? [`La formazione completa va chiusa entro ${giorno(scad)} alle ${ore(scad)}.`] : []),
    '',
    `Schiera la formazione: ${SCHIERA}`,
    'Poi scarica il file .xls e mandalo all’amministratore, come sempre.',
    '',
    NOME,
    '',
    '--',
    `Messaggio automatico di ${NOME}: non rispondere a questa mail.`,
    `Per qualsiasi cosa scrivi a ${contatti(tutti)}.`,
  ];
  const p = (s: string) => `<p style="margin:0 0 12px">${s}</p>`;
  const html = `<!doctype html><html lang="it"><body style="margin:0;background:#eef0ea;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#14201a">
<div style="max-width:520px;margin:0 auto;padding:24px 16px">
<div style="background:#1e6b3f;border-radius:16px 16px 0 0;padding:16px 20px;color:#fff">
<img src="${SITO}icons/sebot-192.png" width="40" height="40" alt="" style="vertical-align:middle;border-radius:10px;margin-right:10px">
<span style="font-size:20px;font-weight:700;vertical-align:middle">${NOME}</span>
<span style="font-size:14px;opacity:.85;vertical-align:middle"> · Il Solito Culo</span></div>
<div style="background:#fff;border-radius:0 0 16px 16px;padding:20px;font-size:16px;line-height:1.45">
${p(`Ciao ${esc(d.nome)},`)}
${p(`<b>${esc(righe[2])}</b>`)}
${p(`Prima partita: <b>${esc(giorno(k))} alle ${ore(k)}</b>${esc(partita)}.<br>I primi giocatori si bloccano alle <b>${ore(blocco)}</b>.${scad ? `<br>La formazione completa va chiusa entro <b>${esc(giorno(scad))} alle ${ore(scad)}</b>.` : ''}`)}
<p style="margin:20px 0"><a href="${SCHIERA}" style="background:#1e6b3f;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:700;display:inline-block">Schiera la formazione</a></p>
${p('Poi scarica il file .xls e mandalo all’amministratore, come sempre.')}
</div>
<p style="font-size:13px;color:#5b665f;margin:16px 4px;line-height:1.4">Messaggio automatico di ${NOME}: non rispondere a questa mail.<br>Per qualsiasi cosa scrivi a ${esc(contatti(tutti))}.</p>
</div></body></html>`;
  return { a: d.email, nome: d.nome, oggetto: `${NOME}: ${rel === 'oggi' || rel === 'domani' ? rel : 'presto'} si gioca, schiera la formazione (${g.giornata}ª giornata)`, testo: righe.join('\n'), html };
}

function notificaGiornata(g: Giro, ora: Date): Notifica {
  const k = new Date(g.prima_partita), blocco = new Date(g.primo_blocco);
  const partita = g.casa && g.fuori ? ` (${g.casa}-${g.fuori})` : '';
  const body = g.tipo === 'notifica_ora_prima'
    ? `Fra un’ora si bloccano i primi giocatori della ${g.giornata}ª giornata, alle ${ore(blocco)}. Controlla la formazione.`
    : `${quandoRel(k, ora) === 'domani' ? 'Domani' : quandoRel(k, ora) === 'oggi' ? 'Oggi' : 'Presto'} si gioca la ${g.giornata}ª giornata: prima partita alle ${ore(k)}${partita}. Schiera la formazione.`;
  return { title: NOME, body, url: SCHIERA, tag: `sebot-${g.matchday}` };
}

// ---------------------------------------------------------------- il giro
async function giro(ora: Date, oraRichiesta: string | null) {
  const da: Giro[] = await rpc('sebot_da_inviare', oraRichiesta ? { p_ora: oraRichiesta } : {});
  const fatti: Record<string, unknown>[] = [];
  for (const g of da) {
    if (!(await rpc('sebot_prendi', { p_matchday: g.matchday, p_tipo: g.tipo }))) continue;
    let ok = false, esito: Record<string, unknown> = {};
    try {
      if (g.tipo === 'mail') {
        const tutti: Destinatario[] = await rpc('sebot_destinatari');
        const esiti = await mandaMail(tutti.map(d => mailGiornata(g, d, tutti, ora)));
        ok = esiti.some(e => e.ok) || !tutti.length;
        esito = { mail: { destinatari: tutti.length, inviate: esiti.filter(e => e.ok).length, errori: esiti.filter(e => !e.ok) } };
      } else {
        const iscr: Iscrizione[] = await rpc('sebot_iscrizioni');
        const r = await notifiche(iscr, notificaGiornata(g, ora), {
          ttl: (Date.parse(g.primo_blocco) - ora.getTime()) / 1000,
          urgenza: g.tipo === 'notifica_ora_prima' ? 'high' : 'normal',
          topic: `sebot${g.matchday}`,
        });
        ok = r.dispositivi === 0 || r.inviate + r.tolte > 0;
        esito = { notifiche: r };
      }
    } catch (e) {
      esito = { errore: e instanceof Error ? e.message : String(e) };
    }
    await rpc('sebot_fatto', { p_matchday: g.matchday, p_tipo: g.tipo, p_ok: ok, p_esito: esito });
    fatti.push({ giornata: g.giornata, serie_a: g.matchday, tipo: g.tipo, ok, ...esito });
  }
  return { fatti };
}

// La prova dell'amministratore: solo a lui
async function prova(u: { id: string; nome: string; email: string }, tutti: Destinatario[]) {
  const out: Record<string, unknown> = {};
  try {
    const esiti = await mandaMail([{
      a: u.email, nome: u.nome, oggetto: `${NOME}: prova`,
      testo: `Ciao ${u.nome},\n\nse leggi questa mail, ${NOME} sa mandare la posta.\n\n${NOME}\n\n--\nMessaggio automatico di ${NOME}: non rispondere a questa mail.\nPer qualsiasi cosa scrivi a ${contatti(tutti)}.`,
      html: `<p>Ciao ${esc(u.nome)},</p><p>se leggi questa mail, <b>${NOME}</b> sa mandare la posta.</p><p style="color:#5b665f;font-size:13px">Messaggio automatico di ${NOME}: non rispondere a questa mail.</p>`,
    }]);
    out.mail = esiti[0].ok ? { inviata: u.email } : { errore: esiti[0].errore };
  } catch (e) {
    out.mail = { errore: e instanceof Error ? e.message : String(e) };
  }
  try {
    const iscr: Iscrizione[] = await rpc('sebot_iscrizioni', { p_user: u.id });
    out.notifiche = await notifiche(iscr, {
      title: NOME, body: 'Prova: se vedi questa notifica, i promemoria della formazione ti arriveranno qui.', url: SCHIERA, tag: 'sebot-prova',
    }, { ttl: 600, urgenza: 'high' });
  } catch (e) {
    out.notifiche = { errore: e instanceof Error ? e.message : String(e) };
  }
  return out;
}

// ---------------------------------------------------------------- server
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ errore: 'Usa POST.' }, 405);
  try {
    const azione = new URL(req.url).searchParams.get('azione') || '';
    if (azione === 'chiave' || azione === 'prova') {
      const u = await utente(req);
      if (!u) return json({ errore: 'Serve il tuo accesso alla lega: entra di nuovo nel sito.' }, 401);
      if (azione === 'chiave') return json({ chiave: (await chiavi()).pubblica });
      if (!u.admin) return json({ errore: 'Solo l’amministratore può provare Sebot.' }, 403);
      return json(await prova(u, await rpc('sebot_destinatari')));
    }
    const secret = env('CRON_SECRET');
    if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ errore: 'Non autorizzato.' }, 401);
    const body = await req.json().catch(() => ({}));
    const oraRichiesta = typeof body?.ora === 'string' && !isNaN(Date.parse(body.ora)) ? body.ora : null;
    return json(await giro(oraRichiesta ? new Date(oraRichiesta) : new Date(), oraRichiesta));
  } catch (e) {
    return json({ errore: e instanceof Error ? e.message : String(e) }, 500);
  }
});
