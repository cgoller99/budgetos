import {createHash} from 'node:crypto';
const MS=60000;
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
const dayKey=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const terminal=new Set(['completed','rejected','failed','cancelled']);
export function proactiveReview(state,now=new Date()){
 const at=now.toISOString(),day=dayKey(now),settings=state.settings||{},sources=settings.sources||{},items=[];
 const checked=stamp(settings.proactiveSourcesAt),fresh=checked!==null&&checked<=now.getTime()&&now.getTime()-checked<=60*MS;
 const add=(id,business,priority,title,evidence,next,kind='review')=>items.push({id,business,priority,title,evidence,next,kind});
 const waiting=(state.drafts||[]).filter(d=>d.business==='website-agency'&&d.status==='needs-christian').length;
 if(waiting)add('agency-replies','Vexora Digital',100,'Review saved prospect replies',waiting+' reply draft(s) awaiting owner review. Sending is not verified.','Review the existing drafts; confirm requirements and quote. Do not create duplicate outreach.');
 const due=(state.tasks||[]).filter(t=>!terminal.has(t.status)&&stamp(t.dueAt)!==null&&stamp(t.dueAt)<=now.getTime()).length;
 if(due)add('due-tasks','Operations',95,'Review overdue tasks',due+' nonterminal task(s) have reached a recorded due date.','Review existing tasks and resolve blockers before proposing more.');
 const issues=(state.issues||[]).filter(i=>i.status==='open').length;
 if(issues)add('open-issues','Operations',90,'Investigate open issues',issues+' recorded open issue(s).','Inspect the existing issue records; propose a repair with acceptance criteria.');
 const shop=sources.drivenest||{},growth=sources.buxme||{},research=sources.research||{},connections=settings.connections||{};
 if(fresh){
  if(shop.connected===true&&(shop.orderReadStatus!=='complete'||count(shop.unfulfilled)===null))add('shopify-orders-unknown','DriveNest',87,'Verify Shopify order status',shop.orderReadStatus==='partial'?'The Shopify order check returned only part of the list.':'The latest Shopify check did not verify the order count.','Review the existing Shopify read permissions or order list. No order was changed.','blocked');
  if(shop.connected===true&&shop.orderReadStatus==='complete'&&count(shop.unfulfilled)>0)add('unfulfilled','DriveNest',98,'Review unfulfilled orders',shop.unfulfilled+' unfulfilled order(s) in the recorded Shopify check.','Review actual order and supplier records; confirm fulfillment requirements. Do not purchase or change an order.');
  if(shop.connected!==true)add('shopify-block','DriveNest',80,'Restore Shopify data access','The latest recorded Shopify check did not confirm connection.','Review the integration connection; verify order and product data before making changes.','blocked');
  else if(shop.supplierVerified!==true)add('supplier-block','DriveNest',85,'Verify supplier fulfillment','Supplier fulfillment is not verified in the latest source snapshot.','Confirm stock, destination shipping, and delivered cost; do not publish or purchase.','blocked');
  if(growth.connected!==true)add('buxme-block','Buxme',72,'Restore subscription reporting','The latest Buxme source check did not confirm connection.','Inspect the reporting integration without changing accounts.','blocked');
  else add('buxme-growth','Buxme',55,'Review subscription growth',count(growth.subscriptions)===null?'Buxme source connected; subscription count unavailable.':growth.subscriptions+' subscriptions in the latest recorded source.','Compare verified metrics and propose one measurable growth experiment.');
  if(connections.gmail?.connected!==true)add('inbox-block','Vexora Digital',82,'Verify agency inbox access','The latest recorded source snapshot does not confirm inbox access.','Restore the existing inbox connection before claiming new replies were checked.','blocked');
  const leads=count(research.discovered);
  if(research.day===day&&research.successful===true&&leads>0)add('agency-leads','Vexora Digital',65,'Qualify existing discovered prospects',leads+' discovered prospects recorded today; not confirmed customers.','Review saved source evidence and existing drafts. Do not duplicate outreach.');
 }else add('source-freshness','Operations',88,'Refresh business evidence',checked===null?'No timestamped business source snapshot has been recorded.':'Latest recorded business source snapshot is older than 60 minutes or invalid.','Wait for or verify an existing authenticated business check; do not infer live metrics.','blocked');
 const failed=(state.tasks||[]).filter(t=>t.status==='failed').length;
 if(failed)add('failed-tasks','Operations',70,'Diagnose failed tasks',failed+' recorded failed task(s).','Inspect failure evidence, fix the cause, and seek approval for a revised plan.');
 const approved=(state.tasks||[]).filter(t=>t.status==='approved').length;
 if(approved)add('approved-work','Operations',60,'Review approved work',approved+' task(s) already approved.','Use the existing queue; do not dispatch a duplicate.');
 items.sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
 const top=items.slice(0,8);
 return {version:1,at,day,sourceCheckedAt:checked===null?null:new Date(checked).toISOString(),sourceFresh:fresh,items:top,signature:digest(top),externalActions:false,modelCalls:0,lastScheduledCompletion:settings.lastHostedResult?.finished===true?settings.lastHostedResult.at:null};
}
export function recordProactiveReview(state,now=new Date()){
 state.settings??={};const review=proactiveReview(state,now),prior=state.settings.proactiveReview;
 const changed=prior?.signature!==review.signature||prior?.day!==review.day;
 state.settings.proactiveReview=review;
 if(changed){
 const history=Array.isArray(state.settings.proactiveHistory)?state.settings.proactiveHistory:[];
 state.settings.proactiveHistory=[...history,{at:review.at,day:review.day,signature:review.signature,top:review.items.slice(0,3).map(x=>({id:x.id,title:x.title,evidence:x.evidence}))}].slice(-12);
 }
 return review;
}
