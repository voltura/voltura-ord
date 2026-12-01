import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH,createDecipheriv,hkdfSync,randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import { deliverWord,isPushEndpoint,notificationFor,sendPush } from '../lib/push-delivery.ts';

const vapidKey=createECDH('prime256v1');vapidKey.generateKeys();
const vapid={publicKey:vapidKey.getPublicKey().toString('base64url'),privateKey:vapidKey.getPrivateKey().toString('base64url'),subject:'https://ord.voltura.se'};
function subscription(path='test'){
 const key=createECDH('prime256v1');key.generateKeys();
 return {key,subscription:{endpoint:`https://fcm.googleapis.com/fcm/send/${path}`,expirationTime:null,keys:{p256dh:key.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}}};
}
const move={id:'move-1',player:0,kind:'play',words:[{text:'RÅT',score:9,cells:[112,113,114]}],score:9,bonus:0,cells:[112,113,114],at:new Date().toISOString()};
const game={id:'11111111-1111-4111-8111-111111111111',players:['Joakim','Berit'],turn:1,status:'playing'};
function storage(beforeReceiptMigration){
 const sql=new DatabaseSync(':memory:');
 const migrations=new URL('../drizzle/',import.meta.url);
 for(const name of readdirSync(migrations).filter(name=>name.endsWith('.sql')).sort()){
  if(name.startsWith('0004_'))beforeReceiptMigration?.(sql);
  sql.exec(readFileSync(new URL(name,migrations),'utf8'));
 }
 sql.exec("INSERT INTO ord_devices VALUES ('anna-phone','anna'),('berit-phone','berit'),('stranger-phone','stranger');INSERT INTO ord_seats VALUES ('anna','actor-seat'),('berit','recipient-seat'),('stranger','unrelated-seat');");
 const database={prepare(query){const statement={args:[],bind(...args){this.args=args;return this;},async all(){return {results:sql.prepare(query).all(...this.args)};},async first(){return sql.prepare(query).get(...this.args) ?? null;},async run(){return {meta:{changes:Number(sql.prepare(query).run(...this.args).changes)}};}};return statement;},async batch(statements){return Promise.all(statements.map(s=>s.run()));}};
 for(const id of ['anna-phone','berit-phone','stranger-phone']){
  sql.prepare('INSERT INTO ord_push_subscriptions VALUES (?,?,?,?)').run(id,id,'https://ord.voltura.se',JSON.stringify(subscription(id).subscription));
 }
 return {sql,database};
}
test('only browser push service HTTPS endpoints are allowed',()=>{
 for(const url of ['https://web.push.apple.com/Q','https://x.push.apple.com/Q','https://fcm.googleapis.com/fcm/send/Q','https://updates.push.services.mozilla.com/wpush/v2/Q','https://wns2.notify.windows.com/Q'])assert.ok(isPushEndpoint(url));
 for(const url of ['http://fcm.googleapis.com/Q','https://127.0.0.1/Q','https://fcm.googleapis.com.evil.test/Q','https://evilpush.apple.com/Q','https://user@web.push.apple.com/Q','https://web.push.apple.com:444/Q','https://web.push.apple.com/Q#fragment'])assert.equal(isPushEndpoint(url),false,url);
});
test('encrypted RFC 8291 payload decrypts on the recipient and carries no private player link',async()=>{
 const {subscription:sub,key}=subscription();let captured;
 await sendPush(sub,notificationFor(game,move),vapid,async(url,init)=>{captured=init;assert.equal(url,sub.endpoint);return new Response(null,{status:201});});
 assert.equal(captured.headers['content-encoding'],'aes128gcm');assert.equal(captured.redirect,'error');assert.ok(captured.headers.authorization.startsWith('vapid '));
 const body=Buffer.from(captured.body),salt=body.subarray(0,16),senderPublic=body.subarray(21,21+body[20]);
 const shared=key.computeSecret(senderPublic),receiverPublic=key.getPublicKey();
 const ikm=Buffer.from(hkdfSync('sha256',shared,Buffer.from(sub.keys.auth,'base64url'),Buffer.concat([Buffer.from('WebPush: info\0'),receiverPublic,senderPublic]),32));
 const cek=Buffer.from(hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16));
 const nonce=Buffer.from(hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: nonce\0'),12));
 const ciphertext=body.subarray(21+body[20]),decipher=createDecipheriv('aes-128-gcm',cek,nonce);decipher.setAuthTag(ciphertext.subarray(-16));
 const plain=Buffer.concat([decipher.update(ciphertext.subarray(0,-16)),decipher.final()]);let end=plain.length-1;while(plain[end]===0)end--;assert.equal(plain[end],2);
 const decoded=JSON.parse(plain.subarray(0,end).toString());assert.equal(decoded.body,'Joakim har spelat RÅT – din tur!');assert.equal(decoded.url,`/#game=${game.id}`);assert.ok(!JSON.stringify(decoded).includes('play='));
});
test('only the opponent receives the word, including under concurrent duplicate delivery',async()=>{
 const {sql,database}=storage();const sent=[];
 const transport=async url=>{sent.push(url);return new Response(null,{status:201});};
 await Promise.all([deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,transport),deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,transport)]);
 assert.equal(sent.length,1);assert.ok(sent[0].endsWith('/berit-phone'));
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,transport);assert.equal(sent.length,1);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM ord_push_deliveries').get().n,1);sql.close();
});
test('expired subscriptions are removed; transient failures retry and do not fail the turn',async()=>{
 const {sql,database}=storage();let sent=0;
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>{sent++;return new Response(null,{status:410});});
 assert.equal(sent,1);assert.equal(sql.prepare("SELECT count(*) AS n FROM ord_push_subscriptions WHERE device_id='berit-phone'").get().n,0);sql.close();
 const retry=storage();sent=0;
 await deliverWord(retry.database,game,move,'recipient-seat','actor-seat',vapid,async()=>new Response(null,{status:++sent===1?503:201}));assert.equal(sent,2);
 retry.sql.close();
});
test('passes, exchanges and a profile owning both seats do not generate word alerts',async()=>{
 const {sql,database}=storage();let sent=0;const transport=async()=>{sent++;return new Response(null,{status:201});};
 await deliverWord(database,game,{...move,kind:'pass'},'recipient-seat','actor-seat',vapid,transport);
 await deliverWord(database,game,{...move,kind:'exchange'},'recipient-seat','actor-seat',vapid,transport);
 sql.exec("INSERT INTO ord_seats VALUES ('berit','actor-seat')");
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,transport);assert.equal(sent,0);sql.close();
});

