// Network first, so a new version on GitHub Pages shows up right away; cache is only an offline fallback.
// API calls go to script.google.com and are never touched here.
const C="rto-v7",F=["./","index.html","i18n.js","manifest.json","icon.svg"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET"||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(n=>{
    if(n.ok){const c=n.clone();caches.open(C).then(x=>x.put(e.request,c))}
    return n}).catch(()=>caches.match(e.request).then(r=>r||caches.match("index.html"))));
});
// Tapping a notification (high-five, 8 hours done) brings the app to the front
self.addEventListener("notificationclick",e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(cs=>{
    const c=cs.find(x=>"focus" in x);return c?c.focus():self.clients.openWindow("./#today")}));
});
