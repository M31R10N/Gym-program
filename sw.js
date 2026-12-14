// Service worker: works offline, picks up new versions on the next open,
// and shows the rest-timer alert when the screen is locked.
const CACHE = 'myprogram-v2.0';
const ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(ASSETS.map(a => c.add(a)))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// The page itself: network first (so updates show up straight away), cache when offline.
// Icons etc.: cache first.
self.addEventListener('fetch', e => {
  if(e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if(url.origin !== self.location.origin) return;
  const isPage = e.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
  if(isPage){
    e.respondWith(fetch(e.request).then(res => {
      if(res && res.ok){ const cp = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', cp)); }
      return res;
    }).catch(() => caches.match('./index.html')));
  } else {
    e.respondWith(caches.match(e.request, {ignoreSearch:true}).then(hit => hit || fetch(e.request)));
  }
});

// ── Rest-timer alert ──
// The page sends the time the rest ends (+1.5 s). If the page is awake it
// beeps itself and cancels this; if the screen is locked this notification fires.
let alarmTimeout = null, alarmResolve = null;
function clearAlarm(){
  if(alarmTimeout){ clearTimeout(alarmTimeout); alarmTimeout = null; }
  if(alarmResolve){ alarmResolve(); alarmResolve = null; }
}
self.addEventListener('message', e => {
  const d = e.data || {};
  if(d.type === 'schedule-rest-alarm'){
    clearAlarm();
    const delay = Math.max(0, (d.fireAt || 0) - Date.now());
    e.waitUntil(new Promise(resolve => {
      alarmResolve = resolve;
      alarmTimeout = setTimeout(() => {
        alarmTimeout = null;
        self.registration.showNotification('Rest over — next set', {
          tag:'rest-timer', renotify:true, body:'Time to lift',
          vibrate:[250,120,250,120,400], icon:'./icon-192.png', badge:'./icon-192.png'
        }).catch(() => {}).finally(() => { if(alarmResolve){ alarmResolve(); alarmResolve = null; } });
      }, delay);
    }));
  }
  if(d.type === 'cancel-rest-alarm'){
    clearAlarm();
    self.registration.getNotifications({tag:'rest-timer'}).then(ns => ns.forEach(n => n.close())).catch(() => {});
  }
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window', includeUncontrolled:true})
    .then(ws => ws.length ? ws[0].focus() : self.clients.openWindow('./')));
});