test('invalid, off-curve and browser-expired subscriptions are removed before any network request',async()=>{
 for(const invalid of ['{',JSON.stringify({...subscription().subscription,expirationTime:Date.now()-1}),JSON.stringify({...subscription().subscription,keys:{auth:randomBytes(16).toString('base64url'),p256dh:Buffer.concat([Buffer.from([4]),Buffer.alloc(64)]).toString('base64url')}})]){
  const {sql,database}=storage();
  sql.prepare("UPDATE ord_push_subscriptions SET subscription=? WHERE id='berit-phone'").run(invalid);
  let count=0;await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>{count++;return new Response();});
  assert.equal(count,0);assert.equal(sql.prepare("SELECT count(*) n FROM ord_push_subscriptions WHERE id='berit-phone'").get().n,0);
  sql.close();
 }
});
test('stale move replays are silent and old delivery receipts expire',async()=>{
 const {sql,database}=storage();
 sql.exec("INSERT INTO ord_push_deliveries VALUES ('old','berit-phone',unixepoch()-86401)");
 let count=0;const transport=async()=>{count++;return new Response();};
 await deliverWord(database,game,{...move,at:new Date(Date.now()-86401000).toISOString()},'recipient-seat','actor-seat',vapid,transport);
 assert.equal(count,0);
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,transport);
 assert.equal(sql.prepare("SELECT count(*) n FROM ord_push_deliveries WHERE event_id='old'").get().n,0);assert.equal(count,1);
 sql.close();
});
test('upgraded delivery receipts keep blocking replays during bounded adoption and expiry',async()=>{
 const eventId=`${game.id}:${move.id}`;
 const {sql,database}=storage(sql=>{
  const insert=sql.prepare('INSERT INTO ord_push_deliveries(event_id,subscription_id) VALUES (?,?)');
  for(let i=0;i<200;i++)insert.run('legacy-'+i,'berit-phone');
  insert.run(eventId,'berit-phone');
 });
 try {
  const count=condition=>sql.prepare('SELECT count(*) n FROM ord_push_deliveries WHERE '+condition).get().n;
  assert.equal(count('created=0'),201);
  const insert=sql.prepare('INSERT INTO ord_push_deliveries VALUES (?,?,unixepoch()-86401)');
  for(let i=0;i<200;i++)insert.run('expired-'+i,'berit-phone');
  let sends=0;
  const replay=()=>deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>{sends++;return new Response();});
  await replay();
  assert.equal(count('created=0'),137);
  assert.equal(count('created>0 AND created<unixepoch()-86400'),136);
  assert.equal(count("event_id LIKE 'legacy-%'"),200);
  await Promise.all([replay(),replay(),replay()]);
  assert.equal(sends,0);assert.equal(count('created=0'),0);assert.equal(count("event_id LIKE 'expired-%'"),0);
  assert.equal(count('created>=unixepoch()-60'),201);
  await replay();assert.equal(sends,0);
  sql.exec('UPDATE ord_push_deliveries SET created=unixepoch()-86401');
  const next={...move,id:'next-valid-move'};
  await deliverWord(database,game,next,'recipient-seat','actor-seat',vapid,async()=>{sends++;return new Response();});
  assert.equal(sends,1);assert.equal(count('created<unixepoch()-86400'),137);
 } finally {sql.close();}
});
test('bounded retry respects Retry-After, rate limits and recipient changes',async()=>{
 for(const [status,header,expect] of [[429,'0',2],[408,'0',2],[503,'90',1],[403,'0',1]]){
  const {sql,database}=storage();let count=0;
  await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>new Response(null,{status:++count===1?status:201,headers:{'Retry-After':header}}));
  assert.equal(count,expect);sql.close();
 }
 const {sql,database}=storage();let count=0;
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>{
  count++;sql.exec("DELETE FROM ord_devices WHERE id='berit-phone'");return new Response(null,{status:503,headers:{'Retry-After':'0'}});
 });
 assert.equal(count,1);sql.close();
});
test('provider cleanup preserves newer subscription keys saved during delivery',async()=>{
 const {sql,database}=storage(),fresh=JSON.stringify(subscription().subscription);
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>{
  sql.prepare("UPDATE ord_push_subscriptions SET subscription=? WHERE id='berit-phone'").run(fresh);return new Response(null,{status:410});
 });
 assert.equal(sql.prepare("SELECT subscription FROM ord_push_subscriptions WHERE id='berit-phone'").get().subscription,fresh);sql.close();
});
test('accepted sends survive response body cleanup errors and collapse queued words by match',async()=>{
 const {sql,database}=storage();let sends=0;
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async(url,request)=>{
  sends++;assert.equal(request.headers.topic,game.id.replaceAll('-',''));
  return new Response(new ReadableStream({cancel(){throw Error('stream interrupted');}}),{status:201});
 });
 assert.equal(sends,1);assert.equal(sql.prepare('SELECT count(*) n FROM ord_push_deliveries').get().n,1);
 sql.close();
});
test('large recipient lists bound concurrent push requests and still reach every device',async()=>{
 const {sql,database}=storage();
 for(let i=0;i<11;i++){
  const id='extra-'+i;sql.prepare("INSERT INTO ord_devices VALUES (?,'berit')").run(id);
  sql.prepare('INSERT INTO ord_push_subscriptions VALUES (?,?,?,?)').run(id,id,'https://ord.voltura.se',JSON.stringify(subscription(id).subscription));
 }
 let sends=0,active=0,peak=0;
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>{
  sends++;peak=Math.max(peak,++active);await new Promise(resolve=>setTimeout(resolve,10));active--;return new Response();
 });
 assert.equal(sends,12);assert.ok(peak>1 && peak<=4);sql.close();
});

