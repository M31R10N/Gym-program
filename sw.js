// Service worker: works offline, picks up new versions on the next open,
// shows the rest-timer alert when the screen is locked, and runs the
// lock-screen "✓ Done set" / "−1 rep" buttons.
const CACHE = 'myprogram-v2.1';
const LOCK = 'myprogram-lock';
const ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];
const ICON = './icon-192.png';

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(ASSETS.map(a => c.add(a)))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== LOCK).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// The page itself: network first (so updates show up straight away), cache when offline.
self.addEventListener('fetch', e => {
  if(e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if(url.origin !== self.location.origin) return;
  if(url.pathname.includes('__plan') || url.pathname.includes('__queue')) return;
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

// ── Shared state with the page (Cache Storage) ──
async function readJSON(key){ try{ const c = await caches.open(LOCK); const r = await c.match(key); return r ? await r.json() : null; }catch(e){ return null; } }
async function writeJSON(key, v){ const c = await caches.open(LOCK); await c.put(key, new Response(JSON.stringify(v))); }

const kg = w => String(Math.round(w * 10) / 10);
function targetTxt(s){
  if(s.type === 'time') return s.hi + ' sec';
  if(s.type === 'reps') return s.hi + ' reps';
  return (s.type === 'added' ? '+' : '') + kg(s.w) + ' kg × ' + s.hi;
}
function loggedTxt(s){
  if(s.type === 'time') return s.r + ' sec';
  if(s.type === 'reps') return s.r + ' reps';
  return (s.type === 'added' ? '+' : '') + kg(s.w) + ' × ' + s.r;
}
const restFor = s => s.r >= s.hi ? s.rest : s.r >= s.lo ? s.rest + 60 : s.rest + 120;
const hhmm = t => { const d = new Date(t); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); };
const nextSet = plan => plan.sets.find(s => !s.done);
const findSet = (plan, ref) => ref ? plan.sets.find(s => s.exId === ref.exId && s.i === ref.i) : null;

// mode: 'idle' (quiet update) or 'over' (rest finished: buzz)
function showLock(plan, mode){
  const n = nextSet(plan), last = findSet(plan, plan.last);
  let title, body;
  if(!n){ title = 'All sets done 💪'; body = 'Open the app to finish your workout.'; }
  else if(mode === 'over'){ title = 'Rest over — ' + n.name; body = 'Set ' + (n.i + 1) + ' of ' + n.of + ': ' + targetTxt(n); }
  else if(plan.restEnd > Date.now()){ title = 'Resting until ' + hhmm(plan.restEnd); body = 'Next: ' + n.name + ', set ' + (n.i + 1) + ' of ' + n.of + ' · ' + targetTxt(n); }
  else { title = n.name + ' · set ' + (n.i + 1) + ' of ' + n.of; body = targetTxt(n) + ' — tap ✓ when done'; }
  if(last && last.done && mode !== 'over') body += '\nLogged: ' + last.name + ' ' + loggedTxt(last);
  const actions = [];
  if(n) actions.push({action:'done', title:'✓ Done set'});
  if(last && last.done && last.r > 0) actions.push({action:'minus', title:'−1 ' + (last.type === 'time' ? '5 sec' : 'rep')});
  const opts = {tag:'workout', body, actions, requireInteraction:true, icon:ICON, badge:ICON, data:{lock:true}};
  if(mode === 'over'){ opts.renotify = true; opts.vibrate = [250, 120, 250, 120, 400]; }
  else opts.silent = true;
  return self.registration.showNotification(title, opts).catch(() => {});
}

// ── Rest alarm ──
// The page sends the time the rest ends (+1.5 s). If the page is awake it
// beeps itself and cancels this; if the screen is locked this fires.
let alarmTimeout = null, alarmResolve = null;
function clearAlarm(){
  if(alarmTimeout){ clearTimeout(alarmTimeout); alarmTimeout = null; }
  if(alarmResolve){ alarmResolve(); alarmResolve = null; }
}
function alarmAt(t){
  clearAlarm();
  return new Promise(resolve => {
    alarmResolve = resolve;
    alarmTimeout = setTimeout(async () => {
      alarmTimeout = null;
      const plan = await readJSON('./__plan');
      if(plan && plan.lock) await showLock(plan, 'over');
      else await self.registration.showNotification('Rest over — next set', {
        tag:'rest-timer', renotify:true, body:'Time to lift', vibrate:[250,120,250,120,400], icon:ICON, badge:ICON
      }).catch(() => {});
      if(alarmResolve){ alarmResolve(); alarmResolve = null; }
    }, Math.max(0, t - Date.now()));
  });
}

self.addEventListener('message', e => {
  const d = e.data || {};
  if(d.type === 'schedule-rest-alarm') e.waitUntil(alarmAt(d.fireAt || 0));
  if(d.type === 'cancel-rest-alarm'){
    clearAlarm();
    e.waitUntil(self.registration.getNotifications({tag:'rest-timer'}).then(ns => ns.forEach(n => n.close())).catch(() => {}));
  }
  if(d.type === 'lock-show') e.waitUntil(readJSON('./__plan').then(plan => { if(plan && plan.lock) return showLock(plan, 'idle'); }));
  if(d.type === 'lock-hide') e.waitUntil(self.registration.getNotifications({tag:'workout'}).then(ns => ns.forEach(n => n.close())).catch(() => {}));
});

// ── Lock-screen buttons ──
async function lockAction(act){
  const plan = await readJSON('./__plan'); if(!plan) return;
  const q = (await readJSON('./__queue')) || [];
  const now = Date.now();
  if(act === 'done'){
    const n = nextSet(plan); if(!n) return showLock(plan, 'idle');
    n.done = true; n.r = n.hi;
    q.push({t:'done', exId:n.exId, i:n.i, w:n.w, at:now});
    plan.last = {exId:n.exId, i:n.i};
    if(nextSet(plan)){ plan.restStart = now; plan.restDur = restFor(n); plan.restEnd = now + plan.restDur * 1000; }
    else plan.restEnd = 0;
  } else {
    const l = findSet(plan, plan.last);
    if(!l || !l.done || l.r <= 0) return showLock(plan, 'idle');
    l.r = Math.max(0, l.r - (l.type === 'time' ? 5 : 1));
    q.push({t:'minus', exId:l.exId, i:l.i, at:now});
    if(plan.restEnd > now && plan.restStart){ plan.restDur = restFor(l); plan.restEnd = Math.max(now + 1000, plan.restStart + plan.restDur * 1000); }
  }
  await writeJSON('./__queue', q);
  await writeJSON('./__plan', plan);
  const cl = await self.clients.matchAll({type:'window', includeUncontrolled:true});
  cl.forEach(c => c.postMessage({type:'lock-tick'}));
  await showLock(plan, 'idle');
  if(plan.restEnd > now) await alarmAt(plan.restEnd);   // keeps the worker alive until the rest is over
}

self.addEventListener('notificationclick', e => {
  if(e.action === 'done' || e.action === 'minus'){ e.waitUntil(lockAction(e.action)); return; }
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window', includeUncontrolled:true})
    .then(ws => ws.length ? ws[0].focus() : self.clients.openWindow('./')));
});
