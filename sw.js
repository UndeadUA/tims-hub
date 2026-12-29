const C="hub-v14";const FILES=["./","index.html","crew.html","hub.css","server.js","sync.js","shorts.js","bricks.js","gym.js","money.js","repost.js","sales.js","manifest.json","icon-180.png","icon-192.png","icon-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
// Network first so updates arrive, but give up after 2.5 s and use the cached copy, so the app opens fast on a weak signal.
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);if(e.request.method!=="GET"||u.origin!==location.origin||u.pathname.endsWith(".zip")||u.pathname.includes("/api/")||u.pathname.includes("/oauth/"))return;
  const net=fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r});
  const slow=new Promise(ok=>setTimeout(()=>caches.match(e.request).then(r=>r&&ok(r)),2500));
  e.respondWith(Promise.race([net.catch(()=>caches.match(e.request).then(r=>r||caches.match(u.pathname.endsWith("crew.html")?"crew.html":"index.html"))),slow]))});
// A push carries no text, so ask the server what to show. iPhones require that something is always shown.
self.addEventListener("push",e=>{e.waitUntil(fetch("api/push/note",{cache:"no-store"}).then(r=>r.ok?r.json():{}).catch(()=>({})).then(n=>
  self.registration.showNotification(n.title||"Tim's Hub",{body:n.body||"Something needs you. Tap to see it.",icon:"icon-192.png",badge:"icon-192.png",tag:"hub",data:{link:n.link||""}})))});
self.addEventListener("notificationclick",e=>{e.notification.close();const url=new URL("./"+(e.notification.data&&e.notification.data.link||""),self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type:"window"}).then(async a=>{const w=a.find(c=>c.url.startsWith(self.registration.scope));
    if(w)try{await w.focus();return await w.navigate(url)}catch(x){}
    return self.clients.openWindow(url)}))});
