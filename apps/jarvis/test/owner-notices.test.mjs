import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerNotices} from '../lib/owner-notices.mjs';
import {ownerKey} from '../lib/phase4.mjs';
import {quickIntent,quickStatus} from '../lib/quick-status.mjs';
import {dailyPlan,POLICY} from '../lib/daily-private-work.mjs';
import {proposalEnvelope} from '../lib/approval.mjs';
const owner='owner',day='2026-12-23',now=new Date(day+'T14:00:00Z'),sha='a'.repeat(64);
test('daily answer requires owner, day and bound plan',async()=>{
 const plan=dailyPlan({}, {},now,{brand:'Buxme',kind:'campaign'});
 const row={...proposalEnvelope(owner,plan,'b'.repeat(32),+now),owner,sha,status:'completed',authorization:{policy:POLICY,scope:'knowledge-and-private-report-only',day}};
 const intent=quickIntent('Hey Jarvis, what did you do today?');
 assert.equal(intent,'daily');
 const ask=async change=>(await quickStatus({intent,owner,day,store:{readSelected:async()=>({settings:{delegations:[{...row,...change}]}})}})).reply;
 assert.match(await ask(),/confirmed.*Buxme campaign/);
 for(const x of [{owner:'other'},{receipt:sha},{sha:''},{authorization:{...row.authorization,day:'2026-12-22'}}])assert.match(await ask(x),/No verified/);
 assert.match(await ask({status:'failed'}),/failed/);
 assert.match(await ask({status:'approved'}),/queued/);
});
test('owner only receives scoped events and delay, never a whole state read',async()=>{
 const access={userId:owner,buxme:'required'},request={method:'GET'},json=(x,n)=>n||x;
 const store={readSelected:async(d,fields)=>{
 assert.deepEqual(fields,['tasks','settings.reminders']);
 return {tasks:[{status:'completed',pc:{owner:'other',id:'private',sha}},{status:'pc_pending',pc:{owner}}],settings:{reminders:{[ownerKey(owner)]:[{id:'a',title:'Call',due:1},{id:'b',due:12},{id:'c',done:true,due:2}],[ownerKey('other')]:[{id:'private',due:1}]}}};
 }};
 const queue={readSelected:async()=>({settings:{delegations:[{owner:'other',id:'private',status:'failed'},{owner,id:'ok',sha,status:'completed',plan:'secret'}]}})};
 const call=a=>ownerNotices({access:a,request,json,day,store,queue,now:3});
 assert.equal(await call({}),403);assert.equal(await call({...access,role:'manager'}),403);
 assert.deepEqual(await call(access),{pending:true,nextDue:9,events:[{id:'reminder:a',type:'reminder',title:'Call'},{id:'job:ok',type:'job'}]});
});
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
test('one idle check every ten minutes, earlier reminders, no hidden checks or duplicate notices',async()=>{
 const html=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
 let timer,delay,calls=0,visible,refresh;
 const events=[{id:'one',type:'job'}],log=[];
 const data={events,pending:false};
 const document={hidden:false,addEventListener(_,fn){visible=fn}};
 const context={document,window:{addEventListener(_,fn){refresh=fn}},active:false,busy:false,statusbar:{},AbortSignal,
 setTimeout(fn,n){timer=fn;delay=n},clearTimeout(){timer=null},eventLog:m=>log.push(m),
 fetch:async url=>{assert.equal(url,'/jarvis/api/owner-notices');calls++;return {ok:true,json:async()=>data}}};
 vm.runInNewContext(html.slice(html.indexOf('(function notices(){'),html.indexOf('async function delegationRequest')),context);
 await timer();assert.equal(delay,600000);assert.equal(log.length,0);
 data.pending=true;refresh();await timer();assert.equal(delay,120000);
 data.nextDue=9000;events.push({id:'two',type:'failure'});await timer();assert.equal(delay,9000);
 await timer();assert.equal(log.length,1);assert.equal(calls,4);
 document.hidden=true;visible();assert.equal(timer,null);
 document.hidden=false;visible();assert.equal(delay,2000);
});
