import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {createApp} from '../lib/app.mjs';
import {createStore} from '../lib/store.mjs';
const now=()=>Date.parse('2026-12-14T11:00:00Z'),day='2026-12-14';
const access={buxme:'required',userId:'owner-1'},headers={'content-type':'application/json','x-jarvis-client':'dashboard'};
const answer=t=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:t}}],usage:{prompt_tokens:100,completion_tokens:30}}),{status:200});
const failure=()=>new Response(JSON.stringify({error:{message:'Model unavailable'}}),{status:404});
const tools=()=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'search1',type:'function',function:{name:'search_web',arguments:'{"query":"Federal Reserve"}'}}]}}],usage:{prompt_tokens:100,completion_tokens:30}}),{status:200});
async function fixture(t,fetchImpl,env={}){
 const dir=await mkdtemp('D:/Jarvis/Glass1312/glass-test-');t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createStore(dir),app=createApp({dataDir:dir,store,now,env:{AI_GATEWAY_API_KEY:'synthetic-test-key',JARVIS_DAILY_REQUEST_CAP:'12',...env},fetchImpl});
 const post=(text,context={},owner=access,extra={})=>app.handle(new Request('http://local/api/glass/chat',{method:'POST',headers:{...headers,...extra},body:JSON.stringify({text,context})}),owner);
 return {store,post};
}
test('Glass chat uses owner-only full brain, falls back, remembers and persists actual reply',async t=>{
 let calls=[];
 const {store,post}=await fixture(t,async(url,options)=>{assert.match(String(url),/ai-gateway.vercel.sh/);calls.push(JSON.parse(options.body));return calls.length===1?failure():answer('Focus on a paid website project and validate demand.');});
 assert.equal((await post('what to do to make money',{},null)).status,401);
 assert.equal((await post('what to do to make money',{},access,{'x-jarvis-client':'bad'})).status,403);
 assert.equal((await post('remember my agency goal is one paid website')).status,200);
 assert.equal(calls.length,0);
 const r=await post('what to do to make money',{notes:[['goal','Sell one website'],['private','api key not-for-model']]});
 assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).reply,'Focus on a paid website project and validate demand.');
 assert.equal(calls.length,2);assert.notEqual(calls[0].model,calls[1].model);
 assert.match(calls[1].messages[0].content,/one paid website/);
 assert.match(calls[1].messages.at(-1).content,/Sell one website/);
 assert.doesNotMatch(JSON.stringify(calls[1]),/not-for-model/);
 assert(calls[0].tools.some(x=>x.function.name==='search_web'));assert(!calls[0].tools.some(x=>['run_work_tick','review_task','remember_fact'].includes(x.function.name)));
 const state=await store.read(day);assert.equal(state.usage.requests,2);assert.equal(state.usage.glassHold,undefined);assert(state.usage.spendCents>=25);assert.equal(state.messages.at(-1).source,'gateway');
 const task=await post('create a task: research agency opportunities');assert.equal(task.status,200);assert.match((await task.json()).reply,/awaiting approval/);assert.equal(calls.length,2);
 assert.equal((await store.read(day)).tasks.at(-1).status,'proposed');
});
test('research reaches public search and returns a tool-backed reply',async t=>{
 let count=0,search=0,final;
 const {post}=await fixture(t,async(url,options)=>{
  if(!String(url).includes('ai-gateway.vercel.sh')){search++;return new Response(JSON.stringify({pages:[{key:'Federal_Reserve',title:'Federal Reserve',excerpt:'Central bank of the United States'}]}),{status:200})}
  count++;if(count===1)return tools();final=JSON.parse(options.body);return answer('I checked public search results; cite verified pages only.');
 });
 const r=await post('research the Federal Reserve');assert.equal(r.status,200,await r.clone().text());
 const j=await r.json();assert(j.toolsUsed.includes('search_web'));assert(search>0);assert(final.messages.some(m=>m.role==='tool'));
});
test('spend cap blocks before model call; no fake reply',async t=>{
 let calls=0;const {post,store}=await fixture(t,async()=>{calls++;return answer('unexpected')});
 await store.update(day,s=>{s.usage.spendCents=299;s.usage.monthSpendCents=299});
 const r=await post('what can I do today');assert.equal(r.status,503);assert.match((await r.json()).error,/ceiling/);assert.equal(calls,0);
});
test('concurrent Glass turns reserve before gateway and failed model reply stays out of history',async t=>{
 let start,finish;
 const entered=new Promise(r=>start=r),gate=new Promise(r=>finish=r);
 const {post,store}=await fixture(t,async()=>{start();await gate;return new Response(JSON.stringify({error:{message:'Billing limit'}}),{status:402})});
 const first=post('first request');await entered;
 const second=await post('second request');assert.equal(second.status,409);
 finish();const r=await first;assert.equal(r.status,503);assert.match((await r.json()).error,/billing/i);
 const s=await store.read(day);assert.equal(s.messages.length,0);assert.equal(s.usage.requests,1);assert.equal(s.usage.glassHold,undefined);
});
test('actual Glass UI uses the new route and preserves existing speech',async()=>{
 const h=JSON.parse(await readFile(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
 assert.match(h,/\/jarvis\/api\/glass\/chat/);assert.match(h,/\/jarvis\/api\/speech/);assert.match(h,/x-jarvis-client/);assert.match(h,/Your draft was restored/);assert.match(h,/cloudCommand\(text\)/);
});