test('completed delivery replay skips processing subscriptions already claimed',async()=>{
 const {sql,database}=storage();
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>new Response());
 const prepare=database.prepare,selected=[];
 database.prepare=function(query){
  const stmt=prepare(query);
  if(query.includes('SELECT p.id,p.subscription')){const all=stmt.all;stmt.all=async function(){const rows=await all.call(this);selected.push(rows.results.length);return rows;};}
  return stmt;
 };
 await deliverWord(database,game,move,'recipient-seat','actor-seat',vapid,async()=>{throw Error('Replay should be deduplicated');});
 assert.deepEqual(selected,[0]);sql.close();
});

test('device settings keep a failed browser unsubscribe disabled and repair key rotation only after a tap',async t=>{
 const bus=new EventTarget(), data=subscription().subscription;
 let current=null,server=null,registers=0,unsubFails=false,subscribes=0,posts=0;
 const registration={pushManager:{
  async getSubscription(){return current;},
  async subscribe({applicationServerKey}){
   subscribes++;current={...data,options:{applicationServerKey:applicationServerKey.buffer},toJSON:()=>data,unsubscribe:async()=>{
    if(unsubFails)return false;current=null;return true;
   }};return current;
  },
 }};
 let key=vapid.publicKey;
 const permission={permission:'granted'};
 const fakeGlobals={
  window:Object.assign(bus,{PushManager:function(){},Notification:permission}),
  navigator:{platform:'test',userAgent:'test',serviceWorker:{ready:Promise.resolve(registration),getRegistration:async()=>registration,register:async()=>{registers++;return registration;}}},
  matchMedia:()=>({matches:false}),isSecureContext:true,Notification:permission,
  fetch:async(_url,init)=>{
   const body=init.body && JSON.parse(init.body);
   if(body){posts++;server=body.op==='disable'?null:body.subscription;return Response.json({enabled:!!server});}
   const stored=server?Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(server)))).toString('hex'):null;
   return Response.json({publicKey:key,enabled:!!server,fingerprint:stored,subscriptionId:stored});
  },
 };
 for(const [name,value] of Object.entries(fakeGlobals)){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{value,configurable:true});
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];});
 }
 const settings=await import('../lib/notification-settings.ts');
 await settings.checkNotifications();assert.equal(registers,0);
 await Promise.all([settings.enableNotifications(),settings.enableNotifications()]);
 assert.equal(registers,1);assert.equal(posts,1);
 await settings.checkNotifications();assert.equal(settings.getNotificationSnapshot().status,'enabled');assert.equal(posts,1);
 const replacement=createECDH('prime256v1');replacement.generateKeys();key=replacement.getPublicKey().toString('base64url');
 await settings.checkNotifications();assert.equal(settings.getNotificationSnapshot().status,'ready');assert.equal(subscribes,1);
 await settings.enableNotifications();assert.equal(subscribes,2);assert.equal(settings.getNotificationSnapshot().status,'enabled');
 unsubFails=true;await settings.disableNotifications();
 assert.equal(settings.getNotificationSnapshot().serverEnabled,false);assert.ok(current);
 await settings.checkNotifications();assert.equal(settings.getNotificationSnapshot().status,'ready');assert.equal(posts,3);
 unsubFails=false;await settings.enableNotifications();
 let removedOther=false;
 current={...current,endpoint:data.endpoint+'-other',unsubscribe:async()=>{removedOther=true;return true;}};
 await settings.disableNotifications();assert.equal(removedOther,false,'a different tab may have replaced the old endpoint during opt-out');
});

