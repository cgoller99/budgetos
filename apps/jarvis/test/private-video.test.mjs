import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {glassChat} from '../lib/glassChat.mjs';
import {emptyState} from '../lib/store.mjs';
import {draft} from '../lib/draft.mjs';
import {review} from '../lib/review.mjs';
import {quickIntent} from '../lib/quick-status.mjs';

const owner='owner',day='2026-12-29',pair=generateKeyPairSync('ed25519');
const hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const state=emptyState(day),now=new Date(),key=hash(owner),marketingReviews={},data={pcHeartbeat:{protocol:12,owner,at:+now},delegationControls:{[key]:{paused:false}}};
 const env={JARVIS_PRIVATE_DRAFTS:'1',JARVIS_PC_PUBLIC_KEY:Buffer.from(pair.publicKey.export({type:'spki',format:'pem'})).toString('base64')};
 const store={mode:'supabase',readSelected:async()=>structuredClone(state),read:async()=>structuredClone(state),
 update:async(d,f)=>{const copy=structuredClone(state);f(copy);Object.assign(state,copy);return structuredClone(state)}};
 const statusStore=id=>({mode:'supabase',readSelected:async()=>({settings:id==='delegations-v1'?data:{marketingReviews}})});
 const chat=async text=>glassChat({owner,body:{text},store,env,now:()=>now,statusStore,fetchImpl:()=>assert.fail('Unexpected external call')});
 const json=(value,status=200)=>Response.json(value,{status});
 const access={buxme:'required',userId:owner};
 const pc=(body,who=access)=>draft({request:{method:body?'POST':'GET'},store,day,access:who,env,json,readJson:async()=>body});
 const objects=new Map(),media={get:async k=>objects.get(k),put:async(k,bytes)=>objects.set(k,bytes)};
 const file=(id,bytes,who=access)=>review({request:new Request('https://app.test/review',bytes?{method:'PUT',body:bytes}:{}),store,day,access:who,media,path:'/api/review/'+id,json});
 return {state,chat,pc,file,data,env,marketingReviews,key,now,objects};
}
test('owner voice/text command to fixed PC queue, signed receipt, exact private video readback and no duplicate or publication',async()=>{
 const f=fixture();
 assert.match((await f.chat('Is my Buxme video ready?')).reply,/no signed/i);
 assert.equal(f.state.tasks.length,0);
 assert.match((await f.chat('Can you make me a Buxme video?')).reply,/Queued a private/);
 assert.match((await f.chat('Make a video for Buxme')).reply,/already queued/);
 assert.match((await f.chat('Show my open tasks')).reply,/waiting for Windows/);
 assert.equal(f.state.tasks.length,1);
 const [job]=(await (await f.pc()).json()).jobs;
 assert.equal(job.kind,'buxme-video');assert.equal(job.status,'pc_pending');
 assert.equal((await f.pc(null,{buxme:'public',userId:'other'})).status,403);
 assert.deepEqual((await (await f.pc(null,{buxme:'required',userId:'other'})).json()).jobs,[]);
 const bytes=process.env.JARVIS_TEST_VIDEO?readFileSync(process.env.JARVIS_TEST_VIDEO):Buffer.from('0000ftyp00000000avc1mp4a');
 const sha=hash(bytes),id=job.id,kind=job.kind;
 const signature=sign(null,Buffer.from(JSON.stringify(['draft-v1',owner,id,kind,sha])),pair.privateKey).toString('base64');
 const complete={action:'complete',id,kind,sha,signature};
 assert.equal((await f.pc({...complete,sha:'0'.repeat(64)})).status,403);
 assert.equal((await f.pc(complete)).status,200);
 assert.match((await f.chat('Check my Buxme video')).reply,/waiting for the verified private file/);
 assert.equal((await f.file(id,Buffer.from('invalid'))).status,422);
 assert.equal((await f.file(id,bytes)).status,200);
 assert.equal((await f.file(id,null,{buxme:'required',userId:'other'})).status,404);
 const response=await f.file(id);assert.equal(response.status,200);
 assert.equal(hash(Buffer.from(await response.arrayBuffer())),sha);
 assert.match((await f.chat('Make a private Buxme video')).reply,/available in Tasks/);
 assert.equal(f.objects.size,1);assert.equal(f.state.tasks.length,1);
 assert.deepEqual(f.state.tasks[0].externalSideEffects,[]);assert.equal(f.state.usage.requests,0);
 assert.equal(f.state.tasks[0].pc.decision,undefined);
});
test('stale PC, paused worker, missing private storage and an active campaign cannot trigger a new render',async()=>{
 for(const caseName of ['paused','offline','wrong-worker','private-storage','unpaired','campaign','delivery']){
  const f=fixture();
  if(caseName==='paused')f.data.delegationControls[f.key].paused=true;
  if(caseName==='offline')f.data.pcHeartbeat.at-=150001;
  if(caseName==='wrong-worker')f.data.pcHeartbeat.owner='other';
  if(caseName==='private-storage')f.env.JARVIS_PRIVATE_DRAFTS='0';
  if(caseName==='unpaired')delete f.env.JARVIS_PC_PUBLIC_KEY;
  if(['campaign','delivery'].includes(caseName))f.marketingReviews[f.key]={draft:{account:'buxmeapp',publishAt:new Date(+f.now+60000).toISOString()},state:'awaiting_review',previewReady:true,delivery:caseName==='delivery'?{state:'submission-unconfirmed'}:null};
  const ans=await f.chat('Make a video for Buxme');
  assert.doesNotMatch(ans.reply,/Queued a private/);assert.equal(f.state.tasks.length,0,caseName);
 }
 for(const msg of ['Show my Buxme video','Publish the Buxme video','Make a video for Buxme and publish it','Do not make a Buxme video','Make a video about my finances'])assert.notEqual(quickIntent(msg),'render');
});

import {videoState,requestPrivateVideo} from '../lib/draft.mjs';
test('private review survives offline Windows, unordered history and the daily limit',async()=>{
 const now=Date.now(),dayMs=86400000;
 const task={createdAt:new Date(now-dayMs).toISOString(),status:'completed',pc:{owner,kind:'buxme-video',ready:true,sha:'a'.repeat(64)}};
 const tasks=[task,{...task,createdAt:new Date(now-2*dayMs).toISOString(),pc:{...task.pc,decision:'accepted'}}];
 assert.equal(videoState(tasks,'other',now),undefined);
 const reply=await requestPrivateVideo({owner,now,day,env:{JARVIS_PC_PUBLIC_KEY:'fixture',JARVIS_PRIVATE_DRAFTS:'1'},queue:{mode:'supabase',readSelected:async()=>({settings:{}})},store:{mode:'supabase',readSelected:async()=>({tasks})}});
 assert.match(reply,/Review draft.*Accept draft.*Request changes.*does not publish/);
 task.pc.decision='revise';
 assert.match(videoState(tasks,owner,now-600000),/Changes requested.*10 min/);
 task.pc.decision='accepted';
 assert.match(videoState(tasks,owner,now-600000),/Draft accepted.*Marketing/);
 assert.equal(videoState(tasks,owner,now),undefined);
});
