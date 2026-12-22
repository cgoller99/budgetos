import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createStore} from '../lib/store.mjs';
import {createApp} from '../lib/app.mjs';
import {delegatedWork} from '../lib/continuity.mjs';
import {noteAckBytes} from '../lib/approved-memory.mjs';
const root=fs.mkdtempSync('D:/Jarvis/AppleIntegrations-16/continuity21-test-');
const now=()=>Date.parse('2026-12-21T12:00:00Z'), day='2026-12-21',owner={buxme:'required',userId:'owner-fixture'},other={buxme:'required',userId:'other'};
const pair=generateKeyPairSync('ed25519'),env={AI_GATEWAY_API_KEY:'synthetic-test-key',JARVIS_PC_PUBLIC_KEY:Buffer.from(pair.publicKey.export({type:'spki',format:'pem'})).toString('base64'),JARVIS_DAILY_REQUEST_CAP:'12'};
const headers={'content-type':'application/json','x-jarvis-client':'dashboard'};
let model=0,seen;
const res=m=>new Response(JSON.stringify({choices:[{message:m}],usage:{prompt_tokens:100,completion_tokens:30}}),{status:200});
const fetchImpl=async(url,options)=>{assert(String(url).includes('ai-gateway.vercel.sh'));model++;const b=JSON.parse(options.body);if(model===1){assert(b.tools.some(t=>t.function.name==='get_delegated_work'));return res({role:'assistant',tool_calls:[{id:'test1',type:'function',function:{name:'get_delegated_work',arguments:'{"query":"website"}'}}]})}seen=JSON.parse(b.messages.find(m=>m.role==='tool').content);return res({role:'assistant',content:'Verified bounded work; no publication.'})};
try{
 const store=createStore(root);const app=createApp({dataDir:root,store,now,env,fetchImpl});
 const api=(p,b,who=owner)=>app.handle(new Request('http://local/api/'+p,{method:b?'POST':'GET',headers,body:b?JSON.stringify(b):undefined}),who);
 const chat=(text,who=owner)=>api('glass/chat',{text},who);
 await store.update(day,s=>{s.settings.delegations=[
 {id:'a'.repeat(32),owner:owner.userId,status:'completed',sha:'b'.repeat(64),receipt:'DO-NOT-RETURN',plan:{objective:'Verify website',steps:[{id:'check',tool:'browser-check',after:[]}]},checks:[{brand:'Buxme',status:200,availability:'responded'}]},
 {id:'c'.repeat(32),owner:other.userId,status:'completed',sha:'d'.repeat(64),plan:{objective:'PRIVATE website'}},
 {id:'e'.repeat(32),owner:owner.userId,status:'approved',plan:{objective:'Another task',steps:[]}}];s.settings.pcHeartbeat={owner:owner.userId,at:now()};});
 assert.equal((await chat('remember my marketing preference is natural narration')).status,200);
 assert.equal((await chat('remember my marketing preference is natural narration')).status,200);assert.equal(model,0);
 let p=await (await api('owner-prefs')).json();assert.equal(p.notes.length,1);const note=p.notes[0];
 assert.equal((await (await api('owner-prefs',null,other)).json()).notes.length,0);
 assert.equal((await api('owner-prefs',{action:'ack-note',id:note.id,signature:'bad'})).status,403);
 const sig=sign(null,noteAckBytes(owner.userId,note),pair.privateKey).toString('base64');
 assert.equal((await api('owner-prefs',{action:'ack-note',id:note.id,signature:sig})).status,200);
 assert.equal((await (await api('owner-prefs')).json()).notes.length,0);
 assert.equal((await chat('correct memory: my marketing preference is natural narration => my marketing preference is live action')).status,200);
 p=await (await api('owner-prefs')).json();assert.equal(p.notes[0].supersedes,note.id);
 assert.equal((await chat('remember my password is unsafe')).status,400);assert.equal(model,0);
 const r=await chat('Did the website job finish?');assert.equal(r.status,200,await r.clone().text());assert.equal(model,2);assert.equal(seen.rows.length,1);assert.equal(seen.rows[0].verified,true);assert(!JSON.stringify(seen).includes('DO-NOT-RETURN'));assert(!JSON.stringify(seen).includes('PRIVATE'));
 const q=await delegatedWork({store,owner:owner.userId,day,now:now()});assert(q.workerRecentlySeen);assert(q.rows.some(x=>x.status==='approved'&&!x.verified));
 const plan={objective:'Prepare a private plan',steps:[{id:'draft',role:'business',tool:'desktop-draft',args:{title:'Private file',body:'Draft content'},after:[]}]};
 const [first,second]=await Promise.all([api('delegation',{action:'propose',plan}),api('delegation',{action:'propose',plan})]);assert.equal(first.status,200);assert.equal(second.status,200);const newJob=await first.json();assert.equal((await second.json()).id,newJob.id);
 const approval=await api('delegation',{action:'approve',id:newJob.id,receipt:newJob.receipt});assert.equal(approval.status,200);assert.equal((await api('delegation',{action:'approve',id:newJob.id,receipt:newJob.receipt})).status,409);
 assert.equal((await (await api('delegation',{action:'propose',plan})).json()).id,newJob.id);
 console.log('PASS duplicate proposal & approval race guard');
 assert.equal((await api('owner-prefs',null,null)).status,401);
 console.log('PASS: authenticated chat tool, owner isolation, confirmed signed result, pending task state, explicit note dedup, correction, signed sync, credential rejection');
}finally{fs.rmSync(root,{recursive:true,force:true})}

