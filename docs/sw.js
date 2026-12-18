/* Service worker del sito della lega. Non tiene niente in cache: i dati cambiano
 * ogni giornata e devono arrivare sempre freschi. Serve a rendere il sito
 * installabile come app sul telefono.
 *
 * Per qualche giorno l'indirizzo del sito rispondeva con un rimando permanente
 * verso un altro dominio, e alcuni browser (e l'app installata su Android) se lo
 * ricordano. Qui le pagine del sito vengono sempre chieste di nuovo al server,
 * senza passare dalla memoria del browser: così il vecchio rimando non scatta. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.mode !== 'navigate' || req.method !== 'GET') return; // il resto: lascia fare alla rete
  event.respondWith((async () => {
    try {
      const res = await fetch(req.url, { cache: 'no-store', credentials: 'same-origin', redirect: 'follow' });
      // Una pagina arrivata dopo un rimando va riaperta al suo indirizzo vero.
      return res.redirected ? Response.redirect(res.url, 302) : res;
    } catch (e) {
      return fetch(req);
    }
  })());
});
