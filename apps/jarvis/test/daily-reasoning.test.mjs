import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reasonDaily,decisionOptions,validDecision} from '../lib/daily-reasoning.mjs';
import {openUsage,recordSpend,MODEL_CATALOG} from '../lib/routing.mjs';
const now=new Date('2026-12-23T14:00:00Z'),env={JARVIS_ADAPTIVE_DAILY_PLAN:'true',AI_GATEWAY_API_KEY:'fixture',JARVIS_DAILY_REQUEST_CAP:'40'},snapshot={settings:{sources:{}}};
function store(cents=0){
 let s={settings:{},usage:openUsage({},now)},tail=Promise.resolve();
 s.usage.spendCents=cents;s.usage.monthSpendCents=cents;
 return {mode:'supabase',update(_day,fn){const p=tail.then(()=>{const row=structuredClone(s);fn(row);s=row;return structuredClone(row)});tail=p.catch(()=>{});return p},get state(){return s}};
}
function responder(reply='{"brand":"Buxme","kind":"campaign"}',source='gateway'){
 let calls=0;
 return {get calls(){return calls},thinkImpl:async args=>{
  calls++;assert.equal(args.maxCalls,1);assert.equal(args.enableTools,false);assert.equal(args.env.JARVIS_ROUTINE_MODEL,MODEL_CATALOG.background);
  assert.deepEqual(args.state.memory,[]);assert.deepEqual(args.state.messages,[]);
  const u=args.state.usage;u.requests++;u.byModel[MODEL_CATALOG.background]={requests:1,errors:source==='gateway'?0:1};u.promptTokens+=100;u.completionTokens+=20;
  if(source==='gateway')recordSpend(u,1,'background');
  return {reply,source,usage:u};
 }};
}
const run=(s,f,more={})=>reasonDaily({store:s,snapshot,env,now,thinkImpl:f.thinkImpl,...more});
test('one inexpensive model chooses and reserves once; repeated check uses durable selection',async()=>{
 const s=store(),f=responder();const r=await run(s,f);
 assert.equal(r.source,'model');assert.deepEqual(r.choice,{brand:'Buxme',kind:'campaign'});
 assert.equal(f.calls,1);assert.equal(s.state.usage.spendCents,1);assert.equal(s.state.usage.monthSpendCents,1);assert.equal(s.state.usage.requests,1);
 assert.deepEqual((await run(s,f)).choice,r.choice);assert.equal((await run(s,f)).modelCalls,0);assert.equal(f.calls,1);
});
test('concurrent runs cannot spend twice; an invalid or unauthorized model answer falls back',async()=>{
 const s=store(),f=responder('{"brand":"Buxme","kind":"send-email"}');
 const out=await Promise.all([run(s,f),run(s,f)]);
 assert.equal(f.calls,1);assert(out.every(x=>x.source!=='model'));assert.equal(s.state.settings.dailyReasoning.status,'fallback');
 assert.equal(s.state.usage.spendCents,1);
});
test('cap and economy stop model action; failure keeps conservative charge and is not retried',async()=>{
 const capped=store(299),f=responder();assert.equal((await run(capped,f)).source,'fixed-policy');assert.equal(f.calls,0);
 const s=store(),g=responder('', 'unavailable');assert.equal((await run(s,g)).source,'fixed-policy');assert.equal(s.state.usage.spendCents,25);
 await run(s,g);assert.equal(g.calls,1);
});
test('priority for verified unfulfilled orders cannot be redirected by the model',()=>{
 const q=decisionOptions({settings:{proactiveSourcesAt:now.toISOString(),sources:{drivenest:{connected:true,orderReadStatus:'complete',unfulfilled:1}}}},env,now);
 assert.deepEqual(q.options,[{brand:'DriveNest',kind:'review'}]);
 assert.equal(validDecision({brand:'Buxme',kind:'campaign'},q.options),false);
});
test('Memory graph never creates preferences panel; Settings opens it lazily and saves without returning to Memory',()=>{
 const h=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
 const memory=h.slice(h.indexOf('function memoryList()'),h.indexOf('function field(box'));
 assert.doesNotMatch(memory,/panel\(\)|preferencesPanel/);
 const prefs=h.slice(h.indexOf('function preferencesPanel('),h.indexOf('function panel('));
 assert.match(prefs,/details/);assert.match(prefs,/toggle/);assert.match(prefs,/\.open/);
 assert.match(h,/if\(i===5\)\{preferencesPanel\(view\)/);
 const panel=h.slice(h.indexOf('function panel('),h.indexOf('function marketing('));
 assert.match(panel,/if\(page===5&&box\.isConnected\)go\(5\)/);
 assert.doesNotMatch(panel,/go\(1\)/);
});
