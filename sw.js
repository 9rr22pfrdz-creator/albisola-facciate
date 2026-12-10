const V='20261210165440';const CACHE='alb-'+V;
const PRE=['./','index.html?v='+V,'app.css?v='+V,'app.js?v='+V,'vendor/leaflet/leaflet.js?v='+V,'vendor/leaflet/leaflet.css?v='+V,'data/zones.json?v='+V,'data/zone-centro.geojson?v='+V,'data/buildings-centro.geojson?v='+V,'manifest.webmanifest?v='+V,'icons/icon-192.png','icons/icon-180.png','vendor/leaflet/images/marker-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>Promise.all(PRE.map(u=>c.add(u).catch(()=>{})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);if(u.origin!==location.origin)return;
  if(r.mode==='navigate'){
    e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(CACHE).then(c=>c.put('./',cp));return res}).catch(()=>caches.match('./')));return;
  }
  e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(CACHE).then(c=>c.put(r,cp))}return res})));
});
