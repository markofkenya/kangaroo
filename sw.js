/* Kangaroo service worker: keeps the app on the phone so it opens with no signal.
   The app's own pages are served from the phone at once and refreshed in the background;
   the "new version?" check always goes to the server, so the banner still appears.
   Firebase, fonts and the PDF and QR tools are kept after their first download.
   Requests to Firebase's servers (sign-in, data) are never touched: Firebase keeps its own offline copy. */
const CACHE = "kangaroo-7d64230043";
const PAGES = ["./", "./index.html"]; // the app's page: one file with two addresses, the first being the one people open
const CORE = [
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js",
  "https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700;800;900&display=swap"
]; // also needed to open
const REST = [
  "./manifest.webmanifest",
  "./demo.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable.png",
  "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"
]; // needed later: icons, and the PDF and QR tools
const CDN = /^https:\/\/(www\.gstatic\.com\/firebasejs\/|cdnjs\.cloudflare\.com\/ajax\/libs\/|fonts\.googleapis\.com\/|fonts\.gstatic\.com\/)/;
const HOME = new URL("./", self.location).pathname;

/* Getting ready costs one download of the page at most, and on a first visit nothing the browser doesn't
   already hold, so it never gets in the way of signing in. The page is kept under both of its addresses.
   The other files move across from the last copy. Any other page of the site that is open (the demo) is
   kept as well. */
const full = (u) => new URL(u, self.location).href;
const crossSite = (u) => new Request(full(u), /^https:/.test(u) ? { mode: "cors" } : {});
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const ask = (u) => fetch(new Request(u, { cache: "no-cache" })).then((res) => { if (!res.ok) throw new Error(`${u}: ${res.status}`); return res; });
    const others = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).map((w) => w.url.split(/[?#]/)[0])
      .filter((u) => u.startsWith(full("./")) && u.endsWith(".html") && !PAGES.map(full).includes(u));
    const page = await ask(PAGES[0]);
    await Promise.all(PAGES.map((u) => c.put(full(u), page.clone())));
    await Promise.all([...new Set(others)].map(async (u) => c.put(u, await ask(u))));
    await Promise.all([...CORE, ...REST].map(async (u) => {
      const kept = await caches.match(full(u));
      if (kept) await c.put(full(u), kept);
      else if (CORE.includes(u)) await c.add(crossSite(u)).catch(() => {});
    }));
    await self.skipWaiting();
  })());
});

/* The app says when its records are in; then the rest is fetched, one file at a time. */
self.addEventListener("message", (event) => {
  if (event.data !== "keep-the-rest") return;
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    for (const u of [...CORE, ...REST]) if (!(await c.match(full(u)))) await c.add(crossSite(u)).catch(() => {});
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("kangaroo-") && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (!url.pathname.startsWith(HOME) || url.searchParams.has("check")) return;
    event.respondWith(fromPhoneThenRefresh(event, req));
    return;
  }
  if (CDN.test(req.url)) event.respondWith(keptCopy(req));
});

async function fromPhoneThenRefresh(event, req) {
  const c = await caches.open(CACHE);
  const key = new URL(req.url);
  key.search = "";
  const hit = await c.match(key.href);
  const fresh = fetch(req).then((res) => {
    if (res && res.ok && res.type === "basic") return c.put(key.href, res.clone()).then(() => res);
    return res;
  }).catch(() => null);
  if (hit) { event.waitUntil(fresh); return hit; }
  const res = await fresh;
  if (res) return res;
  if (req.mode === "navigate") return (await c.match(new URL("./index.html", self.location).href)) || Response.error();
  return Response.error();
}

async function keptCopy(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === "opaque")) c.put(req.url, res.clone());
    return res;
  } catch (e) {
    return Response.error();
  }
}
