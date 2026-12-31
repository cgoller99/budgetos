import {createHash} from 'node:crypto';
import {salesStatus,salesDraft} from './salesDesk.mjs';
import {agencyIdentity,agencyReplyIntent,prepareAgencyFollowup} from './agency-followup.mjs';
import {EXCLUSIONS} from './operator.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const excluded=value=>EXCLUSIONS.some(x=>x.test.test(value))||/atlantaautodiesel|reynolds(?:and)?sonsautomotive/i.test(String(value).replace(/[^a-z]/gi,''));
const active=(s,now)=>(s.revenueWork?.hidden||[]).filter(x=>x.until>+now).slice(-50);

// Rebuild from current records on every read so a withdrawal invalidates even a saved review.
export function revenueWork(state,now=new Date()){
 const s=state.settings||{},hidden=active(s,now),items=[];
 function add(kind,key,title,next,draft){
  const id=digest([kind,key,title,next,draft]);
  if(items.length<3&&!hidden.some(x=>x.id===id))items.push({kind,id,title,next,draft});
 }
 const shop=s.sources?.drivenest,age=+now-Date.parse(s.proactiveSourcesAt);
 if(age>=0&&age<=3600000&&shop?.connected===true&&shop.orderReadStatus==='complete'&&Number.isSafeInteger(shop.unfulfilled)&&shop.unfulfilled>0)
  add('orders',shop.unfulfilled,'DriveNest · '+shop.unfulfilled+' unfulfilled','Check open orders before new outreach.','Confirm payment and stock in Shopify. Check the promised shipping date and tracking before marking any order fulfilled.');

 const pending=new Set((state.drafts||[]).filter(d=>d.business==='website-agency'&&d.status==='needs-christian').map(d=>d.messageId));
 const latest=new Map(),blocked=new Set();
 for(const m of state.inbox||[]){
  const key=m.senderKey||agencyIdentity(m.from);
  if(!key)continue;
  const intent=agencyReplyIntent(m.text).kind;
  if(m.optOut||m.excluded||excluded(m.from)||['declined','opt-out'].some(x=>x===intent||x===m.intent))blocked.add(key);
  const time=Date.parse(m.repliedAt||m.at)||0;
  if(!latest.has(key)||latest.get(key).time<=time)latest.set(key,{m,time,kind:m.intent||intent});
 }
 const rank=k=>k==='acceptance'?0:k==='quote'?1:2;
 for(const [key,{m,kind}] of [...latest].sort(([,a],[,b])=>rank(a.kind)-rank(b.kind)||a.time-b.time)){
  if(blocked.has(key)||!m.messageId||!pending.has(m.messageId)||m.business!=='website-agency'||m.interested!==true)continue;
  const draft=prepareAgencyFollowup(kind,m.text);
  if(typeof draft==='string')add('reply',m.messageId,'Vexora · '+kind+' reply','Check the original email and agreed terms. Verify deposits manually.',draft);
 }
 const seen=new Set();
 for(const row of salesStatus(state).leads){
  if(items.length===3)break;
  const key=agencyIdentity(row.email);
  if(!key||row.blocked||latest.has(key)||seen.has(row.id)||excluded(row.name+' '+row.email))continue;
  seen.add(row.id);
  const d=salesDraft(state,row.id);
  if(d.row.blocked||d.row.email!==row.email)continue;
  add('offer',[row.id,row.previewId,key],d.subject,'Review the concept and contact details. Manual invoice only after written agreement.',d.text);
 }
 if(!items.length)add('campaign','bills','Buxme · 20-second video brief','Use a demo account and check the bill dates before recording.',
  '0–4s · Film a receipt. “Ever felt rich on payday and broke by Monday?”\n4–15s · Show Bills in Buxme. “Before you spend, check which bills are due before your next payday. Set that amount aside first.”\n15–20s · Show the app name. “Try it with your next paycheck in Buxme.”');
 const ids=items.map(x=>x.id),last=s.revenueWork;
 return {items,matched:!!last?.at&&JSON.stringify(ids)===JSON.stringify(last.ids),at:last?.at||null};
}

export function recordRevenueWork(state,now,id){
 const s=state.settings,hidden=active(s,now);
 if(id!==undefined){
  if(!revenueWork(state,now).items.some(x=>x.id===id))throw Object.assign(Error('Review changed. Refresh Tasks.'),{status:409});
  hidden.push({id,until:+now+86400000});
 }
 s.revenueWork={at:now.toISOString(),hidden:hidden.slice(-50)};
 s.revenueWork.ids=revenueWork(state,now).items.map(x=>x.id);
}
