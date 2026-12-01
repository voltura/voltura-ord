import { db, hash, sameOrigin, type Row } from "./server";

export const DEVICE_COOKIE="voltura-ord-device";
export const RESUME_COOKIE="voltura-ord-resume";
export function cookieValue(request:Request,name:string) {
  const prefix=name+"=";
  return request.headers.get("cookie")?.split(";").map(c=>c.trim()).find(c=>c.startsWith(prefix))?.slice(prefix.length);
}
export function cookieToken(request:Request){
  const value=cookieValue(request,DEVICE_COOKIE);
  return value && /^[a-f0-9]{64}$/.test(value)?value:null;
}
export function setCookie(response:Response,request:Request,name:string,value:string,maxAge=31536000){
  response.headers.append("Set-Cookie",name+"="+value+"; Path=/; Max-Age="+maxAge+"; HttpOnly; SameSite=Lax"+(new URL(request.url).protocol==="https:"?"; Secure":""));
}
export function secret(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join("");}
export async function device(request:Request){
  const token=cookieToken(request);if(!token)return null;
  return db().prepare("SELECT id,player_id FROM ord_devices WHERE id=?").bind(await hash(token)).first<{id:string;player_id:string}>();
}
export async function profileSeat(request:Request,row:Pick<Row,"player0"|"player1">,requested?:0|1){
  sameOrigin(request);
  const token=cookieToken(request);if(!token)return -1;
  const seat=await db().prepare(`SELECT s.seat_hash FROM ord_devices d JOIN ord_seats s ON s.player_id=d.player_id
    WHERE d.id=? AND s.seat_hash IN (?,?) ORDER BY s.seat_hash=? DESC LIMIT 1`)
    .bind(await hash(token),requested===1?null:row.player0,requested===0?null:row.player1,row.player0).first<{seat_hash:string}>();
  return seat?.seat_hash===row.player0?0:seat?.seat_hash===row.player1?1:-1;
}
export async function addSeat(request:Request,seat:string){
  const token=cookieToken(request);
  if(token)await db().prepare("INSERT OR IGNORE INTO ord_seats(player_id,seat_hash) SELECT player_id,? FROM ord_devices WHERE id=?")
    .bind(seat,await hash(token)).run();
}

// An installed app may inherit only the private recovery cookie. Register its verified
// seat on the new anonymous device, while keeping different signed-in accounts isolated.
export async function recoverSeat(request:Request,seat:string){
  const token=cookieToken(request);
  if(!token)return true;
  const deviceId=await hash(token);
  const [,access]=await db().batch([
    db().prepare(`INSERT OR IGNORE INTO ord_seats(player_id,seat_hash)
      SELECT d.player_id,? FROM ord_devices d WHERE d.id=? AND (
        NOT EXISTS(SELECT 1 FROM ord_accounts WHERE player_id=d.player_id)
        OR NOT EXISTS(SELECT 1 FROM ord_seats s JOIN ord_accounts a ON a.player_id=s.player_id WHERE s.seat_hash=? AND s.player_id<>d.player_id)
      )`).bind(seat,deviceId,seat),
    db().prepare(`SELECT EXISTS(SELECT 1 FROM ord_seats s WHERE s.player_id=d.player_id AND s.seat_hash=?) AS allowed
      FROM ord_devices d WHERE d.id=?`).bind(seat,deviceId),
  ]);
  const row=access.results[0] as {allowed:number}|undefined;
  return !row || row.allowed===1;
}
