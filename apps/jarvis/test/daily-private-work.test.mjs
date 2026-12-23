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
