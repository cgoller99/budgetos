import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createApp} from '../lib/app.mjs';
import {businessOps} from '../lib/business-ops.mjs';
import {proposePlan} from '../lib/plan-tool.mjs';
import {readShopify} from '../lib/sources.mjs';
import {executeTool} from '../lib/tools.mjs';
import {readFileSync} from 'node:fs';
const now=new Date('2026-12-21T12:00:00Z');
test('business workflows fail closed, no private contact data, bounded zero-cost plans',async()=>{
 const s={settings:{proactiveSourcesAt:now.toISOString(),sources:{buxme:{connected:true,subscriptions:4},drivenest:{connected:true,unfulfilled:0,orderReadStatus:'partial'}}},leads:[{business:'website-agency',email:'private@example.com'}]};
 const r=businessOps(s,{},now);
 assert.equal(r.workflows.length,3);assert.equal(r.modelCalls,0);assert.equal(r.externalActions,false);
 assert.match(r.workflows[0].evidence,/4 recorded Stripe subscriptions/);
 assert.match(r.workflows[1].evidence,/No saved prospect/);
 assert.match(r.workflows[2].evidence,/not verified/);
 assert(!JSON.stringify(r).includes('private@example.com'));
 for(const w of r.workflows)assert.equal(proposePlan(w.plan).executed,false);
 assert.equal(businessOps(s,{},new Date(+now+3600001)).sourceFresh,false);
 const result=JSON.parse(await executeTool('get_business_workflows',{}, {state:s,env:{},now,fetchImpl:()=>{throw Error('Unexpected external call')}}));
 assert.deepEqual(result,r);
});
test('Shopify missing/partial orders never become zero, public shipping claims never qualify',async()=>{
 const product={products:[{title:'Red V410 Scanner',status:'active',variants:[{price:'29.99'}]}]};
 let calls=0;
 const env={SHOPIFY_ADMIN_TOKEN:'fixture',JARVIS_DRIVENEST_COST:'5',JARVIS_DRIVENEST_SHIPPING:'2',JARVIS_DRIVENEST_SUPPLIER_URL:'https://supplier.example/v410'};
 for(const [response,expected] of [[{ok:false,status:403},'unavailable'],[{ok:true,json:async()=>({products:[]})},'unavailable'],[{ok:true,headers:new Headers({link:'<next>; rel="next"'}),json:async()=>({orders:[]})},'partial'],[{ok:true,json:async()=>({orders:[]})},'complete']]){
  const r=await readShopify(env,async url=>{calls++;assert(!url.includes('supplier.example'));return url.includes('/orders.json')?response:{ok:true,json:async()=>product}});
  assert.equal(r.orderReadStatus,expected);assert.equal(r.openOrders,expected==='complete'?0:null);assert.equal(r.unfulfilled,expected==='complete'?0:null);
  assert.equal(r.supplierVerified,false);assert.equal(r.successful,false);
 }
 assert.equal(calls,8);
});
test('authenticated business desk: three simultaneous proposals, duplicate guard, signed results, restart persistence',async()=>{
 const root=await mkdtemp(join(tmpdir(),'jarvis-business-'));let external=0;
 const pair=generateKeyPairSync('ed25519'),owner={buxme:'required',userId:'owner'},other={buxme:'required',userId:'other'},env={JARVIS_PC_PUBLIC_KEY:Buffer.from(pair.publicKey.export({type:'spki',format:'pem'})).toString('base64')};
 const create=()=>createApp({dataDir:root,now:()=>+now,env,fetchImpl:async()=>{external++;throw Error('External request forbidden')}});
 let app=create();
 const api=(path,b,who=owner)=>app.handle(new Request('http://local/api/'+path,{method:b?'POST':'GET',headers:{'content-type':'application/json','x-jarvis-client':'dashboard'},body:b?JSON.stringify(b):undefined}),who);
 try{
 const unauth=await api('proactive',null,null);assert([401,403].includes(unauth.status));
 const r=await api('proactive');assert.equal(r.status,200);const {businessOps:desk}=await r.json();
 const jobs=await Promise.all(desk.workflows.map(async w=>{const r=await api('delegation',{action:'propose',plan:w.plan});assert.equal(r.status,200);return r.json()}));
 assert.equal(new Set(jobs.map(x=>x.id)).size,3);
 for(const job of jobs){
  const retry=await (await api('delegation',{action:'propose',plan:job.plan})).json();assert.equal(retry.id,job.id);
  assert.equal((await api('delegation',{action:'approve',id:job.id,receipt:job.receipt},other)).status,409);
  assert.equal((await api('delegation',{action:'approve',id:job.id,receipt:job.receipt})).status,200);
  assert.equal((await api('delegation',{action:'approve',id:job.id,receipt:job.receipt})).status,409);
  const sha='a'.repeat(64),drafts=[{id:'private-brief',key:'b'.repeat(64),sha:'c'.repeat(64)}],checks=job.plan.steps.filter(s=>s.tool==='browser-check').map(s=>({id:s.id,brand:s.args.brand,availability:'responded',status:200,sha:'d'.repeat(64)}));
  const payload={action:'complete',id:job.id,receipt:job.receipt,sha,drafts,...(checks.length?{checks}:{}),signature:'bad'};
  assert.equal((await api('delegation',payload)).status,403);
  payload.signature=sign(null,Buffer.from(JSON.stringify(['phase92',owner.userId,job.id,job.receipt,sha,checks,drafts])),pair.privateKey).toString('base64');
  assert.equal((await api('delegation',payload)).status,200);
 }
 app=create();
 const after=await (await api('delegation')).json();assert.equal(after.jobs.filter(x=>x.status==='completed').length,3);
 assert.equal((await (await api('delegation',null,other)).json()).jobs.length,0);
 assert.equal(external,0);
 }finally{await rm(root,{recursive:true,force:true})}
});
test('live dashboard wiring parses and preserves trading and voice strings',()=>{
 const html=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
 for(const s of ['Business action desk','Prepare private plan','proactivePanel(view)','delegationRequest','SpeechRecognition','trading'])assert(html.includes(s),s);
 const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
 for(const m of scripts)if(m[1].trim())assert.doesNotThrow(()=>new Function(m[1]));
});


test('scheduled demo creation does not evict owner memory',async()=>{
 const {prepareAgencyDemos}=await import('../lib/planner.mjs');
 const s={memory:Array.from({length:60},(_,i)=>({id:'owner'+i,owner:'owner',text:'note '+i})),leads:[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',business:'website-agency',stage:'discovered',name:'Fixture business',email:'fixture@example.com',sourceUrl:'https://www.openstreetmap.org/node/123',evidence:'No website matched Fixture business.'}]};
 assert.equal(prepareAgencyDemos(s,now).length,1);assert.equal(s.memory.filter(r=>r.owner==='owner').length,60);
});

