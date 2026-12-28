import { createHash, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { EXCLUSIONS } from './operator.mjs';
import { agencyIdentity } from './agency-followup.mjs';
import { usableProspect } from './sources.mjs';
import { dayKey } from './routing.mjs';

const idPattern=/^[0-9a-f-]{36}$/;
const mailPattern=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const clean=(v,max=120)=>String(v??'').replace(/[\r\n]/g,' ').trim().slice(0,max);
const problem=(message,status=400)=>Object.assign(new Error(message),{status});
const mailKey=v=>clean(v,254).toLowerCase();
const price={total:500,deposit:250,balance:250,currency:'USD',scope:'One page, one revision; hosting separate.'};
const pending=new Set(['sending','sent','unknown','rejected']);
export function salesEligibility(state,lead){
 const email=mailKey(lead.email);
 if(lead.business!=='website-agency'||lead.stage!=='discovered'||!usableProspect(lead)||!/No website matched|unfinished|outdated|for sale/i.test(lead.evidence||'')||!mailPattern.test(email))return 'No verified public business email or checked website finding.';
 if(EXCLUSIONS.some(x=>x.test.test(lead.name)||x.test.test(email)))return 'Excluded prospect.';
 if((state.inbox||[]).some(m=>(m.optOut===true||/\b(unsubscribe|stop emailing|remove me|do not contact|opt out)\b/i.test(m.text||''))&&(mailKey(m.from).includes(email)||m.senderKey===agencyIdentity(email))))return 'Opt-out recorded.';
 if((state.leads||[]).some(l=>mailKey(l.email)===email&&(l.contacted===true||['contacted','responded','closed'].includes(l.stage))))return 'Contact or subsequent stage already recorded; review before another email.';
 if(Object.values(state.salesOutreach||{}).some(x=>mailKey(x.email)===email&&pending.has(x.status)))return 'An outreach attempt already exists. No repeat send.';
 if((state.leads||[]).filter(l=>mailKey(l.email)===email).length!==1)return 'Duplicate or ambiguous recipient.';
 return '';
}
export function salesStatus(state,env={}){
 const from=clean(env.JARVIS_VEXORA_FROM,254);
 const replyTo=clean(env.JARVIS_VEXORA_REPLY_TO,254);
 const postal=clean(env.JARVIS_VEXORA_POSTAL_ADDRESS,350);
 const blockers=[];
 if(!env.RESEND_API_KEY?.trim())blockers.push('Resend API credential');
 if(!from||!mailPattern.test(from))blockers.push('Verified Vexora sender address');
 if(!mailPattern.test(replyTo))blockers.push('Vexora reply-to mailbox');
 if(!postal)blockers.push('Business postal address');
 const rows=(state.leads||[]).filter(l=>l.business==='website-agency').map(l=>{
  const p=(state.previews||[]).find(p=>p.leadId===l.id);
  if(!p||!idPattern.test(p.id)||!idPattern.test(l.id)||!mailPattern.test(mailKey(l.email)))return null;
  const last=state.salesOutreach?.[l.id];
  return {id:l.id,name:clean(l.name),email:mailKey(l.email),previewId:p.id,previewPath:'/jarvis/api/sales/'+l.id+'/concept',approved:!!p.salesConceptApprovedAt,sharePath:p.salesConceptApprovedAt&&/^[A-Za-z0-9_-]{43}$/.test(p.salesToken||'')?'/jarvis/share/'+p.salesToken:null,
   stage:l.stage,blocked:salesEligibility(state,l),outreach:last?{status:last.status,at:last.at}:null,price};
 }).filter(Boolean);
 const eligible=(state.leads||[]).filter(l=>idPattern.test(l.id)&&!salesEligibility(state,l));
 const eligibleUnprepared=eligible.filter(l=>!(state.previews||[]).some(p=>p.leadId===l.id)).length;
 return {leads:rows,pipeline:{eligibleUnprepared,eligiblePrepared:eligible.length-eligibleUnprepared},mail:{ready:!blockers.length,blockers},payment:{ready:false,reason:'Vexora payment account and verified customer acceptance required. No charge or invoice is created.'}};
}
export function salesDraft(state,id){
 const row=salesStatus(state).leads.find(l=>l.id===id);
 if(!row)throw problem('No matching saved lead and preview.',404);
 const lead=(state.leads||[]).find(l=>l.id===id);
 const preview=(state.previews||[]).find(p=>p.leadId===id);
 // The concept does not use private research notes or imply a working quote system.
 return {lead,preview,row,subject:'One-page website concept for '+row.name,
   text:'Hi, it’s Christian from Vexora Digital. I have a simple one-page website concept for '+row.name+' that shows how customers could request a quote from their phone.\n\nIf you like the concept, I can build the finished page for $500: $250 to start and $250 when you approve it. That includes one revision; hosting is separate. If you are interested, reply by email with your requirements and I can send a written quote. No call needed.\n\nChristian\nVexora Digital\nReply STOP to opt out.'};
}
export function approveSalesConcept(state,id,body,date){
 const d=salesDraft(state,id);
 if(body.confirm!=='approve-one-concept'||body.previewId!==d.preview.id)throw problem('Review the exact concept before sharing.');
 if(d.row.blocked)throw problem(d.row.blocked,409);
 if(!d.preview.salesConceptApprovedAt||!/^[A-Za-z0-9_-]{43}$/.test(d.preview.salesToken||'')){
  d.preview.salesConceptApprovedAt=date.toISOString();
  d.preview.salesToken=randomBytes(32).toString('base64url');
 }
 return {approved:true,sharePath:'/jarvis/share/'+d.preview.salesToken};
}
export function salesPreviewForToken(previews,token){
 if(!/^[A-Za-z0-9_-]{43}$/.test(token||''))return null;
 const given=Buffer.from(token);
 return (previews||[]).find(p=>p.salesConceptApprovedAt&&/^[A-Za-z0-9_-]{43}$/.test(p.salesToken||'')&&timingSafeEqual(Buffer.from(p.salesToken),given))||null;
}
export function salesConceptDocument(preview){
 const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const name=escape(clean(preview.prospect));
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+name+' | Website concept</title><style>*{box-sizing:border-box}body{margin:0;font:16px system-ui;background:#f4f5f1;color:#16261f}header,main,footer{padding:24px max(24px,calc((100vw - 920px)/2))}header{background:#17392c;color:white}h1{font-size:clamp(36px,7vw,64px);line-height:1.05}h2{font-size:28px}small{letter-spacing:2px}article{background:white;border:1px solid #d7dfd8;border-radius:20px;padding:24px;margin:18px 0}label{display:block;margin-top:14px}input,textarea,button{font:inherit;display:block;width:100%;padding:12px;border:1px solid #cdd8d0;border-radius:10px;margin-top:6px}button{background:#17392c;color:white;border:0}footer{font-size:13px;color:#4c6055}</style><header><small>DESIGN CONCEPT · NOT LIVE</small><h1>'+name+'</h1><p>A simple way for customers to get in touch about their next project.</p></header><main><article><h2>Request a quote</h2><p>Illustrative layout only. No information is submitted or collected.</p><label>Name<input disabled placeholder="Your name"></label><label>Contact<input disabled placeholder="Phone or email"></label><label>Project<textarea disabled placeholder="Tell us about your project"></textarea></label><button disabled>Request a quote — preview</button></article><article><h2>Built for mobile</h2><p>Suggested one-page layout with clear contact options and a streamlined quote request. Services, business details, photos and contact methods will be confirmed with the owner before launch.</p></article></main><footer>Private concept by Vexora Digital. Not an official business website or a functioning quote form.</footer></html>';
}
export async function sendSalesOutreach({store,env,fetchImpl,now,id,body}){
 if(body.confirm!=='send-one-vexora-offer'||body.leadId!==id)throw problem('Explicit approval for this exact prospect is required.');
 if(env.VERCEL==='1'&&!['supabase','redis'].includes(store.mode))throw problem('Durable store required.',503);
 const date=now(),day=dayKey(date),attempt=randomUUID();
 let draft,token,email,from,replyTo,postal;
 await store.update(day,state=>{
  const status=salesStatus(state,env);
  if(!status.mail.ready)throw problem('Missing: '+status.mail.blockers.join(', ')+'. Nothing sent.',503);
  draft=salesDraft(state,id);
  const reason=salesEligibility(state,draft.lead);if(reason)throw problem(reason,409);
  email=draft.row.email;if(mailKey(body.email)!==email)throw problem('Recipient changed. Review before sending.',409);
  if(body.previewId!==draft.preview.id||body.subject!==draft.subject||body.text!==draft.text)throw problem('Preview changed. Review before sending.',409);
  if(!draft.preview.salesConceptApprovedAt)throw problem('Review and approve the concept before outreach.',409);
  token=draft.preview.salesToken;
  if(!/^[A-Za-z0-9_-]{43}$/.test(token||''))throw problem('Approved concept link is unavailable.',409);
  from=clean(env.JARVIS_VEXORA_FROM,254);replyTo=mailKey(env.JARVIS_VEXORA_REPLY_TO);postal=clean(env.JARVIS_VEXORA_POSTAL_ADDRESS,350);
  state.salesOutreach??={};
  state.salesOutreach[id]={attempt,email,status:'sending',at:date.toISOString()};
 });
 const text=draft.text+'\nConcept: https://buxme.co/jarvis/share/'+token+'\n'+postal;
 const key=createHash('sha256').update('vexora:'+id+':'+attempt).digest('hex');
 let status='unknown',providerId='';
 try{
  const response=await fetchImpl('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY.trim(),'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({from,to:[email],reply_to:replyTo,subject:draft.subject,text}),signal:AbortSignal.timeout(12000)});
  if(response.ok){const result=await response.json();if(typeof result.id==='string'&&result.id){status='sent';providerId=clean(result.id,100)}}
  else if([400,401,403,422].includes(response.status))status='rejected';
 }catch{}
 await store.update(day,state=>{
  const record=state.salesOutreach?.[id];if(!record||record.attempt!==attempt)throw problem('Send outcome needs manual reconciliation.',409);
  record.status=status;record.providerId=providerId;
  if(status==='sent'){const lead=state.leads.find(l=>l.id===id);if(lead){lead.contacted=true;lead.stage='contacted'}state.logs??=[];state.logs.push({id:randomUUID(),at:new Date().toISOString(),level:'info',message:'One Vexora offer accepted by the mail provider for '+draft.row.name+'. Delivery and payment are unconfirmed.',taskId:null})}
 });
 return {status,providerAccepted:status==='sent',delivered:false,depositPaid:false,note:status==='unknown'?'Provider outcome unconfirmed; automatic retry blocked.':status==='sent'?'Provider accepted the email; delivery and payment are not verified.':'Provider rejected the email.'};
}
