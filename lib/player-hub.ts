import { z } from "zod";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { db, hash, json, body, sameOrigin, rowFor, authenticate, nameSchema, HttpError } from "./server";
import { device, cookieToken, secret, DEVICE_COOKIE, RESUME_COOKIE, setCookie } from "./player-session";
import { GameError, randomInt, type Game } from "./game";

const seatSchema=z.union([z.literal(0),z.literal(1)]).optional();
const codeSchema=z.string().regex(/^\d{4,8}$/);
const requestLifetime=1800;
const nowSeconds=()=>Math.floor(Date.now()/1000);
type Connection={id:string;owner:string;requester:string;device_id:string;name:string;status:string;created:number};
function parseCode(input:unknown){
  const result=codeSchema.safeParse(input);
  if(!result.success)throw new GameError("Ange en spelkod med fyra till åtta siffror.");
  return result.data;
}
async function exportToken(key:CryptoKey,kind:"play"|"invite",scope:string){
  const signature=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode("Voltura Ord/"+kind+"/"+scope));
  return Array.from(new Uint8Array(signature),v=>v.toString(16).padStart(2,"0")).join("");
}
async function nativeUser(request:Request){
  // Only the hosted Sites gateway supplies trusted identity. Local headers are untrusted.
  const url=new URL(request.url);
  return url.protocol==="https:" && ["ord.voltura.se","voltura-ord.volturaab.chatgpt.site"].includes(url.hostname)?getChatGPTUser():null;
}
async function rate(request:Request,scope:string,max=12){
  const now=nowSeconds(),windowStart=now-now%600;
  const id=await hash(`${scope}:${request.headers.get("cf-connecting-ip") || "local"}:${windowStart}`);
  const result=await db().prepare("INSERT INTO ord_limits(id,count,expires) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count")
    .bind(id,windowStart+600).first<{count:number}>();
  if(!result)throw new Error("Missing quota");
  if(result.count>max)throw new HttpError("Vänta en liten stund innan du försöker igen.",429,windowStart+600-now);
  if(result.count===1)await db().prepare("DELETE FROM ord_limits WHERE expires<=?").bind(now).run();
}

// Before code routes existed, the unique ord_players.code column was the invitation registry.
function restorePlayerCode(playerId:string){
  return db().prepare("INSERT OR IGNORE INTO ord_code_routes(code,player_id) SELECT code,id FROM ord_players WHERE id=? AND code IS NOT NULL").bind(playerId);
}
function restoreRequestedCode(code:string){
  return db().prepare("INSERT OR IGNORE INTO ord_code_routes(code,player_id) SELECT code,id FROM ord_players WHERE code=?").bind(code);
}

