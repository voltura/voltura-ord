// The worker handles notifications only. Private game traffic bypasses it.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const notificationWrites = new Map();
const matchPath = /^\/#game=[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
self.addEventListener('push', event => {
  let data;
  try { data = event.data?.json(); } catch { /* Use the visible fallback. */ }
  const url = typeof data?.url === 'string' && matchPath.test(data.url) ? data.url : '/';
  const tag = url === '/' ? 'voltura-ord' : 'ord-' + url.slice(7);
  const timestamp = typeof data?.timestamp === 'number' && Number.isFinite(data.timestamp) ? data.timestamp : undefined;
  const previous = notificationWrites.get(tag) ?? Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    if (timestamp && self.registration.getNotifications) {
      const current = await self.registration.getNotifications({tag}).catch(() => []);
      if (current.some(item => item.data?.timestamp >= timestamp)) return;
    }
    await self.registration.showNotification('Voltura Ord', {
      body: typeof data?.body === 'string' && data.body.trim() ? data.body : 'Din match har uppdaterats. Öppna spelet.',
      icon:'/icons/icon-192.png', lang:'sv', tag, timestamp, data:{url,timestamp},
    });
  }).finally(() => { if (notificationWrites.get(tag) === write) notificationWrites.delete(tag); });
  notificationWrites.set(tag,write);
  event.waitUntil(write);
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const path = event.notification.data?.url ?? '/';
    if (path !== '/' && (typeof path !== 'string' || !matchPath.test(path))) return;
    const url = new URL(path,self.location.origin);
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true}).catch(() => []);
    // Focus the existing match first, even if an unrelated game was opened more recently.
    for (const client of windows.filter(client => client.url === url.href)) {
      try { await client.focus(); return; } catch { /* A suspended window may have disappeared. */ }
    }
    const home = new URL('/',self.location.origin).href;
    for (const client of windows.filter(client => client.url === home)) {
      try {
        const navigated = await client.navigate(url.href);
        if (navigated) { await navigated.focus(); return; }
      } catch { /* Try the next home window. */ }
    }
    await self.clients.openWindow(url.href);
  })());
});

self.addEventListener('pushsubscriptionchange', event => {
  if (!event.oldSubscription) return;
  event.waitUntil((async () => {
    const configResponse = await fetch('/api/push',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if (!configResponse.ok) return;
    const config = await configResponse.json();
    if (!config.publicKey || !config.enabled) return;
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(event.oldSubscription.endpoint));
    const previousId = Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('');
    if (previousId !== config.subscriptionId) return;
    const key = Uint8Array.from(atob(config.publicKey.replace(/-/g,'+').replace(/_/g,'/')),c => c.charCodeAt(0));
    const subscription = event.newSubscription || await self.registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
    const result = await fetch('/api/push',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({op:'rotate',previousId,subscription:subscription.toJSON()}),signal:AbortSignal.timeout(10000)});
    if (!result.ok && result.status !== 409) throw new Error('Subscription renewal failed');
  })());
});
