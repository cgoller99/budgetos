import {verifiedDaily} from './owner-notices.mjs';
import {randomBytes,createHash} from 'node:crypto';
import {proposalEnvelope} from './approval.mjs';
import {businessOps} from './business-ops.mjs';
import {dayKey} from './routing.mjs';
import {decisionOptions,validDecision} from './daily-reasoning.mjs';
import {LIVE_LIMIT,canMakeRoom,makeRoom} from './delegation-history.mjs';

export const POLICY='daily-private-business-v1';
const FRESH_MS=150000;
const pending=row=>row.status==='approved';
const isToday=(row,owner,day)=>row.owner===owner&&row.authorization?.policy===POLICY&&row.authorization?.day===day;
function eligibility(state,now,day){
 const s=state.settings||{},h=s.pcHeartbeat,age=+now-Number(h?.at);
 if(typeof h?.owner!=='string'||!h.owner||h.protocol!==12||!Number.isFinite(age)||age<0||age>FRESH_MS)return {reason:'Paired Windows worker not recently verified'};
 const owner=h.owner,jobs=s.delegations||[];
 const key=createHash('sha256').update(owner).digest('hex');
 if(s.delegationControls?.[key]?.paused===true)return {reason:'Owner paused Windows execution'};
 if(jobs.some(row=>isToday(row,owner,day)))return {reason:'Daily private task already recorded'};
 if(jobs.some(row=>row.owner===owner&&pending(row)))return {reason:'Existing approved task has priority'};
 if(!canMakeRoom(s,owner,now))return {reason:'Delegation queue capacity reached'};
 return {owner,archiveNeeded:jobs.length>=LIVE_LIMIT};
}
// Only this fixed allowlist is covered by the owner-authorized standing policy.
// No model, user-provided text, untrusted prospect content, network write, external
// message, payment, publication, browser operation, or shell command is authorized.
export function dailyPlan(snapshot,env,now,choice=null){
 const priority=businessOps(snapshot,env,now).nextPriority;
 const selected=validDecision(choice,decisionOptions(snapshot,env,now).options)?choice:null;
 const brand=selected?.brand||(priority==='Vexora Digital'?'Vexora':priority==='DriveNest'?'DriveNest':'Buxme');
 const kind=selected?.kind||(brand==='Buxme'?'campaign':'review');
 return {objective:'Daily private '+brand+' business review '+dayKey(now),steps:[
  {id:'approved-knowledge',role:'research',tool:'knowledge',args:{query:brand+' approved business preferences and instructions'},after:[]},
  {id:'private-report',role:'business',tool:'report',args:{brand,kind},after:['approved-knowledge']}
 ]};
}
export async function scheduleDailyBusinessReview({queue,snapshot,env={},now=new Date(),reasoner=null}){
 if(env.JARVIS_DAILY_PRIVATE_WORK!=='true'||!queue||queue.mode!=='supabase')return {queued:false,reason:'Private daily policy disabled or durable queue unavailable'};
 const day=dayKey(now);
 try{
  const prior=await queue.readSelected(day,['settings.pcHeartbeat','settings.delegationControls','settings.delegations']);
  const first=eligibility(prior,now,day);
  if(!first.owner)return {queued:false,reason:first.reason};
  const history=(prior.settings?.delegations||[]).filter(j=>j.owner===first.owner);
  const {options}=decisionOptions(snapshot,env,now);
  const recent=history.map(j=>verifiedDaily(j,first.owner)).filter(r=>r&&r.day<day);
  let decision=null;
  if(options.length===1)decision={choice:options[0]};
  else if(new Set(recent.map(r=>r.day)).size>=2){
   // Tie order favours sales prospecting. Only bound, completed daily work counts.
   const last=brand=>recent.filter(r=>r.brand===brand).map(r=>r.day).sort().at(-1)||'';
   const brand=['Vexora','DriveNest','Buxme'].sort((a,b)=>last(a).localeCompare(last(b)))[0];
   decision={choice:options.find(x=>x.brand===brand)};
  }else if(!first.archiveNeeded&&typeof reasoner==='function')decision=await reasoner(history);
  if(decision?.pending)return {queued:false,reason:'Daily planning already in progress'};
  const plan=dailyPlan(snapshot,env,now,decision?.choice),id=randomBytes(16).toString('hex');
  let result={queued:false,reason:'Queue changed'};
  await queue.update(day,state=>{
   const next=eligibility(state,now,day);
   if(!next.owner||next.owner!==first.owner){result={queued:false,reason:next.reason||'Paired owner changed'};return;}
   if(!makeRoom(state.settings,next.owner,now)){result={queued:false,reason:'Delegation history capacity reached; no history removed'};return;}
   const envelope=proposalEnvelope(next.owner,plan,id,+now+3600000);
   state.settings.delegations??=[];
   state.settings.delegations.push({...envelope,id,owner:next.owner,status:'approved',approvedAt:+now,authorization:{policy:POLICY,day,scope:'knowledge-and-private-report-only',planningSource:decision?.source==='model'?'model':'fixed-policy'}});
   result={queued:true,id,brand:plan.steps[1].args.brand,policy:POLICY,externalActions:false,modelCalls:decision?.modelCalls||0,planningSource:decision?.source==='model'?'model':'fixed-policy'};
  });
  return result;
 }catch{return {queued:false,reason:'Private task queue unavailable; no completion claimed'};}
}
