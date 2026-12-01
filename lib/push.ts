import { after } from "next/server";
import { body, db, hash, json, sameOrigin } from "./server";
import { device } from "./player-session";
import { deliverWord, subscriptionSchema, usableSubscription } from "./push-delivery";
import type { Game, Move } from "./game";

function keys() {
  const publicKey = process.env.ORD_PUSH_PUBLIC_KEY?.trim(), privateKey = process.env.ORD_PUSH_PRIVATE_KEY?.trim();
  return publicKey && /^B[A-Za-z0-9_-]{86}$/.test(publicKey) && privateKey && /^[A-Za-z0-9_-]{43}$/.test(privateKey)
    ? {publicKey, privateKey, subject:"https://ord.voltura.se"} : null;
}
export async function pushRead(request: Request) {
  sameOrigin(request);
  const d = await device(request);
  if (!d) return json({error:"Ladda om spelet och försök igen."},401);
  const existing = await db().prepare("SELECT id,subscription FROM ord_push_subscriptions WHERE device_id=? AND origin=? LIMIT 1")
    .bind(d.id,new URL(request.url).origin).first<{id:string;subscription:string}>();
  return json({publicKey:keys()?.publicKey ?? null, enabled:!!existing, subscriptionId:existing?.id ?? null,
    fingerprint:existing ? await hash(existing.subscription) : null});
}

export async function pushUpdate(request: Request) {
  const input = await body(request), d = await device(request);
  if (!d) return json({error:"Ladda om spelet och försök igen."},401);
  const origin = new URL(request.url).origin, database = db();
  if (input.op === "disable") {
    await database.batch([
      database.prepare("DELETE FROM ord_push_deliveries WHERE subscription_id IN (SELECT id FROM ord_push_subscriptions WHERE device_id=? AND origin=?)").bind(d.id,origin),
      database.prepare("DELETE FROM ord_push_subscriptions WHERE device_id=? AND origin=?").bind(d.id,origin),
    ]);
    return json({enabled:false});
  }
  if (input.op !== "subscribe" && input.op !== "rotate") return json({error:"Okänd förfrågan."},400);
  if (!keys()) return json({error:"Notiser är inte tillgängliga ännu. Försök igen senare."},503);
  const parsed = subscriptionSchema.safeParse(input.subscription);
  if (!parsed.success || !await usableSubscription(parsed.data)) return json({error:"Prenumerationen är ogiltig eller har gått ut. Aktivera notiser igen."},400);
  const subscription = parsed.data, id = await hash(subscription.endpoint);
  const previous = input.op === "rotate" ? input.previousId : null;
  if (input.op === "rotate" && (typeof previous !== "string" || !/^[a-f0-9]{64}$/.test(previous))) return json({error:"Prenumerationen kunde inte förnyas."},400);
  // Only discard the previous endpoint if the replacement was saved by this device.
  const owned = "EXISTS (SELECT 1 FROM ord_push_subscriptions WHERE id=? AND device_id=? AND origin=?)";
  const old = `SELECT id FROM ord_push_subscriptions WHERE device_id=? AND origin=? AND id<>? AND ${owned}`;
  const args = [d.id,origin,id,id,d.id,origin];
  const saved = await database.batch([
    database.prepare(`INSERT INTO ord_push_subscriptions(id,device_id,origin,subscription)
      SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM ord_devices WHERE id=?) AND (? IS NULL OR ${owned})
      ON CONFLICT(id) DO UPDATE SET subscription=excluded.subscription WHERE device_id=excluded.device_id AND origin=excluded.origin`)
      .bind(id,d.id,origin,JSON.stringify(subscription),d.id,previous,previous,d.id,origin),
    database.prepare(`DELETE FROM ord_push_deliveries WHERE subscription_id IN (${old})`).bind(...args),
    database.prepare(`DELETE FROM ord_push_subscriptions WHERE id IN (${old})`).bind(...args),
  ]);
  if (saved[0].meta.changes !== 1) return json({error:"Prenumerationen har ändrats. Öppna notisinställningarna igen."},409);
  return json({enabled:true});
}
export function queueWordNotification(game: Game, move: Move, recipientSeat: string|null, actorSeat: string) {
  const vapid = keys();
  if (!vapid || !recipientSeat || move.kind !== "play") return;
  try {
    after(async () => { try { await deliverWord(db(),game,move,recipientSeat,actorSeat,vapid); } catch { console.warn("Word notification unavailable"); } });
  } catch { console.warn("Word notification could not be scheduled"); }
}
