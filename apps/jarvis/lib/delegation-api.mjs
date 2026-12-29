import {randomBytes,verify,createHash} from 'node:crypto'
import {proposalEnvelope,approveStored} from './approval.mjs'
import {allDelegations,makeRoom} from './delegation-history.mjs'
export async function delegation({request,access,store,day,env,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({},403)
 const owner=access.userId
 const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v; const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
 const select=(s,history=false)=>(history?allDelegations(s.settings):s.settings?.delegations??[]).filter(x=>x.owner===owner)
 const controlKey=createHash('sha256').update(owner).digest('hex');
 const control=s=>s.settings?.delegationControls?.[controlKey]??{paused:false,revision:null,changedAt:null};
 const heartbeat=s=>s.settings?.pcHeartbeat?.owner===owner?s.settings.pcHeartbeat:null;
 const queueView=(s,history=false)=>({owner,jobs:select(s,history).map(j=>view(control(s).paused&&j.status==='approved'?{...j,status:'paused'}:j)),pcLastSeen:heartbeat(s)?.at??null,workerProtocol:heartbeat(s)?.protocol??9,control:control(s)});
 const view=({id,plan,receipt,status,expires,sha,checks,drafts,error,bindingVersion})=>({id,plan,receipt,status,expires,sha,checks,drafts,error,bindingVersion})
 if(request.method==='GET'){const history=!!request.url&&new URL(request.url).searchParams.get('history')==='1';const state=!history&&typeof store.readSelected==='function'?await store.readSelected(day,['settings.delegations','settings.pcHeartbeat','settings.delegationControls']):await store.read(day);return json(queueView(state,history))}
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request)
 if(b?.action==='heartbeat'){
 if(!Number.isSafeInteger(b.at)||Math.abs(Date.now()-b.at)>90000)return json({},400)
 const protocol=b.protocol===12?12:9;if(b.protocol!==undefined&&b.protocol!==12)return json({},400);
 try{if(!verify(null,Buffer.from(JSON.stringify(protocol===12?['phase12-heartbeat',owner,b.at,12]:['phase92-heartbeat',owner,b.at])),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(b.signature,'base64')))return json({},403)}catch{return json({},403)}
 await store.update(day,s=>{if(s.settings.pcHeartbeat?.owner!==owner||s.settings.pcHeartbeat.at<b.at)s.settings.pcHeartbeat={owner,at:b.at,protocol}});return json({ok:true})
 }
 if(b&&['pause','resume'].includes(b.action)){
  if(Object.keys(b).some(k=>!['action','expectedRevision'].includes(k))||!(b.expectedRevision===null||typeof b.expectedRevision==='string'&&/^[a-f0-9]{32}$/.test(b.expectedRevision)))return json({},400);
  try{const saved=await store.update(day,s=>{const prior=control(s);if(prior.revision!==b.expectedRevision||(!prior.paused&&heartbeat(s)?.protocol!==12))throw Error('Refresh worker status');s.settings.delegationControls??={};s.settings.delegationControls[controlKey]={paused:b.action==='pause',revision:randomBytes(16).toString('hex'),changedAt:Date.now()}});return json(queueView(saved))}catch(e){return json({},e.status===503?503:409)}
 }
 if(!b||!['propose','approve','complete','cancel','fail'].includes(b.action))return json({},400)
 let id=b.id,proposal,selectedId
 if(b.action==='propose'){
 try{id=randomBytes(16).toString('hex');proposal=proposalEnvelope(owner,b.plan,id,Date.now()+3600000)}
 catch{return json({},400)}
 }else if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)||typeof b.receipt!=='string')return json({},400)
 if(b.action==='fail'){
 if(b.reason!=='retry-limit')return json({},400)
 try{if(!verify(null,Buffer.from(JSON.stringify(['phase92-failure',owner,id,b.receipt,b.reason])),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(b.signature,'base64')))return json({},403)}catch{return json({},403)}
 }
 if(b.action==='complete'){
 if(b.drafts!==undefined&&(!Array.isArray(b.drafts)||b.drafts.length<1||b.drafts.length>8||b.drafts.some(d=>!d||Object.keys(d).sort().join(',')!=='id,key,sha'||typeof d.id!=='string'||!/^[a-z][a-z0-9-]{0,30}$/.test(d.id)||!/^[a-f0-9]{64}$/.test(d.key)||!/^[a-f0-9]{64}$/.test(d.sha))))return json({},400)
 if(b.checks!==undefined&&(!Array.isArray(b.checks)||b.checks.length<1||b.checks.length>8||b.checks.some(c=>!c||Object.keys(c).sort().join(',')!=='availability,brand,id,sha,status'||!['Buxme','DriveNest'].includes(c.brand)||typeof c.id!=='string'||!/^[a-z][a-z0-9-]{0,30}$/.test(c.id)||!['password-protected','responded','http-error'].includes(c.availability)||!Number.isInteger(c.status)||c.status<100||c.status>599||!/^[a-f0-9]{64}$/.test(c.sha))))return json({},400)
 try{if(!/^[a-f0-9]{64}$/.test(b.sha)||!verify(null,Buffer.from(JSON.stringify(b.drafts?['phase92',owner,id,b.receipt,b.sha,b.checks||[],b.drafts]:b.checks?['phase9',owner,id,b.receipt,b.sha,b.checks]:['phase7',owner,id,b.receipt,b.sha])),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(b.signature,'base64')))return json({},403)}
 catch{return json({},403)}
 }
 try{
 const saved=await store.update(day,s=>{
 const jobs=s.settings.delegations??=[]
 if(proposal){
 const existing=jobs.find(x=>x.owner===owner&&((x.status==='proposed'&&x.bindingVersion===2&&x.expires>Date.now())||x.status==='approved')&&same(x.plan,proposal.plan));
 selectedId=existing?.id??id;if(existing)return
 if(!makeRoom(s.settings,owner,new Date()))throw Error('Capacity')
 s.settings.delegations??=[];s.settings.delegations.push({...proposal,id,owner,status:'proposed'});return
 }
 const row=allDelegations(s.settings).find(x=>x.id===id&&x.owner===owner)
 if(!row||row.receipt!==b.receipt)throw Error('Unknown proposal')
 if(b.action==='approve')Object.assign(row,approveStored(owner,row,b.receipt,Date.now()))
 else if(b.action==='cancel'){
 if(!['proposed','approved'].includes(row.status))throw Error('Task is terminal')
 row.status='cancelled'
 }else if(b.action==='fail'){
 if(row.status==='approved')Object.assign(row,{status:'failed',error:'Worker retry limit reached; no completion verified.'})
 else if(row.status!=='failed')throw Error('Conflict')
 }else {
 const expectedDrafts=row.plan.steps.filter(x=>x.tool==='desktop-draft')
 if(expectedDrafts.length!==(b.drafts||[]).length||expectedDrafts.some((x,i)=>x.id!==b.drafts[i]?.id))throw Error('Draft results mismatch')
 const expected=row.plan.steps.filter(x=>x.tool==='browser-check')
 if(expected.length!==(b.checks||[]).length||expected.some((x,i)=>x.id!==b.checks[i]?.id||x.args.brand!==b.checks[i]?.brand))throw Error('Browser results mismatch')
 if(row.status==='approved')Object.assign(row,{status:'completed',sha:b.sha,...(b.checks?{checks:b.checks}:{}),...(b.drafts?{drafts:b.drafts}:{})})
 else if(row.status!=='completed'||row.sha!==b.sha||!same(row.checks||[],b.checks||[])||!same(row.drafts||[],b.drafts||[]))throw Error('Conflict')
 }
 })
 return json(view(select(saved,true).find(x=>x.id===(proposal?selectedId:id))))
 }catch(e){return json({},e.status===503?503:409)}
}
