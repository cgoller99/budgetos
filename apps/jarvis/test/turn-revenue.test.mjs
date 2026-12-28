import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {routeJarvisTurn} from '../lib/routing.mjs';
import {deliverOutreach} from '../lib/sources.mjs';
import {agencyIdentity} from '../lib/agency-followup.mjs';
const h=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
const monitor=h.slice(h.indexOf('function beginBarge('),h.indexOf('function stopVoice()'));
test('local echo-cancelled monitor ignores noise, stops capture on sustained interruption',async()=>{
 let rms=0, tick, interruptions=0, stopped=0,closed=0;
 const ctx={stopBarge:null,current:()=>true,navigator:{mediaDevices:{async getUserMedia(o){assert.equal(o.audio.echoCancellation.exact,true);return {getTracks:()=>[{stop(){stopped++}}]}}}},window:{AudioContext:class{async resume(){}async close(){closed++}createAnalyser(){return {fftSize:1024,getFloatTimeDomainData(a){a.fill(rms)}}}createMediaStreamSource(){return {connect(){}}}}},setInterval(fn){tick=fn;return 1},clearInterval(){tick=null}};
 vm.createContext(ctx);vm.runInContext(monitor,ctx);ctx.beginBarge(1,()=>interruptions++);
 await new Promise(r=>setImmediate(r));assert.ok(tick);
 for(let i=0;i<10;i++)tick();rms=.08;tick();rms=.005;tick();assert.equal(interruptions,0);
 rms=.08;for(let i=0;i<5;i++)tick();assert.equal(interruptions,1);assert.equal(stopped,1);assert.equal(closed,1);assert.equal(tick,null);
});
test('playback interruption cancels both playback modes and immediately reopens recognition',()=>{
 const s=h.slice(h.indexOf(' const interrupt=()=>{'),h.indexOf(' function manual(reason)'));
 let n=0, p=0,c=0;
 const ctx={finished:false,speechRequest:null,current:()=>true,id:1,clearTimeout(){},playWatch:1,stopBarge(){},audio:{pause(){p++}},window:{speechSynthesis:{cancel(){c++}}},quiet:1,phase:{},listen(){n++}};
 vm.runInNewContext(s+'\ninterrupt();interrupt();',ctx);
 assert.equal(n,1);assert.equal(p,1);assert.equal(c,1);assert.equal(ctx.finished,true);
});
test('short voice greetings use cheap model, deliberate reasoning still uses configured existing path',()=>{
 assert.equal(routeJarvisTurn({text:'Hello Jarvis',mode:'voice'}).models[0],'openai/gpt-4o-mini');
 assert.equal(routeJarvisTurn({text:'Think carefully about the business',mode:'voice'}).models[0],'openai/gpt-6.2-astra');
 assert.equal(routeJarvisTurn({text:'Hello Jarvis',mode:'chat'}).models[0],'openai/gpt-6.2-sol');
});
const env={RESEND_API_KEY:'synthetic',RESEND_FROM_EMAIL:'agency@example.com',JARVIS_POSTAL_ADDRESS:'1 Main Street',JARVIS_VEXORA_REPLY_TO:'reply@example.com'};
const lead={name:'Example Dental',business:'website-agency',stage:'discovered',email:'public@example.com',sourceUrl:'https://www.openstreetmap.org/node/123',evidence:'No website matched Example Dental at 1 Main Street.'};
test('outreach does not send unverified, duplicate or hashed opt-out contacts',async()=>{
 for(const state of [{leads:[{...lead,evidence:''}]},{leads:[{...lead},{...lead}]},{leads:[{...lead}],inbox:[{optOut:true,senderKey:agencyIdentity(lead.email)}]}]){
  let calls=0;const r=await deliverOutreach(state,env,async()=>{calls++;throw Error()});assert.equal(r.sent,false);assert.equal(calls,0);
 }
});
test('ambiguous send is held for reconciliation; provider retry key is stable',async()=>{
 const state={leads:[{...lead}]};let calls=0,key;
 const send=async(_,opts)=>{calls++;key=opts.headers['Idempotency-Key'];throw Error('connection lost')};
 const r=await deliverOutreach(state,env,send);assert.match(r.reason,/Manual reconciliation/);
 await deliverOutreach(state,env,send);assert.equal(calls,1);let other;await deliverOutreach({leads:[{...lead}]},env,async(_,opts)=>{other=opts.headers['Idempotency-Key'];return {ok:true}});assert.equal(key,other);
});
