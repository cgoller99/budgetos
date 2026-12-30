import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {ownerNotes} from '../lib/owner-notes.mjs';
import {acknowledgeNote,noteAckBytes,pendingNotes} from '../lib/approved-memory.mjs';
import {quickStatus,quickIntent} from '../lib/quick-status.mjs';

function fixture(){
 const state={memory:[{id:'legacy',text:'Legacy record'},{id:'61616161-aaaa-bbbb-cccc-111111111111',owner:'other',text:'Private record'}]};
 let reads=0;
 const store={mode:'supabase',readSelected:async(day,fields)=>{reads++;assert.deepEqual(fields,['memory']);return structuredClone(state)},update:async(day,fn)=>{const draft=structuredClone(state);fn(draft);Object.assign(state,draft);return structuredClone(state)}};
 const json=(body,status,headers)=>Response.json(body,{status,headers});
 const invoke=(b,owner='me',buxme='required')=>ownerNotes({request:{method:b?'POST':'GET'},access:{buxme,userId:owner},store,day:'2026-12-29',json,readJson:async()=>b});
 return {invoke,store,state,json,reads:()=>reads};
}
const note={action:'create',title:'My voice',text:'Use natural British speech.',links:'Preferences'};
test('account notes are scoped, projected, idempotent and preserve local-only or unrelated records',async()=>{
 const f=fixture();
 assert.equal((await f.invoke(note,'me','public')).status,403);
 assert.equal((await f.invoke({...note,owner:'other'})).status,400);
 const one=await (await f.invoke(note)).json();
 assert.equal(one.notes.length,1); assert.equal(one.notes[0].synced,false);
 assert.equal(one.savedId,(await (await f.invoke(note)).json()).savedId);
 assert.equal(f.state.memory.length,3);
 const two=await f.invoke();assert.match(two.headers.get('cache-control'),/no-store/);
 assert.deepEqual((await two.json()).notes,one.notes);assert.equal(f.reads(),1);
 assert.ok(!JSON.stringify(await (await f.invoke(null,'other')).json()).includes('British'));
 assert.equal((await f.invoke({...note,text:'My password is fake'})).status,400);
 assert.equal((await f.invoke({...note,links:'private key'})).status,400);
 assert.equal((await f.invoke({...note,action:'edit',id:one.savedId,revision:one.savedId},'other')).status,409);
});
test('signed vault acknowledgement, conflicting devices, and re-sync after a correction',async()=>{
 const f=fixture(),{privateKey,publicKey}=generateKeyPairSync('ed25519');
 const env={JARVIS_PC_PUBLIC_KEY:Buffer.from(publicKey.export({type:'spki',format:'pem'})).toString('base64')};
 const saved=await (await f.invoke(note)).json(),id=saved.savedId;
 const [pending]=pendingNotes(f.state,'me');
 const ack=row=>acknowledgeNote({body:{id:row.id,signature:sign(null,noteAckBytes('me',row),privateKey).toString('base64')},store:f.store,env,json:f.json,owner:'me'});
 assert.equal((await ack(pending)).status,200);
 assert.equal((await (await f.invoke()).json()).notes[0].synced,true);
 const update={...note,action:'edit',id,revision:id,text:'Interrupt on speech.'};
 const updated=await (await f.invoke(update)).json();
 assert.notEqual(updated.notes[0].revision,id);assert.equal(updated.notes[0].synced,false);
 assert.equal((await ack(pending)).status,409);
 assert.equal((await f.invoke({...update,text:'stale edit'})).status,409);
 const [next]=pendingNotes(f.state,'me');assert.equal(next.supersedes,id);
 assert.equal((await ack(next)).status,200);
 assert.equal((await (await f.invoke()).json()).notes[0].text,update.text);
});
test('full owner memory preserves every prior row',async()=>{
 const f=fixture();while(f.state.memory.length<80)f.state.memory.push({text:'older'});
 assert.equal((await f.invoke(note)).status,409);assert.equal(f.state.memory[0].text,'Legacy record');
});
test('task continuity checks the separate PC queue, only current owner and no model or action',async()=>{
 const owner='mine', now=1700000000000;
 const main={tasks:[{title:'Open shop',status:'proposed'},{title:'Foreign',owner:'other',status:'approved'},{title:'Already done',status:'completed'}]};
 const store={readSelected:async(d,k)=>{assert.deepEqual(k,['tasks']);return main}};
 const statusStore=id=>{assert.equal(id,'delegations-v1');return {readSelected:async()=>({settings:{
  delegations:[{owner,status:'failed',plan:{objective:'Check supplier'}},{owner:'other',status:'approved',plan:{objective:'Private order'}}],
  pcHeartbeat:{owner,at:now-10}}})}};
 const a=await quickStatus({intent:quickIntent('Where did we leave off?'),owner,store,statusStore,now});
 assert.match(a.reply,/Open shop/);assert.match(a.reply,/Check supplier/);assert.match(a.reply,/checked in recently/);
 assert.doesNotMatch(a.reply,/Private order|Already done|Foreign/);
 assert.equal(quickIntent('Publish the video'),undefined);assert.equal(quickIntent('What is the next product?'),undefined);
});
test('Buxme draft status distinguishes review, authorization, expiration and verified completion',async()=>{
 const owner='owner1',key=createHash('sha256').update(owner).digest('hex');
 const r={draft:{account:'buxmeapp',publishAt:'2026-12-30T13:00:00Z'},state:'awaiting_review',previewReady:true};
 const statusStore=id=>{assert.equal(id,'marketing-review-v1');return {readSelected:async()=>({settings:{marketingReviews:{[key]:r}}})}};
 const read=async(who=owner,now=Date.parse('2026-12-29T23:00:00Z'))=>(await quickStatus({intent:quickIntent('Is my Buxme video ready?'),owner:who,statusStore,now})).reply;
 assert.match(await read(),/private.*ready to play/);assert.match(await read('different'),/no signed/);
 assert.match(await read(owner,Date.parse('2027-01-02')),/passed/);
 r.state='publication_authorized';assert.match(await read(),/waiting/);
 r.delivery={state:'completed'};assert.match(await read(),/unconfirmed/);
 r.delivery.postUrl='https://instagram.com/reel/example';assert.match(await read(),/link is in Marketing/);
});
