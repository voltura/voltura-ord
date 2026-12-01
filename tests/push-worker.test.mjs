import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
const origin='https://ord.voltura.se', path='/#game=11111111-1111-4111-8111-111111111111';
function worker(options={}) {
  const handlers={},shown=[],opened=[],navigated=[],focused=[];
  const windows=(options.paths ?? ['/']).map(path=>({
    url:origin+path,
    async navigate(url){navigated.push(url);return this;},
    async focus(){focused.push(this.url);return this;},
  }));
  vm.runInNewContext(source,{URL,crypto,TextEncoder,AbortSignal,atob,fetch:options.fetch,self:{
    location:{origin},addEventListener:(name,fn)=>handlers[name]=fn,
    registration:{showNotification:async(...args)=>shown.push(args),getNotifications:async({tag})=>options.existing ?? shown.map(entry=>entry[1]).filter(item=>item.tag===tag)},
    clients:{matchAll:async()=>{if(options.matchError)throw Error();return windows;},openWindow:async url=>opened.push(url)},
  }});
  function dispatch(type,event){
    let task;handlers[type]({...event,waitUntil:p=>{task=p;}});return task;
  }
  async function click(url){let closed=false;await dispatch('notificationclick',{notification:{data:{url},close:()=>{closed=true;}}});assert.ok(closed);}
  const push=json=>dispatch('push',{data:{json}});
  return {handlers,shown,opened,navigated,focused,dispatch,click,push};
}
test('push displays Swedish text, per-match grouping and safe visible fallbacks',async()=>{
  const w=worker();await w.push(()=>({body:'Joakim har spelat RÅT – din tur!',url:path,tag:'match'}));
  const [title,options]=w.shown[0];
  assert.equal(title,'Voltura Ord');assert.equal(options.body,'Joakim har spelat RÅT – din tur!');
  assert.equal(options.lang,'sv');assert.equal(options.tag,'ord-'+path.slice(7));
  await w.push(()=>{throw Error();});await w.push(()=>({url:'https://example.com/',body:'  '}));
  assert.equal(w.shown[1][1].data.url,'/');assert.equal(w.shown[2][1].body,w.shown[1][1].body);
  await w.push(()=>({url:'/#game='+'-'.repeat(36)}));assert.equal(w.shown[3][1].data.url,'/');
});
test('late push cannot replace a newer visible notification for the same match',async()=>{
  const w=worker({existing:[{data:{timestamp:2000}}]});
  await w.push(()=>({url:path,timestamp:1000}));assert.equal(w.shown.length,0);
  await w.push(()=>({url:path,timestamp:3000}));assert.equal(w.shown.length,1);
  const bursts=worker();await Promise.all([bursts.push(()=>({url:path,timestamp:3000})),bursts.push(()=>({url:path,timestamp:1000}))]);assert.equal(bursts.shown.length,1);
});
test('notification tap navigates the existing home window and focuses it',async()=>{
  const w=worker();await w.click(path);assert.equal(w.focused.length,1);
  assert.deepEqual(w.navigated,[origin+path]);assert.equal(w.opened.length,0);
});
test('tap focuses matching game first and leaves other matches, private links and sign-in alone',async()=>{
  const w=worker({paths:['/','/signin-with-chatgpt',path]});await w.click(path);
  assert.deepEqual(w.focused,[origin+path]);assert.deepEqual(w.navigated,[]);
  const occupied=worker({paths:[path+'1','/#game=other&play=secret','/signin-with-chatgpt']});await occupied.click(path);
  assert.deepEqual(occupied.opened,[origin+path]);assert.deepEqual(occupied.navigated,[]);
});
test('click can open a fresh window after client enumeration fails',async()=>{
  const w=worker({matchError:true});await w.click(path);assert.deepEqual(w.opened,[origin+path]);
});
test('clicks ignore unrecognized paths, and private requests bypass this worker',async()=>{
  const w=worker();for(const url of ['https://evil.example/','/signout-with-chatgpt','bad url','//other'])await w.click(url);
  assert.equal(w.navigated.length,0);assert.equal(w.opened.length,0);assert.equal(w.handlers.fetch,undefined);
});
test('push service renewal requires current device opt-in and the exact previous endpoint',async()=>{
  const oldSubscription={endpoint:'https://fcm.googleapis.com/fcm/send/old'};
  const previousId=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(oldSubscription.endpoint))).toString('hex');
  const posts=[];let enabled=true,subscriptionId=previousId;
  const w=worker({fetch:async(url,init={})=>{
    if(init.method==='POST')posts.push(JSON.parse(init.body));
    return Response.json({enabled,subscriptionId,publicKey:'BA'});
  }});
  const event={oldSubscription,newSubscription:{toJSON:()=>({endpoint:'new'})}};
  await w.dispatch('pushsubscriptionchange',event);assert.deepEqual(posts,[{op:'rotate',previousId,subscription:{endpoint:'new'}}]);
  enabled=false;await w.dispatch('pushsubscriptionchange',event);
  enabled=true;subscriptionId='someone else';await w.dispatch('pushsubscriptionchange',event);assert.equal(posts.length,1);
});
