import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inspectPrivateObjective,dispatchPrivateObjective} from '../lib/private-objective.mjs';
import {bindingMatches} from '../lib/approval.mjs';
import {glassChat} from '../lib/glassChat.mjs';
const owner='fixture-owner',now=new Date('2026-12-22T22:00:00Z'),objective='Prepare detailed private Buxme campaign with memory retrieval',env={JARVIS_PC_PUBLIC_KEY:'fixture'},plan={objective:'Model heading',steps:[{id:'read',role:'research',tool:'knowledge',args:{query:'Buxme preferences'},after:[]},{id:'draft',role:'business',tool:'report',args:{brand:'Buxme',kind:'campaign'},after:['read']}]};
const key=createHash('sha256').update(owner).digest('hex');
function queue(change={}){
 let state={settings:{pcHeartbeat:{owner,at:+now-1000,protocol:12},delegations:[],...change}},tail=Promise.resolve(),writes=0;
 return {mode:'supabase',readSelected:async()=>structuredClone(state),update(_day,mutate){const p=tail.then(()=>{const s=structuredClone(state);mutate(s);state=s;writes++;return state});tail=p.catch(()=>{});return p},get state(){return state},get writes(){return writes}};
}
const args=(queue,extra={})=>({queue,owner,objective,plan,env,now,...extra});
test('private objective binds owner text, dependencies, and deduplicates concurrent requests',async()=>{
 const q=queue();assert.equal((await inspectPrivateObjective(args(q))).kind,'ready');
 const r=await Promise.all([dispatchPrivateObjective(args(q)),dispatchPrivateObjective(args(q))]);
 assert.equal(r.filter(x=>x.kind==='queued').length,1);assert.equal(r.filter(x=>x.kind==='existing').length,1);
 const j=q.state.settings.delegations[0];assert.equal(j.plan.objective,objective);assert.equal(j.status,'approved');assert(bindingMatches(owner,j.plan,j.nonce,j.expires,j.receipt,j.bindingVersion));
 assert.deepEqual(j.plan.steps[1].after,['read']);
 assert.equal((await inspectPrivateObjective(args(q,{objective:'  PREPARE  DETAILED PRIVATE BUXME CAMPAIGN WITH MEMORY RETRIEVAL '}))).kind,'existing');
 j.status='completed';assert.equal((await inspectPrivateObjective(args(q))).verified,false);
 j.sha='a'.repeat(64);assert.equal((await inspectPrivateObjective(args(q))).verified,true);
});
test('blocked stale, wrong owner, pause, non-durable, cap and missing pairing fail before dispatch',async()=>{
 for(const [q,extra] of [[queue({pcHeartbeat:{owner,at:+now-151000,protocol:12}}),{}],[queue(),{owner:'other'}],[queue({delegationControls:{[key]:{paused:true}}}),{}],[queue(),{env:{}}],[queue({delegations:Array.from({length:40},()=>({status:'completed'}))}),{}],[{...queue(),mode:'file'},{}]]){
 assert.equal((await inspectPrivateObjective(args(q,extra))).kind,'blocked');assert.equal((await dispatchPrivateObjective(args(q,extra))).kind,'blocked');
 }
});
test('browser, arbitrary tools and malformed plans cannot auto-dispatch; existing manual work not approved',async()=>{
 const q=queue();for(const step of [{id:'check',role:'review',tool:'browser-check',args:{brand:'Buxme'},after:[]},{id:'shell',role:'review',tool:'shell',args:{},after:[]}]){
 assert.equal((await dispatchPrivateObjective(args(q,{plan:{objective,steps:[step]}}))).kind,'blocked');
 }
 assert.equal(q.writes,0);
 const m=queue({delegations:[{owner,status:'proposed',plan:{...plan,objective}}]});
 assert.equal((await dispatchPrivateObjective(args(m))).kind,'existing');assert.equal(m.state.settings.delegations[0].status,'proposed');
});
test('explicit command checks existing objective before model budget reservation',async()=>{
 let calls=0;const reply=await glassChat({owner,body:{text:'Execute objective '+objective,voice:true},store:{mode:'supabase',update:()=>{throw Error('Unexpected model hold')}},env,now:()=>now,ops:{privateObjectiveStatus:async()=>({kind:'existing',reply:'Already recorded'})},fetchImpl:()=>{calls++;throw Error('Unexpected model')}});
 assert.equal(reply.reply,'Already recorded');assert.equal(calls,0);
});

