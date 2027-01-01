import {matcher} from './memory-match.mjs';
import {quickIntent,quickStatus} from './quick-status.mjs';
import {validApprovedNote,boundMemory} from './approved-memory.mjs';
import {randomUUID} from 'node:crypto';
import {validateVision} from './vision.mjs';
import {routinePrivatePlan} from './private-objective.mjs';
import {think,connectionFor} from './brain.mjs';
import {openUsage,recordSpend,releaseSpend,dayKey,SPEND_CALL_HOLD_CENTS} from './routing.mjs';
import {createTask} from './worker.mjs';

import {rows} from './phase4.mjs'
const READ_TOOLS=['get_delegated_work','propose_delegated_work','review_inbox','propose_pc_draft','get_system_health','get_integrations','get_business_desk','get_business_workflows','get_business_metrics','list_records','recall_memory','search_web','read_page','get_trading_status'];
const secret=/password|passphrase|private key|api[ _-]?key|secret|bearer\s+|access[ _-]?token|sk-[\w-]{8,}|gh[pousr]_\w{12,}|service_role/i;
const safeText=(v,n)=>typeof v==='string'&&!secret.test(v)?v.slice(0,n):'';
const err=(message,status=503)=>Object.assign(new Error(message),{status});
function context(body){
 const c=body.context&&typeof body.context==='object'?body.context:{};
 const notes=Array.isArray(c.notes)?c.notes.slice(0,3).flatMap(row=>Array.isArray(row)&&safeText(row[0],80)&&safeText(row[1],450)?[[safeText(row[0],80),safeText(row[1],450)]]:[]):[];
 const recent=Array.isArray(c.recent)?c.recent.slice(-4).flatMap(m=>['user','assistant'].includes(m?.role)&&safeText(m.content,450)?[{role:m.role,content:safeText(m.content,450)}]:[]):[];
 return {page:safeText(c.page,40),notes,selected:safeText(c.selected,400),recent};
}
function appendMessage(state,role,content,now,meta={}){
 state.messages??=[];const row={id:randomUUID(),role,content,at:now.toISOString(),...meta};state.messages.push(row);return row;
}
function addDelta(target,before,after,key){target[key]=Math.max(0,Number(target[key])||0)+Math.max(0,(Number(after[key])||0)-(Number(before[key])||0))}
export async function glassChat({owner,body,store,env,fetchImpl,headers,now,services,ops,statusStore}){
 const text=typeof body.text==='string'?body.text.trim():'';
 if(!text||text.length>2000)throw err('Message must be 1 to 2000 characters.',400);
 const image=validateVision(body.image);
 const purchaseResearch=body.purchaseResearch===true;
 const execution=!image&&!purchaseResearch?text.match(/^(?:jarvis[ ,]+)?(?:please )?(?:execute objective|(?:run|execute) (?:a )?private task)(?:\s*:\s*|\s+)(.+)$/i):null;
 const statusQuery=!image&&!purchaseResearch?text.match(/^(?:jarvis[ ,]+)?(?:please )?(?:check objective|status of objective)(?:\s*:\s*|\s+)(.+)$/i):null;
 const recall=!image&&!purchaseResearch?text.match(/^(?:(?:hey )?jarvis[ ,]+)?(?:please )?(?:(?:what do you remember|what have you saved|do you remember anything) about|(?:search|find)(?: my)? (?:notes|memories) (?:for|about)|recall memory|search memory for|what did i (?:tell|ask) you to remember about|what did i tell you about)(?:\s*:\s*|\s+)(.+)$/i):null;
 const objective=execution?.[1]?.trim();
 const planning=!image&&!purchaseResearch&&(body.planning===true||!!execution);
 const briefing=!image&&!purchaseResearch&&!planning&&body.businessBriefing===true;
 if(image&&purchaseResearch)throw err('Choose one operation.',400);
 const date=now(),day=dayKey(date);
 if(env.VERCEL==='1'&&!['supabase','redis'].includes(store.mode))throw err('Durable JARVIS storage is unavailable; model calls are paused.');
 if(!image&&!planning&&!briefing&&!purchaseResearch){
  const intent=quickIntent(text);
  if(intent){const result=await quickStatus({intent,owner,store,statusStore,day,now:date.getTime(),env,createTask});if(result)return result}
 }
 if(statusQuery){
  const query=statusQuery[1].trim();
  if(query.length<3||query.length>600||secret.test(query))throw err('Use a non-sensitive objective.',400);
  const checked=await ops?.privateObjectiveStatus?.({objective:query});
  return {reply:checked?.kind==='ready'?'No matching objective is recorded. Nothing was queued.':checked?.reply||'The private task queue is unavailable.',source:'private-objective',model:''};
 }
 if(recall){
  const query=recall[1].trim().replace(/[.?!]+$/,'');
  if(!owner||query.length<3||query.length>120||secret.test(query))throw err('Use a short non-sensitive memory query.',400);
  const state=typeof store.readSelected==='function'?await store.readSelected(day,['memory']):await store.read(day);
  const score=matcher(query);
  const rows=(state.memory||[]).filter(r=>r.owner===owner&&validApprovedNote(r.text))
    .map(r=>({r,score:score(r)})).filter(x=>x.score>0)
    .sort((a,b)=>b.score-a.score||String(b.r.at||'').localeCompare(String(a.r.at||''))).slice(0,5);
  if(body.voice===true&&rows.length){
   const note=rows[0].r.text.trim();
   const brief=note.length>200?note.slice(0,197).replace(/\s+\S*$/,'')+'…':note;
   return {reply:brief+(rows.length>1||note.length>200?' Open Memory for more.':''),source:'memory-recall',model:''};
  }
  return {reply:rows.length?rows.map(({r})=>r.text+' ('+(r.synced?'Obsidian sync verified':'saved in JARVIS; Obsidian sync pending')+')').join('\n'):'No matching owner-approved memory found.',source:'memory-recall',model:''};
 }
 if(execution){
  if(objective.length<3||objective.length>600||secret.test(objective))throw err('Use a non-sensitive objective of 3–600 characters.',400);
  const checked=await ops?.privateObjectiveStatus?.({objective});
  if(checked?.kind!=='ready')return {reply:checked?.reply||'The private task queue is unavailable. Nothing queued.',source:'private-objective',model:''};
  const plan=routinePrivatePlan(objective);
  if(plan){const result=await ops?.dispatchPrivateObjective?.({objective,plan});return {reply:result?.reply||'Private queue unavailable. Nothing queued.',source:'private-objective',model:''};}
 }
 // Explicit commands only. These do not invoke a model or execute a task.
 const correction=text.match(/^(?:jarvis[ ,]+)?(?:please )?correct memory:\s*(.+?)\s*=>\s*(.+)$/i);
 if(!image&&!purchaseResearch&&!planning&&!briefing&&correction){
  const old=correction[1].trim(),value=correction[2].trim();
  if(old.length<3||old.length>500||value.length<3||value.length>500||old===value||secret.test(old)||secret.test(value)||!validApprovedNote(value))throw err('Use two distinct non-sensitive memory statements (3–500 characters).',400);
  await store.update(day,state=>{
   state.memory??=[];
   const prior=state.memory.find(m=>m.text===old&&(!m.owner||m.owner===owner));
   if(!prior)throw err('Exact saved memory was not found. Nothing changed.',409);
   if(state.memory.some(m=>m.text===value&&(!m.owner||m.owner===owner)))throw err('The replacement already exists. Nothing changed.',409);
   state.memory=state.memory.filter(m=>m!==prior);
   state.memory.push({id:randomUUID(),at:date.toISOString(),kind:'correction',text:value,owner,synced:false,supersedes:prior.owner===owner?(prior.rev??prior.id):null});
   boundMemory(state);
  });
  return {reply:'Corrected the saved JARVIS memory. Previous conversation history is unchanged.',source:'memory-correction',model:''};
 }
 const memory=text.match(/^(?:jarvis[ ,]+)?(?:please )?(?:remember|save (?:this|a note)|make a note)(?: that)?[,: ]+(.+)$/i);
 const task=text.match(/^(?:please )?(?:create|add|queue|save) (?:a )?task[:, ]+(.+)$/i);
 if(!image&&!purchaseResearch&&!planning&&!briefing&&(memory||task)){
  const value=(memory||task)[1].trim();
  if(value.length<3||value.length>(memory?500:180)||secret.test(value)||(memory&&!validApprovedNote(value)))throw err('Use a short non-sensitive note or task title.',400);
  let answer;
  await store.update(day,state=>{
   appendMessage(state,'user',text,date);
   if(memory){state.memory??=[];if(!state.memory.some(m=>m.text===value&&m.owner===owner)){if(state.memory.length>=80)throw err('Memory is full. Existing notes were preserved.',409);state.memory.push({id:randomUUID(),at:date.toISOString(),kind:'instruction',text:value,owner,synced:false,supersedes:null})}boundMemory(state);answer='Saved to your JARVIS memory.'}
   else{const t=createTask(state,{title:value},env);answer='Saved task proposal: '+t.title+'. It is awaiting approval; nothing has been executed.'}
   appendMessage(state,'assistant',answer,date,{source:memory?'memory':'queue'});
  });
  return {reply:answer,source:memory?'memory':'queue',model:''};
 }
 if(/^(?:run worker|approve |reject )/i.test(text))throw err('Use the task approval and worker controls for execution.',400);
 // Reserve the existing engine's per-call hold before any provider call.
 const id=randomUUID(),hold=SPEND_CALL_HOLD_CENTS;
 let reserved=0;
 const saved=await store.update(day,state=>{
  const u=openUsage(state.usage,date);state.usage=u;
  if(u.glassHold&&Date.parse(u.glassHold.until)>date.getTime())throw err('A JARVIS response is already in progress. Try again shortly.',409);
  const link=connectionFor(env,u,date,headers);
  if(!link.connected)throw err(link.reason);
  reserved=Math.min(image?1:3,link.cap.cap-u.requests,Math.floor((link.ceiling.cents-u.spendCents)/hold),Math.floor((link.ceiling.monthlyCents-u.monthSpendCents)/hold));
  if(reserved<1)throw err('The configured AI spending or request ceiling has been reached.');
  u.requests+=reserved;recordSpend(u,reserved*hold,'glass-hold');u.glassHold={id,until:new Date(date.getTime()+90000).toISOString(),calls:reserved};
 });
 const working=structuredClone(saved),before=openUsage(working.usage,date);working.memory=(working.memory||[]).filter(m=>!m.owner||m.owner===owner);const proposals=[],delegations=[];if(owner)for(const r of rows(working,owner)){working.memory??=[];working.memory.push({id:r.rev,kind:'correction',text:r.key+' is '+r.value,at:r.at})}
 before.requests-=reserved;releaseSpend(before,reserved*hold,'glass-hold');delete before.glassHold;
 const initial=structuredClone(before);
 if(!image)appendMessage(working,'user',text,date);
 let thought;
 try{
  thought=await think({text:execution?'Prepare one bounded private plan using propose_delegated_work. Only knowledge, report, and desktop-draft are authorized. No browser checks, sending, publication, purchasing, trading, or external action. Do not claim completion. Objective: '+objective:planning?'Think carefully. Plan this objective with dependencies, verification criteria and approval boundaries. Use only supported actions. Objective: '+text:briefing?'Think carefully. Read current business records, distinguish confirmed facts from missing data, and prioritize three feasible next actions. No execution. Request: '+text:purchaseResearch?'Research only. Quote exact prices only from readable merchant evidence; unknown shipping or tax must be marked unknown. Never say checkout is connected or order placed. '+text:text,image,enableTools:!image,state:working,env,fetchImpl,now:date,headers,mode:body.voice===true&&!planning&&!briefing?'voice':'chat',toolAllow:purchaseResearch?['search_web','read_page']:briefing?['get_system_health','get_integrations','get_business_desk','get_business_workflows','get_business_metrics','list_records']:planning?['get_delegated_work','propose_delegated_work','get_business_desk','get_business_workflows','get_business_metrics','get_system_health','get_integrations','list_records','recall_memory','search_web','read_page']:READ_TOOLS,maxCalls:reserved,deadlineMs:38000,clientContext:context(body),toolCtx:{proposals,delegations,ownerText:text,state:working,env,fetchImpl,now:date,headers,storeMode:store.mode,services,ops}});
 }catch{thought={source:'unavailable',reply:'The intelligence engine could not finish this request.',usage:working.usage,error:'Engine unavailable.'}}
 const actual=thought.usage||working.usage;
 const success=thought.source==='gateway'&&typeof thought.reply==='string'&&thought.reply.trim();
 let reply=success?(delegations.length?'I have prepared a task plan for your review. Nothing has executed.':proposals.length?'I can prepare a private draft on Windows. Please review it first. Nothing has been queued or posted.':thought.reply.trim()):'';
 if(success&&execution){
  if(delegations.length!==1)reply='No single valid private plan was produced. Nothing queued.';
  else {
   try{const result=await ops?.dispatchPrivateObjective?.({objective,plan:delegations[0]});reply=result?.reply||'Private queue unavailable. Nothing queued.'}
   catch{reply='Queue write could not be confirmed. Repeat the exact objective to check status.'}
  }
 }
 await store.update(day,current=>{
  const u=openUsage(current.usage,date);current.usage=u;
  if(u.glassHold?.id!==id)throw err('Usage reservation changed. No reply was committed; try again.');
  delete u.glassHold;
  const used=Math.max(0,Number(actual.requests)-Number(initial.requests))||0;
  // Keep a conservative hold for failed provider attempts with unknown usage.
  const measured=Math.max(0,Number(actual.spendCents)-Number(initial.spendCents))||0;
  const failed=Object.entries(actual.byModel||{}).reduce((a,[m,row])=>a+Math.max(0,(row.errors||0)-(initial.byModel?.[m]?.errors||0)),0);
  const charged=measured+failed*hold;
  u.requests=Math.max(0,u.requests-reserved)+used;
  releaseSpend(u,reserved*hold,'glass-hold');recordSpend(u,charged,'glass-chat');
  for(const k of ['promptTokens','completionTokens'])addDelta(u,initial,actual,k);
  u.byModel??={};for(const [m,row] of Object.entries(actual.byModel||{})){u.byModel[m]??={requests:0,errors:0};for(const k of ['requests','errors'])addDelta(u.byModel[m],initial.byModel?.[m]||{},row,k)}
  u.errors=[...(u.errors||[]),...(actual.errors||[]).filter(x=>!(initial.errors||[]).some(y=>JSON.stringify(x)===JSON.stringify(y)))].slice(-20);
  if(success&&!image){appendMessage(current,'user',text,date);appendMessage(current,'assistant',reply,date,{source:'gateway',provider:thought.provider,model:thought.model,kind:thought.kind,toolsUsed:thought.toolsUsed||[]})}
 });
 if(!success){
  const e=String(thought.error||thought.reply||'');
  const message=/ceiling|daily model cap|spending|request cap/i.test(e)?'The configured AI limit is blocking replies.':/401|403|auth|credential|key/i.test(e)?'The AI Gateway authentication or model access failed.':/402|billing|credit/i.test(e)?'The AI Gateway billing or credit limit blocked the request.':/429|rate.limit/i.test(e)?'The AI Gateway is rate limited.':/timeout|abort|deadline/i.test(e)?'JARVIS ran out of response time.': 'The configured models did not return a verified answer.';
  throw err(message);
 }
 return {reply,delegation:execution?undefined:delegations[0],proposal:execution?undefined:proposals[0],source:'gateway',model:thought.model,toolsUsed:thought.toolsUsed||[]};
}