async function initialize(request:Request,linkAccount:boolean){
  const [d,user]=await Promise.all([device(request),nativeUser(request)]);
  const response=json({ready:true});
  if(!d){
    await rate(request,"device",60);
    const freshToken=secret(),deviceId=await hash(freshToken),playerId=crypto.randomUUID();
    // Check and claim the account inside one transaction, including concurrent first sign-ins.
    if(user)await db().batch([
      db().prepare("INSERT INTO ord_players(id) SELECT ? WHERE NOT EXISTS(SELECT 1 FROM ord_accounts WHERE id=?)").bind(playerId,user.userId),
      db().prepare("INSERT OR IGNORE INTO ord_accounts(id,player_id) VALUES (?,?)").bind(user.userId,playerId),
      db().prepare("INSERT INTO ord_devices(id,player_id) SELECT ?,player_id FROM ord_accounts WHERE id=?").bind(deviceId,user.userId),
    ]);
    else await db().batch([
      db().prepare("INSERT INTO ord_players(id) VALUES (?)").bind(playerId),
      db().prepare("INSERT INTO ord_devices(id,player_id) VALUES (?,?)").bind(deviceId,playerId),
    ]);
    setCookie(response,request,DEVICE_COOKIE,freshToken);
    return response;
  }
  if(!user)return response;
  let account=await db().prepare("SELECT player_id FROM ord_accounts WHERE id=?").bind(user.userId).first<{player_id:string}>();
  if(account?.player_id===d.player_id)return response;
  if(!account){
    // When the device belonged to a different account, start the new account with an empty profile.
    const emptyId=crypto.randomUUID();
    await db().batch([
      db().prepare(`INSERT INTO ord_players(id) SELECT ?
        WHERE EXISTS(SELECT 1 FROM ord_accounts WHERE player_id=?) AND NOT EXISTS(SELECT 1 FROM ord_accounts WHERE id=?)`).bind(emptyId,d.player_id,user.userId),
      db().prepare(`INSERT OR IGNORE INTO ord_accounts(id,player_id) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM ord_players WHERE id=?) THEN ? ELSE ? END`)
        .bind(user.userId,emptyId,emptyId,d.player_id),
    ]);
    account=await db().prepare("SELECT player_id FROM ord_accounts WHERE id=?").bind(user.userId).first<{player_id:string}>();
    if(!account)throw new Error("Missing account");
    if(account.player_id===d.player_id)return response;
  }
  const previous=await db().prepare("SELECT id FROM ord_accounts WHERE player_id=? LIMIT 1").bind(d.player_id).first();
  const target=account.player_id;
  if(linkAccount && !previous){
    // Repeat the unclaimed check in the transaction in case another device just claimed the profile.
    const unclaimed="NOT EXISTS(SELECT 1 FROM ord_accounts WHERE player_id=?)";
    await db().batch([
      db().prepare(`INSERT OR IGNORE INTO ord_seats(player_id,seat_hash) SELECT ?,seat_hash FROM ord_seats WHERE player_id=? AND ${unclaimed}`).bind(target,d.player_id,d.player_id),
      restorePlayerCode(target),
      restorePlayerCode(d.player_id),
      db().prepare(`UPDATE ord_code_routes SET player_id=? WHERE player_id=? AND ${unclaimed}`).bind(target,d.player_id,d.player_id),
      db().prepare(`UPDATE ord_connections SET owner=? WHERE owner=? AND ${unclaimed}`).bind(target,d.player_id,d.player_id),
      db().prepare(`UPDATE ord_connections SET requester=? WHERE requester=? AND ${unclaimed}`).bind(target,d.player_id,d.player_id),
      db().prepare("UPDATE ord_connections SET status='rejected' WHERE requester=? AND owner=? AND status='pending'").bind(target,target),
      db().prepare(`UPDATE ord_devices SET player_id=? WHERE player_id=? AND ${unclaimed}`).bind(target,d.player_id,d.player_id),
      db().prepare(`DELETE FROM ord_seats WHERE player_id=? AND ${unclaimed}`).bind(d.player_id,d.player_id),
      db().prepare(`DELETE FROM ord_players WHERE id=? AND ${unclaimed}`).bind(d.player_id,d.player_id),
      db().prepare("UPDATE OR IGNORE ord_players SET code=(SELECT code FROM ord_code_routes WHERE player_id=? ORDER BY rowid LIMIT 1) WHERE id=? AND code IS NULL").bind(target,target),
    ]);
  }
  const moved=await db().batch([
    db().prepare("UPDATE ord_connections SET status='rejected' WHERE device_id=? AND requester<>? AND status='pending'").bind(d.id,target),
    db().prepare("UPDATE ord_devices SET player_id=? WHERE id=? AND player_id=?").bind(target,d.id,d.player_id),
    db().prepare("SELECT id FROM ord_accounts WHERE player_id=? LIMIT 1").bind(d.player_id),
  ]);
  if(!moved[2].results.length)return response;
  const switched=json({ready:true,resetLocal:true});
  setCookie(switched,request,RESUME_COOKIE,"",0);
  return switched;
}

