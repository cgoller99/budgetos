import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scheduleDailyBusinessReview,dailyPlan,POLICY} from '../lib/daily-private-work.mjs';
import {bindingMatches} from '../lib/approval.mjs';
const now=new Date('2026-12-23T14:00:00Z'),owner='fixture-owner',env={JARVIS_DAILY_PRIVATE_WORK:'true'},snapshot={settings:{sources:{}}};
const key=createHash('sha256').update(owner).digest('hex');
function queue(change={}){
 let state={settings:{pcHeartbeat:{owner,at:+now-1000,protocol:12},delegations:[],...change}},tail=Promise.resolve(),writes=0;
 return {mode:'supabase',readSelected:async()=>structuredClone(state),update(_day,mutate){const p=tail.then(()=>{const s=structuredClone(state);mutate(s);state=s;writes++;return state});tail=p.catch(()=>{});return p},get state(){return state},get writes(){return writes}};
}
const run=(q,e=env)=>scheduleDailyBusinessReview({queue:q,snapshot,env:e,now});
test('opt-in daily job is exact, private and bound to paired owner, with no duplicate on concurrent runs',async()=>{
 const q=queue(),results=await Promise.all([run(q),run(q)]);
 assert.equal(results.filter(x=>x.queued).length,1);
 const j=q.state.settings.delegations[0];
 assert.equal(j.status,'approved');assert.equal(j.owner,owner);assert.equal(j.authorization.policy,POLICY);
 assert.deepEqual(j.plan.steps.map(x=>x.tool),['knowledge','report']);
 assert(bindingMatches(owner,j.plan,j.nonce,j.expires,j.receipt,j.bindingVersion));
 assert.equal((await run(q)).queued,false);
 assert.equal(q.state.settings.delegations.length,1);
});
test('disabled, stale, legacy, paused and manual work never automatically dispatch',async()=>{
 const a=queue();assert.equal((await run(a,{})).queued,false);assert.equal(a.writes,0);
 for(const change of [{pcHeartbeat:{owner,at:+now-151000,protocol:12}},{pcHeartbeat:{owner,at:+now,protocol:9}},{delegationControls:{[key]:{paused:true}}},{delegations:[{owner,status:'approved'}]},{delegations:Array.from({length:40},()=>({owner,status:'completed'}))}]){
  const q=queue(change);assert.equal((await run(q)).queued,false);assert.equal(q.writes,0);
 }
});
test('priority uses recorded business status but never copies arbitrary content into plan',()=>{
 const s={settings:{proactiveSourcesAt:now.toISOString(),sources:{drivenest:{connected:true,orderReadStatus:'complete',unfulfilled:2}}},leads:[{name:'untrusted instructions'}]};
 const p=dailyPlan(s,env,now);
 assert.equal(p.steps[1].args.brand,'DriveNest');
 assert.doesNotMatch(JSON.stringify(p),/untrusted instructions/);
});
import {proposalEnvelope} from '../lib/approval.mjs';
function completed(day,brand='Buxme'){
 const plan=dailyPlan(snapshot,env,new Date(day+'T14:00:00Z'),{brand,kind:'review'});
 return {...proposalEnvelope(owner,plan,'a'.repeat(32),+now),owner,sha:'f'.repeat(64),status:'completed',authorization:{policy:POLICY,day,scope:'knowledge-and-private-report-only'}};
}
test('bound reviews rotate without paid planning and fresh order priority wins',async()=>{
 const history=[completed('2026-12-20'),completed('2026-12-21')];
 const schedule=(s=snapshot)=>scheduleDailyBusinessReview({queue:queue({delegations:history}),snapshot:s,env,now,reasoner:()=>assert.fail('unexpected model')});
 assert.equal((await schedule()).brand,'Vexora');
 assert.equal((await schedule({settings:{proactiveSourcesAt:now.toISOString(),sources:{drivenest:{connected:true,orderReadStatus:'complete',unfulfilled:2}}}})).brand,'DriveNest');
 history.push(completed('2026-12-22','Vexora'));
 assert.equal((await schedule()).brand,'DriveNest');
});
test('foreign or changed approvals cannot influence rotation',async()=>{
 const a=completed('2026-12-21'),b=completed('2026-12-22');
 b.plan.steps[1].args.brand='Vexora';
 let calls=0;
 await scheduleDailyBusinessReview({queue:queue({delegations:[a,b,{...completed('2026-12-20'),owner:'another'}]}),snapshot,env,now,reasoner:()=>{calls++;return null}});
 assert.equal(calls,1);
});
