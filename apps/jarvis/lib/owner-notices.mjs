import {ownerKey} from './phase4.mjs';
import {bindingMatches} from './approval.mjs';

const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function verifiedDaily(row,owner){
 const a=row?.authorization,steps=row?.plan?.steps;
 if(!owner||row?.owner!==owner||row.status!=='completed'||!digest(row.sha)||row.bindingVersion!==2||
    a?.policy!=='daily-private-business-v1'||a.scope!=='knowledge-and-private-report-only'||!/^\d{4}-\d{2}-\d{2}$/.test(a.day)||
    steps?.length!==2||steps[0]?.tool!=='knowledge'||steps[1]?.tool!=='report'||
    !bindingMatches(owner,row.plan,row.nonce,row.expires,row.receipt,2))return null;
 const {brand,kind}=steps[1].args;
 if(!['Vexora','DriveNest','Buxme'].includes(brand)||!(kind==='review'||brand==='Buxme'&&kind==='campaign'))return null;
 if(row.plan.objective!=='Daily private '+brand+' business review '+a.day)return null;
 return {brand,kind,day:a.day};
}

export async function ownerNotices({access,request,store,queue,day,now,json}){
 const owner=access?.userId;
 if(access?.buxme!=='required'||!owner||access.role==='manager')return json({},403);
 if(request.method!=='GET')return json({},405);
 const fields=['tasks','settings.reminders'],jobs=['settings.delegations'];
 const read=(db,keys)=>db.readSelected?db.readSelected(day,keys):db.read(day);
 const [state,work]=store===queue?[await read(store,fields.concat(jobs))]:await Promise.all([read(store,fields),read(queue,jobs)]);
 const events=[];
 let pending=false,nextDue=null;
 for(const r of state.settings?.reminders?.[ownerKey(owner)]||[]){
  if(r.done||!Number.isSafeInteger(r.due))continue;
  if(r.due>now){nextDue=Math.min(nextDue??Infinity,r.due-now);continue}
  events.push({id:'reminder:'+r.id,type:'reminder',title:r.title});
 }
 for(const t of state.tasks||[]){
  if(t.pc?.owner!==owner)continue;
  if(t.status==='pc_pending')pending=true;
  if(t.status==='completed'&&digest(t.pc.sha))events.push({id:'draft:'+t.pc.id,type:'draft'});
 }
 for(const j of (work??state).settings?.delegations||[]){
  if(j.owner!==owner)continue;
  if(j.status==='approved')pending=true;
  if(j.status==='failed')events.push({id:'failure:'+j.id,type:'failure'});
  if(j.status==='completed'&&digest(j.sha))events.push({id:'job:'+j.id,type:'job'});
 }
 return json({events,pending,nextDue});
}
