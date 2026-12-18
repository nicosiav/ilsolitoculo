/* Service worker del sito della lega. Non tiene niente in cache: i dati cambiano
 * ogni giornata e devono arrivare sempre freschi. Serve a rendere il sito
 * installabile come app sul telefono e a ricevere le notifiche di Sebot (in fondo).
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

/* Le notifiche di Sebot, il promemoria della formazione (supabase/functions/sebot):
 * arrivano cifrate dal servizio di notifiche del telefono o del browser; toccandole
 * si apre il sito su Schiera (o ci si torna, se è già aperto). */
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  const base = self.registration.scope;
  event.waitUntil(self.registration.showNotification(d.title || 'Sebot', {
    body: d.body || 'Ricordati di schierare la formazione.',
    icon: d.icon || base + 'icons/sebot-192.png',
    badge: d.badge || base + 'icons/sebot-badge-96.png',
    tag: d.tag || 'sebot',
    renotify: true,
    data: { url: d.url || base + '?v=2#/schiera' }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope + '?v=2#/schiera';
  event.waitUntil((async () => {
    const aperte = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const qui = aperte.find(c => c.url.startsWith(self.registration.scope));
    if (qui) {
      await qui.focus();
      try { await qui.navigate(url); } catch (e) { /* alcune finestre non si lasciano spostare */ }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