// A merged profile can own aliases. Preserve its chosen code while accepting every historical route.
const ownCodeQuery=`SELECT COALESCE(
  CASE WHEN NOT EXISTS(SELECT 1 FROM ord_code_routes r WHERE r.code=p.code AND r.player_id<>p.id) THEN p.code END,
  (SELECT code FROM ord_code_routes WHERE player_id=p.id ORDER BY rowid LIMIT 1)
) AS code FROM ord_players p WHERE p.id=?`;
type MatchSummary={id:string;me:number;host:string;guest:string;status:Game["status"];turn:number};
export async function hubRead(request:Request){
  sameOrigin(request);
  const d=await device(request);
  if(!d)return json({matches:[],incoming:[],outgoing:null,code:null,ownsCode:false,signedIn:false});
  const cutoff=nowSeconds()-requestLifetime;
  const [results,user]=await Promise.all([db().batch([
    db().prepare(`SELECT code,1 AS owned FROM (${ownCodeQuery}) WHERE code IS NOT NULL
      UNION ALL SELECT code,0 AS owned FROM (
        SELECT COALESCE(c.code,p.code) AS code FROM ord_connections x
        LEFT JOIN ord_code_routes c ON c.player_id=x.owner AND (x.route_code IS NULL OR c.code=x.route_code)
        LEFT JOIN ord_players p ON p.id=x.owner AND (x.route_code IS NULL OR p.code=x.route_code)
          AND NOT EXISTS(SELECT 1 FROM ord_code_routes r WHERE r.code=p.code AND r.player_id<>p.id)
        WHERE x.requester=? AND x.status='approved' AND (c.code IS NOT NULL OR p.code IS NOT NULL)
        ORDER BY x.created DESC,x.rowid DESC,c.rowid LIMIT 1
      ) ORDER BY owned DESC LIMIT 1`).bind(d.player_id,d.player_id),
    db().prepare(`SELECT g.id,CASE WHEN s.seat_hash=g.player0 THEN 0 ELSE 1 END me,
        json_extract(g.state,'$.players[0]') host,json_extract(g.state,'$.players[1]') guest,
        json_extract(g.state,'$.status') status,json_extract(g.state,'$.turn') turn
      FROM ord_seats s CROSS JOIN games g ON (g.player0=s.seat_hash OR g.player1=s.seat_hash)
      WHERE s.player_id=? AND json_extract(g.state,'$.rematchId') IS NULL
      ORDER BY g.updated_at DESC,g.id,me LIMIT 30`).bind(d.player_id),
    db().prepare("SELECT id,name FROM ord_connections WHERE owner=? AND status='pending' AND created>? ORDER BY created DESC,rowid DESC LIMIT 10").bind(d.player_id,cutoff),
    db().prepare("SELECT id,status FROM ord_connections WHERE device_id=? AND created>? AND (requester=? OR owner=?) ORDER BY created DESC,rowid DESC LIMIT 1")
      .bind(d.id,cutoff,d.player_id,d.player_id),
  ]),nativeUser(request)]);
  const code=results[0].results[0] as {code:string;owned:number}|undefined;
  const matches=(results[1].results as unknown as MatchSummary[]).map(({id,me,host,guest,status,turn})=>({
    id,me,token:"",name:me===0?host:guest,opponent:me===0?guest:host,status,myTurn:status==="playing" && turn===me,
  }));
  return json({matches,incoming:results[2].results,outgoing:results[3].results[0] || null,code:code?.code || null,ownsCode:!!code?.owned,signedIn:!!user});
}

