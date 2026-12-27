/* Service worker: zorgt dat de app ook zonder internet opent.
   Strategie "eerst netwerk": met internet krijg je altijd de nieuwste
   versie, zonder internet de laatst bewaarde. Je gegevens zelf staan
   niet hier maar in de opslag van de browser op je gsm.
   De naam van de cache komt uit config.js, zodat meerdere klant-apps
   op hetzelfde domein elkaars cache niet wissen. */
importScripts('config.js');
const VERSIE = '14';
const CACHE = self.APP.cache + VERSIE;
const BESTANDEN = [
  './', 'index.html', 'style.css', 'config.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-32.png', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/maskable-192.png', 'icons/maskable-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BESTANDEN)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(namen => Promise.all(namen.filter(n => n.startsWith(self.APP.cache) && n !== CACHE).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // Altijd bij de server navragen of er een nieuwere versie is (snel antwoord "ongewijzigd" als er niets veranderde),
  // zodat een update meteen doorkomt in plaats van na de bewaartijd van de browser.
  const vers = req.mode === 'navigate'
    ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(req, { cache: 'no-cache' });
  e.respondWith(
    fetch(vers)
      .then(antw => {
        const kopie = antw.clone();
        caches.open(CACHE).then(c => c.put(req, kopie));
        return antw;
      })
      .catch(() => caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true }).then(r => r || c.match('index.html'))))
  );
});
