import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {proposalEnvelope} from '../lib/approval.mjs';
import {makeRoom,allDelegations,canMakeRoom} from '../lib/delegation-history.mjs';
import {scheduleDailyBusinessReview,POLICY} from '../lib/daily-private-work.mjs';
import {inspectPrivateObjective} from '../lib/private-objective.mjs';
import {delegatedWork} from '../lib/continuity.mjs';
import {delegation} from '../lib/delegation-api.mjs';

const owner='fixture-owner',other='different-owner',now=new Date('2026-12-29T14:00:00Z');
const plan=i=>({objective:'Private business review '+i,steps:[{id:'report',role:'business',tool:'report',args:{brand:'Buxme',kind:'review'},after:[]}]});
const row=(i,change={})=>{const id=i.toString(16).padStart(32,'0');return {...proposalEnvelope(owner,plan(i),id,+now-1000),id,owner,status:'completed',sha:'a'.repeat(64),authorization:{policy:POLICY,day:'2026-12-01'},...change}};
const fixture=()=>({settings:{pcHeartbeat:{owner,protocol:12,at:+now-1000},delegations:Array.from({length:40},(_,i)=>row(i+1,i===39?{owner:other}:{}))}});
function storeFor(initial){let state=structuredClone(initial),tail=Promise.resolve();return {mode:'supabase',async read(){return structuredClone(state)},async readSelected(){return structuredClone(state)},update(_day,fn){const p=tail.then(async()=>{const read=structuredClone(state);await fn(read);state=read;return structuredClone(state)});tail=p.catch(()=>{});return p},get state(){return state}}}
test('full live queue moves exact old signed owner daily rows and admits new task atomically',async()=>{
 const q=storeFor(fixture()),before=structuredClone(q.state.settings.delegations);
 let reasoned=0;
 const opt={queue:q,snapshot:{settings:{}},env:{JARVIS_DAILY_PRIVATE_WORK:'true'},now,reasoner:()=>{reasoned++;throw Error('No model needed for capacity recovery')}};
 const result=await Promise.all([scheduleDailyBusinessReview(opt),scheduleDailyBusinessReview(opt)]);
 assert.equal(result.filter(x=>x.queued).length,1);assert.equal(reasoned,0);
 const s=q.state.settings;
 assert.equal(s.delegations.length,26);assert.equal(s.delegationArchive.length,15);
 assert.deepEqual(s.delegationArchive,before.slice(0,15));assert.deepEqual(s.delegations.find(j=>j.owner===other),before[39]);
 assert.equal(allDelegations(s).length,41);
 assert.equal((await scheduleDailyBusinessReview(opt)).queued,false);
});
test('archive remains owner-scoped, searchable, and supports exact signed replay',async()=>{
 const initial=fixture(),original=structuredClone(initial.settings.delegations[0]);
 assert(makeRoom(initial.settings,owner,now));
 const q=storeFor(initial);const keys=generateKeyPairSync('ed25519');
 const env={JARVIS_PC_PUBLIC_KEY:Buffer.from(keys.publicKey.export({format:'pem',type:'spki'})).toString('base64')};
 const found=await inspectPrivateObjective({queue:q,owner,objective:original.plan.objective,env,now});
 assert.equal(found.kind,'existing');assert.equal(found.verified,true);
 const work=await delegatedWork({store:q,owner,day:'fixture',query:original.id});assert.equal(work.rows[0].id,original.id);
 const denied=await delegatedWork({store:q,owner:other,day:'fixture',query:original.id});assert.equal(denied.rows.length,0);
 const api=(body,who=owner,history=false)=>delegation({request:{method:body?'POST':'GET',url:'https://example.test/api/delegation'+(history?'?history=1':'')},access:{buxme:'required',userId:who},store:q,day:'fixture',env,json:(value,status=200)=>({value,status}),readJson:async()=>body});
 assert(!(await api()).value.jobs.some(j=>j.id===original.id));
 assert((await api(null,owner,true)).value.jobs.some(j=>j.id===original.id));
 assert(!(await api(null,other,true)).value.jobs.some(j=>j.id===original.id));
 const b={action:'complete',id:original.id,receipt:original.receipt,sha:original.sha,signature:sign(null,Buffer.from(JSON.stringify(['phase7',owner,original.id,original.receipt,original.sha])),keys.privateKey).toString('base64')};
 assert.equal((await api(b)).status,200);
 assert.equal((await api({...b,sha:'b'.repeat(64)})).status,403);
 assert.deepEqual(q.state.settings.delegationArchive[0],original);
});
test('manual, recent, unsigned, cross-owner and overflow jobs are never discarded',()=>{
 const cases=[{authorization:{policy:'manual'}},{authorization:{policy:POLICY,day:'2026-12-29'}},{sha:'invalid'},{status:'approved'},{owner:other}];
 for(const c of cases){const s={delegations:Array.from({length:40},(_,i)=>row(i+1,c))};const before=structuredClone(s);assert.equal(canMakeRoom(s,owner,now),false);assert.equal(makeRoom(s,owner,now),false);assert.deepEqual(s,before)}
 const s=fixture().settings;s.delegationArchive=[{id:'archive-fixture',payload:'x'.repeat(500001)}];const before=structuredClone(s);assert.equal(makeRoom(s,owner,now),false);assert.deepEqual(s,before);
});