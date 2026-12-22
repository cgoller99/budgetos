import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {createApp} from '../lib/app.mjs';
import {createStore} from '../lib/store.mjs';
import {mountJarvis} from '../lib/mount.mjs';
import {deliverOutreach} from '../lib/sources.mjs';
const now=()=>Date.parse('2026-12-14T13:00:00Z'),day='2026-12-14';
const access={buxme:'required',userId:'test-owner'},headers={'content-type':'application/json','x-jarvis-client':'dashboard'};
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',pid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const env={RESEND_API_KEY:'synthetic-test-only',JARVIS_VEXORA_FROM:'sales@vexora.example',JARVIS_VEXORA_REPLY_TO:'reply@vexora.example',JARVIS_VEXORA_POSTAL_ADDRESS:'Test business address 123 Example Road, Test City GA 30000'};
async function fixture(t,fetchImpl,config={}){
 const dir=await mkdtemp('D:/Jarvis/Glass1312/sales-test-');t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createStore(dir);
 await store.update(day,s=>{s.leads=[{id,name:'Test Property LLC',email:'owner@example.com',business:'website-agency',stage:'discovered',sourceUrl:'https://www.openstreetmap.org/way/123',evidence:'Website is unfinished. The page matches the name and phone.',contacted:false}];s.previews=[{id:pid,leadId:id,prospect:'Test Property LLC',brief:'PRIVATE RESEARCH MUST NOT LEAK'}]});
 const app=createApp({dataDir:dir,store,now,env:config,fetchImpl});
 const call=(path='',body,owner=access,h=headers)=>app.handle(new Request('http://local/api/sales'+path,{method:body?'POST':'GET',headers:h,...(body?{body:JSON.stringify(body)}:{})}),owner);
 const draft=async()=>{const r=await call('/'+id+'/draft');assert.equal(r.status,200);return r.json()};
 const approve=()=>call('/'+id+'/approve',{confirm:'approve-one-concept',previewId:pid});
 const payload=async()=>{const d=await draft();return {confirm:'send-one-vexora-offer',leadId:id,email:d.lead.email,previewId:d.lead.previewId,subject:d.subject,text:d.text}};
 return {app,store,call,draft,approve,payload};
}
test('owner-only sales list, safe concept, stable approved share, missing mail blocks send',async t=>{
 let calls=0;const f=await fixture(t,async()=>{calls++;throw Error('must not fetch')});
 assert.equal((await f.call('',undefined,null)).status,401);
 assert.equal((await f.call('/'+id+'/approve',{confirm:'approve-one-concept',previewId:pid},access,{'x-jarvis-client':'bad'})).status,403);
 const l=await(await f.call()).json();assert.equal(l.leads.length,1);assert.equal(l.mail.ready,false);assert.equal(l.payment.ready,false);
 const preview=await f.call('/'+id+'/concept');assert.equal(preview.status,200);const html=await preview.text();
 assert.match(html,/Test Property LLC/);assert.match(html,/input disabled/);assert.doesNotMatch(html,/PRIVATE RESEARCH|owner@example.com/);
 const a=await f.approve();assert.equal(a.status,200,await a.clone().text());const j=await a.json();assert.equal((await(await f.approve()).json()).sharePath,j.sharePath);
 const token=j.sharePath.split('/').at(-1);const publicPage=await mountJarvis(new Request('https://buxme.co'+j.sharePath),f.app,'/jarvis',{shareToken:token});assert.equal(publicPage.status,200);assert.doesNotMatch(await publicPage.text(),/PRIVATE RESEARCH|owner@example.com/);
 const denied=await mountJarvis(new Request('https://buxme.co/jarvis/api/sales'),f.app,'/jarvis',{shareToken:token});assert.equal(denied.status,404);
 const bad=await mountJarvis(new Request('https://buxme.co/jarvis/share/'+'a'.repeat(43)),f.app,'/jarvis',{shareToken:'a'.repeat(43)});assert.equal(bad.status,404);
 const send=await f.call('/'+id+'/send',await f.payload());assert.equal(send.status,503);assert.match((await send.json()).error,/Business postal address/);assert.equal(calls,0);
});
test('one approved recipient and exact offer sent through mocked provider only, with audit and no paid claim',async t=>{
 let calls=0;const f=await fixture(t,async(url,options)=>{
  calls++;assert.equal(String(url),'https://api.resend.com/emails');
  const b=JSON.parse(options.body);assert.deepEqual(b.to,['owner@example.com']);assert.equal(b.from,'sales@vexora.example');assert.equal(b.reply_to,'reply@vexora.example');assert.match(b.text,/\$500/);assert.match(b.text,/\$250 to start/);assert.match(b.text,/https:\/\/buxme.co\/jarvis\/share\//);assert.match(b.text,/Reply STOP/);assert.match(b.text,/123 Example Road/);assert(options.headers['Idempotency-Key']);return new Response(JSON.stringify({id:'test-provider-receipt'}),{status:200});
 },env);
 const before=await f.call('/'+id+'/send',await f.payload());assert.equal(before.status,409);assert.equal(calls,0);
 assert.equal((await f.approve()).status,200);
 const p=await f.payload();assert.equal((await f.call('/'+id+'/send',{...p,email:'wrong@example.com'})).status,409);
 assert.equal((await f.call('/'+id+'/send',{...p,text:'changed'})).status,409);
 const r=await f.call('/'+id+'/send',p);assert.equal(r.status,200,await r.clone().text());const result=await r.json();assert.equal(result.providerAccepted,true);assert.equal(result.delivered,false);assert.equal(result.depositPaid,false);
 assert.equal((await f.call('/'+id+'/send',p)).status,409);assert.equal(calls,1);
 const s=await f.store.read(day);assert.equal(s.leads[0].contacted,true);assert.equal(s.salesOutreach[id].providerId,'test-provider-receipt');
});
test('opt out and excluded prospects remain blocked; legacy sends skip approved sales concepts',async t=>{
 const f=await fixture(t,async()=>{throw Error('must not fetch')},env);
 await f.store.update(day,s=>{s.inbox=[{from:'owner@example.com',text:'Please unsubscribe'}]});
 assert.equal((await f.approve()).status,409);
 await f.store.update(day,s=>{s.inbox=[];s.leads[0].name='Atlanta Auto Diesel'});
 assert.equal((await f.approve()).status,409);
 await f.store.update(day,s=>{s.leads[0].name='Test Property LLC'});
 assert.equal((await f.approve()).status,200);
 const state=await f.store.read(day);let calls=0;const legacy=await deliverOutreach(state,{RESEND_API_KEY:'fake',RESEND_FROM_EMAIL:'old@example.com',JARVIS_POSTAL_ADDRESS:'123 Test'},async()=>{calls++;throw Error('must not send')});assert.equal(legacy.sent,false);assert.equal(calls,0);
});
test('ambiguous provider result blocks duplicate attempt',async t=>{
 let calls=0;const f=await fixture(t,async()=>{calls++;throw Error('simulated network timeout')},env);await f.approve();const p=await f.payload();
 const first=await f.call('/'+id+'/send',p);assert.equal(first.status,502);assert.equal((await first.json()).status,'unknown');assert.equal((await f.call('/'+id+'/send',p)).status,409);assert.equal(calls,1);
});
test('dashboard contains sales controls and preserves microphone and chart code',async()=>{
 const h=JSON.parse(await readFile(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
 assert.match(h,/Send this one offer/);assert.match(h,/\/jarvis\/api\/sales/);assert.match(h,/dismissChatKeyboard/);assert.match(h,/function savedPaperCurves/);
});
