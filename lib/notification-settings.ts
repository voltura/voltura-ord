import { fetchJsonWithTimeout } from "./client-request.ts";

type Status = "loading" | "ready" | "enabled" | "denied" | "install" | "unsupported" | "unavailable" | "failed";
type Snapshot = { status:Status; busy:boolean; serverEnabled:boolean; error:string };
type Config = { publicKey:string|null; enabled:boolean; fingerprint:string|null; subscriptionId:string|null };
const initial: Snapshot = {status:"loading", busy:false, serverEnabled:false, error:""};
let snapshot = initial, config: Config | undefined, revision = 0, checking = false;
let channel: BroadcastChannel | undefined, refreshPending = false;
function flushRefresh() {
  if (refreshPending && listeners.size && !checking && !snapshot.busy) {
    refreshPending = false;
    void checkNotifications();
  }
}
const listeners = new Set<() => void>();
export const getNotificationSnapshot = () => snapshot;
export const getInitialSnapshot = () => initial;
function publish(next: Partial<Snapshot>) {
  snapshot = {...snapshot,...next};
  for (const listener of listeners) listener();
}
async function request<T>(data?: unknown): Promise<T> {
  const {response,value} = await fetchJsonWithTimeout<{error?:string}>("/api/push",{method:data ? "POST" : "GET",
    headers:data ? {"Content-Type":"application/json"} : undefined, body:data ? JSON.stringify(data) : undefined,
    cache:"no-store"},10000);
  if (!response.ok || !value) throw new Error(value?.error || "Notiserna kunde inte uppdateras. Försök igen.");
  return value as T;
}
function bounded<T>(task: Promise<T>) {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_,reject) => {timer = setTimeout(() => reject(new Error("Öppna appen igen och försök en gång till.")),10000);});
  return Promise.race([task,timeout]).finally(() => clearTimeout(timer));
}
function applicationKey(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
}
function matchesKey(sub: PushSubscription, key: string) {
  const previous = sub.options?.applicationServerKey;
  if (!previous) return true; // Some browsers omit this optional value.
  const bytes = new Uint8Array(previous), expected = applicationKey(key);
  return bytes.length === expected.length && bytes.every((byte,i) => byte === expected[i]);
}
async function digestText(text: string) {
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,"0")).join("");
}
async function fingerprint(sub: PushSubscription) {
  const {endpoint,expirationTime,keys} = sub.toJSON();
  const normalized = {endpoint,expirationTime:expirationTime ?? null, keys:{p256dh:keys?.p256dh,auth:keys?.auth}};
  return digestText(JSON.stringify(normalized));
}
function problem(error: unknown) {
  return error instanceof Error && error.name === "Error" ? error.message : "Notiserna kunde inte uppdateras. Kontrollera anslutningen och försök igen.";
}
export async function checkNotifications() {
  if (checking || snapshot.busy) return;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && navigator.standalone === true);
  if (ios && !standalone) { publish({status:"install"}); return; }
  if (!isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    publish({status:"unsupported"}); return;
  }
  checking = true;
  if (snapshot.status === "failed") publish({status:"loading",error:""});
  const generation = ++revision;
  try {
    const next = await request<Config>();
    if (revision !== generation) return;
    config = next;
    let status: Status = "ready";
    if (!next.publicKey) status = "unavailable";
    else if (Notification.permission === "denied") status = "denied";
    else if (next.enabled && Notification.permission === "granted") {
      const registration = await bounded(navigator.serviceWorker.getRegistration("/"));
      const sub = registration && await bounded(registration.pushManager.getSubscription());
      if (sub && (sub.expirationTime === null || sub.expirationTime > Date.now()) && matchesKey(sub,next.publicKey)) {
        const currentFingerprint = await fingerprint(sub);
        if (next.fingerprint !== currentFingerprint) {
          if (revision !== generation) return;
          // Recover a browser-rotated subscription only if the previous opt-in still exists.
          await request({op:"rotate",previousId:next.subscriptionId,subscription:sub.toJSON()});
          next.fingerprint = currentFingerprint;
          next.subscriptionId = await digestText(sub.endpoint);
        }
        status = "enabled";
      }
    }
    if (revision === generation) publish({status,serverEnabled:next.enabled,error:""});
  } catch (error) {
    if (revision === generation) publish({status:"failed", serverEnabled:config?.enabled ?? snapshot.serverEnabled, error:problem(error)});
  } finally { if (revision === generation) { checking = false; flushRefresh(); } }
}
const refreshVisible = () => { if (!document.hidden) void checkNotifications(); };
export function observeNotifications(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    if ("BroadcastChannel" in window) {
      try {
        channel = new BroadcastChannel("voltura-ord-notifications");
        channel.onmessage = () => {
          if (checking || snapshot.busy) refreshPending = true;
          else refreshVisible();
        };
      } catch { /* Focus and visibility events still synchronize restricted contexts. */ }
    }
    document.addEventListener("visibilitychange",refreshVisible);
    window.addEventListener("online",refreshVisible);
    window.addEventListener("focus",refreshVisible);
    void checkNotifications();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange",refreshVisible);
      window.removeEventListener("online",refreshVisible);
      window.removeEventListener("focus",refreshVisible);
      channel?.close(); channel = undefined; refreshPending = false;
      if (!snapshot.busy) { revision++; checking = false; config = undefined; snapshot = initial; }
    }
  };
}
export async function enableNotifications() {
  const key = config?.publicKey;
  if (!key || snapshot.busy) return;
  revision++; checking = false;
  publish({busy:true,error:""});
  try {
    // Request immediately during the tap. iOS requires a direct user gesture.
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") {
      publish({status:permission === "denied" ? "denied" : "ready",error:permission === "default" ? "Du kan aktivera notiser när du vill." : ""});
      return;
    }
    await bounded(navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"}));
    const registration = await bounded(navigator.serviceWorker.ready);
    let sub = await bounded(registration.pushManager.getSubscription());
    if (sub && (!config?.enabled || !matchesKey(sub,key) || (sub.expirationTime !== null && sub.expirationTime <= Date.now()))) {
      if (!await bounded(sub.unsubscribe())) throw new Error("Den gamla prenumerationen kunde inte tas bort. Försök igen.");
      sub = null;
    }
    sub ??= await bounded(registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:applicationKey(key)}));
    await request({op:"subscribe",subscription:sub.toJSON()});
    if (config) { config.enabled = true; config.subscriptionId = await digestText(sub.endpoint); }
    publish({status:"enabled",serverEnabled:true});
    channel?.postMessage("changed");
  } catch (error) {
    if (Notification.permission === "denied") publish({status:"denied"});
    else publish({error:problem(error)});
  } finally { publish({busy:false}); flushRefresh(); }
}
export async function disableNotifications() {
  if (snapshot.busy) return;
  revision++; checking = false;
  publish({busy:true,error:""});
  const previousId = config?.subscriptionId;
  try {
    await request({op:"disable"});
    if (config) config.enabled = false;
    publish({status:!config?.publicKey ? "unavailable" : Notification.permission === "denied" ? "denied" : "ready",serverEnabled:false});
    channel?.postMessage("changed");
    try {
      const registration = await bounded(navigator.serviceWorker.getRegistration("/"));
      const sub = registration && await bounded(registration.pushManager.getSubscription());
      if (sub && previousId === await digestText(sub.endpoint) && !await bounded(sub.unsubscribe())) throw new Error();
    } catch { publish({error:"Notiser är avstängda i spelet. Webbläsaren kunde inte rensa sin prenumeration."}); }
  } catch (error) { publish({error:problem(error)}); }
  finally { publish({busy:false}); flushRefresh(); }
}
