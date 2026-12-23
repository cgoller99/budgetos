import {randomUUID} from 'node:crypto';
import {businessOps} from './business-ops.mjs';
import {connectionFor,think} from './brain.mjs';
import {dayKey,openUsage,overSpendTarget,recordSpend,releaseSpend,SPEND_CALL_HOLD_CENTS,MODEL_CATALOG} from './routing.mjs';
const SOURCE='daily-private-reasoning';
const HOLD=SPEND_CALL_HOLD_CENTS;
const OPTIONS=[{brand:'Buxme',kind:'campaign'},{brand:'Buxme',kind:'review'},{brand:'Vexora',kind:'review'},{brand:'DriveNest',kind:'review'}];
export function decisionOptions(snapshot,env,now){
 const info=businessOps(snapshot,env,now);
 const locked=info.nextPriority==='Vexora Digital'?'Vexora':info.nextPriority==='DriveNest'?'DriveNest':null;
 return {options:OPTIONS.filter(x=>!locked||x.brand===locked),priority:info.nextPriority,sourceFresh:info.sourceFresh,summary:info.workflows.map(w=>({brand:w.brand,status:w.status,evidence:w.evidence}))};
}
export function validDecision(choice,options){
 return !!choice&&typeof choice==='object'&&!Array.isArray(choice)&&Object.keys(choice).sort().join(',')==='brand,kind'&&options.some(x=>x.brand===choice.brand&&x.kind===choice.kind);
}
function previousEvidence(history){
 return (history||[]).filter(r=>r.authorization?.policy==='daily-private-business-v1'&&['completed','failed','cancelled'].includes(r.status)).slice(-3).map(r=>{
  const a=r.plan?.steps?.find(s=>s.tool==='report')?.args;
  return {brand:OPTIONS.some(x=>x.brand===a?.brand)?a.brand:'unknown',result:r.status==='completed'&&/^[a-f0-9]{64}$/.test(r.sha||'')?'signed-completion':r.status==='completed'?'unverified':r.status};
 });
}
/** One cheap planning call per Eastern day, using the existing durable usage ledger.
 * The model selects only a fixed private-work option; it cannot execute or add tools.
 * A failed or abandoned attempt is not retried, and retains its conservative hold.
 */
export async function reasonDaily({store,snapshot,env={},now=new Date(),history=[],fetchImpl=fetch,headers,thinkImpl=think}){
 const day=dayKey(now),input=decisionOptions(snapshot,env,now);
 if(env.JARVIS_ADAPTIVE_DAILY_PLAN!=='true'||store?.mode!=='supabase'||input.options.length===1)return {source:'fixed-policy',modelCalls:0};
 const id=randomUUID(),modelEnv={...env,JARVIS_ROUTINE_MODEL:MODEL_CATALOG.background};
 let reserved=null,result={source:'fixed-policy',modelCalls:0};
 try{
  await store.update(day,s=>{
   reserved=null;result={source:'fixed-policy',modelCalls:0};s.settings??={};
   const existing=s.settings.dailyReasoning;
   if(existing?.day===day){
    if(existing.status==='reserved'&&existing.until>+now){result={pending:true,source:'pending',modelCalls:0};return;}
    if(existing.status==='ready'&&validDecision(existing.choice,input.options)){result={choice:existing.choice,source:'model',modelCalls:0};return;}
    return;
   }
   const u=openUsage(s.usage,now);
   const connection=connectionFor(modelEnv,u,now,headers);
   if(!connection.connected||overSpendTarget({spentCents:u.spendCents,monthSpentCents:u.monthSpendCents,now})||(u.glassHold&&Date.parse(u.glassHold.until)>+now))return;
   const start=structuredClone(u);delete start.taskCache;delete start.glassHold;
   s.usage=u;u.requests++;recordSpend(u,HOLD,SOURCE);
   s.settings.dailyReasoning={day,id,status:'reserved',until:+now+90000};
   reserved=start;
  });
  if(!reserved)return result;
  let response;
  try{
   const prompt='Select exactly one allowed private business task to prioritize progress toward the owner goal. Use only the factual status below. Previous signed completion confirms execution, not revenue. Favor urgent work, otherwise useful non-repetitive action. Return ONLY a JSON object with brand and kind from the allowed options. No outside action is authorized. Data: '+JSON.stringify({...input,previous:previousEvidence(history)});
   response=await thinkImpl({text:prompt,state:{usage:structuredClone(reserved),tasks:[],memory:[],messages:[]},env:modelEnv,fetchImpl,headers,now,kind:'routine',mode:'task',enableTools:false,maxCalls:1,deadlineMs:9000});
  }catch{}
  let choice=null;
  try{const value=JSON.parse(response?.reply||'');if(response?.source==='gateway'&&validDecision(value,input.options))choice=value;}catch{}
  const actual=response?.usage;
  const used=actual?Math.min(1,Math.max(0,Number(actual.requests)-Number(reserved.requests))):1;
  const measured=actual?Math.max(0,Number(actual.spendCents)-Number(reserved.spendCents))||0:0;
  const charge=used&&(!actual||response.source!=='gateway'||!measured)?HOLD:measured;
  await store.update(day,s=>{
   if(s.settings?.dailyReasoning?.id!==id||s.settings.dailyReasoning.status!=='reserved')throw Error('Planning reservation changed');
   const u=openUsage(s.usage,now);s.usage=u;
   releaseSpend(u,HOLD,SOURCE);recordSpend(u,charge,SOURCE);
   if(!used)u.requests=Math.max(0,u.requests-1);
   if(actual){
    for(const k of ['promptTokens','completionTokens'])u[k]=(Number(u[k])||0)+Math.max(0,(Number(actual[k])||0)-(Number(reserved[k])||0));
    for(const [m,row] of Object.entries(actual.byModel||{})){u.byModel[m]??={requests:0,errors:0};for(const k of ['requests','errors'])u.byModel[m][k]=(Number(u.byModel[m][k])||0)+Math.max(0,(Number(row[k])||0)-(Number(reserved.byModel?.[m]?.[k])||0));}
   }
   s.settings.dailyReasoning={day,id,status:choice?'ready':'fallback',...(choice?{choice}:{}),calls:used,costCents:charge,model:MODEL_CATALOG.background};
  });
  return choice?{choice,source:'model',modelCalls:used}:{source:'fixed-policy',modelCalls:used};
 }catch{return {source:'fixed-policy',modelCalls:reserved?1:0};}
}
