import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {delegation} from '../lib/delegation-api.mjs';
import {relay} from '../lib/relay.mjs';
import {draft} from '../lib/draft.mjs';
import {prefs} from '../lib/phase4.mjs';
import {delegatedWork} from '../lib/continuity.mjs';
const own={buxme:'required',userId:'owner-fixture'},other={buxme:'required',userId:'other-fixture'};
const pair=generateKeyPairSync('ed25519'),env={JARVIS_PC_PUBLIC_KEY:Buffer.from(pair.publicKey.export({format:'pem',type:'spki'})).toString('base64')};
const json=(value,status=200)=>({value,status});
const plan={objective:'Private autonomous fixture',steps:[{id:'draft',role:'business',tool:'desktop-draft',args:{title:'Fixture',body:'Private draft'},after:[]}]};
function storeFor(s){let state=structuredClone(s),tail=Promise.resolve();return {async read(){return structuredClone(state)},update(_day,mutate){const next=tail.then(async()=>{const row=structuredClone(state);await mutate(row);state=row;return structuredClone(row)});tail=next.catch(()=>{});return next}}}
test('pause persists, exact owner/revision, protocol signature, approvals survived and resume no duplicate',async()=>{
 const store=storeFor({settings:{delegations:[]}});
 const api=(body,access=own)=>delegation({request:{method:body?'POST':'GET'},access,store,day:'fixture',env,json,readJson:async()=>body});
 assert.equal((await api({action:'pause',expectedRevision:null})).status,409);
 const at=Date.now();let signature=sign(null,Buffer.from(JSON.stringify(['phase92-heartbeat',own.userId,at])),pair.privateKey).toString('base64');
 assert.equal((await api({action:'heartbeat',at,signature,protocol:12})).status,403);
 assert.equal((await api({action:'heartbeat',at,signature})).status,200);
 const later=at+1;signature=sign(null,Buffer.from(JSON.stringify(['phase12-heartbeat',own.userId,later,12])),pair.privateKey).toString('base64');
 assert.equal((await api({action:'heartbeat',at:later,signature,protocol:12})).status,200);
 const p=(await api({action:'propose',plan})).value;
 assert.equal((await api({action:'approve',id:p.id,receipt:p.receipt})).status,200);
 assert.equal((await api({action:'pause',expectedRevision:null},other)).status,409);
 assert.equal((await api({action:'pause',expectedRevision:null},null)).status,403);
 const pause=(await api({action:'pause',expectedRevision:null})).value;assert.equal(pause.control.paused,true);assert.equal(pause.jobs[0].status,'paused');
 assert.equal((await api()).value.jobs[0].status,'paused');
 assert.equal((await api(null,other)).value.control.paused,false);
 assert.equal((await api({action:'resume',expectedRevision:null})).status,409);
 const work=await delegatedWork({store,owner:own.userId,day:'fixture'});assert(work.executionPaused);assert.match(work.rows[0].next,/paused/);
 const resume=await api({action:'resume',expectedRevision:pause.control.revision});assert.equal(resume.status,200);assert.equal(resume.value.jobs[0].status,'approved');
 assert.equal((await api({action:'propose',plan})).value.id,p.id);
 assert.equal((await api({action:'resume',expectedRevision:pause.control.revision})).status,409);
});
test('high-frequency endpoints use projections, preserve access filtering and return draft readiness',async()=>{
 const state={tasks:[{pc:{owner:own.userId,id:'a'.repeat(24),kind:'workspace'},status:'completed'},{pc:{owner:own.userId,id:'b'.repeat(24),kind:'business-checklist',sha:'a'.repeat(64),ready:true},status:'completed'},{pc:{owner:other.userId,id:'c'.repeat(24),kind:'business-checklist',ready:false},status:'completed'}],settings:{ownerPrefs:{}},memory:[]};
 const projected=[];const store={read(){throw Error('Full doc read denied')},async readSelected(day,paths){projected.push(paths);return structuredClone(state)}};
 const opts={request:{method:'GET'},access:own,store,day:'fixture',env,json,readJson:async()=>null};
 const a=await relay(opts),b=await draft(opts),c=await prefs(opts);
 assert.equal(a.value.checks.length,1);assert.equal(b.value.jobs.length,1);assert.equal(b.value.jobs[0].ready,true);assert.equal(c.value.rows.length,0);
 assert.deepEqual(projected,[['tasks'],['tasks'],['settings.ownerPrefs','memory']]);
 assert.equal((await draft({...opts,access:null})).status,403);
});


test('JSONB key reordering does not break approval, deduplication, tamper checks or signed completion replay',async()=>{
 const ordered=v=>Array.isArray(v)?v.map(ordered):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort((a,b)=>a.length-b.length||a.localeCompare(b)).map(k=>[k,ordered(v[k])])):v;
 let state={settings:{delegations:[]}},tail=Promise.resolve();
 const store={async read(){return ordered(state)},update(_day,fn){const p=tail.then(async()=>{const x=ordered(state);await fn(x);state=ordered(x);return ordered(state)});tail=p.catch(()=>{});return p}};
 const api=body=>delegation({request:{method:body?'POST':'GET'},access:own,store,day:'fixture',env,json,readJson:async()=>body});
 const p=(await api({action:'propose',plan})).value;assert.equal(p.bindingVersion,2);
 assert.equal((await api({action:'propose',plan:ordered(plan)})).value.id,p.id);
 assert.equal((await api({action:'approve',id:p.id,receipt:'0'.repeat(64)})).status,409);
 assert.equal((await api({action:'approve',id:p.id,receipt:p.receipt})).status,200);
 const sha='a'.repeat(64),drafts=[{id:'draft',key:'b'.repeat(64),sha:'c'.repeat(64)}];
 const signature=sign(null,Buffer.from(JSON.stringify(['phase92',own.userId,p.id,p.receipt,sha,[],drafts])),pair.privateKey).toString('base64');
 const b={action:'complete',id:p.id,receipt:p.receipt,sha,drafts,signature};assert.equal((await api(b)).status,200);assert.equal((await api(b)).status,200);
 const {proposalEnvelope,bindingMatches}=await import('../lib/approval.mjs');
 const e=proposalEnvelope(own.userId,plan,'a'.repeat(32),Date.now()+1000);assert(bindingMatches(own.userId,ordered(plan),e.nonce,e.expires,e.receipt,e.bindingVersion));assert(!bindingMatches(own.userId,{...plan,objective:'Different objective'},e.nonce,e.expires,e.receipt,e.bindingVersion));
});

