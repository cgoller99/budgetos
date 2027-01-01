import {verify,createHash,randomBytes} from 'node:crypto'
const scopes=['buxme-video','buxme-research','vexora-draft','drivenest-draft','business-checklist']
function stage(s,owner,id,kind,createTask,env){
 const t=createTask(s,{title:'Private draft / '+kind+' / '+id,business:kind==='vexora-draft'?'website-agency':kind==='drivenest-draft'?'drivenest':'buxme'},env)
 t.pc={owner,id,kind};t.status='pc_pending'
 return t
}
export function videoState(tasks,owner,now){
 const mine=(tasks||[]).filter(t=>t.pc?.owner===owner&&t.pc.kind==='buxme-video')
 if(mine.some(t=>t.status==='pc_pending'))return 'A private Buxme video is already queued on Windows. Check Tasks for its receipt.'
 const t=mine.reduce((latest,row)=>!latest||Date.parse(row.createdAt)>=Date.parse(latest.createdAt)?row:latest,null)
 if(t&&!Number.isFinite(Date.parse(t.createdAt)))return 'The last video request has no valid date. Check Tasks before retrying.'
 if(t?.status==='completed'&&(!t.pc.decision||now-Date.parse(t.createdAt)<86400000)){
  if(!t.pc.ready||!/^[a-f0-9]{64}$/.test(t.pc.sha||''))return 'Windows reported a render. I am still waiting for the verified private file.'
  if(!t.pc.decision)return 'Your private Buxme video is available in Tasks. Open Review draft, then choose Accept draft or Request changes. The next render waits for your decision. Accepting does not publish.'
  const minutes=Math.ceil((Date.parse(t.createdAt)+86400000-now)/60000)
  const wait=minutes>=60?Math.ceil(minutes/60)+' hours':minutes+' min'
  const status=t.pc.decision==='accepted'?'Draft accepted. Check Marketing for publishing status.':'Changes requested. No replacement queued.'
  return status+' The daily render limit resets in about '+wait+'.'
 }
 if(t&&now-Date.parse(t.createdAt)<86400000)return 'A video was already requested in the last 24 hours. Check Tasks before retrying.'
}
// Use the same narrow draft protocol as the existing owner confirmation flow.
// No prompt text, executable, URL or destination is forwarded to the PC.
export async function requestPrivateVideo({store,queue,owner,day,now,env,createTask,scheduled=false}){
 const held='The paired Windows video queue is unavailable. Nothing was queued.'
 if(!owner||store?.mode!=='supabase'||queue?.mode!=='supabase'||!env?.JARVIS_PC_PUBLIC_KEY||env.JARVIS_PRIVATE_DRAFTS!=='1')return held
 const key=createHash('sha256').update(owner).digest('hex')
 const {settings}=await queue.readSelected(day,['settings.delegationControls','settings.pcHeartbeat'])
 if(settings?.delegationControls?.[key]?.paused===true)return 'Windows execution is paused. Nothing was queued.'
 const h=settings?.pcHeartbeat,age=now-h?.at
 if(h?.owner!==owner||h.protocol!==12||!Number.isFinite(age)||age<0||age>150000){
  const snapshot=store.readSelected?await store.readSelected(day,['tasks']):await store.read(day)
  return videoState(snapshot.tasks,owner,now)||held
 }
 const id=randomBytes(12).toString('hex')
 let message
 const result=await store.update(day,s=>{
  message=videoState(s.tasks,owner,now)
  if(message)return
  if(s.tasks.some(t=>t.pc?.owner===owner&&t.status==='pc_pending')||s.tasks.length>=200){
   message='The Windows queue is busy. Check Tasks first. No new video was queued.';return
  }
  if(scheduled&&s.tasks.some(t=>t.pc?.kind==='buxme-video'&&(t.pc.owner!==owner||!['accepted','revise'].includes(t.pc.decision)))){
   message='Review pending.';return
  }
  const task=stage(s,owner,id,'buxme-video',createTask,env)
  if(scheduled)task.audit.push({type:'daily-private-video',actor:'scheduler',at:task.createdAt})
 })
 if(message)return message
 if(!result.tasks.some(t=>t.pc?.owner===owner&&t.pc.id===id&&t.pc.kind==='buxme-video'&&t.status==='pc_pending'))throw Error('Unconfirmed video request')
 return 'Queued a private Buxme payday video on Windows. Check Tasks for the finished file. Nothing was published.'
}
export async function draft({request,access,store,day,env,createTask,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({},403)
 const owner=access.userId,key=env.JARVIS_PC_PUBLIC_KEY
 if(!key)return json({},503)
 const match=t=>t.pc?.owner===owner&&scopes.includes(t.pc.kind)
 const view=t=>({id:t.pc.id,kind:t.pc.kind,status:t.status,sha:t.pc.sha,ready:t.pc.ready===true})
 if(request.method==='GET')return json({owner,jobs:((await (store.readSelected?store.readSelected(day,['tasks']):store.read(day))).tasks||[]).filter(match).map(t=>request.headers?.get('x-jarvis-client')==='dashboard'&&t.pc.kind==='buxme-video'?{...view(t),decision:t.pc.decision??null}:view(t))})
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request)
 if(!b||typeof b.id!=='string'||!/^[a-f0-9]{24}$/.test(b.id)||!scopes.includes(b.kind)||Object.keys(b).some(k=>!['action','kind','id','sha','signature'].includes(k)))return json({},400)
 if(b.action==='complete'){
 if(typeof b.sha!=='string'||!/^[a-f0-9]{64}$/.test(b.sha)||typeof b.signature!=='string'||!verify(null,Buffer.from(JSON.stringify(['draft-v1',owner,b.id,b.kind,b.sha])),Buffer.from(key,'base64').toString(),Buffer.from(b.signature,'base64')))return json({},403)
 }else if(b.action!=='prepare')return json({},400)
 let result
 await store.update(day,s=>{
 let t=s.tasks.find(t=>match(t)&&t.pc.id===b.id)
 if(!t&&b.action==='prepare'){
 if(s.tasks.some(t=>match(t)&&t.status==='pc_pending'))return
 t=stage(s,owner,b.id,b.kind,createTask,env)
 }
 if(!t||t.pc.kind!==b.kind)return
 if(b.action==='complete'&&t.status==='pc_pending'){
 t.status='completed';t.completedAt=new Date().toISOString();t.pc.sha=b.sha
 t.audit.push({type:'verified-private-draft',actor:'paired-pc',at:t.completedAt})
 t.result='Private draft verified on PC. No publication.'
 }
 result=view(t)
 })
 return result?json(result):json({},409)
}
