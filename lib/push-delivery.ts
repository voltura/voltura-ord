import { buildPushPayload, type PushSubscription, type VapidKeys } from "@block65/webcrypto-web-push";
import { z } from "zod";
import type { Game, Move } from "./game.ts";

const DAY = 86400;
const CONCURRENT_SENDS = 4;
const RECEIPT_BATCH = 64;
export function isPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    return url.href === value && url.protocol === "https:" && !url.username && !url.password &&
      !url.port && !value.includes("#") && (url.pathname !== "/" || !!url.search) && (
        url.hostname === "fcm.googleapis.com" || url.hostname === "updates.push.services.mozilla.com" ||
        url.hostname.endsWith(".push.apple.com") || url.hostname.endsWith(".notify.windows.com")
      );
  } catch { return false; }
}

function keyBytes(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
}
export const subscriptionSchema = z.object({
  endpoint: z.string().max(2048).refine(isPushEndpoint),
  expirationTime: z.number().finite().nonnegative().nullable().optional().default(null),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/).refine(key => {
      try { return keyBytes(key)[0] === 4; } catch { return false; }
    }),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});
export async function usableSubscription(sub: PushSubscription) {
  if (sub.expirationTime !== null && sub.expirationTime <= Date.now()) return false;
  try {
    await crypto.subtle.importKey("raw", keyBytes(sub.keys.p256dh), { name:"ECDH", namedCurve:"P-256" }, false, []);
    return true;
  } catch { return false; }
}
export function notificationFor(game: Game, move: Move) {
  return {
    title: "Voltura Ord",
    body: `${game.players[move.player]} har spelat ${move.words.map(w => w.text).join(" + ")} – ${game.status === "finished" ? "matchen är klar!" : "din tur!"}`,
    url: `/#game=${game.id}`, tag: `ord-${game.id}`, eventId: move.id, timestamp:Date.parse(move.at),
  };
}

async function pushResponse(sub: PushSubscription, data: ReturnType<typeof notificationFor>, vapid: VapidKeys, transport: typeof fetch, ttl: number) {
  if (!isPushEndpoint(sub.endpoint)) throw new Error("Invalid push endpoint");
  const topic = data.tag.slice(4).replace(/-/g,"");
  const payload = await buildPushPayload({ data, options:{ttl, urgency:"normal", topic} }, sub, vapid);
  const response = await transport(sub.endpoint, {...payload, redirect:"error", signal:AbortSignal.timeout(8000)});
  // An accepted push stays accepted even if discarding the provider's body fails.
  await response.body?.cancel().catch(() => {});
  return response;
}
export async function sendPush(sub: PushSubscription, data: ReturnType<typeof notificationFor>, vapid: VapidKeys, transport: typeof fetch = fetch) {
  return (await pushResponse(sub, data, vapid, transport, DAY)).status;
}

type StoredSubscription = {id:string; subscription:string};
const recipients = `FROM ord_push_subscriptions p JOIN ord_devices d ON d.id=p.device_id
  JOIN ord_seats s ON s.player_id=d.player_id
  WHERE s.seat_hash=? AND NOT EXISTS (SELECT 1 FROM ord_seats own WHERE own.player_id=d.player_id AND own.seat_hash=?)`;

async function forget(database: D1Database, row: StoredSubscription) {
  // A refresh may have updated the keys while the old request was in flight.
  await database.batch([
    database.prepare(`DELETE FROM ord_push_deliveries WHERE subscription_id=? AND EXISTS
      (SELECT 1 FROM ord_push_subscriptions WHERE id=? AND subscription=?)`).bind(row.id,row.id,row.subscription),
    database.prepare("DELETE FROM ord_push_subscriptions WHERE id=? AND subscription=?").bind(row.id,row.subscription),
  ]);
}
function retryDelay(response: Response) {
  if (response.status !== 408 && response.status !== 429 && response.status < 500) return null;
  const header = response.headers.get("Retry-After");
  if (!header) return 250;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  if (!Number.isFinite(delay)) return 250;
  return delay > 1500 ? null : Math.max(0, delay);
}

export async function deliverWord(database: D1Database, game: Game, move: Move, recipientSeat: string, actorSeat: string, vapid: VapidKeys, transport: typeof fetch = fetch) {
  const ttl = Math.min(DAY, Math.ceil((Date.parse(move.at) - Date.now())/1000) + DAY);
  if (move.kind !== "play" || !Number.isFinite(ttl) || ttl <= 0) return;
  const eventId = `${game.id}:${move.id}`;
  const [rows] = await Promise.all([
    database.prepare(`SELECT p.id,p.subscription ${recipients} AND NOT EXISTS
      (SELECT 1 FROM ord_push_deliveries h WHERE h.event_id=? AND h.subscription_id=p.id)`)
      .bind(recipientSeat,actorSeat,eventId).all<StoredSubscription>(),
    database.batch([
      // Old receipts have no delivery time. Give each a full replay window when first seen.
      database.prepare(`UPDATE ord_push_deliveries SET created=unixepoch() WHERE rowid IN
        (SELECT rowid FROM ord_push_deliveries WHERE created=0 LIMIT ?)`).bind(RECEIPT_BATCH),
      database.prepare(`DELETE FROM ord_push_deliveries WHERE rowid IN
        (SELECT rowid FROM ord_push_deliveries WHERE created>0 AND created<unixepoch()-? ORDER BY created LIMIT ?)`)
        .bind(DAY,RECEIPT_BATCH),
    ]),
  ]);
  const data = notificationFor(game,move);
  async function deliver(row: StoredSubscription) {
    let sub: PushSubscription;
    try { sub = subscriptionSchema.parse(JSON.parse(row.subscription)); }
    catch { await forget(database,row); return; }
    if (sub.expirationTime !== null && sub.expirationTime <= Date.now()) { await forget(database,row); return; }
    const currentRecipient = `SELECT 1 ${recipients} AND p.id=? AND p.subscription=?`;
    const args = [recipientSeat,actorSeat,row.id,row.subscription];
    const claim = await database.prepare(`INSERT OR IGNORE INTO ord_push_deliveries(event_id,subscription_id,created)
      SELECT ?,?,unixepoch() WHERE EXISTS (${currentRecipient})`).bind(eventId,row.id,...args).run();
    if (claim.meta.changes !== 1) return;
    for (let attempt=0; attempt<2; attempt++) {
      let response: Response | undefined;
      try { response = await pushResponse(sub,data,vapid,transport,ttl); }
      catch {
        // Encryption already validates recipient keys on successful sends. Only diagnose failures here.
        if (!await usableSubscription(sub)) { await forget(database,row); return; }
      }
      if (response?.ok) return;
      if (response?.status === 404 || response?.status === 410) { await forget(database,row); break; }
      const delay = response ? retryDelay(response) : 250;
      if (attempt || delay === null) break;
      await new Promise(resolve => setTimeout(resolve,delay));
      if (!await database.prepare(currentRecipient).bind(...args).first()) break;
    }
    await database.prepare("DELETE FROM ord_push_deliveries WHERE event_id=? AND subscription_id=?").bind(eventId,row.id).run();
  }
  // Limit simultaneous encryption jobs and provider connections on large device lists.
  const queue = rows.results.values();
  await Promise.all(Array.from({length:Math.min(CONCURRENT_SENDS,rows.results.length)}, async () => {
    for (const row of queue) {
      try { await deliver(row); } catch { console.warn("Word notification delivery failed"); }
    }
  }));
}