test('full chat planning with mocked gateway queues one signed private plan and repeat avoids gateway',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {createStore}=await import('../lib/store.mjs');
 const dir=await mkdtemp(join(tmpdir(),'jarvis-private-fixture-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const q=queue(),store=createStore(dir);let calls=0;
 const invoke=()=>glassChat({owner,body:{text:'Execute objective: '+objective},store,env:{...env,AI_GATEWAY_API_KEY:'synthetic-test-key',JARVIS_DAILY_REQUEST_CAP:'12'},headers:new Headers({'x-jarvis-client':'dashboard'}),now:()=>now,services:()=>({}),ops:{
 privateObjectiveStatus:x=>inspectPrivateObjective(args(q,x)),dispatchPrivateObjective:x=>dispatchPrivateObjective(args(q,x))
 },fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:++calls===1?{role:'assistant',content:null,tool_calls:[{id:'plan1',type:'function',function:{name:'propose_delegated_work',arguments:JSON.stringify(plan)}}]}:{role:'assistant',content:'Private plan drafted.'}}],usage:{prompt_tokens:100,completion_tokens:30}}),{status:200})});
 const first=await invoke();assert.match(first.reply,/Queued 2 private steps/);assert.equal(first.delegation,undefined);assert.equal(q.state.settings.delegations.length,1);
 const n=calls;const repeat=await invoke();assert.match(repeat.reply,/already recorded/);assert.equal(calls,n);
});

test('voice-friendly private routine queues without model and status query never dispatches',async()=>{
 const q=queue();let calls=0;const title='Prepare a private Buxme campaign';
 const invoke=text=>glassChat({owner,body:{text,voice:true},store:{mode:'supabase',update:()=>{throw Error('model hold not allowed')}},env,now:()=>now,ops:{privateObjectiveStatus:x=>inspectPrivateObjective(args(q,x)),dispatchPrivateObjective:x=>dispatchPrivateObjective(args(q,x))},fetchImpl:()=>{calls++;throw Error('Unexpected model')}});
 assert.match((await invoke('Check objective: '+title)).reply,/No matching/);assert.equal(q.writes,0);
 assert.match((await invoke('Jarvis, run a private task: '+title)).reply,/Queued 1 private/);
 assert.equal(q.state.settings.delegations[0].plan.steps[0].args.brand,'Buxme');
 assert.match((await invoke('Check objective: '+title)).reply,/queued or running/);
 assert.equal(q.state.settings.delegations.length,1);assert.equal(calls,0);
});
test('memory recall uses owner-only approved notes and exposes sync status without model',async()=>{
 let calls=0;const memory=[{owner,text:'Prefer concise morning reports.',synced:true,at:now.toISOString()},{owner:'another',text:'Morning private data.',synced:true},{text:'Morning legacy memory'},{owner,text:'Morning campaign plan.',synced:false}];
 const result=await glassChat({owner,body:{text:'Recall memory: morning'},store:{mode:'supabase',readSelected:async (_day,paths)=>{assert.deepEqual(paths,['memory']);return {memory}}},env,now:()=>now,fetchImpl:()=>{calls++;throw Error('Unexpected model')}});
 assert.match(result.reply,/concise morning reports.*Obsidian sync verified/);assert.match(result.reply,/campaign plan.*sync pending/);assert.doesNotMatch(result.reply,/private data|legacy memory/);assert.equal(calls,0);
});
