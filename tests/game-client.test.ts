import assert from "node:assert/strict";
import test from "node:test";
import { boardDestination, mergeHubMatches, pendingAction, savedMatches, savedView } from "../lib/game-client.ts";
import { newGame, publicView } from "../lib/game.ts";

const id="11111111-1111-4111-8111-111111111111";
const token="a".repeat(64), invite="b".repeat(64);
const game=newGame(id,"Anna","fixture");
game.players[1]="Bo";game.status="playing";
const view=publicView(game,0);

test("recover valid matches from corrupt local storage without importing malformed credentials",()=>{
  assert.deepEqual(savedMatches({matches:[]}),[]);
  const valid={id,token,name:"Anna",me:0,invite};
  const result=savedMatches([null,valid,{...valid,id:"---"},{...valid,token:"invalid"},{...valid,name:[]}]);
  assert.equal(result.length,1);assert.equal(result[0].invite,invite);
  assert.equal(savedMatches([{...valid,me:1}])[0].invite,undefined);
});

test("merge private player tokens and invitations only into their own seats",()=>{
  const local=[{id,name:"Anna",me:0,token,invite},{id,name:"Bo",me:1,token:"c".repeat(64)}];
  const remote=[{id,name:"Bo",me:1,token:"",status:"playing" as const},{id,name:"Anna",me:0,token:"",status:"waiting" as const}];
  const [guest,host]=mergeHubMatches(remote,local);
  assert.equal(guest.token,local[1].token);assert.equal(guest.invite,undefined);
  assert.equal(host.token,token);assert.equal(host.invite,invite);
});

test("derive names, statuses, turn ownership and invitation validity from the opened game",()=>{
  const match={id,token,invite,name:"Old"};
  assert.deepEqual(savedView(match,view),{id,token,name:"Anna",me:0,invite:undefined,opponent:"Bo",status:"playing",myTurn:true});
  assert.equal(savedView(match,{...view,status:"waiting"}).invite,invite);
  assert.equal(savedView(match,{...view,status:"waiting",id:"a-rematch"}).invite,undefined);
});

test("a locally pending move can only be retried on its original eligible game version",()=>{
  const action={id,kind:"pass",version:view.version};
  assert.deepEqual(pendingAction(action,view),action);
  for(const stale of [{...view,version:view.version+1},{...view,me:1},{...view,status:"finished" as const}])assert.equal(pendingAction(action,stale),null);
  for(const value of [null,{},[],{...action,kind:"other"},{...action,id:"damaged"},{...action,kind:"play",placements:[null]},{...action,kind:"exchange",tileIds:[null]}])assert.equal(pendingAction(value,view),null);
});

test("grid navigation preserves the row and column at every edge",()=>{
  for(let i=0;i<225;i++){
    const up=boardDestination(i,"ArrowUp",false)!,down=boardDestination(i,"ArrowDown",false)!;
    assert.equal(up%15,i%15);assert.equal(down%15,i%15);
    assert(up>=0 && down<225);
    for(const key of ["ArrowRight","ArrowLeft","Home","End"])assert.equal(Math.floor(boardDestination(i,key,false)!/15),Math.floor(i/15));
  }
  assert.equal(boardDestination(93,"Home",true),0);assert.equal(boardDestination(93,"End",true),224);
});

test("client JSON deadlines and navigation cancellation cover a partially received body",async()=>{
  const {createServer}=await import("node:http");
  const {fetchJsonWithTimeout}=await import("../lib/client-request.ts");
  let began:()=>void=()=>{};
  const server=createServer((_req,res)=>{res.writeHead(200,{"Content-Type":"application/json"});res.write("{");began();});
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const address=server.address();assert(address && typeof address==="object");
    const url=`http://127.0.0.1:${address.port}`,abort=new AbortController();
    const started=new Promise<void>(resolve=>{began=resolve;});
    const operation=fetchJsonWithTimeout(url,{signal:abort.signal});
    await started;abort.abort();
    await assert.rejects(operation,{name:"AbortError"});
    await assert.rejects(fetchJsonWithTimeout(url,{},100),{name:"AbortError"});
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