test('local VAPID preparation creates keys in the project exclusively when invocations overlap',async()=>{
 const {mkdtemp,mkdir,copyFile,stat,unlink,rmdir}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const root=await mkdtemp(join(tmpdir(),'ord-test-keys-')),scripts=join(root,'scripts'),caller=join(root,'caller');
 const target=join(scripts,'prepare-push.mjs'),vars=join(root,'.dev.vars');
 try {
  await mkdir(scripts);await mkdir(caller);
  await copyFile(new URL('../scripts/prepare-push.mjs',import.meta.url),target);
  const generate=()=>promisify(execFile)(process.execPath,[target],{cwd:caller,windowsHide:true});
  const result=await Promise.allSettled([generate(),generate()]);
  assert.equal(result.filter(entry=>entry.status==='fulfilled').length,1);
  assert.match(result.find(entry=>entry.status==='rejected').reason.stderr,/already exists/);
  assert.ok((await stat(vars)).isFile());await assert.rejects(stat(join(caller,'.dev.vars')),{code:'ENOENT'});
 } finally {
  for(const file of [vars,join(caller,'.dev.vars'),target])await unlink(file).catch(error=>{if(error.code!=='ENOENT')throw error;});
  await rmdir(caller);await rmdir(scripts);await rmdir(root);
 }
});
