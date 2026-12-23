import assert from 'node:assert/strict';import test from 'node:test';import {pullGmailBridge} from '../lib/gmailBridge.mjs';import {createApp} from '../lib/app.mjs';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const now=new Date('2026-12-23T01:00:00Z'),day='2026-12-22';
const event={messageId:'1234567890abcdef',threadId:'998877665544abcd',senderEmail:'owner@example.net',from:'Example Business',replyBody:'Can you quote a one-page website with contact form?',subject:'Re: Website offer',repliedAt:now.toISOString(),source:'gmail-vexora-verified',mailbox:'christiangoller99@gmail.com',labelId:'Label_5'};
const row={schema:1,account:'christiangoller99@gmail.com',checkedAt:now.toISOString(),events:{[event.messageId]:event}};
const queue=(v)=>({async readSelected(){return v}});
test('scoped fresh connector intake preserves exact message and thread; acknowledged messages are not re-imported',async()=>{
 const a=await pullGmailBridge({queue:queue(row),day,now});assert.equal(a.connected,true);assert.equal(a.events.length,1);assert.equal(a.events[0].messageId,event.messageId);assert.equal(a.events[0].threadId,event.threadId);
 const prior=await pullGmailBridge({queue:queue(row),day,now,seen:new Set([event.messageId]),force:true});assert.equal(prior.events.length,0);
});
test('stale or spoofed intake fails closed and invalid events cannot authorize outreach',async()=>{
 for(const v of [{...row,checkedAt:'2026-12-22T12:00:00Z'},{...row,account:'someone@example.net'},{...row,events:{[event.messageId]:{...event,labelId:'wrong'}}}]){
 const a=await pullGmailBridge({queue:queue(v),day,now});assert.equal(a.connected,false);assert.equal(a.events.length,0);}
});
test('fresh empty queue is cached for half an hour with no extra database read',async()=>{
 let reads=0;const q={async readSelected(){reads++;return {...row,events:{}}}};
 const a=await pullGmailBridge({queue:q,day,now});const b=await pullGmailBridge({queue:q,day,now:new Date(+now+900000),previous:a.bridgeCheck});assert.equal(b.connected,true);assert.equal(reads,1);
});
test('hosted collector ingests a real-shaped connector event into an unsent priced quote once',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'jarvis-gmail-bridge-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const app=createApp({dataDir:dir,env:{},gmailBridgeStore:queue(row),now:()=>+now,fetchImpl:async()=>({ok:false,status:503,json:async()=>({})})});
 const first=await app.collectInbox('hosted');assert.equal(first.connected,true);assert.equal(first.created,1);
 const second=await app.collectInbox('hosted');assert.equal(second.created,0);
 const state=await app.store.read(day);assert.equal(state.drafts.filter(d=>d.messageId===event.messageId).length,1);assert.equal(state.drafts.find(d=>d.messageId===event.messageId).estimate.total,500);assert.equal(state.drafts.find(d=>d.messageId===event.messageId).externalAction,'not_performed');
});
test('stale intake pauses otherwise eligible outbound sales without a provider send',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'jarvis-gmail-bridge-stale-'));t.after(()=>rm(dir,{recursive:true,force:true}));let sends=0;
 const app=createApp({dataDir:dir,env:{RESEND_API_KEY:'synthetic',RESEND_FROM_EMAIL:'agency@example.net',JARVIS_VEXORA_REPLY_TO:'owner@example.net',JARVIS_POSTAL_ADDRESS:'Synthetic business address'},gmailBridgeStore:queue({...row,checkedAt:'2026-12-22T12:00:00Z'}),now:()=>+now,fetchImpl:async(url,opts)=>{if(String(url)==='https://api.resend.com/emails'&&opts?.method==='POST')sends++;return {ok:false,status:503,json:async()=>({})}}});
 await app.store.update(day,s=>s.leads.push({id:'lead',name:'Synthetic Dental',business:'website-agency',stage:'discovered',contacted:false,email:'public@example.net',sourceUrl:'https://www.openstreetmap.org/node/123',evidence:'No website matched Synthetic Dental at 1 Main Street.'}));
 const r=await app.collectInbox('hosted');assert.equal(r.connected,false);assert.equal(r.sent,false);assert.equal(sends,0);const state=await app.store.read(day);assert.match(state.settings.lastOutreach.reason,/outreach is paused/);
});
