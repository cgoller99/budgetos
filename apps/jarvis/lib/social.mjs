import {createHash,randomUUID,verify} from 'node:crypto'
import {dayKey} from './routing.mjs'
export const targets=Object.freeze({INSTAGRAM:'28836214179386371',TIKTOK:'_000C3IbPVDaApBaE9tMjmZb9ugRy0iZNPZv',YOUTUBE:'UCX278vm-YiqDxv_ovdBINiw'})
const hash=x=>createHash('sha256').update(x).digest('hex')
const uuid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/i.test(x)
export const socialBytes=(owner,r)=>Buffer.from(JSON.stringify(['buxme-social-1',owner,r.id,r.state,r.postId,r.revision,r.publicationId,r.at]))
const busy=['preparing','draft','authorized','submitted','scheduled','inProgress','uncertain']
export async function social({b,owner,store,tasks,day,env,json,media,now=Date.now()}){
 const key=hash(owner),get=s=>s.settings?.socialJobs?.[key]||[]
 const read=async db=>db.readSelected?db.readSelected(day,['tasks']):db.read(day)
 const jobs=get(store.readSelected?await store.readSelected(day,['settings.socialJobs']):await store.read(day))
 const error=(message,status=409)=>json({error:message},status)
 if(b.op==='list')return json({jobs,targets})
 if(!tasks||!media||!env.JARVIS_PC_PUBLIC_KEY)return error('Private publishing unavailable',503)
 const active=j=>busy.includes(j.state)&&(!['draft','preparing','authorized'].includes(j.state)||now<j.expires)
 const working=j=>active(j)&&!['draft','uncertain'].includes(j.state)
 const job=b.op==='next'?jobs.filter(working).sort((a,b)=>(a.updated||a.created)-(b.updated||b.created))[0]:jobs.find(j=>j.id===b.id)
 if(b.op==='next'&&!job)return json({owner,job:null})
 if(b.op!=='prepare'&&!job)return error('Unknown publication')
 const save=async fn=>{
  let ok=false
  const result=await store.update(day,s=>{
   const list=(s.settings.socialJobs??={})[key]??=[]
   ok=fn(list,list.find(j=>j.id===job?.id),s.settings.marketingReviews?.[key])
  })
  return ok?json({jobs:get(result)}):error('Publication changed or already scheduled. Refresh first.')
 }
 if(b.op==='receipt'){
  const r=b.receipt
  try{
   if(r.id!==job.id||!Number.isSafeInteger(r.at)||Math.abs(now-r.at)>180000||!verify(null,socialBytes(owner,r),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(b.signature,'base64')))return error('Invalid worker receipt',403)
  }catch{return error('Invalid worker receipt',403)}
  return save((list,j)=>{
   if(!j||!working(j)||r.at<=(j.updated||0)||r.at<j.created-90000)return false
   if(j.state==='preparing'){
    if(!['draft','blocked','uncertain'].includes(r.state))return false
    if(r.state==='draft'){
     if(!uuid(r.postId)||!uuid(r.publicationId)||!/^[a-z0-9-]{5,64}$/i.test(r.revision)||list.some(x=>x.publicationId===r.publicationId))return false
     Object.assign(j,{postId:r.postId,publicationId:r.publicationId,revision:r.revision})
    }
   }else if(!['submitted','scheduled','inProgress','failed','completed','uncertain','blocked'].includes(r.state)||['postId','revision','publicationId'].some(k=>j[k]!==r[k]))return false
   j.state=r.state;j.updated=r.at
   return true
  })
 }
 if(b.op==='cancel')return save((list,j)=>{
  if(!j||!['preparing','draft','blocked'].includes(j.state))return false
  j.state='cancelled';return true
 })
 const sha=job?.sha||b.sha
 const t=(await read(tasks)).tasks?.find(t=>t.pc?.owner===owner&&t.pc.kind==='buxme-video'&&t.pc.ready===true&&t.pc.sha===sha&&t.status==='completed'&&t.pc.decision==='accepted')
 if(!t||!/^[a-f0-9]{64}$/.test(sha))return error('Accept this verified Buxme video in Tasks first.')
 if(b.op==='prepare'){
  const {platform,caption,title}=b
  if(typeof platform!=='string'||!Object.hasOwn(targets,platform)||typeof caption!=='string'||!caption.trim()||caption.length>1500||typeof title!=='string'||!title.trim()||title.length>95||/[<>\x00-\x08]/.test(title+caption)||b.rights!==true||platform==='TIKTOK'&&b.music!==true)return error('Check caption, rights and TikTok confirmation.',400)
  const id=randomUUID()
  return save(list=>{
   if(list.length>=300||list.some(j=>j.platform===platform&&(active(j)||j.sha===sha&&j.state!=='cancelled')))return false
   list.push({id,sha,platform,account:targets[platform],caption,title,state:'preparing',created:now,expires:now+86400000,rights:true,music:platform==='TIKTOK'})
   return true
  })
 }
 if(b.op==='authorize')return save((list,j,legacy)=>{
  if(j?.platform==='INSTAGRAM'&&legacy?.state==='publication_authorized'&&(legacy.draft.sha256===j.sha||dayKey(new Date(legacy.draft.publishAt))===dayKey(new Date(now))))return false
  if(!j||j.state!=='draft'||!active(j)||b.revision!==j.revision||b.publicationId!==j.publicationId||b.sha!==j.sha||b.public!==true||j.account!==targets[j.platform]||list.some(other=>other.platform===j.platform&&other.authorizedDay===dayKey(new Date(now))))return false
  j.state='authorized';j.authorizedDay=dayKey(new Date(now));j.expires=now+1800000;return true
 })
 if(b.op==='next'||b.op==='check'){
  if(!working(job)||job.account!==targets[job.platform])return error('Inactive destination')
  let video
  if(b.op==='next'&&job.state==='preparing'){
   const bytes=await media.get(key+'/'+t.pc.id+'/'+sha+'.mp4')
   if(bytes.length>3000000||hash(bytes)!==sha)return error('Video unavailable or too large')
   video=bytes.toString('base64')
  }
  return json({owner,job,video})
 }
 return error('Invalid action',400)
}
