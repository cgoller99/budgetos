import {pickupDelay} from './inbox.mjs';
const ACCOUNT='christiangoller99@gmail.com';
const LABEL='Label_5';
const MAX_AGE=3*60*60*1000, CHECK_MS=30*60*1000, PER_RUN=10;
const id=/^[A-Za-z0-9._:-]{6,100}$/;
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const validTime=(now,t)=>{const n=Date.parse(t);return Number.isFinite(n)&&n<=+now+120000&&+now-n<=MAX_AGE};
function normalize(key,row,now){
 if(!row||row.source!=='gmail-vexora-verified'||row.mailbox!==ACCOUNT||row.labelId!==LABEL||row.messageId!==key||!id.test(key)||!id.test(row.threadId||''))return null;
 const from=clean(row.from,120).replace(/[\r\n]/g,' '),senderEmail=clean(row.senderEmail,254).toLowerCase(),replyBody=clean(row.replyBody,1800),subject=clean(row.subject,120);
 const replied=Date.parse(row.repliedAt);
 if(!email.test(senderEmail)||senderEmail===ACCOUNT||from.length<3||replyBody.length<3||!Number.isFinite(replied)||replied>+now+120000)return null;
 return {messageId:key,threadId:row.threadId,from,senderEmail,replyBody,text:[subject,replyBody].filter(Boolean).join('\n'),repliedAt:new Date(replied).toISOString()};
}
export async function pullGmailBridge({queue,day,seen=new Set(),now=new Date(),previous=null,force=false}){
 const result=(connected,reason,events=[],remaining=0,bridgeCheck={at:now.toISOString(),connected,heartbeat:null,remaining})=>({connected,reason,events,skipIds:[],remaining,bridgeCheck,provider:'gmail-connector-bridge',delay:pickupDelay(now,remaining)});
 if(!force&&previous?.connected===true&&previous.remaining===0&&validTime(now,previous.heartbeat)&&Number.isFinite(Date.parse(previous.at))&&+now-Date.parse(previous.at)>=0&&+now-Date.parse(previous.at)<CHECK_MS)
  return result(true,'Gmail connector check is fresh; next small queue read is scheduled.',[],0,previous);
 try{
  const row=await queue.readSelected(day,['schema','account','checkedAt','events']);
  if(row?.schema!==1||row.account!==ACCOUNT||!validTime(now,row.checkedAt))return result(false,'No fresh verified Gmail connector check. Outreach is paused.');
  if(!row.events||typeof row.events!=='object'||Array.isArray(row.events)||Object.keys(row.events).length>50)return result(false,'Gmail intake queue is invalid. Outreach is paused.');
  const pending=Object.entries(row.events).filter(([key])=>!seen.has(key));
  const events=pending.map(([key,value])=>normalize(key,value,now)).filter(Boolean);
  // A malformed unacknowledged event could be an opt-out; fail closed, not silently drop it.
  if(events.length!==pending.length)return result(false,'Gmail intake contains invalid pending evidence; needs reconciliation. Outreach is paused.');
  // Prioritize the newest opt-outs only by chronological ingestion: later declines supersede earlier requests.
  events.sort((a,b)=>Date.parse(a.repliedAt)-Date.parse(b.repliedAt)||a.messageId.localeCompare(b.messageId));
  const remaining=Math.max(0,events.length-PER_RUN);
  return result(true,'Verified scoped Gmail connector check; '+Math.min(PER_RUN,events.length)+' new message(s) ready for import.',events.slice(0,PER_RUN),remaining,{at:now.toISOString(),connected:true,heartbeat:row.checkedAt,remaining});
 }catch{return result(false,'Private Gmail intake is unavailable. Outreach is paused.')}
}
