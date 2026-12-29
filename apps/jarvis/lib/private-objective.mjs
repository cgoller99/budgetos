import {createHash,randomBytes} from 'node:crypto';
import {proposalEnvelope} from './approval.mjs';
import {proposePlan} from './plan-tool.mjs';
import {dayKey} from './routing.mjs';
import {allDelegations,canMakeRoom,makeRoom} from './delegation-history.mjs';

export const POLICY='owner-private-objective-v1';
const fields=['settings.pcHeartbeat','settings.delegationControls','settings.delegations','settings.delegationArchive'];
const tools=new Set(['knowledge','report','desktop-draft']);
const normalize=v=>String(v||'').trim().replace(/\s+/g,' ').toLowerCase();
const hash=v=>createHash('sha256').update(v).digest('hex');
const blocked=reply=>({kind:'blocked',reply});
function status(state,owner,objective,now){
 const settings=state.settings||{},jobs=allDelegations(settings);
 const key=hash(JSON.stringify([owner,normalize(objective)]));
 const paused=settings.delegationControls?.[hash(owner)]?.paused===true;
 const prior=jobs.find(j=>j.owner===owner&&(j.authorization?.key===key||normalize(j.plan?.objective)===normalize(objective)));
 if(prior){
  const verified=prior.status==='completed'&&/^[a-f0-9]{64}$/.test(prior.sha||'');
  const label=verified?'completed with a signed manifest':prior.status==='completed'?'unverified':prior.status==='approved'?(paused?'paused':'queued or running'):prior.status;
  return {kind:'existing',id:prior.id,verified,reply:'That objective is already recorded: '+label+'. No duplicate queued. Open Tasks to inspect its steps.'};
 }
 if(paused)return blocked('Windows execution is paused. Resume it in Tasks before requesting new private work.');
 const h=settings.pcHeartbeat,age=+now-Number(h?.at);
 if(h?.owner!==owner||h.protocol!==12||!Number.isFinite(age)||age<0||age>150000)return blocked('The paired Windows worker has not been verified recently. Nothing queued.');
 if(!canMakeRoom(settings,owner,now))return blocked('The task queue is at capacity. Nothing queued.');
 return {kind:'ready',key};
}
function enabled(queue,owner,objective,env){
 return queue?.mode==='supabase'&&typeof owner==='string'&&owner.length&&typeof objective==='string'&&objective.trim().length>=3&&objective.length<=600&&!!env.JARVIS_PC_PUBLIC_KEY;
}
export async function inspectPrivateObjective({queue,owner,objective,env={},now=new Date()}){
 if(!enabled(queue,owner,objective,env))return blocked('A paired durable Windows queue and a valid objective are required. Nothing queued.');
 try{return status(await queue.readSelected(dayKey(now),fields),owner,objective,now)}catch{return blocked('The private task queue is unavailable. Nothing queued.')}
}
export async function dispatchPrivateObjective({queue,owner,objective,plan,env={},now=new Date()}){
 if(!enabled(queue,owner,objective,env))return blocked('The paired durable queue is unavailable. Nothing queued.');
 let validated;
 try{
  validated=proposePlan(plan).plan;
  if(!validated.steps.every(s=>tools.has(s.tool)))throw Error('Review required');
  validated=proposePlan({...validated,objective:objective.trim()}).plan;
 }catch{return blocked('The proposed work is outside private execution scope or invalid. Nothing queued. Use Plan objective for manual review.')}
 const id=randomBytes(16).toString('hex');
 let result=blocked('Queue changed; nothing queued.');
 try{
  await queue.update(dayKey(now),state=>{
   const check=status(state,owner,objective,now);
   if(check.kind!=='ready'){result=check;return;}
   if(!makeRoom(state.settings,owner,now)){result=blocked('Delegation history capacity reached. Nothing queued.');return;}
   const envelope=proposalEnvelope(owner,validated,id,+now+3600000);
   state.settings.delegations??=[];
   state.settings.delegations.push({...envelope,id,owner,status:'approved',approvedAt:+now,authorization:{policy:POLICY,key:check.key,scope:'knowledge-report-desktop-draft-only'}});
   result={kind:'queued',id,reply:'Queued '+validated.steps.length+' private steps for the paired Windows worker. Nothing is verified complete yet. Open Tasks or repeat this exact objective for its status. No external action was authorized.'};
  });
  return result;
 }catch{return blocked('A queue write could not be confirmed. Repeat the exact objective to check its status before retrying.')}
}
export function routinePrivatePlan(objective){
 const match=String(objective||'').trim().match(/^(?:prepare|create) (?:a )?(?:private )?(Buxme|Vexora|DriveNest) (campaign|checklist)\s*[.!]?$/i);
 if(!match)return null;
 const brand=['Buxme','Vexora','DriveNest'].find(b=>b.toLowerCase()===match[1].toLowerCase());
 return {objective,steps:[{id:'report',role:'business',tool:'report',args:{brand,kind:match[2].toLowerCase()==='campaign'?'campaign':'review'},after:[]}]};
}
