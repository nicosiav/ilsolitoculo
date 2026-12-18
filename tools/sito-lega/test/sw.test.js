// Il service worker: le notifiche di Sebot (push) e il tocco sulla notifica.
//   node tools/sito-lega/test/sw.test.js
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');

const SCOPE = 'https://nicosiav.github.io/ilsolitoculo/';
function carica(finestre) {
  const ascolta = {}, mostrate = [], aperte = [], mosse = [];
  const self = {
    addEventListener: (t, f) => { ascolta[t] = f; },
    skipWaiting() {},
    registration: { scope: SCOPE, showNotification: async (t, o) => { mostrate.push({ t, o }); } },
    clients: { claim: async () => {}, matchAll: async () => finestre, openWindow: async u => { aperte.push(u); } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'sw.js'), 'utf8'), { self, fetch, Response, URL, console });
  return { ascolta, mostrate, aperte, mosse };
}
async function evento(f, e) { const attese = []; f(Object.assign({ waitUntil: p => attese.push(p) }, e)); await Promise.all(attese); }

(async () => {
  // una notifica di Sebot
  let s = carica([]);
  await evento(s.ascolta.push, { data: { json: () => ({ title: 'Sebot', body: 'Domani si gioca la 15ª giornata.', url: SCOPE + '?v=2#/schiera', tag: 'sebot-17', icon: SCOPE + 'icons/sebot-192.png' }) } });
  assert.equal(s.mostrate.length, 1);
  assert.equal(s.mostrate[0].t, 'Sebot');
  assert.equal(s.mostrate[0].o.body, 'Domani si gioca la 15ª giornata.');
  assert.equal(s.mostrate[0].o.tag, 'sebot-17');
  assert.equal(s.mostrate[0].o.badge, SCOPE + 'icons/sebot-badge-96.png', 'badge di Sebot anche se il messaggio non lo dice');
  assert.equal(s.mostrate[0].o.data.url, SCOPE + '?v=2#/schiera');
  // senza contenuto (o non JSON): comunque un promemoria leggibile
  await evento(s.ascolta.push, { data: null });
  assert.equal(s.mostrate[1].t, 'Sebot'); assert.equal(s.mostrate[1].o.body, 'Ricordati di schierare la formazione.');
  await evento(s.ascolta.push, { data: { json: () => { throw new Error('no'); }, text: () => 'testo semplice' } });
  assert.equal(s.mostrate[2].o.body, 'testo semplice');

  // il tocco: nessuna finestra aperta -> si apre il sito su Schiera
  let chiusa = false;
  await evento(s.ascolta.notificationclick, { notification: { close: () => { chiusa = true; }, data: { url: SCOPE + '?v=2#/schiera' } } });
  assert.ok(chiusa); assert.deepEqual(s.aperte, [SCOPE + '?v=2#/schiera']);

  // il sito già aperto: ci si torna e si va su Schiera, senza aprire un'altra finestra
  const fatti = [];
  const fin = { url: SCOPE + '?v=2#/classifiche', focus: async () => fatti.push('focus'), navigate: async u => fatti.push('vai ' + u) };
  s = carica([{ url: 'https://altro.sito/', focus: async () => fatti.push('altro') }, fin]);
  await evento(s.ascolta.notificationclick, { notification: { close() {}, data: { url: SCOPE + '?v=2#/schiera' } } });
  assert.deepEqual(fatti, ['focus', 'vai ' + SCOPE + '?v=2#/schiera']); assert.deepEqual(s.aperte, []);

  console.log('ok  sw: notifica di Sebot (titolo, testo, icona, badge, indirizzo), messaggio vuoto o non JSON, tocco con e senza il sito aperto');
})().catch(e => { console.error(e); process.exit(1); });