async function importMatches(matches:unknown,playerId:string){
  const list=z.array(z.object({id:z.string().uuid(),token:z.string().regex(/^[a-f0-9]{64}$/)})).max(30).parse(matches);
  if(list.length){
    const inputs=await Promise.all(list.map(async m=>[m.id,await hash(m.token)]));
    await db().prepare(`WITH input(id,proof) AS (VALUES ${inputs.map(()=>"(?,?)").join(",")}), verified(seat) AS (
      SELECT CASE
        WHEN g.player0=i.proof OR substr(g.player0,-65)=':'||i.proof OR g.player0=l.seat_hash THEN g.player0
        WHEN g.player1=i.proof OR substr(g.player1,-65)=':'||i.proof OR g.player1=l.seat_hash THEN g.player1
      END FROM input i JOIN games g ON g.id=i.id LEFT JOIN ord_links l ON l.id=i.proof AND l.kind='play'
    ) INSERT OR IGNORE INTO ord_seats(player_id,seat_hash) SELECT ?,seat FROM verified WHERE seat IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM ord_seats s JOIN ord_accounts a ON a.player_id=s.player_id WHERE s.seat_hash=seat AND s.player_id<>?
    )`).bind(...inputs.flat(),playerId,playerId).run();
  }
  return json({saved:true});
}
export async function hubUpdate(request:Request){
  const input=await body(request);
  if(input.op==="init")return initialize(request,input.linkAccount===true);
  const d=await device(request);
  if(input.op==="logout"){
    if(d)await db().batch([
      db().prepare("DELETE FROM ord_push_deliveries WHERE subscription_id IN (SELECT id FROM ord_push_subscriptions WHERE device_id=?)").bind(d.id),
      db().prepare("DELETE FROM ord_push_subscriptions WHERE device_id=?").bind(d.id),
      db().prepare("DELETE FROM ord_connections WHERE device_id=? AND status='pending'").bind(d.id),
      db().prepare("DELETE FROM ord_devices WHERE id=?").bind(d.id),
    ]);
    const response=json({done:true});
    for(const name of [DEVICE_COOKIE,RESUME_COOKIE])setCookie(response,request,name,"",0);
    return response;
  }
  if(!d)return json({error:"Ladda om sidan och försök igen."},401);
  if(input.op==="import")return importMatches(input.matches,d.player_id);
  if(input.op==="code"){
    const code=parseCode(input.code);
    const owned=()=>db().prepare(ownCodeQuery).bind(d.player_id).first<{code:string|null}>();
    const current=await owned();
    if(current?.code)return json(current);
    await rate(request,"choose-code");
    await db().batch([
      restoreRequestedCode(code),
      restorePlayerCode(d.player_id),
      db().prepare(`INSERT OR IGNORE INTO ord_code_routes(code,player_id) SELECT ?,?
        WHERE NOT EXISTS(SELECT 1 FROM ord_code_routes WHERE player_id=?)`).bind(code,d.player_id,d.player_id),
      db().prepare(`UPDATE OR IGNORE ord_players SET code=? WHERE id=? AND code IS NULL
        AND EXISTS(SELECT 1 FROM ord_code_routes WHERE code=? AND player_id=?)`).bind(code,d.player_id,code,d.player_id),
    ]);
    const chosen=await owned();
    if(!chosen?.code)throw new GameError("Den koden är upptagen. Välj några andra siffror.");
    return json(chosen);
  }
  if(input.op==="connect"){
    const code=parseCode(input.code),name=nameSchema.parse(input.name);
    await rate(request,"connect");
    const [,resolved]=await db().batch([
      restoreRequestedCode(code),
      db().prepare("SELECT player_id id FROM ord_code_routes WHERE code=?").bind(code),
    ]);
    const target=resolved.results[0] as {id:string}|undefined;
    if(!target || target.id===d.player_id)throw new GameError("Kontrollera koden med den du ska spela med.");
    const id=crypto.randomUUID(),now=nowSeconds(),cutoff=now-requestLifetime;
    // Keep at most one live outgoing request per device. A full inbox leaves the old request intact.
    const batch=await db().batch([
      db().prepare("DELETE FROM ord_connections WHERE status IN ('pending','rejected') AND created<=?").bind(cutoff),
      db().prepare(`INSERT INTO ord_connections(id,owner,requester,device_id,name,status,created,route_code)
        SELECT ?,?,?,?,?,'pending',?,?
        WHERE EXISTS(SELECT 1 FROM ord_devices WHERE id=? AND player_id=?)
          AND EXISTS(SELECT 1 FROM ord_code_routes WHERE code=? AND player_id=?)
          AND NOT EXISTS(SELECT 1 FROM ord_connections WHERE device_id=? AND owner=? AND status='pending')
          AND (SELECT count(*) FROM ord_connections WHERE owner=? AND status='pending')<10`)
        .bind(id,target.id,d.player_id,d.id,name,now,code,d.id,d.player_id,code,target.id,d.id,target.id,target.id),
      db().prepare(`UPDATE ord_connections SET status='rejected' WHERE device_id=? AND owner<>? AND status='pending'
        AND EXISTS(SELECT 1 FROM ord_connections WHERE id=?)`).bind(d.id,target.id,id),
      db().prepare("SELECT id FROM ord_connections WHERE device_id=? AND owner=? AND status='pending' ORDER BY rowid DESC LIMIT 1").bind(d.id,target.id),
    ]);
    const matched=batch[3].results[0] as {id:string}|undefined;
    if(!matched)throw new GameError("Be din medspelare öppna appen och godkänna anslutningen först.");
    return json({requested:true,id:matched.id});
  }
  if(input.op==="approve" || input.op==="reject"){
    const id=z.string().uuid().parse(input.id);
    const connection=await db().prepare("SELECT * FROM ord_connections WHERE id=? AND owner=?").bind(id,d.player_id).first<Connection>();
    if(!connection)return json({error:"Anslutningen hittades inte."},404);
    const desired=input.op==="reject"?"rejected":"approved";
    if(connection.status===desired)return json({done:true});
    if(connection.status!=="pending")throw new HttpError("Förfrågan har redan besvarats.",409);
    const cutoff=nowSeconds()-requestLifetime;
    if(connection.created<=cutoff)throw new GameError("Be din medspelare ange samma kod igen.");
    // Test owner, time and device ownership again inside the database transaction.
    const live=`EXISTS(SELECT 1 FROM ord_connections c JOIN ord_devices r ON r.id=c.device_id AND r.player_id=c.requester
      WHERE c.id=? AND c.owner=? AND c.status='pending' AND c.created>?)`;
    const params=[id,d.player_id,cutoff];
    let changed:number;
    if(input.op==="reject"){
      const result=await db().prepare(`UPDATE ord_connections SET status='rejected' WHERE id=? AND ${live}`).bind(id,...params).run();
      changed=result.meta.changes;
    }else if(input.kind==="device"){
      const results=await db().batch([
        db().prepare(`UPDATE ord_connections SET status='approved' WHERE id=? AND ${live}`).bind(id,...params),
        db().prepare("UPDATE ord_devices SET player_id=? WHERE id=? AND player_id=? AND changes()=1").bind(d.player_id,connection.device_id,connection.requester),
      ]);
      changed=results[0].meta.changes;
    }else if(input.kind==="partner"){
      const gameId=z.string().uuid().parse(input.gameId),row=await rowFor(gameId),me=row?await authenticate(request,row,seatSchema.parse(input.me)):-1;
      if(!row || me<0 || !row.player1)throw new GameError("Välj er gemensamma match.");
      const seat=me===0?row.player1:row.player0;
      const results=await db().batch([
        db().prepare(`INSERT OR IGNORE INTO ord_seats(player_id,seat_hash) SELECT ?,? WHERE ${live}`).bind(connection.requester,seat,...params),
        db().prepare(`UPDATE ord_connections SET status='approved' WHERE id=? AND ${live}`).bind(id,...params),
      ]);
      changed=results[1].meta.changes;
    }else if(input.kind==="opponent"){
      const gameId=z.string().uuid().parse(input.gameId),row=await rowFor(gameId);
      if(!row || await authenticate(request,row)!==0)throw new GameError("Välj en match du har skapat.");
      const game:Game=JSON.parse(row.state);
      if(game.status!=="waiting" || row.player1)throw new GameError("Den matchen har redan två spelare.");
      const p1=await hash(secret());game.players[1]=connection.name;game.status="playing";game.turn=randomInt(2);game.version++;
      const results=await db().batch([
        db().prepare(`UPDATE games SET player1=?,state=?,version=?,updated_at=? WHERE id=? AND version=? AND player1 IS NULL AND ${live}`)
          .bind(p1,JSON.stringify(game),game.version,new Date().toISOString(),gameId,row.version,...params),
        db().prepare("INSERT OR IGNORE INTO ord_seats(player_id,seat_hash) SELECT ?,player1 FROM games WHERE id=? AND player1=?").bind(connection.requester,gameId,p1),
        db().prepare("UPDATE ord_connections SET status='approved' WHERE id=? AND status='pending' AND EXISTS(SELECT 1 FROM games WHERE id=? AND player1=?)").bind(id,gameId,p1),
      ]);
      changed=results[2].meta.changes;
    }else throw new GameError("Välj hur enheten ska anslutas.");
    if(!changed){
      const current=await db().prepare("SELECT status FROM ord_connections WHERE id=? AND owner=?").bind(id,d.player_id).first<{status:string}>();
      if(current?.status!==desired)throw new HttpError("Förfrågan ändrades. Uppdatera och försök igen.",409);
    }
    return json({done:true});
  }
  if(input.op==="link"){
    const id=z.string().uuid().parse(input.id),row=await rowFor(id),me=row?await authenticate(request,row,seatSchema.parse(input.me)):-1;
    if(!row || me<0)return json({error:"Du har inte tillgång till matchen."},403);
    const seat=me===0?row.player0:row.player1!;
    // Reopening the share sheet on this device returns the same capability for the same seat.
    const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(cookieToken(request)!),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const token=await exportToken(key,"play",seat),invite=me===0 && row.player1===null?await exportToken(key,"invite",id):undefined;
    const statements=[db().prepare("INSERT OR IGNORE INTO ord_links(id,seat_hash,kind,game_id) VALUES (?,?,'play',?)").bind(await hash(token),seat,id)];
    if(invite)statements.push(db().prepare("INSERT OR IGNORE INTO ord_links(id,seat_hash,kind,game_id) VALUES (?,?,'invite',?)").bind(await hash(invite),seat,id));
    await db().batch(statements);return json({token,invite});
  }
  throw new GameError("Okänd förfrågan.");
}
