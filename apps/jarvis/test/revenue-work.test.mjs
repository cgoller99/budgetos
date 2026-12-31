import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {revenueWork,recordRevenueWork} from '../lib/revenue-work.mjs';
import {createApp} from '../lib/app.mjs';
import {createStore} from '../lib/store.mjs';
import {agencyIdentity} from '../lib/agency-followup.mjs';

const date=new Date('2026-12-30T14:00:00Z'),business='website-agency';
function fixture(){
 const id=randomUUID();
 return {settings:{},leads:[{business,id,name:'Test Garage',email:'shop@example.org',stage:'discovered',sourceUrl:'https://www.openstreetmap.org/node/1234',evidence:'No website matched the name and phone.'}],previews:[{id:randomUUID(),leadId:id,salesToken:'a'.repeat(43),salesConceptApprovedAt:date.toISOString()}]};
}
test('compact checkpoint, withdrawal and exact revision snooze',()=>{
 const s=fixture();recordRevenueWork(s,date);
 const r=revenueWork(s,date);assert.ok(r.matched);assert.equal(r.items[0].kind,'offer');
 assert.doesNotMatch(JSON.stringify(r),/example.org|a{43}/);
 assert.doesNotMatch(JSON.stringify(s.settings),/Garage/);
 const id=r.items[0].id;s.leads[0].name='New Garage';
 assert.equal(revenueWork(s,date).matched,false);
 assert.throws(()=>recordRevenueWork(s,date,id),{status:409});
 recordRevenueWork(s,date,revenueWork(s,date).items[0].id);
 assert.equal(revenueWork(s,date).items[0].kind,'campaign');
 assert.equal(revenueWork(s,new Date(+date+86400000)).items[0].kind,'offer');
});
test('suppress duplicate, excluded, contacted and opted-out prospects',()=>{
 for(const f of [s=>s.leads.push({...s.leads[0]}),s=>s.leads[0].name='Atlanta Auto Diesel',s=>s.leads[0].name='Reynolds & Sons Automotive',s=>s.leads[0].contacted=true,s=>s.inbox=[{senderKey:agencyIdentity(s.leads[0].email),optOut:true}],s=>s.salesOutreach={x:{status:'unknown',email:s.leads[0].email}}]){
  const s=fixture();f(s);assert.equal(revenueWork(s,date).items[0].kind,'campaign');
 }
});
test('fresh complete orders outrank replies, latest decline removes reply',()=>{
 const s=fixture(),from='lead@example.org';
 s.inbox=[{messageId:'x',business,from,interested:true,text:'Interested in a website. PRIVATE'}];
 s.drafts=[{business,status:'needs-christian',messageId:'x'}];
 s.settings={proactiveSourcesAt:date.toISOString(),sources:{drivenest:{unfulfilled:2,orderReadStatus:'complete',connected:true}}};
 const r=revenueWork(s,date);
 assert.deepEqual(r.items.map(x=>x.kind),['orders','reply','offer']);
 assert.doesNotMatch(JSON.stringify(r),/PRIVATE|example.org/);
 assert.equal(revenueWork(s,new Date(+date+3600001)).items[0].kind,'reply');
 s.settings.sources.drivenest.orderReadStatus='partial';
 s.inbox.push({business,from,text:'No thanks'});
 assert.equal(revenueWork(s,date).items[0].kind,'offer');
});
test('owner API saves and verifies changes, rejects stale actions and anonymous reads, chat uses no provider',async()=>{
 const root=mkdtempSync(join(tmpdir(),'jarvis-review-'));
 try{
  const store=createStore(root);let calls=0;
  const app=createApp({dataDir:root,store,now:()=>+date,env:{},fetchImpl:()=>{calls++;throw Error()}});
  const api=(path,body,access={buxme:'required',userId:'owner'})=>app.handle(new Request('http://local/api/'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-jarvis-client':'dashboard'},body:JSON.stringify(body)}),access);
  assert.ok([401,403].includes((await api('proactive',undefined,null)).status));
  await store.update('2026-12-30',s=>Object.assign(s,fixture()));
  const prepare=await api('proactive',{action:'prepare'});assert.equal(prepare.status,200);
  const {revenue}=await (await api('proactive')).json();assert.ok(revenue.matched);
  const chat=await (await api('glass/chat',{text:'How can we make money today?'})).json();
  assert.match(chat.reply,/Test Garage/);
  const review={action:'reviewed',id:revenue.items[0].id};
  assert.equal((await api('proactive',review)).status,200);
  assert.equal((await api('proactive',review)).status,409);
  assert.equal((await api('proactive',{action:'send'})).status,400);
  assert.equal(calls,0);
 }finally{rmSync(root,{recursive:true,force:true})}
});
